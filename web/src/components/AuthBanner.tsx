// Shown above tenant pages when we can't get a token. Never blocks: cached data stays usable below it.
import { useState } from 'react';
import { Button, MessageBar, MessageBarActions, MessageBarBody, MessageBarTitle, Spinner, Tooltip } from '@fluentui/react-components';
import { CopyRegular, PersonRegular } from '@fluentui/react-icons';
import type { Tenant } from '@pab/shared';
import { useAuthStatus, useTenantMutations } from '../api.ts';

export function AuthBanner({ tenant }: { tenant: Tenant }) {
  const { data: status, isLoading, refetch } = useAuthStatus(tenant.id);
  const m = useTenantMutations();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);

  if (isLoading || !status || status.signedIn) return null;

  const signIn = async () => {
    setBusy(true); setError(null);
    try { await m.login(tenant.id); } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  };
  const copy = async () => {
    if (!status.hint) return;
    await navigator.clipboard.writeText(status.hint);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <MessageBar intent="warning" layout="multiline" style={{ marginBottom: 16 }}>
      <MessageBarBody>
        <MessageBarTitle>Not signed in to {tenant.label}</MessageBarTitle>
        {error ?? status.error}
        {status.action === 'az-login' && status.hint && (
          <div style={{ marginTop: 6 }}>
            Run in a terminal, then check again: <code>{status.hint}</code>
          </div>
        )}
      </MessageBarBody>
      <MessageBarActions>
        {status.action === 'msal-interactive' && (
          <Button appearance="primary" icon={busy ? <Spinner size="tiny" /> : <PersonRegular />} onClick={signIn} disabled={busy}>
            {busy ? 'Waiting for browser sign-in…' : 'Sign in'}
          </Button>
        )}
        {status.action === 'az-login' && status.hint && (
          <Tooltip content={copied ? 'Copied' : 'Copy command'} relationship="label">
            <Button icon={<CopyRegular />} onClick={copy} />
          </Tooltip>
        )}
        <Button onClick={() => refetch()}>Check again</Button>
      </MessageBarActions>
    </MessageBar>
  );
}
