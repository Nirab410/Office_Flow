/** Server-verified identity. Browser storage and presentation data never grant access. */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { authApi } from '../services/authApi.js';

export const ROLES = { EMPLOYEE: 'employee', MANAGER: 'manager', HR: 'hr', ADMIN: 'admin' };
export const ROLE_LABELS = { employee: 'Employee', manager: 'Manager', hr: 'HR Officer', admin: 'Administrator' };
export const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(null);
  const [isLoading, setIsLoading] = useState(true);
  const [authError, setAuthError] = useState('');
  const mounted = useRef(false);
  const revision = useRef(0);
  const changingSession = useRef(false);

  const recheckSession = useCallback(async (showLoading = false) => {
    if (changingSession.current) return;
    const version = ++revision.current;
    if (showLoading) setIsLoading(true);
    try {
      const user = await authApi.loadSession();
      if (mounted.current && version === revision.current) {
        setCurrentUser(user);
        setAuthError('');
      }
    } catch {
      if (mounted.current && version === revision.current) {
        setAuthError('We could not check your session. Check that the API server is running, then try again.');
      }
    } finally {
      if (mounted.current && version === revision.current) setIsLoading(false);
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    try { sessionStorage.removeItem('officeflow:demo-session'); } catch { /* Storage is optional. */ }
    recheckSession(true);
    const check = () => {
      if (document.visibilityState !== 'hidden') recheckSession();
    };
    window.addEventListener('focus', check);
    document.addEventListener('visibilitychange', check);
    const timer = setInterval(check, 60_000);
    return () => {
      mounted.current = false;
      revision.current++;
      clearInterval(timer);
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', check);
    };
  }, [recheckSession]);

  const login = useCallback(async ({ email, password }) => {
    changingSession.current = true;
    const version = ++revision.current;
    try {
      const user = await authApi.login({ email, password });
      if (mounted.current && version === revision.current) {
        setCurrentUser(user);
        setIsLoading(false);
        setAuthError('');
      }
      return user;
    } finally { changingSession.current = false; }
  }, []);

  const logout = useCallback(async () => {
    changingSession.current = true;
    const version = ++revision.current;
    try {
      await authApi.logout();
      if (mounted.current && version === revision.current) {
        setCurrentUser(null);
        setIsLoading(false);
        setAuthError('');
      }
    } finally { changingSession.current = false; }
  }, []);

  const value = useMemo(() => ({ currentUser, isAuthenticated: Boolean(currentUser), isLoading,
    authError, recheckSession, login, logout, canEditProfile: false }),
  [currentUser, isLoading, authError, recheckSession, login, logout]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth must be used inside an AuthProvider');
  return context;
}
