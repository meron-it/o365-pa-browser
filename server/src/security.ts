// Local-only hardening:
// - server binds to 127.0.0.1 (see index.ts)
// - Host header must be 127.0.0.1/localhost (blocks DNS rebinding)
// - Origin, when present, must be our own origin (blocks other websites calling the API)
// - API calls need a session cookie, set by opening the launch URL that carries the session token
// - localhost is redirected to 127.0.0.1: cookies are per host, so one canonical host avoids "No session"
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { FastifyInstance, FastifyRequest } from 'fastify';

export const SESSION_COOKIE = 'pab_session';
/** Browsers cap cookie lifetime at 400 days. The token itself only changes if the token file is deleted. */
const COOKIE_MAX_AGE_S = 400 * 24 * 60 * 60;

/** Stable across restarts so an open tab keeps working; delete the file to rotate. */
export function loadSessionToken(path: string): string {
  if (existsSync(path)) {
    const t = readFileSync(path, 'utf8').trim();
    if (t.length >= 32) return t;
  }
  const t = randomBytes(32).toString('base64url');
  writeFileSync(path, t, { mode: 0o600 });
  return t;
}

function safeEqual(a: string, b: string) {
  const ab = Buffer.from(a), bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

export function registerSecurity(app: FastifyInstance, opts: { token: string; port: number; extraOrigins?: string[] }) {
  const hosts = new Set([`127.0.0.1:${opts.port}`, `localhost:${opts.port}`]);
  const origins = new Set([...[...hosts].map((h) => `http://${h}`), ...(opts.extraOrigins ?? [])]);
  // The Vite dev proxy forwards with the dev server's host
  for (const o of opts.extraOrigins ?? []) hosts.add(new URL(o).host);

  app.addHook('onRequest', async (req, reply) => {
    const host = req.headers.host ?? '';
    if (!hosts.has(host)) return reply.code(421).send({ error: 'Unexpected Host header' });
    if (host === `localhost:${opts.port}` && req.method === 'GET')
      return reply.redirect(`http://127.0.0.1:${opts.port}${req.url}`);
    const origin = req.headers.origin;
    if (origin && !origins.has(origin)) return reply.code(403).send({ error: 'Cross-origin request blocked' });

    if (req.url.startsWith('/api/') && !req.url.startsWith('/api/session') && !hasSession(req, opts.token))
      return reply.code(401).send({ error: 'No session. Open the launch URL printed by the server.', code: 'NO_SESSION' });
  });

  // Launch URL: /api/session?token=<token> sets the cookie and redirects to the app.
  // Goes through /api so it also works via the Vite dev proxy.
  app.get('/api/session', async (req, reply) => {
    const t = (req.query as Record<string, string>).token ?? '';
    if (!safeEqual(t, opts.token)) return reply.code(401).send({ error: 'Invalid session token', code: 'NO_SESSION' });
    reply.setCookie(SESSION_COOKIE, opts.token, { path: '/', httpOnly: true, sameSite: 'strict', maxAge: COOKIE_MAX_AGE_S });
    return reply.redirect('/');
  });
}

function hasSession(req: FastifyRequest, token: string) {
  const c = req.cookies?.[SESSION_COOKIE];
  return !!c && safeEqual(c, token);
}
