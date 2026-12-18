import { afterEach, describe, expect, it, vi } from 'vitest';
import { createAnthropicGarmentExtractor } from './anthropic-garment-extractor';
import { ExtractionError, type ExtractionDiagnostics, type GarmentProposal } from './garment-attributes';

// The real SDK over a fake transport: every request is answered here, none leaves the process.
const API_KEY = 'sk-ant-test-SECRET-KEY-123';
const MODEL = 'claude-haiku-5-5';
const JPEG = Buffer.from('fake-jpeg-bytes-for-a-test-photo');
const PROVIDER_TEXT = 'Request rejected for user student@example.com: image unreadable';

const PROPOSAL: GarmentProposal = {
  subject: 'garment',
  category: { value: 'top', confidence: 'high' },
  type: { value: 'shirt', confidence: 'high' },
  style: { value: 'western', confidence: 'high' },
  name: { value: 'White linen shirt', confidence: 'high' },
  primaryColour: { value: 'white', confidence: 'high' },
  secondaryColour: { value: null, confidence: 'low' },
  pattern: { value: 'solid', confidence: 'medium' },
  fit: { value: 'regular', confidence: 'medium' },
  length: { value: 'hip', confidence: 'medium' },
  fabric: { value: null, confidence: 'low' },
  fabricWeight: { value: 'light', confidence: 'medium' },
  formality: { value: 2, confidence: 'medium' },
  occasions: { value: ['college-day'], confidence: 'medium' },
};

const message = (text: string, stopReason = 'end_turn') => ({
  id: 'msg_test',
  type: 'message',
  role: 'assistant',
  model: MODEL,
  content: [{ type: 'text', text }],
  stop_reason: stopReason,
  stop_sequence: null,
  usage: { input_tokens: 1450, output_tokens: 180 },
});
const ok = (body: unknown) => Response.json(body);
// retry-after-ms keeps the SDK's retry backoff short in tests.
const apiError = (status: number) =>
  Response.json({ type: 'error', error: { type: 'api_error', message: PROVIDER_TEXT } }, { status, headers: { 'retry-after-ms': '5' } });

type FakeFetch = (url: string, init: RequestInit) => Promise<Response>;

function setup(respond: FakeFetch, timeoutMs = 5_000) {
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => respond(String(input), init ?? {}));
  const extractor = createAnthropicGarmentExtractor({ apiKey: API_KEY, model: MODEL, timeoutMs, fetch });
  return { extractor, fetch };
}

/** The failure's diagnostics, after checking nothing it exposes carries sensitive or provider text. */
async function failureOf(promise: Promise<unknown>): Promise<ExtractionDiagnostics> {
  const error = await promise.then(
    () => expect.unreachable('expected extraction to fail'),
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ExtractionError);
  const { diagnostics, message: text, stack } = error as ExtractionError;
  const exposed = `${text} ${stack ?? ''} ${JSON.stringify(diagnostics)}`;
  for (const value of [API_KEY, JPEG.toString('base64'), PROVIDER_TEXT, 'student@example.com', 'White linen']) {
    expect(exposed).not.toContain(value);
  }
  return diagnostics;
}

