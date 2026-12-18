import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ApiErrorResponseSchema, GarmentSchema, ListGarmentsResponseSchema } from '@fashion-saavy/contracts';
import { createTestServer, samplePhoto, type Session } from '../test/harness';

let server: Awaited<ReturnType<typeof createTestServer>>;
beforeAll(async () => {
  server = await createTestServer();
});
let alice: Session;
let bob: Session;
// Session cookies of two signed-in users.
let ALICE: string;
let BOB: string;
beforeEach(async () => {
  await server.reset();
  alice = await server.signIn('alice@example.com');
  bob = await server.signIn('bob@example.com');
  ALICE = alice.cookie;
  BOB = bob.cookie;
});
afterAll(async () => {
  await server.close();
});

const errorCode = (body: unknown) => ApiErrorResponseSchema.parse(body).error.code;
const MISSING_ID = '33333333-3333-4333-8333-333333333333';

async function createGarment(user: string, body: Record<string, unknown> = { category: 'top' }) {
  const res = await server.request('POST', '/v1/garments', { cookie: user, body });
  expect(res.status).toBe(201);
  return GarmentSchema.parse(res.body);
}

describe('creating and reading garments', () => {
  it('creates a confirmed garment whose attributes are all user-sourced, and lists it', async () => {
    const created = await createGarment(ALICE, {
      category: 'top',
      type: 'kurta-kurti',
      name: 'Navy kurta',
      attributes: {
        style: 'indian',
        primaryColour: 'navy',
        secondaryColour: 'gold',
        pattern: 'print',
        fit: 'regular',
        length: 'knee',
        fabric: 'cotton',
        fabricWeight: 'light',
        formality: 3,
        occasions: ['festival', 'college-day'],
      },
      tagsConfirmed: true,
    });

    expect(created).toMatchObject({
      category: 'top',
      type: 'kurta-kurti',
      name: 'Navy kurta',
      attributes: { style: 'indian', primaryColour: 'navy', length: 'knee', formality: 3, occasions: ['festival', 'college-day'] },
      attributeSources: { style: 'user', primaryColour: 'user', formality: 'user', occasions: 'user' },
      fitNote: null,
      status: 'confirmed',
      tagsConfirmed: true,
      image: null,
      originalImageUrl: null,
      cutoutImageUrl: null,
      cutoutStatus: null,
    });

    const list = ListGarmentsResponseSchema.parse((await server.request('GET', '/v1/garments', { cookie: ALICE })).body);
    expect(list.garments.map((g) => g.id)).toEqual([created.id]);

    const one = await server.request('GET', `/v1/garments/${created.id}`, { cookie: ALICE });
    expect(GarmentSchema.parse(one.body)).toEqual(created);
  });

  it('leaves the tags unconfirmed unless the user confirms them, and with no type unless one is given', async () => {
    expect(await createGarment(ALICE, { category: 'drape' })).toMatchObject({ category: 'drape', type: null, tagsConfirmed: false });
  });

  it('lists newest first', async () => {
    const first = await createGarment(ALICE);
    const second = await createGarment(ALICE, { category: 'bottom' });

    const list = ListGarmentsResponseSchema.parse((await server.request('GET', '/v1/garments', { cookie: ALICE })).body);
    expect(list.garments.map((g) => g.id)).toEqual([second.id, first.id]);
  });

  it.each([
    ['a missing category', {}],
    ['shoes, which are out of scope for V1', { category: 'shoes' }],
    ['a category from before the V1 taxonomy', { category: 'ethnic' }],
    ['a type from another category', { category: 'bottom', type: 'saree' }],
    ['a length on a bottom', { category: 'bottom', attributes: { length: 'knee' } }],
    ['a colour outside the V1 list', { category: 'top', attributes: { primaryColour: 'indigo' } }],
    ['a formality outside 1–5', { category: 'top', attributes: { formality: 6 } }],
    ['a fractional formality', { category: 'top', attributes: { formality: 2.5 } }],
    ['an unknown field such as an owner override', { category: 'top', ownerId: '22222222-2222-4222-8222-222222222222' }],
    ['an over-long name', { category: 'top', name: 'x'.repeat(81) }],
    ['a free-text attribute from before the V1 taxonomy', { category: 'top', attributes: { color: 'Indigo' } }],
    ['an occasion from before the shared list', { category: 'top', attributes: { occasions: ['festive'] } }],
    ['a malformed image id', { category: 'top', imageId: 'not-a-uuid' }],
  ])('rejects %s with validation_failed', async (_case, body) => {
    const res = await server.request('POST', '/v1/garments', { cookie: ALICE, body });

    expect(res.status).toBe(400);
    expect(errorCode(res.body)).toBe('validation_failed');
  });

  it('rejects malformed JSON as a validation failure, not a server error', async () => {
    const res = await server.request('POST', '/v1/garments', { cookie: ALICE, body: '{"category":' });

    expect(res.status).toBe(400);
    expect(errorCode(res.body)).toBe('validation_failed');
  });

  it('reports missing and malformed ids as not_found', async () => {
    for (const id of [MISSING_ID, 'not-a-uuid']) {
      for (const [method, body] of [['GET'], ['PATCH', { name: 'x' }], ['DELETE']] as const) {
        const res = await server.request(method, `/v1/garments/${id}`, { cookie: ALICE, body });
        expect(res.status).toBe(404);
        expect(errorCode(res.body)).toBe('not_found');
      }
    }
  });
});

