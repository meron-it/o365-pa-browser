import { useMemo, useState } from 'react';
import {
  Badge, Body1, Button, Caption1, Card, CardHeader, Dialog, DialogActions, DialogBody, DialogContent, DialogSurface,
  DialogTitle, Dropdown, Field, Input, MessageBar, MessageBarBody, Option, OptionGroup, Radio, RadioGroup, Spinner,
  Switch, Text, Title3, Tooltip, makeStyles, tokens,
} from '@fluentui/react-components';
import { AddRegular, ArrowClockwiseRegular, DeleteRegular, EditRegular, LockClosedRegular, PersonRegular } from '@fluentui/react-icons';
import { useNavigate } from 'react-router-dom';
import type { AuthMode, Tenant, TenantInput } from '@pab/shared';
import { useAuthStatus, useAzAccounts, useTenantMutations, useTenants } from '../api.ts';

const useStyles = makeStyles({
  head: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalM, marginBottom: tokens.spacingVerticalL },
  spacer: { flex: 1 },
  list: { display: 'grid', gap: tokens.spacingVerticalM },
  meta: { display: 'flex', flexWrap: 'wrap', gap: tokens.spacingHorizontalL, alignItems: 'center', color: tokens.colorNeutralForeground3 },
  mono: { fontFamily: tokens.fontFamilyMonospace, fontSize: tokens.fontSizeBase200 },
  row: { display: 'flex', alignItems: 'center', gap: tokens.spacingHorizontalXS },
  form: { display: 'grid', gap: tokens.spacingVerticalM, minWidth: '460px' },
  actions: { display: 'flex', gap: '2px', alignItems: 'center' },
});

