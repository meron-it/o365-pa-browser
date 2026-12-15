import { useMemo, useSyncExternalStore } from 'react';
import { useQueries, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type {
  AssignmentChange, AuthStatus, AzAccountOption, Cached, Connection, ConnectionUsage, DeprecationChange, EnvHealth, EnvSites, EnvSolutions, Environment, FlowDetail, FlowSite,
  FlowHealth, FlowSummary, Metadata, NamingRule, Project, RunDetail, RunIo, RunRepetition, RunsPage, SolutionRef, Tenant, TenantInput,
} from '@pab/shared';
import { cacheKey } from '@pab/shared';
import { setRechecking } from './events.ts';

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

/** Ask the server to refresh one cached resource (identified by its server key). */
export async function refreshKey(qc: QueryClient, serverKey: string) {
  const q = qc.getQueryCache().find({ queryKey: ['cached', serverKey] });
  const url = q?.meta?.url as string | undefined;
  if (!q || !url) return;
  qc.setQueryData(q.queryKey, await api<Cached<unknown>>(`${url}${url.includes('?') ? '&' : '?'}refresh=1`));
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

export interface EnvFlows {
  env: Environment;
  cached: Cached<FlowSummary[]> | undefined;
  /** First load for this environment, nothing cached yet */
  loading: boolean;
}

/** Flows of every environment in the tenant. Each environment is its own cached query, so they fill in independently. */
export function useFlows(tenantId: string | undefined) {
  const envQuery = useEnvironments(tenantId);
  const envs = useMemo(() => envQuery.data?.data ?? [], [envQuery.data]);
  // combine's result is structurally shared, so this array only changes when some environment's data does
  const cached = useQueries({
    queries: envs.map((e) => {
      const url = `/api/tenants/${tenantId}/environments/${e.id}/flows`;
      return {
        queryKey: ['cached', cacheKey.flows(tenantId!, e.id)],
        queryFn: () => api<Cached<FlowSummary[]>>(url),
        meta: { url },
        staleTime: Infinity,
      };
    }),
    combine: (results) => results.map((r) => r.data),
  });
  const perEnv = useMemo<EnvFlows[]>(
    () => envs.map((env, i) => ({ env, cached: cached[i], loading: !cached[i]?.data && !cached[i]?.error })),
    [envs, cached],
  );
  const flows = useMemo(() => perEnv.flatMap((p) => p.cached?.data ?? []), [perEnv]);
  return {
    envsLoading: !envQuery.data?.data && !envQuery.data?.error,
    envsError: envQuery.data?.error ?? null,
    envs,
    perEnv,
    flows,
  };
}

/** Read fresh each time the dialog opens, so an `az login` done meanwhile shows up */
export const useAzAccounts = (enabled: boolean) =>
  useQuery({ queryKey: ['az-accounts'], queryFn: () => api<AzAccountOption[]>('/api/az/accounts'), enabled, staleTime: 0, refetchOnMount: 'always' });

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

// ---- Solutions (per environment with Dataverse) ----

export interface FlowSolutions {
  /** Dataverse workflow id -> the solutions that flow is in */
  byWorkflow: Map<string, SolutionRef[]>;
  /** Every solution that holds a flow, by environment */
  all: { envId: string; solution: SolutionRef }[];
}

export function useSolutions(tenantId: string | undefined, envs: Environment[]): FlowSolutions {
  const withDv = useMemo(() => envs.filter((e) => e.dataverseUrl), [envs]);
  const cached = useQueries({
    queries: withDv.map((e) => {
      const url = `/api/tenants/${tenantId}/environments/${e.id}/solutions`;
      return {
        queryKey: ['cached', cacheKey.solutions(tenantId!, e.id)],
        queryFn: () => api<Cached<EnvSolutions>>(url),
        meta: { url },
        staleTime: Infinity,
      };
    }),
    combine: (results) => results.map((r) => r.data?.data),
  });
  return useMemo(() => {
    const byWorkflow = new Map<string, SolutionRef[]>();
    const all: FlowSolutions['all'] = [];
    withDv.forEach((env, i) => {
      const d = cached[i];
      if (!d) return;
      const byId = new Map(d.solutions.map((s) => [s.id, s]));
      for (const s of d.solutions) all.push({ envId: env.id, solution: s });
      for (const [wf, ids] of Object.entries(d.byFlow)) byWorkflow.set(wf, ids.flatMap((id) => byId.get(id) ?? []));
    });
    return { byWorkflow, all };
  }, [withDv, cached]);
}

// ---- Projects (local metadata) ----

const EMPTY_META: Metadata = { projects: [], rules: [], assignments: {}, deprecated: {} };

export function useMetadata(tenantId: string | undefined) {
  const q = useQuery({
    queryKey: ['meta', tenantId],
    queryFn: () => api<Metadata>(`/api/tenants/${tenantId}/metadata`),
    enabled: !!tenantId,
  });
  return q.data ?? EMPTY_META;
}

/** Applies deprecation changes to the cached metadata right away. */
function applyDeprecation(m: Metadata, changes: DeprecationChange[]): Metadata {
  const deprecated = { ...m.deprecated };
  for (const c of changes) {
    if (!c.deprecated) delete deprecated[c.flowId];
    else deprecated[c.flowId] = { at: c.at ?? deprecated[c.flowId]?.at ?? new Date().toISOString(), note: c.note ?? deprecated[c.flowId]?.note ?? null };
  }
  return { ...m, deprecated };
}

/** Applies assignment changes to the cached metadata right away, so the list updates without waiting. */
function applyChanges(m: Metadata, changes: AssignmentChange[]): Metadata {
  const assignments = { ...m.assignments };
  for (const c of changes) {
    if ('auto' in c) delete assignments[c.flowId];
    else assignments[c.flowId] = c.projectId;
  }
  return { ...m, assignments };
}

/** Stable per tenant, so callers can use these in effect and callback dependencies. */
export function useMetadataMutations(tenantId: string) {
  const qc = useQueryClient();
  return useMemo(() => {
    const key = ['meta', tenantId];
    const base = `/api/tenants/${tenantId}`;
    const call = async <T>(path: string, method: string, body?: unknown) => {
      try { return await api<T>(`${base}${path}`, { method, body }); } finally { await qc.invalidateQueries({ queryKey: key }); }
    };
    return {
      createProject: (p: Omit<Project, 'id'>) => call<Project>('/projects', 'POST', p),
      updateProject: (id: string, p: Partial<Omit<Project, 'id'>>) => call<Project>(`/projects/${id}`, 'PATCH', p),
      deleteProject: (id: string) => call<void>(`/projects/${id}`, 'DELETE'),
      createRule: (r: Omit<NamingRule, 'id' | 'priority'> & { priority?: number }) => call<NamingRule>('/rules', 'POST', r),
      updateRule: (id: string, r: Partial<Omit<NamingRule, 'id'>>) => call<NamingRule>(`/rules/${id}`, 'PATCH', r),
      deleteRule: (id: string) => call<void>(`/rules/${id}`, 'DELETE'),
      importBackup: (backup: unknown) => call<Metadata>('/metadata/import', 'POST', backup),
      /** Returns the changes that undo this one */
      assign: async (changes: AssignmentChange[]) => {
        qc.setQueryData<Metadata>(key, (m) => (m ? applyChanges(m, changes) : m));
        return (await call<{ undo: AssignmentChange[] }>('/assignments', 'PUT', changes)).undo;
      },
      /** Returns the changes that undo this one */
      setDeprecated: async (changes: DeprecationChange[]) => {
        qc.setQueryData<Metadata>(key, (m) => (m ? applyDeprecation(m, changes) : m));
        return (await call<{ undo: DeprecationChange[] }>('/deprecated', 'PUT', changes)).undo;
      },
    };
  }, [qc, tenantId]);
}

// ---- Health (background check per environment) ----

export function useHealth(tenantId: string | undefined, envs: Environment[]) {
  const results = useQueries({
    queries: envs.map((e) => {
      const url = `/api/tenants/${tenantId}/environments/${e.id}/health`;
      return {
        // Under 'cached' so the server's progress events refetch it. Only reads the cache: checks are started by hand
        queryKey: ['cached', cacheKey.health(tenantId!, e.id)],
        queryFn: () => api<EnvHealth>(url),
        meta: { url },
        staleTime: Infinity,
      };
    }),
    combine: (rs) => rs.map((r) => r.data),
  });
  return useMemo(() => {
    const byFlow = new Map<string, FlowHealth>();
    let pending = 0;
    let total = 0;
    for (const h of results) {
      if (!h) continue;
      for (const [id, v] of Object.entries(h.byFlow)) byFlow.set(id, v);
      pending += h.pending;
      total += h.total;
    }
    return { byFlow, pending, total };
  }, [results]);
}

/** Starts a health check of these environments' flows (those not checked in the last 30 minutes). */
/** Starts a health check per environment (only 'unhealthy': just the unhealthy flows). Returns how many flows it reads. */
export async function checkHealth(qc: QueryClient, tenantId: string, envIds: string[], only?: 'unhealthy') {
  const q = only ? `?only=${only}` : '';
  const started = await Promise.all(envIds.map((id) => api<{ started: number }>(`/api/tenants/${tenantId}/environments/${id}/health/check${q}`, { method: 'POST' })));
  await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'cached' && String(q.queryKey[1]).startsWith(`health:${tenantId}:`) });
  return started.reduce((n, r) => n + r.started, 0);
}

