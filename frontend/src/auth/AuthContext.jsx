import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import api from '../api/client';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem('hafisco_token');
    if (!token) {
      setReady(true);
      return undefined;
    }
    let cancelled = false;
    api
      .get('/auth/me')
      .then((res) => {
        if (cancelled) return;
        setUser(res.data);
        localStorage.setItem('hafisco_user', JSON.stringify(res.data));
      })
      .catch(() => {
        localStorage.removeItem('hafisco_token');
        localStorage.removeItem('hafisco_user');
        if (!cancelled) setUser(null);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const onUnauthorized = () => setUser(null);
    window.addEventListener('hafisco-unauthorized', onUnauthorized);
    return () => window.removeEventListener('hafisco-unauthorized', onUnauthorized);
  }, []);

  const value = useMemo(
    () => ({
      user,
      ready,
      canViewCosts: user?.role === 'admin' || user?.role === 'manager',
      async login(username, password) {
        const res = await api.post('/auth/login', { username, password });
        localStorage.setItem('hafisco_token', res.data.token);
        localStorage.setItem('hafisco_user', JSON.stringify(res.data.user));
        setUser(res.data.user);
        return res.data.user;
      },
      async logout() {
        try {
          await api.post('/auth/logout');
        } catch {
          // The local session is cleared either way.
        }
        localStorage.removeItem('hafisco_token');
        localStorage.removeItem('hafisco_user');
        setUser(null);
      },
    }),
    [user, ready]
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
