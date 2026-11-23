import { useMemo, useState } from 'react';
import {
  Badge, Button, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface, DialogTitle, Field, Input, Text, Textarea,
  Tooltip, makeStyles, tokens,
} from '@fluentui/react-components';
import { AddRegular, DeleteRegular } from '@fluentui/react-icons';
import { type FlowSummary, type Metadata, type NamingRule, type Project, compileRules, isValidPattern, resolveProject } from '@pab/shared';
import { useMetadataMutations } from '../api.ts';
import { PROJECT_COLORS, nextColor } from './ProjectChip.tsx';

const useStyles = makeStyles({
  form: { display: 'flex', flexDirection: 'column', gap: tokens.spacingVerticalM },
  swatches: { display: 'flex', gap: tokens.spacingHorizontalS, flexWrap: 'wrap' },
  swatch: {
    width: '24px', height: '24px', borderRadius: '50%', cursor: 'pointer', border: `2px solid transparent`, padding: 0,
    outlineOffset: '2px',
  },
  selected: { outline: `2px solid ${tokens.colorNeutralForeground1}` },
  rule: { display: 'flex', gap: tokens.spacingHorizontalS, alignItems: 'flex-start' },
  ruleInput: { flex: 1, fontFamily: tokens.fontFamilyMonospace },
  preview: {
    maxHeight: '220px', overflowY: 'auto', border: `1px solid ${tokens.colorNeutralStroke2}`, borderRadius: tokens.borderRadiusMedium,
    padding: tokens.spacingVerticalS, display: 'flex', flexDirection: 'column', gap: '2px', fontSize: tokens.fontSizeBase200,
  },
  previewRow: { display: 'flex', justifyContent: 'space-between', gap: tokens.spacingHorizontalS },
  muted: { color: tokens.colorNeutralForeground3 },
});

interface DraftRule { id?: string; pattern: string }

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Create or edit a project, including its naming rules. The preview shows which flows the rules would
 * put in this project, and which matching flows go elsewhere (manual assignment or an earlier rule).
 */
