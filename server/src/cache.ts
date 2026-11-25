// Stale-while-revalidate cache backed by SQLite.
// get() always answers immediately with whatever is stored, and starts a background refresh when the
// entry is missing, older than its TTL, or `force` is set. Refreshes are deduplicated per key.
// When a refresh finishes, a `cache-updated` event goes out on the bus so the UI can refetch.
// After a failed refresh, automatic refreshes for that key pause for FAILURE_BACKOFF_MS (a manual
// refresh with `force` still goes through). Without this, "failed -> UI refetches -> still stale ->
// refresh again" loops forever.
import type { Cached } from '@pab/shared';
import type { DB } from './db.ts';
import type { EventBus } from './events.ts';

interface Row { payload: string; fetched_at: string; ttl_seconds: number }

export const FAILURE_BACKOFF_MS = 60_000;

export class SwrCache {
  private inflight = new Map<string, Promise<void>>();
  private errors = new Map<string, { message: string; at: number }>();

  constructor(private db: DB, private bus: EventBus, private now = () => Date.now()) {}

  get<T>(opts: { key: string; tenantId: string; ttl: number; fetch: () => Promise<T>; force?: boolean }): Cached<T> {
    const row = this.db.prepare('SELECT payload, fetched_at, ttl_seconds FROM cache WHERE key = ?').get(opts.key) as Row | undefined;
    const ageS = row ? (this.now() - Date.parse(row.fetched_at)) / 1000 : Infinity;
    const stale = ageS > opts.ttl;
    const failedAt = this.errors.get(opts.key)?.at;
    const backingOff = failedAt !== undefined && this.now() - failedAt < FAILURE_BACKOFF_MS;
    if (opts.force || (stale && !backingOff)) void this.refresh(opts);
    return {
      data: row ? (JSON.parse(row.payload) as T) : null,
      fetchedAt: row?.fetched_at ?? null,
      stale,
      refreshing: this.inflight.has(opts.key),
      error: this.errors.get(opts.key)?.message ?? null,
    };
  }

  /** Starts (or joins) a refresh. Never rejects; failures are reported via the bus and get().error. */
  refresh<T>(opts: { key: string; tenantId: string; ttl: number; fetch: () => Promise<T> }): Promise<void> {
    const existing = this.inflight.get(opts.key);
    if (existing) return existing;
    this.bus.emit({ type: 'refresh-started', key: opts.key });
    const p = (async () => {
      try {
        const data = await opts.fetch();
        const fetchedAt = new Date(this.now()).toISOString();
        this.db
          .prepare(`INSERT INTO cache (key, tenant_id, payload, fetched_at, ttl_seconds) VALUES (?, ?, ?, ?, ?)
                    ON CONFLICT(key) DO UPDATE SET payload = excluded.payload, fetched_at = excluded.fetched_at, ttl_seconds = excluded.ttl_seconds`)
          .run(opts.key, opts.tenantId, JSON.stringify(data), fetchedAt, opts.ttl);
        this.errors.delete(opts.key);
        this.bus.emit({ type: 'cache-updated', key: opts.key, fetchedAt });
      } catch (e) {
        const msg = (e as Error).message || String(e);
        this.errors.set(opts.key, { message: msg, at: this.now() });
        this.bus.emit({ type: 'refresh-failed', key: opts.key, error: msg });
      } finally {
        this.inflight.delete(opts.key);
      }
    })();
    this.inflight.set(opts.key, p);
    return p;
  }

  isRefreshing(key: string) { return this.inflight.has(key); }

  /** What's stored for a key, without starting a refresh. */
  peek<T>(key: string): { data: T; fetchedAt: string; error: string | null } | null {
    const row = this.db.prepare('SELECT payload, fetched_at FROM cache WHERE key = ?').get(key) as Pick<Row, 'payload' | 'fetched_at'> | undefined;
    const error = this.errors.get(key)?.message ?? null;
    if (!row) return error ? { data: null as T, fetchedAt: '', error } : null;
    return { data: JSON.parse(row.payload) as T, fetchedAt: row.fetched_at, error };
  }

  /** Time of the last failed refresh, if the latest attempt failed */
  failedAt(key: string): number | undefined { return this.errors.get(key)?.at; }

  clearTenant(tenantId: string) {
    this.db.prepare('DELETE FROM cache WHERE tenant_id = ?').run(tenantId);
    for (const k of this.errors.keys()) if (k.includes(`:${tenantId}`)) this.errors.delete(k);
  }
}

export { cacheKey } from '@pab/shared';
