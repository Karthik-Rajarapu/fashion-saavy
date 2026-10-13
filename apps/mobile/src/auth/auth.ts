import { authClient } from './auth-client';

/*
 * The app's only entry point to authentication. Screens and the API client use these functions and never touch
 * Better Auth directly, so the rest of the app doesn't depend on its client details (and tests can replace it).
 */

export type AuthUser = { id: string; email: string };

export type AuthSession =
  | { status: 'loading'; user: null }
  | { status: 'signed-in'; user: AuthUser }
  | { status: 'signed-out'; user: null };

/** Why a code request or verification failed. Each maps to a specific message on the sign-in screen. */
export type AuthFailure =
  | { reason: 'invalid-code' | 'expired-code' | 'too-many-attempts' | 'invalid-email' | 'network' | 'unknown' }
  | { reason: 'rate-limited'; retryAfterSeconds: number | null };

export type AuthResult = { ok: true } | ({ ok: false } & AuthFailure);

/** The current session, restored from secure storage on launch and confirmed with the server. */
export function useAuthSession(): AuthSession {
  const session = authClient.useSession();
  if (session.isPending) return { status: 'loading', user: null };
  const user = session.data?.user;
  return user ? { status: 'signed-in', user: { id: user.id, email: user.email } } : { status: 'signed-out', user: null };
}

type ClientError = { status?: number; code?: string } | null | undefined;

function toResult(error: ClientError, retryAfter?: string | null): AuthResult {
  if (!error) return { ok: true };
  if (error.status === 429) {
    const seconds = Number(retryAfter);
    return { ok: false, reason: 'rate-limited', retryAfterSeconds: Number.isFinite(seconds) && seconds > 0 ? seconds : null };
  }
  if (error.code === 'INVALID_OTP') return { ok: false, reason: 'invalid-code' };
  if (error.code === 'OTP_EXPIRED') return { ok: false, reason: 'expired-code' };
  if (error.code === 'TOO_MANY_ATTEMPTS') return { ok: false, reason: 'too-many-attempts' };
  if (error.status === 400) return { ok: false, reason: 'invalid-email' };
  if (!error.status) return { ok: false, reason: 'network' };
  return { ok: false, reason: 'unknown' };
}

async function call(run: (onResponse: (res: Response) => void) => Promise<{ error: ClientError }>): Promise<AuthResult> {
  let retryAfter: string | null = null;
  try {
    const { error } = await run((res) => {
      retryAfter = res.headers.get('x-retry-after');
    });
    return toResult(error, retryAfter);
  } catch {
    return { ok: false, reason: 'network' };
  }
}

/** Asks the server to email a sign-in code. The answer is the same whether or not the address has an account. */
export function requestSignInCode(email: string): Promise<AuthResult> {
  return call((onResponse) =>
    authClient.emailOtp.sendVerificationOtp(
      { email: email.trim(), type: 'sign-in' },
      { onResponse: ({ response }) => onResponse(response) },
    ),
  );
}

/** Verifies the code; on success the session is stored and `useAuthSession` switches to signed-in. */
export function verifySignInCode(email: string, code: string): Promise<AuthResult> {
  return call((onResponse) =>
    authClient.signIn.emailOtp(
      { email: email.trim(), otp: code.trim() },
      { onResponse: ({ response }) => onResponse(response) },
    ),
  );
}

/** Revokes the session on the server and removes it from the device. */
export async function signOut(): Promise<void> {
  try {
    await authClient.signOut();
  } finally {
    // Even if the server can't be reached, re-check: the plugin has cleared the stored session.
    recheckSession();
  }
}

/** The session cookie for API requests (the server derives the user from it). Empty when signed out. */
export function sessionCookie(): Promise<string> {
  return authClient.getCookie();
}

/** Re-validates the session with the server, e.g. after the API rejects it (expired or revoked elsewhere). */
export function recheckSession(): void {
  authClient.$store.notify('$sessionSignal');
}
