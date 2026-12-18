import { describe, expect, it } from 'vitest';
import { taxonomyViolation, type TaggedGarment } from './taxonomy';

const garment = (fields: Partial<TaggedGarment>): TaggedGarment => ({
  category: 'top',
  type: null,
  attributes: {},
  tagsConfirmed: true,
  ...fields,
});

describe('garment taxonomy rules', () => {
  it('accepts a type that belongs to the category, including "other"', () => {
    expect(taxonomyViolation(garment({ category: 'top', type: 'kurta-kurti' }))).toBeNull();
    expect(taxonomyViolation(garment({ category: 'drape', type: 'other' }))).toBeNull();
    expect(taxonomyViolation(garment({ category: 'one-piece', type: 'saree' }))).toBeNull();
  });

  it('rejects a type from another category', () => {
    expect(taxonomyViolation(garment({ category: 'bottom', type: 'saree' }))).toBe('That type belongs to a different category.');
  });

  it('allows a missing category only while the tags are unconfirmed, and then no type', () => {
    expect(taxonomyViolation(garment({ category: null, tagsConfirmed: false }))).toBeNull();
    expect(taxonomyViolation(garment({ category: null, tagsConfirmed: true }))).toBe('Choose a category before confirming the details.');
    expect(taxonomyViolation(garment({ category: null, type: 'jeans', tagsConfirmed: false }))).toBe(
      'Choose a category before choosing a type.',
    );
  });

  it('allows length only on tops and one-pieces', () => {
    expect(taxonomyViolation(garment({ category: 'top', attributes: { length: 'hip' } }))).toBeNull();
    expect(taxonomyViolation(garment({ category: 'one-piece', attributes: { length: 'calf' } }))).toBeNull();
    for (const category of ['bottom', 'layer', 'drape', null] as const) {
      expect(taxonomyViolation(garment({ category, tagsConfirmed: false, attributes: { length: 'knee' } }))).toBe(
        'Length applies only to tops and one-pieces.',
      );
    }
  });
});
