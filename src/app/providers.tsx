import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react';
import type { IAuthService } from '../services/interfaces/authService';
import type { IDataService } from '../services/interfaces/dataService';
import {
  getServices,
  type AppRuntimeMode,
} from '../services/serviceFactory';
import type { AppUser, AuthSession } from '../types/domain';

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
    []
  );
  const [session, setSession] = useState<AuthSession | null>(null);
  const [isLoadingAuth, setIsLoadingAuth] = useState<boolean>(true);

  const refreshSession = useCallback(async () => {
    const next = await authService.getCurrentSession();
    setSession(next);
    return next;
  }, [authService]);

  useEffect(() => {
    let active = true;
    authService
      .getCurrentSession()
      .then((current) => {
        if (active) {
          setSession(current);
        }
      })
      .catch(() => {
        if (active) {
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
    };
  }, [authService]);

  const signInDemo = useCallback(
    async (email: string) => {
      const next = await authService.signInDemo(email);
      setSession(next);
      return next;
    },
    [authService]
  );

  const signInWithGoogle = useCallback(async () => {
    if (!authService.signInWithGoogle) {
      throw new Error('Phương thức Google Sign-In chưa được cấu hình.');
    }
    const next = await authService.signInWithGoogle();
    setSession(next);
    return next;
  }, [authService]);

  const bootstrapOwner = useCallback(async () => {
    if (!authService.bootstrapOwner) {
      throw new Error('Chức năng khởi tạo Owner chưa được hỗ trợ.');
    }
    const next = await authService.bootstrapOwner();
    setSession(next);
    return next;
  }, [authService]);

  const syncProfileEmail = useCallback(async () => {
    if (!authService.syncProfileEmail) {
      return refreshSession();
    }
    const next = await authService.syncProfileEmail();
    setSession(next);
    return next;
  }, [authService, refreshSession]);

  const signOut = useCallback(async () => {
    await authService.signOut();
    setSession(null);
  }, [authService]);

  const resetDemoData = useCallback(async () => {
    await dataService.resetDemoData();
    const next = await authService.getCurrentSession();
    setSession(next);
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
    ]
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
