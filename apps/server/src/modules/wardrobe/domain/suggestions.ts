import {
  GarmentSuggestionsResponseSchema,
  isTypeOfCategory,
  LENGTH_CATEGORIES,
  type GarmentSuggestionsResponse,
} from '@fashion-saavy/contracts';
import type { GarmentProposal } from '../../../platform/ai';

type Proposed<T> = { value: T | null; confidence: 'high' | 'medium' | 'low' };

/** Low-confidence values are dropped: an empty field is better than a wrong suggestion. */
const confident = <T>({ value, confidence }: Proposed<T>, minimum: 'high' | 'medium' = 'medium'): T | null =>
  value !== null && (confidence === 'high' || (minimum === 'medium' && confidence === 'medium')) ? value : null;

/** Single-line, trimmed text within the contract's limit; anything longer is dropped rather than cut mid-word. */
function text(value: string | null, max: number): string | undefined {
  const clean = value?.replace(/\s+/g, ' ').trim();
  return clean && clean.length <= max ? clean : undefined;
}

/**
 * Turns the model's proposal into suggestions the user can review. The model proposes; this decides what is shown:
 * - only supported garments, and only confident values;
 * - a type only together with its category, and only when it belongs to it;
 * - length only for tops and one-pieces, a second colour only when it differs from the first;
 * - fabric only when certain (it is rarely visible in a photo).
 * The result is validated against the shared contract before it leaves.
 */
export function toSuggestions(proposal: GarmentProposal): GarmentSuggestionsResponse {
  if (proposal.subject !== 'garment') {
    return { suggestions: {}, unsupported: proposal.subject === 'shoes' ? 'shoes' : 'not_clothing' };
  }

  const category = confident(proposal.category);
  const proposedType = confident(proposal.type);
  const type = category && proposedType && isTypeOfCategory(category, proposedType) ? proposedType : null;
  const hasLength = category !== null && (LENGTH_CATEGORIES as readonly string[]).includes(category);
  const primaryColour = confident(proposal.primaryColour);
  const secondaryColour = confident(proposal.secondaryColour);
  const occasions = [...new Set(confident(proposal.occasions) ?? [])];

  const suggestions = {
    category,
    type,
    style: confident(proposal.style),
    name: text(confident(proposal.name), 80),
    primaryColour,
    secondaryColour: primaryColour && secondaryColour !== primaryColour ? secondaryColour : null,
    pattern: confident(proposal.pattern),
    fit: confident(proposal.fit),
    length: hasLength ? confident(proposal.length) : null,
    fabric: confident(proposal.fabric, 'high'),
    fabricWeight: confident(proposal.fabricWeight),
    formality: confident(proposal.formality),
    occasions: occasions.length > 0 ? occasions : null,
  };

  return GarmentSuggestionsResponseSchema.parse({
    suggestions: Object.fromEntries(Object.entries(suggestions).filter(([, value]) => value !== null && value !== undefined)),
    unsupported: null,
  });
}
