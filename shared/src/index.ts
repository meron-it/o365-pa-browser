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
};
