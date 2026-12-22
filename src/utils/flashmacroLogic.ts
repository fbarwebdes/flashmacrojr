import type {
  AgentConfigState,
  AgentStatus,
  AnlixCatalog,
  ClientTask,
  FlatCatalogModel,
  StatusGroup,
  SyncSheetResult,
} from '../types/flashmacro';

export const TERMINAL_OK_STATUSES: ReadonlySet<AgentStatus> = new Set([
  'OK',
  'JA_NO_ACS',
  'DRY_RUN_OK',
]);

export const RETRYABLE_STATUSES: ReadonlySet<AgentStatus> = new Set([
  'OFFLINE',
  'AGUARDANDO_ACS',
  'TIMEOUT_ACS',
]);

export const ERROR_STATUSES: ReadonlySet<AgentStatus> = new Set([
  'UNREACHABLE',
  'AUTH_FAILED',
  'SEM_SENHA_SGP',
  'UNSUPPORTED_UI',
  'ERRO_SGP',
  'ERRO_CPE',
]);

export const SKIPPED_STATUSES: ReadonlySet<AgentStatus> = new Set([
  'SEM_TR069',
  'SUSPENSO',
  'CONTRATO_INATIVO',
]);

export const UNSUPPORTED_MODEL_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: 'RF301K', regex: /\bRF\s*-?\s*301K\b/i },
  { label: 'TP-Link Archer C50', regex: /\b(?:Archer\s*)?C50\b/i },
];

export interface StatusPresentation {
  label: string;
  tone: 'success' | 'warning' | 'danger' | 'neutral' | 'info';
  shortDescription: string;
}

export const STATUS_META: Record<AgentStatus, StatusPresentation> = {
  OK: {
    label: 'Ativo no ACS',
    tone: 'success',
    shortDescription: 'Roteador configurado e confirmado online no Flashman ACS',
  },
  JA_NO_ACS: {
    label: 'Ativo no ACS (prévio)',
    tone: 'success',
    shortDescription: 'O cliente já estava online e configurado no Flashman',
  },
  DRY_RUN_OK: {
    label: 'Teste aprovado',
    tone: 'info',
    shortDescription: 'Verificado em modo teste sem alterar o roteador',
  },
  AGUARDANDO_ACS: {
    label: 'Salvo · Aguardando ACS',
    tone: 'warning',
    shortDescription: 'Configuração TR-069 salva; aguardando confirmação no Flashman',
  },
  PENDING: {
    label: 'Na fila',
    tone: 'neutral',
    shortDescription: 'Aguardando a vez para ser processado',
  },
  OFFLINE: {
    label: 'Não Ativo · Offline',
    tone: 'warning',
    shortDescription: 'Cliente sem conexão ativa no Radius no momento da consulta',
  },
  TIMEOUT_ACS: {
    label: 'Salvo · Aguardando ACS',
    tone: 'warning',
    shortDescription: 'Configurado, mas ainda não apareceu no Flashman',
  },
  UNREACHABLE: {
    label: 'Não Ativo · Sem porta WAN',
    tone: 'danger',
    shortDescription: 'O roteador não respondeu nas portas remotas configuradas',
  },
  AUTH_FAILED: {
    label: 'Não Ativo · Senha recusada',
    tone: 'danger',
    shortDescription: 'As senhas cadastradas no SGP não abriram o roteador',
  },
  SEM_SENHA_SGP: {
    label: 'Não Ativo · Sem senha SGP',
    tone: 'danger',
    shortDescription: 'Nenhuma senha do roteador encontrada no cadastro do SGP',
  },
  UNSUPPORTED_UI: {
    label: 'Modelo ainda não aprovado',
    tone: 'danger',
    shortDescription: 'Interface do roteador ainda não homologada na automação',
  },
  ERRO_SGP: {
    label: 'Erro ao consultar SGP',
    tone: 'danger',
    shortDescription: 'Não foi possível buscar os dados do cliente no SGP',
  },
  ERRO_CPE: {
    label: 'Falha no roteador',
    tone: 'danger',
    shortDescription: 'Ocorreu uma falha inesperada ao configurar o roteador',
  },
  SEM_TR069: {
    label: 'Modelo incompatível',
    tone: 'neutral',
    shortDescription: 'Equipamento sem suporte para configuração remota',
  },
  SUSPENSO: {
    label: 'Contrato suspenso',
    tone: 'neutral',
    shortDescription: 'Cliente com contrato suspenso na planilha',
  },
  CONTRATO_INATIVO: {
    label: 'Contrato inativo',
    tone: 'neutral',
    shortDescription: 'Sem serviço ativo no SGP',
  },
};

