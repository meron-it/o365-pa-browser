// Run history: runs list (paged), one run with its actions, and the inputs/outputs of an action.
// Inputs/outputs live behind short-lived signed links; the server fetches them on demand (the browser
// can't, because of CORS) and doesn't store them. Actions inside loops only have links per iteration.
import type { RunAction, RunDetail, RunIo, RunRepetition, RunSummary, RunsPage, Tenant } from '@pab/shared';
import { FLOW, FLOW_V, PaApiError, type PaClient } from './client.ts';

interface RawError { code?: string; message?: string }
interface RawLink { uri?: string; contentSize?: number }
export interface RawRun {
  name: string;
  properties?: {
    status?: string; startTime?: string; endTime?: string; code?: string; error?: RawError;
    trigger?: { name?: string; status?: string; startTime?: string; endTime?: string; code?: string; error?: RawError; inputsLink?: RawLink; outputsLink?: RawLink };
  };
}
export interface RawAction {
  name: string;
  properties?: {
    status?: string; startTime?: string; endTime?: string; code?: string; error?: RawError;
    inputsLink?: RawLink; outputsLink?: RawLink; repetitionCount?: number;
  };
}
export interface RawRepetition extends RawAction {
  properties?: RawAction['properties'] & { repetitionIndexes?: { scopeName?: string; itemIndex?: number }[] };
}

const flowBase = (envId: string, flowId: string) => `${FLOW}/environments/${envId}/flows/${flowId}`;

export function mapRun(r: RawRun): RunSummary {
  const p = r.properties ?? {};
  return {
    id: r.name,
    status: p.status ?? 'Unknown',
    startTime: p.startTime ?? '',
    endTime: p.endTime ?? null,
    triggerName: p.trigger?.name ?? null,
    errorCode: p.error?.code ?? (p.status === 'Failed' ? p.code ?? null : null),
    errorMessage: p.error?.message ?? null,
  };
}

export function mapAction(a: RawAction): RunAction {
  const p = a.properties ?? {};
  return {
    name: a.name,
    status: p.status ?? 'Unknown',
    startTime: p.startTime ?? null,
    endTime: p.endTime ?? null,
    code: p.code ?? null,
    errorMessage: p.error?.message ?? null,
    hasInputs: !!p.inputsLink?.uri,
    hasOutputs: !!p.outputsLink?.uri,
    repetitionCount: p.repetitionCount ?? null,
  };
}

export function mapRepetition(r: RawRepetition): RunRepetition {
  const p = r.properties ?? {};
  return {
    name: r.name,
    status: p.status ?? 'Unknown',
    indexes: (p.repetitionIndexes ?? []).map((i) => i.itemIndex ?? 0),
    errorMessage: p.error?.message ?? null,
    hasInputs: !!p.inputsLink?.uri,
    hasOutputs: !!p.outputsLink?.uri,
  };
}

/**
 * One page of runs, newest first. `next` is the API's nextLink, passed back by the client for the
 * following page; it must point at this same flow's runs.
 */
export async function fetchRunsPage(client: PaClient, tenant: Tenant, envId: string, flowId: string, opts: { top?: number; next?: string } = {}): Promise<RunsPage> {
  const base = `${flowBase(envId, flowId)}/runs`;
  let url = `${base}?${FLOW_V}&$top=${opts.top ?? 25}`;
  if (opts.next) {
    if (!opts.next.startsWith(`${base}?`)) throw new PaApiError(400, 'Invalid page token');
    url = opts.next;
  }
  const page = await client.request<{ value?: RawRun[]; nextLink?: string }>(tenant, url);
  return { runs: (page.value ?? []).map(mapRun), next: page.nextLink ?? null };
}

/** A run plus its actions. The trigger comes first, as an action with isTrigger. */
export async function fetchRunDetail(client: PaClient, tenant: Tenant, envId: string, flowId: string, runId: string): Promise<RunDetail> {
  const base = `${flowBase(envId, flowId)}/runs/${runId}`;
  const [run, actions] = await Promise.all([
    client.request<RawRun>(tenant, `${base}?${FLOW_V}`),
    client.getAll<RawAction>(tenant, `${base}/actions?${FLOW_V}`),
  ]);
  const t = run.properties?.trigger;
  const trigger: RunAction[] = t?.name
    ? [{ ...mapAction({ name: t.name, properties: t }), isTrigger: true }]
    : [];
  return { run: mapRun(run), actions: [...trigger, ...actions.map(mapAction)] };
}

/** Iterations of an action inside a loop, in order. */
export async function fetchRepetitions(client: PaClient, tenant: Tenant, envId: string, flowId: string, runId: string, action: string): Promise<RunRepetition[]> {
  const url = `${flowBase(envId, flowId)}/runs/${runId}/actions/${encodeURIComponent(action)}/repetitions?${FLOW_V}`;
  return (await client.getAll<RawRepetition>(tenant, url)).map(mapRepetition).sort((a, b) => a.name.localeCompare(b.name));
}

export const IO_LIMIT = 512 * 1024;

/** The environment's own run-data host: env id without dashes, with a dot before the last 2 characters. */
export function envDataHost(envId: string) {
  const s = envId.replace(/^Default-/i, '').replace(/-/g, '').toLowerCase();
  return `${s.slice(0, -2)}.${s.slice(-2)}.environment.api.powerplatformusercontent.com`;
}

/**
 * Run data links are only followed to the environment's own data host or Logic Apps storage: the URL
 * comes from the API, but nothing else is ever fetched.
 */
export const isIoHost = (uri: string, envId: string) => {
  try {
    const u = new URL(uri);
    return u.protocol === 'https:' && (u.hostname === envDataHost(envId) || u.hostname.endsWith('.logic.azure.com'));
  } catch { return false; }
};

/** Inputs or outputs of one action (or of the trigger, when isTrigger). Truncated at IO_LIMIT characters. */
export async function fetchRunIo(
  client: PaClient, tenant: Tenant, envId: string, flowId: string, runId: string,
  action: { name: string; isTrigger: boolean; repetition?: string }, kind: 'inputs' | 'outputs', fetchImpl: typeof fetch = fetch,
): Promise<RunIo> {
  const base = `${flowBase(envId, flowId)}/runs/${runId}`;
  const actionUrl = `${base}/actions/${encodeURIComponent(action.name)}`;
  // Links expire, so they're read fresh rather than taken from a cached run
  const link = action.isTrigger
    ? (await client.request<RawRun>(tenant, `${base}?${FLOW_V}`)).properties?.trigger?.[`${kind}Link`]
    : (await client.request<RawAction>(tenant, `${actionUrl}${action.repetition ? `/repetitions/${action.repetition}` : ''}?${FLOW_V}`)).properties?.[`${kind}Link`];
  if (!link?.uri) throw new PaApiError(404, `This ${action.isTrigger ? 'trigger' : 'action'} has no ${kind}.`);
  if (!isIoHost(link.uri, envId)) throw new PaApiError(502, `Unexpected host for run data link: ${new URL(link.uri).hostname}`);
  const res = await fetchImpl(link.uri);
  if (!res.ok) throw new PaApiError(res.status, `Couldn't read ${kind}: ${res.status}`);
  const text = await res.text();
  const truncated = text.length > IO_LIMIT;
  let content: unknown = truncated ? text.slice(0, IO_LIMIT) : text;
  if (!truncated) {
    try { content = JSON.parse(text); } catch { /* plain text */ }
  }
  return { content, size: link.contentSize ?? text.length, truncated };
}
