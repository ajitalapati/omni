import type {
  Item,
  ItemStatus,
  ManualContentFormat,
  ReaderPrefs,
  ReadingProgress,
} from '@omni/shared';
import {
  AlertTriangle,
  Archive,
  ArrowLeft,
  Check,
  ExternalLink,
  FileEdit,
  Loader2,
  MoreHorizontal,
  RefreshCw,
  Type,
} from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { OmniApiClient } from '../api/client';
import { omniDb } from '../db/omni-db';
import { getDeviceId } from '../lib/device';
import { extractDomain } from '../lib/format';
import { applyBionicFormatting } from '../lib/bionic';
import { manualContentToHtml, sanitizeReaderHtml } from '../lib/sanitize-preview';
import { TypographyPopover } from './TypographyPopover';

const WIDTH_CLASS_MAP: Record<ReaderPrefs['contentWidth'], string> = {
  narrow: 'max-w-[580px]',
  medium: 'max-w-[680px]',
  wide: 'max-w-[820px]',
};

const EXTRACTION_REASON_LABEL: Record<string, string> = {
  PAYWALL_OR_BOT_BLOCK:
    'This site uses a paywall or bot protection that blocked automated extraction.',
  JS_REQUIRED:
    'This page requires client-side JavaScript rendering to display its body.',
  FETCH_FAILED: 'We could not reach the source server when fetching this URL.',
  UNREADABLE:
    'Readability could not isolate a clean article body from this page.',
};

