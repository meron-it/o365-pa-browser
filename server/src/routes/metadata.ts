import type { FastifyInstance, FastifyReply } from 'fastify';
import { type Cached, type EnvSolutions, cacheKey } from '@pab/shared';
import type { Ctx } from '../app.ts';
import { TTL } from '../config.ts';
import { assignmentChanges, deprecationChanges, metadataBackup, projectInput, projectPatch, ruleInput, rulePatch } from '../metadata.ts';
import { fetchEnvironments } from '../pa/environments.ts';
import { fetchSolutions } from '../pa/solutions.ts';
import { ENV_ID, badRequest, notFound, tenantGuard } from './common.ts';

/** Projects, naming rules, manual assignments (local), and solution membership (Dataverse). */
export function registerMetadataRoutes(app: FastifyInstance, ctx: Ctx) {
  const { tenants, metadata, cache, client } = ctx;
  const withTenant = tenantGuard(tenants);
  /** Runs a write, turning validation and conflict errors into 400/409 */
  const write = <T>(reply: FastifyReply, fn: () => T) => {
    try { return fn(); } catch (e) { return badRequest(reply, e); }
  };

  app.get('/api/tenants/:id/metadata', withTenant((t) => metadata.get(t.id)));

  app.post('/api/tenants/:id/projects', withTenant((t, req, reply) =>
    write(reply, () => reply.code(201).send(metadata.createProject(t.id, projectInput.parse(req.body))))));

  app.patch('/api/tenants/:id/projects/:pid', withTenant<unknown, { pid: string }>((t, req, reply) =>
    write(reply, () => metadata.updateProject(t.id, req.params.pid, projectPatch.parse(req.body)) ?? notFound(reply, 'project'))));

  app.delete('/api/tenants/:id/projects/:pid', withTenant<unknown, { pid: string }>((t, req, reply) =>
    metadata.deleteProject(t.id, req.params.pid) ? reply.code(204).send() : notFound(reply, 'project')));

  app.post('/api/tenants/:id/rules', withTenant((t, req, reply) =>
    write(reply, () => {
      const r = metadata.createRule(t.id, ruleInput.parse(req.body));
      return r ? reply.code(201).send(r) : notFound(reply, 'project');
    })));

  app.patch('/api/tenants/:id/rules/:rid', withTenant<unknown, { rid: string }>((t, req, reply) =>
    write(reply, () => metadata.updateRule(t.id, req.params.rid, rulePatch.parse(req.body)) ?? notFound(reply, 'rule or project'))));

  app.delete('/api/tenants/:id/rules/:rid', withTenant<unknown, { rid: string }>((t, req, reply) =>
    metadata.deleteRule(t.id, req.params.rid) ? reply.code(204).send() : notFound(reply, 'rule')));

  /** Body: AssignmentChange[]. Answers with the changes that undo it. */
  app.put('/api/tenants/:id/assignments', withTenant((t, req, reply) =>
    write(reply, () => ({ undo: metadata.assign(t.id, assignmentChanges.parse(req.body)) }))));

  /** Body: DeprecationChange[]. Answers with the changes that undo it. */
  app.put('/api/tenants/:id/deprecated', withTenant((t, req, reply) =>
    write(reply, () => ({ undo: metadata.deprecate(t.id, deprecationChanges.parse(req.body)) }))));

  app.get('/api/tenants/:id/metadata/export', withTenant((t, _req, reply) => {
    const date = new Date().toISOString().slice(0, 10);
    return reply
      .header('Content-Disposition', `attachment; filename="flow-browser-projects-${t.id.slice(0, 8)}-${date}.json"`)
      .send(metadata.export(t.id));
  }));

  app.post('/api/tenants/:id/metadata/import', withTenant((t, req, reply) =>
    write(reply, () => {
      metadata.import(t.id, metadataBackup.parse(req.body));
      return metadata.get(t.id);
    })));

  // Environments without Dataverse have no solutions: answered as an empty, fresh result.
  app.get('/api/tenants/:id/environments/:envId/solutions', withTenant<{ refresh?: string }, { envId: string }>((t, req, reply) => {
    const { envId } = req.params;
    if (!ENV_ID.test(envId)) return reply.code(400).send({ error: 'Invalid environment id' });
    const envs = cache.get({ key: cacheKey.environments(t.id), tenantId: t.id, ttl: TTL.environments, fetch: () => fetchEnvironments(client, t) }).data;
    const url = envs?.find((e) => e.id === envId)?.dataverseUrl;
    if (!url) return { data: { solutions: [], byFlow: {} }, fetchedAt: null, stale: false, refreshing: false } satisfies Cached<EnvSolutions>;
    return cache.get({
      key: cacheKey.solutions(t.id, envId),
      tenantId: t.id,
      ttl: TTL.solutions,
      force: req.query.refresh === '1',
      fetch: () => fetchSolutions(client, t, url),
    });
  }));
}
