import { OMNI_LIMITS, PDF_CONTENT_TYPE, newId } from '@omni/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OmniDatabase } from '../src/db/omni-db';
import {
  listOutboxMutations,
  optimisticCreateUrl,
  optimisticDeleteItem,
  optimisticUpdateItem,
  optimisticUpdateProgress,
} from '../src/db/outbox';
import {
  evictUnpinnedPdfsLru,
  getPdfCacheStats,
  setPdfPinned,
  storePdfBlob,
} from '../src/db/pdf-cache';
import { generateSamplePdfBytes, validatePdfBlob } from '../src/lib/pdf-utils';

describe('Dexie store, outbox coalescing, and PDF LRU cache', () => {
  let db: OmniDatabase;

  beforeEach(() => {
    db = new OmniDatabase(`omni-test-${newId()}`);
  });

  afterEach(async () => {
    await db.delete();
  });

  it('coalesces duplicate UPDATE_PROGRESS mutations and auto-promotes INBOX -> READING at >= 5%', async () => {
    const item = await optimisticCreateUrl(db, 'user-1', {
      url: 'https://example.com/deep-dive?utm_source=test',
      title: 'Deep Dive',
    });
    expect(item.status).toBe('INBOX');

    await optimisticUpdateProgress(db, item.id, {
      percent: 3,
      anchorIndex: 1,
      scrollRatio: 0.03,
      updatedAt: '2026-11-29T16:00:01.000Z',
      deviceId: 'phone',
    });
    let stored = await db.items.get(item.id);
    expect(stored?.status).toBe('INBOX');

    await optimisticUpdateProgress(db, item.id, {
      percent: 18,
      anchorIndex: 4,
      scrollRatio: 0.18,
      updatedAt: '2026-11-29T16:00:05.000Z',
      deviceId: 'phone',
    });
    await optimisticUpdateProgress(db, item.id, {
      percent: 45,
      anchorIndex: 9,
      scrollRatio: 0.45,
      updatedAt: '2026-11-29T16:00:10.000Z',
      deviceId: 'phone',
    });

    stored = await db.items.get(item.id);
    expect(stored?.status).toBe('READING');
    expect(stored?.progress?.anchorIndex).toBe(9);

    const outbox = await listOutboxMutations(db);
    const progressEntries = outbox.filter((m) => m.type === 'UPDATE_PROGRESS');
    expect(progressEntries).toHaveLength(1);
    expect(
      progressEntries[0]?.mutation.type === 'UPDATE_PROGRESS'
        ? progressEntries[0].mutation.payload.percent
        : null,
    ).toBe(45);
  });

  it('merges consecutive UPDATE_ITEM mutations and drops obsolete edits on DELETE_ITEM', async () => {
    const item = await optimisticCreateUrl(db, 'user-1', {
      url: 'https://example.com/post',
    });

    await optimisticUpdateItem(db, item.id, { title: 'Renamed Title' });
    await optimisticUpdateItem(db, item.id, {
      status: 'ARCHIVED',
      tags: ['Systems', 'Offline'],
    });

    let outbox = await listOutboxMutations(db);
    const itemUpdates = outbox.filter((m) => m.type === 'UPDATE_ITEM');
    expect(itemUpdates).toHaveLength(1);
    if (itemUpdates[0]?.mutation.type === 'UPDATE_ITEM') {
      expect(itemUpdates[0].mutation.payload.title).toBe('Renamed Title');
      expect(itemUpdates[0].mutation.payload.status).toBe('ARCHIVED');
      expect(itemUpdates[0].mutation.payload.tags).toEqual([
        'systems',
        'offline',
      ]);
    }

    await optimisticDeleteItem(db, item.id);
    outbox = await listOutboxMutations(db);
    expect(outbox.some((m) => m.type === 'UPDATE_ITEM')).toBe(false);
    expect(outbox.some((m) => m.type === 'DELETE_ITEM')).toBe(true);
  });

  it('evicts oldest unpinned PDFs over LRU budget while protecting pinned PDFs', async () => {
    const makeBlob = (size: number) =>
      new Blob([new Uint8Array(size)], { type: PDF_CONTENT_TYPE });

    const idPinned = newId();
    const idOldest = newId();
    const idNewest = newId();

    await db.pdfBlobs.put({
      itemId: idPinned,
      blob: makeBlob(100),
      sizeBytes: 100,
      pinned: true,
      lastAccessedAt: '2026-11-29T10:00:00.000Z',
    });
    await db.pdfBlobs.put({
      itemId: idOldest,
      blob: makeBlob(80),
      sizeBytes: 80,
      pinned: false,
      lastAccessedAt: '2026-11-29T11:00:00.000Z',
    });
    await db.pdfBlobs.put({
      itemId: idNewest,
      blob: makeBlob(80),
      sizeBytes: 80,
      pinned: false,
      lastAccessedAt: '2026-11-29T12:00:00.000Z',
    });

    const evicted = await evictUnpinnedPdfsLru(db, 100);
    expect(evicted).toEqual([idOldest]);
    expect(await db.pdfBlobs.get(idPinned)).toBeDefined();
    expect(await db.pdfBlobs.get(idOldest)).toBeUndefined();
    expect(await db.pdfBlobs.get(idNewest)).toBeDefined();

    await setPdfPinned(db, idNewest, true, 100);
    await storePdfBlob(db, newId(), makeBlob(90), { maxBudgetBytes: 100 });
    const stats = await getPdfCacheStats(db);
    expect(stats.pinnedCount).toBe(2);
    expect(stats.unpinnedBytes).toBeLessThanOrEqual(100);
  });

  it('validates %PDF- magic header and rejects invalid or oversized blobs', async () => {
    const sampleBytes = generateSamplePdfBytes();
    const validBlob = new Blob([sampleBytes], { type: PDF_CONTENT_TYPE });
    expect((await validatePdfBlob(validBlob)).valid).toBe(true);

    const bogusBlob = new Blob(['<html>not a pdf</html>'], {
      type: PDF_CONTENT_TYPE,
    });
    expect((await validatePdfBlob(bogusBlob)).valid).toBe(false);

    const fakeHuge = {
      size: OMNI_LIMITS.MAX_PDF_SIZE_BYTES + 1,
      slice: () => validBlob,
    } as unknown as Blob;
    expect((await validatePdfBlob(fakeHuge)).valid).toBe(false);
  });
});
