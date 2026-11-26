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
    fetch: () => {
      const envs = cache.peek<Environment[]>(cacheKey.environments(t.id))?.data;
      return fetchFlowDetail(client, auth, t, envId, flowId, envs?.find((e) => e.id === envId)?.dataverseUrl ?? null);
    },
  };
}
