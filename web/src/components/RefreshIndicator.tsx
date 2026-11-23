// Non-blocking refresh status: "Updated 3 min ago" or "Refreshing…", plus a manual refresh button (R).
import { useCallback, useEffect, useReducer, useState } from 'react';
import { Button, Spinner, Text, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import { ArrowClockwiseRegular, PlugDisconnectedRegular, WarningRegular } from '@fluentui/react-icons';
import { useQueryClient } from '@tanstack/react-query';
import type { Cached } from '@pab/shared';
import { refreshActive } from '../api.ts';
import { useRefreshState } from '../events.ts';
import { timeAgo } from '../util.ts';

const useStyles = makeStyles({
  root: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, color: tokens.colorNeutralForeground2 },
  warn: { color: tokens.colorPaletteMarigoldForeground1, display: 'flex' },
});

export function RefreshIndicator() {
  const s = useStyles();
  const qc = useQueryClient();
  const state = useRefreshState();
  const [, tick] = useReducer((x: number) => x + 1, 0);
  const [busy, setBusy] = useState(false);

  // Re-render every 30 s so "x min ago" stays current, and whenever query data changes
  useEffect(() => {
    const t = setInterval(tick, 30_000);
    const unsub = qc.getQueryCache().subscribe(tick);
    return () => { clearInterval(t); unsub(); };
  }, [qc]);

  const active = qc.getQueryCache().findAll({ queryKey: ['cached'], type: 'active' });
  const fetchedAts = active.map((q) => (q.state.data as Cached<unknown> | undefined)?.fetchedAt).filter(Boolean) as string[];
  const oldest = fetchedAts.sort()[0] ?? null;
  const serverRefreshing = active.some((q) => (q.state.data as Cached<unknown> | undefined)?.refreshing);
  const refreshing = busy || state.refreshing.length > 0 || serverRefreshing;

  const refresh = useCallback(async () => {
    setBusy(true);
    try { await refreshActive(qc); } finally { setBusy(false); }
  }, [qc]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key === 'r' && !e.metaKey && !e.ctrlKey && !e.altKey && !/INPUT|TEXTAREA|SELECT/.test(el.tagName) && !el.isContentEditable) void refresh();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [refresh]);

  return (
    <div className={s.root} aria-live="polite">
      {!state.connected && (
        <Tooltip content="Live updates disconnected. Reconnecting…" relationship="label">
          <span className={s.warn}><PlugDisconnectedRegular /></span>
        </Tooltip>
      )}
      {state.failures.length > 0 && (
        <Tooltip content={state.failures.map(([k, e]) => `${k}: ${e}`).join('\n')} relationship="description">
          <span className={s.warn} tabIndex={0}><WarningRegular /></span>
        </Tooltip>
      )}
      {refreshing ? (
        <>
          <Spinner size="extra-tiny" />
          <Text size={200}>Refreshing{state.refreshing.length > 1 ? ` ${state.refreshing.length} items` : ''}…</Text>
        </>
      ) : (
        active.length > 0 && <Text size={200}>Updated {timeAgo(oldest)}</Text>
      )}
      <Tooltip content="Refresh (R)" relationship="label">
        <Button appearance="subtle" icon={<ArrowClockwiseRegular />} onClick={refresh} disabled={busy} />
      </Tooltip>
    </div>
  );
}
