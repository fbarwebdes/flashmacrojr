import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Download,
  ShieldCheck,
  StepForward,
} from 'lucide-react';
import type {
  ActiveTab,
  AgentConfigState,
  AgentEvent,
  ClientTask,
  DaemonState,
} from '../types/flashmacro';
import {
  computeQueueSummary,
  ERROR_STATUSES,
  pickNextPendingTask,
  STATUS_META,
} from '../utils/flashmacroLogic';
import { StatusText } from './StatusText';

interface OverviewViewProps {
  clients: ClientTask[];
  events: AgentEvent[];
  config: AgentConfigState;
  daemon: DaemonState;
  onRunNextStep: () => void;
  onVerifyAcsSweep: () => void;
  onExportCsv: () => void;
  onToggleDryRun: () => void;
  onSelectClient: (client: ClientTask) => void;
  onNavigate: (tab: ActiveTab) => void;
}

function formatShortTime(iso: string): string {
  if (!iso) return '—';
  const match = /T(\d{2}:\d{2})/.exec(iso);
  return match ? match[1] : iso.slice(0, 16);
}

function friendlyEventLabel(eventType: string): string {
  if (eventType === 'SYNC') return 'Planilha atualizada';
  if (eventType === 'DAEMON') return 'Automação';
  const known = STATUS_META[eventType as keyof typeof STATUS_META];
  return known ? known.label : eventType;
}

export function OverviewView({
  clients,
  events,
  config,
  daemon,
  onRunNextStep,
  onVerifyAcsSweep,
  onExportCsv,
  onToggleDryRun,
  onSelectClient,
  onNavigate,
}: OverviewViewProps) {
  const summary = computeQueueSummary(clients);
  const nextTask = pickNextPendingTask(clients, daemon.retryOffline);

  const attentionClients = clients
    .filter((c) => ERROR_STATUSES.has(c.agent_status) || c.agent_status === 'OFFLINE')
    .slice(0, 5);

  const recentEvents = events.slice(0, 5);

  const actionableTotal = Math.max(1, summary.total - summary.skipped);
  const pctOk = Math.round((summary.completed / actionableTotal) * 100);
  const pctAwaiting = Math.round((summary.awaitingAcs / actionableTotal) * 100);
  const pctPending = Math.round((summary.pending / actionableTotal) * 100);
  const pctError = Math.max(0, 100 - pctOk - pctAwaiting - pctPending);

  return (
    <div className="space-y-6">
      {/* Clean 4-Metric KPI Strip */}
      <section aria-label="Resumo dos clientes">
        <div className="grid grid-cols-2 lg:grid-cols-4 bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl divide-y lg:divide-y-0 lg:divide-x divide-[#DDD6C7] dark:divide-[#2C3330]">
          <div className="p-5 border-r border-[#DDD6C7] dark:border-[#2C3330] lg:border-r-0">
            <p className="text-[13px] font-medium text-[#57534E] dark:text-[#9CA39E]">
              Total de clientes
            </p>
            <p className="mt-2 font-display text-[28px] leading-none font-bold tracking-tight text-[#141716] dark:text-[#F5F2EB] tabular-nums">
              {summary.total}
            </p>
            <p className="mt-2 text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums">
              {summary.skipped} fora da fila
            </p>
          </div>

          <div className="p-5">
            <p className="text-[13px] font-medium text-[#57534E] dark:text-[#9CA39E]">
              Concluídos
            </p>
            <p className="mt-2 font-display text-[28px] leading-none font-bold tracking-tight text-[#15803D] dark:text-emerald-400 tabular-nums">
              {summary.completed}
            </p>
            <p className="mt-2 text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums">
              {summary.completionRate}% prontos no Flashman
            </p>
          </div>

          <div className="p-5 border-r border-[#DDD6C7] dark:border-[#2C3330] lg:border-r-0">
            <p className="text-[13px] font-medium text-[#57534E] dark:text-[#9CA39E]">
              Aguardando confirmação
            </p>
            <p className="mt-2 font-display text-[28px] leading-none font-bold tracking-tight text-[#B45309] dark:text-amber-400 tabular-nums">
              {summary.awaitingAcs}
            </p>
            <p className="mt-2 text-xs text-[#6B665D] dark:text-[#8C948F]">
              Prontos para confirmar
            </p>
          </div>

          <div className="p-5">
            <p className="text-[13px] font-medium text-[#57534E] dark:text-[#9CA39E]">
              Na fila e pendências
            </p>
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

        {/* Simple Progress Bar (Preserving standard semantic status colors) */}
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

        {/* Bottom Quiet Row: Test Mode + Approved Model Reminder */}
        <div className="pt-4 border-t border-[#E8E2D5] dark:border-[#262C29] flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
          <label className="inline-flex items-center gap-2.5 text-xs text-[#57534E] dark:text-[#B7BEB9] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={config.dryRun}
              onChange={onToggleDryRun}
              className="h-4 w-4 rounded border-[#D4CEC2] dark:border-[#343C38] accent-[#1B4332]"
            />
            <span>Ativar modo teste (verifica sem alterar o roteador)</span>
          </label>

          <button
            type="button"
            onClick={() => onNavigate('instructions')}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E] dark:text-[#B7BEB9] hover:text-[#1B4332] dark:hover:text-[#52B788] transition-colors cursor-pointer"
          >
            <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D] dark:text-emerald-400 shrink-0" aria-hidden="true" />
            <span>Modelo aprovado: Intelbras W5-1200G / GS</span>
            <BookOpen className="h-3.5 w-3.5 ml-0.5 shrink-0" aria-hidden="true" />
          </button>
        </div>
      </section>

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
            <button
              type="button"
              onClick={() => onNavigate('events')}
              className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline whitespace-nowrap shrink-0 cursor-pointer"
            >
              <span>Ver histórico</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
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
