// One flow with its definition, connection references (with connection status) and recurrence.
import type { ConnectionRef, FlowDetail, Recurrence, Tenant } from '@pab/shared';
import { RESOURCES, type Auth } from '../auth/index.ts';
import { FLOW, FLOW_V, type PaClient } from './client.ts';
import { type RawFlow, mapFlow } from './flows.ts';

const POWERAPPS = 'https://api.powerapps.com/providers/Microsoft.PowerApps';

interface RawConnectionRef {
  id?: string;
  connectionName?: string;
  /** Solution flows point at a Dataverse connection reference instead of a connection */
  connectionReferenceLogicalName?: string;
  source?: string;
  displayName?: string;
  apiDefinition?: { name?: string; properties?: { displayName?: string } };
}

interface RawDefinition { triggers?: Record<string, { type?: string; recurrence?: Partial<Recurrence> }> }

interface RawDetail extends RawFlow {
  properties?: RawFlow['properties'] & {
    definition?: RawDefinition;
    connectionReferences?: Record<string, RawConnectionRef>;
  };
}

interface RawConnection {
  name: string;
  properties?: { statuses?: { status?: string; error?: { code?: string; message?: string } }[] };
}

export function recurrenceOf(definition: RawDefinition | undefined): Recurrence | null {
  const t = Object.values(definition?.triggers ?? {})[0];
  const r = t?.recurrence;
  return r?.frequency ? { frequency: r.frequency, interval: r.interval ?? 1, startTime: r.startTime ?? null, timeZone: r.timeZone ?? null } : null;
}

interface RawConnectionReference { connectionreferencelogicalname: string; connectionid: string | null }

/** Connection references (logical name -> connection name, null when none is set), for solution flows */
async function fetchConnectionReferences(client: PaClient, tenant: Tenant, dataverseUrl: string, names: string[]): Promise<Map<string, string | null>> {
  if (names.length === 0) return new Map();
  const filter = names.map((n) => `connectionreferencelogicalname eq '${n.replace(/'/g, "''")}'`).join(' or ');
  const rows = await client.getAll<RawConnectionReference>(
    tenant, `${dataverseUrl}/api/data/v9.2/connectionreferences?$select=connectionreferencelogicalname,connectionid&$filter=${encodeURIComponent(filter)}`,
  );
  return new Map(rows.map((r) => [r.connectionreferencelogicalname, r.connectionid || null]));
}

export function mapConnections(
  refs: Record<string, RawConnectionRef>, connections: RawConnection[] | null, byReference: Map<string, string | null> = new Map(),
): ConnectionRef[] {
  const byName = new Map((connections ?? []).map((c) => [c.name, c]));
  return Object.entries(refs).map(([key, r]) => {
    const apiName = r.id?.split('/').pop() ?? r.apiDefinition?.name ?? key;
    const connectionName = r.connectionName ?? (r.connectionReferenceLogicalName && byReference.get(r.connectionReferenceLogicalName)) ?? null;
    const conn = connectionName ? byName.get(connectionName) : undefined;
    const s = conn?.properties?.statuses?.[0];
    const unbound = !!r.connectionReferenceLogicalName && byReference.get(r.connectionReferenceLogicalName) === null;
    return {
      key,
      apiName,
      displayName: r.displayName ?? r.apiDefinition?.properties?.displayName ?? apiName.replace(/^shared_/, ''),
      connectionName,
      connectionReference: r.connectionReferenceLogicalName ?? null,
      source: r.source ?? null,
      status: unbound ? 'Error' : !conn ? 'Unknown' : s?.status === 'Connected' ? 'Connected' : 'Error',
      statusMessage: unbound
        ? 'The connection reference has no connection'
        : s?.error?.message ?? (conn && s?.status !== 'Connected' ? s?.status ?? null : null),
    };
  });
}

export async function fetchFlowDetail(
  client: PaClient, auth: Auth, tenant: Tenant, envId: string, flowId: string, dataverseUrl: string | null,
): Promise<FlowDetail> {
  const [raw, token, connections] = await Promise.all([
    client.request<RawDetail>(tenant, `${FLOW}/environments/${envId}/flows/${flowId}?${FLOW_V}`),
    auth.getToken(tenant, RESOURCES.flow),
    // Connections you can't see (someone else's) stay "Unknown"; a failure here mustn't break the detail
    client.getAll<RawConnection>(tenant, `${POWERAPPS}/connections?api-version=2016-11-01&$filter=environment eq '${envId}'`)
      .then((c) => ({ c, error: null }), (e: Error) => ({ c: null, error: e.message })),
  ]);
  const p = raw.properties ?? {};
  const refs = p.connectionReferences ?? {};
  const refNames = Object.values(refs).flatMap((r) => r.connectionReferenceLogicalName ?? []);
  let byReference = new Map<string, string | null>();
  let referencesError: string | null = null;
  if (refNames.length && dataverseUrl) {
    try { byReference = await fetchConnectionReferences(client, tenant, dataverseUrl, refNames); } catch (e) { referencesError = (e as Error).message; }
  }
  return {
    ...mapFlow(raw, envId, { myOid: token.oid, inPersonal: false }),
    definition: p.definition ?? null,
    connections: mapConnections(refs, connections.c, byReference),
    connectionsError: connections.error ?? referencesError,
    recurrence: recurrenceOf(p.definition),
  };
}
