// Probe: connection shapes in one environment (what tells same-connector connections apart). Read-only.
// Prints field names and redacted samples, no tokens. Usage: node spike/10-connections.mjs --tenant <t> --env <envId>
import { args, req, log } from './lib.mjs';

const { tenant, env } = args();
const PA = 'https://api.powerapps.com/providers/Microsoft.PowerApps';
const res = await req(`${PA}/connections?api-version=2016-11-01&$filter=environment eq '${env}'`, { tenant });
const list = res.json?.value ?? [];
log(`connections: ${res.status} count=${list.length}`);
for (const c of list.slice(0, 6)) {
  const p = c.properties ?? {};
  log(`- name=${c.name} id=${c.id}`);
  log(`  keys=${Object.keys(p).join(',')}`);
  log(`  apiId=${p.apiId} displayName=${p.displayName} status=${JSON.stringify(p.statuses)}`);
  log(`  createdBy=${JSON.stringify(p.createdBy)} createdTime=${p.createdTime} lastModified=${p.lastModifiedTime}`);
  log(`  connectionParameters=${JSON.stringify(p.connectionParameters)?.slice(0, 200)} parameterValueSet=${JSON.stringify(p.connectionParametersSet ?? p.parameterValueSet)?.slice(0, 200)}`);
  log(`  authenticatedUser=${JSON.stringify(p.authenticatedUser)} accountName=${p.accountName} environment=${p.environment?.name}`);
  log(`  allowSharing=${p.allowSharing} isSharedWith? testLinks=${(p.testLinks ?? []).length} expirationTime=${p.expirationTime}`);
}
