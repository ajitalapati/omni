import { newId } from '@omni/shared';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { OmniApiClient } from '../src/api/client';
import { DEMO_USER_ID, MockDemoApiClient } from '../src/api/mock-client';
import { runSyncCycle } from '../src/api/sync-engine';
import { AuthRefreshRequiredError } from '../src/auth/cognito';
import { OmniDatabase, getSyncMeta } from '../src/db/omni-db';
import { optimisticCreateUrl, optimisticUpdateItem } from '../src/db/outbox';

describe('Delta sync engine', () => {
  let db: OmniDatabase;
  let mockApi: MockDemoApiClient;

  beforeEach(() => {
    db = new OmniDatabase(`omni-sync-test-${newId()}`);
    mockApi = new MockDemoApiClient();
  });

  afterEach(async () => {
    await db.delete();
  });

  it('pulls initial library, advances lastSyncedAt, and prefetches INBOX/READING article bodies', async () => {
    const result = await runSyncCycle({
      db,
      api: mockApi,
      userId: DEMO_USER_ID,
      prefetchArticles: true,
    });

    expect(result.authRequired).toBe(false);
    expect(result.error).toBeUndefined();
    expect(result.pulledCount).toBeGreaterThan(0);
    expect(result.prefetchedArticles).toBe(2);

    const items = await db.items.toArray();
    expect(items.length).toBe(4);
    const cachedBodies = await db.articleBodies.toArray();
    expect(cachedBodies.length).toBe(2);
    expect(await getSyncMeta(db, 'lastSyncedAt')).toBeTruthy();
  });

  it('flushes queued offline mutations and keeps local edits protected when a mutation fails', async () => {
    await runSyncCycle({ db, api: mockApi, userId: DEMO_USER_ID });

    const created = await optimisticCreateUrl(db, DEMO_USER_ID, {
      url: 'https://example.com/offline-saved',
      title: 'Saved Offline',
    });
    expect(await db.outbox.count()).toBe(1);

    const flushResult = await runSyncCycle({
      db,
      api: mockApi,
      userId: DEMO_USER_ID,
    });
    expect(flushResult.flushedCount).toBe(1);
    expect(await db.outbox.count()).toBe(0);

    // Simulate a transient server error on UPDATE_ITEM and verify sync doesn't clobber local title
    await optimisticUpdateItem(db, created.id, { title: 'My Unflushed Title' });
    const failingApi: OmniApiClient = {
      ...mockApi,
      getHealth: () => mockApi.getHealth(),
      sync: (params) => mockApi.sync({ ...params, since: undefined }),
      syncMutations: vi.fn(async (req) => ({
        results: req.mutations.map((m) => ({
          mutationId: m.mutationId,
          status: 'ERROR' as const,
          error: 'Temporary outage',
        })),
        serverTime: new Date().toISOString(),
      })),
      createUrlItem: (r) => mockApi.createUrlItem(r),
      reextractItem: (id) => mockApi.reextractItem(id),
      putItemContent: (id, r) => mockApi.putItemContent(id, r),
      initPdfUpload: (r) => mockApi.initPdfUpload(r),
      uploadToPresignedUrl: (u, f, h, p) =>
        mockApi.uploadToPresignedUrl(u, f, h, p),
      confirmPdfUpload: (id, r) => mockApi.confirmPdfUpload(id, r),
      getItemContentUrl: (id) => mockApi.getItemContentUrl(id),
      fetchArticleHtml: (u) => mockApi.fetchArticleHtml(u),
      fetchPdfBlob: (u) => mockApi.fetchPdfBlob(u),
    };

    await runSyncCycle({
      db,
      api: failingApi,
      userId: DEMO_USER_ID,
      prefetchArticles: false,
    });
    const localAfter = await db.items.get(created.id);
    expect(localAfter?.title).toBe('My Unflushed Title');
    expect(await db.outbox.count()).toBe(1);
  });

  it('signals authRequired without discarding pending outbox mutations on refresh expiry', async () => {
    await optimisticCreateUrl(db, DEMO_USER_ID, {
      url: 'https://example.com/queued-before-expiry',
    });

    const expiredApi: OmniApiClient = {
      ...mockApi,
      syncMutations: async () => {
        throw new AuthRefreshRequiredError();
      },
      sync: () => mockApi.sync({}),
      getHealth: () => mockApi.getHealth(),
      createUrlItem: (r) => mockApi.createUrlItem(r),
      reextractItem: (id) => mockApi.reextractItem(id),
      putItemContent: (id, r) => mockApi.putItemContent(id, r),
      initPdfUpload: (r) => mockApi.initPdfUpload(r),
      uploadToPresignedUrl: (u, f, h, p) =>
        mockApi.uploadToPresignedUrl(u, f, h, p),
      confirmPdfUpload: (id, r) => mockApi.confirmPdfUpload(id, r),
      getItemContentUrl: (id) => mockApi.getItemContentUrl(id),
      fetchArticleHtml: (u) => mockApi.fetchArticleHtml(u),
      fetchPdfBlob: (u) => mockApi.fetchPdfBlob(u),
    };

    const res = await runSyncCycle({
      db,
      api: expiredApi,
      userId: DEMO_USER_ID,
    });
    expect(res.authRequired).toBe(true);
    expect(res.pendingCount).toBe(1);
    expect(await db.outbox.count()).toBe(1);
  });
});
