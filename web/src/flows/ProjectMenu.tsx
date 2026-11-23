import { MenuDivider, MenuItem, MenuList } from '@fluentui/react-components';
import { AddRegular, ArrowResetRegular, DismissRegular } from '@fluentui/react-icons';
import type { Project } from '@pab/shared';
import { ColorDot } from './ProjectChip.tsx';

/** null = remove from projects (rules stop applying), 'auto' = back to naming rules */
export type ProjectPick = string | null | 'auto';

/** Menu items to move flows to a project. Used by the project cell and the selection bar. */
export function ProjectMenuList({ projects, currentId, showAuto, onPick, onNew }: {
  projects: Project[];
  currentId?: string | null;
  /** Offer "back to naming rules" (only useful when a manual assignment exists) */
  showAuto: boolean;
  onPick: (p: ProjectPick) => void;
  onNew: () => void;
}) {
  return (
    <MenuList>
      {projects.map((p) => (
        <MenuItem key={p.id} icon={<ColorDot color={p.color} />} disabled={p.id === currentId} onClick={() => onPick(p.id)}>
          {p.name}
        </MenuItem>
      ))}
      <MenuItem icon={<AddRegular />} onClick={onNew}>New project…</MenuItem>
      <MenuDivider />
      <MenuItem icon={<DismissRegular />} onClick={() => onPick(null)}>Remove from project</MenuItem>
      {showAuto && <MenuItem icon={<ArrowResetRegular />} onClick={() => onPick('auto')}>Use naming rules</MenuItem>}
    </MenuList>
  );
}
