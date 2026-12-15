// Detail panel next to the list: overview (facts, connections, solutions, project, deprecation) and
// run history. The list stays visible and usable behind it.
import { useEffect, useState } from 'react';
import {
  Badge, Button, Dropdown, Field, MessageBar, MessageBarBody, Option, OverlayDrawer, DrawerBody, DrawerHeader, DrawerHeaderTitle,
  Spinner, Switch, Tab, TabList, Text, Textarea, Tooltip, makeStyles, tokens,
} from '@fluentui/react-components';
import { ArrowClockwiseRegular, DismissRegular, EditRegular, HistoryRegular, LinkRegular, OpenRegular, PlugConnectedRegular } from '@fluentui/react-icons';
import { useNavigate } from 'react-router-dom';
import { useQueryClient } from '@tanstack/react-query';
import { type FlowDetail, type FlowSite, type RunSummary, type Tenant, cacheKey } from '@pab/shared';
import { fetchMoreRuns, refreshKey, useFlowDetail, useRuns } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { formatDate, plural, portal, timeAgo } from '../util.ts';
import {
  DeprecatedBadge, HealthBadge, IconLink, ProjectCell, type ProjectActions, RecheckHealthButton, RunStatusBadge, SolutionBadge, SolutionLink, StateBadge,
} from './FlowBits.tsx';
import { shownVia } from './groups.ts';
import { duration, RunView } from './RunView.tsx';
import { useDeprecate } from './useAssign.tsx';
import type { FlowRow } from './useFlowList.ts';

const useStyles = makeStyles({
  badges: { display: 'flex', gap: tokens.spacingHorizontalXS, alignItems: 'center', flexWrap: 'wrap', marginTop: '4px' },
  icons: { display: 'flex', alignItems: 'center' },
  section: { marginTop: tokens.spacingVerticalL, display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS },
  facts: { display: 'grid', gridTemplateColumns: '140px 1fr', rowGap: tokens.spacingVerticalS, columnGap: tokens.spacingHorizontalM, alignItems: 'center' },
  key: { color: tokens.colorNeutralForeground3 },
  muted: { color: tokens.colorNeutralForeground3 },
  connActions: { display: 'flex', alignItems: 'center', gap: '2px' },
  connSlot: { width: '64px' },
  connText: { minWidth: 0, overflowWrap: 'anywhere' },
  conn: { display: 'grid', gridTemplateColumns: '1fr auto', gap: tokens.spacingHorizontalS, alignItems: 'center', padding: '4px 0', borderBottom: `1px solid ${tokens.colorNeutralStroke2}` },
  runRow: {
    display: 'grid', gridTemplateColumns: '96px 150px 80px 1fr', gap: tokens.spacingHorizontalM, alignItems: 'center',
    padding: '6px 4px', borderBottom: `1px solid ${tokens.colorNeutralStroke2}`, cursor: 'pointer',
    ':hover': { background: tokens.colorNeutralBackground1Hover },
  },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  toolbar: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, marginBottom: tokens.spacingVerticalS },
});

export type PanelTab = 'overview' | 'runs';
/** Panel width; the list uses it to keep its own controls out from under the panel */
export const PANEL_WIDTH = 'min(880px, 62vw)';

