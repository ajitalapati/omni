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
  onDarkRail = false,
}: {
  sync: SyncState;
  isDemo: boolean;
  reauthRequired: boolean;
  onReauthClick?: () => void;
  onDarkRail?: boolean;
}) {
  if (reauthRequired) {
    return (
      <button
        type="button"
        onClick={onReauthClick}
        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium cursor-pointer transition hover:opacity-90"
        style={{
          backgroundColor: 'var(--omni-warn-bg)',
          borderColor: 'var(--omni-warn-border)',
          color: onDarkRail ? 'var(--omni-rail-active-fg)' : 'var(--omni-warn-fg)',
        }}
        title="Your refresh token expired. Sign in again to flush queued edits."
      >
        <CloudOff className="h-3.5 w-3.5" />
        Sign in to sync ({sync.pendingCount})
      </button>
    );
  }

  const pillStyle = onDarkRail
    ? {
        backgroundColor: 'var(--omni-rail-surface)',
        borderColor: 'var(--omni-rail-border)',
        color: 'var(--omni-rail-muted)',
      }
    : {
        backgroundColor: 'var(--omni-surface-muted)',
        borderColor: 'var(--omni-border)',
        color: 'var(--omni-text-muted)',
      };

  const accentIconColor = onDarkRail ? 'var(--omni-rail-active-fg)' : 'var(--omni-tan)';
  const okIconColor = onDarkRail ? '#c7d3a8' : 'var(--omni-ok-fg)';

  if (!sync.online) {
    return (
      <span
        className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium"
        style={pillStyle}
        title="Working offline — edits are queued in IndexedDB"
      >
        <WifiOff className="h-3.5 w-3.5" style={{ color: accentIconColor }} />
        Offline{sync.pendingCount > 0 ? ` · ${sync.pendingCount} queued` : ''}
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => void sync.triggerSync()}
      disabled={sync.syncing}
      className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs font-medium transition hover:opacity-85 cursor-pointer"
      style={pillStyle}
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
          <RefreshCw
            className="h-3.5 w-3.5 animate-spin"
            style={{ color: accentIconColor }}
          />
          Syncing…
        </>
      ) : sync.pendingCount > 0 ? (
        <>
          <RefreshCw className="h-3.5 w-3.5" style={{ color: accentIconColor }} />
          {sync.pendingCount} pending
        </>
      ) : isDemo ? (
        <>
          <Sparkles className="h-3.5 w-3.5" style={{ color: accentIconColor }} />
          Demo
        </>
      ) : (
        <>
          <CheckCircle2 className="h-3.5 w-3.5" style={{ color: okIconColor }} />
          Synced
        </>
      )}
    </button>
  );
}
