import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { Tenant } from '@pab/shared';
import type { DB } from './db.ts';

const guid = z.string().regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, 'Must be a GUID');

const fields = {
  label: z.string().trim().min(1).max(80),
  authMode: z.enum(['az', 'msal']),
  azSubscriptionId: guid.nullish(),
  azConfigDir: z.string().trim().min(1).nullish(),
  clientId: guid.nullish(),
  accountHint: z.string().trim().nullish(),
};

export const tenantInput = z
  .object({ id: guid, ...fields, readOnly: z.boolean().default(true) })
  .refine((t) => t.authMode !== 'msal' || !!t.clientId, { message: 'MSAL sign-in needs an app registration client id', path: ['clientId'] });

// No defaults here: an omitted field must stay unchanged.
export const tenantPatch = z.object({ ...fields, readOnly: z.boolean() }).partial();

interface Row {
  id: string; entra_id: string | null; label: string; auth_mode: 'az' | 'msal'; az_subscription_id: string | null; az_config_dir: string | null;
  client_id: string | null; account_hint: string | null; read_only: number; created_at: string;
}

const toTenant = (r: Row): Tenant => ({
  id: r.id, entraId: r.entra_id ?? r.id, label: r.label, authMode: r.auth_mode, azSubscriptionId: r.az_subscription_id, azConfigDir: r.az_config_dir,
  clientId: r.client_id, accountHint: r.account_hint, readOnly: !!r.read_only, createdAt: r.created_at,
});

function toParams(t: Omit<Tenant, 'createdAt'>) {
  return {
    id: t.id, entraId: t.entraId, label: t.label, authMode: t.authMode, azSubscriptionId: t.azSubscriptionId ?? null,
    azConfigDir: t.azConfigDir ?? null, clientId: t.clientId ?? null, accountHint: t.accountHint ?? null,
    readOnly: t.readOnly ? 1 : 0,
  };
}

export class TenantRepo {
  constructor(private db: DB) {}

  list(): Tenant[] {
    return (this.db.prepare('SELECT * FROM tenants ORDER BY label COLLATE NOCASE').all() as Row[]).map(toTenant);
  }

  get(id: string): Tenant | undefined {
    const r = this.db.prepare('SELECT * FROM tenants WHERE id = ?').get(id) as Row | undefined;
    return r && toTenant(r);
  }

  /** input.id is the Entra tenant id. The first login keeps it as local id; another login on the same tenant gets a new one. */
  create(input: z.infer<typeof tenantInput>): Tenant {
    const entraId = input.id.toLowerCase();
    const id = this.get(entraId) ? randomUUID() : entraId;
    this.db
      .prepare(`INSERT INTO tenants (id, entra_id, label, auth_mode, az_subscription_id, az_config_dir, client_id, account_hint, read_only)
                VALUES (@id, @entraId, @label, @authMode, @azSubscriptionId, @azConfigDir, @clientId, @accountHint, @readOnly)`)
      .run(toParams({ ...input, id, entraId }));
    return this.get(id)!;
  }

  update(id: string, patch: z.infer<typeof tenantPatch>): Tenant | undefined {
    const cur = this.get(id);
    if (!cur) return undefined;
    const next = { ...cur, ...Object.fromEntries(Object.entries(patch).filter(([, v]) => v !== undefined)) } as Tenant;
    if (next.authMode === 'msal' && !next.clientId) throw new Error('MSAL sign-in needs an app registration client id');
    this.db
      .prepare(`UPDATE tenants SET label=@label, auth_mode=@authMode, az_subscription_id=@azSubscriptionId, az_config_dir=@azConfigDir,
                client_id=@clientId, account_hint=@accountHint, read_only=@readOnly WHERE id=@id`)
      .run(toParams({ ...next, id }));
    return this.get(id);
  }

  remove(id: string): boolean {
    return this.db.prepare('DELETE FROM tenants WHERE id = ?').run(id).changes > 0;
  }
}
