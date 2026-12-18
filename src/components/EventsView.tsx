import { useMemo, useState } from 'react';
import { RotateCcw, Search, Trash2 } from 'lucide-react';
import type { AgentEvent, ClientTask } from '../types/flashmacro';
import { STATUS_META } from '../utils/flashmacroLogic';

interface EventsViewProps {
  events: AgentEvent[];
  clients: ClientTask[];
  onSelectClient: (client: ClientTask) => void;
  onClearEvents: () => void;
}

type EventFilter = 'all' | 'OK' | 'AGUARDANDO_ACS' | 'SYNC' | 'ERRORS';

const ERROR_EVENT_TYPES = new Set([
  'AUTH_FAILED',
  'UNREACHABLE',
  'SEM_SENHA_SGP',
  'UNSUPPORTED_UI',
  'ERRO_SGP',
  'ERRO_CPE',
  'OFFLINE',
  'TIMEOUT_ACS',
]);

function friendlyEventLabel(eventType: string): string {
  if (eventType === 'SYNC') return 'Planilha atualizada';
  if (eventType === 'DAEMON') return 'Automação';
  const known = STATUS_META[eventType as keyof typeof STATUS_META];
  return known ? known.label : eventType;
}

export function EventsView({
  events,
  clients,
  onSelectClient,
  onClearEvents,
}: EventsViewProps) {
  const [filter, setFilter] = useState<EventFilter>('all');
  const [query, setQuery] = useState('');

  const clientMap = useMemo(() => {
    const map = new Map<string, ClientTask>();
    for (const c of clients) {
      map.set(c.client_name.toLowerCase(), c);
    }
    return map;
  }, [clients]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return events.filter((ev) => {
      if (filter === 'OK' && ev.event_type !== 'OK' && ev.event_type !== 'JA_NO_ACS') {
        return false;
      }
      if (filter === 'AGUARDANDO_ACS' && ev.event_type !== 'AGUARDANDO_ACS') {
        return false;
      }
      if (filter === 'SYNC' && ev.event_type !== 'SYNC' && ev.event_type !== 'DAEMON') {
        return false;
      }
      if (filter === 'ERRORS' && !ERROR_EVENT_TYPES.has(ev.event_type)) {
        return false;
      }
      if (!q) return true;
      return (
        ev.client_name.toLowerCase().includes(q) ||
        friendlyEventLabel(ev.event_type).toLowerCase().includes(q) ||
        ev.detail.toLowerCase().includes(q)
      );
    });
  }, [events, filter, query]);

  const getTypeToneClass = (eventType: string): string => {
    if (eventType === 'OK' || eventType === 'JA_NO_ACS') return 'text-[#15803D] dark:text-emerald-400';
    if (eventType === 'AGUARDANDO_ACS' || eventType === 'TIMEOUT_ACS' || eventType === 'OFFLINE') {
      return 'text-[#B45309] dark:text-amber-400';
    }
    if (ERROR_EVENT_TYPES.has(eventType)) return 'text-[#B91C1C] dark:text-rose-400';
    if (eventType === 'DRY_RUN_OK' || eventType === 'SYNC') return 'text-[#1D4ED8] dark:text-blue-400';
    return 'text-[#57534E] dark:text-[#B7BEB9]';
  };

  return (
    <div className="space-y-5">
      <div className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl p-4 space-y-4">
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <label htmlFor="events-search" className="sr-only">
              Buscar no histórico por cliente ou descrição
            </label>
            <Search
              className="h-4 w-4 text-[#78716C] dark:text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="events-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar por nome do cliente ou mensagem..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
            />
          </div>

          <button
            type="button"
            onClick={onClearEvents}
            disabled={events.length === 0}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#57534E] dark:text-[#D4CEC2] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] disabled:opacity-45 disabled:cursor-not-allowed whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Trash2 className="h-3.5 w-3.5 text-[#6B665D] dark:text-[#9CA39E]" aria-hidden="true" />
            <span>Limpar histórico</span>
          </button>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3">
          <div
            className="inline-flex flex-wrap items-center gap-1 p-1 bg-[#ECE7DC] dark:bg-[#141716] border border-transparent dark:border-[#2C3330] rounded-lg"
            role="tablist"
            aria-label="Filtrar histórico"
          >
            {(
              [
                { id: 'all', label: 'Tudo' },
                { id: 'OK', label: 'Concluídos' },
                { id: 'AGUARDANDO_ACS', label: 'Aguardando' },
                { id: 'ERRORS', label: 'Pendências' },
                { id: 'SYNC', label: 'Sistema' },
              ] as Array<{ id: EventFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={filter === tab.id}
                onClick={() => setFilter(tab.id)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                  filter === tab.id
                    ? 'bg-[#FCFBF8] dark:bg-[#232926] text-[#141716] dark:text-[#F5F2EB] shadow-xs'
                    : 'text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9]'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <p className="text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums">
            {filtered.length} registro(s)
          </p>
        </div>
      </div>

      <div className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm font-semibold text-[#141716] dark:text-[#F5F2EB]">
              Nenhum registro encontrado
            </p>
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F]">
              As atividades aparecerão aqui conforme os clientes forem processados.
            </p>
            {(query || filter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setFilter('all');
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Limpar filtros</span>
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-[#DDD6C7] dark:border-[#2C3330] bg-[#ECE7DC]/70 dark:bg-[#141716] text-xs font-medium text-[#57534E] dark:text-[#9CA39E]">
                  <th className="py-3 px-4 w-40">Data e hora</th>
                  <th className="py-3 px-4 w-44">Situação</th>
                  <th className="py-3 px-4 w-56">Cliente</th>
                  <th className="py-3 px-4">Resumo</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E8E2D5] dark:divide-[#262C29] text-[13px]">
                {filtered.map((ev) => {
                  const matchedClient = clientMap.get(ev.client_name.toLowerCase());
                  return (
                    <tr key={ev.id} className="hover:bg-[#F5F2EB]/70 dark:hover:bg-[#232926]/60 transition-colors">
                      <td className="py-3 px-4 font-mono text-xs text-[#6B665D] dark:text-[#8C948F] tabular-nums whitespace-nowrap">
                        {ev.created_at.replace('T', ' ').replace('Z', '')}
                      </td>
                      <td
                        className={`py-3 px-4 text-xs font-semibold whitespace-nowrap ${getTypeToneClass(ev.event_type)}`}
                      >
                        {friendlyEventLabel(ev.event_type)}
                      </td>
                      <td className="py-3 px-4">
                        {matchedClient ? (
                          <button
                            type="button"
                            onClick={() => onSelectClient(matchedClient)}
                            className="font-medium text-[#1B4332] dark:text-[#52B788] hover:underline text-left truncate max-w-[210px] block cursor-pointer"
                          >
                            {ev.client_name}
                          </button>
                        ) : (
                          <span className="font-medium text-[#57534E] dark:text-[#B7BEB9]">
                            {ev.client_name === 'SYSTEM' ? 'Sistema' : ev.client_name}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[#57534E] dark:text-[#B7BEB9] leading-relaxed">
                        {ev.detail}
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
