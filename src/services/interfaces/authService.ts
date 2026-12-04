import type { AppUser, AuthSession } from '../../types/domain';

export interface IAuthService {
  getCurrentSession(): Promise<AuthSession | null>;
  getCurrentUser(): Promise<AppUser | null>;
  signInDemo(email: string): Promise<AuthSession>;
  refreshSession(): Promise<AuthSession | null>;
  signOut(): Promise<void>;
}
