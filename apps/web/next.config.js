const dev = process.env.NODE_ENV !== 'production';
// Product photos come straight from the retailers' CDNs; everything else is ours.
const CSP = [
  "default-src 'self'",
  "img-src 'self' data: blob: https:",
  `script-src 'self' 'unsafe-inline'${dev ? " 'unsafe-eval'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  `connect-src 'self'${dev ? ' ws:' : ''}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');
const SECURITY_HEADERS = [
  { key: 'Content-Security-Policy', value: CSP },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  ...(dev ? [] : [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]),
];

/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  async headers() {
    return [{ source: '/:path*', headers: SECURITY_HEADERS }];
  },
  output: 'standalone',
  // This folder builds on its own, as it does in Docker; the repository has a second lock file above it.
  outputFileTracingRoot: __dirname,
  // Photos load straight from the retailers, so the server's own image resizer is
  // never used. It answers without a sign-in and has had serious holes: keep it off.
  images: { unoptimized: true },
};
module.exports = nextConfig;
