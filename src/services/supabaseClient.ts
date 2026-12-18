/**
 * Lightweight native-fetch client for Supabase Auth & PostgREST.
 * Works zero-dependency on Cloudflare Pages and local Vite builds.
 */

import type { AgentEvent, ClientTask } from '../types/flashmacro';

const SUPABASE_URL = (import.meta.env?.VITE_SUPABASE_URL as string | undefined)?.trim().replace(/\/+$/, '') || '';
const SUPABASE_ANON_KEY = (import.meta.env?.VITE_SUPABASE_ANON_KEY as string | undefined)?.trim() || '';

export function isSupabaseConfigured(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

function baseHeaders(accessToken?: string): Record<string, string> {
  return {
    apikey: SUPABASE_ANON_KEY,
    Authorization: `Bearer ${accessToken || SUPABASE_ANON_KEY}`,
    'Content-Type': 'application/json',
  };
}

export async function supabaseSignIn(
  email: string,
  password: string,
): Promise<{ ok: boolean; accessToken?: string; user?: { id: string; email: string; role?: string }; error?: string }> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: 'Supabase não configurado.' };
  }
  const resp = await fetch(`${SUPABASE_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: baseHeaders(),
    body: JSON.stringify({ email, password }),
  });
  const data = await resp.json().catch(() => ({}));
  if (!resp.ok || !data?.access_token) {
    return {
      ok: false,
      error: data?.error_description || data?.msg || 'Credenciais inválidas no Supabase.',
    };
  }
  return {
    ok: true,
    accessToken: data.access_token,
    user: {
      id: data.user?.id || 'supabase_user',
      email: data.user?.email || email,
      role: data.user?.role || 'authenticated',
    },
  };
}

export async function supabaseResetPassword(email: string): Promise<{ ok: boolean; error?: string }> {
  if (!isSupabaseConfigured()) {
    return { ok: false, error: 'Supabase não configurado.' };
  }
  const resp = await fetch(`${SUPABASE_URL}/auth/v1/recover`, {
    method: 'POST',
    headers: baseHeaders(),
    body: JSON.stringify({ email }),
  });
  if (!resp.ok) {
    const data = await resp.json().catch(() => ({}));
    return { ok: false, error: data?.msg || 'Falha ao enviar recuperação via Supabase.' };
  }
  return { ok: true };
}

export async function supabaseFetchState(accessToken?: string): Promise<{
  clients: ClientTask[];
  events: AgentEvent[];
  control: Record<string, unknown> | null;
}> {
  const headers = baseHeaders(accessToken);
  const [cRes, eRes, ctlRes] = await Promise.all([
    fetch(`${SUPABASE_URL}/rest/v1/clients?select=*&order=sheet_row.asc`, { headers }),
    fetch(`${SUPABASE_URL}/rest/v1/events?select=*&order=id.desc&limit=150`, { headers }),
    fetch(`${SUPABASE_URL}/rest/v1/agent_control?id=eq.1&select=*`, { headers }),
  ]);

  const clients = cRes.ok ? ((await cRes.json()) as ClientTask[]) : [];
  const events = eRes.ok ? ((await eRes.json()) as AgentEvent[]) : [];
  const ctlRows = ctlRes.ok ? ((await ctlRes.json()) as Record<string, unknown>[]) : [];
  return {
    clients,
    events,
    control: ctlRows[0] ?? null,
  };
}

export async function supabaseUpdateControl(
  patch: Record<string, unknown>,
  accessToken?: string,
): Promise<boolean> {
  if (!isSupabaseConfigured()) return false;
  const resp = await fetch(`${SUPABASE_URL}/rest/v1/agent_control?id=eq.1`, {
    method: 'PATCH',
    headers: { ...baseHeaders(accessToken), Prefer: 'return=minimal' },
    body: JSON.stringify({ ...patch, updated_at: new Date().toISOString() }),
  });
  return resp.ok;
}
