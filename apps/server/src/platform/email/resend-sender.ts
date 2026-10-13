import { Resend } from 'resend';
import { EmailDeliveryError, signInCodeMessage, type EmailSender } from './email-sender';

/** The part of the Resend SDK this adapter uses; tests pass a fake instead of calling the network. */
export type ResendEmails = Pick<Resend['emails'], 'send'>;

type Options = {
  apiKey: string;
  /** A sender on a domain verified in the Resend dashboard, e.g. "Fashion Saavy <sign-in@example.com>". */
  from: string;
  emails?: ResendEmails;
};

/**
 * Outside production the SDK prints every provider error response to the console, and those can quote the
 * recipient's address. This adapter reports failures itself (sanitized), so that logging is turned off on this
 * client only. `logError` is private in the SDK's types; the SDK version is pinned, and resend-sender.test.ts runs
 * the real SDK to catch a change.
 */
function createQuietClient(apiKey: string): Resend {
  const client = new Resend(apiKey);
  Object.defineProperty(client, 'logError', { value: () => {} });
  return client;
}

/** Provider error names become a log category only if they look like one (e.g. "validation_error"). */
function errorCategory(name: unknown): string {
  const category = typeof name === 'string' ? name.toLowerCase() : '';
  return /^[a-z_]{1,64}$/.test(category) ? category : 'unrecognized_error';
}

const fail = (category: string, status: number | null = null) =>
  new EmailDeliveryError({ provider: 'resend', category, status });

/**
 * Delivers sign-in codes through Resend. A send only succeeds when Resend accepts the email (returns an id); any
 * rejection or network failure becomes an EmailDeliveryError with sanitized diagnostics only.
 */
export function createResendSender({ apiKey, from, emails = createQuietClient(apiKey).emails }: Options): EmailSender {
  return {
    kind: 'resend',
    async sendSignInCode({ to, code, expiresInMinutes }) {
      const message = signInCodeMessage({ code, expiresInMinutes });
      let result: Awaited<ReturnType<ResendEmails['send']>>;
      try {
        result = await emails.send({ from, to, subject: message.subject, text: message.text, html: message.html });
      } catch {
        throw fail('request_failed');
      }
      if (result.error) {
        const { name, statusCode } = result.error;
        throw fail(errorCategory(name), typeof statusCode === 'number' ? statusCode : null);
      }
      if (!result.data?.id) throw fail('missing_email_id');
    },
  };
}