export function ProjectDialog({ tenantId, project, meta, flows, initialName, onClose, onSaved }: {
  tenantId: string;
  /** Edit this project; omit to create one */
  project?: Project;
  meta: Metadata;
  flows: FlowSummary[];
  initialName?: string;
  onClose: () => void;
  onSaved?: (p: Project) => void;
}) {
  const s = useStyles();
  const m = useMetadataMutations(tenantId);
  const existing = useMemo(() => meta.rules.filter((r) => r.projectId === project?.id), [meta.rules, project]);
  const [name, setName] = useState(project?.name ?? initialName ?? '');
  const [color, setColor] = useState(project?.color ?? nextColor(meta.projects.map((p) => p.color)));
  const [description, setDescription] = useState(project?.description ?? '');
  const [rules, setRules] = useState<DraftRule[]>(existing.length ? existing.map((r) => ({ id: r.id, pattern: r.pattern })) : []);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const valid = useMemo(() => rules.filter((r) => isValidPattern(r.pattern)), [rules]);
  const preview = useMemo(() => {
    if (valid.length === 0) return null;
    const self = project?.id ?? '__new__';
    // This project's rules replaced by the drafts; they keep the priority of the rule they edit
    const draftRules: NamingRule[] = valid.map((r, i) => ({
      id: r.id ?? `draft-${i}`, projectId: self, pattern: r.pattern, priority: existing.find((e) => e.id === r.id)?.priority ?? 0,
    }));
    const all = compileRules([...meta.rules.filter((r) => r.projectId !== project?.id), ...draftRules]);
    const mine = compileRules(draftRules);
    const names = new Map(meta.projects.map((p) => [p.id, p.name]));
    const inProject: FlowSummary[] = [];
    const elsewhere: { flow: FlowSummary; why: string }[] = [];
    for (const f of flows) {
      if (!mine.some((c) => c.re.test(f.name))) continue;
      const r = resolveProject(f, meta, all);
      if (r.projectId === self) inProject.push(f);
      else elsewhere.push({ flow: f, why: r.source === 'manual' ? (r.projectId ? `manually in ${names.get(r.projectId)}` : 'manually removed') : `rule of ${names.get(r.projectId ?? '') ?? '?'}` });
    }
    return { inProject, elsewhere };
  }, [valid, meta, flows, project, existing]);

  async function save() {
    setBusy(true);
    setError(null);
    try {
      const body = { name: name.trim(), color, description: description.trim() || null };
      const saved = project ? await m.updateProject(project.id, body) : await m.createProject(body);
      const keep = new Set(valid.map((r) => r.id).filter(Boolean));
      for (const r of existing) if (!keep.has(r.id)) await m.deleteRule(r.id);
      for (const r of valid) {
        if (!r.id) await m.createRule({ projectId: saved.id, pattern: r.pattern });
        else if (existing.find((e) => e.id === r.id)?.pattern !== r.pattern) await m.updateRule(r.id, { pattern: r.pattern });
      }
      onSaved?.(saved);
      onClose();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  const setRule = (i: number, pattern: string) => setRules((rs) => rs.map((r, j) => (j === i ? { ...r, pattern } : r)));

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface style={{ maxWidth: 640 }}>
        <DialogBody>
          <DialogTitle>{project ? 'Edit project' : 'New project'}</DialogTitle>
          <DialogContent className={s.form}>
            <Field label="Name" required validationMessage={error} validationState={error ? 'error' : 'none'}>
              <Input value={name} onChange={(_, d) => setName(d.value)} autoFocus />
            </Field>
            <Field label="Colour">
              <div className={s.swatches} role="radiogroup" aria-label="Colour">
                {PROJECT_COLORS.map((c) => (
                  <button
                    key={c} type="button" role="radio" aria-checked={c === color} aria-label={c}
                    className={`${s.swatch} ${c === color ? s.selected : ''}`} style={{ background: c }}
                    onClick={() => setColor(c)}
                  />
                ))}
              </div>
            </Field>
            <Field label="Description">
              <Textarea value={description} onChange={(_, d) => setDescription(d.value)} resize="vertical" />
            </Field>
            <Field
              label="Naming rules"
              hint="Flows whose name matches go in this project automatically (case-insensitive regular expression, e.g. ^ACME). Manual assignments always win."
            >
              <div className={s.form}>
                {rules.map((r, i) => (
                  <div key={r.id ?? `new-${i}`} className={s.rule}>
                    <Field className={s.ruleInput} validationState={r.pattern && !isValidPattern(r.pattern) ? 'error' : 'none'} validationMessage={r.pattern && !isValidPattern(r.pattern) ? 'Not a valid regular expression' : undefined}>
                      <Input value={r.pattern} onChange={(_, d) => setRule(i, d.value)} placeholder="^ACME" />
                    </Field>
                    <Tooltip content="Remove rule" relationship="label">
                      <Button appearance="subtle" icon={<DeleteRegular />} onClick={() => setRules((rs) => rs.filter((_, j) => j !== i))} />
                    </Tooltip>
                  </div>
                ))}
                <div>
                  <Button
                    icon={<AddRegular />} size="small"
                    onClick={() => setRules((rs) => [...rs, { pattern: rs.length === 0 && name.trim() ? `^${escapeRegex(name.trim())}\\b` : '' }])}
                  >
                    Add rule
                  </Button>
                </div>
              </div>
            </Field>
            {preview && (
              <div>
                <Text weight="semibold">{preview.inProject.length} flow{preview.inProject.length === 1 ? '' : 's'} will be in this project</Text>
                {preview.elsewhere.length > 0 && <Text className={s.muted}> · {preview.elsewhere.length} matching flows stay elsewhere</Text>}
                <div className={s.preview}>
                  {preview.inProject.map((f) => <span key={f.id}>{f.name}</span>)}
                  {preview.elsewhere.map(({ flow, why }) => (
                    <span key={flow.id} className={s.previewRow}>
                      <span className={s.muted}>{flow.name}</span>
                      <Badge appearance="outline" size="small">{why}</Badge>
                    </span>
                  ))}
                  {preview.inProject.length + preview.elsewhere.length === 0 && <span className={s.muted}>No flows match.</span>}
                </div>
              </div>
            )}
          </DialogContent>
          <DialogActions>
            <Button appearance="secondary" onClick={onClose}>Cancel</Button>
            <Button appearance="primary" disabled={!name.trim() || busy} onClick={save}>{project ? 'Save' : 'Create'}</Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
