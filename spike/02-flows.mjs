// Probe: flow list variants per environment (unfiltered / personal / team, with and without solution flows).
// Usage: node spike/02-flows.mjs --tenant <tenantId> [--env <envId>]
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { args, getAll, save, keyPaths, log, FLOW, FLOW_V, OUT } from './lib.mjs';

const { tenant, env } = args();
const envs = env
  ? [{ id: env }]
  : JSON.parse(readFileSync(join(OUT, tenant, 'environments.summary.json'), 'utf8'));

const VARIANTS = {
  all: '',
  personal: "&$filter=search('personal')",
  team: "&$filter=search('team')",
  all_sol: '&include=includeSolutionCloudFlows',
  personal_sol: "&$filter=search('personal')&include=includeSolutionCloudFlows",
  team_sol: "&$filter=search('team')&include=includeSolutionCloudFlows",
};

for (const e of envs) {
  log(`\n=== ${e.name ?? e.id} (${e.id})`);
  const sets = {};
  for (const [k, q] of Object.entries(VARIANTS)) {
    const r = await getAll(`${FLOW}/environments/${e.id}/flows?${FLOW_V}${q}`, { tenant });
    sets[k] = r.items;
    log(`${k.padEnd(13)} ${r.status} ${String(r.items.length).padStart(4)} flows  ${r.pages} page(s) ${r.ms} ms${r.ok ? '' : ' ' + JSON.stringify(r.error).slice(0, 200)}`);
    save(`${tenant}/flows/${e.id}.${k}.json`, r.items);
  }

  const ids = (k) => new Set(sets[k].map((f) => f.name));
  const merged = new Map();
  for (const k of ['personal_sol', 'team_sol', 'all_sol']) for (const f of sets[k]) merged.set(f.name, f);
  log(`merged personal_sol+team_sol+all_sol: ${merged.size} unique`);
  const inAllSolNotPT = [...ids('all_sol')].filter((i) => !ids('personal_sol').has(i) && !ids('team_sol').has(i));
  const inPTNotAllSol = [...new Set([...ids('personal_sol'), ...ids('team_sol')])].filter((i) => !ids('all_sol').has(i));
  const solOnly = [...ids('all_sol')].filter((i) => !ids('all').has(i));
  log(`in all_sol but not personal/team: ${inAllSolNotPT.length}; in personal/team but not all_sol: ${inPTNotAllSol.length}; solution-only (all_sol minus all): ${solOnly.length}`);

  const list = [...merged.values()];
  if (list.length) {
    log('key paths:', keyPaths(list, 3).join(', '));
    const pick = (f) => ({
      id: f.name,
      name: f.properties?.displayName,
      state: f.properties?.state,
      modified: f.properties?.lastModifiedTime,
      trigger: f.properties?.definitionSummary?.triggers?.[0]?.type + '/' + (f.properties?.definitionSummary?.triggers?.[0]?.kind ?? ''),
      solution: f.properties?.workflowEntityId ? 'wfEntity' : '',
      role: [ids('personal_sol').has(f.name) && 'P', ids('team_sol').has(f.name) && 'T'].filter(Boolean).join(''),
    });
    console.table(list.slice(0, 15).map(pick));
  }
}
