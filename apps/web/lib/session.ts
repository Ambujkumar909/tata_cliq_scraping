/**
 * The session cookie. httpOnly (no script can read it), SameSite=Lax, and in
 * production Secure with the __Host- prefix, which browsers only accept over
 * HTTPS, for this exact host, on path /.
 */
export const PROD = process.env.NODE_ENV === 'production';
export const SESSION_COOKIE = PROD ? '__Host-pl_session' : 'pl_session';

/** Pages and API calls that work without signing in. */
export const PUBLIC_PAGES = ['/login', '/setup', '/reset'];
export const PUBLIC_API = ['/api/health', '/api/auth/status', '/api/auth/login', '/api/auth/mfa', '/api/auth/setup', '/api/auth/reset'];
