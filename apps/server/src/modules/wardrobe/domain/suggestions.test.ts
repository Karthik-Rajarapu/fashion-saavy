import { describe, expect, it } from 'vitest';
import type { GarmentProposal } from '../../../platform/ai';
import { toSuggestions } from './suggestions';

const unknown = { value: null, confidence: 'low' } as const;
const proposal = (fields: Partial<GarmentProposal>): GarmentProposal => ({
  subject: 'garment',
  category: unknown,
  name: unknown,
  color: unknown,
  pattern: unknown,
  material: unknown,
  occasions: unknown,
  ...fields,
});

describe('turning a model proposal into suggestions', () => {
  it('keeps confident values the contract accepts', () => {
    expect(
      toSuggestions(
        proposal({
          category: { value: 'ethnic', confidence: 'high' },
          name: { value: 'Maroon embroidered kurta', confidence: 'high' },
          color: { value: 'Maroon', confidence: 'medium' },
          pattern: { value: 'Embroidered', confidence: 'high' },
          material: { value: 'Silk', confidence: 'high' },
          occasions: { value: ['festive', 'evening'], confidence: 'medium' },
        }),
      ),
    ).toEqual({
      suggestions: {
        category: 'ethnic',
        name: 'Maroon embroidered kurta',
        color: 'Maroon',
        pattern: 'Embroidered',
        material: 'Silk',
        occasions: ['festive', 'evening'],
      },
      unsupported: null,
    });
  });

  it('omits low-confidence values instead of guessing', () => {
    const result = toSuggestions(
      proposal({ category: { value: 'top', confidence: 'low' }, color: { value: 'Blue', confidence: 'low' } }),
    );
    expect(result.suggestions).toEqual({});
  });

  it('suggests material only when the model is certain (it is rarely visible in a photo)', () => {
    expect(toSuggestions(proposal({ material: { value: 'Cotton', confidence: 'medium' } })).suggestions).toEqual({});
    expect(toSuggestions(proposal({ material: { value: 'Denim', confidence: 'high' } })).suggestions).toEqual({ material: 'Denim' });
  });

  it('cleans text and drops values longer than the contract allows rather than cutting them', () => {
    const result = toSuggestions(
      proposal({
        name: { value: '  White\n linen   shirt ', confidence: 'high' },
        color: { value: 'A'.repeat(41), confidence: 'high' },
        pattern: { value: '   ', confidence: 'high' },
      }),
    );
    expect(result.suggestions).toEqual({ name: 'White linen shirt' });
  });

  it('removes repeated occasions and leaves out an empty list', () => {
    expect(
      toSuggestions(proposal({ occasions: { value: ['college', 'college', 'weekend'], confidence: 'high' } })).suggestions,
    ).toEqual({ occasions: ['college', 'weekend'] });
    expect(toSuggestions(proposal({ occasions: { value: [], confidence: 'high' } })).suggestions).toEqual({});
  });

  it.each([
    ['shoes', 'shoes'],
    ['other', 'not_clothing'],
  ] as const)('suggests nothing when the photo shows %s', (subject, unsupported) => {
    const result = toSuggestions(proposal({ subject, category: { value: 'top', confidence: 'high' } }));
    expect(result).toEqual({ suggestions: {}, unsupported });
  });
});
