import { useState, type FormEvent } from 'react';
import {
  CheckCircle2,
  Download,
  FolderPlus,
  Play,
  Radio,
  Trash2,
  X,
} from 'lucide-react';
import { formatExecutableOperationLabel } from '../services/operationStore';
import type { OperationRecord } from '../types/operation';

interface OperationsViewProps {
  operations: OperationRecord[];
  activeOperationId: string;
  runningOperationId: string | null;
  onSelectOperation: (id: string) => void;
  onCreateOperation: (payload: {
    ispName: string;
    acsHost: string;
    tr069Url: string;
    sheetUrl: string;
  }) => void;
  onDeleteOperation: (id: string) => void;
  onStartOperation: (id: string) => void;
  onExportOperationReport: (op: OperationRecord) => void;
}

function statusPill(op: OperationRecord, isRunning: boolean): { label: string; className: string } {
  if (isRunning) {
    return {
      label: 'Rodando agora',
      className:
        'bg-emerald-50 text-emerald-800 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800',
    };
  }
  if (op.status === 'paused') {
    return {
      label: 'Pausada',
      className:
        'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800',
    };
  }
  if (op.status === 'completed') {
    return {
      label: 'Concluída',
      className:
        'bg-slate-100 text-slate-700 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700',
    };
  }
  return {
    label: 'Pronta',
    className:
      'bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-400 dark:border-slate-700',
  };
}

