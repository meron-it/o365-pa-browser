import type { FastifyInstance, FastifyReply } from 'fastify';
import { type RunDetail, type Tenant, cacheKey } from '@pab/shared';
import type { Ctx } from '../app.ts';
import { TTL } from '../config.ts';
import { flowDetailEntry } from '../flowDetail.ts';
import { runsEntry } from '../health.ts';
import { fetchConnections } from '../pa/connections.ts';
import { PaApiError } from '../pa/client.ts';
import { fetchRepetitions, fetchRunDetail, fetchRunIo, fetchRunsPage } from '../pa/runs.ts';
import { ENV_ID, tenantGuard } from './common.ts';

const RUN_ID = /^[A-Za-z0-9]+$/;
const REPETITION = /^\d{1,12}$/;
const ACTIVE = new Set(['Running', 'Waiting']);

type FlowParams = { envId: string; flowId: string };
type RunParams = FlowParams & { runId: string };

/** Flow detail, run history (detail panel), per-environment health, and connections with their usage. */
export function registerFlowRoutes(app: FastifyInstance, ctx: Ctx) {
  const { tenants, auth, cache, client, health, usage, sites, fetchImpl } = ctx;
  const withTenant = tenantGuard(tenants);

  /** Validates the ids in the path; answers 400 and returns false when one is malformed */
  const valid = (reply: FastifyReply, p: Partial<RunParams>) => {
    const ok = (!p.envId || ENV_ID.test(p.envId)) && (!p.flowId || ENV_ID.test(p.flowId)) && (!p.runId || RUN_ID.test(p.runId));
    if (!ok) void reply.code(400).send({ error: 'Invalid id' });
    return ok;
  };
  /** Errors from a direct (uncached) Power Automate call keep their status */
  const direct = async <T>(reply: FastifyReply, fn: () => Promise<T>) => {
    try { return await fn(); } catch (e) {
      const status = e instanceof PaApiError && e.status >= 400 && e.status < 600 ? e.status : 502;
      return reply.code(status).send({ error: (e as Error).message });
    }
  };

  app.get('/api/tenants/:id/environments/:envId/flows/:flowId', withTenant<{ refresh?: string }, FlowParams>((t, req, reply) => {
    const { envId, flowId } = req.params;
    if (!valid(reply, req.params)) return;
    return cache.get({ ...flowDetailEntry(cache, client, auth, t, envId, flowId), force: req.query.refresh === '1' });
  }));

  // First page is cached (it also feeds health). ?next=<token> reads further pages directly.
  app.get('/api/tenants/:id/environments/:envId/flows/:flowId/runs', withTenant<{ refresh?: string; next?: string }, FlowParams>((t, req, reply) => {
    const { envId, flowId } = req.params;
    if (!valid(reply, req.params)) return;
    if (req.query.next) return direct(reply, () => fetchRunsPage(client, t, envId, flowId, { next: req.query.next }));
    return cache.get({ ...runsEntry(cache, client, t, envId, flowId), force: req.query.refresh === '1' });
  }));

  app.get('/api/tenants/:id/environments/:envId/flows/:flowId/runs/:runId', withTenant<{ refresh?: string }, RunParams>((t, req, reply) => {
    const { envId, flowId, runId } = req.params;
    if (!valid(reply, req.params)) return;
    const key = cacheKey.run(t.id, envId, flowId, runId);
    const prev = cache.peek<RunDetail>(key)?.data;
    return cache.get({
      key, tenantId: t.id, force: req.query.refresh === '1',
      ttl: prev && !ACTIVE.has(prev.run.status) ? TTL.runFinished : TTL.runActive,
      fetch: () => fetchRunDetail(client, t, envId, flowId, runId),
    });
  }));

  // Inputs/outputs are fetched on demand and not stored.
  app.get('/api/tenants/:id/environments/:envId/flows/:flowId/runs/:runId/io',
    withTenant<{ action?: string; trigger?: string; kind?: string; repetition?: string }, RunParams>((t: Tenant, req, reply) => {
      const { envId, flowId, runId } = req.params;
      const { action, trigger, kind, repetition } = req.query;
      if (!valid(reply, req.params)) return;
      if (!action || action.length > 200 || (kind !== 'inputs' && kind !== 'outputs')) return reply.code(400).send({ error: 'action and kind=inputs|outputs are required' });
      if (repetition !== undefined && !REPETITION.test(repetition)) return reply.code(400).send({ error: 'Invalid repetition' });
      return direct(reply, () => fetchRunIo(client, t, envId, flowId, runId, { name: action, isTrigger: trigger === '1', repetition }, kind, fetchImpl));
    }));

  // Iterations of an action inside a loop (their inputs/outputs aren't on the action itself)
  app.get('/api/tenants/:id/environments/:envId/flows/:flowId/runs/:runId/repetitions',
    withTenant<{ action?: string }, RunParams>((t: Tenant, req, reply) => {
      const { envId, flowId, runId } = req.params;
      const { action } = req.query;
      if (!valid(reply, req.params)) return;
      if (!action || action.length > 200) return reply.code(400).send({ error: 'action is required' });
      return direct(reply, () => fetchRepetitions(client, t, envId, flowId, runId, action));
    }));

  app.get('/api/tenants/:id/environments/:envId/health', withTenant<unknown, { envId: string }>((t, req, reply) => {
    if (!valid(reply, req.params)) return;
    return health.summary(t, req.params.envId);
  }));

  // ?only=unhealthy rechecks just the flows that look unhealthy
  app.post('/api/tenants/:id/environments/:envId/health/check', withTenant<{ only?: string }, { envId: string }>((t, req, reply) => {
    if (!valid(reply, req.params)) return;
    return { started: health.check(t, req.params.envId, req.query.only === 'unhealthy' ? 'unhealthy' : undefined) };
  }));

  app.get('/api/tenants/:id/environments/:envId/connections', withTenant<{ refresh?: string }, { envId: string }>((t, req, reply) => {
    const { envId } = req.params;
    if (!valid(reply, req.params)) return;
    return cache.get({
      key: cacheKey.connections(t.id, envId), tenantId: t.id, ttl: TTL.connections, force: req.query.refresh === '1',
      fetch: () => fetchConnections(client, t, envId),
    });
  }));

  app.get('/api/tenants/:id/environments/:envId/connections/usage', withTenant<unknown, { envId: string }>((t, req, reply) => {
    if (!valid(reply, req.params)) return;
    return usage.usage(t, req.params.envId);
  }));

  app.post('/api/tenants/:id/environments/:envId/connections/usage/scan', withTenant<unknown, { envId: string }>((t, req, reply) => {
    if (!valid(reply, req.params)) return;
    return { started: usage.scan(t, req.params.envId) };
  }));

  // SharePoint sites per flow, from cached flow details (the usage scan above reads the missing ones)
  app.get('/api/tenants/:id/environments/:envId/sites', withTenant<unknown, { envId: string }>((t, req, reply) => {
    if (!valid(reply, req.params)) return;
    return sites.sites(t, req.params.envId);
  }));
}
