import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Tenant } from '@pab/shared';
import { z } from 'zod';
import type { TenantRepo } from '../tenants.ts';
import { ConflictError } from '../metadata.ts';

export function badRequest(reply: FastifyReply, e: unknown) {
  if (e instanceof z.ZodError) return reply.code(400).send({ error: e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '), code: 'VALIDATION' });
  if (e instanceof ConflictError) return reply.code(409).send({ error: e.message, code: 'EXISTS' });
  const msg = (e as Error).message;
  if (/UNIQUE constraint/.test(msg)) return reply.code(409).send({ error: 'This tenant is already added.', code: 'EXISTS' });
  return reply.code(400).send({ error: msg });
}

export const notFound = (reply: FastifyReply, what = 'tenant') => reply.code(404).send({ error: `Unknown ${what}`, code: 'NOT_FOUND' });

export type TenantReq<Q, P> = FastifyRequest<{ Params: { id: string } & P; Querystring: Q }>;

/** Wraps a handler so :id resolves to a tenant, or answers 404. Q = querystring, P = extra route params. */
export const tenantGuard = (tenants: TenantRepo) =>
  <Q = unknown, P extends Record<string, string> = Record<never, string>>(fn: (t: Tenant, req: TenantReq<Q, P>, reply: FastifyReply) => unknown) =>
    async (req: TenantReq<Q, P>, reply: FastifyReply) => {
      const t = tenants.get((req.params as { id: string }).id);
      return t ? fn(t, req, reply) : notFound(reply);
    };

export const ENV_ID = /^[A-Za-z0-9-]+$/;
