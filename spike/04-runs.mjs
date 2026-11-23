// Probe: runs list, run actions, inputs/outputs links; compare with the newer powerplatform.com endpoint.
// Usage: node spike/04-runs.mjs --tenant <t> --env <envId> [--flow <flowId>]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { args, req, getAll, save, keyPaths, log, FLOW, FLOW_V, OUT } from './lib.mjs';

const { tenant, env, flow } = args();
const list = JSON.parse(readFileSync(join(OUT, tenant, 'flows', `${env}.all_sol.json`), 'utf8'));
const flows = flow ? list.filter((f) => f.name === flow) : list;

// Environment-scoped host: env id without dashes (and without "Default-"), with a dot before the last 2 chars.
function ppHost(envId) {
  const s = envId.replace(/^Default-/, '').replace(/-/g, '').toLowerCase();
  return `https://${s.slice(0, -2)}.${s.slice(-2)}.environment.api.powerplatform.com`;
}

for (const f of flows) {
  log(`\n=== ${f.properties.displayName}`);
  const base = `${FLOW}/environments/${env}/flows/${f.name}`;

  const first = await req(`${base}/runs?${FLOW_V}&$top=50`, { tenant });
  const runs = first.json?.value ?? [];
  log(`flow api runs: ${first.status} ${runs.length} runs ${first.ms} ms nextLink:${!!first.json?.nextLink}`);
  save(`${tenant}/runs/${f.name}.runs.json`, first.json);

  const filtered = await req(`${base}/runs?${FLOW_V}&$filter=status eq 'Failed'`, { tenant });
  log(`failed-only filter: ${filtered.status} ${filtered.json?.value?.length ?? JSON.stringify(filtered.json).slice(0, 150)}`);

  const pp = await req(`${ppHost(env)}/powerautomate/flows/${f.name}/runs?api-version=1`, { tenant });
  log(`powerplatform runs: ${pp.status} ${pp.json?.value?.length ?? JSON.stringify(pp.json).slice(0, 200)} ${pp.ms} ms`);
  save(`${tenant}/runs/${f.name}.runs.pp.json`, pp.json);

  if (!runs.length) continue;
  log('run key paths:', keyPaths(runs, 3).join(', '));
  console.table(runs.slice(0, 5).map((r) => ({
    id: r.name, status: r.properties.status, start: r.properties.startTime, end: r.properties.endTime,
    trigger: r.properties.trigger?.name, code: r.properties.code, err: r.properties.error?.message?.slice(0, 60),
  })));

  const run = runs.find((r) => r.properties.status === 'Failed') ?? runs[0];
  const acts = await getAll(`${base}/runs/${run.name}/actions?${FLOW_V}`, { tenant });
  log(`actions for ${run.name} (${run.properties.status}): ${acts.status} ${acts.items.length}`);
  save(`${tenant}/runs/${f.name}.${run.name}.actions.json`, acts.items);
  log('action key paths:', keyPaths(acts.items, 3).join(', '));
  console.table(acts.items.map((a) => ({
    name: a.name, status: a.properties.status, code: a.properties.code,
    inputs: !!a.properties.inputsLink, outputs: !!a.properties.outputsLink, repeat: a.properties.repetitionCount ?? '',
  })));

  const withOut = acts.items.find((a) => a.properties.outputsLink);
  if (withOut) {
    const io = await req(withOut.properties.outputsLink.uri, { raw: true });
    log(`outputsLink fetch (no auth): ${io.status} ${io.ms} ms ${JSON.stringify(io.json).length} chars`);
  }
  const trig = await req(`${base}/runs/${run.name}/triggers?${FLOW_V}`, { tenant });
  log(`run trigger history: ${trig.status} ${trig.json?.value?.length ?? JSON.stringify(trig.json).slice(0, 120)}`);
}
