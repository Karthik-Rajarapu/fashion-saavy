import { AsyncLocalStorage } from 'node:async_hooks';
import { betterAuth, type BetterAuthOptions } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { emailOTP } from 'better-auth/plugins/email-otp';
import { expo } from '@better-auth/expo';
import type { Db } from '../../platform/db/client';
import { EmailDeliveryError, maskEmail, type EmailSender } from '../../platform/email/email-sender';
import * as schema from './infrastructure/schema';

/** Auth routes live under the versioned API (ARCHITECTURE.md §8). */
export const AUTH_BASE_PATH = '/v1/auth';

/**
 * The client IP for rate limiting. The HTTP layer overwrites this header with the connection's address on every
 * request, so a client can't choose its own rate-limit bucket (see routes/auth.ts).
 */
export const CLIENT_IP_HEADER = 'x-fashion-saavy-client-ip';

export const SIGN_IN_CODE = {
  length: 6,
  expiresInSeconds: 5 * 60,
  /** Wrong guesses allowed per code; the code is then invalidated and a new one must be requested. */
  allowedAttempts: 3,
} as const;

export const AUTH_RATE_LIMITS = {
  /** Code requests per client IP. */
  sendCode: { window: 60, max: 3 },
  /** Code verification attempts per client IP (on top of the per-code attempt limit). */
  verifyCode: { window: 60, max: 10 },
} as const;

const DAY = 24 * 60 * 60;

/** The response to a code request whose email could not be handed to the provider. Deliberately generic. */
export const CODE_DELIVERY_FAILED = {
  code: 'CODE_DELIVERY_FAILED',
  message: "We couldn't send your code right now. Try again in a few minutes.",
} as const;

/** Per request: did sending the sign-in code fail? Set by the delivery callback, read by handleAuthRequest. */
const codeDelivery = new AsyncLocalStorage<{ failed: boolean }>();

type Options = { db: Db; secret: string; emailSender: EmailSender; appScheme: string };

export function authOptions({ db, secret, emailSender, appScheme }: Options) {
  return {
    appName: 'Fashion Saavy',
    secret,
    basePath: AUTH_BASE_PATH,
    database: drizzleAdapter(db, { provider: 'pg', schema }),
    // Email codes are the only sign-in method (passwords and social sign-in are off by default).
    session: {
      expiresIn: 30 * DAY,
      // A session used within its last day is extended; sign-out deletes it server-side immediately.
      updateAge: DAY,
    },
    // The native app (via @better-auth/expo) and local Expo development are the only clients.
    trustedOrigins: [`${appScheme}://`, 'exp://'],
    rateLimit: {
      // Off by default outside production in Better Auth; always on here.
      enabled: true,
      // Survives restarts and isn't per-process.
      storage: 'database',
      customRules: {
        '/email-otp/send-verification-otp': AUTH_RATE_LIMITS.sendCode,
        '/sign-in/email-otp': AUTH_RATE_LIMITS.verifyCode,
      },
    },
    advanced: {
      // Owner columns are UUIDs (garments.owner_id).
      database: { generateId: 'uuid' },
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    telemetry: { enabled: false },
    plugins: [
      expo(),
      emailOTP({
        otpLength: SIGN_IN_CODE.length,
        expiresIn: SIGN_IN_CODE.expiresInSeconds,
        allowedAttempts: SIGN_IN_CODE.allowedAttempts,
        // Only a hash is stored; a database leak doesn't reveal live codes.
        storeOTP: 'hashed',
        // Unknown emails get an account on first successful verification, so the response to a code request is
        // the same for known and unknown addresses (no account enumeration).
        disableSignUp: false,
        rateLimit: AUTH_RATE_LIMITS.sendCode,
        async sendVerificationOTP({ email, otp, type }) {
          if (type !== 'sign-in') return; // only sign-in codes are used
          // Awaited so a failed send is never reported as sent. Known and unknown addresses both reach this point
          // (sign-up is on), so waiting for the provider doesn't reveal whether an account exists.
          try {
            await emailSender.sendSignInCode({ to: email, code: otp, expiresInMinutes: SIGN_IN_CODE.expiresInSeconds / 60 });
          } catch (error) {
            // Better Auth would swallow a thrown error and still answer success; flag it for handleAuthRequest.
            const store = codeDelivery.getStore();
            if (store) store.failed = true;
            // Only the masked address and sanitized diagnostics: never the code, body, credentials or provider text.
            const diagnostics = error instanceof EmailDeliveryError ? error.diagnostics : { category: 'unexpected_error' };
            console.error('Sign-in code delivery failed', { to: maskEmail(email), ...diagnostics });
          }
        },
      }),
    ],
  } satisfies BetterAuthOptions;
}

export function createAuth(options: Options) {
  return betterAuth(authOptions(options));
}

export type Auth = ReturnType<typeof createAuth>;

/**
 * Runs a request through Better Auth. When a code request's email couldn't be handed to the provider, the client
 * gets a generic 503 instead of Better Auth's success. The code already stored is unusable: nobody received it,
 * only its hash is kept, and it expires.
 */
export async function handleAuthRequest(auth: Auth, request: Request): Promise<Response> {
  const delivery = { failed: false };
  const response = await codeDelivery.run(delivery, () => auth.handler(request));
  if (!delivery.failed) return response;
  return Response.json(CODE_DELIVERY_FAILED, { status: 503 });
}
