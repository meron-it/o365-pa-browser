// Shared helpers for the Phase 0 probes.
// Auth: reuses `az login` (az account get-access-token). Raw responses are written to spike/out/.
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OUT = join(dirname(fileURLToPath(import.meta.url)), 'out');
mkdirSync(OUT, { recursive: true });

export const FLOW = 'https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple';
export const BAP = 'https://api.bap.microsoft.com/providers/Microsoft.BusinessAppPlatform';
export const POWERAPPS = 'https://api.powerapps.com/providers/Microsoft.PowerApps';
export const FLOW_V = 'api-version=2016-11-01';

export const RES = {
  flow: 'https://service.flow.microsoft.com/',
  bap: 'https://api.bap.microsoft.com/',
  powerapps: 'https://service.powerapps.com/',
  pp: 'https://api.powerplatform.com/',
};

export function args() {
  const a = process.argv.slice(2);
  const o = { _: [] };
  for (let i = 0; i < a.length; i++) {
    if (a[i].startsWith('--')) {
      const k = a[i].slice(2);
      o[k] = a[i + 1] && !a[i + 1].startsWith('--') ? a[++i] : true;
    } else o._.push(a[i]);
  }
  o.tenant ??= process.env.PA_TENANT;
  return o;
}

// az picks the account by subscription, not by tenant. With several accounts logged in
// (e.g. meron.it + service.vlaanderen.be), `--tenant` can pick the wrong account (AADSTS50020),
// so we pass a subscription of that tenant when one exists.
let accounts;
function subscriptionFor(tenant) {
  accounts ??= JSON.parse(execFileSync('az', ['account', 'list', '-o', 'json'], { encoding: 'utf8' }));
  return accounts.find((a) => a.tenantId === tenant)?.id;
}

const tokenCache = new Map();
export function token(resource, tenant) {
  const key = `${tenant}|${resource}`;
  const hit = tokenCache.get(key);
  if (hit && hit.exp - Date.now() > 60_000) return hit.token;
  const cli = ['account', 'get-access-token', '--resource', resource, '-o', 'json'];
  const sub = tenant && subscriptionFor(tenant);
  if (sub) cli.push('--subscription', sub);
  else if (tenant) cli.push('--tenant', tenant);
  const out = JSON.parse(execFileSync('az', cli, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }));
  tokenCache.set(key, { token: out.accessToken, exp: out.expires_on * 1000 });
  return out.accessToken;
}

export function resourceFor(url) {
  const h = new URL(url).host;
  if (h === 'api.flow.microsoft.com') return RES.flow;
  if (h === 'api.bap.microsoft.com') return RES.bap;
  if (h === 'api.powerapps.com') return RES.powerapps;
  // Environment-scoped Power Automate endpoints accept the Flow audience token (api.powerplatform.com tokens get 401).
  if (h.endsWith('.environment.api.powerplatform.com')) return RES.flow;
  if (h.endsWith('.api.powerplatform.com')) return RES.pp;
  if (h.endsWith('.dynamics.com')) return `https://${h}/`;
  throw new Error(`No resource mapping for ${h}`);
}

export async function req(url, { tenant, method = 'GET', body, raw = false } = {}) {
  const t0 = Date.now();
  const headers = { Accept: 'application/json' };
  if (!raw) headers.Authorization = `Bearer ${token(resourceFor(url), tenant)}`;
  if (body) headers['Content-Type'] = 'application/json';
  const r = await fetch(url, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let json;
  try { json = text ? JSON.parse(text) : null; } catch { json = text; }
  return { status: r.status, ok: r.ok, ms: Date.now() - t0, json, headers: Object.fromEntries(r.headers) };
}

// GET with nextLink / @odata.nextLink paging.
export async function getAll(url, opts = {}) {
  const items = [];
  let next = url, pages = 0, ms = 0, status;
  while (next) {
    const r = await req(next, opts);
    ms += r.ms; status = r.status; pages++;
    if (!r.ok) return { ok: false, status: r.status, error: r.json, items, pages, ms };
    items.push(...(r.json.value ?? []));
    next = r.json.nextLink ?? r.json['@odata.nextLink'];
  }
  return { ok: true, status, items, pages, ms };
}

export function save(name, data) {
  const p = join(OUT, name);
  mkdirSync(dirname(p), { recursive: true });
  writeFileSync(p, JSON.stringify(data, null, 2));
  return p;
}

// Union of key paths across objects, e.g. "properties.state".
export function keyPaths(objs, depth = 3) {
  const s = new Set();
  const walk = (o, pre, d) => {
    if (!o || typeof o !== 'object' || Array.isArray(o) || d > depth) return;
    for (const k of Object.keys(o)) {
      const p = pre ? `${pre}.${k}` : k;
      s.add(p);
      walk(o[k], p, d + 1);
    }
  };
  objs.forEach((o) => walk(o, '', 1));
  return [...s].sort();
}

export const log = (...a) => console.log(...a);
export const flowId = (f) => f.name;
