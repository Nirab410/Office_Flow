/** UI fixtures for modules that still use presentation data. Never imported by application code. */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AuthContext } from '../context/AuthContext.jsx';

export function PageTestAuthProvider({ children }) {
  const [currentUser, setCurrentUser] = useState(() => JSON.parse(sessionStorage.getItem('officeflow:demo-session')));
  useEffect(() => {
    if (currentUser) sessionStorage.setItem('officeflow:demo-session', JSON.stringify(currentUser));
    else sessionStorage.removeItem('officeflow:demo-session');
  }, [currentUser]);
  const login = useCallback(user => setCurrentUser({ id: 'test-user', role: 'employee', ...user }), []);
  const logout = useCallback(() => setCurrentUser(null), []);
  const switchRole = useCallback(role => setCurrentUser(user => user && { ...user, role }), []);
  const updateProfile = useCallback(details => setCurrentUser(user => ({ ...user, ...details, id: user.id, role: user.role })), []);
  const value = useMemo(() => ({ currentUser, isAuthenticated: Boolean(currentUser), isLoading: false,
    login, logout, switchRole, updateProfile, canEditProfile: true }),
  [currentUser, login, logout, switchRole, updateProfile]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
