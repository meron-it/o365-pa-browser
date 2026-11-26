// Small pieces shared by the flow list rows and the detail panel.
import {
  Badge, Button, Menu, MenuItemLink, MenuList, MenuPopover, MenuTrigger, Spinner, Tooltip, makeStyles, tokens,
} from '@fluentui/react-components';
import { BoxRegular, HeartPulseRegular, PinRegular } from '@fluentui/react-icons';
import { type Deprecation, IDLE_DAYS, type Metadata, RUN_HISTORY_DAYS, type RunStatus, type SolutionRef, cacheKey } from '@pab/shared';
import { recheckHealth } from '../api.ts';
import { useRefreshState } from '../events.ts';
import { formatDate, portal, timeAgo } from '../util.ts';
import { ColorDot } from './ProjectChip.tsx';
import { type ProjectPick, ProjectMenuList } from './ProjectMenu.tsx';
import type { FlowRow, RowHealth } from './useFlowList.ts';

const useStyles = makeStyles({
  muted: { color: tokens.colorNeutralForeground3 },
  health: { display: 'inline-flex', alignItems: 'center', gap: tokens.spacingHorizontalXS },
  healthBtn: {
    background: 'none', border: 'none', padding: 0, cursor: 'pointer', borderRadius: tokens.borderRadiusMedium, display: 'inline-flex',
    ':disabled': { cursor: 'default' }, ':focus-visible': { outline: `2px solid ${tokens.colorStrokeFocus2}` },
  },
  projectBtn: { minWidth: 0, maxWidth: '100%', justifyContent: 'flex-start', fontWeight: tokens.fontWeightRegular, paddingLeft: '4px' },
  projectName: { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  slot: { width: '32px', flexShrink: 0 },
  solBadge: { maxWidth: '100%', minWidth: 0, '& > span:last-child': { overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } },
});

export const STATE_LABEL: Record<string, string> = { Started: 'On', Stopped: 'Off', Suspended: 'Suspended' };

export function StateBadge({ r }: { r: Pick<FlowRow, 'state' | 'suspensionReason'> }) {
  const label = STATE_LABEL[r.state] ?? r.state;
  const color = r.state === 'Started' ? 'success' : r.state === 'Suspended' ? 'danger' : 'subtle';
  const badge = <Badge appearance={r.state === 'Stopped' ? 'outline' : 'filled'} color={color}>{label}</Badge>;
  return r.suspensionReason ? <Tooltip content={r.suspensionReason} relationship="description">{badge}</Tooltip> : badge;
}

export const HEALTH_LABEL: Record<RowHealth, string> = {
  failing: 'Failing', suspended: 'Suspended', warning: 'Warning', idle: 'Idle 90d+', unknown: 'Unknown', unchecked: 'Not checked', 'no-runs': 'No runs', ok: 'OK',
};

function healthTip(r: Pick<FlowRow, 'rowHealth' | 'health' | 'suspensionReason'>) {
  const h = r.health;
  switch (r.rowHealth) {
    case 'suspended': return `Suspended${r.suspensionReason ? `: ${r.suspensionReason}` : ''}`;
    case 'unchecked': return 'Not checked yet';
    case 'no-runs': return `No runs in the last ${RUN_HISTORY_DAYS} days (all the run history Power Automate keeps)${h?.lastKnownRunAt ? ` · last run seen ${timeAgo(h.lastKnownRunAt)}` : ''}${h ? ` · checked ${timeAgo(h.checkedAt)}` : ''}`;
    case 'idle': return `No run for ${IDLE_DAYS}+ days: last run seen ${h?.lastKnownRunAt ? `${formatDate(h.lastKnownRunAt)} (${timeAgo(h.lastKnownRunAt)})` : 'long ago'}. Its connections may need signing in again before it works${h ? ` · checked ${timeAgo(h.checkedAt)}` : ''}`;
    case 'unknown': return `Couldn't read runs${h?.error ? `: ${h.error}` : ''}`;
    default:
      return h ? `${h.failed} of the last ${h.total} runs failed${h.lastRunAt ? ` · last run ${timeAgo(h.lastRunAt)} (${h.lastStatus})` : ''} · checked ${timeAgo(h.checkedAt)}` : HEALTH_LABEL[r.rowHealth];
  }
}

/** Whether a health recheck of this flow is running, and a callback that starts one */
function useRecheck(tenantId: string, envId: string, flowId: string) {
  const checking = useRefreshState().rechecks.includes(cacheKey.runs(tenantId, envId, flowId));
  return { checking, recheck: () => void recheckHealth(tenantId, envId, flowId).catch(() => {}) };
}

/** Health of a flow. With tenantId, clicking it re-reads the flow's latest runs. */
export function HealthBadge({ r, tenantId }: { r: Pick<FlowRow, 'id' | 'envId' | 'rowHealth' | 'health' | 'suspensionReason'>; tenantId?: string }) {
  const s = useStyles();
  const { checking, recheck } = useRecheck(tenantId ?? '', r.envId, r.id);
  const h = r.health;
  const color = ({ failing: 'danger', suspended: 'danger', warning: 'warning', idle: 'warning', ok: 'success' } as const)[r.rowHealth as 'ok'] ?? 'subtle';
  const label = r.rowHealth === 'warning' && h ? `${h.failed}/${h.total} failed` : HEALTH_LABEL[r.rowHealth];
  const badge = <Badge appearance={r.rowHealth === 'unchecked' || r.rowHealth === 'no-runs' ? 'outline' : 'tint'} color={color}>{label}</Badge>;
  if (!tenantId) return <Tooltip content={healthTip(r)} relationship="description">{badge}</Tooltip>;
  return (
    <span className={s.health}>
      <Tooltip content={checking ? 'Checking the latest runs…' : `${healthTip(r)} · Click to ${r.rowHealth === 'unchecked' ? 'check' : 'recheck'}`} relationship="description">
        <button
          type="button" className={s.healthBtn} disabled={checking} aria-label={`Health: ${label}. Recheck`}
          onClick={recheck}
        >
          {badge}
        </button>
      </Tooltip>
      {checking && <Spinner size="extra-tiny" aria-label="Checking" />}
    </span>
  );
}

/** Re-reads one flow's latest runs, so its health is current. Spins until the new runs land. */
export function RecheckHealthButton({ tenantId, envId, flowId }: { tenantId: string; envId: string; flowId: string }) {
  const { checking, recheck } = useRecheck(tenantId, envId, flowId);
  return (
    <Tooltip content={checking ? 'Checking the latest runs…' : 'Recheck health (reads the latest runs)'} relationship="label">
      <Button
        appearance="subtle" disabled={checking} icon={checking ? <Spinner size="extra-tiny" /> : <HeartPulseRegular />}
        onClick={recheck}
      />
    </Tooltip>
  );
}

export function RunStatusBadge({ status }: { status: RunStatus | null }) {
  if (!status) return <Badge appearance="outline" color="subtle">Not run</Badge>;
  const color = status === 'Succeeded' ? 'success' : status === 'Failed' || status === 'TimedOut' ? 'danger' : status === 'Running' || status === 'Waiting' ? 'brand' : 'subtle';
  return <Badge appearance={status === 'Skipped' ? 'outline' : 'tint'} color={color}>{status}</Badge>;
}

export function DeprecatedBadge({ d }: { d: Deprecation }) {
  return (
    <Tooltip content={`Deprecated ${formatDate(d.at)}${d.note ? `: ${d.note}` : ''}`} relationship="description">
      <Badge appearance="filled" color="warning" size="small">deprecated</Badge>
    </Tooltip>
  );
}

export function IconLink({ href, label, icon }: { href: string; label: string; icon: React.ReactElement }) {
  return (
    <Tooltip content={label} relationship="label">
      <Button appearance="subtle" icon={icon} as="a" href={href} target="_blank" rel="noreferrer" />
    </Tooltip>
  );
}

export function SolutionBadge({ sol }: { sol: SolutionRef }) {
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
export function SolutionLink({ r, as }: { r: Pick<FlowRow, 'envId' | 'solutions'>; as: string }) {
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

export interface ProjectActions {
  meta: Metadata;
  onPick: (flowIds: string[], p: ProjectPick) => void;
  onNewProject: (flowIds: string[]) => void;
}

export function ProjectCell({ r, meta, onPick, onNewProject }: ProjectActions & { r: FlowRow }) {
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
