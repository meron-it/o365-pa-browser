// Types and small helpers shared between server and web.
import type { FlowSite } from './sharepoint.ts';

export type AuthMode = 'az' | 'msal';

export interface Tenant {
  /** This app's id for one login: the Entra tenant id for the first login, a new GUID for further logins on that tenant */
  id: string;
  /** Entra tenant id (GUID), used to sign in */
  entraId: string;
  label: string;
  authMode: AuthMode;
  /** az: subscription used to pick the right account (az picks accounts by subscription, not tenant). */
  azSubscriptionId?: string | null;
  /** az: separate AZURE_CONFIG_DIR, for fully isolated az profiles. */
  azConfigDir?: string | null;
  /** msal: app registration client id (public client). */
  clientId?: string | null;
  /** Account to use / last signed-in account (UPN). Shown next to portal links. */
  accountHint?: string | null;
  /** Disables all write actions (rename, copy, create, on/off). New tenants start read-only. */
  readOnly: boolean;
  createdAt: string;
}

/** id is the Entra tenant id; the server picks the local id */
export type TenantInput = Omit<Tenant, 'createdAt' | 'entraId'>;

export interface AuthStatus {
  tenantId: string;
  signedIn: boolean;
  account?: string | null;
  error?: string | null;
  /** Set when sign-in needs the user (MSAL interactive / device code, or `az login`). */
  action?: 'az-login' | 'msal-interactive' | null;
  hint?: string | null;
}

/** An account/tenant az already knows, offered when adding a tenant. */
export interface AzAccountOption {
  tenantId: string;
  tenantDomain?: string | null;
  tenantName?: string | null;
  subscriptionId: string;
  subscriptionName: string;
  user: string;
  isDefault: boolean;
}

export interface Environment {
  id: string;
  name: string;
  isDefault: boolean;
  sku?: string | null;
  location?: string | null;
  dataverseUrl?: string | null;
  createdTime?: string | null;
}

export type FlowState = 'Started' | 'Stopped' | 'Suspended' | string;

export interface Connector {
  /** API name, e.g. "shared_sharepointonline" */
  name: string;
  displayName: string;
}

/** One flow as shown in the list. Owned and shared-with-me are merged into one list. */
export interface FlowSummary {
  id: string;
  envId: string;
  name: string;
  description?: string | null;
  state: FlowState;
  suspensionReason?: string | null;
  createdTime?: string | null;
  lastModifiedTime?: string | null;
  /** e.g. "Recurrence", "Request/Button", "OpenApiConnectionWebhook" */
  trigger: string;
  /** Connector of the trigger, when it has one (e.g. SharePoint "when an item is created") */
  triggerConnector?: string | null;
  connectors: Connector[];
  /** true when you created/own it; false when it's only shared with you */
  mine: boolean;
  /** Dataverse workflow id: set for flows stored in Dataverse (solution flows and newer flows) */
  workflowEntityId?: string | null;
  isManaged: boolean;
  failureAlerts: boolean;
}

/** Every cached response comes wrapped like this (stale-while-revalidate). */
export interface Cached<T> {
  data: T | null;
  fetchedAt: string | null;
  stale: boolean;
  refreshing: boolean;
  error?: string | null;
}

export type ServerEvent =
  | { type: 'cache-updated'; key: string; fetchedAt: string }
  | { type: 'refresh-started'; key: string }
  | { type: 'refresh-failed'; key: string; error: string }
  | { type: 'auth-changed'; tenantId: string };

export interface ApiError {
  error: string;
  code?: string;
}

/** Server cache keys. The web app uses the same strings as TanStack Query keys so SSE events map 1:1. */
export const cacheKey = {
  environments: (tenantId: string) => `environments:${tenantId}`,
  flows: (tenantId: string, envId: string) => `flows:${tenantId}:${envId}`,
  solutions: (tenantId: string, envId: string) => `solutions:${tenantId}:${envId}`,
  flowDetail: (tenantId: string, envId: string, flowId: string) => `flow:${tenantId}:${envId}:${flowId}`,
  /** Latest runs of a flow (first page). Also the input for health. */
  runs: (tenantId: string, envId: string, flowId: string) => `runs:${tenantId}:${envId}:${flowId}`,
  run: (tenantId: string, envId: string, flowId: string, runId: string) => `run:${tenantId}:${envId}:${flowId}:${runId}`,
  health: (tenantId: string, envId: string) => `health:${tenantId}:${envId}`,
  connections: (tenantId: string, envId: string) => `connections:${tenantId}:${envId}`,
  /** Derived from cached flow details; refetched while a usage scan runs */
  connectionUsage: (tenantId: string, envId: string) => `connusage:${tenantId}:${envId}`,
  /** Derived from cached flow details and env vars, like connectionUsage */
  sites: (tenantId: string, envId: string) => `sites:${tenantId}:${envId}`,
  /** Dataverse environment variables (used to resolve SharePoint sites) */
  envVars: (tenantId: string, envId: string) => `envvars:${tenantId}:${envId}`,
};

