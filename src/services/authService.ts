/**
 * Camada de autenticação isolada (pronta para migração ao Supabase Auth).
 *
 * Para conectar ao Supabase posteriormente:
 * 1. Instale `@supabase/supabase-js` e crie o client com VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY.
 * 2. Substitua o corpo de `signInWithPassword`, `requestPasswordReset` e `signOut` por:
 *    - `supabase.auth.signInWithPassword({ email, password })`
 *    - `supabase.auth.resetPasswordForEmail(email)`
 *    - `supabase.auth.signOut()`
 */

import {
  isSupabaseConfigured,
  supabaseResetPassword,
  supabaseSignIn,
} from './supabaseClient';

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  role: string;
}

export interface AuthSession {
  user: AuthUser;
  signedInAt: string;
  provider: 'local-preview' | 'supabase';
  remember: boolean;
  accessToken?: string;
}

export interface AuthValidationErrors {
  email?: string;
  password?: string;
}

export interface AuthResult {
  ok: boolean;
  session?: AuthSession;
  error?: string;
  fieldErrors?: AuthValidationErrors;
}

export const AUTH_STORAGE_KEY = 'flashmacrojr_auth_session_v2';

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export function validateLoginCredentials(
  email: string,
  password: string,
): AuthValidationErrors {
  const errors: AuthValidationErrors = {};
  const trimmedEmail = email.trim();

  if (!trimmedEmail) {
    errors.email = 'Informe o e-mail corporativo do operador.';
  } else if (!EMAIL_REGEX.test(trimmedEmail)) {
    errors.email = 'Digite um endereço de e-mail válido (ex: operador@isp-provedor.net.br).';
  }

  if (!password) {
    errors.password = 'Informe sua senha de acesso.';
  } else if (password.length < 6) {
    errors.password = 'A senha deve conter pelo menos 6 caracteres.';
  }

  return errors;
}

export function validateEmailOnly(email: string): string | null {
  const trimmed = email.trim();
  if (!trimmed) {
    return 'Informe o e-mail cadastrado para recuperar a senha.';
  }
  if (!EMAIL_REGEX.test(trimmed)) {
    return 'Digite um endereço de e-mail válido.';
  }
  return null;
}

function deriveOperatorName(email: string): string {
  const local = email.split('@')[0] || 'Operador';
  return local
    .split(/[._-]+/)
    .filter(Boolean)
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
    .join(' ');
}

export function signInWithPassword(
  email: string,
  password: string,
  remember: boolean,
): AuthResult {
  const fieldErrors = validateLoginCredentials(email, password);
  if (fieldErrors.email || fieldErrors.password) {
    return {
      ok: false,
      fieldErrors,
    };
  }

  const normalizedEmail = email.trim().toLowerCase();
  const session: AuthSession = {
    user: {
      id: `op_${normalizedEmail.replace(/[^a-z0-9]/g, '').slice(0, 12) || 'local'}`,
      email: normalizedEmail,
      name: deriveOperatorName(normalizedEmail),
      role: 'Operador NOC',
    },
    signedInAt: new Date().toISOString().slice(0, 19) + 'Z',
    provider: 'local-preview',
    remember,
  };

  return { ok: true, session };
}

export function createDemoSession(): AuthSession {
  return {
    user: {
      id: 'op_demo_isp',
      email: 'operador@isp-provedor.net.br',
      name: 'Operador ISP (provedor)',
      role: 'Operador',
    },
    signedInAt: new Date().toISOString().slice(0, 19) + 'Z',
    provider: 'local-preview',
    remember: true,
  };
}

export function requestPasswordReset(email: string): { ok: boolean; error?: string } {
  const err = validateEmailOnly(email);
  if (err) {
    return { ok: false, error: err };
  }
  return { ok: true };
}

export async function signInWithPasswordAsync(
  email: string,
  password: string,
  remember: boolean,
): Promise<AuthResult> {
  const fieldErrors = validateLoginCredentials(email, password);
  if (fieldErrors.email || fieldErrors.password) {
    return { ok: false, fieldErrors };
  }

  if (isSupabaseConfigured()) {
    const res = await supabaseSignIn(email.trim().toLowerCase(), password);
    if (!res.ok || !res.user) {
      return { ok: false, error: res.error || 'Falha no login Supabase.' };
    }
    return {
      ok: true,
      session: {
        user: {
          id: res.user.id,
          email: res.user.email,
          name: deriveOperatorName(res.user.email),
          role: res.user.role || 'Operador NOC',
        },
        signedInAt: new Date().toISOString().slice(0, 19) + 'Z',
        provider: 'supabase',
        remember,
        accessToken: res.accessToken,
      },
    };
  }

  return signInWithPassword(email, password, remember);
}

export async function requestPasswordResetAsync(
  email: string,
): Promise<{ ok: boolean; error?: string }> {
  const err = validateEmailOnly(email);
  if (err) return { ok: false, error: err };
  if (isSupabaseConfigured()) {
    return supabaseResetPassword(email.trim().toLowerCase());
  }
  return { ok: true };
}

export function loadStoredSession(): AuthSession | null {
  try {
    const raw =
      localStorage.getItem(AUTH_STORAGE_KEY) ||
      sessionStorage.getItem(AUTH_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AuthSession;
    if (!parsed?.user?.email) return null;
    return parsed;
  } catch {
    return null;
  }
}

export function persistSession(session: AuthSession): void {
  try {
    const serialized = JSON.stringify(session);
    if (session.remember) {
      localStorage.setItem(AUTH_STORAGE_KEY, serialized);
      sessionStorage.removeItem(AUTH_STORAGE_KEY);
    } else {
      sessionStorage.setItem(AUTH_STORAGE_KEY, serialized);
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  } catch {
    // Ignore storage unavailability
  }
}

export function clearStoredSession(): void {
  try {
    localStorage.removeItem(AUTH_STORAGE_KEY);
    sessionStorage.removeItem(AUTH_STORAGE_KEY);
  } catch {
    // Ignore storage unavailability
  }
}
