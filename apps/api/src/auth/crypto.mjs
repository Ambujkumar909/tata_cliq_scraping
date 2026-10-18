/**
 * Credential primitives, Node's own crypto only.
 *
 * Passwords: scrypt (N=2^15, r=8, p=1), 16-byte salt, stored with their
 * parameters so they can be raised later without breaking old hashes.
 * Tokens: 32 random bytes, base64url; only their SHA-256 is ever stored.
 * TOTP: RFC 6238 (SHA-1, 6 digits, 30 s), the profile every authenticator app
 * speaks. Its secret is sealed at rest with AES-256-GCM under AUTH_SECRET.
 */
import { scrypt, randomBytes, timingSafeEqual, createHash, createHmac, createCipheriv, createDecipheriv } from 'node:crypto';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { authDir } from './paths.mjs';

const SCRYPT = { N: 2 ** 15, r: 8, p: 1, keylen: 64, maxmem: 64 * 1024 * 1024 };
const scryptAsync = (pw, salt, o) => new Promise((ok, no) => scrypt(pw, salt, o.keylen, { N: o.N, r: o.r, p: o.p, maxmem: o.maxmem }, (e, k) => (e ? no(e) : ok(k))));

export async function hashPassword(password) {
  const salt = randomBytes(16);
  const key = await scryptAsync(String(password).normalize('NFKC'), salt, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

// A real hash of a throwaway password: verifying an unknown email costs the
// same time as a known one, so response time does not reveal who has an account.
let decoy = null;
export async function verifyPassword(password, stored) {
  decoy ??= await hashPassword(randomBytes(12).toString('hex'));
  const [alg, N, r, p, salt, key] = String(stored || decoy).split('$');
  if (alg !== 'scrypt') return false;
  const want = Buffer.from(key, 'base64');
  const got = await scryptAsync(String(password).normalize('NFKC'), Buffer.from(salt, 'base64'), { ...SCRYPT, N: +N, r: +r, p: +p, keylen: want.length });
  return Boolean(stored) && timingSafeEqual(got, want);
}

// The most-used passwords that still meet a 12-character minimum.
const COMMON = new Set(['password1234', 'password12345', 'qwerty123456', '123456789012', '1234567890ab', 'iloveyou1234',
  'administrator', 'welcome12345', 'letmein12345', 'changeme1234', 'password@123', 'Password@123', 'admin@123456', 'qwertyuiop12']);

/** What is wrong with a proposed password; empty when it is acceptable. */
export function passwordProblems(password, { email = '', name = '' } = {}) {
  const pw = String(password || '');
  const out = [];
  if (pw.length < 12) out.push('Use at least 12 characters.');
  if (pw.length > 256) out.push('Use at most 256 characters.');
  if (COMMON.has(pw) || COMMON.has(pw.toLowerCase())) out.push('This password is too common.');
  if (/^(.)\1+$/.test(pw)) out.push('Do not repeat one character.');
  const parts = [String(email).split('@')[0], ...String(name).split(/\s+/)].map((s) => s.toLowerCase()).filter((s) => s.length >= 4);
  if (parts.some((s) => pw.toLowerCase().includes(s))) out.push('Do not include your name or email.');
  return out;
}

export const newToken = () => randomBytes(32).toString('base64url');
export const sha256 = (s) => createHash('sha256').update(String(s)).digest('hex');

// ── TOTP (RFC 6238) ───────────────────────────────────────────
const B32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
export function base32(buf) {
  let bits = 0, value = 0, out = '';
  for (const b of buf) { value = (value << 8) | b; bits += 8; while (bits >= 5) { out += B32[(value >>> (bits - 5)) & 31]; bits -= 5; } }
  if (bits > 0) out += B32[(value << (5 - bits)) & 31];
  return out;
}
export function unbase32(s) {
  let bits = 0, value = 0; const out = [];
  for (const c of String(s).toUpperCase().replace(/[^A-Z2-7]/g, '')) { value = (value << 5) | B32.indexOf(c); bits += 5; if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; } }
  return Buffer.from(out);
}
export function totp(secret, at = Date.now(), { step = 30, digits = 6, algorithm = 'sha1' } = {}) {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(at / 1000 / step)));
  const h = createHmac(algorithm, Buffer.isBuffer(secret) ? secret : unbase32(secret)).update(counter).digest();
  const o = h[h.length - 1] & 15;
  return String((h.readUInt32BE(o) & 0x7fffffff) % 10 ** digits).padStart(digits, '0');
}
/** The step a code belongs to (±1 step of clock drift), so a used code can be refused. */
export function totpStep(secret, code, at = Date.now()) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  for (const d of [0, -1, 1]) {
    const t = at + d * 30_000;
    const want = totp(secret, t);
    if (timingSafeEqual(Buffer.from(want), Buffer.from(c))) return Math.floor(t / 30_000);
  }
  return null;
}
export const newTotpSecret = () => base32(randomBytes(20));
/** Ten one-time recovery codes, shown once; stored as hashes. */
export const newRecoveryCodes = () => Array.from({ length: 10 }, () => randomBytes(5).toString('hex').toUpperCase().replace(/(.{5})/, '$1-'));

// ── Sealing secrets at rest ──────────────────────────────────
// AUTH_SECRET in production; otherwise a key generated once into the data dir
// (readable by this service only), so a dev install works out of the box.
let key = null;
function sealKey() {
  if (key) return key;
  const env = process.env.AUTH_SECRET || '';
  if (env) return (key = createHash('sha256').update(env).digest());
  if (process.env.NODE_ENV === 'production') throw new Error('AUTH_SECRET (32+ characters) is required when NODE_ENV=production');
  const f = resolve(authDir(), 'auth-secret.key');
  if (!existsSync(f)) { mkdirSync(authDir(), { recursive: true }); writeFileSync(f, randomBytes(32).toString('base64'), { mode: 0o600 }); }
  return (key = createHash('sha256').update(readFileSync(f, 'utf8').trim()).digest());
}
/** Keyed MAC (audit chain): without the server secret it cannot be recomputed. */
export const mac = (text) => createHmac('sha256', createHash('sha256').update('audit-chain').update(sealKey()).digest()).update(String(text)).digest('hex');

export function seal(text) {
  const iv = randomBytes(12), c = createCipheriv('aes-256-gcm', sealKey(), iv);
  const body = Buffer.concat([c.update(String(text), 'utf8'), c.final()]);
  return `v1.${iv.toString('base64url')}.${c.getAuthTag().toString('base64url')}.${body.toString('base64url')}`;
}
export function unseal(sealed) {
  const [v, iv, tag, body] = String(sealed).split('.');
  if (v !== 'v1') throw new Error('unknown seal');
  const d = createDecipheriv('aes-256-gcm', sealKey(), Buffer.from(iv, 'base64url'));
  d.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([d.update(Buffer.from(body, 'base64url')), d.final()]).toString('utf8');
}
