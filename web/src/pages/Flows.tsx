import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import {
  Badge, Button, Checkbox, Dropdown, Menu, type MenuButtonProps, MenuItem, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarActions, MessageBarBody,
  MessageBarTitle, Option, SearchBox, SplitButton, Tab, TabList, Skeleton, SkeletonItem, Spinner, Text, Title3, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components';
import {
  ArrowClockwiseRegular, ArrowDownRegular, HeartPulseRegular, ArrowUpRegular, BoxRegular, ChevronDownRegular, DismissRegular, EditRegular, HistoryRegular, LinkRegular,
  OpenRegular,
} from '@fluentui/react-icons';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { type AssignmentChange, type Project, type Tenant, UNHEALTHY } from '@pab/shared';
import { checkHealth, recheckHealth, scanConnectionUsage, useFlows, useHealth, useMetadata, useSites, useSolutions, useTenants } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { HEADER_HEIGHT } from '../components/Header.tsx';
import {
  DeprecatedBadge, HEALTH_LABEL, HealthBadge, IconLink, ProjectCell, type ProjectActions, RecheckHealthButton, STATE_LABEL, SolutionBadge, SolutionLink, StateBadge,
} from '../flows/FlowBits.tsx';
import { type DeprecatedMode, type FlowFilters, type FlowView, NO_PROJECT, NO_SOLUTION, SITE_DYNAMIC, SITE_NONE, SITE_UNREAD, type SortKey, activeFilterCount, useFlowFilters } from '../flows/filters.ts';
import { FlowPanel, PANEL_WIDTH, type PanelTab } from '../flows/FlowPanel.tsx';
import { GroupHeader } from '../flows/GroupHeader.tsx';
import { type FlowGroup, buildGroups } from '../flows/groups.ts';
import { ProjectDialog } from '../flows/ProjectDialog.tsx';
import { type ProjectPick, ProjectMenuList } from '../flows/ProjectMenu.tsx';
import { ProjectSidebar } from '../flows/ProjectSidebar.tsx';
import { TRIGGER_KINDS } from '../flows/trigger.ts';
import { useAssign, useDeprecate } from '../flows/useAssign.tsx';
import { type FlowRow, ROW_HEALTH, useFlowList } from '../flows/useFlowList.ts';
import { formatDate, plural, portal, timeAgo } from '../util.ts';

// Columns: select, name, project, environment², state, health, trigger, connectors¹, solution¹, modified, owner², actions.
// Smaller windows drop ² columns (class `wide`) first, then ¹ columns (class `medium`), so the actions stay visible.
const COLUMNS = '28px minmax(240px, 3fr) minmax(110px, 1fr) minmax(100px, 0.8fr) 88px 104px minmax(100px, 1fr) minmax(130px, 1.2fr) minmax(100px, 1fr) 90px 64px 204px';
const MEDIUM = '@media (max-width: 1780px)';
const COLUMNS_MEDIUM = '28px minmax(220px, 3fr) minmax(110px, 1fr) 88px 104px minmax(100px, 1fr) minmax(130px, 1.2fr) minmax(100px, 1fr) 90px 204px';
const NARROW = '@media (max-width: 1570px)';
const COLUMNS_NARROW = '28px minmax(200px, 3fr) minmax(100px, 1fr) 88px 104px minmax(90px, 1fr) 90px 204px';

const useStyles = makeStyles({
  page: { display: 'grid', gridTemplateColumns: '220px minmax(0, 1fr)', gap: tokens.spacingHorizontalXL },
  head: { display: 'flex', alignItems: 'baseline', gap: tokens.spacingHorizontalM, marginBottom: tokens.spacingVerticalM },
  muted: { color: tokens.colorNeutralForeground3 },
  menuHint: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, maxWidth: '300px', whiteSpace: 'normal' },
  views: { marginBottom: tokens.spacingVerticalS },
  bar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: tokens.spacingHorizontalS, marginBottom: tokens.spacingVerticalM },
  search: { minWidth: '280px', flex: '1 1 280px', maxWidth: '480px' },
  filter: { minWidth: '140px' },
  messages: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS, marginBottom: tokens.spacingVerticalM },
  grid: {
    display: 'grid', gridTemplateColumns: COLUMNS, columnGap: tokens.spacingHorizontalM, alignItems: 'center',
    [MEDIUM]: { gridTemplateColumns: COLUMNS_MEDIUM }, [NARROW]: { gridTemplateColumns: COLUMNS_NARROW },
  },
  wide: { [MEDIUM]: { display: 'none' } },
  medium: { [NARROW]: { display: 'none' } },
  header: {
    position: 'sticky', top: HEADER_HEIGHT, zIndex: 5, background: tokens.colorNeutralBackground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke1}`, padding: `${tokens.spacingVerticalXS} ${tokens.spacingHorizontalS}`,
    fontWeight: tokens.fontWeightSemibold, fontSize: tokens.fontSizeBase200,
  },
  sortBtn: {
    display: 'inline-flex', alignItems: 'center', gap: '4px', border: 'none', background: 'none', padding: 0,
    font: 'inherit', color: 'inherit', cursor: 'pointer', ':hover': { color: tokens.colorBrandForeground1 },
  },
  row: {
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalS}`, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    ':hover': { background: tokens.colorNeutralBackground1Hover },
  },
  selectedRow: { background: tokens.colorNeutralBackground1Selected },
  name: { color: tokens.colorNeutralForeground1, fontWeight: tokens.fontWeightSemibold, textDecoration: 'none', ':hover': { textDecoration: 'underline' } },
  deprecatedName: { color: tokens.colorNeutralForeground3, fontWeight: tokens.fontWeightRegular, textDecoration: 'line-through' },
  openRow: { boxShadow: `inset 3px 0 0 ${tokens.colorBrandStroke1}` },
  desc: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  cell: { fontSize: tokens.fontSizeBase200, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '4px', minWidth: 0 },
  actions: { display: 'flex', gap: '0', justifyContent: 'flex-end' },
  empty: { padding: tokens.spacingVerticalXXL, textAlign: 'center', color: tokens.colorNeutralForeground3 },
  selectionBar: {
    position: 'sticky', bottom: tokens.spacingVerticalL, zIndex: 6, display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS,
    margin: `${tokens.spacingVerticalM} auto 0`, width: 'fit-content', padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalL}`,
    background: tokens.colorNeutralBackground1, borderRadius: tokens.borderRadiusXLarge, boxShadow: tokens.shadow16,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
  },
  // With the detail panel open, the bar moves to the bottom left so the panel doesn't cover it
  selectionBarBeside: { position: 'fixed', left: tokens.spacingHorizontalL, margin: 0, flexWrap: 'wrap', maxWidth: `calc(100vw - ${PANEL_WIDTH} - 48px)` },
});

const MODIFIED: [string, string][] = [['', 'Any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']];
const OWNER: [FlowFilters['owner'], string][] = [['all', 'All owners'], ['mine', 'Mine'], ['shared', 'Shared with me']];
const DEPRECATED: [DeprecatedMode, string][] = [['', 'Deprecated: show'], ['hide', 'Hide deprecated'], ['only', 'Only deprecated']];
/** Sort direction a column starts with when first clicked */
const FIRST_DIR: Record<SortKey, 'asc' | 'desc'> = {
  name: 'asc', project: 'asc', env: 'asc', state: 'asc', health: 'asc', trigger: 'asc', solution: 'asc', modified: 'desc', owner: 'asc',
};

const clearAll: Partial<FlowFilters> = {
  q: '', env: [], state: [], health: [], deprecated: '', trigger: [], connector: [], solution: [], site: [], project: '', owner: 'all', modified: '',
};


/** Turns a project pick into assignment changes plus a message for the undo toast */
function toChanges(flowIds: string[], pick: ProjectPick, projects: Project[]): [AssignmentChange[], string] {
  const n = plural(flowIds.length, 'flow');
  if (pick === 'auto') return [flowIds.map((flowId) => ({ flowId, auto: true })), `${n} follow naming rules again`];
  const name = projects.find((p) => p.id === pick)?.name;
  return [flowIds.map((flowId) => ({ flowId, projectId: pick })), pick ? `Moved ${n} to ${name}` : `Removed ${n} from their project`];
}

export function FlowsPage() {
  const s = useStyles();
  const { tenantId = '', envId, flowId, tab, runId } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const tenant = useTenants().data?.find((t) => t.id === tenantId);
  const { envsLoading, envsError, envs, perEnv, flows } = useFlows(tenantId);
  const meta = useMetadata(tenantId);
  const sols = useSolutions(tenantId, envs);
  const health = useHealth(tenantId, envs);
  const sites = useSites(tenantId, envs);
  const { filters: f, update, clear } = useFlowFilters(tenantId);
  const { rows, visible, facets } = useFlowList(flows, envs, meta, sols, health.byFlow, f, sites.byFlow);
  const groups = useMemo(() => buildGroups(f, visible), [f, visible]);
  /** Collapsed group keys */
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggleGroup = useCallback((key: string) => setCollapsed((cur) => {
    const next = new Set(cur);
    if (!next.delete(key)) next.add(key);
    return next;
  }), []);
  const assign = useAssign(tenantId);
  const deprecate = useDeprecate(tenantId);

  // The detail panel lives in the path (/flows/:env/:flow[/runs[/:run]]), the filters stay in the query string
  const flowPath = useCallback(
    (env: string, id: string, rest = '') => `/t/${tenantId}/flows/${env}/${id}${rest}${location.search}`,
    [tenantId, location.search],
  );
  const openRow = flowId ? rows.find((r) => r.id === flowId) : undefined;
  /** Flows to put in the project being created from a "New project…" menu item */
  const [newProjectFor, setNewProjectFor] = useState<string[] | null>(null);

  // Selection by row key. Only visible rows count, so filtering never acts on hidden flows.
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const lastClicked = useRef<number | null>(null);
  const selectedRows = useMemo(() => visible.filter((r) => selected.has(r.key)), [visible, selected]);
  const toggle = useCallback((index: number, range: boolean) => {
    setSelected((cur) => {
      const next = new Set(cur);
      const on = !cur.has(visible[index]!.key);
      const from = range && lastClicked.current !== null ? Math.min(lastClicked.current, index) : index;
      const to = range && lastClicked.current !== null ? Math.max(lastClicked.current, index) : index;
      for (let i = from; i <= to; i++) {
        if (on) next.add(visible[i]!.key);
        else next.delete(visible[i]!.key);
      }
      return next;
    });
    lastClicked.current = index;
  }, [visible]);
  const allSelected = visible.length > 0 && selectedRows.length === visible.length;
  const selectAll = useCallback((on: boolean) => setSelected(on ? new Set(visible.map((r) => r.key)) : new Set()), [visible]);
  /** Selects or deselects the flows of one group */
  const selectRows = useCallback((rs: FlowRow[], on: boolean) => setSelected((cur) => {
    const next = new Set(cur);
    for (const r of rs) if (on) next.add(r.key); else next.delete(r.key);
    return next;
  }), []);

  const pick = useCallback((flowIds: string[], p: ProjectPick) => {
    const [changes, message] = toChanges(flowIds, p, meta.projects);
    void assign(changes, message);
  }, [assign, meta.projects]);
  const projectActions = useMemo<ProjectActions>(() => ({ meta, onPick: pick, onNewProject: setNewProjectFor }), [meta, pick]);

  const markDeprecated = (rs: FlowRow[], on: boolean) => {
    void deprecate(rs.map((r) => ({ flowId: r.id, deprecated: on })), on ? `Marked ${plural(rs.length, 'flow')} as deprecated` : `${plural(rs.length, 'flow')} no longer deprecated`);
    selectAll(false);
  };

  const qc = useQueryClient();
  const [healthNote, setHealthNote] = useState<string | null>(null);
  const checkEnvs = f.env.length ? f.env : envs.map((e) => e.id);
  const unhealthy = rows.filter((r) => checkEnvs.includes(r.envId) && (UNHEALTHY as string[]).includes(r.rowHealth)).length;
  const runHealthCheck = async (only?: 'unhealthy') => {
    const started = await checkHealth(qc, tenantId, checkEnvs, only).catch(() => -1);
    if (started > 0) return;
    setHealthNote(started === 0 ? (only ? 'No unhealthy flows' : 'All checked recently') : "Couldn't start the check");
    setTimeout(() => setHealthNote(null), 4000);
  };

  const [readNote, setReadNote] = useState<string | null>(null);
  const readDetails = async () => {
    const started = await scanConnectionUsage(qc, tenantId, checkEnvs).catch(() => -1);
    if (started > 0) return;
    setReadNote(started === 0 ? 'All read in the last day' : "Couldn't start");
    setTimeout(() => setReadNote(null), 4000);
  };

  const recheck = (rs: FlowRow[]) => {
    for (const r of rs) void recheckHealth(tenantId!, r.envId, r.id).catch(() => {});
    selectAll(false);
  };

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      // The detail panel is a non-modal dialog: shortcuts keep working while it's open
      if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || document.querySelector('[role=dialog][aria-modal=true],[role=menu]')) return;
      if (e.key === '/') { e.preventDefault(); searchRef.current?.focus(); }
      else if (e.key === 'a' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); selectAll(true); }
      else if (e.key === 'Escape') selectAll(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [selectAll]);

  const loadingEnvs = perEnv.filter((p) => p.loading).length;
  const failed = perEnv.filter((p) => p.cached?.error);
  const firstLoad = envsLoading || (rows.length === 0 && loadingEnvs > 0);
  const filterCount = activeFilterCount(f);
  const filtered = filterCount > 0 || !!f.q || !!f.project;
  const sortBy = (key: SortKey) => update({ sort: key, dir: f.sort === key ? (f.dir === 'asc' ? 'desc' : 'asc') : FIRST_DIR[key] });
  const title = f.project === NO_PROJECT ? 'Unassigned flows' : meta.projects.find((p) => p.id === f.project)?.name ?? 'Flows';

  return (
    <div className={s.page}>
      <ProjectSidebar
        tenantId={tenantId} meta={meta} flows={flows} counts={facets.projects} total={rows.length}
        selected={f.project} onSelect={(project) => update({ project })}
      />
      <div>
        <div className={s.head}>
          <Title3>{title}</Title3>
          {!firstLoad && <Text className={s.muted}>{filtered ? `${visible.length} of ${rows.length}` : rows.length}</Text>}
          {loadingEnvs > 0 && !firstLoad && (
            <Spinner size="extra-tiny" label={`Loading ${plural(loadingEnvs, 'environment')}`} labelPosition="after" />
          )}
          {!firstLoad && (health.pending > 0 ? (
            <Tooltip content="Reading the last runs of each flow, one flow at a time" relationship="description">
              <Spinner size="extra-tiny" label={`Checking health ${health.total - health.pending}/${health.total}`} labelPosition="after" />
            </Tooltip>
          ) : (
            <Menu positioning="below-start">
              <MenuTrigger disableButtonEnhancement>
                {(trigger: MenuButtonProps) => (
                  <SplitButton
                    size="small" appearance="subtle" icon={<HeartPulseRegular />} menuButton={trigger}
                    primaryActionButton={{ onClick: () => void runHealthCheck() }}
                  >
                    {healthNote ?? 'Check health'}
                  </SplitButton>
                )}
              </MenuTrigger>
              <MenuPopover>
                <MenuList>
                  <MenuItem onClick={() => void runHealthCheck()}>
                    All flows
                    <div className={s.menuHint}>Reads the last 10 runs of each flow {f.env.length ? 'in the filtered environments ' : ''}not checked in the last 30 minutes</div>
                  </MenuItem>
                  <MenuItem disabled={unhealthy === 0} onClick={() => void runHealthCheck('unhealthy')}>
                    Unhealthy only ({unhealthy})
                    <div className={s.menuHint}>Rechecks failing, warning, idle and unreadable flows now, however recently checked</div>
                  </MenuItem>
                </MenuList>
              </MenuPopover>
            </Menu>
          ))}
        </div>

        <TabList size="small" selectedValue={f.view} onTabSelect={(_, d) => update({ view: d.value as FlowView })} className={s.views}>
          <Tab value="all">All</Tab>
          <Tab value="solution">By solution</Tab>
          <Tab value="site">By site</Tab>
        </TabList>

        <div className={s.bar}>
          <SearchBox
            ref={searchRef}
            className={s.search}
            placeholder="Search name, project, connector…  ( / )"
            value={f.q}
            onChange={(_, d) => update({ q: d.value })}
            onKeyDown={(e) => { if (e.key === 'Escape') { update({ q: '' }); (e.target as HTMLElement).blur(); } }}
          />
          {envs.length > 1 && (
            <MultiFilter label="Environment" selected={f.env} onChange={(env) => update({ env })} options={envs.map((e) => [e.id, e.name])} />
          )}
          <MultiFilter
            label="State" selected={f.state} onChange={(state) => update({ state })}
            options={facets.states.map(([v, n]) => [v, `${STATE_LABEL[v] ?? v} (${n})`])}
          />
          <MultiFilter
            label="Health" selected={f.health} onChange={(h) => update({ health: h })}
            options={ROW_HEALTH.flatMap((h) => {
              const n = facets.healths.get(h);
              return n || f.health.includes(h) ? [[h, `${HEALTH_LABEL[h]} (${n ?? 0})`] as [string, string]] : [];
            })}
          />
          <MultiFilter
            label="Trigger" selected={f.trigger} onChange={(trigger) => update({ trigger })}
            options={TRIGGER_KINDS.flatMap((k) => {
              const n = facets.triggers.find(([t]) => t === k)?.[1];
              return n || f.trigger.includes(k) ? [[k, `${k} (${n ?? 0})`] as [string, string]] : [];
            })}
          />
          <MultiFilter
            label="Connector" selected={f.connector} onChange={(connector) => update({ connector })}
            options={facets.connectors.map(([v, n]) => [v, `${v} (${n})`])}
          />
          {sols.all.length > 0 && (
            <MultiFilter
              label="Solution" selected={f.solution} onChange={(solution) => update({ solution })}
              options={[
                [NO_SOLUTION, `Not in a solution (${facets.solutions.get(NO_SOLUTION) ?? 0})`],
                ...sols.all.map(({ solution: x }): [string, string] => [x.id, `${x.name} (${facets.solutions.get(x.id) ?? 0})`]),
              ]}
            />
          )}
          {(f.view === 'site' || f.site.length > 0) && (
            <MultiFilter
              label="Site" selected={f.site} onChange={(site) => update({ site })}
              options={siteOptions(facets.sites)}
            />
          )}
          <Dropdown
            className={s.filter} aria-label="Owner"
            value={OWNER.find(([v]) => v === f.owner)![1]} selectedOptions={[f.owner]}
            onOptionSelect={(_, d) => update({ owner: d.optionValue as FlowFilters['owner'] })}
          >
            {OWNER.map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
          </Dropdown>
          <Dropdown
            className={s.filter} aria-label="Modified"
            value={f.modified ? MODIFIED.find(([v]) => v === f.modified)![1] : 'Modified: any time'} selectedOptions={[f.modified]}
            onOptionSelect={(_, d) => update({ modified: d.optionValue ?? '' })}
          >
            {MODIFIED.map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
          </Dropdown>
          {(facets.deprecated > 0 || f.deprecated) && (
            <Dropdown
              className={s.filter} aria-label="Deprecated"
              value={`${DEPRECATED.find(([v]) => v === f.deprecated)![1]} (${facets.deprecated})`} selectedOptions={[f.deprecated]}
              onOptionSelect={(_, d) => update({ deprecated: (d.optionValue ?? '') as DeprecatedMode })}
            >
              {DEPRECATED.map(([v, l]) => <Option key={v} value={v}>{l}</Option>)}
            </Dropdown>
          )}
          {filterCount > 0 && <Button appearance="subtle" icon={<DismissRegular />} onClick={clear}>Clear filters</Button>}
        </div>

        {(envsError || failed.length > 0) && (
          <div className={s.messages}>
            {envsError && (
              <MessageBar intent="error"><MessageBarBody><MessageBarTitle>Couldn't load environments</MessageBarTitle>{envsError}</MessageBarBody></MessageBar>
            )}
            {failed.map((p) => (
              <MessageBar key={p.env.id} intent={p.cached?.data ? 'warning' : 'error'}>
                <MessageBarBody>
                  <MessageBarTitle>{p.env.name}</MessageBarTitle>
                  {p.cached!.data ? 'Refresh failed, showing the last known flows: ' : "Couldn't load flows: "}
                  {p.cached!.error}
                </MessageBarBody>
              </MessageBar>
            ))}
          </div>
        )}

        {f.view === 'site' && !firstLoad && (sites.known < sites.flows || sites.pending > 0 || sites.envVarsErrors.length > 0) && (
          <div className={s.messages}>
            <MessageBar intent={sites.envVarsErrors.length ? 'warning' : 'info'}>
              <MessageBarBody>
                {sites.known < sites.flows || sites.pending > 0
                  ? `Sites come from each flow's details. ${sites.known} of ${sites.flows} flows are read; the rest are under "Details not read yet". Reading takes one flow at a time.`
                  : ''}
                {sites.envVarsErrors.length > 0 && ` Couldn't read the environment variables, so sites set through them show as dynamic: ${sites.envVarsErrors[0]}`}
              </MessageBarBody>
              {(sites.known < sites.flows || sites.pending > 0) && (
                <MessageBarActions>
                  {sites.pending > 0
                    ? <Spinner size="extra-tiny" label={`Reading ${sites.scanTotal - sites.pending}/${sites.scanTotal}`} labelPosition="after" />
                    : <Button onClick={() => void readDetails()}>{readNote ?? `Read flow details (${sites.flows - sites.known})`}</Button>}
                </MessageBarActions>
              )}
            </MessageBar>
          </div>
        )}

        <div role="table" aria-label="Flows" aria-rowcount={visible.length}>
          <div role="row" className={mergeClasses(s.grid, s.header)}>
            <div role="columnheader">
              <Checkbox
                aria-label="Select all shown flows"
                checked={allSelected ? true : selectedRows.length > 0 ? 'mixed' : false}
                onChange={() => selectAll(!allSelected)}
              />
            </div>
            <SortHeader k="name" f={f} onSort={sortBy}>Name</SortHeader>
            <SortHeader k="project" f={f} onSort={sortBy}>Project</SortHeader>
            <SortHeader k="env" f={f} onSort={sortBy} className={s.wide}>Environment</SortHeader>
            <SortHeader k="state" f={f} onSort={sortBy}>State</SortHeader>
            <SortHeader k="health" f={f} onSort={sortBy}>Health</SortHeader>
            <SortHeader k="trigger" f={f} onSort={sortBy}>Trigger</SortHeader>
            <div role="columnheader" className={s.medium}>Connectors</div>
            <SortHeader k="solution" f={f} onSort={sortBy} className={s.medium}>Solution</SortHeader>
            <SortHeader k="modified" f={f} onSort={sortBy}>Modified</SortHeader>
            <SortHeader k="owner" f={f} onSort={sortBy} className={s.wide}>Owner</SortHeader>
            <div role="columnheader" />
          </div>
          {firstLoad ? (
            [0, 1, 2, 3, 4].map((i) => (
              <div key={i} className={mergeClasses(s.grid, s.row)}>
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((c) => (
                  <Skeleton key={c} className={[3, 10].includes(c) ? s.wide : [7, 8].includes(c) ? s.medium : undefined}><SkeletonItem /></Skeleton>
                ))}
              </div>
            ))
          ) : visible.length === 0 ? (
            <div className={s.empty}>
              {rows.length === 0 ? 'No flows in this tenant yet.' : 'No flows match.'}{' '}
              {filtered && <Button appearance="transparent" onClick={() => update(clearAll)}>Show all flows</Button>}
            </div>
          ) : (
            <FlowRows
              rows={visible} groups={f.view === 'all' ? null : groups} collapsed={collapsed} onToggleGroup={toggleGroup} onSelectRows={selectRows}
              multiEnv={envs.length > 1}
              tenant={tenant} selected={selected} onToggle={toggle} openId={flowId}
              linkTo={(r) => flowPath(r.envId, r.id)} {...projectActions}
            />
          )}
        </div>

        {selectedRows.length > 0 && (
          <div className={mergeClasses(s.selectionBar, !!flowId && s.selectionBarBeside)} role="toolbar" aria-label="Selected flows">
            <Text weight="semibold">{plural(selectedRows.length, 'flow')} selected</Text>
            <Menu>
              <MenuTrigger disableButtonEnhancement>
                <Button appearance="primary" icon={<ChevronDownRegular />} iconPosition="after">Move to project</Button>
              </MenuTrigger>
              <MenuPopover>
                <ProjectMenuList
                  projects={meta.projects}
                  showAuto={selectedRows.some((r) => r.projectSource === 'manual')}
                  onPick={(p) => { pick(selectedRows.map((r) => r.id), p); selectAll(false); }}
                  onNew={() => { setNewProjectFor(selectedRows.map((r) => r.id)); selectAll(false); }}
                />
              </MenuPopover>
            </Menu>
            <Button icon={<ArrowClockwiseRegular />} onClick={() => recheck(selectedRows)}>Recheck health</Button>
            {selectedRows.some((r) => !r.deprecated) && <Button onClick={() => markDeprecated(selectedRows.filter((r) => !r.deprecated), true)}>Mark deprecated</Button>}
            {selectedRows.some((r) => r.deprecated) && <Button onClick={() => markDeprecated(selectedRows.filter((r) => r.deprecated), false)}>Not deprecated</Button>}
            <Button icon={<DismissRegular />} onClick={() => selectAll(false)}>Clear selection</Button>
          </div>
        )}
      </div>

      {tenant && envId && flowId && (
        <FlowPanel
          key={flowId} tenant={tenant} envId={envId} flowId={flowId} row={openRow} projectActions={projectActions}
          tab={tab === 'runs' ? 'runs' : 'overview'} runId={tab === 'runs' ? runId : undefined}
          onClose={() => navigate(`/t/${tenantId}/flows${location.search}`)}
          onTab={(t: PanelTab) => navigate(flowPath(envId, flowId, t === 'runs' ? '/runs' : ''))}
          onRun={(id) => navigate(flowPath(envId, flowId, id ? `/runs/${id}` : '/runs'))}
        />
      )}

      {newProjectFor && (
        <ProjectDialog
          tenantId={tenantId} meta={meta} flows={flows} onClose={() => setNewProjectFor(null)}
          onSaved={(p) => void assign(newProjectFor.map((flowId) => ({ flowId, projectId: p.id })), `Moved ${plural(newProjectFor.length, 'flow')} to ${p.name}`)}
        />
      )}
    </div>
  );
}

