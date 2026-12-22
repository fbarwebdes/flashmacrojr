import type { AcsLiveStats, AgentEvent, ClientTask } from './flashmacro';

export type OperationRunStatus = 'idle' | 'running' | 'paused' | 'completed';

export interface OperationSummarySnapshot {
  totalBase: number;
  confirmed: number;
  online: number;
  pending: number;
  semTr069: number;
}

export interface OperationRecord {
  id: string;
  ispName: string;
  slug: string;
  acsHost: string;
  tr069Url: string;
  sheetUrl: string;
  status: OperationRunStatus;
  /** 'live-local' mirrors the connected local engine for its configured ACS host; 'isolated' keeps its own standalone dataset. */
  source: 'live-local' | 'isolated';
  clients: ClientTask[];
  events: AgentEvent[];
  acsStats: AcsLiveStats | null;
  summary: OperationSummarySnapshot;
  createdAt: string;
  lastRunAt: string;
}

export type PrimarySection =
  | 'overview'
  | 'operation'
  | 'queue'
  | 'blockers'
  | 'reports'
  | 'logs'
  | 'config'
  | 'instructions';

