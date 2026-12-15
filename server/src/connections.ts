// Which flows use which connection. Connection references live in each flow's detail, which the flow
// list doesn't include, so usage comes from the flow details this app has cached (any flow opened in
// the panel). scan() reads the missing ones on request, one flow at a time; it never starts by itself.
import { type ConnectionUsage, type FlowDetail, type FlowSummary, type Tenant, cacheKey } from '@pab/shared';
import type { Auth } from './auth/index.ts';
import type { SwrCache } from './cache.ts';
import { TTL } from './config.ts';
import { flowDetailEntry } from './flowDetail.ts';
import type { PaClient } from './pa/client.ts';
import type { FlowSweep } from './sweep.ts';

export class ConnectionUsageJob {
  constructor(private cache: SwrCache, private sweep: FlowSweep, private client: PaClient, private auth: Auth, private now = () => Date.now()) {}

  usage(tenant: Tenant, envId: string): ConnectionUsage {
    const flows = this.flows(tenant.id, envId);
    const byConnection: Record<string, string[]> = {};
    let known = 0;
    for (const f of flows) {
      const d = this.cache.peek<FlowDetail>(cacheKey.flowDetail(tenant.id, envId, f.id))?.data;
      if (!d) continue;
      known++;
      for (const c of d.connections) if (c.connectionName) (byConnection[c.connectionName] ??= []).push(f.id);
    }
    return { byConnection, known, flows: flows.length, ...this.progress(tenant.id, envId) };
  }

  /** Reads the details of flows not read in the last TTL.usageRescan. Returns how many will be read. */
  scan(tenant: Tenant, envId: string): number {
    const key = this.jobKey(tenant.id, envId);
    const job = this.sweep.progress(key);
    if (job) return job.pending;
    const due = this.flows(tenant.id, envId).filter((f) => {
      const at = this.cache.peek<FlowDetail>(cacheKey.flowDetail(tenant.id, envId, f.id))?.fetchedAt;
      return !at || this.now() - Date.parse(at) > TTL.usageRescan * 1000;
    });
    this.sweep.start(key, cacheKey.connectionUsage(tenant.id, envId), due, (f) =>
      this.cache.refresh(flowDetailEntry(this.cache, this.client, this.auth, tenant, envId, f.id)));
    return due.length;
  }

  /** Progress of a running scan (also used for SharePoint sites, which come from the same flow details) */
  progress(tenantId: string, envId: string) {
    const job = this.sweep.progress(this.jobKey(tenantId, envId));
    return { pending: job?.pending ?? 0, scanTotal: job?.total ?? 0 };
  }

  private jobKey(tenantId: string, envId: string) { return `usage:${tenantId}:${envId}`; }

  private flows(tenantId: string, envId: string) {
    return this.cache.peek<FlowSummary[]>(cacheKey.flows(tenantId, envId))?.data ?? [];
  }
}
