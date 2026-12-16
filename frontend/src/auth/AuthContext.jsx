import { createContext, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'firebase/auth';
import { doc, getDoc } from 'firebase/firestore';
import { auth, db, firebaseReady, staffEmail } from '../firebase';
import { setSession } from '../api/session';

const AuthContext = createContext(null);

function profileFrom(data) {
  return {
    id: data.id,
    full_name: data.full_name,
    username: data.username,
    role: data.role,
  };
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!auth || !db) {
      setReady(true);
      return undefined;
    }
    return onAuthStateChanged(auth, async (firebaseUser) => {
      if (!firebaseUser) {
        setSession(null);
        setUser(null);
        setReady(true);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'users', firebaseUser.uid));
        if (!snap.exists() || snap.data().is_active === false) {
          setSession(null);
          setUser(null);
        } else {
          const profile = profileFrom(snap.data());
          setSession(profile);
          setUser(profile);
        }
      } catch {
        setSession(null);
        setUser(null);
      } finally {
        setReady(true);
      }
    });
  }, []);

  useEffect(() => {
    const onUnauthorized = () => {
      setSession(null);
      setUser(null);
    };
    window.addEventListener('hafisco-unauthorized', onUnauthorized);
    return () => window.removeEventListener('hafisco-unauthorized', onUnauthorized);
  }, []);

  const value = useMemo(
    () => ({
      user,
      ready,
      canViewCosts: user?.role === 'admin' || user?.role === 'manager',
      async login(username, password) {
        if (!firebaseReady || !auth || !db) {
          throw new Error('Firebase is not configured yet. Add the web app config and reload.');
        }
        try {
          const cred = await signInWithEmailAndPassword(auth, staffEmail(username), password);
          const snap = await getDoc(doc(db, 'users', cred.user.uid));
          if (!snap.exists() || snap.data().is_active === false) {
            await signOut(auth);
            throw new Error('Username or password is incorrect');
          }
          const profile = profileFrom(snap.data());
          setSession(profile);
          setUser(profile);
          return profile;
        } catch (err) {
          if (err.message === 'Username or password is incorrect') throw err;
          if (
            err.code === 'auth/invalid-credential'
            || err.code === 'auth/user-not-found'
            || err.code === 'auth/wrong-password'
            || err.code === 'auth/invalid-email'
          ) {
            throw new Error('Username or password is incorrect');
          }
          throw new Error(err.message || 'Could not sign in');
        }
      },
      async logout() {
        if (auth) {
          try {
            await signOut(auth);
          } catch {
            // The local session is cleared either way.
          }
        }
        setSession(null);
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
