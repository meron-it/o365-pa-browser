import { useMemo } from 'react';
import MiniSearch from 'minisearch';
import {
  type Deprecation, type Environment, type FlowHealth, type FlowSite, type FlowSummary, type Metadata, type Project, type ProjectSource, type SolutionRef,
  compileRules, resolveProject,
} from '@pab/shared';
import type { FlowSolutions } from '../api.ts';
import { type FlowFilters, NO_PROJECT, NO_SOLUTION, type SortKey, siteKeys } from './filters.ts';
import { type TriggerKind, triggerKind, triggerLabel } from './trigger.ts';

/** Health as shown in the list: suspension wins over run results; 'unchecked' until the background check got to it */
export type RowHealth = 'failing' | 'suspended' | 'warning' | 'idle' | 'unknown' | 'unchecked' | 'no-runs' | 'ok';
export const ROW_HEALTH: RowHealth[] = ['failing', 'suspended', 'warning', 'idle', 'unknown', 'unchecked', 'no-runs', 'ok'];

export interface FlowRow extends FlowSummary {
  key: string;
  envName: string;
  triggerKind: TriggerKind;
  triggerText: string;
  project: Project | null;
  projectSource: ProjectSource | null;
  solutions: SolutionRef[];
  rowHealth: RowHealth;
  health: FlowHealth | null;
  deprecated: Deprecation | null;
  /** SharePoint sites, or null while the flow's details weren't read */
  sites: FlowSite[] | null;
}

const STATE_ORDER: Record<string, number> = { Suspended: 0, Started: 1, Stopped: 2 };
const text = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' });
/** Empty values sort last in ascending order */
const textOrLast = (a: string | undefined, b: string | undefined) => (a && b ? text(a, b) : Number(!a) - Number(!b));

const compare: Record<SortKey, (a: FlowRow, b: FlowRow) => number> = {
  name: (a, b) => text(a.name, b.name),
  project: (a, b) => textOrLast(a.project?.name, b.project?.name),
  env: (a, b) => text(a.envName, b.envName),
  state: (a, b) => (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9),
  health: (a, b) => ROW_HEALTH.indexOf(a.rowHealth) - ROW_HEALTH.indexOf(b.rowHealth),
  trigger: (a, b) => text(a.triggerText, b.triggerText),
  solution: (a, b) => textOrLast(a.solutions[0]?.name, b.solutions[0]?.name),
  modified: (a, b) => (a.lastModifiedTime ?? '').localeCompare(b.lastModifiedTime ?? ''),
  owner: (a, b) => Number(b.mine) - Number(a.mine),
};

const SEARCH_FIELDS: Record<string, (r: FlowRow) => string> = {
  name: (r) => r.name,
  description: (r) => r.description ?? '',
  envName: (r) => r.envName,
  project: (r) => r.project?.name ?? '',
  solutions: (r) => r.solutions.map((s) => s.name).join(' '),
  connectors: (r) => r.connectors.map((c) => c.displayName).join(' '),
  triggerText: (r) => r.triggerText,
  sites: (r) => (r.sites ?? []).map((x) => x.display).join(' '),
};

