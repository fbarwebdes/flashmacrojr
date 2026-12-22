import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  FileSpreadsheet,
  KeyRound,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Server,
  ShieldAlert,
  SlidersHorizontal,
  Square,
  Terminal,
  Upload,
  WifiOff,
  X,
  XCircle,
} from 'lucide-react';
import { bridgeFetchLogs } from '../services/bridgeClient';
import type {
  AcsLiveStats,
  ActiveTab,
  AgentConfigState,
  AgentEvent,
  AgentLogEntry,
  ClientTask,
  DaemonState,
  ForceStartOptions,
  ForceState,
  ForceStrategyOptions,
} from '../types/flashmacro';
import { computeQueueSummary } from '../utils/flashmacroLogic';
import { exportFilteredClientsCsv, matchesQueueFilter, type QueueFilterKey } from './QueueView';

interface OverviewViewProps {
  clients: ClientTask[];
  events: AgentEvent[];
  config: AgentConfigState;
  daemon: DaemonState;
  force: ForceState;
  acsStats: AcsLiveStats | null;
  acsSyncing: boolean;
  bridgeConnected: boolean;
  bridgeUrl: string;
  operationSlug?: string;
  isLiveOperation?: boolean;
  focusBlockersOnly?: boolean;
  onRefreshAcsSync: () => void;
  onStartForce: (opts: ForceStartOptions) => void;
  onStopForce: () => void;
  onStartDaemonQuick: () => void;
  onStopDaemonQuick: () => void;
  onOpenLogsSource: (source: 'agent' | 'force') => void;
  onOpenQueueWithFilter: (filter: QueueFilterKey) => void;
  onOpenSyncModal: () => void;
  onExportUpAcs: () => void;
  onExportForceReport: () => void;
  onVerifyAcsSweep: () => void;
  onSelectClient: (client: ClientTask) => void;
  onNavigate: (tab: ActiveTab) => void;
}

interface BlockerGroupDef {
  id: QueueFilterKey;
  friendlyTitle: string;
  techCode: string;
  actionNeeded: string;
  tone: 'amber' | 'slate' | 'red';
  reprocessAction?: {
    label: string;
    run: () => void;
  };
}

