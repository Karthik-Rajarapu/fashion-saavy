import type { EmailConfig } from '../../config';
import { createDevOutboxSender, type EmailSender } from './email-sender';
import { createResendSender, type ResendEmails } from './resend-sender';

export { EmailDeliveryError, maskEmail, type EmailSender, type SignInCodeEmail } from './email-sender';

/**
 * The sender for the configured provider. There is deliberately no fallback: if Resend fails, the send fails and
 * the code is not written to the development outbox.
 */
export function createEmailSender(email: EmailConfig, { outboxFile, resendEmails }: { outboxFile: string; resendEmails?: ResendEmails }): EmailSender {
  if (email.provider === 'resend') return createResendSender({ apiKey: email.apiKey, from: email.from, emails: resendEmails });
  return createDevOutboxSender(outboxFile);
}