const SITE_SPECIAL: [string, string][] = [[SITE_DYNAMIC, 'Dynamic site'], [SITE_NONE, 'No SharePoint'], [SITE_UNREAD, 'Details not read yet']];

/** Sites by name, then the special values, each with its flow count */
function siteOptions(sites: Map<string, { label: string; n: number }>): [string, string][] {
  const special = new Set(SITE_SPECIAL.map(([k]) => k));
  const named = [...sites].filter(([k]) => !special.has(k))
    .sort((a, b) => a[1].label.localeCompare(b[1].label, undefined, { sensitivity: 'base', numeric: true }))
    .map(([k, { label, n }]): [string, string] => [k, `${label} (${n})`]);
  return [...named, ...SITE_SPECIAL.flatMap(([k, l]): [string, string][] => (sites.has(k) ? [[k, `${l} (${sites.get(k)!.n})`]] : []))];
}

function MultiFilter({ label, options, selected, onChange }: {
  label: string; options: [string, string][]; selected: string[]; onChange: (v: string[]) => void;
}) {
  const s = useStyles();
  const text = (v: string) => options.find(([o]) => o === v)?.[1].replace(/ \(\d+\)$/, '') ?? v;
  const value = selected.length === 0 ? '' : selected.length === 1 ? `${label}: ${text(selected[0]!)}` : `${label}: ${selected.length} selected`;
  // Keep selected values listed even when nothing currently matches them, so they can be deselected
  const all = [...options, ...selected.filter((v) => !options.some(([o]) => o === v)).map((v) => [v, v] as [string, string])];
  return (
    <Dropdown
      className={s.filter} multiselect aria-label={label} placeholder={label}
      value={value} selectedOptions={selected}
      onOptionSelect={(_, d) => onChange(d.selectedOptions)}
    >
      {all.map(([v, l]) => <Option key={v} value={v} text={l}>{l}</Option>)}
    </Dropdown>
  );
}

