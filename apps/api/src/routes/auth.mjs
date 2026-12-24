/**
 * Sign-in, sign-out and the signed-in user's own account.
 *
 * Nothing here says whether an email has an account: a wrong email and a wrong
 * password get the same answer in the same time, and an email locks after the
 * same tries, for as long, whether or not it has an account. The session token is handed to the web
 * server only, which keeps it in an httpOnly cookie (apps/web/app/api).
 */
import { randomBytes } from 'node:crypto';
import QR from 'qrcode';
import { audit } from '../auth/audit.mjs';
import { permissionsOf } from '../auth/policy.mjs';
import {
  count, createUser, checkPassword, signedIn, publicUser, setPassword, getUser, userForReset,
  setMfa, mfaSecret, saveMfaState,
} from '../auth/users.mjs';
import {
  createSession, publicSession, sessionsOf, revoke, revokeRef, revokeAll, issueChallenge, takeChallenge,
} from '../auth/sessions.mjs';
import { passwordProblems, verifyPassword, newTotpSecret, totpStep, newRecoveryCodes, sha256 } from '../auth/crypto.mjs';

// First run: whoever reads the server log holds the setup code, so nobody who
// merely reaches the page can claim the owner account.
let setupCode = null;
export function setupCodeIfNeeded() {
  if (count() > 0) return null;
  setupCode ??= randomBytes(6).toString('hex').toUpperCase().replace(/(.{4})(?=.)/g, '$1-');
  return setupCode;
}

/**
 * First boot with SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD set: an owner account
 * from config instead of the setup screen. Only while there are no users, so it
 * can never overwrite or re-arm an account. The password was chosen by whoever
 * wrote the config, so it skips the policy once and must be changed at the
 * first sign-in (the API refuses everything else until it is).
 */
export async function seedOwnerFromEnv(env = process.env) {
  if (count() > 0 || !env.SEED_ADMIN_EMAIL || !env.SEED_ADMIN_PASSWORD) return null;
  const user = await createUser({ email: env.SEED_ADMIN_EMAIL, name: env.SEED_ADMIN_NAME || 'Super Admin', role: 'owner', password: env.SEED_ADMIN_PASSWORD, mustChangePassword: true });
  audit({ actor: user, action: 'auth.seed', target: user.email, details: { role: 'owner', mustChangePassword: true } });
  return user;
}

// Sign-in attempts per address, in a sliding 15-minute window. Attempts per
// email are counted in users.mjs.
const WINDOW = 15 * 60_000;
const attempts = new Map();
const MAX_KEYS = 10_000;
function tooMany(key, max) {
  const now = Date.now(), list = (attempts.get(key) || []).filter((t) => now - t < WINDOW);
  if (list.length) attempts.set(key, list); else attempts.delete(key);
  return list.length >= max;
}
function note(key) {
  if (attempts.size >= MAX_KEYS) for (const [k, list] of attempts) if (!list.length || Date.now() - list.at(-1) >= WINDOW) attempts.delete(k);
  attempts.set(key, [...(attempts.get(key) || []), Date.now()]);
}

export const ctx = (req) => ({ ip: req.headers['x-pricelens-ip'] || req.ip, ua: req.headers['x-pricelens-ua'] || null });
const INVALID = { error: 'invalid_credentials', message: 'Email or password is incorrect.' };
const minutesLeft = (until) => Math.max(1, Math.ceil((Date.parse(until) - Date.now()) / 60_000));

async function startSession(req, user, remember) {
  await signedIn(user);
  const { token, session } = await createSession(user, { remember, ...ctx(req) });
  audit({ actor: user, action: 'auth.login', outcome: 'success', ...ctx(req), details: { remember, mfa: Boolean(user.mfa?.enabled) } });
  return { session: token, expiresAt: session.expiresAt, user: publicUser(user), mustChangePassword: Boolean(user.mustChangePassword) };
}

