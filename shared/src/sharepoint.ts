// SharePoint sites a flow uses, read from its definition (PLAN §6.6). Ported from spike/sp-extract.mjs.
//
// Resolution order for a site value (the `dataset` parameter, or the URL inside an old-style `path`):
//   1. literal URL
//   2. @parameters('<env var schema name>')          -> env var value/default   (via: 'env var')
//   3. @outputs('<Compose>') / @outputs('X')?['prop'] -> Compose inputs, recursively (via: 'compose')
//   4. @variables('<name>')                          -> InitializeVariable value (via: 'variable')
//   5. otherwise: dynamic                            (site: null, expression kept for display)

export interface SiteOperation {
  /** Action or trigger name */
  name: string;
  where: 'trigger' | 'action';
  /** Connector operation id, or "HTTP GET" etc. for HTTP calls */
  op: string;
  kind: 'connector' | 'http';
  /** List or library name; 'dynamic' when it's an expression */
  list: string | null;
  via: string;
  envVar?: string;
}

export interface FlowSite {
  /** Site URL (scheme + host + /sites/x), or null when it can't be worked out from the definition */
  site: string | null;
  /** Short form: /sites/x, my:/personal/x, other.sharepoint.com/sites/x, or "Dynamic site" */
  display: string;
  /** The expression, for a dynamic site */
  expr?: string;
  /** How the site was found: literal, env var, compose, variable, expression, dynamic, … */
  via: string[];
  inTrigger: boolean;
  operations: SiteOperation[];
}

/** Environment variables by schema name (value wins over default) */
export type EnvVars = Record<string, { value?: string | null; defaultvalue?: string | null }>;

type Json = Record<string, unknown>;
interface Action {
  type?: string;
  inputs?: Json & {
    host?: { apiId?: string; connectionName?: string; operationId?: string; connectionReferenceName?: string; connection?: { name?: string } };
    parameters?: Json;
    path?: string;
    method?: string;
    uri?: string;
    variables?: { name: string; value?: unknown }[];
  };
  actions?: Record<string, Action>;
  else?: { actions?: Record<string, Action> };
  default?: { actions?: Record<string, Action> };
  cases?: Record<string, { actions?: Record<string, Action> }>;
}
/** Connection reference key -> its API (enough to tell a SharePoint connection) */
export type ConnRefs = Record<string, { id?: string; api?: { name?: string } }>;

