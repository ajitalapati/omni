import type { OmniDatabase, PdfBlobRecord } from './omni-db';

export const DEFAULT_PDF_CACHE_BUDGET_BYTES = 250 * 1024 * 1024;

export interface PdfCacheStats {
  pinnedCount: number;
  pinnedBytes: number;
  unpinnedCount: number;
  unpinnedBytes: number;
  totalBytes: number;
}

export async function storePdfBlob(
  db: OmniDatabase,
  itemId: string,
  blob: Blob,
  options: { pinned?: boolean; maxBudgetBytes?: number } = {},
): Promise<PdfBlobRecord> {
  const existing = await db.pdfBlobs.get(itemId);
  const record: PdfBlobRecord = {
    itemId,
    blob,
    sizeBytes: blob.size,
    pinned: options.pinned ?? existing?.pinned ?? false,
    lastAccessedAt: new Date().toISOString(),
  };

  await db.pdfBlobs.put(record);
  await evictUnpinnedPdfsLru(
    db,
    options.maxBudgetBytes ?? DEFAULT_PDF_CACHE_BUDGET_BYTES,
    itemId,
  );
  return record;
}

export async function touchPdfBlob(
  db: OmniDatabase,
  itemId: string,
): Promise<PdfBlobRecord | undefined> {
  const existing = await db.pdfBlobs.get(itemId);
  if (!existing) return undefined;
  const updated: PdfBlobRecord = {
    ...existing,
    lastAccessedAt: new Date().toISOString(),
  };
  await db.pdfBlobs.put(updated);
  return updated;
}

export async function setPdfPinned(
  db: OmniDatabase,
  itemId: string,
  pinned: boolean,
  maxBudgetBytes: number = DEFAULT_PDF_CACHE_BUDGET_BYTES,
): Promise<PdfBlobRecord | undefined> {
  const existing = await db.pdfBlobs.get(itemId);
  if (!existing) return undefined;
  const updated: PdfBlobRecord = {
    ...existing,
    pinned,
    lastAccessedAt: new Date().toISOString(),
  };
  await db.pdfBlobs.put(updated);
  if (!pinned) {
    await evictUnpinnedPdfsLru(db, maxBudgetBytes, itemId);
  }
  return updated;
}

/**
 * Evicts least-recently-used unpinned PDF blobs until unpinned usage is within
 * the configured budget (default 250 MB). Pinned PDFs are never evicted.
 */
export async function evictUnpinnedPdfsLru(
  db: OmniDatabase,
  maxBudgetBytes: number = DEFAULT_PDF_CACHE_BUDGET_BYTES,
  protectItemId?: string,
): Promise<string[]> {
  const all = await db.pdfBlobs.toArray();
  const unpinned = all
    .filter((entry) => !entry.pinned)
    .sort((a, b) => a.lastAccessedAt.localeCompare(b.lastAccessedAt));

  let unpinnedTotal = unpinned.reduce((sum, entry) => sum + entry.sizeBytes, 0);
  const evicted: string[] = [];

  for (const candidate of unpinned) {
    if (unpinnedTotal <= maxBudgetBytes) break;
    if (candidate.itemId === protectItemId) continue;
    await db.pdfBlobs.delete(candidate.itemId);
    unpinnedTotal -= candidate.sizeBytes;
    evicted.push(candidate.itemId);
  }

  return evicted;
}

export async function getPdfCacheStats(
  db: OmniDatabase,
): Promise<PdfCacheStats> {
  const all = await db.pdfBlobs.toArray();
  let pinnedCount = 0;
  let pinnedBytes = 0;
  let unpinnedCount = 0;
  let unpinnedBytes = 0;

  for (const row of all) {
    if (row.pinned) {
      pinnedCount += 1;
      pinnedBytes += row.sizeBytes;
    } else {
      unpinnedCount += 1;
      unpinnedBytes += row.sizeBytes;
    }
  }

  return {
    pinnedCount,
    pinnedBytes,
    unpinnedCount,
    unpinnedBytes,
    totalBytes: pinnedBytes + unpinnedBytes,
  };
}
