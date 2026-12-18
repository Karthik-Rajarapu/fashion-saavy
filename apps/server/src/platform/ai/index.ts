import type { AiConfig } from '../../config';
import { createAnthropicGarmentExtractor } from './anthropic-garment-extractor';
import type { GarmentAttributeExtractor } from './garment-attributes';
import { createGeminiGarmentExtractor } from './gemini-garment-extractor';

export {
  ExtractionError,
  GarmentProposalSchema,
  type ExtractionDiagnostics,
  type ExtractionResult,
  type ExtractionUsage,
  type GarmentAttributeExtractor,
  type GarmentProposal,
} from './garment-attributes';

/** The extractor for the configured provider, or null when AI is off (AI_PROVIDER=none). */
export function createGarmentAttributeExtractor(ai: AiConfig): GarmentAttributeExtractor | null {
  if (ai.provider === 'none') return null;
  const options = { apiKey: ai.apiKey, model: ai.model, timeoutMs: ai.timeoutMs };
  return ai.provider === 'gemini' ? createGeminiGarmentExtractor(options) : createAnthropicGarmentExtractor(options);
}
