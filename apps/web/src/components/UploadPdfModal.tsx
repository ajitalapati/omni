import {
  type Collection,
  type Item,
  PDF_CONTENT_TYPE,
} from '@omni/shared';
import { CheckCircle2, FileText, FileUp, Pin, X } from 'lucide-react';
import { type DragEvent, type FormEvent, useRef, useState } from 'react';
import type { OmniApiClient } from '../api/client';
import { omniDb } from '../db/omni-db';
import { storePdfBlob } from '../db/pdf-cache';
import { formatBytes } from '../lib/format';
import { validatePdfBlob } from '../lib/pdf-utils';

export function UploadPdfModal({
  open,
  online,
  api,
  collections,
  defaultCollectionId,
  initialFile,
  onClose,
  onUploaded,
}: {
  open: boolean;
  online: boolean;
  api: OmniApiClient;
  collections: Collection[];
  defaultCollectionId?: string | null;
  initialFile?: File | null;
  onClose: () => void;
  onUploaded: (item: Item) => void;
}) {
  const [file, setFile] = useState<File | null>(initialFile ?? null);
  const [title, setTitle] = useState(
    initialFile ? initialFile.name.replace(/\.pdf$/i, '') : '',
  );
  const [collectionId, setCollectionId] = useState<string>(
    defaultCollectionId ?? '',
  );
  const [tagsInput, setTagsInput] = useState('');
  const [pinOffline, setPinOffline] = useState(true);
  const [dragging, setDragging] = useState(false);
  const [stage, setStage] = useState<
    'idle' | 'validating' | 'uploading' | 'confirming' | 'done'
  >('idle');
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  if (!open) return null;

  async function selectFile(candidate: File | null) {
    setError(null);
    if (!candidate) return;
    setStage('validating');
    const result = await validatePdfBlob(candidate);
    setStage('idle');
    if (!result.valid) {
      setError(result.error ?? 'Invalid PDF file.');
      setFile(null);
      return;
    }
    setFile(candidate);
    if (!title) {
      setTitle(candidate.name.replace(/\.pdf$/i, ''));
    }
  }

  function handleDrop(e: DragEvent<HTMLDivElement>) {
    e.preventDefault();
    setDragging(false);
    const dropped = e.dataTransfer.files?.[0] ?? null;
    void selectFile(dropped);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!file) {
      setError('Choose a valid PDF file first.');
      return;
    }
    if (!online) {
      setError('Connect to the internet to upload PDFs to cloud storage.');
      return;
    }

    setError(null);
    setProgress(0);
    setStage('uploading');

    try {
      const check = await validatePdfBlob(file);
      if (!check.valid) {
        throw new Error(check.error ?? 'Invalid PDF file.');
      }

      const tags = tagsInput
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);

      const initRes = await api.initPdfUpload({
        fileName: file.name,
        title: title.trim() || file.name.replace(/\.pdf$/i, ''),
        fileSizeBytes: file.size,
        contentType: PDF_CONTENT_TYPE,
        collectionId: collectionId || null,
        tags: tags.length > 0 ? tags : undefined,
      });

      await api.uploadToPresignedUrl(
        initRes.uploadUrl,
        file,
        initRes.requiredHeaders,
        (pct) => setProgress(pct),
      );

      setStage('confirming');
      const confirmRes = await api.confirmPdfUpload(initRes.item.id);

      await omniDb.items.put(confirmRes.item);
      await storePdfBlob(omniDb, confirmRes.item.id, file, {
        pinned: pinOffline,
      });

      setStage('done');
      onUploaded(confirmRes.item);
      setFile(null);
      setTitle('');
      setTagsInput('');
      setProgress(0);
      setStage('idle');
      onClose();
    } catch (err) {
      setStage('idle');
      setError(err instanceof Error ? err.message : 'PDF upload failed.');
    }
  }

  const busy =
    stage === 'validating' || stage === 'uploading' || stage === 'confirming';

  return (
    <div
      className="fixed inset-0 z-50 bg-black/35 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={() => !busy && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Upload PDF"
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
            <FileUp className="h-4 w-4" style={{ color: 'var(--omni-tan)' }} />
            <h3 className="omni-font-display text-lg font-semibold">Upload PDF</h3>
          </div>
          <button
            type="button"
            aria-label="Close"
            disabled={busy}
            onClick={onClose}
            className="p-1.5 rounded-lg cursor-pointer"
            style={{ backgroundColor: 'var(--omni-surface-muted)' }}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={handleDrop}
            onClick={() => fileInputRef.current?.click()}
            className="rounded-xl border-2 border-dashed p-6 text-center transition cursor-pointer"
            style={{
              borderColor: dragging ? 'var(--omni-tan)' : 'var(--omni-border)',
              backgroundColor: dragging
                ? 'var(--omni-accent-soft)'
                : 'var(--omni-surface-muted)',
            }}
          >
            <input
              ref={fileInputRef}
              type="file"
              accept="application/pdf,.pdf"
              className="hidden"
              onChange={(e) => void selectFile(e.target.files?.[0] ?? null)}
            />
            {file ? (
              <div className="flex items-center justify-center gap-3 text-left">
                <FileText
                  className="h-7 w-7 shrink-0"
                  style={{ color: 'var(--omni-pdf-fg)' }}
                />
                <div className="min-w-0">
                  <div className="text-sm font-medium truncate">
                    {file.name}
                  </div>
                  <div
                    className="text-xs"
                    style={{ color: 'var(--omni-text-muted)' }}
                  >
                    {formatBytes(file.size)} • Verified %PDF- header
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-1">
                <FileUp className="h-7 w-7 mx-auto opacity-60" />
                <p className="text-sm font-medium">
                  Drop a PDF here or click to browse
                </p>
                <p
                  className="text-xs"
                  style={{ color: 'var(--omni-text-muted)' }}
                >
                  Up to 100 MB • Direct presigned S3 upload
                </p>
              </div>
            )}
          </div>

          <div>
            <label
              htmlFor="pdf-title"
              className="block text-xs font-medium mb-1"
            >
              Title
            </label>
            <input
              id="pdf-title"
              type="text"
              placeholder="Document title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              disabled={busy}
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
                htmlFor="pdf-collection"
                className="block text-xs font-medium mb-1"
              >
                Collection
              </label>
              <select
                id="pdf-collection"
                value={collectionId}
                onChange={(e) => setCollectionId(e.target.value)}
                disabled={busy}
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
                htmlFor="pdf-tags"
                className="block text-xs font-medium mb-1"
              >
                Tags
              </label>
              <input
                id="pdf-tags"
                type="text"
                placeholder="papers, reference"
                value={tagsInput}
                onChange={(e) => setTagsInput(e.target.value)}
                disabled={busy}
                className="w-full rounded-lg border px-3 py-2 text-sm outline-none"
                style={{
                  backgroundColor: 'var(--omni-bg)',
                  borderColor: 'var(--omni-border)',
                }}
              />
            </div>
          </div>

          <label className="flex items-center gap-2 text-xs cursor-pointer">
            <input
              type="checkbox"
              checked={pinOffline}
              onChange={(e) => setPinOffline(e.target.checked)}
              disabled={busy}
            />
            <Pin className="h-3.5 w-3.5" style={{ color: 'var(--omni-ok-fg)' }} />
            Pin offline immediately (exempt from 250 MB LRU eviction)
          </label>

          {busy && (
            <div className="space-y-1.5">
              <div className="flex justify-between text-xs">
                <span>
                  {stage === 'uploading'
                    ? 'Uploading directly to S3…'
                    : stage === 'confirming'
                      ? 'Verifying %PDF- magic header…'
                      : 'Checking file…'}
                </span>
                <span className="font-mono">{progress}%</span>
              </div>
              <div
                className="h-1.5 w-full rounded-full overflow-hidden"
                style={{ backgroundColor: 'var(--omni-border)' }}
              >
                <div
                  className="h-full transition-all"
                  style={{
                    width: `${progress}%`,
                    backgroundColor: 'var(--omni-tan)',
                  }}
                />
              </div>
            </div>
          )}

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

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              disabled={busy}
              onClick={onClose}
              className="omni-btn-secondary rounded-lg px-4 py-2 text-sm cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={!file || busy}
              className="omni-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-50 cursor-pointer"
            >
              {stage === 'done' ? (
                <CheckCircle2 className="h-4 w-4" />
              ) : (
                <FileUp className="h-4 w-4" />
              )}
              {busy ? 'Uploading…' : 'Upload PDF'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