export function TenantsPage() {
  const s = useStyles();
  const { data: tenants, isLoading } = useTenants();
  const [editing, setEditing] = useState<Tenant | 'new' | null>(null);

  return (
    <>
      <div className={s.head}>
        <Title3>Tenants</Title3>
        <span className={s.spacer} />
        <Button appearance="primary" icon={<AddRegular />} onClick={() => setEditing('new')}>Add tenant</Button>
      </div>
      {isLoading && <Spinner />}
      {tenants?.length === 0 && (
        <MessageBar intent="info" style={{ marginBottom: 16 }}>
          <MessageBarBody>
            Add a tenant to start. If you already use <code>az login</code> for it, pick it from the list: no app registration is needed.
          </MessageBarBody>
        </MessageBar>
      )}
      <div className={s.list}>
        {tenants?.map((t) => <TenantCard key={t.id} tenant={t} onEdit={() => setEditing(t)} />)}
      </div>
      {editing && <TenantDialog tenant={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />}
    </>
  );
}

function TenantCard({ tenant: t, onEdit }: { tenant: Tenant; onEdit: () => void }) {
  const s = useStyles();
  const nav = useNavigate();
  const m = useTenantMutations();
  const { data: status, isLoading } = useAuthStatus(t.id);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [signingIn, setSigningIn] = useState(false);

  return (
    <Card>
      <CardHeader
        header={
          <Text weight="semibold" style={{ cursor: 'pointer' }} onClick={() => nav(`/t/${t.id}/environments`)}>
            {t.label}
          </Text>
        }
        description={
          <div className={s.meta}>
            <span className={s.mono}>{t.entraId}</span>
            <Badge appearance="outline">{t.authMode === 'az' ? 'Azure CLI' : 'App registration'}</Badge>
            {isLoading ? <Spinner size="extra-tiny" /> : status?.signedIn
              ? <Badge color="success" appearance="tint" icon={<PersonRegular />}>{status.account ?? 'Signed in'}</Badge>
              : <Tooltip content={status?.error ?? ''} relationship="description"><Badge color="warning" appearance="tint">Not signed in</Badge></Tooltip>}
          </div>
        }
        action={
          <div className={s.actions}>
            <Switch
              label={<span style={{ whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: 4 }}><LockClosedRegular /> Read-only</span>}
              checked={t.readOnly}
              onChange={(_, d) => m.update(t.id, { readOnly: d.checked })}
            />
            {t.authMode === 'msal' && !status?.signedIn && (
              <Button
                icon={signingIn ? <Spinner size="tiny" /> : <PersonRegular />}
                disabled={signingIn}
                onClick={async () => { setSigningIn(true); try { await m.login(t.id); } finally { setSigningIn(false); } }}
              >
                Sign in
              </Button>
            )}
            <Tooltip content="Edit" relationship="label"><Button appearance="subtle" icon={<EditRegular />} onClick={onEdit} /></Tooltip>
            <Tooltip content="Remove" relationship="label"><Button appearance="subtle" icon={<DeleteRegular />} onClick={() => setConfirmDelete(true)} /></Tooltip>
          </div>
        }
      />
      {status && !status.signedIn && status.hint && (
        <Caption1>Sign in with: <code>{status.hint}</code></Caption1>
      )}
      <Dialog open={confirmDelete} onOpenChange={(_, d) => setConfirmDelete(d.open)}>
        <DialogSurface>
          <DialogBody>
            <DialogTitle>Remove {t.label}?</DialogTitle>
            <DialogContent>
              This removes the tenant and its cached data from this app. Nothing changes in the tenant itself.
              {t.authMode === 'az' && ' Your az login stays as it is.'}
            </DialogContent>
            <DialogActions>
              <Button onClick={() => setConfirmDelete(false)}>Cancel</Button>
              <Button appearance="primary" onClick={() => m.remove(t.id)}>Remove</Button>
            </DialogActions>
          </DialogBody>
        </DialogSurface>
      </Dialog>
    </Card>
  );
}

type FormState = {
  id: string; label: string; authMode: AuthMode; azSubscriptionId: string; azConfigDir: string;
  clientId: string; accountHint: string; readOnly: boolean;
};

const MANUAL = '__manual__';

function TenantDialog({ tenant, onClose }: { tenant: Tenant | null; onClose: () => void }) {
  const s = useStyles();
  const m = useTenantMutations();
  const { data: existing } = useTenants();
  const [f, setF] = useState<FormState>({
    id: tenant?.entraId ?? '', label: tenant?.label ?? '', authMode: tenant?.authMode ?? 'az',
    azSubscriptionId: tenant?.azSubscriptionId ?? '', azConfigDir: tenant?.azConfigDir ?? '',
    clientId: tenant?.clientId ?? '', accountHint: tenant?.accountHint ?? '', readOnly: tenant?.readOnly ?? true,
  });
  const set = (p: Partial<FormState>) => setF((x) => ({ ...x, ...p }));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [azPick, setAzPick] = useState<string>(tenant?.azSubscriptionId ?? (tenant ? MANUAL : ''));
  const az = useAzAccounts(f.authMode === 'az');

  // Group az subscriptions by tenant; skip subscriptions already used by a login (unless editing that one).
  // Another account on an added tenant can still be picked: that becomes a second login.
  const groups = useMemo(() => {
    const g = new Map<string, NonNullable<typeof az.data>>();
    for (const a of az.data ?? []) {
      if (!tenant && existing?.some((t) => t.azSubscriptionId === a.subscriptionId)) continue;
      g.set(a.tenantId, [...(g.get(a.tenantId) ?? []), a]);
    }
    return [...g.entries()];
  }, [az.data, existing, tenant]);

  const pickAz = (subId: string) => {
    setAzPick(subId);
    if (subId === MANUAL) return set({ azSubscriptionId: '' });
    const a = az.data?.find((x) => x.subscriptionId === subId);
    if (!a) return;
    set({
      azSubscriptionId: a.subscriptionId,
      accountHint: a.user,
      ...(!tenant && { id: a.tenantId, label: f.label || a.tenantName || a.tenantDomain || a.tenantId }),
    });
  };

  const save = async () => {
    setSaving(true); setError(null);
    const body: TenantInput = {
      id: f.id.trim(), label: f.label.trim(), authMode: f.authMode, readOnly: f.readOnly,
      azSubscriptionId: f.authMode === 'az' ? f.azSubscriptionId || null : null,
      azConfigDir: f.authMode === 'az' ? f.azConfigDir.trim() || null : null,
      clientId: f.authMode === 'msal' ? f.clientId.trim() || null : null,
      accountHint: f.accountHint.trim() || null,
    };
    try {
      if (tenant) { const { id: _, ...patch } = body; await m.update(tenant.id, patch); }
      else await m.create(body);
      onClose();
    } catch (e) { setError((e as Error).message); } finally { setSaving(false); }
  };

  const pickedLabel = (() => {
    if (azPick === MANUAL) return 'Other tenant (enter id)';
    const a = az.data?.find((x) => x.subscriptionId === azPick);
    return a ? `${a.tenantName ?? a.tenantDomain ?? a.tenantId} — ${a.user}` : '';
  })();

  return (
    <Dialog open onOpenChange={(_, d) => !d.open && onClose()}>
      <DialogSurface>
        <DialogBody>
          <DialogTitle>{tenant ? `Edit ${tenant.label}` : 'Add tenant'}</DialogTitle>
          <DialogContent className={s.form}>
            <Field label="Sign-in method">
              <RadioGroup value={f.authMode} onChange={(_, d) => set({ authMode: d.value as AuthMode })} layout="horizontal">
                <Radio value="az" label="Azure CLI (az login)" />
                <Radio value="msal" label="App registration (browser sign-in)" />
              </RadioGroup>
            </Field>

            {f.authMode === 'az' && (
              <Field
                label="az login account"
                hint="az picks the account by subscription, so choose the subscription that belongs to the account you use for this tenant. Logged in with az just now? Reload the list."
                validationMessage={az.error ? (az.error as Error).message : undefined}
              >
                <div className={s.row}>
                <Dropdown
                  style={{ flex: 1 }}
                  placeholder={az.isLoading ? 'Loading az accounts…' : 'Choose an az account'}
                  value={pickedLabel}
                  selectedOptions={azPick ? [azPick] : []}
                  onOptionSelect={(_, d) => d.optionValue && pickAz(d.optionValue)}
                >
                  {groups.map(([tid, subs]) => (
                    <OptionGroup key={tid} label={`${subs[0]!.tenantName ?? subs[0]!.tenantDomain ?? tid}`}>
                      {subs.map((a) => (
                        <Option key={a.subscriptionId} value={a.subscriptionId} text={`${a.tenantName ?? a.tenantDomain ?? tid} — ${a.user}`}>
                          <div>
                            <Body1>{a.user}</Body1>
                            <div><Caption1>{a.subscriptionName}</Caption1></div>
                          </div>
                        </Option>
                      ))}
                    </OptionGroup>
                  ))}
                  <Option value={MANUAL} text="Other tenant (enter id)">Other tenant (no subscription, enter id)</Option>
                </Dropdown>
                <Tooltip content="Reload the az accounts" relationship="label">
                  <Button appearance="subtle" icon={az.isFetching ? <Spinner size="tiny" /> : <ArrowClockwiseRegular />} disabled={az.isFetching} onClick={() => void az.refetch()} />
                </Tooltip>
                </div>
              </Field>
            )}

            {(f.authMode === 'msal' || azPick === MANUAL || tenant) && (
              <Field label="Tenant id" required>
                <Input value={f.id} disabled={!!tenant} onChange={(_, d) => set({ id: d.value })} placeholder="00000000-0000-0000-0000-000000000000" />
              </Field>
            )}
            {f.authMode === 'msal' && (
              <Field label="App registration client id" required hint="Public client with redirect http://localhost and delegated Flows.Read.All / Activity.Read.All">
                <Input value={f.clientId} onChange={(_, d) => set({ clientId: d.value })} />
              </Field>
            )}
            {f.authMode === 'az' && azPick === MANUAL && (
              <Field
                label="AZURE_CONFIG_DIR (optional)"
                hint="A separate az profile, e.g. ~/.azure-client. Needed for a second login on a tenant you already added without a subscription: az would otherwise use the same account for both."
              >
                <Input value={f.azConfigDir} onChange={(_, d) => set({ azConfigDir: d.value })} />
              </Field>
            )}
            <Field label="Name" required>
              <Input value={f.label} onChange={(_, d) => set({ label: d.value })} placeholder="e.g. DKBUZA" />
            </Field>
            <Field label="User" hint="The user you sign in with. Shown next to portal links, so you know which browser account to use.">
              <Input value={f.accountHint} onChange={(_, d) => set({ accountHint: d.value })} placeholder="you@company.com" />
            </Field>
            <Switch checked={f.readOnly} onChange={(_, d) => set({ readOnly: d.checked })} label="Read-only (disable rename, copy, create and on/off)" />
            {error && <MessageBar intent="error"><MessageBarBody>{error}</MessageBarBody></MessageBar>}
          </DialogContent>
          <DialogActions>
            <Button onClick={onClose}>Cancel</Button>
            <Button appearance="primary" onClick={save} disabled={saving || !f.id || !f.label}>
              {saving ? <Spinner size="tiny" /> : tenant ? 'Save' : 'Add'}
            </Button>
          </DialogActions>
        </DialogBody>
      </DialogSurface>
    </Dialog>
  );
}
