/**
 * The browser's only way to the API. Runs on the web server, which holds
 * API_TOKEN; the browser never sees it, nor its own session token: the API
 * hands that to us on sign-in and we keep it in an httpOnly cookie, forwarding
 * it on every call. Changes from another site are refused (CSRF), and the
 * caller's address and browser ride along for the audit log.
 */
import { cookies } from 'next/headers';
import { SESSION_COOKIE, PROD } from '../../../lib/session';

export const dynamic = 'force-dynamic';

const UPSTREAM = process.env.API_INTERNAL_BASE || 'http://localhost:4010/api';
const PASS_REQ = ['content-type', 'accept'];
// Not content-length: fetch may have unpacked the body, and a length that no longer
// matches lets one person's answer run into the next one's behind a shared proxy.
const PASS_RES = ['content-type', 'content-disposition', 'cache-control'];
// Calls whose answer carries a new session (moved into the cookie, never shown to the page).
const ISSUES_SESSION = new Set(['auth/login', 'auth/mfa', 'auth/setup']);

/** Same-site only for anything that changes data: the browser says where a request came from. */
function crossSite(req: Request) {
  const site = req.headers.get('sec-fetch-site');
  if (site) return site !== 'same-origin' && site !== 'none';
  const origin = req.headers.get('origin');
  return Boolean(origin) && new URL(origin!).host !== (req.headers.get('x-forwarded-host') || req.headers.get('host'));
}

async function proxy(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const params = await ctx.params;
  const path = params.path.join('/');
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  if (hasBody && crossSite(req)) return Response.json({ error: 'cross_site', message: 'Refused: this request did not come from PriceLens.' }, { status: 403 });

  const target = `${UPSTREAM}/${params.path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`;
  const headers = new Headers();
  for (const h of PASS_REQ) { const v = req.headers.get(h); if (v) headers.set(h, v); }
  if (process.env.API_TOKEN) headers.set('authorization', `Bearer ${process.env.API_TOKEN}`);
  const jar = await cookies();
  const session = jar.get(SESSION_COOKIE)?.value;
  if (session) headers.set('x-pricelens-session', session);
  const ip = (req.headers.get('x-forwarded-for') || '').split(',')[0].trim() || req.headers.get('x-real-ip') || '127.0.0.1';
  headers.set('x-pricelens-ip', ip);
  headers.set('x-pricelens-ua', (req.headers.get('user-agent') || '').slice(0, 200));

  const res = await fetch(target, {
    method: req.method, headers, cache: 'no-store', redirect: 'manual',
    ...(hasBody ? { body: req.body, duplex: 'half' } : {}),
  } as RequestInit);
  const out = new Headers();
  for (const h of PASS_RES) { const v = res.headers.get(h); if (v) out.set(h, v); }

  // Sign-in answers: the token goes into the cookie and out of the body.
  if (ISSUES_SESSION.has(path) && res.ok) {
    const body = await res.json();
    if (body.session) {
      jar.set(SESSION_COOKIE, body.session, { httpOnly: true, sameSite: 'lax', secure: PROD, path: '/', expires: new Date(body.expiresAt) });
      delete body.session;
    }
    return Response.json(body, { status: res.status });
  }
  // Clearing a __Host- cookie needs the same Secure/path attributes it was set with.
  if (path === 'auth/logout' || res.status === 401) jar.set(SESSION_COOKIE, '', { httpOnly: true, sameSite: 'lax', secure: PROD, path: '/', maxAge: 0 });
  return new Response(res.body, { status: res.status, headers: out });
}

export { proxy as GET, proxy as POST, proxy as PATCH, proxy as DELETE };
