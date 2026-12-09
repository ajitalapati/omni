/// <reference lib="webworker" />
import { clientsClaim } from 'workbox-core';
import {
  cleanupOutdatedCaches,
  createHandlerBoundToURL,
  precacheAndRoute,
} from 'workbox-precaching';
import { NavigationRoute, registerRoute } from 'workbox-routing';

declare let self: ServiceWorkerGlobalScope & {
  __WB_MANIFEST: Array<{ url: string; revision: string | null }>;
};

const SHARE_STAGING_DB = 'omni-share-staging';
const SHARE_STAGING_STORE = 'pending';

interface StagedShareRecord {
  id: string;
  createdAt: string;
  title?: string;
  text?: string;
  url?: string;
  fileName?: string;
  fileType?: string;
  fileBytes?: ArrayBuffer;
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

async function saveStagedShare(record: StagedShareRecord): Promise<void> {
  const db = await openShareStagingDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(SHARE_STAGING_STORE, 'readwrite');
    tx.objectStore(SHARE_STAGING_STORE).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
  db.close();
}

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    void self.skipWaiting();
  }
});

clientsClaim();

// Intercept Android Web Share Target POSTs (URLs or PDFs), stage in IDB, and 303 redirect.
registerRoute(
  ({ url, request }) =>
    url.pathname === '/share-target' && request.method === 'POST',
  async ({ request }) => {
    const formData = await request.formData();
    const id = crypto.randomUUID();
    const title = formData.get('title');
    const text = formData.get('text');
    const url = formData.get('url');
    const fileEntry = formData.get('files');

    const record: StagedShareRecord = {
      id,
      createdAt: new Date().toISOString(),
      title: typeof title === 'string' && title.trim() ? title.trim() : undefined,
      text: typeof text === 'string' && text.trim() ? text.trim() : undefined,
      url: typeof url === 'string' && url.trim() ? url.trim() : undefined,
    };

    if (fileEntry instanceof File && fileEntry.size > 0) {
      record.fileName = fileEntry.name;
      record.fileType = fileEntry.type || 'application/pdf';
      record.fileBytes = await fileEntry.arrayBuffer();
    }

    await saveStagedShare(record);
    return Response.redirect(
      `/share-target?pending=${encodeURIComponent(id)}`,
      303,
    );
  },
  'POST',
);

const appShellHandler = createHandlerBoundToURL('/index.html');
registerRoute(
  new NavigationRoute(appShellHandler, {
    denylist: [/^\/api\//, /^\/config\.json$/],
  }),
);
