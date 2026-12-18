import type { Collection, Item, ItemStatus } from '@omni/shared';
import {
  AlertTriangle,
  Archive,
  BookOpen,
  Clock,
  FileText,
  Globe,
  Loader2,
  MoreHorizontal,
  Pin,
  Search,
  X,
} from 'lucide-react';
import { extractDomain, formatRelativeDate } from '../lib/format';

export function LibraryList({
  title,
  items,
  selectedItemId,
  pinnedPdfIds,
  collectionsById,
  searchQuery,
  onSearchChange,
  onSelectItem,
  onQuickStatusChange,
  onOpenMetaSheet,
}: {
  title: string;
  items: Item[];
  selectedItemId: string | null;
  pinnedPdfIds: Set<string>;
  collectionsById: Map<string, Collection>;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  onSelectItem: (item: Item) => void;
  onQuickStatusChange: (itemId: string, status: ItemStatus) => Promise<void>;
  onOpenMetaSheet: (item: Item) => void;
}) {
  return (
    <section
      className="flex flex-col h-full border-r w-full md:w-[360px] lg:w-[400px] shrink-0"
      style={{
        backgroundColor: 'var(--omni-bg)',
        borderColor: 'var(--omni-border)',
      }}
    >
      <div
        className="px-4 pt-4 pb-3 border-b space-y-3"
        style={{
          backgroundColor: 'var(--omni-surface)',
          borderColor: 'var(--omni-border)',
        }}
      >
        <div className="flex items-baseline justify-between">
          <h2 className="omni-font-display text-xl font-semibold tracking-tight">
            {title}
          </h2>
          <span
            className="text-xs font-mono"
            style={{ color: 'var(--omni-text-muted)' }}
          >
            {items.length} {items.length === 1 ? 'item' : 'items'}
          </span>
        </div>

        <div className="relative">
          <Search
            className="h-4 w-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: 'var(--omni-text-muted)' }}
          />
          <input
            type="search"
            aria-label="Search library"
            placeholder="Search titles, authors, sites, tags…"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            className="omni-input w-full rounded-lg pl-9 pr-8 py-1.5 text-sm outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => onSearchChange('')}
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-0.5 rounded opacity-60 hover:opacity-100 cursor-pointer"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>
      </div>

      <div className="flex-1 overflow-y-auto divide-y pb-28 md:pb-4" style={{ borderColor: 'var(--omni-border)' }}>
        {items.length === 0 ? (
          <div className="px-6 py-16 text-center space-y-2">
            <BookOpen
              className="h-8 w-8 mx-auto opacity-30"
              style={{ color: 'var(--omni-text-muted)' }}
            />
            <p className="text-sm font-medium">
              {searchQuery ? 'No matching items' : 'Nothing here yet'}
            </p>
            <p className="text-xs" style={{ color: 'var(--omni-text-muted)' }}>
              {searchQuery
                ? 'Try a different keyword or clear the search filter.'
                : 'Save a URL or upload a PDF to start building your offline library.'}
            </p>
          </div>
        ) : (
          items.map((item) => {
            const active = item.id === selectedItemId;
            const domain = item.siteName ?? extractDomain(item.sourceUrl);
            const collection = item.collectionId
              ? collectionsById.get(item.collectionId)
              : undefined;
            const progressPct = Math.round(item.progress?.percent ?? 0);
            const isPinned = pinnedPdfIds.has(item.id);

            return (
              <article
                key={item.id}
                onClick={() => onSelectItem(item)}
                className="px-4 py-3.5 transition cursor-pointer relative group"
                style={{
                  backgroundColor: active
                    ? 'var(--omni-surface-muted)'
                    : 'transparent',
                  borderColor: 'var(--omni-border)',
                  boxShadow: active
                    ? 'inset 3px 0 0 var(--omni-tan)'
                    : undefined,
                }}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-1.5 text-[11px] font-medium" style={{ color: 'var(--omni-text-muted)' }}>
                    {item.type === 'PDF' ? (
                      <span
                        className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 font-semibold"
                        style={{
                          backgroundColor: 'var(--omni-pdf-bg)',
                          color: 'var(--omni-pdf-fg)',
                        }}
                      >
                        <FileText className="h-3 w-3" />
                        PDF
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <Globe className="h-3 w-3 opacity-70" />
                        {domain ?? 'Article'}
                      </span>
                    )}

                    {item.extractionStatus === 'PENDING' ||
                    item.extractionStatus === 'EXTRACTING' ? (
                      <span
                        className="inline-flex items-center gap-1"
                        style={{ color: 'var(--omni-accent-fg)' }}
                      >
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Extracting
                      </span>
                    ) : item.extractionStatus === 'FALLBACK' ||
                      item.extractionStatus === 'FAILED' ? (
                      <span
                        className="inline-flex items-center gap-1"
                        style={{ color: 'var(--omni-warn-fg)' }}
                      >
                        <AlertTriangle className="h-3 w-3" />
                        Fallback
                      </span>
                    ) : null}

                    {isPinned && (
                      <span
                        className="inline-flex items-center gap-0.5"
                        style={{ color: 'var(--omni-ok-fg)' }}
                        title="Pinned offline"
                      >
                        <Pin className="h-3 w-3" />
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-1 opacity-100 md:opacity-0 md:group-hover:opacity-100 transition">
                    <button
                      type="button"
                      aria-label={
                        item.status === 'ARCHIVED'
                          ? 'Move to Inbox'
                          : 'Archive item'
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        void onQuickStatusChange(
                          item.id,
                          item.status === 'ARCHIVED' ? 'INBOX' : 'ARCHIVED',
                        );
                      }}
                      className="p-1 rounded hover:opacity-75 cursor-pointer"
                      style={{ color: 'var(--omni-text-muted)' }}
                      title={
                        item.status === 'ARCHIVED' ? 'Move to Inbox' : 'Archive'
                      }
                    >
                      <Archive className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      aria-label={`Organize ${item.title}`}
                      onClick={(e) => {
                        e.stopPropagation();
                        onOpenMetaSheet(item);
                      }}
                      className="p-1 rounded hover:opacity-75 cursor-pointer"
                      style={{ color: 'var(--omni-text-muted)' }}
                      title="Edit details, collection, tags"
                    >
                      <MoreHorizontal className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <h3 className="mt-1 text-[15px] font-semibold leading-snug line-clamp-2">
                  {item.title}
                </h3>

                {item.excerpt && (
                  <p
                    className="mt-1 text-xs leading-relaxed line-clamp-2"
                    style={{ color: 'var(--omni-text-muted)' }}
                  >
                    {item.excerpt}
                  </p>
                )}

                <div
                  className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px]"
                  style={{ color: 'var(--omni-text-muted)' }}
                >
                  {item.author && <span>{item.author}</span>}
                  {item.estimatedReadMinutes ? (
                    <span className="inline-flex items-center gap-1">
                      <Clock className="h-3 w-3" />
                      {item.estimatedReadMinutes} min
                    </span>
                  ) : item.pageCount ? (
                    <span>{item.pageCount} pages</span>
                  ) : null}
                  <span>{formatRelativeDate(item.createdAt)}</span>
                  {collection && (
                    <span
                      className="rounded px-1.5 py-0.5 border"
                      style={{ borderColor: 'var(--omni-border)' }}
                    >
                      {collection.name}
                    </span>
                  )}
                  {item.tags.slice(0, 3).map((slug) => (
                    <span
                      key={slug}
                      className="rounded-full px-2 py-0.5"
                      style={{ backgroundColor: 'var(--omni-surface-muted)' }}
                    >
                      #{slug}
                    </span>
                  ))}
                </div>

                {progressPct > 0 && (
                  <div className="mt-2.5 flex items-center gap-2">
                    <div
                      className="flex-1 h-1 rounded-full overflow-hidden"
                      style={{ backgroundColor: 'var(--omni-border)' }}
                    >
                      <div
                        className="h-full rounded-full"
                        style={{
                          width: `${Math.min(100, progressPct)}%`,
                          backgroundColor: 'var(--omni-tan)',
                        }}
                      />
                    </div>
                    <span
                      className="text-[10px] font-mono"
                      style={{ color: 'var(--omni-text-muted)' }}
                    >
                      {progressPct}%
                    </span>
                  </div>
                )}
              </article>
            );
          })
        )}
      </div>
    </section>
  );
}
