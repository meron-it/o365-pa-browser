import { mkdirSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const dataDir = process.env.PA_BROWSER_HOME ?? join(homedir(), '.pa-browser');
mkdirSync(dataDir, { recursive: true, mode: 0o700 });
chmodSync(dataDir, 0o700);

export const config = {
  dataDir,
  dbPath: join(dataDir, 'pa-browser.sqlite'),
  msalCachePath: join(dataDir, 'msal-cache.json'),
  sessionTokenPath: join(dataDir, 'session-token'),
  host: '127.0.0.1',
  port: Number(process.env.PA_BROWSER_PORT ?? 4317),
  dev: process.argv.includes('--dev'),
  /** Vite dev server origin, allowed in dev mode only. */
  devOrigin: 'http://127.0.0.1:5173',
};

/** Seconds. Phase 2 adds flows; runs are capped at 5 min by design. */
export const TTL = {
  environments: 24 * 60 * 60,
  flows: 30 * 60,
  solutions: 60 * 60,
};
