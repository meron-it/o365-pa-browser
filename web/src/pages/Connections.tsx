// Connection browser: every connection in the tenant's environments, with what tells same-connector
// connections apart (account, creator, parameters), status, and which flows use them.
// /t/:tenantId/connections/:envId?/:connectionName? highlights one connection (linked from a flow).
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Badge, Button, Dropdown, Input, Link as FluentLink, Option, Popover, PopoverSurface, PopoverTrigger, Spinner, Table, TableBody,
  TableCell, TableHeader, TableHeaderCell, TableRow, Text, Title3, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components';
import { OpenRegular, PlugConnectedRegular, SearchRegular } from '@fluentui/react-icons';
import { useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router-dom';
import type { Connection } from '@pab/shared';
import { scanConnectionUsage, useConnectionUsage, useConnections, useFlows } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { formatDate, plural, portal, timeAgo } from '../util.ts';

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalM, marginBottom: tokens.spacingVerticalM, flexWrap: 'wrap' },
  filters: { display: 'flex', gap: tokens.spacingHorizontalS, marginBottom: tokens.spacingVerticalM, flexWrap: 'wrap' },
  muted: { color: tokens.colorNeutralForeground3 },
  scroll: { overflowX: 'auto' },
  nowrap: { whiteSpace: 'nowrap' },
  small: { fontSize: tokens.fontSizeBase200, color: tokens.colorNeutralForeground3, overflowWrap: 'anywhere' },
  connector: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS },
  icon: { width: '20px', height: '20px', borderRadius: tokens.borderRadiusSmall, flexShrink: 0 },
  actions: { display: 'flex', gap: '2px', justifyContent: 'flex-end' },
  highlight: { backgroundColor: tokens.colorBrandBackground2, ':hover': { backgroundColor: tokens.colorBrandBackground2Hover } },
  usedBy: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalXS, maxWidth: '360px', maxHeight: '320px', overflowY: 'auto' },
});

const STATUS = ['Connected', 'Error', 'Unknown'] as const;

