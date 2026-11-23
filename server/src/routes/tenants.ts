import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import type { Tenant } from '@pab/shared';
import { z } from 'zod';
import type { Ctx } from '../app.ts';
import { listAzAccounts } from '../auth/az.ts';
import { cacheKey } from '../cache.ts';
import { TTL } from '../config.ts';
import { fetchEnvironments } from '../pa/environments.ts';
import { fetchFlows } from '../pa/flows.ts';
import { tenantInput, tenantPatch } from '../tenants.ts';

function badRequest(reply: FastifyReply, e: unknown) {
  if (e instanceof z.ZodError) return reply.code(400).send({ error: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), code: 'VALIDATION' });
  const msg = (e as Error).message;
  if (/UNIQUE constraint/.test(msg)) return reply.code(409).send({ error: 'This tenant is already added.', code: 'EXISTS' });
  return reply.code(400).send({ error: msg });
}

export function registerTenantRoutes(app: FastifyInstance, ctx: Ctx) {
  const { tenants, auth, cache, client, bus } = ctx;
  const notFound = (reply: FastifyReply) => reply.code(404).send({ error: 'Unknown tenant', code: 'NOT_FOUND' });
  type Req<Q, P> = FastifyRequest<{ Params: { id: string } & P; Querystring: Q }>;
  /** Resolves :id to a tenant, or answers 404. Q = querystring, P = extra route params. */
  const withTenant = <Q = unknown, P extends Record<string, string> = Record<never, string>>(fn: (t: Tenant, req: Req<Q, P>, reply: FastifyReply) => unknown) =>
    async (req: Req<Q, P>, reply: FastifyReply) => {
      const t = tenants.get((req.params as { id: string }).id);
      return t ? fn(t, req, reply) : notFound(reply);
    };

  app.get('/api/tenants', async () => tenants.list());

  app.post('/api/tenants', async (req, reply) => {
    try {
      return reply.code(201).send(tenants.create(tenantInput.parse(req.body)));
    } catch (e) { return badRequest(reply, e); }
  });

  app.patch<{ Params: { id: string } }>('/api/tenants/:id', async (req, reply) => {
    try {
      const before = tenants.get(req.params.id);
      const t = tenants.update(req.params.id, tenantPatch.parse(req.body));
      if (!t) return notFound(reply);
      // Changing how we sign in invalidates cached tokens
      if (before && (before.authMode !== t.authMode || before.azSubscriptionId !== t.azSubscriptionId || before.azConfigDir !== t.azConfigDir || before.clientId !== t.clientId)) {
        auth.az.clear(t.id);
        bus.emit({ type: 'auth-changed', tenantId: t.id });
      }
      return t;
    } catch (e) { return badRequest(reply, e); }
  });

  app.delete('/api/tenants/:id', withTenant((t, _req, reply) => {
    cache.clearTenant(t.id);
    auth.az.clear(t.id);
    tenants.remove(t.id);
    return reply.code(204).send();
  }));

  app.get('/api/tenants/:id/auth', withTenant((t) => auth.status(t)));

  app.post('/api/tenants/:id/login', withTenant(async (t, _req, reply) => {
    try {
      const r = await auth.login(t);
      if (r.account && r.account !== t.accountHint) tenants.update(t.id, { accountHint: r.account });
      bus.emit({ type: 'auth-changed', tenantId: t.id });
      return r;
    } catch (e) {
      return reply.code(400).send({ error: (e as Error).message, code: 'LOGIN_FAILED' });
    }
  }));

  app.post('/api/tenants/:id/logout', withTenant(async (t, _req, reply) => {
    await auth.logout(t);
    bus.emit({ type: 'auth-changed', tenantId: t.id });
    return reply.code(204).send();
  }));

  app.get('/api/tenants/:id/environments', withTenant<{ refresh?: string }>((t, req) =>
    cache.get({
      key: cacheKey.environments(t.id),
      tenantId: t.id,
      ttl: TTL.environments,
      force: req.query.refresh === '1',
      fetch: () => fetchEnvironments(client, t),
    })));

  // One request per environment, so environments fill in independently and refresh on their own.
  app.get('/api/tenants/:id/environments/:envId/flows', withTenant<{ refresh?: string }, { envId: string }>((t, req, reply) => {
    const { envId } = req.params;
    if (!/^[A-Za-z0-9-]+$/.test(envId)) return reply.code(400).send({ error: 'Invalid environment id' });
    return cache.get({
      key: cacheKey.flows(t.id, envId),
      tenantId: t.id,
      ttl: TTL.flows,
      force: req.query.refresh === '1',
      fetch: () => fetchFlows(client, auth, t, envId),
    });
  }));

  app.get<{ Querystring: { configDir?: string } }>('/api/az/accounts', async (req, reply) => {
    try {
      return await listAzAccounts(req.query.configDir || null);
    } catch (e) {
      const err = e as NodeJS.ErrnoException;
      return reply.code(502).send({ error: err.code === 'ENOENT' ? 'Azure CLI (az) is not installed.' : err.message, code: 'AZ_FAILED' });
    }
  });
}