// ---- Connections (per environment) and which flows use them ----

export function useConnections(tenantId: string | undefined, envs: Environment[]) {
  return useQueries({
    queries: envs.map((e) => {
      const url = `/api/tenants/${tenantId}/environments/${e.id}/connections`;
      return {
        queryKey: ['cached', cacheKey.connections(tenantId!, e.id)],
        queryFn: () => api<Cached<Connection[]>>(url),
        meta: { url },
        staleTime: Infinity,
        enabled: !!tenantId,
      };
    }),
    combine: (rs) => ({
      connections: rs.flatMap((r) => r.data?.data ?? []),
      // Nothing cached yet: the server is reading it
      loading: rs.filter((r) => !r.data || (!r.data.data && !r.data.error)).length,
      errors: rs.flatMap((r, i) => (r.data?.error && !r.data.data ? [`${envs[i]!.name}: ${r.data.error}`] : r.error ? [`${envs[i]!.name}: ${r.error.message}`] : [])),
    }),
  });
}

export function useConnectionUsage(tenantId: string | undefined, envs: Environment[]) {
  const results = useQueries({
    queries: envs.map((e) => {
      const url = `/api/tenants/${tenantId}/environments/${e.id}/connections/usage`;
      return {
        // Under 'cached' so scan progress events refetch it. Only reads the cache: scans are started by hand
        queryKey: ['cached', cacheKey.connectionUsage(tenantId!, e.id)],
        queryFn: () => api<ConnectionUsage>(url),
        meta: { url },
        staleTime: Infinity,
        enabled: !!tenantId,
      };
    }),
    combine: (rs) => rs.map((r) => r.data),
  });
  return useMemo(() => {
    const byConnection = new Map<string, string[]>();
    let known = 0, flows = 0, pending = 0, scanTotal = 0;
    for (const u of results) {
      if (!u) continue;
      for (const [c, ids] of Object.entries(u.byConnection)) byConnection.set(c, [...(byConnection.get(c) ?? []), ...ids]);
      known += u.known; flows += u.flows; pending += u.pending; scanTotal += u.scanTotal;
    }
    return { byConnection, known, flows, pending, scanTotal };
  }, [results]);
}

