import { useEffect, useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';
import { requestSignInCode, verifySignInCode, type AuthFailure } from '../../auth/auth';
import { AppText } from '../../ui/AppText';
import { Button } from '../../ui/Button';
import { Rule } from '../../ui/Rule';
import { Screen } from '../../ui/Screen';
import { colors, fonts, minTouch, space } from '../../ui/tokens';

/** Matches the server: a 6-digit code that lives 5 minutes (apps/server/src/modules/identity/auth.ts). */
const CODE_LENGTH = 6;
const CODE_MINUTES = 5;
/** The server allows 3 code requests per minute; a short cooldown avoids most of those rejections. */
const RESEND_COOLDOWN_SECONDS = 30;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function failureMessage(failure: AuthFailure): string {
  switch (failure.reason) {
    case 'invalid-code':
      return "That code isn't right. Check it and try again.";
    case 'expired-code':
      return 'That code has expired. Send a new one.';
    case 'too-many-attempts':
      return 'Too many tries with that code. Send a new one.';
    case 'invalid-email':
      return 'Enter a valid email address.';
    case 'rate-limited':
      return failure.retryAfterSeconds
        ? `Too many requests. Try again in ${failure.retryAfterSeconds} seconds.`
        : 'Too many requests. Wait a minute and try again.';
    case 'network':
      return "Couldn't reach Fashion Saavy. Check your connection and try again.";
    default:
      return 'Something went wrong. Please try again.';
  }
}

export function SignInScreen() {
  const [step, setStep] = useState<'email' | 'code'>('email');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const timer = setTimeout(() => setCooldown((s) => s - 1), 1000);
    return () => clearTimeout(timer);
  }, [cooldown]);

  async function sendCode(isResend: boolean) {
    if (!EMAIL_PATTERN.test(email.trim())) {
      setMessage('Enter a valid email address.');
      return;
    }
    setBusy(true);
    setMessage(null);
    setNotice(null);
    const result = await requestSignInCode(email);
    setBusy(false);
    if (!result.ok) {
      setMessage(failureMessage(result));
      return;
    }
    setStep('code');
    setCode('');
    setCooldown(RESEND_COOLDOWN_SECONDS);
    if (isResend) setNotice('A new code is on its way. Earlier codes no longer work.');
  }

  async function verify() {
    if (code.trim().length !== CODE_LENGTH) {
      setMessage(`Enter the ${CODE_LENGTH}-digit code from the email.`);
      return;
    }
    setBusy(true);
    setMessage(null);
    const result = await verifySignInCode(email, code);
    setBusy(false);
    // On success the session switches to signed-in and the app leaves this screen.
    if (!result.ok) setMessage(failureMessage(result));
  }

  return (
    <Screen>
      <View style={styles.masthead}>
        <AppText variant="kicker">Fashion Saavy</AppText>
        <Rule strong />
      </View>

      {step === 'email' ? (
        <View style={styles.block}>
          <AppText variant="display">Sign in with your email.</AppText>
          <AppText tone="muted">We'll email you a {CODE_LENGTH}-digit code. No password needed, and new here is fine too.</AppText>
          <Field
            label="Email"
            value={email}
            onChange={setEmail}
            placeholder="you@example.com"
            keyboardType="email-address"
            autoComplete="email"
            textContentType="emailAddress"
            onSubmit={() => void sendCode(false)}
          />
          {message && <Message text={message} />}
          <Button label={busy ? 'Sending…' : 'Send code'} disabled={busy} onPress={() => void sendCode(false)} />
        </View>
      ) : (
        <View style={styles.block}>
          <AppText variant="display">Check your inbox.</AppText>
          <AppText tone="muted">
            We sent a code to {email.trim()}. It works once and expires in {CODE_MINUTES} minutes.
          </AppText>
          <Field
            label="Code"
            value={code}
            onChange={(v) => setCode(v.replace(/\D/g, '').slice(0, CODE_LENGTH))}
            placeholder={'0'.repeat(CODE_LENGTH)}
            keyboardType="number-pad"
            autoComplete="one-time-code"
            textContentType="oneTimeCode"
            onSubmit={() => void verify()}
          />
          {notice && <AppText variant="small">{notice}</AppText>}
          {message && <Message text={message} />}
          <Button label={busy ? 'Checking…' : 'Sign in'} disabled={busy} onPress={() => void verify()} />
          <Button
            label={cooldown > 0 ? `Send a new code in ${cooldown}s` : 'Send a new code'}
            variant="secondary"
            disabled={busy || cooldown > 0}
            onPress={() => void sendCode(true)}
          />
          <Button
            label="Use a different email"
            variant="link"
            disabled={busy}
            onPress={() => {
              setStep('email');
              setMessage(null);
              setNotice(null);
            }}
          />
        </View>
      )}

      {__DEV__ && (
        <AppText variant="small" tone="muted">
          Development build: codes are written to the server's dev outbox (apps/server/.data/dev-outbox), not emailed.
        </AppText>
      )}
    </Screen>
  );
}

function Message({ text }: { text: string }) {
  return (
    <AppText tone="accent" accessibilityLiveRegion="polite" accessibilityRole="alert">
      {text}
    </AppText>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  onSubmit,
  ...input
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSubmit: () => void;
  keyboardType: 'email-address' | 'number-pad';
  autoComplete: 'email' | 'one-time-code';
  textContentType: 'emailAddress' | 'oneTimeCode';
}) {
  return (
    <View style={styles.field}>
      <AppText variant="label">{label}</AppText>
      <TextInput
        accessibilityLabel={label}
        value={value}
        onChangeText={onChange}
        placeholder={placeholder}
        placeholderTextColor={colors.inkMuted}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="go"
        onSubmitEditing={onSubmit}
        style={styles.input}
        {...input}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  masthead: { gap: space.sm },
  block: { gap: space.lg },
  field: { gap: space.xs },
  input: {
    minHeight: minTouch,
    borderBottomWidth: 1,
    borderBottomColor: colors.ink,
    fontFamily: fonts.sans,
    fontSize: 18,
    color: colors.ink,
    paddingVertical: space.sm,
  },
});
