import open from 'open';
import { existsSync } from 'node:fs';
import { buildApp, WEB_DIST } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { SESSION_COOKIE, loadSessionToken } from './security.ts';

const db = openDb(config.dbPath);
const sessionToken = loadSessionToken(config.sessionTokenPath);
const baseUrl = (dev: boolean) => (dev ? config.devOrigin : `http://${config.host}:${config.port}`);
const launchUrl = (dev: boolean) => `${baseUrl(dev)}/api/session?token=${sessionToken}`;

const { app } = await buildApp({
  db,
  sessionToken,
  port: config.port,
  msalCachePath: config.msalCachePath,
  extraOrigins: config.dev ? [config.devOrigin] : [],
  logger: config.dev,
  serveWeb: !config.dev,
});

try {
  await app.listen({ host: config.host, port: config.port });
} catch (e) {
  if ((e as NodeJS.ErrnoException).code !== 'EADDRINUSE') throw e;
  db.close();
  // Same data dir means same session token, so we can ask the running instance who it is.
  const running = await fetch(`http://${config.host}:${config.port}/api/health`, { headers: { cookie: `${SESSION_COOKIE}=${sessionToken}` } })
    .then((r) => (r.ok ? (r.json() as Promise<{ ok: boolean; dev?: boolean }>) : null))
    .catch(() => null);
  if (running?.ok) {
    const url = launchUrl(!!running.dev);
    console.log(`\nFlow Browser is already running. Opening it: ${url}\n`);
    if (!process.argv.includes('--no-open')) await open(url).catch(() => {});
    process.exit(0);
  }
  console.error(`\nPort ${config.port} is in use by another program. Start on another port: PA_BROWSER_PORT=4318 pnpm start\n`);
  process.exit(1);
}

const launch = launchUrl(config.dev);
console.log(`\nPower Automate browser running on ${baseUrl(config.dev)}`);
console.log(`Open: ${launch}\n`);
if (!config.dev && !existsSync(WEB_DIST)) console.warn('web/dist is missing. Run `pnpm build` first.');
if (!config.dev && !process.argv.includes('--no-open')) await open(launch).catch(() => {});

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