/** Reads the details of flows not read in the last day, to find which connections they use. */
export async function scanConnectionUsage(qc: QueryClient, tenantId: string, envIds: string[]) {
  const started = await Promise.all(envIds.map((id) => api<{ started: number }>(`/api/tenants/${tenantId}/environments/${id}/connections/usage/scan`, { method: 'POST' })));
  await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'cached' && String(q.queryKey[1]).startsWith(`connusage:${tenantId}:`) });
  return started.reduce((n, r) => n + r.started, 0);
}

/** SharePoint sites per flow, from cached flow details (scanConnectionUsage reads the missing ones) */
export function useSites(tenantId: string | undefined, envs: Environment[]) {
  const results = useQueries({
    queries: envs.map((e) => {
      const url = `/api/tenants/${tenantId}/environments/${e.id}/sites`;
      return {
        // Under 'cached': refetched when a flow detail, the env vars or scan progress land (see events.ts)
        queryKey: ['cached', cacheKey.sites(tenantId!, e.id)],
        queryFn: () => api<EnvSites>(url),
        meta: { url },
        staleTime: Infinity,
        enabled: !!tenantId,
      };
    }),
    combine: (rs) => rs.map((r) => r.data),
  });
  return useMemo(() => {
    const byFlow = new Map<string, FlowSite[]>();
    let known = 0, flows = 0, pending = 0, scanTotal = 0;
    const envVarsErrors: string[] = [];
    for (const x of results) {
      if (!x) continue;
      for (const [id, sites] of Object.entries(x.byFlow)) byFlow.set(id, sites);
      known += x.known; flows += x.flows; pending += x.pending; scanTotal += x.scanTotal;
      if (x.envVarsError) envVarsErrors.push(x.envVarsError);
    }
    return { byFlow, known, flows, pending, scanTotal, envVarsErrors };
  }, [results]);
}

