// Connections in an environment (api.powerapps.com). Connectors have generic names ("SharePoint"), so
// this keeps what tells their connections apart: the account (the connection's display name for
// sign-in connectors), who created it and when, and non-secret parameters such as a server or site.
import type { Connection, Tenant } from '@pab/shared';
import type { PaClient } from './client.ts';

export const POWERAPPS = 'https://api.powerapps.com/providers/Microsoft.PowerApps';

export interface RawConnection {
  name: string;
  properties?: {
    apiId?: string;
    displayName?: string;
    iconUri?: string;
    statuses?: { status?: string; error?: { code?: string; message?: string } }[];
    connectionParameters?: Record<string, unknown>;
    connectionParametersSet?: { name?: string; values?: Record<string, { value?: unknown } | undefined> };
    createdBy?: { id?: string; displayName?: string; email?: string; userPrincipalName?: string };
    createdTime?: string;
    lastModifiedTime?: string;
  };
}

/** Parameter names that may hold secrets, or only internal ids */
const HIDDEN_PARAM = /pass|secret|key|token|sas|credential|workflow|logicapp/i;

export function connectionStatus(c: RawConnection | undefined): Pick<Connection, 'status' | 'statusMessage'> {
  const s = c?.properties?.statuses?.[0];
  if (!c || !s?.status) return { status: 'Unknown', statusMessage: null };
  if (s.status === 'Connected') return { status: 'Connected', statusMessage: null };
  return { status: 'Error', statusMessage: s.error?.message ?? s.status };
}

export function mapConnection(c: RawConnection, envId: string): Connection {
  const p = c.properties ?? {};
  const apiName = p.apiId?.split('/').pop() ?? '';
  // Simple connections keep parameters in connectionParameters; ones with an auth choice (e.g. SQL with
  // Windows auth) keep them in connectionParametersSet.values as { value }.
  const setValues = Object.entries(p.connectionParametersSet?.values ?? {});
  const entries = [...Object.entries(p.connectionParameters ?? {}), ...setValues.map(([k, v]) => [k, v?.value] as const)];
  const params = entries
    .filter(([k, v]) => typeof v === 'string' && v.length > 0 && v.length <= 200 && !HIDDEN_PARAM.test(k))
    .map(([k, v]) => `${k}: ${v as string}`);
  if (setValues.some(([, v]) => (v?.value as { gatewayObjectId?: string } | undefined)?.gatewayObjectId)) params.push('via on-premises gateway');
  const auth = p.connectionParametersSet?.name;
  const by = p.createdBy;
  return {
    name: c.name,
    envId,
    apiName,
    connector: apiName.replace(/^shared_/, ''),
    iconUri: p.iconUri ?? null,
    displayName: p.displayName ?? c.name,
    details: auth ? [`auth: ${auth}`, ...params] : params,
    ...connectionStatus(c),
    createdBy: by ? { id: by.id ?? null, name: by.displayName ?? null, email: by.email ?? by.userPrincipalName ?? null } : null,
    createdTime: p.createdTime ?? null,
    lastModifiedTime: p.lastModifiedTime ?? null,
  };
}

/** Every connection in the environment that the signed-in user can see. */
export function fetchRawConnections(client: PaClient, tenant: Tenant, envId: string) {
  return client.getAll<RawConnection>(tenant, `${POWERAPPS}/connections?api-version=2016-11-01&$filter=environment eq '${envId}'`);
}

export async function fetchConnections(client: PaClient, tenant: Tenant, envId: string): Promise<Connection[]> {
  return (await fetchRawConnections(client, tenant, envId)).map((c) => mapConnection(c, envId))
    .sort((a, b) => a.connector.localeCompare(b.connector) || a.displayName.localeCompare(b.displayName));
}
