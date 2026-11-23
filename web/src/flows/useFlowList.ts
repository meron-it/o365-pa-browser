import { useMemo } from 'react';
import MiniSearch from 'minisearch';
import type { Environment, FlowSummary } from '@pab/shared';
import type { FlowFilters, SortKey } from './filters.ts';
import { type TriggerKind, triggerKind, triggerLabel } from './trigger.ts';

export interface FlowRow extends FlowSummary {
  key: string;
  envName: string;
  triggerKind: TriggerKind;
  triggerText: string;
}

const STATE_ORDER: Record<string, number> = { Suspended: 0, Started: 1, Stopped: 2 };

const compare: Record<SortKey, (a: FlowRow, b: FlowRow) => number> = {
  name: (a, b) => a.name.localeCompare(b.name, undefined, { numeric: true, sensitivity: 'base' }),
  env: (a, b) => a.envName.localeCompare(b.envName),
  state: (a, b) => (STATE_ORDER[a.state] ?? 9) - (STATE_ORDER[b.state] ?? 9),
  trigger: (a, b) => a.triggerText.localeCompare(b.triggerText),
  modified: (a, b) => (a.lastModifiedTime ?? '').localeCompare(b.lastModifiedTime ?? ''),
  owner: (a, b) => Number(b.mine) - Number(a.mine),
};

/** Joins flows with environment names, then search -> filter -> sort. Also returns the values available per filter. */
export function useFlowList(flows: FlowSummary[], envs: Environment[], f: FlowFilters) {
  const rows = useMemo<FlowRow[]>(() => {
    const envName = new Map(envs.map((e) => [e.id, e.name]));
    return flows.map((x) => ({
      ...x,
      key: `${x.envId}/${x.id}`,
      envName: envName.get(x.envId) ?? x.envId,
      triggerKind: triggerKind(x.trigger),
      triggerText: triggerLabel(x),
    }));
  }, [flows, envs]);

  const index = useMemo(() => {
    const ms = new MiniSearch<FlowRow>({
      idField: 'key',
      fields: ['name', 'description', 'envName', 'connectorText', 'triggerText'],
      extractField: (doc, field) =>
        field === 'connectorText' ? doc.connectors.map((c) => c.displayName).join(' ') : String((doc as unknown as Record<string, unknown>)[field] ?? ''),
      searchOptions: { prefix: true, fuzzy: 0.2, combineWith: 'AND', boost: { name: 3 } },
    });
    ms.addAll(rows);
    return ms;
  }, [rows]);

  const facets = useMemo(() => {
    const connectors = new Map<string, number>();
    const states = new Map<string, number>();
    const triggers = new Map<TriggerKind, number>();
    for (const r of rows) {
      for (const c of r.connectors) connectors.set(c.displayName, (connectors.get(c.displayName) ?? 0) + 1);
      states.set(r.state, (states.get(r.state) ?? 0) + 1);
      triggers.set(r.triggerKind, (triggers.get(r.triggerKind) ?? 0) + 1);
    }
    const sorted = <K extends string>(m: Map<K, number>) => [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
    return { connectors: sorted(connectors), states: sorted(states), triggers: sorted(triggers) };
  }, [rows]);

  const visible = useMemo(() => {
    const q = f.q.trim();
    const byKey = new Map(rows.map((r) => [r.key, r]));
    let out = q ? index.search(q).flatMap((h) => byKey.get(h.id) ?? []) : rows;
    const inList = (list: string[], v: string) => list.length === 0 || list.includes(v);
    const since = f.modified ? Date.now() - Number(f.modified) * 86_400_000 : 0;
    out = out.filter(
      (r) =>
        inList(f.env, r.envId) &&
        inList(f.state, r.state) &&
        inList(f.trigger, r.triggerKind) &&
        (f.connector.length === 0 || r.connectors.some((c) => f.connector.includes(c.displayName))) &&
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
