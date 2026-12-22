import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import axios, { type AxiosError } from 'axios';

const api = axios.create({ baseURL: import.meta.env.VITE_API_BASE_URL ?? '/api', timeout: 10000 });
const TOKEN_KEY = 'tomato_live_access_token';

export type Profile = { id: string; email: string; role: 'CUSTOMER' | 'RESTAURANT' | 'RIDER' | 'ADMIN'; createdAt: string };
type AuthResponse = { accessToken: string; tokenType: 'Bearer'; expiresIn: string; user: { id: string; email: string; role: Profile['role'] } };
type AuthContextValue = { profile: Profile | null; ready: boolean; login: (email: string, password: string) => Promise<void>; register: (name: string, email: string, password: string, phone?: string) => Promise<void>; logout: () => void };

const AuthContext = createContext<AuthContextValue | null>(null);

async function fetchProfile(token: string): Promise<Profile> {
  const response = await api.get<Profile>('/auth/me', { headers: { Authorization: `Bearer ${token}` } });
  return response.data;
}

function saveSession(response: AuthResponse): Promise<Profile> {
  sessionStorage.setItem(TOKEN_KEY, response.accessToken);
  return fetchProfile(response.accessToken);
}

export function getApiError(error: unknown): string {
  if (axios.isAxiosError(error)) {
    const data = (error as AxiosError<{ message?: string | string[] }>).response?.data;
    const message = data?.message;
    if (Array.isArray(message)) return message.join(' ');
    if (message) return message;
    if (error.code === 'ECONNABORTED' || !error.response) return 'Unable to reach Tomato Live. Check your connection and try again.';
  }
  return 'Something went wrong. Please try again.';
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const token = sessionStorage.getItem(TOKEN_KEY);
    if (!token) { setReady(true); return; }
    fetchProfile(token).then(setProfile).catch(() => {
      sessionStorage.removeItem(TOKEN_KEY);
      setProfile(null);
    }).finally(() => setReady(true));
  }, []);

  const value = useMemo<AuthContextValue>(() => ({
    profile,
    ready,
    async login(email, password) {
      const { data } = await api.post<AuthResponse>('/auth/login', { email, password });
      try { setProfile(await saveSession(data)); } catch (error) { sessionStorage.removeItem(TOKEN_KEY); throw error; }
    },
    async register(name, email, password, phone) {
      const { data } = await api.post<AuthResponse>('/auth/register', { name, email, password, ...(phone ? { phone } : {}) });
      try { setProfile(await saveSession(data)); } catch (error) { sessionStorage.removeItem(TOKEN_KEY); throw error; }
    },
    logout() {
      sessionStorage.removeItem(TOKEN_KEY);
      setProfile(null);
    },
  }), [profile, ready]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('useAuth must be used within AuthProvider');
  return value;
}

export function useRoute() {
  const [path, setPath] = useState(window.location.pathname);
  useEffect(() => {
    const onPopState = () => setPath(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);
  return {
    path,
    navigate(next: string, replace = false) {
      if (replace) window.history.replaceState({}, '', next);
      else window.history.pushState({}, '', next);
      setPath(next);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
  };
}


