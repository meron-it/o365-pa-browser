import { describe, expect, it, vi } from 'vitest';
import type { Tenant } from '@pab/shared';
import { buildApp } from '../src/app.ts';
import { parseAzError } from '../src/auth/az.ts';
import type { Auth } from '../src/auth/index.ts';
import { AuthRequiredError } from '../src/auth/types.ts';
import { FAILURE_BACKOFF_MS, SwrCache } from '../src/cache.ts';
import { openDb } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { PaClient } from '../src/pa/client.ts';
import { mapEnvironment } from '../src/pa/environments.ts';
import { fetchFlows, mapFlow } from '../src/pa/flows.ts';
import { fetchSolutions } from '../src/pa/solutions.ts';
import { compileRules, resolveProject } from '@pab/shared';

const TENANT = '7198160c-1fdf-4552-a825-9f2ddab1ee96';
const TOKEN = 'x'.repeat(43);
const PORT = 4999;
const base = `http://127.0.0.1:${PORT}`;

function fakeAuth(opts: { fail?: boolean } = {}): Auth {
  return {
    getToken: async () => {
      if (opts.fail) throw new AuthRequiredError('Not logged in', 'az-login', 'az login --tenant x');
      return { token: 'tok', expiresOn: Date.now() + 3600_000, account: 'me@test' };
    },
    status: async (t: Tenant) => (opts.fail
      ? { tenantId: t.id, signedIn: false, error: 'Not logged in', action: 'az-login', hint: 'az login' }
      : { tenantId: t.id, signedIn: true, account: 'me@test' }),
    login: async () => ({ command: 'az login' }),
    logout: async () => {},
    az: { clear: () => {} },
  } as unknown as Auth;
}

const envResponse = {
  value: [
    { name: 'env-b', location: 'europe', properties: { displayName: 'Bravo', isDefault: false } },
    { name: 'Default-x', location: 'europe', properties: { displayName: 'Default env', isDefault: true, linkedEnvironmentMetadata: { instanceUrl: 'https://org.crm4.dynamics.com/' } } },
  ],
};

