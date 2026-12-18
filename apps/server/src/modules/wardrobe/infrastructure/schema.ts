import { sql } from 'drizzle-orm';
import { check, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from 'drizzle-orm/pg-core';
import { GARMENT_CATEGORIES, type GarmentSuggestionsResponse } from '@fashion-saavy/contracts';
import type { StoredAttributes } from '../domain/attributes';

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
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('garment_images_owner_idx').on(t.ownerId)],
);

export const garments = pgTable(
  'garments',
  {
    id: uuid().primaryKey(),
    ownerId: uuid('owner_id').notNull(),
    category: text({ enum: GARMENT_CATEGORIES }).notNull(),
    name: text(),
    attributes: jsonb().$type<StoredAttributes>().notNull().default({}),
    fitNote: text('fit_note'),
    status: text({ enum: ['draft', 'confirmed'] }).notNull(),
    // One photo belongs to at most one garment.
    imageId: uuid('image_id')
      .unique()
      .references(() => garmentImages.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('garments_owner_created_idx').on(t.ownerId, t.createdAt),
    // Clothing only: the database rejects categories outside the V1 list (no shoes).
    check('garments_category_check', sql.raw(`category in (${GARMENT_CATEGORIES.map((c) => `'${c}'`).join(', ')})`)),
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
