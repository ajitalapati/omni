import { type Collection, createUrlItemRequestSchema } from '@omni/shared';
import { Link2, Plus, X } from 'lucide-react';
import { type FormEvent, useState } from 'react';

export function AddUrlModal({
  open,
  collections,
  defaultCollectionId,
  onClose,
  onSubmit,
}: {
  open: boolean;
  collections: Collection[];
  defaultCollectionId?: string | null;
  onClose: () => void;
  onSubmit: (payload: {
    url: string;
    title?: string;
    collectionId?: string | null;
    tags?: string[];
  }) => Promise<void>;
}) {
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [collectionId, setCollectionId] = useState<string>(
    defaultCollectionId ?? '',
  );
  const [tagsInput, setTagsInput] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!open) return null;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const parsedTags = tagsInput
      .split(',')
      .map((t) => t.trim())
      .filter(Boolean);

    const candidate = {
      url: url.trim(),
      title: title.trim() || undefined,
      collectionId: collectionId || null,
      tags: parsedTags.length > 0 ? parsedTags : undefined,
    };

    const validation = createUrlItemRequestSchema.safeParse(candidate);
    if (!validation.success) {
      setError(
        validation.error.issues[0]?.message ?? 'Enter a valid http(s) URL.',
      );
      return;
    }

    setSaving(true);
    try {
      await onSubmit(validation.data);
      setUrl('');
      setTitle('');
      setTagsInput('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to save URL.');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Save URL"
        className="omni-glass-sheet omni-sheet-in w-full sm:max-w-lg rounded-t-[26px] sm:rounded-2xl border px-5 pt-2.5 sm:pt-5 shadow-xl overflow-y-auto"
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
          <div className="flex items-center gap-2">
            <Link2 className="h-4 w-4" style={{ color: 'var(--omni-tan)' }} />
            <h3 className="omni-font-display text-lg font-semibold">Save URL</h3>
          </div>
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

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label
              htmlFor="add-url-input"
              className="block text-xs font-medium mb-1"
            >
              URL
            </label>
            <input
              id="add-url-input"
              type="url"
              required
              autoFocus
              placeholder="https://example.com/article"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              className="omni-input w-full rounded-lg px-3 py-2 text-sm outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="add-url-title"
              className="block text-xs font-medium mb-1"
            >
              Title <span className="opacity-60">(optional)</span>
            </label>
            <input
              id="add-url-title"
              type="text"
              placeholder="Auto-detected during extraction"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
              style={{
                backgroundColor: 'var(--omni-bg)',
                borderColor: 'var(--omni-border)',
              }}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="add-url-collection"
                className="block text-xs font-medium mb-1"
              >
                Collection
              </label>
              <select
                id="add-url-collection"
                value={collectionId}
                onChange={(e) => setCollectionId(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--omni-bg)',
                  borderColor: 'var(--omni-border)',
                }}
              >
                <option value="">None (Inbox)</option>
                {collections.map((col) => (
                  <option key={col.id} value={col.id}>
                    {col.name}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="add-url-tags"
                className="block text-xs font-medium mb-1"
              >
                Tags <span className="opacity-60">(comma-separated)</span>
              </label>
              <input
                id="add-url-tags"
                type="text"
                placeholder="systems, reading"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--omni-bg)',
                  borderColor: 'var(--omni-border)',
                }}
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="rounded-lg border px-3 py-2 text-xs"
              style={{
                backgroundColor: 'var(--omni-danger-bg)',
                borderColor: 'var(--omni-danger-border)',
                color: 'var(--omni-danger-fg)',
              }}
            >
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="omni-btn-secondary rounded-lg px-4 py-2 text-sm cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="omni-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              <Plus className="h-4 w-4" />
              {saving ? 'Saving…' : 'Save to Inbox'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
