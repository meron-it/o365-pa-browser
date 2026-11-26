// Runs a step for each flow of an environment, one flow at a time, so a sweep takes at most one of
// the tenant's request slots and interactive calls stay fast. One sweep per key at a time.
// Progress goes out as a throttled cache-updated event on `progressKey`, so the UI refetches it.
import type { FlowSummary } from '@pab/shared';
import type { EventBus } from './events.ts';

const EMIT_EVERY_MS = 2000;

export class FlowSweep {
  private running = new Map<string, { done: number; total: number }>();

  constructor(private bus: EventBus, private now = () => Date.now()) {}

  /** Remaining and total flows of a running sweep, or null */
  progress(key: string) {
    const p = this.running.get(key);
    return p ? { pending: p.total - p.done, total: p.total } : null;
  }

  /** Starts a sweep unless one is running for this key. Flows that are on go first, then most recently modified. */
  start(key: string, progressKey: string, flows: FlowSummary[], step: (f: FlowSummary) => Promise<void>) {
    if (this.running.has(key) || flows.length === 0) return;
    const progress = { done: 0, total: flows.length };
    this.running.set(key, progress);
    const order = [...flows].sort((a, b) =>
      Number(b.state === 'Started') - Number(a.state === 'Started') || (b.lastModifiedTime ?? '').localeCompare(a.lastModifiedTime ?? ''));
    let lastEmit = 0;
    const emit = (force = false) => {
      if (!force && this.now() - lastEmit < EMIT_EVERY_MS) return;
      lastEmit = this.now();
      this.bus.emit({ type: 'cache-updated', key: progressKey, fetchedAt: new Date(lastEmit).toISOString() });
    };
    void (async () => {
      try {
        for (const f of order) {
          await step(f);
          progress.done++;
          emit();
        }
      } finally {
        this.running.delete(key);
        emit(true);
      }
    })();
  }
}
