import { useSyncExternalStore } from 'react';
import type { AuthResult, AuthSession, AuthUser } from '../src/auth/auth';

/**
 * Test stand-in for src/auth/auth.ts (the app's only auth entry point), used with
 *   jest.mock('../src/auth/auth', () => require('../test-support/fake-auth'));
 * Real Better Auth behaviour (codes, expiry, throttling, revocation) is tested against the real server in
 * apps/server/src/http/auth.test.ts; these tests cover the app's handling of each outcome.
 */

export const SESSION_COOKIE = 'better-auth.session_token=test-session';

let session: AuthSession = { status: 'signed-out', user: null };
const listeners = new Set<() => void>();
const set = (next: AuthSession) => {
  session = next;
  listeners.forEach((l) => l());
};

const queued: { request: AuthResult[]; verify: AuthResult[] } = { request: [], verify: [] };

export const fakeAuth = {
  calls: { request: [] as string[], verify: [] as { email: string; code: string }[], signOut: 0 },
  /** When true, the server no longer accepts the session: recheckSession() signs the app out. */
  serverRevoked: false,
  reset({ signedInAs }: { signedInAs?: string } = {}) {
    queued.request = [];
    queued.verify = [];
    this.calls = { request: [], verify: [], signOut: 0 };
    this.serverRevoked = false;
    set(signedInAs ? { status: 'signed-in', user: userFor(signedInAs) } : { status: 'signed-out', user: null });
  },
  setLoading() {
    set({ status: 'loading', user: null });
  },
  /** Queue the outcome of the next code request / verification (default: success). */
  nextRequest(result: AuthResult) {
    queued.request.push(result);
  },
  nextVerify(result: AuthResult) {
    queued.verify.push(result);
  },
};

function userFor(email: string): AuthUser {
  return { id: `user-${email}`, email };
}

export function useAuthSession(): AuthSession {
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    () => session,
  );
}

export async function requestSignInCode(email: string): Promise<AuthResult> {
  fakeAuth.calls.request.push(email);
  return queued.request.shift() ?? { ok: true };
}

export async function verifySignInCode(email: string, code: string): Promise<AuthResult> {
  fakeAuth.calls.verify.push({ email, code });
  const result = queued.verify.shift() ?? { ok: true };
  if (result.ok) set({ status: 'signed-in', user: userFor(email.trim()) });
  return result;
}

export async function signOut(): Promise<void> {
  fakeAuth.calls.signOut += 1;
  set({ status: 'signed-out', user: null });
}

export async function sessionCookie(): Promise<string> {
  return session.status === 'signed-in' ? SESSION_COOKIE : '';
}

export function recheckSession(): void {
  if (fakeAuth.serverRevoked) set({ status: 'signed-out', user: null });
}