export function ArticleReader({
  item,
  api,
  online,
  prefs,
  onUpdatePrefs,
  onSaveProgress,
  onChangeStatus,
  onOpenMeta,
  onBack,
  onItemUpdated,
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
  onItemUpdated: (updated: Item) => void;
}) {
  const [html, setHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [showTypography, setShowTypography] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteContent, setPasteContent] = useState('');
  const [pasteFormat, setPasteFormat] =
    useState<ManualContentFormat>('markdown');
  const [actionBusy, setActionBusy] = useState(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [livePercent, setLivePercent] = useState<number>(
    Math.round(item.progress?.percent ?? 0),
  );
  const [chromeHidden, setChromeHidden] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const proseRef = useRef<HTMLDivElement | null>(null);
  const latestProgressRef = useRef<ReadingProgress | null>(null);
  const flushTimerRef = useRef<number | null>(null);
  const resumedItemRef = useRef<string | null>(null);
  const lastScrollTopRef = useRef<number>(0);
  const progressRef = useRef(item.progress);
  progressRef.current = item.progress;

  // Reset reader session only when opening a different item. Progress saves
  // update item.progress while the user is reading and must not re-resume,
  // unhide chrome, or rewrite the current scroll position.
  useEffect(() => {
    setLivePercent(Math.round(progressRef.current?.percent ?? 0));
    setShowPasteBox(false);
    setActionMessage(null);
    setChromeHidden(false);
    lastScrollTopRef.current = 0;
    resumedItemRef.current = null;
  }, [item.id]);

  // Load article HTML from IndexedDB first, then fetch from S3 presigned URL if missing/stale.
  useEffect(() => {
    let cancelled = false;

    async function loadArticle() {
      setLoadError(null);
      if (item.extractionStatus !== 'READY') {
        setHtml(null);
        setLoading(false);
        return;
      }

      setLoading(true);
      const cached = await omniDb.articleBodies.get(item.id);
      if (cancelled) return;

      const cacheFresh =
        cached &&
        (!item.contentHash || cached.contentHash === item.contentHash);

      if (cached) {
        setHtml(cached.html);
        setLoading(false);
      }

      if (cacheFresh || !online) {
        if (!cached) {
          setLoading(false);
          setLoadError(
            'Article body is not cached locally yet. Reconnect to download it for offline reading.',
          );
        }
        return;
      }

      try {
        const meta = await api.getItemContentUrl(item.id);
        const fetchedHtml = await api.fetchArticleHtml(meta.url);
        if (cancelled) return;
        await omniDb.articleBodies.put({
          itemId: item.id,
          html: fetchedHtml,
          contentHash: meta.contentHash ?? item.contentHash ?? null,
          cachedAt: new Date().toISOString(),
          sizeBytes: new Blob([fetchedHtml]).size,
        });
        setHtml(fetchedHtml);
        setLoading(false);
      } catch (err) {
        if (cancelled) return;
        if (!cached) {
          setLoadError(
            err instanceof Error
              ? err.message
              : 'Unable to load article content.',
          );
        }
        setLoading(false);
      }
    }

    void loadArticle();
    return () => {
      cancelled = true;
    };
  }, [api, item.contentHash, item.extractionStatus, item.id, online]);

  const sanitizedHtml = useMemo(
    () => (html ? sanitizeReaderHtml(html) : null),
    [html],
  );

  const renderedHtml = useMemo(() => {
    if (!sanitizedHtml) return null;
    return prefs.bionicReading
      ? applyBionicFormatting(sanitizedHtml)
      : sanitizedHtml;
  }, [prefs.bionicReading, sanitizedHtml]);

  // Resume scroll position at saved semantic data-omni-block index once rendered.
  // Intentionally keyed only by item identity + body: later progress writes from
  // this session must not call scrollIntoView again.
  useEffect(() => {
    if (!sanitizedHtml || resumedItemRef.current === item.id) return;
    resumedItemRef.current = item.id;

    const progress = progressRef.current;
    const anchorIndex = progress?.anchorIndex;
    const container = scrollContainerRef.current;
    const prose = proseRef.current;
    if (!container || !prose) return;

    if (typeof anchorIndex === 'number' && anchorIndex > 0) {
      const target = prose.querySelector<HTMLElement>(
        `[data-omni-block="${anchorIndex}"]`,
      );
      if (target && typeof target.scrollIntoView === 'function') {
        target.scrollIntoView({ block: 'start' });
        return;
      }
    }

    if (
      typeof progress?.scrollRatio === 'number' &&
      progress.scrollRatio > 0
    ) {
      const maxScroll = Math.max(
        0,
        container.scrollHeight - container.clientHeight,
      );
      container.scrollTop = Math.round(maxScroll * progress.scrollRatio);
    }
  }, [item.id, sanitizedHtml]);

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

  useEffect(() => {
    const onHide = () => {
      if (document.visibilityState === 'hidden') {
        flushProgress();
      }
    };
    window.addEventListener('pagehide', flushProgress);
    document.addEventListener('visibilitychange', onHide);
    return () => {
      window.removeEventListener('pagehide', flushProgress);
      document.removeEventListener('visibilitychange', onHide);
      flushProgress();
    };
  }, [flushProgress]);

  function handleScroll() {
    const container = scrollContainerRef.current;
    const prose = proseRef.current;
    if (!container || !prose) return;

    const scrollTop = container.scrollTop;
    const delta = scrollTop - lastScrollTopRef.current;
    if (scrollTop < 32) {
      if (chromeHidden) setChromeHidden(false);
      lastScrollTopRef.current = scrollTop;
    } else if (delta > 16 && !showTypography) {
      if (!chromeHidden) setChromeHidden(true);
      lastScrollTopRef.current = scrollTop;
    } else if (delta < -12) {
      if (chromeHidden) setChromeHidden(false);
      lastScrollTopRef.current = scrollTop;
    }

    const maxScroll = Math.max(
      1,
      container.scrollHeight - container.clientHeight,
    );
    const scrollRatio = Math.min(
      1,
      Math.max(0, container.scrollTop / maxScroll),
    );
    const percent = Math.round(scrollRatio * 100);
    setLivePercent(percent);

    const containerTop = container.getBoundingClientRect().top;
    const blocks = prose.querySelectorAll<HTMLElement>('[data-omni-block]');
    let anchorIndex = 0;
    for (const block of blocks) {
      const rect = block.getBoundingClientRect();
      if (rect.bottom >= containerTop + 24) {
        const idx = Number(block.dataset.omniBlock);
        if (!Number.isNaN(idx)) {
          anchorIndex = idx;
        }
        break;
      }
    }

    latestProgressRef.current = {
      percent,
      anchorIndex,
      scrollRatio: Number(scrollRatio.toFixed(4)),
      updatedAt: new Date().toISOString(),
      deviceId: getDeviceId(),
    };

    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
    }
    flushTimerRef.current = window.setTimeout(flushProgress, 3000);
  }

  async function handleRetryExtraction() {
    if (!online) {
      setActionMessage('Reconnect to retry extraction.');
      return;
    }
    setActionBusy(true);
    setActionMessage(null);
    try {
      const res = await api.reextractItem(item.id);
      await omniDb.items.put(res.item);
      onItemUpdated(res.item);
      setActionMessage(
        res.item.extractionStatus === 'READY'
          ? 'Extraction succeeded!'
          : 'Re-extraction queued — check back in a moment.',
      );
    } catch (err) {
      setActionMessage(
        err instanceof Error ? err.message : 'Retry extraction failed.',
      );
    } finally {
      setActionBusy(false);
    }
  }

  async function handleManualPasteSubmit(e: FormEvent) {
    e.preventDefault();
    const trimmed = pasteContent.trim();
    if (!trimmed) return;
    setActionBusy(true);
    setActionMessage(null);

    try {
      const localHtml = manualContentToHtml(trimmed, pasteFormat);
      if (online) {
        const res = await api.putItemContent(item.id, {
          content: trimmed,
          format: pasteFormat,
        });
        await omniDb.items.put(res.item);
        await omniDb.articleBodies.put({
          itemId: item.id,
          html: localHtml,
          contentHash: res.item.contentHash ?? null,
          cachedAt: new Date().toISOString(),
          sizeBytes: new Blob([localHtml]).size,
        });
        setHtml(localHtml);
        onItemUpdated(res.item);
      } else {
        const updatedLocal: Item = {
          ...item,
          extractionStatus: 'READY',
          extractionReason: undefined,
          updatedAt: new Date().toISOString(),
        };
        await omniDb.items.put(updatedLocal);
        await omniDb.articleBodies.put({
          itemId: item.id,
          html: localHtml,
          contentHash: null,
          cachedAt: new Date().toISOString(),
          sizeBytes: new Blob([localHtml]).size,
        });
        setHtml(localHtml);
        onItemUpdated(updatedLocal);
      }
      setShowPasteBox(false);
      setPasteContent('');
    } catch (err) {
      setActionMessage(
        err instanceof Error ? err.message : 'Failed to save pasted content.',
      );
    } finally {
      setActionBusy(false);
    }
  }

  const domain = item.siteName ?? extractDomain(item.sourceUrl);
  const isFallback =
    item.extractionStatus === 'FALLBACK' || item.extractionStatus === 'FAILED';
  const isPending =
    item.extractionStatus === 'PENDING' ||
    item.extractionStatus === 'EXTRACTING';

  return (
    <div
      className="flex flex-col h-full flex-1 min-w-0 relative overflow-hidden"
      style={{ backgroundColor: 'var(--omni-surface)' }}
    >
      {/* Subtle Dynamic Island / status-bar top glass scrim when mobile header hides */}
      <div
        aria-hidden="true"
        className="md:hidden omni-glass-scrim omni-safe-top absolute top-0 inset-x-0 z-20 pointer-events-none"
      />

      <header
        className={`omni-glass-bar omni-safe-top absolute md:sticky top-0 inset-x-0 z-30 border-b shrink-0 transition-transform duration-300 ease-out md:translate-y-0 ${
          chromeHidden && !showTypography
            ? '-translate-y-full'
            : 'translate-y-0'
        }`}
      >
        <div className="h-12 px-3 sm:px-5 flex items-center justify-between gap-2 relative">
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
            <span
              className="text-xs truncate"
              style={{ color: 'var(--omni-text-muted)' }}
            >
              {domain ?? 'Article'}
            </span>
            {livePercent > 0 && (
              <span
                className="text-[11px] font-mono rounded-full px-2 py-0.5"
                style={{
                  backgroundColor: 'var(--omni-surface-muted)',
                  color: 'var(--omni-text-muted)',
                }}
              >
                {livePercent}%
              </span>
            )}
          </div>

          <div className="flex items-center gap-1">
            {item.sourceUrl && (
              <a
                href={item.sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Open original URL"
                className="omni-pressable p-2 rounded-lg hover:opacity-75"
                style={{ color: 'var(--omni-text-muted)' }}
                title="Open original"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            )}

            <button
              type="button"
              aria-label="Toggle bionic reading"
              aria-pressed={prefs.bionicReading}
              onClick={() =>
                onUpdatePrefs({ bionicReading: !prefs.bionicReading })
              }
              className="omni-pressable px-2 py-1 rounded-full border text-xs font-medium hover:opacity-85 cursor-pointer transition"
              style={
                prefs.bionicReading
                  ? {
                      backgroundColor: 'var(--omni-accent-soft)',
                      borderColor: 'var(--omni-accent-fg)',
                      color: 'var(--omni-accent-fg)',
                    }
                  : {
                      borderColor: 'transparent',
                      color: 'var(--omni-text-muted)',
                    }
              }
              title="Toggle bionic reading"
            >
              <span className="font-bold">Bi</span>onic
            </button>

            <button
              type="button"
              aria-label="Typography and theme"
              onClick={() => setShowTypography((prev) => !prev)}
              className="omni-pressable p-2 rounded-lg hover:opacity-75 cursor-pointer"
              style={{
                color: showTypography
                  ? 'var(--omni-accent-fg)'
                  : 'var(--omni-text-muted)',
              }}
              title="Typography & theme"
            >
              <Type className="h-4 w-4" />
            </button>

            <button
              type="button"
              aria-label={
                item.status === 'ARCHIVED' ? 'Unarchive item' : 'Archive item'
              }
              onClick={() =>
                void onChangeStatus(
                  item.id,
                  item.status === 'ARCHIVED' ? 'READING' : 'ARCHIVED',
                )
              }
              className="omni-pressable p-2 rounded-lg hover:opacity-75 cursor-pointer"
              style={{
                color:
                  item.status === 'ARCHIVED'
                    ? 'var(--omni-accent-fg)'
                    : 'var(--omni-text-muted)',
              }}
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
              aria-label="Organize item"
              onClick={() => onOpenMeta(item)}
              className="omni-pressable p-2 rounded-lg hover:opacity-75 cursor-pointer"
              style={{ color: 'var(--omni-text-muted)' }}
              title="Edit title, collection, tags"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>

          {showTypography && (
            <TypographyPopover
              prefs={prefs}
              onChange={onUpdatePrefs}
              onClose={() => setShowTypography(false)}
            />
          )}
        </div>
      </header>

      <div
        ref={scrollContainerRef}
        onScroll={handleScroll}
        onClick={(e) => {
          if (!chromeHidden) return;
          const target = e.target as HTMLElement | null;
          if (target?.closest('a, button, input, textarea, select')) return;
          if (window.getSelection()?.toString()) return;
          setChromeHidden(false);
        }}
        className="omni-reader-scroll flex-1 overflow-y-auto px-5 sm:px-8 pb-24 md:pb-16"
        style={{ backgroundColor: 'var(--omni-surface)' }}
      >
        <div className={`mx-auto omni-animate-in ${WIDTH_CLASS_MAP[prefs.contentWidth]}`}>
          <header
            className="mb-8 pb-6 border-b space-y-2.5"
            style={{ borderColor: 'var(--omni-border)' }}
          >
            <h1
              data-font={prefs.fontFamily}
              className="omni-reader-title text-2xl sm:text-[32px] font-semibold leading-[1.18]"
            >
              {item.title}
            </h1>
            <div
              className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs"
              style={{ color: 'var(--omni-text-muted)' }}
            >
              {item.author && <span>By {item.author}</span>}
              {domain && <span>{domain}</span>}
              {item.estimatedReadMinutes && (
                <span>{item.estimatedReadMinutes} min read</span>
              )}
              {typeof item.progress?.anchorIndex === 'number' &&
                item.progress.anchorIndex > 0 && (
                  <span className="font-mono">
                    Block #{item.progress.anchorIndex}
                  </span>
                )}
            </div>
          </header>

          {isPending && (
            <div
              className="rounded-2xl border p-6 text-center space-y-3"
              style={{
                backgroundColor: 'var(--omni-bg)',
                borderColor: 'var(--omni-border)',
              }}
            >
              <Loader2
                className="h-6 w-6 mx-auto animate-spin"
                style={{ color: 'var(--omni-tan)' }}
              />
              <h2 className="text-sm font-semibold">
                Extracting clean article…
              </h2>
              <p
                className="text-xs max-w-sm mx-auto"
                style={{ color: 'var(--omni-text-muted)' }}
              >
                Omni is fetching and sanitizing this URL in the background. You
                can open the original link or paste the text directly below.
              </p>
              <div className="flex flex-wrap justify-center gap-2 pt-1">
                {item.sourceUrl && (
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium"
                    style={{ borderColor: 'var(--omni-border)' }}
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Original
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => setShowPasteBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium cursor-pointer"
                  style={{ borderColor: 'var(--omni-border)' }}
                >
                  <FileEdit className="h-3.5 w-3.5" />
                  Paste Text / Markdown
                </button>
              </div>
            </div>
          )}

          {isFallback && (
            <div
              className="rounded-2xl border p-6 space-y-4"
              style={{
                backgroundColor: 'var(--omni-bg)',
                borderColor: 'var(--omni-border)',
              }}
            >
              <div className="flex items-start gap-3">
                <AlertTriangle
                  className="h-5 w-5 shrink-0 mt-0.5"
                  style={{ color: 'var(--omni-tan)' }}
                />
                <div className="space-y-1">
                  <h2 className="text-base font-semibold">
                    Clean reader extraction unavailable
                  </h2>
                  <p
                    className="text-sm leading-relaxed"
                    style={{ color: 'var(--omni-text-muted)' }}
                  >
                    {(item.extractionReason &&
                      EXTRACTION_REASON_LABEL[item.extractionReason]) ||
                      'We preserved your saved URL, but automatic clean extraction could not read the article body.'}
                  </p>
                </div>
              </div>

              {item.excerpt && (
                <p
                  className="text-sm border-l-2 pl-3 italic"
                  style={{
                    borderColor: 'var(--omni-border)',
                    color: 'var(--omni-text-muted)',
                  }}
                >
                  {item.excerpt}
                </p>
              )}

              <div className="flex flex-wrap gap-2">
                {item.sourceUrl && (
                  <a
                    href={item.sourceUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="omni-btn-primary inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Open Original
                  </a>
                )}
                <button
                  type="button"
                  disabled={actionBusy}
                  onClick={() => void handleRetryExtraction()}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium cursor-pointer disabled:opacity-50"
                  style={{ borderColor: 'var(--omni-border)' }}
                >
                  <RefreshCw
                    className={`h-3.5 w-3.5 ${actionBusy ? 'animate-spin' : ''}`}
                  />
                  Retry Extraction
                </button>
                <button
                  type="button"
                  onClick={() => setShowPasteBox((v) => !v)}
                  className="inline-flex items-center gap-1.5 rounded-lg border px-3.5 py-2 text-xs font-medium cursor-pointer"
                  style={{ borderColor: 'var(--omni-border)' }}
                >
                  <FileEdit className="h-3.5 w-3.5" />
                  Paste Text / HTML
                </button>
              </div>

              {actionMessage && (
                <p
                  className="text-xs"
                  style={{ color: 'var(--omni-accent-fg)' }}
                >
                  {actionMessage}
                </p>
              )}
            </div>
          )}

          {showPasteBox && (
            <form
              onSubmit={handleManualPasteSubmit}
              className="mt-4 rounded-2xl border p-5 space-y-3"
              style={{
                backgroundColor: 'var(--omni-surface)',
                borderColor: 'var(--omni-border)',
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <label
                  htmlFor="manual-paste-textarea"
                  className="text-xs font-semibold"
                >
                  Paste article content for private clean reader
                </label>
                <select
                  aria-label="Pasted content format"
                  value={pasteFormat}
                  onChange={(e) =>
                    setPasteFormat(e.target.value as ManualContentFormat)
                  }
                  className="rounded-md border px-2 py-1 text-xs"
                  style={{
                    backgroundColor: 'var(--omni-bg)',
                    borderColor: 'var(--omni-border)',
                  }}
                >
                  <option value="markdown">Markdown</option>
                  <option value="text">Plain Text</option>
                  <option value="html">HTML</option>
                </select>
              </div>
              <textarea
                id="manual-paste-textarea"
                rows={8}
                required
                placeholder="Paste the article text, Markdown, or HTML here…"
                value={pasteContent}
                onChange={(e) => setPasteContent(e.target.value)}
                className="w-full rounded-lg border p-3 text-sm font-mono outline-none"
                style={{
                  backgroundColor: 'var(--omni-bg)',
                  borderColor: 'var(--omni-border)',
                }}
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPasteBox(false)}
                  className="rounded-lg border px-3 py-1.5 text-xs cursor-pointer"
                  style={{ borderColor: 'var(--omni-border)' }}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={actionBusy}
                  className="omni-btn-primary rounded-lg px-4 py-1.5 text-xs font-semibold cursor-pointer disabled:opacity-50"
                >
                  {actionBusy ? 'Saving…' : 'Save Reader Copy'}
                </button>
              </div>
            </form>
          )}

          {!isFallback && !isPending && loading && (
            <div className="py-16 flex items-center justify-center gap-2 text-sm opacity-70">
              <Loader2 className="h-4 w-4 animate-spin" />
              Loading article…
            </div>
          )}

          {!isFallback && !isPending && loadError && (
            <div
              className="rounded-xl border p-5 text-sm"
              style={{
                backgroundColor: 'var(--omni-surface)',
                borderColor: 'var(--omni-border)',
              }}
            >
              {loadError}
            </div>
          )}

          {renderedHtml && (
            <div
              ref={proseRef}
              data-font={prefs.fontFamily}
              data-bionic={prefs.bionicReading ? 'true' : undefined}
              className="omni-reader-prose"
              style={{
                fontSize: `${prefs.fontSizePx}px`,
                lineHeight: prefs.lineHeight,
              }}
              dangerouslySetInnerHTML={{ __html: renderedHtml }}
            />
          )}
        </div>
      </div>
    </div>
  );
}
