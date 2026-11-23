import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge, Button, Checkbox, Dropdown, Menu, MenuItemLink, MenuList, MenuPopover, MenuTrigger, MessageBar, MessageBarBody,
  MessageBarTitle, Option, SearchBox, Skeleton, SkeletonItem, Spinner, Text, Title3, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components';
import {
  ArrowDownRegular, ArrowUpRegular, BoxRegular, ChevronDownRegular, DismissRegular, EditRegular, HistoryRegular, LinkRegular,
  OpenRegular, PinRegular,
} from '@fluentui/react-icons';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { useParams } from 'react-router-dom';
import type { AssignmentChange, Metadata, Project, SolutionRef, Tenant } from '@pab/shared';
import { useFlows, useMetadata, useSolutions, useTenants } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { HEADER_HEIGHT } from '../components/Header.tsx';
import { type FlowFilters, NO_PROJECT, NO_SOLUTION, type SortKey, activeFilterCount, useFlowFilters } from '../flows/filters.ts';
import { ColorDot } from '../flows/ProjectChip.tsx';
import { ProjectDialog } from '../flows/ProjectDialog.tsx';
import { type ProjectPick, ProjectMenuList } from '../flows/ProjectMenu.tsx';
import { ProjectSidebar } from '../flows/ProjectSidebar.tsx';
import { TRIGGER_KINDS } from '../flows/trigger.ts';
import { useAssign } from '../flows/useAssign.tsx';
import { type FlowRow, useFlowList } from '../flows/useFlowList.ts';
import { formatDate, portal, timeAgo } from '../util.ts';

// Columns: select, name, project, environment², state, trigger, connectors¹, solution¹, modified, owner², actions.
// Smaller windows drop ² columns (class `wide`) first, then ¹ columns (class `medium`), so the actions stay visible.
const COLUMNS = '28px minmax(240px, 3fr) minmax(110px, 1fr) minmax(100px, 0.8fr) 88px minmax(100px, 1fr) minmax(130px, 1.2fr) minmax(100px, 1fr) 90px 64px 172px';
const MEDIUM = '@media (max-width: 1700px)';
const COLUMNS_MEDIUM = '28px minmax(220px, 3fr) minmax(110px, 1fr) 88px minmax(100px, 1fr) minmax(130px, 1.2fr) minmax(100px, 1fr) 90px 172px';
const NARROW = '@media (max-width: 1460px)';
const COLUMNS_NARROW = '28px minmax(200px, 3fr) minmax(100px, 1fr) 88px minmax(90px, 1fr) 90px 172px';

