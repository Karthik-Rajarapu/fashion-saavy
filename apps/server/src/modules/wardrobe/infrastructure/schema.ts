import { sql } from 'drizzle-orm';
import { boolean, check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import {
  CUTOUT_STATUSES,
  GARMENT_CATEGORIES,
  GARMENT_TYPES,
  GARMENT_TYPE_VALUES,
  type GarmentSuggestionsResponse,
} from '@fashion-saavy/contracts';
import type { StoredAttributes } from '../domain/attributes';

const list = (values: readonly string[]) => values.map((v) => `'${v}'`).join(', ');

// Owner columns hold the authenticated user's id. There is no users table yet: Better Auth will own identity
// tables, and a foreign key is added when it lands (ARCHITECTURE.md §11).

export const garmentImages = pgTable(
  'garment_images',
  {
    id: uuid().primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    status: text({ enum: ['pending', 'ready'] }).notNull(),
    displayKey: text('display_key'),
    thumbnailKey: text('thumbnail_key'),
    width: integer(),
    height: integer(),
    // The background-removed cutout. Pending until the cutout job runs (not built yet; ARCHITECTURE.md §10).
    cutoutKey: text('cutout_key'),
    cutoutStatus: text('cutout_status', { enum: CUTOUT_STATUSES }).notNull().default('pending'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('garment_images_owner_idx').on(t.ownerId),
    check('garment_images_cutout_status_check', sql.raw(`cutout_status in (${list(CUTOUT_STATUSES)})`)),
  ],
);

export const garments = pgTable(
  'garments',
  {
    id: uuid().primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    // Null only while the tags are unconfirmed (garments_confirmed_category_check).
    category: text({ enum: GARMENT_CATEGORIES }),
    type: text({ enum: GARMENT_TYPE_VALUES }),
    name: text(),
    attributes: jsonb().$type<StoredAttributes>().notNull().default({}),
    fitNote: text('fit_note'),
    status: text({ enum: ['draft', 'confirmed'] }).notNull(),
    tagsConfirmed: boolean('tags_confirmed').notNull().default(false),
    // One photo belongs to at most one garment.
    imageId: uuid('image_id')
      .unique()
      .references(() => garmentImages.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('garments_owner_created_idx').on(t.ownerId, t.createdAt),
    // Clothing only: the database rejects categories outside the V1 taxonomy (no shoes or accessories).
    check('garments_category_check', sql.raw(`category in (${list(GARMENT_CATEGORIES)})`)),
    // A type belongs to its category; a garment without a category has no type.
    check(
      'garments_type_check',
      sql.raw(
        // coalesce: with a null category the comparison is null, which a check would let through.
        `type is null or coalesce(${GARMENT_CATEGORIES.map((c) => `(category = '${c}' and type in (${list(GARMENT_TYPES[c])}))`).join(' or ')}, false)`,
      ),
    ),
    check('garments_confirmed_category_check', sql`category is not null or not tags_confirmed`),
  ],
);

/**
 * One row per AI suggestion attempt for a photo. It stores only the structured result and call metadata, never image
 * data or the model's raw text. Rows serve as the cached result (one successful call per photo), the in-flight lock
 * against repeated taps, the per-user rate-limit count and the cost log. They go when the photo is deleted.
 */
export const garmentSuggestionRequests = pgTable(
  'garment_suggestion_requests',
  {
    id: uuid().primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    imageId: uuid('image_id')
      .notNull()
      .references(() => garmentImages.id, { onDelete: 'cascade' }),
    status: text({ enum: ['pending', 'succeeded', 'failed'] }).notNull(),
    result: jsonb().$type<GarmentSuggestionsResponse>(),
    failureCategory: text('failure_category'),
    provider: text().notNull(),
    model: text().notNull(),
    promptVersion: text('prompt_version').notNull(),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    latencyMs: integer('latency_ms'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (t) => [
    index('garment_suggestion_requests_owner_created_idx').on(t.ownerId, t.createdAt),
    // At most one call in flight or succeeded per photo: repeated taps reuse it instead of calling the provider again.
    uniqueIndex('garment_suggestion_requests_active_image_idx')
      .on(t.imageId)
      .where(sql`status in ('pending', 'succeeded')`),
  ],
);
