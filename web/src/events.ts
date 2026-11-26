// Listens to /api/events and keeps the UI in sync:
// - cache-updated  -> refetch that cached query (the stale data stays on screen until the new data lands)
// - refresh-*      -> tracked in a tiny store that drives the header refresh indicator
// - auth-changed   -> refetch auth status and cached data for that tenant
// Runs keys are refreshed in the background; when one lands, the environment's health is refetched too.
import { useEffect, useSyncExternalStore } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { type ServerEvent, cacheKey, isBackgroundKey } from '@pab/shared';

type Listener = () => void;
const refreshing = new Set<string>();
const failures = new Map<string, string>();
/** Runs keys of health rechecks the user asked for, until their refresh lands */
const rechecks = new Set<string>();
let snapshot = { refreshing: [] as string[], failures: [] as [string, string][], rechecks: [] as string[], connected: false };
const listeners = new Set<Listener>();

function publish(connected = snapshot.connected) {
  snapshot = { refreshing: [...refreshing], failures: [...failures], rechecks: [...rechecks], connected };
  listeners.forEach((l) => l());
}

export function useRefreshState() {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => snapshot,
  );
}

export function setRechecking(key: string, on: boolean) {
  if (on) rechecks.add(key); else rechecks.delete(key);
  publish();
}

/** The health key of the environment a runs key belongs to */
function healthKeyOf(runsKey: string) {
  const [, tenantId, envId] = runsKey.split(':');
  return cacheKey.health(tenantId!, envId!);
}

export function dismissFailure(key: string) {
  failures.delete(key);
  publish();
}

export function useServerEvents(onFailure?: (key: string, error: string) => void) {
  const qc = useQueryClient();
  useEffect(() => {
    const es = new EventSource('/api/events');
    es.onopen = () => publish(true);
    es.onerror = () => publish(false);
    es.onmessage = (m) => {
      const e = JSON.parse(m.data) as ServerEvent;
      // Background refreshes (health checks) only update their data: no spinner, no toasts
      if ('key' in e && isBackgroundKey(e.key)) {
        if (e.type === 'refresh-started') return;
        void qc.invalidateQueries({ queryKey: ['cached', e.key] });
        void qc.invalidateQueries({ queryKey: ['cached', healthKeyOf(e.key)] });
        if (rechecks.delete(e.key)) publish();
        return;
      }
      switch (e.type) {
        case 'refresh-started':
          refreshing.add(e.key);
          failures.delete(e.key);
          break;
        case 'cache-updated':
          refreshing.delete(e.key);
          void qc.invalidateQueries({ queryKey: ['cached', e.key] });
          break;
        case 'refresh-failed':
          refreshing.delete(e.key);
          failures.set(e.key, e.error);
          onFailure?.(e.key, e.error);
          void qc.invalidateQueries({ queryKey: ['cached', e.key] });
          break;
        case 'auth-changed':
          void qc.invalidateQueries({ queryKey: ['auth', e.tenantId] });
          void qc.invalidateQueries({ predicate: (q) => q.queryKey[0] === 'cached' && String(q.queryKey[1]).includes(`:${e.tenantId}`) });
          break;
      }
      publish();
    };
    return () => es.close();
  }, [qc, onFailure]);
}
