import { afterEach, describe, expect, it, vi } from 'vitest';
import { ExtractionError, type ExtractionDiagnostics, type GarmentProposal } from './garment-attributes';
import { createGeminiGarmentExtractor, GEMINI_PROPOSAL_SCHEMA } from './gemini-garment-extractor';

// The real Google GenAI SDK over a fake transport: every request is answered here, none leaves the process.
const API_KEY = 'AIzaTEST-gemini-SECRET-key_0123456789';
const MODEL = 'gemini-3.5-flash-lite';
const JPEG = Buffer.from('fake-jpeg-bytes-for-a-test-photo');
const PROVIDER_TEXT = 'Request for student@example.com rejected: image unreadable';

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

/** An Interactions API response, as the wire format carries it. */
const interaction = (text: string, status = 'completed') => ({
  id: 'interaction-test',
  status,
  steps: [{ type: 'model_output', content: [{ type: 'text', text }] }],
  usage: { total_input_tokens: 1032, total_output_tokens: 140, total_thought_tokens: 60 },
});
const ok = (body: unknown) => Response.json(body);
const apiError = (status: number, code = 'INTERNAL') =>
  Response.json({ error: { code: status, message: PROVIDER_TEXT, status: code } }, { status });

type FakeFetch = (url: string, init: RequestInit) => Promise<Response>;

type SentRequest = { url: string; headers: Headers; body: any };

function setup(respond: FakeFetch, timeoutMs = 10_000) {
  const sent: SentRequest[] = [];
  const fetch = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const request = input instanceof Request ? input : new Request(input, init);
    const text = await request.text();
    sent.push({ url: request.url, headers: request.headers, body: text ? JSON.parse(text) : null });
    return respond(request.url, { method: request.method, headers: request.headers, body: text, signal: request.signal });
  });
  const extractor = createGeminiGarmentExtractor({ apiKey: API_KEY, model: MODEL, timeoutMs, fetch });
  return { extractor, fetch, sent };
}

