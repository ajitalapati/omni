import type {
  Collection,
  Item,
  ItemStatus,
  ReadingProgress,
  Tag,
} from '@omni/shared';
import { useLiveQuery } from 'dexie-react-hooks';
import { BookOpen, FileUp, Plus, RefreshCw } from 'lucide-react';
import { useCallback, useMemo, useState } from 'react';
import { useAuth } from '../auth/auth-context';
import { omniDb } from '../db/omni-db';
import {
  optimisticCreateCollection,
  optimisticCreateUrl,
  optimisticDeleteCollection,
  optimisticDeleteItem,
  optimisticDeleteTag,
  optimisticUpdateCollection,
  optimisticUpdateItem,
  optimisticUpdateProgress,
} from '../db/outbox';
import { useReaderPrefs } from '../hooks/use-reader-prefs';
import { useSync } from '../hooks/use-sync';
import { AddUrlModal } from './AddUrlModal';
import { ArticleReader } from './ArticleReader';
import { ItemMetaSheet } from './ItemMetaSheet';
import { LibraryList } from './LibraryList';
import { MobileNav } from './MobileNav';
import { PdfReader } from './PdfReader';
import { ShareTargetHandler } from './ShareTargetHandler';
import { type LibraryFilter, Sidebar, type SidebarCounts } from './Sidebar';
import { SyncBadge } from './SyncBadge';
import { UploadPdfModal } from './UploadPdfModal';

