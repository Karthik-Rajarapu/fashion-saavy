import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { CODE_DELIVERY_FAILED } from '../modules/identity';
import { createResendSender, type ResendEmails } from '../platform/email/resend-sender';
import { createTestServer } from '../test/harness';

// Real Better Auth and Postgres, with the real Resend adapter over a fake transport: no network, no credentials.
const API_KEY = 're_test_SECRET_KEY_123';
const FROM = 'Fashion Saavy <sign-in@mail.example.com>';

type SendResult = Awaited<ReturnType<ResendEmails['send']>>;
let nextResult: () => Promise<SendResult>;
const send = vi.fn<ResendEmails['send']>(() => nextResult());
const accept = async (): Promise<SendResult> => ({ data: { id: 'email_123' }, error: null, headers: {} });
const reject = async (): Promise<SendResult> =>
  ({
    data: null,
    error: { name: 'validation_error', statusCode: 403, message: 'You can only send testing emails to your own email address.' },
    headers: null,
  }) as SendResult;
const unreachable = async (): Promise<SendResult> =>
  ({ data: null, error: { name: 'application_error', statusCode: null, message: 'Unable to fetch data.' }, headers: null }) as SendResult;

let server: Awaited<ReturnType<typeof createTestServer>>;
let ipCounter = 0;
const nextIp = () => `192.0.2.${++ipCounter}`;
let logs: string[];

beforeAll(async () => {
  server = await createTestServer({ emailSender: createResendSender({ apiKey: API_KEY, from: FROM, emails: { send } }) });
});
beforeEach(async () => {
  await server.reset();
  send.mockClear();
  nextResult = accept;
  logs = [];
  for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      logs.push(args.map((a) => (a instanceof Error ? `${a.message} ${a.stack}` : typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
});
afterEach(() => {
  vi.restoreAllMocks();
});
afterAll(async () => {
  await server.close();
});

/** The code from the most recent email handed to the provider. */
function lastSentCode(): string {
  const text = send.mock.calls.at(-1)?.[0].text ?? '';
  const code = /\b(\d{6})\b/.exec(text)?.[1];
  if (!code) throw new Error('No code in the last email');
  return code;
}

describe('sign-in codes delivered through Resend', () => {
  it('emails the code to the requested address, and the emailed code signs the user in', async () => {
    const ip = nextIp();
    const requested = await server.requestCode('Student@Example.com', ip);
    expect(requested).toMatchObject({ status: 200, body: { success: true } });

    expect(send).toHaveBeenCalledOnce();
    const email = send.mock.calls[0]![0];
    expect(email).toMatchObject({ from: FROM, to: 'student@example.com', subject: 'Your Fashion Saavy sign-in code' });
    expect(email.text).toContain('It expires in 5 minutes');
    expect(email.html).toContain(lastSentCode());

    const verified = await server.verifyCode('student@example.com', lastSentCode(), ip);
    expect(verified.status).toBe(200);
    expect(verified.body.user.email).toBe('student@example.com');
  });

  it.each([
    ['rejects the email', reject],
    ['cannot be reached', unreachable],
  ])('reports a failure, not success, when Resend %s, without exposing provider details', async (_case, result) => {
    nextResult = result;
    const res = await server.requestCode('student@example.com', nextIp());

    expect(res.status).toBe(503);
    expect(res.body).toEqual(CODE_DELIVERY_FAILED);
    const body = JSON.stringify(res.body);
    for (const internal of ['validation_error', 'application_error', 'Resend', 'testing emails', 'fetch']) {
      expect(body).not.toContain(internal);
    }
  });

  it('answers a failed delivery the same way for existing and new addresses (no account enumeration)', async () => {
    const ip = nextIp();
    await server.requestCode('existing@example.com', ip);
    expect((await server.verifyCode('existing@example.com', lastSentCode(), ip)).status).toBe(200);

    nextResult = reject;
    const existing = await server.requestCode('existing@example.com', nextIp());
    const unknown = await server.requestCode('nobody@example.com', nextIp());
    expect({ status: existing.status, body: existing.body }).toEqual({ status: unknown.status, body: unknown.body });
  });

  it('works again once the provider recovers', async () => {
    nextResult = unreachable;
    expect((await server.requestCode('student@example.com', nextIp())).status).toBe(503);

    nextResult = accept;
    const ip = nextIp();
    expect((await server.requestCode('student@example.com', ip)).status).toBe(200);
    expect((await server.verifyCode('student@example.com', lastSentCode(), ip)).status).toBe(200);
  });

  it('never logs the code, the API key or the full address, whether delivery succeeds or fails', async () => {
    await server.requestCode('student@example.com', nextIp());
    const delivered = lastSentCode();
    nextResult = reject;
    await server.requestCode('student@example.com', nextIp());
    const failed = lastSentCode();

    const output = logs.join('\n');
    // The failure is visible to operators, with structured, sanitized diagnostics.
    expect(output).toContain(
      'Sign-in code delivery failed {"to":"s•••@example.com","provider":"resend","category":"validation_error","status":403}',
    );
    for (const secret of [delivered, failed, API_KEY, 'student@example.com', 'testing emails']) {
      expect(output).not.toContain(secret);
    }
  });
});
