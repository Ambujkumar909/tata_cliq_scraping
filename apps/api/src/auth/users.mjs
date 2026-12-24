/**
 * Accounts. One durable JSON file (users.json) beside the other stores.
 *
 * Lockout: 5 wrong passwords lock an email for 15 minutes, doubling each time it
 * locks again (capped at 24 h); a correct sign-in, or a day without a wrong try,
 * resets the count. An email with no account is counted by the same code, so
 * the answers never show which emails have one.
 * A reset token is single-use, expires in an hour, and is stored as a hash.
 */
import { randomUUID } from 'node:crypto';
import { collection } from './paths.mjs';
import { hashPassword, verifyPassword, mac, newToken, sha256, seal, unseal } from './crypto.mjs';
import { ROLES } from './policy.mjs';

const users = collection('users.json');
const MAX_FAILS = 5;
const LOCK_MS = 15 * 60 * 1000;
const FORGET_MS = 24 * 3600_000; // a count is dropped this long after its last wrong try or its lock
const RESET_MS = 60 * 60 * 1000;

const normEmail = (e) => String(e || '').trim().toLowerCase();
const byEmail = (email) => [...users.rows.values()].find((u) => u.email === normEmail(email)) || null;

export const count = () => users.rows.size;
export const getUser = (id) => users.rows.get(id) || null;
export const findByEmail = byEmail;

/** What may leave the server about an account: never hashes, secrets or tokens. */
export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id, email: u.email, name: u.name, role: u.role, roleLabel: ROLES[u.role]?.label ?? u.role,
    status: u.status, scope: u.scope ?? null, mfa: Boolean(u.mfa?.enabled),
    mustChangePassword: Boolean(u.mustChangePassword),
    lockedUntil: u.lockedUntil && Date.parse(u.lockedUntil) > Date.now() ? u.lockedUntil : null,
    createdAt: u.createdAt, createdBy: u.createdBy ?? null, lastLoginAt: u.lastLoginAt ?? null,
    passwordChangedAt: u.passwordChangedAt ?? null,
  };
}
export const listUsers = () => [...users.rows.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).map(publicUser);

export function validScope(scope) {
  if (!scope) return null;
  const clean = (xs) => [...new Set((Array.isArray(xs) ? xs : []).map((x) => String(x).trim()).filter(Boolean))].slice(0, 500);
  const s = { brands: clean(scope.brands), categories: clean(scope.categories) };
  return s.brands.length || s.categories.length ? s : null;
}

export async function createUser({ email, name, role, password = null, scope = null, createdBy = null, mustChangePassword = true }) {
  const e = normEmail(email);
  // Internal domains without a dot ("admin@pricelens") are valid here.
  if (!/^[^\s@]+@[^\s@.][^\s@]*$/.test(e)) throw Object.assign(new Error('Enter a valid email address.'), { status: 400 });
  if (byEmail(e)) throw Object.assign(new Error('An account with this email already exists.'), { status: 409 });
  if (!ROLES[role]) throw Object.assign(new Error('Unknown role.'), { status: 400 });
  const now = new Date().toISOString();
  const u = {
    id: randomUUID(), email: e, name: String(name || '').trim().slice(0, 80) || e.split('@')[0], role,
    status: 'active', scope: validScope(scope), passwordHash: password ? await hashPassword(password) : null,
    mustChangePassword: password ? mustChangePassword : true, failedLogins: 0, locks: 0, lockedUntil: null,
    mfa: null, createdAt: now, createdBy, lastLoginAt: null, passwordChangedAt: password ? now : null,
  };
  users.rows.set(u.id, u);
  await users.flush();
  return u;
}

export async function updateUser(id, patch) {
  const u = getUser(id);
  if (!u) return null;
  if (patch.name != null) u.name = String(patch.name).trim().slice(0, 80) || u.name;
  if (patch.role != null) { if (!ROLES[patch.role]) throw Object.assign(new Error('Unknown role.'), { status: 400 }); u.role = patch.role; }
  if (patch.status != null) { if (!['active', 'disabled'].includes(patch.status)) throw Object.assign(new Error('Unknown status.'), { status: 400 }); u.status = patch.status; }
  if ('scope' in patch) u.scope = validScope(patch.scope);
  await users.flush();
  return u;
}

// Wrong tries for emails with no account, by a keyed hash of the email. Kept on
// disk like the accounts' own counts, or a restart would tell the two apart.
const strangers = collection('signin-misses.json');
export const MAX_STRANGERS = Number(process.env.SIGNIN_MISSES_MAX || 5000);
const spent = (r, now) => now - Math.max(r.lastFailAt || 0, Date.parse(r.lockedUntil) || 0) >= FORGET_MS;
const lockedAt = (r, now) => Boolean(r.lockedUntil) && Date.parse(r.lockedUntil) > now;
let sweptAt = 0;