function formatShortTime(iso?: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(11, 16) || '—';
  return new Intl.DateTimeFormat('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

function pillBadge(entry: AgentLogEntry): { label: string; className: string } {
  const pill =
    entry.acsStatusPill ||
    (entry.category === 'OK'
      ? 'ATIVO'
      : entry.category === 'SAVED'
        ? 'AGUARDANDO'
        : entry.category === 'ERROR' || entry.category === 'WARN'
          ? 'INATIVO'
          : 'INFO');
  if (pill === 'ATIVO') {
    return {
      label: 'Ativo no ACS',
      className:
        'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    };
  }
  if (pill === 'AGUARDANDO') {
    return {
      label: 'Aguardando ACS',
      className:
        'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    };
  }
  if (pill === 'INATIVO') {
    return {
      label: 'Não Ativo no ACS',
      className:
        'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
    };
  }
  return {
    label: 'Em andamento',
    className:
      'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
  };
}

export function OverviewView({
  clients,
  config,
  daemon,
  force,
  acsStats,
  bridgeConnected,
  bridgeUrl,
  operationSlug,
  isLiveOperation = true,
  focusBlockersOnly = false,
  onStartForce,
  onStopForce,
  onStartDaemonQuick,
  onStopDaemonQuick,
  onOpenLogsSource,
  onOpenQueueWithFilter,
  onOpenSyncModal,
  onExportUpAcs,
  onExportForceReport,
  onVerifyAcsSweep,
  onSelectClient,
}: OverviewViewProps) {
  const [selectedBlocker, setSelectedBlocker] = useState<QueueFilterKey | null>(null);
  const [blockerSearch, setBlockerSearch] = useState('');
  const [showTechDetails, setShowTechDetails] = useState(false);
  const [showAdvancedOptions, setShowAdvancedOptions] = useState(false);
  const [workers, setWorkers] = useState<number>(Math.max(2, Math.min(config.maxWorkers || 4, 5)));
  const [strategies, setStrategies] = useState<ForceStrategyOptions>({
    connReq7547: true,
    extendedPorts: true,
    extendedPasswords: true,
    nudgeIntelbras: true,
    multiContracts: true,
  });

  // Live summarized activity feed from /api/logs
  const activeLogSource: 'force' | 'agent' = force.running
    ? 'force'
    : daemon.running
      ? 'agent'
      : 'force';
  const [liveEntries, setLiveEntries] = useState<AgentLogEntry[]>([]);
  const [liveLoading, setLiveLoading] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);

  const fetchLiveFeed = useCallback(async () => {
    if (!bridgeConnected) return;
    setLiveLoading(true);
    try {
      const payload = await bridgeFetchLogs(bridgeUrl, {
        lines: 60,
        source: activeLogSource,
      });
      setLiveEntries(payload.entries.slice(-30).reverse());
      setLiveError(null);
    } catch {
      setLiveError(
        'Não foi possível ler o histórico ao vivo agora. Verifique se o servidor local (porta 8787) está ativo e clique em Atualizar.',
      );
    } finally {
      setLiveLoading(false);
    }
  }, [activeLogSource, bridgeConnected, bridgeUrl]);

  useEffect(() => {
    void fetchLiveFeed();
    if (!bridgeConnected) return;
    const ms = force.running || daemon.running ? 3500 : 12000;
    const id = window.setInterval(() => {
      void fetchLiveFeed();
    }, ms);
    return () => window.clearInterval(id);
  }, [bridgeConnected, daemon.running, fetchLiveFeed, force.running]);

  const summary = useMemo(() => computeQueueSummary(clients), [clients]);

  // Exact counts per blocker group
  const blockerCounts = useMemo(() => {
    let unreachable = 0;
    let offline = 0;
    let authFailed = 0;
    let awaiting = 0;
    let semTr069 = 0;
    let inactive = 0;
    let other = 0;
    for (const c of clients) {
      if (c.agent_status === 'UNREACHABLE') unreachable += 1;
      else if (c.agent_status === 'OFFLINE') offline += 1;
      else if (c.agent_status === 'AUTH_FAILED' || c.agent_status === 'SEM_SENHA_SGP') authFailed += 1;
      else if (c.agent_status === 'AGUARDANDO_ACS' || c.agent_status === 'TIMEOUT_ACS') awaiting += 1;
      else if (c.agent_status === 'SEM_TR069') semTr069 += 1;
      else if (c.agent_status === 'CONTRATO_INATIVO' || c.agent_status === 'SUSPENSO') inactive += 1;
      else if (c.agent_status !== 'OK' && c.agent_status !== 'JA_NO_ACS') other += 1;
    }
    return { unreachable, offline, authFailed, awaiting, semTr069, inactive, other };
  }, [clients]);

  const totalBase = Math.max(1, summary.total);
  const confirmedAcs = acsStats?.totalCpes ?? summary.completed;
  const confirmedPct = Math.min(100, Math.round((confirmedAcs / totalBase) * 100));
  const pendingRecoverable =
    blockerCounts.unreachable +
    blockerCounts.offline +
    blockerCounts.authFailed +
    blockerCounts.awaiting +
    blockerCounts.other;
  const compatibleMax = Math.max(0, summary.total - blockerCounts.semTr069 - blockerCounts.inactive);
  const anyRunning = force.running || daemon.running;

  const blockerGroups: BlockerGroupDef[] = useMemo(
    () => [
      {
        id: 'UNREACHABLE',
        friendlyTitle: 'Sem acesso remoto',
        techCode: 'UNREACHABLE',
        actionNeeded: 'Liberar porta 1717 / gerência remota WAN no roteador',
        tone: 'amber',
        reprocessAction: {
          label: 'Reprocessar grupo',
          run: () =>
            onStartForce({
              mode: 'wave3',
              scope: 'offline_unreachable',
              workers,
              strategies: { ...strategies, extendedPorts: true, connReq7547: true },
            }),
        },
      },
      {
        id: 'OFFLINE',
        friendlyTitle: 'Offline no Radius',
        techCode: 'OFFLINE',
        actionNeeded: 'Validar suspensão, cancelamento ou troca de login PPPoE',
        tone: 'slate',
        reprocessAction: {
          label: 'Reprocessar grupo',
          run: () =>
            onStartForce({
              mode: 'wave3',
              scope: 'offline_unreachable',
              workers,
              strategies: { ...strategies, extendedPorts: true, connReq7547: true },
            }),
        },
      },
      {
        id: 'AUTH_FAILED',
        friendlyTitle: 'Senha divergente',
        techCode: 'AUTH_FAILED',
        actionNeeded: 'Atualizar a senha do roteador no SGP (sem forçar bloqueio)',
        tone: 'red',
        reprocessAction: {
          label: 'Reprocessar grupo',
          run: () =>
            onStartForce({
              mode: 'drivers',
              scope: 'actionable',
              workers,
              strategies: { ...strategies, extendedPasswords: true },
            }),
        },
      },
      {
        id: 'AGUARDANDO_ACS',
        friendlyTitle: 'Configurado, mas não aparece no ACS',
        techCode: 'AGUARDANDO_ACS',
        actionNeeded: 'Verificar rota/firewall até a porta 57547 ou confirmar no ACS',
        tone: 'amber',
        reprocessAction: {
          label: 'Confirmar no ACS',
          run: onVerifyAcsSweep,
        },
      },
      {
        id: 'SEM_TR069',
        friendlyTitle: 'Sem suporte a TR-069',
        techCode: 'SEM_TR069',
        actionNeeded: 'Exige troca de equipamento por modelo homologado',
        tone: 'slate',
      },
      ...(blockerCounts.other + blockerCounts.inactive > 0
        ? [
            {
              id: 'OTHER' as QueueFilterKey,
              friendlyTitle: 'Interface / Contrato inativo',
              techCode: 'UNSUPPORTED_UI · CONTRATO_INATIVO',
              actionNeeded: 'Ajustar firmware ISP manualmente ou desconsiderar contrato cancelado',
              tone: 'slate' as const,
            },
          ]
        : []),
    ],
    [blockerCounts.inactive, blockerCounts.other, onStartForce, onVerifyAcsSweep, strategies, workers],
  );

  const countForBlocker = (id: QueueFilterKey): number => {
    switch (id) {
      case 'UNREACHABLE':
        return blockerCounts.unreachable;
      case 'OFFLINE':
        return blockerCounts.offline;
      case 'AUTH_FAILED':
        return blockerCounts.authFailed;
      case 'AGUARDANDO_ACS':
        return blockerCounts.awaiting;
      case 'SEM_TR069':
        return blockerCounts.semTr069;
      case 'OTHER':
        return blockerCounts.other + blockerCounts.inactive;
      default:
        return 0;
    }
  };

  const selectedBlockerDef = blockerGroups.find((g) => g.id === selectedBlocker) ?? null;
  const selectedBlockerClients = useMemo(() => {
    if (!selectedBlocker) return [];
    const q = blockerSearch.trim().toLowerCase();
    return clients.filter((c) => {
      if (!matchesQueueFilter(c.agent_status, selectedBlocker)) return false;
      if (!q) return true;
      return (
        c.client_name.toLowerCase().includes(q) ||
        c.cpe_model.toLowerCase().includes(q) ||
        c.cpe_ip.toLowerCase().includes(q) ||
        c.pppoe_user.toLowerCase().includes(q)
      );
    });
  }, [blockerSearch, clients, selectedBlocker]);

  const iconForBlocker = (id: QueueFilterKey) => {
    switch (id) {
      case 'UNREACHABLE':
        return <ShieldAlert className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />;
      case 'OFFLINE':
        return <WifiOff className="h-5 w-5 text-slate-500 dark:text-slate-400 shrink-0" />;
      case 'AUTH_FAILED':
        return <KeyRound className="h-5 w-5 text-red-600 dark:text-red-400 shrink-0" />;
      case 'AGUARDANDO_ACS':
        return <Clock className="h-5 w-5 text-amber-600 dark:text-amber-400 shrink-0" />;
      default:
        return <XCircle className="h-5 w-5 text-slate-500 dark:text-slate-400 shrink-0" />;
    }
  };

  return (
    <div className="space-y-6 min-w-0">
      {/* 1. Top 4 Clear Indicator Cards */}
      {!focusBlockersOnly && (
      <>
      <section aria-label="Indicadores principais da operação">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {/* Card 1: Confirmados no ACS */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Confirmados no ACS
              </span>
              <span className="inline-flex items-center px-2 py-0.5 text-xs font-bold rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 tabular-nums">
                {confirmedPct}%
              </span>
            </div>
            <p className="text-4xl font-extrabold tracking-tight text-emerald-700 dark:text-emerald-400 tabular-nums">
              {confirmedAcs}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Roteadores já registrados e confirmados no Flashman ACS.
            </p>
          </div>

          {/* Card 2: Online agora */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Online agora
              </span>
              <CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
            </div>
            <p className="text-4xl font-extrabold tracking-tight text-slate-900 dark:text-white tabular-nums">
              {acsStats?.online ?? '—'}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed tabular-nums">
              {acsStats?.totalCpes != null
                ? `Comunicando via TR-069 (${acsStats.unstable ?? 0} instáveis · ${acsStats.offline ?? 0} offline no ACS).`
                : 'Clique em Atualizar no topo para ler o status em tempo real.'}
            </p>
          </div>

          {/* Card 3: Pendentes */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Pendentes
              </span>
              <Clock className="h-4 w-4 text-amber-600 dark:text-amber-400 shrink-0" />
            </div>
            <p className="text-4xl font-extrabold tracking-tight text-amber-700 dark:text-amber-400 tabular-nums">
              {pendingRecoverable}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Clientes que ainda podem subir com nova rodada ou ajuste do provedor.
            </p>
          </div>

          {/* Card 4: Sem suporte a TR-069 */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-2 shadow-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                Sem suporte a TR-069
              </span>
              <AlertTriangle className="h-4 w-4 text-slate-400 shrink-0" />
            </div>
            <p className="text-4xl font-extrabold tracking-tight text-slate-700 dark:text-slate-300 tabular-nums">
              {blockerCounts.semTr069}
            </p>
            <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
              Modelos de varejo sem protocolo CWMP — exigem troca do aparelho.
            </p>
          </div>
        </div>
      </section>

      {/* 2. Goal Progress Bar (Visible Above the Fold!) */}
      <section
        aria-label="Progresso da meta de subida"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 shadow-xs"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="text-base sm:text-lg font-bold text-slate-900 dark:text-white tabular-nums">
              {confirmedAcs} de {summary.total} clientes — {confirmedPct}%
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 tabular-nums">
              Teto técnico compatível: <strong>{compatibleMax}</strong> CPEs (descontando {blockerCounts.semTr069} sem TR-069 e {blockerCounts.inactive} inativos)
              {acsStats?.syncedAt ? ` · Atualizado às ${formatShortTime(acsStats.syncedAt)}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={() => onOpenQueueWithFilter('all')}
            className="text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
          >
            <span>Ver todos os clientes</span>
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div
          className="h-3.5 w-full rounded-full bg-slate-100 dark:bg-slate-800 overflow-hidden"
          role="progressbar"
          aria-valuenow={confirmedPct}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-label="Progresso de subida no ACS"
        >
          <div
            className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full transition-all duration-500"
            style={{ width: `${confirmedPct}%` }}
          />
        </div>
      </section>
      </>
      )}

      {/* 3. "O que está travando" — Product Differentiator */}
      <section
        aria-label="O que está travando a subida dos demais CPEs"
        className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs"
      >
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
          <div>
            <h2 className="text-lg font-bold text-slate-900 dark:text-white">
              O que está travando
            </h2>
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Clique em qualquer grupo abaixo para ver os clientes, buscar por nome ou exportar a lista pronta em CSV.
            </p>
          </div>
          <button
            type="button"
            onClick={onExportForceReport}
            disabled={!bridgeConnected}
            className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-45 rounded-xl transition-colors self-start sm:self-auto cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            <span>Exportar relatório completo</span>
          </button>
        </div>

        <div className="divide-y divide-slate-100 dark:divide-slate-800 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
          {blockerGroups.map((group) => {
            const count = countForBlocker(group.id);
            const isSelected = selectedBlocker === group.id;
            return (
              <div
                key={group.id}
                className={`p-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-colors ${
                  isSelected
                    ? 'bg-emerald-50/70 dark:bg-emerald-950/30'
                    : 'bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800/50'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedBlocker(isSelected ? null : group.id);
                    setBlockerSearch('');
                  }}
                  className="flex items-start sm:items-center gap-3.5 text-left flex-1 min-w-0 cursor-pointer"
                >
                  {iconForBlocker(group.id)}
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                        {group.friendlyTitle}
                      </span>
                      <span className="text-xs font-mono text-slate-500 dark:text-slate-400">
                        ({group.techCode})
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">
                      Próximo passo: <span className="font-medium text-slate-800 dark:text-slate-200">{group.actionNeeded}</span>
                    </p>
                  </div>
                </button>

                <div className="flex items-center justify-between md:justify-end gap-3 shrink-0 pl-8 md:pl-0">
                  <span
                    className={`text-xl font-extrabold tabular-nums px-3 py-1 rounded-xl ${
                      group.tone === 'red'
                        ? 'bg-red-50 text-red-700 dark:bg-red-950/60 dark:text-red-300'
                        : group.tone === 'amber'
                          ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                          : 'bg-slate-100 text-slate-800 dark:bg-slate-800 dark:text-slate-200'
                    }`}
                  >
                    {count}
                  </span>

                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedBlocker(isSelected ? null : group.id);
                        setBlockerSearch('');
                      }}
                      className="px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 rounded-xl transition-colors cursor-pointer"
                    >
                      {isSelected ? 'Fechar lista' : 'Ver lista'}
                    </button>

                    {group.reprocessAction && count > 0 && (
                      <button
                        type="button"
                        disabled={!bridgeConnected}
                        onClick={group.reprocessAction.run}
                        className="px-3 py-2 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 dark:hover:bg-emerald-900/60 disabled:opacity-45 rounded-xl transition-colors cursor-pointer"
                      >
                        {group.reprocessAction.label}
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/* Inline Expandable Blocker Group Drawer (Search + Export CSV!) */}
        {selectedBlockerDef && (
          <div className="rounded-xl border-2 border-emerald-200 dark:border-emerald-800 bg-slate-50/70 dark:bg-slate-950/60 p-4 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {selectedBlockerDef.friendlyTitle} ({selectedBlockerDef.techCode}) — {selectedBlockerClients.length} cliente(s)
                </h3>
                <p className="text-xs text-slate-600 dark:text-slate-400">
                  Ação recomendada: {selectedBlockerDef.actionNeeded}
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    exportFilteredClientsCsv(
                      selectedBlockerClients,
                      selectedBlockerDef.id.toLowerCase(),
                      operationSlug,
                    )
                  }
                  disabled={selectedBlockerClients.length === 0}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 rounded-xl cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" />
                  <span>Exportar lista (CSV)</span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenQueueWithFilter(selectedBlockerDef.id)}
                  className="px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
                >
                  Abrir na tabela completa
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedBlocker(null)}
                  aria-label="Fechar lista do grupo"
                  className="p-2 text-slate-500 hover:text-slate-900 dark:hover:text-white rounded-lg cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </div>

            <div className="relative max-w-md">
              <Search className="h-4 w-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={blockerSearch}
                onChange={(e) => setBlockerSearch(e.target.value)}
                placeholder="Filtrar cliente neste grupo..."
                className="w-full pl-9 pr-3 py-2 text-xs bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            {selectedBlockerClients.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">
                Nenhum cliente encontrado com esse termo neste grupo.
              </p>
            ) : (
              <div className="max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-100 dark:divide-slate-800">
                {selectedBlockerClients.slice(0, 60).map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    onClick={() => onSelectClient(c)}
                    className="w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 transition-colors cursor-pointer"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-900 dark:text-white truncate">
                        {c.client_name}
                      </p>
                      <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">
                        {c.cpe_model || 'Modelo a identificar'}
                        {c.cpe_ip ? ` · ${c.cpe_ip}` : ''}
                        {c.pppoe_user ? ` · ${c.pppoe_user}` : ''}
                      </p>
                    </div>
                    <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-400 shrink-0">
                      Detalhes →
                    </span>
                  </button>
                ))}
                {selectedBlockerClients.length > 60 && (
                  <div className="p-2.5 text-center text-xs text-slate-500 bg-slate-50 dark:bg-slate-950">
                    Mostrando 60 de {selectedBlockerClients.length}. Use a busca acima ou clique em &ldquo;Abrir na tabela completa&rdquo;.
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </section>

      {/* 4. Live Execution Area + Operator Actions in One Place */}
      {!focusBlockersOnly && (
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        {/* Left (7 cols): Live Execution Area */}
        <section
          aria-label="Execução ao vivo do TR.Up"
          className="lg:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs min-w-0"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="space-y-0.5">
              <div className="flex items-center gap-2">
                <span
                  className={`h-2.5 w-2.5 rounded-full ${
                    anyRunning ? 'bg-emerald-500 animate-pulse' : 'bg-slate-300 dark:bg-slate-600'
                  }`}
                />
                <h2 className="text-base font-bold text-slate-900 dark:text-white">
                  Execução ao vivo
                </h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-400">
                {force.running
                  ? `Rodada profunda em andamento (PID ${force.pid ?? '—'} · modo ${force.mode})`
                  : daemon.running
                    ? `Automação contínua ativa (PID ${daemon.pid ?? '—'})`
                    : 'Agente parado no momento. Escolha uma ação ao lado para iniciar.'}
              </p>
            </div>

            <button
              type="button"
              onClick={() => void fetchLiveFeed()}
              disabled={!bridgeConnected || liveLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-45 rounded-lg cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${liveLoading ? 'animate-spin' : ''}`} />
              <span>Atualizar</span>
            </button>
          </div>

          {/* Current Step Banner */}
          <div className="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs space-y-1">
            <p className="font-semibold text-slate-500 dark:text-slate-400 uppercase tracking-wide text-[10px]">
              Etapa atual
            </p>
            <p className="text-sm font-medium text-slate-900 dark:text-white break-words">
              {force.running
                ? force.currentStepLabel || 'Consultando SGP e configurando CPEs...'
                : daemon.running
                  ? daemon.currentStepLabel || 'Processando fila de clientes...'
                  : force.lastSummary?.finishedAt
                    ? `Última rodada concluída às ${formatShortTime(force.lastSummary.finishedAt)} · ACS: ${force.lastSummary.acsAfter?.totalCpes ?? confirmedAcs} CPEs.`
                    : 'Pronto para iniciar uma nova rodada.'}
            </p>
          </div>

          {/* Friendly Live Event Feed */}
          {!isLiveOperation ? (
            <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
              <Server className="h-6 w-6 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Operação isolada pronta para execução
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Os dados, contadores e relatórios desta operação são mantidos separados de outras ISPs. Importe a planilha desta operação ou selecione a operação ligada ao motor local para acompanhar logs ao vivo.
              </p>
            </div>
          ) : !bridgeConnected ? (
            <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-slate-700 text-center space-y-2">
              <Server className="h-6 w-6 text-slate-400 mx-auto" />
              <p className="text-sm font-semibold text-slate-800 dark:text-slate-200">
                Servidor local desconectado
              </p>
              <p className="text-xs text-slate-600 dark:text-slate-400 max-w-md mx-auto">
                Inicie o servidor local do TR.Up (`api_bridge.py` na porta 8787) e clique em <strong>Atualizar</strong> para acompanhar a execução em tempo real.
              </p>
            </div>
          ) : liveError ? (
            <div className="p-4 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-300">
              {liveError}
            </div>
          ) : liveEntries.length === 0 ? (
            <div className="p-6 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-center text-xs text-slate-500">
              Nenhuma atividade registrada ainda. Clique em <strong>Iniciar rodada completa</strong> para começar.
            </div>
          ) : (
            <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
              {liveEntries.slice(0, 10).map((entry) => {
                const badge = pillBadge(entry);
                return (
                  <div
                    key={`${entry.lineNumber}-${entry.timestamp}`}
                    className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/80 flex items-start justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-full border ${badge.className}`}
                        >
                          {badge.label}
                        </span>
                        {entry.timestamp && (
                          <span className="font-mono text-[11px] text-slate-400 tabular-nums">
                            {entry.timestamp.slice(11, 19)}
                          </span>
                        )}
                      </div>
                      <p className="text-slate-800 dark:text-slate-200 break-words leading-relaxed">
                        {entry.summary}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Collapsible Technical Details (Collapsed by Default!) */}
          <div className="pt-2 border-t border-slate-100 dark:border-slate-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setShowTechDetails((v) => !v)}
                aria-expanded={showTechDetails}
                className="inline-flex items-center gap-2 text-xs font-semibold text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <Terminal className="h-3.5 w-3.5" />
                <span>{showTechDetails ? 'Ocultar detalhes técnicos' : 'Ver detalhes técnicos'}</span>
                <ChevronDown
                  className={`h-3.5 w-3.5 transition-transform ${showTechDetails ? 'rotate-180' : ''}`}
                />
              </button>

              <button
                type="button"
                onClick={() => onOpenLogsSource(activeLogSource)}
                className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
              >
                Abrir tela completa de logs →
              </button>
            </div>

            {showTechDetails && (
              <div className="p-3 rounded-xl bg-slate-900 text-slate-200 font-mono text-[11px] space-y-1 max-h-56 overflow-auto">
                <div className="text-slate-400 pb-1 border-b border-slate-800">
                  TR-069: {config.acsTr069Url} · Inform: {config.tr069InformInterval}s · Origem: {activeLogSource}.log
                </div>
                {liveEntries.slice(0, 15).map((e) => (
                  <div key={`raw-${e.lineNumber}`} className="break-all leading-relaxed">
                    <span className="text-slate-500 mr-2">#{e.lineNumber}</span>
                    {e.raw}
                  </div>
                ))}
              </div>
            )}
          </div>
        </section>

        {/* Right (5 cols): Operator Actions in One Place */}
        <section
          aria-label="Ações do operador"
          className="lg:col-span-5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-4 shadow-xs min-w-0"
        >
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Ações do operador
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400">
              Todas as ações pedem confirmação antes de iniciar ou interromper o agente.
            </p>
          </div>

          {/* Workers Picker */}
          <div className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <label htmlFor="trup-workers" className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Velocidade (workers paralelos)
            </label>
            <select
              id="trup-workers"
              value={workers}
              onChange={(e) => setWorkers(Number(e.target.value))}
              className="px-3 py-1.5 text-xs font-semibold bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-emerald-600"
            >
              <option value={2}>2 workers · Estável</option>
              <option value={3}>3 workers · Equilibrado</option>
              <option value={4}>4 workers · Rápido</option>
              <option value={5}>5 workers · Máximo</option>
            </select>
          </div>

          {/* Primary Action Buttons */}
          <div className="space-y-2.5">
            <button
              type="button"
              disabled={!bridgeConnected}
              onClick={() =>
                onStartForce({
                  mode: 'multi',
                  scope: 'non_ok',
                  workers,
                  strategies,
                })
              }
              className="w-full py-3 px-4 flex items-center justify-between gap-3 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-45 rounded-xl transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Play className="h-4 w-4 shrink-0" />
                <span>Iniciar rodada completa</span>
              </span>
              <span className="text-[11px] font-normal text-emerald-100">Pula ativos</span>
            </button>

            <button
              type="button"
              disabled={!bridgeConnected}
              onClick={() =>
                onStartForce({
                  mode: 'multicontract',
                  scope: 'non_ok',
                  workers,
                  strategies: { ...strategies, multiContracts: true },
                })
              }
              className="w-full py-2.5 px-4 flex items-center justify-between gap-3 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-45 rounded-xl transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <Layers className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>Varrer múltiplos contratos (#2/#3/#4)</span>
              </span>
              <span className="text-[11px] font-normal text-slate-500">Zero MAC duplicado</span>
            </button>

            <button
              type="button"
              disabled={!bridgeConnected}
              onClick={daemon.running ? onStopDaemonQuick : onStartDaemonQuick}
              className="w-full py-2.5 px-4 flex items-center justify-between gap-3 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-45 rounded-xl transition-colors cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <RotateCcw className="h-4 w-4 text-emerald-600 shrink-0" />
                <span>{daemon.running ? 'Parar automação contínua' : 'Retomar pendentes em loop'}</span>
              </span>
              <span className="text-[11px] font-normal text-slate-500">Offline / WAN</span>
            </button>

            {force.running && (
              <button
                type="button"
                onClick={onStopForce}
                className="w-full py-2.5 px-4 flex items-center justify-center gap-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors cursor-pointer"
              >
                <Square className="h-3.5 w-3.5" />
                <span>Parar rodada atual com segurança</span>
              </button>
            )}
          </div>

          {/* Collapsible Advanced Strategy Options */}
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60">
            <button
              type="button"
              onClick={() => setShowAdvancedOptions((v) => !v)}
              aria-expanded={showAdvancedOptions}
              className="w-full px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-slate-700 dark:text-slate-300 cursor-pointer"
            >
              <span className="inline-flex items-center gap-2">
                <SlidersHorizontal className="h-3.5 w-3.5 text-slate-500" />
                <span>Opções avançadas da rodada</span>
              </span>
              <ChevronDown
                className={`h-3.5 w-3.5 transition-transform ${showAdvancedOptions ? 'rotate-180' : ''}`}
              />
            </button>
            {showAdvancedOptions && (
              <div className="px-3.5 pb-3.5 pt-2 border-t border-slate-200 dark:border-slate-800 space-y-2 text-xs">
                {[
                  {
                    key: 'multiContracts' as const,
                    label: 'Múltiplos contratos SGP (sem duplicar MAC)',
                  },
                  { key: 'connReq7547' as const, label: 'Disparar Connection Request (:7547)' },
                  { key: 'extendedPorts' as const, label: 'Varredura ampliada (20 portas + HTTPS)' },
                  {
                    key: 'extendedPasswords' as const,
                    label: 'Senhas ampliadas SGP (com trava anti-lockout)',
                  },
                  { key: 'nudgeIntelbras' as const, label: 'Forçar novo Inform em Intelbras pendentes' },
                ].map((opt) => (
                  <label key={opt.key} className="flex items-center gap-2.5 cursor-pointer text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={strategies[opt.key]}
                      onChange={(e) =>
                        setStrategies((prev) => ({ ...prev, [opt.key]: e.target.checked }))
                      }
                      className="h-4 w-4 rounded accent-emerald-600"
                    />
                    <span>{opt.label}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {/* Reports & Sheet Sync */}
          <div className="pt-3 border-t border-slate-100 dark:border-slate-800 space-y-2">
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
              Relatórios e planilha
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                disabled={!bridgeConnected}
                onClick={onExportForceReport}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 rounded-xl cursor-pointer"
              >
                <Download className="h-3.5 w-3.5" />
                <span>Relatório cliente</span>
              </button>
              <button
                type="button"
                disabled={!bridgeConnected}
                onClick={onExportUpAcs}
                className="inline-flex items-center justify-center gap-1.5 px-3 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 disabled:opacity-45 rounded-xl cursor-pointer"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Lista UP (Sheets)</span>
              </button>
            </div>
            <button
              type="button"
              onClick={onOpenSyncModal}
              className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Importar ou atualizar planilha CSV</span>
            </button>
          </div>
        </section>
      </div>
      )}
    </div>
  );
}
