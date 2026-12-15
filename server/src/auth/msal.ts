// Interactive sign-in with your own app registration (public client, redirect http://localhost).
// Tokens are persisted with msal-node-extensions: macOS Keychain / Windows DPAPI / libsecret.
import {
  PublicClientApplication,
  InteractionRequiredAuthError,
  type AccountInfo,
  type ICachePlugin,
} from '@azure/msal-node';
import { DataProtectionScope, PersistenceCachePlugin, PersistenceCreator } from '@azure/msal-node-extensions';
import open from 'open';
import type { Tenant } from '@pab/shared';
import { type AccessToken, type TokenProvider, AuthRequiredError, RESOURCES, identityFromJwt } from './types.ts';

// The Flow/PowerApps resources are registered *with* a trailing slash, so the scope is "<resource>/.default"
// = "https://service.flow.microsoft.com//.default" (double slash). That keeps the token's aud identical to
// what az returns. Graph and Dataverse (https://org.crm4.dynamics.com/) take a single slash.
const scopeFor = (resource: string) =>
  [resource === RESOURCES.flow || resource === RESOURCES.powerapps ? `${resource}/.default` : `${resource.replace(/\/$/, '')}/.default`];

export class MsalTokenProvider implements TokenProvider {
  private apps = new Map<string, PublicClientApplication>();
  private plugin: Promise<ICachePlugin>;

  constructor(cachePath: string) {
    this.plugin = PersistenceCreator.createPersistence({
      cachePath,
      dataProtectionScope: DataProtectionScope.CurrentUser,
      serviceName: 'pa-browser',
      accountName: 'msal-token-cache',
      usePlaintextFileOnLinux: false,
    }).then((p) => new PersistenceCachePlugin(p));
  }

  private async app(tenant: Tenant) {
    if (!tenant.clientId) throw new AuthRequiredError('No app registration client id configured for this tenant.', 'msal-interactive');
    const key = `${tenant.id}|${tenant.clientId}`;
    let app = this.apps.get(key);
    if (!app) {
      app = new PublicClientApplication({
        auth: { clientId: tenant.clientId, authority: `https://login.microsoftonline.com/${tenant.entraId}` },
        cache: { cachePlugin: await this.plugin },
      });
      this.apps.set(key, app);
    }
    return app;
  }

  private async account(app: PublicClientApplication, tenant: Tenant): Promise<AccountInfo | undefined> {
    const accounts = (await app.getTokenCache().getAllAccounts()).filter((a) => a.tenantId === tenant.entraId);
    return accounts.find((a) => a.username.toLowerCase() === tenant.accountHint?.toLowerCase()) ?? accounts[0];
  }

  async getToken(tenant: Tenant, resource: string): Promise<AccessToken> {
    const app = await this.app(tenant);
    const account = await this.account(app, tenant);
    if (!account) throw new AuthRequiredError('Not signed in.', 'msal-interactive');
    try {
      const r = await app.acquireTokenSilent({ account, scopes: scopeFor(resource) });
      return {
        token: r.accessToken,
        expiresOn: r.expiresOn?.getTime() ?? Date.now() + 30 * 60_000,
        account: r.account?.username,
        oid: identityFromJwt(r.accessToken).oid ?? r.account?.localAccountId ?? null,
      };
    } catch (e) {
      if (e instanceof InteractionRequiredAuthError) throw new AuthRequiredError('Sign-in expired or consent is needed.', 'msal-interactive');
      throw e;
    }
  }

  /** Opens the system browser. Resolves once the user finished signing in (or rejects on cancel/timeout). */
  async login(tenant: Tenant): Promise<string> {
    const app = await this.app(tenant);
    const r = await app.acquireTokenInteractive({
      scopes: scopeFor(RESOURCES.flow),
      loginHint: tenant.accountHint ?? undefined,
      prompt: tenant.accountHint ? undefined : 'select_account',
      openBrowser: async (url) => { await open(url); },
      successTemplate: '<h2>Signed in. You can close this tab and return to the Power Automate browser.</h2>',
      errorTemplate: '<h2>Sign-in failed: {error}</h2>',
    });
    return r.account?.username ?? '';
  }

  async logout(tenant: Tenant) {
    const app = await this.app(tenant);
    // Another login on the same tenant may share this cache: with a user set, only that user is signed out
    const hint = tenant.accountHint?.toLowerCase();
    for (const a of (await app.getTokenCache().getAllAccounts()).filter((x) => x.tenantId === tenant.entraId && (!hint || x.username.toLowerCase() === hint)))
      await app.getTokenCache().removeAccount(a);
  }
}