/** Room for one more: old counts go first, then the oldest that hold no lock. */
function makeRoom(now) {
  if (strangers.rows.size < MAX_STRANGERS && now - sweptAt < 10 * 60_000) return;
  sweptAt = now;
  for (const [id, r] of strangers.rows) if (spent(r, now)) strangers.rows.delete(id);
  if (strangers.rows.size < MAX_STRANGERS) return;
  const oldest = [...strangers.rows.values()].sort((a, b) => lockedAt(a, now) - lockedAt(b, now) || a.lastFailAt - b.lastFailAt);
  for (const r of oldest.slice(0, Math.max(1, Math.ceil(MAX_STRANGERS / 10)))) strangers.rows.delete(r.id);
}
function strangerFor(email, now) {
  const id = mac(`signin:${normEmail(email)}`);
  if (!strangers.rows.has(id)) { makeRoom(now); strangers.rows.set(id, { id, lastFailAt: now }); }
  return strangers.rows.get(id);
}

// Counts are saved just after the answer, both files each time, so an answer
// never waits for a write that only one kind of email needs.
let saving = null;
function saveSoon() {
  saving ??= setTimeout(() => {
    saving = null;
    Promise.all([users.flush(), strangers.flush()]).catch((err) => console.error('[auth] sign-in counts not saved:', err.message));
  }, 100);
}

/** Check a sign-in. Returns { user } or { error: 'invalid' | 'locked' | 'disabled', until?, user? }. Only the caller's log may use `user` of an error. */
export async function checkPassword(email, password) {
  const u = byEmail(email);
  const ok = await verifyPassword(password, u?.passwordHash); // same cost whether or not u exists
  const now = Date.now(), r = u ?? strangerFor(email, now);
  if (lockedAt(r, now)) return { error: 'locked', until: r.lockedUntil, user: u };
  if (!ok) {
    if (spent(r, now)) { r.failedLogins = 0; r.locks = 0; r.lockedUntil = null; }
    r.lastFailAt = now;
    r.failedLogins = (r.failedLogins || 0) + 1;
    const lock = r.failedLogins >= MAX_FAILS;
    if (lock) {
      r.locks = (r.locks || 0) + 1;
      r.lockedUntil = new Date(now + Math.min(LOCK_MS * 2 ** (r.locks - 1), 24 * 3600_000)).toISOString();
      r.failedLogins = 0;
    }
    saveSoon();
    return lock ? { error: 'locked', until: r.lockedUntil, user: u, justLocked: true } : { error: 'invalid', user: u };
  }
  if (u.status !== 'active') return { error: 'disabled', user: u };
  return { user: u };
}

export async function signedIn(u) {
  u.failedLogins = 0; u.locks = 0; u.lockedUntil = null; u.lastLoginAt = new Date().toISOString();
  await users.flush();
}

export async function unlock(id) {
  const u = getUser(id);
  if (!u) return null;
  u.failedLogins = 0; u.locks = 0; u.lockedUntil = null;
  await users.flush();
  return u;
}

export async function setPassword(id, password, { mustChange = false } = {}) {
  const u = getUser(id);
  u.passwordHash = await hashPassword(password);
  u.passwordChangedAt = new Date().toISOString();
  u.mustChangePassword = mustChange;
  u.reset = null;
  await users.flush();
  return u;
}

/** A one-time link to set a password (admin-issued); the raw token is returned once. */
export async function issueReset(id, ms = RESET_MS) {
  const u = getUser(id);
  const token = newToken();
  u.reset = { hash: sha256(token), expiresAt: new Date(Date.now() + ms).toISOString() };
  await users.flush();
  return { token, expiresAt: u.reset.expiresAt };
}
export function userForReset(token) {
  const h = sha256(token);
  const u = [...users.rows.values()].find((x) => x.reset?.hash === h);
  return u && Date.parse(u.reset.expiresAt) > Date.now() && u.status === 'active' ? u : null;
}

// ── Two-factor ──────────────────────────────────────────────
export async function setMfa(id, mfa) {
  const u = getUser(id);
  u.mfa = mfa && { enabled: mfa.enabled, secret: seal(mfa.secret), recovery: mfa.recovery, lastStep: mfa.lastStep ?? null, pending: mfa.pending ?? false };
  await users.flush();
  return u;
}
export const mfaSecret = (u) => (u?.mfa?.secret ? unseal(u.mfa.secret) : null);
export async function saveMfaState(u) { await users.flush(); return u; }

/** Test hook: start from an empty account list. */
export const _reset = () => { users.rows.clear(); strangers.rows.clear(); };
/** Test hook: how many emails without an account are being counted. */
export const _strangers = () => strangers.rows.size;
