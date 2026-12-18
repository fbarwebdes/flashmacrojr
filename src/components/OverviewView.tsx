import { useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Download,
  RefreshCw,
  Server,
  Settings,
  ShieldCheck,
  StepForward,
  Terminal,
} from 'lucide-react';
import type {
  AcsLiveStats,
  ActiveTab,
  AgentConfigState,
  AgentEvent,
  AgentStatus,
  ClientTask,
  DaemonState,
} from '../types/flashmacro';
import {
  computeQueueSummary,
  ERROR_STATUSES,
  pickNextPendingTask,
  STATUS_META,
} from '../utils/flashmacroLogic';
import { FieldHelp } from './FieldHelp';
import { StatusText } from './StatusText';

interface OverviewViewProps {
  clients: ClientTask[];
  events: AgentEvent[];
  config: AgentConfigState;
  daemon: DaemonState;
  acsStats: AcsLiveStats | null;
  acsSyncing: boolean;
  bridgeConnected: boolean;
  onRefreshAcsSync: () => void;
  onRunNextStep: () => void;
  onVerifyAcsSweep: () => void;
  onExportCsv: () => void;
  onToggleDryRun: () => void;
  onSelectClient: (client: ClientTask) => void;
  onNavigate: (tab: ActiveTab) => void;
}

const STATUS_HELP_DESCRIPTIONS: Partial<Record<AgentStatus, string>> = {
  OK: 'Configurado pela macro e confirmado como Online no Flashman ACS.',
  JA_NO_ACS: 'Já estava Online com TR-069 no Flashman antes da macro atuar.',
  AGUARDANDO_ACS: 'TR-069 salvo no roteador; aguardando próxima varredura de confirmação no ACS.',
  PENDING: 'Cliente ativo na fila pronto para o próximo worker disponível.',
  OFFLINE: 'Sem sessão ativa no Radius do SGP durante a última consulta.',
  UNREACHABLE: 'IP online no Radius, mas o roteador não respondeu nas portas configuradas (ex.: 1717, 80, 8080).',
  UNSUPPORTED_UI: 'Interface do roteador exige ajuste de driver ou revisão manual.',
  SEM_TR069: 'Modelo ou firmware sem suporte ao protocolo TR-069.',
  ERRO_CPE: 'Falha temporária durante navegação no roteador; entra automaticamente na próxima tentativa.',
  ERRO_SGP: 'Falha temporária na leitura do SGP; entra automaticamente na próxima tentativa.',
  AUTH_FAILED: 'Senha registrada no SGP foi recusada pelo roteador (evita bloqueio por tentativas).',
  SEM_SENHA_SGP: 'Cadastro do cliente no SGP não possui senha do roteador preenchida.',
  SUSPENSO: 'Contrato suspenso na planilha; mantido fora da fila ativa.',
};

function formatShortTime(iso: string): string {
  if (!iso) return '—';
  try {
    const dt = new Date(iso);
    if (!Number.isNaN(dt.getTime())) {
      return dt.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    }
  } catch {
    // fallback below
  }
  const match = /T(\d{2}:\d{2})/.exec(iso);
  return match ? match[1] : iso.slice(0, 16);
}

function friendlyEventLabel(eventType: string): string {
  if (eventType === 'SYNC') return 'Planilha atualizada';
  if (eventType === 'ACS_SYNC') return 'Leitura real do ACS';
  if (eventType === 'DAEMON') return 'Automação';
  const known = STATUS_META[eventType as keyof typeof STATUS_META];
  return known ? known.label : eventType;
}

