import { z } from 'zod';

/**
 * The one list of occasions, shared by the questionnaire ("What do you dress for most?"), garment tags and, later,
 * the recommender (docs/ONBOARDING.md, docs/PRODUCT.md). Extend it additively.
 */
export const OCCASIONS = [
  'hangout',
  'college-day',
  'lab-day',
  'college-fest',
  'ethnic-day',
  'date-dinner',
  'festival',
  'family-function',
  'interview',
] as const;
export const OccasionSchema = z.enum(OCCASIONS);
export type Occasion = z.infer<typeof OccasionSchema>;
