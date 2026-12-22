import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  FileBarChart2,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Moon,
  Pin,
  PinOff,
  PlayCircle,
  Settings,
  Sun,
  Terminal,
  X,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import type { PrimarySection } from '../types/operation';
import { BrandMark } from './BrandMark';

interface SidebarNavProps {
  activeSection: PrimarySection;
  onSelectSection: (section: PrimarySection) => void;
  pinned: boolean;
  onTogglePin: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
  anyRunning: boolean;
  clientsCount: number;
  blockersCount: number;
  theme: ThemeMode;
  onToggleTheme: () => void;
  onSignOut: () => void;
}

const NAV_ITEMS: Array<{
  id: PrimarySection;
  label: string;
  icon: typeof LayoutDashboard;
  badgeKey?: 'clients' | 'blockers';
}> = [
  { id: 'overview', label: 'Visão geral', icon: LayoutDashboard },
  { id: 'operation', label: 'Operação', icon: PlayCircle },
  { id: 'queue', label: 'Clientes', icon: ListChecks, badgeKey: 'clients' },
  { id: 'blockers', label: 'Bloqueios', icon: AlertTriangle, badgeKey: 'blockers' },
  { id: 'reports', label: 'Relatórios', icon: FileBarChart2 },
  { id: 'logs', label: 'Detalhes técnicos', icon: Terminal },
  { id: 'config', label: 'Configurações', icon: Settings },
  { id: 'instructions', label: 'Ajuda', icon: BookOpen },
];

const AUTO_COLLAPSE_IDLE_MS = 3500;

