import { randomUUID } from 'node:crypto';
import type { GarmentSuggestionsAvailability, GarmentSuggestionsResponse } from '@fashion-saavy/contracts';
import { ExtractionError, type GarmentAttributeExtractor } from '../../../platform/ai';
import { isUniqueViolation, type Db } from '../../../platform/db/client';
import { prepareForAnalysis } from '../../../platform/images/process-photo';
import type { ObjectStorage } from '../../../platform/storage/local-disk-storage';
import { ConflictError, NotFoundError, RateLimitedError, UnavailableError } from '../domain/errors';
import { toSuggestions } from '../domain/suggestions';
import { createGarmentRepository } from '../infrastructure/garment-repository';
import { createSuggestionRepository } from '../infrastructure/suggestion-repository';
import type { RequestContext } from './wardrobe-service';

export type SuggestionLimits = { perHour: number; perDay: number; maxConcurrent: number };

type Options = {
  db: Db;
  storage: ObjectStorage;
  /** Null when AI is off (AI_PROVIDER=none): every request is answered as unavailable. */
  extractor: GarmentAttributeExtractor | null;
  limits: SuggestionLimits;
  /** After this long, an unfinished request is treated as lost (its process died) and may be retried. */
  pendingTimeoutMs: number;
};

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;

const UNAVAILABLE = "Suggestions aren't available right now. You can fill in the details yourself.";
const TOO_MANY = "You've asked for a lot of suggestions recently. Try again later, or fill in the details yourself.";

/** One line per provider call: identifiers and numbers only, never image data, model text or credentials. */
function logCall(fields: Record<string, string | number | null>) {
  const line = 'Garment suggestion call';
  if (fields.outcome === 'succeeded') console.log(line, fields);
  else console.warn(line, fields);
}

/**
 * AI attribute suggestions for a photo the user uploaded, before they save the garment. The request is synchronous
 * and bounded by the extractor's timeout. Nothing here writes to garments: suggestions only reach a garment if the
 * user saves them, and then they are the user's own values (ARCHITECTURE.md §7, §14).
 */
export function createSuggestionService({ db, storage, extractor, limits, pendingTimeoutMs }: Options) {
  const images = createGarmentRepository(db);
  const requests = createSuggestionRepository(db);
  let inFlight = 0;

  async function checkRateLimit(ownerId: string, now: number) {
    for (const [windowMs, max] of [
      [HOUR_MS, limits.perHour],
      [DAY_MS, limits.perDay],
    ] as const) {
      const recent = await requests.countSince(ownerId, new Date(now - windowMs));
      if (recent.count >= max) {
        const freesAt = (recent.oldest?.getTime() ?? now) + windowMs;
        throw new RateLimitedError(TOO_MANY, Math.max(1, Math.ceil((freesAt - now) / 1000)));
      }
    }
  }

  return {
    /** Lets the app hide suggestions when AI is off, and name who processes the photo before it is sent. */
    availability(): GarmentSuggestionsAvailability {
      return extractor ? { available: true, processor: extractor.processorName } : { available: false, processor: null };
    },

    async suggest(ctx: RequestContext, imageId: string): Promise<GarmentSuggestionsResponse> {
      const image = await images.findImage(ctx.userId, imageId);
      if (!image) throw new NotFoundError('Photo not found.');
      if (image.status !== 'ready' || !image.displayKey) throw new ConflictError('The photo upload has not finished.');

      // A photo is read at most once: a stored result is returned without calling the provider again.
      const now = Date.now();
      await requests.expirePending(ctx.userId, imageId, new Date(now - pendingTimeoutMs));
      const active = await requests.findActive(ctx.userId, imageId);
      if (active?.status === 'succeeded' && active.result) return active.result;
      if (active) throw new ConflictError('Suggestions for this photo are still being prepared.');

      if (!extractor) throw new UnavailableError(UNAVAILABLE);
      await checkRateLimit(ctx.userId, now);
      // Turned away rather than queued: a queued request would only time out on the phone.
      if (inFlight >= limits.maxConcurrent) throw new UnavailableError(UNAVAILABLE);

      inFlight += 1;
      try {
        const requestId = randomUUID();
        try {
          await requests.insertPending({
            id: requestId,
            ownerId: ctx.userId,
            imageId,
            provider: extractor.provider,
            model: extractor.model,
            promptVersion: extractor.promptVersion,
          });
        } catch (error) {
          // Another request for the same photo got there first (e.g. a double tap).
          if (isUniqueViolation(error)) throw new ConflictError('Suggestions for this photo are still being prepared.');
          throw error;
        }

        const started = Date.now();
        const call = { imageId, provider: extractor.provider, model: extractor.model, promptVersion: extractor.promptVersion };
        try {
          const display = await storage.read(image.displayKey);
          if (!display) throw new ExtractionError({ provider: extractor.provider, category: 'photo_missing', status: null });
          const { proposal, usage } = await extractor.extract(await prepareForAnalysis(display));
          const result = toSuggestions(proposal);
          const latencyMs = Date.now() - started;
          await requests.markSucceeded(ctx.userId, requestId, {
            result,
            inputTokens: usage?.inputTokens ?? null,
            outputTokens: usage?.outputTokens ?? null,
            latencyMs,
          });
          logCall({
            ...call,
            outcome: 'succeeded',
            latencyMs,
            inputTokens: usage?.inputTokens ?? null,
            outputTokens: usage?.outputTokens ?? null,
          });
          return result;
        } catch (error) {
          const latencyMs = Date.now() - started;
          const { category, status } =
            error instanceof ExtractionError ? error.diagnostics : { category: 'unexpected_error', status: null };
          await requests.markFailed(ctx.userId, requestId, { failureCategory: category, latencyMs });
          logCall({ ...call, outcome: 'failed', category, status, latencyMs });
          // Never a fabricated result, and never provider details: the user fills in the form themselves.
          throw new UnavailableError(UNAVAILABLE);
        }
      } finally {
        inFlight -= 1;
      }
    },
  };
}

export type SuggestionService = ReturnType<typeof createSuggestionService>;
