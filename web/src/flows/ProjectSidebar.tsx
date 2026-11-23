import { useRef, useState } from 'react';
import {
  Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Menu, MenuItem, MenuList, MenuPopover,
  MenuTrigger, Text, Tooltip, makeStyles, mergeClasses, tokens,
} from '@fluentui/react-components';
import {
  AddRegular, ArrowDownloadRegular, ArrowUploadRegular, DeleteRegular, EditRegular, MoreHorizontalRegular,
} from '@fluentui/react-icons';
import type { FlowSummary, Metadata, Project } from '@pab/shared';
import { useMetadataMutations } from '../api.ts';
import { HEADER_HEIGHT } from '../components/Header.tsx';
import { NO_PROJECT } from './filters.ts';
import { ColorDot } from './ProjectChip.tsx';
import { ProjectDialog } from './ProjectDialog.tsx';

const useStyles = makeStyles({
  side: { display: 'flex', flexDirection: 'column', gap: '2px', position: 'sticky', top: `calc(${HEADER_HEIGHT} + 12px)`, alignSelf: 'start' },
  heading: { display: 'flex', alignItems: 'center', justifyContent: 'space-between', margin: `${tokens.spacingVerticalS} 0` },
  item: {
    display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalS, padding: `4px ${tokens.spacingHorizontalS}`,
    borderRadius: tokens.borderRadiusMedium, cursor: 'pointer', minHeight: '32px', border: 'none', background: 'none',
    font: 'inherit', color: 'inherit', textAlign: 'left', width: '100%',
    ':hover': { background: tokens.colorNeutralBackground1Hover },
  },
  active: { background: tokens.colorNeutralBackground1Selected, fontWeight: tokens.fontWeightSemibold },
  label: { flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  count: { color: tokens.colorNeutralForeground3, fontSize: tokens.fontSizeBase200 },
  more: { opacity: 0.4, ':hover': { opacity: 1 }, ':focus-visible': { opacity: 1 } },
  row: { display: 'flex', alignItems: 'center' },
  footer: { display: 'flex', gap: '2px', marginTop: tokens.spacingVerticalM, borderTop: `1px solid ${tokens.colorNeutralStroke2}`, paddingTop: tokens.spacingVerticalS },
  muted: { color: tokens.colorNeutralForeground3 },
});

export function ProjectSidebar({ tenantId, meta, flows, counts, total, selected, onSelect }: {
  tenantId: string;
  meta: Metadata;
  flows: FlowSummary[];
  /** Flow count per project id (NO_PROJECT for unassigned) */
  counts: Map<string, number>;
  total: number;
  selected: string;
  onSelect: (project: string) => void;
}) {
  const s = useStyles();
  const m = useMetadataMutations(tenantId);
  const [editing, setEditing] = useState<Project | 'new' | null>(null);
  const [deleting, setDeleting] = useState<Project | null>(null);
  const [importing, setImporting] = useState<{ data: unknown; name: string } | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const item = (value: string, label: React.ReactNode, count: number | undefined, icon?: React.ReactNode) => (
    <button type="button" className={mergeClasses(s.item, selected === value && s.active)} onClick={() => onSelect(value)} aria-pressed={selected === value}>
      {icon}
      <span className={s.label}>{label}</span>
      <span className={s.count}>{count ?? 0}</span>
    </button>
  );

  async function readFile(file: File) {
    setImportError(null);
    try {
      setImporting({ data: JSON.parse(await file.text()), name: file.name });
    } catch {
      setImportError(`${file.name} isn't a JSON file.`);
    }
  }

  return (
    <nav className={s.side} aria-label="Projects">
      {item('', 'All flows', total)}
      {item(NO_PROJECT, <i>Unassigned</i>, counts.get(NO_PROJECT))}
      <div className={s.heading}>
        <Text size={200} weight="semibold" className={s.muted}>PROJECTS</Text>
        <Tooltip content="New project" relationship="label">
          <Button size="small" appearance="subtle" icon={<AddRegular />} onClick={() => setEditing('new')} />
        </Tooltip>
      </div>
      {meta.projects.length === 0 && (
        <Text size={200} className={s.muted}>
          Group flows by creating a project. Naming rules can fill it automatically.
        </Text>
      )}
      {meta.projects.map((p) => (
        <div key={p.id} className={s.row}>
          {item(p.id, p.name, counts.get(p.id), <ColorDot color={p.color} />)}
          <Menu>
            <MenuTrigger disableButtonEnhancement>
              <Button size="small" appearance="subtle" className={s.more} icon={<MoreHorizontalRegular />} aria-label={`${p.name} options`} />
            </MenuTrigger>
            <MenuPopover>
              <MenuList>
                <MenuItem icon={<EditRegular />} onClick={() => setEditing(p)}>Edit and naming rules</MenuItem>
                <MenuItem icon={<DeleteRegular />} onClick={() => setDeleting(p)}>Delete</MenuItem>
              </MenuList>
            </MenuPopover>
          </Menu>
        </div>
      ))}

      <div className={s.footer}>
        <Tooltip content="Export projects and rules (JSON backup)" relationship="label">
          <Button size="small" appearance="subtle" icon={<ArrowDownloadRegular />} as="a" href={`/api/tenants/${tenantId}/metadata/export`} download />
        </Tooltip>
        <Tooltip content="Import a backup (replaces all projects of this tenant)" relationship="label">
          <Button size="small" appearance="subtle" icon={<ArrowUploadRegular />} onClick={() => fileRef.current?.click()} />
        </Tooltip>
        <input
          ref={fileRef} type="file" accept="application/json,.json" hidden
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void readFile(f); }}
        />
      </div>
      {importError && <Text size={200} style={{ color: tokens.colorPaletteRedForeground1 }}>{importError}</Text>}

      {editing && (
        <ProjectDialog
          tenantId={tenantId} meta={meta} flows={flows} project={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(null)} onSaved={(p) => editing === 'new' && onSelect(p.id)}
        />
      )}

      {deleting && (
        <Confirm
          title={`Delete ${deleting.name}?`}
          action="Delete"
          onCancel={() => setDeleting(null)}
          onConfirm={async () => {
            await m.deleteProject(deleting.id);
            if (selected === deleting.id) onSelect('');
            setDeleting(null);
          }}
        >
          Its {counts.get(deleting.id) ?? 0} flows go back to Unassigned, and its naming rules are removed. Nothing changes in Power Automate.
        </Confirm>
      )}

      {importing && (
        <Confirm
          title="Import projects?"
          action="Import"
          onCancel={() => setImporting(null)}
          onConfirm={async () => {
            try {
              await m.importBackup(importing.data);
              setImporting(null);
            } catch (e) {
              setImportError(`Import failed: ${(e as Error).message}`);
              setImporting(null);
            }
          }}
        >
          This replaces all {meta.projects.length} projects, their rules and manual assignments for this tenant with the contents of {importing.name}.
        </Confirm>
      )}
    </nav>
  );
}

function Confirm({ title, action, children, onCancel, onConfirm }: {
  title: string; action: string; children: React.ReactNode; onCancel: () => void; onConfirm: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onCancel()}>
      <DialogSurface style={{ maxWidth: 440 }}>
        <DialogBody>
          <DialogTitle>{title}</DialogTitle>
          <DialogContent>{children}</DialogContent>
          <DialogActions>
            <Button onClick={onCancel}>Cancel</Button>
            <Button appearance="primary" disabled={busy} onClick={async () => { setBusy(true); try { await onConfirm(); } finally { setBusy(false); } }}>{action}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