const useStyles = makeStyles({
  page: { display: 'grid', gridTemplateColumns: '220px minmax(0, 1fr)', gap: tokens.spacingHorizontalXL },
  head: { display: 'flex', alignItems: 'baseline', gap: tokens.spacingHorizontalM, marginBottom: tokens.spacingVerticalM },
  muted: { color: tokens.colorNeutralForeground3 },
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
  desc: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  cell: { fontSize: tokens.fontSizeBase200, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '4px', minWidth: 0 },
  solBadge: { maxWidth: '100%', minWidth: 0, '& > span:last-child': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
  projectBtn: { minWidth: 0, maxWidth: '100%', justifyContent: 'flex-start', fontWeight: tokens.fontWeightRegular, paddingLeft: '4px' },
  projectName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  actions: { display: 'flex', gap: '0', justifyContent: 'flex-end' },
  slot: { width: '32px', flexShrink: 0 },
  empty: { padding: tokens.spacingVerticalXXL, textAlign: 'center', color: tokens.colorNeutralForeground3 },
  selectionBar: {
    position: 'sticky', bottom: tokens.spacingVerticalL, zIndex: 6, display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS,
    margin: `${tokens.spacingVerticalM} auto 0`, width: 'fit-content', padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalL}`,
    background: tokens.colorNeutralBackground1, borderRadius: tokens.borderRadiusXLarge, boxShadow: tokens.shadow16,
    border: `1px solid ${tokens.colorNeutralStroke1}`,
  },
});

const STATE_LABEL: Record<string, string> = { Started: 'On', Stopped: 'Off', Suspended: 'Suspended' };
const MODIFIED: [string, string][] = [['', 'Any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']];
const OWNER: [FlowFilters['owner'], string][] = [['all', 'All owners'], ['mine', 'Mine'], ['shared', 'Shared with me']];
/** Sort direction a column starts with when first clicked */
const FIRST_DIR: Record<SortKey, 'asc' | 'desc'> = {
  name: 'asc', project: 'asc', env: 'asc', state: 'asc', trigger: 'asc', solution: 'asc', modified: 'desc', owner: 'asc',
};

const clearAll: Partial<FlowFilters> = { q: '', env: [], state: [], trigger: [], connector: [], solution: [], project: '', owner: 'all', modified: '' };

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** Turns a project pick into assignment changes plus a message for the undo toast */
function toChanges(flowIds: string[], pick: ProjectPick, projects: Project[]): [AssignmentChange[], string] {
  const n = plural(flowIds.length, 'flow');
  if (pick === 'auto') return [flowIds.map((flowId) => ({ flowId, auto: true })), `${n} follow naming rules again`];
  const name = projects.find((p) => p.id === pick)?.name;
  return [flowIds.map((flowId) => ({ flowId, projectId: pick })), pick ? `Moved ${n} to ${name}` : `Removed ${n} from their project`];
}

export function FlowsPage() {
  const s = useStyles();
  const { tenantId = '' } = useParams();
  const tenant = useTenants().data?.find((t) => t.id === tenantId);
  const { envsLoading, envsError, envs, perEnv, flows } = useFlows(tenantId);
  const meta = useMetadata(tenantId);
  const sols = useSolutions(tenantId, envs);
  const { filters: f, update, clear } = useFlowFilters(tenantId);
  const { rows, visible, facets } = useFlowList(flows, envs, meta, sols, f);
  const assign = useAssign(tenantId);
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

  const pick = useCallback((flowIds: string[], p: ProjectPick) => {
    const [changes, message] = toChanges(flowIds, p, meta.projects);
    void assign(changes, message);
  }, [assign, meta.projects]);

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || document.querySelector('[role=dialog],[role=menu]')) return;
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
        </div>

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
                {[0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((c) => (
                  <Skeleton key={c} className={[3, 9].includes(c) ? s.wide : [6, 7].includes(c) ? s.medium : undefined}><SkeletonItem /></Skeleton>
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
              rows={visible} tenant={tenant} meta={meta} selected={selected} onToggle={toggle}
              onPick={pick} onNewProject={setNewProjectFor}
            />
          )}
        </div>

        {selectedRows.length > 0 && (
          <div className={s.selectionBar} role="toolbar" aria-label="Selected flows">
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
            <Button icon={<DismissRegular />} onClick={() => selectAll(false)}>Clear selection</Button>
          </div>
        )}
      </div>

      {newProjectFor && (
        <ProjectDialog
          tenantId={tenantId} meta={meta} flows={flows} onClose={() => setNewProjectFor(null)}
          onSaved={(p) => void assign(newProjectFor.map((flowId) => ({ flowId, projectId: p.id })), `Moved ${plural(newProjectFor.length, 'flow')} to ${p.name}`)}
        />
      )}
    </div>
  );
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

interface RowActions {
  tenant?: Tenant;
  meta: Metadata;
  onPick: (flowIds: string[], p: ProjectPick) => void;
  onNewProject: (flowIds: string[]) => void;
}

function FlowRows({ rows, selected, onToggle, ...actions }: RowActions & {
  rows: FlowRow[]; selected: Set<string>; onToggle: (index: number, range: boolean) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const v = useWindowVirtualizer({
    count: rows.length,
    estimateSize: () => 56,
    overscan: 10,
    scrollMargin: listRef.current?.offsetTop ?? 0,
    getItemKey: (i) => rows[i]!.key,
  });
  return (
    <div ref={listRef} style={{ height: v.getTotalSize(), position: 'relative' }}>
      {v.getVirtualItems().map((item) => (
        <div
          key={item.key}
          data-index={item.index}
          ref={v.measureElement}
          style={{ position: 'absolute', top: 0, left: 0, width: '100%', transform: `translateY(${item.start - v.options.scrollMargin}px)` }}
        >
          <Row r={rows[item.index]!} selected={selected.has(item.key as string)} onToggle={(range) => onToggle(item.index, range)} {...actions} />
        </div>
      ))}
    </div>
  );
}

function Row({ r, selected, onToggle, tenant, meta, onPick, onNewProject }: RowActions & {
  r: FlowRow; selected: boolean; onToggle: (range: boolean) => void;
}) {
  const s = useStyles();
  const as = tenant?.accountHint ? ` (as ${tenant.accountHint})` : '';
  const details = portal.flowDetails(r.envId, r.id);
  return (
    <div role="row" className={mergeClasses(s.grid, s.row, selected && s.selectedRow)} aria-selected={selected}>
      <div role="cell">
        <Checkbox
          aria-label={`Select ${r.name}`} checked={selected}
          onChange={(e) => onToggle((e.nativeEvent as MouseEvent).shiftKey)}
        />
      </div>
      <div role="cell" style={{ minWidth: 0 }}>
        <a className={s.name} href={details} target="_blank" rel="noreferrer">{r.name}</a>{' '}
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
        <IconLink href={details} label={`Details${as}`} icon={<OpenRegular />} />
        <IconLink href={portal.flowEdit(r.envId, r.id)} label={`Edit${as}`} icon={<EditRegular />} />
        <IconLink href={portal.flowRuns(r.envId, r.id)} label={`Run history${as}`} icon={<HistoryRegular />} />
        <SolutionLink r={r} as={as} />
        <CopyButton value={details} label="Copy link" icon={<LinkRegular />} />
      </div>
    </div>
  );
}

function ProjectCell({ r, meta, onPick, onNewProject }: Omit<RowActions, 'tenant'> & { r: FlowRow }) {
  const s = useStyles();
  const how = r.projectSource === 'manual'
    ? (r.project ? 'Assigned manually' : 'Removed manually: naming rules are ignored for this flow')
    : r.projectSource === 'rule' ? 'From a naming rule' : 'No project. Click to assign.';
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content={how} relationship="description">
          <Button
            appearance="transparent" size="small" className={s.projectBtn}
            icon={r.project ? <ColorDot color={r.project.color} /> : undefined}
          >
            {r.project ? <span className={s.projectName}>{r.project.name}</span> : <span className={s.muted}>—</span>}
            {r.projectSource === 'manual' && <PinRegular aria-label="manual" style={{ marginLeft: 4, color: tokens.colorNeutralForeground3, flexShrink: 0 }} />}
          </Button>
        </Tooltip>
      </MenuTrigger>
      <MenuPopover>
        <ProjectMenuList
          projects={meta.projects} currentId={r.project?.id} showAuto={r.projectSource === 'manual'}
          onPick={(p) => onPick([r.id], p)} onNew={() => onNewProject([r.id])}
        />
      </MenuPopover>
    </Menu>
  );
}

function SolutionBadge({ sol }: { sol: SolutionRef }) {
  const s = useStyles();
  const kind = `${sol.name}: ${sol.isManaged ? 'managed' : 'unmanaged'}${sol.isVisible ? '' : ' Microsoft'} solution (${sol.uniqueName})`;
  return (
    <Tooltip content={kind} relationship="description">
      <Badge className={s.solBadge} appearance={sol.isManaged ? 'outline' : 'tint'} color={sol.isVisible ? 'brand' : 'subtle'} size="small" icon={<BoxRegular />}>
        <span>{sol.name}</span>
      </Badge>
    </Tooltip>
  );
}

/** Opens the solution in the maker portal; a menu when the flow is in several. Keeps its slot when there is none, so icons line up. */
function SolutionLink({ r, as }: { r: FlowRow; as: string }) {
  const s = useStyles();
  if (r.solutions.length === 0) return <span className={s.slot} />;
  if (r.solutions.length === 1)
    return <IconLink href={portal.solution(r.envId, r.solutions[0]!.id)} label={`Open solution ${r.solutions[0]!.name}${as}`} icon={<BoxRegular />} />;
  return (
    <Menu>
      <MenuTrigger disableButtonEnhancement>
        <Tooltip content="Open a solution" relationship="label">
          <Button appearance="subtle" icon={<BoxRegular />} />
        </Tooltip>
      </MenuTrigger>
      <MenuPopover>
        <MenuList>
          {r.solutions.map((x) => (
            <MenuItemLink key={x.id} href={portal.solution(r.envId, x.id)} target="_blank" rel="noreferrer">{x.name}</MenuItemLink>
          ))}
        </MenuList>
      </MenuPopover>
    </Menu>
  );
}

function StateBadge({ r }: { r: FlowRow }) {
  const label = STATE_LABEL[r.state] ?? r.state;
  const color = r.state === 'Started' ? 'success' : r.state === 'Suspended' ? 'danger' : 'subtle';
  const badge = <Badge appearance={r.state === 'Stopped' ? 'outline' : 'filled'} color={color}>{label}</Badge>;
  return r.suspensionReason ? <Tooltip content={r.suspensionReason} relationship="description">{badge}</Tooltip> : badge;
}

function IconLink({ href, label, icon }: { href: string; label: string; icon: React.ReactElement }) {
  return (
    <Tooltip content={label} relationship="label">
      <Button appearance="subtle" icon={icon} as="a" href={href} target="_blank" rel="noreferrer" />
    </Tooltip>
  );
}