export function FlowPanel({ tenant, envId, flowId, tab, runId, row, projectActions, onClose, onTab, onRun }: {
  tenant: Tenant;
  envId: string;
  flowId: string;
  tab: PanelTab;
  runId?: string;
  /** The flow as listed (project, health, solutions, deprecation); missing until the list has loaded */
  row?: FlowRow;
  projectActions: ProjectActions;
  onClose: () => void;
  onTab: (tab: PanelTab) => void;
  onRun: (runId: string | null) => void;
}) {
  const s = useStyles();
  const qc = useQueryClient();
  const { data: cached } = useFlowDetail(tenant.id, envId, flowId);
  const d = cached?.data;
  const name = d?.name ?? row?.name ?? 'Flow';
  const as = tenant.accountHint ? ` (as ${tenant.accountHint})` : '';
  const details = portal.flowDetails(envId, flowId);

  return (
    <OverlayDrawer open position="end" modalType="non-modal" style={{ width: PANEL_WIDTH }} onOpenChange={(_, o) => !o.open && onClose()}>
      <DrawerHeader>
        <DrawerHeaderTitle action={<Button appearance="subtle" aria-label="Close" icon={<DismissRegular />} onClick={onClose} />}>
          {name}
        </DrawerHeaderTitle>
        <div className={s.badges}>
          {(d ?? row) && <StateBadge r={(d ?? row)!} />}
          {row && <HealthBadge r={row} tenantId={tenant.id} />}
          {row?.deprecated && <DeprecatedBadge d={row.deprecated} />}
          {d?.isManaged && <Badge appearance="outline" size="small">managed</Badge>}
          <span style={{ flex: 1 }} />
          <div className={s.icons}>
            <Tooltip content="Refresh" relationship="label">
              <Button
                appearance="subtle" icon={<ArrowClockwiseRegular />}
                onClick={() => {
                  void refreshKey(qc, cacheKey.flowDetail(tenant.id, envId, flowId));
                  void refreshKey(qc, cacheKey.runs(tenant.id, envId, flowId));
                }}
              />
            </Tooltip>
            <RecheckHealthButton tenantId={tenant.id} envId={envId} flowId={flowId} />
            <IconLink href={details} label={`Details in Power Automate${as}`} icon={<OpenRegular />} />
            <IconLink href={portal.flowEdit(envId, flowId)} label={`Edit${as}`} icon={<EditRegular />} />
            <IconLink href={portal.flowRuns(envId, flowId)} label={`Run history in Power Automate${as}`} icon={<HistoryRegular />} />
            {row && <SolutionLink r={row} as={as} />}
            <CopyButton value={details} label="Copy link" icon={<LinkRegular />} />
          </div>
        </div>
        <TabList selectedValue={tab} onTabSelect={(_, t) => onTab(t.value as PanelTab)} style={{ marginTop: 8 }}>
          <Tab value="overview">Overview</Tab>
          <Tab value="runs">Runs</Tab>
        </TabList>
      </DrawerHeader>
      <DrawerBody>
        {tab === 'overview' ? (
          <Overview tenantId={tenant.id} d={d} row={row} error={cached?.error} projectActions={projectActions} />
        ) : runId ? (
          <RunView tenantId={tenant.id} envId={envId} flowId={flowId} runId={runId} definition={d?.definition} onBack={() => onRun(null)} />
        ) : (
          <Runs tenantId={tenant.id} envId={envId} flowId={flowId} onRun={onRun} />
        )}
      </DrawerBody>
    </OverlayDrawer>
  );
}