export function SidebarNav({
  activeSection,
  onSelectSection,
  pinned,
  onTogglePin,
  mobileOpen,
  onCloseMobile,
  anyRunning,
  clientsCount,
  blockersCount,
  theme,
  onToggleTheme,
  onSignOut,
}: SidebarNavProps) {
  const [hovered, setHovered] = useState(false);
  const [focused, setFocused] = useState(false);
  const [autoExpanded, setAutoExpanded] = useState(false);
  const idleTimerRef = useRef<number | null>(null);
  const prevRunningRef = useRef<boolean>(anyRunning);

  const clearIdleTimer = () => {
    if (idleTimerRef.current !== null) {
      window.clearTimeout(idleTimerRef.current);
      idleTimerRef.current = null;
    }
  };

  const scheduleAutoCollapse = () => {
    clearIdleTimer();
    if (pinned) return;
    idleTimerRef.current = window.setTimeout(() => {
      setHovered(false);
      setAutoExpanded(false);
    }, AUTO_COLLAPSE_IDLE_MS);
  };

  // Auto-collapse immediately whenever a new execution starts (unless pinned)
  useEffect(() => {
    if (!prevRunningRef.current && anyRunning && !pinned) {
      clearIdleTimer();
      setHovered(false);
      setAutoExpanded(false);
    }
    prevRunningRef.current = anyRunning;
  }, [anyRunning, pinned]);

  // Clean up timer on unmount
  useEffect(() => () => clearIdleTimer(), []);

  // Close mobile drawer on Escape
  useEffect(() => {
    if (!mobileOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseMobile();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileOpen, onCloseMobile]);

  const expanded = pinned || hovered || focused || autoExpanded;

  const badgeValue = (key?: 'clients' | 'blockers'): number | null => {
    if (key === 'clients') return clientsCount;
    if (key === 'blockers') return blockersCount;
    return null;
  };

  const renderNavList = (isExpanded: boolean, onAfterSelect?: () => void) => (
    <nav aria-label="Menu principal TR.Up" className="flex-1 py-3 px-2.5 space-y-1 overflow-y-auto overflow-x-visible">
      {NAV_ITEMS.map((item) => {
        const Icon = item.icon;
        const active = activeSection === item.id;
        const badge = badgeValue(item.badgeKey);

        return (
          <div key={item.id} className="relative group">
            <button
              type="button"
              onClick={() => {
                onSelectSection(item.id);
                onAfterSelect?.();
                if (!pinned) scheduleAutoCollapse();
              }}
              aria-current={active ? 'page' : undefined}
              aria-label={item.label}
              title={!isExpanded ? item.label : undefined}
              className={`w-full flex items-center rounded-xl transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 ${
                isExpanded
                  ? 'justify-between gap-2.5 px-3 py-2.5'
                  : 'justify-center px-0 py-2.5'
              } ${
                active
                  ? 'bg-emerald-50 dark:bg-emerald-950/70 text-emerald-800 dark:text-emerald-300 font-semibold border border-emerald-200 dark:border-emerald-800'
                  : 'text-slate-600 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800/80 hover:text-slate-900 dark:hover:text-white border border-transparent font-medium'
              }`}
            >
              <span className="inline-flex items-center gap-3 min-w-0">
                <Icon
                  className={`h-5 w-5 shrink-0 ${
                    active ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500 dark:text-slate-400'
                  }`}
                  aria-hidden="true"
                />
                {isExpanded && <span className="text-sm truncate">{item.label}</span>}
              </span>

              {isExpanded && badge !== null && (
                <span
                  className={`text-xs font-mono tabular-nums px-2 py-0.5 rounded-full shrink-0 ${
                    item.badgeKey === 'blockers' && badge > 0
                      ? 'bg-amber-100 text-amber-800 dark:bg-amber-950/70 dark:text-amber-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                  }`}
                >
                  {badge}
                </span>
              )}
            </button>

            {/* Instant accessible tooltip when collapsed */}
            {!isExpanded && (
              <span
                role="tooltip"
                className="pointer-events-none opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 transition-opacity duration-150 absolute left-[calc(100%+10px)] top-1/2 -translate-y-1/2 z-50 px-2.5 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold whitespace-nowrap shadow-lg border border-slate-700"
              >
                {item.label}
                {badge !== null ? ` (${badge})` : ''}
              </span>
            )}
          </div>
        );
      })}
    </nav>
  );

  const renderFooter = (isExpanded: boolean) => (
    <div className="p-2.5 border-t border-slate-200 dark:border-slate-800 space-y-1.5 shrink-0">
      <button
        type="button"
        onClick={onToggleTheme}
        aria-label={theme === 'dark' ? 'Mudar para tema claro' : 'Mudar para tema escuro'}
        title={theme === 'dark' ? 'Tema claro' : 'Tema escuro'}
        className={`w-full flex items-center rounded-xl py-2.5 text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer ${
          isExpanded ? 'justify-between px-3' : 'justify-center'
        }`}
      >
        <span className="inline-flex items-center gap-2.5">
          {theme === 'dark' ? (
            <Sun className="h-4 w-4 text-amber-400 shrink-0" />
          ) : (
            <Moon className="h-4 w-4 shrink-0" />
          )}
          {isExpanded && <span>{theme === 'dark' ? 'Tema claro' : 'Tema escuro'}</span>}
        </span>
      </button>

      <button
        type="button"
        onClick={onSignOut}
        aria-label="Sair do TR.Up"
        title="Sair"
        className={`w-full flex items-center rounded-xl py-2.5 text-xs font-medium text-slate-500 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors cursor-pointer ${
          isExpanded ? 'gap-2.5 px-3' : 'justify-center'
        }`}
      >
        <LogOut className="h-4 w-4 shrink-0" />
        {isExpanded && <span>Sair</span>}
      </button>
    </div>
  );

  return (
    <>
      {/* Desktop Auto-Collapsing Sidebar */}
      <aside
        data-sidebar-expanded={expanded ? 'true' : 'false'}
        onMouseEnter={() => {
          clearIdleTimer();
          setHovered(true);
        }}
        onMouseMove={() => {
          if (!pinned) scheduleAutoCollapse();
        }}
        onMouseLeave={() => {
          clearIdleTimer();
          setHovered(false);
          setAutoExpanded(false);
        }}
        onFocus={() => {
          clearIdleTimer();
          setFocused(true);
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setFocused(false);
            if (!pinned) scheduleAutoCollapse();
          }
        }}
        className={`hidden lg:flex lg:flex-col fixed inset-y-0 left-0 z-40 bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 transition-[width,box-shadow] duration-200 ease-out ${
          expanded
            ? `w-64 ${!pinned ? 'shadow-xl shadow-slate-900/10' : ''}`
            : 'w-[72px]'
        }`}
      >
        <div
          className={`h-16 flex items-center border-b border-slate-200 dark:border-slate-800 shrink-0 ${
            expanded ? 'justify-between px-4' : 'justify-center px-2'
          }`}
        >
          <a
            href="#visao-geral"
            onClick={(e) => {
              e.preventDefault();
              onSelectSection('overview');
            }}
            aria-label="TR.Up — Visão geral"
            className="focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 rounded-xl"
          >
            <BrandMark compact={!expanded} />
          </a>

          {expanded && (
            <button
              type="button"
              onClick={onTogglePin}
              aria-label={pinned ? 'Soltar menu (auto-recolher)' : 'Fixar menu aberto'}
              aria-pressed={pinned}
              title={pinned ? 'Soltar menu (volta a recolher sozinho)' : 'Fixar menu aberto'}
              className={`p-2 rounded-lg transition-colors cursor-pointer ${
                pinned
                  ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'text-slate-400 hover:text-slate-800 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              {pinned ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />}
            </button>
          )}
        </div>

        {renderNavList(expanded)}
        {renderFooter(expanded)}
      </aside>

      {/* Mobile / Tablet Overlay Drawer */}
      {mobileOpen && (
        <div
          className="fixed inset-0 z-50 lg:hidden flex"
          role="dialog"
          aria-modal="true"
          aria-label="Menu de navegação TR.Up"
        >
          <div
            className="fixed inset-0 bg-slate-950/60 backdrop-blur-[1px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[84vw] h-full bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col shadow-2xl">
            <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800 shrink-0">
              <BrandMark />
              <button
                type="button"
                onClick={onCloseMobile}
                aria-label="Fechar menu"
                className="p-2 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            {renderNavList(true, onCloseMobile)}
            {renderFooter(true)}
          </aside>
        </div>
      )}
    </>
  );
}

