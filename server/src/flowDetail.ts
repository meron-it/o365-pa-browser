import { type Environment, type Tenant, cacheKey } from '@pab/shared';
import type { Auth } from './auth/index.ts';
import type { SwrCache } from './cache.ts';
import { TTL } from './config.ts';
import type { PaClient } from './pa/client.ts';
import { fetchFlowDetail } from './pa/detail.ts';

/** Cache entry options for one flow's detail (used by the detail route and the connection usage scan) */
export function flowDetailEntry(cache: SwrCache, client: PaClient, auth: Auth, t: Tenant, envId: string, flowId: string) {
  return {
    key: cacheKey.flowDetail(t.id, envId, flowId),
    tenantId: t.id,
    ttl: TTL.flowDetail,
    fetch: () => fetchFlowDetail(client, auth, t, envId, flowId, dataverseUrlOf(cache, t.id, envId)),
  };
}

/** The environment's Dataverse URL, from the cached environment list (null without Dataverse) */
export function dataverseUrlOf(cache: SwrCache, tenantId: string, envId: string) {
  return cache.peek<Environment[]>(cacheKey.environments(tenantId))?.data?.find((e) => e.id === envId)?.dataverseUrl ?? null;
}
