import type {
  GARMENT_COLOURS,
  GARMENT_FABRIC_WEIGHTS,
  GARMENT_FABRICS,
  GARMENT_FITS,
  GARMENT_LENGTHS,
  GARMENT_PATTERNS,
  GARMENT_STYLES,
  GarmentCategory,
  GarmentType,
  Occasion,
} from '@fashion-saavy/contracts';
import { useGarments } from '../../api/garments';

/**
 * The user's wardrobe as other screens see it, from the API (persisted server-side).
 * `garmentCount` is null while loading or after an error, so screens never claim an empty wardrobe they
 * haven't confirmed.
 */
export type WardrobeSummary = { garmentCount: number | null; isError: boolean };

export function useWardrobeSummary(): WardrobeSummary {
  const garments = useGarments();
  return { garmentCount: garments.data?.length ?? null, isError: garments.isError };
}

/** Display labels for the V1 taxonomy (docs/PRODUCT.md). Clothing only: no shoes or accessories in V1. */
export const CATEGORY_LABELS: Record<GarmentCategory, { plural: string; singular: string }> = {
  top: { plural: 'Tops', singular: 'Top' },
  bottom: { plural: 'Bottoms', singular: 'Bottom' },
  'one-piece': { plural: 'One-pieces', singular: 'One-piece' },
  layer: { plural: 'Layers', singular: 'Layer' },
  drape: { plural: 'Drapes', singular: 'Drape' },
};

/** Shown for a garment that has no category yet (e.g. one moved from the old "ethnic wear" category). */
export const NO_CATEGORY_LABEL = 'Needs a category';

export const categoryLabel = (category: GarmentCategory | null) =>
  category ? CATEGORY_LABELS[category].singular : NO_CATEGORY_LABEL;

export const TYPE_LABELS: Record<GarmentType, string> = {
  't-shirt': 'T-shirt',
  shirt: 'Shirt',
  polo: 'Polo',
  'top-blouse': 'Top/Blouse',
  'crop-top': 'Crop top',
  'tank-top': 'Tank top',
  sweater: 'Sweater',
  sweatshirt: 'Sweatshirt',
  hoodie: 'Hoodie',
  'kurta-kurti': 'Kurta/Kurti',
  'ethnic-blouse': 'Ethnic blouse',
  jeans: 'Jeans',
  trousers: 'Trousers',
  chinos: 'Chinos',
  'cargo-pants': 'Cargo pants',
  'joggers-track-pants': 'Joggers/Track pants',
  shorts: 'Shorts',
  skirt: 'Skirt',
  leggings: 'Leggings',
  palazzo: 'Palazzo',
  'salwar-churidar': 'Salwar/Churidar',
  'dhoti-pants': 'Dhoti pants',
  dress: 'Dress',
  jumpsuit: 'Jumpsuit',
  dungarees: 'Dungarees',
  saree: 'Saree',
  'lehenga-set': 'Lehenga set',
  jacket: 'Jacket',
  'denim-jacket': 'Denim jacket',
  blazer: 'Blazer',
  'overshirt-shacket': 'Overshirt/Shacket',
  cardigan: 'Cardigan',
  coat: 'Coat',
  'nehru-jacket': 'Nehru jacket',
  shrug: 'Shrug',
  dupatta: 'Dupatta',
  'stole-scarf': 'Stole/Scarf',
  other: 'Other',
};

export const STYLE_LABELS: Record<(typeof GARMENT_STYLES)[number], string> = {
  western: 'Western',
  indian: 'Indian',
  fusion: 'Fusion',
};

export const COLOUR_LABELS: Record<(typeof GARMENT_COLOURS)[number], string> = {
  white: 'White',
  cream: 'Cream',
  beige: 'Beige',
  brown: 'Brown',
  black: 'Black',
  grey: 'Grey',
  navy: 'Navy',
  blue: 'Blue',
  'denim-blue': 'Denim blue',
  'sky-blue': 'Sky blue',
  teal: 'Teal',
  green: 'Green',
  olive: 'Olive',
  mustard: 'Mustard',
  orange: 'Orange',
  rust: 'Rust',
  red: 'Red',
  maroon: 'Maroon',
  pink: 'Pink',
  peach: 'Peach',
  plum: 'Plum',
  gold: 'Gold',
  silver: 'Silver',
  multicolour: 'Multicolour',
};

export const PATTERN_LABELS: Record<(typeof GARMENT_PATTERNS)[number], string> = { solid: 'Solid', print: 'Print' };

export const FIT_LABELS: Record<(typeof GARMENT_FITS)[number], string> = {
  relaxed: 'Relaxed',
  regular: 'Regular',
  fitted: 'Fitted',
};

export const LENGTH_LABELS: Record<(typeof GARMENT_LENGTHS)[number], string> = {
  hip: 'Hip',
  'mid-thigh': 'Mid-thigh',
  knee: 'Knee',
  calf: 'Calf',
};

export const FABRIC_LABELS: Record<(typeof GARMENT_FABRICS)[number], string> = {
  cotton: 'Cotton',
  linen: 'Linen',
  denim: 'Denim',
  silk: 'Silk',
  wool: 'Wool',
  synthetic: 'Synthetic',
  blend: 'Blend',
  unsure: 'Not sure',
};

export const FABRIC_WEIGHT_LABELS: Record<(typeof GARMENT_FABRIC_WEIGHTS)[number], string> = {
  light: 'Light',
  medium: 'Medium',
  heavy: 'Heavy',
};

/** 1 is the most casual, 5 the most formal. */
export const FORMALITY_LABELS: Record<number, string> = {
  1: '1 · Very casual',
  2: '2 · Casual',
  3: '3 · Smart casual',
  4: '4 · Dressy',
  5: '5 · Formal',
};

export const OCCASION_LABELS: Record<Occasion, string> = {
  hangout: 'Hanging out',
  'college-day': 'College day',
  'lab-day': 'Lab day',
  'college-fest': 'College fest',
  'ethnic-day': 'Ethnic day',
  'date-dinner': 'Date / dinner',
  festival: 'Festival',
  'family-function': 'Family function',
  interview: 'Interview',
};

export function pieceCount(count: number): string {
  return count === 1 ? '1 piece' : `${count} pieces`;
}
