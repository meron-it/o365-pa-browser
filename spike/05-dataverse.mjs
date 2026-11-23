// Probe: Dataverse — cloud flows (workflows category 5), solution membership, environment variables.
// Usage: node spike/05-dataverse.mjs --tenant <t> --env <envId>
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { args, getAll, save, log, OUT } from './lib.mjs';

const { tenant, env } = args();
const envs = JSON.parse(readFileSync(join(OUT, tenant, 'environments.summary.json'), 'utf8'));
const org = envs.find((e) => e.id === env)?.dataverse?.replace(/\/$/, '');
if (!org) throw new Error('No Dataverse for this environment');
const api = `${org}/api/data/v9.2`;
const o = { tenant };

const wf = await getAll(`${api}/workflows?$select=workflowid,workflowidunique,name,statecode,statuscode,modifiedon,ismanaged,_ownerid_value,resourceid&$filter=category eq 5`, o);
log(`workflows (category 5): ${wf.status} ${wf.items.length} ${wf.ms} ms${wf.ok ? '' : ' ' + JSON.stringify(wf.error).slice(0, 200)}`);
save(`${tenant}/dv/${env}.workflows.json`, wf.items);
console.table(wf.items.slice(0, 10).map((w) => ({ id: w.workflowid, resourceid: w.resourceid, name: w.name?.slice(0, 50), state: w.statecode, managed: w.ismanaged })));

// componenttype 29 = Workflow
const comps = await getAll(`${api}/solutioncomponents?$select=objectid,_solutionid_value&$filter=componenttype eq 29`, o);
log(`solutioncomponents (type 29): ${comps.status} ${comps.items.length} ${comps.ms} ms`);
const sols = await getAll(`${api}/solutions?$select=solutionid,friendlyname,uniquename,ismanaged,isvisible`, o);
log(`solutions: ${sols.status} ${sols.items.length}`);
save(`${tenant}/dv/${env}.solutions.json`, sols.items);
const solById = Object.fromEntries(sols.items.map((s) => [s.solutionid, s]));

const SYSTEM = new Set(['Default', 'Active', 'Basic', 'System']);
const byFlow = {};
for (const c of comps.items) {
  const s = solById[c._solutionid_value];
  // Keep hidden solutions (first-party managed ones like msdyn_* are isvisible=false) but mark them.
  if (!s || SYSTEM.has(s.uniquename)) continue;
  (byFlow[c.objectid] ??= []).push(`${s.friendlyname} (${s.uniquename}${s.ismanaged ? ', managed' : ''}${s.isvisible ? '' : ', hidden'})`);
}
log('\nflow -> solutions (system solutions removed):');
for (const w of wf.items) log(`  ${w.name?.slice(0, 60).padEnd(60)} ${(byFlow[w.workflowid] ?? ['—']).join('; ')}`);

// Same in one call via the solution component expand, as an alternative.
const evd = await getAll(`${api}/environmentvariabledefinitions?$select=schemaname,displayname,type,defaultvalue&$expand=environmentvariabledefinition_environmentvariablevalue($select=value)`, o);
log(`\nenvironment variables: ${evd.status} ${evd.items.length}`);
for (const d of evd.items.slice(0, 20))
  log(`  ${d.schemaname} type=${d.type} default=${String(d.defaultvalue ?? '').slice(0, 60)} value=${String(d.environmentvariabledefinition_environmentvariablevalue?.[0]?.value ?? '').slice(0, 60)}`);
save(`${tenant}/dv/${env}.envvars.json`, evd.items);
