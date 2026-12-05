import {
  onAuthStateChanged,
  signInWithPopup,
  signOut as firebaseSignOut,
  type User,
} from 'firebase/auth';
import type { AppUser, AuthResolutionStatus, AuthSession } from '../../types/domain';
import type { IAuthService } from '../interfaces/authService';
import { ApiClient } from './apiClient';
import {
  createGoogleAuthProvider,
  getFirebaseAuth,
} from './firebaseClient';

export interface FirebaseAuthUserLike {
  uid: string;
  email: string | null;
  displayName: string | null;
  getIdToken(forceRefresh?: boolean): Promise<string>;
}

export interface FirebaseAuthAdapter {
  getCurrentUser(): Promise<FirebaseAuthUserLike | null>;
  signInWithGooglePopup(): Promise<FirebaseAuthUserLike>;
  signOut(): Promise<void>;
}

interface WorkerAuthInitializeResponse {
  ok: boolean;
  status: AuthResolutionStatus;
  email: string;
  tokenEmail?: string;
  storedProfileEmail?: string;
  emailMismatch?: boolean;
  user: AppUser | null;
}

interface WorkerSyncProfileResponse {
  ok: boolean;
  updated: boolean;
  synchronizedEmail: string;
  previousEmail: string;
  status: AuthResolutionStatus;
  user: AppUser | null;
}

function createDefaultFirebaseAuthAdapter(): FirebaseAuthAdapter {
  let initialUserPromise: Promise<User | null> | null = null;

  const waitForInitialUser = (): Promise<User | null> => {
    const auth = getFirebaseAuth();
    if (auth.currentUser) {
      return Promise.resolve(auth.currentUser);
    }
    if (!initialUserPromise) {
      initialUserPromise = new Promise<User | null>((resolve) => {
        const unsubscribe = onAuthStateChanged(
          auth,
          (user) => {
            unsubscribe();
            initialUserPromise = null;
            resolve(user);
          },
          () => {
            unsubscribe();
            initialUserPromise = null;
            resolve(auth.currentUser);
          },
        );
      });
    }
    return initialUserPromise;
  };

  return {
    async getCurrentUser() {
      return waitForInitialUser();
    },
    async signInWithGooglePopup() {
      const auth = getFirebaseAuth();
      const provider = createGoogleAuthProvider();
      const cred = await signInWithPopup(auth, provider);
      return cred.user;
    },
    async signOut() {
      const auth = getFirebaseAuth();
      await firebaseSignOut(auth);
    },
  };
}

export class FirebaseAuthService implements IAuthService {
  private readonly adapter: FirebaseAuthAdapter;
  private readonly apiClient: ApiClient;
  private cachedSession: AuthSession | null = null;

  constructor(options?: {
    adapter?: FirebaseAuthAdapter;
    apiClient?: ApiClient;
  }) {
    this.adapter = options?.adapter ?? createDefaultFirebaseAuthAdapter();
    this.apiClient =
      options?.apiClient ??
      new ApiClient({
        getToken: async (forceRefresh = false) => {
          const currentUser = await this.adapter.getCurrentUser();
          if (!currentUser) {
            return null;
          }
          return currentUser.getIdToken(forceRefresh);
        },
      });
  }

  public getApiClient(): ApiClient {
    return this.apiClient;
  }

  private async initializeFromCurrentUser(
    fbUser: FirebaseAuthUserLike | null,
  ): Promise<AuthSession | null> {
    if (!fbUser) {
      this.cachedSession = null;
      return null;
    }

    const res = await this.apiClient.post<WorkerAuthInitializeResponse>(
      '/api/auth/initialize',
      {
        displayName: fbUser.displayName ?? undefined,
      },
    );

    const session: AuthSession = {
      email: res.email,
      status: res.status,
      user: res.user,
      signedInAt: new Date().toISOString(),
      ...(res.tokenEmail ? { tokenEmail: res.tokenEmail } : {}),
      ...(res.emailMismatch ? { emailMismatch: true } : {}),
    };

    this.cachedSession = session;
    return session;
  }

  public async getCurrentSession(): Promise<AuthSession | null> {
    if (this.cachedSession) {
      return this.cachedSession;
    }
    const fbUser = await this.adapter.getCurrentUser();
    return this.initializeFromCurrentUser(fbUser);
  }

  public async getCurrentUser(): Promise<AppUser | null> {
    const session = await this.getCurrentSession();
    return session?.user ?? null;
  }

  public async signInDemo(_email: string): Promise<AuthSession> {
    throw new Error(
      'Đăng nhập mô phỏng không khả dụng ở chế độ Production. Vui lòng dùng Google Sign-In.',
    );
  }

  public async signInWithGoogle(): Promise<AuthSession> {
    const fbUser = await this.adapter.signInWithGooglePopup();
    const session = await this.initializeFromCurrentUser(fbUser);
    if (!session) {
      throw new Error('Không thể khởi tạo phiên làm việc sau khi đăng nhập Google.');
    }
    return session;
  }

  public async bootstrapOwner(): Promise<AuthSession> {
    const fbUser = await this.adapter.getCurrentUser();
    if (!fbUser) {
      throw new Error('Vui lòng đăng nhập Google trước khi khởi tạo Owner.');
    }

    await this.apiClient.post<{ ok: boolean; status: string }>(
      '/api/auth/bootstrap-owner',
      {
        confirmBootstrap: true,
        displayName: fbUser.displayName ?? undefined,
      },
    );

    const refreshed = await this.initializeFromCurrentUser(fbUser);
    if (!refreshed) {
      throw new Error('Không thể tải lại phiên Owner sau khi khởi tạo.');
    }
    return refreshed;
  }

  public async syncProfileEmail(): Promise<AuthSession | null> {
    const fbUser = await this.adapter.getCurrentUser();
    if (!fbUser) {
      this.cachedSession = null;
      return null;
    }

    const res = await this.apiClient.post<WorkerSyncProfileResponse>(
      '/api/auth/sync-profile',
      {},
    );

    const session: AuthSession = {
      email: res.synchronizedEmail,
      status: res.status,
      user: res.user,
      signedInAt: new Date().toISOString(),
      tokenEmail: res.synchronizedEmail,
      emailMismatch: false,
    };

    this.cachedSession = session;
    return session;
  }

  public async refreshSession(): Promise<AuthSession | null> {
    const fbUser = await this.adapter.getCurrentUser();
    return this.initializeFromCurrentUser(fbUser);
  }

  public async signOut(): Promise<void> {
    this.cachedSession = null;
    await this.adapter.signOut();
  }
}