export function validateActiveHours(spec: string): string | null {
  const trimmed = spec.trim().toLowerCase();
  if (!trimmed || trimmed === '24/7' || trimmed === '24x7' || trimmed === 'always') {
    return null;
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)$/.exec(trimmed);
  if (!match) {
    return 'Use "24/7" ou janela no formato HH:MM-HH:MM (ex: 08:00-22:00).';
  }
  return null;
}

export function isWithinActiveHours(
  activeHours: string,
  nowDate: Date = new Date(),
  tzName: string = 'America/Sao_Paulo',
): boolean {
  const spec = (activeHours || '24/7').trim().toLowerCase();
  if (spec === '24/7' || spec === '24x7' || spec === 'always' || spec === '') {
    return true;
  }
  const match = /^([01]\d|2[0-3]):([0-5]\d)\s*-\s*([01]\d|2[0-3]):([0-5]\d)$/.exec(spec);
  if (!match) {
    return true;
  }

  const startMin = Number(match[1]) * 60 + Number(match[2]);
  const endMin = Number(match[3]) * 60 + Number(match[4]);

  let hour = nowDate.getHours();
  let minute = nowDate.getMinutes();

  try {
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: tzName,
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(nowDate);
    const hPart = parts.find((p) => p.type === 'hour');
    const mPart = parts.find((p) => p.type === 'minute');
    if (hPart && mPart) {
      hour = Number(hPart.value) % 24;
      minute = Number(mPart.value);
    }
  } catch {
    // Fallback to local clock if timezone name is invalid
  }

  const curMin = hour * 60 + minute;
  if (startMin <= endMin) {
    return curMin >= startMin && curMin < endMin;
  }
  return curMin >= startMin || curMin < endMin;
}

export function detectUnsupportedModel(text: string): string | null {
  if (!text) return null;
  for (const item of UNSUPPORTED_MODEL_PATTERNS) {
    if (item.regex.test(text)) {
      return item.label;
    }
  }
  return null;
}

export function matchDriverForModel(
  brand: string,
  model: string,
): { driver: FlatCatalogModel['driver']; driverLabel: string } {
  const haystack = `${brand} ${model}`.toLowerCase();
  if (
    haystack.includes('intelbras') &&
    /(w5-1200|w4-300|rg\s*1200|action|ax\d+)/i.test(haystack)
  ) {
    return { driver: 'IntelbrasW5Driver', driverLabel: 'Driver Intelbras W5/RG' };
  }
  if (
    (haystack.includes('zte') || haystack.includes('multilaser')) &&
    /(f670|f660|f680|f601|h199|h198|ont|zxhn)/i.test(haystack)
  ) {
    return { driver: 'ZTEF670Driver', driverLabel: 'Driver ZTE/Multilaser ONT' };
  }
  if (
    haystack.includes('tp-link') &&
    /(xc\d+|ec\d+|ex\d+|archer\s*(ax|c5|c6|c20))/i.test(haystack)
  ) {
    return { driver: 'TPLinkTR069Driver', driverLabel: 'Driver TP-Link ISP' };
  }
  return { driver: 'IntelligentFallback', driverLabel: 'Fallback Inteligente (LLM)' };
}

export function isApprovedProductionModel(brand: string, model: string): boolean {
  const normalizedBrand = brand.trim().toLowerCase();
  const normalizedModel = model.trim().toLowerCase();
  return (
    normalizedBrand.includes('intelbras') &&
    /^w5-1200(g|gs|f)?$/i.test(normalizedModel)
  );
}

export function generateClientRequestChecklist(): string {
  return [
    'Dados essenciais para iniciar a configuração dos roteadores do ISP (provedor):',
    '',
    '1. Acesso ao servidor interno do ISP (provedor) (IP ou domínio, porta e usuário)',
    '2. Link de acesso ao SGP e usuário com permissão de consulta',
    '3. Link da planilha de clientes no Google Sheets (com permissão de leitura)',
    '4. Link do painel Flashman e usuário de acesso',
    '5. Endereço de conexão dos roteadores no Flashman (URL com porta 7547) e usuário/senha',
    '6. Portas usadas para acessar os roteadores remotamente (ex: 1717 ou 80)',
    '7. Horário liberado para a automação rodar (24 horas ou janela específica)',
  ].join('\n');
}

