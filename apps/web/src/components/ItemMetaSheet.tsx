import {
  type Collection,
  ITEM_STATUSES,
  type Item,
  type ItemStatus,
  type Tag,
  normalizeTagSlug,
} from '@omni/shared';
import { Hash, Plus, Trash2, X } from 'lucide-react';
import { type FormEvent, useEffect, useState } from 'react';

export function ItemMetaSheet({
  item,
  collections,
  allTags,
  onClose,
  onSave,
  onDelete,
}: {
  item: Item | null;
  collections: Collection[];
  allTags: Tag[];
  onClose: () => void;
  onSave: (
    itemId: string,
    patch: {
      title?: string;
      status?: ItemStatus;
      collectionId?: string | null;
      tags?: string[];
    },
  ) => Promise<void>;
  onDelete: (itemId: string) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [status, setStatus] = useState<ItemStatus>('INBOX');
  const [collectionId, setCollectionId] = useState<string>('');
  const [tags, setTags] = useState<string[]>([]);
  const [newTagInput, setNewTagInput] = useState('');

  useEffect(() => {
    if (!item) return;
    setTitle(item.title);
    setStatus(item.status);
    setCollectionId(item.collectionId ?? '');
    setTags(item.tags);
    setNewTagInput('');
  }, [item]);

  if (!item) return null;

  function addTagFromInput() {
    const raw = newTagInput.trim();
    if (!raw) return;
    try {
      const slug = normalizeTagSlug(raw);
      if (!tags.includes(slug)) {
        setTags([...tags, slug]);
      }
      setNewTagInput('');
    } catch {
      // Ignore invalid tag strings.
    }
  }

  function toggleTag(slug: string) {
    setTags((prev) =>
      prev.includes(slug) ? prev.filter((t) => t !== slug) : [...prev, slug],
    );
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!item) return;
    await onSave(item.id, {
      title: title.trim() || item.title,
      status,
      collectionId: collectionId || null,
      tags,
    });
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Organize item"
        className="omni-glass-sheet omni-sheet-in w-full sm:max-w-md rounded-t-[26px] sm:rounded-2xl border px-5 pt-2.5 sm:pt-5 shadow-xl overflow-y-auto"
        style={{
          maxHeight: 'calc(100dvh - env(safe-area-inset-top, 0px) - 1.5rem)',
          paddingBottom:
            'max(1.25rem, calc(env(safe-area-inset-bottom, 0px) + 0.5rem))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="sm:hidden flex justify-center pb-2.5">
          <div className="omni-grabber" />
        </div>
        <div className="flex items-center justify-between mb-4">
          <h3 className="omni-font-display text-lg font-semibold">
            Organize Item
          </h3>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="p-1.5 rounded-lg cursor-pointer"
            style={{ backgroundColor: 'var(--omni-surface-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label
              htmlFor="meta-title"
              className="block text-xs font-medium mb-1"
            >
              Title
            </label>
            <input
              id="meta-title"
              type="text"
              required
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
              style={{
                backgroundColor: 'var(--omni-bg)',
                borderColor: 'var(--omni-border)',
              }}
            />
          </div>

          <div>
            <div className="text-xs font-medium mb-1.5">Reading Status</div>
            <div className="grid grid-cols-3 gap-2">
              {ITEM_STATUSES.map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatus(st)}
                  className="rounded-lg border py-1.5 text-xs font-medium capitalize cursor-pointer"
                  style={
                    status === st
                      ? {
                          backgroundColor: 'var(--omni-accent-soft)',
                          color: 'var(--omni-accent-fg)',
                          borderColor: 'var(--omni-accent-fg)',
                        }
                      : { borderColor: 'var(--omni-border)' }
                  }
                >
                  {st.toLowerCase()}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label
              htmlFor="meta-collection"
              className="block text-xs font-medium mb-1"
            >
              Collection
            </label>
            <select
              id="meta-collection"
              value={collectionId}
              onChange={(e) => setCollectionId(e.target.value)}
              className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
              style={{
                backgroundColor: 'var(--omni-bg)',
                borderColor: 'var(--omni-border)',
              }}
            >
              <option value="">No collection</option>
              {collections.map((col) => (
                <option key={col.id} value={col.id}>
                  {col.name}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2">
            <div className="text-xs font-medium">Tags</div>
            <div className="flex gap-2">
              <input
                type="text"
                placeholder="Add new tag…"
                value={newTagInput}
                onChange={(e) => setNewTagInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    addTagFromInput();
                  }
                }}
                className="flex-1 rounded-lg border px-3 py-1.5 text-xs outline-none"
                style={{
                  backgroundColor: 'var(--omni-bg)',
                  borderColor: 'var(--omni-border)',
                }}
              />
              <button
                type="button"
                onClick={addTagFromInput}
                className="inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium cursor-pointer"
                style={{ borderColor: 'var(--omni-border)' }}
              >
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {Array.from(
                new Set([...tags, ...allTags.map((t) => t.slug)]),
              ).map((slug) => {
                const selected = tags.includes(slug);
                return (
                  <button
                    key={slug}
                    type="button"
                    onClick={() => toggleTag(slug)}
                    className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs cursor-pointer"
                    style={
                      selected
                        ? {
                            backgroundColor: 'var(--omni-accent-soft)',
                            color: 'var(--omni-accent-fg)',
                            borderColor: 'var(--omni-accent-fg)',
                          }
                        : {
                            borderColor: 'var(--omni-border)',
                            color: 'var(--omni-text-muted)',
                          }
                    }
                  >
                    <Hash className="h-3 w-3" />
                    {slug}
                  </button>
                );
              })}
            </div>
          </div>

          <div
            className="pt-3 border-t flex items-center justify-between"
            style={{ borderColor: 'var(--omni-border)' }}
          >
            <button
              type="button"
              onClick={async () => {
                await onDelete(item.id);
                onClose();
              }}
              className="inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-medium cursor-pointer transition hover:opacity-80"
              style={{
                color: 'var(--omni-danger-fg)',
                backgroundColor: 'var(--omni-danger-bg)',
              }}
            >
              <Trash2 className="h-3.5 w-3.5" />
              Delete
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="omni-btn-secondary rounded-lg px-3.5 py-2 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="omni-btn-primary rounded-lg px-4 py-2 text-xs font-semibold cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
