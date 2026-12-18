import { useMemo, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Clock,
  ExternalLink,
  RotateCcw,
  Search,
} from 'lucide-react';
import rawCatalog from '../data/anlixCatalog.json';
import type { ActiveTab, AnlixCatalog, FlatCatalogModel } from '../types/flashmacro';
import {
  flattenAnlixCatalog,
  isApprovedProductionModel,
} from '../utils/flashmacroLogic';

interface InstructionsViewProps {
  onNavigate: (tab: ActiveTab) => void;
}

const catalogData = rawCatalog as AnlixCatalog;
const ALL_MODELS: FlatCatalogModel[] = flattenAnlixCatalog(catalogData);
const ALL_BRANDS: string[] = Object.keys(catalogData.brands).sort((a, b) =>
  a.localeCompare(b),
);

const SETUP_STEPS = [
  {
    number: '01',
    title: 'Solicite os dados essenciais ao ISP (provedor)',
    description:
      'Antes de configurar, peça ao responsável do ISP (provedor): link e usuário do SGP, link do Flashman, endereço de conexão dos roteadores (porta 7547), acesso ao servidor interno e o link da planilha de clientes.',
  },
  {
    number: '02',
    title: 'Preencha os campos na aba Configurar',
    description:
      'Cada campo traz dicas de preenchimento e um botão de ajuda (?) explicando exatamente o que pedir ao ISP (provedor). Depois de salvar, baixe o arquivo de configuração e adicione as senhas apenas no computador local.',
  },
  {
    number: '03',
    title: 'Faça uma validação com o Modo Teste',
    description:
      'Na aba Início, ative o Modo Teste e processe um único cliente primeiro. O sistema acessa o roteador e verifica tudo sem salvar mudanças reais.',
  },
  {
    number: '04',
    title: 'Execute a fila e confirme no Flashman',
    description:
      'Com o teste aprovado, desative o Modo Teste, processe os clientes pendentes e clique em Confirmar no Flashman para atualizar automaticamente quem já subiu online.',
  },
];

