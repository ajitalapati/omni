import { useLiveQuery } from 'dexie-react-hooks';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type SyncRunResult, runSyncCycle } from '../api/sync-engine';
import { useAuth } from '../auth/auth-context';
import { omniDb } from '../db/omni-db';
import { useOnlineStatus } from './use-online-status';

export interface SyncState {
  online: boolean;
  syncing: boolean;
  pendingCount: number;
  lastSyncAt: string | null;
  lastError: string | null;
  triggerSync: () => Promise<SyncRunResult | null>;
}

export function useSync(): SyncState {
  const { api, user, markReauthRequired } = useAuth();
  const online = useOnlineStatus();
  const [syncing, setSyncing] = useState(false);
  const inFlightRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const pendingCount = useLiveQuery(() => omniDb.outbox.count(), [], 0);
  const lastSyncMeta = useLiveQuery(
    () => omniDb.syncMeta.get('lastSyncAt'),
    [],
    undefined,
  );
  const lastErrorMeta = useLiveQuery(
    () => omniDb.syncMeta.get('lastSyncError'),
    [],
    undefined,
  );

  const triggerSync = useCallback(async (): Promise<SyncRunResult | null> => {
    if (!api || !user || !online || inFlightRef.current) {
      return null;
    }
    inFlightRef.current = true;
    setSyncing(true);
    try {
      const result = await runSyncCycle({
        db: omniDb,
        api,
        userId: user.userId,
        prefetchArticles: true,
      });
      if (result.authRequired) {
        markReauthRequired(true);
      }
      return result;
    } finally {
      inFlightRef.current = false;
      if (mountedRef.current) {
        setSyncing(false);
      }
    }
  }, [api, markReauthRequired, online, user]);

  // Initial sync on sign-in and whenever connectivity returns.
  useEffect(() => {
    if (api && user && online) {
      void triggerSync();
    }
  }, [api, user, online, triggerSync]);

  // Flush outbox when new mutations arrive while online (short debounce).
  useEffect(() => {
    if (!api || !user || !online || pendingCount === 0) return;
    const timer = window.setTimeout(() => {
      void triggerSync();
    }, 600);
    return () => window.clearTimeout(timer);
  }, [api, user, online, pendingCount, triggerSync]);

  // Foreground sync on visibilitychange (reliable across iOS Safari + desktop).
  useEffect(() => {
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void triggerSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () =>
      document.removeEventListener('visibilitychange', onVisibilityChange);
  }, [triggerSync]);

  return {
    online,
    syncing,
    pendingCount,
    lastSyncAt: lastSyncMeta?.value ?? null,
    lastError: lastErrorMeta?.value ?? null,
    triggerSync,
  };
}
