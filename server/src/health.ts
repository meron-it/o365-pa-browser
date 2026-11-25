// Background health check. For each flow in an environment, the latest runs are read one flow at a
// time (so it takes at most one of the tenant's request slots and interactive calls stay fast) and
// stored in the runs cache. Health is then derived from whatever is cached.
// Order: flows that are on first, most recently modified first. Progress goes out as a throttled
// cache-updated event on the environment's health key.
import { type EnvHealth, type FlowHealth, type FlowSummary, type RunsPage, type Tenant, cacheKey, healthFromRuns } from '@pab/shared';
import type { SwrCache } from './cache.ts';
import { TTL } from './config.ts';
import type { EventBus } from './events.ts';
import type { PaClient } from './pa/client.ts';
import { fetchRunsPage } from './pa/runs.ts';

const EMIT_EVERY_MS = 2000;

export class HealthJob {
  private running = new Set<string>();

  constructor(private cache: SwrCache, private bus: EventBus, private client: PaClient, private now = () => Date.now()) {}

  /** Health per flow from the cache. Starts a background check when some flows are due. */
  summary(tenant: Tenant, envId: string): EnvHealth {
    const flows = this.cache.peek<FlowSummary[]>(cacheKey.flows(tenant.id, envId))?.data ?? [];
    const byFlow: Record<string, FlowHealth> = {};
    let pending = 0;
    for (const f of flows) {
      const h = this.healthOf(tenant.id, envId, f.id);
      if (h) byFlow[f.id] = h;
      if (this.due(tenant.id, envId, f.id)) pending++;
    }
    if (pending > 0) this.start(tenant, envId, flows);
    return { byFlow, pending, total: flows.length };
  }

  private healthOf(tenantId: string, envId: string, flowId: string): FlowHealth | null {
    const c = this.cache.peek<RunsPage>(cacheKey.runs(tenantId, envId, flowId));
    if (!c) return null;
    if (!c.data) return { status: 'unknown', total: 0, failed: 0, error: c.error };
    return { ...healthFromRuns(c.data.runs, c.fetchedAt), error: c.error };
  }

  private due(tenantId: string, envId: string, flowId: string) {
    const key = cacheKey.runs(tenantId, envId, flowId);
    const failedAt = this.cache.failedAt(key);
    if (failedAt && this.now() - failedAt < TTL.healthRecheck * 1000) return false;
    const c = this.cache.peek<RunsPage>(key);
    return !c?.fetchedAt || this.now() - Date.parse(c.fetchedAt) > TTL.healthRecheck * 1000;
  }

  private start(tenant: Tenant, envId: string, flows: FlowSummary[]) {
    const job = `${tenant.id}:${envId}`;
    if (this.running.has(job)) return;
    this.running.add(job);
    const order = [...flows].sort((a, b) =>
      Number(b.state === 'Started') - Number(a.state === 'Started') || (b.lastModifiedTime ?? '').localeCompare(a.lastModifiedTime ?? ''));
    const healthKey = cacheKey.health(tenant.id, envId);
    let lastEmit = 0;
    const emit = (force = false) => {
      if (!force && this.now() - lastEmit < EMIT_EVERY_MS) return;
      lastEmit = this.now();
      this.bus.emit({ type: 'cache-updated', key: healthKey, fetchedAt: new Date(lastEmit).toISOString() });
    };
    void (async () => {
      try {
        for (const f of order) {
          if (!this.due(tenant.id, envId, f.id)) continue;
          await this.cache.refresh({
            key: cacheKey.runs(tenant.id, envId, f.id),
            tenantId: tenant.id,
            ttl: TTL.runs,
            fetch: () => fetchRunsPage(this.client, tenant, envId, f.id),
          });
          emit();
        }
      } finally {
        this.running.delete(job);
        emit(true);
      }
    })();
  }
}
