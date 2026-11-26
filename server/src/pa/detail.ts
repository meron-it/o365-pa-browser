// One flow with its definition, connection references (with connection status) and recurrence.
import type { ConnectionRef, FlowDetail, Recurrence, Tenant } from '@pab/shared';
import { RESOURCES, type Auth } from '../auth/index.ts';
import { FLOW, FLOW_V, type PaClient } from './client.ts';
import { type RawConnection, connectionStatus, fetchRawConnections } from './connections.ts';
import { type RawFlow, mapFlow } from './flows.ts';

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

export function recurrenceOf(definition: RawDefinition | undefined): Recurrence | null {
  const t = Object.values(definition?.triggers ?? {})[0];
  const r = t?.recurrence;
  return r?.frequency ? { frequency: r.frequency, interval: r.interval ?? 1, startTime: r.startTime ?? null, timeZone: r.timeZone ?? null } : null;
}

interface RawConnectionReference { connectionreferenceid: string; connectionreferencelogicalname: string; connectionid: string | null }

/** Connection references of solution flows: logical name -> connection name (null when none is set), and -> its Dataverse form */
async function fetchConnectionReferences(client: PaClient, tenant: Tenant, dataverseUrl: string, names: string[]) {
  const filter = names.map((n) => `connectionreferencelogicalname eq '${n.replace(/'/g, "''")}'`).join(' or ');
  const rows = await client.getAll<RawConnectionReference>(
    tenant,
    `${dataverseUrl}/api/data/v9.2/connectionreferences?$select=connectionreferenceid,connectionreferencelogicalname,connectionid&$filter=${encodeURIComponent(filter)}`,
  );
  return {
    byReference: new Map(rows.map((r) => [r.connectionreferencelogicalname, r.connectionid || null])),
    urls: new Map(rows.map((r) => [r.connectionreferencelogicalname, connectionReferenceUrl(dataverseUrl, r.connectionreferenceid)])),
  };
}

/** The connection reference's record in Dataverse, where its connection can be set */
export const connectionReferenceUrl = (dataverseUrl: string, id: string) =>
  `${dataverseUrl}/main.aspx?pagetype=entityrecord&etn=connectionreference&id=${id}`;

export function mapConnections(
  refs: Record<string, RawConnectionRef>, connections: RawConnection[] | null,
  byReference: Map<string, string | null> = new Map(), referenceUrls: Map<string, string> = new Map(),
): ConnectionRef[] {
  const byName = new Map((connections ?? []).map((c) => [c.name, c]));
  return Object.entries(refs).map(([key, r]) => {
    const apiName = r.id?.split('/').pop() ?? r.apiDefinition?.name ?? key;
    const connectionName = r.connectionName ?? (r.connectionReferenceLogicalName && byReference.get(r.connectionReferenceLogicalName)) ?? null;
    const conn = connectionName ? byName.get(connectionName) : undefined;
    const st = connectionStatus(conn);
    const by = conn?.properties?.createdBy;
    const unbound = !!r.connectionReferenceLogicalName && byReference.get(r.connectionReferenceLogicalName) === null;
    return {
      key,
      apiName,
      displayName: r.displayName ?? r.apiDefinition?.properties?.displayName ?? apiName.replace(/^shared_/, ''),
      connectionName,
      connectionReference: r.connectionReferenceLogicalName ?? null,
      connectionReferenceUrl: (r.connectionReferenceLogicalName && referenceUrls.get(r.connectionReferenceLogicalName)) || null,
      source: r.source ?? null,
      status: unbound ? 'Error' : st.status,
      statusMessage: unbound ? 'The connection reference has no connection' : st.statusMessage,
      connectionDisplayName: conn?.properties?.displayName ?? null,
      createdBy: by?.displayName ?? by?.email ?? by?.userPrincipalName ?? null,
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
    fetchRawConnections(client, tenant, envId)
      .then((c) => ({ c, error: null }), (e: Error) => ({ c: null, error: e.message })),
  ]);
  const p = raw.properties ?? {};
  const refs = p.connectionReferences ?? {};
  const refNames = Object.values(refs).flatMap((r) => r.connectionReferenceLogicalName ?? []);
  let references = { byReference: new Map<string, string | null>(), urls: new Map<string, string>() };
  let referencesError: string | null = null;
  if (refNames.length && dataverseUrl) {
    try { references = await fetchConnectionReferences(client, tenant, dataverseUrl, refNames); } catch (e) { referencesError = (e as Error).message; }
  }
  return {
    ...mapFlow(raw, envId, { myOid: token.oid, inPersonal: false }),
    definition: p.definition ?? null,
    connections: mapConnections(refs, connections.c, references.byReference, references.urls),
    connectionsError: connections.error ?? referencesError,
    recurrence: recurrenceOf(p.definition),
  };
}
