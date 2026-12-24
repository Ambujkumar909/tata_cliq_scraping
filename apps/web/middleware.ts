import { NextResponse, type NextRequest } from 'next/server';
import { SESSION_COOKIE, PUBLIC_PAGES, PUBLIC_API } from './lib/session';

const OPEN_FILES = new Set(['/favicon.ico', '/icon.svg', '/robots.txt']);

/**
 * The front door. A page without a session cookie goes to /login (and comes
 * back after); an API call without one is refused. The cookie's validity, the
 * role and the row-level scope are checked by the API on every request, so a
 * stale or forged cookie gets no data, only a redirect on the next call.
 */
export function middleware(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const isApi = pathname.startsWith('/api/');
  // Pages are only ever read, and the app has no server actions. Anything else sent
  // to a page is refused here, before the framework unpacks it.
  if (req.headers.has('next-action') || (!isApi && !['GET', 'HEAD'].includes(req.method))) return new NextResponse(null, { status: 405, headers: { allow: 'GET, HEAD' } });
  if (pathname.startsWith('/_next/') || OPEN_FILES.has(pathname)) return NextResponse.next();

  const headers = new Headers(req.headers);
  // Only our proxy sets these, from the cookie and the connection.
  for (const h of ['x-pricelens-session', 'x-pricelens-ip', 'x-pricelens-ua', 'x-pricelens-user']) headers.delete(h);
  const pass = () => NextResponse.next({ request: { headers } });

  if (isApi ? PUBLIC_API.includes(pathname) : PUBLIC_PAGES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) return pass();
  if (req.cookies.get(SESSION_COOKIE)?.value) return pass();

  if (isApi) return NextResponse.json({ error: 'unauthenticated', message: 'Please sign in.' }, { status: 401 });
  const login = new URL('/login', req.url);
  if (pathname !== '/') login.searchParams.set('next', `${pathname}${search}`);
  return NextResponse.redirect(login);
}

export const config = { matcher: '/:path*' };
