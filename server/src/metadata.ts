// Local project metadata: projects, naming rules and manual flow assignments, per tenant.
// Nothing here is ever written back to Power Automate.
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { type AssignmentChange, type Deprecation, type DeprecationChange, type Metadata, type NamingRule, type Project, isValidPattern } from '@pab/shared';
import type { DB } from './db.ts';

const id = z.string().min(1).max(64);
const color = z.string().regex(/^#[0-9a-f]{6}$/i, 'Colour must be #rrggbb');
const pattern = z.string().trim().min(1).max(500).refine(isValidPattern, 'Not a valid regular expression');

export const projectInput = z.object({ name: z.string().trim().min(1).max(80), color, description: z.string().trim().max(500).nullish() });
export const projectPatch = projectInput.partial();
export const ruleInput = z.object({ projectId: id, pattern, priority: z.number().int().default(0) });
export const rulePatch = ruleInput.partial();
export const assignmentChanges = z.array(
  z.union([z.object({ flowId: id, auto: z.literal(true) }), z.object({ flowId: id, projectId: id.nullable() })]),
).max(5000);
export const deprecationChanges = z.array(
  z.object({ flowId: id, deprecated: z.boolean(), note: z.string().trim().max(1000).nullish(), at: z.string().datetime().optional() }),
).max(5000);

/** Export format; also accepted by import. Ids are kept so manual assignments stay linked. */
export const metadataBackup = z.object({
  version: z.literal(1),
  projects: z.array(projectInput.extend({ id })),
  rules: z.array(ruleInput.extend({ id })),
  assignments: z.record(id, id.nullable()),
  deprecated: z.record(id, z.object({ at: z.string(), note: z.string().nullish() })).default({}),
});
export type MetadataBackup = z.infer<typeof metadataBackup>;

export class ConflictError extends Error {}

export class MetadataRepo {
  constructor(private db: DB) {}

  get(tenantId: string): Metadata {
    const projects = this.db
      .prepare('SELECT id, name, color, description FROM projects WHERE tenant_id = ? ORDER BY name COLLATE NOCASE')
      .all(tenantId) as Project[];
    const rules = (this.db
      .prepare('SELECT id, project_id, pattern, priority FROM naming_rules WHERE tenant_id = ? ORDER BY priority, rowid')
      .all(tenantId) as { id: string; project_id: string; pattern: string; priority: number }[])
      .map((r): NamingRule => ({ id: r.id, projectId: r.project_id, pattern: r.pattern, priority: r.priority }));
    const assignments: Record<string, string | null> = {};
    for (const r of this.db.prepare('SELECT flow_id, project_id FROM flow_projects WHERE tenant_id = ?').all(tenantId) as { flow_id: string; project_id: string | null }[])
      assignments[r.flow_id] = r.project_id;
    return { projects, rules, assignments, deprecated: this.deprecated(tenantId) };
  }

  createProject(tenantId: string, p: z.infer<typeof projectInput>): Project {
    const project = { id: randomUUID(), name: p.name, color: p.color, description: p.description ?? null };
    this.unique(() => this.db
      .prepare('INSERT INTO projects (id, tenant_id, name, color, description) VALUES (?, ?, ?, ?, ?)')
      .run(project.id, tenantId, project.name, project.color, project.description));
    return project;
  }

  updateProject(tenantId: string, projectId: string, p: z.infer<typeof projectPatch>): Project | null {
    const cur = this.get(tenantId).projects.find((x) => x.id === projectId);
    if (!cur) return null;
    const next = { ...cur, ...p };
    this.unique(() => this.db
      .prepare('UPDATE projects SET name = ?, color = ?, description = ? WHERE id = ? AND tenant_id = ?')
      .run(next.name, next.color, next.description ?? null, projectId, tenantId));
    return next;
  }

  /** Rules and manual assignments of the project go with it (ON DELETE CASCADE). */
  deleteProject(tenantId: string, projectId: string): boolean {
    return this.db.prepare('DELETE FROM projects WHERE id = ? AND tenant_id = ?').run(projectId, tenantId).changes > 0;
  }

  createRule(tenantId: string, r: z.infer<typeof ruleInput>): NamingRule | null {
    if (!this.hasProject(tenantId, r.projectId)) return null;
    const rule = { id: randomUUID(), ...r };
    this.db.prepare('INSERT INTO naming_rules (id, tenant_id, project_id, pattern, priority) VALUES (?, ?, ?, ?, ?)')
      .run(rule.id, tenantId, rule.projectId, rule.pattern, rule.priority);
    return rule;
  }

  updateRule(tenantId: string, ruleId: string, r: z.infer<typeof rulePatch>): NamingRule | null {
    const cur = this.get(tenantId).rules.find((x) => x.id === ruleId);
    if (!cur) return null;
    const next = { ...cur, ...r };
    if (!this.hasProject(tenantId, next.projectId)) return null;
    this.db.prepare('UPDATE naming_rules SET project_id = ?, pattern = ?, priority = ? WHERE id = ? AND tenant_id = ?')
      .run(next.projectId, next.pattern, next.priority, ruleId, tenantId);
    return next;
  }

  deleteRule(tenantId: string, ruleId: string): boolean {
    return this.db.prepare('DELETE FROM naming_rules WHERE id = ? AND tenant_id = ?').run(ruleId, tenantId).changes > 0;
  }

  /**
   * Applies assignment changes in one transaction and returns the changes that undo them.
   * Changes pointing at a project that doesn't exist (any more) are skipped.
   */
  assign(tenantId: string, changes: AssignmentChange[]): AssignmentChange[] {
    const { assignments: prev, projects: list } = this.get(tenantId);
    const projects = new Set(list.map((p) => p.id));
    const upsert = this.db.prepare(`INSERT INTO flow_projects (tenant_id, flow_id, project_id) VALUES (?, ?, ?)
      ON CONFLICT(tenant_id, flow_id) DO UPDATE SET project_id = excluded.project_id`);
    const remove = this.db.prepare('DELETE FROM flow_projects WHERE tenant_id = ? AND flow_id = ?');
    const undo: AssignmentChange[] = [];
    this.db.transaction(() => {
      for (const c of changes) {
        if ('projectId' in c && c.projectId !== null && !projects.has(c.projectId)) continue;
        undo.push(c.flowId in prev ? { flowId: c.flowId, projectId: prev[c.flowId] ?? null } : { flowId: c.flowId, auto: true });
        if ('auto' in c) remove.run(tenantId, c.flowId);
        else upsert.run(tenantId, c.flowId, c.projectId);
      }
    })();
    return undo;
  }

  /**
   * Marks or unmarks flows as deprecated, and returns the changes that undo it. Marking an already
   * deprecated flow only updates the note (the date stays).
   */
  deprecate(tenantId: string, changes: DeprecationChange[]): DeprecationChange[] {
    const prev = this.deprecated(tenantId);
    const now = new Date().toISOString();
    const upsert = this.db.prepare(`INSERT INTO flow_meta (tenant_id, flow_id, deprecated_at, deprecated_note) VALUES (?, ?, ?, ?)
      ON CONFLICT(tenant_id, flow_id) DO UPDATE SET deprecated_at = excluded.deprecated_at, deprecated_note = excluded.deprecated_note`);
    const undo: DeprecationChange[] = [];
    this.db.transaction(() => {
      for (const c of changes) {
        const before = prev[c.flowId];
        undo.push(before ? { flowId: c.flowId, deprecated: true, note: before.note ?? null, at: before.at } : { flowId: c.flowId, deprecated: false });
        if (c.deprecated) upsert.run(tenantId, c.flowId, c.at ?? before?.at ?? now, c.note === undefined ? before?.note ?? null : c.note);
        else upsert.run(tenantId, c.flowId, null, null);
      }
      // Rows without any flag left are noise
      this.db.prepare('DELETE FROM flow_meta WHERE tenant_id = ? AND deprecated_at IS NULL').run(tenantId);
    })();
    return undo;
  }

  export(tenantId: string): MetadataBackup {
    const m = this.get(tenantId);
    return { version: 1, projects: m.projects, rules: m.rules, assignments: m.assignments, deprecated: m.deprecated };
  }

  /** Replaces all metadata of the tenant. Rules and assignments to unknown projects are dropped. */
  import(tenantId: string, b: MetadataBackup) {
    const ids = new Set(b.projects.map((p) => p.id));
    this.db.transaction(() => {
      this.db.prepare('DELETE FROM flow_projects WHERE tenant_id = ?').run(tenantId);
      this.db.prepare('DELETE FROM flow_meta WHERE tenant_id = ?').run(tenantId);
      this.db.prepare('DELETE FROM projects WHERE tenant_id = ?').run(tenantId);
      const ip = this.db.prepare('INSERT INTO projects (id, tenant_id, name, color, description) VALUES (?, ?, ?, ?, ?)');
      for (const p of b.projects) this.unique(() => ip.run(p.id, tenantId, p.name, p.color, p.description ?? null));
      const ir = this.db.prepare('INSERT INTO naming_rules (id, tenant_id, project_id, pattern, priority) VALUES (?, ?, ?, ?, ?)');
      for (const r of b.rules) if (ids.has(r.projectId)) ir.run(r.id, tenantId, r.projectId, r.pattern, r.priority);
      const ia = this.db.prepare('INSERT INTO flow_projects (tenant_id, flow_id, project_id) VALUES (?, ?, ?)');
      for (const [flowId, projectId] of Object.entries(b.assignments))
        if (projectId === null || ids.has(projectId)) ia.run(tenantId, flowId, projectId);
      const idep = this.db.prepare('INSERT INTO flow_meta (tenant_id, flow_id, deprecated_at, deprecated_note) VALUES (?, ?, ?, ?)');
      for (const [flowId, d] of Object.entries(b.deprecated)) idep.run(tenantId, flowId, d.at, d.note ?? null);
    })();
  }

  private deprecated(tenantId: string): Record<string, Deprecation> {
    const out: Record<string, Deprecation> = {};
    const rows = this.db.prepare('SELECT flow_id, deprecated_at, deprecated_note FROM flow_meta WHERE tenant_id = ? AND deprecated_at IS NOT NULL')
      .all(tenantId) as { flow_id: string; deprecated_at: string; deprecated_note: string | null }[];
    for (const r of rows) out[r.flow_id] = { at: r.deprecated_at, note: r.deprecated_note };
    return out;
  }

  private hasProject(tenantId: string, projectId: string) {
    return !!this.db.prepare('SELECT 1 FROM projects WHERE id = ? AND tenant_id = ?').get(projectId, tenantId);
  }

  private unique(fn: () => unknown) {
    try { fn(); } catch (e) {
      if ((e as { code?: string }).code === 'SQLITE_CONSTRAINT_UNIQUE' || (e as { code?: string }).code === 'SQLITE_CONSTRAINT_PRIMARYKEY')
        throw new ConflictError('A project with that name (or id) already exists');
      throw e;
    }
  }
}
