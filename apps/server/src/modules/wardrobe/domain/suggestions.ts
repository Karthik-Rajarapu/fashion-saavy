import { GarmentSuggestionsResponseSchema, type GarmentSuggestionsResponse } from '@fashion-saavy/contracts';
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
 * only supported garments, only confident values, material only when certain (it is rarely visible in a photo), and
 * only values the shared contract accepts. The result is validated against that contract before it leaves.
 */
export function toSuggestions(proposal: GarmentProposal): GarmentSuggestionsResponse {
  if (proposal.subject !== 'garment') {
    return { suggestions: {}, unsupported: proposal.subject === 'shoes' ? 'shoes' : 'not_clothing' };
  }

  const category = confident(proposal.category);
  const name = text(confident(proposal.name), 80);
  const color = text(confident(proposal.color), 40);
  const pattern = text(confident(proposal.pattern), 40);
  const material = text(confident(proposal.material, 'high'), 40);
  const occasions = [...new Set(confident(proposal.occasions) ?? [])];

  return GarmentSuggestionsResponseSchema.parse({
    suggestions: {
      ...(category && { category }),
      ...(name && { name }),
      ...(color && { color }),
      ...(pattern && { pattern }),
      ...(material && { material }),
      ...(occasions.length > 0 && { occasions }),
    },
    unsupported: null,
  });
}