function Overview({ tenantId, d, row, error, projectActions }: {
  tenantId: string; d?: FlowDetail | null; row?: FlowRow; error?: string | null; projectActions: ProjectActions;
}) {
  const s = useStyles();
  const nav = useNavigate();
  if (!d && error) return <MessageBar intent="error"><MessageBarBody>Couldn't load this flow: {error}</MessageBarBody></MessageBar>;
  if (!d) return <Spinner label="Loading flow" />;
  const rec = d.recurrence;
  return (
    <>
      {d.description && <Text block>{d.description}</Text>}
      <div className={s.section}>
        <div className={s.facts}>
          <span className={s.key}>Trigger</span>
          <span>
            {row?.triggerText ?? d.trigger}
            {rec && <span className={s.muted}> · every {rec.interval} {rec.frequency.toLowerCase()}{rec.interval === 1 ? '' : 's'}{rec.timeZone ? ` (${rec.timeZone})` : ''}</span>}
          </span>
          <span className={s.key}>Owner</span><span>{d.mine ? 'Mine' : 'Shared with me'}</span>
          <span className={s.key}>Created</span><span>{formatDate(d.createdTime)}</span>
          <span className={s.key}>Modified</span><span>{formatDate(d.lastModifiedTime)} <span className={s.muted}>({timeAgo(d.lastModifiedTime)})</span></span>
          {row && <><span className={s.key}>Environment</span><span>{row.envName}</span></>}
          {row && (
            <>
              <span className={s.key}>Project</span>
              <span><ProjectCell r={row} {...projectActions} /></span>
            </>
          )}
          {row && row.solutions.length > 0 && (
            <>
              <span className={s.key}>Solutions</span>
              <span style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>{row.solutions.map((x) => <SolutionBadge key={x.id} sol={x} />)}</span>
            </>
          )}
          <span className={s.key}>Failure alerts</span><span>{d.failureAlerts ? 'On' : 'Off'}</span>
        </div>
      </div>

      <div className={s.section}>
        <Text weight="semibold">Connections</Text>
        {d.connections.length === 0 && <Text className={s.muted}>None</Text>}
        {d.connections.map((c) => (
          <div key={c.key} className={s.conn}>
            <span className={s.connText}>
              {c.displayName}
              {c.connectionDisplayName && <Text weight="semibold"> · {c.connectionDisplayName}</Text>}
              {c.source === 'Invoker' && <span className={s.muted}> · run-only user's connection</span>}
              {c.createdBy && <div className={s.muted} style={{ fontSize: tokens.fontSizeBase200 }}>Created by {c.createdBy}</div>}
              {c.connectionReference && <div className={s.muted} style={{ fontSize: tokens.fontSizeBase200 }}>Connection reference {c.connectionReference}</div>}
              {c.statusMessage && <div className={s.error}>{c.statusMessage}</div>}
            </span>
            <span className={s.connActions}>
              <Tooltip content={c.status === 'Unknown' ? "Not visible to you (someone else's connection), or not loaded" : c.status} relationship="description">
                <Badge appearance="tint" color={c.status === 'Connected' ? 'success' : c.status === 'Error' ? 'danger' : 'subtle'}>{c.status}</Badge>
              </Tooltip>
              {c.connectionName ? (
                <>
                  <Tooltip content="Show in the connection browser (other flows using it)" relationship="label">
                    <Button
                      appearance="subtle" size="small" icon={<PlugConnectedRegular />} as="a"
                      href={`/t/${tenantId}/connections/${d.envId}/${encodeURIComponent(c.connectionName)}`}
                      onClick={(e) => { e.preventDefault(); nav(`/t/${tenantId}/connections/${d.envId}/${encodeURIComponent(c.connectionName!)}`); }}
                    />
                  </Tooltip>
                  <Tooltip content="Open in Power Apps (details, edit, switch account)" relationship="label">
                    <Button appearance="subtle" size="small" icon={<OpenRegular />} as="a" href={portal.connection(d.envId, c.apiName, c.connectionName)} target="_blank" rel="noreferrer" />
                  </Tooltip>
                </>
              ) : c.connectionReferenceUrl ? (
                <Tooltip content="Open the connection reference in Dataverse (set its connection)" relationship="label">
                  <Button appearance="subtle" size="small" icon={<OpenRegular />} as="a" href={c.connectionReferenceUrl} target="_blank" rel="noreferrer" />
                </Tooltip>
              ) : <span className={s.connSlot} />}
            </span>
          </div>
        ))}
        {d.connectionsError && <Text size={200} className={s.muted}>Couldn't read connection status: {d.connectionsError}</Text>}
      </div>

      {row && <Sites sites={row.sites} />}

      {row && <DeprecationEditor tenantId={tenantId} row={row} />}
    </>
  );
}

/** SharePoint sites the flow uses (from its definition), with lists and how each site was found */
function Sites({ sites }: { sites: FlowSite[] | null }) {
  const s = useStyles();
  return (
    <div className={s.section}>
      <Text weight="semibold">SharePoint sites</Text>
      {sites === null && <Text className={s.muted}>Reading…</Text>}
      {sites?.length === 0 && <Text className={s.muted}>None</Text>}
      {sites?.map((x) => {
        const lists = [...new Set(x.operations.flatMap((o) => (o.list && o.list !== 'dynamic' ? [o.list] : [])))];
        const via = shownVia(x.via);
        return (
          <div key={x.site ?? `dyn:${x.expr}`} className={s.conn}>
            <span className={s.connText}>
              {x.site ? <Text weight="semibold" title={x.site}>{x.display}</Text> : (
                <Tooltip content={x.expr ?? 'Set at run time'} relationship="description"><Text weight="semibold">Dynamic site</Text></Tooltip>
              )}
              {x.inTrigger && <span className={s.muted}> · trigger</span>}
              {via.length > 0 && <span className={s.muted}> · via {via.join(', ')}</span>}
              <div className={s.muted} style={{ fontSize: tokens.fontSizeBase200 }}>
                {plural(x.operations.length, 'operation')}{lists.length > 0 ? ` · ${lists.join(', ')}` : ''}
              </div>
            </span>
            <span className={s.connActions}>
              {x.site ? (
                <Tooltip content="Open the site" relationship="label">
                  <Button appearance="subtle" size="small" icon={<OpenRegular />} as="a" href={x.site} target="_blank" rel="noreferrer" />
                </Tooltip>
              ) : <span className={s.connSlot} />}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function DeprecationEditor({ tenantId, row }: { tenantId: string; row: FlowRow }) {
  const s = useStyles();
  const deprecate = useDeprecate(tenantId);
  const [note, setNote] = useState(row.deprecated?.note ?? '');
  useEffect(() => setNote(row.deprecated?.note ?? ''), [row.id, row.deprecated?.note]);
  const on = !!row.deprecated;
  return (
    <div className={s.section}>
      <Switch
        label={on ? `Deprecated since ${formatDate(row.deprecated!.at)}` : 'Deprecated'}
        checked={on}
        onChange={(_, d) => void deprecate([{ flowId: row.id, deprecated: d.checked, note: note || null }], d.checked ? `Marked ${row.name} as deprecated` : `${row.name} is no longer deprecated`)}
      />
      {on && (
        <Field label="Note" hint="Why, and what replaces it. Stored locally only.">
          <Textarea
            value={note} resize="vertical" onChange={(_, d) => setNote(d.value)}
            onBlur={() => note !== (row.deprecated?.note ?? '') && void deprecate([{ flowId: row.id, deprecated: true, note: note || null }], 'Note saved')}
          />
        </Field>
      )}
    </div>
  );
}

const STATUS_FILTERS = ['All', 'Failed', 'Succeeded', 'Running', 'Cancelled'];

function Runs({ tenantId, envId, flowId, onRun }: { tenantId: string; envId: string; flowId: string; onRun: (id: string) => void }) {
  const s = useStyles();
  const qc = useQueryClient();
  const { data: cached, isLoading } = useRuns(tenantId, envId, flowId);
  const [more, setMore] = useState<{ runs: RunSummary[]; next: string | null } | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<string | null>(null);
  const [status, setStatus] = useState('All');
  const first = cached?.data;
  // A refreshed first page starts the extra pages over
  useEffect(() => setMore(null), [first]);
  const runs = [...(first?.runs ?? []), ...(more?.runs ?? [])];
  const next = more ? more.next : first?.next;
  const shown = status === 'All' ? runs : runs.filter((r) => r.status === status);

  // While a run is in progress, re-read the list every minute
  const running = runs.some((r) => r.status === 'Running' || r.status === 'Waiting');
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void refreshKey(qc, cacheKey.runs(tenantId, envId, flowId)), 60_000);
    return () => clearInterval(t);
  }, [running, qc, tenantId, envId, flowId]);

  async function loadMore() {
    if (!next) return;
    setLoadingMore(true);
    setMoreError(null);
    try {
      const page = await fetchMoreRuns(tenantId, envId, flowId, next);
      setMore((m) => ({ runs: [...(m?.runs ?? []), ...page.runs], next: page.next ?? null }));
    } catch (e) {
      setMoreError((e as Error).message);
    } finally {
      setLoadingMore(false);
    }
  }

  if (isLoading || (!first && !cached?.error)) return <Spinner label="Loading runs" />;
  if (!first) return <MessageBar intent="error"><MessageBarBody>Couldn't load runs: {cached?.error}</MessageBarBody></MessageBar>;

  return (
    <>
      <div className={s.toolbar}>
        <Dropdown aria-label="Status" value={status === 'All' ? 'All statuses' : status} selectedOptions={[status]} onOptionSelect={(_, d) => setStatus(d.optionValue ?? 'All')} style={{ minWidth: 150 }}>
          {STATUS_FILTERS.map((x) => <Option key={x} value={x}>{x === 'All' ? 'All statuses' : x}</Option>)}
        </Dropdown>
        <Text className={s.muted}>
          {shown.length} of {runs.length} loaded{cached?.fetchedAt ? ` · updated ${timeAgo(cached.fetchedAt)}` : ''}
        </Text>
      </div>
      {cached?.error && <Text size={200} className={s.muted}>Refresh failed, showing older runs: {cached.error}</Text>}
      {runs.length === 0 && <Text className={s.muted}>This flow hasn't run yet.</Text>}
      {shown.map((r) => (
        <div key={r.id} className={s.runRow} onClick={() => onRun(r.id)} role="button" tabIndex={0} onKeyDown={(e) => e.key === 'Enter' && onRun(r.id)}>
          <RunStatusBadge status={r.status} />
          <Tooltip content={formatDate(r.startTime)} relationship="description"><span>{timeAgo(r.startTime)}</span></Tooltip>
          <span className={s.muted}>{duration(r.startTime, r.endTime)}</span>
          <span className={s.error} title={r.errorMessage ?? undefined}>{r.errorMessage ?? (r.status === 'Failed' ? r.errorCode : '')}</span>
        </div>
      ))}
      {next && (
        <Button style={{ marginTop: 8 }} disabled={loadingMore} onClick={loadMore}>{loadingMore ? 'Loading…' : 'Load more'}</Button>
      )}
      {moreError && <Text size={200} className={s.error}>{moreError}</Text>}
    </>
  );
}
