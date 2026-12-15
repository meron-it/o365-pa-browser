import { describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import type { Tenant } from '@pab/shared';
import { buildApp } from '../src/app.ts';
import { azEnv, azLoginCommand, parseAzError } from '../src/auth/az.ts';
import { homedir } from 'node:os';
import type { Auth } from '../src/auth/index.ts';
import { AuthRequiredError } from '../src/auth/types.ts';
import { FAILURE_BACKOFF_MS, SwrCache } from '../src/cache.ts';
import { openDb } from '../src/db.ts';
import { EventBus } from '../src/events.ts';
import { PaClient } from '../src/pa/client.ts';
import { mapEnvironment } from '../src/pa/environments.ts';
import { fetchFlows, mapFlow } from '../src/pa/flows.ts';
import { fetchSolutions } from '../src/pa/solutions.ts';
import { buildActionTree, compileRules, healthFromRuns, resolveProject, walk, type RunSummary } from '@pab/shared';
import { envDataHost, fetchRunDetail, fetchRunIo, isIoHost, mapRepetition, mapRun } from '../src/pa/runs.ts';
import { mapConnections, recurrenceOf } from '../src/pa/detail.ts';
import { mapConnection } from '../src/pa/connections.ts';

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
  it('health reports the root package version', async () => {
    const { inject } = await setup();
    const root = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as { version: string };
    expect((await inject('GET', '/api/health')).json()).toMatchObject({ ok: true, version: root.version });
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
  it('creates read-only by default, a second login on the same tenant, and rejects invalid input', async () => {
    const { inject } = await setup();
    const r = await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    expect(r.statusCode).toBe(201);
    expect(r.json()).toMatchObject({ id: TENANT, entraId: TENANT, readOnly: true });
    // Same Entra tenant again: its own local id (own cache and projects), signing in to the same tenant
    const second = await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron (other user)', authMode: 'az', azConfigDir: '~/.azure-2' });
    expect(second.statusCode).toBe(201);
    expect(second.json().id).not.toBe(TENANT);
    expect(second.json().entraId).toBe(TENANT);
    expect(azLoginCommand(second.json())).toBe(`AZURE_CONFIG_DIR=~/.azure-2 az login --tenant ${TENANT} --allow-no-subscriptions`);
    expect((await inject('GET', '/api/tenants')).json()).toHaveLength(2);
    expect(azEnv('~/.azure-2').AZURE_CONFIG_DIR).toBe(`${homedir()}/.azure-2`);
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
    expect((await inject('GET', `${T}/metadata`)).json()).toEqual({ projects: [], rules: [], assignments: { f2: null }, deprecated: {} });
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

describe('deprecation', () => {
  const T = `/api/tenants/${TENANT}`;
  it('marks, keeps the date on note changes, undoes and exports', async () => {
    const { inject } = await setup();
    await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    const first = (await inject('PUT', `${T}/deprecated`, [{ flowId: 'f1', deprecated: true, note: 'replaced by f2' }])).json();
    expect(first.undo).toEqual([{ flowId: 'f1', deprecated: false }]);
    const at = (await inject('GET', `${T}/metadata`)).json().deprecated.f1.at;
    const second = (await inject('PUT', `${T}/deprecated`, [{ flowId: 'f1', deprecated: true, note: 'new note' }])).json();
    expect(second.undo).toEqual([{ flowId: 'f1', deprecated: true, note: 'replaced by f2', at }]);
    expect((await inject('GET', `${T}/metadata`)).json().deprecated).toEqual({ f1: { at, note: 'new note' } });
    expect((await inject('GET', `${T}/metadata/export`)).json().deprecated.f1.note).toBe('new note');
    // Undoing an unmark brings the original date back
    const unmark = (await inject('PUT', `${T}/deprecated`, [{ flowId: 'f1', deprecated: false }])).json();
    await inject('PUT', `${T}/deprecated`, unmark.undo);
    expect((await inject('GET', `${T}/metadata`)).json().deprecated).toEqual({ f1: { at, note: 'new note' } });
    await inject('PUT', `${T}/deprecated`, first.undo);
    expect((await inject('GET', `${T}/metadata`)).json().deprecated).toEqual({});
  });
});

describe('runs', () => {
  const run = (id: string, status: string) => ({ name: id, properties: { status, startTime: `2026-11-2${id.length}T10:00:00Z`, trigger: { name: 'manual' } } });

  it('maps runs and puts the trigger first in the action list', async () => {
    expect(mapRun({ name: 'r1', properties: { status: 'Failed', startTime: 't', code: 'ActionFailed' } })).toMatchObject({ id: 'r1', status: 'Failed', errorCode: 'ActionFailed' });
    const fetchImpl = vi.fn(async (url: string) => {
      const body = url.includes('/actions?')
        ? { value: [{ name: 'Compose', properties: { status: 'Failed', error: { code: 'X', message: 'boom' }, inputsLink: { uri: 'https://prod-1.westeurope.logic.azure.com/a' } } }] }
        : { name: 'r1', properties: { status: 'Failed', startTime: 't', trigger: { name: 'manual', status: 'Succeeded', outputsLink: { uri: 'https://x.logic.azure.com/o' } } } };
      return new Response(JSON.stringify(body), { status: 200 });
    }) as unknown as typeof fetch;
    const d = await fetchRunDetail(new PaClient(fakeAuth(), fetchImpl), { id: TENANT } as Tenant, 'env', 'flow', 'r1');
    expect(d.actions).toEqual([
      expect.objectContaining({ name: 'manual', isTrigger: true, hasOutputs: true, hasInputs: false }),
      expect.objectContaining({ name: 'Compose', status: 'Failed', errorMessage: 'boom', hasInputs: true }),
    ]);
  });

  it("only fetches run data from the environment's data host or Logic Apps storage", async () => {
    const env = 'c6d9097b-8b62-e49c-a1bb-5128cf4b504d';
    expect(envDataHost(env)).toBe('c6d9097b8b62e49ca1bb5128cf4b50.4d.environment.api.powerplatformusercontent.com');
    expect(isIoHost(`https://${envDataHost(env)}/runs/x?sig=1`, env)).toBe(true);
    expect(isIoHost(`https://${envDataHost(env)}/x`, 'ffffffff-8b62-e49c-a1bb-5128cf4b504d')).toBe(false);
    expect(isIoHost('https://other.environment.api.powerplatformusercontent.com/x', env)).toBe(false);
    expect(isIoHost('https://prod-12.westeurope.logic.azure.com:443/workflows/x', env)).toBe(true);
    expect(isIoHost('https://evil.example.com/?x=.logic.azure.com', env)).toBe(false);
    expect(isIoHost('http://prod.logic.azure.com/x', env)).toBe(false);
    const api = vi.fn(async () => new Response(JSON.stringify({ name: 'A', properties: { outputsLink: { uri: 'https://attacker.test/steal' } } }), { status: 200 })) as unknown as typeof fetch;
    const plain = vi.fn() as unknown as typeof fetch;
    await expect(fetchRunIo(new PaClient(fakeAuth(), api), { id: TENANT } as Tenant, 'env', 'flow', 'r1', { name: 'A', isTrigger: false }, 'outputs', plain)).rejects.toThrow(/Unexpected host/);
    expect(plain).not.toHaveBeenCalled();
  });

  it('reads JSON inputs and truncates large ones', async () => {
    const api = vi.fn(async () => new Response(JSON.stringify({ name: 'A', properties: { inputsLink: { uri: 'https://p.logic.azure.com/i', contentSize: 12 } } }), { status: 200 })) as unknown as typeof fetch;
    const client = new PaClient(fakeAuth(), api);
    const json = await fetchRunIo(client, { id: TENANT } as Tenant, 'env', 'flow', 'r1', { name: 'A', isTrigger: false }, 'inputs',
      (async () => new Response('{"a":1}')) as unknown as typeof fetch);
    expect(json).toEqual({ content: { a: 1 }, size: 12, truncated: false });
    const big = await fetchRunIo(client, { id: TENANT } as Tenant, 'env', 'flow', 'r1', { name: 'A', isTrigger: false }, 'inputs',
      (async () => new Response('x'.repeat(600_000))) as unknown as typeof fetch);
    expect(big.truncated).toBe(true);
    expect((big.content as string).length).toBe(512 * 1024);
  });

  it('reads loop iterations and their inputs', async () => {
    expect(mapRepetition({ name: '000001', properties: { status: 'Succeeded', repetitionIndexes: [{ scopeName: 'Loop', itemIndex: 1 }], inputsLink: { uri: 'https://p.logic.azure.com/i' } } }))
      .toEqual({ name: '000001', status: 'Succeeded', indexes: [1], errorMessage: null, hasInputs: true, hasOutputs: false });
    const api = vi.fn(async () => new Response(JSON.stringify({ name: '000001', properties: { inputsLink: { uri: 'https://p.logic.azure.com/i' } } }), { status: 200 })) as unknown as typeof fetch;
    await fetchRunIo(new PaClient(fakeAuth(), api), { id: TENANT } as Tenant, 'env', 'flow', 'r1', { name: 'A', isTrigger: false, repetition: '000001' }, 'inputs',
      (async () => new Response('"x"')) as unknown as typeof fetch);
    expect(String((api as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0])).toContain('/actions/A/repetitions/000001?');
  });

  it('health: ok, warning, failing, no runs; running runs are ignored', () => {
    const r = (status: string): RunSummary => ({ id: status, status, startTime: '2026-11-23T10:00:00Z' });
    expect(healthFromRuns([], 'now').status).toBe('no-runs');
    expect(healthFromRuns([r('Succeeded'), r('Succeeded')], 'now')).toMatchObject({ status: 'ok', total: 2, failed: 0 });
    expect(healthFromRuns([r('Succeeded'), r('Failed')], 'now')).toMatchObject({ status: 'warning', failed: 1 });
    expect(healthFromRuns([r('Running'), r('Failed'), r('Succeeded')], 'now')).toMatchObject({ status: 'failing', lastStatus: 'Running' });
    // No runs in the 28-day history: idle once the last run this app saw is 90+ days old
    const now = Date.parse('2026-11-23T10:00:00Z');
    expect(healthFromRuns([], 'now', '2026-09-01T00:00:00Z', now)).toMatchObject({ status: 'no-runs', lastKnownRunAt: '2026-09-01T00:00:00Z' });
    expect(healthFromRuns([], 'now', '2026-08-01T00:00:00Z', now).status).toBe('idle');
    expect(healthFromRuns([r('Succeeded')], 'now', '2026-01-01T00:00:00Z', now)).toMatchObject({ status: 'ok', lastKnownRunAt: '2026-11-23T10:00:00Z' });
  });

  it('health is only read from the cache until a check is asked for', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      const value = url.includes('/flows/f1/') ? [run('r1', 'Failed')] : [run('r2', 'Succeeded')];
      return new Response(JSON.stringify({ value }), { status: 200 });
    }) as unknown as typeof fetch;
    const { inject, ctx } = await setup({ fetchImpl });
    await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    await ctx.cache.refresh({ key: `flows:${TENANT}:env`, tenantId: TENANT, ttl: 60, fetch: async () => [{ id: 'f1', state: 'Started' }, { id: 'f2', state: 'Stopped' }] });
    const first = (await inject('GET', `/api/tenants/${TENANT}/environments/env/health`)).json();
    expect(first).toMatchObject({ byFlow: {}, pending: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await inject('POST', `/api/tenants/${TENANT}/environments/env/health/check`)).json()).toEqual({ started: 2 });
    await vi.waitFor(async () => {
      const h = (await inject('GET', `/api/tenants/${TENANT}/environments/env/health`)).json();
      expect(h.pending).toBe(0);
      expect(h.byFlow).toMatchObject({ f1: { status: 'failing' }, f2: { status: 'ok' } });
    });
    // Checked just now: a second check reads nothing, but "unhealthy only" rechecks the failing one
    expect((await inject('POST', `/api/tenants/${TENANT}/environments/env/health/check`)).json()).toEqual({ started: 0 });
    vi.mocked(fetchImpl).mockClear();
    expect((await inject('POST', `/api/tenants/${TENANT}/environments/env/health/check?only=unhealthy`)).json()).toEqual({ started: 1 });
    await vi.waitFor(() => expect(fetchImpl).toHaveBeenCalledTimes(1));
    expect(String((fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0]![0])).toContain('/flows/f1/');
  });

  it('remembers the last run after it leaves the run history', async () => {
    let value = [run('r1', 'Succeeded')];
    const fetchImpl = vi.fn(async () => new Response(JSON.stringify({ value }), { status: 200 })) as unknown as typeof fetch;
    const { inject } = await setup({ fetchImpl });
    await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    const runs = async () => (await inject('GET', `/api/tenants/${TENANT}/environments/env/flows/f1/runs?refresh=1`)).json();
    await runs();
    await vi.waitFor(async () => expect((await runs()).data?.lastKnownRunAt).toBeTruthy());
    const seen = (await runs()).data.lastKnownRunAt;
    value = [];
    await vi.waitFor(async () => expect((await runs()).data?.runs).toEqual([]));
    expect((await runs()).data.lastKnownRunAt).toBe(seen);
  });
});

describe('connections', () => {
  it('keeps what tells connections apart and hides secret or internal parameters', () => {
    const c = mapConnection({
      name: 'shared-sql-1',
      properties: {
        apiId: '/providers/Microsoft.PowerApps/apis/shared_sql', displayName: 'cameron@example.com',
        statuses: [{ status: 'Error', error: { code: 'Unauthorized', message: 'Token expired' } }],
        connectionParameters: { server: 'db.example.com', password: 'x', workflowPath: '/subscriptions/1', nested: { a: 1 } },
        connectionParametersSet: { name: 'oauth' },
        createdBy: { id: 'u1', displayName: 'Cameron', userPrincipalName: 'cameron@example.com' },
      },
    }, 'env');
    expect(c).toMatchObject({
      connector: 'sql', displayName: 'cameron@example.com', status: 'Error', statusMessage: 'Token expired',
      details: ['auth: oauth', 'server: db.example.com'], createdBy: { id: 'u1', name: 'Cameron', email: 'cameron@example.com' },
    });
    // Shape seen on a gateway SQL connection: parameters sit in the parameter set as { value }
    const gw = mapConnection({
      name: 'shared-sql-2',
      properties: {
        apiId: '/providers/Microsoft.PowerApps/apis/shared_sql',
        connectionParametersSet: {
          name: 'windowsAuthentication',
          values: { gateway: { value: { gatewayObjectId: 'g1' } }, server: { value: 'sql01' }, database: { value: 'crm' }, password: { value: 'x' } },
        },
      },
    }, 'env');
    expect(gw.details).toEqual(['auth: windowsAuthentication', 'server: sql01', 'database: crm', 'via on-premises gateway']);
  });

  it('usage comes from cached flow details; a scan reads only the missing ones', async () => {
    const fetchImpl = vi.fn(async (url: string) => {
      if (url.includes('/connections?')) return new Response(JSON.stringify({ value: [] }), { status: 200 });
      return new Response(JSON.stringify({ name: 'f2', properties: { connectionReferences: { shared_sql: { id: '/apis/shared_sql', connectionName: 'c2' } } } }), { status: 200 });
    }) as unknown as typeof fetch;
    const { inject, ctx } = await setup({ fetchImpl });
    await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    await ctx.cache.refresh({ key: `flows:${TENANT}:env`, tenantId: TENANT, ttl: 60, fetch: async () => [{ id: 'f1', state: 'Started' }, { id: 'f2', state: 'Stopped' }] });
    await ctx.cache.refresh({ key: `flow:${TENANT}:env:f1`, tenantId: TENANT, ttl: 60, fetch: async () => ({ connections: [{ connectionName: 'c1' }, { connectionName: null }] }) });
    const usage = () => inject('GET', `/api/tenants/${TENANT}/environments/env/connections/usage`).then((r) => r.json());
    expect(await usage()).toEqual({ byConnection: { c1: ['f1'] }, known: 1, flows: 2, pending: 0, scanTotal: 0 });
    expect(fetchImpl).not.toHaveBeenCalled();
    expect((await inject('POST', `/api/tenants/${TENANT}/environments/env/connections/usage/scan`)).json()).toEqual({ started: 1 });
    await vi.waitFor(async () => expect(await usage()).toMatchObject({ byConnection: { c1: ['f1'], c2: ['f2'] }, known: 2, pending: 0 }));
  });

  it('SharePoint sites come from the same cached flow details, relative to the main host', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const { inject, ctx } = await setup({ fetchImpl });
    await inject('POST', '/api/tenants', { id: TENANT, label: 'Meron', authMode: 'az' });
    await ctx.cache.refresh({ key: `flows:${TENANT}:env`, tenantId: TENANT, ttl: 60, fetch: async () => [{ id: 'f1' }, { id: 'f2' }, { id: 'f3' }] });
    const getItems = (site: string) => ({
      type: 'OpenApiConnection',
      inputs: { host: { connectionName: 'shared_sharepointonline', operationId: 'GetItems' }, parameters: { dataset: site, table: 'Tasks' } },
    });
    await ctx.cache.refresh({
      key: `flow:${TENANT}:env:f1`, tenantId: TENANT, ttl: 60,
      fetch: async () => ({ connections: [], definition: { actions: { A: getItems('https://contoso.sharepoint.com/sites/HR/Lists/Tasks') } } }),
    });
    await ctx.cache.refresh({ key: `flow:${TENANT}:env:f2`, tenantId: TENANT, ttl: 60, fetch: async () => ({ connections: [], definition: { actions: {} } }) });
    const r = (await inject('GET', `/api/tenants/${TENANT}/environments/env/sites`)).json();
    expect(r).toMatchObject({ tenantRoot: 'https://contoso.sharepoint.com', known: 2, flows: 3, pending: 0, envVarsError: null });
    expect(r.byFlow.f1).toMatchObject([{ site: 'https://contoso.sharepoint.com/sites/HR', display: '/sites/HR', operations: [{ list: 'Tasks', op: 'GetItems' }] }]);
    expect(r.byFlow.f2).toEqual([]);
    expect(r.byFlow.f3).toBeUndefined();
    expect(fetchImpl).not.toHaveBeenCalled(); // no Dataverse in this environment, so no env var call
  });
});

describe('flow detail', () => {
  it('maps connection status and recurrence', () => {
    const refs = {
      shared_sharepointonline: { id: '/providers/Microsoft.PowerApps/apis/shared_sharepointonline', connectionName: 'c1', source: 'Embedded', displayName: 'SharePoint' },
      shared_office365: { id: '/providers/Microsoft.PowerApps/apis/shared_office365', connectionName: 'c2' },
      shared_teams: { id: '/providers/Microsoft.PowerApps/apis/shared_teams', connectionName: 'c3' },
    };
    const conns = [
      { name: 'c1', properties: { statuses: [{ status: 'Connected' }] } },
      { name: 'c2', properties: { statuses: [{ status: 'Error', error: { message: 'Token expired' } }] } },
    ];
    expect(mapConnections(refs, conns).map((c) => [c.displayName, c.status, c.statusMessage ?? null])).toEqual([
      ['SharePoint', 'Connected', null], ['office365', 'Error', 'Token expired'], ['teams', 'Unknown', null],
    ]);
    // Solution flows go through a connection reference
    const viaRef = mapConnections(
      { shared_sharepointonline: { connectionReferenceLogicalName: 'pab_sp', apiDefinition: { name: 'shared_sharepointonline', properties: { displayName: 'SharePoint' } } } },
      conns, new Map([['pab_sp', 'c1']]),
    );
    expect(viaRef[0]).toMatchObject({ apiName: 'shared_sharepointonline', connectionName: 'c1', connectionReference: 'pab_sp', status: 'Connected' });
    expect(mapConnections({ x: { connectionReferenceLogicalName: 'pab_unset' } }, conns, new Map([['pab_unset', null]]), new Map([['pab_unset', 'https://dv/ref']]))[0])
      .toMatchObject({ status: 'Error', statusMessage: 'The connection reference has no connection', connectionReferenceUrl: 'https://dv/ref' });
    expect(recurrenceOf({ triggers: { Recurrence: { type: 'Recurrence', recurrence: { frequency: 'Day', interval: 1, timeZone: 'Romance Standard Time' } } } }))
      .toEqual({ frequency: 'Day', interval: 1, startTime: null, timeZone: 'Romance Standard Time' });
    expect(recurrenceOf({ triggers: { manual: { type: 'Request' } } })).toBeNull();
  });
});

describe('buildActionTree', () => {
  it('orders by runAfter, nests scopes and branches, and overlays run status', () => {
    const def = {
      actions: {
        Send_email: { type: 'OpenApiConnection', runAfter: { Condition: ['Succeeded'] } },
        Compose: { type: 'Compose', runAfter: {} },
        Condition: {
          type: 'If', runAfter: { Compose: ['Succeeded'] },
          actions: { Yes_step: { type: 'Compose' } },
          else: { actions: { No_step: { type: 'Compose' } } },
        },
        Loop: { type: 'Foreach', runAfter: { Send_email: ['Failed'] }, actions: { Inner: { type: 'Compose' } } },
      },
    };
    const run = (name: string, status: string) => ({ name, status, hasInputs: false, hasOutputs: false });
    const { trigger, nodes } = buildActionTree(def, [{ ...run('manual', 'Succeeded'), isTrigger: true }, run('Compose', 'Succeeded'), run('Condition', 'Succeeded'), run('Yes_step', 'Succeeded'), run('Send_email', 'Failed')]);
    expect(trigger?.name).toBe('manual');
    expect(nodes.map((n) => n.name)).toEqual(['Compose', 'Condition', 'Send_email', 'Loop']);
    const cond = nodes[1]!;
    expect(cond.children.map((n) => [n.name, n.run?.status])).toEqual([['Yes_step', 'Succeeded']]);
    expect(cond.branches).toEqual([{ label: 'If no', children: [expect.objectContaining({ name: 'No_step', run: null })] }]);
    expect([...walk(nodes)].map((n) => n.name)).toEqual(['Compose', 'Condition', 'Yes_step', 'No_step', 'Send_email', 'Loop', 'Inner']);
  });
  it('falls back to a flat list without a definition', () => {
    const { nodes } = buildActionTree(null, [{ name: 'A', status: 'Succeeded', hasInputs: false, hasOutputs: false }]);
    expect(nodes.map((n) => n.name)).toEqual(['A']);
  });
});
