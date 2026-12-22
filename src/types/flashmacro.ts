export type AgentStatus =
  | 'PENDING'
  | 'AGUARDANDO_ACS'
  | 'OK'
  | 'JA_NO_ACS'
  | 'DRY_RUN_OK'
  | 'OFFLINE'
  | 'TIMEOUT_ACS'
  | 'UNREACHABLE'
  | 'AUTH_FAILED'
  | 'SEM_SENHA_SGP'
  | 'SEM_TR069'
  | 'UNSUPPORTED_UI'
  | 'SUSPENSO'
  | 'CONTRATO_INATIVO'
  | 'ERRO_SGP'
  | 'ERRO_CPE';

export type StatusGroup =
  | 'all'
  | 'completed'
  | 'awaiting_acs'
  | 'pending'
  | 'retryable'
  | 'errors'
  | 'skipped';

export interface ClientTask {
  id: number;
  sheet_row: number;
  client_name: string;
  contract_status: string;
  sheet_mark: string;
  sheet_note: string;
  agent_status: AgentStatus;
  pppoe_user: string;
  cpe_ip: string;
  cpe_port: number | null;
  cpe_mac: string;
  cpe_model: string;
  acs_status: string;
  attempts: number;
  last_error: string;
  updated_at: string;
}

export interface AgentEvent {
  id: number;
  client_name: string;
  event_type: string;
  detail: string;
  created_at: string;
}

export interface AgentConfigState {
  sshHost: string;
  sshPort: number;
  sshUser: string;
  socksHost: string;
  socksPort: number;
  sgpUrl: string;
  sgpUser: string;
  sgpCdpUrl: string;
  acsUrl: string;
  acsTr069Url: string;
  acsUser: string;
  tr069AcsUsername: string;
  tr069ConnreqUsername: string;
  tr069InformInterval: number;
  googleSheetUrl: string;
  activeHours: string;
  timezone: string;
  cpePorts: string;
  acsWaitTimeoutSec: number;
  acsPollIntervalSec: number;
  interCpeJitterMinSec: number;
  interCpeJitterMaxSec: number;
  maxWorkers?: number;
  verifyImmediately: boolean;
  autoUnlockOntDom: boolean;
  dryRun: boolean;
  geminiModel: string;
  llmBaseUrl: string;
  llmModel: string;
  apiBridgeUrl: string;
}

export interface DaemonState {
  running: boolean;
  pid: number | null;
  stopFlag: boolean;
  retryOffline: boolean;
  tunnelConnected: boolean;
  sgpSessionValid: boolean;
  lastSyncAt: string;
  lastSweepAt: string;
  activeClientName: string | null;
  currentStepLabel: string;
}

export interface AnlixModelEntry {
  model: string;
  hardware_version: string;
  firmware: string;
  manual_url: string;
}

export interface AnlixCatalog {
  source: string;
  unsupported_known_models: string[];
  brands: Record<string, AnlixModelEntry[]>;
}

export interface FlatCatalogModel extends AnlixModelEntry {
  brand: string;
  driver: 'IntelbrasW5Driver' | 'ZTEF670Driver' | 'TPLinkTR069Driver' | 'IntelligentFallback';
  driverLabel: string;
}

export interface SyncSheetResult {
  clients: ClientTask[];
  totalRows: number;
  uniqueClients: number;
  inserted: number;
  updated: number;
}

export interface AcsLiveStats {
  totalCpes: number | null;
  online: number | null;
  unstable: number | null;
  offline: number | null;
  acsHost: string;
  syncedAt: string;
  syncing: boolean;
  error?: string;
}

export interface AgentLogEntry {
  lineNumber: number;
  timestamp: string;
  level: string;
  source: string;
  worker: string;
  category: 'SAVED' | 'OK' | 'SGP' | 'ACS' | 'CPE' | 'SYSTEM' | 'WARN' | 'ERROR' | 'INFO';
  acsStatusPill?: 'ATIVO' | 'AGUARDANDO' | 'INATIVO' | 'INFO';
  summary: string;
  raw: string;
}

export interface AgentLogsPayload {
  entries: AgentLogEntry[];
  totalLines: number;
  logPath: string;
  updatedAt: string;
}

export type ForceMode = 'multi' | 'multicontract' | 'hard' | 'full' | 'quick' | 'wave3' | 'drivers';

export type ForceScope = 'non_ok' | 'actionable' | 'offline_unreachable';

export interface ForceStrategyOptions {
  connReq7547: boolean;
  extendedPorts: boolean;
  extendedPasswords: boolean;
  nudgeIntelbras: boolean;
  multiContracts: boolean;
}

export interface ForceStartOptions {
  mode: ForceMode;
  workers: number;
  scope?: ForceScope;
  strategies?: ForceStrategyOptions;
  switchFromDaemon?: boolean;
}

export interface ForceSummary {
  finishedAt?: string;
  mode?: ForceMode;
  acsBefore?: { totalCpes?: number | null; online?: number | null; unstable?: number | null; offline?: number | null };
  acsAfter?: { totalCpes?: number | null; online?: number | null; unstable?: number | null; offline?: number | null };
  deltaRealAcs?: number;
  sheetClientsConfirmedInRealAcs?: number;
  uniqueMacsInRealAcs?: number;
  duplicateMacsInRealAcs?: number;
  savedDuringForce?: Array<{ client: string; ip: string; model: string }>;
  finalDbStatusCounts?: Record<string, number>;
}

export interface ForceState {
  running: boolean;
  pid: number | null;
  stopFlag: boolean;
  mode: ForceMode;
  activeClientName: string | null;
  currentStepLabel: string;
  lastSummary?: ForceSummary | null;
}

export type ActiveTab = 'overview' | 'queue' | 'logs' | 'events' | 'config' | 'instructions';
