import { OMNI_LIMITS } from '@omni/shared';
import { AuthRefreshRequiredError } from '../auth/cognito';
import {
  type OmniDatabase,
  getSyncMeta,
  setSyncMeta,
} from '../db/omni-db';
import { getPendingTargets, listOutboxMutations } from '../db/outbox';
import type { OmniApiClient } from './client';

export interface SyncRunResult {
  flushedCount: number;
  pulledCount: number;
  prefetchedArticles: number;
  pendingCount: number;
  authRequired: boolean;
  error?: string;
}

/**
 * Full offline-first sync cycle:
 * 1. Flush coalesced outbox mutations via POST /api/v1/sync/mutations
 * 2. Pull incremental GSI2 changes via GET /api/v1/sync?since=...
 * 3. Merge into Dexie without overwriting entities that still have pending outbox edits
 * 4. Advance lastSyncedAt watermark
 * 5. Eagerly prefetch articleBodies for active INBOX and READING URL items
 */
export async function runSyncCycle(options: {
  db: OmniDatabase;
  api: OmniApiClient;
  userId: string;
  prefetchArticles?: boolean;
}): Promise<SyncRunResult> {
  const { db, api, userId, prefetchArticles = true } = options;
  let flushedCount = 0;
  let pulledCount = 0;
  let prefetchedArticles = 0;

  try {
    await setSyncMeta(db, 'activeUserId', userId);

    // 1. Flush pending outbox in bounded batches
    const outboxRows = await listOutboxMutations(db);
    for (
      let i = 0;
      i < outboxRows.length;
      i += OMNI_LIMITS.MAX_SYNC_MUTATIONS_PER_BATCH
    ) {
      const batch = outboxRows.slice(
        i,
        i + OMNI_LIMITS.MAX_SYNC_MUTATIONS_PER_BATCH,
      );
      const response = await api.syncMutations({
        mutations: batch.map((row) => row.mutation),
      });

      const resolvedIds: string[] = [];
      for (const result of response.results) {
        if (
          result.status === 'APPLIED' ||
          result.status === 'SKIPPED' ||
          result.status === 'CONFLICT'
        ) {
          resolvedIds.push(result.mutationId);
        }
      }
      if (resolvedIds.length > 0) {
        await db.outbox.bulkDelete(resolvedIds);
        flushedCount += resolvedIds.length;
      }
    }

    // 2. Pull incremental delta changes from GSI2
    const since = (await getSyncMeta(db, 'lastSyncedAt')) ?? undefined;
    let cursor: string | undefined = undefined;
    let latestServerTime: string | null = null;
    const pendingTargets = await getPendingTargets(db);

    do {
      const page = await api.sync({
        since,
        cursor,
        limit: OMNI_LIMITS.MAX_PAGE_LIMIT,
      });
      latestServerTime = page.serverTime;

      await db.transaction(
        'rw',
        [db.items, db.collections, db.tags, db.profile, db.articleBodies, db.pdfBlobs],
        async () => {
          for (const change of page.changes) {
            pulledCount += 1;
            switch (change.entityType) {
              case 'ITEM': {
                if (pendingTargets.itemIds.has(change.entity.id)) {
                  continue;
                }
                await db.items.put(change.entity);
                if (change.entity.deletedAt) {
                  await Promise.all([
                    db.articleBodies.delete(change.entity.id),
                    db.pdfBlobs.delete(change.entity.id),
                  ]);
                }
                break;
              }
              case 'COLLECTION': {
                if (pendingTargets.collectionIds.has(change.entity.id)) {
                  continue;
                }
                await db.collections.put(change.entity);
                break;
              }
              case 'TAG': {
                if (pendingTargets.tagSlugs.has(change.entity.slug)) {
                  continue;
                }
                await db.tags.put(change.entity);
                break;
              }
              case 'PROFILE': {
                await db.profile.put(change.entity);
                break;
              }
              case 'HIGHLIGHT': {
                // Reserved for v2 highlights table
                break;
              }
            }
          }
        },
      );

      cursor = page.nextCursor ?? undefined;
    } while (cursor);

    if (latestServerTime) {
      await setSyncMeta(db, 'lastSyncedAt', latestServerTime);
      await setSyncMeta(db, 'lastSyncAt', new Date().toISOString());
      await setSyncMeta(db, 'lastSyncError', null);
    }

    // 3. Eagerly prefetch article bodies for INBOX and READING URL items
    if (prefetchArticles) {
      const candidates = await db.items
        .where('status')
        .anyOf(['INBOX', 'READING'])
        .toArray();

      for (const item of candidates) {
        if (
          item.deletedAt ||
          item.type !== 'URL' ||
          item.extractionStatus !== 'READY'
        ) {
          continue;
        }
        const cached = await db.articleBodies.get(item.id);
        if (
          cached &&
          item.contentHash &&
          cached.contentHash === item.contentHash
        ) {
          continue;
        }
        if (cached && !item.contentHash) {
          continue;
        }
        try {
          const contentMeta = await api.getItemContentUrl(item.id);
          const html = await api.fetchArticleHtml(contentMeta.url);
          await db.articleBodies.put({
            itemId: item.id,
            html,
            contentHash: contentMeta.contentHash ?? item.contentHash ?? null,
            cachedAt: new Date().toISOString(),
            sizeBytes: new Blob([html]).size,
          });
          prefetchedArticles += 1;
        } catch {
          // Best-effort background prefetch; skip individual failures cleanly.
        }
      }
    }

    const pendingCount = await db.outbox.count();
    return {
      flushedCount,
      pulledCount,
      prefetchedArticles,
      pendingCount,
      authRequired: false,
    };
  } catch (err) {
    const pendingCount = await db.outbox.count();
    if (err instanceof AuthRefreshRequiredError) {
      await setSyncMeta(db, 'lastSyncError', err.message);
      return {
        flushedCount,
        pulledCount,
        prefetchedArticles,
        pendingCount,
        authRequired: true,
        error: err.message,
      };
    }

    const message =
      err instanceof Error ? err.message : 'Sync failed unexpectedly';
    await setSyncMeta(db, 'lastSyncError', message);
    return {
      flushedCount,
      pulledCount,
      prefetchedArticles,
      pendingCount,
      authRequired: false,
      error: message,
    };
  }
}