export function OmniShell({
  swUpdateWaiting,
  onReloadForSwUpdate,
}: {
  swUpdateWaiting: boolean;
  onReloadForSwUpdate: () => void;
}) {
  const { user, api, reauthRequired, signOut } = useAuth();
  const sync = useSync();
  const { prefs, updatePrefs } = useReaderPrefs();

  const [filter, setFilter] = useState<LibraryFilter>({
    kind: 'status',
    status: 'INBOX',
  });
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [mobileReadingOpen, setMobileReadingOpen] = useState(false);
  const [addUrlOpen, setAddUrlOpen] = useState(false);
  const [uploadPdfOpen, setUploadPdfOpen] = useState(false);
  const [sharedPdfFile, setSharedPdfFile] = useState<File | null>(null);
  const [metaItem, setMetaItem] = useState<Item | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3500);
  }, []);

  const allItems = useLiveQuery(
    async () => {
      const rows = await omniDb.items.orderBy('createdAt').reverse().toArray();
      return rows.filter((item) => !item.deletedAt);
    },
    [],
    [] as Item[],
  );

  const collections = useLiveQuery(
    async () => {
      const rows = await omniDb.collections.orderBy('sortOrder').toArray();
      return rows.filter((col) => !col.deletedAt);
    },
    [],
    [] as Collection[],
  );

  const tags = useLiveQuery(
    async () => {
      const rows = await omniDb.tags.toArray();
      return rows
        .filter((tag) => !tag.deletedAt)
        .sort((a, b) => a.label.localeCompare(b.label));
    },
    [],
    [] as Tag[],
  );

  const pdfBlobs = useLiveQuery(() => omniDb.pdfBlobs.toArray(), [], []);

  const pdfCacheBytes = useMemo(
    () => pdfBlobs.reduce((sum, row) => sum + row.sizeBytes, 0),
    [pdfBlobs],
  );
  const pinnedPdfIds = useMemo(
    () => new Set(pdfBlobs.filter((row) => row.pinned).map((row) => row.itemId)),
    [pdfBlobs],
  );

  const collectionsById = useMemo(
    () => new Map(collections.map((c) => [c.id, c])),
    [collections],
  );

  const counts = useMemo<SidebarCounts>(() => {
    const byCollection: Record<string, number> = {};
    const byTag: Record<string, number> = {};
    let inbox = 0;
    let reading = 0;
    let archived = 0;

    for (const item of allItems) {
      if (item.status === 'INBOX') inbox += 1;
      else if (item.status === 'READING') reading += 1;
      else if (item.status === 'ARCHIVED') archived += 1;

      if (item.collectionId) {
        byCollection[item.collectionId] =
          (byCollection[item.collectionId] ?? 0) + 1;
      }
      for (const slug of item.tags) {
        byTag[slug] = (byTag[slug] ?? 0) + 1;
      }
    }

    return {
      inbox,
      reading,
      archived,
      all: allItems.length,
      byCollection,
      byTag,
    };
  }, [allItems]);

  const filteredItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return allItems.filter((item) => {
      if (filter.kind === 'status' && item.status !== filter.status) {
        return false;
      }
      if (
        filter.kind === 'collection' &&
        item.collectionId !== filter.collectionId
      ) {
        return false;
      }
      if (filter.kind === 'tag' && !item.tags.includes(filter.slug)) {
        return false;
      }
      if (!q) return true;

      const haystack = [
        item.title,
        item.author ?? '',
        item.excerpt ?? '',
        item.siteName ?? '',
        item.sourceUrl ?? '',
        ...item.tags,
      ]
        .join(' ')
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [allItems, filter, searchQuery]);

  const selectedItem = useMemo(
    () => allItems.find((it) => it.id === selectedItemId) ?? null,
    [allItems, selectedItemId],
  );

  const viewTitle = useMemo(() => {
    if (filter.kind === 'all') return 'All Items';
    if (filter.kind === 'status') {
      return filter.status === 'INBOX'
        ? 'Inbox'
        : filter.status === 'READING'
          ? 'Reading'
          : 'Archived';
    }
    if (filter.kind === 'collection') {
      return collectionsById.get(filter.collectionId)?.name ?? 'Collection';
    }
    const foundTag = tags.find((t) => t.slug === filter.slug);
    return `#${foundTag?.label ?? filter.slug}`;
  }, [collectionsById, filter, tags]);

  const handleSaveUrl = useCallback(
    async (payload: {
      url: string;
      title?: string;
      collectionId?: string | null;
      tags?: string[];
    }) => {
      if (!user) return;
      const item = await optimisticCreateUrl(omniDb, user.userId, payload);
      setSelectedItemId(item.id);
      setMobileReadingOpen(true);
      showToast(
        sync.online
          ? 'Saved URL — extracting clean reader copy…'
          : 'Saved URL offline — queued for extraction.',
      );
      if (sync.online) {
        void sync.triggerSync();
      }
    },
    [showToast, sync, user],
  );

  const handleShareUrl = useCallback(
    async (url: string, title?: string) => {
      await handleSaveUrl({ url, title });
    },
    [handleSaveUrl],
  );

  const handleSharePdf = useCallback((file: File) => {
    setSharedPdfFile(file);
    setUploadPdfOpen(true);
  }, []);

  const handleSaveProgress = useCallback(
    async (itemId: string, progress: ReadingProgress) => {
      await optimisticUpdateProgress(omniDb, itemId, progress);
    },
    [],
  );

  const handleUpdateItem = useCallback(
    async (
      itemId: string,
      patch: {
        title?: string;
        status?: ItemStatus;
        collectionId?: string | null;
        tags?: string[];
      },
    ) => {
      await optimisticUpdateItem(omniDb, itemId, patch);
    },
    [],
  );

  const handleQuickStatus = useCallback(
    async (itemId: string, status: ItemStatus) => {
      await optimisticUpdateItem(omniDb, itemId, { status });
      showToast(
        status === 'ARCHIVED'
          ? 'Archived item'
          : status === 'READING'
            ? 'Moved to Reading'
            : 'Moved to Inbox',
      );
    },
    [showToast],
  );

  const handleDeleteItem = useCallback(
    async (itemId: string) => {
      await optimisticDeleteItem(omniDb, itemId);
      if (selectedItemId === itemId) {
        setSelectedItemId(null);
        setMobileReadingOpen(false);
      }
      showToast('Deleted item');
    },
    [selectedItemId, showToast],
  );

  const handleCreateCollection = useCallback(
    async (name: string) => {
      if (!user) return;
      await optimisticCreateCollection(omniDb, user.userId, { name });
      showToast(`Created collection "${name}"`);
    },
    [showToast, user],
  );

  const handleRenameCollection = useCallback(
    async (id: string, name: string) => {
      await optimisticUpdateCollection(omniDb, id, { name });
      showToast(`Renamed collection to "${name}"`);
    },
    [showToast],
  );

  const handleDeleteCollection = useCallback(
    async (id: string) => {
      await optimisticDeleteCollection(omniDb, id);
      if (filter.kind === 'collection' && filter.collectionId === id) {
        setFilter({ kind: 'status', status: 'INBOX' });
      }
      showToast('Deleted collection');
    },
    [filter, showToast],
  );

  const handleDeleteTag = useCallback(
    async (slug: string) => {
      await optimisticDeleteTag(omniDb, slug);
      if (filter.kind === 'tag' && filter.slug === slug) {
        setFilter({ kind: 'status', status: 'INBOX' });
      }
      showToast(`Removed tag #${slug}`);
    },
    [filter, showToast],
  );

  if (!user || !api) return null;

  const activeCollectionDefault =
    filter.kind === 'collection' ? filter.collectionId : null;

  return (
    <div
      className="h-full flex flex-col md:flex-row overflow-hidden"
      style={{ backgroundColor: 'var(--omni-bg)', color: 'var(--omni-text)' }}
    >
      <ShareTargetHandler
        enabled
        onShareUrl={handleShareUrl}
        onSharePdf={handleSharePdf}
      />

      {/* Mobile top bar (hidden when reading full-screen on phone) */}
      {!mobileReadingOpen && (
        <header
          className="md:hidden h-12 px-4 border-b flex items-center justify-between shrink-0"
          style={{
            backgroundColor: 'var(--omni-rail-bg)',
            borderColor: 'var(--omni-rail-border)',
            color: 'var(--omni-rail-text)',
          }}
        >
          <div className="flex items-center gap-2">
            <div
              className="h-7 w-7 rounded-lg border flex items-center justify-center"
              style={{
                backgroundColor: 'var(--omni-rail-surface)',
                borderColor: 'var(--omni-rail-border)',
                color: 'var(--omni-rail-active-fg)',
              }}
            >
              <BookOpen className="h-3.5 w-3.5" />
            </div>
            <span className="omni-font-display font-semibold tracking-tight text-base">
              Omni
            </span>
          </div>
          <SyncBadge
            sync={sync}
            isDemo={user.mode === 'demo'}
            reauthRequired={reauthRequired}
            onReauthClick={() => void signOut()}
            onDarkRail
          />
        </header>
      )}

      <Sidebar
        filter={filter}
        onSelectFilter={(next) => {
          setFilter(next);
          setMobileReadingOpen(false);
        }}
        counts={counts}
        collections={collections}
        tags={tags}
        onCreateCollection={handleCreateCollection}
        onRenameCollection={handleRenameCollection}
        onDeleteCollection={handleDeleteCollection}
        onDeleteTag={handleDeleteTag}
        onOpenAddUrl={() => setAddUrlOpen(true)}
        onOpenUploadPdf={() => {
          setSharedPdfFile(null);
          setUploadPdfOpen(true);
        }}
        userEmail={user.email}
        isDemo={user.mode === 'demo'}
        sync={sync}
        reauthRequired={reauthRequired}
        pdfCacheBytes={pdfCacheBytes}
        onSignOut={signOut}
      />

      <main className="flex-1 flex min-w-0 min-h-0 overflow-hidden">
        <div
          className={`${
            mobileReadingOpen ? 'hidden md:flex' : 'flex'
          } w-full md:w-auto h-full min-h-0`}
        >
          <LibraryList
            title={viewTitle}
            items={filteredItems}
            selectedItemId={selectedItemId}
            pinnedPdfIds={pinnedPdfIds}
            collectionsById={collectionsById}
            searchQuery={searchQuery}
            onSearchChange={setSearchQuery}
            onSelectItem={(item) => {
              setSelectedItemId(item.id);
              setMobileReadingOpen(true);
            }}
            onQuickStatusChange={handleQuickStatus}
            onOpenMetaSheet={setMetaItem}
          />
        </div>

        <div
          className={`${
            mobileReadingOpen ? 'flex' : 'hidden md:flex'
          } flex-1 min-w-0 h-full min-h-0`}
        >
          {selectedItem ? (
            selectedItem.type === 'PDF' ? (
              <PdfReader
                item={selectedItem}
                api={api}
                online={sync.online}
                prefs={prefs}
                onUpdatePrefs={updatePrefs}
                onSaveProgress={handleSaveProgress}
                onChangeStatus={handleQuickStatus}
                onOpenMeta={setMetaItem}
                onBack={() => setMobileReadingOpen(false)}
              />
            ) : (
              <ArticleReader
                item={selectedItem}
                api={api}
                online={sync.online}
                prefs={prefs}
                onUpdatePrefs={updatePrefs}
                onSaveProgress={handleSaveProgress}
                onChangeStatus={handleQuickStatus}
                onOpenMeta={setMetaItem}
                onBack={() => setMobileReadingOpen(false)}
                onItemUpdated={(updated) => setSelectedItemId(updated.id)}
              />
            )
          ) : (
            <div className="flex-1 flex flex-col items-center justify-center p-8 text-center">
              <div
                className="h-16 w-16 rounded-2xl border flex items-center justify-center mb-5 omni-card-shadow"
                style={{
                  backgroundColor: 'var(--omni-surface)',
                  borderColor: 'var(--omni-border)',
                  color: 'var(--omni-tan)',
                }}
              >
                <BookOpen className="h-7 w-7" />
              </div>
              <h2 className="omni-font-display text-2xl font-semibold tracking-tight">
                Select an article or PDF to read
              </h2>
              <p
                className="mt-2 text-sm max-w-sm leading-relaxed"
                style={{ color: 'var(--omni-text-muted)' }}
              >
                Your reading progress, themes, and pinned PDFs stay available
                offline across phone and laptop.
              </p>
              <div className="mt-6 flex gap-2.5">
                <button
                  type="button"
                  onClick={() => setAddUrlOpen(true)}
                  className="omni-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Save URL
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSharedPdfFile(null);
                    setUploadPdfOpen(true);
                  }}
                  className="omni-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-medium cursor-pointer"
                >
                  <FileUp className="h-3.5 w-3.5" />
                  Upload PDF
                </button>
              </div>
            </div>
          )}
        </div>
      </main>

      {!mobileReadingOpen && (
        <MobileNav
          filter={filter}
          onSelectFilter={(next) => {
            setFilter(next);
            setMobileReadingOpen(false);
          }}
          counts={counts}
          collections={collections}
          tags={tags}
          onCreateCollection={handleCreateCollection}
          onOpenAddUrl={() => setAddUrlOpen(true)}
          onOpenUploadPdf={() => {
            setSharedPdfFile(null);
            setUploadPdfOpen(true);
          }}
          userEmail={user.email}
          pdfCacheBytes={pdfCacheBytes}
          onSignOut={signOut}
        />
      )}

      <AddUrlModal
        open={addUrlOpen}
        collections={collections}
        defaultCollectionId={activeCollectionDefault}
        onClose={() => setAddUrlOpen(false)}
        onSubmit={handleSaveUrl}
      />

      <UploadPdfModal
        open={uploadPdfOpen}
        online={sync.online}
        api={api}
        collections={collections}
        defaultCollectionId={activeCollectionDefault}
        initialFile={sharedPdfFile}
        onClose={() => {
          setUploadPdfOpen(false);
          setSharedPdfFile(null);
        }}
        onUploaded={(item) => {
          setSelectedItemId(item.id);
          setMobileReadingOpen(true);
          showToast(`Uploaded "${item.title}"`);
        }}
      />

      <ItemMetaSheet
        item={metaItem}
        collections={collections}
        allTags={tags}
        onClose={() => setMetaItem(null)}
        onSave={handleUpdateItem}
        onDelete={handleDeleteItem}
      />

      {toast && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-5 right-4 z-50 rounded-xl border px-4 py-2.5 text-xs font-medium shadow-lg"
          style={{
            backgroundColor: 'var(--omni-rail-bg)',
            borderColor: 'var(--omni-rail-border)',
            color: 'var(--omni-rail-text)',
          }}
        >
          {toast}
        </div>
      )}

      {swUpdateWaiting && (
        <div
          role="status"
          className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-3 rounded-xl border px-4 py-2.5 text-xs shadow-lg"
          style={{
            backgroundColor: 'var(--omni-surface)',
            borderColor: 'var(--omni-border)',
          }}
        >
          <span>New version of Omni available</span>
          <button
            type="button"
            onClick={onReloadForSwUpdate}
            className="omni-btn-primary inline-flex items-center gap-1 rounded-md px-2.5 py-1 font-medium cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" />
            Reload
          </button>
        </div>
      )}
    </div>
  );
}