describe('updating and deleting', () => {
  it('applies a partial update, clears fields with null, and bumps updatedAt', async () => {
    const created = await createGarment(ALICE, { category: 'top', name: 'Old', fitNote: 'Runs small' });

    const res = await server.request('PATCH', `/v1/garments/${created.id}`, {
      cookie: ALICE,
      body: { category: 'layer', fitNote: null, attributes: { pattern: 'print' } },
    });

    expect(res.status).toBe(200);
    const updated = GarmentSchema.parse(res.body);
    expect(updated).toMatchObject({
      category: 'layer',
      name: 'Old',
      fitNote: null,
      attributes: { pattern: 'print' },
      attributeSources: { pattern: 'user' },
    });
    expect(Date.parse(updated.updatedAt)).toBeGreaterThanOrEqual(Date.parse(created.updatedAt));
  });

  it('rejects an empty update and invalid values', async () => {
    const created = await createGarment(ALICE);

    for (const body of [{}, { category: 'shoes' }, { category: null }, { status: 'draft' }]) {
      const res = await server.request('PATCH', `/v1/garments/${created.id}`, { cookie: ALICE, body });
      expect(res.status).toBe(400);
      expect(errorCode(res.body)).toBe('validation_failed');
    }
  });

  it('checks the taxonomy rules against the garment as it would be saved, not the patch alone', async () => {
    const dress = await createGarment(ALICE, { category: 'one-piece', type: 'saree', attributes: { length: 'calf' } });

    for (const body of [
      { category: 'bottom' }, // the saree type and the length no longer fit
      { category: 'bottom', type: null }, // the length still doesn't
      { type: 'jeans' },
    ]) {
      const res = await server.request('PATCH', `/v1/garments/${dress.id}`, { cookie: ALICE, body });
      expect(res.status, JSON.stringify(body)).toBe(400);
      expect(errorCode(res.body)).toBe('validation_failed');
    }

    const moved = await server.request('PATCH', `/v1/garments/${dress.id}`, {
      cookie: ALICE,
      body: { category: 'bottom', type: 'palazzo', attributes: {}, tagsConfirmed: true },
    });
    expect(moved.status).toBe(200);
    expect(GarmentSchema.parse(moved.body)).toMatchObject({ category: 'bottom', type: 'palazzo', attributes: {}, tagsConfirmed: true });
  });

  it('deletes a garment', async () => {
    const created = await createGarment(ALICE);

    expect((await server.request('DELETE', `/v1/garments/${created.id}`, { cookie: ALICE })).status).toBe(204);
    expect((await server.request('GET', `/v1/garments/${created.id}`, { cookie: ALICE })).status).toBe(404);
  });
});

describe('authorization boundaries', () => {
  it('requires a valid session', async () => {
    const forged = 'better-auth.session_token=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA.forgedsignature';
    const tampered = `${ALICE}x`; // a real session token with its signature altered
    for (const cookie of [undefined, forged, tampered]) {
      const res = await server.request('GET', '/v1/garments', { cookie });
      expect(res.status).toBe(401);
      expect(errorCode(res.body)).toBe('unauthorized');
    }
  });

  it('no longer accepts the removed development identity header', async () => {
    const res = await server.request('GET', '/v1/garments', { headers: { 'x-dev-user-id': alice.userId } });
    expect(res.status).toBe(401);
  });

  it("keeps each user's wardrobe private: other users' garments look missing", async () => {
    const alices = await createGarment(ALICE, { category: 'top', name: 'Alice top' });

    const bobList = ListGarmentsResponseSchema.parse((await server.request('GET', '/v1/garments', { cookie: BOB })).body);
    expect(bobList.garments).toEqual([]);

    for (const [method, body] of [['GET'], ['PATCH', { name: 'Taken' }], ['DELETE']] as const) {
      const res = await server.request(method, `/v1/garments/${alices.id}`, { cookie: BOB, body });
      expect(res.status).toBe(404);
    }

    const stillAlices = GarmentSchema.parse((await server.request('GET', `/v1/garments/${alices.id}`, { cookie: ALICE })).body);
    expect(stillAlices.name).toBe('Alice top');
  });

  it("won't attach another user's photo", async () => {
    const alicesPhoto = await server.uploadPhoto(ALICE, await samplePhoto());

    const res = await server.request('POST', '/v1/garments', { cookie: BOB, body: { category: 'top', imageId: alicesPhoto } });
    expect(res.status).toBe(400);
    expect(errorCode(res.body)).toBe('validation_failed');
  });
});
