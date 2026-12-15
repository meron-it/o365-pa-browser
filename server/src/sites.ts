// SharePoint sites per flow. Like connection usage, they come from the flow details this app has cached
// (opened in the panel, or read by the connection usage scan), so reading them costs no API calls apart
// from the environment variables, which resolve sites that solution flows take from @parameters('…').
import { type ConnRefs, type EnvSites, type EnvVars, type FlowDetail, type FlowSite, type FlowSummary, type Tenant, cacheKey, displaySite, extractSharePoint, guessTenantRoot } from '@pab/shared';
import type { SwrCache } from './cache.ts';
import { TTL } from './config.ts';
import type { ConnectionUsageJob } from './connections.ts';
import { dataverseUrlOf } from './flowDetail.ts';
import type { PaClient } from './pa/client.ts';
import { fetchEnvVars } from './pa/envvars.ts';

export class SitesJob {
  constructor(private cache: SwrCache, private usage: ConnectionUsageJob, private client: PaClient) {}

  sites(tenant: Tenant, envId: string): EnvSites {
    const flows = this.cache.peek<FlowSummary[]>(cacheKey.flows(tenant.id, envId))?.data ?? [];
    const vars = this.envVars(tenant, envId);
    const byFlow: Record<string, FlowSite[]> = {};
    for (const f of flows) {
      const d = this.cache.peek<FlowDetail>(cacheKey.flowDetail(tenant.id, envId, f.id))?.data;
      if (!d) continue;
      const connectionReferences: ConnRefs = Object.fromEntries(d.connections.map((c) => [c.key, { id: c.apiName }]));
      byFlow[f.id] = extractSharePoint(d.definition, { connectionReferences, envVars: vars.data, tenantRoot: '' }).sites; // '' = no per-flow guess; set below
    }
    // Displays are relative to the environment's most used SharePoint host
    const all = Object.values(byFlow).flat();
    const root = guessTenantRoot(all.flatMap((x) => x.site ?? []));
    for (const x of all) if (x.site) x.display = displaySite(x.site, root);
    return {
      byFlow, tenantRoot: root ?? null, envVarsError: vars.error,
      known: Object.keys(byFlow).length, flows: flows.length, ...this.usage.progress(tenant.id, envId),
    };
  }

  /** Cached env vars; fetched in the background when missing or stale (none without Dataverse) */
  private envVars(tenant: Tenant, envId: string): { data: EnvVars; error: string | null } {
    const dataverseUrl = dataverseUrlOf(this.cache, tenant.id, envId);
    if (!dataverseUrl) return { data: {}, error: null };
    const c = this.cache.get({
      key: cacheKey.envVars(tenant.id, envId), tenantId: tenant.id, ttl: TTL.envVars,
      fetch: () => fetchEnvVars(this.client, tenant, dataverseUrl),
    });
    return { data: c.data ?? {}, error: c.error ?? null };
  }
}
