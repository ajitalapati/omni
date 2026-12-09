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

  return (
    <>
      <nav
        className="md:hidden fixed bottom-0 inset-x-0 z-30 border-t grid grid-cols-5 px-1 py-1.5"
        style={{
          backgroundColor: 'var(--omni-surface)',
          borderColor: 'var(--omni-border)',
          paddingBottom: 'max(0.4rem, env(safe-area-inset-bottom))',
        }}
      >
        <button
          type="button"
          onClick={() => onSelectFilter({ kind: 'status', status: 'INBOX' })}
          className="flex flex-col items-center justify-center py-1 text-[11px] gap-0.5 cursor-pointer"
          style={{
            color:
              filter.kind === 'status' && filter.status === 'INBOX'
                ? 'var(--omni-accent-fg)'
                : 'var(--omni-text-muted)',
          }}
        >
          <Inbox className="h-5 w-5" />
          Inbox
        </button>

        <button
          type="button"
          onClick={() => onSelectFilter({ kind: 'status', status: 'READING' })}
          className="flex flex-col items-center justify-center py-1 text-[11px] gap-0.5 cursor-pointer"
          style={{
            color:
              filter.kind === 'status' && filter.status === 'READING'
                ? 'var(--omni-accent-fg)'
                : 'var(--omni-text-muted)',
          }}
        >
          <BookOpen className="h-5 w-5" />
          Reading
        </button>

        <button
          type="button"
          onClick={() => setSheet('add')}
          aria-label="Add URL or PDF"
          className="flex flex-col items-center justify-center py-1 text-[11px] gap-0.5 cursor-pointer"
        >
          <span className="h-8 w-8 rounded-full bg-slate-900 text-white flex items-center justify-center shadow-sm">
            <Plus className="h-4 w-4" />
          </span>
        </button>

        <button
          type="button"
          onClick={() => onSelectFilter({ kind: 'status', status: 'ARCHIVED' })}
          className="flex flex-col items-center justify-center py-1 text-[11px] gap-0.5 cursor-pointer"
          style={{
            color:
              filter.kind === 'status' && filter.status === 'ARCHIVED'
                ? 'var(--omni-accent-fg)'
                : 'var(--omni-text-muted)',
          }}
        >
          <Archive className="h-5 w-5" />
          Archive
        </button>

        <button
          type="button"
          onClick={() => setSheet('browse')}
          className="flex flex-col items-center justify-center py-1 text-[11px] gap-0.5 cursor-pointer"
          style={{
            color:
              filter.kind === 'collection' ||
              filter.kind === 'tag' ||
              filter.kind === 'all'
                ? 'var(--omni-accent-fg)'
                : 'var(--omni-text-muted)',
          }}
        >
          <Layers className="h-5 w-5" />
          Browse
        </button>
      </nav>

      {sheet !== 'none' && (
        <div
          className="md:hidden fixed inset-0 z-40 bg-black/40 flex items-end"
          onClick={() => setSheet('none')}
        >
          <div
            className="w-full max-h-[82vh] overflow-y-auto rounded-t-2xl border-t p-5 space-y-4"
            style={{
              backgroundColor: 'var(--omni-surface)',
              borderColor: 'var(--omni-border)',
              paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))',
            }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-base font-semibold">
                {sheet === 'add' ? 'Add to Library' : 'Collections & Tags'}
              </h3>
              <button
                type="button"
                onClick={() => setSheet('none')}
                aria-label="Close sheet"
                className="p-1.5 rounded-lg"
                style={{ backgroundColor: 'var(--omni-surface-muted)' }}
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {sheet === 'add' ? (
              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setSheet('none');
                    onOpenAddUrl();
                  }}
                  className="flex flex-col items-center gap-2 rounded-xl border p-4 text-sm font-medium"
                  style={{
                    backgroundColor: 'var(--omni-surface-muted)',
                    borderColor: 'var(--omni-border)',
                  }}
                >
                  <Plus className="h-5 w-5" />
                  Save URL
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSheet('none');
                    onOpenUploadPdf();
                  }}
                  className="flex flex-col items-center gap-2 rounded-xl border p-4 text-sm font-medium"
                  style={{
                    backgroundColor: 'var(--omni-surface-muted)',
                    borderColor: 'var(--omni-border)',
                  }}
                >
                  <FileUp className="h-5 w-5" />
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
                  className="w-full flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm font-medium"
                  style={{ borderColor: 'var(--omni-border)' }}
                >
                  <span className="flex items-center gap-2">
                    <Layers className="h-4 w-4" />
                    All Items
                  </span>
                  <span className="text-xs opacity-70">{counts.all}</span>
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
                      className="flex-1 rounded-lg border px-3 py-1.5 text-sm"
                      style={{
                        backgroundColor: 'var(--omni-bg)',
                        borderColor: 'var(--omni-border)',
                      }}
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-slate-900 text-white px-3 py-1.5 text-xs font-medium inline-flex items-center gap-1"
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
                        className="w-full flex items-center justify-between rounded-lg px-3 py-2 text-sm"
                        style={{ backgroundColor: 'var(--omni-surface-muted)' }}
                      >
                        <span className="flex items-center gap-2">
                          <Folder className="h-4 w-4 opacity-70" />
                          {col.name}
                        </span>
                        <span className="text-xs opacity-70">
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
                          className="inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs"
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
                    className="inline-flex items-center gap-1 rounded-lg border px-3 py-1.5"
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
