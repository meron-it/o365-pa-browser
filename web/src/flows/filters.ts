// Search and filter state for the flow list.
// The URL is the source of truth (so links and back/forward work), mirrored to localStorage per tenant:
// coming back to the list without parameters restores the last search. That's the "portal forgets my
// search" fix.
import { useCallback, useEffect, useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { FlowSite } from '@pab/shared';

export type SortKey = 'name' | 'project' | 'env' | 'state' | 'health' | 'trigger' | 'solution' | 'modified' | 'owner';
export type Owner = 'all' | 'mine' | 'shared';
/** '' = show deprecated flows (marked), 'hide' = leave them out, 'only' = only deprecated */
export type DeprecatedMode = '' | 'hide' | 'only';
/** How the list is grouped: one list, a group per solution, or a group per SharePoint site */
export type FlowView = 'all' | 'solution' | 'site';
export const FLOW_VIEWS: FlowView[] = ['all', 'solution', 'site'];

export interface FlowFilters {
  q: string;
  env: string[];
  state: string[];
  trigger: string[];
  connector: string[];
  /** Solution ids, or NO_SOLUTION */
  solution: string[];
  /** Site keys (see siteKeys) */
  site: string[];
  /** Row health values (see RowHealth) */
  health: string[];
  deprecated: DeprecatedMode;
  /** '' = all, NO_PROJECT = unassigned, otherwise a project id. Set from the project sidebar. */
  project: string;
  owner: Owner;
  /** modified within N days ('' = any) */
  modified: string;
  sort: SortKey;
  dir: 'asc' | 'desc';
  view: FlowView;
}

export const NO_PROJECT = '_none';
export const NO_SOLUTION = '_none';
export const SITE_DYNAMIC = '_dynamic';
export const SITE_NONE = '_none';
export const SITE_UNREAD = '_unread';

/** Keys a flow has for the site filter and groups: each site URL (lowercase, as SharePoint ignores case), or a special value */
export const siteKeys = (sites: FlowSite[] | null) =>
  sites === null ? [SITE_UNREAD] : sites.length === 0 ? [SITE_NONE] : [...new Set(sites.map((x) => x.site?.toLowerCase() ?? SITE_DYNAMIC))];

export const DEFAULT_FILTERS: FlowFilters = {
  q: '', env: [], state: [], trigger: [], connector: [], solution: [], site: [], health: [], deprecated: '', project: '', owner: 'all', modified: '',
  sort: 'modified', dir: 'desc', view: 'all',
};

const LIST_KEYS = ['env', 'state', 'trigger', 'connector', 'solution', 'site', 'health'] as const;
const SORT_KEYS: SortKey[] = ['name', 'project', 'env', 'state', 'health', 'trigger', 'solution', 'modified', 'owner'];

export function parseFilters(p: URLSearchParams): FlowFilters {
  const list = (k: string) => p.getAll(k).filter(Boolean);
  const sort = p.get('sort') as SortKey;
  const owner = p.get('owner') as Owner;
  return {
    q: p.get('q') ?? '',
    env: list('env'),
    state: list('state'),
    trigger: list('trigger'),
    connector: list('connector'),
    solution: list('solution'),
    site: list('site'),
    health: list('health'),
    deprecated: p.get('deprecated') === 'hide' || p.get('deprecated') === 'only' ? (p.get('deprecated') as DeprecatedMode) : '',
    project: p.get('project') ?? '',
    owner: owner === 'mine' || owner === 'shared' ? owner : 'all',
    modified: /^\d+$/.test(p.get('modified') ?? '') ? p.get('modified')! : '',
    sort: SORT_KEYS.includes(sort) ? sort : DEFAULT_FILTERS.sort,
    dir: p.get('dir') === 'asc' ? 'asc' : p.get('dir') === 'desc' ? 'desc' : DEFAULT_FILTERS.dir,
    view: FLOW_VIEWS.includes(p.get('view') as FlowView) ? (p.get('view') as FlowView) : 'all',
  };
}

/** Only non-default values go into the URL, to keep it short. */
export function serializeFilters(f: FlowFilters): URLSearchParams {
  const p = new URLSearchParams();
  if (f.q) p.set('q', f.q);
  for (const k of LIST_KEYS) for (const v of f[k]) p.append(k, v);
  if (f.project) p.set('project', f.project);
  if (f.deprecated) p.set('deprecated', f.deprecated);
  if (f.owner !== 'all') p.set('owner', f.owner);
  if (f.modified) p.set('modified', f.modified);
  if (f.sort !== DEFAULT_FILTERS.sort) p.set('sort', f.sort);
  if (f.dir !== DEFAULT_FILTERS.dir) p.set('dir', f.dir);
  if (f.view !== 'all') p.set('view', f.view);
  return p;
}

export const activeFilterCount = (f: FlowFilters) =>
  f.env.length + f.state.length + f.trigger.length + f.connector.length + f.solution.length + f.site.length + f.health.length +
  (f.owner !== 'all' ? 1 : 0) + (f.modified ? 1 : 0) + (f.deprecated ? 1 : 0);

const storageKey = (tenantId: string) => `pab:flowFilters:${tenantId}`;
const store = {
  get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k: string, v: string) => { try { if (v) localStorage.setItem(k, v); else localStorage.removeItem(k); } catch { /* unavailable */ } },
};

export function useFlowFilters(tenantId: string) {
  const [params, setParams] = useSearchParams();

  // Landing on the list without parameters: restore what was there last time for this tenant.
  useEffect(() => {
    if (params.toString()) return;
    const saved = store.get(storageKey(tenantId));
    if (saved) setParams(new URLSearchParams(saved), { replace: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantId]);

  const filters = useMemo(() => parseFilters(params), [params]);

  const update = useCallback(
    (patch: Partial<FlowFilters>) => {
      const next = serializeFilters({ ...parseFilters(params), ...patch });
      store.set(storageKey(tenantId), next.toString());
      setParams(next, { replace: true });
    },
    [params, setParams, tenantId],
  );

  // Keeps the search, sort, view and sidebar project: "Clear filters" is about the filter bar
  const clear = useCallback(
    () => update({ ...DEFAULT_FILTERS, q: filters.q, project: filters.project, sort: filters.sort, dir: filters.dir, view: filters.view }),
    [update, filters],
  );

  return { filters, update, clear };
}
