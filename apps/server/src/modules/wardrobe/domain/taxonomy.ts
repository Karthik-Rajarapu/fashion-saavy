import {
  isTypeOfCategory,
  LENGTH_CATEGORIES,
  type GarmentAttributes,
  type GarmentCategory,
  type GarmentType,
} from '@fashion-saavy/contracts';

/** The parts of a garment the V1 taxonomy rules look at, as they would be stored. */
export type TaggedGarment = {
  category: GarmentCategory | null;
  type: GarmentType | null;
  attributes: GarmentAttributes;
  tagsConfirmed: boolean;
};

/**
 * Rules that span several fields, checked against the whole garment as it would be saved, so a partial update can't
 * break them (docs/PRODUCT.md, "Garment taxonomy (V1)"). Returns a message safe to show, or null when the garment is
 * valid. The database enforces the category and type rules too.
 */
export function taxonomyViolation({ category, type, attributes, tagsConfirmed }: TaggedGarment): string | null {
  if (category === null) {
    if (tagsConfirmed) return 'Choose a category before confirming the details.';
    if (type !== null) return 'Choose a category before choosing a type.';
  } else if (type !== null && !isTypeOfCategory(category, type)) {
    return 'That type belongs to a different category.';
  }
  if (attributes.length !== undefined && !(LENGTH_CATEGORIES as readonly string[]).includes(category ?? '')) {
    return 'Length applies only to tops and one-pieces.';
  }
  return null;
}