// ---- Flow detail and run history ----

const flowUrl = (tenantId: string, envId: string, flowId: string) => `/api/tenants/${tenantId}/environments/${envId}/flows/${flowId}`;

export const useFlowDetail = (tenantId: string, envId: string, flowId: string) =>
  useCached<FlowDetail>(cacheKey.flowDetail(tenantId, envId, flowId), flowUrl(tenantId, envId, flowId));

/** Re-reads a flow's latest runs now; health follows when the server reports the refresh. */
export async function recheckHealth(tenantId: string, envId: string, flowId: string) {
  const key = cacheKey.runs(tenantId, envId, flowId);
  setRechecking(key, true);
  try {
    await api(`${flowUrl(tenantId, envId, flowId)}/runs?refresh=1`);
  } catch (e) {
    setRechecking(key, false);
    throw e;
  }
}

export const useRuns = (tenantId: string, envId: string, flowId: string, enabled = true) =>
  useCached<RunsPage>(enabled ? cacheKey.runs(tenantId, envId, flowId) : null, `${flowUrl(tenantId, envId, flowId)}/runs`);

export const fetchMoreRuns = (tenantId: string, envId: string, flowId: string, next: string) =>
  api<RunsPage>(`${flowUrl(tenantId, envId, flowId)}/runs?next=${encodeURIComponent(next)}`);

export const useRunDetail = (tenantId: string, envId: string, flowId: string, runId: string | undefined) =>
  useCached<RunDetail>(runId ? cacheKey.run(tenantId, envId, flowId, runId) : null, runId ? `${flowUrl(tenantId, envId, flowId)}/runs/${runId}` : null);

/** Iterations of an action inside a loop; loaded when the action is opened. */
export const useRepetitions = (tenantId: string, envId: string, flowId: string, runId: string, action: string, enabled: boolean) =>
  useQuery({
    queryKey: ['repetitions', tenantId, envId, flowId, runId, action],
    queryFn: () => api<RunRepetition[]>(`${flowUrl(tenantId, envId, flowId)}/runs/${runId}/repetitions?${new URLSearchParams({ action })}`),
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });

/** Inputs or outputs of one action (or one loop iteration of it); only loaded when asked for, kept for 5 minutes. */
export function useRunIo(
  tenantId: string, envId: string, flowId: string, runId: string,
  action: { name: string; isTrigger?: boolean; repetition?: string }, kind: 'inputs' | 'outputs' | null,
) {
  const q = { action: action.name, kind: kind!, ...(action.isTrigger && { trigger: '1' }), ...(action.repetition && { repetition: action.repetition }) };
  return useQuery({
    queryKey: ['io', tenantId, envId, flowId, runId, action.name, action.repetition, kind],
    queryFn: () => api<RunIo>(`${flowUrl(tenantId, envId, flowId)}/runs/${runId}/io?${new URLSearchParams(q)}`),
    enabled: !!kind,
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    retry: false,
  });
}
