import { useSyncExternalStore } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { AuthStatus, AzAccountOption, Cached, Environment, Tenant, TenantInput } from '@pab/shared';
import { cacheKey } from '@pab/shared';

export class ApiError extends Error {
  constructor(public status: number, message: string, public code?: string) {
    super(message);
  }
}

// Set once any API call answers NO_SESSION (this browser has no session cookie). App shows a
// dedicated screen instead of letting every component show its own error.
let sessionLost = false;
const sessionListeners = new Set<() => void>();
export const useSessionLost = () =>
  useSyncExternalStore((l) => { sessionListeners.add(l); return () => sessionListeners.delete(l); }, () => sessionLost);

export async function api<T>(path: string, init?: { method?: string; body?: unknown }): Promise<T> {
  const res = await fetch(path, {
    method: init?.method ?? 'GET',
    headers: init?.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
  });
  if (res.status === 204) return undefined as T;
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (json.code === 'NO_SESSION' && !sessionLost) {
      sessionLost = true;
      sessionListeners.forEach((l) => l());
    }
    throw new ApiError(res.status, json.error ?? res.statusText, json.code);
  }
  return json as T;
}

// ---- Cached (stale-while-revalidate) resources ----
// Query key = ['cached', serverCacheKey]. The URL travels in `meta` so the global refresh button
// can re-request every active cached query with ?refresh=1.

export function useCached<T>(serverKey: string | null, url: string | null) {
  return useQuery({
    queryKey: ['cached', serverKey],
    queryFn: () => api<Cached<T>>(url!),
    enabled: !!serverKey && !!url,
    meta: { url },
    // The server decides staleness; the client keeps showing what it has.
    staleTime: Infinity,
    placeholderData: (prev) => prev,
  });
}

/** Ask the server to refresh every cached resource currently on screen. */
export async function refreshActive(qc: QueryClient) {
  const queries = qc.getQueryCache().findAll({ queryKey: ['cached'], type: 'active' });
  await Promise.all(
    queries.map(async (q) => {
      const url = q.meta?.url as string | undefined;
      if (!url) return;
      const fresh = await api<Cached<unknown>>(`${url}${url.includes('?') ? '&' : '?'}refresh=1`);
      qc.setQueryData(q.queryKey, fresh);
    }),
  );
}

// ---- Typed hooks ----

export const useTenants = () => useQuery({ queryKey: ['tenants'], queryFn: () => api<Tenant[]>('/api/tenants') });

export const useAuthStatus = (tenantId: string | undefined) =>
  useQuery({
    queryKey: ['auth', tenantId],
    queryFn: () => api<AuthStatus>(`/api/tenants/${tenantId}/auth`),
    enabled: !!tenantId,
    staleTime: 5 * 60_000,
  });

export const useEnvironments = (tenantId: string | undefined) =>
  useCached<Environment[]>(tenantId ? cacheKey.environments(tenantId) : null, tenantId ? `/api/tenants/${tenantId}/environments` : null);

export const useAzAccounts = (enabled: boolean) =>
  useQuery({ queryKey: ['az-accounts'], queryFn: () => api<AzAccountOption[]>('/api/az/accounts'), enabled, staleTime: 60_000 });

export function useTenantMutations() {
  const qc = useQueryClient();
  const done = () => qc.invalidateQueries({ queryKey: ['tenants'] });
  return {
    create: async (t: TenantInput) => { const r = await api<Tenant>('/api/tenants', { method: 'POST', body: t }); await done(); return r; },
    update: async (id: string, patch: Partial<TenantInput>) => {
      const r = await api<Tenant>(`/api/tenants/${id}`, { method: 'PATCH', body: patch });
      await done();
      await qc.invalidateQueries({ queryKey: ['auth', id] });
      return r;
    },
    remove: async (id: string) => { await api(`/api/tenants/${id}`, { method: 'DELETE' }); await done(); },
    login: async (id: string) => {
      const r = await api<{ account?: string; command?: string }>(`/api/tenants/${id}/login`, { method: 'POST' });
      await qc.invalidateQueries({ queryKey: ['auth', id] });
      await done();
      return r;
    },
    logout: async (id: string) => { await api(`/api/tenants/${id}/logout`, { method: 'POST' }); await qc.invalidateQueries({ queryKey: ['auth', id] }); },
  };
}
