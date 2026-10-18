/**
 * Audit log: who did what, when, from where, and whether it worked.
 *
 * Append-only JSON lines (audit.log). Every entry carries a MAC over itself and
 * the previous entry's MAC, keyed by the server secret: editing, deleting or
 * reordering any line breaks the chain from that point, and without the secret
 * the chain cannot be rebuilt to hide it. Each line is flushed to disk before
 * the action is reported done.
 */
import { open, readFile } from 'node:fs/promises';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { authDir } from './paths.mjs';
import { mac } from './crypto.mjs';

const file = () => resolve(authDir(), 'audit.log');
let tail = null; // { seq, mac } of the last entry
let writing = Promise.resolve();

function lastEntry() {
  if (tail) return tail;
  tail = { seq: 0, mac: 'genesis' };
  if (existsSync(file())) {
    const lines = readFileSync(file(), 'utf8').trimEnd().split('\n').filter(Boolean);
    if (lines.length) { const e = JSON.parse(lines[lines.length - 1]); tail = { seq: e.seq, mac: e.mac }; }
  }
  return tail;
}

const body = (e) => JSON.stringify([e.seq, e.at, e.actor, e.action, e.target, e.outcome, e.ip, e.ua, e.details, e.prev]);

/**
 * Record one event. `actor` is a user (or null for the system / an unknown
 * caller); `details` is a small object of facts, never secrets.
 */
export function audit({ actor = null, action, target = null, outcome = 'success', ip = null, ua = null, details = null }) {
  writing = writing.then(async () => {
    const t = lastEntry();
    const e = {
      seq: t.seq + 1, at: new Date().toISOString(),
      actor: actor ? { id: actor.id, email: actor.email, role: actor.role } : null,
      action, target, outcome, ip: ip ? String(ip).slice(0, 64) : null, ua: ua ? String(ua).slice(0, 200) : null,
      details, prev: t.mac,
    };
    e.mac = mac(body(e));
    mkdirSync(dirname(file()), { recursive: true });
    const fh = await open(file(), 'a');
    try { await fh.write(`${JSON.stringify(e)}\n`); await fh.sync(); } finally { await fh.close(); }
    tail = { seq: e.seq, mac: e.mac };
  }).catch((err) => console.error('[audit] write failed:', err.message));
  return writing;
}

async function entries() {
  await writing;
  if (!existsSync(file())) return [];
  return (await readFile(file(), 'utf8')).trimEnd().split('\n').filter(Boolean).map((l) => JSON.parse(l));
}

/** Newest first, filtered. ponytail: reads the whole file; index it when it passes ~100 MB. */
export async function queryAudit({ q = '', action = '', actor = '', outcome = '', since = null, until = null, page = 1, pageSize = 50 } = {}) {
  const needle = String(q).toLowerCase();
  const rows = (await entries()).reverse().filter((e) =>
    (!action || e.action === action || e.action.startsWith(`${action}.`))
    && (!actor || e.actor?.email === actor || e.actor?.id === actor)
    && (!outcome || e.outcome === outcome)
    && (!since || e.at >= since) && (!until || e.at <= until)
    && (!needle || JSON.stringify([e.action, e.actor?.email, e.target, e.details, e.ip]).toLowerCase().includes(needle)));
  return { total: rows.length, page, pageSize, totalPages: Math.ceil(rows.length / pageSize) || 1, items: rows.slice((page - 1) * pageSize, page * pageSize) };
}

/** Walk the chain. ok, or the first entry where it breaks and why. */
export async function verifyAudit() {
  let prev = 'genesis', seq = 0;
  const all = await entries();
  for (const e of all) {
    if (e.seq !== seq + 1) return { ok: false, entries: all.length, brokenAt: e.seq, reason: `entry ${seq + 1} is missing or out of order` };
    if (e.prev !== prev) return { ok: false, entries: all.length, brokenAt: e.seq, reason: 'does not follow the previous entry' };
    if (mac(body(e)) !== e.mac) return { ok: false, entries: all.length, brokenAt: e.seq, reason: 'was altered after it was written' };
    prev = e.mac; seq = e.seq;
  }
  return { ok: true, entries: all.length, lastAt: all.at(-1)?.at ?? null };
}

export const _reset = () => { tail = null; };
