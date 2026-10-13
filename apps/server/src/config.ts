import { randomBytes } from 'node:crypto';
import { z } from 'zod';

const EnvSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().int().positive().default(3000),
  /** Root for the embedded database, locally stored photos and the development email outbox. */
  DATA_DIR: z.string().min(1).default('.data'),
  /** HMAC secret for signed upload and read URLs. */
  STORAGE_SIGNING_SECRET: z.string().min(32).optional(),
  /** Better Auth secret: signs session cookies and hashes stored codes. Must stay stable across restarts. */
  BETTER_AUTH_SECRET: z.string().min(32).optional(),
  /** How sign-in codes are delivered. Required, so nobody ends up on the development outbox by accident. */
  EMAIL_PROVIDER: z.string().optional(),
  /** Resend API key (server only). Checked without echoing its value. */
  RESEND_API_KEY: z.string().optional(),
  /** Sender of sign-in emails: "Name <address>" or a bare address, on a domain verified in Resend. */
  AUTH_EMAIL_FROM: z.string().optional(),
  /** Renamed to EMAIL_PROVIDER. Rejected so stale configs fail loudly. */
  EMAIL_DELIVERY: z.string().optional(),
  /** Removed: identity now comes only from a verified session. Rejected so stale configs fail loudly. */
  DEV_AUTH: z.string().optional(),
});

export type EmailConfig = { provider: 'dev-outbox' } | { provider: 'resend'; apiKey: string; from: string };

export type Config = {
  nodeEnv: 'development' | 'test' | 'production';
  port: number;
  dataDir: string;
  signingSecret: string;
  authSecret: string;
  email: EmailConfig;
};

/** Resend's shared test sender: it only delivers to the Resend account owner's own address. */
const RESEND_TEST_SENDER = 'onboarding@resend.dev';

/** The address in "Name <address>" or a bare address; null when it isn't one of those shapes. */
function senderAddress(from: string): string | null {
  const match = /^\s*(?:[^<>]*<([^<>\s]+)>|([^<>\s]+))\s*$/.exec(from);
  const address = match?.[1] ?? match?.[2];
  return address && z.email().safeParse(address).success ? address.toLowerCase() : null;
}

function loadEmailConfig(env: z.infer<typeof EnvSchema>): EmailConfig {
  if (env.EMAIL_DELIVERY !== undefined) {
    throw new Error('EMAIL_DELIVERY has been renamed to EMAIL_PROVIDER. Update your .env (see apps/server/.env.example).');
  }
  if (env.EMAIL_PROVIDER === 'dev-outbox') return { provider: 'dev-outbox' };
  if (env.EMAIL_PROVIDER !== 'resend') {
    throw new Error('EMAIL_PROVIDER must be "dev-outbox" (local development) or "resend". See apps/server/.env.example.');
  }

  // Error messages here never include the values themselves.
  const apiKey = env.RESEND_API_KEY?.trim();
  if (!apiKey) throw new Error('RESEND_API_KEY is required when EMAIL_PROVIDER is "resend".');
  if (!apiKey.startsWith('re_')) throw new Error('RESEND_API_KEY does not look like a Resend API key (they start with "re_").');

  const from = env.AUTH_EMAIL_FROM?.trim();
  if (!from) throw new Error('AUTH_EMAIL_FROM is required when EMAIL_PROVIDER is "resend".');
  const address = senderAddress(from);
  if (!address) throw new Error('AUTH_EMAIL_FROM must be an email address, optionally as "Name <address>".');
  if (env.NODE_ENV === 'production' && address === RESEND_TEST_SENDER) {
    throw new Error(`AUTH_EMAIL_FROM can't be Resend's test sender (${RESEND_TEST_SENDER}) in production; use a verified domain.`);
  }
  return { provider: 'resend', apiKey, from };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  const parsed = EnvSchema.parse(env);

  if (parsed.DEV_AUTH !== undefined) {
    throw new Error('DEV_AUTH has been removed: sign in with an email code instead. Delete it from your .env.');
  }

  const email = loadEmailConfig(parsed);

  if (parsed.NODE_ENV === 'production') {
    // The development outbox must never stand in for delivery: it would leave real users unable to sign in.
    if (email.provider === 'dev-outbox') {
      throw new Error("Production can't use the development email outbox. Set EMAIL_PROVIDER=resend with its credentials.");
    }
    // Email can be configured, but the embedded database and local-disk photo storage are development stand-ins.
    throw new Error('Production is not supported yet: no production database or object storage adapter exists.');
  }

  if (!parsed.BETTER_AUTH_SECRET) {
    throw new Error('BETTER_AUTH_SECRET is required (at least 32 characters). See apps/server/.env.example.');
  }

  let signingSecret = parsed.STORAGE_SIGNING_SECRET;
  if (!signingSecret) {
    // Acceptable in development only: signed URLs simply stop working after a restart, and clients refetch.
    signingSecret = randomBytes(32).toString('hex');
    console.warn('STORAGE_SIGNING_SECRET is not set; using a random secret for this process.');
  }

  return {
    nodeEnv: parsed.NODE_ENV,
    port: parsed.PORT,
    dataDir: parsed.DATA_DIR,
    signingSecret,
    authSecret: parsed.BETTER_AUTH_SECRET,
    email,
  };
}
