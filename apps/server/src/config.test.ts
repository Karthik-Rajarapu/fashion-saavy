import { describe, expect, it } from 'vitest';
import { loadConfig } from './config';

const authSecret = 'a'.repeat(32);
const signingSecret = 's'.repeat(32);
const apiKey = 're_test_0123456789abcdef';
const base = { BETTER_AUTH_SECRET: authSecret, STORAGE_SIGNING_SECRET: signingSecret };
const resend = { ...base, EMAIL_PROVIDER: 'resend', RESEND_API_KEY: apiKey, AUTH_EMAIL_FROM: 'Fashion Saavy <sign-in@mail.example.com>' };

describe('loadConfig', () => {
  it('refuses production with the development email outbox', () => {
    expect(() => loadConfig({ ...base, NODE_ENV: 'production', EMAIL_PROVIDER: 'dev-outbox' })).toThrow(
      /Production can't use the development email outbox/,
    );
  });

  it('still refuses production with Resend configured: no production database or object storage exists yet', () => {
    expect(() => loadConfig({ ...resend, NODE_ENV: 'production' })).toThrow(/no production database or object storage/);
  });

  it("refuses Resend's shared test sender in production", () => {
    expect(() =>
      loadConfig({ ...resend, NODE_ENV: 'production', AUTH_EMAIL_FROM: 'Fashion Saavy <onboarding@resend.dev>' }),
    ).toThrow(/test sender/);
    // Allowed in development, where it only reaches the Resend account owner's own address.
    expect(loadConfig({ ...resend, AUTH_EMAIL_FROM: 'onboarding@resend.dev' }).email.provider).toBe('resend');
  });

  it('rejects the removed DEV_AUTH identity in every environment', () => {
    for (const NODE_ENV of ['development', 'test', 'production'] as const) {
      expect(() => loadConfig({ ...base, EMAIL_PROVIDER: 'dev-outbox', NODE_ENV, DEV_AUTH: 'true' })).toThrow(/DEV_AUTH/);
      expect(() => loadConfig({ ...base, EMAIL_PROVIDER: 'dev-outbox', NODE_ENV, DEV_AUTH: 'false' })).toThrow(/DEV_AUTH/);
    }
  });

  it('requires a stable auth secret of at least 32 characters', () => {
    expect(() => loadConfig({ STORAGE_SIGNING_SECRET: signingSecret, EMAIL_PROVIDER: 'dev-outbox' })).toThrow(/BETTER_AUTH_SECRET/);
    expect(() => loadConfig({ BETTER_AUTH_SECRET: 'short', EMAIL_PROVIDER: 'dev-outbox' })).toThrow();
  });

  it('requires the email provider to be chosen explicitly', () => {
    for (const env of ['development', 'test', 'production'] as const) {
      expect(() => loadConfig({ ...base, NODE_ENV: env })).toThrow(/EMAIL_PROVIDER must be/);
    }
    expect(() => loadConfig({ ...base, EMAIL_PROVIDER: 'smtp' })).toThrow(/EMAIL_PROVIDER must be/);
    expect(loadConfig({ ...base, EMAIL_PROVIDER: 'dev-outbox' }).email).toEqual({ provider: 'dev-outbox' });
  });

  it('points a stale EMAIL_DELIVERY setting at its new name', () => {
    expect(() => loadConfig({ ...base, EMAIL_DELIVERY: 'dev-outbox' })).toThrow(/renamed to EMAIL_PROVIDER/);
  });

  it('loads a complete Resend configuration', () => {
    expect(loadConfig(resend).email).toEqual({
      provider: 'resend',
      apiKey,
      from: 'Fashion Saavy <sign-in@mail.example.com>',
    });
    expect(loadConfig({ ...resend, AUTH_EMAIL_FROM: 'sign-in@mail.example.com' }).email.provider).toBe('resend');
  });

  it.each([
    [{ RESEND_API_KEY: undefined }, /RESEND_API_KEY is required/],
    [{ RESEND_API_KEY: '  ' }, /RESEND_API_KEY is required/],
    [{ RESEND_API_KEY: 'sk_live_not_resend' }, /does not look like a Resend API key/],
    [{ AUTH_EMAIL_FROM: undefined }, /AUTH_EMAIL_FROM is required/],
    [{ AUTH_EMAIL_FROM: 'Fashion Saavy' }, /AUTH_EMAIL_FROM must be an email address/],
    [{ AUTH_EMAIL_FROM: 'Fashion Saavy <not-an-address>' }, /AUTH_EMAIL_FROM must be an email address/],
  ])('refuses an incomplete Resend configuration (%o), in every environment', (override, message) => {
    for (const NODE_ENV of ['development', 'production'] as const) {
      expect(() => loadConfig({ ...resend, ...override, NODE_ENV })).toThrow(message);
    }
  });

  it('never echoes the API key in configuration errors', () => {
    const secretLooking = 'sk_live_SHOULD_NOT_APPEAR_123';
    try {
      loadConfig({ ...resend, RESEND_API_KEY: secretLooking });
      expect.unreachable();
    } catch (error) {
      expect(String(error)).not.toContain(secretLooking);
    }
  });

  it('rejects a short signing secret', () => {
    expect(() => loadConfig({ BETTER_AUTH_SECRET: authSecret, STORAGE_SIGNING_SECRET: 'short', EMAIL_PROVIDER: 'dev-outbox' })).toThrow();
  });
});

