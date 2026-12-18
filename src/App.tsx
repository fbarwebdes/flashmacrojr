import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  BookOpen,
  ChevronDown,
  ChevronRight,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Menu,
  Moon,
  Pin,
  PinOff,
  Play,
  Search,
  Settings,
  Square,
  Sun,
  Terminal,
  Upload,
  X,
} from 'lucide-react';
import { BrandMark } from './components/BrandMark';
import { ClientDrawer } from './components/ClientDrawer';
import { CommandPalette } from './components/CommandPalette';
import { ConfigView } from './components/ConfigView';
import { EventsView } from './components/EventsView';
import { InstructionsView } from './components/InstructionsView';
import { LoginView } from './components/LoginView';
import { LogsView } from './components/LogsView';
import { OverviewView } from './components/OverviewView';
import { QueueView } from './components/QueueView';
import { SyncCsvModal } from './components/SyncCsvModal';
import {
  DEFAULT_CONFIG,
  INITIAL_DAEMON,
  SEED_CLIENTS,
  SEED_EVENTS,
} from './data/seedData';
import { useTheme } from './hooks/useTheme';
import {
  clearStoredSession,
  createDemoSession,
  loadStoredSession,
  persistSession,
  type AuthSession,
} from './services/authService';
import {
  bridgeExportUrl,
  bridgeRunClient,
  bridgeRunNext,
  bridgeSaveConfig,
  bridgeStartDaemon,
  bridgeStopDaemon,
  bridgeSyncAcsStats,
  bridgeSyncSheet,
  bridgeUpdateNote,
  bridgeUpdateStatus,
  bridgeVerifyAcs,
  fetchBridgeState,
} from './services/bridgeClient';
import {
  isSupabaseConfigured,
  supabaseFetchState,
  supabaseUpdateControl,
} from './services/supabaseClient';
import type {
  AcsLiveStats,
  ActiveTab,
  AgentConfigState,
  AgentEvent,
  AgentStatus,
  ClientTask,
  DaemonState,
} from './types/flashmacro';
import {
  computeQueueSummary,
  exportReportCsv,
  mergeSheetRows,
  parseClientSheetCsv,
  pickNextPendingTask,
  simulateClientProcessing,
  STATUS_META,
} from './utils/flashmacroLogic';

const STORAGE_KEYS = {
  clients: 'flashmacrojr_clients_v2',
  events: 'flashmacrojr_events_v2',
  config: 'flashmacrojr_config_v2',
  sidebarPinned: 'flashmacrojr_sidebar_pinned_v1',
};

function loadJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function nowIsoUtc(): string {
  return new Date().toISOString().slice(0, 19) + 'Z';
}

function getInitialAuthSession(): AuthSession | null {
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      const demo = createDemoSession();
      persistSession(demo);
      return demo;
    }
  }
  return loadStoredSession();
}

interface NavItem {
  id: ActiveTab;
  label: string;
  breadcrumb: string;
  icon: typeof LayoutDashboard;
}

interface NavGroup {
  id: 'operation' | 'setup';
  label: string;
  items: NavItem[];
}

const NAV_GROUPS: NavGroup[] = [
  {
    id: 'operation',
    label: 'Operação',
    items: [
      {
        id: 'overview',
        label: 'Início',
        breadcrumb: 'Início',
        icon: LayoutDashboard,
      },
      {
        id: 'queue',
        label: 'Clientes',
        breadcrumb: 'Clientes',
        icon: ListChecks,
      },
      {
        id: 'logs',
        label: 'Logs ao Vivo',
        breadcrumb: 'Logs ao Vivo (agent.log)',
        icon: Terminal,
      },
      {
        id: 'events',
        label: 'Histórico',
        breadcrumb: 'Histórico',
        icon: Activity,
      },
    ],
  },
  {
    id: 'setup',
    label: 'Configuração e Apoio',
    items: [
      {
        id: 'config',
        label: 'Configurar',
        breadcrumb: 'Configurar',
        icon: Settings,
      },
      {
        id: 'instructions',
        label: 'Instruções e Manuais',
        breadcrumb: 'Instruções e Manuais',
        icon: BookOpen,
      },
    ],
  },
];

