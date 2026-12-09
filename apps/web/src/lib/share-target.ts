const SHARE_STAGING_DB = 'omni-share-staging';
const SHARE_STAGING_STORE = 'pending';

export interface ParsedSharePayload {
  kind: 'url' | 'pdf';
  url?: string;
  title?: string;
  file?: File;
}

export interface StagedShareRecord {
  id: string;
  createdAt: string;
  title?: string;
  text?: string;
  url?: string;
  fileName?: string;
  fileType?: string;
  fileBytes?: ArrayBuffer;
  fileBlob?: Blob;
}

const URL_IN_TEXT_REGEX = /https?:\/\/[^\s<>"{}|\\^`[\]]+/i;

export function extractFirstHttpUrl(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    const trimmed = candidate.trim();
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        return new URL(trimmed).toString();
      } catch {
        // Fall through to regex extraction.
      }
    }
    const match = URL_IN_TEXT_REGEX.exec(trimmed);
    if (match?.[0]) {
      const cleaned = match[0].replace(/[),.;!?]+$/, '');
      try {
        return new URL(cleaned).toString();
      } catch {
        // Keep scanning.
      }
    }
  }
  return null;
}

export function parseShareQueryParams(search: string): {
  pendingId: string | null;
  directShare: ParsedSharePayload | null;
} {
  const params = new URLSearchParams(search);
  const pendingId = params.get('pending');
  if (pendingId && pendingId.trim().length > 0) {
    return { pendingId: pendingId.trim(), directShare: null };
  }

  const url = extractFirstHttpUrl(params.get('url'), params.get('text'));
  const title = params.get('title')?.trim() || undefined;
  if (url) {
    return {
      pendingId: null,
      directShare: { kind: 'url', url, title },
    };
  }

  return { pendingId: null, directShare: null };
}

function openShareStagingDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(SHARE_STAGING_DB, 1);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(SHARE_STAGING_STORE)) {
        db.createObjectStore(SHARE_STAGING_STORE, { keyPath: 'id' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

export async function stageShareRecordForTest(
  record: StagedShareRecord,
): Promise<void> {
  const db = await openShareStagingDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SHARE_STAGING_STORE, 'readwrite');
    tx.objectStore(SHARE_STAGING_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

export async function consumeStagedShare(
  id: string,
): Promise<ParsedSharePayload | null> {
  const db = await openShareStagingDb();
  const record = await new Promise<StagedShareRecord | undefined>(
    (resolve, reject) => {
      const tx = db.transaction(SHARE_STAGING_STORE, 'readwrite');
      const store = tx.objectStore(SHARE_STAGING_STORE);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const result = getReq.result as StagedShareRecord | undefined;
        if (result) {
          store.delete(id);
        }
        resolve(result);
      };
      getReq.onerror = () => reject(getReq.error);
    },
  );
  db.close();

  if (!record) return null;

  if (record.fileBytes && record.fileBytes.byteLength > 0) {
    const fileName = record.fileName || 'shared-document.pdf';
    const file = new File([record.fileBytes], fileName, {
      type: record.fileType || 'application/pdf',
    });
    return {
      kind: 'pdf',
      title: record.title,
      file,
    };
  }

  if (record.fileBlob && record.fileBlob.size > 0) {
    const fileName = record.fileName || 'shared-document.pdf';
    const file = new File([record.fileBlob], fileName, {
      type: record.fileType || 'application/pdf',
    });
    return {
      kind: 'pdf',
      title: record.title,
      file,
    };
  }

  const url = extractFirstHttpUrl(record.url, record.text);
  if (url) {
    return {
      kind: 'url',
      url,
      title: record.title,
    };
  }

  return null;
}