export function ConnectionsPage() {
  const s = useStyles();
  const qc = useQueryClient();
  const { tenantId = '', envId: focusEnv, connectionName: focus } = useParams();
  const { envs, envsLoading, flows } = useFlows(tenantId);
  const { connections, loading, errors } = useConnections(tenantId, envs);
  const usage = useConnectionUsage(tenantId, envs);
  const [q, setQ] = useState('');
  const [env, setEnv] = useState('');
  const [connector, setConnector] = useState('');
  const [status, setStatus] = useState('');
  const [note, setNote] = useState<string | null>(null);

  const envName = useMemo(() => new Map(envs.map((e) => [e.id, e.name])), [envs]);
  const flowName = useMemo(() => new Map(flows.map((f) => [f.id, f.name])), [flows]);
  const connectors = useMemo(() => [...new Set(connections.map((c) => c.connector))].sort(), [connections]);

  const visible = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    return connections.filter((c) => {
      if (env && c.envId !== env) return false;
      if (connector && c.connector !== connector) return false;
      if (status && c.status !== status) return false;
      if (words.length === 0) return true;
      const text = [
        c.connector, c.displayName, c.name, c.createdBy?.name, c.createdBy?.email, ...c.details,
        ...(usage.byConnection.get(c.name) ?? []).map((id) => flowName.get(id)),
      ].join(' ').toLowerCase();
      return words.every((w) => text.includes(w));
    });
  }, [connections, q, env, connector, status, usage.byConnection, flowName]);

  const focusRef = useRef<HTMLTableRowElement>(null);
  const focused = connections.some((c) => c.name === focus);
  useEffect(() => { if (focused) focusRef.current?.scrollIntoView({ block: 'center' }); }, [focused]);

  const findUsage = async () => {
    const started = await scanConnectionUsage(qc, tenantId, env ? [env] : envs.map((e) => e.id)).catch(() => -1);
    if (started > 0) return;
    setNote(started === 0 ? 'All flows read recently' : "Couldn't start");
    setTimeout(() => setNote(null), 4000);
  };

  const multiEnv = envs.length > 1;
  return (
    <>
      <div className={s.head}>
        <Title3>Connections</Title3>
        <Text className={s.muted}>{visible.length === connections.length ? connections.length : `${visible.length} of ${connections.length}`}</Text>
        {envsLoading && <Spinner size="extra-tiny" label="Loading environments" labelPosition="after" />}
        {loading > 0 && <Spinner size="extra-tiny" label={`Loading ${plural(loading, 'environment')}`} labelPosition="after" />}
        {usage.pending > 0 ? (
          <Spinner size="extra-tiny" label={`Finding usage ${usage.scanTotal - usage.pending}/${usage.scanTotal}`} labelPosition="after" />
        ) : (
          <Tooltip
            content={`Which flows use a connection comes from each flow's details. Known for ${usage.known} of ${usage.flows} flows (those opened or scanned). This reads the rest, one flow at a time.`}
            relationship="description"
          >
            <Button size="small" appearance="subtle" icon={<SearchRegular />} onClick={() => void findUsage()}>
              {note ?? (usage.known < usage.flows ? `Find usage (${usage.flows - usage.known} flows unread)` : 'Find usage')}
            </Button>
          </Tooltip>
        )}
      </div>
      {errors.map((e) => <Text key={e} block className={s.muted}>Couldn't load connections for {e}</Text>)}
      <div className={s.filters}>
        <Input
          contentBefore={<SearchRegular />} placeholder="Search account, connector, creator, flow…" value={q}
          onChange={(_, d) => setQ(d.value)} style={{ minWidth: 300 }}
        />
        {multiEnv && (
          <Dropdown
            value={env ? `Environment: ${envName.get(env)}` : 'All environments'} selectedOptions={[env]}
            onOptionSelect={(_, d) => setEnv(d.optionValue ?? '')}
          >
            <Option value="">All environments</Option>
            {envs.map((e) => <Option key={e.id} value={e.id}>{e.name}</Option>)}
          </Dropdown>
        )}
        <Dropdown
          value={connector ? `Connector: ${connector}` : 'All connectors'} selectedOptions={[connector]}
          onOptionSelect={(_, d) => setConnector(d.optionValue ?? '')}
        >
          <Option value="">All connectors</Option>
          {connectors.map((c) => <Option key={c} value={c}>{c}</Option>)}
        </Dropdown>
        <Dropdown value={status ? `Status: ${status}` : 'Any status'} selectedOptions={[status]} onOptionSelect={(_, d) => setStatus(d.optionValue ?? '')}>
          <Option value="">Any status</Option>
          {STATUS.map((x) => <Option key={x} value={x}>{x}</Option>)}
        </Dropdown>
      </div>
      <div className={s.scroll}>
      <Table aria-label="Connections" size="small" style={{ tableLayout: 'auto', minWidth: 760 }}>
        <TableHeader>
          <TableRow>
            <TableHeaderCell>Connector</TableHeaderCell>
            <TableHeaderCell>Connection</TableHeaderCell>
            <TableHeaderCell>Created by</TableHeaderCell>
            {multiEnv && <TableHeaderCell>Environment</TableHeaderCell>}
            <TableHeaderCell>Status</TableHeaderCell>
            <TableHeaderCell>Used by</TableHeaderCell>
            <TableHeaderCell />
          </TableRow>
        </TableHeader>
        <TableBody>
          {visible.map((c) => {
            const isFocus = c.name === focus && (!focusEnv || c.envId === focusEnv);
            return (
              <TableRow key={`${c.envId}/${c.name}`} ref={isFocus ? focusRef : undefined} className={mergeClasses(isFocus && s.highlight)}>
                <TableCell className={s.nowrap}>
                  <span className={s.connector}>
                    {c.iconUri ? <img className={s.icon} src={c.iconUri} alt="" /> : <PlugConnectedRegular className={s.icon} />}
                    {c.connector}
                  </span>
                </TableCell>
                <TableCell>
                  <Text weight="semibold">{c.displayName}</Text>
                  {c.details.length > 0 && <div className={s.small}>{c.details.join(' · ')}</div>}
                  <div className={s.small}>{c.name}</div>
                </TableCell>
                <TableCell>
                  {c.createdBy?.name ?? c.createdBy?.email ?? <span className={s.muted}>{c.createdBy?.id ? 'Unknown user' : '—'}</span>}
                  {c.createdBy?.name && c.createdBy.email && <div className={s.small}>{c.createdBy.email}</div>}
                  {c.createdTime && (
                    <Tooltip content={`Created ${formatDate(c.createdTime)}${c.lastModifiedTime ? ` · modified ${formatDate(c.lastModifiedTime)}` : ''}`} relationship="description">
                      <div className={s.small}>{timeAgo(c.createdTime)}</div>
                    </Tooltip>
                  )}
                </TableCell>
                {multiEnv && <TableCell>{envName.get(c.envId) ?? c.envId}</TableCell>}
                <TableCell><ConnectionStatus c={c} /></TableCell>
                <TableCell>
                  <UsedBy
                    tenantId={tenantId} c={c} ids={usage.byConnection.get(c.name) ?? []} flowName={flowName}
                    complete={usage.known >= usage.flows}
                  />
                </TableCell>
                <TableCell>
                  <div className={s.actions}>
                    <CopyButton value={c.name} label="Copy connection id" />
                    <Tooltip content="Open in Power Apps (details, edit, switch account, share)" relationship="label">
                      <Button appearance="subtle" icon={<OpenRegular />} as="a" href={portal.connection(c.envId, c.apiName, c.name)} target="_blank" rel="noreferrer" />
                    </Tooltip>
                  </div>
                </TableCell>
              </TableRow>
            );
          })}
        </TableBody>
      </Table>
      </div>
      {!envsLoading && loading === 0 && visible.length === 0 && (
        <Text block className={s.muted} style={{ marginTop: 12 }}>{connections.length ? 'No connections match.' : 'No connections you can see.'}</Text>
      )}
    </>
  );
}

export function ConnectionStatus({ c }: { c: Pick<Connection, 'status' | 'statusMessage'> }) {
  const badge = (
    <Badge appearance="tint" color={c.status === 'Connected' ? 'success' : c.status === 'Error' ? 'danger' : 'subtle'}>{c.status}</Badge>
  );
  return c.statusMessage ? <Tooltip content={c.statusMessage} relationship="description">{badge}</Tooltip> : badge;
}

function UsedBy({ tenantId, c, ids, flowName, complete }: {
  tenantId: string; c: Connection; ids: string[]; flowName: Map<string, string>; complete: boolean;
}) {
  const s = useStyles();
  if (ids.length === 0) {
    return complete
      ? <Text className={s.muted}>None</Text>
      : <Tooltip content="No flow read so far uses it. Find usage reads the others." relationship="description"><Text className={s.muted}>—</Text></Tooltip>;
  }
  return (
    <Popover withArrow>
      <PopoverTrigger disableButtonEnhancement>
        <Button size="small" appearance="transparent">{plural(ids.length, 'flow')}{complete ? '' : '+'}</Button>
      </PopoverTrigger>
      <PopoverSurface>
        <div className={s.usedBy}>
          {ids.map((id) => (
            <FluentLink key={id} as="span">
              <Link to={`/t/${tenantId}/flows/${c.envId}/${id}`}>{flowName.get(id) ?? id}</Link>
            </FluentLink>
          ))}
          {!complete && <Text size={200} className={s.muted}>Flows not read yet aren't listed.</Text>}
        </div>
      </PopoverSurface>
    </Popover>
  );
}
