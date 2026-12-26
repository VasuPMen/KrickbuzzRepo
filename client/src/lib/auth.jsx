import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, storage } from './api.js';

const AuthContext = createContext(null);
const USER_KEY = 'kb:user';
const LEAVING_KEY = 'kb:leaving'; // logged out here, but the server has not been told yet

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => storage.get(USER_KEY));

  const remember = useCallback((next) => {
    if (next) storage.set(USER_KEY, next);
    else storage.remove(USER_KEY);
    setUser(next);
  }, []);

  /** Ends the session on the server. With no connection it is tried again as soon as there is one. */
  const leave = useCallback(() => {
    if (!storage.get(LEAVING_KEY)) return;
    api('/auth/logout', { method: 'POST' }).then(() => storage.remove(LEAVING_KEY)).catch(() => {});
  }, []);

  // The saved user is only for a fast first paint; the server decides who this is.
  useEffect(() => {
    storage.remove('kb:token'); // where earlier versions kept the login
    if (storage.get(LEAVING_KEY)) leave();
    else if (storage.get(USER_KEY)) api('/auth/me').then((res) => remember(res.user)).catch(() => {});

    const ended = () => remember(null);
    const elsewhere = (e) => { if (e.key === USER_KEY) setUser(storage.get(USER_KEY)); }; // another tab
    window.addEventListener('kb:logged-out', ended);
    window.addEventListener('storage', elsewhere);
    window.addEventListener('online', leave);
    return () => {
      window.removeEventListener('kb:logged-out', ended);
      window.removeEventListener('storage', elsewhere);
      window.removeEventListener('online', leave);
    };
  }, [remember, leave]);

  const value = useMemo(() => ({
    user,
    async submit(mode, form) {
      const res = await api(`/auth/${mode}`, { method: 'POST', body: form });
      storage.remove(LEAVING_KEY);
      remember(res.user);
    },
    logout() {
      remember(null);
      storage.set(LEAVING_KEY, true);
      leave();
    },
  }), [user, remember, leave]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
