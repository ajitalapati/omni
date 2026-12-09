import type { RuntimeConfig } from '@omni/shared';
import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserPool,
  type CognitoUserSession,
} from 'amazon-cognito-identity-js';

export interface AuthUser {
  userId: string;
  email: string;
  mode: 'cognito' | 'demo';
}

export class AuthRefreshRequiredError extends Error {
  constructor(message = 'Session expired; please sign in again.') {
    super(message);
    this.name = 'AuthRefreshRequiredError';
  }
}

export class NewPasswordRequiredError extends Error {
  public readonly cognitoUser: CognitoUser;
  constructor(cognitoUser: CognitoUser) {
    super('A new permanent password is required for this account.');
    this.name = 'NewPasswordRequiredError';
    this.cognitoUser = cognitoUser;
  }
}

const OFFLINE_USER_KEY = 'omni.offlineUser.v1';

export function saveOfflineUserHint(user: AuthUser | null): void {
  if (typeof window === 'undefined') return;
  try {
    if (!user) {
      window.localStorage.removeItem(OFFLINE_USER_KEY);
    } else {
      window.localStorage.setItem(OFFLINE_USER_KEY, JSON.stringify(user));
    }
  } catch {
    // Ignore storage quota issues.
  }
}

export function loadOfflineUserHint(): AuthUser | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = window.localStorage.getItem(OFFLINE_USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthUser>;
    if (
      typeof parsed.userId === 'string' &&
      typeof parsed.email === 'string' &&
      (parsed.mode === 'cognito' || parsed.mode === 'demo')
    ) {
      return {
        userId: parsed.userId,
        email: parsed.email,
        mode: parsed.mode,
      };
    }
    return null;
  } catch {
    return null;
  }
}

export class CognitoSrpClient {
  private readonly pool: CognitoUserPool;

  constructor(config: RuntimeConfig) {
    this.pool = new CognitoUserPool({
      UserPoolId: config.userPoolId,
      ClientId: config.userPoolClientId,
    });
  }

  public async signIn(email: string, password: string): Promise<AuthUser> {
    const cognitoUser = new CognitoUser({
      Username: email.trim(),
      Pool: this.pool,
    });
    const authDetails = new AuthenticationDetails({
      Username: email.trim(),
      Password: password,
    });

    const session = await new Promise<CognitoUserSession>((resolve, reject) => {
      cognitoUser.authenticateUser(authDetails, {
        onSuccess: (result) => resolve(result),
        onFailure: (err) => reject(err),
        newPasswordRequired: () =>
          reject(new NewPasswordRequiredError(cognitoUser)),
      });
    });

    const user = this.sessionToUser(session, email.trim());
    saveOfflineUserHint(user);
    return user;
  }

  public async completeNewPassword(
    cognitoUser: CognitoUser,
    newPassword: string,
    email: string,
  ): Promise<AuthUser> {
    const session = await new Promise<CognitoUserSession>((resolve, reject) => {
      cognitoUser.completeNewPasswordChallenge(
        newPassword,
        {},
        {
          onSuccess: (result) => resolve(result),
          onFailure: (err) => reject(err),
        },
      );
    });
    const user = this.sessionToUser(session, email);
    saveOfflineUserHint(user);
    return user;
  }

  public async getCurrentUser(): Promise<AuthUser | null> {
    const cognitoUser = this.pool.getCurrentUser();
    if (!cognitoUser) {
      return null;
    }

    try {
      const session = await this.getSession(cognitoUser);
      const user = this.sessionToUser(session, cognitoUser.getUsername());
      saveOfflineUserHint(user);
      return user;
    } catch {
      // If offline and the 1h access token expired, preserve cached identity for offline reading.
      const hint = loadOfflineUserHint();
      if (hint && hint.mode === 'cognito') {
        return hint;
      }
      return null;
    }
  }

  public async getAccessToken(): Promise<string> {
    const cognitoUser = this.pool.getCurrentUser();
    if (!cognitoUser) {
      throw new AuthRefreshRequiredError();
    }

    try {
      const session = await this.getSession(cognitoUser);
      if (session.isValid()) {
        return session.getAccessToken().getJwtToken();
      }
      const refreshToken = session.getRefreshToken();
      const refreshed = await new Promise<CognitoUserSession>(
        (resolve, reject) => {
          cognitoUser.refreshSession(refreshToken, (err, nextSession) => {
            if (err || !nextSession) {
              reject(err ?? new AuthRefreshRequiredError());
              return;
            }
            resolve(nextSession);
          });
        },
      );
      return refreshed.getAccessToken().getJwtToken();
    } catch (err) {
      if (err instanceof AuthRefreshRequiredError) {
        throw err;
      }
      throw new AuthRefreshRequiredError(
        err instanceof Error ? err.message : 'Unable to refresh Cognito token',
      );
    }
  }

  public signOut(): void {
    const cognitoUser = this.pool.getCurrentUser();
    cognitoUser?.signOut();
    saveOfflineUserHint(null);
  }

  private getSession(cognitoUser: CognitoUser): Promise<CognitoUserSession> {
    return new Promise((resolve, reject) => {
      cognitoUser.getSession(
        (err: Error | null, session: CognitoUserSession | null) => {
          if (err || !session) {
            reject(err ?? new AuthRefreshRequiredError());
            return;
          }
          resolve(session);
        },
      );
    });
  }

  private sessionToUser(
    session: CognitoUserSession,
    fallbackEmail: string,
  ): AuthUser {
    const idPayload = session.getIdToken().decodePayload();
    const sub =
      typeof idPayload.sub === 'string' && idPayload.sub.length > 0
        ? idPayload.sub
        : fallbackEmail;
    const email =
      typeof idPayload.email === 'string' && idPayload.email.length > 0
        ? idPayload.email
        : fallbackEmail;
    return {
      userId: sub,
      email,
      mode: 'cognito',
    };
  }
}
