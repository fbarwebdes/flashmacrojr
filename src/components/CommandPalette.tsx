import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  CheckCircle2,
  Download,
  LayoutDashboard,
  ListChecks,
  Moon,
  Pin,
  Play,
  Search,
  Settings,
  Square,
  StepForward,
  Sun,
  Terminal,
  Upload,
  User,
  X,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { ActiveTab, ClientTask } from '../types/flashmacro';
import { STATUS_META } from '../utils/flashmacroLogic';

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  clients: ClientTask[];
  daemonRunning: boolean;
  awaitingCount: number;
  theme: ThemeMode;
  sidebarPinned: boolean;
  onNavigate: (tab: ActiveTab) => void;
  onSelectClient: (client: ClientTask) => void;
  onToggleDaemon: () => void;
  onRunNextStep: () => void;
  onVerifyAcsSweep: () => void;
  onOpenSyncModal: () => void;
  onExportCsv: () => void;
  onToggleTheme: () => void;
  onToggleSidebarPin: () => void;
}

interface CommandItem {
  id: string;
  section: 'Navegação' | 'Ações rápidas' | 'Clientes';
  title: string;
  subtitle?: string;
  icon: typeof Search;
  keywords?: string;
  onSelect: () => void;
}

export function CommandPalette({
  open,
  onClose,
  clients,
  daemonRunning,
  awaitingCount,
  theme,
  sidebarPinned,
  onNavigate,
  onSelectClient,
  onToggleDaemon,
  onRunNextStep,
  onVerifyAcsSweep,
  onOpenSyncModal,
  onExportCsv,
  onToggleTheme,
  onToggleSidebarPin,
}: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActiveIndex(0);
    const id = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => window.clearTimeout(id);
  }, [open]);

  const items = useMemo<CommandItem[]>(() => {
    const q = query.trim().toLowerCase();

    const baseCommands: CommandItem[] = [
      {
        id: 'nav-overview',
        section: 'Navegação',
        title: 'Ir para Início',
        subtitle: 'Resumo geral e progresso da fila',
        icon: LayoutDashboard,
        keywords: 'inicio dashboard painel resumo',
        onSelect: () => onNavigate('overview'),
      },
      {
        id: 'nav-queue',
        section: 'Navegação',
        title: 'Ir para Clientes',
        subtitle: `Lista completa (${clients.length} registros)`,
        icon: ListChecks,
        keywords: 'clientes fila lista roteadores',
        onSelect: () => onNavigate('queue'),
      },
      {
        id: 'nav-logs',
        section: 'Navegação',
        title: 'Ir para Logs ao Vivo (agent.log)',
        subtitle: 'Acompanhe o log em tempo real (Simples ou Detalhado)',
        icon: Terminal,
        keywords: 'logs agent.log terminal ao vivo execucao',
        onSelect: () => onNavigate('logs'),
      },
      {
        id: 'nav-events',
        section: 'Navegação',
        title: 'Ir para Histórico',
        subtitle: 'Atualizações recentes registradas',
        icon: Activity,
        keywords: 'historico eventos atividades',
        onSelect: () => onNavigate('events'),
      },
      {
        id: 'nav-config',
        section: 'Navegação',
        title: 'Ir para Configurar',
        subtitle: 'Dados essenciais do ISP (provedor)',
        icon: Settings,
        keywords: 'configurar sgp flashman servidor isp provedor',
        onSelect: () => onNavigate('config'),
      },
      {
        id: 'nav-instructions',
        section: 'Navegação',
        title: 'Ir para Instruções e Manuais',
        subtitle: 'Passo a passo e modelo aprovado',
        icon: BookOpen,
        keywords: 'instrucoes manuais ajuda intelbras w5-1200g',
        onSelect: () => onNavigate('instructions'),
      },
      {
        id: 'act-daemon',
        section: 'Ações rápidas',
        title: daemonRunning ? 'Parar automação' : 'Iniciar automação',
        subtitle: daemonRunning
          ? 'Pausar o processamento da fila com segurança'
          : 'Começar a processar os clientes pendentes',
        icon: daemonRunning ? Square : Play,
        keywords: 'automacao iniciar parar rodar',
        onSelect: onToggleDaemon,
      },
      {
        id: 'act-next',
        section: 'Ações rápidas',
        title: 'Processar próximo cliente',
        subtitle: 'Executa apenas o próximo cliente da fila',
        icon: StepForward,
        keywords: 'proximo processar passo',
        onSelect: onRunNextStep,
      },
      {
        id: 'act-verify',
        section: 'Ações rápidas',
        title: `Confirmar no Flashman (${awaitingCount})`,
        subtitle: 'Verifica quem já apareceu online no painel',
        icon: CheckCircle2,
        keywords: 'confirmar flashman verificar online',
        onSelect: onVerifyAcsSweep,
      },
      {
        id: 'act-import',
        section: 'Ações rápidas',
        title: 'Importar planilha de clientes',
        subtitle: 'Enviar arquivo .csv ou colar dados',
        icon: Upload,
        keywords: 'importar csv planilha',
        onSelect: onOpenSyncModal,
      },
      {
        id: 'act-export',
        section: 'Ações rápidas',
        title: 'Baixar relatório em planilha',
        subtitle: 'Exporta todos os clientes em formato CSV',
        icon: Download,
        keywords: 'baixar exportar relatorio csv',
        onSelect: onExportCsv,
      },
      {
        id: 'act-theme',
        section: 'Ações rápidas',
        title: theme === 'dark' ? 'Mudar para tema claro (Soft Sand)' : 'Mudar para tema escuro (Fake Black)',
        subtitle: 'Alterna a aparência visual da interface',
        icon: theme === 'dark' ? Sun : Moon,
        keywords: 'tema claro escuro dark light',
        onSelect: onToggleTheme,
      },
      {
        id: 'act-pin',
        section: 'Ações rápidas',
        title: sidebarPinned ? 'Ativar menu automático (abrir ao passar o mouse)' : 'Fixar menu lateral aberto',
        subtitle: 'Alterna o comportamento da barra lateral',
        icon: Pin,
        keywords: 'menu lateral fixar recolher automatico hover',
        onSelect: onToggleSidebarPin,
      },
    ];

    const matchedBase = q
      ? baseCommands.filter((item) =>
          `${item.title} ${item.subtitle ?? ''} ${item.keywords ?? ''}`
            .toLowerCase()
            .includes(q),
        )
      : baseCommands;

    const matchedClients: CommandItem[] = clients
      .filter((c) => {
        if (!q) return false;
        return (
          c.client_name.toLowerCase().includes(q) ||
          c.pppoe_user.toLowerCase().includes(q) ||
          c.cpe_model.toLowerCase().includes(q)
        );
      })
      .slice(0, 6)
      .map((client) => ({
        id: `client-${client.id}`,
        section: 'Clientes',
        title: client.client_name,
        subtitle: `${STATUS_META[client.agent_status]?.label ?? client.agent_status}${
          client.cpe_model ? ` · ${client.cpe_model}` : ''
        }`,
        icon: User,
        onSelect: () => onSelectClient(client),
      }));

    return [...matchedClients, ...matchedBase];
  }, [
    awaitingCount,
    clients,
    daemonRunning,
    onExportCsv,
    onNavigate,
    onOpenSyncModal,
    onRunNextStep,
    onSelectClient,
    onToggleDaemon,
    onToggleSidebarPin,
    onToggleTheme,
    onVerifyAcsSweep,
    query,
    sidebarPinned,
    theme,
  ]);

  useEffect(() => {
    setActiveIndex(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setActiveIndex((prev) =>
          items.length ? (prev - 1 + items.length) % items.length : 0,
        );
      } else if (e.key === 'Enter' && items[activeIndex]) {
        e.preventDefault();
        items[activeIndex].onSelect();
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [activeIndex, items, onClose, open]);

  if (!open) return null;

  const groupedSections: Array<CommandItem['section']> = [
    'Clientes',
    'Navegação',
    'Ações rápidas',
  ];

  let runningFlatIndex = -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-[10vh] px-4 bg-[#141716]/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Busca rápida e comandos"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-xl bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl shadow-2xl overflow-hidden">
        {/* Search Input */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-[#DDD6C7] dark:border-[#2C3330]">
          <Search
            className="h-4 w-4 text-[#1B4332] dark:text-[#52B788] shrink-0"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Busque um cliente, tela ou ação rápida..."
            aria-label="Buscar cliente, tela ou ação rápida"
            className="flex-1 bg-transparent text-sm text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#78716C] dark:placeholder:text-[#8C948F] focus:outline-none"
          />
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar busca rápida"
            className="p-1 text-[#6B665D] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9] rounded-md cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Results */}
        <div className="max-h-[60vh] overflow-y-auto p-2 space-y-3">
          {items.length === 0 ? (
            <div className="py-10 text-center">
              <p className="text-sm font-medium text-[#141716] dark:text-[#F2EFE9]">
                Nenhum resultado encontrado
              </p>
              <p className="mt-1 text-xs text-[#6B665D] dark:text-[#9CA39E]">
                Tente digitar o nome de um cliente ou uma ação como &quot;Configurar&quot;.
              </p>
            </div>
          ) : (
            groupedSections.map((section) => {
              const sectionItems = items.filter((item) => item.section === section);
              if (sectionItems.length === 0) return null;
              return (
                <div key={section} className="space-y-0.5">
                  <p className="px-3 py-1 text-[11px] font-semibold tracking-wide text-[#6B665D] dark:text-[#8C948F]">
                    {section}
                  </p>
                  {sectionItems.map((item) => {
                    runningFlatIndex += 1;
                    const idx = runningFlatIndex;
                    const isActive = idx === activeIndex;
                    const Icon = item.icon;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onMouseEnter={() => setActiveIndex(idx)}
                        onClick={() => {
                          item.onSelect();
                          onClose();
                        }}
                        className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-lg text-left transition-colors cursor-pointer ${
                          isActive
                            ? 'bg-[#1B4332] text-[#F5F2EB] dark:bg-[#2D6A4F] dark:text-[#F5F2EB]'
                            : 'text-[#141716] dark:text-[#F2EFE9] hover:bg-[#ECE7DC] dark:hover:bg-[#232926]'
                        }`}
                      >
                        <div className="flex items-center gap-3 min-w-0">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              isActive
                                ? 'text-[#A7F3D0]'
                                : 'text-[#6B665D] dark:text-[#9CA39E]'
                            }`}
                            aria-hidden="true"
                          />
                          <div className="min-w-0">
                            <p className="text-[13px] font-medium truncate">{item.title}</p>
                            {item.subtitle && (
                              <p
                                className={`text-xs truncate ${
                                  isActive
                                    ? 'text-[#D8E8DF]'
                                    : 'text-[#6B665D] dark:text-[#9CA39E]'
                                }`}
                              >
                                {item.subtitle}
                              </p>
                            )}
                          </div>
                        </div>
                        {isActive && (
                          <span className="text-[11px] font-mono opacity-80 shrink-0">
                            Enter ↵
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              );
            })
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2.5 bg-[#ECE7DC]/70 dark:bg-[#141716] border-t border-[#DDD6C7] dark:border-[#2C3330] flex items-center justify-between text-[11px] text-[#6B665D] dark:text-[#8C948F]">
          <span>Use ↑ ↓ para navegar · Enter para abrir</span>
          <span className="font-mono">Esc</span>
        </div>
      </div>
    </div>
  );
}
