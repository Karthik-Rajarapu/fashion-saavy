import { GoogleGenAI } from '@google/genai';
import { OCCASIONS } from '@fashion-saavy/contracts';
import {
  ExtractionError,
  GarmentProposalSchema,
  PROPOSAL_ENUMS,
  type GarmentAttributeExtractor,
  type GarmentProposal,
} from './garment-attributes';
import { GARMENT_ATTRIBUTES_PROMPT as PROMPT } from './prompts/garment-attributes.v2';

type Options = {
  apiKey: string;
  /** Model ID from config (AI_GARMENT_MODEL). */
  model: string;
  /** Total time for the call, retry included. */
  timeoutMs: number;
  /** Replaces the network transport; tests use it so no request leaves the process. */
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
};

/** The Gemini API's own endpoint; set explicitly so GOOGLE_GEMINI_BASE_URL can't redirect calls. */
const GEMINI_API_BASE_URL = 'https://generativelanguage.googleapis.com';

/** Thinking counts toward this cap; a short structured answer needs far less. */
const MAX_OUTPUT_TOKENS = 2048;

/** Stands for null in fixed-list fields; see GEMINI_PROPOSAL_SCHEMA. */
const UNKNOWN = 'unknown';

const ENUM_FIELDS = Object.keys(PROPOSAL_ENUMS) as (keyof typeof PROPOSAL_ENUMS)[];

const confidence = { type: 'string', enum: ['high', 'medium', 'low'] };
const proposed = (value: Record<string, unknown>) => ({
  type: 'object',
  properties: { value, confidence },
  required: ['value', 'confidence'],
  additionalProperties: false,
});
const optionalText = { type: ['string', 'null'] };
const optionalEnum = (values: readonly string[]) => ({ type: 'string', enum: [...values, UNKNOWN] });

/**
 * GarmentProposalSchema, written in the JSON Schema subset Google documents for structured output. Nullable values
 * use type arrays, the documented form. A nullable enum isn't documented, so a missing fixed-list value is the enum
 * value "unknown" (mapped back to null), and "no occasions" is an empty list. Range keywords aren't in the subset, so
 * formality's 1–5 range is stated in the prompt. The decoded answer is still validated with GarmentProposalSchema:
 * Google states the output is valid JSON, not that its values are right.
 */
export const GEMINI_PROPOSAL_SCHEMA = {
  type: 'object',
  properties: {
    subject: { type: 'string', enum: ['garment', 'shoes', 'other'] },
    ...Object.fromEntries(ENUM_FIELDS.map((field) => [field, proposed(optionalEnum(PROPOSAL_ENUMS[field]))])),
    name: proposed(optionalText),
    formality: proposed({ type: ['integer', 'null'] }),
    occasions: proposed({ type: 'array', items: { type: 'string', enum: [...OCCASIONS] } }),
  },
  required: ['subject', ...ENUM_FIELDS, 'name', 'formality', 'occasions'],
  additionalProperties: false,
};

/** Told to the model alongside the shared prompt, because of the schema differences above. */
const SCHEMA_NOTE =
  'For fields with a fixed list of values, use "unknown" instead of null. For occasions, use an empty list instead of null.';

const fail = (category: string, status: number | null = null) =>
  new ExtractionError({ provider: 'gemini', category, status });

/**
 * A fixed category per failure. The SDK doesn't export its error classes, but each sets `name` to its class and API
 * errors carry a numeric `status`. Error messages are never kept: they can quote the request or the provider's reply.
 */
function toExtractionError(error: unknown): ExtractionError {
  const { name, status } = (error ?? {}) as { name?: unknown; status?: unknown };
  if (name === 'AbortError' || name === 'TimeoutError') return fail('timeout');
  if (name === 'APIUserAbortError' || name === 'APIConnectionTimeoutError') return fail('timeout');
  if (name === 'APIConnectionError') return fail('connection_failed');
  if (status === 429) return fail('provider_rate_limited', 429);
  if (status === 401 || status === 403) return fail('authentication_failed', status);
  if (typeof status === 'number') return fail('provider_error', status);
  return fail('request_failed');
}

function toProposal(value: unknown): GarmentProposal {
  const answer = value as Record<string, { value?: unknown } | undefined> | null;
  for (const field of ENUM_FIELDS) {
    const entry = answer?.[field];
    if (entry?.value === UNKNOWN) entry.value = null;
  }
  return GarmentProposalSchema.parse(answer);
}

/**
 * Reads garment attributes from a photo with Gemini, through the Interactions API with structured output.
 * - `store: false`: the request isn't kept on Google's side (Interactions are stored by default).
 * - The key, endpoint and backend are set explicitly, so environment variables (GOOGLE_API_KEY,
 *   GOOGLE_GEMINI_BASE_URL, GOOGLE_GENAI_USE_VERTEXAI) can't change where calls go or who pays.
 * - One retry at most (the SDK otherwise retries 4 times, for up to 30 s), all within the configured total time.
 */
export function createGeminiGarmentExtractor({ apiKey, model, timeoutMs, fetch }: Options): GarmentAttributeExtractor {
  const client = new GoogleGenAI({
    apiKey,
    vertexai: false,
    enterprise: false,
    httpOptions: { baseUrl: GEMINI_API_BASE_URL, ...(fetch && { fetch }) },
  });

  return {
    provider: 'gemini',
    processorName: 'Google',
    model,
    promptVersion: `${PROMPT.version}+gemini-schema.2`,
    async extract(jpeg) {
      // The SDK's own timeout applies per attempt and a request signal doesn't stop its retry loop, so the total
      // budget (retry and backoff included) is enforced here. A call still running at the deadline is abandoned.
      let timer: NodeJS.Timeout | undefined;
      const deadline = new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(fail('timeout')), timeoutMs);
      });
      let interaction: Awaited<ReturnType<typeof client.interactions.create>>;
      try {
        const call = client.interactions.create(
          {
            model,
            store: false,
            system_instruction: PROMPT.system,
            input: [
              // Image first, then the instruction.
              { type: 'image', mime_type: 'image/jpeg', data: jpeg.toString('base64') },
              { type: 'text', text: `${PROMPT.instruction}\n\n${SCHEMA_NOTE}` },
            ],
            response_format: { type: 'text', mime_type: 'application/json', schema: GEMINI_PROPOSAL_SCHEMA },
            generation_config: { thinking_level: 'low', max_output_tokens: MAX_OUTPUT_TOKENS },
          },
          { timeout: timeoutMs, maxRetries: 1, fetchOptions: { signal: AbortSignal.timeout(timeoutMs) } },
        );
        call.catch(() => {}); // an abandoned call's later failure is not an unhandled rejection
        interaction = await Promise.race([call, deadline]);
      } catch (error) {
        throw error instanceof ExtractionError ? error : toExtractionError(error);
      } finally {
        clearTimeout(timer);
      }

      if (interaction.status === 'incomplete') throw fail('truncated');
      if (interaction.status !== 'completed') throw fail('not_completed');
      const text = interaction.output_text;
      if (!text) throw fail('missing_output');

      let proposal: GarmentProposal;
      try {
        proposal = toProposal(JSON.parse(text));
      } catch {
        throw fail('invalid_output');
      }
      const usage = interaction.usage;
      return {
        proposal,
        // Thinking is billed as output, so it is counted with it.
        usage:
          usage?.total_input_tokens !== undefined && usage.total_output_tokens !== undefined
            ? {
                inputTokens: usage.total_input_tokens,
                outputTokens: usage.total_output_tokens + (usage.total_thought_tokens ?? 0),
              }
            : null,
      };
    },
  };
}
