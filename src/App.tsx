import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ChevronDown,
  Download,
  FileSpreadsheet,
  FolderPlus,
  Menu,
  Play,
  RefreshCw,
  Square,
  Terminal,
  X,
} from 'lucide-react';
import { BrandMark } from './components/BrandMark';
import { ClientDrawer } from './components/ClientDrawer';
import { ConfigView } from './components/ConfigView';
import { InstructionsView } from './components/InstructionsView';
import { LoginView } from './components/LoginView';
import { LogsView } from './components/LogsView';
import { OperationsView } from './components/OperationsView';
import { OverviewView } from './components/OverviewView';
import { exportFilteredClientsCsv, QueueView, type QueueFilterKey } from './components/QueueView';
import { SidebarNav } from './components/SidebarNav';
import { SyncCsvModal } from './components/SyncCsvModal';
import { DEFAULT_CONFIG, INITIAL_DAEMON, SEED_CLIENTS, SEED_EVENTS } from './data/seedData';
import { useTheme } from './hooks/useTheme';
import {
  clearStoredSession,
  createDemoSession,
  loadStoredSession,
  persistSession,
  type AuthSession,
} from './services/authService';
import {
  bridgeExportForceReportUrl,
  bridgeExportUpAcsUrl,
  bridgeExportUrl,
  bridgeRunClient,
  bridgeSaveConfig,
  bridgeStartDaemon,
  bridgeStartForce,
  bridgeStopDaemon,
  bridgeStopForce,
  bridgeSyncAcsStats,
  bridgeSyncSheet,
  bridgeUpdateNote,
  bridgeUpdateStatus,
  bridgeVerifyAcs,
  fetchBridgeState,
} from './services/bridgeClient';
import {
  computeOperationSummary,
  createOperationRecord,
  formatExecutableOperationLabel,
  humanizeHostLabel,
  loadActiveOperationId,
  loadStoredOperations,
  saveActiveOperationId,
  saveStoredOperations,
} from './services/operationStore';
import { isSupabaseConfigured, supabaseFetchState } from './services/supabaseClient';
import type {
  AcsLiveStats,
  ActiveTab,
  AgentConfigState,
  AgentEvent,
  AgentStatus,
  ClientTask,
  DaemonState,
  ForceStartOptions,
  ForceState,
} from './types/flashmacro';
import type { OperationRecord, PrimarySection } from './types/operation';
import {
  computeQueueSummary,
  exportReportCsv,
  mergeSheetRows,
  parseClientSheetCsv,
  simulateClientProcessing,
  STATUS_META,
} from './utils/flashmacroLogic';

// Preserved internally for zero data loss of existing operator browser state (see REBRANDING.md)
const STORAGE_KEYS = {
  clients: 'flashmacrojr_clients_v2',
  events: 'flashmacrojr_events_v2',
  config: 'flashmacrojr_config_v2',
  sidebarPinned: 'trup_sidebar_pinned_v1',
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
  return new Date().toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function getInitialAuthSession(): AuthSession | null {
  const existing = loadStoredSession();
  if (existing) return existing;
  if (typeof window !== 'undefined') {
    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1' || window.location.port === '8787') {
      const localSession = createDemoSession();
      persistSession(localSession);
      return localSession;
    }
  }
  return null;
}

type ConfirmActionModal =
  | { kind: 'start-daemon'; operationId: string; workers: number; retryOffline: boolean }
  | { kind: 'start-force'; operationId: string; opts: ForceStartOptions }
  | { kind: 'stop-active'; target: 'daemon' | 'force' };