/** The failure's diagnostics, after checking nothing it exposes carries sensitive or provider text. */
async function failureOf(promise: Promise<unknown>): Promise<ExtractionDiagnostics> {
  const error = await promise.then(
    () => expect.unreachable('expected extraction to fail'),
    (e: unknown) => e,
  );
  expect(error).toBeInstanceOf(ExtractionError);
  const { diagnostics, message, stack } = error as ExtractionError;
  const exposed = `${message} ${stack ?? ''} ${JSON.stringify(diagnostics)}`;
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

describe('Gemini garment extractor', () => {
  it('sends the processed photo, the prompt and the JSON schema, unstored, and returns the validated proposal', async () => {
    const { extractor, fetch, sent } = setup(async () => ok(interaction(JSON.stringify(PROPOSAL))));
    const result = await extractor.extract(JPEG);

    // Thinking tokens are billed as output, so they are counted there.
    expect(result).toEqual({ proposal: PROPOSAL, usage: { inputTokens: 1032, outputTokens: 200 } });
    expect(extractor).toMatchObject({ provider: 'gemini', processorName: 'Google', model: MODEL });

    expect(fetch).toHaveBeenCalledOnce();
    const { url, headers, body } = sent[0]!;
    expect(url).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\/[^/]+\/interactions$/);
    expect(url).not.toContain(API_KEY); // the key travels in a header, never in the URL
    expect(headers.get('x-goog-api-key')).toBe(API_KEY);
    expect(body).toMatchObject({
      model: MODEL,
      store: false,
      response_format: { type: 'text', mime_type: 'application/json', schema: GEMINI_PROPOSAL_SCHEMA },
      generation_config: { thinking_level: 'low', max_output_tokens: 2048 },
    });
    expect(body.system_instruction).toContain('untrusted input');
    expect(body.input[0]).toEqual({ type: 'image', mime_type: 'image/jpeg', data: JPEG.toString('base64') });
    expect(body.input[1].type).toBe('text');
  });

  it('keeps its schema within the JSON Schema subset Google documents for structured output', () => {
    const allowed = new Set(['type', 'properties', 'required', 'additionalProperties', 'enum', 'items']);
    const visit = (node: unknown): void => {
      if (Array.isArray(node)) return node.forEach(visit);
      if (node === null || typeof node !== 'object') return;
      for (const [key, value] of Object.entries(node)) {
        if (key === 'properties') Object.values(value as object).forEach(visit);
        else {
          expect(allowed, `keyword "${key}"`).toContain(key);
          if (key === 'items') visit(value);
        }
        if (key === 'enum') expect((value as unknown[]).every((v) => typeof v === 'string')).toBe(true);
      }
    };
    visit(GEMINI_PROPOSAL_SCHEMA);
  });

  it('maps "unknown" back to null in every fixed-list field', async () => {
    const fields = ['category', 'type', 'style', 'primaryColour', 'secondaryColour', 'pattern', 'fit', 'length', 'fabric', 'fabricWeight'];
    const answer = { ...PROPOSAL, ...Object.fromEntries(fields.map((f) => [f, { value: 'unknown', confidence: 'low' }])) };
    const { extractor } = setup(async () => ok(interaction(JSON.stringify(answer))));
    const { proposal } = await extractor.extract(JPEG);
    for (const field of fields) expect(proposal[field as keyof typeof proposal]).toEqual({ value: null, confidence: 'low' });
    // Every fixed-list field offers "unknown"; formality is a nullable integer instead.
    const properties = GEMINI_PROPOSAL_SCHEMA.properties as Record<string, { properties?: { value: { enum?: string[] } } }>;
    for (const field of fields) expect(properties[field]?.properties?.value.enum).toContain('unknown');
  });

  it("ignores ambient Google settings, so the server's own key, endpoint and backend are always used", async () => {
    vi.stubEnv('GOOGLE_GEMINI_BASE_URL', 'https://proxy.example.com');
    vi.stubEnv('GOOGLE_API_KEY', 'someone-elses-google-key-0000000000');
    vi.stubEnv('GOOGLE_GENAI_USE_VERTEXAI', 'true');
    vi.stubEnv('GOOGLE_CLOUD_PROJECT', 'someone-elses-project');
    const { extractor, sent } = setup(async () => ok(interaction(JSON.stringify(PROPOSAL))));
    await extractor.extract(JPEG);

    const { url, headers } = sent[0]!;
    expect(url).toMatch(/^https:\/\/generativelanguage\.googleapis\.com\//);
    expect(headers.get('x-goog-api-key')).toBe(API_KEY);
  });

  it.each([
    ['text that is not JSON', 'Sure! It is a white shirt.'],
    ['JSON outside the schema', JSON.stringify({ ...PROPOSAL, category: { value: 'shoes', confidence: 'high' } })],
    ['JSON with extra fields', JSON.stringify({ ...PROPOSAL, brand: { value: 'Acme', confidence: 'high' } })],
    ['an empty answer', ''],
  ])('rejects %s, without retrying', async (_case, text) => {
    const { extractor, fetch } = setup(async () => ok(interaction(text)));
    const { category } = await failureOf(extractor.extract(JPEG));
    expect(['invalid_output', 'missing_output']).toContain(category);
    expect(fetch).toHaveBeenCalledOnce();
  });

  it.each([
    ['incomplete', 'truncated'],
    ['failed', 'not_completed'],
    ['cancelled', 'not_completed'],
  ])('treats interaction status %s as a failure, not a result', async (status, category) => {
    const { extractor } = setup(async () => ok(interaction(JSON.stringify(PROPOSAL), status)));
    expect(await failureOf(extractor.extract(JPEG))).toMatchObject({ category });
  });

  it('retries a rate-limited call once, then fails with the status only', async () => {
    const { extractor, fetch } = setup(async () => apiError(429, 'RESOURCE_EXHAUSTED'));
    expect(await failureOf(extractor.extract(JPEG))).toEqual({ provider: 'gemini', category: 'provider_rate_limited', status: 429 });
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('recovers when the retry after a server error succeeds', async () => {
    let calls = 0;
    const { extractor, fetch } = setup(async () => (++calls === 1 ? apiError(503, 'UNAVAILABLE') : ok(interaction(JSON.stringify(PROPOSAL)))));
    expect((await extractor.extract(JPEG)).proposal).toEqual(PROPOSAL);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it.each([
    [400, 'provider_error'],
    [403, 'authentication_failed'],
  ])('does not retry a %s (e.g. a rejected key)', async (status, category) => {
    const { extractor, fetch } = setup(async () => apiError(status, 'INVALID_ARGUMENT'));
    expect(await failureOf(extractor.extract(JPEG))).toEqual({ provider: 'gemini', category, status });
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
    const slowFailure: FakeFetch = () => new Promise((resolve) => setTimeout(() => resolve(apiError(503, 'UNAVAILABLE')), 250));
    const { extractor } = setup(slowFailure, 400);
    const started = Date.now();
    expect(await failureOf(extractor.extract(JPEG))).toMatchObject({ category: 'timeout' });
    expect(Date.now() - started).toBeLessThan(700);
  });

  it('reports a dropped connection', async () => {
    const { extractor } = setup(async () => {
      throw new TypeError(`fetch failed for ${PROVIDER_TEXT}`);
    });
    expect(await failureOf(extractor.extract(JPEG))).toMatchObject({ category: 'connection_failed', status: null });
  });

  it('prints nothing itself, whatever happens', async () => {
    captureConsole();
    await setup(async () => ok(interaction(JSON.stringify(PROPOSAL)))).extractor.extract(JPEG);
    await failureOf(setup(async () => apiError(400, 'INVALID_ARGUMENT')).extractor.extract(JPEG));
    await failureOf(setup(async () => apiError(500)).extractor.extract(JPEG));
    expect(consoleLines.join('\n')).not.toContain(API_KEY);
    expect(consoleLines).toEqual([]);
  });
});
