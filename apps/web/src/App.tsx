import { Loader2 } from 'lucide-react';
import { AuthProvider, useAuth } from './auth/auth-context';
import { OmniShell } from './components/OmniShell';
import { SignInScreen } from './components/SignInScreen';

function AppRoutes({
  swUpdateWaiting,
  onReloadForSwUpdate,
}: {
  swUpdateWaiting: boolean;
  onReloadForSwUpdate: () => void;
}) {
  const { status } = useAuth();

  if (status === 'loading') {
    return (
      <div
        className="min-h-screen flex items-center justify-center gap-2 text-sm"
        style={{ backgroundColor: 'var(--omni-bg)', color: 'var(--omni-text-muted)' }}
      >
        <Loader2 className="h-4 w-4 animate-spin" />
        Loading Omni…
      </div>
    );
  }

  if (status === 'signed-out') {
    return <SignInScreen />;
  }

  return (
    <OmniShell
      swUpdateWaiting={swUpdateWaiting}
      onReloadForSwUpdate={onReloadForSwUpdate}
    />
  );
}

export function App({
  swUpdateWaiting = false,
  onReloadForSwUpdate = () => window.location.reload(),
  disableAutoDemo = false,
}: {
  swUpdateWaiting?: boolean;
  onReloadForSwUpdate?: () => void;
  disableAutoDemo?: boolean;
}) {
  return (
    <AuthProvider disableAutoDemo={disableAutoDemo}>
      <AppRoutes
        swUpdateWaiting={swUpdateWaiting}
        onReloadForSwUpdate={onReloadForSwUpdate}
      />
    </AuthProvider>
  );
}
