import type { AppUser, AuthSession } from '../../types/domain';

export interface IAuthService {
  getCurrentSession(): Promise<AuthSession | null>;
  getCurrentUser(): Promise<AppUser | null>;
  signInDemo(email: string): Promise<AuthSession>;
  signInWithGoogle?(): Promise<AuthSession>;
  bootstrapOwner?(): Promise<AuthSession>;
  syncProfileEmail?(): Promise<AuthSession | null>;
  refreshSession(): Promise<AuthSession | null>;
  subscribeAuthState?(
    onChange: (session: AuthSession | null) => void,
  ): () => void;
  signOut(): Promise<void>;
}
