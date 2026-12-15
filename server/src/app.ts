import Fastify, { type FastifyInstance } from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Auth } from './auth/index.ts';
import { SwrCache } from './cache.ts';
import type { DB } from './db.ts';
import { EventBus, registerEvents } from './events.ts';
import { PaClient } from './pa/client.ts';
import { registerTenantRoutes } from './routes/tenants.ts';
import { registerMetadataRoutes } from './routes/metadata.ts';
import { registerFlowRoutes } from './routes/flows.ts';
import { ConnectionUsageJob } from './connections.ts';
import { HealthJob } from './health.ts';
import { MetadataRepo } from './metadata.ts';
import { registerSecurity } from './security.ts';
import { SitesJob } from './sites.ts';
import { FlowSweep } from './sweep.ts';
import { TenantRepo } from './tenants.ts';

/** App version, from the root package.json (bumped per phase, tagged v<version>) */
export const VERSION: string = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')).version;

export interface Ctx {
  db: DB;
  bus: EventBus;
  cache: SwrCache;
  auth: Auth;
  client: PaClient;
  tenants: TenantRepo;
  metadata: MetadataRepo;
  health: HealthJob;
  usage: ConnectionUsageJob;
  sites: SitesJob;
  /** Plain fetch for unauthenticated calls (run input/output links); injectable for tests */
  fetchImpl: typeof fetch;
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
  const cache = new SwrCache(o.db, bus);
  const client = new PaClient(auth, o.fetchImpl);
  const sweep = new FlowSweep(bus);
  const usage = new ConnectionUsageJob(cache, sweep, client, auth);
  const ctx: Ctx = {
    db: o.db, bus, auth, cache, client,
    fetchImpl: o.fetchImpl ?? fetch,
    tenants: new TenantRepo(o.db),
    metadata: new MetadataRepo(o.db),
    health: new HealthJob(cache, sweep, client),
    usage,
    sites: new SitesJob(cache, usage, client),
  };

  registerSecurity(app, { token: o.sessionToken, port: o.port, extraOrigins: o.extraOrigins });
  registerEvents(app, bus);
  app.get('/api/health', async () => ({ ok: true, version: VERSION, dev: !o.serveWeb }));
  registerTenantRoutes(app, ctx);
  registerMetadataRoutes(app, ctx);
  registerFlowRoutes(app, ctx);

  if (o.serveWeb && existsSync(WEB_DIST)) {
    await app.register(fastifyStatic, { root: WEB_DIST });
    // SPA fallback: client-side routes get index.html
    app.setNotFoundHandler((req, reply) =>
      req.url.startsWith('/api/') ? reply.code(404).send({ error: 'Not found' }) : reply.sendFile('index.html'));
  }
  return { app, ctx };
}
