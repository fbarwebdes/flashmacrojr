import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowDown,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  FileText,
  Pause,
  Play,
  RefreshCw,
  Search,
  Terminal,
  XCircle,
} from 'lucide-react';
import { bridgeFetchLogs } from '../services/bridgeClient';
import type {
  AcsLiveStats,
  AgentLogEntry,
  DaemonState,
  ForceState,
} from '../types/flashmacro';
import { FieldHelp } from './FieldHelp';
import { InstantTooltip } from './InstantTooltip';

interface LogsViewProps {
  bridgeUrl: string;
  bridgeConnected: boolean;
  daemon: DaemonState;
  force: ForceState;
  initialSource?: 'agent' | 'force';
  acsStats: AcsLiveStats | null;
  macroConfirmedCount: number;
  macroAwaitingCount: number;
  acsSyncing: boolean;
  onRefreshAcsSync: () => void;
}

const CATEGORY_STYLE: Record<
  AgentLogEntry['category'],
  { label: string; badge: string }
> = {
  SAVED: {
    label: 'TR-069 Salvo',
    badge:
      'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
  OK: {
    label: 'Confirmado ACS',
    badge:
      'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/70 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800',
  },
  SGP: {
    label: 'Consulta SGP',
    badge:
      'bg-sky-100 text-sky-800 dark:bg-sky-950/70 dark:text-sky-300 border-sky-200 dark:border-sky-800',
  },
  ACS: {
    label: 'Varredura ACS',
    badge:
      'bg-indigo-100 text-indigo-800 dark:bg-indigo-950/70 dark:text-indigo-300 border-indigo-200 dark:border-indigo-800',
  },
  CPE: {
    label: 'Driver CPE',
    badge:
      'bg-stone-200/80 text-stone-800 dark:bg-stone-800 dark:text-stone-200 border-stone-300 dark:border-stone-700',
  },
  SYSTEM: {
    label: 'Sistema',
    badge:
      'bg-[#ECE7DC] text-[#1B4332] dark:bg-[#1B4332]/40 dark:text-[#74C69D] border-[#D4CEC2] dark:border-[#2D6A4F]',
  },
  WARN: {
    label: 'Aviso',
    badge:
      'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300 border-amber-200 dark:border-amber-800',
  },
  ERROR: {
    label: 'Erro',
    badge:
      'bg-rose-100 text-rose-800 dark:bg-rose-950/70 dark:text-rose-300 border-rose-200 dark:border-rose-800',
  },
  INFO: {
    label: 'Info',
    badge:
      'bg-stone-100 text-stone-700 dark:bg-[#232926] dark:text-[#B7BEB9] border-stone-200 dark:border-[#343C38]',
  },
};

type AcsPillFilter = 'ALL' | 'ATIVO' | 'AGUARDANDO' | 'INATIVO';

const ACS_PILL_META: Record<
  NonNullable<AgentLogEntry['acsStatusPill']>,
  { label: string; className: string }
> = {
  ATIVO: {
    label: 'Ativo no ACS',
    className:
      'bg-emerald-100 text-emerald-900 border-emerald-300 dark:bg-emerald-950/80 dark:text-emerald-300 dark:border-emerald-700',
  },
  AGUARDANDO: {
    label: 'Aguardando ACS',
    className:
      'bg-amber-100 text-amber-900 border-amber-300 dark:bg-amber-950/80 dark:text-amber-300 dark:border-amber-700',
  },
  INATIVO: {
    label: 'Não Ativo no ACS',
    className:
      'bg-rose-100 text-rose-900 border-rose-300 dark:bg-rose-950/80 dark:text-rose-300 dark:border-rose-700',
  },
  INFO: {
    label: 'Info',
    className:
      'bg-stone-100 text-stone-700 border-stone-200 dark:bg-[#232926] dark:text-[#B7BEB9] dark:border-[#343C38]',
  },
};

function inferAcsPill(entry: AgentLogEntry): NonNullable<AgentLogEntry['acsStatusPill']> {
  if (entry.acsStatusPill) return entry.acsStatusPill;
  if (entry.category === 'OK') return 'ATIVO';
  if (entry.category === 'SAVED') return 'AGUARDANDO';
  if (entry.category === 'ERROR' || entry.category === 'WARN') return 'INATIVO';
  return 'INFO';
}

export function LogsView({
  bridgeUrl,
  bridgeConnected,
  daemon,
  force,
  initialSource = 'agent',
  acsStats,
  macroConfirmedCount,
  macroAwaitingCount,
  acsSyncing,
  onRefreshAcsSync,
}: LogsViewProps) {
  const [logSource, setLogSource] = useState<'agent' | 'force'>(initialSource);
  const [viewMode, setViewMode] = useState<'simple' | 'detailed'>('simple');
  const [levelFilter, setLevelFilter] = useState<'ALL' | 'INFO' | 'WARNING' | 'ERROR'>('ALL');
  const [acsPillFilter, setAcsPillFilter] = useState<AcsPillFilter>('ALL');
  const [lineLimit, setLineLimit] = useState<number>(250);
  const [searchQuery, setSearchQuery] = useState('');
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [entries, setEntries] = useState<AgentLogEntry[]>([]);
  const [totalLines, setTotalLines] = useState(0);
  const [logPath, setLogPath] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [showFiltersDropdown, setShowFiltersDropdown] = useState(true);

  useEffect(() => {
    setLogSource(initialSource);
  }, [initialSource]);

  const containerRef = useRef<HTMLDivElement>(null);

  const loadLogs = useCallback(async () => {
    if (!bridgeConnected) return;
    setLoading(true);
    try {
      const payload = await bridgeFetchLogs(bridgeUrl, {
        lines: lineLimit,
        level: levelFilter,
        q: searchQuery,
        source: logSource,
      });
      setEntries(payload.entries);
      setTotalLines(payload.totalLines);
      setLogPath(payload.logPath);
      setErrorMsg(null);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : `Falha ao ler ${logSource}.log`);
    } finally {
      setLoading(false);
    }
  }, [bridgeConnected, bridgeUrl, levelFilter, lineLimit, logSource, searchQuery]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  useEffect(() => {
    if (!autoRefresh || !bridgeConnected) return;
    const id = window.setInterval(() => {
      void loadLogs();
    }, 3000);
    return () => window.clearInterval(id);
  }, [autoRefresh, bridgeConnected, loadLogs]);

  const scrollToBottom = () => {
    if (containerRef.current) {
      containerRef.current.scrollTop = containerRef.current.scrollHeight;
    }
  };

  const handleCopy = async () => {
    const text = entries.map((e) => e.raw).join('\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  const pillCounts = entries.reduce(
    (acc, e) => {
      const p = inferAcsPill(e);
      acc[p] = (acc[p] ?? 0) + 1;
      return acc;
    },
    { ATIVO: 0, AGUARDANDO: 0, INATIVO: 0, INFO: 0 } as Record<
      NonNullable<AgentLogEntry['acsStatusPill']>,
      number
    >,
  );

  const filteredByPill =
    acsPillFilter === 'ALL'
      ? entries
      : entries.filter((e) => inferAcsPill(e) === acsPillFilter);

  const displayedEntries =
    viewMode === 'simple'
      ? [...filteredByPill].filter((e) => e.source !== 'traceback').reverse()
      : filteredByPill;

  return (
    <div className="space-y-5 min-w-0">
      {/* Live ACS + Macro Strip inside Logs Tab */}
      <section className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl p-4 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-xs">
          <div className="flex items-center gap-2">
            <span
              className={`h-2 w-2 rounded-full ${
                daemon.running || force.running ? 'bg-emerald-500 animate-pulse' : 'bg-stone-400'
              }`}
              aria-hidden="true"
            />
            <span className="font-semibold text-[#141716] dark:text-[#F5F2EB]">
              {force.running
                ? `FORCE ativo (PID ${force.pid ?? '—'} · ${force.mode})`
                : daemon.running
                  ? `Agente ativo (PID ${daemon.pid ?? '—'})`
                  : 'Agentes parados'}
            </span>
          </div>
          <div className="text-[#57534E] dark:text-[#9CA39E] tabular-nums">
            ACS ({acsStats?.acsHost || 'Flashman'}):{' '}
            <strong className="text-[#141716] dark:text-[#F5F2EB]">
              {acsStats?.totalCpes ?? '—'} CPEs
            </strong>
            {acsStats?.online != null && (
              <span className="text-emerald-700 dark:text-emerald-400 ml-1">
                ({acsStats.online} online)
              </span>
            )}
          </div>
          <div className="text-[#57534E] dark:text-[#9CA39E] tabular-nums">
            Subidas pela Macro:{' '}
            <strong className="text-[#15803D] dark:text-emerald-400">
              {macroConfirmedCount} confirmadas
            </strong>
            {macroAwaitingCount > 0 && (
              <span className="text-[#B45309] dark:text-amber-400 ml-1">
                + {macroAwaitingCount} aguardando ACS
              </span>
            )}
          </div>
        </div>

        <button
          type="button"
          onClick={onRefreshAcsSync}
          disabled={acsSyncing || !bridgeConnected}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${acsSyncing ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          <span>{acsSyncing ? 'Sincronizando ACS...' : 'Refresh SYNC ACS'}</span>
        </button>
      </section>

      {/* Main Log Viewer Card */}
      <section className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl overflow-hidden">
        <div className="px-4 sm:px-5 py-4 border-b border-[#DDD6C7] dark:border-[#2C3330] flex flex-col gap-3 min-w-0">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 flex-wrap min-w-0">
              <Terminal className="h-4 w-4 text-[#1B4332] dark:text-[#52B788] shrink-0" aria-hidden="true" />
              <h2 className="text-base font-bold text-[#141716] dark:text-[#F5F2EB]">
                Logs ao Vivo ({logSource === 'force' ? 'force.log' : 'agent.log'})
              </h2>
              <div
                className="inline-flex rounded-lg border border-[#D4CEC2] dark:border-[#343C38] bg-[#F5F2EB] dark:bg-[#141716] p-0.5"
                role="group"
                aria-label="Selecionar arquivo de log"
              >
                <InstantTooltip
                  title="agent.log · Automação Principal"
                  description="Exibe a fila contínua 24/7 (agent.py) que monitora clientes offline e recheca o Flashman ACS em ritmo leve."
                  position="bottom"
                  align="left"
                >
                  <button
                    type="button"
                    onClick={() => setLogSource('agent')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                      logSource === 'agent'
                        ? 'bg-[#1B4332] text-[#F5F2EB]'
                        : 'text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9]'
                    }`}
                  >
                    agent.log
                  </button>
                </InstantTooltip>
                <InstantTooltip
                  title="force.log · Agente FORCE / Multi-Estratégia"
                  description="Exibe a varredura profunda (force.py) com auditoria real do ACS, 20 portas, :7547 e todos os 6 drivers."
                  position="bottom"
                  align="left"
                >
                  <button
                    type="button"
                    onClick={() => setLogSource('force')}
                    className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors cursor-pointer ${
                      logSource === 'force'
                        ? 'bg-amber-600 text-white'
                        : 'text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9]'
                    }`}
                  >
                    force.log
                  </button>
                </InstantTooltip>
              </div>
              <FieldHelp
                fieldLabel="Legenda das cores dos logs"
                title="O que significa cada cor nas tags do log"
                whatToAsk="Verde (TR-069 Salvo / Confirmado ACS): sucesso real no roteador ou confirmação no Flashman. Azul claro (Consulta SGP): leitura de IP/senha no ERP. Índigo (Varredura ACS): auditoria das páginas do Flashman. Cinza (Driver CPE): modelo detectado. Âmbar (Aviso): porta fechada, offline ou modelo sem TR-069. Vermelho (Erro): falha técnica ou senha recusada."
              />
              <FieldHelp
                fieldLabel="Logs ao Vivo (agent.log)"
                title="Como usar os Logs ao Vivo"
                whatToAsk="Aqui você acompanha em tempo real exatamente o que o agente está gravando no arquivo backend/logs/agent.log. Use o modo Simples para leitura rápida em português, ou o modo Detalhado (Raw) para ver cada linha técnica completa, workers (W1–W4) e tracebacks."
                example="Filtre por 'SAVED TR-069' ou 'W1' para inspecionar um worker específico."
              />
            </div>
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F] font-mono break-all">
              {logPath || `backend/logs/${logSource}.log`} · {totalLines} linhas totais
            </p>
          </div>

          {/* Quick Real-ACS Status Filter Pills */}
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setAcsPillFilter('ALL')}
              className={`px-2.5 py-1 text-xs font-semibold rounded-full border transition-colors cursor-pointer tabular-nums ${
                acsPillFilter === 'ALL'
                  ? 'bg-[#141716] text-[#F5F2EB] border-[#141716] dark:bg-[#F5F2EB] dark:text-[#141716]'
                  : 'bg-[#F5F2EB] dark:bg-[#141716] text-[#57534E] dark:text-[#9CA39E] border-[#DDD6C7] dark:border-[#343C38]'
              }`}
            >
              Todos ({entries.length})
            </button>
            <button
              type="button"
              onClick={() => setAcsPillFilter('ATIVO')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-full border transition-colors cursor-pointer tabular-nums ${
                acsPillFilter === 'ATIVO'
                  ? 'bg-emerald-600 text-white border-emerald-600'
                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
              }`}
            >
              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
              Ativo no ACS ({pillCounts.ATIVO})
            </button>
            <button
              type="button"
              onClick={() => setAcsPillFilter('AGUARDANDO')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-full border transition-colors cursor-pointer tabular-nums ${
                acsPillFilter === 'AGUARDANDO'
                  ? 'bg-amber-600 text-white border-amber-600'
                  : 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800'
              }`}
            >
              <Clock className="h-3.5 w-3.5" aria-hidden="true" />
              Aguardando ACS ({pillCounts.AGUARDANDO})
            </button>
            <button
              type="button"
              onClick={() => setAcsPillFilter('INATIVO')}
              className={`inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold rounded-full border transition-colors cursor-pointer tabular-nums ${
                acsPillFilter === 'INATIVO'
                  ? 'bg-rose-600 text-white border-rose-600'
                  : 'bg-rose-50 dark:bg-rose-950/50 text-rose-800 dark:text-rose-300 border-rose-200 dark:border-rose-800'
              }`}
            >
              <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
              Não Ativo no ACS ({pillCounts.INATIVO})
            </button>
          </div>

          {/* Mode Toggle + Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <div
              className="inline-flex rounded-lg border border-[#D4CEC2] dark:border-[#343C38] bg-[#F5F2EB] dark:bg-[#141716] p-0.5"
              role="group"
              aria-label="Modo de visualização do log"
            >
              <button
                type="button"
                onClick={() => setViewMode('simple')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  viewMode === 'simple'
                    ? 'bg-[#1B4332] text-[#F5F2EB]'
                    : 'text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9]'
                }`}
              >
                <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Simples</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode('detailed')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors cursor-pointer ${
                  viewMode === 'detailed'
                    ? 'bg-[#1B4332] text-[#F5F2EB]'
                    : 'text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9]'
                }`}
              >
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Detalhado ({logSource}.log)</span>
              </button>
            </div>

            <button
              type="button"
              onClick={() => setAutoRefresh((v) => !v)}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer ${
                autoRefresh
                  ? 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-[#F5F2EB] dark:bg-[#141716] text-[#57534E] dark:text-[#9CA39E] border-[#DDD6C7] dark:border-[#2C3330]'
              }`}
            >
              {autoRefresh ? (
                <Pause className="h-3.5 w-3.5" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{autoRefresh ? 'Ao vivo (3s)' : 'Pausado'}</span>
            </button>

            <button
              type="button"
              onClick={() => void loadLogs()}
              disabled={loading || !bridgeConnected}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#F5F2EB] dark:bg-[#141716] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#232926] cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} aria-hidden="true" />
              <span>Atualizar</span>
            </button>

            <button
              type="button"
              onClick={handleCopy}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#57534E] dark:text-[#D4CEC2] bg-[#F5F2EB] dark:bg-[#141716] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#232926] cursor-pointer"
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-emerald-600" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span>{copied ? 'Copiado' : 'Copiar'}</span>
            </button>
          </div>
        </div>

        {/* Collapsible Filter Bar Dropdown */}
        <div className="border-b border-[#E8E2D5] dark:border-[#262C29] bg-[#F5F2EB]/60 dark:bg-[#141716]/60">
          <button
            type="button"
            onClick={() => setShowFiltersDropdown((v) => !v)}
            className="w-full px-5 py-2.5 flex items-center justify-between text-xs font-medium text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F5F2EB] cursor-pointer"
          >
            <span>Filtros e busca no log ({entries.length} linhas exibidas)</span>
            <ChevronDown
              className={`h-4 w-4 transition-transform ${showFiltersDropdown ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>

          {showFiltersDropdown && (
            <div className="px-5 pb-3.5 grid grid-cols-1 sm:grid-cols-12 gap-3">
              <div className="sm:col-span-6 relative">
                <Search
                  className="h-3.5 w-3.5 text-[#8C867C] absolute left-3 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filtrar por cliente, IP, worker (W1..W4), SAVED, UNREACHABLE..."
                  className="w-full pl-9 pr-3 py-2 text-xs bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                />
              </div>

              <div className="sm:col-span-3">
                <select
                  aria-label="Filtrar por nível de log"
                  value={levelFilter}
                  onChange={(e) => setLevelFilter(e.target.value as typeof levelFilter)}
                  className="w-full px-3 py-2 text-xs bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg text-[#141716] dark:text-[#F2EFE9] focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                >
                  <option value="ALL">Nível: Todos</option>
                  <option value="INFO">Somente INFO</option>
                  <option value="WARNING">Somente WARNING</option>
                  <option value="ERROR">Somente ERROR</option>
                </select>
              </div>

              <div className="sm:col-span-3 flex items-center gap-2">
                <select
                  aria-label="Quantidade de linhas do log"
                  value={lineLimit}
                  onChange={(e) => setLineLimit(Number(e.target.value))}
                  className="flex-1 px-3 py-2 text-xs bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg text-[#141716] dark:text-[#F2EFE9] focus:outline-none focus:ring-2 focus:ring-[#1B4332]"
                >
                  <option value={100}>Últimas 100 linhas</option>
                  <option value={250}>Últimas 250 linhas</option>
                  <option value={500}>Últimas 500 linhas</option>
                  <option value={1000}>Últimas 1000 linhas</option>
                </select>

                {viewMode === 'detailed' && (
                  <button
                    type="button"
                    onClick={scrollToBottom}
                    title="Ir para a última linha"
                    className="p-2 text-xs text-[#57534E] dark:text-[#B7BEB9] bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#232926] cursor-pointer"
                  >
                    <ArrowDown className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Log Content */}
        {!bridgeConnected ? (
          <div className="p-8 text-center text-sm text-[#6B665D] dark:text-[#8C948F]">
            Conecte a API Local (porta 8787) para visualizar o arquivo{' '}
            <code className="font-mono">agent.log</code> em tempo real.
          </div>
        ) : errorMsg ? (
          <div className="p-6 text-sm text-rose-700 dark:text-rose-400">{errorMsg}</div>
        ) : viewMode === 'simple' ? (
          <div
            ref={containerRef}
            className="max-h-[580px] overflow-y-auto divide-y divide-[#E8E2D5] dark:divide-[#262C29]"
          >
            {displayedEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-[#6B665D] dark:text-[#8C948F]">
                Nenhuma linha encontrada com os filtros atuais.
              </div>
            ) : (
              displayedEntries.map((entry) => {
                const style = CATEGORY_STYLE[entry.category] ?? CATEGORY_STYLE.INFO;
                const pillKey = inferAcsPill(entry);
                const pill = ACS_PILL_META[pillKey];
                const PillIcon =
                  pillKey === 'ATIVO'
                    ? CheckCircle2
                    : pillKey === 'AGUARDANDO'
                      ? Clock
                      : pillKey === 'INATIVO'
                        ? XCircle
                        : null;
                return (
                  <div
                    key={`${entry.lineNumber}-${entry.timestamp}`}
                    className="px-4 sm:px-5 py-3 flex flex-col gap-1.5 hover:bg-[#F5F2EB]/70 dark:hover:bg-[#232926]/50 transition-colors min-w-0"
                  >
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="font-mono text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums shrink-0">
                        {entry.timestamp ? entry.timestamp.slice(11, 19) : `#${entry.lineNumber}`}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-xs font-semibold rounded-full border whitespace-nowrap shrink-0 ${pill.className}`}
                      >
                        {PillIcon && <PillIcon className="h-3 w-3 shrink-0" aria-hidden="true" />}
                        {pill.label}
                      </span>
                      {pillKey === 'INFO' && (
                        <span
                          className={`inline-flex items-center px-2 py-0.5 text-xs font-medium rounded-full border whitespace-nowrap shrink-0 ${style.badge}`}
                        >
                          {style.label}
                        </span>
                      )}
                      {entry.worker && (
                        <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-[#ECE7DC] dark:bg-[#232926] text-[#141716] dark:text-[#D4CEC2] shrink-0">
                          {entry.worker}
                        </span>
                      )}
                    </div>
                    <p className="text-sm text-[#141716] dark:text-[#F2EFE9] leading-snug break-words min-w-0">
                      {entry.summary}
                    </p>
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div
            ref={containerRef}
            className="max-h-[600px] overflow-auto bg-[#111413] text-[#E6E2D8] font-mono text-xs leading-relaxed p-4 space-y-0.5"
          >
            {displayedEntries.length === 0 ? (
              <div className="py-8 text-center text-[#8C948F]">
                Nenhuma linha encontrada com os filtros atuais.
              </div>
            ) : (
              displayedEntries.map((entry) => {
                const pillKey = inferAcsPill(entry);
                const pill = ACS_PILL_META[pillKey];
                const colorClass =
                  pillKey === 'ATIVO'
                    ? 'text-emerald-400'
                    : pillKey === 'AGUARDANDO'
                      ? 'text-amber-300'
                      : pillKey === 'INATIVO'
                        ? 'text-rose-400'
                        : 'text-[#DCE1DD]';
                return (
                  <div key={entry.lineNumber} className="flex flex-wrap sm:flex-nowrap items-start gap-2 hover:bg-white/5 px-1.5 py-0.5 rounded">
                    <span className="text-[#6E7872] select-none tabular-nums text-right w-10 shrink-0">
                      {entry.lineNumber}
                    </span>
                    <span
                      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-sans font-semibold rounded-full border whitespace-nowrap shrink-0 ${pill.className}`}
                    >
                      {pill.label}
                    </span>
                    <span className={`whitespace-pre-wrap break-words min-w-0 flex-1 ${colorClass}`}>
                      {entry.raw}
                    </span>
                  </div>
                );
              })
            )}
          </div>
        )}
      </section>
    </div>
  );
}

