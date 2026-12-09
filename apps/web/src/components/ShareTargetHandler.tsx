import { useEffect, useRef } from 'react';
import {
  type ParsedSharePayload,
  consumeStagedShare,
  parseShareQueryParams,
} from '../lib/share-target';

/**
 * Intercepts `/share-target` navigations from both:
 * - Android Web Share Target (`POST /share-target` -> SW stages in IDB -> 303 `/share-target?pending=<id>`)
 * - iOS Shortcut (`GET /share-target?url=<encoded>&title=<encoded>`)
 */
export function ShareTargetHandler({
  enabled,
  onShareUrl,
  onSharePdf,
}: {
  enabled: boolean;
  onShareUrl: (url: string, title?: string) => Promise<void>;
  onSharePdf: (file: File) => void;
}) {
  const handledRef = useRef(false);

  useEffect(() => {
    if (!enabled || handledRef.current) return;
    if (window.location.pathname !== '/share-target') return;

    handledRef.current = true;

    async function processShare() {
      const { pendingId, directShare } = parseShareQueryParams(
        window.location.search,
      );

      let payload: ParsedSharePayload | null = directShare;
      if (pendingId) {
        payload = await consumeStagedShare(pendingId);
      }

      // Clean URL back to root regardless so reloads don't duplicate shares.
      window.history.replaceState({}, '', '/');

      if (!payload) return;

      if (payload.kind === 'url' && payload.url) {
        await onShareUrl(payload.url, payload.title);
      } else if (payload.kind === 'pdf' && payload.file) {
        onSharePdf(payload.file);
      }
    }

    void processShare();
  }, [enabled, onSharePdf, onShareUrl]);

  return null;
}
