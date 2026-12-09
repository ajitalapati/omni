import type { Collection, ItemStatus, Tag } from '@omni/shared';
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
  Pencil,
  Plus,
  Trash2,
} from 'lucide-react';
import { type FormEvent, useState } from 'react';
import type { SyncState } from '../hooks/use-sync';
import { formatBytes } from '../lib/format';
import { SyncBadge } from './SyncBadge';

export type LibraryFilter =
  | { kind: 'status'; status: ItemStatus }
  | { kind: 'all' }
  | { kind: 'collection'; collectionId: string }
  | { kind: 'tag'; slug: string };

export interface SidebarCounts {
  inbox: number;
  reading: number;
  archived: number;
  all: number;
  byCollection: Record<string, number>;
  byTag: Record<string, number>;
}

export function Sidebar({
  filter,
  onSelectFilter,
  counts,
  collections,
  tags,
  onCreateCollection,
  onRenameCollection,
  onDeleteCollection,
  onDeleteTag,
  onOpenAddUrl,
  onOpenUploadPdf,
  userEmail,
  isDemo,
  sync,
  reauthRequired,
  pdfCacheBytes,
  onSignOut,
}: {
  filter: LibraryFilter;
  onSelectFilter: (next: LibraryFilter) => void;
  counts: SidebarCounts;
  collections: Collection[];
  tags: Tag[];
  onCreateCollection: (name: string) => Promise<void>;
  onRenameCollection: (id: string, name: string) => Promise<void>;
  onDeleteCollection: (id: string) => Promise<void>;
  onDeleteTag: (slug: string) => Promise<void>;
  onOpenAddUrl: () => void;
  onOpenUploadPdf: () => void;
  userEmail: string;
  isDemo: boolean;
  sync: SyncState;
  reauthRequired: boolean;
  pdfCacheBytes: number;
  onSignOut: () => Promise<void>;
}) {
  const [creatingCol, setCreatingCol] = useState(false);
  const [newColName, setNewColName] = useState('');
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameText, setRenameText] = useState('');

  async function handleCreateCollection(e: FormEvent) {
    e.preventDefault();
    const trimmed = newColName.trim();
    if (!trimmed) return;
    await onCreateCollection(trimmed);
    setNewColName('');
    setCreatingCol(false);
  }

  async function handleRenameSubmit(e: FormEvent, id: string) {
    e.preventDefault();
    const trimmed = renameText.trim();
    if (!trimmed) return;
    await onRenameCollection(id, trimmed);
    setRenamingId(null);
    setRenameText('');
  }

  const navButtonClass = (active: boolean) =>
    `w-full flex items-center justify-between rounded-lg px-2.5 py-2 text-sm transition cursor-pointer ${
      active ? 'font-semibold' : 'font-normal hover:opacity-80'
    }`;

  return (
    <aside
      className="hidden md:flex md:flex-col w-64 shrink-0 border-r h-full select-none"
      style={{
        backgroundColor: 'var(--omni-surface)',
        borderColor: 'var(--omni-border)',
      }}
    >
      <div className="px-4 pt-4 pb-3 flex items-center justify-between gap-2">
        <div className="flex items-center gap-2.5">
          <div className="h-8 w-8 rounded-lg bg-slate-900 text-sky-300 flex items-center justify-center">
            <BookOpen className="h-4 w-4" />
          </div>
          <span className="font-semibold tracking-tight text-base">Omni</span>
        </div>
        <SyncBadge
          sync={sync}
          isDemo={isDemo}
          reauthRequired={reauthRequired}
          onReauthClick={() => void onSignOut()}
        />
      </div>

      <div className="px-3 pb-3 grid grid-cols-2 gap-2">
        <button
          type="button"
          onClick={onOpenAddUrl}
          className="flex items-center justify-center gap-1.5 rounded-lg bg-slate-900 text-white py-2 px-2.5 text-xs font-medium hover:bg-slate-800 transition cursor-pointer"
        >
          <Plus className="h-3.5 w-3.5" />
          Add URL
        </button>
        <button
          type="button"
          onClick={onOpenUploadPdf}
          className="flex items-center justify-center gap-1.5 rounded-lg border py-2 px-2.5 text-xs font-medium transition hover:opacity-80 cursor-pointer"
          style={{
            backgroundColor: 'var(--omni-surface-muted)',
            borderColor: 'var(--omni-border)',
          }}
        >
          <FileUp className="h-3.5 w-3.5" />
          PDF
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 space-y-5 pb-4">
        <div className="space-y-0.5">
          <button
            type="button"
            onClick={() => onSelectFilter({ kind: 'status', status: 'INBOX' })}
            className={navButtonClass(
              filter.kind === 'status' && filter.status === 'INBOX',
            )}
            style={
              filter.kind === 'status' && filter.status === 'INBOX'
                ? { backgroundColor: 'var(--omni-accent-soft)', color: 'var(--omni-accent-fg)' }
                : undefined
            }
          >
            <span className="flex items-center gap-2.5">
              <Inbox className="h-4 w-4" />
              Inbox
            </span>
            <span className="text-xs opacity-70">{counts.inbox}</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectFilter({ kind: 'status', status: 'READING' })}
            className={navButtonClass(
              filter.kind === 'status' && filter.status === 'READING',
            )}
            style={
              filter.kind === 'status' && filter.status === 'READING'
                ? { backgroundColor: 'var(--omni-accent-soft)', color: 'var(--omni-accent-fg)' }
                : undefined
            }
          >
            <span className="flex items-center gap-2.5">
              <BookOpen className="h-4 w-4" />
              Reading
            </span>
            <span className="text-xs opacity-70">{counts.reading}</span>
          </button>

          <button
            type="button"
            onClick={() =>
              onSelectFilter({ kind: 'status', status: 'ARCHIVED' })
            }
            className={navButtonClass(
              filter.kind === 'status' && filter.status === 'ARCHIVED',
            )}
            style={
              filter.kind === 'status' && filter.status === 'ARCHIVED'
                ? { backgroundColor: 'var(--omni-accent-soft)', color: 'var(--omni-accent-fg)' }
                : undefined
            }
          >
            <span className="flex items-center gap-2.5">
              <Archive className="h-4 w-4" />
              Archived
            </span>
            <span className="text-xs opacity-70">{counts.archived}</span>
          </button>

          <button
            type="button"
            onClick={() => onSelectFilter({ kind: 'all' })}
            className={navButtonClass(filter.kind === 'all')}
            style={
              filter.kind === 'all'
                ? { backgroundColor: 'var(--omni-accent-soft)', color: 'var(--omni-accent-fg)' }
                : undefined
            }
          >
            <span className="flex items-center gap-2.5">
              <Layers className="h-4 w-4" />
              All Items
            </span>
            <span className="text-xs opacity-70">{counts.all}</span>
          </button>
        </div>

        <div>
          <div className="flex items-center justify-between px-2 mb-1.5">
            <span
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--omni-text-muted)' }}
            >
              Collections
            </span>
            <button
              type="button"
              onClick={() => setCreatingCol((prev) => !prev)}
              aria-label="New collection"
              className="p-1 rounded hover:opacity-75 cursor-pointer"
              style={{ color: 'var(--omni-text-muted)' }}
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>

          {creatingCol && (
            <form onSubmit={handleCreateCollection} className="mb-2 px-1">
              <input
                type="text"
                autoFocus
                placeholder="Collection name…"
                value={newColName}
                onChange={(e) => setNewColName(e.target.value)}
                onBlur={() => {
                  if (!newColName.trim()) setCreatingCol(false);
                }}
                className="w-full rounded-md border px-2 py-1 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--omni-bg)',
                  borderColor: 'var(--omni-border)',
                }}
              />
            </form>
          )}

          <div className="space-y-0.5">
            {collections.map((col) => {
              const active =
                filter.kind === 'collection' &&
                filter.collectionId === col.id;

              if (renamingId === col.id) {
                return (
                  <form
                    key={col.id}
                    onSubmit={(e) => handleRenameSubmit(e, col.id)}
                    className="px-1 py-0.5"
                  >
                    <input
                      type="text"
                      autoFocus
                      value={renameText}
                      onChange={(e) => setRenameText(e.target.value)}
                      onBlur={() => setRenamingId(null)}
                      className="w-full rounded-md border px-2 py-1 text-xs outline-none"
                      style={{
                        backgroundColor: 'var(--omni-bg)',
                        borderColor: 'var(--omni-border)',
                      }}
                    />
                  </form>
                );
              }

              return (
                <div
                  key={col.id}
                  className="group flex items-center rounded-lg pr-1"
                  style={
                    active
                      ? { backgroundColor: 'var(--omni-accent-soft)', color: 'var(--omni-accent-fg)' }
                      : undefined
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      onSelectFilter({
                        kind: 'collection',
                        collectionId: col.id,
                      })
                    }
                    className="flex-1 flex items-center justify-between px-2.5 py-1.5 text-sm truncate cursor-pointer"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Folder className="h-3.5 w-3.5 shrink-0 opacity-75" />
                      <span className="truncate">{col.name}</span>
                    </span>
                    <span className="text-xs opacity-60 ml-2">
                      {counts.byCollection[col.id] ?? 0}
                    </span>
                  </button>
                  <div className="hidden group-hover:flex items-center gap-0.5">
                    <button
                      type="button"
                      aria-label={`Rename ${col.name}`}
                      onClick={() => {
                        setRenamingId(col.id);
                        setRenameText(col.name);
                      }}
                      className="p-1 rounded hover:opacity-70 cursor-pointer"
                    >
                      <Pencil className="h-3 w-3" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${col.name}`}
                      onClick={() => void onDeleteCollection(col.id)}
                      className="p-1 rounded text-red-500 hover:opacity-70 cursor-pointer"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                </div>
              );
            })}
            {collections.length === 0 && !creatingCol && (
              <p
                className="px-2.5 py-1 text-xs"
                style={{ color: 'var(--omni-text-muted)' }}
              >
                No collections yet
              </p>
            )}
          </div>
        </div>

        <div>
          <div className="px-2 mb-1.5">
            <span
              className="text-[11px] font-semibold uppercase tracking-wider"
              style={{ color: 'var(--omni-text-muted)' }}
            >
              Tags
            </span>
          </div>
          <div className="space-y-0.5">
            {tags.map((tag) => {
              const active = filter.kind === 'tag' && filter.slug === tag.slug;
              return (
                <div
                  key={tag.slug}
                  className="group flex items-center rounded-lg pr-1"
                  style={
                    active
                      ? { backgroundColor: 'var(--omni-accent-soft)', color: 'var(--omni-accent-fg)' }
                      : undefined
                  }
                >
                  <button
                    type="button"
                    onClick={() =>
                      onSelectFilter({ kind: 'tag', slug: tag.slug })
                    }
                    className="flex-1 flex items-center justify-between px-2.5 py-1.5 text-sm truncate cursor-pointer"
                  >
                    <span className="flex items-center gap-2 truncate">
                      <Hash className="h-3.5 w-3.5 shrink-0 opacity-70" />
                      <span className="truncate">{tag.label}</span>
                    </span>
                    <span className="text-xs opacity-60 ml-2">
                      {counts.byTag[tag.slug] ?? 0}
                    </span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Delete tag ${tag.label}`}
                    onClick={() => void onDeleteTag(tag.slug)}
                    className="hidden group-hover:block p-1 rounded text-red-500 hover:opacity-70 cursor-pointer"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                </div>
              );
            })}
            {tags.length === 0 && (
              <p
                className="px-2.5 py-1 text-xs"
                style={{ color: 'var(--omni-text-muted)' }}
              >
                No tags yet
              </p>
            )}
          </div>
        </div>
      </nav>

      <div
        className="p-3 border-t text-xs space-y-2"
        style={{ borderColor: 'var(--omni-border)' }}
      >
        <div
          className="flex items-center justify-between"
          style={{ color: 'var(--omni-text-muted)' }}
        >
          <span>Offline PDFs</span>
          <span className="font-mono">{formatBytes(pdfCacheBytes)} / 250 MB</span>
        </div>
        <div className="flex items-center justify-between gap-2">
          <span className="truncate font-medium" title={userEmail}>
            {userEmail}
          </span>
          <button
            type="button"
            onClick={() => void onSignOut()}
            className="inline-flex items-center gap-1 rounded-md px-2 py-1 hover:opacity-75 cursor-pointer shrink-0"
            style={{
              backgroundColor: 'var(--omni-surface-muted)',
              color: 'var(--omni-text-muted)',
            }}
            title="Sign out"
          >
            <LogOut className="h-3.5 w-3.5" />
            Sign out
          </button>
        </div>
      </div>
    </aside>
  );
}
