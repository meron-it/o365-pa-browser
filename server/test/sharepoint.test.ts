import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { type ConnRefs, displaySite, extractSharePoint } from '@pab/shared';
import * as fx from './fixtures/sharepoint-synthetic.ts';

const bySite = (r: ReturnType<typeof extractSharePoint>) => Object.fromEntries(r.sites.map((s) => [s.display, s]));
const real = (n: string) => JSON.parse(readFileSync(new URL(`./fixtures/${n}.json`, import.meta.url), 'utf8')) as { definition: unknown; connectionReferences: ConnRefs };

describe('SharePoint sites from a flow definition', () => {
  it('literal sites in trigger and nested actions, trimmed and deduped', () => {
    const r = extractSharePoint(fx.literalNewFormat.definition);
    expect(r.tenantRoot).toBe('https://contoso.sharepoint.com');
    const s = bySite(r);
    expect(Object.keys(s).sort()).toEqual(['/sites/Archive', '/sites/HR-Onboarding', '/teams/Finance']);
    expect(s['/sites/HR-Onboarding']!.inTrigger).toBe(true);
    expect(s['/sites/HR-Onboarding']!.operations).toHaveLength(3); // trigger + Get_items + HttpRequest in loop
    expect(s['/teams/Finance']!.operations[0]!.list).toBe('Invoices');
    expect(s['/sites/Archive']!.inTrigger).toBe(false);
  });

  it('old ApiConnection path format', () => {
    const r = extractSharePoint(fx.oldApiConnectionFormat.definition, { connectionReferences: fx.oldApiConnectionFormat.connectionReferences });
    expect(r.sites.map((s) => [s.display, s.operations[0]!.list])).toEqual([['/sites/Legacy', 'Orders']]);
  });

  it('env var, variable and compose resolution; unresolved and dynamic kept', () => {
    const r = extractSharePoint(fx.envVarAndVariable.definition, { envVars: fx.envVarAndVariable.envVars });
    const s = bySite(r);
    expect(s['/sites/Projects']!.via).toEqual(['env var']); // current value wins over default
    expect(s['/sites/FromVariable']!.via).toEqual(['variable']);
    expect(s['/sites/FromCompose']!.via).toEqual(['compose']);
    const dyn = r.sites.filter((x) => !x.site);
    expect(dyn).toHaveLength(2);
    expect(dyn.some((d) => d.via.includes('env var (unresolved)'))).toBe(true);
    expect(dyn.some((d) => d.expr === "@triggerBody()?['site']")).toBe(true);
  });

  it('HTTP action, OneDrive and other tenant hosts', () => {
    const s = bySite(extractSharePoint(fx.httpAndOneDrive.definition, { tenantRoot: 'https://contoso.sharepoint.com' }));
    expect(s['/sites/Api']!.operations[0]!.kind).toBe('http');
    expect(s['my:/personal/jan_contoso_com']).toBeTruthy();
    expect(s['fabrikam.sharepoint.com/sites/Partner']).toBeTruthy();
  });

  it('real Microsoft flows: all SharePoint calls use runtime sites', () => {
    for (const n of ['real-compose-object-dynamic', 'real-compose-expression-dynamic']) {
      const f = real(n);
      const r = extractSharePoint(f.definition, { connectionReferences: f.connectionReferences });
      expect(r.sites.length).toBeGreaterThanOrEqual(1);
      expect(r.sites.every((x) => x.site === null && x.expr)).toBe(true);
      expect(r.sites.reduce((a, x) => a + x.operations.length, 0)).toBeGreaterThan(20);
    }
  });

  it('displaySite', () => {
    expect(displaySite('https://contoso.sharepoint.com', 'https://contoso.sharepoint.com')).toBe('/');
  });
});
