import open from 'open';
import { existsSync } from 'node:fs';
import { buildApp, WEB_DIST } from './app.ts';
import { config } from './config.ts';
import { openDb } from './db.ts';
import { loadSessionToken } from './security.ts';

const db = openDb(config.dbPath);
const sessionToken = loadSessionToken(config.sessionTokenPath);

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
  console.error(`\nPort ${config.port} is already in use: probably another Flow Browser instance (e.g. \`pnpm dev\`).`);
  console.error(`Stop it, or start this one on another port: PA_BROWSER_PORT=4318 pnpm start\n`);
  db.close();
  process.exit(1);
}

const base = config.dev ? config.devOrigin : `http://${config.host}:${config.port}`;
const launch = `${base}/api/session?token=${sessionToken}`;
console.log(`\nPower Automate browser running on ${base}`);
console.log(`Open: ${launch}\n`);
if (!config.dev && !existsSync(WEB_DIST)) console.warn('web/dist is missing. Run `npm run build` first.');
if (!config.dev && !process.argv.includes('--no-open')) await open(launch).catch(() => {});

for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.on(sig, async () => {
    await app.close();
    db.close();
    process.exit(0);
  });
