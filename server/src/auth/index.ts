import type { AuthStatus, Tenant } from '@pab/shared';
import { AzTokenProvider, azLoginCommand } from './az.ts';
import { MsalTokenProvider } from './msal.ts';
import { type AccessToken, AuthRequiredError, RESOURCES } from './types.ts';

export { AuthRequiredError, RESOURCES };

export class Auth {
  readonly az = new AzTokenProvider();
  readonly msal: MsalTokenProvider;

  constructor(msalCachePath: string) {
    this.msal = new MsalTokenProvider(msalCachePath);
  }

  getToken(tenant: Tenant, resource: string): Promise<AccessToken> {
    return tenant.authMode === 'az' ? this.az.getToken(tenant, resource) : this.msal.getToken(tenant, resource);
  }

  async status(tenant: Tenant): Promise<AuthStatus> {
    try {
      const t = await this.getToken(tenant, RESOURCES.flow);
      return { tenantId: tenant.id, signedIn: true, account: t.account ?? null };
    } catch (e) {
      if (e instanceof AuthRequiredError)
        return { tenantId: tenant.id, signedIn: false, error: e.message, action: e.action, hint: e.hint ?? null };
      return { tenantId: tenant.id, signedIn: false, error: (e as Error).message };
    }
  }

  /** MSAL: opens the browser. az: can't be driven from here, so returns the command to run. */
  async login(tenant: Tenant): Promise<{ account?: string; command?: string }> {
    if (tenant.authMode === 'az') {
      this.az.clear(tenant.id);
      return { command: azLoginCommand(tenant) };
    }
    return { account: await this.msal.login(tenant) };
  }

  async logout(tenant: Tenant) {
    if (tenant.authMode === 'az') this.az.clear(tenant.id);
    else await this.msal.logout(tenant);
  }
}
