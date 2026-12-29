import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { authApi } from '../services/authApi';
import type {
  AcceptInvitePayload,
  AuthenticatedTenant,
  AuthenticatedUser,
  AuthResponse,
  LoginPayload,
  SubjectSummary,
} from '../types/auth.types';

const STORAGE_KEY = 'scheduleapp.auth.session';

interface StoredSession {
  accessToken: string;
  expiresAt: string;
  user: AuthenticatedUser;
  tenant: AuthenticatedTenant | null;
  availableTenants: AuthenticatedTenant[];
}

interface AuthContextValue {
  user: AuthenticatedUser | null;
  tenant: AuthenticatedTenant | null;
  availableTenants: AuthenticatedTenant[];
  teacherSubjects: SubjectSummary[];
  accessToken: string | null;
  isAuthenticated: boolean;
  isInitializing: boolean;
  login: (payload: LoginPayload) => Promise<void>;
  acceptInvite: (inviteToken: string, payload: AcceptInvitePayload) => Promise<void>;
  switchTenant: (tenantId: string) => Promise<void>;
  logout: () => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStoredSession(): { session: StoredSession; persistent: boolean } | null {
  for (const [storage, persistent] of [
    [window.localStorage, true],
    [window.sessionStorage, false],
  ] as const) {
    const raw = storage.getItem(STORAGE_KEY);
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw) as StoredSession;
      if (parsed?.accessToken && new Date(parsed.expiresAt).getTime() > Date.now()) {
        return { session: parsed, persistent };
      }
      storage.removeItem(STORAGE_KEY);
    } catch {
      storage.removeItem(STORAGE_KEY);
    }
  }
  return null;
}

function persistSession(response: AuthResponse, rememberMe: boolean) {
  const payload: StoredSession = {
    accessToken: response.accessToken,
    expiresAt: response.expiresAt,
    user: response.user,
    tenant: response.tenant,
    availableTenants: response.availableTenants ?? [],
  };
  window.localStorage.removeItem(STORAGE_KEY);
  window.sessionStorage.removeItem(STORAGE_KEY);

  const target = rememberMe ? window.localStorage : window.sessionStorage;
  target.setItem(STORAGE_KEY, JSON.stringify(payload));
}

function clearStoredSession() {
  window.localStorage.removeItem(STORAGE_KEY);
  window.sessionStorage.removeItem(STORAGE_KEY);
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<StoredSession | null>(null);
  const [teacherSubjects, setTeacherSubjects] = useState<SubjectSummary[]>([]);
  const [isInitializing, setIsInitializing] = useState(true);

  useEffect(() => {
    let active = true;

    async function hydrate() {
      const stored = readStoredSession();
      if (!stored) {
        if (active) setIsInitializing(false);
        return;
      }

      try {
        const profile = await authApi.getCurrentProfile(stored.session.accessToken);
        if (!active) return;

        const refreshed: StoredSession = {
          ...stored.session,
          user: profile.user,
          tenant: profile.tenant,
          availableTenants: profile.availableTenants ?? [],
        };
        setSession(refreshed);
        setTeacherSubjects(profile.teacherSubjects ?? []);
        persistSession(refreshed, stored.persistent);
      } catch {
        clearStoredSession();
        if (active) setSession(null);
      } finally {
        if (active) setIsInitializing(false);
      }
    }

    void hydrate();
    return () => {
      active = false;
    };
  }, []);

  const applyAuthResponse = useCallback(async (response: AuthResponse, rememberMe: boolean) => {
    persistSession(response, rememberMe);
    setSession(response);
    try {
      const profile = await authApi.getCurrentProfile(response.accessToken);
      setTeacherSubjects(profile.teacherSubjects ?? []);
    } catch {
      setTeacherSubjects([]);
    }
  }, []);

  const login = useCallback(
    async (payload: LoginPayload) => {
      const response = await authApi.login(payload);
      await applyAuthResponse(response, payload.rememberMe);
    },
    [applyAuthResponse],
  );

  const acceptInvite = useCallback(
    async (inviteToken: string, payload: AcceptInvitePayload) => {
      const response = await authApi.acceptInvite(inviteToken, payload);
      await applyAuthResponse(response, true);
    },
    [applyAuthResponse],
  );

  const switchTenant = useCallback(
    async (tenantId: string) => {
      if (!session?.accessToken) return;
      const response = await authApi.switchTenant(session.accessToken, tenantId);
      await applyAuthResponse(response, true);
    },
    [session, applyAuthResponse],
  );

  const logout = useCallback(() => {
    clearStoredSession();
    setSession(null);
    setTeacherSubjects([]);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user: session?.user ?? null,
      tenant: session?.tenant ?? null,
      availableTenants: session?.availableTenants ?? [],
      teacherSubjects,
      accessToken: session?.accessToken ?? null,
      isAuthenticated: Boolean(session?.accessToken),
      isInitializing,
      login,
      acceptInvite,
      switchTenant,
      logout,
    }),
    [session, teacherSubjects, isInitializing, login, acceptInvite, switchTenant, logout],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth deve ser utilizado dentro de AuthProvider.');
  }
  return ctx;
}