const SP_API = /shared_sharepointonline/i;
const URL_RE = /https:\/\/[a-z0-9-]+(?:-my)?\.sharepoint\.(?:com|us|de|cn)(?:\/[^\s'"?#)]*)?/i;

export function walkActions(definition: unknown) {
  const out: { name: string; action: Action; where: 'trigger' | 'action' }[] = [];
  const visit = (actions: Record<string, Action> | undefined, where: 'trigger' | 'action') => {
    for (const [name, a] of Object.entries(actions ?? {})) {
      out.push({ name, action: a, where });
      visit(a.actions, 'action');
      visit(a.else?.actions, 'action');
      visit(a.default?.actions, 'action');
      for (const c of Object.values(a.cases ?? {})) visit(c.actions, 'action');
    }
  };
  const d = definition as { triggers?: Record<string, Action>; actions?: Record<string, Action> } | null;
  visit(d?.triggers, 'trigger');
  visit(d?.actions, 'action');
  return out;
}

function isSharePoint(a: Action, connRefs: ConnRefs) {
  const host = a.inputs?.host ?? {};
  if (SP_API.test(host.apiId ?? '') || SP_API.test(host.connectionName ?? '')) return true;
  // Older ApiConnection format: host.connection.name = "@parameters('$connections')['shared_sharepointonline']['connectionId']"
  const ref = (host.connection?.name ?? '').match(/\['([^']+)'\]\['connectionId'\]/)?.[1];
  if (ref && (SP_API.test(ref) || SP_API.test(connRefs[ref]?.id ?? connRefs[ref]?.api?.name ?? ''))) return true;
  if (host.connectionReferenceName && SP_API.test(connRefs[host.connectionReferenceName]?.id ?? host.connectionReferenceName)) return true;
  return false;
}

// Old format: path = "/datasets/@{encodeURIComponent(encodeURIComponent('https://x.sharepoint.com/sites/a'))}/tables/@{...}/items"
function siteFromPath(path: string | undefined) {
  const m = path?.match(/\/datasets\/@\{encodeURIComponent\(encodeURIComponent\((.+?)\)\)\}/);
  if (!m) return null;
  const inner = m[1]!.trim();
  const lit = inner.match(/^'(.+)'$/);
  return lit ? lit[1]! : `@${inner}`;
}
const listFromPath = (path: string | undefined) => path?.match(/\/tables\/@\{encodeURIComponent\(encodeURIComponent\('(.+?)'\)\)\}/)?.[1] ?? null;

interface Resolved { site: string | null; via: string; expr?: string; envVar?: string }

export function extractSharePoint(definition: unknown, opts: { connectionReferences?: ConnRefs; envVars?: EnvVars; tenantRoot?: string } = {}) {
  const { connectionReferences = {}, envVars = {} } = opts;
  const all = walkActions(definition);
  const byName = Object.fromEntries(all.map((x) => [x.name, x.action]));
  const vars: Record<string, unknown> = {};
  for (const { action } of all)
    if (action.type === 'InitializeVariable') for (const v of action.inputs?.variables ?? []) vars[v.name] = v.value;

  const resolve = (value: unknown, depth = 0): Resolved => {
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

    let m: RegExpMatchArray | null;
    if ((m = s.match(/^@parameters\('([^']+)'\)/))) {
      const ev = envVars[m[1]!];
      const v = ev?.value || ev?.defaultvalue;
      if (v) return { ...resolve(v, depth + 1), via: 'env var', envVar: m[1] };
      return { site: null, via: 'env var (unresolved)', envVar: m[1], expr: s };
    }
    if ((m = s.match(/^@(?:outputs|body)\('([^']+)'\)(?:\?\['([^']+)'\])?/))) {
      const src = byName[m[1]!];
      if (src?.type === 'Compose') {
        const inp = m[2] && src.inputs && typeof src.inputs === 'object' ? (src.inputs as Json)[m[2]] : src.inputs;
        const r = resolve(inp, depth + 1);
        return r.site ? { ...r, via: r.via === 'literal' ? 'compose' : r.via } : { ...r, expr: s };
      }
      return { site: null, via: 'dynamic', expr: s };
    }
    if ((m = s.match(/^@variables\('([^']+)'\)/))) {
      const r = vars[m[1]!] !== undefined ? resolve(vars[m[1]!], depth + 1) : { site: null, via: 'dynamic' };
      return r.site ? { ...r, via: 'variable' } : { site: null, via: 'dynamic', expr: s };
    }
    if (lit) return { site: lit[0], via: 'expression' }; // URL embedded inside a larger expression
    return { site: null, via: 'dynamic', expr: s };
  };

  const ops: (Resolved & Omit<SiteOperation, 'via' | 'envVar'>)[] = [];
  for (const { name, action: a, where } of all) {
    let datasetRaw: unknown, list: unknown = null, op: string, kind: SiteOperation['kind'] = 'connector';
    if (isSharePoint(a, connectionReferences)) {
      const p = a.inputs?.parameters ?? {};
      datasetRaw = p.dataset ?? siteFromPath(a.inputs?.path);
      list = p.table ?? listFromPath(a.inputs?.path) ?? null;
      op = a.inputs?.host?.operationId ?? a.inputs?.method ?? a.type ?? '';
    } else if (a.type === 'Http' && URL_RE.test(String(a.inputs?.uri ?? ''))) {
      datasetRaw = String(a.inputs!.uri).match(URL_RE)![0];
      op = `HTTP ${a.inputs?.method ?? ''}`.trim();
      kind = 'http';
    } else continue;
    const r = resolve(datasetRaw);
    const listName = typeof list === 'string' && !list.startsWith('@') ? list : list ? 'dynamic' : null;
    ops.push({ name, where, op, kind, list: listName, ...r, site: r.site ? normalizeSite(r.site) : null });
  }

  const root = opts.tenantRoot ?? guessTenantRoot(ops.flatMap((o) => o.site ?? []));
  const groups = new Map<string, Omit<FlowSite, 'via' | 'inTrigger'> & { via: Set<string> }>();
  for (const o of ops) {
    const key = o.site ?? `dynamic:${o.expr ?? ''}`;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { site: o.site, display: o.site ? displaySite(o.site, root) : 'Dynamic site', ...(o.site ? {} : { expr: o.expr }), via: new Set(), operations: [] }));
    g.via.add(o.via);
    g.operations.push({ name: o.name, where: o.where, op: o.op, kind: o.kind, list: o.list, via: o.via, ...(o.envVar ? { envVar: o.envVar } : {}) });
  }
  const sites: FlowSite[] = [...groups.values()].map((g) => ({ ...g, via: [...g.via], inTrigger: g.operations.some((o) => o.where === 'trigger') }));
  return { sites, tenantRoot: root };
}

/** Site URL = scheme + host + /sites/<x> or /teams/<x> (or root). Drops /Shared Documents/..., /_api/..., /Lists/... */
export function normalizeSite(url: string) {
  const u = new URL(url);
  const m = u.pathname.match(/^\/(sites|teams|personal)\/[^/]+/i);
  return `${u.protocol}//${u.host.toLowerCase()}${m ? m[0] : ''}`;
}

/** The most used SharePoint host (not OneDrive), as https://host */
export function guessTenantRoot(sites: string[]) {
  const counts: Record<string, number> = {};
  for (const s of sites) {
    const h = new URL(s).host;
    if (!h.includes('-my.')) counts[h] = (counts[h] ?? 0) + 1;
  }
  const top = Object.entries(counts).sort((a, b) => b[1] - a[1])[0]?.[0];
  return top ? `https://${top}` : undefined;
}

export function displaySite(site: string, tenantRoot: string | undefined) {
  const u = new URL(site);
  if (tenantRoot && `${u.protocol}//${u.host}` === tenantRoot) return u.pathname || '/';
  const rootHost = tenantRoot && new URL(tenantRoot).host;
  if (rootHost && u.host === rootHost.replace('.sharepoint.', '-my.sharepoint.')) return `my:${u.pathname}`;
  return `${u.host}${u.pathname}`;
}
