import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Eye,
  MinusCircle,
  XCircle,
} from 'lucide-react';
import type { AgentStatus } from '../types/flashmacro';
import { STATUS_META } from '../utils/flashmacroLogic';

interface StatusTextProps {
  status: AgentStatus;
  showCode?: boolean;
}

export function StatusText({ status, showCode = false }: StatusTextProps) {
  const meta = STATUS_META[status] ?? {
    label: status,
    tone: 'neutral' as const,
    shortDescription: status,
  };

  const colorClass =
    meta.tone === 'success'
      ? 'text-[#15803D] dark:text-emerald-400'
      : meta.tone === 'warning'
        ? 'text-[#B45309] dark:text-amber-400'
        : meta.tone === 'danger'
          ? 'text-[#B91C1C] dark:text-rose-400'
          : meta.tone === 'info'
            ? 'text-[#1D4ED8] dark:text-blue-400'
            : 'text-[#57534E] dark:text-[#9CA39E]';

  const Icon =
    meta.tone === 'success'
      ? CheckCircle2
      : meta.tone === 'warning'
        ? Clock
        : meta.tone === 'danger'
          ? status === 'AUTH_FAILED' || status === 'UNREACHABLE'
            ? XCircle
            : AlertTriangle
          : meta.tone === 'info'
            ? Eye
            : MinusCircle;

  return (
    <span
      className={`inline-flex items-center gap-1.5 text-[13px] font-medium whitespace-nowrap ${colorClass}`}
      title={meta.shortDescription}
    >
      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span>{meta.label}</span>
      {showCode && (
        <span className="font-mono text-[11px] font-normal text-[#6B665D] dark:text-[#8C948F]">
          ({status})
        </span>
      )}
    </span>
  );
}