const ALL_NAV_ITEMS: NavItem[] = NAV_GROUPS.flatMap((group) => group.items);

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [session, setSession] = useState<AuthSession | null>(getInitialAuthSession);

  const [activeTab, setActiveTab] = useState<ActiveTab>('overview');
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);

  // Automatic hover-expand sidebar (retracted by default; opens smoothly on mouseover)
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() =>
    loadJson(STORAGE_KEYS.sidebarPinned, false),
  );
  const [sidebarHovered, setSidebarHovered] = useState(false);
  const [openGroups, setOpenGroups] = useState<Record<NavGroup['id'], boolean>>({
    operation: true,
    setup: true,
  });
  const leaveTimerRef = useRef<number | null>(null);

  const sidebarExpanded = sidebarPinned || sidebarHovered;

  const [clients, setClients] = useState<ClientTask[]>(() =>
    loadJson(STORAGE_KEYS.clients, SEED_CLIENTS),
  );
  const [events, setEvents] = useState<AgentEvent[]>(() =>
    loadJson(STORAGE_KEYS.events, SEED_EVENTS),
  );
  const [config, setConfig] = useState<AgentConfigState>(() =>
    loadJson(STORAGE_KEYS.config, DEFAULT_CONFIG),
  );
  const [daemon, setDaemon] = useState<DaemonState>(INITIAL_DAEMON);
  const [acsStats, setAcsStats] = useState<AcsLiveStats | null>(null);
  const [acsSyncing, setAcsSyncing] = useState(false);
  const [bridgeConnected, setBridgeConnected] = useState(false);

  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const effectiveBridgeUrl = useMemo(() => {
    const configured = (config.apiBridgeUrl || '').trim();
    if (configured) return configured;
    if (typeof window !== 'undefined' && window.location.port === '8787') {
      return window.location.origin;
    }
    return 'http://127.0.0.1:8787';
  }, [config.apiBridgeUrl]);

  const refreshLiveBackend = useCallback(async () => {
    try {
      const state = await fetchBridgeState(effectiveBridgeUrl);
      setBridgeConnected(true);
      setClients(state.clients);
      setEvents(state.events);
      setDaemon(state.daemon);
      if (state.acsStats) {
        setAcsStats(state.acsStats);
      }
      if (state.config) {
        setConfig((prev) => ({ ...prev, ...state.config }));
      }
      return true;
    } catch {
      setBridgeConnected(false);
      if (isSupabaseConfigured() && session?.accessToken) {
        try {
          const sb = await supabaseFetchState(session.accessToken);
          if (sb.clients.length > 0) setClients(sb.clients);
          if (sb.events.length > 0) setEvents(sb.events);
          if (sb.control) {
            setDaemon((prev) => ({
              ...prev,
              running: Boolean(sb.control?.worker_running),
              pid: (sb.control?.worker_pid as number | null) ?? null,
              tunnelConnected: Boolean(sb.control?.tunnel_connected),
              sgpSessionValid: Boolean(sb.control?.sgp_session_valid),
              activeClientName: (sb.control?.active_client_name as string | null) ?? null,
              currentStepLabel: String(sb.control?.current_step_label || prev.currentStepLabel),
            }));
          }
        } catch {
          // Keep current state if Supabase is temporarily unreachable
        }
      }
      return false;
    }
  }, [effectiveBridgeUrl, session?.accessToken]);

  useEffect(() => {
    if (!session) return;
    void refreshLiveBackend();
    const timer = window.setInterval(() => {
      void refreshLiveBackend();
    }, 3000);
    return () => window.clearInterval(timer);
  }, [refreshLiveBackend, session]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.sidebarPinned, JSON.stringify(sidebarPinned));
    } catch {
      // Ignore storage quota issues
    }
  }, [sidebarPinned]);

  useEffect(() => {
    return () => {
      if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    };
  }, []);

  // Global Cmd/Ctrl+K shortcut for premium Command Palette
  useEffect(() => {
    if (!session) return;
    const handleGlobalKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCommandOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKey);
    return () => window.removeEventListener('keydown', handleGlobalKey);
  }, [session]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.clients, JSON.stringify(clients));
    } catch {
      // Ignore storage quota issues
    }
  }, [clients]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.events, JSON.stringify(events));
    } catch {
      // Ignore storage quota issues
    }
  }, [events]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.config, JSON.stringify(config));
    } catch {
      // Ignore storage quota issues
    }
  }, [config]);

  const showNotice = useCallback((message: string) => {
    setNotice(message);
  }, []);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => setNotice(null), 4000);
    return () => window.clearTimeout(timer);
  }, [notice]);

  const handleSidebarEnter = () => {
    if (leaveTimerRef.current) {
      window.clearTimeout(leaveTimerRef.current);
      leaveTimerRef.current = null;
    }
    setSidebarHovered(true);
  };

  const handleSidebarLeave = () => {
    if (leaveTimerRef.current) window.clearTimeout(leaveTimerRef.current);
    leaveTimerRef.current = window.setTimeout(() => {
      setSidebarHovered(false);
    }, 120);
  };

  const handleAuthenticated = useCallback((nextSession: AuthSession) => {
    persistSession(nextSession);
    setSession(nextSession);
    setActiveTab('overview');
  }, []);

  const handleSignOut = useCallback(() => {
    clearStoredSession();
    setDaemon((prev) => ({ ...prev, running: false, pid: null }));
    setSelectedClientId(null);
    setSyncModalOpen(false);
    setCommandOpen(false);
    setMobileNavOpen(false);
    setNotice(null);
    setSession(null);
  }, []);

  const appendEvent = useCallback(
    (clientName: string, eventType: string, detail: string) => {
      const entry: AgentEvent = {
        id: Date.now() + Math.floor(Math.random() * 1000),
        client_name: clientName,
        event_type: eventType,
        detail,
        created_at: nowIsoUtc(),
      };
      setEvents((prev) => [entry, ...prev].slice(0, 200));
    },
    [],
  );

  const runSingleClient = useCallback(
    (target: ClientTask) => {
      if (bridgeConnected) {
        void bridgeRunClient(effectiveBridgeUrl, target.client_name)
          .then((res) => {
            showNotice(res.message || `Processamento de ${target.client_name} iniciado.`);
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Erro ao acionar o backend local para este cliente.'));
        return;
      }
      const now = nowIsoUtc();
      const { updated, eventType, eventDetail } = simulateClientProcessing(
        target,
        config,
        now,
      );
      const statusLabel = STATUS_META[updated.agent_status]?.label ?? updated.agent_status;
      setClients((prev) =>
        prev.map((c) => (c.id === target.id ? updated : c)),
      );
      appendEvent(target.client_name, eventType, eventDetail);
      setDaemon((prev) => ({
        ...prev,
        activeClientName: target.client_name,
        currentStepLabel: `${target.client_name} · ${statusLabel}`,
      }));
      showNotice(`${target.client_name}: atualizado para "${statusLabel}".`);
    },
    [appendEvent, bridgeConnected, config, effectiveBridgeUrl, refreshLiveBackend, showNotice],
  );

  const handleRunNextStep = useCallback(() => {
    if (bridgeConnected) {
      void bridgeRunNext(effectiveBridgeUrl)
        .then((res) => {
          showNotice(res.message || 'Execução do próximo cliente iniciada.');
          void refreshLiveBackend();
        })
        .catch(() => showNotice('Erro ao iniciar próxima execução no backend.'));
      return;
    }
    const next = pickNextPendingTask(clients, daemon.retryOffline);
    if (!next) {
      showNotice('Não há mais clientes aguardando na fila.');
      return;
    }
    runSingleClient(next);
  }, [bridgeConnected, clients, daemon.retryOffline, effectiveBridgeUrl, refreshLiveBackend, runSingleClient, showNotice]);

  const handleVerifyAcsSweep = useCallback(() => {
    if (bridgeConnected) {
      void bridgeVerifyAcs(effectiveBridgeUrl)
        .then((res) => {
          showNotice(res.message || 'Varredura no Flashman ACS iniciada.');
          void refreshLiveBackend();
        })
        .catch(() => showNotice('Erro ao iniciar varredura no Flashman ACS.'));
      return;
    }
    const now = nowIsoUtc();
    const awaiting = clients.filter(
      (c) => c.agent_status === 'AGUARDANDO_ACS' || c.agent_status === 'TIMEOUT_ACS',
    );
    if (awaiting.length === 0) {
      showNotice('Nenhum cliente aguardando confirmação no momento.');
      return;
    }

    const promotedIds = new Set(awaiting.map((c) => c.id));
    setClients((prev) =>
      prev.map((c) =>
        promotedIds.has(c.id)
          ? {
              ...c,
              agent_status: 'OK',
              acs_status: 'Conectado e confirmado',
              last_error: '',
              updated_at: now,
            }
          : c,
      ),
    );

    for (const item of awaiting) {
      appendEvent(
        item.client_name,
        'OK',
        `Roteador confirmado online no Flashman (${item.cpe_model || 'Modelo identificado'}).`,
      );
    }

    setDaemon((prev) => ({
      ...prev,
      lastSweepAt: now,
      currentStepLabel: `Confirmação concluída: ${awaiting.length} cliente(s) finalizados`,
    }));
    showNotice(`Confirmação concluída: ${awaiting.length} cliente(s) marcados como concluídos.`);
  }, [appendEvent, bridgeConnected, clients, effectiveBridgeUrl, refreshLiveBackend, showNotice]);

  const handleToggleDaemon = useCallback(() => {
    if (bridgeConnected) {
      if (daemon.running) {
        void bridgeStopDaemon(effectiveBridgeUrl)
          .then(() => {
            showNotice('Comando de parada enviado ao agente local.');
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Falha ao parar agente local.'));
      } else {
        void bridgeStartDaemon(effectiveBridgeUrl, {
          retryOffline: daemon.retryOffline,
          dryRun: config.dryRun,
        })
          .then((res) => {
            showNotice(res.output || 'Agente local iniciado em segundo plano.');
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Falha ao iniciar agente local.'));
      }
      return;
    }
    if (isSupabaseConfigured() && session?.accessToken) {
      const nextState = daemon.running ? 'STOPPED' : 'RUNNING';
      void supabaseUpdateControl({ desired_state: nextState }, session.accessToken);
    }
    setDaemon((prev) => {
      if (prev.running) {
        appendEvent(
          'SYSTEM',
          'DAEMON',
          'Automação pausada pelo operador com segurança.',
        );
        showNotice('Automação pausada com segurança.');
        return {
          ...prev,
          running: false,
          pid: null,
          stopFlag: true,
          activeClientName: null,
          currentStepLabel: 'Automação pausada',
        };
      }
      const nextPid = 18420 + (Math.floor(Date.now() / 1000) % 900);
      appendEvent(
        'SYSTEM',
        'DAEMON',
        `Automação iniciada${config.dryRun ? ' em modo teste' : ''}.`,
      );
      showNotice(
        config.dryRun
          ? 'Automação iniciada em modo teste (sem alterar roteadores).'
          : 'Automação iniciada para a fila de clientes.',
      );
      return {
        ...prev,
        running: true,
        pid: nextPid,
        stopFlag: false,
        currentStepLabel: 'Processando fila de clientes...',
      };
    });
  }, [appendEvent, bridgeConnected, config.dryRun, daemon.retryOffline, daemon.running, effectiveBridgeUrl, refreshLiveBackend, session?.accessToken, showNotice]);

  useEffect(() => {
    if (!session || !daemon.running || bridgeConnected) return;
    const timer = window.setInterval(() => {
      const next = pickNextPendingTask(clients, daemon.retryOffline);
      if (next) {
        runSingleClient(next);
        return;
      }
      const awaitingCount = clients.filter(
        (c) => c.agent_status === 'AGUARDANDO_ACS' || c.agent_status === 'TIMEOUT_ACS',
      ).length;
      if (awaitingCount > 0) {
        handleVerifyAcsSweep();
        return;
      }
      setDaemon((prev) => ({
        ...prev,
        running: false,
        pid: null,
        activeClientName: null,
        currentStepLabel: 'Fila concluída automaticamente',
      }));
      appendEvent(
        'SYSTEM',
        'DAEMON',
        'Todos os clientes da fila foram processados e verificados.',
      );
    }, 2400);

    return () => window.clearInterval(timer);
  }, [
    appendEvent,
    clients,
    daemon.retryOffline,
    daemon.running,
    handleVerifyAcsSweep,
    runSingleClient,
    session,
  ]);

  const handleRefreshAcsSync = useCallback(() => {
    if (!bridgeConnected || acsSyncing) return;
    setAcsSyncing(true);
    void bridgeSyncAcsStats(effectiveBridgeUrl)
      .then((res) => {
        if (res.acsStats) {
          setAcsStats(res.acsStats);
          if (res.acsStats.totalCpes != null) {
            showNotice(
              `ACS sincronizado: ${res.acsStats.totalCpes} CPE(s) no ambiente (${res.acsStats.online ?? 0} online).`,
            );
          } else {
            showNotice(res.acsStats.error || 'Leitura do ACS concluída.');
          }
        }
        void refreshLiveBackend();
      })
      .catch(() => {
        showNotice('Falha ao consultar o Flashman ACS. Verifique se a API local está ativa.');
      })
      .finally(() => {
        setAcsSyncing(false);
      });
  }, [acsSyncing, bridgeConnected, effectiveBridgeUrl, refreshLiveBackend, showNotice]);

  const handleImportCsv = useCallback(
    (csvText: string) => {
      if (bridgeConnected) {
        void bridgeSyncSheet(effectiveBridgeUrl, { csvText })
          .then((res) => {
            showNotice(`Planilha sincronizada no SQLite: ${res.inserted ?? 0} novo(s), ${res.updated ?? 0} atualizado(s).`);
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Erro ao importar planilha para o backend local.'));
        return;
      }
      const rawRows = parseClientSheetCsv(csvText);
      const now = nowIsoUtc();
      const result = mergeSheetRows(clients, rawRows, now);
      setClients(result.clients);
      setDaemon((prev) => ({ ...prev, lastSyncAt: now }));
      appendEvent(
        'SYSTEM',
        'SYNC',
        `Planilha importada: ${result.inserted} novo(s) e ${result.updated} atualizado(s).`,
      );
      showNotice(
        `Planilha importada: ${result.inserted} novo(s), ${result.updated} atualizado(s).`,
      );
    },
    [appendEvent, bridgeConnected, clients, effectiveBridgeUrl, refreshLiveBackend, showNotice],
  );

  const handleExportCsv = useCallback(() => {
    if (bridgeConnected) {
      window.open(bridgeExportUrl(effectiveBridgeUrl), '_blank', 'noopener');
      showNotice('Exportando relatório atualizado do SQLite.');
      return;
    }
    const csv = exportReportCsv(clients);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'relatorio_clientes_isp.csv';
    link.click();
    URL.revokeObjectURL(url);
    showNotice('Planilha de relatório baixada com sucesso.');
  }, [bridgeConnected, clients, effectiveBridgeUrl, showNotice]);

  const handleUpdateClientStatus = useCallback(
    (clientId: number, status: AgentStatus, acsStatus?: string) => {
      if (bridgeConnected) {
        void bridgeUpdateStatus(effectiveBridgeUrl, clientId, status, acsStatus)
          .then(() => {
            showNotice(`Situação atualizada no backend para ${status}.`);
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Erro ao atualizar status no backend.'));
        return;
      }
      const now = nowIsoUtc();
      const target = clients.find((c) => c.id === clientId);
      if (!target) return;
      const statusLabel = STATUS_META[status]?.label ?? status;
      setClients((prev) =>
        prev.map((c) =>
          c.id === clientId
            ? {
                ...c,
                agent_status: status,
                acs_status: acsStatus !== undefined ? acsStatus : c.acs_status,
                last_error: status === 'OK' || status === 'PENDING' ? '' : c.last_error,
                updated_at: now,
              }
            : c,
        ),
      );
      appendEvent(
        target.client_name,
        status,
        `Situação alterada manualmente para "${statusLabel}".`,
      );
      showNotice(`${target.client_name}: atualizado para "${statusLabel}".`);
    },
    [appendEvent, bridgeConnected, clients, effectiveBridgeUrl, refreshLiveBackend, showNotice],
  );

  const handleUpdateClientNote = useCallback(
    (clientId: number, note: string) => {
      if (bridgeConnected) {
        void bridgeUpdateNote(effectiveBridgeUrl, clientId, note)
          .then(() => {
            showNotice('Anotação salva no backend.');
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Erro ao salvar anotação no backend.'));
        return;
      }
      const now = nowIsoUtc();
      setClients((prev) =>
        prev.map((c) =>
          c.id === clientId ? { ...c, sheet_note: note, updated_at: now } : c,
        ),
      );
      showNotice('Anotação do cliente salva.');
    },
    [bridgeConnected, effectiveBridgeUrl, refreshLiveBackend, showNotice],
  );

  const handleSaveConfig = useCallback(
    (next: AgentConfigState) => {
      setConfig(next);
      if (bridgeConnected) {
        void bridgeSaveConfig(effectiveBridgeUrl, next)
          .then(() => {
            showNotice('Configurações salvas no .env do agente local.');
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Configurações salvas localmente; falha ao gravar no backend.'));
        return;
      }
      showNotice('Configurações salvas com sucesso.');
    },
    [bridgeConnected, effectiveBridgeUrl, refreshLiveBackend, showNotice],
  );

  const handleResetDemoData = useCallback(() => {
    setClients(SEED_CLIENTS);
    setEvents(SEED_EVENTS);
    setConfig(DEFAULT_CONFIG);
    setDaemon(INITIAL_DAEMON);
    setSelectedClientId(null);
    showNotice('Dados de exemplo restaurados.');
  }, [showNotice]);

  const toggleGroup = (groupId: NavGroup['id']) => {
    setOpenGroups((prev) => ({ ...prev, [groupId]: !prev[groupId] }));
  };

  const toggleSidebarPin = useCallback(() => {
    setSidebarPinned((prev) => {
      const next = !prev;
      showNotice(
        next
          ? 'Menu lateral fixado aberto.'
          : 'Menu automático ativado: passe o mouse sobre a barra lateral para abrir.',
      );
      return next;
    });
  }, [showNotice]);

  const selectedClient = useMemo(
    () => clients.find((c) => c.id === selectedClientId) ?? null,
    [clients, selectedClientId],
  );

  const summary = useMemo(() => computeQueueSummary(clients), [clients]);
  const currentNav = ALL_NAV_ITEMS.find((n) => n.id === activeTab) ?? ALL_NAV_ITEMS[0];

  if (!session) {
    return (
      <LoginView
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  const renderNavLinks = (expanded: boolean, onSelect?: () => void) => {
    if (!expanded) {
      return (
        <nav
          className="flex-1 px-2.5 py-4 flex flex-col items-center gap-1.5 overflow-y-auto"
          aria-label="Navegação principal"
        >
          {ALL_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setActiveTab(item.id);
                  onSelect?.();
                }}
                aria-current={active ? 'page' : undefined}
                aria-label={item.label}
                title={item.label}
                className={`w-11 h-10 flex items-center justify-center rounded-lg transition-colors cursor-pointer ${
                  active
                    ? 'bg-[#1B4332] text-[#F5F2EB]'
                    : 'text-[#9CA39E] hover:bg-[#1F2522] hover:text-[#F5F2EB]'
                }`}
              >
                <Icon
                  className={`h-[18px] w-[18px] shrink-0 ${
                    active ? 'text-[#52B788]' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>
            );
          })}
        </nav>
      );
    }

    return (
      <nav
        className="flex-1 px-3 py-4 space-y-5 overflow-y-auto"
        aria-label="Navegação principal"
      >
        {NAV_GROUPS.map((group) => {
          const isOpen = openGroups[group.id];
          return (
            <div key={group.id} className="space-y-1">
              <button
                type="button"
                onClick={() => toggleGroup(group.id)}
                aria-expanded={isOpen}
                className="w-full px-2.5 py-1 flex items-center justify-between text-[11px] font-semibold tracking-wider uppercase text-[#7A847E] hover:text-[#D4CEC2] transition-colors cursor-pointer"
              >
                <span className="truncate">{group.label}</span>
                {isOpen ? (
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                ) : (
                  <ChevronRight className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                )}
              </button>

              {isOpen && (
                <div className="space-y-0.5">
                  {group.items.map((item) => {
                    const Icon = item.icon;
                    const active = activeTab === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => {
                          setActiveTab(item.id);
                          onSelect?.();
                        }}
                        aria-current={active ? 'page' : undefined}
                        className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 text-[13px] font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                          active
                            ? 'bg-[#1B4332] text-[#F5F2EB]'
                            : 'text-[#B7BEB9] hover:bg-[#1F2522] hover:text-[#F5F2EB]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-2.5 min-w-0">
                          <Icon
                            className={`h-4 w-4 shrink-0 ${
                              active ? 'text-[#52B788]' : 'text-[#7A847E]'
                            }`}
                            aria-hidden="true"
                          />
                          <span className="truncate">{item.label}</span>
                        </span>
                        {item.id === 'queue' && (
                          <span
                            className={`font-mono text-xs tabular-nums shrink-0 ${
                              active ? 'text-[#A7F3D0]' : 'text-[#7A847E]'
                            }`}
                          >
                            {summary.total}
                          </span>
                        )}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          );
        })}
      </nav>
    );
  };

  const renderSidebarFooter = (expanded: boolean) => {
    return (
      <div
        className={`border-t border-[#232926] shrink-0 space-y-2.5 ${
          expanded ? 'p-3.5' : 'p-2.5'
        }`}
      >
        <button
          type="button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Alternar para tema claro' : 'Alternar para tema escuro'}
          title={theme === 'dark' ? 'Tema claro (Soft Sand)' : 'Tema escuro (Fake Black)'}
          className={`h-10 flex items-center text-xs font-medium text-[#E8E2D5] bg-[#1B1F1D] hover:bg-[#232926] border border-[#2C3330] rounded-lg transition-colors cursor-pointer ${
            expanded ? 'w-full justify-between gap-2 px-3' : 'w-11 mx-auto justify-center'
          }`}
        >
          <span className="inline-flex items-center gap-2 min-w-0">
            {theme === 'dark' ? (
              <Sun className="h-4 w-4 text-amber-400 shrink-0" aria-hidden="true" />
            ) : (
              <Moon className="h-4 w-4 text-[#D4CEC2] shrink-0" aria-hidden="true" />
            )}
            {expanded && (
              <span className="whitespace-nowrap">
                {theme === 'dark' ? 'Tema claro' : 'Tema escuro'}
              </span>
            )}
          </span>
          {expanded && (
            <span className="text-[11px] text-[#8C948F] whitespace-nowrap">
              {theme === 'dark' ? 'Fake Black' : 'Soft Sand'}
            </span>
          )}
        </button>

        <div
          className={`flex items-center pt-2 border-t border-[#232926] ${
            expanded ? 'justify-between gap-2' : 'justify-center'
          }`}
        >
          {expanded && (
            <div className="min-w-0">
              <p className="text-xs font-medium text-[#F5F2EB] truncate">
                {session.user.name}
              </p>
              <p className="text-[11px] text-[#8C948F] truncate" title={session.user.email}>
                {session.user.email}
              </p>
            </div>
          )}
          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Sair da conta"
            title={`Sair (${session.user.email})`}
            className={`h-10 flex items-center justify-center text-[#8C948F] hover:text-rose-400 hover:bg-[#1F2522] rounded-lg transition-colors shrink-0 cursor-pointer ${
              expanded ? 'w-9' : 'w-11'
            }`}
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="min-h-screen bg-[#F5F2EB] dark:bg-[#141716] text-[#141716] dark:text-[#F2EFE9] flex">
      {/* Automatic Hover-Expand Desktop Sidebar (Fake Black Signature Rail) */}
      <aside
        data-sidebar-expanded={sidebarExpanded ? 'true' : 'false'}
        onMouseEnter={handleSidebarEnter}
        onMouseLeave={handleSidebarLeave}
        onFocus={handleSidebarEnter}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setSidebarHovered(false);
          }
        }}
        className={`hidden lg:flex lg:flex-col fixed inset-y-0 left-0 z-40 bg-[#141716] dark:bg-[#101312] border-r border-[#232926] transition-[width,box-shadow] duration-200 ease-out overflow-hidden ${
          sidebarExpanded
            ? `w-[264px] ${!sidebarPinned ? 'shadow-[12px_0_36px_rgba(20,23,22,0.28)]' : ''}`
            : 'w-[72px]'
        }`}
      >
        <div
          className={`h-15 flex items-center border-b border-[#232926] shrink-0 ${
            sidebarExpanded ? 'justify-between px-4' : 'justify-center px-2'
          }`}
        >
          <a
            href="#top"
            onClick={(e) => {
              e.preventDefault();
              setActiveTab('overview');
            }}
            aria-label="FlashMacro Jr — Início"
            className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#52B788] rounded-lg"
          >
            <BrandMark compact={!sidebarExpanded} inverted />
          </a>

          {sidebarExpanded && (
            <button
              type="button"
              onClick={toggleSidebarPin}
              aria-label={
                sidebarPinned
                  ? 'Desafixar menu (modo automático ao passar o mouse)'
                  : 'Fixar menu lateral aberto'
              }
              title={
                sidebarPinned
                  ? 'Voltar para recolhimento automático'
                  : 'Fixar menu aberto'
              }
              className={`p-1.5 rounded-lg transition-colors cursor-pointer ${
                sidebarPinned
                  ? 'text-[#52B788] bg-[#1B4332]/60 hover:bg-[#1B4332]'
                  : 'text-[#8C948F] hover:text-[#F5F2EB] hover:bg-[#1F2522]'
              }`}
            >
              {sidebarPinned ? (
                <PinOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Pin className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          )}
        </div>

        {renderNavLinks(sidebarExpanded)}
        {renderSidebarFooter(sidebarExpanded)}
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação"
        >
          <div
            className="fixed inset-0 bg-[#141716]/65 backdrop-blur-[1px]"
            onClick={() => setMobileNavOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-68 max-w-[84vw] bg-[#141716] h-full border-r border-[#232926] flex flex-col">
            <div className="h-15 px-4 flex items-center justify-between border-b border-[#232926]">
              <BrandMark inverted />
              <button
                type="button"
                onClick={() => setMobileNavOpen(false)}
                aria-label="Fechar menu"
                className="p-2 text-[#9CA39E] hover:text-[#F5F2EB] rounded-lg cursor-pointer"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
            {renderNavLinks(true, () => setMobileNavOpen(false))}
            {renderSidebarFooter(true)}
          </aside>
        </div>
      )}

      {/* Main Content Area (smoothly reserves rail width without hover jitter) */}
      <div
        className={`flex-1 min-w-0 flex flex-col transition-[padding-left] duration-200 ease-out ${
          sidebarPinned ? 'lg:pl-[264px]' : 'lg:pl-[72px]'
        }`}
      >
        {/* Top Bar: Breadcrumb + Premium Cmd+K Trigger + Max 2 Clean Actions */}
        <header className="h-15 bg-[#FCFBF8]/95 dark:bg-[#1B1F1D]/95 backdrop-blur-sm border-b border-[#DDD6C7] dark:border-[#2C3330] sticky top-0 z-30 px-4 sm:px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileNavOpen(true)}
              aria-label="Abrir menu de navegação"
              className="lg:hidden p-2 -ml-2 text-[#57534E] dark:text-[#B7BEB9] hover:text-[#141716] dark:hover:text-[#F5F2EB] hover:bg-[#ECE7DC] dark:hover:bg-[#232926] rounded-lg cursor-pointer"
            >
              <Menu className="h-5 w-5" aria-hidden="true" />
            </button>

            <nav aria-label="Localização atual" className="flex items-center gap-2 text-sm min-w-0">
              <span className="text-[#6B665D] dark:text-[#8C948F] hidden sm:inline whitespace-nowrap">
                FlashMacro Jr
              </span>
              <span className="text-[#C7BFAF] dark:text-[#3A423E] hidden sm:inline" aria-hidden="true">
                /
              </span>
              <h1 className="font-semibold text-[#141716] dark:text-[#F5F2EB] truncate whitespace-nowrap">
                {currentNav.breadcrumb}
              </h1>
            </nav>
          </div>

          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded-full border whitespace-nowrap ${
                bridgeConnected
                  ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                  : 'bg-[#ECE7DC] dark:bg-[#232926] text-[#57534E] dark:text-[#9CA39E] border-[#DDD6C7] dark:border-[#343C38]'
              }`}
            >
              <span
                className={`h-1.5 w-1.5 rounded-full ${
                  bridgeConnected ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
                }`}
                aria-hidden="true"
              />
              {bridgeConnected ? 'API Local Ao Vivo' : isSupabaseConfigured() ? 'Supabase Cloud' : 'Preview Local'}
            </span>
            <span
              title="CPEs encontradas no ACS (leitura direta) + CPEs confirmadas pela macro"
              className="hidden xl:inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-mono tabular-nums rounded-full border border-[#DDD6C7] dark:border-[#343C38] bg-[#F5F2EB] dark:bg-[#141716] text-[#141716] dark:text-[#E7E3DA] whitespace-nowrap"
            >
              <span>ACS: {acsStats?.totalCpes ?? '—'}</span>
              <span className="text-[#9CA39E]">·</span>
              <span className="text-[#15803D] dark:text-emerald-400">Macro: {summary.completed}</span>
            </span>
            {/* Premium Quick Search / Command Palette Trigger */}
            <button
              type="button"
              onClick={() => setCommandOpen(true)}
              aria-label="Abrir busca rápida e comandos (Ctrl+K)"
              className="hidden md:inline-flex items-center gap-2.5 px-3 py-1.5 text-xs text-[#6B665D] dark:text-[#9CA39E] bg-[#F5F2EB] dark:bg-[#141716] hover:bg-[#ECE7DC] dark:hover:bg-[#232926] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg transition-colors cursor-pointer"
            >
              <Search className="h-3.5 w-3.5 text-[#1B4332] dark:text-[#52B788]" aria-hidden="true" />
              <span>Busca rápida…</span>
              <kbd className="font-mono text-[10px] px-1.5 py-0.5 bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded text-[#57534E] dark:text-[#B7BEB9]">
                ⌘K
              </kbd>
            </button>

            <button
              type="button"
              onClick={() => setSyncModalOpen(true)}
              className="hidden sm:inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#DDD6C7] dark:border-[#343C38] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5 text-[#57534E] dark:text-[#B7BEB9]" aria-hidden="true" />
              <span>Importar planilha</span>
            </button>

            <button
              type="button"
              onClick={handleToggleDaemon}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                daemon.running
                  ? 'bg-[#B91C1C] text-white hover:bg-red-800 dark:bg-rose-600 dark:hover:bg-rose-500'
                  : 'bg-[#1B4332] text-[#F5F2EB] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C]'
              }`}
            >
              {daemon.running ? (
                <>
                  <Square className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Parar automação</span>
                </>
              ) : (
                <>
                  <Play className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Iniciar automação</span>
                </>
              )}
            </button>
          </div>
        </header>

        {/* Action Feedback Banner */}
        {notice && (
          <div
            role="status"
            aria-live="polite"
            className="bg-[#1B4332] dark:bg-[#1B4332] text-[#F5F2EB] border-b border-[#143326] px-4 sm:px-6 py-2.5 text-xs flex items-center justify-between gap-4"
          >
            <span>{notice}</span>
            <button
              type="button"
              onClick={() => setNotice(null)}
              aria-label="Dispensar aviso"
              className="text-[#D8E8DF] hover:text-white cursor-pointer"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        )}

        <main className="flex-1 w-full max-w-[1320px] mx-auto px-4 sm:px-6 py-6">
          {activeTab === 'overview' && (
            <OverviewView
              clients={clients}
              events={events}
              config={config}
              daemon={daemon}
              acsStats={acsStats}
              acsSyncing={acsSyncing}
              bridgeConnected={bridgeConnected}
              onRefreshAcsSync={handleRefreshAcsSync}
              onRunNextStep={handleRunNextStep}
              onVerifyAcsSweep={handleVerifyAcsSweep}
              onExportCsv={handleExportCsv}
              onToggleDryRun={() =>
                setConfig((prev) => ({ ...prev, dryRun: !prev.dryRun }))
              }
              onSelectClient={(c) => setSelectedClientId(c.id)}
              onNavigate={setActiveTab}
            />
          )}

          {activeTab === 'queue' && (
            <QueueView
              clients={clients}
              onSelectClient={(c) => setSelectedClientId(c.id)}
              onRunSingleClient={runSingleClient}
              onOpenSyncModal={() => setSyncModalOpen(true)}
              onExportCsv={handleExportCsv}
              onVerifyAcsSweep={handleVerifyAcsSweep}
            />
          )}

          {activeTab === 'logs' && (
            <LogsView
              bridgeUrl={effectiveBridgeUrl}
              bridgeConnected={bridgeConnected}
              daemon={daemon}
              acsStats={acsStats}
              macroConfirmedCount={summary.completed}
              macroAwaitingCount={summary.awaitingAcs}
              acsSyncing={acsSyncing}
              onRefreshAcsSync={handleRefreshAcsSync}
            />
          )}

          {activeTab === 'events' && (
            <EventsView
              events={events}
              clients={clients}
              onSelectClient={(c) => setSelectedClientId(c.id)}
              onClearEvents={() => {
                setEvents([]);
                showNotice('Histórico limpo.');
              }}
            />
          )}

          {activeTab === 'config' && (
            <ConfigView
              config={config}
              onSaveConfig={handleSaveConfig}
              onResetDemoData={handleResetDemoData}
            />
          )}

          {activeTab === 'instructions' && (
            <InstructionsView onNavigate={setActiveTab} />
          )}
        </main>
      </div>

      {/* Premium Quick Command Palette (Cmd/Ctrl+K) */}
      <CommandPalette
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        clients={clients}
        daemonRunning={daemon.running}
        awaitingCount={summary.awaitingAcs}
        theme={theme}
        sidebarPinned={sidebarPinned}
        onNavigate={setActiveTab}
        onSelectClient={(c) => setSelectedClientId(c.id)}
        onToggleDaemon={handleToggleDaemon}
        onRunNextStep={handleRunNextStep}
        onVerifyAcsSweep={handleVerifyAcsSweep}
        onOpenSyncModal={() => setSyncModalOpen(true)}
        onExportCsv={handleExportCsv}
        onToggleTheme={toggleTheme}
        onToggleSidebarPin={toggleSidebarPin}
      />

      {/* Slide-Over Client Inspector */}
      <ClientDrawer
        client={selectedClient}
        events={events}
        dryRun={config.dryRun}
        onClose={() => setSelectedClientId(null)}
        onRunClient={runSingleClient}
        onUpdateStatus={handleUpdateClientStatus}
        onUpdateNote={handleUpdateClientNote}
      />

      {/* CSV Import Modal */}
      <SyncCsvModal
        open={syncModalOpen}
        googleSheetUrl={config.googleSheetUrl}
        onClose={() => setSyncModalOpen(false)}
        onImportCsv={handleImportCsv}
      />
    </div>
  );
}
