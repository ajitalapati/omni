import type { RuntimeConfig } from '@omni/shared';
import type { CognitoUser } from 'amazon-cognito-identity-js';
import {
  type ReactNode,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { HttpApiClient, type OmniApiClient } from '../api/client';
import {
  DEMO_USER_EMAIL,
  DEMO_USER_ID,
  MockDemoApiClient,
} from '../api/mock-client';
import { type LoadedRuntimeConfig, loadRuntimeConfig } from '../config';
import { clearUserDatabase, getSyncMeta, omniDb } from '../db/omni-db';
import {
  type AuthUser,
  CognitoSrpClient,
  NewPasswordRequiredError,
  loadOfflineUserHint,
  saveOfflineUserHint,
} from './cognito';

const DEMO_SIGNED_OUT_KEY = 'omni.demoSignedOut.v1';

export interface AuthContextValue {
  status: 'loading' | 'signed-out' | 'signed-in';
  user: AuthUser | null;
  api: OmniApiClient | null;
  runtimeConfig: LoadedRuntimeConfig | null;
  reauthRequired: boolean;
  pendingNewPassword: { cognitoUser: CognitoUser; email: string } | null;
  signInWithCognito(email: string, password: string): Promise<void>;
  completeNewPassword(newPassword: string): Promise<void>;
  enterDemoMode(): Promise<void>;
  markReauthRequired(flag: boolean): void;
  signOut(): Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({
  children,
  disableAutoDemo = false,
}: {
  children: ReactNode;
  disableAutoDemo?: boolean;
}) {
  const [status, setStatus] = useState<'loading' | 'signed-out' | 'signed-in'>(
    'loading',
  );
  const [user, setUser] = useState<AuthUser | null>(null);
  const [api, setApi] = useState<OmniApiClient | null>(null);
  const [runtimeConfig, setRuntimeConfig] =
    useState<LoadedRuntimeConfig | null>(null);
  const [reauthRequired, setReauthRequired] = useState(false);
  const [pendingNewPassword, setPendingNewPassword] = useState<{
    cognitoUser: CognitoUser;
    email: string;
  } | null>(null);

  const cognitoRef = useRef<CognitoSrpClient | null>(null);
  const demoApiRef = useRef<MockDemoApiClient | null>(null);

  const ensureCleanUserDb = useCallback(async (nextUserId: string) => {
    const previousUserId = await getSyncMeta(omniDb, 'activeUserId');
    if (previousUserId && previousUserId !== nextUserId) {
      await clearUserDatabase(omniDb);
    }
  }, []);

  const activateDemoMode = useCallback(async () => {
    const demoUser: AuthUser = {
      userId: DEMO_USER_ID,
      email: DEMO_USER_EMAIL,
      mode: 'demo',
    };
    await ensureCleanUserDb(demoUser.userId);
    if (!demoApiRef.current) {
      demoApiRef.current = new MockDemoApiClient();
    }
    try {
      window.sessionStorage.removeItem(DEMO_SIGNED_OUT_KEY);
    } catch {
      // Ignore storage errors.
    }
    saveOfflineUserHint(demoUser);
    setUser(demoUser);
    setApi(demoApiRef.current);
    setReauthRequired(false);
    setStatus('signed-in');
  }, [ensureCleanUserDb]);

  const activateCognitoUser = useCallback(
    async (
      authedUser: AuthUser,
      config: RuntimeConfig,
      client: CognitoSrpClient,
    ) => {
      await ensureCleanUserDb(authedUser.userId);
      const httpClient = new HttpApiClient({
        apiBaseUrl: config.apiBaseUrl,
        getAccessToken: () => client.getAccessToken(),
      });
      setUser(authedUser);
      setApi(httpClient);
      setReauthRequired(false);
      setStatus('signed-in');
    },
    [ensureCleanUserDb],
  );

  useEffect(() => {
    let cancelled = false;

    async function bootstrap() {
      const loaded = await loadRuntimeConfig();
      if (cancelled) return;
      setRuntimeConfig(loaded);

      if (loaded.config && !loaded.isPlaceholder) {
        const client = new CognitoSrpClient(loaded.config);
        cognitoRef.current = client;
        const existing = await client.getCurrentUser();
        if (cancelled) return;
        if (existing) {
          await activateCognitoUser(existing, loaded.config, client);
          return;
        }
      }

      const offlineHint = loadOfflineUserHint();
      if (offlineHint?.mode === 'demo') {
        await activateDemoMode();
        return;
      }

      let explicitlySignedOut = false;
      try {
        explicitlySignedOut =
          window.sessionStorage.getItem(DEMO_SIGNED_OUT_KEY) === '1';
      } catch {
        explicitlySignedOut = false;
      }

      if (!disableAutoDemo && loaded.isPlaceholder && !explicitlySignedOut) {
        await activateDemoMode();
        return;
      }

      setStatus('signed-out');
    }

    void bootstrap();
    return () => {
      cancelled = true;
    };
  }, [activateCognitoUser, activateDemoMode, disableAutoDemo]);

  // Request durable browser storage once signed in to protect offline PDF/article caches.
  useEffect(() => {
    if (
      status === 'signed-in' &&
      typeof navigator !== 'undefined' &&
      navigator.storage?.persist
    ) {
      void navigator.storage.persist().catch(() => undefined);
    }
  }, [status]);

  const signInWithCognito = useCallback(
    async (email: string, password: string) => {
      const config = runtimeConfig?.config;
      if (!config || runtimeConfig.isPlaceholder) {
        throw new Error(
          'Cognito is not configured in /config.json. Use Demo Mode or deploy OmniStack first.',
        );
      }
      const client = cognitoRef.current ?? new CognitoSrpClient(config);
      cognitoRef.current = client;
      try {
        const authedUser = await client.signIn(email, password);
        setPendingNewPassword(null);
        await activateCognitoUser(authedUser, config, client);
      } catch (err) {
        if (err instanceof NewPasswordRequiredError) {
          setPendingNewPassword({
            cognitoUser: err.cognitoUser,
            email: email.trim(),
          });
        }
        throw err;
      }
    },
    [activateCognitoUser, runtimeConfig],
  );

  const completeNewPassword = useCallback(
    async (newPassword: string) => {
      const config = runtimeConfig?.config;
      const client = cognitoRef.current;
      if (!pendingNewPassword || !config || !client) {
        throw new Error('No pending password challenge.');
      }
      const authedUser = await client.completeNewPassword(
        pendingNewPassword.cognitoUser,
        newPassword,
        pendingNewPassword.email,
      );
      setPendingNewPassword(null);
      await activateCognitoUser(authedUser, config, client);
    },
    [activateCognitoUser, pendingNewPassword, runtimeConfig],
  );

  const signOut = useCallback(async () => {
    const wasDemo = user?.mode === 'demo';
    cognitoRef.current?.signOut();
    saveOfflineUserHint(null);
    await clearUserDatabase(omniDb);
    if (wasDemo) {
      try {
        window.sessionStorage.setItem(DEMO_SIGNED_OUT_KEY, '1');
      } catch {
        // Ignore storage errors.
      }
    }
    setUser(null);
    setApi(null);
    setReauthRequired(false);
    setPendingNewPassword(null);
    setStatus('signed-out');
  }, [user]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status,
      user,
      api,
      runtimeConfig,
      reauthRequired,
      pendingNewPassword,
      signInWithCognito,
      completeNewPassword,
      enterDemoMode: activateDemoMode,
      markReauthRequired: setReauthRequired,
      signOut,
    }),
    [
      activateDemoMode,
      api,
      completeNewPassword,
      pendingNewPassword,
      reauthRequired,
      runtimeConfig,
      signInWithCognito,
      signOut,
      status,
      user,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