export function OperationsView({
  operations,
  activeOperationId,
  runningOperationId,
  onSelectOperation,
  onCreateOperation,
  onDeleteOperation,
  onStartOperation,
  onExportOperationReport,
}: OperationsViewProps) {
  const [creating, setCreating] = useState(false);
  const [ispName, setIspName] = useState('');
  const [acsHost, setAcsHost] = useState('');
  const [tr069Url, setTr069Url] = useState('');
  const [sheetUrl, setSheetUrl] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!ispName.trim()) {
      setFormError('Informe o nome da ISP / cliente desta operação.');
      return;
    }
    setFormError(null);
    onCreateOperation({
      ispName: ispName.trim(),
      acsHost: acsHost.trim(),
      tr069Url: tr069Url.trim(),
      sheetUrl: sheetUrl.trim(),
    });
    setIspName('');
    setAcsHost('');
    setTr069Url('');
    setSheetUrl('');
    setCreating(false);
  };

  return (
    <div className="space-y-6">
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <h2 className="text-lg font-bold text-slate-900 dark:text-white">
            Operações (multi-ISP isoladas)
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400">
            Cada operação guarda sua própria ISP/cliente, base de CPEs, bloqueios e relatórios de forma isolada. Trocar de operação nunca mistura dados entre clientes.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating(true)}
          className="inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors shrink-0 cursor-pointer"
        >
          <FolderPlus className="h-4 w-4" />
          <span>Nova operação</span>
        </button>
      </section>

      {/* New Operation Inline Form */}
      {creating && (
        <form
          onSubmit={handleSubmit}
          className="bg-white dark:bg-slate-900 border-2 border-emerald-200 dark:border-emerald-800 rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">
              Criar nova operação executável
            </h3>
            <button
              type="button"
              onClick={() => setCreating(false)}
              aria-label="Fechar formulário"
              className="p-1.5 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-lg cursor-pointer"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {formError && (
            <p className="text-xs text-red-600 dark:text-red-400 font-medium">{formError}</p>
          )}

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
            <div className="space-y-1">
              <label htmlFor="op-isp-name" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Nome da ISP / cliente *
              </label>
              <input
                id="op-isp-name"
                type="text"
                value={ispName}
                onChange={(e) => setIspName(e.target.value)}
                placeholder="Ex.: Cliente Fibra Norte"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="op-acs-host" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Endereço do ACS (opcional)
              </label>
              <input
                id="op-acs-host"
                type="text"
                value={acsHost}
                onChange={(e) => setAcsHost(e.target.value)}
                placeholder="Ex.: acs.provedor.com.br"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="op-tr069-url" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                URL TR-069 de destino (opcional)
              </label>
              <input
                id="op-tr069-url"
                type="text"
                value={tr069Url}
                onChange={(e) => setTr069Url(e.target.value)}
                placeholder="Ex.: http://acs.provedor.com.br:57547"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            <div className="space-y-1">
              <label htmlFor="op-sheet-url" className="block text-xs font-semibold text-slate-700 dark:text-slate-300">
                Planilha de clientes (opcional)
              </label>
              <input
                id="op-sheet-url"
                type="text"
                value={sheetUrl}
                onChange={(e) => setSheetUrl(e.target.value)}
                placeholder="Link CSV ou importe na aba Clientes"
                className="w-full px-3.5 py-2.5 text-sm bg-slate-50 dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>
          </div>

          <p className="text-xs text-slate-500 dark:text-slate-400">
            Nenhuma senha é armazenada aqui. Credenciais ficam exclusivamente no ambiente local seguro (`.env` / sessão SGP).
          </p>

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-4 py-2 text-xs font-semibold text-slate-700 dark:text-slate-300 bg-slate-100 dark:bg-slate-800 rounded-xl cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl cursor-pointer"
            >
              Criar operação isolada
            </button>
          </div>
        </form>
      )}

      {/* Operations Cards Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {operations.map((op) => {
          const isSelected = op.id === activeOperationId;
          const isRunning = op.id === runningOperationId;
          const pill = statusPill(op, isRunning);
          const pct =
            op.summary.totalBase > 0
              ? Math.min(100, Math.round((op.summary.confirmed / op.summary.totalBase) * 100))
              : 0;

          return (
            <div
              key={op.id}
              className={`bg-white dark:bg-slate-900 rounded-2xl p-5 border-2 transition-colors space-y-4 ${
                isSelected
                  ? 'border-emerald-500 dark:border-emerald-500 shadow-sm'
                  : 'border-slate-200 dark:border-slate-800 hover:border-slate-300 dark:hover:border-slate-700'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0 space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-sm font-bold text-slate-900 dark:text-white break-words">
                      {formatExecutableOperationLabel(op.ispName)}
                    </span>
                    {op.source === 'live-local' && (
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 text-[10px] font-semibold rounded-full bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800">
                        <Radio className="h-3 w-3" />
                        Motor local ativo
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500 dark:text-slate-400 truncate">
                    {op.acsHost || 'ACS a definir na execução'}
                  </p>
                </div>

                <span
                  className={`inline-flex items-center px-2.5 py-1 text-xs font-semibold rounded-full border shrink-0 ${pill.className}`}
                >
                  {pill.label}
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2 text-center bg-slate-50 dark:bg-slate-950 rounded-xl p-3 border border-slate-100 dark:border-slate-800 tabular-nums">
                <div>
                  <p className="text-[11px] text-slate-500">Confirmados</p>
                  <p className="text-lg font-extrabold text-emerald-700 dark:text-emerald-400">
                    {op.summary.confirmed}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Base</p>
                  <p className="text-lg font-extrabold text-slate-900 dark:text-white">
                    {op.summary.totalBase}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] text-slate-500">Avanço</p>
                  <p className="text-lg font-extrabold text-slate-900 dark:text-white">
                    {pct}%
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap items-center gap-2">
                  {!isSelected ? (
                    <button
                      type="button"
                      onClick={() => onSelectOperation(op.id)}
                      className="px-3.5 py-2 text-xs font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl cursor-pointer"
                    >
                      Selecionar contexto
                    </button>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700 dark:text-emerald-400 px-2">
                      <CheckCircle2 className="h-4 w-4" />
                      Selecionada
                    </span>
                  )}

                  <button
                    type="button"
                    onClick={() => onStartOperation(op.id)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5" />
                    <span>Executar</span>
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onExportOperationReport(op)}
                    title={`Exportar relatório de ${op.ispName}`}
                    className="inline-flex items-center gap-1 px-3 py-2 text-xs font-medium text-slate-600 dark:text-slate-300 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 hover:bg-slate-100 rounded-xl cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    <span>Relatório</span>
                  </button>

                  {op.source !== 'live-local' && operations.length > 1 && (
                    <button
                      type="button"
                      onClick={() => onDeleteOperation(op.id)}
                      aria-label={`Remover operação ${op.ispName}`}
                      className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 rounded-xl cursor-pointer"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  )}
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

