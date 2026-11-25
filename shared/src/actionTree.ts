// Builds the action tree of a run: the structure comes from the flow definition (scopes, conditions,
// loops, switches), the status of each action from the run's flat action list. Actions that didn't
// run (skipped branches) keep status null. Without a definition, the run's actions become a flat list.
import type { RunAction } from './index.ts';

interface DefAction {
  type?: string;
  runAfter?: Record<string, unknown>;
  actions?: Record<string, DefAction>;
  else?: { actions?: Record<string, DefAction> };
  cases?: Record<string, { case?: unknown; actions?: Record<string, DefAction> }>;
  default?: { actions?: Record<string, DefAction> };
}

export interface ActionNode {
  name: string;
  type: string;
  run: RunAction | null;
  /** Child actions (scope, loop, "if yes") */
  children: ActionNode[];
  /** Extra labelled branches: "If no", switch cases, "Default" */
  branches: { label: string; children: ActionNode[] }[];
}

/** Run order within one level: by runAfter dependencies, then by name for a stable result. */
function ordered(actions: Record<string, DefAction>): [string, DefAction][] {
  const entries = Object.entries(actions);
  const done = new Set<string>();
  const out: [string, DefAction][] = [];
  while (out.length < entries.length) {
    const ready = entries.filter(([n, a]) => !done.has(n) && Object.keys(a.runAfter ?? {}).every((d) => done.has(d) || !(d in actions)));
    // A cycle can't happen in a valid definition; still, never loop forever
    const batch = ready.length ? ready : entries.filter(([n]) => !done.has(n));
    batch.sort((a, b) => a[0].localeCompare(b[0]));
    for (const e of batch) { done.add(e[0]); out.push(e); }
  }
  return out;
}

function build(actions: Record<string, DefAction> | undefined, runs: Map<string, RunAction>): ActionNode[] {
  return ordered(actions ?? {}).map(([name, a]) => {
    const branches: ActionNode['branches'] = [];
    if (a.type === 'If') branches.push({ label: 'If no', children: build(a.else?.actions, runs) });
    if (a.type === 'Switch') {
      for (const [label, c] of Object.entries(a.cases ?? {})) branches.push({ label: `Case ${String(c.case ?? label)}`, children: build(c.actions, runs) });
      branches.push({ label: 'Default', children: build(a.default?.actions, runs) });
    }
    return { name, type: a.type ?? '', run: runs.get(name) ?? null, children: build(a.actions, runs), branches };
  });
}

export function buildActionTree(definition: unknown, actions: RunAction[]): { trigger: RunAction | null; nodes: ActionNode[] } {
  const trigger = actions.find((a) => a.isTrigger) ?? null;
  const runs = new Map(actions.filter((a) => !a.isTrigger).map((a) => [a.name, a]));
  const def = (definition ?? null) as { actions?: Record<string, DefAction> } | null;
  if (!def?.actions) {
    return { trigger, nodes: [...runs.values()].map((r) => ({ name: r.name, type: '', run: r, children: [], branches: [] })) };
  }
  return { trigger, nodes: build(def.actions, runs) };
}

/** Every node, depth first (for "expand all", searching the failed action, …) */
export function* walk(nodes: ActionNode[]): Generator<ActionNode> {
  for (const n of nodes) {
    yield n;
    yield* walk(n.children);
    for (const b of n.branches) yield* walk(b.children);
  }
}
