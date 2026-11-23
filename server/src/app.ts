import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Auth } from './auth/index.ts';
import { SwrCache } from './cache.ts';
import type { DB } from './db.ts';
import { EventBus, registerEvents } from './events.ts';
import { PaClient } from './pa/client.ts';
import { registerTenantRoutes } from './routes/tenants.ts';
import { registerMetadataRoutes } from './routes/metadata.ts';
import { MetadataRepo } from './metadata.ts';
import { registerSecurity } from './security.ts';
import { TenantRepo } from './tenants.ts';

export interface Ctx {
  db: DB;
  bus: EventBus;
  cache: SwrCache;
  auth: Auth;
  client: PaClient;
  tenants: TenantRepo;
  metadata: MetadataRepo;
}

export interface AppOptions {
  db: DB;
  sessionToken: string;
  port: number;
  msalCachePath: string;
  extraOrigins?: string[];
  /** Overrides for tests */
  auth?: Auth;
  fetchImpl?: typeof fetch;
  logger?: boolean;
  serveWeb?: boolean;
}

export const WEB_DIST = fileURLToPath(new URL('../../web/dist/', import.meta.url));

export async function buildApp(o: AppOptions): Promise<{ app: FastifyInstance; ctx: Ctx }> {
  const app = Fastify({ logger: o.logger ? { level: 'info' } : false });
  await app.register(cookie);

  const bus = new EventBus();
  const auth = o.auth ?? new Auth(o.msalCachePath);
  const ctx: Ctx = {
    db: o.db, bus, auth,
    cache: new SwrCache(o.db, bus),
    client: new PaClient(auth, o.fetchImpl),
    tenants: new TenantRepo(o.db),
    metadata: new MetadataRepo(o.db),
  };

  registerSecurity(app, { token: o.sessionToken, port: o.port, extraOrigins: o.extraOrigins });
  registerEvents(app, bus);
  app.get('/api/health', async () => ({ ok: true, dev: !o.serveWeb }));
  registerTenantRoutes(app, ctx);
  registerMetadataRoutes(app, ctx);

  if (o.serveWeb && existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, { root: WEB_DIST });
    // SPA fallback: client-side routes get index.html
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html'));
  }
  return { app, ctx };
}
