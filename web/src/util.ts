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

export const portal = {
  environmentFlows: (envId: string) => `https://make.powerautomate.com/environments/${envId}/flows`,
};

/** Single app-wide Fluent toaster. */
export const TOASTER_ID = 'app-toaster';
