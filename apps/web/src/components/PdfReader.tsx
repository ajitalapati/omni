import type {
  Item,
  ItemStatus,
  ReaderPrefs,
  ReadingProgress,
} from '@omni/shared';
import {
  Archive,
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Contrast,
  Download,
  Loader2,
  Maximize2,
  MoreHorizontal,
  Pin,
  PinOff,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { OmniApiClient } from '../api/client';
import { omniDb } from '../db/omni-db';
import { setPdfPinned, storePdfBlob, touchPdfBlob } from '../db/pdf-cache';
import { getDeviceId } from '../lib/device';

// Always use the locally bundled & Workbox-precached worker — never a remote CDN.
pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export function PdfReader({
  item,
  api,
  online,
  prefs,
  onUpdatePrefs,
  onSaveProgress,
  onChangeStatus,
  onOpenMeta,
  onBack,
}: {
  item: Item;
  api: OmniApiClient;
  online: boolean;
  prefs: ReaderPrefs;
  onUpdatePrefs: (patch: Partial<ReaderPrefs>) => void;
  onSaveProgress: (itemId: string, progress: ReadingProgress) => Promise<void>;
  onChangeStatus: (itemId: string, status: ItemStatus) => Promise<void>;
  onOpenMeta: (item: Item) => void;
  onBack: () => void;
}) {
  const [pdfDoc, setPdfDoc] = useState<pdfjsLib.PDFDocumentProxy | null>(null);
  const [pdfBlob, setPdfBlob] = useState<Blob | null>(null);
  const [pinned, setPinned] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(item.progress?.page ?? 1);
  const [totalPages, setTotalPages] = useState(
    item.pageCount ?? item.progress?.totalPages ?? 1,
  );
  const [zoomMode, setZoomMode] = useState<'fit-width' | 'manual'>('fit-width');
  const [scale, setScale] = useState(1.2);
  const [pageInput, setPageInput] = useState(String(item.progress?.page ?? 1));

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const latestProgressRef = useRef<ReadingProgress | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const restoredScrollRef = useRef(false);
  const progressRef = useRef(item.progress);
  progressRef.current = item.progress;

  // Restore page only when opening a different PDF. Progress flushes update
  // item.progress.page / pageScrollOffset during reading and must not reset
  // the current page or re-apply the saved scroll offset.
  useEffect(() => {
    const startPage = Math.max(1, progressRef.current?.page ?? 1);
    setCurrentPage(startPage);
    setPageInput(String(startPage));
    restoredScrollRef.current = false;
  }, [item.id]);

  // Load PDF binary from Dexie pdfBlobs first; fetch from presigned S3 GET if missing.
  useEffect(() => {
    let cancelled = false;
    let activeDoc: pdfjsLib.PDFDocumentProxy | null = null;

    async function loadPdf() {
      setLoading(true);
      setError(null);
      setPdfDoc(null);

      try {
        let record = await touchPdfBlob(omniDb, item.id);
        if (!record) {
          if (!online) {
            throw new Error(
              'This PDF is not cached offline yet. Connect to download or pin it.',
            );
          }
          const meta = await api.getItemContentUrl(item.id);
          const fetchedBlob = await api.fetchPdfBlob(meta.url);
          if (cancelled) return;
          record = await storePdfBlob(omniDb, item.id, fetchedBlob);
        }

        if (cancelled) return;
        setPdfBlob(record.blob);
        setPinned(record.pinned);

        const bytes = new Uint8Array(await record.blob.arrayBuffer());
        const loadingTask = pdfjsLib.getDocument({ data: bytes });
        activeDoc = await loadingTask.promise;
        if (cancelled) {
          void activeDoc.destroy();
          return;
        }

        setPdfDoc(activeDoc);
        setTotalPages(activeDoc.numPages);
        setCurrentPage((prev) => Math.min(Math.max(1, prev), activeDoc!.numPages));
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        setError(err instanceof Error ? err.message : 'Unable to open PDF.');
        setLoading(false);
      }
    }

    void loadPdf();
    return () => {
      cancelled = true;
      if (activeDoc) {
        void activeDoc.destroy();
      }
    };
  }, [api, item.id, online]);

  // Render active page onto HiDPI canvas whenever page, scale, or fit-width changes.
  useEffect(() => {
    if (!pdfDoc || !canvasRef.current || !containerRef.current) return;
    let cancelled = false;
    let renderTask: pdfjsLib.RenderTask | null = null;

    async function renderPage() {
      if (!pdfDoc || !canvasRef.current || !containerRef.current) return;
      const page = await pdfDoc.getPage(currentPage);
      if (cancelled) return;

      const baseViewport = page.getViewport({ scale: 1 });
      const availableWidth = Math.max(
        280,
        containerRef.current.clientWidth - 32,
      );
      const effectiveScale =
        zoomMode === 'fit-width'
          ? Math.min(2.2, availableWidth / baseViewport.width)
          : scale;

      const viewport = page.getViewport({ scale: effectiveScale });
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      const canvas = canvasRef.current;
      const context = canvas.getContext('2d');
      if (!context) return;

      canvas.width = Math.floor(viewport.width * dpr);
      canvas.height = Math.floor(viewport.height * dpr);
      canvas.style.width = `${Math.floor(viewport.width)}px`;
      canvas.style.height = `${Math.floor(viewport.height)}px`;

      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderTask = page.render({ canvasContext: context, viewport });
      try {
        await renderTask.promise;
      } catch {
        // Ignore cancellation errors when switching pages quickly.
      }

      const savedOffset = progressRef.current?.pageScrollOffset;
      if (
        !cancelled &&
        !restoredScrollRef.current &&
        containerRef.current &&
        typeof savedOffset === 'number' &&
        savedOffset > 0
      ) {
        restoredScrollRef.current = true;
        const maxScroll = Math.max(
          0,
          containerRef.current.scrollHeight - containerRef.current.clientHeight,
        );
        containerRef.current.scrollTop = Math.round(maxScroll * savedOffset);
      }
    }

    void renderPage();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [currentPage, item.id, pdfDoc, scale, zoomMode]);

  const flushProgress = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const pending = latestProgressRef.current;
    if (!pending) return;
    latestProgressRef.current = null;
    void onSaveProgress(item.id, pending);
  }, [item.id, onSaveProgress]);

  const scheduleProgress = useCallback(
    (page: number, pageScrollOffset: number) => {
      const safeTotal = Math.max(1, totalPages);
      const percent = Math.min(
        100,
        Math.max(
          0,
          Math.round(((page - 1 + pageScrollOffset) / safeTotal) * 100),
        ),
      );
      latestProgressRef.current = {
        percent,
        page,
        totalPages: safeTotal,
        pageScrollOffset: Number(pageScrollOffset.toFixed(4)),
        updatedAt: new Date().toISOString(),
        deviceId: getDeviceId(),
      };
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
      }
      flushTimerRef.current = window.setTimeout(flushProgress, 3000);
    },
    [flushProgress, totalPages],
  );

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushProgress();
    };
    window.addEventListener('pagehide', flushProgress);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flushProgress);
      document.removeEventListener('visibilitychange', onHide);
      flushProgress();
    };
  }, [flushProgress]);

  function goToPage(nextPage: number) {
    const clamped = Math.min(Math.max(1, nextPage), totalPages);
    setCurrentPage(clamped);
    setPageInput(String(clamped));
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    scheduleProgress(clamped, 0);
  }

  function handleScroll() {
    const el = containerRef.current;
    if (!el) return;
    const maxScroll = Math.max(1, el.scrollHeight - el.clientHeight);
    const offset = Math.min(1, Math.max(0, el.scrollTop / maxScroll));
    scheduleProgress(currentPage, offset);
  }

  async function handleTogglePin() {
    const nextPinned = !pinned;
    const updated = await setPdfPinned(omniDb, item.id, nextPinned);
    if (updated) {
      setPinned(updated.pinned);
    }
  }

  function handleDownload() {
    if (!pdfBlob) return;
    const url = URL.createObjectURL(pdfBlob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `${item.title.replace(/[^a-z0-9-_ ]+/gi, '').trim() || 'document'}.pdf`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  }

  return (
    <div
      className="flex flex-col h-full flex-1 min-w-0"
      style={{ backgroundColor: 'var(--omni-bg)' }}
    >
      <header className="omni-glass-bar omni-safe-top border-b shrink-0 z-20">
        <div className="min-h-12 px-3 py-1.5 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={onBack}
              aria-label="Back to library"
              className="omni-pressable md:hidden p-1.5 rounded-full cursor-pointer"
              style={{ backgroundColor: 'var(--omni-surface-muted)' }}
            >
              <ArrowLeft className="h-4 w-4" />
            </button>
            <span className="text-xs font-semibold truncate max-w-[180px] sm:max-w-[260px]">
              {item.title}
            </span>
          </div>

        <div className="flex items-center gap-1 text-xs">
          <button
            type="button"
            aria-label="Previous page"
            disabled={currentPage <= 1}
            onClick={() => goToPage(currentPage - 1)}
            className="p-1.5 rounded-lg border disabled:opacity-40 cursor-pointer"
            style={{ borderColor: 'var(--omni-border)' }}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = Number.parseInt(pageInput, 10);
              if (!Number.isNaN(parsed)) goToPage(parsed);
            }}
            className="flex items-center gap-1"
          >
            <input
              type="text"
              inputMode="numeric"
              aria-label="Current page"
              value={pageInput}
              onChange={(e) => setPageInput(e.target.value)}
              className="w-10 text-center rounded border py-0.5 font-mono text-xs"
              style={{
                backgroundColor: 'var(--omni-bg)',
                borderColor: 'var(--omni-border)',
              }}
            />
            <span style={{ color: 'var(--omni-text-muted)' }}>
              / {totalPages}
            </span>
          </form>

          <button
            type="button"
            aria-label="Next page"
            disabled={currentPage >= totalPages}
            onClick={() => goToPage(currentPage + 1)}
            className="p-1.5 rounded-lg border disabled:opacity-40 cursor-pointer"
            style={{ borderColor: 'var(--omni-border)' }}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1">
          <button
            type="button"
            aria-label="Zoom out"
            onClick={() => {
              setZoomMode('manual');
              setScale((s) => Math.max(0.6, Number((s - 0.15).toFixed(2))));
            }}
            className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
            style={{ color: 'var(--omni-text-muted)' }}
            title="Zoom out"
          >
            <ZoomOut className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Fit width"
            onClick={() => setZoomMode('fit-width')}
            className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
            style={{
              color:
                zoomMode === 'fit-width'
                  ? 'var(--omni-accent-fg)'
                  : 'var(--omni-text-muted)',
            }}
            title="Fit to width"
          >
            <Maximize2 className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Zoom in"
            onClick={() => {
              setZoomMode('manual');
              setScale((s) => Math.min(2.6, Number((s + 0.15).toFixed(2))));
            }}
            className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
            style={{ color: 'var(--omni-text-muted)' }}
            title="Zoom in"
          >
            <ZoomIn className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label="Toggle dark mode invert"
            onClick={() =>
              onUpdatePrefs({ pdfInvertDarkMode: !prefs.pdfInvertDarkMode })
            }
            className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
            style={{
              color: prefs.pdfInvertDarkMode
                ? 'var(--omni-accent-fg)'
                : 'var(--omni-text-muted)',
            }}
            title="Invert PDF colors for dark reading"
          >
            <Contrast className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={pinned ? 'Unpin offline PDF' : 'Pin PDF offline'}
            disabled={!pdfBlob}
            onClick={() => void handleTogglePin()}
            className="inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-xs font-medium cursor-pointer disabled:opacity-40"
            style={
              pinned
                ? {
                    backgroundColor: 'var(--omni-accent-soft)',
                    borderColor: 'var(--omni-accent-fg)',
                    color: 'var(--omni-accent-fg)',
                  }
                : { borderColor: 'var(--omni-border)' }
            }
            title="Protect this PDF from 250 MB LRU cache eviction"
          >
            {pinned ? (
              <>
                <Pin className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Pinned</span>
              </>
            ) : (
              <>
                <PinOff className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Pin Offline</span>
              </>
            )}
          </button>
          <button
            type="button"
            aria-label="Download original PDF"
            disabled={!pdfBlob}
            onClick={handleDownload}
            className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer disabled:opacity-40"
            style={{ color: 'var(--omni-text-muted)' }}
            title="Download original PDF"
          >
            <Download className="h-4 w-4" />
          </button>
          <button
            type="button"
            aria-label={
              item.status === 'ARCHIVED' ? 'Unarchive PDF' : 'Archive PDF'
            }
            onClick={() =>
              void onChangeStatus(
                item.id,
                item.status === 'ARCHIVED' ? 'READING' : 'ARCHIVED',
              )
            }
            className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
            style={{ color: 'var(--omni-text-muted)' }}
            title={item.status === 'ARCHIVED' ? 'Move to Reading' : 'Archive'}
          >
            {item.status === 'ARCHIVED' ? (
              <Check className="h-4 w-4" />
            ) : (
              <Archive className="h-4 w-4" />
            )}
          </button>
          <button
            type="button"
            aria-label="Organize PDF"
            onClick={() => onOpenMeta(item)}
            className="p-1.5 rounded-lg hover:opacity-75 cursor-pointer"
            style={{ color: 'var(--omni-text-muted)' }}
            title="Edit title, collection, tags"
          >
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </div>
        </div>
      </header>

      <div
        ref={containerRef}
        onScroll={handleScroll}
        className={`flex-1 overflow-auto p-4 pb-24 md:pb-8 flex flex-col items-center ${
          prefs.pdfInvertDarkMode ? 'pdf-dark-invert' : ''
        }`}
      >
        {loading && (
          <div className="py-20 flex items-center gap-2 text-sm opacity-75">
            <Loader2 className="h-4 w-4 animate-spin" />
            Rendering PDF…
          </div>
        )}

        {error && (
          <div
            className="my-12 max-w-md rounded-xl border p-5 text-sm text-center"
            style={{
              backgroundColor: 'var(--omni-surface)',
              borderColor: 'var(--omni-border)',
            }}
          >
            {error}
          </div>
        )}

        {!loading && !error && (
          <div className="shadow-lg rounded-md overflow-hidden border bg-white" style={{ borderColor: 'var(--omni-border)' }}>
            <canvas ref={canvasRef} className="block" />
          </div>
        )}
      </div>
    </div>
  );
}