async function setup(opts: { fail?: boolean; fetchImpl?: typeof fetch } = {}) {
  const db = openDb(':memory:');
  const fetchImpl = opts.fetchImpl ?? (vi.fn(async () => new Response(JSON.stringify(envResponse), { status: 200 })) as unknown as typeof fetch);
  const { app, ctx } = await buildApp({ db, sessionToken: TOKEN, port: PORT, msalCachePath: '/dev/null', auth: fakeAuth(opts), fetchImpl });
  const inject = (method: string, url: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.inject({ method: method as 'GET', url, payload: body as object, headers: { host: `127.0.0.1:${PORT}`, cookie: `pab_session=${TOKEN}`, ...headers } });
  return { app, ctx, inject, fetchImpl };
}

describe('security', () => {
  it('rejects requests without a session cookie', async () => {
    const { app } = await setup();
    const r = await app.inject({ url: '/api/tenants', headers: { host: `127.0.0.1:${PORT}` } });
    expect(r.statusCode).toBe(401);
  });
  it('rejects foreign Host (DNS rebinding) and foreign Origin', async () => {
    const { inject } = await setup();
    expect((await inject('GET', '/api/health', undefined, { host: 'evil.example:4999' })).statusCode).toBe(421);
    expect((await inject('GET', '/api/tenants', undefined, { origin: 'https://evil.example' })).statusCode).toBe(403);
    expect((await inject('GET', '/api/tenants', undefined, { origin: base })).statusCode).toBe(200);
  });
  it('redirects localhost to 127.0.0.1 so the cookie host is always the same', async () => {
    const { app } = await setup();
    const r = await app.inject({ url: '/settings/tenants?x=1', headers: { host: `localhost:${PORT}` } });
    expect(r.statusCode).toBe(302);
    expect(r.headers.location).toBe(`http://127.0.0.1:${PORT}/settings/tenants?x=1`);
  });
  it('launch URL sets the cookie and redirects; wrong token is refused', async () => {
    const { app } = await setup();
    const ok = await app.inject({ url: `/api/session?token=${TOKEN}`, headers: { host: `127.0.0.1:${PORT}` } });
    expect(ok.statusCode).toBe(302);
    expect(String(ok.headers['set-cookie'])).toContain('HttpOnly');
    expect(String(ok.headers['set-cookie'])).toMatch(/Max-Age=34560000/); // survives browser restarts
    const bad = await app.inject({ url: `/api/session?token=${'y'.repeat(43)}`, headers: { host: `127.0.0.1:${PORT}` } });
    expect(bad.statusCode).toBe(401);
  });
});

describe('tenants', () => {
  it('creates read-only by default, rejects duplicates and invalid input', async () => {
    const { inject } = await setup();
    const r = await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    expect(r.statusCode).toBe(201);
    expect(r.json().readOnly).toBe(true);
    expect((await inject('POST', '/api/tenants', { id: TENANT, label: 'Again', authMode: 'az' })).statusCode).toBe(409);
    const bad = await inject('POST', '/api/tenants', { id: 'nope', label: 'X', authMode: 'msal' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error).toMatch(/GUID/);
    expect(bad.json().error).toMatch(/client id/);
  });
  it('updates and deletes, and clears that tenant\'s cache', async () => {
    const { inject, ctx } = await setup();
    await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    expect((await inject('PATCH', `/api/tenants/${TENANT}`, { readOnly: false, label: 'Meron BV' })).json()).toMatchObject({ readOnly: false, label: 'Meron BV' });
    await ctx.cache.refresh({ key: `environments:${TENANT}`, tenantId: TENANT, ttl: 60, fetch: async () => [] });
    expect((await inject('DELETE', `/api/tenants/${TENANT}`)).statusCode).toBe(204);
    expect(ctx.db.prepare('SELECT count(*) n FROM cache').get()).toEqual({ n: 0 });
    expect((await inject('GET', `/api/tenants/${TENANT}/auth`)).statusCode).toBe(404);
  });
});

describe('environments (stale-while-revalidate)', () => {
  it('first call returns empty + refreshing, then data once the refresh lands', async () => {
    const { inject, ctx } = await setup();
    await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    const events: string[] = [];
    ctx.bus.on((e) => events.push(e.type));

    const first = (await inject('GET', `/api/tenants/${TENANT}/environments`)).json();
    expect(first).toMatchObject({ data: null, refreshing: true, stale: true });
    await vi.waitFor(() => expect(events).toContain('cache-updated'));

    const second = (await inject('GET', `/api/tenants/${TENANT}/environments`)).json();
    expect(second.stale).toBe(false);
    expect(second.data.map((e: { name: string }) => e.name)).toEqual(['Default env', 'Bravo']); // default first
    expect(second.data[0].dataverseUrl).toBe('https://org.crm4.dynamics.com');
  });
});

describe('SwrCache', () => {
  it('dedupes concurrent refreshes', async () => {
    const cache = new SwrCache(openDb(':memory:'), new EventBus());
    let calls = 0;
    const fetch = async () => { calls++; await new Promise((r) => setTimeout(r, 10)); return 1; };
    await Promise.all([1, 2, 3].map(() => cache.refresh({ key: 'k', tenantId: 't', ttl: 60, fetch })));
    expect(calls).toBe(1);
  });

  it('keeps old data on failure and backs off automatic retries, but not forced ones', async () => {
    let now = Date.parse('2026-01-01T00:00:00Z');
    const cache = new SwrCache(openDb(':memory:'), new EventBus(), () => now);
    await cache.refresh({ key: 'k', tenantId: 't', ttl: 60, fetch: async () => 'old' });
    now += 120_000; // stale
    const failing = vi.fn(async () => { throw new Error('boom'); });
    cache.get({ key: 'k', tenantId: 't', ttl: 60, fetch: failing });
    await vi.waitFor(() => expect(cache.isRefreshing('k')).toBe(false));
    const after = cache.get({ key: 'k', tenantId: 't', ttl: 60, fetch: failing });
    expect(after).toMatchObject({ data: 'old', stale: true, error: 'boom' });
    expect(failing).toHaveBeenCalledTimes(1); // backing off: no second automatic try
    cache.get({ key: 'k', tenantId: 't', ttl: 60, fetch: failing, force: true });
    expect(failing).toHaveBeenCalledTimes(2);
    await vi.waitFor(() => expect(cache.isRefreshing('k')).toBe(false));
    now += FAILURE_BACKOFF_MS + 1;
    cache.get({ key: 'k', tenantId: 't', ttl: 60, fetch: failing });
    expect(failing).toHaveBeenCalledTimes(3);
  });
});

describe('PaClient', () => {
  it('retries 429 using Retry-After, follows nextLink', async () => {
    const responses = [
      new Response('', { status: 429, headers: { 'retry-after': '0' } }),
      new Response(JSON.stringify({ value: [1], nextLink: 'https://api.flow.microsoft.com/next' }), { status: 200 }),
      new Response(JSON.stringify({ value: [2] }), { status: 200 }),
    ];
    const fetchImpl = vi.fn(async () => responses.shift()!) as unknown as typeof fetch;
    const client = new PaClient(fakeAuth(), fetchImpl);
    const t = { id: TENANT } as Tenant;
    expect(await client.getAll(t, 'https://api.flow.microsoft.com/x')).toEqual([1, 2]);
    expect(fetchImpl).toHaveBeenCalledTimes(3);
  });
  it('turns API errors into readable messages', async () => {
    const fetchImpl = (async () => new Response(JSON.stringify({ error: { code: 'Forbidden', message: 'No access' } }), { status: 403 })) as unknown as typeof fetch;
    const client = new PaClient(fakeAuth(), fetchImpl);
    await expect(client.request({ id: TENANT } as Tenant, 'https://api.flow.microsoft.com/x')).rejects.toThrow('403 Forbidden No access');
  });
});

describe('parseAzError', () => {
  it('prefers AADSTS messages', () => {
    const s = "ERROR: The command failed with an unexpected error. Here is the traceback:\nERROR: AADSTS50020: User account 'x' does not exist in tenant 'Y'. Trace ID: abc\nTraceback...";
    expect(parseAzError(s)).toBe("AADSTS50020: User account 'x' does not exist in tenant 'Y'.");
  });
  it('skips the generic traceback line', () => {
    expect(parseAzError('ERROR: The command failed with an unexpected error. Here is the traceback:\nERROR: Something specific\n')).toBe('Something specific');
  });
  it('handles "please run az login"', () => {
    expect(parseAzError("Please run 'az login' to setup account.")).toBe('Not logged in to az for this tenant.');
  });
});

describe('mapEnvironment', () => {
  it('maps the Flow API shape', () => {
    expect(mapEnvironment({ name: 'e1', properties: { displayName: 'E1', environmentSku: 'Sandbox' } })).toMatchObject({ id: 'e1', name: 'E1', sku: 'Sandbox', isDefault: false, dataverseUrl: null });
  });
});

describe('flows', () => {
  const ME = 'aaaa-me';
  const raw = (id: string, owner: string, extra: object = {}) => ({
    name: id,
    properties: {
      displayName: `Flow ${id}`, state: 'Started', flowSuspensionReason: 'None', owningUser: { azureActiveDirectoryObjectId: owner },
      definitionSummary: {
        triggers: [{ type: 'OpenApiConnection', kind: 'Http', api: { name: 'shared_sharepointonline', properties: { displayName: 'SharePoint' } } }],
        actions: [{ type: 'OpenApiConnection', api: { name: 'shared_office365' } }, { type: 'OpenApiConnection', api: { name: 'shared_sharepointonline' } }],
      },
      ...extra,
    },
  });

  it('maps trigger, connectors and suspension', () => {
    const f = mapFlow(raw('f1', 'other', { flowSuspensionReason: 'LicenseLost' }) as never, 'env', { myOid: ME, inPersonal: false });
    expect(f).toMatchObject({ id: 'f1', name: 'Flow f1', trigger: 'OpenApiConnection/Http', triggerConnector: 'SharePoint', suspensionReason: 'LicenseLost', mine: false });
    expect(f.connectors.map((c) => c.displayName)).toEqual(['office365', 'SharePoint']);
  });

  it('merges personal and team lists by id and marks ownership', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      const personal = decodeURIComponent(url).includes("search('personal')");
      const value = personal ? [raw('p1', ME)] : [raw('p1', ME), raw('t1', ME.toUpperCase()), raw('t2', 'someone-else')];
      return new Response(JSON.stringify({ value }), { status: 200 });
    }) as unknown as typeof fetch;
    const auth = fakeAuth();
    const getToken = auth.getToken;
    auth.getToken = async (...a) => ({ ...(await getToken(...a)), oid: ME });
    const flows = await fetchFlows(new PaClient(auth, fetchImpl), auth, { id: TENANT } as Tenant, 'env');
    expect(flows.map((f) => [f.id, f.mine])).toEqual([['p1', true], ['t1', true], ['t2', false]]);
  });
});

