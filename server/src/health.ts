// Health check. Health is derived from each flow's cached latest runs (kept in SQLite), so reading it
// costs nothing. Reading runs is heavy, so it only happens when asked: check() goes through an
// environment's flows one at a time (see FlowSweep), skipping flows checked in the last TTL.healthRecheck.
import { type EnvHealth, type FlowHealth, type FlowSummary, type RunsPage, type Tenant, cacheKey, healthFromRuns } from '@pab/shared';
import type { SwrCache } from './cache.ts';
import { TTL } from './config.ts';
import type { PaClient } from './pa/client.ts';
import { fetchRunsPage } from './pa/runs.ts';
import type { FlowSweep } from './sweep.ts';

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

  /** Starts checking the environment's flows that weren't checked recently. Returns how many will be read. */
  check(tenant: Tenant, envId: string): number {
    const job = this.sweep.progress(jobKey(tenant.id, envId));
    if (job) return job.pending;
    const due = this.flows(tenant.id, envId).filter((f) => this.due(tenant.id, envId, f.id));
    this.start(tenant, envId, due);
    return due.length;
  }

  private flows(tenantId: string, envId: string) {
    return this.cache.peek<FlowSummary[]>(cacheKey.flows(tenantId, envId))?.data ?? [];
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
    this.sweep.start(jobKey(tenant.id, envId), cacheKey.health(tenant.id, envId), flows, async (f) => {
      if (!this.due(tenant.id, envId, f.id)) return;
      await this.cache.refresh({
        key: cacheKey.runs(tenant.id, envId, f.id),
        tenantId: tenant.id,
        ttl: TTL.runs,
        fetch: () => fetchRunsPage(this.client, tenant, envId, f.id),
      });
    });
  }
}
