import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/*
 * Runs the real migrations against legacy rows: everything up to 0002 first, then the taxonomy migration (0003) on
 * top, exactly as an existing development database is upgraded on server start.
 */

const MIGRATIONS_DIR = fileURLToPath(new URL('../../../../drizzle', import.meta.url));
const BEFORE_TAXONOMY = 3; // 0000–0002

const OWNER = '11111111-1111-4111-8111-111111111111';
const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

let client: PGlite;
let db: ReturnType<typeof drizzle>;
let olderMigrations: string;

async function insertLegacyGarment(n: number, category: string, attributes: Record<string, unknown>) {
  await db.execute(sql`
    insert into garments (id, owner_id, category, attributes, status)
    values (${id(n)}, ${OWNER}, ${category}, ${JSON.stringify(attributes)}::jsonb, 'confirmed')`);
}

const user = (value: unknown) => ({ value, source: 'user' });

beforeAll(async () => {
  // A copy of the migrations folder whose journal stops before the taxonomy migration.
  olderMigrations = await mkdtemp(join(tmpdir(), 'fashion-saavy-migrations-'));
  await cp(MIGRATIONS_DIR, olderMigrations, { recursive: true });
  const journalPath = join(olderMigrations, 'meta', '_journal.json');
  const journal = JSON.parse(await readFile(journalPath, 'utf8')) as { entries: unknown[] };
  journal.entries = journal.entries.slice(0, BEFORE_TAXONOMY);
  await writeFile(journalPath, JSON.stringify(journal));

  client = new PGlite();
  db = drizzle({ client });
  await migrate(db, { migrationsFolder: olderMigrations });

  await insertLegacyGarment(1, 'top', {
    color: user('White'),
    pattern: user('Solid'),
    material: user('Linen'),
    occasions: user(['college', 'everyday']),
  });
  await insertLegacyGarment(2, 'ethnic', { color: user('Saffron'), pattern: user('Embroidered'), occasions: user(['festive']) });
  await insertLegacyGarment(3, 'dress', { color: user('Sky blue'), material: user('Polyester') });
  await insertLegacyGarment(4, 'layer', { color: { value: 'Gray', source: 'ai' }, occasions: user(['evening', 'formal']) });
  await insertLegacyGarment(5, 'bottom', {});

  await db.execute(sql`insert into garment_images (id, owner_id, status) values (${id(100)}, ${OWNER}, 'ready')`);
  await db.execute(sql`
    insert into garment_suggestion_requests (id, owner_id, image_id, status, result, provider, model, prompt_version)
    values (${id(200)}, ${OWNER}, ${id(100)}, 'succeeded', '{"suggestions":{"category":"ethnic"},"unsupported":null}'::jsonb,
            'test', 'test-model', 'garment-attributes.v1')`);

  await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
}, 60_000);

afterAll(async () => {
  await client?.close();
  if (olderMigrations) await rm(olderMigrations, { recursive: true, force: true });
});

async function garment(n: number) {
  const { rows } = await db.execute<{ category: string | null; type: string | null; tags_confirmed: boolean; attributes: unknown }>(
    sql`select category, type, tags_confirmed, attributes from garments where id = ${id(n)}`,
  );
  return rows[0];
}

describe('taxonomy migration (0003)', () => {
  it('keeps top, bottom and layer, and maps legacy attributes to V1 values with their source', async () => {
    expect(await garment(1)).toEqual({
      category: 'top',
      type: null,
      tags_confirmed: false,
      attributes: {
        primaryColour: user('white'),
        pattern: user('solid'),
        fabric: user('linen'),
        // "everyday" has no V1 equivalent.
        occasions: user(['college-day']),
      },
    });
    expect(await garment(5)).toEqual({ category: 'bottom', type: null, tags_confirmed: false, attributes: {} });
    expect(await garment(4)).toMatchObject({
      category: 'layer',
      // An AI-sourced value stays AI-sourced; "evening" and "formal" have no V1 equivalent.
      attributes: { primaryColour: { value: 'grey', source: 'ai' } },
    });
  });

  it('turns ethnic wear into an Indian-style garment with no category, awaiting review', async () => {
    expect(await garment(2)).toEqual({
      category: null,
      type: null,
      tags_confirmed: false,
      attributes: {
        style: user('indian'),
        // "Saffron" isn't a V1 colour, so it is dropped rather than guessed.
        pattern: user('print'),
        occasions: user(['festival']),
      },
    });
  });

  it('maps dress to One-piece, and colour and fabric synonyms to V1 values', async () => {
    expect(await garment(3)).toMatchObject({
      category: 'one-piece',
      attributes: { primaryColour: user('sky-blue'), fabric: user('synthetic') },
    });
  });

  it('gives existing photos a pending cutout', async () => {
    const { rows } = await db.execute(sql`select cutout_status, cutout_key from garment_images where id = ${id(100)}`);
    expect(rows).toEqual([{ cutout_status: 'pending', cutout_key: null }]);
  });

  it('retires stored suggestions in the old shape, keeping them as the cost log', async () => {
    const { rows } = await db.execute(sql`select status, failure_category from garment_suggestion_requests where id = ${id(200)}`);
    expect(rows).toEqual([{ status: 'failed', failure_category: 'superseded' }]);
  });

  it('allows a missing category only while the tags are unconfirmed', async () => {
    await expect(db.execute(sql`update garments set tags_confirmed = true where id = ${id(2)}`)).rejects.toThrow();
    await db.execute(sql`update garments set category = 'top', type = 'kurta-kurti', tags_confirmed = true where id = ${id(2)}`);
    expect(await garment(2)).toMatchObject({ category: 'top', type: 'kurta-kurti', tags_confirmed: true });
  });

  it('rejects old categories, shoes, and a type from another category', async () => {
    for (const category of ['ethnic', 'dress', 'shoes']) {
      await expect(db.execute(sql`update garments set category = ${category} where id = ${id(5)}`)).rejects.toThrow();
    }
    await expect(db.execute(sql`update garments set type = 'saree' where id = ${id(5)}`)).rejects.toThrow();
    await expect(db.execute(sql`update garments set category = null, type = 'jeans' where id = ${id(5)}`)).rejects.toThrow();
  });
});
