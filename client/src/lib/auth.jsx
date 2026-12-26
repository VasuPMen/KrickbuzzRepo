import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { api, getToken, setToken, storage } from './api.js';

const AuthContext = createContext(null);
const USER_KEY = 'kb:user';

export function AuthProvider({ children }) {
  const [user, setUser] = useState(() => (getToken() ? storage.get(USER_KEY) : null));

  const remember = useCallback((next, token) => {
    if (token !== undefined) setToken(token);
    if (next) storage.set(USER_KEY, next);
    else storage.remove(USER_KEY);
    setUser(next);
  }, []);

  // The saved user is only for a fast first paint; the server decides who this is.
  useEffect(() => {
    if (!getToken()) return;
    api('/auth/me')
      .then((res) => remember(res.user))
      .catch((err) => { if (err.status === 401) remember(null, null); });
  }, [remember]);

  const value = useMemo(() => ({
    user,
    async submit(mode, form) {
      const res = await api(`/auth/${mode}`, { method: 'POST', body: form });
      remember(res.user, res.token);
    },
    logout: () => remember(null, null),
  }), [user, remember]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
