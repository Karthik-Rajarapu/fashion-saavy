import { z } from 'zod';
import { OCCASIONS, OccasionSchema } from './occasions';

/*
 * The V1 garment taxonomy and attributes (docs/PRODUCT.md, "Garment taxonomy (V1)"). This file is the single source
 * of truth for their values: the server, the database checks, the AI prompt schema and the app all derive from it.
 * Clothing only: shoes, accessories, innerwear, nightwear and swimwear are out of scope for V1.
 */

/** The category is also the outfit slot. */
export const GARMENT_CATEGORIES = ['top', 'bottom', 'one-piece', 'layer', 'drape'] as const;
export const GarmentCategorySchema = z.enum(GARMENT_CATEGORIES);
export type GarmentCategory = z.infer<typeof GarmentCategorySchema>;

/** The types each category allows. Every category also has "other". */
export const GARMENT_TYPES = {
  top: [
    't-shirt',
    'shirt',
    'polo',
    'top-blouse',
    'crop-top',
    'tank-top',
    'sweater',
    'sweatshirt',
    'hoodie',
    'kurta-kurti',
    'ethnic-blouse',
    'other',
  ],
  bottom: [
    'jeans',
    'trousers',
    'chinos',
    'cargo-pants',
    'joggers-track-pants',
    'shorts',
    'skirt',
    'leggings',
    'palazzo',
    'salwar-churidar',
    'dhoti-pants',
    'other',
  ],
  'one-piece': ['dress', 'jumpsuit', 'dungarees', 'saree', 'lehenga-set', 'other'],
  layer: ['jacket', 'denim-jacket', 'blazer', 'overshirt-shacket', 'cardigan', 'coat', 'nehru-jacket', 'shrug', 'other'],
  drape: ['dupatta', 'stole-scarf', 'other'],
} as const satisfies Record<GarmentCategory, readonly string[]>;

export type GarmentTypeOf<C extends GarmentCategory> = (typeof GARMENT_TYPES)[C][number];
export type GarmentType = GarmentTypeOf<GarmentCategory>;

/** Every type value, once ("other" belongs to every category). */
export const GARMENT_TYPE_VALUES = [...new Set(Object.values(GARMENT_TYPES).flat())] as [GarmentType, ...GarmentType[]];
export const GarmentTypeSchema = z.enum(GARMENT_TYPE_VALUES);

export function isTypeOfCategory(category: GarmentCategory, type: GarmentType): boolean {
  return (GARMENT_TYPES[category] as readonly string[]).includes(type);
}

/**
 * One-piece types that are worn with a Top: a blouse with a saree, a T-shirt under dungarees. An outfit built on
 * one of these may add a Top to the One-piece (docs/PRODUCT.md, outfit composition).
 */
export const ONE_PIECE_PAIRS_WITH_TOP = {
  dress: false,
  jumpsuit: false,
  dungarees: true,
  saree: true,
  'lehenga-set': false,
  other: false,
} as const satisfies Record<GarmentTypeOf<'one-piece'>, boolean>;

export const GARMENT_STYLES = ['western', 'indian', 'fusion'] as const;

export const GARMENT_COLOURS = [
  'white',
  'cream',
  'beige',
  'brown',
  'black',
  'grey',
  'navy',
  'blue',
  'denim-blue',
  'sky-blue',
  'teal',
  'green',
  'olive',
  'mustard',
  'orange',
  'rust',
  'red',
  'maroon',
  'pink',
  'peach',
  'plum',
  'gold',
  'silver',
  'multicolour',
] as const;
export type GarmentColour = (typeof GARMENT_COLOURS)[number];