/** Keys refreshed by background work: no toasts or header spinner for these. */
export const isBackgroundKey = (key: string) => key.startsWith('runs:') || key.startsWith('envvars:');

// ---- Detail, runs and health ----

export interface ConnectionRef {
  /** Key in the flow's connectionReferences, e.g. "shared_sharepointonline" */
  key: string;
  apiName: string;
  displayName: string;
  connectionName?: string | null;
  /** Dataverse connection reference (logical name) for solution flows */
  connectionReference?: string | null;
  /** Its record in Dataverse, where the connection is set */
  connectionReferenceUrl?: string | null;
  /** "Embedded" (the flow's own connection) or "Invoker" (run-only user's connection) */
  source?: string | null;
  status: 'Connected' | 'Error' | 'Unknown';
  statusMessage?: string | null;
  /** The connection's own name, usually the signed-in account (see Connection.displayName) */
  connectionDisplayName?: string | null;
  createdBy?: string | null;
}

/** A connection in an environment, with what tells same-connector connections apart. */
export interface Connection {
  /** Connection id, e.g. "shared-sharepointonl-1a2b..." */
  name: string;
  envId: string;
  apiName: string;
  /** Connector name, e.g. "sharepointonline" when the API gives none */
  connector: string;
  iconUri: string | null;
  /** For sign-in connectors this is usually the account (e.g. an email address) */
  displayName: string;
  /** Non-secret parameters that identify it (server, site, gateway...) */
  details: string[];
  status: 'Connected' | 'Error' | 'Unknown';
  statusMessage: string | null;
  createdBy: { id: string | null; name: string | null; email: string | null } | null;
  createdTime: string | null;
  lastModifiedTime: string | null;
}

/** Which flows use which connection, from the flow details this app has read */
export interface ConnectionUsage {
  /** Connection name -> flow ids */
  byConnection: Record<string, string[]>;
  /** Flows whose connections are known */
  known: number;
  /** Flows in the environment */
  flows: number;
  /** Flows still to read in a running scan (0 when none is running) */
  pending: number;
  /** Flows in the running scan */
  scanTotal: number;
}

/** SharePoint sites per flow in an environment, from cached flow details (same scan as ConnectionUsage) */
export interface EnvSites {
  /** Flow id -> sites; flows whose details weren't read yet are missing */
  byFlow: Record<string, FlowSite[]>;
  /** Most used SharePoint host, which displays are relative to */
  tenantRoot: string | null;
  /** Couldn't read the environment variables (sites set through them show as unresolved) */
  envVarsError: string | null;
  known: number;
  flows: number;
  pending: number;
  scanTotal: number;
}

export interface Recurrence {
  frequency: string;
  interval: number;
  startTime?: string | null;
  timeZone?: string | null;
}

export interface FlowDetail extends FlowSummary {
  definition: unknown;
  connections: ConnectionRef[];
  recurrence?: Recurrence | null;
  /** Could not read connection statuses (e.g. connections owned by someone else) */
  connectionsError?: string | null;
}

export type RunStatus = 'Succeeded' | 'Failed' | 'Running' | 'Cancelled' | 'Skipped' | 'Waiting' | 'TimedOut' | 'Aborted' | string;

