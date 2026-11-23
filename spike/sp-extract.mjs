// SharePoint site extraction from a flow definition. Written to move into the server in Phase 4b.
//
// extractSharePoint(definition, { connectionReferences, envVars, tenantRoot })
//   -> { sites: [{ site, display, source, operations: [{ name, where, op, list, via }] }], tenantRoot }
//
// Resolution order for a site value (the `dataset` parameter, or the URL inside an old-style `path`):
//   1. literal URL
//   2. @parameters('<env var schema name>')          -> env var value/default   (via: 'env var')
//   3. @outputs('<Compose>') / @outputs('X')?['prop'] -> Compose inputs, recursively (via: 'compose')
//   4. @variables('<name>')                          -> InitializeVariable value (via: 'variable')
//   5. otherwise: dynamic                            (site: null, expression kept for display)

const SP_API = /shared_sharepointonline/i;
const URL_RE = /https:\/\/[a-z0-9-]+(?:-my)?\.sharepoint\.(?:com|us|de|cn)(?:\/[^\s'"?#)]*)?/i;

export function walkActions(definition) {
  const out = [];
  const visit = (actions, where, parentPath) => {
    for (const [name, a] of Object.entries(actions ?? {})) {
      out.push({ name, action: a, where, path: [...parentPath, name] });
      const p = [...parentPath, name];
      visit(a.actions, 'action', p);
      visit(a.else?.actions, 'action', p);
      visit(a.default?.actions, 'action', p);
      for (const c of Object.values(a.cases ?? {})) visit(c.actions, 'action', p);
    }
  };
  visit(definition?.triggers, 'trigger', []);
  visit(definition?.actions, 'action', []);
  return out;
}

function isSharePoint(a, connRefs) {
  const host = a.inputs?.host ?? {};
  if (SP_API.test(host.apiId ?? '') || SP_API.test(host.connectionName ?? '')) return true;
  // Older ApiConnection format: host.connection.name = "@parameters('$connections')['shared_sharepointonline']['connectionId']"
  const ref = (host.connection?.name ?? '').match(/\['([^']+)'\]\['connectionId'\]/)?.[1];
  if (ref && (SP_API.test(ref) || SP_API.test(connRefs?.[ref]?.id ?? connRefs?.[ref]?.api?.name ?? ''))) return true;
  if (host.connectionReferenceName && SP_API.test(connRefs?.[host.connectionReferenceName]?.id ?? host.connectionReferenceName)) return true;
  return false;
}

// Old format: path = "/datasets/@{encodeURIComponent(encodeURIComponent('https://x.sharepoint.com/sites/a'))}/tables/@{...}/items"
function siteFromPath(path) {
  if (!path) return null;
  const m = path.match(/\/datasets\/@\{encodeURIComponent\(encodeURIComponent\((.+?)\)\)\}/);
  if (!m) return null;
  const inner = m[1].trim();
  const lit = inner.match(/^'(.+)'$/);
  return lit ? lit[1] : `@${inner}`;
}
function listFromPath(path) {
  const m = path?.match(/\/tables\/@\{encodeURIComponent\(encodeURIComponent\('(.+?)'\)\)\}/);
  return m?.[1] ?? null;
}

export function extractSharePoint(definition, { connectionReferences = {}, envVars = {}, tenantRoot } = {}) {
  const all = walkActions(definition);
  const byName = Object.fromEntries(all.map((x) => [x.name, x.action]));
  const vars = {};
  for (const { action } of all)
    if (action.type === 'InitializeVariable')
      for (const v of action.inputs?.variables ?? []) vars[v.name] = v.value;

  const resolve = (value, depth = 0) => {
    if (value == null) return { site: null, via: 'missing' };
    if (typeof value === 'object') {
      // Compose with an object: pick the first property that looks like a SharePoint URL
      for (const v of Object.values(value)) {
        const r = resolve(v, depth + 1);
        if (r.site) return r;
      }
      return { site: null, via: 'dynamic', expr: JSON.stringify(value).slice(0, 200) };
    }
    const s = String(value).trim();
    const lit = s.match(URL_RE);
    if (lit && !s.startsWith('@')) return { site: lit[0], via: 'literal' };
    if (depth > 5) return { site: null, via: 'dynamic', expr: s };

    let m;
    if ((m = s.match(/^@parameters\('([^']+)'\)/))) {
      const ev = envVars[m[1]];
      const v = ev?.value || ev?.defaultvalue;
      if (v) {
        const r = resolve(v, depth + 1);
        return { ...r, via: 'env var', envVar: m[1] };
      }
      return { site: null, via: 'env var (unresolved)', envVar: m[1], expr: s };
    }
    if ((m = s.match(/^@(?:outputs|body)\('([^']+)'\)(?:\?\['([^']+)'\])?/))) {
      const src = byName[m[1]];
      if (src?.type === 'Compose') {
        const inp = m[2] && src.inputs && typeof src.inputs === 'object' ? src.inputs[m[2]] : src.inputs;
        const r = resolve(inp, depth + 1);
        return r.site ? { ...r, via: r.via === 'literal' ? 'compose' : r.via } : { ...r, expr: s };
      }
      return { site: null, via: 'dynamic', expr: s };
    }
    if ((m = s.match(/^@variables\('([^']+)'\)/))) {
      const r = vars[m[1]] !== undefined ? resolve(vars[m[1]], depth + 1) : { site: null };
      return r.site ? { ...r, via: 'variable' } : { site: null, via: 'dynamic', expr: s };
    }
    if (lit) return { site: lit[0], via: 'expression' }; // URL embedded inside a larger expression
    return { site: null, via: 'dynamic', expr: s };
  };

  const ops = [];
  for (const { name, action: a, where } of all) {
    let datasetRaw, list, op, kind = 'connector';
    if (isSharePoint(a, connectionReferences)) {
      const p = a.inputs?.parameters ?? {};
      datasetRaw = p.dataset ?? siteFromPath(a.inputs?.path);
      list = p.table ?? listFromPath(a.inputs?.path) ?? null;
      op = a.inputs?.host?.operationId ?? a.inputs?.method ?? a.type;
    } else if (a.type === 'Http' && URL_RE.test(String(a.inputs?.uri ?? ''))) {
      datasetRaw = String(a.inputs.uri).match(URL_RE)[0];
      op = `HTTP ${a.inputs.method ?? ''}`.trim();
      kind = 'http';
    } else continue;
    const r = resolve(datasetRaw);
    ops.push({ name, where, op, kind, list: typeof list === 'string' && !list.startsWith('@') ? list : list ? 'dynamic' : null, ...r, site: r.site ? normalizeSite(r.site) : null });
  }

  const root = tenantRoot ?? guessTenantRoot(ops.map((o) => o.site).filter(Boolean));
  const groups = new Map();
  for (const o of ops) {
    const key = o.site ?? `dynamic:${o.expr ?? ''}`;
    if (!groups.has(key)) groups.set(key, { site: o.site, display: o.site ? displaySite(o.site, root) : 'Dynamic site', expr: o.site ? undefined : o.expr, via: new Set(), operations: [] });
    const g = groups.get(key);
    g.via.add(o.via);
    g.operations.push({ name: o.name, where: o.where, op: o.op, kind: o.kind, list: o.list, via: o.via, envVar: o.envVar });
  }
  const sites = [...groups.values()].map((g) => ({
    ...g,
    via: [...g.via],
    inTrigger: g.operations.some((o) => o.where === 'trigger'),
  }));
  return { sites, tenantRoot: root };
}

// Site URL = scheme + host + /sites/<x> or /teams/<x> (or root). Drops /Shared Documents/..., /_api/..., /Lists/...
export function normalizeSite(url) {
  const u = new URL(url);
  const m = u.pathname.match(/^\/(sites|teams|personal)\/[^/]+/i);
  return `${u.protocol}//${u.host.toLowerCase()}${m ? m[0] : ''}`;
}

export function guessTenantRoot(sites) {
  const counts = {};
  for (const s of sites) {
    const h = new URL(s).host;
    if (!h.includes('-my.')) counts[h] = (counts[h] ?? 0) + 1;
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? `https://${top}` : undefined;
}

export function displaySite(site, tenantRoot) {
  const u = new URL(site);
  if (tenantRoot && `${u.protocol}//${u.host}` === tenantRoot) return u.pathname || '/';
  const rootHost = tenantRoot && new URL(tenantRoot).host;
  if (rootHost && u.host === rootHost.replace('.sharepoint.', '-my.sharepoint.')) return `my:${u.pathname}`;
  return `${u.host}${u.pathname}`;
}
