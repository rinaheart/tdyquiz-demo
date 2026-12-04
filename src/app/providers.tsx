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
import { getServices } from '../services/serviceFactory';
import type { AppUser, AuthSession } from '../types/domain';

interface AppContextValue {
  authService: IAuthService;
  dataService: IDataService;
  session: AuthSession | null;
  user: AppUser | null;
  isLoadingAuth: boolean;
  signInDemo: (email: string) => Promise<AuthSession>;
  signOut: () => Promise<void>;
  refreshSession: () => Promise<AuthSession | null>;
  resetDemoData: () => Promise<void>;
}

const AppContext = createContext<AppContextValue | null>(null);

export function AppProviders({ children }: { children: React.ReactNode }) {
  const { authService, dataService } = useMemo(() => getServices(), []);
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
      authService,
      dataService,
      session,
      user: session?.user ?? null,
      isLoadingAuth,
      signInDemo,
      signOut,
      refreshSession,
      resetDemoData,
    }),
    [
      authService,
      dataService,
      session,
      isLoadingAuth,
      signInDemo,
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
