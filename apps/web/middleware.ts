import { NextResponse, type NextRequest } from 'next/server';

/**
 * Sign-in for the whole app (pages and the /api proxy): HTTP Basic against
 * APP_USER / APP_PASSWORD, served over HTTPS in any real deployment.
 * Production without APP_PASSWORD refuses to serve rather than run open.
 */
const USER = process.env.APP_USER || 'admin';
const PASS = process.env.APP_PASSWORD || '';

// Constant-time over the longer length, so a mismatch leaks nothing via timing.
function same(a: string, b: string) {
  let d = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) d |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return d === 0;
}

export function middleware(req: NextRequest) {
  const headers = new Headers(req.headers);
  headers.delete('x-pricelens-user'); // only we set this
  let user = 'local';
  if (PASS) {
    const [scheme, enc] = (req.headers.get('authorization') || '').split(' ');
    let u = '', p = '';
    try {
      const raw = scheme === 'Basic' && enc ? atob(enc) : '';
      const i = raw.indexOf(':');
      if (i >= 0) { u = raw.slice(0, i); p = raw.slice(i + 1); }
    } catch { /* malformed header: not signed in */ }
    const userOk = same(u, USER), passOk = same(p, PASS); // both always run
    if (!(userOk && passOk)) {
      return new NextResponse('Sign in required', { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="PriceLens", charset="UTF-8"' } });
    }
    user = u;
  } else if (process.env.NODE_ENV === 'production') {
    return new NextResponse('APP_PASSWORD is not configured', { status: 503 });
  }
  headers.set('x-pricelens-user', user);
  return NextResponse.next({ request: { headers } });
}

export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
