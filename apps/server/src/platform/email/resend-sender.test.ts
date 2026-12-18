import { access, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createEmailSender } from '.';
import { EmailDeliveryError, signInCodeMessage, type DeliveryDiagnostics } from './email-sender';
import { createResendSender, type ResendEmails } from './resend-sender';

const API_KEY = 're_test_SECRET_KEY_123';
const FROM = 'Fashion Saavy <sign-in@mail.example.com>';
const EMAIL = { to: 'student@example.com', code: '482913', expiresInMinutes: 5 };
/** Values that must never appear in an error, a diagnostic or a log line. */
const SENSITIVE = [EMAIL.to, EMAIL.code, API_KEY];
const PROVIDER_TEXT = 'You can only send testing emails to your own email address (student@example.com).';

type SendResult = Awaited<ReturnType<ResendEmails['send']>>;
const accepted: SendResult = { data: { id: 'email_123' }, error: null, headers: {} };
const rejected = (name: string, statusCode: number | null, message: string): SendResult =>
  ({ data: null, error: { name, statusCode, message }, headers: null }) as SendResult;

function fakeEmails(result: () => Promise<SendResult>) {
  const send = vi.fn<ResendEmails['send']>(result);
  return { emails: { send } satisfies ResendEmails, send };
}

/** The failure's diagnostics, after checking that nothing it exposes contains sensitive or provider text. */
async function failureOf(promise: Promise<unknown>): Promise<DeliveryDiagnostics> {
  const error = await promise.then(
    () => expect.unreachable('expected the send to fail'),
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(EmailDeliveryError);
  const { diagnostics, message, stack } = error as EmailDeliveryError;
  const exposed = `${message} ${stack ?? ''} ${JSON.stringify(diagnostics)}`;
  for (const value of [...SENSITIVE, PROVIDER_TEXT, 'testing emails']) expect(exposed).not.toContain(value);
  return diagnostics;
}

/** Captures console output without hiding it from other spies. */
function captureConsole() {
  const lines: string[] = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      lines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
  return lines;
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('sign-in code email', () => {
  it('states the code, its 5-minute validity, single use, and what to do if it was not requested', () => {
    const message = signInCodeMessage(EMAIL);
    expect(message.subject).toBe('Your Fashion Saavy sign-in code');
    expect(message.text).toBe(
      'Your Fashion Saavy sign-in code is:\n\n482913\n\n' +
        'It expires in 5 minutes and can be used once.\n\n' +
        "If you didn't ask to sign in to Fashion Saavy, you can ignore this email. No one can sign in without the code.\n",
    );
    expect(message.html).toContain('>482913</p>');
    expect(message.html).toContain('It expires in 5 minutes');
    expect(message.html).toContain('<html lang="en">');
  });

  it('refuses to place anything but digits in the email', () => {
    expect(() => signInCodeMessage({ ...EMAIL, code: '<b>1</b>' })).toThrow(/not numeric/);
  });
});

describe('Resend sender', () => {
  it('sends the code to the recipient, from the configured sender, as text with an HTML alternative', async () => {
    const { emails, send } = fakeEmails(async () => accepted);
    await createResendSender({ apiKey: API_KEY, from: FROM, emails }).sendSignInCode(EMAIL);

    const message = signInCodeMessage(EMAIL);
    expect(send).toHaveBeenCalledOnce();
    expect(send).toHaveBeenCalledWith({ from: FROM, to: 'student@example.com', subject: message.subject, text: message.text, html: message.html });
  });

  it('fails when Resend rejects the email, reporting only provider, category and status', async () => {
    const { emails } = fakeEmails(async () => rejected('validation_error', 403, PROVIDER_TEXT));
    const failure = failureOf(createResendSender({ apiKey: API_KEY, from: FROM, emails }).sendSignInCode(EMAIL));
    expect(await failure).toEqual({ provider: 'resend', category: 'validation_error', status: 403 });
  });

  it('fails on a network error reported by the SDK, with no status', async () => {
    const { emails } = fakeEmails(async () => rejected('application_error', null, 'Unable to fetch data.'));
    const failure = failureOf(createResendSender({ apiKey: API_KEY, from: FROM, emails }).sendSignInCode(EMAIL));
    expect(await failure).toEqual({ provider: 'resend', category: 'application_error', status: null });
  });

  it("doesn't trust the provider's error name as a log category", async () => {
    const { emails } = fakeEmails(async () => rejected(`bad ${EMAIL.to}` as never, 422, PROVIDER_TEXT));
    const failure = failureOf(createResendSender({ apiKey: API_KEY, from: FROM, emails }).sendSignInCode(EMAIL));
    expect(await failure).toMatchObject({ category: 'unrecognized_error', status: 422 });
  });

  it('fails, without leaking details, when the SDK throws', async () => {
    const { emails } = fakeEmails(async () => {
      throw new Error(`socket hang up while sending ${EMAIL.code} to ${EMAIL.to} with ${API_KEY}`);
    });
    const failure = failureOf(createResendSender({ apiKey: API_KEY, from: FROM, emails }).sendSignInCode(EMAIL));
    expect(await failure).toEqual({ provider: 'resend', category: 'request_failed', status: null });
  });

  it('does not count a response without an email id as delivered', async () => {
    const { emails } = fakeEmails(async () => ({ data: null, error: null, headers: null }) as unknown as SendResult);
    const failure = failureOf(createResendSender({ apiKey: API_KEY, from: FROM, emails }).sendSignInCode(EMAIL));
    expect(await failure).toMatchObject({ category: 'missing_email_id' });
  });
});

// The real SDK client, with fetch stubbed: no request leaves the process.
describe('Resend sender over the real SDK', () => {
  const sender = () => createResendSender({ apiKey: API_KEY, from: FROM });

  it('posts the email to Resend and succeeds when Resend returns an id', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => Response.json({ id: 'email_123' }));
    vi.stubGlobal('fetch', fetch);
    await sender().sendSignInCode(EMAIL);

    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe('https://api.resend.com/emails');
    expect(new Headers(init?.headers).get('authorization')).toBe(`Bearer ${API_KEY}`);
    expect(JSON.parse(String(init?.body))).toMatchObject({ to: EMAIL.to, from: FROM });
  });

  it.each([
    ['an error response quoting the recipient', async () => Response.json({ name: 'validation_error', statusCode: 403, message: PROVIDER_TEXT }, { status: 403 }), { category: 'validation_error', status: 403 }],
    ['a non-JSON error body', async () => new Response(`<html>${PROVIDER_TEXT}</html>`, { status: 502 }), { category: 'application_error', status: 502 }],
    ['a network failure', async () => { throw new TypeError(`connect ECONNREFUSED for ${EMAIL.to}`); }, { category: 'application_error', status: null }],
  ])("keeps the SDK's own error logging quiet on %s", async (_case, respond, expected) => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>(respond));
    const lines = captureConsole();

    expect(await failureOf(sender().sendSignInCode(EMAIL))).toEqual({ provider: 'resend', ...expected });
    expect(lines).toEqual([]); // the SDK would otherwise print the provider's response, address included
  });
});