export default async function authRoutes(fastify) {
  fastify.get('/auth/status', async () => ({ setupRequired: count() === 0 }));

  fastify.post('/auth/setup', async (req, reply) => {
    const { code, email, name, password } = req.body || {};
    if (count() > 0) return reply.code(409).send({ error: 'already_set_up', message: 'This workspace already has an owner. Sign in instead.' });
    if (tooMany(`setup:${ctx(req).ip}`, 10)) return reply.code(429).send({ error: 'too_many', message: 'Too many attempts. Wait 15 minutes.' });
    note(`setup:${ctx(req).ip}`);
    if (!setupCode || String(code || '').trim().toUpperCase() !== setupCode) {
      audit({ action: 'auth.setup', outcome: 'failure', ...ctx(req), details: { reason: 'wrong setup code' } });
      return reply.code(403).send({ error: 'bad_setup_code', message: 'That setup code is not right. It is printed in the server log.' });
    }
    const problems = passwordProblems(password, { email, name });
    if (problems.length) return reply.code(400).send({ error: 'weak_password', message: problems[0], problems });
    const user = await createUser({ email, name, role: 'owner', password, mustChangePassword: false });
    setupCode = null;
    audit({ actor: user, action: 'auth.setup', target: user.email, ...ctx(req) });
    return startSession(req, user, false);
  });

  fastify.post('/auth/login', async (req, reply) => {
    const { email, password, remember = false } = req.body || {};
    const { ip } = ctx(req);
    const who = String(email || '').trim().toLowerCase();
    if (!who || !password) return reply.code(400).send({ error: 'missing', message: 'Enter your email and password.' });
    if (tooMany(`ip:${ip}`, 30)) {
      audit({ action: 'auth.login', target: who.slice(0, 254), outcome: 'failure', ...ctx(req), details: { reason: 'rate limited' } });
      return reply.code(429).send({ error: 'too_many', message: 'Too many attempts. Try again in 15 minutes.' });
    }
    const r = await checkPassword(who, password);
    if (r.error) {
      note(`ip:${ip}`);
      audit({ actor: r.user ?? null, action: 'auth.login', target: who.slice(0, 254), outcome: 'failure', ...ctx(req), details: { reason: r.error, ...(r.justLocked ? { locked: r.until } : {}) } });
      if (r.error === 'locked') return reply.code(423).send({ error: 'locked', until: r.until, message: `Too many attempts. Sign-in with this email is locked for ${minutesLeft(r.until)} more minute${minutesLeft(r.until) === 1 ? '' : 's'}.` });
      if (r.error === 'disabled') return reply.code(403).send({ error: 'disabled', message: 'This account is disabled. Ask an admin to restore it.' });
      return reply.code(401).send(INVALID);
    }
    if (r.user.mfa?.enabled) {
      return { mfaRequired: true, challenge: issueChallenge(r.user, { remember: Boolean(remember) }) };
    }
    return startSession(req, r.user, Boolean(remember));
  });

  fastify.post('/auth/mfa', async (req, reply) => {
    const { challenge, code = '', recoveryCode = '' } = req.body || {};
    const c = takeChallenge(challenge);
    if (!c) return reply.code(401).send({ error: 'challenge_expired', message: 'That sign-in expired. Enter your password again.' });
    const user = getUser(c.userId);
    if (!user || user.status !== 'active') { c.done(); return reply.code(401).send({ error: 'challenge_expired', message: 'That sign-in expired. Enter your password again.' }); }
    let ok = false, used = null;
    if (recoveryCode) {
      const h = sha256(String(recoveryCode).trim().toUpperCase());
      const i = (user.mfa.recovery || []).indexOf(h);
      if (i >= 0) { user.mfa.recovery.splice(i, 1); ok = true; used = 'recovery code'; }
    } else {
      const step = totpStep(mfaSecret(user), code);
      // A code is accepted once: a step at or before the last one used is a replay.
      if (step != null && (user.mfa.lastStep == null || step > user.mfa.lastStep)) { user.mfa.lastStep = step; ok = true; used = 'authenticator'; }
    }
    if (!ok) {
      audit({ actor: user, action: 'auth.mfa', outcome: 'failure', ...ctx(req) });
      return reply.code(401).send({ error: 'bad_code', message: recoveryCode ? 'That recovery code is not valid.' : 'That code is not right. Codes change every 30 seconds.' });
    }
    c.done();
    await saveMfaState(user);
    audit({ actor: user, action: 'auth.mfa', ...ctx(req), details: { with: used, recoveryLeft: user.mfa.recovery.length } });
    return startSession(req, user, c.remember);
  });

  fastify.post('/auth/reset', async (req, reply) => {
    const { token, password } = req.body || {};
    const user = userForReset(token);
    if (!user) return reply.code(400).send({ error: 'link_expired', message: 'This link has expired or was already used. Ask an admin for a new one.' });
    const problems = passwordProblems(password, user);
    if (problems.length) return reply.code(400).send({ error: 'weak_password', message: problems[0], problems });
    await setPassword(user.id, password);
    await revokeAll(user.id);
    audit({ actor: user, action: 'auth.password.reset', ...ctx(req) });
    return { ok: true, email: user.email };
  });

  // ── Signed in ─────────────────────────────────────────────
  fastify.post('/auth/logout', async (req) => {
    await revoke(req.session.id);
    audit({ actor: req.user, action: 'auth.logout', ...ctx(req) });
    return { ok: true };
  });

  fastify.get('/auth/me', async (req) => ({
    user: publicUser(req.user),
    permissions: permissionsOf(req.user.role),
    session: publicSession(req.session, req.session.id),
  }));

  fastify.post('/auth/password', async (req, reply) => {
    const { current, next } = req.body || {};
    if (!(await verifyPassword(current, req.user.passwordHash))) {
      audit({ actor: req.user, action: 'auth.password.change', outcome: 'failure', ...ctx(req), details: { reason: 'wrong current password' } });
      return reply.code(400).send({ error: 'wrong_password', message: 'Your current password is not right.' });
    }
    if (current === next) return reply.code(400).send({ error: 'same_password', message: 'Choose a password you have not used here.' });
    const problems = passwordProblems(next, req.user);
    if (problems.length) return reply.code(400).send({ error: 'weak_password', message: problems[0], problems });
    await setPassword(req.user.id, next);
    const ended = await revokeAll(req.user.id, { except: req.session.id });
    audit({ actor: req.user, action: 'auth.password.change', ...ctx(req), details: { otherSessionsEnded: ended } });
    return { ok: true, otherSessionsEnded: ended };
  });

  fastify.post('/auth/mfa/enroll', async (req, reply) => {
    if (req.user.mfa?.enabled) return reply.code(409).send({ error: 'already_on', message: 'Two-factor sign-in is already on.' });
    const secret = newTotpSecret();
    await setMfa(req.user.id, { enabled: false, pending: true, secret, recovery: [] });
    const label = encodeURIComponent(`PriceLens:${req.user.email}`);
    const otpauth = `otpauth://totp/${label}?secret=${secret}&issuer=PriceLens&algorithm=SHA1&digits=6&period=30`;
    return { secret, otpauth, qrSvg: await QR.toString(otpauth, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' }) };
  });

  fastify.post('/auth/mfa/confirm', async (req, reply) => {
    const u = req.user;
    if (!u.mfa?.pending) return reply.code(409).send({ error: 'not_enrolling', message: 'Start setting up two-factor sign-in first.' });
    const step = totpStep(mfaSecret(u), req.body?.code);
    if (step == null) return reply.code(400).send({ error: 'bad_code', message: 'That code is not right. Check the time on your phone is set automatically.' });
    const codes = newRecoveryCodes();
    await setMfa(u.id, { enabled: true, secret: mfaSecret(u), recovery: codes.map((c) => sha256(c)), lastStep: step });
    audit({ actor: u, action: 'auth.mfa.enable', ...ctx(req) });
    return { ok: true, recoveryCodes: codes };
  });

  fastify.post('/auth/mfa/disable', async (req, reply) => {
    const u = req.user;
    if (!u.mfa?.enabled) return { ok: true };
    const pwOk = await verifyPassword(req.body?.password, u.passwordHash);
    const step = totpStep(mfaSecret(u), req.body?.code);
    if (!pwOk || step == null) {
      audit({ actor: u, action: 'auth.mfa.disable', outcome: 'failure', ...ctx(req) });
      return reply.code(400).send({ error: 'not_confirmed', message: 'Enter your password and a current code to turn this off.' });
    }
    await setMfa(u.id, null);
    audit({ actor: u, action: 'auth.mfa.disable', ...ctx(req) });
    return { ok: true };
  });

  fastify.get('/auth/sessions', async (req) => ({ items: sessionsOf(req.user.id).map((s) => publicSession(s, req.session.id)) }));

  fastify.delete('/auth/sessions/:id', async (req, reply) => {
    const ok = await revokeRef(req.user.id, req.params.id);
    if (!ok) return reply.code(404).send({ error: 'session_not_found', message: 'That session has already ended.' });
    audit({ actor: req.user, action: 'auth.session.revoke', target: req.params.id, ...ctx(req) });
    return { ok: true };
  });

  fastify.delete('/auth/sessions', async (req) => {
    const n = await revokeAll(req.user.id, { except: req.session.id });
    audit({ actor: req.user, action: 'auth.session.revoke_all', ...ctx(req), details: { ended: n } });
    return { ok: true, ended: n };
  });
}