/** Joins flows with environments, projects and solutions, then search -> filter -> sort. Also returns the values available per filter. */
export function useFlowList(
  flows: FlowSummary[], envs: Environment[], meta: Metadata, sols: FlowSolutions, health: Map<string, FlowHealth>, f: FlowFilters,
  sites: Map<string, FlowSite[]>,
) {
  const rows = useMemo<FlowRow[]>(() => {
    const envName = new Map(envs.map((e) => [e.id, e.name]));
    const projects = new Map(meta.projects.map((p) => [p.id, p]));
    const rules = compileRules(meta.rules);
    return flows.map((x) => {
      const r = resolveProject(x, meta, rules);
      const h = health.get(x.id) ?? null;
      return {
        ...x,
        key: `${x.envId}/${x.id}`,
        envName: envName.get(x.envId) ?? x.envId,
        triggerKind: triggerKind(x.trigger),
        triggerText: triggerLabel(x),
        project: (r.projectId && projects.get(r.projectId)) || null,
        projectSource: r.source,
        solutions: (x.workflowEntityId && sols.byWorkflow.get(x.workflowEntityId)) || [],
        rowHealth: x.state === 'Suspended' ? 'suspended' : h?.status ?? 'unchecked',
        health: h,
        deprecated: meta.deprecated[x.id] ?? null,
        sites: sites.get(x.id) ?? null,
      };
    });
  }, [flows, envs, meta, sols, health, sites]);

  const index = useMemo(() => {
    const ms = new MiniSearch<FlowRow>({
      idField: 'key',
      fields: Object.keys(SEARCH_FIELDS),
      extractField: (doc, field) => (field === 'key' ? doc.key : SEARCH_FIELDS[field]!(doc)),
      searchOptions: { prefix: true, fuzzy: 0.2, combineWith: 'AND', boost: { name: 3, project: 2 } },
    });
    ms.addAll(rows);
    return ms;
  }, [rows]);

  const facets = useMemo(() => {
    const count = <K>(m: Map<K, number>, k: K) => m.set(k, (m.get(k) ?? 0) + 1);
    const connectors = new Map<string, number>();
    const states = new Map<string, number>();
    const triggers = new Map<TriggerKind, number>();
    const solutions = new Map<string, number>();
    const projects = new Map<string, number>();
    /** Site key -> display name and flow count */
    const sites = new Map<string, { label: string; n: number }>();
    const healths = new Map<RowHealth, number>();
    let deprecated = 0;
    for (const r of rows) {
      count(healths, r.rowHealth);
      if (r.deprecated) deprecated++;
      for (const c of r.connectors) count(connectors, c.displayName);
      count(states, r.state);
      count(triggers, r.triggerKind);
      if (r.solutions.length === 0) count(solutions, NO_SOLUTION);
      for (const s of r.solutions) count(solutions, s.id);
      count(projects, r.project?.id ?? NO_PROJECT);
      for (const k of siteKeys(r.sites)) {
        const e = sites.get(k) ?? { label: r.sites?.find((x) => x.site?.toLowerCase() === k)?.display ?? k, n: 0 };
        sites.set(k, { ...e, n: e.n + 1 });
      }
    }
    const sorted = <K extends string>(m: Map<K, number>) => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    return { connectors: sorted(connectors), states: sorted(states), triggers: sorted(triggers), solutions, sites, projects, healths, deprecated };
  }, [rows]);

  const visible = useMemo(() => {
    const q = f.q.trim();
    const byKey = new Map(rows.map((r) => [r.key, r]));
    let out = q ? index.search(q).flatMap((h) => byKey.get(h.id) ?? []) : rows;
    const inList = (list: string[], v: string) => list.length === 0 || list.includes(v);
    const since = f.modified ? Date.now() - Number(f.modified) * 86_400_000 : 0;
    out = out.filter(
      (r) =>
        (!f.project || (r.project?.id ?? NO_PROJECT) === f.project) &&
        inList(f.env, r.envId) &&
        inList(f.state, r.state) &&
        inList(f.health, r.rowHealth) &&
        (f.deprecated === '' || (f.deprecated === 'only') === !!r.deprecated) &&
        inList(f.trigger, r.triggerKind) &&
        (f.connector.length === 0 || r.connectors.some((c) => f.connector.includes(c.displayName))) &&
        (f.solution.length === 0 || (r.solutions.length === 0 ? f.solution.includes(NO_SOLUTION) : r.solutions.some((s) => f.solution.includes(s.id)))) &&
        (f.site.length === 0 || siteKeys(r.sites).some((k) => f.site.includes(k))) &&
        (f.owner === 'all' || (f.owner === 'mine') === r.mine) &&
        (!since || Date.parse(r.lastModifiedTime ?? '') >= since),
    );
    // A search keeps relevance order unless the user picked a sort column themselves
    if (!q || f.sort !== 'modified' || f.dir !== 'desc') {
      const cmp = compare[f.sort];
      out = [...out].sort((a, b) => (f.dir === 'asc' ? cmp(a, b) : cmp(b, a)) || compare.name(a, b));
    }
    return out;
  }, [rows, index, f]);

  return { rows, visible, facets };
}
