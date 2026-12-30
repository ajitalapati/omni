import type { ReadingProgress } from '@omni/shared';
import { useCallback, useEffect, useRef } from 'react';

const DEFAULT_FLUSH_DELAY_MS = 3000;

/**
 * Coalesces reading-progress writes and flushes the latest value on hide,
 * pagehide, or unmount. Used by both article and PDF readers.
 */
export function useDebouncedProgressSave(
  itemId: string,
  onSaveProgress: (itemId: string, progress: ReadingProgress) => Promise<void>,
  delayMs = DEFAULT_FLUSH_DELAY_MS,
) {
  const latestProgressRef = useRef<ReadingProgress | null>(null);
  const flushTimerRef = useRef<number | null>(null);

  const flushProgress = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const pending = latestProgressRef.current;
    if (!pending) return;
    latestProgressRef.current = null;
    void onSaveProgress(itemId, pending);
  }, [itemId, onSaveProgress]);

  const scheduleProgress = useCallback(
    (progress: ReadingProgress) => {
      latestProgressRef.current = progress;
      if (flushTimerRef.current !== null) {
        window.clearTimeout(flushTimerRef.current);
      }
      flushTimerRef.current = window.setTimeout(flushProgress, delayMs);
    },
    [delayMs, flushProgress],
  );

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

  return { flushProgress, scheduleProgress };
}
