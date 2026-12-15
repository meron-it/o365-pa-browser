// Groups for the "By solution" and "By site" views. A flow can be in several groups (two solutions,
// three sites), so its row repeats; groups keep the list's sort order. Special groups go last.
import type { SolutionRef } from '@pab/shared';
import { type FlowFilters, NO_SOLUTION, SITE_DYNAMIC, SITE_NONE, SITE_UNREAD } from './filters.ts';
import type { FlowRow } from './useFlowList.ts';

export type GroupKind = 'solution' | 'no-solution' | 'site' | 'dynamic' | 'no-sharepoint' | 'unread';

export interface FlowGroup {
  key: string;
  kind: GroupKind;
  label: string;
  rows: FlowRow[];
  solution?: SolutionRef;
  /** Site URL (for a site group) */
  site?: string;
  /** Lists and libraries the flows use on this site */
  lists?: string[];
  /** How the site was found (literal, env var, …) */
  via?: string[];
}

/** How a site was found, without the plain cases (a literal URL, or set at run time), which the name already says */
export const shownVia = (via: string[]) => via.filter((v) => v !== 'literal' && v !== 'dynamic');

const LAST: GroupKind[] = ['dynamic', 'no-solution', 'no-sharepoint', 'unread'];

/** Groups for the view. With a solution or site filter, only the groups it picks (not the other solutions or sites of those flows). */
export function buildGroups(f: Pick<FlowFilters, 'view' | 'solution' | 'site'>, rows: FlowRow[]): FlowGroup[] {
  const { view } = f;
  if (view === 'all') return [];
  const only = view === 'solution' ? f.solution : f.site;
  const groups = new Map<string, FlowGroup>();
  /** `key` is the filter value the group stands for */
  const add = (key: string, init: () => Omit<FlowGroup, 'rows' | 'key'>, r: FlowRow): FlowGroup | null => {
    if (only.length > 0 && !only.includes(key)) return null;
    let g = groups.get(key);
    if (!g) groups.set(key, (g = { key: `${view}:${key}`, ...init(), rows: [] }));
    if (g.rows.at(-1) !== r) g.rows.push(r);
    return g;
  };

  for (const r of rows) {
    if (view === 'solution') {
      if (r.solutions.length === 0) add(NO_SOLUTION, () => ({ kind: 'no-solution', label: 'Not in a solution' }), r);
      for (const sol of r.solutions) add(sol.id, () => ({ kind: 'solution', label: sol.name, solution: sol }), r);
      continue;
    }
    if (r.sites === null) { add(SITE_UNREAD, () => ({ kind: 'unread', label: 'Details not read yet' }), r); continue; }
    if (r.sites.length === 0) { add(SITE_NONE, () => ({ kind: 'no-sharepoint', label: 'No SharePoint' }), r); continue; }
    for (const x of r.sites) {
      if (!x.site) { add(SITE_DYNAMIC, () => ({ kind: 'dynamic', label: 'Dynamic site', via: [] }), r); continue; }
      const g = add(x.site.toLowerCase(), () => ({ kind: 'site', label: x.display, site: x.site!, lists: [], via: [] }), r);
      if (!g) continue;
      for (const o of x.operations) if (o.list && o.list !== 'dynamic' && !g.lists!.includes(o.list)) g.lists!.push(o.list);
      for (const v of x.via) if (!g.via!.includes(v)) g.via!.push(v);
    }
  }
  const rank = (g: FlowGroup) => LAST.indexOf(g.kind);
  return [...groups.values()].sort((a, b) => rank(a) - rank(b) || a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true }));
}
