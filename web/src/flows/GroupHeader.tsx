// Header row of a group in the "By solution" / "By site" views: name, flow count, health roll-up and
// what the group is about (solution kind and link, or the site's link, lists and how it was found).
import { Badge, Button, Checkbox, Link as FluentLink, Text, Tooltip, makeStyles, tokens } from '@fluentui/react-components';
import { BoxRegular, ChevronDownRegular, ChevronRightRegular, GlobeRegular, OpenRegular } from '@fluentui/react-icons';
import { plural, portal } from '../util.ts';
import { type FlowGroup, shownVia } from './groups.ts';

const useStyles = makeStyles({
  head: {
    display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, flexWrap: 'wrap',
    padding: `${tokens.spacingVerticalS} ${tokens.spacingHorizontalS}`, marginTop: tokens.spacingVerticalS,
    background: tokens.colorNeutralBackground2, borderBottom: `1px solid ${tokens.colorNeutralStroke2}`,
    borderRadius: `${tokens.borderRadiusMedium} ${tokens.borderRadiusMedium} 0 0`,
  },
  label: { fontWeight: tokens.fontWeightSemibold },
  muted: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  icon: { color: tokens.colorBrandForeground1, flexShrink: 0 },
});

const NOTE: Partial<Record<FlowGroup['kind'], string>> = {
  dynamic: "The site is set at run time (an expression, trigger output or unresolved environment variable), so it can't be read from the definition.",
  unread: "Sites come from each flow's details, which haven't been read for these flows yet. \"Read flow details\" reads them.",
  'no-sharepoint': "These flows don't call SharePoint.",
};

export function GroupHeader({ g, open, onToggle, selected, onSelect, multiEnv }: {
  g: FlowGroup; open: boolean; onToggle: () => void;
  /** How many of the group's flows are selected */
  selected: number; onSelect: (on: boolean) => void;
  multiEnv: boolean;
}) {
  const s = useStyles();
  const failing = g.rows.filter((r) => r.rowHealth === 'failing' || r.rowHealth === 'suspended').length;
  const warning = g.rows.filter((r) => r.rowHealth === 'warning').length;
  const idle = g.rows.filter((r) => r.rowHealth === 'idle').length;
  const first = g.rows[0];
  const note = NOTE[g.kind];
  return (
    <div className={s.head} role="row" aria-expanded={open}>
      <Checkbox
        aria-label={`Select the flows in ${g.label}`}
        checked={selected === 0 ? false : selected === g.rows.length ? true : 'mixed'}
        onChange={() => onSelect(selected < g.rows.length)}
      />
      <Button
        appearance="transparent" size="small" icon={open ? <ChevronDownRegular /> : <ChevronRightRegular />}
        aria-label={open ? 'Collapse' : 'Expand'} onClick={onToggle}
      />
      {g.kind === 'solution' && <BoxRegular className={s.icon} />}
      {g.kind === 'site' && <GlobeRegular className={s.icon} />}
      {note
        ? <Tooltip content={note} relationship="description"><Text className={s.label}>{g.label}</Text></Tooltip>
        : <Text className={s.label} title={g.site}>{g.label}</Text>}
      <Text className={s.muted}>{plural(g.rows.length, 'flow')}</Text>
      {failing > 0 && <Badge appearance="tint" color="danger" size="small">{failing} failing</Badge>}
      {warning > 0 && <Badge appearance="tint" color="warning" size="small">{warning} warning</Badge>}
      {idle > 0 && <Badge appearance="tint" color="warning" size="small">{idle} idle 90d+</Badge>}

      {g.solution && (
        <>
          <Badge appearance="outline" size="small">{g.solution.isManaged ? 'managed' : 'unmanaged'}</Badge>
          {multiEnv && first && <Text className={s.muted}>{first.envName}</Text>}
          {first && (
            <Tooltip content="Open the solution in Power Apps" relationship="label">
              <Button appearance="subtle" size="small" icon={<OpenRegular />} as="a" href={portal.solution(first.envId, g.solution.id)} target="_blank" rel="noreferrer" />
            </Tooltip>
          )}
        </>
      )}

      {g.site && (
        <>
          {shownVia(g.via ?? []).map((v) => <Badge key={v} appearance="outline" size="small">via {v}</Badge>)}
          {g.lists && g.lists.length > 0 && <Text className={s.muted}>Lists: {g.lists.join(', ')}</Text>}
          <FluentLink href={g.site} target="_blank" rel="noreferrer" className={s.muted}>
            Open site <OpenRegular />
          </FluentLink>
        </>
      )}
    </div>
  );
}
