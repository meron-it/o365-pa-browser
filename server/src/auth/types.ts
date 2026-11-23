import type { Tenant } from '@pab/shared';

export interface AccessToken {
  token: string;
  expiresOn: number; // epoch ms
  account?: string | null;
}

export interface TokenProvider {
  getToken(tenant: Tenant, resource: string): Promise<AccessToken>;
}

/** Thrown when a token can't be obtained without the user signing in. */
export class AuthRequiredError extends Error {
  constructor(
    message: string,
    public action: 'az-login' | 'msal-interactive',
    public hint?: string,
  ) {
    super(message);
    this.name = 'AuthRequiredError';
  }
}

/** Resource ("audience") ids. MSAL needs them as `${resource}.default` scopes. */
export const RESOURCES = {
  flow: 'https://service.flow.microsoft.com/',
  powerapps: 'https://service.powerapps.com/',
  graph: 'https://graph.microsoft.com/',
} as const;

/** UPN from a JWT, without verifying it (only used for display). */
export function accountFromJwt(jwt: string): string | null {
  try {
    const claims = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return claims.upn ?? claims.unique_name ?? claims.preferred_username ?? null;
  } catch {
    return null;
  }
}
