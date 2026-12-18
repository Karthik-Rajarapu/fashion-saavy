import { and, asc, count, desc, eq, gt, lt } from 'drizzle-orm';
import type { GarmentSuggestionsResponse } from '@fashion-saavy/contracts';
import type { Db } from '../../../platform/db/client';
import { garmentSuggestionRequests } from './schema';

export type SuggestionRequestRow = typeof garmentSuggestionRequests.$inferSelect;

/** Every query is scoped by owner, like the garment repository. */
export function createSuggestionRepository(db: Db) {
  const forImage = (ownerId: string, imageId: string) =>
    and(eq(garmentSuggestionRequests.ownerId, ownerId), eq(garmentSuggestionRequests.imageId, imageId));

  return {
    /** The photo's successful or in-flight request, if any (at most one, by a unique index). */
    async findActive(ownerId: string, imageId: string): Promise<SuggestionRequestRow | null> {
      const rows = await db
        .select()
        .from(garmentSuggestionRequests)
        .where(forImage(ownerId, imageId))
        .orderBy(desc(garmentSuggestionRequests.createdAt));
      return rows.find((row) => row.status !== 'failed') ?? null;
    },

    /** Fails in-flight requests older than `before`: their process died or lost the call (e.g. a restart). */
    async expirePending(ownerId: string, imageId: string, before: Date): Promise<void> {
      await db
        .update(garmentSuggestionRequests)
        .set({ status: 'failed', failureCategory: 'abandoned', completedAt: new Date() })
        .where(
          and(
            forImage(ownerId, imageId),
            eq(garmentSuggestionRequests.status, 'pending'),
            lt(garmentSuggestionRequests.createdAt, before),
          ),
        );
    },

    /** Requests this user made since `since`, with the oldest one's time (for Retry-After). */
    async countSince(ownerId: string, since: Date): Promise<{ count: number; oldest: Date | null }> {
      const where = and(eq(garmentSuggestionRequests.ownerId, ownerId), gt(garmentSuggestionRequests.createdAt, since));
      const [total] = await db.select({ value: count() }).from(garmentSuggestionRequests).where(where);
      const [oldest] = await db
        .select({ createdAt: garmentSuggestionRequests.createdAt })
        .from(garmentSuggestionRequests)
        .where(where)
        .orderBy(asc(garmentSuggestionRequests.createdAt))
        .limit(1);
      return { count: total?.value ?? 0, oldest: oldest?.createdAt ?? null };
    },

    /** Records a call about to be made. Throws a unique violation if one is already in flight or done. */
    async insertPending(values: {
      id: string;
      ownerId: string;
      imageId: string;
      provider: string;
      model: string;
      promptVersion: string;
    }): Promise<void> {
      await db.insert(garmentSuggestionRequests).values({ ...values, status: 'pending' });
    },

    async markSucceeded(
      ownerId: string,
      id: string,
      values: { result: GarmentSuggestionsResponse; inputTokens: number | null; outputTokens: number | null; latencyMs: number },
    ): Promise<void> {
      await db
        .update(garmentSuggestionRequests)
        .set({ ...values, status: 'succeeded', completedAt: new Date() })
        .where(and(eq(garmentSuggestionRequests.ownerId, ownerId), eq(garmentSuggestionRequests.id, id)));
    },

    async markFailed(ownerId: string, id: string, values: { failureCategory: string; latencyMs: number }): Promise<void> {
      await db
        .update(garmentSuggestionRequests)
        .set({ ...values, status: 'failed', completedAt: new Date() })
        .where(and(eq(garmentSuggestionRequests.ownerId, ownerId), eq(garmentSuggestionRequests.id, id)));
    },
  };
}
