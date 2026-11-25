// Small pieces shared by the flow list rows and the detail panel.
import {
  Badge, Button, Menu, MenuItemLink, MenuList, MenuPopover, MenuTrigger, Tooltip, makeStyles, tokens,
} from '@fluentui/react-components';
import { BoxRegular, PinRegular } from '@fluentui/react-icons';
import type { Deprecation, Metadata, RunStatus, SolutionRef } from '@pab/shared';
import { formatDate, portal, timeAgo } from '../util.ts';
import { ColorDot } from './ProjectChip.tsx';
import { type ProjectPick, ProjectMenuList } from './ProjectMenu.tsx';
import type { FlowRow, RowHealth } from './useFlowList.ts';

const useStyles = makeStyles({
  muted: { color: tokens.colorNeutralForeground3 },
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
  failing: 'Failing', suspended: 'Suspended', warning: 'Warning', unknown: 'Unknown', unchecked: 'Not checked', 'no-runs': 'No runs', ok: 'OK',
};

export function HealthBadge({ r }: { r: Pick<FlowRow, 'rowHealth' | 'health' | 'suspensionReason'> }) {
  const h = r.health;
  const color = ({ failing: 'danger', suspended: 'danger', warning: 'warning', ok: 'success' } as const)[r.rowHealth as 'ok'] ?? 'subtle';
  const label = r.rowHealth === 'warning' && h ? `${h.failed}/${h.total} failed` : HEALTH_LABEL[r.rowHealth];
  const tip = r.rowHealth === 'suspended'
    ? `Suspended${r.suspensionReason ? `: ${r.suspensionReason}` : ''}`
    : r.rowHealth === 'unchecked'
      ? 'Waiting for the background check'
      : r.rowHealth === 'no-runs'
        ? `No runs in the history${h ? ` · checked ${timeAgo(h.checkedAt)}` : ''}`
      : r.rowHealth === 'unknown'
        ? `Couldn't read runs${h?.error ? `: ${h.error}` : ''}`
        : h && `${h.failed} of the last ${h.total} runs failed${h.lastRunAt ? ` · last run ${timeAgo(h.lastRunAt)} (${h.lastStatus})` : ''} · checked ${timeAgo(h.checkedAt)}`;
  return (
    <Tooltip content={tip || HEALTH_LABEL[r.rowHealth]} relationship="description">
      <Badge appearance={r.rowHealth === 'unchecked' || r.rowHealth === 'no-runs' ? 'outline' : 'tint'} color={color}>{label}</Badge>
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