export interface RunSummary {
  id: string;
  status: RunStatus;
  startTime: string;
  endTime?: string | null;
  triggerName?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

export interface RunsPage {
  runs: RunSummary[];
  /** Opaque token for the next page */
  next?: string | null;
  /** Newest run start this app has seen for the flow, kept across checks after it leaves the 28-day history */
  lastKnownRunAt?: string | null;
}

export interface RunAction {
  name: string;
  isTrigger?: boolean;
  status: RunStatus;
  startTime?: string | null;
  endTime?: string | null;
  code?: string | null;
  errorMessage?: string | null;
  hasInputs: boolean;
  hasOutputs: boolean;
  repetitionCount?: number | null;
}

export interface RunDetail {
  run: RunSummary;
  actions: RunAction[];
}

/** One iteration of an action inside a loop (Foreach/Until) */
export interface RunRepetition {
  /** Repetition id, e.g. "000002" */
  name: string;
  status: RunStatus;
  /** Item index per enclosing loop, outermost first */
  indexes: number[];
  errorMessage?: string | null;
  hasInputs: boolean;
  hasOutputs: boolean;
}

export interface RunIo {
  /** Parsed JSON when the content is JSON, otherwise text */
  content: unknown;
  size: number;
  truncated: boolean;
}

/** 'idle': no run for IDLE_DAYS, as far as this app has seen (connections may need signing in again) */
export type HealthStatus = 'ok' | 'warning' | 'failing' | 'idle' | 'no-runs' | 'unknown';

/** Statuses "Check health → Unhealthy only" rechecks */
export const UNHEALTHY: HealthStatus[] = ['failing', 'warning', 'idle', 'unknown'];

export interface FlowHealth {
  status: HealthStatus;
  /** Runs looked at (the latest HEALTH_RUNS) and how many failed */
  total: number;
  failed: number;
  lastRunAt?: string | null;
  /** See RunsPage.lastKnownRunAt */
  lastKnownRunAt?: string | null;
  lastStatus?: RunStatus | null;
  checkedAt?: string | null;
  error?: string | null;
}

export interface EnvHealth {
  byFlow: Record<string, FlowHealth>;
  /** Flows still to read in a running check (0 when none is running) */
  pending: number;
  /** Flows in the running check */
  total: number;
}

export const HEALTH_RUNS = 10;
/** Power Automate keeps run history this long, so "no runs" only covers these days */
export const RUN_HISTORY_DAYS = 28;
/** Sign-ins of connections unused this long tend to expire */
export const IDLE_DAYS = 90;

/** OK / warning (some failures) / failing (latest run failed) / idle (last seen run IDLE_DAYS ago) / no runs, from the latest runs */
export function healthFromRuns(runs: RunSummary[], checkedAt: string | null, lastKnownRunAt: string | null = null, now = Date.now()): FlowHealth {
  const recent = runs.filter((r) => r.status !== 'Running' && r.status !== 'Waiting').slice(0, HEALTH_RUNS);
  const failed = recent.filter((r) => r.status === 'Failed' || r.status === 'TimedOut').length;
  const last = runs[0];
  const lastKnown = last?.startTime ?? lastKnownRunAt;
  const idle = !!lastKnown && now - Date.parse(lastKnown) >= IDLE_DAYS * 86_400_000;
  const status: HealthStatus = recent.length === 0 ? (idle ? 'idle' : 'no-runs')
    : failed === 0 ? 'ok' : recent[0]!.status === 'Failed' || recent[0]!.status === 'TimedOut' ? 'failing' : 'warning';
  return { status, total: recent.length, failed, lastRunAt: last?.startTime ?? null, lastKnownRunAt: lastKnown, lastStatus: last?.status ?? null, checkedAt };
}

// ---- Solutions (Dataverse) ----

export interface SolutionRef {
  id: string;
  name: string;
  uniqueName: string;
  isManaged: boolean;
  /** Microsoft's own managed solutions are hidden in the portal (isvisible = false) */
  isVisible: boolean;
}

/** Solution membership for one environment. Keys of byFlow are Dataverse workflow ids (FlowSummary.workflowEntityId). */
export interface EnvSolutions {
  solutions: SolutionRef[];
  byFlow: Record<string, string[]>;
}

// ---- Projects (local metadata only, never written to Power Automate) ----

export interface Project {
  id: string;
  name: string;
  color: string;
  description?: string | null;
}

/** Name pattern (case-insensitive regex) that puts matching flows in a project. Lower priority wins. */
export interface NamingRule {
  id: string;
  projectId: string;
  pattern: string;
  priority: number;
}

export interface Deprecation {
  at: string;
  note?: string | null;
}

/** Mark (or unmark, deprecated: false) flows as deprecated. Local metadata only. */
export interface DeprecationChange {
  flowId: string;
  deprecated: boolean;
  note?: string | null;
  /** Date it was deprecated; only set by undo, to restore the original date */
  at?: string;
}

export interface Metadata {
  projects: Project[];
  rules: NamingRule[];
  /** Flows marked deprecated, by flow id */
  deprecated: Record<string, Deprecation>;
  /** Manual assignments by flow id. null = manually removed from projects: rules no longer apply to it. */
  assignments: Record<string, string | null>;
}

/** One change to a flow's project. "auto" drops the manual assignment so naming rules apply again. */
export type AssignmentChange = { flowId: string; projectId: string | null } | { flowId: string; auto: true };

export type ProjectSource = 'manual' | 'rule';
export interface ResolvedProject {
  projectId: string | null;
  source: ProjectSource | null;
  /** The rule that matched (also set when a manual assignment overrides it) */
  ruleId?: string;
}

/** Compiles rules once; invalid patterns are skipped. */
export function compileRules(rules: NamingRule[]): { rule: NamingRule; re: RegExp }[] {
  return [...rules]
    .sort((a, b) => a.priority - b.priority)
    .flatMap((rule) => {
      try { return [{ rule, re: new RegExp(rule.pattern, 'i') }]; } catch { return []; }
    });
}

/** Effective project for a flow: a manual assignment wins, otherwise the first matching rule. */
export function resolveProject(
  flow: { id: string; name: string },
  meta: Pick<Metadata, 'assignments'>,
  compiled: ReturnType<typeof compileRules>,
): ResolvedProject {
  const match = compiled.find((c) => c.re.test(flow.name))?.rule;
  if (flow.id in meta.assignments) return { projectId: meta.assignments[flow.id] ?? null, source: 'manual', ruleId: match?.id };
  return match ? { projectId: match.projectId, source: 'rule', ruleId: match.id } : { projectId: null, source: null };
}

export function isValidPattern(pattern: string): boolean {
  try { new RegExp(pattern, 'i'); return pattern.length > 0; } catch { return false; }
}
export * from './actionTree.ts';
export * from './sharepoint.ts';