export default function App() {
  const { theme, toggleTheme } = useTheme();
  const [session, setSession] = useState<AuthSession | null>(getInitialAuthSession);
  const [activeSection, setActiveSection] = useState<PrimarySection>('overview');
  const [queueFilter, setQueueFilter] = useState<QueueFilterKey>('all');
  const [logSource, setLogSource] = useState<'agent' | 'force'>('force');

  // Auto-collapsing sidebar pin preference persisted across sessions
  const [sidebarPinned, setSidebarPinned] = useState<boolean>(() =>
    loadJson(STORAGE_KEYS.sidebarPinned, false),
  );
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  // Live backend engine state
  const [liveClients, setLiveClients] = useState<ClientTask[]>(() =>
    loadJson(STORAGE_KEYS.clients, SEED_CLIENTS),
  );
  const [liveEvents, setLiveEvents] = useState<AgentEvent[]>(() =>
    loadJson(STORAGE_KEYS.events, SEED_EVENTS),
  );
  const [config, setConfig] = useState<AgentConfigState>(() =>
    loadJson(STORAGE_KEYS.config, DEFAULT_CONFIG),
  );
  const [daemon, setDaemon] = useState<DaemonState>(INITIAL_DAEMON);
  const [forceState, setForceState] = useState<ForceState>({
    running: false,
    pid: null,
    stopFlag: false,
    mode: 'multi',
    activeClientName: null,
    currentStepLabel: 'Pronto para iniciar',
    lastSummary: null,
  });
  const [liveAcsStats, setLiveAcsStats] = useState<AcsLiveStats | null>(null);
  const [acsSyncing, setAcsSyncing] = useState(false);
  const [bridgeConnected, setBridgeConnected] = useState(false);
  const [initialLoading, setInitialLoading] = useState(true);

  // Multi-ISP isolated operations state (zero hardcoded ISP names!)
  const [operations, setOperations] = useState<OperationRecord[]>(() => {
    const stored = loadStoredOperations();
    if (stored.length > 0) return stored;
    return [
      createOperationRecord({
        ispName: 'Operação local',
        source: 'live-local',
        clients: loadJson(STORAGE_KEYS.clients, SEED_CLIENTS),
        events: loadJson(STORAGE_KEYS.events, SEED_EVENTS),
      }),
    ];
  });
  const [activeOperationId, setActiveOperationId] = useState<string>(() => {
    const storedId = loadActiveOperationId();
    const storedOps = loadStoredOperations();
    if (storedId && storedOps.some((o) => o.id === storedId)) return storedId;
    return storedOps[0]?.id ?? '';
  });
  const [opPickerOpen, setOpPickerOpen] = useState(false);

  const [selectedClientId, setSelectedClientId] = useState<number | null>(null);
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [confirmModal, setConfirmModal] = useState<ConfirmActionModal | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [notice, setNotice] = useState<{ tone: 'info' | 'success' | 'error'; text: string } | null>(
    null,
  );
  const noticeTimerRef = useRef<number | null>(null);

  const showNotice = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    setNotice({ text, tone });
    if (noticeTimerRef.current) window.clearTimeout(noticeTimerRef.current);
    noticeTimerRef.current = window.setTimeout(() => setNotice(null), 5000);
  }, []);

  const effectiveBridgeUrl = useMemo(() => {
    const configured = (config.apiBridgeUrl || '').trim();
    if (configured) return configured;
    if (typeof window !== 'undefined' && window.location.port === '8787') {
      return window.location.origin;
    }
    return 'http://127.0.0.1:8787';
  }, [config.apiBridgeUrl]);

  // Persist sidebar pin & operations
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEYS.sidebarPinned, JSON.stringify(sidebarPinned));
    } catch {
      // Ignore storage errors
    }
  }, [sidebarPinned]);

  useEffect(() => {
    saveStoredOperations(operations);
  }, [operations]);

  useEffect(() => {
    if (activeOperationId) saveActiveOperationId(activeOperationId);
  }, [activeOperationId]);

  // Ensure activeOperationId always points to an existing operation
  const activeOperation = useMemo(() => {
    return operations.find((o) => o.id === activeOperationId) ?? operations[0];
  }, [activeOperationId, operations]);

  useEffect(() => {
    if (activeOperation && activeOperation.id !== activeOperationId) {
      setActiveOperationId(activeOperation.id);
    }
  }, [activeOperation, activeOperationId]);

  const refreshLiveBackend = useCallback(async () => {
    try {
      const state = await fetchBridgeState(effectiveBridgeUrl);
      setBridgeConnected(true);
      setLiveClients(state.clients);
      setLiveEvents(state.events);
      setDaemon(state.daemon);
      if (state.force) setForceState(state.force);
      if (state.acsStats) setLiveAcsStats(state.acsStats);
      if (state.config) setConfig((prev) => ({ ...prev, ...state.config }));

      // Dynamically synchronize the live-local operation record (never hardcoding any ISP name!)
      const host = state.acsStats?.acsHost || state.config?.acsUrl || '';
      const dynamicName = humanizeHostLabel(host);
      const isRun = Boolean(state.force?.running || state.daemon?.running);
      const nextStatus = isRun
        ? 'running'
        : state.force?.lastSummary?.finishedAt
          ? 'completed'
          : 'idle';
      const nextSummary = computeOperationSummary(state.clients, state.acsStats ?? null);

      setOperations((prev) => {
        const idx = prev.findIndex((o) => o.source === 'live-local');
        if (idx === -1) {
          const created = createOperationRecord({
            ispName: dynamicName,
            acsHost: host.replace(/^https?:\/\//i, '').replace(/\/.*$/, ''),
            tr069Url: state.config?.acsTr069Url || '',
            sheetUrl: state.config?.googleSheetUrl || '',
            source: 'live-local',
            clients: state.clients,
            events: state.events,
            acsStats: state.acsStats ?? null,
          });
          created.status = nextStatus;
          created.summary = nextSummary;
          created.lastRunAt = state.force?.lastSummary?.finishedAt || created.lastRunAt;
          return [created, ...prev];
        }
        const existing = prev[idx];
        const updated: OperationRecord = {
          ...existing,
          ispName: existing.ispName === 'Operação local' && host ? dynamicName : existing.ispName,
          slug:
            existing.ispName === 'Operação local' && host
              ? dynamicName.toLowerCase().replace(/[^a-z0-9]+/g, '-')
              : existing.slug,
          acsHost: host.replace(/^https?:\/\//i, '').replace(/\/.*$/, '') || existing.acsHost,
          tr069Url: state.config?.acsTr069Url || existing.tr069Url,
          sheetUrl: state.config?.googleSheetUrl || existing.sheetUrl,
          status: nextStatus,
          acsStats: state.acsStats ?? existing.acsStats,
          summary: nextSummary,
          lastRunAt: state.force?.lastSummary?.finishedAt || existing.lastRunAt,
        };
        const copy = [...prev];
        copy[idx] = updated;
        return copy;
      });
      return true;
    } catch {
      setBridgeConnected(false);
      if (isSupabaseConfigured() && session?.accessToken) {
        try {
          const sb = await supabaseFetchState(session.accessToken);
          if (sb.clients.length > 0) setLiveClients(sb.clients);
          if (sb.events.length > 0) setLiveEvents(sb.events);
        } catch {
          // Keep current state safely
        }
      }
      return false;
    } finally {
      setInitialLoading(false);
    }
  }, [effectiveBridgeUrl, session?.accessToken]);

  useEffect(() => {
    if (!session) return;
    void refreshLiveBackend();
    const timer = window.setInterval(() => {
      void refreshLiveBackend();
    }, 3500);
    return () => window.clearInterval(timer);
  }, [refreshLiveBackend, session]);

  // Isolated view data for the currently selected operation (zero cross-ISP data mixing!)
  const isViewingLiveOp = activeOperation?.source === 'live-local';
  const currentClients = isViewingLiveOp ? liveClients : activeOperation?.clients ?? [];
  const currentEvents = isViewingLiveOp ? liveEvents : activeOperation?.events ?? [];
  const currentAcsStats = isViewingLiveOp ? liveAcsStats : activeOperation?.acsStats ?? null;
  const anyRunning = forceState.running || daemon.running;
  const liveOperation = useMemo(
    () => operations.find((o) => o.source === 'live-local') ?? null,
    [operations],
  );
  const runningOperation = anyRunning ? liveOperation : null;

  const summary = useMemo(() => computeQueueSummary(currentClients), [currentClients]);
  const blockersCount = useMemo(
    () =>
      currentClients.filter(
        (c) =>
          c.agent_status !== 'OK' &&
          c.agent_status !== 'JA_NO_ACS' &&
          c.agent_status !== 'PENDING',
      ).length,
    [currentClients],
  );

  const selectedClient = useMemo(
    () => currentClients.find((c) => c.id === selectedClientId) ?? null,
    [currentClients, selectedClientId],
  );

  // Header progress for the actively running operation
  const runningPct = useMemo(() => {
    if (!runningOperation) return 0;
    const total = Math.max(1, runningOperation.summary.totalBase);
    return Math.min(100, Math.round((runningOperation.summary.confirmed / total) * 100));
  }, [runningOperation]);

  const handleRefreshAcsSync = useCallback(() => {
    if (!isViewingLiveOp) {
      showNotice(
        'Esta operação é isolada localmente. Importe um CSV ou selecione a operação vinculada ao motor local para ler o ACS em tempo real.',
        'info',
      );
      return;
    }
    if (!bridgeConnected || acsSyncing) {
      if (!bridgeConnected) {
        showNotice(
          'Servidor local indisponível. Inicie o TR.Up na porta 8787 e clique em Atualizar.',
          'error',
        );
      }
      return;
    }
    setAcsSyncing(true);
    void bridgeSyncAcsStats(effectiveBridgeUrl)
      .then((res) => {
        if (res.acsStats) {
          setLiveAcsStats(res.acsStats);
          if (res.acsStats.totalCpes != null) {
            showNotice(
              `ACS atualizado: ${res.acsStats.totalCpes} CPEs confirmados (${res.acsStats.online ?? 0} online agora).`,
              'success',
            );
          } else {
            showNotice(res.acsStats.error || 'Não foi possível ler o ACS agora.', 'error');
          }
        }
        void refreshLiveBackend();
      })
      .catch(() =>
        showNotice(
          'Não foi possível consultar o ACS. Confirme se o servidor local está ativo.',
          'error',
        ),
      )
      .finally(() => setAcsSyncing(false));
  }, [acsSyncing, bridgeConnected, effectiveBridgeUrl, isViewingLiveOp, refreshLiveBackend, showNotice]);

  const openStartDaemonConfirm = useCallback(
    (targetOpId?: string) => {
      const opId = targetOpId || activeOperation?.id || '';
      const pendingNew = currentClients.filter((c) => c.agent_status === 'PENDING').length;
      setConfirmModal({
        kind: 'start-daemon',
        operationId: opId,
        workers: Math.max(2, Math.min(config.maxWorkers || 4, 5)),
        retryOffline: pendingNew === 0 ? true : daemon.retryOffline,
      });
    },
    [activeOperation?.id, config.maxWorkers, currentClients, daemon.retryOffline],
  );

  const openStartForceConfirm = useCallback(
    (opts: ForceStartOptions, targetOpId?: string) => {
      const opId = targetOpId || activeOperation?.id || '';
      setConfirmModal({ kind: 'start-force', operationId: opId, opts });
    },
    [activeOperation?.id],
  );

  const handleHeaderStartStop = useCallback(() => {
    if (forceState.running) {
      setConfirmModal({ kind: 'stop-active', target: 'force' });
      return;
    }
    if (daemon.running) {
      setConfirmModal({ kind: 'stop-active', target: 'daemon' });
      return;
    }
    openStartForceConfirm({
      mode: 'multi',
      scope: 'non_ok',
      workers: Math.max(2, Math.min(config.maxWorkers || 4, 5)),
      strategies: {
        connReq7547: true,
        extendedPorts: true,
        extendedPasswords: true,
        nudgeIntelbras: true,
        multiContracts: true,
      },
    });
  }, [config.maxWorkers, daemon.running, forceState.running, openStartForceConfirm]);

  const executeConfirmedAction = useCallback(() => {
    if (!confirmModal) return;
    setActionBusy(true);

    if (confirmModal.kind === 'stop-active') {
      const stopPromise =
        confirmModal.target === 'force'
          ? bridgeStopForce(effectiveBridgeUrl)
          : bridgeStopDaemon(effectiveBridgeUrl);
      void stopPromise
        .then((res) => {
          showNotice(
            res.output || 'Parada limpa enviada. A operação sairá de execução ao encerrar os roteadores ativos.',
            'success',
          );
          setConfirmModal(null);
          void refreshLiveBackend();
        })
        .catch(() =>
          showNotice('Não foi possível parar o agente agora. Verifique o servidor local.', 'error'),
        )
        .finally(() => setActionBusy(false));
      return;
    }

    const chosenOp = operations.find((o) => o.id === confirmModal.operationId) ?? activeOperation;
    if (chosenOp && chosenOp.source !== 'live-local') {
      setActionBusy(false);
      setConfirmModal(null);
      showNotice(
        `A operação "${chosenOp.ispName}" é um contexto isolado. Para executar no motor local, configure o .env para essa ISP ou selecione a operação conectada ao motor local.`,
        'info',
      );
      return;
    }

    if (!bridgeConnected) {
      setActionBusy(false);
      setConfirmModal(null);
      showNotice('Conecte ao servidor local (porta 8787) para iniciar a execução real.', 'error');
      return;
    }

    if (chosenOp) setActiveOperationId(chosenOp.id);

    if (confirmModal.kind === 'start-force') {
      void bridgeStartForce(effectiveBridgeUrl, {
        ...confirmModal.opts,
        switchFromDaemon: daemon.running,
      })
        .then((res) => {
          if (res.force) setForceState(res.force);
          showNotice(
            res.output || `Execução iniciada em ${chosenOp ? formatExecutableOperationLabel(chosenOp.ispName) : 'operação'}.`,
            res.ok ? 'success' : 'error',
          );
          setConfirmModal(null);
          void refreshLiveBackend();
        })
        .catch(() =>
          showNotice('Não foi possível iniciar a rodada. Verifique o túnel SSH e o servidor local.', 'error'),
        )
        .finally(() => setActionBusy(false));
      return;
    }

    void bridgeStartDaemon(effectiveBridgeUrl, {
      workers: confirmModal.workers,
      retryOffline: confirmModal.retryOffline,
      dryRun: config.dryRun,
      switchFromForce: forceState.running,
    })
      .then((res) => {
        showNotice(
          res.output || `Automação contínua iniciada (${confirmModal.workers} workers).`,
          res.ok ? 'success' : 'error',
        );
        setConfirmModal(null);
        void refreshLiveBackend();
      })
      .catch(() =>
        showNotice('Não foi possível iniciar a automação contínua.', 'error'),
      )
      .finally(() => setActionBusy(false));
  }, [
    activeOperation,
    bridgeConnected,
    config.dryRun,
    confirmModal,
    daemon.running,
    effectiveBridgeUrl,
    forceState.running,
    operations,
    refreshLiveBackend,
    showNotice,
  ]);

  const handleCreateOperation = useCallback(
    (payload: { ispName: string; acsHost: string; tr069Url: string; sheetUrl: string }) => {
      const rec = createOperationRecord({
        ispName: payload.ispName,
        acsHost: payload.acsHost,
        tr069Url: payload.tr069Url,
        sheetUrl: payload.sheetUrl,
        source: 'isolated',
        clients: [],
        events: [],
        acsStats: null,
      });
      setOperations((prev) => [rec, ...prev]);
      setActiveOperationId(rec.id);
      setSelectedClientId(null);
      showNotice(
        `${formatExecutableOperationLabel(rec.ispName)} criada com base isolada. Importe a planilha CSV na aba Clientes para começar.`,
        'success',
      );
    },
    [showNotice],
  );

  const handleDeleteOperation = useCallback(
    (id: string) => {
      setOperations((prev) => {
        const next = prev.filter((o) => o.id !== id);
        if (activeOperationId === id && next[0]) {
          setActiveOperationId(next[0].id);
        }
        return next;
      });
      showNotice('Operação removida da lista local.', 'info');
    },
    [activeOperationId, showNotice],
  );

  const handleExportOperationReport = useCallback(
    (op: OperationRecord) => {
      if (op.source === 'live-local' && bridgeConnected) {
        window.open(bridgeExportForceReportUrl(effectiveBridgeUrl), '_blank', 'noopener');
        showNotice(`Relatório da operação (${op.ispName}) baixado.`, 'success');
        return;
      }
      exportFilteredClientsCsv(op.clients, 'relatorio-completo', op.slug);
      showNotice(`Relatório CSV da operação (${op.ispName}) exportado.`, 'success');
    },
    [bridgeConnected, effectiveBridgeUrl, showNotice],
  );

  const handleExportUpAcs = useCallback(() => {
    if (!activeOperation) return;
    if (isViewingLiveOp && bridgeConnected) {
      window.open(bridgeExportUpAcsUrl(effectiveBridgeUrl), '_blank', 'noopener');
      showNotice(`Lista UP no ACS (${activeOperation.ispName}) baixada.`, 'success');
      return;
    }
    const okOnly = currentClients.filter(
      (c) => c.agent_status === 'OK' || c.agent_status === 'JA_NO_ACS',
    );
    exportFilteredClientsCsv(okOnly, 'ativos-acs', activeOperation.slug);
    showNotice(`Lista UP no ACS (${activeOperation.ispName}) exportada.`, 'success');
  }, [activeOperation, bridgeConnected, currentClients, effectiveBridgeUrl, isViewingLiveOp, showNotice]);

  const handleImportCsv = useCallback(
    (csvText: string) => {
      if (isViewingLiveOp && bridgeConnected) {
        void bridgeSyncSheet(effectiveBridgeUrl, { csvText })
          .then((res) => {
            showNotice(
              `Planilha sincronizada: ${res.inserted ?? 0} novo(s) e ${res.updated ?? 0} atualizado(s).`,
              'success',
            );
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Erro ao importar planilha CSV.', 'error'));
        return;
      }
      const rawRows = parseClientSheetCsv(csvText);
      const res = mergeSheetRows(currentClients, rawRows, nowIsoUtc());
      if (activeOperation) {
        setOperations((prev) =>
          prev.map((o) =>
            o.id === activeOperation.id
              ? {
                  ...o,
                  clients: res.clients,
                  summary: computeOperationSummary(res.clients, o.acsStats),
                }
              : o,
          ),
        );
      }
      showNotice(
        `Planilha importada na operação isolada: ${res.inserted} novo(s), ${res.updated} atualizado(s).`,
        'success',
      );
    },
    [activeOperation, bridgeConnected, currentClients, effectiveBridgeUrl, isViewingLiveOp, refreshLiveBackend, showNotice],
  );

  const handleExportCsv = useCallback(() => {
    if (isViewingLiveOp && bridgeConnected) {
      window.open(bridgeExportUrl(effectiveBridgeUrl), '_blank', 'noopener');
      showNotice('Download da planilha da operação iniciado.', 'success');
      return;
    }
    const csv = exportReportCsv(currentClients);
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `tr-up-${activeOperation?.slug || 'operacao'}-clientes.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }, [activeOperation?.slug, bridgeConnected, currentClients, effectiveBridgeUrl, isViewingLiveOp, showNotice]);

  const handleRunSingleClient = useCallback(
    (target: ClientTask) => {
      if (isViewingLiveOp && bridgeConnected) {
        void bridgeRunClient(effectiveBridgeUrl, target.client_name)
          .then((res) => {
            showNotice(res.message || `Tentativa iniciada para ${target.client_name}.`, 'success');
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Não foi possível iniciar o cliente agora.', 'error'));
        return;
      }
      const { updated } = simulateClientProcessing(target, config, nowIsoUtc());
      if (activeOperation) {
        setOperations((prev) =>
          prev.map((o) => {
            if (o.id !== activeOperation.id) return o;
            const nextClients = o.clients.map((c) => (c.id === target.id ? updated : c));
            return {
              ...o,
              clients: nextClients,
              summary: computeOperationSummary(nextClients, o.acsStats),
            };
          }),
        );
      }
      showNotice(`${target.client_name} atualizado para ${STATUS_META[updated.agent_status]?.label ?? updated.agent_status}.`, 'info');
    },
    [activeOperation, bridgeConnected, config, effectiveBridgeUrl, isViewingLiveOp, refreshLiveBackend, showNotice],
  );

  const handleVerifyAcsSweep = useCallback(() => {
    if (!isViewingLiveOp || !bridgeConnected) {
      showNotice('Selecione a operação ligada ao motor local para confirmar no ACS.', 'info');
      return;
    }
    void bridgeVerifyAcs(effectiveBridgeUrl)
      .then((res) => {
        showNotice(res.message || 'Confirmação no ACS iniciada.', 'success');
        void refreshLiveBackend();
      })
      .catch(() => showNotice('Erro ao iniciar a confirmação no ACS.', 'error'));
  }, [bridgeConnected, effectiveBridgeUrl, isViewingLiveOp, refreshLiveBackend, showNotice]);

  const handleSaveConfig = useCallback(
    (next: AgentConfigState) => {
      setConfig(next);
      if (bridgeConnected) {
        void bridgeSaveConfig(effectiveBridgeUrl, next)
          .then(() => {
            showNotice('Configurações salvas com sucesso.', 'success');
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Erro ao salvar configurações.', 'error'));
        return;
      }
      showNotice('Configurações salvas neste navegador.', 'success');
    },
    [bridgeConnected, effectiveBridgeUrl, refreshLiveBackend, showNotice],
  );

  const handleUpdateClientStatus = useCallback(
    (clientId: number, status: AgentStatus, acsStatus?: string) => {
      if (isViewingLiveOp && bridgeConnected) {
        void bridgeUpdateStatus(effectiveBridgeUrl, clientId, status, acsStatus)
          .then(() => {
            showNotice('Status do cliente atualizado.', 'success');
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Erro ao atualizar status.', 'error'));
        return;
      }
      if (activeOperation) {
        setOperations((prev) =>
          prev.map((o) =>
            o.id === activeOperation.id
              ? {
                  ...o,
                  clients: o.clients.map((c) =>
                    c.id === clientId ? { ...c, agent_status: status } : c,
                  ),
                }
              : o,
          ),
        );
      }
    },
    [activeOperation, bridgeConnected, effectiveBridgeUrl, isViewingLiveOp, refreshLiveBackend, showNotice],
  );

  const handleUpdateClientNote = useCallback(
    (clientId: number, note: string) => {
      if (isViewingLiveOp && bridgeConnected) {
        void bridgeUpdateNote(effectiveBridgeUrl, clientId, note)
          .then(() => {
            showNotice('Observação salva.', 'success');
            void refreshLiveBackend();
          })
          .catch(() => showNotice('Erro ao salvar observação.', 'error'));
        return;
      }
      if (activeOperation) {
        setOperations((prev) =>
          prev.map((o) =>
            o.id === activeOperation.id
              ? {
                  ...o,
                  clients: o.clients.map((c) =>
                    c.id === clientId ? { ...c, sheet_note: note } : c,
                  ),
                }
              : o,
          ),
        );
      }
    },
    [activeOperation, bridgeConnected, effectiveBridgeUrl, isViewingLiveOp, refreshLiveBackend, showNotice],
  );

  if (!session) {
    return (
      <LoginView
        theme={theme}
        onToggleTheme={toggleTheme}
        onAuthenticated={(s) => {
          persistSession(s);
          setSession(s);
          setActiveSection('overview');
        }}
      />
    );
  }

  const mapLegacyTab = (tab: ActiveTab) => {
    if (tab === 'events') setActiveSection('reports');
    else setActiveSection(tab);
  };

  const confirmTargetOp =
    confirmModal && confirmModal.kind !== 'stop-active'
      ? operations.find((o) => o.id === confirmModal.operationId) ?? activeOperation
      : activeOperation;

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* AJUSTE 1: Auto-Collapsing Sidebar Navigation */}
      <SidebarNav
        activeSection={activeSection}
        onSelectSection={(sec) => {
          setActiveSection(sec);
          if (sec === 'queue') setQueueFilter('all');
        }}
        pinned={sidebarPinned}
        onTogglePin={() => setSidebarPinned((v) => !v)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
        anyRunning={anyRunning}
        clientsCount={currentClients.length}
        blockersCount={blockersCount}
        theme={theme}
        onToggleTheme={toggleTheme}
        onSignOut={() => {
          clearStoredSession();
          setSession(null);
        }}
      />

      {/* Main Content Shell (smoothly reserves rail width without abrupt shifts) */}
      <div
        className={`flex-1 min-w-0 flex flex-col transition-[padding-left] duration-200 ease-out ${
          sidebarPinned ? 'lg:pl-64' : 'lg:pl-[72px]'
        }`}
      >
        {/* Lean Top Header — ISP Name ONLY Highlighted During Active Execution! */}
        <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-900/95 backdrop-blur-sm border-b border-slate-200 dark:border-slate-800">
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              {/* Mobile Overlay Trigger */}
              <button
                type="button"
                onClick={() => setMobileMenuOpen(true)}
                aria-label="Abrir menu de navegação"
                className="lg:hidden p-2 -ml-1 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-xl cursor-pointer"
              >
                <Menu className="h-5 w-5" />
              </button>

              <div className="lg:hidden">
                <BrandMark compact />
              </div>

              {/* Dynamic Execution Spotlight vs Neutral Operation Selector */}
              {runningOperation ? (
                <div className="flex items-center gap-2.5 flex-wrap min-w-0">
                  <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 text-xs sm:text-sm font-bold text-emerald-900 dark:text-emerald-200 min-w-0">
                    <span className="h-2 w-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
                    <span className="truncate">
                      {formatExecutableOperationLabel(runningOperation.ispName)}
                    </span>
                  </span>
                  <span className="hidden md:inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-full bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200 tabular-nums">
                    Rodando · {runningOperation.summary.confirmed}/{runningOperation.summary.totalBase} ({runningPct}%)
                  </span>
                </div>
              ) : (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setOpPickerOpen((v) => !v)}
                    aria-expanded={opPickerOpen}
                    aria-haspopup="listbox"
                    className="inline-flex items-center gap-2 px-3 py-2 text-xs sm:text-sm font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200/80 dark:hover:bg-slate-700 rounded-xl border border-slate-200 dark:border-slate-700 transition-colors cursor-pointer"
                  >
                    <span className="h-2 w-2 rounded-full bg-slate-400 shrink-0" />
                    <span>Operação parada</span>
                    <span className="text-slate-400 hidden sm:inline">·</span>
                    <span className="text-slate-600 dark:text-slate-300 font-medium hidden sm:inline">
                      Escolher operação
                    </span>
                    <ChevronDown className="h-4 w-4 text-slate-500 shrink-0" />
                  </button>

                  {opPickerOpen && (
                    <div
                      role="listbox"
                      aria-label="Selecionar operação"
                      className="absolute left-0 mt-2 w-80 max-w-[85vw] rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-xl p-2 z-50 space-y-1"
                    >
                      <p className="px-2.5 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">
                        Operações recentes
                      </p>
                      {operations.map((op) => {
                        const selected = op.id === activeOperation?.id;
                        return (
                          <button
                            key={op.id}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => {
                              setActiveOperationId(op.id);
                              setSelectedClientId(null);
                              setOpPickerOpen(false);
                              showNotice(`Contexto alterado para ${formatExecutableOperationLabel(op.ispName)}.`, 'info');
                            }}
                            className={`w-full px-3 py-2.5 rounded-xl text-left flex items-center justify-between gap-2 transition-colors cursor-pointer ${
                              selected
                                ? 'bg-emerald-50 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200'
                                : 'hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-200'
                            }`}
                          >
                            <div className="min-w-0">
                              <p className="text-xs font-bold truncate">
                                {formatExecutableOperationLabel(op.ispName)}
                              </p>
                              <p className="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                                {op.summary.confirmed}/{op.summary.totalBase} confirmados
                              </p>
                            </div>
                            {selected && (
                              <span className="text-[10px] font-bold uppercase text-emerald-700 dark:text-emerald-400 shrink-0">
                                Ativa
                              </span>
                            )}
                          </button>
                        );
                      })}
                      <div className="pt-1 mt-1 border-t border-slate-100 dark:border-slate-800">
                        <button
                          type="button"
                          onClick={() => {
                            setOpPickerOpen(false);
                            setActiveSection('operation');
                          }}
                          className="w-full px-3 py-2 rounded-xl text-xs font-semibold text-emerald-700 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/40 flex items-center gap-2 cursor-pointer"
                        >
                          <FolderPlus className="h-4 w-4" />
                          <span>Nova operação / gerenciar histórico</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Large Clear Portuguese Action Buttons */}
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleHeaderStartStop}
                className={`inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold rounded-xl transition-colors cursor-pointer ${
                  anyRunning
                    ? 'bg-red-600 hover:bg-red-700 text-white'
                    : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                }`}
              >
                {anyRunning ? (
                  <>
                    <Square className="h-4 w-4" />
                    <span>Parar</span>
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4" />
                    <span>Iniciar</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={handleRefreshAcsSync}
                disabled={acsSyncing}
                className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700 disabled:opacity-50 rounded-xl transition-colors cursor-pointer"
              >
                <RefreshCw className={`h-4 w-4 ${acsSyncing ? 'animate-spin' : ''}`} />
                <span>{acsSyncing ? 'Atualizando...' : 'Atualizar'}</span>
              </button>
            </div>
          </div>
        </header>

        {/* Immediate Feedback Banner */}
        {notice && (
          <div className="max-w-7xl w-full mx-auto px-4 sm:px-6 pt-4">
            <div
              role="status"
              className={`px-4 py-3 rounded-xl border text-sm font-medium flex items-center justify-between gap-3 ${
                notice.tone === 'error'
                  ? 'bg-red-50 text-red-900 border-red-200 dark:bg-red-950/60 dark:text-red-200 dark:border-red-800'
                  : notice.tone === 'success'
                    ? 'bg-emerald-50 text-emerald-900 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-200 dark:border-emerald-800'
                    : 'bg-white text-slate-800 border-slate-200 dark:bg-slate-900 dark:text-slate-100 dark:border-slate-700'
              }`}
            >
              <span>{notice.text}</span>
              <button
                type="button"
                onClick={() => setNotice(null)}
                aria-label="Fechar aviso"
                className="p-1 opacity-70 hover:opacity-100 cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {/* Main Workspace */}
        <main className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6">
          {initialLoading ? (
            <div className="py-16 text-center space-y-2 text-sm text-slate-500">
              <RefreshCw className="h-6 w-6 animate-spin text-emerald-600 mx-auto" />
              <p>Carregando painel do TR.Up...</p>
            </div>
          ) : (
            <>
              {(activeSection === 'overview' || activeSection === 'blockers') && (
                <OverviewView
                  clients={currentClients}
                  events={currentEvents}
                  config={config}
                  daemon={daemon}
                  force={forceState}
                  acsStats={currentAcsStats}
                  acsSyncing={acsSyncing}
                  bridgeConnected={bridgeConnected}
                  bridgeUrl={effectiveBridgeUrl}
                  operationSlug={activeOperation?.slug}
                  isLiveOperation={isViewingLiveOp}
                  focusBlockersOnly={activeSection === 'blockers'}
                  onRefreshAcsSync={handleRefreshAcsSync}
                  onStartForce={(opts) => openStartForceConfirm(opts)}
                  onStopForce={() => setConfirmModal({ kind: 'stop-active', target: 'force' })}
                  onStartDaemonQuick={() => openStartDaemonConfirm()}
                  onStopDaemonQuick={() => setConfirmModal({ kind: 'stop-active', target: 'daemon' })}
                  onOpenLogsSource={(src) => {
                    setLogSource(src);
                    setActiveSection('logs');
                  }}
                  onOpenQueueWithFilter={(f) => {
                    setQueueFilter(f);
                    setActiveSection('queue');
                  }}
                  onOpenSyncModal={() => setSyncModalOpen(true)}
                  onExportUpAcs={handleExportUpAcs}
                  onExportForceReport={() =>
                    activeOperation && handleExportOperationReport(activeOperation)
                  }
                  onVerifyAcsSweep={handleVerifyAcsSweep}
                  onSelectClient={(c) => setSelectedClientId(c.id)}
                  onNavigate={mapLegacyTab}
                />
              )}

              {activeSection === 'operation' && (
                <OperationsView
                  operations={operations}
                  activeOperationId={activeOperation?.id ?? ''}
                  runningOperationId={runningOperation?.id ?? null}
                  onSelectOperation={(id) => {
                    setActiveOperationId(id);
                    setSelectedClientId(null);
                    setActiveSection('overview');
                  }}
                  onCreateOperation={handleCreateOperation}
                  onDeleteOperation={handleDeleteOperation}
                  onStartOperation={(id) =>
                    openStartForceConfirm(
                      {
                        mode: 'multi',
                        scope: 'non_ok',
                        workers: Math.max(2, Math.min(config.maxWorkers || 4, 5)),
                        strategies: {
                          connReq7547: true,
                          extendedPorts: true,
                          extendedPasswords: true,
                          nudgeIntelbras: true,
                          multiContracts: true,
                        },
                      },
                      id,
                    )
                  }
                  onExportOperationReport={handleExportOperationReport}
                />
              )}

              {activeSection === 'queue' && (
                <QueueView
                  clients={currentClients}
                  initialFilter={queueFilter}
                  operationSlug={activeOperation?.slug}
                  onSelectClient={(c) => setSelectedClientId(c.id)}
                  onRunSingleClient={handleRunSingleClient}
                  onOpenSyncModal={() => setSyncModalOpen(true)}
                  onExportCsv={handleExportCsv}
                  onVerifyAcsSweep={handleVerifyAcsSweep}
                />
              )}

              {activeSection === 'reports' && activeOperation && (
                <div className="space-y-6">
                  <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
                    <div className="space-y-1">
                      <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                        Relatórios da operação selecionada
                      </h2>
                      <p className="text-sm text-slate-600 dark:text-slate-400">
                        Exportações geradas exclusivamente a partir dos dados de{' '}
                        <strong className="text-slate-900 dark:text-white">
                          {formatExecutableOperationLabel(activeOperation.ispName)}
                        </strong>
                        , sem nenhuma senha ou credencial.
                      </p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          Relatório de pendências (CSV)
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          Lista cada cliente, modelo, grupo de bloqueio, evidência e ação necessária para enviar à ISP.
                        </p>
                        <button
                          type="button"
                          onClick={() => handleExportOperationReport(activeOperation)}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl cursor-pointer"
                        >
                          <Download className="h-3.5 w-3.5" />
                          <span>Baixar relatório</span>
                        </button>
                      </div>

                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          Clientes confirmados no ACS (CSV)
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          Lista ordenada dos CPEs já confirmados no ACS ({summary.completed} na base) pronta para marcar OK na planilha.
                        </p>
                        <button
                          type="button"
                          onClick={handleExportUpAcs}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-emerald-800 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-800 hover:bg-emerald-100 rounded-xl cursor-pointer"
                        >
                          <FileSpreadsheet className="h-3.5 w-3.5" />
                          <span>Baixar lista UP</span>
                        </button>
                      </div>

                      <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 space-y-3">
                        <p className="text-sm font-bold text-slate-900 dark:text-white">
                          Detalhes técnicos e logs
                        </p>
                        <p className="text-xs text-slate-600 dark:text-slate-400">
                          Inspecione os logs completos da execução com pílulas de status real do ACS.
                        </p>
                        <button
                          type="button"
                          onClick={() => setActiveSection('logs')}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
                        >
                          <Terminal className="h-3.5 w-3.5" />
                          <span>Ver detalhes técnicos</span>
                        </button>
                      </div>
                    </div>
                  </section>
                </div>
              )}

              {activeSection === 'logs' && (
                <LogsView
                  bridgeUrl={effectiveBridgeUrl}
                  bridgeConnected={bridgeConnected}
                  daemon={daemon}
                  force={forceState}
                  initialSource={logSource}
                  acsStats={currentAcsStats}
                  macroConfirmedCount={summary.completed}
                  macroAwaitingCount={summary.awaitingAcs}
                  acsSyncing={acsSyncing}
                  onRefreshAcsSync={handleRefreshAcsSync}
                />
              )}

              {activeSection === 'config' && (
                <ConfigView
                  config={config}
                  onSaveConfig={handleSaveConfig}
                  onResetDemoData={() => {
                    setLiveClients(SEED_CLIENTS);
                    setLiveEvents(SEED_EVENTS);
                    showNotice('Dados de demonstração restaurados.', 'info');
                  }}
                />
              )}

              {activeSection === 'instructions' && <InstructionsView onNavigate={mapLegacyTab} />}
            </>
          )}
        </main>

        {/* Clean Neutral Footer */}
        <footer className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 py-4 px-4 sm:px-6 text-xs text-slate-500 dark:text-slate-400">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-2">
            <span>
              <strong className="text-slate-800 dark:text-slate-200">TR.Up</strong> — subida massiva de CPEs via TR-069
            </span>
            <span>Criado e operado por Fabricio Puga</span>
          </div>
        </footer>
      </div>

      {/* Client Details Slide-Over */}
      <ClientDrawer
        client={selectedClient}
        events={currentEvents}
        dryRun={config.dryRun}
        onClose={() => setSelectedClientId(null)}
        onRunClient={handleRunSingleClient}
        onUpdateStatus={handleUpdateClientStatus}
        onUpdateNote={handleUpdateClientNote}
      />

      {/* CSV Import Modal */}
      <SyncCsvModal
        open={syncModalOpen}
        googleSheetUrl={activeOperation?.sheetUrl || config.googleSheetUrl}
        onClose={() => setSyncModalOpen(false)}
        onImportCsv={handleImportCsv}
      />

      {/* Short Pre-Start Confirmation Modal (Explicit ISP/Client + Base + Action!) */}
      {confirmModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-[2px]"
          role="dialog"
          aria-modal="true"
          aria-label="Confirmar execução da operação"
        >
          <div className="w-full max-w-lg rounded-2xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 shadow-2xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <h3 className="text-base font-bold text-slate-900 dark:text-white">
                {confirmModal.kind === 'stop-active'
                  ? 'Confirmar parada da operação'
                  : 'Confirmar execução da operação'}
              </h3>
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmModal(null)}
                aria-label="Fechar"
                className="p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm">
              {confirmModal.kind === 'stop-active' ? (
                <p className="text-slate-700 dark:text-slate-300 leading-relaxed">
                  Deseja parar a operação em andamento com segurança? O TR.Up encerrará os roteadores atuais sem corromper os dados.
                </p>
              ) : (
                <>
                  {/* Explicit Operation Selector inside Confirmation so you NEVER run on the wrong ISP! */}
                  <div className="p-3.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 space-y-2">
                    <label
                      htmlFor="confirm-op-select"
                      className="block text-[11px] font-bold uppercase tracking-wide text-emerald-800 dark:text-emerald-300"
                    >
                      Operação executável — ISP / cliente
                    </label>
                    <select
                      id="confirm-op-select"
                      value={confirmModal.operationId}
                      onChange={(e) =>
                        setConfirmModal({ ...confirmModal, operationId: e.target.value })
                      }
                      className="w-full px-3 py-2 text-xs font-bold bg-white dark:bg-slate-900 border border-emerald-300 dark:border-emerald-700 rounded-xl text-slate-900 dark:text-white"
                    >
                      {operations.map((op) => (
                        <option key={op.id} value={op.id}>
                          {formatExecutableOperationLabel(op.ispName)} ({op.summary.totalBase} clientes)
                        </option>
                      ))}
                    </select>
                  </div>

                  {((confirmModal.kind === 'start-daemon' && forceState.running) ||
                    (confirmModal.kind === 'start-force' && daemon.running)) && (
                    <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
                      <strong>Rotação segura:</strong> o agente em execução será encerrado com segurança antes de iniciar o novo.
                    </div>
                  )}

                  <div className="grid grid-cols-2 gap-2.5 text-xs">
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <p className="text-slate-500">Base de clientes</p>
                      <p className="font-bold text-slate-900 dark:text-white mt-0.5 tabular-nums">
                        {confirmTargetOp?.summary.totalBase ?? 0} clientes ({confirmTargetOp?.summary.confirmed ?? 0} no ACS)
                      </p>
                    </div>
                    <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
                      <p className="text-slate-500">O que será executado</p>
                      <p className="font-bold text-slate-900 dark:text-white mt-0.5">
                        {confirmModal.kind === 'start-daemon'
                          ? `Loop contínuo (${confirmModal.workers} workers)`
                          : `Rodada ${confirmModal.opts.mode} (${confirmModal.opts.workers} workers)`}
                      </p>
                    </div>
                  </div>

                  {confirmModal.kind === 'start-daemon' && (
                    <label className="flex items-start gap-2.5 p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 text-xs cursor-pointer">
                      <input
                        type="checkbox"
                        checked={confirmModal.retryOffline}
                        onChange={(e) =>
                          setConfirmModal({ ...confirmModal, retryOffline: e.target.checked })
                        }
                        className="mt-0.5 h-4 w-4 accent-emerald-600"
                      />
                      <span>
                        <strong>Reprocessar Offline/Inacessíveis em loop contínuo</strong> até você mandar parar.
                      </span>
                    </label>
                  )}
                </>
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-end gap-2.5">
              <button
                type="button"
                disabled={actionBusy}
                onClick={() => setConfirmModal(null)}
                className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={actionBusy}
                onClick={executeConfirmedAction}
                className={`px-4 py-2 text-xs font-semibold text-white rounded-xl transition-colors cursor-pointer disabled:opacity-50 ${
                  confirmModal.kind === 'stop-active'
                    ? 'bg-red-600 hover:bg-red-700'
                    : 'bg-emerald-600 hover:bg-emerald-700'
                }`}
              >
                {actionBusy
                  ? 'Processando...'
                  : confirmModal.kind === 'stop-active'
                    ? 'Confirmar parada'
                    : 'Confirmar e executar'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
