// One run: header, the failing action, and the action tree with inputs/outputs loaded on click.
import { useEffect, useMemo, useState } from 'react';
import {
  Button, Dropdown, MessageBar, Option, MessageBarBody, MessageBarTitle, Spinner, Text, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components';
import { ArrowClockwiseRegular, ArrowLeftRegular, ChevronDownRegular, ChevronRightRegular, OpenRegular } from '@fluentui/react-icons';
import { useQueryClient } from '@tanstack/react-query';
import { type ActionNode, type RunAction, buildActionTree, cacheKey, walk } from '@pab/shared';
import { refreshKey, useRepetitions, useRunDetail, useRunIo } from '../api.ts';
import { CopyButton } from '../components/CopyButton.tsx';
import { formatDate, portal } from '../util.ts';
import { IconLink, RunStatusBadge } from './FlowBits.tsx';

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, flexWrap: 'wrap', marginBottom: tokens.spacingVerticalM },
  spacer: { flex: 1 },
  muted: { color: tokens.colorNeutralForeground3 },
  tree: { display: 'flex', flexDirection: 'column' },
  node: {
    display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, padding: '4px 6px', borderRadius: tokens.borderRadiusMedium,
    cursor: 'pointer', ':hover': { background: tokens.colorNeutralBackground1Hover },
  },
  open: { background: tokens.colorNeutralBackground1Selected },
  notRun: { opacity: 0.55 },
  name: { flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  meta: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, whiteSpace: 'nowrap' },
  toggle: { width: '20px', display: 'inline-flex', justifyContent: 'center', flexShrink: 0 },
  branch: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200, padding: '2px 6px', fontStyle: 'italic' },
  detail: { margin: '4px 0 8px', padding: tokens.spacingVerticalS, borderLeft: `2px solid ${tokens.colorNeutralStroke1}` },
  error: { color: tokens.colorPaletteRedForeground1, fontSize: tokens.fontSizeBase200, whiteSpace: 'pre-wrap', wordBreak: 'break-word' },
  io: {
    fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200, maxHeight: '360px', overflow: 'auto', margin: '4px 0 0',
    padding: tokens.spacingVerticalS, background: tokens.colorNeutralBackground3, borderRadius: tokens.borderRadiusMedium, whiteSpace: 'pre',
  },
});

const INDENT = 18;
const ACTIVE = new Set(['Running', 'Waiting']);
const LOOPS = new Set(['Foreach', 'Until']);

