import Database from 'better-sqlite3';
import { chmodSync, existsSync } from 'node:fs';

// Append-only list. Each entry runs once, in order, tracked by PRAGMA user_version.
const MIGRATIONS: string[] = [
  `
  CREATE TABLE tenants (
    id TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    auth_mode TEXT NOT NULL CHECK (auth_mode IN ('az','msal')),
    az_subscription_id TEXT,
    az_config_dir TEXT,
    client_id TEXT,
    account_hint TEXT,
    read_only INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE TABLE cache (
    key TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL,
    payload TEXT NOT NULL,
    fetched_at TEXT NOT NULL,
    ttl_seconds INTEGER NOT NULL
  );
  CREATE INDEX cache_tenant ON cache(tenant_id);
  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // Phase 3: projects and naming rules (local metadata only)
  `
  CREATE TABLE projects (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    description TEXT,
    created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ','now'))
  );
  CREATE UNIQUE INDEX projects_name ON projects(tenant_id, name COLLATE NOCASE);
  CREATE TABLE naming_rules (
    id TEXT PRIMARY KEY,
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    pattern TEXT NOT NULL,
    priority INTEGER NOT NULL DEFAULT 0
  );
  -- A row is a manual assignment. project_id NULL = manually removed (rules don't apply to this flow).
  CREATE TABLE flow_projects (
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL,
    project_id TEXT REFERENCES projects(id) ON DELETE CASCADE,
    PRIMARY KEY (tenant_id, flow_id)
  );
  `,
  // Phase 4: per-flow local flags. Only "deprecated" for now; tags, notes and favourites can join it.
  `
  CREATE TABLE flow_meta (
    tenant_id TEXT NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    flow_id TEXT NOT NULL,
    deprecated_at TEXT,
    deprecated_note TEXT,
    PRIMARY KEY (tenant_id, flow_id)
  );
  `,
  // Several logins on one Entra tenant: tenants.id becomes this app's id per login, entra_id the tenant to sign in to
  `
  ALTER TABLE tenants ADD COLUMN entra_id TEXT;
  UPDATE tenants SET entra_id = id;
  `,
];

export type DB = Database.Database;

export function openDb(path: string): DB {
  const isNew = path !== ':memory:' && !existsSync(path);
  const db = new Database(path);
  if (isNew) chmodSync(path, 0o600);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  migrate(db);
  return db;
}

export function migrate(db: DB) {
  const current = db.pragma('user_version', { simple: true }) as number;
  for (let v = current; v < MIGRATIONS.length; v++) {
    db.transaction(() => {
      db.exec(MIGRATIONS[v]!);
      db.pragma(`user_version = ${v + 1}`);
    })();
  }
}

export function getSetting(db: DB, key: string): string | undefined {
  return (db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined)?.value;
}

export function setSetting(db: DB, key: string, value: string) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').run(key, value);
}