function SortHeader({ k, f, onSort, className, children }: {
  k: SortKey; f: FlowFilters; onSort: (k: SortKey) => void; className?: string; children: string;
}) {
  const s = useStyles();
  const active = f.sort === k;
  return (
    <div role="columnheader" className={className} aria-sort={active ? (f.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={s.sortBtn} onClick={() => onSort(k)}>
        {children}
        {active && (f.dir === 'asc' ? <ArrowUpRegular /> : <ArrowDownRegular />)}
      </button>
    </div>
  );
}

interface RowActions extends ProjectActions {
  tenant?: Tenant;
  openId?: string;
  linkTo: (r: FlowRow) => string;
}

type Item = { kind: 'group'; key: string; g: FlowGroup } | { kind: 'row'; key: string; r: FlowRow; index: number };

/** The rows, or with groups: a header per group followed by its rows (unless collapsed). Virtualized either way. */
function FlowRows({ rows, groups, collapsed, onToggleGroup, onSelectRows, multiEnv, selected, onToggle, ...actions }: RowActions & {
  rows: FlowRow[]; selected: Set<string>; onToggle: (index: number, range: boolean) => void;
  groups: FlowGroup[] | null; collapsed: Set<string>; onToggleGroup: (key: string) => void;
  onSelectRows: (rows: FlowRow[], on: boolean) => void; multiEnv: boolean;
}) {
  const items = useMemo<Item[]>(() => {
    if (!groups) return rows.map((r, index) => ({ kind: 'row', key: r.key, r, index }));
    // Selection (shift-click ranges) works on the position in the flat list
    const indexOf = new Map(rows.map((r, i) => [r.key, i]));
    return groups.flatMap((g): Item[] => [
      { kind: 'group', key: `g:${g.key}`, g },
      ...(collapsed.has(g.key) ? [] : g.rows.map((r): Item => ({ kind: 'row', key: `${g.key}|${r.key}`, r, index: indexOf.get(r.key)! }))),
    ]);
  }, [rows, groups, collapsed]);

  const listRef = useRef<HTMLDivElement>(null);
  const v = useWindowVirtualizer({
    count: items.length,
    estimateSize: (i) => (items[i]!.kind === 'group' ? 48 : 56),
    overscan: 10,
    scrollMargin: listRef.current?.offsetTop ?? 0,
    getItemKey: (i) => items[i]!.key,
  });
  return (
    <div ref={listRef} style={{ height: v.getTotalSize(), position: 'relative' }}>
      {v.getVirtualItems().map((vi) => {
        const it = items[vi.index]!;
        return (
          <div
            key={vi.key}
            data-index={vi.index}
            ref={v.measureElement}
            style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${vi.start - v.options.scrollMargin}px)` }}
          >
            {it.kind === 'group' ? (
              <GroupHeader
                g={it.g} open={!collapsed.has(it.g.key)} onToggle={() => onToggleGroup(it.g.key)} multiEnv={multiEnv}
                selected={it.g.rows.filter((r) => selected.has(r.key)).length} onSelect={(on) => onSelectRows(it.g.rows, on)}
              />
            ) : (
              <Row r={it.r} open={actions.openId === it.r.id} selected={selected.has(it.r.key)} onToggle={(range) => onToggle(it.index, range)} {...actions} />
            )}
          </div>
        );
      })}
    </div>
  );
}

function Row({ r, open, selected, onToggle, tenant, linkTo, meta, onPick, onNewProject }: RowActions & {
  r: FlowRow; open: boolean; selected: boolean; onToggle: (range: boolean) => void;
}) {
  const s = useStyles();
  const as = tenant?.accountHint ? ` (as ${tenant.accountHint})` : '';
  const details = portal.flowDetails(r.envId, r.id);
  return (
    <div role="row" className={mergeClasses(s.grid, s.row, selected && s.selectedRow, open && s.openRow)} aria-selected={selected}>
      <div role="cell">
        <Checkbox
          aria-label={`Select ${r.name}`} checked={selected}
          onChange={(e) => onToggle((e.nativeEvent as MouseEvent).shiftKey)}
        />
      </div>
      <div role="cell" style={{ minWidth: 0 }}>
        <Link className={mergeClasses(s.name, !!r.deprecated && s.deprecatedName)} to={linkTo(r)}>{r.name}</Link>{' '}
        {r.deprecated && <DeprecatedBadge d={r.deprecated} />}{' '}
        {r.solutions.length > 0 && (
          <Tooltip content={`Solution: ${r.solutions.map((x) => x.name).join(', ')}`} relationship="description">
            <BoxRegular aria-label="In a solution" style={{ verticalAlign: 'middle', color: tokens.colorBrandForeground1 }} />
          </Tooltip>
        )}{' '}
        {r.isManaged && <Badge appearance="outline" size="small">managed</Badge>}
        {r.description && <div className={s.desc} title={r.description}>{r.description}</div>}
      </div>
      <div role="cell" style={{ minWidth: 0 }}>
        <ProjectCell r={r} meta={meta} onPick={onPick} onNewProject={onNewProject} />
      </div>
      <div role="cell" className={mergeClasses(s.cell, s.wide)} title={r.envName}>{r.envName}</div>
      <div role="cell"><StateBadge r={r} /></div>
      <div role="cell"><HealthBadge r={r} tenantId={tenant?.id} /></div>
      <div role="cell" className={s.cell} title={r.trigger}>{r.triggerText}</div>
      <div role="cell" className={mergeClasses(s.chips, s.medium)}>
        {r.connectors.slice(0, 3).map((c) => <Badge key={c.name} appearance="tint" color="informative" size="small">{c.displayName}</Badge>)}
        {r.connectors.length > 3 && (
          <Tooltip content={r.connectors.slice(3).map((c) => c.displayName).join(', ')} relationship="description">
            <Badge appearance="outline" size="small">+{r.connectors.length - 3}</Badge>
          </Tooltip>
        )}
      </div>
      <div role="cell" className={mergeClasses(s.chips, s.medium)}>
        {r.solutions[0] && <SolutionBadge sol={r.solutions[0]} />}
        {r.solutions.length > 1 && (
          <Tooltip content={r.solutions.slice(1).map((x) => x.name).join(', ')} relationship="description">
            <Badge appearance="outline" size="small">+{r.solutions.length - 1}</Badge>
          </Tooltip>
        )}
      </div>
      <div role="cell" className={s.cell}>
        <Tooltip content={formatDate(r.lastModifiedTime)} relationship="description"><span>{timeAgo(r.lastModifiedTime)}</span></Tooltip>
      </div>
      <div role="cell" className={mergeClasses(s.cell, s.wide)}>{r.mine ? 'Mine' : 'Shared'}</div>
      <div role="cell" className={s.actions}>
        {tenant && <RecheckHealthButton tenantId={tenant.id} envId={r.envId} flowId={r.id} />}
        <IconLink href={details} label={`Details${as}`} icon={<OpenRegular />} />
        <IconLink href={portal.flowEdit(r.envId, r.id)} label={`Edit${as}`} icon={<EditRegular />} />
        <IconLink href={portal.flowRuns(r.envId, r.id)} label={`Run history${as}`} icon={<HistoryRegular />} />
        <SolutionLink r={r} as={as} />
        <CopyButton value={details} label="Copy link" icon={<LinkRegular />} />
      </div>
    </div>
  );
}