let consoleLines: string[];
function captureConsole() {
  consoleLines = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => {
      consoleLines.push(args.map((a) => (typeof a === 'string' ? a : JSON.stringify(a))).join(' '));
    });
  }
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('Anthropic garment extractor', () => {
  it('sends the processed photo with the prompt and returns the validated proposal and usage', async () => {
    const { extractor, fetch } = setup(async () => ok(message(JSON.stringify(PROPOSAL))));
    const result = await extractor.extract(JPEG);

    expect(result).toEqual({ proposal: PROPOSAL, usage: { inputTokens: 1450, outputTokens: 180 } });
    expect(extractor).toMatchObject({ provider: 'anthropic', model: MODEL, promptVersion: 'garment-attributes.v2' });

    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
    const headers = new Headers(init?.headers);
    expect(headers.get('x-api-key')).toBe(API_KEY);
    expect(headers.get('anthropic-beta')).toBeNull(); // no beta features, so no model fallback either
    const body = JSON.parse(String(init?.body));
    expect(body).toMatchObject({ model: MODEL, output_config: { effort: 'low', format: { type: 'json_schema' } } });
    expect(body.fallbacks).toBeUndefined();
    expect(body.messages[0].content[0]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/jpeg', data: JPEG.toString('base64') },
    });
    expect(body.messages[0].content[1].type).toBe('text');
  });

  it("ignores ambient Anthropic settings, so the server's own key and endpoint are always used", async () => {
    vi.stubEnv('ANTHROPIC_BASE_URL', 'https://proxy.example.com');
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'someone-elses-token');
    const { extractor, fetch } = setup(async () => ok(message(JSON.stringify(PROPOSAL))));
    await extractor.extract(JPEG);

    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toBe('https://api.anthropic.com/v1/messages');
    expect(new Headers(init?.headers).get('authorization')).toBeNull();
  });

  it.each([
    ['text that is not JSON', 'Sure! It is a white shirt.'],
    ['JSON outside the schema', JSON.stringify({ ...PROPOSAL, category: { value: 'shoes', confidence: 'high' } })],
    ['JSON with extra fields', JSON.stringify({ ...PROPOSAL, brand: { value: 'Acme', confidence: 'high' } })],
  ])('rejects %s as invalid output, without retrying', async (_case, text) => {
    const { extractor, fetch } = setup(async () => ok(message(text)));
    expect(await failureOf(extractor.extract(JPEG))).toEqual({ provider: 'anthropic', category: 'invalid_output', status: null });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    ['refusal', 'refused'],
    ['max_tokens', 'truncated'],
  ])('treats stop reason %s as a failure, not a result', async (stopReason, category) => {
    const { extractor } = setup(async () => ok(message(JSON.stringify(PROPOSAL), stopReason)));
    expect(await failureOf(extractor.extract(JPEG))).toMatchObject({ category });
  });

  it('retries a rate-limited call once, then fails with the status only', async () => {
    const { extractor, fetch } = setup(async () => apiError(429));
    expect(await failureOf(extractor.extract(JPEG))).toEqual({ provider: 'anthropic', category: 'provider_rate_limited', status: 429 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('recovers when the retry after a server error succeeds', async () => {
    let calls = 0;
    const { extractor, fetch } = setup(async () => (++calls === 1 ? apiError(529) : ok(message(JSON.stringify(PROPOSAL)))));
    expect((await extractor.extract(JPEG)).proposal).toEqual(PROPOSAL);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('does not retry a rejected key', async () => {
    const { extractor, fetch } = setup(async () => apiError(401));
    expect(await failureOf(extractor.extract(JPEG))).toEqual({ provider: 'anthropic', category: 'authentication_failed', status: 401 });
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('gives up when the provider is too slow, within the configured time', async () => {
    const hang: FakeFetch = (_url, init) =>
      new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
      });
    const { extractor } = setup(hang, 300);
    const started = Date.now();
    expect(await failureOf(extractor.extract(JPEG))).toMatchObject({ category: 'timeout', status: null });
    expect(Date.now() - started).toBeLessThan(3_000);
  });

  it('keeps the total time, retry and backoff included, within the configured budget', async () => {
    const slowFailure: FakeFetch = (_url, init) =>
      new Promise((resolve, reject) => {
        const timer = setTimeout(() => resolve(apiError(529)), 250);
        init.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          reject(new DOMException('aborted', 'AbortError'));
        });
      });
    const { extractor } = setup(slowFailure, 400);
    const started = Date.now();
    expect(await failureOf(extractor.extract(JPEG))).toMatchObject({ category: 'timeout' });
    expect(Date.now() - started).toBeLessThan(700);
  });

  it('reports a dropped connection after its retry', async () => {
    const { extractor, fetch } = setup(async () => {
      throw new TypeError(`fetch failed for ${PROVIDER_TEXT}`);
    });
    expect(await failureOf(extractor.extract(JPEG))).toMatchObject({ category: 'connection_failed', status: null });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('prints nothing itself, whatever happens (the SDK logger is off)', async () => {
    captureConsole();
    await setup(async () => ok(message(JSON.stringify(PROPOSAL)))).extractor.extract(JPEG);
    await failureOf(setup(async () => apiError(400)).extractor.extract(JPEG));
    await failureOf(setup(async () => apiError(529)).extractor.extract(JPEG));
    expect(consoleLines).toEqual([]);
  });
});