export function duration(start?: string | null, end?: string | null): string {
  if (!start) return '';
  const ms = (end ? Date.parse(end) : Date.now()) - Date.parse(start);
  if (!Number.isFinite(ms) || ms < 0) return '';
  if (ms < 1000) return `${ms} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  const m = Math.floor(ms / 60_000);
  return m < 60 ? `${m} min ${Math.round((ms % 60_000) / 1000)} s` : `${Math.floor(m / 60)} h ${m % 60} min`;
}

const label = (name: string) => name.replace(/_/g, ' ');

export function RunView({ tenantId, envId, flowId, runId, definition, onBack }: {
  tenantId: string; envId: string; flowId: string; runId: string; definition: unknown; onBack: () => void;
}) {
  const s = useStyles();
  const qc = useQueryClient();
  const { data: cached, isLoading } = useRunDetail(tenantId, envId, flowId, runId);
  const detail = cached?.data;
  const tree = useMemo(() => (detail ? buildActionTree(definition, detail.actions) : null), [detail, definition]);
  const failed = useMemo(
    () => (tree ? [...walk(tree.nodes)].filter((n) => n.run?.status === 'Failed' && n.run.errorMessage).pop() : undefined),
    [tree],
  );
  const [opened, setOpened] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const key = cacheKey.run(tenantId, envId, flowId, runId);

  // A running run is re-read every minute while it's on screen
  const active = !!detail && ACTIVE.has(detail.run.status);
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => void refreshKey(qc, key), 60_000);
    return () => clearInterval(t);
  }, [active, qc, key]);

  const toggle = (name: string) => setCollapsed((c) => { const n = new Set(c); if (!n.delete(name)) n.add(name); return n; });

  // Actions inside a loop keep their data per iteration
  const renderNodes = (nodes: ActionNode[], depth: number, inLoop = false): React.ReactNode => nodes.map((n) => {
    const kidsInLoop = inLoop || LOOPS.has(n.type ?? '');
    const hasKids = n.children.length > 0 || n.branches.length > 0;
    const isOpen = opened === n.name;
    return (
      <div key={n.name}>
        <div
          className={mergeClasses(s.node, isOpen && s.open, !n.run && s.notRun)} style={{ paddingLeft: 6 + depth * INDENT }}
          onClick={() => setOpened(isOpen ? null : n.name)} role="treeitem" aria-expanded={hasKids ? !collapsed.has(n.name) : undefined}
        >
          <span className={s.toggle} onClick={(e) => { if (hasKids) { e.stopPropagation(); toggle(n.name); } }}>
            {hasKids && (collapsed.has(n.name) ? <ChevronRightRegular /> : <ChevronDownRegular />)}
          </span>
          <span className={s.name} title={n.name}>{label(n.name)}</span>
          {n.type && <span className={s.meta}>{n.type}</span>}
          {n.run?.repetitionCount ? <span className={s.meta}>×{n.run.repetitionCount}</span> : null}
          <span className={s.meta}>{duration(n.run?.startTime, n.run?.endTime)}</span>
          <RunStatusBadge status={n.run?.status ?? null} />
        </div>
        {isOpen && <ActionDetail tenantId={tenantId} envId={envId} flowId={flowId} runId={runId} action={n.run} depth={depth} inLoop={inLoop} />}
        {hasKids && !collapsed.has(n.name) && (
          <>
            {renderNodes(n.children, depth + 1, kidsInLoop)}
            {n.branches.map((b) => (
              <div key={b.label}>
                <div className={s.branch} style={{ paddingLeft: 6 + (depth + 1) * INDENT }}>{b.label}</div>
                {renderNodes(b.children, depth + 1, kidsInLoop)}
              </div>
            ))}
          </>
        )}
      </div>
    );
  });

  return (
    <div>
      <div className={s.head}>
        <Button appearance="subtle" icon={<ArrowLeftRegular />} onClick={onBack}>All runs</Button>
        {detail && <RunStatusBadge status={detail.run.status} />}
        {detail && (
          <Text className={s.muted}>
            {formatDate(detail.run.startTime)} · {duration(detail.run.startTime, detail.run.endTime)}
          </Text>
        )}
        <span className={s.spacer} />
        <Tooltip content="Refresh this run" relationship="label">
          <Button appearance="subtle" icon={<ArrowClockwiseRegular />} onClick={() => void refreshKey(qc, key)} />
        </Tooltip>
        <IconLink href={`${portal.flowRuns(envId, flowId)}/${runId}`} label="Open run in Power Automate" icon={<OpenRegular />} />
        <CopyButton value={runId} label="Copy run id" />
      </div>

      {isLoading || (!detail && !cached?.error) ? <Spinner label="Loading run" /> : null}
      {cached?.error && !detail && (
        <MessageBar intent="error"><MessageBarBody><MessageBarTitle>Couldn't load this run</MessageBarTitle>{cached.error}</MessageBarBody></MessageBar>
      )}

      {failed && (
        <MessageBar intent="error" style={{ marginBottom: tokens.spacingVerticalM }}>
          <MessageBarBody>
            <MessageBarTitle>{label(failed.name)} failed</MessageBarTitle>
            {failed.run!.errorMessage}
          </MessageBarBody>
        </MessageBar>
      )}

      {tree && (
        <div className={s.tree} role="tree" aria-label="Run actions">
          {tree.trigger && (
            <div>
              <div className={mergeClasses(s.node, opened === '__trigger' && s.open)} onClick={() => setOpened(opened === '__trigger' ? null : '__trigger')} role="treeitem">
                <span className={s.toggle} />
                <span className={s.name}>{label(tree.trigger.name)}</span>
                <span className={s.meta}>Trigger</span>
                <span className={s.meta}>{duration(tree.trigger.startTime, tree.trigger.endTime)}</span>
                <RunStatusBadge status={tree.trigger.status} />
              </div>
              {opened === '__trigger' && <ActionDetail tenantId={tenantId} envId={envId} flowId={flowId} runId={runId} action={tree.trigger} depth={0} />}
            </div>
          )}
          {renderNodes(tree.nodes, 0)}
        </div>
      )}
    </div>
  );
}

function ActionDetail({ tenantId, envId, flowId, runId, action, depth, inLoop = false }: {
  tenantId: string; envId: string; flowId: string; runId: string; action: RunAction | null; depth: number; inLoop?: boolean;
}) {
  const s = useStyles();
  const [kind, setKind] = useState<'inputs' | 'outputs' | null>(null);
  const reps = useRepetitions(tenantId, envId, flowId, runId, action?.name ?? '', inLoop && !!action);
  const [picked, setPicked] = useState<string | null>(null);
  // Default to the first failed iteration, else the first one
  const repetitions = reps.data ?? [];
  const rep = repetitions.find((r) => r.name === picked) ?? repetitions.find((r) => r.status === 'Failed') ?? repetitions[0];
  const io = useRunIo(tenantId, envId, flowId, runId, { name: action?.name ?? '', isTrigger: action?.isTrigger, repetition: rep?.name }, inLoop && !rep ? null : kind);
  if (!action) return <div className={s.detail} style={{ marginLeft: 26 + depth * INDENT }}><Text className={s.muted}>This action didn't run.</Text></div>;
  const has = rep ?? action;
  const repLabel = (r: { indexes: number[]; status: string }) => `Iteration ${r.indexes.map((i) => i + 1).join(' · ')} (${r.status})`;
  const text = io.data && (typeof io.data.content === 'string' ? io.data.content : JSON.stringify(io.data.content, null, 2));
  return (
    <div className={s.detail} style={{ marginLeft: 26 + depth * INDENT }}>
      {action.code && !['OK', 'NotSpecified'].includes(action.code) && <Text size={200} className={s.muted}>Code: {action.code} · </Text>}
      {action.startTime && <Text size={200} className={s.muted}>Started {formatDate(action.startTime)}</Text>}
      {action.errorMessage && <div className={s.error}>{action.errorMessage}</div>}
      {inLoop && reps.isLoading && <Spinner size="tiny" label="Loading iterations" />}
      {inLoop && reps.error && <div className={s.error}>{(reps.error as Error).message}</div>}
      {rep && (
        <div style={{ marginTop: 4 }}>
          <Dropdown
            size="small" aria-label="Iteration" value={repLabel(rep)} selectedOptions={[rep.name]}
            onOptionSelect={(_, d) => setPicked(d.optionValue ?? null)}
          >
            {repetitions.map((r) => <Option key={r.name} value={r.name} text={repLabel(r)}>{repLabel(r)}</Option>)}
          </Dropdown>
          <Text size={200} className={s.muted}> {repetitions.length} iterations</Text>
          {rep.errorMessage && <div className={s.error}>{rep.errorMessage}</div>}
        </div>
      )}
      <div style={{ display: 'flex', gap: 4, marginTop: 4, alignItems: 'center' }}>
        <Button size="small" appearance={kind === 'inputs' ? 'primary' : 'secondary'} disabled={!has.hasInputs} onClick={() => setKind(kind === 'inputs' ? null : 'inputs')}>Inputs</Button>
        <Button size="small" appearance={kind === 'outputs' ? 'primary' : 'secondary'} disabled={!has.hasOutputs} onClick={() => setKind(kind === 'outputs' ? null : 'outputs')}>Outputs</Button>
        {text && <CopyButton value={text} label={`Copy ${kind}`} />}
      </div>
      {kind && io.isLoading && <Spinner size="tiny" label={`Loading ${kind}`} />}
      {kind && io.error && <div className={s.error}>{(io.error as Error).message}</div>}
      {kind && text !== undefined && (
        <>
          {io.data!.truncated && <Text size={200} className={s.muted}>Showing the first 512 KB of {Math.round(io.data!.size / 1024)} KB.</Text>}
          <pre className={s.io}>{text}</pre>
        </>
      )}
    </div>
  );
}