describe('AI suggestions config', () => {
  const dev = { ...base, EMAIL_PROVIDER: 'dev-outbox' };
  const anthropicKey = 'sk-ant-test-0123456789abcdef';
  const anthropic = { ...dev, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: anthropicKey };

  it('is off unless a provider is chosen, with default limits', () => {
    const config = loadConfig(dev);
    expect(config.ai).toEqual({ provider: 'none' });
    expect(config.suggestionLimits).toEqual({ perHour: 10, perDay: 30, maxConcurrent: 4 });
    expect(loadConfig({ ...dev, AI_PROVIDER: 'none', ANTHROPIC_API_KEY: anthropicKey }).ai).toEqual({ provider: 'none' });
  });

  it('loads Anthropic with the default Haiku model and timeout', () => {
    expect(loadConfig(anthropic).ai).toEqual({
      provider: 'anthropic',
      apiKey: anthropicKey,
      model: 'claude-haiku-5-5',
      timeoutMs: 25_000,
    });
  });

  it('takes the model, timeout and limits from the environment', () => {
    const config = loadConfig({
      ...anthropic,
      AI_GARMENT_MODEL: 'claude-sonnet-5-5',
      AI_TIMEOUT_MS: '15000',
      AI_SUGGESTIONS_PER_HOUR: '5',
      AI_SUGGESTIONS_PER_DAY: '12',
      AI_MAX_CONCURRENT: '2',
    });
    expect(config.ai).toMatchObject({ model: 'claude-sonnet-5-5', timeoutMs: 15_000 });
    expect(config.suggestionLimits).toEqual({ perHour: 5, perDay: 12, maxConcurrent: 2 });
  });

  it('rejects an unknown provider, a missing or malformed key, a bad model ID and out-of-range numbers', () => {
    expect(() => loadConfig({ ...dev, AI_PROVIDER: 'openai' })).toThrow(/AI_PROVIDER must be/);
    expect(() => loadConfig({ ...dev, AI_PROVIDER: 'anthropic' })).toThrow(/ANTHROPIC_API_KEY is required/);
    expect(() => loadConfig({ ...anthropic, ANTHROPIC_API_KEY: 'not-a-key' })).toThrow(/does not look like/);
    expect(() => loadConfig({ ...anthropic, AI_GARMENT_MODEL: 'Claude Haiku!' })).toThrow(/AI_GARMENT_MODEL/);
    expect(() => loadConfig({ ...anthropic, AI_TIMEOUT_MS: '500' })).toThrow();
    expect(() => loadConfig({ ...anthropic, AI_SUGGESTIONS_PER_HOUR: '0' })).toThrow();
  });

  it('never echoes the Anthropic key in configuration errors', () => {
    const badKey = 'secret-value-not-an-anthropic-key';
    let message = '';
    try {
      loadConfig({ ...anthropic, ANTHROPIC_API_KEY: badKey });
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/ANTHROPIC_API_KEY/);
    expect(message).not.toContain(badKey);
  });
});

describe('Gemini AI config', () => {
  const dev = { ...base, EMAIL_PROVIDER: 'dev-outbox' };
  const geminiKey = 'AIzaTEST-gemini-key_0123456789abcdef';
  const gemini = { ...dev, AI_PROVIDER: 'gemini', GEMINI_API_KEY: geminiKey };

  it('loads Gemini with the default Flash-Lite model and timeout', () => {
    expect(loadConfig(gemini).ai).toEqual({ provider: 'gemini', apiKey: geminiKey, model: 'gemini-3.5-flash-lite', timeoutMs: 25_000 });
  });

  it('takes another Gemini model from the environment', () => {
    expect(loadConfig({ ...gemini, AI_GARMENT_MODEL: 'gemini-3.1-flash-lite' }).ai).toMatchObject({ model: 'gemini-3.1-flash-lite' });
  });

  it('requires its own key, and ignores the other provider’s', () => {
    expect(() => loadConfig({ ...dev, AI_PROVIDER: 'gemini' })).toThrow(/GEMINI_API_KEY is required/);
    expect(() => loadConfig({ ...dev, AI_PROVIDER: 'gemini', ANTHROPIC_API_KEY: 'sk-ant-test-0123456789abcdef' })).toThrow(
      /GEMINI_API_KEY is required/,
    );
    expect(() => loadConfig({ ...gemini, GEMINI_API_KEY: 'has spaces in it 0123456789' })).toThrow(/does not look like a Gemini API key/);
  });

  it("rejects a model from the other provider, which would only fail at the first suggestion", () => {
    expect(() => loadConfig({ ...gemini, AI_GARMENT_MODEL: 'claude-haiku-5-5' })).toThrow(/not a model for AI_PROVIDER="gemini"/);
    expect(() =>
      loadConfig({ ...dev, AI_PROVIDER: 'anthropic', ANTHROPIC_API_KEY: 'sk-ant-test-0123456789abcdef', AI_GARMENT_MODEL: 'gemini-3.5-flash-lite' }),
    ).toThrow(/not a model for AI_PROVIDER="anthropic"/);
  });

  it('keeps AI off by default even when a Gemini key is present', () => {
    expect(loadConfig({ ...dev, GEMINI_API_KEY: geminiKey }).ai).toEqual({ provider: 'none' });
  });

  it('never echoes the Gemini key in configuration errors', () => {
    const badKey = 'secret value with spaces 0123456789';
    let message = '';
    try {
      loadConfig({ ...gemini, GEMINI_API_KEY: badKey });
    } catch (error) {
      message = String(error);
    }
    expect(message).toMatch(/GEMINI_API_KEY/);
    expect(message).not.toContain(badKey);
  });
});
