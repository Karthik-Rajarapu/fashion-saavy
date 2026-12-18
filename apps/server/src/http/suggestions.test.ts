import { count, eq } from 'drizzle-orm';
import sharp from 'sharp';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ApiErrorResponseSchema,
  GarmentSchema,
  GarmentSuggestionsAvailabilitySchema,
  GarmentSuggestionsResponseSchema,
  ImageUploadTicketSchema,
} from '@fashion-saavy/contracts';
import { garmentSuggestionRequests } from '../modules/wardrobe/infrastructure/schema';
import { ExtractionError } from '../platform/ai';
import { createFakeExtractor, createTestServer, samplePhoto, type Session } from '../test/harness';

// Real API, Postgres, auth and storage; only the AI provider is replaced (no network, no key).
const ai = createFakeExtractor();
let server: Awaited<ReturnType<typeof createTestServer>>;
let alice: Session;
let bob: Session;
let logs: string[];

beforeAll(async () => {
  server = await createTestServer({ extractor: ai.extractor, suggestionLimits: { perHour: 3, maxConcurrent: 2 } });
});
beforeEach(async () => {
  await server.reset();
  ai.reset();
  alice = await server.signIn('alice@example.com');
  bob = await server.signIn('bob@example.com');
  logs = [];
  for (const level of ['log', 'info', 'warn', 'error', 'debug'] as const) {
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

const suggest = (imageId: string, cookie = alice.cookie) =>
  server.request('POST', `/v1/garment-images/${imageId}/suggestions`, { cookie });
const errorCode = (body: unknown) => ApiErrorResponseSchema.parse(body).error.code;
const uploaded = async (cookie = alice.cookie) => server.uploadPhoto(cookie, await samplePhoto());
const storedRequests = (imageId: string) =>
  server.db.select().from(garmentSuggestionRequests).where(eq(garmentSuggestionRequests.imageId, imageId));

describe('garment suggestions', () => {
  it('tells a signed-in user that suggestions are available, and who processes the photo', async () => {
    const res = await server.request('GET', '/v1/garment-suggestions/availability', { cookie: alice.cookie });
    expect(res.status).toBe(200);
    expect(GarmentSuggestionsAvailabilitySchema.parse(res.body)).toEqual({ available: true, processor: 'Test AI Co' });
    expect((await server.request('GET', '/v1/garment-suggestions/availability')).status).toBe(401);
  });

  it("returns validated suggestions for the user's own uploaded photo", async () => {
    const imageId = await uploaded();
    const res = await suggest(imageId);

    expect(res.status).toBe(200);
    expect(GarmentSuggestionsResponseSchema.parse(res.body)).toEqual({
      suggestions: {
        category: 'top',
        type: 'shirt',
        style: 'western',
        name: 'White linen shirt',
        primaryColour: 'white',
        pattern: 'solid',
        fit: 'regular',
        length: 'hip',
        // Medium-confidence fabric is left out (SAMPLE_PROPOSAL).
        fabricWeight: 'light',
        formality: 2,
        occasions: ['college-day', 'hangout'],
      },
      unsupported: null,
    });
  });

  it('sends the provider only a downscaled, metadata-free copy of the processed photo', async () => {
    const imageId = await server.uploadPhoto(alice.cookie, await samplePhoto(2400, 1600));
    await suggest(imageId);

    expect(ai.images).toHaveLength(1);
    const sent = await sharp(ai.images[0]).metadata();
    expect(sent.format).toBe('jpeg');
    expect(Math.max(sent.width!, sent.height!)).toBeLessThanOrEqual(1024);
    expect(sent.exif).toBeUndefined();
    expect(sent.orientation ?? 1).toBe(1);
  });

  it('requires a signed-in user', async () => {
    const imageId = await uploaded();
    const res = await server.request('POST', `/v1/garment-images/${imageId}/suggestions`);
    expect(res.status).toBe(401);
    expect(ai.images).toHaveLength(0);
  });

  it("treats another user's photo exactly like a missing one, without calling the provider", async () => {
    const imageId = await uploaded(alice.cookie);
    const asBob = await suggest(imageId, bob.cookie);
    const missing = await suggest('00000000-0000-4000-8000-000000000000');
    const malformed = await suggest('not-a-uuid');

    for (const res of [asBob, missing, malformed]) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual(asBob.body);
    }
    expect(ai.images).toHaveLength(0);
  });

  it('waits for the upload to finish', async () => {
    const ticket = ImageUploadTicketSchema.parse((await server.request('POST', '/v1/garment-images', { cookie: alice.cookie })).body);
    const res = await suggest(ticket.imageId);
    expect(res.status).toBe(409);
    expect(ai.images).toHaveLength(0);
  });

  it('reads a photo once: repeating the request returns the stored result without a new provider call', async () => {
    const imageId = await uploaded();
    const first = await suggest(imageId);
    const second = await suggest(imageId);

    expect(second).toMatchObject({ status: 200, body: first.body });
    expect(ai.images).toHaveLength(1);
  });

  it('makes one provider call for simultaneous requests for the same photo (repeated taps)', async () => {
    const imageId = await uploaded();
    ai.hold();
    const first = suggest(imageId);
    await vi.waitFor(() => expect(ai.images).toHaveLength(1));
    const second = await suggest(imageId);
    ai.release();

    expect(second.status).toBe(409);
    expect((await first).status).toBe(200);
    expect(ai.images).toHaveLength(1);
  });

  it('turns requests away beyond the concurrency cap instead of queueing them', async () => {
    const images = [await uploaded(), await uploaded(), await uploaded()];
    ai.hold();
    const running = [suggest(images[0]!), suggest(images[1]!)];
    await vi.waitFor(() => expect(ai.images).toHaveLength(2));
    const third = await suggest(images[2]!);
    ai.release();

    expect(third.status).toBe(503);
    expect(errorCode(third.body)).toBe('unavailable');
    expect((await Promise.all(running)).map((r) => r.status)).toEqual([200, 200]);
  });

  it('limits each user per hour, counting failed attempts, and says when to retry', async () => {
    ai.next(async () => {
      throw new ExtractionError({ provider: 'test', category: 'timeout', status: null });
    });
    const failed = await uploaded();
    expect((await suggest(failed)).status).toBe(503);
    expect((await suggest(failed)).status).toBe(200); // a failed attempt may be retried
    expect((await suggest(await uploaded())).status).toBe(200);

    const limited = await suggest(await uploaded());
    expect(limited.status).toBe(429);
    expect(errorCode(limited.body)).toBe('rate_limited');
    expect(Number(limited.headers.get('retry-after'))).toBeGreaterThan(3500);
    expect(ai.images).toHaveLength(3);

    // Another user has their own allowance.
    expect((await suggest(await uploaded(bob.cookie), bob.cookie)).status).toBe(200);
  });

  it.each([
    ['times out', new ExtractionError({ provider: 'test', category: 'timeout', status: null })],
    ['returns invalid output', new ExtractionError({ provider: 'test', category: 'invalid_output', status: null })],
    ['fails unexpectedly', new Error('socket closed while sending sk-ant-SECRET for alice@example.com')],
  ])('answers with a generic 503, never a made-up result, when the provider %s', async (_case, error) => {
    ai.next(async () => {
      throw error;
    });
    const imageId = await uploaded();
    const res = await suggest(imageId);

    expect(res.status).toBe(503);
    expect(res.body).toEqual({
      error: { code: 'unavailable', message: "Suggestions aren't available right now. You can fill in the details yourself." },
    });
    expect(await storedRequests(imageId)).toMatchObject([{ status: 'failed', result: null }]);
    const output = logs.join('\n');
    expect(output).toContain(imageId);
    for (const secret of ['sk-ant-SECRET', 'alice@example.com', 'socket closed']) expect(output).not.toContain(secret);
  });

  it('logs each call with metadata only: no image data, no suggestion text', async () => {
    const imageId = await uploaded();
    await suggest(imageId);

    const output = logs.join('\n');
    expect(output).toContain('Garment suggestion call');
    expect(output).toContain(imageId);
    expect(output).toContain('"inputTokens":1500');
    expect(output).not.toContain(ai.images[0]!.toString('base64').slice(0, 40));
    expect(output).not.toContain('White linen shirt');
    expect(output).not.toContain(alice.email);
  });

  it('never writes to the wardrobe: only what the user saves becomes a garment, as their own values', async () => {
    const imageId = await uploaded();
    await suggest(imageId);
    expect((await server.request('GET', '/v1/garments', { cookie: alice.cookie })).body.garments).toEqual([]);

    // The user keeps the category, corrects the colour and drops the rest.
    const saved = GarmentSchema.parse(
      (
        await server.request('POST', '/v1/garments', {
          cookie: alice.cookie,
          body: { category: 'top', attributes: { primaryColour: 'cream' }, imageId, tagsConfirmed: true },
        })
      ).body,
    );
    expect(saved).toMatchObject({
      status: 'confirmed',
      type: null,
      tagsConfirmed: true,
      attributes: { primaryColour: 'cream' },
      attributeSources: { primaryColour: 'user' },
    });
  });

  it('retries a request whose server process was lost mid-call', async () => {
    const imageId = await uploaded();
    await server.db.insert(garmentSuggestionRequests).values({
      id: '11111111-1111-4111-8111-111111111111',
      ownerId: alice.userId,
      imageId,
      status: 'pending',
      provider: 'test',
      model: 'test-model',
      promptVersion: 'test-prompt.v1',
      createdAt: new Date(Date.now() - 10 * 60 * 1000),
    });

    expect((await suggest(imageId)).status).toBe(200);
    expect((await storedRequests(imageId)).map((r) => r.status).sort()).toEqual(['failed', 'succeeded']);
  });

  it('removes stored suggestions with the photo', async () => {
    const imageId = await uploaded();
    await suggest(imageId);
    const garment = GarmentSchema.parse(
      (await server.request('POST', '/v1/garments', { cookie: alice.cookie, body: { category: 'top', imageId } })).body,
    );
    await server.request('DELETE', `/v1/garments/${garment.id}`, { cookie: alice.cookie });

    const [remaining] = await server.db.select({ value: count() }).from(garmentSuggestionRequests);
    expect(remaining?.value).toBe(0);
  });
});

describe('garment suggestions with AI off', () => {
  let off: Awaited<ReturnType<typeof createTestServer>>;
  beforeAll(async () => {
    off = await createTestServer({ extractor: null });
  });
  afterAll(async () => {
    await off.close();
  });

  it('answers unavailable, and saving a garment by hand still works', async () => {
    const carol = await off.signIn('carol@example.com');
    const availability = await off.request('GET', '/v1/garment-suggestions/availability', { cookie: carol.cookie });
    expect(availability.body).toEqual({ available: false, processor: null });

    const imageId = await off.uploadPhoto(carol.cookie, await samplePhoto());

    const res = await off.request('POST', `/v1/garment-images/${imageId}/suggestions`, { cookie: carol.cookie });
    expect(res.status).toBe(503);
    expect(errorCode(res.body)).toBe('unavailable');

    const saved = await off.request('POST', '/v1/garments', { cookie: carol.cookie, body: { category: 'one-piece', imageId } });
    expect(saved.status).toBe(201);
  });
});
