import { useEffect, useMemo, useState } from 'react';
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Play,
  RotateCcw,
  Search,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import type { AgentStatus, ClientTask } from '../types/flashmacro';

export type QueueFilterKey =
  | 'all'
  | 'OK'
  | 'UNREACHABLE'
  | 'OFFLINE'
  | 'AUTH_FAILED'
  | 'AGUARDANDO_ACS'
  | 'SEM_TR069'
  | 'OTHER';

interface QueueViewProps {
  clients: ClientTask[];
  initialFilter?: QueueFilterKey;
  operationSlug?: string;
  onSelectClient: (client: ClientTask) => void;
  onRunSingleClient: (client: ClientTask) => void;
  onOpenSyncModal: () => void;
  onExportCsv: () => void;
  onVerifyAcsSweep: () => void;
}

const PAGE_SIZE = 50;

const FILTER_OPTIONS: Array<{ id: QueueFilterKey; label: string }> = [
  { id: 'all', label: 'Todos' },
  { id: 'OK', label: 'Confirmados no ACS' },
  { id: 'UNREACHABLE', label: 'Sem acesso remoto (UNREACHABLE)' },
  { id: 'OFFLINE', label: 'Offline no Radius (OFFLINE)' },
  { id: 'AUTH_FAILED', label: 'Senha divergente (AUTH_FAILED)' },
  { id: 'AGUARDANDO_ACS', label: 'Configurado sem ACS (AGUARDANDO_ACS)' },
  { id: 'SEM_TR069', label: 'Sem suporte TR-069 (SEM_TR069)' },
  { id: 'OTHER', label: 'Outros / Pendentes' },
];

export function matchesQueueFilter(status: AgentStatus, filter: QueueFilterKey): boolean {
  if (filter === 'all') return true;
  if (filter === 'OK') return status === 'OK' || status === 'JA_NO_ACS';
  if (filter === 'UNREACHABLE') return status === 'UNREACHABLE';
  if (filter === 'OFFLINE') return status === 'OFFLINE';
  if (filter === 'AUTH_FAILED') return status === 'AUTH_FAILED' || status === 'SEM_SENHA_SGP';
  if (filter === 'AGUARDANDO_ACS') return status === 'AGUARDANDO_ACS' || status === 'TIMEOUT_ACS';
  if (filter === 'SEM_TR069') return status === 'SEM_TR069';
  return (
    status !== 'OK' &&
    status !== 'JA_NO_ACS' &&
    status !== 'UNREACHABLE' &&
    status !== 'OFFLINE' &&
    status !== 'AUTH_FAILED' &&
    status !== 'SEM_SENHA_SGP' &&
    status !== 'AGUARDANDO_ACS' &&
    status !== 'TIMEOUT_ACS' &&
    status !== 'SEM_TR069'
  );
}

