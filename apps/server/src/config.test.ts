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
