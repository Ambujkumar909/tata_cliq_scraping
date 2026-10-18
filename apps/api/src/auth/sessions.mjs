/**
 * Sessions. The browser holds a random 256-bit token (httpOnly cookie, set by
 * the web server); only its SHA-256 is stored, so the sessions file cannot be
 * replayed. A session ends at its absolute limit or after idling, whichever
 * comes first; "remember this device" lengthens both.
 *
 * Two-step sign-in: a correct password with 2FA on yields a challenge (single
 * use, 5 minutes, 5 tries), never a session.
 */
import { randomUUID } from 'node:crypto';
import { collection } from './paths.mjs';
import { newToken, sha256 } from './crypto.mjs';

const sessions = collection('sessions.json');
const H = 3600_000;
export const POLICY = {
  normal: { idleMs: 2 * H, absoluteMs: 12 * H },
  remember: { idleMs: 7 * 24 * H, absoluteMs: 30 * 24 * H },
};
const TOUCH_EVERY_MS = 60_000; // persist last-seen at most once a minute per session

const live = (s, now = Date.now()) => s && Date.parse(s.expiresAt) > now && now - Date.parse(s.lastSeenAt) < s.idleMs;

export async function createSession(user, { remember = false, ip = null, ua = null } = {}) {
  const p = remember ? POLICY.remember : POLICY.normal;
  const token = newToken(), now = Date.now();
  const s = {
    id: sha256(token), ref: randomUUID(), userId: user.id, remember,
    createdAt: new Date(now).toISOString(), lastSeenAt: new Date(now).toISOString(),
    expiresAt: new Date(now + p.absoluteMs).toISOString(), idleMs: p.idleMs,
    ip: ip ? String(ip).slice(0, 64) : null, ua: ua ? String(ua).slice(0, 200) : null,
  };
  sessions.rows.set(s.id, s);
  await sessions.flush();
  return { token, session: s };
}

/** The live session for a token, or null; refreshes its idle clock. */
export function sessionFor(token, now = Date.now()) {
  if (!token) return null;
  const s = sessions.rows.get(sha256(token));
  if (!live(s, now)) return null;
  if (now - Date.parse(s.lastSeenAt) > TOUCH_EVERY_MS) { s.lastSeenAt = new Date(now).toISOString(); sessions.flush().catch(() => {}); }
  return s;
}

/** A session as its owner may see it: `ref` names it; the hashed token never leaves. */
export const publicSession = (s, currentId = null) => ({
  ref: s.ref, createdAt: s.createdAt, lastSeenAt: s.lastSeenAt, expiresAt: s.expiresAt,
  remember: s.remember, ip: s.ip, ua: s.ua, current: s.id === currentId,
});
export const sessionsOf = (userId) => [...sessions.rows.values()].filter((s) => s.userId === userId && live(s))
  .sort((a, b) => b.lastSeenAt.localeCompare(a.lastSeenAt));

export async function revoke(id) {
  const had = sessions.rows.delete(id);
  if (had) await sessions.flush();
  return had;
}
export async function revokeRef(userId, ref) {
  const s = [...sessions.rows.values()].find((x) => x.userId === userId && x.ref === ref);
  return s ? revoke(s.id) : false;
}
export async function revokeAll(userId, { except = null } = {}) {
  let n = 0;
  for (const [id, s] of sessions.rows) if (s.userId === userId && id !== except) { sessions.rows.delete(id); n++; }
  if (n) await sessions.flush();
  return n;
}
/** Drop expired sessions (called on boot and hourly). */
export async function sweep(now = Date.now()) {
  let n = 0;
  for (const [id, s] of sessions.rows) if (!live(s, now)) { sessions.rows.delete(id); n++; }
  if (n) await sessions.flush();
  return n;
}

// ── 2FA challenge (memory only: a restart simply asks for the password again)
const challenges = new Map(); // sha256(token) -> { userId, remember, expiresAt, tries }
export function issueChallenge(user, { remember = false } = {}) {
  const token = newToken();
  challenges.set(sha256(token), { userId: user.id, remember, expiresAt: Date.now() + 5 * 60_000, tries: 0 });
  return token;
}
/** The pending challenge for a token; counts a try. null when expired or exhausted. */
export function takeChallenge(token) {
  const key = sha256(token || '');
  const c = challenges.get(key);
  if (!c || c.expiresAt < Date.now() || c.tries >= 5) { challenges.delete(key); return null; }
  c.tries++;
  return { ...c, done: () => challenges.delete(key) };
}

export const _reset = () => { sessions.rows.clear(); challenges.clear(); };