export function flattenAnlixCatalog(catalog: AnlixCatalog): FlatCatalogModel[] {
  const items: FlatCatalogModel[] = [];
  for (const [brand, models] of Object.entries(catalog.brands)) {
    for (const entry of models) {
      const matched = matchDriverForModel(brand, entry.model);
      items.push({
        brand,
        model: entry.model,
        hardware_version: entry.hardware_version,
        firmware: entry.firmware,
        manual_url: entry.manual_url,
        driver: matched.driver,
        driverLabel: matched.driverLabel,
      });
    }
  }
  return items;
}

export function matchesStatusGroup(status: AgentStatus, group: StatusGroup): boolean {
  switch (group) {
    case 'all':
      return true;
    case 'completed':
      return TERMINAL_OK_STATUSES.has(status);
    case 'awaiting_acs':
      return status === 'AGUARDANDO_ACS' || status === 'TIMEOUT_ACS';
    case 'pending':
      return status === 'PENDING';
    case 'retryable':
      return RETRYABLE_STATUSES.has(status);
    case 'errors':
      return ERROR_STATUSES.has(status) || status === 'OFFLINE';
    case 'skipped':
      return SKIPPED_STATUSES.has(status);
  }
}

export interface QueueSummary {
  total: number;
  completed: number;
  awaitingAcs: number;
  pending: number;
  offline: number;
  errors: number;
  skipped: number;
  completionRate: number;
  byStatus: Partial<Record<AgentStatus, number>>;
}

export function computeQueueSummary(clients: ClientTask[]): QueueSummary {
  const byStatus: Partial<Record<AgentStatus, number>> = {};
  let completed = 0;
  let awaitingAcs = 0;
  let pending = 0;
  let offline = 0;
  let errors = 0;
  let skipped = 0;

  for (const c of clients) {
    byStatus[c.agent_status] = (byStatus[c.agent_status] ?? 0) + 1;
    if (TERMINAL_OK_STATUSES.has(c.agent_status)) {
      completed++;
    } else if (c.agent_status === 'AGUARDANDO_ACS' || c.agent_status === 'TIMEOUT_ACS') {
      awaitingAcs++;
    } else if (c.agent_status === 'PENDING') {
      pending++;
    } else if (c.agent_status === 'OFFLINE') {
      offline++;
    } else if (SKIPPED_STATUSES.has(c.agent_status)) {
      skipped++;
    } else {
      errors++;
    }
  }

  const actionableTotal = Math.max(0, clients.length - skipped);
  const completionRate =
    actionableTotal > 0 ? Math.round((completed / actionableTotal) * 100) : 0;

  return {
    total: clients.length,
    completed,
    awaitingAcs,
    pending,
    offline,
    errors,
    skipped,
    completionRate,
    byStatus,
  };
}

export function pickNextPendingTask(
  clients: ClientTask[],
  includeRetryable: boolean,
): ClientTask | null {
  const allowed = new Set<AgentStatus>(['PENDING']);
  if (includeRetryable) {
    allowed.add('OFFLINE');
    allowed.add('AGUARDANDO_ACS');
    allowed.add('TIMEOUT_ACS');
  }

  const eligible = clients.filter(
    (c) =>
      allowed.has(c.agent_status) &&
      c.contract_status.trim().toLowerCase() === 'ativo',
  );

  if (eligible.length === 0) return null;

  eligible.sort((a, b) => {
    const aPend = a.agent_status === 'PENDING' ? 0 : 1;
    const bPend = b.agent_status === 'PENDING' ? 0 : 1;
    if (aPend !== bPend) return aPend - bPend;
    if (a.attempts !== b.attempts) return a.attempts - b.attempts;
    return a.sheet_row - b.sheet_row;
  });

  return eligible[0];
}

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === ',' || ch === ';') && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}

export interface RawSheetRow {
  sheet_row: number;
  client_name: string;
  contract_status: string;
  sheet_mark: string;
  sheet_note: string;
}

export function parseClientSheetCsv(csvText: string): RawSheetRow[] {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) return [];

  const parsedLines = lines.map(parseCsvLine);
  const headerIdx = parsedLines.findIndex((row) =>
    row.some((col) => col.toLowerCase().includes('nome')),
  );

  const startIdx = headerIdx >= 0 ? headerIdx + 1 : 0;
  const rows: RawSheetRow[] = [];

  for (let i = startIdx; i < parsedLines.length; i++) {
    const row = parsedLines[i];
    const name = (row[0] ?? '').trim();
    if (!name) continue;
    rows.push({
      sheet_row: i + 1,
      client_name: name,
      contract_status: (row[1] ?? 'Ativo').trim() || 'Ativo',
      sheet_mark: (row[2] ?? '').trim(),
      sheet_note: (row[3] ?? '').trim(),
    });
  }

  return rows;
}

