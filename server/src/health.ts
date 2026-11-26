// Health check. Health is derived from each flow's cached latest runs (kept in SQLite), so reading it
// costs nothing. Reading runs is heavy, so it only happens when asked: check() goes through an
// environment's flows one at a time (see FlowSweep), skipping flows checked in the last TTL.healthRecheck.
// With only 'unhealthy' it rechecks just the flows that look unhealthy, without that skip.
import { type EnvHealth, type FlowHealth, type FlowSummary, type RunsPage, type Tenant, UNHEALTHY, cacheKey, healthFromRuns } from '@pab/shared';
import type { SwrCache } from './cache.ts';
import { TTL } from './config.ts';
import type { PaClient } from './pa/client.ts';
import { fetchRunsPage } from './pa/runs.ts';
import type { FlowSweep } from './sweep.ts';

/**
 * Cache entry for a flow's first page of runs. Power Automate drops runs after 28 days, so each fetch
 * carries the newest run start seen so far forward (lastKnownRunAt); that's how a flow idle for 90 days shows.
 */
export function runsEntry(cache: SwrCache, client: PaClient, tenant: Tenant, envId: string, flowId: string) {
  const key = cacheKey.runs(tenant.id, envId, flowId);
  return {
    key,
    tenantId: tenant.id,
    ttl: TTL.runs,
    fetch: async (): Promise<RunsPage> => {
      const page = await fetchRunsPage(client, tenant, envId, flowId);
      const before = cache.peek<RunsPage>(key)?.data?.lastKnownRunAt ?? null;
      const newest = page.runs[0]?.startTime ?? null;
      return { ...page, lastKnownRunAt: newest && (!before || newest > before) ? newest : before };
    },
  };
}

const jobKey = (tenantId: string, envId: string) => `${tenantId}:${envId}`;

export class HealthJob {
  constructor(private cache: SwrCache, private sweep: FlowSweep, private client: PaClient, private now = () => Date.now()) {}

  /** Health per flow from the cache, plus the progress of a running check. Never reads runs. */
  summary(tenant: Tenant, envId: string): EnvHealth {
    const flows = this.flows(tenant.id, envId);
    const byFlow: Record<string, FlowHealth> = {};
    for (const f of flows) {
      const h = this.healthOf(tenant.id, envId, f.id);
      if (h) byFlow[f.id] = h;
    }
    const job = this.sweep.progress(jobKey(tenant.id, envId));
    return { byFlow, pending: job?.pending ?? 0, total: job?.total ?? 0 };
  }

  /**
   * Starts checking the environment's flows that weren't checked recently, or with only 'unhealthy' the
   * flows whose cached health is unhealthy (checked now, however recently). Returns how many will be read.
   */
  check(tenant: Tenant, envId: string, only?: 'unhealthy'): number {
    const job = this.sweep.progress(jobKey(tenant.id, envId));
    if (job) return job.pending;
    const flows = this.flows(tenant.id, envId);
    const due = only === 'unhealthy'
      ? flows.filter((f) => {
        const status = this.healthOf(tenant.id, envId, f.id)?.status;
        return f.state !== 'Suspended' && !!status && UNHEALTHY.includes(status);
      })
      : flows.filter((f) => this.due(tenant.id, envId, f.id));
    this.start(tenant, envId, due, only === 'unhealthy');
    return due.length;
  }

  private flows(tenantId: string, envId: string) {
    return this.cache.peek<FlowSummary[]>(cacheKey.flows(tenantId, envId))?.data ?? [];
  }

  private healthOf(tenantId: string, envId: string, flowId: string): FlowHealth | null {
    const c = this.cache.peek<RunsPage>(cacheKey.runs(tenantId, envId, flowId));
    if (!c) return null;
    if (!c.data) return { status: 'unknown', total: 0, failed: 0, error: c.error };
    return { ...healthFromRuns(c.data.runs, c.fetchedAt, c.data.lastKnownRunAt ?? null, this.now()), error: c.error };
  }

  private due(tenantId: string, envId: string, flowId: string) {
    const key = cacheKey.runs(tenantId, envId, flowId);
    const failedAt = this.cache.failedAt(key);
    if (failedAt && this.now() - failedAt < TTL.healthRecheck * 1000) return false;
    const c = this.cache.peek<RunsPage>(key);
    return !c?.fetchedAt || this.now() - Date.parse(c.fetchedAt) > TTL.healthRecheck * 1000;
  }

  private start(tenant: Tenant, envId: string, flows: FlowSummary[], always: boolean) {
    this.sweep.start(jobKey(tenant.id, envId), cacheKey.health(tenant.id, envId), flows, async (f) => {
      // A flow rechecked by hand while the sweep was on its way is skipped
      if (!always && !this.due(tenant.id, envId, f.id)) return;
      await this.cache.refresh(runsEntry(this.cache, this.client, tenant, envId, f.id));
    });
  }
}
