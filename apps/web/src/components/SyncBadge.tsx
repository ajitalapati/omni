import {
  CheckCircle2,
  CloudOff,
  RefreshCw,
  Sparkles,
  WifiOff,
} from 'lucide-react';
import type { SyncState } from '../hooks/use-sync';

export function SyncBadge({
  sync,
  isDemo,
  reauthRequired,
  onReauthClick,
}: {
  sync: SyncState;
  isDemo: boolean;
  reauthRequired: boolean;
  onReauthClick?: () => void;
}) {
  if (reauthRequired) {
    return (
      <button
        type="button"
        onClick={onReauthClick}
        className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-medium text-amber-700 dark:text-amber-300 cursor-pointer"
        title="Your refresh token expired. Sign in again to flush queued edits."
      >
        <CloudOff className="h-3.5 w-3.5" />
        Sign in to sync ({sync.pendingCount})
      </button>
    );
  }

  if (!sync.online) {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium"
        style={{
          backgroundColor: 'var(--omni-surface-muted)',
          borderColor: 'var(--omni-border)',
          color: 'var(--omni-text-muted)',
        }}
        title="Working offline — edits are queued in IndexedDB"
      >
        <WifiOff className="h-3.5 w-3.5 text-amber-500" />
        Offline{sync.pendingCount > 0 ? ` · ${sync.pendingCount} queued` : ''}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void sync.triggerSync()}
      disabled={sync.syncing}
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition hover:opacity-80 cursor-pointer"
      style={{
        backgroundColor: 'var(--omni-surface-muted)',
        borderColor: 'var(--omni-border)',
        color: 'var(--omni-text-muted)',
      }}
      title={
        sync.lastError
          ? `Sync error: ${sync.lastError}`
          : sync.lastSyncAt
            ? `Last synced ${new Date(sync.lastSyncAt).toLocaleTimeString()}`
            : 'Click to sync now'
      }
    >
      {sync.syncing ? (
        <>
          <RefreshCw className="h-3.5 w-3.5 animate-spin text-sky-500" />
          Syncing…
        </>
      ) : sync.pendingCount > 0 ? (
        <>
          <RefreshCw className="h-3.5 w-3.5 text-amber-500" />
          {sync.pendingCount} pending
        </>
      ) : isDemo ? (
        <>
          <Sparkles className="h-3.5 w-3.5 text-sky-500" />
          Demo
        </>
      ) : (
        <>
          <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
          Synced
        </>
      )}
    </button>
  );
}
