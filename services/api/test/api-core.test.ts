import { newId } from '@omni/shared';
import { describe, expect, it } from 'vitest';
import { createApiCoreHandler } from '../src/handlers/api-core.js';
import { createTestDeps, makeApiEvent } from './helpers/fakes.js';

function parseBody<T>(res: { body?: string }): T {
  return JSON.parse(res.body ?? '{}') as T;
}

describe('api-core handler', () => {
  it('serves unauthenticated health check and rejects unauthenticated protected routes', async () => {
    const { deps } = createTestDeps();
    const handler = createApiCoreHandler(() => deps);

    const health = await handler(
      makeApiEvent({ method: 'GET', path: '/api/v1/health', userId: null }),
    );
    expect(health.statusCode).toBe(200);
    expect(parseBody<{ ok: boolean }>(health).ok).toBe(true);

    const unauth = await handler(
      makeApiEvent({ method: 'GET', path: '/api/v1/items', userId: null }),
    );
    expect(unauth.statusCode).toBe(401);
  });

  it('reads and updates user profile reader preferences', async () => {
    const { deps } = createTestDeps(() => '2026-05-01T10:00:00.000Z');
    const handler = createApiCoreHandler(() => deps);

    const initial = await handler(
      makeApiEvent({ method: 'GET', path: '/api/v1/profile' }),
    );
    expect(initial.statusCode).toBe(200);
    expect(
      parseBody<{ profile: { readerPrefs: { theme: string } } }>(initial)
        .profile.readerPrefs.theme,
    ).toBe('system');

    const patched = await handler(
      makeApiEvent({
        method: 'PATCH',
        path: '/api/v1/profile',
        body: { readerPrefs: { theme: 'sepia', fontSizePx: 20 } },
      }),
    );
    expect(patched.statusCode).toBe(200);
    const updated = parseBody<{
      profile: { readerPrefs: { theme: string; fontSizePx: number } };
    }>(patched);
    expect(updated.profile.readerPrefs.theme).toBe('sepia');
    expect(updated.profile.readerPrefs.fontSizePx).toBe(20);
  });

  it('creates URL items, deduplicates canonical URLs, and enqueues ingest only once', async () => {
    const { deps, queue } = createTestDeps(() => '2026-05-01T10:00:00.000Z');
    const handler = createApiCoreHandler(() => deps);

    const first = await handler(
      makeApiEvent({
        method: 'POST',
        path: '/api/v1/items/url',
        body: {
          url: 'https://Example.com/posts/omni/?utm_source=newsletter#top',
          tags: ['Read Later', 'AI'],
        },
      }),
    );
    expect(first.statusCode).toBe(202);
    const firstBody = parseBody<{
      item: { id: string; tags: string[]; extractionStatus: string };
      deduplicated: boolean;
    }>(first);
    expect(firstBody.deduplicated).toBe(false);
    expect(firstBody.item.extractionStatus).toBe('PENDING');
    expect(firstBody.item.tags).toEqual(['read-later', 'ai']);
    expect(queue.messages).toHaveLength(1);

    const second = await handler(
      makeApiEvent({
        method: 'POST',
        path: '/api/v1/items/url',
        body: { url: 'https://example.com/posts/omni' },
      }),
    );
    expect(second.statusCode).toBe(200);
    const secondBody = parseBody<{
      item: { id: string };
      deduplicated: boolean;
    }>(second);
    expect(secondBody.deduplicated).toBe(true);
    expect(secondBody.item.id).toBe(firstBody.item.id);
    expect(queue.messages).toHaveLength(1);
  });

  it('deduplicates X status links that differ only by share parameters', async () => {
    const { deps, queue } = createTestDeps();
    const handler = createApiCoreHandler(() => deps);
    const save = (url: string) =>
      handler(makeApiEvent({ method: 'POST', path: '/api/v1/items/url', body: { url } }));

    const first = await save('https://x.com/adawrites/status/1900000000000000001?s=46&t=one');
    const second = await save('https://twitter.com/AdaWrites/status/1900000000000000001?t=two');
    expect(first.statusCode).toBe(202);
    expect(second.statusCode).toBe(200);
    expect(queue.messages).toHaveLength(1);
    expect(queue.messages[0]?.url).toBe(
      'https://x.com/adawrites/status/1900000000000000001',
    );
  });

  it('runs PDF presigned upload init, magic-byte validation on confirm, and content-url retrieval', async () => {
    const { deps, contentStore } = createTestDeps(
      () => '2026-05-01T10:00:00.000Z',
    );
    const handler = createApiCoreHandler(() => deps);

    const init = await handler(
      makeApiEvent({
        method: 'POST',
        path: '/api/v1/items/pdf/init',
        body: { fileName: 'distributed_systems.pdf', fileSizeBytes: 1024 },
      }),
    );
    expect(init.statusCode).toBe(201);
    const initBody = parseBody<{
      item: { id: string; pdfS3Key: string; extractionStatus: string };
      uploadUrl: string;
    }>(init);
    expect(initBody.item.extractionStatus).toBe('UPLOADING');
    expect(initBody.uploadUrl).toContain('https://s3.example.test/upload/');

    const confirmMissing = await handler(
      makeApiEvent({
        method: 'POST',
        path: `/api/v1/items/${initBody.item.id}/confirm-upload`,
      }),
    );
    expect(confirmMissing.statusCode).toBe(422);

    await contentStore.putObject(
      initBody.item.pdfS3Key,
      'not a real pdf file',
      'application/pdf',
    );
    const confirmBadMagic = await handler(
      makeApiEvent({
        method: 'POST',
        path: `/api/v1/items/${initBody.item.id}/confirm-upload`,
      }),
    );
    expect(confirmBadMagic.statusCode).toBe(422);
    expect(contentStore.objects.has(initBody.item.pdfS3Key)).toBe(false);

    await contentStore.putObject(
      initBody.item.pdfS3Key,
      '%PDF-1.7\n1 0 obj\n<<>>\nendobj\n',
      'application/pdf',
    );
    const confirmValid = await handler(
      makeApiEvent({
        method: 'POST',
        path: `/api/v1/items/${initBody.item.id}/confirm-upload`,
        body: { pageCount: 12 },
      }),
    );
    expect(confirmValid.statusCode).toBe(200);
    const confirmed = parseBody<{
      item: { extractionStatus: string; pageCount: number };
    }>(confirmValid);
    expect(confirmed.item.extractionStatus).toBe('READY');
    expect(confirmed.item.pageCount).toBe(12);

    const contentUrlRes = await handler(
      makeApiEvent({
        method: 'GET',
        path: `/api/v1/items/${initBody.item.id}/content-url`,
      }),
    );
    expect(contentUrlRes.statusCode).toBe(200);
    expect(parseBody<{ contentType: string }>(contentUrlRes).contentType).toBe(
      'application/pdf',
    );
  });

  it('auto-promotes INBOX -> READING on >=5% progress and rejects stale LWW progress writes', async () => {
    let clock = 1;
    const { deps } = createTestDeps(
      () => `2026-05-01T10:00:0${clock++}.000Z`,
    );
    const handler = createApiCoreHandler(() => deps);

    const created = await handler(
      makeApiEvent({
        method: 'POST',
        path: '/api/v1/items/url',
        body: { url: 'https://example.com/long-read' },
      }),
    );
    const itemId = parseBody<{ item: { id: string } }>(created).item.id;

    const prog1 = await handler(
      makeApiEvent({
        method: 'PATCH',
        path: `/api/v1/items/${itemId}/progress`,
        body: {
          percent: 18,
          scrollRatio: 0.18,
          deviceId: 'device-a',
          updatedAt: '2026-05-01T10:05:00.000Z',
        },
      }),
    );
    expect(prog1.statusCode).toBe(200);
    const body1 = parseBody<{
      applied: boolean;
      item: { status: string; progress: { percent: number } };
    }>(prog1);
    expect(body1.applied).toBe(true);
    expect(body1.item.status).toBe('READING');
    expect(body1.item.progress.percent).toBe(18);

    const stale = await handler(
      makeApiEvent({
        method: 'PATCH',
        path: `/api/v1/items/${itemId}/progress`,
        body: {
          percent: 3,
          scrollRatio: 0.03,
          deviceId: 'device-b',
          updatedAt: '2026-05-01T10:01:00.000Z',
        },
      }),
    );
    expect(stale.statusCode).toBe(200);
    const staleBody = parseBody<{
      applied: boolean;
      item: { progress: { percent: number } };
    }>(stale);
    expect(staleBody.applied).toBe(false);
    expect(staleBody.item.progress.percent).toBe(18);
  });

  it('supports manual content paste, re-extract, collections/tags CRUD, sync delta, and idempotent offline mutations', async () => {
    let sec = 10;
    const { deps, queue, contentStore } = createTestDeps(
      () => `2026-05-01T10:00:${String(sec++).padStart(2, '0')}.000Z`,
    );
    const handler = createApiCoreHandler(() => deps);

    const colRes = await handler(
      makeApiEvent({
        method: 'POST',
        path: '/api/v1/collections',
        body: { name: 'Systems Papers', icon: 'book' },
      }),
    );
    expect(colRes.statusCode).toBe(201);
    const collectionId = parseBody<{ collection: { id: string } }>(colRes)
      .collection.id;

    const itemRes = await handler(
      makeApiEvent({
        method: 'POST',
        path: '/api/v1/items/url',
        body: {
          url: 'https://example.com/paywalled',
          collectionId,
          tags: ['Distributed Systems'],
        },
      }),
    );
    const itemId = parseBody<{ item: { id: string } }>(itemRes).item.id;

    const pasteRes = await handler(
      makeApiEvent({
        method: 'PUT',
        path: `/api/v1/items/${itemId}/content`,
        body: {
          format: 'html',
          title: 'Manually Pasted Essay',
          content:
            '<h1>Essay</h1><script>alert(1)</script><p>Readable content saved offline.</p>',
        },
      }),
    );
    expect(pasteRes.statusCode).toBe(200);
    const pasted = parseBody<{
      item: { extractionStatus: string; title: string; contentS3Key: string };
    }>(pasteRes);
    expect(pasted.item.extractionStatus).toBe('READY');
    expect(pasted.item.title).toBe('Manually Pasted Essay');
    expect(
      await contentStore.getObjectText(pasted.item.contentS3Key),
    ).not.toContain('<script');

    const getContent = await handler(
      makeApiEvent({
        method: 'GET',
        path: `/api/v1/items/${itemId}/content`,
      }),
    );
    expect(getContent.statusCode).toBe(200);
    expect(parseBody<{ html: string }>(getContent).html).toContain(
      'Readable content saved offline.',
    );

    const reextract = await handler(
      makeApiEvent({
        method: 'POST',
        path: `/api/v1/items/${itemId}/reextract`,
      }),
    );
    expect(reextract.statusCode).toBe(202);
    expect(queue.messages).toHaveLength(2);
    expect(queue.messages[1]?.reason).toBe('REEXTRACT');

    const mutationId = newId();
    const batch1 = await handler(
      makeApiEvent({
        method: 'POST',
        path: '/api/v1/sync/mutations',
        body: {
          mutations: [
            {
              mutationId,
              createdAt: '2026-05-01T10:00:30.000Z',
              type: 'UPDATE_ITEM',
              itemId,
              payload: { status: 'ARCHIVED' },
            },
          ],
        },
      }),
    );
    expect(batch1.statusCode).toBe(200);
    expect(
      parseBody<{ results: Array<{ status: string }> }>(batch1).results[0]
        ?.status,
    ).toBe('APPLIED');

    const batch2 = await handler(
      makeApiEvent({
        method: 'POST',
        path: '/api/v1/sync/mutations',
        body: {
          mutations: [
            {
              mutationId,
              createdAt: '2026-05-01T10:00:31.000Z',
              type: 'UPDATE_ITEM',
              itemId,
              payload: { status: 'INBOX' },
            },
          ],
        },
      }),
    );
    expect(
      parseBody<{ results: Array<{ status: string }> }>(batch2).results[0]
        ?.status,
    ).toBe('SKIPPED');

    const syncRes = await handler(
      makeApiEvent({
        method: 'GET',
        path: '/api/v1/sync',
        query: { since: '2026-05-01T00:00:00.000Z' },
      }),
    );
    expect(syncRes.statusCode).toBe(200);
    const syncBody = parseBody<{ changes: Array<{ entityType: string }> }>(
      syncRes,
    );
    expect(syncBody.changes.some((c) => c.entityType === 'ITEM')).toBe(true);
    expect(syncBody.changes.some((c) => c.entityType === 'COLLECTION')).toBe(
      true,
    );
    expect(syncBody.changes.some((c) => c.entityType === 'TAG')).toBe(true);

    const delRes = await handler(
      makeApiEvent({
        method: 'DELETE',
        path: `/api/v1/items/${itemId}`,
      }),
    );
    expect(delRes.statusCode).toBe(200);
    expect(contentStore.objects.size).toBe(0);
  });
});
