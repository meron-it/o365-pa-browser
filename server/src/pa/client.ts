// HTTP client for the Power Platform APIs: picks the token audience by host, limits concurrency per
// tenant, retries 429 (honouring Retry-After) and transient 5xx, and follows nextLink paging.
import type { Tenant } from '@pab/shared';
import type { Auth } from '../auth/index.ts';
import { RESOURCES } from '../auth/index.ts';

export const FLOW = 'https://api.flow.microsoft.com/providers/Microsoft.ProcessSimple';
export const FLOW_V = 'api-version=2016-11-01';

export class PaApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
    this.name = 'PaApiError';
  }
}

export function resourceFor(url: string): string {
  const h = new URL(url).host;
  if (h === 'api.flow.microsoft.com') return RESOURCES.flow;
  // Environment-scoped Power Automate endpoints accept the Flow token (verified in Phase 0)
  if (h.endsWith('.environment.api.powerplatform.com')) return RESOURCES.flow;
  if (h === 'api.powerapps.com') return RESOURCES.powerapps;
  if (h === 'graph.microsoft.com') return RESOURCES.graph;
  if (h.endsWith('.dynamics.com')) return `https://${h}/`;
  throw new Error(`No token audience known for ${h}`);
}

class Semaphore {
  private queue: Array<() => void> = [];
  private active = 0;
  constructor(private max: number) {}
  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((r) => this.queue.push(r));
    this.active++;
    try { return await fn(); } finally {
      this.active--;
      this.queue.shift()?.();
    }
  }
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export interface RequestOptions { method?: string; body?: unknown; retries?: number }

export class PaClient {
  private limits = new Map<string, Semaphore>();

  constructor(private auth: Auth, private fetchImpl: typeof fetch = fetch, private concurrency = 4) {}

  async request<T>(tenant: Tenant, url: string, opts: RequestOptions = {}): Promise<T> {
    let sem = this.limits.get(tenant.id);
    if (!sem) this.limits.set(tenant.id, (sem = new Semaphore(this.concurrency)));
    const retries = opts.retries ?? 3;

    return sem.run(async () => {
      for (let attempt = 0; ; attempt++) {
        const { token } = await this.auth.getToken(tenant, resourceFor(url));
        const res = await this.fetchImpl(url, {
          method: opts.method ?? 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            ...(opts.body !== undefined && { 'Content-Type': 'application/json' }),
          },
          body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
        });
        if (res.ok) {
          const text = await res.text();
          return (text ? JSON.parse(text) : null) as T;
        }
        const retryable = res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504;
        if (retryable && attempt < retries) {
          const ra = Number(res.headers.get('retry-after'));
          await sleep(Number.isFinite(ra) && ra > 0 ? Math.min(ra, 60) * 1000 : 500 * 2 ** attempt);
          continue;
        }
        const body = await res.text();
        let code: string | undefined, message = body.slice(0, 500);
        try {
          const j = JSON.parse(body);
          code = j.error?.code ?? j.code;
          message = j.error?.message ?? j.message ?? message;
        } catch { /* not JSON */ }
        throw new PaApiError(res.status, `${res.status} ${code ?? ''} ${message}`.replace(/\s+/g, ' ').trim(), code);
      }
    });
  }

  /** GET with nextLink / @odata.nextLink paging. */
  async getAll<T>(tenant: Tenant, url: string): Promise<T[]> {
    const items: T[] = [];
    let next: string | undefined = url;
    while (next) {
      const page: { value?: T[]; nextLink?: string; '@odata.nextLink'?: string } = await this.request(tenant, next);
      items.push(...(page.value ?? []));
      next = page.nextLink ?? page['@odata.nextLink'];
    }
    return items;
  }
}
