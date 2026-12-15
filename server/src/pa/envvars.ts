// Dataverse environment variables (schema name -> value and default), to resolve SharePoint sites that
// solution flows read from @parameters('…').
import type { EnvVars, Tenant } from '@pab/shared';
import type { PaClient } from './client.ts';

interface RawEnvVar {
  schemaname: string;
  defaultvalue: string | null;
  environmentvariabledefinition_environmentvariablevalue?: { value: string | null }[];
}

export async function fetchEnvVars(client: PaClient, tenant: Tenant, dataverseUrl: string): Promise<EnvVars> {
  const api = `${dataverseUrl.replace(/\/$/, '')}/api/data/v9.2`;
  const rows = await client.getAll<RawEnvVar>(
    tenant,
    `${api}/environmentvariabledefinitions?$select=schemaname,defaultvalue&$expand=environmentvariabledefinition_environmentvariablevalue($select=value)`,
  );
  return Object.fromEntries(rows.map((r) => [r.schemaname, {
    value: r.environmentvariabledefinition_environmentvariablevalue?.[0]?.value ?? null,
    defaultvalue: r.defaultvalue,
  }]));
}
