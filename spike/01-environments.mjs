// Probe: list environments via Flow API and BAP; capture Dataverse org URLs.
// Usage: node spike/01-environments.mjs [--tenant <tenantId>]
import { args, req, getAll, save, keyPaths, log, FLOW, FLOW_V, BAP } from './lib.mjs';

const { tenant } = args();

const flowEnvs = await getAll(`${FLOW}/environments?${FLOW_V}`, { tenant });
log(`Flow API /environments: ${flowEnvs.status}, ${flowEnvs.items.length} envs, ${flowEnvs.ms} ms`);
if (!flowEnvs.ok) log(flowEnvs.error);

const bapEnvs = await getAll(`${BAP}/environments?api-version=2020-10-01&$expand=properties.permissions`, { tenant });
log(`BAP /environments: ${bapEnvs.status}, ${bapEnvs.items.length} envs, ${bapEnvs.ms} ms`);
if (!bapEnvs.ok) log(bapEnvs.error);

save(`${tenant ?? 'default'}/environments.flow.json`, flowEnvs.items);
save(`${tenant ?? 'default'}/environments.bap.json`, bapEnvs.items);

log('\nFlow env key paths:', keyPaths(flowEnvs.items, 3).join(', '));

const bapById = Object.fromEntries(bapEnvs.items.map((e) => [e.name, e]));
const summary = flowEnvs.items.map((e) => {
  const b = bapById[e.name];
  return {
    id: e.name,
    name: e.properties?.displayName,
    default: e.properties?.isDefault,
    sku: b?.properties?.environmentSku ?? e.properties?.environmentSku,
    dataverse: (b ?? e).properties?.linkedEnvironmentMetadata?.instanceUrl ?? null,
    type: e.properties?.environmentType,
  };
});
console.table(summary);
save(`${tenant ?? 'default'}/environments.summary.json`, summary);
