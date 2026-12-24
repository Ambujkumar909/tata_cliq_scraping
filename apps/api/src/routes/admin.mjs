/**
 * User management and the audit log, for admins.
 *
 * Accounts are disabled, never deleted: the audit log keeps pointing at real
 * people. Nobody can grant a role above their own, demote or disable
 * themselves, or remove the last active owner.
 */
import { audit, queryAudit, verifyAudit } from '../auth/audit.mjs';
import { ROLES, mayManage, permissionsOf } from '../auth/policy.mjs';
import { listUsers, createUser, updateUser, getUser, publicUser, issueReset, unlock } from '../auth/users.mjs';
import { revokeAll, sessionsOf } from '../auth/sessions.mjs';
import { ctx } from './auth.mjs';
import { store } from '../store.mjs';
import { asSystem } from '../auth/context.mjs';
import { CATEGORY_LABELS } from '../export/rows.mjs';
import { GARMENT_RULES } from '../lib/taxonomy.mjs';

const INVITE_MS = 72 * 3600_000;
const fail = (reply, status, error, message) => reply.code(status).send({ error, message });
const activeOwners = () => listUsers().filter((u) => u.role === 'owner' && u.status === 'active');

export default async function adminRoutes(fastify) {
  fastify.get('/admin/users', async () => ({
    items: listUsers().map((u) => ({ ...u, activeSessions: sessionsOf(u.id).length })),
  }));

  fastify.get('/admin/roles', async () => ({
    items: Object.entries(ROLES).map(([value, r]) => ({ value, ...r, permissions: permissionsOf(value) })),
  }));

  // What a scope can name: every brand and category in the data, unfiltered.
  fastify.get('/admin/scopes', async () => asSystem(() => ({
    brands: [...store.brands.keys()].filter(Boolean).sort((a, b) => a.localeCompare(b)),
    // Every product type the software recognises (taxonomy), labelled the way the export labels them.
    categories: [...new Set(GARMENT_RULES.map(([type]) => type))].map((value) => ({ value, label: CATEGORY_LABELS[value] ?? value.replace(/w/g, (c) => c.toUpperCase()) }))
      .sort((a, b) => a.label.localeCompare(b.label)).concat({ value: 'unclassified', label: 'Uncategorised' }),
  })));

  fastify.post('/admin/users', async (req, reply) => {
    const { email, name, role = 'viewer', scope = null } = req.body || {};
    if (!mayManage(req.user, role)) return fail(reply, 403, 'forbidden', `You cannot create ${ROLES[role]?.label ?? role} accounts.`);
    let user;
    try {
      user = await createUser({ email, name, role, scope, createdBy: req.user.email });
    } catch (err) {
      if (!err.status) throw err; // not one of our own messages: the error handler answers
      return fail(reply, err.status, 'invalid', err.message);
    }
    const invite = await issueReset(user.id, INVITE_MS);
    audit({ actor: req.user, action: 'user.create', target: user.email, ...ctx(req), details: { role, scope: user.scope } });
    return reply.code(201).send({ user: publicUser(user), invite });
  });

  fastify.patch('/admin/users/:id', async (req, reply) => {
    const target = getUser(req.params.id);
    if (!target) return fail(reply, 404, 'user_not_found', 'No such user.');
    const patch = req.body || {};
    if (!mayManage(req.user, target.role)) return fail(reply, 403, 'forbidden', `You cannot change ${ROLES[target.role].label} accounts.`);
    if (patch.role && !mayManage(req.user, patch.role)) return fail(reply, 403, 'forbidden', `You cannot grant the ${ROLES[patch.role]?.label ?? patch.role} role.`);
    const self = target.id === req.user.id;
    if (self && ((patch.role && patch.role !== target.role) || patch.status === 'disabled' || 'scope' in patch)) {
      return fail(reply, 400, 'self_change', 'You cannot change your own role, access or status. Ask another admin.');
    }
    const losingOwner = target.role === 'owner' && ((patch.role && patch.role !== 'owner') || patch.status === 'disabled');
    if (losingOwner && activeOwners().length <= 1) return fail(reply, 400, 'last_owner', 'This is the only owner. Make someone else an owner first.');

    const before = publicUser(target);
    let user;
    try {
      user = await updateUser(target.id, patch);
    } catch (err) {
      if (!err.status) throw err; // not one of our own messages: the error handler answers
      return fail(reply, err.status, 'invalid', err.message);
    }
    // Less access, or none: their open sessions end now, not when they next idle out.
    const narrowed = (patch.role && ROLES[patch.role].rank < ROLES[before.role].rank) || patch.status === 'disabled' || 'scope' in patch;
    const ended = narrowed ? await revokeAll(user.id) : 0;
    const after = publicUser(user);
    const changed = Object.fromEntries(['name', 'role', 'status', 'scope'].filter((k) => JSON.stringify(before[k]) !== JSON.stringify(after[k])).map((k) => [k, { from: before[k], to: after[k] }]));
    audit({ actor: req.user, action: 'user.update', target: user.email, ...ctx(req), details: { changed, sessionsEnded: ended } });
    return { user: after };
  });

  fastify.post('/admin/users/:id/reset', async (req, reply) => {
    const target = getUser(req.params.id);
    if (!target) return fail(reply, 404, 'user_not_found', 'No such user.');
    if (!mayManage(req.user, target.role)) return fail(reply, 403, 'forbidden', `You cannot reset ${ROLES[target.role].label} accounts.`);
    const link = await issueReset(target.id);
    audit({ actor: req.user, action: 'user.reset_link', target: target.email, ...ctx(req) });
    return link;
  });

  fastify.post('/admin/users/:id/unlock', async (req, reply) => {
    const target = getUser(req.params.id);
    if (!target) return fail(reply, 404, 'user_not_found', 'No such user.');
    if (!mayManage(req.user, target.role)) return fail(reply, 403, 'forbidden', `You cannot unlock ${ROLES[target.role].label} accounts.`);
    await unlock(target.id);
    audit({ actor: req.user, action: 'user.unlock', target: target.email, ...ctx(req) });
    return { user: publicUser(getUser(target.id)) };
  });

  fastify.delete('/admin/users/:id/sessions', async (req, reply) => {
    const target = getUser(req.params.id);
    if (!target) return fail(reply, 404, 'user_not_found', 'No such user.');
    if (!mayManage(req.user, target.role)) return fail(reply, 403, 'forbidden', `You cannot sign out ${ROLES[target.role].label} accounts.`);
    const ended = await revokeAll(target.id);
    audit({ actor: req.user, action: 'user.sessions.revoke', target: target.email, ...ctx(req), details: { ended } });
    return { ended };
  });

  fastify.get('/admin/audit', async (req) => {
    const { q, action, actor, outcome, since, until } = req.query;
    return queryAudit({ q, action, actor, outcome, since, until,
      page: Math.max(1, Number(req.query.page) || 1), pageSize: Math.min(200, Math.max(1, Number(req.query.pageSize) || 50)) });
  });

  fastify.get('/admin/audit/verify', async (req) => {
    const r = await verifyAudit();
    audit({ actor: req.user, action: 'audit.verify', outcome: r.ok ? 'success' : 'failure', ...ctx(req), details: r });
    return r;
  });
}
