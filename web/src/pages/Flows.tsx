import { useEffect, useRef } from 'react';
import {
  Badge, Button, Dropdown, MessageBar, MessageBarBody, MessageBarTitle, Option, SearchBox, Skeleton, SkeletonItem,
  Spinner, Text, Title3, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components';
import {
  ArrowDownRegular, ArrowUpRegular, DismissRegular, EditRegular, HistoryRegular, LinkRegular, OpenRegular,
} from '@fluentui/react-icons';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { useParams } from 'react-router-dom';
import type { Tenant } from '@pab/shared';
import { useFlows, useTenants } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { HEADER_HEIGHT } from '../components/Header.tsx';
import { type FlowFilters, type SortKey, activeFilterCount, useFlowFilters } from '../flows/filters.ts';
import { TRIGGER_KINDS } from '../flows/trigger.ts';
import { type FlowRow, useFlowList } from '../flows/useFlowList.ts';
import { formatDate, portal, timeAgo } from '../util.ts';

const COLUMNS = 'minmax(260px, 3fr) minmax(110px, 1fr) 96px minmax(110px, 1fr) minmax(150px, 1.4fr) 96px 76px 136px';
// Narrow windows drop Environment and Owner (cells with the `wide` class) so the actions stay visible
const NARROW = '@media (max-width: 1100px)';
const COLUMNS_NARROW = 'minmax(200px, 3fr) 96px minmax(100px, 1fr) minmax(120px, 1.4fr) 96px 136px';

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'baseline', gap: tokens.spacingHorizontalM, marginBottom: tokens.spacingVerticalM },
  muted: { color: tokens.colorNeutralForeground3 },
  bar: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: tokens.spacingHorizontalS, marginBottom: tokens.spacingVerticalM },
  search: { minWidth: '320px', flex: '1 1 320px', maxWidth: '520px' },
  filter: { minWidth: '150px' },
  messages: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalS, marginBottom: tokens.spacingVerticalM },
  grid: { display: 'grid', gridTemplateColumns: COLUMNS, columnGap: tokens.spacingHorizontalM, alignItems: 'center', [NARROW]: { gridTemplateColumns: COLUMNS_NARROW } },
  wide: { [NARROW]: { display: 'none' } },
  header: {
    position: 'sticky', top: HEADER_HEIGHT, zIndex: 5, background: tokens.colorNeutralBackground1,
    borderBottom: `1px solid ${tokens.colorNeutralStroke1}`, padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalS}`,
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
  name: { color: tokens.colorNeutralForeground1, fontWeight: tokens.fontWeightSemibold, textDecoration: 'none', ':hover': { textDecoration: 'underline' } },
  desc: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  cell: { fontSize: tokens.fontSizeBase200, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis' },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '4px' },
  actions: { display: 'flex', gap: '0', justifyContent: 'flex-end' },
  empty: { padding: tokens.spacingVerticalXXL, textAlign: 'center', color: tokens.colorNeutralForeground3 },
});

const STATE_LABEL: Record<string, string> = { Started: 'On', Stopped: 'Off', Suspended: 'Suspended' };
const MODIFIED: [string, string][] = [['', 'Any time'], ['1', 'Last 24 hours'], ['7', 'Last 7 days'], ['30', 'Last 30 days'], ['90', 'Last 90 days'], ['365', 'Last year']];
const OWNER: [FlowFilters['owner'], string][] = [['all', 'All owners'], ['mine', 'Mine'], ['shared', 'Shared with me']];
/** Sort direction a column starts with when first clicked */
const FIRST_DIR: Record<SortKey, 'asc' | 'desc'> = { name: 'asc', env: 'asc', state: 'asc', trigger: 'asc', modified: 'desc', owner: 'asc' };

const clearAll: Partial<FlowFilters> = { q: '', env: [], state: [], trigger: [], connector: [], owner: 'all', modified: '' };

export function FlowsPage() {
  const s = useStyles();
  const { tenantId = '' } = useParams();
  const tenant = useTenants().data?.find((t) => t.id === tenantId);
  const { envsLoading, envsError, envs, perEnv, flows } = useFlows(tenantId);
  const { filters: f, update, clear } = useFlowFilters(tenantId);
  const { rows, visible, facets } = useFlowList(flows, envs, f);

  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (e.key !== '/' || el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName)) return;
      e.preventDefault();
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const loadingEnvs = perEnv.filter((p) => p.loading).length;
  const failed = perEnv.filter((p) => p.cached?.error);
  const firstLoad = envsLoading || (rows.length === 0 && loadingEnvs > 0);
  const filterCount = activeFilterCount(f);
  const filtered = filterCount > 0 || !!f.q;

  const sortBy = (key: SortKey) => update({ sort: key, dir: f.sort === key ? (f.dir === 'asc' ? 'desc' : 'asc') : FIRST_DIR[key] });

  return (
    <>
      <div className={s.head}>
        <Title3>Flows</Title3>
        {!firstLoad && (
          <Text className={s.muted}>{filtered ? `${visible.length} of ${rows.length}` : rows.length}</Text>
        )}
        {loadingEnvs > 0 && !firstLoad && (
          <Spinner size="extra-tiny" label={`Loading ${loadingEnvs} environment${loadingEnvs > 1 ? 's' : ''}`} labelPosition="after" />
        )}
      </div>

      <div className={s.bar}>
        <SearchBox
          ref={searchRef}
          className={s.search}
          placeholder="Search name, description, connector…  ( / )"
          value={f.q}
          onChange={(_, d) => update({ q: d.value })}
          onKeyDown={(e) => { if (e.key === 'Escape') { update({ q: '' }); (e.target as HTMLElement).blur(); } }}
        />
        {envs.length > 1 && (
          <MultiFilter
            label="Environment" selected={f.env} onChange={(env) => update({ env })}
            options={envs.map((e) => [e.id, e.name])}
          />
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
        {filterCount > 0 && (
          <Button appearance="subtle" icon={<DismissRegular />} onClick={clear}>Clear filters</Button>
        )}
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
          <SortHeader k="name" f={f} onSort={sortBy}>Name</SortHeader>
          <SortHeader k="env" f={f} onSort={sortBy} className={s.wide}>Environment</SortHeader>
          <SortHeader k="state" f={f} onSort={sortBy}>State</SortHeader>
          <SortHeader k="trigger" f={f} onSort={sortBy}>Trigger</SortHeader>
          <div role="columnheader">Connectors</div>
          <SortHeader k="modified" f={f} onSort={sortBy}>Modified</SortHeader>
          <SortHeader k="owner" f={f} onSort={sortBy} className={s.wide}>Owner</SortHeader>
          <div role="columnheader" />
        </div>
        {firstLoad ? (
          [0, 1, 2, 3, 4].map((i) => (
            <div key={i} className={mergeClasses(s.grid, s.row)}>
              {[0, 1, 2, 3, 4, 5, 6, 7].map((c) => <Skeleton key={c} className={c === 1 || c === 6 ? s.wide : undefined}><SkeletonItem /></Skeleton>)}
            </div>
          ))
        ) : visible.length === 0 ? (
          <div className={s.empty}>
            {rows.length === 0 ? 'No flows in this tenant yet.' : 'No flows match.'}{' '}
            {filtered && <Button appearance="transparent" onClick={() => update(clearAll)}>Clear search and filters</Button>}
          </div>
        ) : (
          <FlowRows rows={visible} tenant={tenant} />
        )}
      </div>
    </>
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

function FlowRows({ rows, tenant }: { rows: FlowRow[]; tenant?: Tenant }) {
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
          <Row r={rows[item.index]!} tenant={tenant} />
        </div>
      ))}
    </div>
  );
}

function Row({ r, tenant }: { r: FlowRow; tenant?: Tenant }) {
  const s = useStyles();
  const as = tenant?.accountHint ? ` (as ${tenant.accountHint})` : '';
  const details = portal.flowDetails(r.envId, r.id);
  return (
    <div role="row" className={mergeClasses(s.grid, s.row)}>
      <div role="cell" style={{ minWidth: 0 }}>
        <a className={s.name} href={details} target="_blank" rel="noreferrer">{r.name}</a>{' '}
        {r.isManaged && <Badge appearance="outline" size="small">managed</Badge>}
        {r.description && <div className={s.desc} title={r.description}>{r.description}</div>}
      </div>
      <div role="cell" className={mergeClasses(s.cell, s.wide)} title={r.envName}>{r.envName}</div>
      <div role="cell"><StateBadge r={r} /></div>
      <div role="cell" className={s.cell} title={r.trigger}>{r.triggerText}</div>
      <div role="cell" className={s.chips}>
        {r.connectors.slice(0, 3).map((c) => <Badge key={c.name} appearance="tint" color="informative" size="small">{c.displayName}</Badge>)}
        {r.connectors.length > 3 && (
          <Tooltip content={r.connectors.slice(3).map((c) => c.displayName).join(', ')} relationship="description">
            <Badge appearance="outline" size="small">+{r.connectors.length - 3}</Badge>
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
        <CopyButton value={details} label="Copy link" icon={<LinkRegular />} />
      </div>
    </div>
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
