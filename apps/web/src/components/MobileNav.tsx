import type { Collection, Tag } from '@omni/shared';
import {
  Archive,
  BookOpen,
  FileUp,
  Folder,
  FolderPlus,
  Hash,
  Inbox,
  Layers,
  LogOut,
  Plus,
  X,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import { formatBytes } from '../lib/format';
import type { LibraryFilter, SidebarCounts } from './Sidebar';

export function MobileNav({
  filter,
  onSelectFilter,
  counts,
  collections,
  tags,
  onCreateCollection,
  onOpenAddUrl,
  onOpenUploadPdf,
  userEmail,
  pdfCacheBytes,
  onSignOut,
}: {
  filter: LibraryFilter;
  onSelectFilter: (next: LibraryFilter) => void;
  counts: SidebarCounts;
  collections: Collection[];
  tags: Tag[];
  onCreateCollection: (name: string) => Promise<void>;
  onOpenAddUrl: () => void;
  onOpenUploadPdf: () => void;
  userEmail: string;
  pdfCacheBytes: number;
  onSignOut: () => Promise<void>;
}) {
  const [sheet, setSheet] = useState<'none' | 'add' | 'browse'>('none');
  const [newColName, setNewColName] = useState('');

  async function handleCreateCol(e: FormEvent) {
    e.preventDefault();
    const trimmed = newColName.trim();
    if (!trimmed) return;
    await onCreateCollection(trimmed);
    setNewColName('');
  }

  const inboxActive = filter.kind === 'status' && filter.status === 'INBOX';
  const readingActive = filter.kind === 'status' && filter.status === 'READING';
  const archiveActive =
    filter.kind === 'status' && filter.status === 'ARCHIVED';
  const browseActive =
    filter.kind === 'collection' ||
    filter.kind === 'tag' ||
    filter.kind === 'all';

  return (
    <>
      <nav
        aria-label="Primary navigation"
        className="md:hidden fixed z-30 left-3.5 right-3.5 max-w-[26rem] mx-auto omni-glass-dock rounded-full grid grid-cols-5 items-center p-1.5"
        style={{
          bottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))',
        }}
      >
        <button
          type="button"
          onClick={() => onSelectFilter({ kind: 'status', status: 'INBOX' })}
          className={`omni-pressable flex flex-col items-center justify-center rounded-full py-1.5 text-[10px] font-medium gap-0.5 cursor-pointer ${
            inboxActive ? 'omni-glass-dock-pill' : ''
          }`}
          style={{
            color: inboxActive
              ? 'var(--omni-rail-active-fg)'
              : 'var(--omni-rail-muted)',
          }}
        >
          <Inbox className="h-[18px] w-[18px]" />
          Inbox
        </button>

        <button
          type="button"
          onClick={() => onSelectFilter({ kind: 'status', status: 'READING' })}
          className={`omni-pressable flex flex-col items-center justify-center rounded-full py-1.5 text-[10px] font-medium gap-0.5 cursor-pointer ${
            readingActive ? 'omni-glass-dock-pill' : ''
          }`}
          style={{
            color: readingActive
              ? 'var(--omni-rail-active-fg)'
              : 'var(--omni-rail-muted)',
          }}
        >
          <BookOpen className="h-[18px] w-[18px]" />
          Reading
        </button>

        <button
          type="button"
          onClick={() => setSheet('add')}
          aria-label="Add URL or PDF"
          className="omni-pressable flex items-center justify-center py-0.5 cursor-pointer"
        >
          <span
            className="h-10 w-10 rounded-full flex items-center justify-center shadow-md"
            style={{
              backgroundColor: 'var(--omni-rail-cta-bg)',
              color: 'var(--omni-rail-cta-fg)',
              boxShadow:
                'inset 0 1px 0 rgba(255,255,255,0.9), 0 4px 12px rgba(0,0,0,0.28)',
            }}
          >
            <Plus className="h-5 w-5" strokeWidth={2.25} />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectFilter({ kind: 'status', status: 'ARCHIVED' })}
          className={`omni-pressable flex flex-col items-center justify-center rounded-full py-1.5 text-[10px] font-medium gap-0.5 cursor-pointer ${
            archiveActive ? 'omni-glass-dock-pill' : ''
          }`}
          style={{
            color: archiveActive
              ? 'var(--omni-rail-active-fg)'
              : 'var(--omni-rail-muted)',
          }}
        >
          <Archive className="h-[18px] w-[18px]" />
          Archive
        </button>

        <button
          type="button"
          onClick={() => setSheet('browse')}
          className={`omni-pressable flex flex-col items-center justify-center rounded-full py-1.5 text-[10px] font-medium gap-0.5 cursor-pointer ${
            browseActive ? 'omni-glass-dock-pill' : ''
          }`}
          style={{
            color: browseActive
              ? 'var(--omni-rail-active-fg)'
              : 'var(--omni-rail-muted)',
          }}
        >
          <Layers className="h-[18px] w-[18px]" />
          Browse
        </button>
      </nav>

      {sheet !== 'none' && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/35 backdrop-blur-sm flex items-end"
          onClick={() => setSheet('none')}
        >
          <div
            className="omni-glass-sheet omni-sheet-in w-full overflow-y-auto rounded-t-[26px] border-t px-5 pt-2.5 space-y-4"
            style={{
              maxHeight: 'calc(100dvh - env(safe-area-inset-top, 0px) - 1.5rem)',
              paddingBottom:
                'max(1.5rem, calc(env(safe-area-inset-bottom, 0px) + 0.75rem))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex justify-center pb-0.5">
              <div className="omni-grabber" />
            </div>

            <div className="flex items-center justify-between">
              <h3 className="omni-font-display text-lg font-semibold">
                {sheet === 'add' ? 'Add to Library' : 'Collections & Tags'}
              </h3>
              <button
                type="button"
                onClick={() => setSheet('none')}
                aria-label="Close sheet"
                className="omni-pressable p-1.5 rounded-full cursor-pointer"
                style={{ backgroundColor: 'var(--omni-surface-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sheet === 'add' ? (
              <div className="grid grid-cols-2 gap-3 pb-1">
                <button
                  type="button"
                  onClick={() => {
                    setSheet('none');
                    onOpenAddUrl();
                  }}
                  className="omni-pressable flex flex-col items-center gap-2 rounded-2xl border p-4 text-sm font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--omni-surface-muted)',
                    borderColor: 'var(--omni-border)',
                  }}
                >
                  <Plus className="h-5 w-5" style={{ color: 'var(--omni-tan)' }} />
                  Save URL
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSheet('none');
                    onOpenUploadPdf();
                  }}
                  className="omni-pressable flex flex-col items-center gap-2 rounded-2xl border p-4 text-sm font-medium cursor-pointer"
                  style={{
                    backgroundColor: 'var(--omni-surface-muted)',
                    borderColor: 'var(--omni-border)',
                  }}
                >
                  <FileUp
                    className="h-5 w-5"
                    style={{ color: 'var(--omni-tan)' }}
                  />
                  Upload PDF
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <button
                  type="button"
                  onClick={() => {
                    onSelectFilter({ kind: 'all' });
                    setSheet('none');
                  }}
                  className="omni-pressable w-full flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm font-medium cursor-pointer"
                  style={{ borderColor: 'var(--omni-border)' }}
                >
                  <span className="flex items-center gap-2">
                    <Layers className="h-4 w-4" />
                    All Items
                  </span>
                  <span className="text-xs font-mono opacity-70">
                    {counts.all}
                  </span>
                </button>

                <div className="space-y-2">
                  <div
                    className="text-xs font-semibold uppercase tracking-wider"
                    style={{ color: 'var(--omni-text-muted)' }}
                  >
                    Collections
                  </div>
                  <form onSubmit={handleCreateCol} className="flex gap-2">
                    <input
                      type="text"
                      placeholder="New collection…"
                      value={newColName}
                      onChange={(e) => setNewColName(e.target.value)}
                      className="omni-input flex-1 rounded-lg px-3 py-1.5 text-sm outline-none"
                    />
                    <button
                      type="submit"
                      className="omni-btn-primary omni-pressable rounded-lg px-3 py-1.5 text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <FolderPlus className="h-3.5 w-3.5" />
                      Add
                    </button>
                  </form>
                  <div className="space-y-1">
                    {collections.map((col) => (
                      <button
                        key={col.id}
                        type="button"
                        onClick={() => {
                          onSelectFilter({
                            kind: 'collection',
                            collectionId: col.id,
                          });
                          setSheet('none');
                        }}
                        className="omni-pressable w-full flex items-center justify-between rounded-xl px-3 py-2 text-sm cursor-pointer"
                        style={{ backgroundColor: 'var(--omni-surface-muted)' }}
                      >
                        <span className="flex items-center gap-2">
                          <Folder className="h-4 w-4 opacity-70" />
                          {col.name}
                        </span>
                        <span className="text-xs font-mono opacity-70">
                          {counts.byCollection[col.id] ?? 0}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>

                {tags.length > 0 && (
                  <div className="space-y-2">
                    <div
                      className="text-xs font-semibold uppercase tracking-wider"
                      style={{ color: 'var(--omni-text-muted)' }}
                    >
                      Tags
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {tags.map((tag) => (
                        <button
                          key={tag.slug}
                          type="button"
                          onClick={() => {
                            onSelectFilter({ kind: 'tag', slug: tag.slug });
                            setSheet('none');
                          }}
                          className="omni-pressable inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs cursor-pointer"
                          style={{ borderColor: 'var(--omni-border)' }}
                        >
                          <Hash className="h-3 w-3 opacity-70" />
                          {tag.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div
                  className="pt-3 border-t flex items-center justify-between text-xs"
                  style={{ borderColor: 'var(--omni-border)' }}
                >
                  <div>
                    <div className="font-medium">{userEmail}</div>
                    <div style={{ color: 'var(--omni-text-muted)' }}>
                      Offline PDFs: {formatBytes(pdfCacheBytes)} / 250 MB
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setSheet('none');
                      void onSignOut();
                    }}
                    className="omni-pressable inline-flex items-center gap-1 rounded-lg border px-3 py-1.5 cursor-pointer"
                    style={{ borderColor: 'var(--omni-border)' }}
                  >
                    <LogOut className="h-3.5 w-3.5" />
                    Sign out
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}