function statusBadgeMeta(status: AgentStatus): { label: string; className: string } {
  switch (status) {
    case 'OK':
    case 'JA_NO_ACS':
      return {
        label: 'Ativo no ACS',
        className:
          'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
      };
    case 'AGUARDANDO_ACS':
    case 'TIMEOUT_ACS':
      return {
        label: 'Aguardando ACS',
        className:
          'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
      };
    case 'UNREACHABLE':
      return {
        label: 'Sem acesso remoto',
        className:
          'bg-amber-50 text-amber-900 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800',
      };
    case 'OFFLINE':
      return {
        label: 'Offline no Radius',
        className:
          'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
      };
    case 'AUTH_FAILED':
    case 'SEM_SENHA_SGP':
      return {
        label: 'Senha divergente',
        className:
          'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
      };
    case 'SEM_TR069':
      return {
        label: 'Sem suporte TR-069',
        className:
          'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      };
    case 'CONTRATO_INATIVO':
    case 'SUSPENSO':
      return {
        label: 'Contrato inativo',
        className:
          'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
      };
    case 'PENDING':
      return {
        label: 'Pendente',
        className:
          'bg-sky-50 text-sky-800 border-sky-200 dark:bg-sky-950/60 dark:text-sky-300 dark:border-sky-800',
      };
    default:
      return {
        label: 'Revisar',
        className:
          'bg-red-50 text-red-800 border-red-200 dark:bg-red-950/60 dark:text-red-300 dark:border-red-800',
      };
  }
}

function friendlyReason(client: ClientTask): string {
  switch (client.agent_status) {
    case 'OK':
    case 'JA_NO_ACS':
      return 'Confirmado no Flashman ACS';
    case 'UNREACHABLE':
      return 'Porta 1717 / gerência remota fechada';
    case 'OFFLINE':
      return 'Sem sessão ativa no Radius';
    case 'AUTH_FAILED':
      return 'Senha do roteador recusada (atualizar no SGP)';
    case 'SEM_SENHA_SGP':
      return 'Sem senha cadastrada no SGP';
    case 'AGUARDANDO_ACS':
    case 'TIMEOUT_ACS':
      return 'TR-069 salvo, aguardando retorno ao ACS';
    case 'SEM_TR069':
      return `Equipamento sem TR-069${client.cpe_model ? ` (${client.cpe_model})` : ''}`;
    case 'CONTRATO_INATIVO':
    case 'SUSPENSO':
      return 'Contrato inativo ou suspenso no SGP';
    case 'UNSUPPORTED_UI':
      return 'Firmware/interface sem menu TR-069 visível';
    case 'PENDING':
      return 'Aguardando próxima rodada';
    default:
      return client.last_error ? client.last_error.slice(0, 80) : 'Verificar detalhes';
  }
}

function formatDateShort(iso: string): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso.slice(0, 16).replace('T', ' ');
  return new Intl.DateTimeFormat('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(d);
}

export function exportFilteredClientsCsv(
  rows: ClientTask[],
  filenamePrefix: string,
  operationSlug?: string,
): void {
  const escapeCsv = (val: string | number) => {
    const str = String(val ?? '');
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const header = [
    'linha_planilha',
    'cliente',
    'modelo_cpe',
    'status_amigavel',
    'codigo_status',
    'login_pppoe',
    'ip_cpe',
    'tentativas',
    'ultima_atualizacao',
    'motivo',
  ];
  const lines = [header.join(',')];
  for (const c of rows) {
    lines.push(
      [
        c.sheet_row,
        c.client_name,
        c.cpe_model || '',
        statusBadgeMeta(c.agent_status).label,
        c.agent_status,
        c.pppoe_user || '',
        c.cpe_ip || '',
        c.attempts,
        c.updated_at || '',
        friendlyReason(c),
      ]
        .map(escapeCsv)
        .join(','),
    );
  }
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  const slugPart = operationSlug ? `${operationSlug}-` : '';
  a.download = `tr-up-${slugPart}${filenamePrefix}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

export function QueueView({
  clients,
  initialFilter = 'all',
  operationSlug,
  onSelectClient,
  onRunSingleClient,
  onOpenSyncModal,
  onExportCsv,
  onVerifyAcsSweep,
}: QueueViewProps) {
  const [filter, setFilter] = useState<QueueFilterKey>(initialFilter);
  const [query, setQuery] = useState('');
  const [page, setPage] = useState(1);

  useEffect(() => {
    setFilter(initialFilter);
    setPage(1);
  }, [initialFilter]);

  const counts = useMemo(() => {
    const map: Record<QueueFilterKey, number> = {
      all: clients.length,
      OK: 0,
      UNREACHABLE: 0,
      OFFLINE: 0,
      AUTH_FAILED: 0,
      AGUARDANDO_ACS: 0,
      SEM_TR069: 0,
      OTHER: 0,
    };
    for (const c of clients) {
      for (const opt of FILTER_OPTIONS) {
        if (opt.id !== 'all' && matchesQueueFilter(c.agent_status, opt.id)) {
          map[opt.id] += 1;
        }
      }
    }
    return map;
  }, [clients]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return clients.filter((c) => {
      if (!matchesQueueFilter(c.agent_status, filter)) return false;
      if (!q) return true;
      return (
        c.client_name.toLowerCase().includes(q) ||
        c.cpe_model.toLowerCase().includes(q) ||
        c.pppoe_user.toLowerCase().includes(q) ||
        c.cpe_ip.toLowerCase().includes(q) ||
        friendlyReason(c).toLowerCase().includes(q)
      );
    });
  }, [clients, filter, query]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageItems = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filtered.slice(start, start + PAGE_SIZE);
  }, [filtered, safePage]);

  const handleExportCurrent = () => {
    if (filter === 'all' && !query.trim()) {
      onExportCsv();
      return;
    }
    exportFilteredClientsCsv(filtered, filter.toLowerCase(), operationSlug);
  };

  return (
    <div className="space-y-5">
      {/* Search, Filter & Export Bar */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <label htmlFor="trup-client-search" className="sr-only">
              Buscar cliente por nome, modelo ou motivo
            </label>
            <Search className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="trup-client-search"
              type="search"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(1);
              }}
              placeholder="Buscar por nome do cliente, modelo ou motivo..."
              className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenSyncModal}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Importar planilha</span>
            </button>

            <button
              type="button"
              onClick={onVerifyAcsSweep}
              disabled={counts.AGUARDANDO_ACS === 0}
              className="inline-flex items-center gap-2 px-3.5 py-2.5 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-45 disabled:cursor-not-allowed transition-colors cursor-pointer"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600" />
              <span>Confirmar ACS ({counts.AGUARDANDO_ACS})</span>
            </button>

            <button
              type="button"
              onClick={handleExportCurrent}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Exportar lista ({filtered.length})</span>
            </button>
          </div>
        </div>

        {/* Status / Blocker Filter Chips */}
        <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label="Filtrar por grupo">
          {FILTER_OPTIONS.map((opt) => {
            const active = filter === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setFilter(opt.id);
                  setPage(1);
                }}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg border transition-colors cursor-pointer tabular-nums ${
                  active
                    ? 'bg-emerald-600 text-white border-emerald-600'
                    : 'bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 border-slate-200 dark:border-slate-800 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {opt.label} ({counts[opt.id]})
              </button>
            );
          })}
        </div>
      </div>

      {/* Paginated 5-Column Essential Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-base font-semibold text-slate-900 dark:text-white">
              Nenhum cliente encontrado neste filtro
            </p>
            <p className="text-sm text-slate-600 dark:text-slate-400 max-w-md mx-auto">
              Limpe a busca ou volte para "Todos" para visualizar toda a base de clientes.
            </p>
            <button
              type="button"
              onClick={() => {
                setQuery('');
                setFilter('all');
                setPage(1);
              }}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl cursor-pointer"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              <span>Mostrar todos os clientes</span>
            </button>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 text-xs font-semibold text-slate-600 dark:text-slate-400">
                    <th className="py-3.5 px-4">Cliente</th>
                    <th className="py-3.5 px-4">Modelo</th>
                    <th className="py-3.5 px-4">Status</th>
                    <th className="py-3.5 px-4">Última tentativa</th>
                    <th className="py-3.5 px-4">Motivo / Próximo passo</th>
                    <th className="py-3.5 px-4 text-right">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-sm">
                  {pageItems.map((client) => {
                    const badge = statusBadgeMeta(client.agent_status);
                    const canRun =
                      client.agent_status !== 'OK' &&
                      client.agent_status !== 'JA_NO_ACS' &&
                      client.agent_status !== 'SEM_TR069' &&
                      client.agent_status !== 'CONTRATO_INATIVO';

                    return (
                      <tr
                        key={client.id}
                        className="hover:bg-slate-50/80 dark:hover:bg-slate-800/50 transition-colors"
                      >
                        <td className="py-3.5 px-4">
                          <button
                            type="button"
                            onClick={() => onSelectClient(client)}
                            className="text-left font-semibold text-slate-900 dark:text-white hover:text-emerald-700 dark:hover:text-emerald-400 hover:underline block max-w-[260px] truncate cursor-pointer"
                            title={client.client_name}
                          >
                            {client.client_name}
                          </button>
                          <div className="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">
                            Linha {client.sheet_row}
                            {client.pppoe_user ? ` · ${client.pppoe_user}` : ''}
                          </div>
                        </td>
                        <td className="py-3.5 px-4">
                          <span className="text-xs font-medium text-slate-800 dark:text-slate-200 block max-w-[160px] truncate">
                            {client.cpe_model || 'A identificar'}
                          </span>
                          {client.cpe_ip && (
                            <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                              {client.cpe_ip}
                            </span>
                          )}
                        </td>
                        <td className="py-3.5 px-4 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-full border ${badge.className}`}
                          >
                            {badge.label}
                          </span>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-600 dark:text-slate-400 whitespace-nowrap tabular-nums">
                          <div>{formatDateShort(client.updated_at)}</div>
                          <div className="text-[11px] text-slate-400">
                            {client.attempts} tentativa(s)
                          </div>
                        </td>
                        <td className="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300 max-w-[260px]">
                          <span className="line-clamp-2">{friendlyReason(client)}</span>
                        </td>
                        <td className="py-3.5 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-3">
                            {canRun && (
                              <button
                                type="button"
                                onClick={() => onRunSingleClient(client)}
                                className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                              >
                                <Play className="h-3.5 w-3.5" />
                                <span>Tentar</span>
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onSelectClient(client)}
                              className="text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:underline cursor-pointer"
                            >
                              Detalhes
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Smooth Pagination Bar */}
            <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3 text-xs text-slate-600 dark:text-slate-400">
              <span className="tabular-nums">
                Mostrando{' '}
                <strong className="text-slate-900 dark:text-white">
                  {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filtered.length)}
                </strong>{' '}
                de <strong className="text-slate-900 dark:text-white">{filtered.length}</strong> clientes
              </span>

              <div className="inline-flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  <span>Anterior</span>
                </button>
                <span className="font-medium text-slate-800 dark:text-slate-200 tabular-nums px-1">
                  Página {safePage} de {totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="inline-flex items-center gap-1 px-3 py-1.5 font-medium bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 disabled:opacity-40 cursor-pointer"
                >
                  <span>Próxima</span>
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
