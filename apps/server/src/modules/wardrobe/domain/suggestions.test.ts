import { describe, expect, it } from 'vitest';
import type { GarmentProposal } from '../../../platform/ai';
import { toSuggestions } from './suggestions';

const unknown = { value: null, confidence: 'low' } as const;
const proposal = (fields: Partial<GarmentProposal>): GarmentProposal => ({
  subject: 'garment',
  category: unknown,
  type: unknown,
  style: unknown,
  name: unknown,
  primaryColour: unknown,
  secondaryColour: unknown,
  pattern: unknown,
  fit: unknown,
  length: unknown,
  fabric: unknown,
  fabricWeight: unknown,
  formality: unknown,
  occasions: unknown,
  ...fields,
});
const high = <T>(value: T) => ({ value, confidence: 'high' as const });
const medium = <T>(value: T) => ({ value, confidence: 'medium' as const });

describe('turning a model proposal into suggestions', () => {
  it('keeps confident values the contract accepts', () => {
    expect(
      toSuggestions(
        proposal({
          category: high('top'),
          type: high('kurta-kurti'),
          style: high('indian'),
          name: high('Maroon embroidered kurta'),
          primaryColour: medium('maroon'),
          secondaryColour: medium('gold'),
          pattern: high('print'),
          fit: medium('regular'),
          length: medium('knee'),
          fabric: high('silk'),
          fabricWeight: medium('medium'),
          formality: medium(4),
          occasions: medium(['festival', 'family-function']),
        }),
      ),
    ).toEqual({
      suggestions: {
        category: 'top',
        type: 'kurta-kurti',
        style: 'indian',
        name: 'Maroon embroidered kurta',
        primaryColour: 'maroon',
        secondaryColour: 'gold',
        pattern: 'print',
        fit: 'regular',
        length: 'knee',
        fabric: 'silk',
        fabricWeight: 'medium',
        formality: 4,
        occasions: ['festival', 'family-function'],
      },
      unsupported: null,
    });
  });

  it('omits low-confidence values instead of guessing', () => {
    const result = toSuggestions(
      proposal({ category: { value: 'top', confidence: 'low' }, primaryColour: { value: 'blue', confidence: 'low' } }),
    );
    expect(result.suggestions).toEqual({});
  });

  it('suggests a type only with its own category', () => {
    expect(toSuggestions(proposal({ category: high('one-piece'), type: high('saree') })).suggestions).toEqual({
      category: 'one-piece',
      type: 'saree',
    });
    // A type from another category, or a type without a confident category, is dropped.
    expect(toSuggestions(proposal({ category: high('bottom'), type: high('saree') })).suggestions).toEqual({ category: 'bottom' });
    expect(toSuggestions(proposal({ category: { value: 'top', confidence: 'low' }, type: high('shirt') })).suggestions).toEqual({});
  });

  it('suggests length only for tops and one-pieces', () => {
    expect(toSuggestions(proposal({ category: high('one-piece'), length: high('calf') })).suggestions).toEqual({
      category: 'one-piece',
      length: 'calf',
    });
    expect(toSuggestions(proposal({ category: high('bottom'), length: high('knee') })).suggestions).toEqual({ category: 'bottom' });
    expect(toSuggestions(proposal({ length: high('hip') })).suggestions).toEqual({});
  });

  it('suggests a second colour only when it differs from a known main colour', () => {
    expect(toSuggestions(proposal({ primaryColour: high('navy'), secondaryColour: high('navy') })).suggestions).toEqual({
      primaryColour: 'navy',
    });
    expect(toSuggestions(proposal({ secondaryColour: high('white') })).suggestions).toEqual({});
  });

  it('suggests fabric only when the model is certain (it is rarely visible in a photo)', () => {
    expect(toSuggestions(proposal({ fabric: medium('cotton') })).suggestions).toEqual({});
    expect(toSuggestions(proposal({ fabric: high('denim') })).suggestions).toEqual({ fabric: 'denim' });
  });

  it('cleans the name and drops one longer than the contract allows rather than cutting it', () => {
    expect(toSuggestions(proposal({ name: high('  White\n linen   shirt ') })).suggestions).toEqual({ name: 'White linen shirt' });
    expect(toSuggestions(proposal({ name: high('A'.repeat(81)) })).suggestions).toEqual({});
    expect(toSuggestions(proposal({ name: high('   ') })).suggestions).toEqual({});
  });

  it('removes repeated occasions and leaves out an empty list', () => {
    expect(
      toSuggestions(proposal({ occasions: high(['college-day', 'college-day', 'hangout']) })).suggestions,
    ).toEqual({ occasions: ['college-day', 'hangout'] });
    expect(toSuggestions(proposal({ occasions: high([]) })).suggestions).toEqual({});
  });

  it.each([
    ['shoes', 'shoes'],
    ['other', 'not_clothing'],
  ] as const)('suggests nothing when the photo shows %s', (subject, unsupported) => {
    const result = toSuggestions(proposal({ subject, category: high('top') }));
    expect(result).toEqual({ suggestions: {}, unsupported });
  });
});
