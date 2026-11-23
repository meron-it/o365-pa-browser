import type { Environment, Tenant } from '@pab/shared';
import { FLOW, FLOW_V, type PaClient } from './client.ts';

interface FlowEnvironment {
  name: string;
  location?: string;
  properties?: {
    displayName?: string;
    isDefault?: boolean;
    environmentSku?: string;
    createdTime?: string;
    linkedEnvironmentMetadata?: { instanceUrl?: string };
  };
}

export function mapEnvironment(e: FlowEnvironment): Environment {
  return {
    id: e.name,
    name: e.properties?.displayName ?? e.name,
    isDefault: !!e.properties?.isDefault,
    sku: e.properties?.environmentSku ?? null,
    location: e.location ?? null,
    dataverseUrl: e.properties?.linkedEnvironmentMetadata?.instanceUrl?.replace(/\/$/, '') ?? null,
    createdTime: e.properties?.createdTime ?? null,
  };
}

/** Default environment first, then by name. */
export async function fetchEnvironments(client: PaClient, tenant: Tenant): Promise<Environment[]> {
  const raw = await client.getAll<FlowEnvironment>(tenant, `${FLOW}/environments?${FLOW_V}`);
  return raw.map(mapEnvironment).sort((a, b) => Number(b.isDefault) - Number(a.isDefault) || a.name.localeCompare(b.name));
}
