import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import type { IAuthService } from '../services/interfaces/authService';
import type { IDataService } from '../services/interfaces/dataService';
import {
  getServices,
  type AppRuntimeMode,
} from '../services/serviceFactory';
import type { AppUser, AuthSession } from '../types/domain';
import { clearUserPendingResponses } from '../utils/autosaveQueue';

interface AppContextValue {
  mode: AppRuntimeMode;
  isDemoMode: boolean;
  authService: IAuthService;
  dataService: IDataService;
  session: AuthSession | null;
  user: AppUser | null;
  isLoadingAuth: boolean;
  signInDemo: (email: string) => Promise<AuthSession>;
  signInWithGoogle: () => Promise<AuthSession>;
  bootstrapOwner: () => Promise<AuthSession>;
  syncProfileEmail: () => Promise<AuthSession | null>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<AuthSession | null>;
  resetDemoData: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProviders({ children }: { children: React.ReactNode }) {
  const { mode, isDemoMode, authService, dataService } = useMemo(
    () => getServices(),
    [],
  );
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLoadingAuth, setIsLoadingAuth] = useState<boolean>(true);
  const authEpochRef = useRef<number>(0);
  const prevUserIdRef = useRef<string | null>(null);

  useEffect(() => {
    const nextUserId = session?.user?.id ?? null;
    const prevUserId = prevUserIdRef.current;
    if (prevUserId && prevUserId !== nextUserId) {
      void clearUserPendingResponses(prevUserId);
    }
    prevUserIdRef.current = nextUserId;
  }, [session?.user?.id]);

  const refreshSession = useCallback(async () => {
    const epoch = ++authEpochRef.current;
    const next = await authService.refreshSession();
    if (epoch === authEpochRef.current) {
      setSession(next);
    }
    return next;
  }, [authService]);

  useEffect(() => {
    let active = true;
    const epoch = ++authEpochRef.current;

    const unsubscribe = authService.subscribeAuthState
      ? authService.subscribeAuthState((nextSession) => {
          if (!active) return;
          authEpochRef.current += 1;
          setSession(nextSession);
          setIsLoadingAuth(false);
        })
      : undefined;

    authService
      .getCurrentSession()
      .then((current) => {
        if (active && epoch === authEpochRef.current) {
          setSession(current);
        }
      })
      .catch(() => {
        if (active && epoch === authEpochRef.current) {
          setSession(null);
        }
      })
      .finally(() => {
        if (active) {
          setIsLoadingAuth(false);
        }
      });

    return () => {
      active = false;
      unsubscribe?.();
    };
  }, [authService]);

  const signInDemo = useCallback(
    async (email: string) => {
      const epoch = ++authEpochRef.current;
      const next = await authService.signInDemo(email);
      if (epoch === authEpochRef.current) {
        setSession(next);
      }
      return next;
    },
    [authService],
  );

  const signInWithGoogle = useCallback(async () => {
    if (!authService.signInWithGoogle) {
      throw new Error('Phương thức Google Sign-In chưa được cấu hình.');
    }
    const epoch = ++authEpochRef.current;
    const next = await authService.signInWithGoogle();
    if (epoch === authEpochRef.current) {
      setSession(next);
    }
    return next;
  }, [authService]);

  const bootstrapOwner = useCallback(async () => {
    if (!authService.bootstrapOwner) {
      throw new Error('Chức năng khởi tạo Owner chưa được hỗ trợ.');
    }
    const epoch = ++authEpochRef.current;
    const next = await authService.bootstrapOwner();
    if (epoch === authEpochRef.current) {
      setSession(next);
    }
    return next;
  }, [authService]);

  const syncProfileEmail = useCallback(async () => {
    if (!authService.syncProfileEmail) {
      return refreshSession();
    }
    const epoch = ++authEpochRef.current;
    const next = await authService.syncProfileEmail();
    if (epoch === authEpochRef.current) {
      setSession(next);
    }
    return next;
  }, [authService, refreshSession]);

  const signOut = useCallback(async () => {
    const currentUserId = session?.user?.id ?? prevUserIdRef.current;
    authEpochRef.current += 1;
    if (currentUserId) {
      await clearUserPendingResponses(currentUserId);
    }
    await authService.signOut();
    setSession(null);
  }, [authService, session?.user?.id]);

  const resetDemoData = useCallback(async () => {
    const epoch = ++authEpochRef.current;
    await dataService.resetDemoData();
    const next = await authService.getCurrentSession();
    if (epoch === authEpochRef.current) {
      setSession(next);
    }
  }, [authService, dataService]);

  const value = useMemo<AppContextValue>(
    () => ({
      mode,
      isDemoMode,
      authService,
      dataService,
      session,
      user: session?.user ?? null,
      isLoadingAuth,
      signInDemo,
      signInWithGoogle,
      bootstrapOwner,
      syncProfileEmail,
      signOut,
      refreshSession,
      resetDemoData,
    }),
    [
      mode,
      isDemoMode,
      authService,
      dataService,
      session,
      isLoadingAuth,
      signInDemo,
      signInWithGoogle,
      bootstrapOwner,
      syncProfileEmail,
      signOut,
      refreshSession,
      resetDemoData,
    ],
  );

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useAppServices(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) {
    throw new Error('useAppServices must be used inside AppProviders.');
  }
  return ctx;
}
