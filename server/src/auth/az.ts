// Tokens from the Azure CLI's own login cache. No app registration needed.
// az can hold several accounts at once; it picks the account by *subscription*, so we pass
// --subscription when the tenant has one configured. --tenant alone can pick the wrong account
// (AADSTS50020) when more than one account is logged in.
import { execFile } from 'node:child_process';
import { homedir } from 'node:os';
import { promisify } from 'node:util';
import type { AzAccountOption, Tenant } from '@pab/shared';
import { type AccessToken, type TokenProvider, AuthRequiredError, identityFromJwt } from './types.ts';

const run = promisify(execFile);

/** AZURE_CONFIG_DIR as typed in settings; a leading ~ is expanded, as the shell does for `az login` */
export function azEnv(configDir?: string | null) {
  return configDir ? { ...process.env, AZURE_CONFIG_DIR: configDir.replace(/^~(?=\/|$)/, homedir()) } : process.env;
}

export function azLoginCommand(t: Pick<Tenant, 'entraId' | 'azConfigDir'>) {
  const prefix = t.azConfigDir ? `AZURE_CONFIG_DIR=${t.azConfigDir} ` : '';
  return `${prefix}az login --tenant ${t.entraId} --allow-no-subscriptions`;
}

export class AzTokenProvider implements TokenProvider {
  private cache = new Map<string, AccessToken>();

  async getToken(tenant: Tenant, resource: string): Promise<AccessToken> {
    const key = `${tenant.id}|${tenant.azSubscriptionId ?? ''}|${tenant.azConfigDir ?? ''}|${resource}`;
    const hit = this.cache.get(key);
    if (hit && hit.expiresOn - Date.now() > 2 * 60_000) return hit;

    const args = ['account', 'get-access-token', '--resource', resource, '-o', 'json'];
    if (tenant.azSubscriptionId) args.push('--subscription', tenant.azSubscriptionId);
    else args.push('--tenant', tenant.entraId);

    try {
      const { stdout } = await run('az', args, { env: azEnv(tenant.azConfigDir), timeout: 60_000 });
      const out = JSON.parse(stdout) as { accessToken: string; expires_on: number; tenant: string };
      if (out.tenant && out.tenant !== tenant.entraId)
        throw new AuthRequiredError(`az returned a token for tenant ${out.tenant}, expected ${tenant.entraId}. Check the subscription setting.`, 'az-login', azLoginCommand(tenant));
      const tok: AccessToken = { token: out.accessToken, expiresOn: out.expires_on * 1000, ...identityFromJwt(out.accessToken) };
      this.cache.set(key, tok);
      return tok;
    } catch (e) {
      if (e instanceof AuthRequiredError) throw e;
      const err = e as NodeJS.ErrnoException & { stderr?: string };
      if (err.code === 'ENOENT') throw new AuthRequiredError('Azure CLI (az) is not installed or not on PATH.', 'az-login', 'https://learn.microsoft.com/cli/azure/install-azure-cli');
      throw new AuthRequiredError(parseAzError(err.stderr ?? err.message ?? ''), 'az-login', azLoginCommand(tenant));
    }
  }

  clear(tenantId: string) {
    for (const k of this.cache.keys()) if (k.startsWith(`${tenantId}|`)) this.cache.delete(k);
  }
}

/**
 * Turns az's stderr (which may include a Python traceback) into one readable line.
 * Preference: an AADSTS message > an `error_description` > the first meaningful "ERROR:" line.
 */
export function parseAzError(stderr: string): string {
  const text = stderr.trim();
  const aadsts = text.match(/AADSTS\d+:[^\n]*?(?=\s+Trace ID:|\n|$)/);
  if (aadsts) return aadsts[0].trim();
  const desc = text.match(/"error_description"\s*:\s*"([^"]+)/);
  if (desc) return desc[1]!.replace(/\\r\\n.*$/s, '').replace(/\s+Trace ID:.*$/s, '').trim();
  const errors = text.split('\n').filter((l) => l.startsWith('ERROR:')).map((l) => l.replace(/^ERROR:\s*/, '').trim());
  const useful = errors.find((l) => !/unexpected error\. Here is the traceback/i.test(l));
  if (useful) return useful.length > 300 ? `${useful.slice(0, 300)}…` : useful;
  if (/az login/.test(text)) return 'Not logged in to az for this tenant.';
  return text.split('\n')[0]?.slice(0, 300) || 'az could not get a token.';
}

/** Accounts/subscriptions az knows about, for the "add tenant" picker. */
export async function listAzAccounts(configDir?: string | null): Promise<AzAccountOption[]> {
  const { stdout } = await run('az', ['account', 'list', '--all', '-o', 'json'], { env: azEnv(configDir), timeout: 30_000 });
  const subs = JSON.parse(stdout) as Array<{
    id: string; name: string; tenantId: string; isDefault: boolean;
    tenantDefaultDomain?: string; tenantDisplayName?: string; user?: { name: string };
  }>;
  return subs.map((s) => ({
    tenantId: s.tenantId,
    tenantDomain: s.tenantDefaultDomain ?? null,
    tenantName: s.tenantDisplayName ?? null,
    subscriptionId: s.id,
    subscriptionName: s.name,
    user: s.user?.name ?? '',
    isDefault: s.isDefault,
  }));
}
