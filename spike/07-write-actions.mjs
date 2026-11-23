// Probe: create empty flow, rename (partial PATCH), stop/start, copy, "save as" endpoint, delete.
// WRITES TO THE TENANT. Only creates and deletes its own throwaway flows (name starts with "zz-pa-browser-probe").
// Usage: node spike/07-write-actions.mjs --tenant <t> --env <envId> --yes [--keep]
import { args, req, save, log, FLOW, FLOW_V } from './lib.mjs';

const { tenant, env, yes, keep } = args();
if (!yes) { log('Refusing to run without --yes (this creates, renames, copies and deletes throwaway flows).'); process.exit(1); }

const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const NAME = `zz-pa-browser-probe ${stamp}`;
const base = `${FLOW}/environments/${env}/flows`;
const step = (label, r) => { log(`${label.padEnd(28)} ${r.status} ${r.ms} ms ${r.ok ? '' : JSON.stringify(r.json).slice(0, 300)}`); return r; };
const created = [];

const emptyDefinition = {
  $schema: 'https://schema.management.azure.com/providers/Microsoft.Logic/schemas/2016-06-01/workflowdefinition.json#',
  contentVersion: '1.0.0.0',
  parameters: { $connections: { defaultValue: {}, type: 'Object' }, $authentication: { defaultValue: {}, type: 'SecureObject' } },
  triggers: { manual: { type: 'Request', kind: 'Button', inputs: { schema: { type: 'object', properties: {}, required: [] } } } },
  actions: {},
};

try {
  // 1. Create (state Stopped)
  const c = step('create (empty, stopped)', await req(`${base}?${FLOW_V}`, {
    tenant, method: 'POST',
    body: { properties: { displayName: NAME, definition: emptyDefinition, connectionReferences: {}, state: 'Stopped' } },
  }));
  save(`${tenant}/write/create.json`, c.json);
  if (!c.ok) throw new Error('create failed');
  const id = c.json.name; created.push(id);
  log(`  created ${id} state=${c.json.properties?.state} workflowEntityId=${c.json.properties?.workflowEntityId ?? '—'}`);

  // 2. Rename with a partial PATCH (displayName only)
  const r1 = step('rename (PATCH displayName)', await req(`${base}/${id}?${FLOW_V}`, { tenant, method: 'PATCH', body: { properties: { displayName: `${NAME} renamed` } } }));
  save(`${tenant}/write/rename-partial.json`, r1.json);
  const g1 = await req(`${base}/${id}?${FLOW_V}`, { tenant });
  log(`  name now: ${g1.json?.properties?.displayName} | trigger kept: ${!!g1.json?.properties?.definition?.triggers?.manual}`);
  if (!r1.ok) {
    // Fallback: send the definition back with the new name
    const r2 = step('rename (PATCH with definition)', await req(`${base}/${id}?${FLOW_V}`, {
      tenant, method: 'PATCH', body: { properties: { displayName: `${NAME} renamed`, definition: g1.json.properties.definition, connectionReferences: {} } },
    }));
    save(`${tenant}/write/rename-full.json`, r2.json);
  }

  // 3. Start / stop
  step('start', await req(`${base}/${id}/start?${FLOW_V}`, { tenant, method: 'POST' }));
  log(`  state: ${(await req(`${base}/${id}?${FLOW_V}`, { tenant })).json?.properties?.state}`);
  step('stop', await req(`${base}/${id}/stop?${FLOW_V}`, { tenant, method: 'POST' }));
  log(`  state: ${(await req(`${base}/${id}?${FLOW_V}`, { tenant })).json?.properties?.state}`);

  // 4. Copy via GET + POST
  const src = (await req(`${base}/${id}?${FLOW_V}`, { tenant })).json;
  const cp = step('copy (GET + POST)', await req(`${base}?${FLOW_V}`, {
    tenant, method: 'POST',
    body: { properties: { displayName: `${NAME} copy`, definition: src.properties.definition, connectionReferences: src.properties.connectionReferences ?? {}, state: 'Stopped' } },
  }));
  if (cp.ok) created.push(cp.json.name);

  // 5. Is there a built-in copy / save-as endpoint? (guesses; record status only)
  for (const path of ['saveAs', 'copy']) {
    const r = step(`POST .../${path}`, await req(`${base}/${id}/${path}?${FLOW_V}`, { tenant, method: 'POST', body: { properties: { displayName: `${NAME} ${path}` } } }));
    if (r.ok && r.json?.name) created.push(r.json.name);
  }
} catch (e) {
  log('ERROR', e.message);
} finally {
  if (keep) log(`--keep: leaving ${created.join(', ')}`);
  else for (const id of created) step(`delete ${id.slice(0, 8)}`, await req(`${base}/${id}?${FLOW_V}`, { tenant, method: 'DELETE' }));
}
