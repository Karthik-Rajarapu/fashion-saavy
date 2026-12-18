import { z } from 'zod';
import {
  FORMALITY_MAX,
  FORMALITY_MIN,
  GARMENT_CATEGORIES,
  GARMENT_COLOURS,
  GARMENT_FABRIC_WEIGHTS,
  type GARMENT_FABRICS,
  GARMENT_FITS,
  GARMENT_LENGTHS,
  GARMENT_PATTERNS,
  GARMENT_STYLES,
  GARMENT_TYPE_VALUES,
  OCCASIONS,
} from '@fashion-saavy/contracts';

/*
 * The garment-attribute extraction port (ARCHITECTURE.md §7). Provider adapters implement it; the wardrobe module
 * decides what to do with the proposal. Nothing here is specific to one AI provider.
 */

const Confidence = z.enum(['high', 'medium', 'low']);

/** Every fabric except "unsure": the model leaves the value null instead. */
const PROPOSED_FABRICS = ['cotton', 'linen', 'denim', 'silk', 'wool', 'synthetic', 'blend'] as const satisfies readonly Exclude<
  (typeof GARMENT_FABRICS)[number],
  'unsure'
>[];

/** The fixed-list fields of a proposal and their values, from the shared contract. */
export const PROPOSAL_ENUMS = {
  category: GARMENT_CATEGORIES,
  type: GARMENT_TYPE_VALUES,
  style: GARMENT_STYLES,
  primaryColour: GARMENT_COLOURS,
  secondaryColour: GARMENT_COLOURS,
  pattern: GARMENT_PATTERNS,
  fit: GARMENT_FITS,
  length: GARMENT_LENGTHS,
  fabric: PROPOSED_FABRICS,
  fabricWeight: GARMENT_FABRIC_WEIGHTS,
} as const;

/** One proposed value with the model's own confidence. `value` is null when the photo doesn't show it. */
const proposed = <T extends z.ZodType>(value: T) => z.object({ value: value.nullable(), confidence: Confidence }).strict();

/**
 * What the model must return, as structured output. Every field is required (nullable instead of optional) to keep
 * the schema simple for constrained decoding. Lengths are checked after decoding, by the wardrobe module.
 */
export const GarmentProposalSchema = z
  .object({
    /** What the photo shows. Only "garment" leads to suggestions. */
    subject: z.enum(['garment', 'shoes', 'other']),
    category: proposed(z.enum(PROPOSAL_ENUMS.category)),
    type: proposed(z.enum(PROPOSAL_ENUMS.type)),
    style: proposed(z.enum(PROPOSAL_ENUMS.style)),
    name: proposed(z.string()),
    primaryColour: proposed(z.enum(PROPOSAL_ENUMS.primaryColour)),
    secondaryColour: proposed(z.enum(PROPOSAL_ENUMS.secondaryColour)),
    pattern: proposed(z.enum(PROPOSAL_ENUMS.pattern)),
    fit: proposed(z.enum(PROPOSAL_ENUMS.fit)),
    length: proposed(z.enum(PROPOSAL_ENUMS.length)),
    fabric: proposed(z.enum(PROPOSAL_ENUMS.fabric)),
    fabricWeight: proposed(z.enum(PROPOSAL_ENUMS.fabricWeight)),
    formality: proposed(z.number().int().min(FORMALITY_MIN).max(FORMALITY_MAX)),
    occasions: proposed(z.array(z.enum(OCCASIONS))),
  })
  .strict();
export type GarmentProposal = z.infer<typeof GarmentProposalSchema>;

export type ExtractionUsage = { inputTokens: number; outputTokens: number };

export type ExtractionResult = { proposal: GarmentProposal; usage: ExtractionUsage | null };

export interface GarmentAttributeExtractor {
  readonly provider: 'anthropic' | 'gemini' | 'test';
  /** The company that processes the photo, named to the user before anything is sent. */
  readonly processorName: string;
  readonly model: string;
  readonly promptVersion: string;
  /** `jpeg` is a processed, metadata-free derivative, never the user's original file. */
  extract(jpeg: Buffer): Promise<ExtractionResult>;
}

/**
 * Safe-to-log facts about a failed extraction: provider, a fixed category and the HTTP status (null when there was
 * no response). Never the image, the model's text, a credential or a provider error message.
 */
export type ExtractionDiagnostics = { provider: GarmentAttributeExtractor['provider']; category: string; status: number | null };

export class ExtractionError extends Error {
  constructor(readonly diagnostics: ExtractionDiagnostics) {
    const status = diagnostics.status === null ? 'no response' : `status ${diagnostics.status}`;
    super(`${diagnostics.provider} extraction failed (${diagnostics.category}, ${status})`);
  }
}