describe('projects and metadata', () => {
  const T = `/api/tenants/${TENANT}`;
  async function withTenant() {
    const s = await setup();
    await s.inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    return s;
  }

  it('creates projects and rules, rejects duplicates and bad patterns', async () => {
    const { inject } = await withTenant();
    const p = (await inject('POST', `${T}/projects`, { name: 'ACME', color: '#0f6cbd' })).json();
    expect((await inject('POST', `${T}/projects`, { name: 'acme', color: '#0f6cbd' })).statusCode).toBe(409);
    expect((await inject('POST', `${T}/rules`, { projectId: p.id, pattern: '([' })).statusCode).toBe(400);
    expect((await inject('POST', `${T}/rules`, { projectId: 'nope', pattern: '^ACME' })).statusCode).toBe(404);
    const r = await inject('POST', `${T}/rules`, { projectId: p.id, pattern: '^ACME' });
    expect(r.statusCode).toBe(201);
    expect((await inject('GET', `${T}/metadata`)).json()).toMatchObject({ projects: [{ name: 'ACME' }], rules: [{ pattern: '^ACME', priority: 0 }], assignments: {} });
  });

  it('assigns flows and returns the changes that undo it', async () => {
    const { inject } = await withTenant();
    const a = (await inject('POST', `${T}/projects`, { name: 'A', color: '#0f6cbd' })).json();
    const b = (await inject('POST', `${T}/projects`, { name: 'B', color: '#0f6cbd' })).json();
    await inject('PUT', `${T}/assignments`, [{ flowId: 'f1', projectId: a.id }]);
    const { undo } = (await inject('PUT', `${T}/assignments`, [{ flowId: 'f1', projectId: b.id }, { flowId: 'f2', projectId: null }, { flowId: 'f3', projectId: 'gone' }])).json();
    expect(undo).toEqual([{ flowId: 'f1', projectId: a.id }, { flowId: 'f2', auto: true }]);
    expect((await inject('GET', `${T}/metadata`)).json().assignments).toEqual({ f1: b.id, f2: null });
    await inject('PUT', `${T}/assignments`, undo);
    expect((await inject('GET', `${T}/metadata`)).json().assignments).toEqual({ f1: a.id });
  });

  it('deleting a project drops its rules and assignments; deleting the tenant drops everything', async () => {
    const { inject, ctx } = await withTenant();
    const p = (await inject('POST', `${T}/projects`, { name: 'A', color: '#0f6cbd' })).json();
    await inject('POST', `${T}/rules`, { projectId: p.id, pattern: '^A' });
    await inject('PUT', `${T}/assignments`, [{ flowId: 'f1', projectId: p.id }, { flowId: 'f2', projectId: null }]);
    expect((await inject('DELETE', `${T}/projects/${p.id}`)).statusCode).toBe(204);
    expect((await inject('GET', `${T}/metadata`)).json()).toEqual({ projects: [], rules: [], assignments: { f2: null } });
    await inject('DELETE', T);
    expect(ctx.db.prepare('SELECT count(*) n FROM flow_projects').get()).toEqual({ n: 0 });
  });

  it('exports and imports a backup', async () => {
    const { inject } = await withTenant();
    const p = (await inject('POST', `${T}/projects`, { name: 'A', color: '#0f6cbd' })).json();
    await inject('POST', `${T}/rules`, { projectId: p.id, pattern: '^A' });
    await inject('PUT', `${T}/assignments`, [{ flowId: 'f1', projectId: p.id }]);
    const backup = (await inject('GET', `${T}/metadata/export`)).json();
    await inject('DELETE', `${T}/projects/${p.id}`);
    const restored = (await inject('POST', `${T}/metadata/import`, { ...backup, rules: [...backup.rules, { id: 'x', projectId: 'missing', pattern: 'y', priority: 0 }] })).json();
    expect(restored).toMatchObject({ projects: [{ id: p.id, name: 'A' }], rules: [{ pattern: '^A' }], assignments: { f1: p.id } });
    expect(restored.rules).toHaveLength(1);
    expect((await inject('POST', `${T}/metadata/import`, { version: 2 })).statusCode).toBe(400);
  });

  it('resolves projects: manual beats rules, null opts out, first rule by priority wins', () => {
    const compiled = compileRules([
      { id: 'r2', projectId: 'p2', pattern: 'sync', priority: 1 },
      { id: 'r1', projectId: 'p1', pattern: '^acme', priority: 0 },
      { id: 'bad', projectId: 'p3', pattern: '(', priority: -1 },
    ]);
    const meta = { assignments: { m1: 'p9', m2: null } as Record<string, string | null> };
    expect(resolveProject({ id: 'x', name: 'ACME invoice sync' }, meta, compiled)).toEqual({ projectId: 'p1', source: 'rule', ruleId: 'r1' });
    expect(resolveProject({ id: 'm1', name: 'ACME' }, meta, compiled)).toEqual({ projectId: 'p9', source: 'manual', ruleId: 'r1' });
    expect(resolveProject({ id: 'm2', name: 'ACME' }, meta, compiled)).toMatchObject({ projectId: null, source: 'manual' });
    expect(resolveProject({ id: 'y', name: 'Other' }, meta, compiled)).toEqual({ projectId: null, source: null });
  });
});

