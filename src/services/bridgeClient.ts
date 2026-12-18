/**
 * HTTP client connecting FlashMacroJr UI to the local Python backend bridge (127.0.0.1:8787).
 */

import type {
  AgentConfigState,
  AgentEvent,
  AgentStatus,
  ClientTask,
  DaemonState,
} from '../types/flashmacro';

export interface BridgeStatePayload {
  clients: ClientTask[];
  events: AgentEvent[];
  daemon: DaemonState;
  config: AgentConfigState;
  summary: Record<string, number>;
}

function normalizeBase(baseUrl: string): string {
  const cleaned = (baseUrl || 'http://127.0.0.1:8787').trim().replace(/\/+$/, '');
  return cleaned || 'http://127.0.0.1:8787';
}

export async function fetchBridgeState(baseUrl: string): Promise<BridgeStatePayload> {
  const resp = await fetch(`${normalizeBase(baseUrl)}/api/state`, {
    method: 'GET',
    headers: { Accept: 'application/json' },
  });
  if (!resp.ok) {
    throw new Error(`Bridge HTTP ${resp.status}`);
  }
  return (await resp.json()) as BridgeStatePayload;
}

export async function bridgeStartDaemon(
  baseUrl: string,
  opts: { retryOffline?: boolean; dryRun?: boolean; workers?: number } = {},
): Promise<{ ok: boolean; output?: string; daemon?: DaemonState }> {
  const resp = await fetch(`${normalizeBase(baseUrl)}/api/daemon/start`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(opts),
  });
  return (await resp.json()) as { ok: boolean; output?: string; daemon?: DaemonState };
}

export async function bridgeStopDaemon(
  baseUrl: string,
): Promise<{ ok: boolean; output?: string; daemon?: DaemonState }> {
  const resp = await fetch(`${normalizeBase(baseUrl)}/api/daemon/stop`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  return (await resp.json()) as { ok: boolean; output?: string; daemon?: DaemonState };
}

export async function bridgeVerifyAcs(baseUrl: string): Promise<{ ok: boolean; message?: string }> {
  const resp = await fetch(`${normalizeBase(baseUrl)}/api/daemon/verify-acs`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  return (await resp.json()) as { ok: boolean; message?: string };
}

export async function bridgeRunNext(baseUrl: string): Promise<{ ok: boolean; message?: string }> {
  const resp = await fetch(`${normalizeBase(baseUrl)}/api/daemon/run-next`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}',
  });
  return (await resp.json()) as { ok: boolean; message?: string };
}

export async function bridgeRunClient(
  baseUrl: string,
  clientName: string,
): Promise<{ ok: boolean; message?: string }> {
  const resp = await fetch(`${normalizeBase(baseUrl)}/api/daemon/run-client`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientName }),
  });
  return (await resp.json()) as { ok: boolean; message?: string };
}

export async function bridgeSyncSheet(
  baseUrl: string,
  payload: { csvText?: string; googleSheetUrl?: string },
): Promise<{ ok: boolean; inserted?: number; updated?: number }> {
  const resp = await fetch(`${normalizeBase(baseUrl)}/api/sync`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  return (await resp.json()) as { ok: boolean; inserted?: number; updated?: number };
}

export async function bridgeUpdateStatus(
  baseUrl: string,
  clientId: number,
  status: AgentStatus,
  acsStatus?: string,
): Promise<void> {
  await fetch(`${normalizeBase(baseUrl)}/api/clients/${clientId}/status`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ status, acsStatus }),
  });
}

export async function bridgeUpdateNote(
  baseUrl: string,
  clientId: number,
  note: string,
): Promise<void> {
  await fetch(`${normalizeBase(baseUrl)}/api/clients/${clientId}/note`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note }),
  });
}

export async function bridgeSaveConfig(
  baseUrl: string,
  config: AgentConfigState,
): Promise<{ ok: boolean; config?: AgentConfigState }> {
  const resp = await fetch(`${normalizeBase(baseUrl)}/api/config`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(config),
  });
  return (await resp.json()) as { ok: boolean; config?: AgentConfigState };
}

export function bridgeExportUrl(baseUrl: string): string {
  return `${normalizeBase(baseUrl)}/api/export`;
}
