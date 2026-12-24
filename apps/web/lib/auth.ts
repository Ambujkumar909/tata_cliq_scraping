/**
 * Account, sign-in and admin calls. Unlike lib/api.ts these hand errors back
 * with their code (a sign-in screen must tell "locked" from "wrong password"),
 * and never redirect on their own.
 */
import { errorText, OFFLINE, ReaderError } from './messages';

export type Role = 'owner' | 'admin' | 'analyst' | 'reviewer' | 'viewer';
export type Scope = { brands: string[]; categories: string[] } | null;
export interface User {
  id: string; email: string; name: string; role: Role; roleLabel: string; status: 'active' | 'disabled';
  scope: Scope; mfa: boolean; mustChangePassword: boolean; lockedUntil: string | null;
  createdAt: string; createdBy: string | null; lastLoginAt: string | null; passwordChangedAt: string | null;
  activeSessions?: number;
}
export interface Session { ref: string; createdAt: string; lastSeenAt: string; expiresAt: string; remember: boolean; ip: string | null; ua: string | null; current: boolean }
export interface Me { user: User; permissions: string[]; session: Session }
export interface AuditEntry {
  seq: number; at: string; actor: { id: string; email: string; role: Role } | null; action: string;
  target: string | null; outcome: 'success' | 'failure' | 'denied'; ip: string | null; ua: string | null; details: Record<string, unknown> | null;
}
export class AuthError extends ReaderError {
  constructor(message: string, public code: string, public status: number, public data: Record<string, any> = {}) { super(message); }
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method, cache: 'no-store',
      ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}),
    });
  } catch { throw new AuthError(OFFLINE, 'offline', 0); }
  let data: any = null;
  try { data = await res.json(); } catch { /* empty body */ }
  if (!res.ok) throw new AuthError(errorText(data?.error, res.status, data?.message), data?.error || 'error', res.status, data || {});
  return data as T;
}

type SignedIn = { user: User; expiresAt: string; mustChangePassword: boolean };
export const auth = {
  status: () => call<{ setupRequired: boolean }>('GET', '/auth/status'),
  login: (email: string, password: string, remember: boolean) =>
    call<SignedIn | { mfaRequired: true; challenge: string }>('POST', '/auth/login', { email, password, remember }),
  mfa: (challenge: string, code: { code?: string; recoveryCode?: string }) => call<SignedIn>('POST', '/auth/mfa', { challenge, ...code }),
  setup: (b: { code: string; email: string; name: string; password: string }) => call<SignedIn>('POST', '/auth/setup', b),
  reset: (token: string, password: string) => call<{ ok: true; email: string }>('POST', '/auth/reset', { token, password }),
  logout: () => call<{ ok: true }>('POST', '/auth/logout'),
  me: () => call<Me>('GET', '/auth/me'),
  changePassword: (current: string, next: string) => call<{ ok: true; otherSessionsEnded: number }>('POST', '/auth/password', { current, next }),
  mfaEnroll: () => call<{ secret: string; otpauth: string; qrSvg: string }>('POST', '/auth/mfa/enroll'),
  mfaConfirm: (code: string) => call<{ ok: true; recoveryCodes: string[] }>('POST', '/auth/mfa/confirm', { code }),
  mfaDisable: (password: string, code: string) => call<{ ok: true }>('POST', '/auth/mfa/disable', { password, code }),
  sessions: () => call<{ items: Session[] }>('GET', '/auth/sessions'),
  revokeSession: (ref: string) => call<{ ok: true }>('DELETE', `/auth/sessions/${encodeURIComponent(ref)}`),
  revokeOtherSessions: () => call<{ ok: true; ended: number }>('DELETE', '/auth/sessions'),
};

export const admin = {
  users: () => call<{ items: User[] }>('GET', '/admin/users'),
  roles: () => call<{ items: { value: Role; label: string; rank: number; description: string; permissions: string[] }[] }>('GET', '/admin/roles'),
  scopes: () => call<{ brands: string[]; categories: { value: string; label: string }[] }>('GET', '/admin/scopes'),
  invite: (b: { email: string; name: string; role: Role; scope: Scope }) =>
    call<{ user: User; invite: { token: string; expiresAt: string } }>('POST', '/admin/users', b),
  update: (id: string, b: Partial<{ name: string; role: Role; status: 'active' | 'disabled'; scope: Scope }>) => call<{ user: User }>('PATCH', `/admin/users/${id}`, b),
  resetLink: (id: string) => call<{ token: string; expiresAt: string }>('POST', `/admin/users/${id}/reset`),
  unlock: (id: string) => call<{ user: User }>('POST', `/admin/users/${id}/unlock`),
  signOut: (id: string) => call<{ ended: number }>('DELETE', `/admin/users/${id}/sessions`),
  audit: (q: Record<string, string | number>) =>
    call<{ total: number; page: number; totalPages: number; items: AuditEntry[] }>('GET', `/admin/audit?${new URLSearchParams(Object.entries(q).filter(([, v]) => v !== '' && v != null).map(([k, v]) => [k, String(v)]))}`),
  verifyAudit: () => call<{ ok: boolean; entries: number; brokenAt?: number; reason?: string; lastAt?: string }>('GET', '/admin/audit/verify'),
};

/** A link someone can open to set their password (invite or reset). */
export const setPasswordLink = (token: string, invite = false) =>
  `${window.location.origin}/reset?token=${encodeURIComponent(token)}${invite ? '&invite=1' : ''}`;
