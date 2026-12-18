import { useState, type ChangeEvent } from 'react';
import { FileSpreadsheet, Upload, X } from 'lucide-react';
import { SAMPLE_IMPORT_CSV } from '../data/seedData';
import { parseClientSheetCsv } from '../utils/flashmacroLogic';

interface SyncCsvModalProps {
  open: boolean;
  googleSheetUrl: string;
  onClose: () => void;
  onImportCsv: (csvText: string) => void;
}

export function SyncCsvModal({
  open,
  googleSheetUrl,
  onClose,
  onImportCsv,
}: SyncCsvModalProps) {
  const [csvText, setCsvText] = useState('');
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const previewRows = csvText.trim() ? parseClientSheetCsv(csvText) : [];

  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      setCsvText(content);
      setError(null);
    };
    reader.readAsText(file, 'utf-8');
  };

  const handleSubmit = () => {
    if (!csvText.trim()) {
      setError('Cole o conteúdo CSV da planilha ou carregue um arquivo .csv.');
      return;
    }
    const parsed = parseClientSheetCsv(csvText);
    if (parsed.length === 0) {
      setError('Nenhuma linha válida de cliente foi encontrada no CSV informado.');
      return;
    }
    onImportCsv(csvText);
    setCsvText('');
    setError(null);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#141716]/60 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sync-modal-title"
    >
      <div className="fixed inset-0" onClick={onClose} aria-hidden="true" />
      <div className="relative z-10 w-full max-w-2xl bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg overflow-hidden shadow-2xl">
        <div className="px-6 py-4 border-b border-[#E8E2D5] dark:border-[#262C29] flex items-center justify-between gap-4">
          <div>
            <h2 id="sync-modal-title" className="text-base font-bold text-[#141716] dark:text-[#F5F2EB]">
              Importar planilha de clientes
            </h2>
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5">
              Evita nomes duplicados, prioriza contratos ativos e preserva quem já está concluído.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de importação"
            className="p-2 text-[#6B665D] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F2EFE9] hover:bg-[#ECE7DC] dark:hover:bg-[#232926] rounded-md transition-colors cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="p-6 space-y-4">
          <div className="text-xs text-[#57534E] dark:text-[#C9CFCB] bg-[#F5F2EB] dark:bg-[#141716] border border-[#DDD6C7] dark:border-[#2C3330] rounded-md p-3">
            <span className="font-medium text-[#141716] dark:text-[#F2EFE9]">Link da planilha configurado: </span>
            <span className="font-mono break-all">{googleSheetUrl || 'Ainda não definido'}</span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors cursor-pointer">
              <Upload className="h-3.5 w-3.5 text-[#57534E] dark:text-[#9CA39E]" aria-hidden="true" />
              <span>Escolher arquivo .csv</span>
              <input
                type="file"
                accept=".csv,text/csv"
                onChange={handleFileChange}
                className="sr-only"
              />
            </label>

            <button
              type="button"
              onClick={() => {
                setCsvText(SAMPLE_IMPORT_CSV);
                setError(null);
              }}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline cursor-pointer"
            >
              <FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Usar lista de exemplo (5 clientes)</span>
            </button>
          </div>

          <div>
            <label
              htmlFor="csv-paste-input"
              className="block text-xs font-medium text-[#57534E] dark:text-[#A3ABA5] mb-1.5"
            >
              Dados da planilha (Nome, Situação do contrato, Marcação, Anotação)
            </label>
            <textarea
              id="csv-paste-input"
              rows={7}
              value={csvText}
              onChange={(e) => {
                setCsvText(e.target.value);
                setError(null);
              }}
              placeholder="Nome/Razão Social,Status Contrato,Marcação Planilha,Observação&#10;SILVANA CORREIA DE JESUS,Ativo,,Intelbras W5-1200G"
              className="w-full p-3 font-mono text-xs bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] rounded-md text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
            />
          </div>

          {error && (
            <p className="text-xs font-medium text-[#B91C1C] dark:text-rose-400" role="alert">
              {error}
            </p>
          )}

          {previewRows.length > 0 && (
            <p className="text-xs text-[#57534E] dark:text-[#9CA39E] tabular-nums">
              Pré-análise: <span className="font-semibold text-[#141716] dark:text-[#F2EFE9]">{previewRows.length}</span>{' '}
              cliente(s) pronto(s) para entrar na lista.
            </p>
          )}
        </div>

        <div className="px-6 py-3.5 bg-[#ECE7DC]/60 dark:bg-[#141716] border-t border-[#E8E2D5] dark:border-[#262C29] flex items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="button"
            onClick={handleSubmit}
            className="px-4 py-2 text-xs font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-md transition-colors cursor-pointer"
          >
            Adicionar à lista
          </button>
        </div>
      </div>
    </div>
  );
}