export const GARMENT_PATTERNS = ['solid', 'print'] as const;
export const GARMENT_FITS = ['relaxed', 'regular', 'fitted'] as const;
export const GARMENT_LENGTHS = ['hip', 'mid-thigh', 'knee', 'calf'] as const;
/** Length describes only these categories. */
export const LENGTH_CATEGORIES = ['top', 'one-piece'] as const satisfies readonly GarmentCategory[];
export const GARMENT_FABRICS = ['cotton', 'linen', 'denim', 'silk', 'wool', 'synthetic', 'blend', 'unsure'] as const;
export const GARMENT_FABRIC_WEIGHTS = ['light', 'medium', 'heavy'] as const;
/** 1 is the most casual, 5 the most formal. */
export const FORMALITY_MIN = 1;
export const FORMALITY_MAX = 5;

const shortText = (max: number) => z.string().trim().min(1).max(max);

/**
 * Editable, descriptive attributes. Every field is optional; the user fills in what they know. A missing field is
 * unknown, which is how `secondaryColour` and `length` are left empty. Rules that depend on the category (length)
 * are checked by the server against the whole garment.
 */
export const GarmentAttributesSchema = z
  .object({
    style: z.enum(GARMENT_STYLES),
    primaryColour: z.enum(GARMENT_COLOURS),
    secondaryColour: z.enum(GARMENT_COLOURS),
    pattern: z.enum(GARMENT_PATTERNS),
    fit: z.enum(GARMENT_FITS),
    length: z.enum(GARMENT_LENGTHS),
    fabric: z.enum(GARMENT_FABRICS),
    fabricWeight: z.enum(GARMENT_FABRIC_WEIGHTS),
    formality: z.number().int().min(FORMALITY_MIN).max(FORMALITY_MAX),
    occasions: z.array(OccasionSchema).max(OCCASIONS.length),
  })
  .partial()
  .strict();
export type GarmentAttributes = z.infer<typeof GarmentAttributesSchema>;
export type GarmentAttributeName = keyof GarmentAttributes;
export const GARMENT_ATTRIBUTE_NAMES = Object.keys(GarmentAttributesSchema.shape) as [
  GarmentAttributeName,
  ...GarmentAttributeName[],
];

/** Who set each attribute. AI-proposed values never overwrite user-confirmed ones (ARCHITECTURE.md §14). */
export const AttributeSourceSchema = z.enum(['user', 'ai']);

/**
 * Background removal state of a garment's photo. `pending` until the cutout job has run (not built yet),
 * `use-original` when the user chose the photo as it is.
 */
export const CUTOUT_STATUSES = ['pending', 'done', 'failed', 'use-original'] as const;
export const CutoutStatusSchema = z.enum(CUTOUT_STATUSES);
export type CutoutStatus = z.infer<typeof CutoutStatusSchema>;

export const GarmentImageSchema = z.object({
  id: z.uuid(),
  /** Short-lived signed URLs; never cache them as identifiers. Use `id` for that. */
  displayUrl: z.url(),
  thumbnailUrl: z.url(),
  expiresAt: z.iso.datetime(),
});
export type GarmentImage = z.infer<typeof GarmentImageSchema>;

/**
 * A garment as returned by the API. Ownership is not part of the payload: the server derives the owner
 * from the authenticated session and never accepts it from a client.
 */
export const GarmentSchema = z.object({
  id: z.uuid(),
  /** Null only while `tagsConfirmed` is false (e.g. a garment migrated from the old "ethnic" category). */
  category: GarmentCategorySchema.nullable(),
  /** One of the category's types, or null when not set. */
  type: GarmentTypeSchema.nullable(),
  name: z.string().nullable(),
  attributes: GarmentAttributesSchema,
  attributeSources: z.partialRecord(z.enum(GARMENT_ATTRIBUTE_NAMES), AttributeSourceSchema),
  /** Null means the garment fits as expected (the default assumption). */
  fitNote: z.string().nullable(),
  status: z.enum(['draft', 'confirmed']),
  /** True once the user has reviewed and saved the tags. */
  tagsConfirmed: z.boolean(),
  image: GarmentImageSchema.nullable(),
  /** The processed photo (signed, short-lived; the same as `image.displayUrl`). Null when there is no photo. */
  originalImageUrl: z.url().nullable(),
  /** The background-removed cutout (signed, short-lived), once it exists. */
  cutoutImageUrl: z.url().nullable(),
  /** Null when there is no photo. */
  cutoutStatus: CutoutStatusSchema.nullable(),
  createdAt: z.iso.datetime(),
  updatedAt: z.iso.datetime(),
});
export type Garment = z.infer<typeof GarmentSchema>;

