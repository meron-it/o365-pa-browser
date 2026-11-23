import type { Tenant } from '@pab/shared';

export interface AccessToken {
  token: string;
  expiresOn: number; // epoch ms
  account?: string | null;
  /** Entra object id of the signed-in user */
  oid?: string | null;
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

/** Account (UPN) and object id from a JWT, without verifying it: used for display and "is this mine". */
export function identityFromJwt(jwt: string): { account: string | null; oid: string | null } {
  try {
    const c = JSON.parse(Buffer.from(jwt.split('.')[1] ?? '', 'base64url').toString('utf8'));
    return { account: c.upn ?? c.unique_name ?? c.preferred_username ?? null, oid: c.oid ?? null };
  } catch {
    return { account: null, oid: null };
  }
}
