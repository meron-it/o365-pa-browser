// Types and small helpers shared between server and web.

export type AuthMode = 'az' | 'msal';

export interface Tenant {
  id: string; // Entra tenant id (GUID)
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

export type TenantInput = Omit<Tenant, 'createdAt'>;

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
};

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

export interface Metadata {
  projects: Project[];
  rules: NamingRule[];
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