describe('fetchSolutions', () => {
  it('maps flows to solutions and drops system solutions', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      const value = decodeURIComponent(url).includes('solutioncomponents')
        ? [{ objectid: 'w1', _solutionid_value: 's1' }, { objectid: 'w1', _solutionid_value: 'def' }, { objectid: 'w2', _solutionid_value: 'def' }]
        : [
            { solutionid: 's1', friendlyname: 'Invoices', uniquename: 'invoices', ismanaged: false, isvisible: true },
            { solutionid: 'def', friendlyname: 'Default Solution', uniquename: 'Default', ismanaged: false, isvisible: true },
            { solutionid: 's2', friendlyname: 'Empty', uniquename: 'empty', ismanaged: true, isvisible: true },
          ];
      return new Response(JSON.stringify({ value }), { status: 200 });
    }) as unknown as typeof fetch;
    const r = await fetchSolutions(new PaClient(fakeAuth(), fetchImpl), { id: TENANT } as Tenant, 'https://org.crm4.dynamics.com/');
    expect(r).toEqual({ solutions: [{ id: 's1', name: 'Invoices', uniqueName: 'invoices', isManaged: false, isVisible: true }], byFlow: { w1: ['s1'] } });
    expect(String((fetchImpl as unknown as { mock: { calls: string[][] } }).mock.calls[0]![0])).toMatch(/^https:\/\/org\.crm4\.dynamics\.com\/api\/data\/v9\.2\//);
  });
});
