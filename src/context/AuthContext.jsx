/**
 * AuthContext.jsx — Presentation session and role state for the demo.
 *
 * Holds the "signed-in" identity, exposes login/logout, the demo role switch
 * and profile updates, and keeps the identity reconciled with the managed user
 * roster. This is NOT real authentication: there is no server, no token, and no
 * password verification here. Real auth belongs on the future REST API.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';

/** Canonical role identifiers used across the app and route guards. */
export const ROLES = {
  EMPLOYEE: 'employee',
  MANAGER: 'manager',
  HR: 'hr',
  ADMIN: 'admin',
};

/** Human-readable labels for each role, keyed by role id. */
export const ROLE_LABELS = {
  [ROLES.EMPLOYEE]: 'Employee',
  [ROLES.MANAGER]: 'Manager',
  [ROLES.HR]: 'HR Officer',
  [ROLES.ADMIN]: 'Administrator',
};

const AuthContext = createContext(null);

/**
 * Provide the demo session to the component tree.
 *
 * @param {{ children: JSX.Element }} props
 * @param {JSX.Element} props.children - The subtree that can read the session.
 * @returns {JSX.Element} Context provider.
 */
export function AuthProvider({ children }) {
  // This is a presentation session, not a server-authenticated identity.
  const [currentUser, setCurrentUser] = useState(() => {
    try {
      const user = JSON.parse(sessionStorage.getItem('officeflow:demo-session'));
      return user && typeof user.id === 'string' && typeof user.name === 'string' && ROLE_LABELS[user.role]
        ? { ...user }
        : null;
    } catch {
      return null;
    }
  });

  // Mirror the session into sessionStorage so a refresh keeps the demo signed in.
  useEffect(() => {
    try {
      if (currentUser) sessionStorage.setItem('officeflow:demo-session', JSON.stringify(currentUser));
      else sessionStorage.removeItem('officeflow:demo-session');
    } catch {
      // Continue in memory when browser storage is unavailable.
    }
  }, [currentUser]);

  // Reconcile the signed-in identity with the managed roster: sign out when the
  // account is deactivated, and adopt role/field edits made elsewhere.
  useEffect(() => {
    let previousUsers = [];
    try { previousUsers = JSON.parse(localStorage.getItem('officeflow:users')) ?? []; } catch { /* Demo fallback. */ }
    const reconcile = (users, initial = false) => {
      if (!Array.isArray(users)) return;
      setCurrentUser((user) => {
        if (!user) return user;
        const managed = users.find((item) => item.id === user.id);
        // Deactivated account: end the session.
        if (managed?.active === false) return null;
        if (!managed || initial) return user;
        // Adopt roster edits, but only apply a managed role change when it differs
        // from the role we last saw, so an explicit demo switch is not clobbered.
        const oldRole = previousUsers.find((item) => item.id === user.id)?.role;
        const { password: _password, ...safe } = managed;
        return { ...user, ...safe, role: oldRole && oldRole !== managed.role ? managed.role : user.role };
      });
      previousUsers = users;
    };
    reconcile(previousUsers, true);
    const receive = (event) => {
      if (event.type === 'officeflow:state-change') {
        if (event.detail.key === 'officeflow:users') reconcile(event.detail.value);
      } else if (event.key === 'officeflow:users') {
        try { reconcile(JSON.parse(event.newValue)); } catch { /* Ignore invalid external data. */ }
      }
    };
    window.addEventListener('officeflow:state-change', receive);
    window.addEventListener('storage', receive);
    return () => {
      window.removeEventListener('officeflow:state-change', receive);
      window.removeEventListener('storage', receive);
    };
  }, []);

  /**
   * Establish a demo session from a demo-user object, filling in defaults.
   * @param {{ id?: string, name: string, email?: string, role?: string }} user
   * @returns {void}
   */
  const login = useCallback((user) => {
    setCurrentUser({
      ...user,
      id: user.id ?? 'demo-user',
      name: user.name,
      email: user.email,
      role: user.role ?? ROLES.EMPLOYEE,
    });
  }, []);

  /** End the demo session. */
  const logout = useCallback(() => setCurrentUser(null), []);

  /**
   * Change the presentation role without signing out. No-op for unknown roles.
   * @param {string} role - One of the ROLES values.
   * @returns {void}
   */
  const switchRole = useCallback((role) => {
    if (!currentUser || !ROLE_LABELS[role]) return;
    setCurrentUser((user) => ({ ...user, role }));
  }, [currentUser]);

  /**
   * Merge profile details onto the current identity, ignoring undefined fields.
   * @param {Object} details - Subset of { name, email, department, phone, emergencyContact, address }.
   * @returns {void}
   */
  const updateProfile = useCallback((details) => {
    const { name, email, department, phone, emergencyContact, address } = details;
    const safe = Object.fromEntries(Object.entries({ name, email, department, phone, emergencyContact, address }).filter(([, value]) => value !== undefined));
    setCurrentUser((user) => user ? { ...user, ...safe } : user);
  }, []);

  const value = useMemo(
    () => ({ currentUser, isAuthenticated: Boolean(currentUser), login, logout, switchRole, updateProfile }),
    [currentUser, login, logout, switchRole, updateProfile],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/**
 * Access the demo session from context.
 * @returns {Object} The auth context value.
 * @throws {Error} When used outside an <AuthProvider>.
 */
export function useAuth() {
  const context = useContext(AuthContext);

  if (!context) {
    throw new Error('useAuth must be used inside an AuthProvider');
  }

  return context;
}
