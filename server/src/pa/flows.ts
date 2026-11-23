// Flow list for one environment. The portal splits "My flows" and "Shared with me"; we fetch both
// (search('personal') = created by me and not shared, search('team') = shared with me or by me),
// merge them by id, and mark each flow as mine or shared based on the owner's object id.
import type { Connector, FlowSummary, Tenant } from '@pab/shared';
import { RESOURCES, type Auth } from '../auth/index.ts';
import { FLOW, FLOW_V, type PaClient } from './client.ts';

interface SummaryOp {
  type?: string;
  kind?: string;
  api?: { name?: string; properties?: { displayName?: string } };
}

export interface RawFlow {
  name: string;
  properties?: {
    displayName?: string;
    state?: string;
    flowSuspensionReason?: string;
    createdTime?: string;
    lastModifiedTime?: string;
    workflowEntityId?: string;
    isManaged?: boolean;
    flowFailureAlertSubscribed?: boolean;
    creator?: { objectId?: string };
    owningUser?: { azureActiveDirectoryObjectId?: string };
    definitionSummary?: { description?: string; triggers?: SummaryOp[]; actions?: SummaryOp[] };
  };
}

const listUrl = (envId: string, filter: 'personal' | 'team') =>
  `${FLOW}/environments/${envId}/flows?${FLOW_V}&$filter=search('${filter}')&include=includeSolutionCloudFlows`;

function connectorsOf(ops: SummaryOp[]): Connector[] {
  const byName = new Map<string, Connector>();
  for (const op of ops) {
    const name = op.api?.name;
    if (name && !byName.has(name)) byName.set(name, { name, displayName: op.api?.properties?.displayName ?? prettyApiName(name) });
  }
  return [...byName.values()].sort((a, b) => a.displayName.localeCompare(b.displayName));
}

/** "shared_sharepointonline" -> "sharepointonline" when no display name is available */
const prettyApiName = (name: string) => name.replace(/^shared_/, '');

export function mapFlow(raw: RawFlow, envId: string, opts: { myOid?: string | null; inPersonal: boolean }): FlowSummary {
  const p = raw.properties ?? {};
  const triggers = p.definitionSummary?.triggers ?? [];
  const t0 = triggers[0];
  const ownerOid = p.owningUser?.azureActiveDirectoryObjectId ?? p.creator?.objectId;
  return {
    id: raw.name,
    envId,
    name: p.displayName ?? raw.name,
    description: p.definitionSummary?.description || null,
    state: p.state ?? 'Unknown',
    suspensionReason: p.flowSuspensionReason && p.flowSuspensionReason !== 'None' ? p.flowSuspensionReason : null,
    createdTime: p.createdTime ?? null,
    lastModifiedTime: p.lastModifiedTime ?? null,
    trigger: t0 ? [t0.type, t0.kind].filter(Boolean).join('/') : 'None',
    triggerConnector: t0?.api?.properties?.displayName ?? (t0?.api?.name ? prettyApiName(t0.api.name) : null),
    connectors: connectorsOf([...triggers, ...(p.definitionSummary?.actions ?? [])]),
    // personal = created by me and not shared. For team flows, compare the owner with the signed-in user.
    mine: opts.inPersonal || (!!opts.myOid && !!ownerOid && ownerOid.toLowerCase() === opts.myOid.toLowerCase()),
    workflowEntityId: p.workflowEntityId ?? null,
    isManaged: !!p.isManaged,
    failureAlerts: !!p.flowFailureAlertSubscribed,
  };
}

export async function fetchFlows(client: PaClient, auth: Auth, tenant: Tenant, envId: string): Promise<FlowSummary[]> {
  const [personal, team, token] = await Promise.all([
    client.getAll<RawFlow>(tenant, listUrl(envId, 'personal')),
    client.getAll<RawFlow>(tenant, listUrl(envId, 'team')),
    auth.getToken(tenant, RESOURCES.flow),
  ]);
  const personalIds = new Set(personal.map((f) => f.name));
  const merged = new Map<string, FlowSummary>();
  for (const raw of [...personal, ...team])
    if (!merged.has(raw.name)) merged.set(raw.name, mapFlow(raw, envId, { myOid: token.oid, inPersonal: personalIds.has(raw.name) }));
  return [...merged.values()];
}
