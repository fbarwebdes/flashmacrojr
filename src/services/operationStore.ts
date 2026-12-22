import type { AcsLiveStats, AgentEvent, ClientTask } from '../types/flashmacro';
import type { OperationRecord, OperationSummarySnapshot } from '../types/operation';

const OPERATIONS_STORAGE_KEY = 'trup_operations_v1';
const ACTIVE_OP_STORAGE_KEY = 'trup_active_operation_id_v1';

export function slugifyIspName(name: string): string {
  const cleaned = (name || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned || 'operacao';
}

/**
 * Derive a neutral human-readable ISP label dynamically from an ACS host string
 * without hardcoding any specific ISP name in source code.
 */
export function humanizeHostLabel(hostOrUrl: string): string {
  const host = (hostOrUrl || '')
    .replace(/^https?:\/\//i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '')
    .trim();
  if (!host) return 'Cliente local';
  const sub = host.split('.')[0] || host;
  if (!sub || sub === 'localhost' || /^\d+$/.test(sub)) return host;
  return sub
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export function computeOperationSummary(
  clients: ClientTask[],
  acsStats: AcsLiveStats | null,
): OperationSummarySnapshot {
  let okLocal = 0;
  let semTr069 = 0;
  let inactive = 0;
  for (const c of clients) {
    if (c.agent_status === 'OK' || c.agent_status === 'JA_NO_ACS') okLocal += 1;
    else if (c.agent_status === 'SEM_TR069') semTr069 += 1;
    else if (c.agent_status === 'CONTRATO_INATIVO' || c.agent_status === 'SUSPENSO') inactive += 1;
  }
  const confirmed = acsStats?.totalCpes ?? okLocal;
  const pending = Math.max(0, clients.length - okLocal - semTr069 - inactive);
  return {
    totalBase: clients.length,
    confirmed,
    online: acsStats?.online ?? 0,
    pending,
    semTr069,
  };
}

export function formatExecutableOperationLabel(ispName: string): string {
  const label = (ispName || '').trim() || 'Cliente';
  return `Operação executável — ISP (${label})`;
}

export function loadStoredOperations(): OperationRecord[] {
  try {
    const raw = localStorage.getItem(OPERATIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as OperationRecord[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveStoredOperations(ops: OperationRecord[]): void {
  try {
    // Keep lightweight snapshot for large live-local operation to stay well under localStorage quota
    const compact = ops.map((op) =>
      op.source === 'live-local'
        ? { ...op, clients: op.clients.slice(0, 50), events: op.events.slice(0, 40) }
        : op,
    );
    localStorage.setItem(OPERATIONS_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // Ignore storage quota errors gracefully
  }
}

export function loadActiveOperationId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_OP_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function saveActiveOperationId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_OP_STORAGE_KEY, id);
    else localStorage.removeItem(ACTIVE_OP_STORAGE_KEY);
  } catch {
    // Ignore storage issues
  }
}

export function createOperationRecord(params: {
  ispName: string;
  acsHost?: string;
  tr069Url?: string;
  sheetUrl?: string;
  source?: 'live-local' | 'isolated';
  clients?: ClientTask[];
  events?: AgentEvent[];
  acsStats?: AcsLiveStats | null;
}): OperationRecord {
  const now = new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
  const ispName = params.ispName.trim() || 'Nova operação';
  const clients = params.clients ?? [];
  const acsStats = params.acsStats ?? null;
  return {
    id: `op_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    ispName,
    slug: slugifyIspName(ispName),
    acsHost: (params.acsHost || '').trim(),
    tr069Url: (params.tr069Url || '').trim(),
    sheetUrl: (params.sheetUrl || '').trim(),
    status: 'idle',
    source: params.source ?? 'isolated',
    clients,
    events: params.events ?? [],
    acsStats,
    summary: computeOperationSummary(clients, acsStats),
    createdAt: now,
    lastRunAt: '',
  };
}