export function mergeSheetRows(
  existingClients: ClientTask[],
  rawRows: RawSheetRow[],
  nowIso: string = new Date().toISOString().slice(0, 19) + 'Z',
): SyncSheetResult {
  // Deduplicate repeated client names just like src/sheets_sync.py
  const deduped = new Map<string, RawSheetRow>();
  for (const row of rawRows) {
    const key = row.client_name.trim().toLowerCase();
    const prev = deduped.get(key);
    if (!prev) {
      deduped.set(key, row);
      continue;
    }
    const isActive =
      prev.contract_status.trim().toLowerCase() === 'ativo' ||
      row.contract_status.trim().toLowerCase() === 'ativo';
    deduped.set(key, {
      sheet_row: prev.sheet_row,
      client_name: prev.client_name,
      contract_status: isActive ? 'Ativo' : prev.contract_status,
      sheet_mark: prev.sheet_mark || row.sheet_mark,
      sheet_note: prev.sheet_note || row.sheet_note,
    });
  }

  const byName = new Map<string, ClientTask>(
    existingClients.map((c) => [c.client_name.trim().toLowerCase(), { ...c }]),
  );

  let maxId = existingClients.reduce((acc, c) => Math.max(acc, c.id), 0);
  let inserted = 0;
  let updated = 0;

  for (const [key, row] of deduped.entries()) {
    const normMark = row.sheet_mark.trim().toUpperCase();
    const normContract = row.contract_status.trim().toLowerCase();
    const existing = byName.get(key);

    if (!existing) {
      let initialStatus: AgentStatus = 'PENDING';
      if (normMark === 'OK') {
        initialStatus = 'OK';
      } else if (normMark === 'Ñ TEM TR' || normMark === 'N TEM TR' || normMark === 'NAO TEM TR') {
        initialStatus = 'SEM_TR069';
      } else if (normContract !== 'ativo') {
        initialStatus = 'SUSPENSO';
      }

      maxId += 1;
      byName.set(key, {
        id: maxId,
        sheet_row: row.sheet_row,
        client_name: row.client_name,
        contract_status: row.contract_status,
        sheet_mark: row.sheet_mark,
        sheet_note: row.sheet_note,
        agent_status: initialStatus,
        pppoe_user: '',
        cpe_ip: '',
        cpe_port: null,
        cpe_mac: '',
        cpe_model: '',
        acs_status: '',
        attempts: 0,
        last_error: '',
        updated_at: nowIso,
      });
      inserted += 1;
    } else {
      let nextStatus: AgentStatus = existing.agent_status;
      if (normMark === 'OK' && existing.agent_status !== 'OK' && existing.agent_status !== 'JA_NO_ACS') {
        nextStatus = 'OK';
      } else if (normMark === 'Ñ TEM TR' || normMark === 'N TEM TR' || normMark === 'NAO TEM TR') {
        nextStatus = 'SEM_TR069';
      } else if (normContract !== 'ativo' && existing.agent_status === 'PENDING') {
        nextStatus = 'SUSPENSO';
      }

      byName.set(key, {
        ...existing,
        sheet_row: row.sheet_row,
        contract_status: row.contract_status,
        sheet_mark: row.sheet_mark,
        sheet_note: row.sheet_note,
        agent_status: nextStatus,
        updated_at: nowIso,
      });
      updated += 1;
    }
  }

  const mergedList = Array.from(byName.values()).sort((a, b) => a.sheet_row - b.sheet_row);
  return {
    clients: mergedList,
    totalRows: rawRows.length,
    uniqueClients: deduped.size,
    inserted,
    updated,
  };
}

