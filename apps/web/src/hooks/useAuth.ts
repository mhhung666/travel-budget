'use client';

import { useState, useEffect, useCallback } from 'react';
import { ROUTES } from '@/constants/routes';
import { useTranslations } from 'next-intl';
import type { User } from '@/types';
import { logger } from '@/lib/logger';
import { useLogoutFlow } from '@/hooks/useLogoutFlow';

export interface UseAuthReturn {
  user: User | null;
  loading: boolean;
  error: string | null;
  isAuthenticated: boolean;
  checkAuth: () => Promise<User | null>;
  logout: () => Promise<void>;
}

/**
 * Custom hook for managing authentication state
 *
 * @example
 * function ProfilePage() {
 *   const { user, loading, isAuthenticated, logout } = useAuth();
 *
 *   if (loading) return <CircularProgress />;
 *
 *   if (!isAuthenticated) {
 *     return <Navigate to="/login" />;
 *   }
 *
 *   return (
 *     <div>
 *       <p>Welcome, {user?.display_name}</p>
 *       <Button onClick={logout}>Logout</Button>
 *     </div>
 *   );
 * }
 */
export function useAuth(): UseAuthReturn {
  const tCommon = useTranslations('common');
  const performLogout = useLogoutFlow(tCommon('pendingOfflineLogout'));
  const [user, setUser] = useState<User | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const checkAuth = useCallback(async (): Promise<User | null> => {
    try {
      setLoading(true);
      setError(null);

      const response = await fetch('/api/auth/me');

      if (response.status === 401) {
        setUser(null);
        return null;
      }
      if (!response.ok) throw new Error(`Authentication check failed (${response.status})`);

      const data = await response.json();
      setUser(data.user);
      return data.user;
    } catch (err) {
      const errorMessage = err instanceof Error ? err.message : 'Authentication check failed';
      setError(errorMessage);
      return null;
    } finally {
      setLoading(false);
    }
  }, []);

  const logout = useCallback(async (): Promise<void> => {
    try {
      if (await performLogout()) setUser(null);
    } catch (err) {
      logger.error('Logout failed', err);
    }
  }, [performLogout]);

  // Check auth on mount
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 掛載時抓取登入狀態，為刻意的初始化副作用
    checkAuth();
  }, [checkAuth]);

  return {
    user,
    loading,
    error,
    isAuthenticated: user !== null,
    checkAuth,
    logout,
  };
}

/**
 * Hook that redirects to login if not authenticated
 * Use this on protected pages
 *
 * @example
 * function ProtectedPage() {
 *   const { user, loading } = useRequireAuth();
 *
 *   if (loading) return <CircularProgress />;
 *
 *   return <div>Welcome {user?.display_name}</div>;
 * }
 */
export function useRequireAuth() {
  const auth = useAuth();

  useEffect(() => {
    if (!auth.loading && !auth.error && !auth.isAuthenticated) {
      window.location.assign(ROUTES.LOGIN);
    }
  }, [auth.loading, auth.error, auth.isAuthenticated]);

  return auth;
}
