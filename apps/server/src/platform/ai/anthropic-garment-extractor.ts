import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import {
  ExtractionError,
  GarmentProposalSchema,
  type GarmentAttributeExtractor,
  type GarmentProposal,
} from './garment-attributes';
import { GARMENT_ATTRIBUTES_PROMPT as PROMPT } from './prompts/garment-attributes.v1';

type Options = {
  apiKey: string;
  /** Model ID from config (AI_GARMENT_MODEL). */
  model: string;
  /** Total time for the call, retries included. */
  timeoutMs: number;
  /** Replaces the network transport; tests use it so no request leaves the process. */
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
};

/** Thinking counts toward this cap; a short structured answer needs far less. */
const MAX_TOKENS = 2048;

const OUTPUT_FORMAT = zodOutputFormat(GarmentProposalSchema);

const fail = (category: string, status: number | null = null) =>
  new ExtractionError({ provider: 'anthropic', category, status });

/** A fixed category per failure; the SDK's error messages are never kept, as they can quote request content. */
function toExtractionError(error: unknown): ExtractionError {
  if (error instanceof Anthropic.APIUserAbortError || error instanceof Anthropic.APIConnectionTimeoutError) return fail('timeout');
  if (error instanceof Anthropic.APIConnectionError) return fail('connection_failed');
  if (error instanceof Anthropic.RateLimitError) return fail('provider_rate_limited', 429);
  if (error instanceof Anthropic.AuthenticationError) return fail('authentication_failed', 401);
  if (error instanceof Anthropic.APIError) return fail('provider_error', typeof error.status === 'number' ? error.status : null);
  return fail('request_failed');
}

/**
 * Reads garment attributes from a photo with Claude, using structured output. The client is configured explicitly
 * (key, endpoint, no ambient credentials) so a developer's local Anthropic login or environment can't change where
 * calls go or who pays. The SDK's own logging is off: failures are reported by the caller, sanitized.
 */
export function createAnthropicGarmentExtractor({ apiKey, model, timeoutMs, fetch }: Options): GarmentAttributeExtractor {
  const client = new Anthropic({
    apiKey,
    authToken: null,
    baseURL: 'https://api.anthropic.com',
    timeout: timeoutMs,
    // One retry, for rate limits, overloads and dropped connections only (the SDK's retry rules). Invalid output is
    // never retried: it fails and the user fills in the details.
    maxRetries: 1,
    logLevel: 'off',
    ...(fetch && { fetch }),
  });

  return {
    provider: 'anthropic',
    processorName: 'Anthropic',
    model,
    promptVersion: PROMPT.version,
    async extract(jpeg) {
      let message: Anthropic.Message;
      try {
        message = await client.messages.create(
          {
            model,
            max_tokens: MAX_TOKENS,
            system: PROMPT.system,
            output_config: { effort: 'low', format: OUTPUT_FORMAT },
            messages: [
              {
                role: 'user',
                content: [
                  // Image first, then the instruction (Anthropic's guidance for vision prompts).
                  { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: jpeg.toString('base64') } },
                  { type: 'text', text: PROMPT.instruction },
                ],
              },
            ],
          },
          // Bounds the whole call, including the retry and its backoff.
          { signal: AbortSignal.timeout(timeoutMs) },
        );
      } catch (error) {
        throw toExtractionError(error);
      }

      if (message.stop_reason === 'refusal') throw fail('refused');
      if (message.stop_reason === 'max_tokens') throw fail('truncated');
      const text = message.content.find((block) => block.type === 'text')?.text;
      if (text === undefined) throw fail('missing_output');

      let proposal: GarmentProposal;
      try {
        proposal = GarmentProposalSchema.parse(JSON.parse(text));
      } catch {
        throw fail('invalid_output');
      }
      return {
        proposal,
        usage: { inputTokens: message.usage.input_tokens, outputTokens: message.usage.output_tokens },
      };
    },
  };
}
