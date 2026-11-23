// Probe: flow detail ($expand variants), owners, connections.
// Usage: node spike/03-flow-detail.mjs --tenant <t> --env <envId> [--flow <flowId>]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { args, req, getAll, save, keyPaths, log, FLOW, FLOW_V, POWERAPPS, OUT } from './lib.mjs';

const { tenant, env, flow } = args();
const list = JSON.parse(readFileSync(join(OUT, tenant, 'flows', `${env}.all_sol.json`), 'utf8'));
const flows = flow ? list.filter((f) => f.name === flow) : list;

const EXPANDS = {
  plain: '',
  def: '&$expand=properties.definition',
  full: '&$expand=properties.connectionreferences.apidefinition,properties.definitionsummary.operations.apioperation,operationDefinition,plan,properties.throttleData,properties.estimatedsuspensiondata,properties.licenseData',
};

for (const f of flows) {
  log(`\n=== ${f.properties.displayName} (${f.name})`);
  const base = `${FLOW}/environments/${env}/flows/${f.name}`;
  for (const [k, q] of Object.entries(EXPANDS)) {
    const r = await req(`${base}?${FLOW_V}${q}`, { tenant });
    const p = r.json?.properties ?? {};
    log(`${k.padEnd(6)} ${r.status} ${r.ms} ms  definition:${!!p.definition} connRefs:${Object.keys(p.connectionReferences ?? {}).length} keys:${Object.keys(p).length}`);
    save(`${tenant}/detail/${f.name}.${k}.json`, r.json);
    if (k === 'full') {
      log('property keys:', Object.keys(p).sort().join(', '));
      log('state:', p.state, '| suspension:', p.flowSuspensionReason, p.flowSuspensionTime, '| failureAlert:', p.flowFailureAlertSubscribed);
      log('workflowEntityId:', p.workflowEntityId, '| isManaged:', p.isManaged, '| componentState:', p.componentState);
      log('creator:', JSON.stringify(p.creator), '| modified:', p.lastModifiedTime);
      for (const [name, c] of Object.entries(p.connectionReferences ?? {}))
        log(`  connRef ${name}: api=${c.id?.split('/').pop()} conn=${c.connectionName} source=${c.source} ref=${c.connectionReferenceLogicalName ?? ''}`);
    }
  }
  const owners = await getAll(`${base}/owners?${FLOW_V}`, { tenant });
  log(`owners ${owners.status}: ${owners.items.map((o) => `${o.properties?.principal?.type}:${o.properties?.roleName}`).join(', ')}`);
  save(`${tenant}/detail/${f.name}.owners.json`, owners.items);
}

// Connections for this environment, to detect broken ones.
const conns = await getAll(`${POWERAPPS}/connections?api-version=2016-11-01&$filter=environment eq '${env}'`, { tenant });
log(`\nconnections ${conns.status}: ${conns.items.length}${conns.ok ? '' : ' ' + JSON.stringify(conns.error).slice(0, 200)}`);
for (const c of conns.items)
  log(`  ${c.properties?.apiId?.split('/').pop()} ${c.name} statuses=${JSON.stringify(c.properties?.statuses)}`);
save(`${tenant}/connections.${env}.json`, conns.items);
log('connection key paths:', keyPaths(conns.items, 2).join(', '));
