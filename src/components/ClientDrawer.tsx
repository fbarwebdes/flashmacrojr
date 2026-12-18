import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Play,
  RotateCcw,
  Slash,
  X,
} from 'lucide-react';
import type { AgentEvent, AgentStatus, ClientTask } from '../types/flashmacro';
import { buildCliCommand, STATUS_META } from '../utils/flashmacroLogic';
import { StatusText } from './StatusText';

interface ClientDrawerProps {
  client: ClientTask | null;
  events: AgentEvent[];
  dryRun: boolean;
  onClose: () => void;
  onRunClient: (client: ClientTask) => void;
  onUpdateStatus: (clientId: number, status: AgentStatus, acsStatus?: string) => void;
  onUpdateNote: (clientId: number, note: string) => void;
}

function getFriendlyEventLabel(eventType: string): string {
  const statusEntry = STATUS_META[eventType as AgentStatus];
  if (statusEntry) return statusEntry.label;
  if (eventType === 'DAEMON') return 'Automação';
  if (eventType === 'SYNC') return 'Planilha';
  return 'Atualização';
}

export function ClientDrawer({
  client,
  events,
  dryRun,
  onClose,
  onRunClient,
  onUpdateStatus,
  onUpdateNote,
}: ClientDrawerProps) {
  const [noteDraft, setNoteDraft] = useState('');
  const [copiedCmd, setCopiedCmd] = useState(false);
  const [showTerminal, setShowTerminal] = useState(false);

  useEffect(() => {
    setNoteDraft(client?.sheet_note ?? '');
    setCopiedCmd(false);
    setShowTerminal(false);
  }, [client]);

  if (!client) return null;

  const clientEvents = events.filter(
    (ev) => ev.client_name.toLowerCase() === client.client_name.toLowerCase(),
  );

  const cliCommand = buildCliCommand({
    action: 'run',
    dryRun,
    clientName: client.client_name,
  });

  const handleCopyCli = async () => {
    try {
      await navigator.clipboard.writeText(cliCommand);
      setCopiedCmd(true);
      setTimeout(() => setCopiedCmd(false), 1800);
    } catch {
      setCopiedCmd(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-[#141716]/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="drawer-client-title"
    >
      <div
        className="fixed inset-0"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside className="relative z-10 w-full max-w-xl bg-[#FCFBF8] dark:bg-[#1B1F1D] h-full border-l border-[#DDD6C7] dark:border-[#2C3330] flex flex-col overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-[#E8E2D5] dark:border-[#262C29] flex items-start justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums">
              Linha #{client.sheet_row} · Contrato {client.contract_status}
            </p>
            <h2
              id="drawer-client-title"
              className="mt-1 text-lg font-bold text-[#141716] dark:text-[#F5F2EB] truncate"
            >
              {client.client_name}
            </h2>
            <div className="mt-1.5">
              <StatusText status={client.agent_status} />
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel do cliente"
            className="p-2 text-[#6B665D] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9] hover:bg-[#ECE7DC] dark:hover:bg-[#232926] rounded-md transition-colors cursor-pointer"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {/* Quick Actions */}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => onRunClient(client)}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-md transition-colors whitespace-nowrap cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Processar agora</span>
            </button>

            <button
              type="button"
              onClick={() =>
                onUpdateStatus(client.id, 'OK', 'Conectado e confirmado')
              }
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors whitespace-nowrap cursor-pointer"
            >
              <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D] dark:text-emerald-400" aria-hidden="true" />
              <span>Marcar como concluído</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateStatus(client.id, 'PENDING', '')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors whitespace-nowrap cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5 text-[#57534E] dark:text-[#9CA39E]" aria-hidden="true" />
              <span>Voltar para fila</span>
            </button>

            <button
              type="button"
              onClick={() => onUpdateStatus(client.id, 'SEM_TR069', '')}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#57534E] dark:text-[#C9CFCB] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors whitespace-nowrap cursor-pointer"
            >
              <Slash className="h-3.5 w-3.5 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
              <span>Marcar incompatível</span>
            </button>
          </div>

          {/* Client Router Details */}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-4 py-4 border-y border-[#E8E2D5] dark:border-[#262C29] text-sm">
            <div>
              <dt className="text-xs text-[#6B665D] dark:text-[#8C948F]">Login de internet</dt>
              <dd className="mt-0.5 font-mono text-xs text-[#141716] dark:text-[#F2EFE9] break-all">
                {client.pppoe_user || 'Ainda não consultado'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B665D] dark:text-[#8C948F]">Endereço do roteador</dt>
              <dd className="mt-0.5 font-mono text-xs text-[#141716] dark:text-[#F2EFE9] tabular-nums">
                {client.cpe_ip
                  ? `${client.cpe_ip}${client.cpe_port ? `:${client.cpe_port}` : ''}`
                  : 'Sem conexão ativa'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B665D] dark:text-[#8C948F]">Código do aparelho (MAC)</dt>
              <dd className="mt-0.5 font-mono text-xs text-[#141716] dark:text-[#F2EFE9] tabular-nums">
                {client.cpe_mac || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B665D] dark:text-[#8C948F]">Modelo do roteador</dt>
              <dd className="mt-0.5 text-xs font-medium text-[#141716] dark:text-[#F2EFE9]">
                {client.cpe_model || 'Ainda não identificado'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B665D] dark:text-[#8C948F]">Situação no Flashman</dt>
              <dd className="mt-0.5 text-xs text-[#57534E] dark:text-[#C9CFCB]">
                {client.acs_status || '—'}
              </dd>
            </div>
            <div>
              <dt className="text-xs text-[#6B665D] dark:text-[#8C948F]">Tentativas</dt>
              <dd className="mt-0.5 font-mono text-xs text-[#57534E] dark:text-[#C9CFCB] tabular-nums">
                {client.attempts}x · {client.updated_at.replace('T', ' ').replace('Z', '')}
              </dd>
            </div>
          </dl>

          {/* Last Issue */}
          {client.last_error && (
            <div className="p-3.5 bg-red-50/80 dark:bg-rose-950/40 border border-red-200 dark:border-rose-900 rounded-md">
              <p className="text-xs font-semibold text-[#B91C1C] dark:text-rose-400">
                Motivo registrado na última tentativa
              </p>
              <p className="mt-1 text-xs text-[#141716] dark:text-[#E7E3DA] leading-relaxed">
                {client.last_error}
              </p>
            </div>
          )}

          {/* Editable Note */}
          <div className="space-y-2">
            <label
              htmlFor="client-sheet-note"
              className="block text-xs font-medium text-[#57534E] dark:text-[#A3ABA5]"
            >
              Anotação sobre o aparelho do cliente
            </label>
            <div className="flex gap-2">
              <input
                id="client-sheet-note"
                type="text"
                value={noteDraft}
                onChange={(e) => setNoteDraft(e.target.value)}
                placeholder="Ex.: Intelbras W5-1200G, porta 1717..."
                className="flex-1 px-3 py-2 text-sm bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] rounded-md text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
              />
              <button
                type="button"
                onClick={() => onUpdateNote(client.id, noteDraft)}
                className="px-3.5 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#ECE7DC] dark:bg-[#232926] hover:bg-[#DDD6C7] dark:hover:bg-[#2C3330] border border-[#D4CEC2] dark:border-[#343C38] rounded-md transition-colors whitespace-nowrap cursor-pointer"
              >
                Salvar
              </button>
            </div>
          </div>

          {/* Event Timeline */}
          <div className="space-y-2.5">
            <h3 className="text-xs font-semibold text-[#57534E] dark:text-[#A3ABA5]">
              Histórico deste cliente ({clientEvents.length})
            </h3>
            {clientEvents.length === 0 ? (
              <p className="text-xs text-[#6B665D] dark:text-[#8C948F]">
                Nenhuma atualização registrada para este cliente até o momento.
              </p>
            ) : (
              <ul className="divide-y divide-[#E8E2D5] dark:divide-[#262C29] border border-[#DDD6C7] dark:border-[#2C3330] rounded-md">
                {clientEvents.map((ev) => (
                  <li key={ev.id} className="p-3">
                    <div className="flex items-center justify-between text-xs gap-3">
                      <span className="font-medium text-[#141716] dark:text-[#F2EFE9]">
                        {getFriendlyEventLabel(ev.event_type)}
                      </span>
                      <span className="font-mono text-[#6B665D] dark:text-[#8C948F] tabular-nums">
                        {ev.created_at.replace('T', ' ').replace('Z', '')}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-[#57534E] dark:text-[#9CA39E] leading-relaxed">
                      {ev.detail}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Collapsible Terminal Command */}
          <div className="border-t border-[#E8E2D5] dark:border-[#262C29] pt-4">
            <button
              type="button"
              onClick={() => setShowTerminal((prev) => !prev)}
              aria-expanded={showTerminal}
              className="w-full flex items-center justify-between text-xs font-medium text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9] cursor-pointer"
            >
              <span>Ver comando para terminal (uso avançado)</span>
              {showTerminal ? (
                <ChevronUp className="h-4 w-4" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4" aria-hidden="true" />
              )}
            </button>

            {showTerminal && (
              <div className="mt-3 space-y-2">
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={handleCopyCli}
                    className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline cursor-pointer"
                  >
                    {copiedCmd ? (
                      <>
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copiar comando</span>
                      </>
                    )}
                  </button>
                </div>
                <pre className="p-3 bg-[#141716] dark:bg-[#0D100F] border border-[#2C3330] text-[#ECE7DC] rounded-md font-mono text-xs overflow-x-auto">
                  {cliCommand}
                </pre>
              </div>
            )}
          </div>
        </div>
      </aside>
    </div>
  );
}
