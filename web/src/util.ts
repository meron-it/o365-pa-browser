export function timeAgo(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return 'never';
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 45) return 'just now';
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return `${Math.round(h / 24)} d ago`;
}

const LAST_TENANT = 'pab:lastTenant';
export const lastTenant = {
  get: () => { try { return localStorage.getItem(LAST_TENANT); } catch { return null; } },
  set: (id: string) => { try { localStorage.setItem(LAST_TENANT, id); } catch { /* storage unavailable */ } },
};

// Portal deep links. Not all verified yet (Phase 0 #10): they open in whichever account the browser
// is signed in with, so the UI shows the tenant's expected user next to them.
const PA = 'https://make.powerautomate.com/environments';
export const portal = {
  environmentFlows: (envId: string) => `${PA}/${envId}/flows`,
  flowDetails: (envId: string, flowId: string) => `${PA}/${envId}/flows/${flowId}/details`,
  // The designer (v3) opened through the preferred solution, as the portal itself does
  flowEdit: (envId: string, flowId: string) => `${PA}/${envId}/solutions/~preferred/flows/${flowId}?v3=true`,
  flowRuns: (envId: string, flowId: string) => `${PA}/${envId}/flows/${flowId}/runs`,
  // make.powerapps.com opens the solution's object list directly (unverified on make.powerautomate.com)
  solution: (envId: string, solutionId: string) => `https://make.powerapps.com/environments/${envId}/solutions/${solutionId}`,
  // Connection details (status, Edit, Switch account, Share) in make.powerapps.com; the id is the one in this URL per Microsoft's ALM docs
  connection: (envId: string, apiName: string, connectionName: string) =>
    `https://make.powerapps.com/environments/${envId}/connections/${apiName}/${connectionName}/details`,
  connections: (envId: string) => `https://make.powerapps.com/environments/${envId}/connections`,
};

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '';
  return new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
}

/** Single app-wide Fluent toaster. */
export const TOASTER_ID = 'app-toaster';