function escapeCsvCell(value: string | number | null | undefined): string {
  const str = value == null ? '' : String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function exportReportCsv(clients: ClientTask[]): string {
  const headers = [
    'Linha Planilha',
    'Nome/Razão Social',
    'Status Contrato',
    'Marcação Planilha',
    'Status Agente',
    'PPPoE',
    'IP CPE',
    'Porta',
    'MAC',
    'Modelo CPE',
    'Status ACS',
    'Tentativas',
    'Último Erro / Obs',
    'Atualizado Em',
  ];

  const sorted = [...clients].sort((a, b) => a.sheet_row - b.sheet_row);
  const lines = [headers.map(escapeCsvCell).join(',')];
  for (const t of sorted) {
    lines.push(
      [
        t.sheet_row,
        t.client_name,
        t.contract_status,
        t.sheet_mark,
        t.agent_status,
        t.pppoe_user,
        t.cpe_ip,
        t.cpe_port ?? '',
        t.cpe_mac,
        t.cpe_model,
        t.acs_status,
        t.attempts,
        t.last_error,
        t.updated_at,
      ]
        .map(escapeCsvCell)
        .join(','),
    );
  }
  return lines.join('\n');
}

export function generateEnvFile(cfg: AgentConfigState): string {
  return [
    '# TR.Up — Configuração gerada pelo painel operacional',
    '# Preencha as senhas localmente antes de executar agent.py',
    '',
    '# SSH Jump Host & Túnel SOCKS5',
    `SSH_HOST=${cfg.sshHost}`,
    `SSH_PORT=${cfg.sshPort}`,
    `SSH_USER=${cfg.sshUser}`,
    'SSH_PASSWORD=',
    'SSH_KEY_PATH=',
    `SOCKS_HOST=${cfg.socksHost}`,
    `SOCKS_PORT=${cfg.socksPort}`,
    '',
    '# SGP ERP',
    `SGP_URL=${cfg.sgpUrl}`,
    `SGP_USER=${cfg.sgpUser}`,
    'SGP_PASSWORD=',
    `SGP_CDP_URL=${cfg.sgpCdpUrl}`,
    '',
    '# Flashman ACS & TR-069',
    `ACS_URL=${cfg.acsUrl}`,
    `ACS_TR069_URL=${cfg.acsTr069Url}`,
    `ACS_USER=${cfg.acsUser}`,
    'ACS_PASSWORD=',
    `TR069_ACS_USERNAME=${cfg.tr069AcsUsername}`,
    'TR069_ACS_PASSWORD=',
    `TR069_CONNREQ_USERNAME=${cfg.tr069ConnreqUsername}`,
    'TR069_CONNREQ_PASSWORD=',
    `TR069_INFORM_INTERVAL=${cfg.tr069InformInterval}`,
    '',
    '# Planilha Google Sheets & Agendamento',
    `GOOGLE_SHEET_URL=${cfg.googleSheetUrl}`,
    `ACTIVE_HOURS=${cfg.activeHours}`,
    `TIMEZONE=${cfg.timezone}`,
    `CPE_PORTS=${cfg.cpePorts}`,
    `ACS_WAIT_TIMEOUT_SEC=${cfg.acsWaitTimeoutSec}`,
    `ACS_POLL_INTERVAL_SEC=${cfg.acsPollIntervalSec}`,
    `INTER_CPE_JITTER_MIN_SEC=${cfg.interCpeJitterMinSec}`,
    `INTER_CPE_JITTER_MAX_SEC=${cfg.interCpeJitterMaxSec}`,
    `VERIFY_IMMEDIATELY=${cfg.verifyImmediately ? 'true' : 'false'}`,
    `AUTO_UNLOCK_ONT_DOM=${cfg.autoUnlockOntDom ? 'true' : 'false'}`,
    `DRY_RUN=${cfg.dryRun ? 'true' : 'false'}`,
    '',
    '# Fallback Inteligente (LLM)',
    'GEMINI_API_KEY=',
    `GEMINI_MODEL=${cfg.geminiModel}`,
    `LLM_BASE_URL=${cfg.llmBaseUrl}`,
    `LLM_MODEL=${cfg.llmModel}`,
  ].join('\n');
}

export function buildCliCommand(options: {
  action: 'sync' | 'start' | 'run' | 'status' | 'verify-acs' | 'export' | 'stop' | 'sgp-login';
  dryRun?: boolean;
  retryOffline?: boolean;
  limit?: number | null;
  clientName?: string;
}): string {
  const base = `.venv/bin/python agent.py ${options.action}`;
  const flags: string[] = [];
  if (options.action === 'run' || options.action === 'start') {
    if (options.dryRun) flags.push('--dry-run');
    if (options.retryOffline) flags.push('--retry-offline');
  }
  if (options.action === 'run') {
    if (options.limit && options.limit > 0) {
      flags.push(`--limit ${options.limit}`);
    }
    if (options.clientName && options.clientName.trim()) {
      const escaped = options.clientName.trim().replace(/"/g, '\\"');
      flags.push(`--client "${escaped}"`);
    }
  }
  return flags.length > 0 ? `${base} ${flags.join(' ')}` : base;
}

export function simulateClientProcessing(
  task: ClientTask,
  cfg: AgentConfigState,
  nowIso: string = new Date().toISOString().slice(0, 19) + 'Z',
): { updated: ClientTask; eventType: string; eventDetail: string } {
  const unsupported = detectUnsupportedModel(task.sheet_note || task.cpe_model);
  if (unsupported) {
    return {
      updated: {
        ...task,
        agent_status: 'SEM_TR069',
        cpe_model: unsupported,
        last_error: `Modelo sem suporte TR-069 identificado: ${unsupported}`,
        attempts: task.attempts + 1,
        updated_at: nowIso,
      },
      eventType: 'SEM_TR069',
      eventDetail: `Ignorado automaticamente: ${unsupported} não possui cliente TR-069.`,
    };
  }

  if (task.contract_status.trim().toLowerCase() !== 'ativo') {
    return {
      updated: {
        ...task,
        agent_status: 'CONTRATO_INATIVO',
        last_error: 'Nenhum serviço de internet ativo encontrado no SGP',
        attempts: task.attempts + 1,
        updated_at: nowIso,
      },
      eventType: 'CONTRATO_INATIVO',
      eventDetail: 'Contrato inativo ou cancelado durante consulta no SGP.',
    };
  }

  const slug = task.client_name
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '.')
    .replace(/^\.+|\.+$/g, '')
    .slice(0, 22);

  const pppoe = task.pppoe_user || `${slug}@isp-provedor`;
  const octet3 = 20 + (task.sheet_row % 180);
  const octet4 = 10 + ((task.sheet_row * 7) % 230);
  const cpeIp = task.cpe_ip || `100.64.${octet3}.${octet4}`;
  const parsedPorts = cfg.cpePorts
    .split(',')
    .map((p) => Number(p.trim()))
    .filter((p) => Number.isFinite(p) && p > 0);
  const cpePort = task.cpe_port ?? parsedPorts[0] ?? 1717;
  const hexPair = (n: number) => (n % 256).toString(16).padStart(2, '0').toUpperCase();
  const cpeMac =
    task.cpe_mac ||
    `C8:3A:35:${hexPair(task.sheet_row + 11)}:${hexPair(task.sheet_row * 3)}:${hexPair(task.id * 17)}`;
  const models = [
    'Intelbras W5-1200G',
    'Intelbras W5-1200GS',
  ];
  const cpeModel = task.cpe_model || models[task.sheet_row % models.length];

  if (cfg.dryRun) {
    return {
      updated: {
        ...task,
        agent_status: 'DRY_RUN_OK',
        pppoe_user: pppoe,
        cpe_ip: cpeIp,
        cpe_port: cpePort,
        cpe_mac: cpeMac,
        cpe_model: cpeModel,
        acs_status: 'Teste aprovado (sem alterações)',
        last_error: 'Roteador conferido em modo teste sem gravar alterações.',
        attempts: task.attempts + 1,
        updated_at: nowIso,
      },
      eventType: 'DRY_RUN_OK',
      eventDetail: `Modo teste aprovado em ${cpeModel} (${cpeIp}:${cpePort}) sem salvar mudanças reais.`,
    };
  }

  if (cfg.verifyImmediately) {
    return {
      updated: {
        ...task,
        agent_status: 'OK',
        pppoe_user: pppoe,
        cpe_ip: cpeIp,
        cpe_port: cpePort,
        cpe_mac: cpeMac,
        cpe_model: cpeModel,
        acs_status: 'Conectado e confirmado',
        last_error: '',
        attempts: task.attempts + 1,
        updated_at: nowIso,
      },
      eventType: 'OK',
      eventDetail: `Roteador ${cpeModel} (${cpeIp}) configurado e confirmado online no Flashman.`,
    };
  }

  return {
    updated: {
      ...task,
      agent_status: 'AGUARDANDO_ACS',
      pppoe_user: pppoe,
      cpe_ip: cpeIp,
      cpe_port: cpePort,
      cpe_mac: cpeMac,
      cpe_model: cpeModel,
      acs_status: 'Configurado (aguardando confirmação)',
      last_error: '',
      attempts: task.attempts + 1,
      updated_at: nowIso,
    },
    eventType: 'AGUARDANDO_ACS',
    eventDetail: `Dados do Flashman salvos em ${cpeModel} (${cpeIp}:${cpePort}). Aguardando confirmação.`,
  };
}