describe('choosing the sender', () => {
  it('uses Resend when configured, and never falls back to the development outbox when it fails', async () => {
    const outboxFile = join(await mkdtemp(join(tmpdir(), 'fashion-saavy-email-')), 'outbox.jsonl');
    const { emails, send } = fakeEmails(async () => rejected('internal_server_error', 500, 'Internal error'));
    const sender = createEmailSender({ provider: 'resend', apiKey: API_KEY, from: FROM }, { outboxFile, resendEmails: emails });

    expect(sender.kind).toBe('resend');
    await expect(sender.sendSignInCode(EMAIL)).rejects.toBeInstanceOf(EmailDeliveryError);
    expect(send).toHaveBeenCalledOnce();
    await expect(access(outboxFile)).rejects.toThrow(); // nothing was written to the outbox
  });

  it('uses the development outbox only when it is the configured provider', async () => {
    const outboxFile = join(await mkdtemp(join(tmpdir(), 'fashion-saavy-email-')), 'outbox.jsonl');
    const lines = captureConsole();
    const sender = createEmailSender({ provider: 'dev-outbox' }, { outboxFile });

    expect(sender.kind).toBe('dev-outbox');
    await sender.sendSignInCode(EMAIL);
    await expect(access(outboxFile)).resolves.toBeUndefined();
    expect(lines.join(' ')).not.toContain(EMAIL.code); // the outbox file holds it; logs never do
  });
});
