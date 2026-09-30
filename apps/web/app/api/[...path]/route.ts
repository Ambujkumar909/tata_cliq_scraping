/**
 * The browser's only way to the API. Runs on the web server, which holds
 * API_TOKEN; the browser never sees it. The signed-in user (set by
 * middleware.ts, never by the client) rides along so the API can rate-limit
 * per person and attribute review verdicts.
 */
export const dynamic = 'force-dynamic';

const UPSTREAM = process.env.API_INTERNAL_BASE || 'http://localhost:4010/api';
const PASS_REQ = ['content-type', 'accept'];
const PASS_RES = ['content-type', 'content-disposition', 'content-length', 'cache-control'];

async function proxy(req: Request, { params }: { params: { path: string[] } }) {
  const target = `${UPSTREAM}/${params.path.map(encodeURIComponent).join('/')}${new URL(req.url).search}`;
  const headers = new Headers();
  for (const h of PASS_REQ) { const v = req.headers.get(h); if (v) headers.set(h, v); }
  if (process.env.API_TOKEN) headers.set('authorization', `Bearer ${process.env.API_TOKEN}`);
  const user = req.headers.get('x-pricelens-user');
  if (user) headers.set('x-pricelens-user', user);
  const hasBody = !['GET', 'HEAD'].includes(req.method);
  const res = await fetch(target, {
    method: req.method, headers, cache: 'no-store', redirect: 'manual',
    ...(hasBody ? { body: req.body, duplex: 'half' } : {}),
  } as RequestInit);
  const out = new Headers();
  for (const h of PASS_RES) { const v = res.headers.get(h); if (v) out.set(h, v); }
  return new Response(res.body, { status: res.status, headers: out });
}

export { proxy as GET, proxy as POST, proxy as DELETE };
