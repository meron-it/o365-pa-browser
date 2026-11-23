// node --test spike/
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { extractSharePoint, displaySite } from './sp-extract.mjs';
import * as fx from './fixtures/synthetic.mjs';

const bySite = (r) => Object.fromEntries(r.sites.map((s) => [s.display, s]));
const real = (n) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url)));

test('literal sites in trigger and nested actions, trimmed and deduped', () => {
  const r = extractSharePoint(fx.literalNewFormat.definition);
  assert.equal(r.tenantRoot, 'https://contoso.sharepoint.com');
  const s = bySite(r);
  assert.deepEqual(Object.keys(s).sort(), ['/sites/Archive', '/sites/HR-Onboarding', '/teams/Finance']);
  assert.equal(s['/sites/HR-Onboarding'].inTrigger, true);
  assert.equal(s['/sites/HR-Onboarding'].operations.length, 3); // trigger + Get_items + HttpRequest in loop
  assert.equal(s['/teams/Finance'].operations[0].list, 'Invoices');
  assert.equal(s['/sites/Archive'].inTrigger, false);
});

test('old ApiConnection path format', () => {
  const r = extractSharePoint(fx.oldApiConnectionFormat.definition, { connectionReferences: fx.oldApiConnectionFormat.connectionReferences });
  assert.deepEqual(r.sites.map((s) => [s.display, s.operations[0].list]), [['/sites/Legacy', 'Orders']]);
});

test('env var, variable and compose resolution; unresolved and dynamic kept', () => {
  const r = extractSharePoint(fx.envVarAndVariable.definition, { envVars: fx.envVarAndVariable.envVars });
  const s = bySite(r);
  assert.deepEqual(s['/sites/Projects'].via, ['env var']); // current value wins over default
  assert.deepEqual(s['/sites/FromVariable'].via, ['variable']);
  assert.deepEqual(s['/sites/FromCompose'].via, ['compose']);
  const dyn = r.sites.filter((x) => !x.site);
  assert.equal(dyn.length, 2);
  assert.ok(dyn.some((d) => d.via.includes('env var (unresolved)')));
  assert.ok(dyn.some((d) => d.expr === "@triggerBody()?['site']"));
});

test('HTTP action, OneDrive and other tenant hosts', () => {
  const r = extractSharePoint(fx.httpAndOneDrive.definition, { tenantRoot: 'https://contoso.sharepoint.com' });
  const s = bySite(r);
  assert.equal(s['/sites/Api'].operations[0].kind, 'http');
  assert.ok(s['my:/personal/jan_contoso_com']);
  assert.ok(s['fabrikam.sharepoint.com/sites/Partner']);
});

test('real Microsoft flows: all SharePoint calls use runtime sites', () => {
  for (const n of ['real-compose-object-dynamic', 'real-compose-expression-dynamic']) {
    const f = real(n);
    const r = extractSharePoint(f.definition, { connectionReferences: f.connectionReferences });
    assert.ok(r.sites.length >= 1);
    assert.ok(r.sites.every((x) => x.site === null && x.expr));
    assert.ok(r.sites.reduce((a, x) => a + x.operations.length, 0) > 20);
  }
});

test('displaySite', () => {
  assert.equal(displaySite('https://contoso.sharepoint.com', 'https://contoso.sharepoint.com'), '/');
});