export function InstructionsView({ onNavigate }: InstructionsViewProps) {
  const [brandFilter, setBrandFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | 'approved' | 'planned'>('all');
  const [query, setQuery] = useState('');

  const approvedManual = useMemo(
    () =>
      ALL_MODELS.find((m) => isApprovedProductionModel(m.brand, m.model)) ?? null,
    [],
  );

  const filteredModels = useMemo(() => {
    const q = query.trim().toLowerCase();
    return ALL_MODELS.filter((m) => {
      const approved = isApprovedProductionModel(m.brand, m.model);
      if (statusFilter === 'approved' && !approved) return false;
      if (statusFilter === 'planned' && approved) return false;
      if (brandFilter !== 'all' && m.brand !== brandFilter) return false;
      if (!q) return true;
      return (
        m.brand.toLowerCase().includes(q) ||
        m.model.toLowerCase().includes(q) ||
        m.firmware.toLowerCase().includes(q)
      );
    }).sort((a, b) => {
      const aOk = isApprovedProductionModel(a.brand, a.model) ? 0 : 1;
      const bOk = isApprovedProductionModel(b.brand, b.model) ? 0 : 1;
      if (aOk !== bOk) return aOk - bOk;
      return `${a.brand} ${a.model}`.localeCompare(`${b.brand} ${b.model}`);
    });
  }, [brandFilter, statusFilter, query]);

  return (
    <div className="space-y-8">
      {/* Approved Model Spotlight */}
      <section className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg p-6 space-y-5">
        <div className="flex flex-col lg:flex-row lg:items-start lg:justify-between gap-4 pb-5 border-b border-[#E8E2D5] dark:border-[#262C29]">
          <div className="space-y-1.5 max-w-2xl">
            <p className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D] dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              <span>Modelo aprovado e funcional no código atual</span>
            </p>
            <h2 className="text-xl font-bold text-[#141716] dark:text-[#F5F2EB]">
              Intelbras W5-1200G / W5-1200GS
            </h2>
            <p className="text-sm text-[#57534E] dark:text-[#9CA39E] leading-relaxed">
              No momento, este é o único modelo homologado e validado de ponta a ponta na automação. Novos modelos de roteadores serão aprovados gradualmente conforme a evolução do código.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            {approvedManual?.manual_url && (
              <a
                href={approvedManual.manual_url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-md transition-colors whitespace-nowrap"
              >
                <span>Abrir manual oficial</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </a>
            )}
            <button
              type="button"
              onClick={() => onNavigate('config')}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>Ir para Configurar</span>
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <dl className="grid grid-cols-1 sm:grid-cols-3 gap-5 text-sm">
          <div>
            <dt className="text-xs font-medium text-[#6B665D] dark:text-[#8C948F]">
              O que a automação realiza
            </dt>
            <dd className="mt-1 text-[#141716] dark:text-[#E7E3DA] text-xs leading-relaxed">
              Faz login no roteador, preenche o endereço do Flashman, ativa o acesso remoto e salva a configuração automaticamente.
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[#6B665D] dark:text-[#8C948F]">
              Requisitos mínimos no cliente
            </dt>
            <dd className="mt-1 text-[#141716] dark:text-[#E7E3DA] text-xs leading-relaxed">
              Cliente online, senha do roteador cadastrada no SGP e porta de acesso remoto aberta (padrão <span className="font-mono">1717</span> ou <span className="font-mono">80</span>).
            </dd>
          </div>
          <div>
            <dt className="text-xs font-medium text-[#6B665D] dark:text-[#8C948F]">
              Modelos sem suporte (ignorados)
            </dt>
            <dd className="mt-1 text-xs leading-relaxed text-[#141716] dark:text-[#E7E3DA]">
              <span className="font-mono font-medium text-[#B91C1C] dark:text-rose-400">
                {catalogData.unsupported_known_models.join(', ')}
              </span>{' '}
              não possuem gerenciamento remoto compatível e são pulados automaticamente.
            </dd>
          </div>
        </dl>
      </section>

      {/* Step-by-Step Setup Guide */}
      <section className="space-y-4">
        <div>
          <h2 className="text-base font-bold text-[#141716] dark:text-[#F5F2EB]">
            Passo a passo para configurar
          </h2>
          <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5">
            Siga esta ordem simples para colocar a ferramenta em operação sem erros.
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {SETUP_STEPS.map((step) => (
            <article
              key={step.number}
              className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg p-5 space-y-2"
            >
              <p className="text-xs font-semibold tracking-wide text-[#1B4332] dark:text-[#52B788]">
                Passo {step.number}
              </p>
              <h3 className="text-[15px] font-semibold text-[#141716] dark:text-[#F5F2EB]">
                {step.title}
              </h3>
              <p className="text-[13px] text-[#57534E] dark:text-[#9CA39E] leading-relaxed">
                {step.description}
              </p>
            </article>
          ))}
        </div>
      </section>

      {/* Reference Manuals Directory */}
      <section className="space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-[#141716] dark:text-[#F5F2EB]">
              Manuais de referência por equipamento
            </h2>
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5 tabular-nums">
              {ALL_MODELS.length} manuais da base Anlix disponíveis para consulta e evolução de novos modelos.
            </p>
          </div>

          <a
            href={catalogData.source}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline whitespace-nowrap"
          >
            <span>Ver biblioteca completa na Anlix</span>
            <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
          </a>
        </div>

        <div className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg p-4 flex flex-col md:flex-row md:items-center gap-3">
          <div className="relative flex-1">
            <label htmlFor="manual-search" className="sr-only">
              Buscar manual por marca ou modelo
            </label>
            <Search
              className="h-4 w-4 text-[#8C867C] dark:text-[#7A847E] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              aria-hidden="true"
            />
            <input
              id="manual-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Digite a marca ou modelo do roteador (ex: W5-1200, TP-Link, ZTE)..."
              className="w-full pl-9 pr-3 py-2 text-sm bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] rounded-md text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="manual-status-select" className="sr-only">
              Filtrar por situação de aprovação
            </label>
            <select
              id="manual-status-select"
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | 'approved' | 'planned')
              }
              className="px-3 py-2 text-sm bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] rounded-md text-[#141716] dark:text-[#F2EFE9] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
            >
              <option value="all">Todas as situações</option>
              <option value="approved">Aprovado e funcional</option>
              <option value="planned">Em evolução (consulta)</option>
            </select>

            <label htmlFor="manual-brand-select" className="sr-only">
              Filtrar por marca
            </label>
            <select
              id="manual-brand-select"
              value={brandFilter}
              onChange={(e) => setBrandFilter(e.target.value)}
              className="px-3 py-2 text-sm bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] rounded-md text-[#141716] dark:text-[#F2EFE9] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
            >
              <option value="all">Todas as marcas ({ALL_BRANDS.length})</option>
              {ALL_BRANDS.map((brand) => (
                <option key={brand} value={brand}>
                  {brand} ({catalogData.brands[brand].length})
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-[#E8E2D5] dark:border-[#262C29] bg-[#ECE7DC]/70 dark:bg-[#141716] flex items-center justify-between text-xs text-[#57534E] dark:text-[#9CA39E] tabular-nums">
            <span>
              Mostrando <strong className="text-[#141716] dark:text-[#F2EFE9]">{filteredModels.length}</strong>{' '}
              de {ALL_MODELS.length} equipamentos
            </span>
            {(query || brandFilter !== 'all' || statusFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setBrandFilter('all');
                  setStatusFilter('all');
                }}
                className="inline-flex items-center gap-1 font-medium text-[#1B4332] dark:text-[#52B788] hover:underline cursor-pointer"
              >
                <RotateCcw className="h-3 w-3" aria-hidden="true" />
                <span>Limpar filtros</span>
              </button>
            )}
          </div>

          {filteredModels.length === 0 ? (
            <div className="p-10 text-center">
              <p className="text-sm font-semibold text-[#141716] dark:text-[#F5F2EB]">
                Nenhum manual encontrado para esta busca
              </p>
              <p className="mt-1 text-xs text-[#6B665D] dark:text-[#8C948F]">
                Tente pesquisar apenas pelo nome da marca ou limpe os filtros acima.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
              <table className="w-full text-left border-collapse">
                <thead className="sticky top-0 bg-[#ECE7DC] dark:bg-[#141716] border-b border-[#DDD6C7] dark:border-[#2C3330] z-10">
                  <tr className="text-xs font-medium text-[#57534E] dark:text-[#9CA39E]">
                    <th className="py-2.5 px-4">Marca</th>
                    <th className="py-2.5 px-4">Modelo</th>
                    <th className="py-2.5 px-4">Situação no sistema</th>
                    <th className="py-2.5 px-4 text-right">Manual</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#E8E2D5] dark:divide-[#262C29] text-[13px]">
                  {filteredModels.map((item, idx) => {
                    const approved = isApprovedProductionModel(item.brand, item.model);
                    return (
                      <tr
                        key={`${item.brand}-${item.model}-${idx}`}
                        className="hover:bg-[#F5F2EB]/70 dark:hover:bg-[#232926]/60 transition-colors"
                      >
                        <td className="py-2.5 px-4 font-medium text-[#141716] dark:text-[#F2EFE9] whitespace-nowrap">
                          {item.brand}
                        </td>
                        <td className="py-2.5 px-4 font-mono text-xs text-[#57534E] dark:text-[#C9CFCB] whitespace-nowrap">
                          {item.model}
                        </td>
                        <td className="py-2.5 px-4 text-xs whitespace-nowrap">
                          {approved ? (
                            <span className="inline-flex items-center gap-1.5 font-medium text-[#15803D] dark:text-emerald-400">
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Aprovado e funcional</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1.5 text-[#6B665D] dark:text-[#8C948F]">
                              <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                              <span>Em evolução (manual de apoio)</span>
                            </span>
                          )}
                        </td>
                        <td className="py-2.5 px-4 text-right whitespace-nowrap">
                          {item.manual_url ? (
                            <a
                              href={item.manual_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline"
                            >
                              <span>Abrir manual</span>
                              <ExternalLink className="h-3 w-3" aria-hidden="true" />
                            </a>
                          ) : (
                            <span className="text-xs text-[#8C867C] dark:text-[#5E6862]">—</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
