import { useMemo, useState } from 'react';
import {
  Download,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { ClientTask, StatusGroup } from '../types/flashmacro';
import { computeQueueSummary, matchesStatusGroup } from '../utils/flashmacroLogic';
import { StatusText } from './StatusText';

interface QueueViewProps {
  clients: ClientTask[];
  onSelectClient: (client: ClientTask) => void;
  onRunSingleClient: (client: ClientTask) => void;
  onOpenSyncModal: () => void;
  onExportCsv: () => void;
  onVerifyAcsSweep: () => void;
}

const FILTER_TABS: Array<{ id: StatusGroup; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'pending', label: 'Na fila' },
  { id: 'awaiting_acs', label: 'Aguardando' },
  { id: 'completed', label: 'Concluídos' },
  { id: 'errors', label: 'Para revisar' },
  { id: 'skipped', label: 'Fora da fila' },
];

export function QueueView({
  clients,
  onSelectClient,
  onRunSingleClient,
  onOpenSyncModal,
  onExportCsv,
  onVerifyAcsSweep,
}: QueueViewProps) {
  const [group, setGroup] = useState<StatusGroup>('all');
  const [query, setQuery] = useState('');

  const summary = useMemo(() => computeQueueSummary(clients), [clients]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients.filter((c) => {
      if (!matchesStatusGroup(c.agent_status, group)) return false;
      if (!q) return true;
      return (
        c.client_name.toLowerCase().includes(q) ||
        c.pppoe_user.toLowerCase().includes(q) ||
        c.cpe_ip.toLowerCase().includes(q) ||
        c.cpe_model.toLowerCase().includes(q) ||
        String(c.sheet_row).includes(q)
      );
    });
  }, [clients, group, query]);

  const countForGroup = (id: StatusGroup): number => {
    switch (id) {
      case 'all':
        return summary.total;
      case 'pending':
        return summary.pending;
      case 'awaiting_acs':
        return summary.awaitingAcs;
      case 'completed':
        return summary.completed;
      case 'errors':
        return summary.errors + summary.offline;
      case 'skipped':
        return summary.skipped;
      default:
        return 0;
    }
  };

  return (
    <div className="space-y-5">
      {/* Clean Search & Action Bar */}
      <div className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl p-4 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <label htmlFor="queue-search" className="sr-only">
              Buscar cliente por nome, login ou modelo do roteador
            </label>
            <Search
              className="h-4 w-4 text-[#78716C] dark:text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="queue-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nome do cliente, login ou roteador..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenSyncModal}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-[#57534E] dark:text-[#B7BEB9]" aria-hidden="true" />
              <span>Importar planilha</span>
            </button>

            <button
              type="button"
              onClick={onVerifyAcsSweep}
              disabled={summary.awaitingAcs === 0}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] disabled:opacity-45 disabled:cursor-not-allowed transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-[#15803D] dark:text-emerald-400" aria-hidden="true" />
              <span>Confirmar ({summary.awaitingAcs})</span>
            </button>

            <button
              type="button"
              onClick={onExportCsv}
              className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Baixar planilha</span>
            </button>
          </div>
        </div>

        {/* Filter Tabs */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#ECE7DC] dark:bg-[#141716] border border-transparent dark:border-[#2C3330] rounded-lg"
            role="tablist"
            aria-label="Filtrar clientes por situação"
          >
            {FILTER_TABS.map((tab) => {
              const active = group === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setGroup(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer tabular-nums ${
                    active
                      ? 'bg-[#FCFBF8] dark:bg-[#232926] text-[#141716] dark:text-[#F5F2EB] shadow-xs'
                      : 'text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9]'
                  }`}
                >
                  {tab.label} ({countForGroup(tab.id)})
                </button>
              );
            })}
          </div>

          <p className="text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums">
            Mostrando <span className="font-medium text-[#141716] dark:text-[#F2EFE9]">{filtered.length}</span> de{' '}
            <span className="font-medium text-[#141716] dark:text-[#F2EFE9]">{clients.length}</span>
          </p>
        </div>
      </div>

      {/* Simplified 6-Column Table */}
      <div className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-semibold text-[#141716] dark:text-[#F5F2EB]">
              Nenhum cliente encontrado
            </p>
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F] max-w-md mx-auto">
              Limpe a busca ou troque o filtro acima para ver a lista completa.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setGroup('all');
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Limpar filtros</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DDD6C7] dark:border-[#2C3330] bg-[#ECE7DC]/70 dark:bg-[#141716] text-xs font-medium text-[#57534E] dark:text-[#9CA39E]">
                  <th className="py-3 px-4">Cliente</th>
                  <th className="py-3 px-4">Situação</th>
                  <th className="py-3 px-4">Login de internet</th>
                  <th className="py-3 px-4">Roteador</th>
                  <th className="py-3 px-3 text-right">Tentativas</th>
                  <th className="py-3 px-4 text-right">Ações</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E2D5] dark:divide-[#262C29] text-[13px]">
                {filtered.map((client) => {
                  const canRun =
                    client.contract_status.toLowerCase() === 'ativo' &&
                    client.agent_status !== 'OK' &&
                    client.agent_status !== 'JA_NO_ACS';

                  return (
                    <tr
                      key={client.id}
                      className="hover:bg-[#F5F2EB]/70 dark:hover:bg-[#232926]/60 transition-colors"
                    >
                      <td className="py-3 px-4">
                        <button
                          type="button"
                          onClick={() => onSelectClient(client)}
                          className="text-left font-medium text-[#141716] dark:text-[#F2EFE9] hover:text-[#1B4332] dark:hover:text-[#52B788] hover:underline block max-w-[240px] truncate cursor-pointer"
                          title={client.client_name}
                        >
                          {client.client_name}
                        </button>
                        <div className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5 tabular-nums">
                          Linha {client.sheet_row} · {client.contract_status}
                        </div>
                      </td>
                      <td className="py-3 px-4">
                        <StatusText status={client.agent_status} />
                      </td>
                      <td
                        className="py-3 px-4 font-mono text-xs text-[#57534E] dark:text-[#B7BEB9] max-w-[190px] truncate"
                        title={client.pppoe_user || undefined}
                      >
                        {client.pppoe_user || '—'}
                      </td>
                      <td className="py-3 px-4">
                        <div className="text-xs font-medium text-[#141716] dark:text-[#E8E2D5] max-w-[170px] truncate">
                          {client.cpe_model || 'A identificar'}
                        </div>
                        {client.cpe_ip && (
                          <div className="font-mono text-[11px] text-[#6B665D] dark:text-[#8C948F] tabular-nums mt-0.5">
                            {client.cpe_ip}
                            {client.cpe_port ? `:${client.cpe_port}` : ''}
                          </div>
                        )}
                      </td>
                      <td className="py-3 px-3 text-right font-mono text-xs text-[#57534E] dark:text-[#B7BEB9] tabular-nums">
                        {client.attempts}
                      </td>
                      <td className="py-3 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-3">
                          {canRun && (
                            <button
                              type="button"
                              onClick={() => onRunSingleClient(client)}
                              aria-label={`Processar ${client.client_name}`}
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline cursor-pointer"
                            >
                              <Play className="h-3 w-3" aria-hidden="true" />
                              <span>Processar</span>
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectClient(client)}
                            aria-label={`Abrir detalhes de ${client.client_name}`}
                            className="text-xs font-medium text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F5F2EB] hover:underline cursor-pointer"
                          >
                            Ver
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