export const CreateGarmentRequestSchema = z
  .object({
    category: GarmentCategorySchema,
    type: GarmentTypeSchema.optional(),
    name: shortText(80).optional(),
    attributes: GarmentAttributesSchema.optional(),
    fitNote: shortText(200).optional(),
    /** An image the same user uploaded through `POST /v1/garment-images`. */
    imageId: z.uuid().optional(),
    /** Whether the user reviewed the tags. Defaults to false. */
    tagsConfirmed: z.boolean().optional(),
  })
  .strict();
export type CreateGarmentRequest = z.infer<typeof CreateGarmentRequestSchema>;

/** Partial update. `null` clears a field; `attributes` replaces the whole attribute set. */
export const UpdateGarmentRequestSchema = z
  .object({
    category: GarmentCategorySchema,
    type: GarmentTypeSchema.nullable(),
    name: shortText(80).nullable(),
    attributes: GarmentAttributesSchema,
    fitNote: shortText(200).nullable(),
    imageId: z.uuid().nullable(),
    tagsConfirmed: z.boolean(),
  })
  .partial()
  .strict()
  .refine((body) => Object.keys(body).length > 0, { message: 'Provide at least one field to update' });
export type UpdateGarmentRequest = z.infer<typeof UpdateGarmentRequestSchema>;

export const ListGarmentsResponseSchema = z.object({ garments: z.array(GarmentSchema) });
export type ListGarmentsResponse = z.infer<typeof ListGarmentsResponseSchema>;

/**
 * Attribute suggestions read from a garment photo by AI. Every field is optional: the server leaves out anything it
 * couldn't read confidently. Suggestions are never saved by themselves; the user reviews them and saves what they
 * choose, which makes those values user-confirmed.
 */
export const GarmentSuggestionsSchema = GarmentAttributesSchema.extend({
  category: GarmentCategorySchema,
  type: GarmentTypeSchema,
  name: shortText(80),
  occasions: z.array(OccasionSchema).min(1).max(OCCASIONS.length),
})
  .partial()
  .strict();
export type GarmentSuggestions = z.infer<typeof GarmentSuggestionsSchema>;

/**
 * Response of `GET /v1/garment-suggestions/availability`: whether suggestions can be offered, and which company
 * would process the photo (shown to the user before anything is sent).
 */
export const GarmentSuggestionsAvailabilitySchema = z.object({
  available: z.boolean(),
  processor: z.string().nullable(),
});
export type GarmentSuggestionsAvailability = z.infer<typeof GarmentSuggestionsAvailabilitySchema>;

/** Response of `POST /v1/garment-images/:imageId/suggestions`. */
export const GarmentSuggestionsResponseSchema = z.object({
  suggestions: GarmentSuggestionsSchema,
  /** Set when the photo doesn't show a supported garment; `suggestions` is then empty. */
  unsupported: z.enum(['shoes', 'not_clothing']).nullable(),
});
export type GarmentSuggestionsResponse = z.infer<typeof GarmentSuggestionsResponseSchema>;

/**
 * Response of `POST /v1/garment-images`: where and how to upload the photo. Shaped like an S3 presigned POST,
 * so the storage backend can change without changing clients: send `multipart/form-data` to `url` with every
 * entry of `fields` plus the file under `fileField`.
 */
export const ImageUploadTicketSchema = z.object({
  imageId: z.uuid(),
  url: z.url(),
  fields: z.record(z.string(), z.string()),
  fileField: z.string(),
  maxBytes: z.number().int().positive(),
  acceptedTypes: z.array(z.string()),
  expiresAt: z.iso.datetime(),
});
export type ImageUploadTicket = z.infer<typeof ImageUploadTicketSchema>;