export function OverviewView({
  clients,
  events,
  config,
  daemon,
  acsStats,
  acsSyncing,
  bridgeConnected,
  onRefreshAcsSync,
  onRunNextStep,
  onVerifyAcsSweep,
  onExportCsv,
  onToggleDryRun,
  onSelectClient,
  onNavigate,
}: OverviewViewProps) {
  const [statusDropdownOpen, setStatusDropdownOpen] = useState(false);
  const [paramsDropdownOpen, setParamsDropdownOpen] = useState(false);

  const summary = computeQueueSummary(clients);
  const nextTask = pickNextPendingTask(clients, daemon.retryOffline);

  const statusBreakdown = useMemo(() => {
    const counts: Partial<Record<AgentStatus, number>> = {};
    for (const c of clients) {
      counts[c.agent_status] = (counts[c.agent_status] ?? 0) + 1;
    }
    return (Object.entries(counts) as [AgentStatus, number][]).sort((a, b) => b[1] - a[1]);
  }, [clients]);

  const attentionClients = clients
    .filter((c) => ERROR_STATUSES.has(c.agent_status) || c.agent_status === 'OFFLINE')
    .slice(0, 5);

  const recentEvents = events.slice(0, 5);

  const actionableTotal = Math.max(1, summary.total - summary.skipped);
  const pctOk = Math.round((summary.completed / actionableTotal) * 100);
  const pctAwaiting = Math.round((summary.awaitingAcs / actionableTotal) * 100);
  const pctPending = Math.round((summary.pending / actionableTotal) * 100);
  const pctError = Math.max(0, 100 - pctOk - pctAwaiting - pctPending);

  const macroConfiguredTotal = summary.completed + summary.awaitingAcs;
  const acsHostLabel =
    acsStats?.acsHost ||
    (config.acsUrl || '').replace(/^https?:\/\//i, '').replace(/\/.*$/, '') ||
    'Ambiente Flashman ACS';

  return (
    <div className="space-y-6">
      {/* Real-Time ACS + Macro Hero Panel with Refresh SYNC button */}
      <section
        aria-label="Contagem real do ambiente ACS e subidas da macro"
        className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl p-5 sm:p-6 space-y-5"
      >
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <Server className="h-4 w-4 text-[#1B4332] dark:text-[#52B788]" aria-hidden="true" />
              <h2 className="text-base sm:text-lg font-bold text-[#141716] dark:text-[#F5F2EB]">
                Ambiente ACS em Tempo Real · {acsHostLabel}
              </h2>
              <FieldHelp
                fieldLabel="Ambiente ACS em Tempo Real"
                title="Leitura direta do Flashman ACS"
                whatToAsk="Este painel consulta diretamente a tela de dispositivos (/devicelist) do Flashman do cliente para mostrar a quantidade exata de CPEs já presentes no ACS, lado a lado com as CPEs subidas por esta macro. O botão Refresh SYNC atualiza a contagem sem interromper o agente em execução."
                example="Clique em Refresh SYNC a qualquer momento para comparar o total real do ACS com a fila."
              />
            </div>
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F]">
              {acsStats?.syncedAt
                ? `Última leitura direta do ACS às ${formatShortTime(acsStats.syncedAt)}`
                : 'Clique em Refresh SYNC para ler a contagem exata diretamente do Flashman ACS.'}
              {daemon.running && (
                <span className="ml-2 text-emerald-700 dark:text-emerald-400 font-medium">
                  · Agente ativo (PID {daemon.pid ?? '—'})
                </span>
              )}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onRefreshAcsSync}
              disabled={acsSyncing || !bridgeConnected}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] disabled:opacity-50 rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${acsSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              <span>{acsSyncing ? 'Sincronizando ACS...' : 'Refresh SYNC'}</span>
            </button>

            <button
              type="button"
              onClick={() => onNavigate('logs')}
              className="inline-flex items-center gap-1.5 px-3.5 py-2.5 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#F5F2EB] dark:bg-[#141716] border border-[#DDD6C7] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#232926] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Terminal className="h-3.5 w-3.5 text-[#1B4332] dark:text-[#52B788]" aria-hidden="true" />
              <span>Ver agent.log</span>
            </button>
          </div>
        </div>

        {/* Side-by-Side Exact Counts: ACS Real vs Macro Uploaded */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* Card 1: Real ACS Count */}
          <div className="rounded-xl border border-[#DDD6C7] dark:border-[#2C3330] bg-[#F5F2EB]/70 dark:bg-[#141716] p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#57534E] dark:text-[#9CA39E]">
                Encontradas no ACS (Real)
              </span>
              <FieldHelp
                fieldLabel="CPEs Encontradas no ACS"
                title="Total real no ambiente Flashman"
                whatToAsk="Quantidade exata exibida nos cartões oficiais do Flashman ACS do cliente (Total de CPEs, Online, Instável e Offline), incluindo equipamentos já existentes antes da macro e os recém-subidos."
                align="right"
              />
            </div>

            <div className="mt-2.5 flex items-baseline gap-3">
              <span className="font-display text-4xl font-bold tracking-tight text-[#141716] dark:text-[#F5F2EB] tabular-nums">
                {acsStats?.totalCpes ?? '—'}
              </span>
              <span className="text-xs text-[#6B665D] dark:text-[#8C948F]">
                CPEs registradas no Flashman
              </span>
            </div>

            <div className="mt-3 pt-3 border-t border-[#E4DDD0] dark:border-[#262C29] grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div>
                <p className="text-[#6B665D] dark:text-[#8C948F]">Online</p>
                <p className="font-semibold text-[#15803D] dark:text-emerald-400">
                  {acsStats?.online ?? '—'}
                </p>
              </div>
              <div>
                <p className="text-[#6B665D] dark:text-[#8C948F]">Instável</p>
                <p className="font-semibold text-[#B45309] dark:text-amber-400">
                  {acsStats?.unstable ?? '—'}
                </p>
              </div>
              <div>
                <p className="text-[#6B665D] dark:text-[#8C948F]">Offline</p>
                <p className="font-semibold text-[#57534E] dark:text-[#B7BEB9]">
                  {acsStats?.offline ?? '—'}
                </p>
              </div>
            </div>
            {acsStats?.error && (
              <p className="mt-2 text-[11px] text-amber-700 dark:text-amber-400">
                {acsStats.error}
              </p>
            )}
          </div>

          {/* Card 2: Macro Uploaded Count */}
          <div className="rounded-xl border border-[#DDD6C7] dark:border-[#2C3330] bg-[#F5F2EB]/70 dark:bg-[#141716] p-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold uppercase tracking-wider text-[#57534E] dark:text-[#9CA39E]">
                Subidas pela Macro (Confirmadas + Aguardando)
              </span>
              <FieldHelp
                fieldLabel="CPEs Subidas pela Macro"
                title="Contagem da automação FlashMacroJr"
                whatToAsk="Mostra quantas CPEs da planilha a macro já configurou com TR-069 apontando para a porta 57547. 'Confirmadas' já foram validadas Online no Flashman; 'Aguardando ACS' já tiveram o TR-069 salvo no roteador e serão promovidas na próxima varredura do Passo 2."
                align="right"
              />
            </div>

            <div className="mt-2.5 flex items-baseline gap-3 flex-wrap">
              <span className="font-display text-4xl font-bold tracking-tight text-[#15803D] dark:text-emerald-400 tabular-nums">
                {summary.completed}
              </span>
              <span className="text-xs font-medium text-[#15803D] dark:text-emerald-400">
                confirmadas no ACS
              </span>
              {summary.awaitingAcs > 0 && (
                <span className="text-xs font-semibold text-[#B45309] dark:text-amber-400 tabular-nums">
                  + {summary.awaitingAcs} salvas aguardando varredura
                </span>
              )}
            </div>

            <div className="mt-3 pt-3 border-t border-[#E4DDD0] dark:border-[#262C29] grid grid-cols-3 gap-2 text-xs tabular-nums">
              <div>
                <p className="text-[#6B665D] dark:text-[#8C948F]">Total configurado</p>
                <p className="font-semibold text-[#141716] dark:text-[#F5F2EB]">
                  {macroConfiguredTotal}
                </p>
              </div>
              <div>
                <p className="text-[#6B665D] dark:text-[#8C948F]">Na fila agora</p>
                <p className="font-semibold text-[#1B4332] dark:text-[#52B788]">
                  {summary.pending}
                </p>
              </div>
              <div>
                <p className="text-[#6B665D] dark:text-[#8C948F]">Taxa da base ativa</p>
                <p className="font-semibold text-[#141716] dark:text-[#F5F2EB]">
                  {summary.completionRate}%
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Clean 4-Metric KPI Strip with Contextual ? Help */}
      <section aria-label="Resumo dos clientes">
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-[#DDD6C7] dark:divide-[#2C3330]">
          <div className="p-5 border-r border-[#DDD6C7] dark:border-[#2C3330] lg:border-r-0">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-[#57534E] dark:text-[#9CA39E]">
                Total na planilha
              </p>
              <FieldHelp
                fieldLabel="Total na planilha"
                title="Base importada do Google Sheets"
                whatToAsk="Quantidade de clientes únicos importados da planilha do cliente. Contratos suspensos ficam marcados como 'fora da fila' e não são tocados pela automação."
              />
            </div>
            <p className="mt-2 font-display text-[28px] leading-none font-bold tracking-tight text-[#141716] dark:text-[#F5F2EB] tabular-nums">
              {summary.total}
            </p>
            <p className="mt-2 text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums">
              {summary.skipped} fora da fila (suspensos/sem TR-069)
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-[#57534E] dark:text-[#9CA39E]">
                Confirmados (OK)
              </p>
              <FieldHelp
                fieldLabel="Confirmados"
                title="CPEs validadas no Flashman"
                whatToAsk="Soma de clientes com status OK (subidos pela macro e validados Online no ACS) + JA_NO_ACS (já estavam online com TR-069)."
              />
            </div>
            <p className="mt-2 font-display text-[28px] leading-none font-bold tracking-tight text-[#15803D] dark:text-emerald-400 tabular-nums">
              {summary.completed}
            </p>
            <p className="mt-2 text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums">
              {summary.completionRate}% prontos no Flashman
            </p>
          </div>

          <div className="p-5 border-r border-[#DDD6C7] dark:border-[#2C3330] lg:border-r-0">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-[#57534E] dark:text-[#9CA39E]">
                Aguardando ACS
              </p>
              <FieldHelp
                fieldLabel="Aguardando confirmação"
                title="Configurados aguardando Passo 2"
                whatToAsk="A macro já salvou os parâmetros TR-069 nesses roteadores e seguiu para o próximo sem travar. Na varredura do Passo 2 (ou ao clicar em 'Confirmar no Flashman'), os que já apareceram Online sobem para OK."
              />
            </div>
            <p className="mt-2 font-display text-[28px] leading-none font-bold tracking-tight text-[#B45309] dark:text-amber-400 tabular-nums">
              {summary.awaitingAcs}
            </p>
            <p className="mt-2 text-xs text-[#6B665D] dark:text-[#8C948F]">
              TR-069 salvo, prontos para confirmar
            </p>
          </div>

          <div className="p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="text-[13px] font-medium text-[#57534E] dark:text-[#9CA39E]">
                Na fila e pendências
              </p>
              <FieldHelp
                fieldLabel="Na fila e pendências"
                title="Clientes restantes para trabalhar"
                whatToAsk="Inclui clientes ainda na fila (PENDING) mais clientes temporariamente offline, inacessíveis na porta remota ou que precisam de revisão de senha/driver."
                align="right"
              />
            </div>
            <p className="mt-2 font-display text-[28px] leading-none font-bold tracking-tight text-[#1B4332] dark:text-[#52B788] tabular-nums">
              {summary.pending + summary.errors + summary.offline}
            </p>
            <p className="mt-2 text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums">
              {summary.pending} na fila · {summary.errors + summary.offline} para revisar
            </p>
          </div>
        </div>
      </section>

      {/* Main Action Card */}
      <section className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
          <div className="space-y-1">
            <h2 className="text-lg font-bold text-[#141716] dark:text-[#F5F2EB]">
              Ações rápidas da fila
            </h2>
            <p className="text-sm text-[#57534E] dark:text-[#9CA39E]">
              {daemon.running
                ? `Automação em andamento: ${daemon.currentStepLabel}`
                : nextTask
                  ? `Próximo da fila: ${nextTask.client_name}`
                  : 'Todos os clientes elegíveis já foram processados.'}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={onRunNextStep}
              disabled={!nextTask}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <StepForward className="h-3.5 w-3.5 text-[#1B4332] dark:text-[#52B788]" aria-hidden="true" />
              <span>Processar próximo</span>
            </button>

            <button
              type="button"
              onClick={onVerifyAcsSweep}
              disabled={summary.awaitingAcs === 0}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#15803D] dark:text-emerald-400" aria-hidden="true" />
              <span>Confirmar no Flashman ({summary.awaitingAcs})</span>
            </button>

            <button
              type="button"
              onClick={onExportCsv}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#57534E] dark:text-[#D4CEC2] bg-[#F5F2EB] dark:bg-[#141716] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#232926] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5 text-[#6B665D] dark:text-[#9CA39E]" aria-hidden="true" />
              <span>Baixar planilha</span>
            </button>
          </div>
        </div>

        {/* Progress Bar */}
        <div className="space-y-2 pt-2">
          <div className="flex items-center justify-between text-xs text-[#57534E] dark:text-[#9CA39E] tabular-nums">
            <span>Progresso geral ({summary.completionRate}% concluído)</span>
            <span>
              {summary.completed} prontos · {summary.awaitingAcs} aguardando · {summary.pending} na fila
            </span>
          </div>
          <div
            className="h-2 w-full bg-[#ECE7DC] dark:bg-[#262C29] rounded-full overflow-hidden flex"
            role="img"
            aria-label={`Progresso: ${pctOk}% concluídos, ${pctAwaiting}% aguardando, ${pctPending}% na fila`}
          >
            <div style={{ width: `${pctOk}%` }} className="bg-[#16A34A] dark:bg-emerald-500 transition-all duration-200" />
            <div style={{ width: `${pctAwaiting}%` }} className="bg-[#D97706] dark:bg-amber-500 transition-all duration-200" />
            <div style={{ width: `${pctPending}%` }} className="bg-[#2563EB] dark:bg-blue-500 transition-all duration-200" />
            <div style={{ width: `${pctError}%` }} className="bg-[#DC2626] dark:bg-rose-500 transition-all duration-200" />
          </div>
        </div>

        {/* Bottom Row: Test Mode + Supported Models Reminder */}
        <div className="pt-4 border-t border-[#E8E2D5] dark:border-[#262C29] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <div className="inline-flex items-center gap-2">
            <label className="inline-flex items-center gap-2.5 text-xs text-[#57534E] dark:text-[#B7BEB9] cursor-pointer select-none">
              <input
                type="checkbox"
                checked={config.dryRun}
                onChange={onToggleDryRun}
                className="h-4 w-4 rounded border-[#D4CEC2] dark:border-[#343C38] accent-[#1B4332]"
              />
              <span>Ativar modo teste (verifica sem alterar o roteador)</span>
            </label>
            <FieldHelp
              fieldLabel="Modo teste (Dry-Run)"
              title="Simulação segura sem alterações"
              whatToAsk="Quando marcado, a macro faz login no roteador e localiza o menu TR-069, mas NÃO clica em Salvar. Deixe desmarcado durante a subida real em produção."
            />
          </div>

          <button
            type="button"
            onClick={() => onNavigate('instructions')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E] dark:text-[#B7BEB9] hover:text-[#1B4332] dark:hover:text-[#52B788] transition-colors cursor-pointer"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D] dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Drivers ativos: Intelbras, TP-Link, Mercusys, ZTE + Fallback</span>
            <BookOpen className="h-3.5 w-3.5 ml-0.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </section>

      {/* Organized Collapsible Dropdowns: Status Breakdown + User Parameters Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 items-start">
        {/* Dropdown 1: Detailed Status Breakdown */}
        <section className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setStatusDropdownOpen((v) => !v)}
            aria-expanded={statusDropdownOpen}
            className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#F5F2EB]/60 dark:hover:bg-[#232926]/50 transition-colors cursor-pointer"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#141716] dark:text-[#F5F2EB]">
                Detalhamento por status da fila ({statusBreakdown.length} categorias)
              </h3>
              <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5">
                Clique para expandir a contagem exata e o significado de cada status
              </p>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-[#6B665D] dark:text-[#8C948F] shrink-0 transition-transform ${
                statusDropdownOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {statusDropdownOpen && (
            <div className="border-t border-[#E8E2D5] dark:border-[#262C29] divide-y divide-[#E8E2D5] dark:divide-[#262C29]">
              {statusBreakdown.map(([st, count]) => (
                <div
                  key={st}
                  className="px-5 py-3 flex items-center justify-between gap-4 text-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <StatusText status={st} />
                      <span className="font-mono text-[11px] text-[#8C867C]">({st})</span>
                    </div>
                    {STATUS_HELP_DESCRIPTIONS[st] && (
                      <p className="text-[11px] text-[#6B665D] dark:text-[#8C948F] mt-0.5">
                        {STATUS_HELP_DESCRIPTIONS[st]}
                      </p>
                    )}
                  </div>
                  <span className="font-mono text-sm font-bold text-[#141716] dark:text-[#F5F2EB] tabular-nums shrink-0">
                    {count}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Dropdown 2: Active User-Filled Parameters (Easy to Interpret) */}
        <section className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl overflow-hidden">
          <button
            type="button"
            onClick={() => setParamsDropdownOpen((v) => !v)}
            aria-expanded={paramsDropdownOpen}
            className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#F5F2EB]/60 dark:hover:bg-[#232926]/50 transition-colors cursor-pointer"
          >
            <div>
              <h3 className="text-sm font-semibold text-[#141716] dark:text-[#F5F2EB]">
                Parâmetros ativos configurados (resumo rápido)
              </h3>
              <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5">
                Veja facilmente a URL TR-069, portas, workers e túnel usados agora
              </p>
            </div>
            <ChevronDown
              className={`h-4 w-4 text-[#6B665D] dark:text-[#8C948F] shrink-0 transition-transform ${
                paramsDropdownOpen ? 'rotate-180' : ''
              }`}
              aria-hidden="true"
            />
          </button>

          {paramsDropdownOpen && (
            <div className="border-t border-[#E8E2D5] dark:border-[#262C29] p-5 space-y-3 text-xs">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="p-3 rounded-lg bg-[#F5F2EB]/70 dark:bg-[#141716] border border-[#E8E2D5] dark:border-[#262C29]">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[#6B665D] dark:text-[#8C948F]">URL TR-069 aplicada</span>
                    <FieldHelp
                      fieldLabel="URL TR-069 aplicada"
                      title="Endereço gravado no roteador"
                      whatToAsk="Endereço HTTP padrão gravado em cada roteador para subir no Flashman ACS do provedor (ex.: porta 57547 em HTTP para máxima compatibilidade)."
                      example="http://acs.isp-provedor.net.br:57547"
                    />
                  </div>
                  <p className="mt-1 font-mono text-[11px] font-semibold text-[#141716] dark:text-[#F2EFE9] break-all">
                    {config.acsTr069Url || '—'}
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-[#F5F2EB]/70 dark:bg-[#141716] border border-[#E8E2D5] dark:border-[#262C29]">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[#6B665D] dark:text-[#8C948F]">Workers simultâneos</span>
                    <FieldHelp
                      fieldLabel="Workers simultâneos"
                      title="Ritmo paralelo da macro"
                      whatToAsk="Quantidade de navegadores configurando roteadores ao mesmo tempo pelo túnel SSH. O valor 4 entrega ótimo ritmo sem sobrecarregar a rede do provedor."
                      example="4"
                      align="right"
                    />
                  </div>
                  <p className="mt-1 font-mono text-sm font-semibold text-[#141716] dark:text-[#F2EFE9]">
                    {config.maxWorkers ?? 4} workers · Inform {config.tr069InformInterval}s
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-[#F5F2EB]/70 dark:bg-[#141716] border border-[#E8E2D5] dark:border-[#262C29]">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[#6B665D] dark:text-[#8C948F]">Portas remotas CPE</span>
                    <FieldHelp
                      fieldLabel="Portas remotas CPE"
                      title="Ordem de tentativa de acesso web"
                      whatToAsk="Portas testadas pela macro para abrir a interface web de cada roteador na rede do cliente (ex.: 1717, 80, 8080)."
                    />
                  </div>
                  <p className="mt-1 font-mono text-xs font-semibold text-[#141716] dark:text-[#F2EFE9]">
                    {config.cpePorts || '1717,80,8080'} · Horário: {config.activeHours || '24/7'}
                  </p>
                </div>

                <div className="p-3 rounded-lg bg-[#F5F2EB]/70 dark:bg-[#141716] border border-[#E8E2D5] dark:border-[#262C29]">
                  <div className="flex items-center justify-between gap-1">
                    <span className="text-[#6B665D] dark:text-[#8C948F]">Conexões ativas</span>
                    <FieldHelp
                      fieldLabel="Conexões ativas"
                      title="Status do Túnel SSH e Sessão SGP"
                      whatToAsk="O Túnel SSH SOCKS5 permite alcançar os IPs internos dos clientes (100.64.x.x) sem VPN; a sessão SGP permite buscar o IP ativo e a senha de cada roteador."
                      align="right"
                    />
                  </div>
                  <p className="mt-1 text-xs font-semibold text-[#141716] dark:text-[#F2EFE9]">
                    SSH: {daemon.tunnelConnected ? 'Conectado' : 'Desconectado'} · SGP:{' '}
                    {daemon.sgpSessionValid ? 'Sessão válida' : 'Requer login'}
                  </p>
                </div>
              </div>

              <div className="pt-1 flex justify-end">
                <button
                  type="button"
                  onClick={() => onNavigate('config')}
                  className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline cursor-pointer"
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Ajustar parâmetros em Configurar</span>
                </button>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* Two-Column Clean Summary */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        <section className="xl:col-span-7 bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#DDD6C7] dark:border-[#2C3330] flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-[#141716] dark:text-[#F5F2EB]">
                Clientes para revisar
              </h3>
              <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5">
                Casos com senha recusada, sem conexão ou sem acesso remoto
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('queue')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Ver todos</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          {attentionClients.length === 0 ? (
            <div className="p-8 text-center">
              <p className="text-sm font-medium text-[#141716] dark:text-[#F2EFE9]">
                Nenhuma pendência aberta
              </p>
              <p className="mt-1 text-xs text-[#6B665D] dark:text-[#8C948F]">
                Todos os clientes processados até aqui seguiram normalmente.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-[#E8E2D5] dark:divide-[#262C29]">
              {attentionClients.map((client) => (
                <li
                  key={client.id}
                  className="px-5 py-3.5 flex items-center justify-between gap-4 hover:bg-[#F5F2EB]/70 dark:hover:bg-[#232926]/60 transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#141716] dark:text-[#F2EFE9] truncate">
                      {client.client_name}
                    </p>
                    <div className="mt-1">
                      <StatusText status={client.agent_status} />
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectClient(client)}
                    aria-label={`Ver detalhes de ${client.client_name}`}
                    className="text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Ver detalhes
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="xl:col-span-5 bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b border-[#DDD6C7] dark:border-[#2C3330] flex items-center justify-between gap-4">
            <div>
              <h3 className="text-base font-semibold text-[#141716] dark:text-[#F5F2EB]">
                Últimas atualizações
              </h3>
              <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5">
                Atividades recentes registradas pelo sistema
              </p>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => onNavigate('logs')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline whitespace-nowrap cursor-pointer"
              >
                <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Logs</span>
              </button>
              <button
                type="button"
                onClick={() => onNavigate('events')}
                className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline whitespace-nowrap cursor-pointer"
              >
                <span>Histórico</span>
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
          </div>

          <ul className="divide-y divide-[#E8E2D5] dark:divide-[#262C29]">
            {recentEvents.map((ev) => (
              <li key={ev.id} className="px-5 py-3.5">
                <div className="flex items-center justify-between gap-2 text-xs text-[#6B665D] dark:text-[#8C948F]">
                  <span className="font-medium text-[#141716] dark:text-[#E8E2D5]">
                    {friendlyEventLabel(ev.event_type)}
                  </span>
                  <span className="font-mono tabular-nums">
                    {formatShortTime(ev.created_at)}
                  </span>
                </div>
                <p className="mt-1 text-sm font-medium text-[#141716] dark:text-[#F2EFE9] truncate">
                  {ev.client_name === 'SYSTEM' ? 'Sistema' : ev.client_name}
                </p>
                <p className="mt-0.5 text-xs text-[#57534E] dark:text-[#9CA39E] line-clamp-2">
                  {ev.detail}
                </p>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </div>
  );
}
