import { useEffect, useState, type FormEvent } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Copy,
  Download,
  RotateCcw,
  Save,
  Terminal,
} from 'lucide-react';
import type { AgentConfigState } from '../types/flashmacro';
import {
  buildCliCommand,
  generateClientRequestChecklist,
  generateEnvFile,
  validateActiveHours,
} from '../utils/flashmacroLogic';
import { FieldHelp } from './FieldHelp';

interface ConfigViewProps {
  config: AgentConfigState;
  onSaveConfig: (next: AgentConfigState) => void;
  onResetDemoData: () => void;
}

type CliAction =
  | 'sync'
  | 'start'
  | 'run'
  | 'verify-acs'
  | 'status'
  | 'sgp-login'
  | 'export'
  | 'stop';

type ConfigSectionKey = 'server' | 'sgp' | 'flashman' | 'schedule';

const INPUT_BASE =
  'w-full px-3.5 py-2.5 text-sm bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] rounded-md text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788] focus:border-[#1B4332] dark:focus:border-[#52B788] transition-colors';

const CRUCIAL_ITEMS = [
  {
    title: 'Servidor de acesso interno do ISP (provedor)',
    detail: 'IP ou domínio, porta e usuário para alcançar os roteadores.',
  },
  {
    title: 'Sistema SGP',
    detail: 'Link de acesso e login com permissão de consulta.',
  },
  {
    title: 'Planilha de clientes',
    detail: 'Link do Google Sheets compartilhado com nome e situação do contrato.',
  },
  {
    title: 'Painel Flashman e porta 7547',
    detail: 'Link do painel, endereço de conexão dos roteadores e usuário.',
  },
  {
    title: 'Portas e horário de operação',
    detail: 'Portas de acesso remoto (ex: 1717, 80) e janela permitida.',
  },
];

export function ConfigView({
  config,
  onSaveConfig,
  onResetDemoData,
}: ConfigViewProps) {
  const [draft, setDraft] = useState<AgentConfigState>(config);
  const [hoursError, setHoursError] = useState<string | null>(null);
  const [portsError, setPortsError] = useState<string | null>(null);
  const [savedFeedback, setSavedFeedback] = useState(false);

  const [openSections, setOpenSections] = useState<Record<ConfigSectionKey, boolean>>({
    server: true,
    sgp: true,
    flashman: true,
    schedule: true,
  });

  const [showAdvanced, setShowAdvanced] = useState(false);
  const [cliAction, setCliAction] = useState<CliAction>('run');
  const [cliDryRun, setCliDryRun] = useState<boolean>(config.dryRun);
  const [cliLimit, setCliLimit] = useState<string>('1');
  const [copiedTarget, setCopiedTarget] = useState<'checklist' | 'cli' | 'env' | null>(null);

  useEffect(() => {
    setDraft(config);
  }, [config]);

  const toggleSection = (key: ConfigSectionKey) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const hErr = validateActiveHours(draft.activeHours);
    setHoursError(hErr);

    const portsValid = draft.cpePorts
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .every((p) => /^\d+$/.test(p) && Number(p) > 0 && Number(p) <= 65535);
    const pErr = portsValid
      ? null
      : 'Digite números de porta válidos separados por vírgula (ex: 1717, 80).';
    setPortsError(pErr);

    if (hErr || pErr) {
      setOpenSections((prev) => ({ ...prev, schedule: true }));
      return;
    }

    onSaveConfig(draft);
    setSavedFeedback(true);
    setTimeout(() => setSavedFeedback(false), 2200);
  };

  const envContent = generateEnvFile(draft);
  const checklistText = generateClientRequestChecklist();
  const cliCommand = buildCliCommand({
    action: cliAction,
    dryRun: cliDryRun,
    limit: cliAction === 'run' && cliLimit ? Number(cliLimit) : null,
  });

  const copyText = async (text: string, target: 'checklist' | 'cli' | 'env') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedTarget(target);
      setTimeout(() => setCopiedTarget(null), 2000);
    } catch {
      setCopiedTarget(null);
    }
  };

  const downloadEnv = () => {
    const blob = new Blob([envContent], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'flashmacrojr.env';
    link.click();
    URL.revokeObjectURL(url);
  };

  const serverReady = Boolean(draft.sshHost.trim() && draft.sshUser.trim());
  const sgpReady = Boolean(
    draft.sgpUrl.trim() && draft.sgpUser.trim() && draft.googleSheetUrl.trim(),
  );
  const flashmanReady = Boolean(draft.acsUrl.trim() && draft.acsTr069Url.trim());

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Main Guided Form with Collapsible Sections */}
        <form
          onSubmit={handleSubmit}
          noValidate
          className="xl:col-span-8 bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg divide-y divide-[#E8E2D5] dark:divide-[#262C29]"
        >
          <div className="px-6 py-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <h2 className="text-lg font-bold text-[#141716] dark:text-[#F5F2EB]">
                Dados essenciais do ISP (provedor)
              </h2>
              <p className="text-[13px] text-[#57534E] dark:text-[#9CA39E] mt-1">
                Preencha os campos usando as dicas internas. Clique no ícone{' '}
                <span className="font-semibold text-[#1B4332] dark:text-[#52B788]">?</span> para ver o que solicitar ao ISP (provedor).
              </p>
            </div>
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 text-[13px] font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Save className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{savedFeedback ? 'Alterações salvas' : 'Salvar dados'}</span>
            </button>
          </div>

          {/* Step 1: Provider Server */}
          <section className="p-6">
            <button
              type="button"
              onClick={() => toggleSection('server')}
              aria-expanded={openSections.server}
              className="w-full flex items-start justify-between gap-3 text-left cursor-pointer"
            >
              <div>
                <h3 className="text-[15px] font-semibold text-[#141716] dark:text-[#F5F2EB]">
                  1. Acesso ao servidor do ISP (provedor)
                </h3>
                <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-1">
                  Usado para abrir a conexão segura até a rede onde ficam os roteadores dos clientes.
                </p>
              </div>
              <span className="inline-flex items-center gap-2 shrink-0 mt-0.5">
                {!openSections.server && (
                  <span
                    className={`text-[11px] font-medium ${
                      serverReady
                        ? 'text-[#15803D] dark:text-emerald-400'
                        : 'text-[#B45309] dark:text-amber-400'
                    }`}
                  >
                    {serverReady ? 'Preenchido' : 'Pendente'}
                  </span>
                )}
                {openSections.server ? (
                  <ChevronUp className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
                )}
              </span>
            </button>

            {openSections.server && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-6 gap-4">
                <div className="sm:col-span-3">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-ssh-host"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Endereço do servidor <span className="font-normal text-[#B45309] dark:text-amber-400">· Essencial</span>
                    </label>
                    <FieldHelp
                      fieldLabel="Endereço do servidor"
                      crucial
                      whatToAsk="Peça ao responsável de TI ou infraestrutura do ISP (provedor) o IP ou domínio do servidor que tem acesso interno aos roteadores dos clientes."
                      example="acesso.isp-provedor.net.br"
                    />
                  </div>
                  <input
                    id="cfg-ssh-host"
                    type="text"
                    value={draft.sshHost}
                    onChange={(e) => setDraft({ ...draft, sshHost: e.target.value })}
                    placeholder="Ex: acesso.isp-provedor.net.br ou 177.10.20.30"
                    className={INPUT_BASE}
                  />
                </div>

                <div className="sm:col-span-1">
                  <div className="flex items-center justify-between gap-1 mb-1.5">
                    <label
                      htmlFor="cfg-ssh-port"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Porta
                    </label>
                    <FieldHelp
                      fieldLabel="Porta do servidor"
                      whatToAsk="Pergunte ao TI do ISP (provedor) qual porta de acesso remoto está liberada no servidor (o padrão costuma ser 22 ou 2222)."
                      example="2222"
                    />
                  </div>
                  <input
                    id="cfg-ssh-port"
                    type="number"
                    value={draft.sshPort}
                    onChange={(e) =>
                      setDraft({ ...draft, sshPort: Number(e.target.value) || 22 })
                    }
                    placeholder="22"
                    className={`${INPUT_BASE} font-mono tabular-nums`}
                  />
                </div>

                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-ssh-user"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Usuário do servidor <span className="font-normal text-[#B45309] dark:text-amber-400">· Essencial</span>
                    </label>
                    <FieldHelp
                      fieldLabel="Usuário do servidor"
                      crucial
                      whatToAsk="Solicite ao ISP (provedor) um login exclusivo para a automação conectar no servidor. A senha será colocada apenas no arquivo local."
                      example="automacao-isp"
                    />
                  </div>
                  <input
                    id="cfg-ssh-user"
                    type="text"
                    value={draft.sshUser}
                    onChange={(e) => setDraft({ ...draft, sshUser: e.target.value })}
                    placeholder="Ex: automacao-isp"
                    className={INPUT_BASE}
                  />
                </div>
              </div>
            )}
          </section>

          {/* Step 2: SGP & Spreadsheet */}
          <section className="p-6">
            <button
              type="button"
              onClick={() => toggleSection('sgp')}
              aria-expanded={openSections.sgp}
              className="w-full flex items-start justify-between gap-3 text-left cursor-pointer"
            >
              <div>
                <h3 className="text-[15px] font-semibold text-[#141716] dark:text-[#F5F2EB]">
                  2. Sistema de gestão (SGP) e planilha de clientes
                </h3>
                <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-1">
                  De onde o sistema lê a lista de clientes, descobre o endereço do roteador e consulta a senha cadastrada.
                </p>
              </div>
              <span className="inline-flex items-center gap-2 shrink-0 mt-0.5">
                {!openSections.sgp && (
                  <span
                    className={`text-[11px] font-medium ${
                      sgpReady
                        ? 'text-[#15803D] dark:text-emerald-400'
                        : 'text-[#B45309] dark:text-amber-400'
                    }`}
                  >
                    {sgpReady ? 'Preenchido' : 'Pendente'}
                  </span>
                )}
                {openSections.sgp ? (
                  <ChevronUp className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
                )}
              </span>
            </button>

            {openSections.sgp && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-sgp-url"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Link do SGP <span className="font-normal text-[#B45309] dark:text-amber-400">· Essencial</span>
                    </label>
                    <FieldHelp
                      fieldLabel="Link do SGP"
                      crucial
                      whatToAsk="Peça ao ISP (provedor) o endereço completo que a equipe usa no navegador para abrir o painel do SGP."
                      example="https://sgp.isp-provedor.net.br"
                    />
                  </div>
                  <input
                    id="cfg-sgp-url"
                    type="url"
                    value={draft.sgpUrl}
                    onChange={(e) => setDraft({ ...draft, sgpUrl: e.target.value })}
                    placeholder="Ex: https://sgp.isp-provedor.net.br"
                    className={INPUT_BASE}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-sgp-user"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Usuário do SGP <span className="font-normal text-[#B45309] dark:text-amber-400">· Essencial</span>
                    </label>
                    <FieldHelp
                      fieldLabel="Usuário do SGP"
                      crucial
                      whatToAsk="Solicite ao ISP (provedor) um usuário de operador no SGP que possa pesquisar clientes, ver conexões ativas e ler as observações do contrato."
                      example="automacao.suporte"
                    />
                  </div>
                  <input
                    id="cfg-sgp-user"
                    type="text"
                    value={draft.sgpUser}
                    onChange={(e) => setDraft({ ...draft, sgpUser: e.target.value })}
                    placeholder="Ex: automacao.suporte"
                    className={INPUT_BASE}
                  />
                </div>

                <div className="sm:col-span-2">
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-sheet-url"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Link da planilha de clientes (Google Sheets) <span className="font-normal text-[#B45309] dark:text-amber-400">· Essencial</span>
                    </label>
                    <FieldHelp
                      fieldLabel="Link da planilha de clientes"
                      crucial
                      whatToAsk="Peça ao ISP (provedor) o link da planilha no Google Sheets contendo as colunas: Nome do cliente, Status do contrato, Marcação e Observação. Confirme se está liberada para leitura."
                      example="https://docs.google.com/spreadsheets/d/.../export?format=csv"
                    />
                  </div>
                  <input
                    id="cfg-sheet-url"
                    type="url"
                    value={draft.googleSheetUrl}
                    onChange={(e) => setDraft({ ...draft, googleSheetUrl: e.target.value })}
                    placeholder="Cole aqui o link de compartilhamento ou exportação CSV do Google Sheets"
                    className={INPUT_BASE}
                  />
                </div>
              </div>
            )}
          </section>

          {/* Step 3: Flashman Panel */}
          <section className="p-6">
            <button
              type="button"
              onClick={() => toggleSection('flashman')}
              aria-expanded={openSections.flashman}
              className="w-full flex items-start justify-between gap-3 text-left cursor-pointer"
            >
              <div>
                <h3 className="text-[15px] font-semibold text-[#141716] dark:text-[#F5F2EB]">
                  3. Dados do painel Flashman
                </h3>
                <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-1">
                  Informações gravadas dentro de cada roteador para que ele apareça gerenciável no Flashman.
                </p>
              </div>
              <span className="inline-flex items-center gap-2 shrink-0 mt-0.5">
                {!openSections.flashman && (
                  <span
                    className={`text-[11px] font-medium ${
                      flashmanReady
                        ? 'text-[#15803D] dark:text-emerald-400'
                        : 'text-[#B45309] dark:text-amber-400'
                    }`}
                  >
                    {flashmanReady ? 'Preenchido' : 'Pendente'}
                  </span>
                )}
                {openSections.flashman ? (
                  <ChevronUp className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
                )}
              </span>
            </button>

            {openSections.flashman && (
              <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-acs-url"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Link do painel Flashman <span className="font-normal text-[#B45309] dark:text-amber-400">· Essencial</span>
                    </label>
                    <FieldHelp
                      fieldLabel="Link do painel Flashman"
                      crucial
                      whatToAsk="Peça ao ISP (provedor) o endereço que o suporte abre no navegador para visualizar os roteadores cadastrados no Flashman."
                      example="https://flashman.isp-provedor.net.br"
                    />
                  </div>
                  <input
                    id="cfg-acs-url"
                    type="url"
                    value={draft.acsUrl}
                    onChange={(e) => setDraft({ ...draft, acsUrl: e.target.value })}
                    placeholder="Ex: https://flashman.isp-provedor.net.br"
                    className={INPUT_BASE}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-tr069-url"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Endereço de conexão dos roteadores <span className="font-normal text-[#B45309] dark:text-amber-400">· Essencial</span>
                    </label>
                    <FieldHelp
                      fieldLabel="Endereço de conexão dos roteadores"
                      crucial
                      whatToAsk="Dado crucial: peça ao ISP (provedor) ou ao suporte da Anlix a URL exata (normalmente terminando com :7547) que deve ser preenchida dentro do roteador para ele se conectar ao Flashman."
                      example="https://acs.isp-provedor.net.br:7547"
                    />
                  </div>
                  <input
                    id="cfg-tr069-url"
                    type="url"
                    value={draft.acsTr069Url}
                    onChange={(e) => setDraft({ ...draft, acsTr069Url: e.target.value })}
                    placeholder="Ex: https://acs.isp-provedor.net.br:7547"
                    className={INPUT_BASE}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-acs-user"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Usuário do painel Flashman
                    </label>
                    <FieldHelp
                      fieldLabel="Usuário do painel Flashman"
                      whatToAsk="Solicite ao ISP (provedor) um usuário de consulta no painel Flashman para o sistema conferir se o roteador já ficou online."
                      example="admin"
                    />
                  </div>
                  <input
                    id="cfg-acs-user"
                    type="text"
                    value={draft.acsUser}
                    onChange={(e) => setDraft({ ...draft, acsUser: e.target.value })}
                    placeholder="Ex: admin ou suporte"
                    className={INPUT_BASE}
                  />
                </div>

                <div>
                  <div className="flex items-center justify-between gap-2 mb-1.5">
                    <label
                      htmlFor="cfg-tr069-user"
                      className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                    >
                      Usuário gravado no roteador
                    </label>
                    <FieldHelp
                      fieldLabel="Usuário gravado no roteador"
                      whatToAsk="Peça ao administrador do Flashman no ISP (provedor) o usuário de autenticação usado pelos roteadores ao se conectarem ao servidor."
                      example="isp_acs"
                    />
                  </div>
                  <input
                    id="cfg-tr069-user"
                    type="text"
                    value={draft.tr069AcsUsername}
                    onChange={(e) => setDraft({ ...draft, tr069AcsUsername: e.target.value })}
                    placeholder="Ex: isp_acs"
                    className={INPUT_BASE}
                  />
                </div>
              </div>
            )}
          </section>

          {/* Step 4: Schedule & Safety */}
          <section className="p-6">
            <button
              type="button"
              onClick={() => toggleSection('schedule')}
              aria-expanded={openSections.schedule}
              className="w-full flex items-start justify-between gap-3 text-left cursor-pointer"
            >
              <div>
                <h3 className="text-[15px] font-semibold text-[#141716] dark:text-[#F5F2EB]">
                  4. Horário de funcionamento e portas dos roteadores
                </h3>
                <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-1">
                  Define quando a automação pode rodar e quais portas usar para abrir cada roteador.
                </p>
              </div>
              <span className="inline-flex items-center gap-2 shrink-0 mt-0.5">
                {!openSections.schedule && (
                  <span className="text-[11px] font-mono text-[#6B665D] dark:text-[#8C948F]">
                    {draft.activeHours || '24/7'}
                  </span>
                )}
                {openSections.schedule ? (
                  <ChevronUp className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F]" aria-hidden="true" />
                )}
              </span>
            </button>

            {openSections.schedule && (
              <div className="mt-4 space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="cfg-active-hours"
                        className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                      >
                        Horário permitido para rodar
                      </label>
                      <FieldHelp
                        fieldLabel="Horário permitido para rodar"
                        whatToAsk="Confirme com o ISP (provedor) se a automação pode funcionar o dia todo (digite 24/7) ou apenas em uma faixa específica, como horário comercial ou madrugada."
                        example="24/7 ou 08:00-22:00"
                      />
                    </div>
                    <input
                      id="cfg-active-hours"
                      type="text"
                      value={draft.activeHours}
                      onChange={(e) => {
                        setDraft({ ...draft, activeHours: e.target.value });
                        setHoursError(null);
                      }}
                      placeholder="Digite 24/7 ou um período como 08:00-22:00"
                      aria-invalid={hoursError ? 'true' : 'false'}
                      className={`${INPUT_BASE} ${
                        hoursError ? 'border-red-500 dark:border-rose-500' : ''
                      }`}
                    />
                    {hoursError && (
                      <p className="mt-1 text-xs text-[#B91C1C] dark:text-rose-400" role="alert">
                        {hoursError}
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="cfg-cpe-ports"
                        className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                      >
                        Portas dos roteadores
                      </label>
                      <FieldHelp
                        fieldLabel="Portas dos roteadores"
                        whatToAsk="Pergunte ao suporte técnico do ISP (provedor) em qual porta o acesso remoto dos roteadores dos clientes fica habilitado. Separe por vírgula se houver mais de uma."
                        example="1717, 80"
                      />
                    </div>
                    <input
                      id="cfg-cpe-ports"
                      type="text"
                      value={draft.cpePorts}
                      onChange={(e) => {
                        setDraft({ ...draft, cpePorts: e.target.value });
                        setPortsError(null);
                      }}
                      placeholder="Ex: 1717, 80"
                      aria-invalid={portsError ? 'true' : 'false'}
                      className={`${INPUT_BASE} ${
                        portsError ? 'border-red-500 dark:border-rose-500' : ''
                      }`}
                    />
                    {portsError && (
                      <p className="mt-1 text-xs text-[#B91C1C] dark:text-rose-400" role="alert">
                        {portsError}
                      </p>
                    )}
                    <p className="mt-1 text-[11px] text-[#6B665D] dark:text-[#8C948F]">
                      Testadas nesta ordem via túnel SSH (ex.: 1717 primeiro, depois 80 e 8080).
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="cfg-max-workers"
                        className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                      >
                        Workers simultâneos (velocidade segura)
                      </label>
                      <FieldHelp
                        fieldLabel="Workers simultâneos"
                        title="Quantos roteadores configurar ao mesmo tempo"
                        whatToAsk="Define quantos navegadores trabalham em paralelo através do túnel SSH. Recomendado: 4 workers (bom ritmo sem sobrecarregar o concentrador ou parecer varredura)."
                        example="4"
                      />
                    </div>
                    <select
                      id="cfg-max-workers"
                      value={draft.maxWorkers ?? 4}
                      onChange={(e) =>
                        setDraft({ ...draft, maxWorkers: Number(e.target.value) })
                      }
                      className={INPUT_BASE}
                    >
                      <option value={1}>1 worker (sequencial — mais conservador)</option>
                      <option value={2}>2 workers (moderado)</option>
                      <option value={4}>4 workers (recomendado — equilíbrio seguro)</option>
                      <option value={5}>5 workers (acelerado seguro)</option>
                      <option value={6}>6 workers (máximo — rede com boa margem)</option>
                    </select>
                    <p className="mt-1 text-[11px] text-[#6B665D] dark:text-[#8C948F]">
                      Aplicado na próxima inicialização do agente (não interrompe a execução atual).
                    </p>
                  </div>

                  <div>
                    <div className="flex items-center justify-between gap-2 mb-1.5">
                      <label
                        htmlFor="cfg-inform-interval"
                        className="text-[13px] font-medium text-[#141716] dark:text-[#E7E3DA]"
                      >
                        Intervalo de Inform TR-069 (segundos)
                      </label>
                      <FieldHelp
                        fieldLabel="Intervalo de Inform TR-069"
                        title="Frequência de comunicação do roteador com o ACS"
                        whatToAsk="Tempo em segundos que o roteador aguarda entre cada aviso periódico (Periodic Inform) enviado ao Flashman ACS. Padrão operacional Anlix: 120 segundos."
                        example="120"
                      />
                    </div>
                    <input
                      id="cfg-inform-interval"
                      type="number"
                      min={30}
                      max={86400}
                      value={draft.tr069InformInterval}
                      onChange={(e) =>
                        setDraft({
                          ...draft,
                          tr069InformInterval: Math.max(30, Number(e.target.value) || 120),
                        })
                      }
                      placeholder="120"
                      className={INPUT_BASE}
                    />
                    <p className="mt-1 text-[11px] text-[#6B665D] dark:text-[#8C948F]">
                      Valor padrão recomendado: 120s (garante subida rápida no Flashman).
                    </p>
                  </div>
                </div>

                <div className="pt-2 space-y-2.5">
                  <label className="flex items-start gap-2.5 text-xs text-[#57534E] dark:text-[#A3ABA5] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.dryRun}
                      onChange={(e) => setDraft({ ...draft, dryRun: e.target.checked })}
                      className="h-4 w-4 mt-0.5 rounded border-[#D4CEC2] dark:border-[#343C38] accent-[#1B4332]"
                    />
                    <span>
                      <strong className="font-medium text-[#141716] dark:text-[#F2EFE9]">Modo teste</strong> — acessa e confere o roteador sem salvar alterações reais.
                    </span>
                  </label>

                  <label className="flex items-start gap-2.5 text-xs text-[#57534E] dark:text-[#A3ABA5] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={draft.verifyImmediately}
                      onChange={(e) =>
                        setDraft({ ...draft, verifyImmediately: e.target.checked })
                      }
                      className="h-4 w-4 mt-0.5 rounded border-[#D4CEC2] dark:border-[#343C38] accent-[#1B4332]"
                    />
                    <span>
                      <strong className="font-medium text-[#141716] dark:text-[#F2EFE9]">Confirmar um por um</strong> — espera cada roteador aparecer no Flashman antes de ir para o próximo (processo mais lento).
                    </span>
                  </label>
                </div>
              </div>
            )}
          </section>

          {/* Footer Reset */}
          <div className="px-6 py-4 bg-[#ECE7DC]/60 dark:bg-[#141716] flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-[#6B665D] dark:text-[#8C948F]">
              Senhas nunca são salvas no navegador por segurança.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  setDraft({
                    ...draft,
                    sshHost: '',
                    sshUser: '',
                    sgpUrl: '',
                    sgpUser: '',
                    googleSheetUrl: '',
                    acsUrl: '',
                    acsTr069Url: '',
                    acsUser: '',
                    tr069AcsUsername: '',
                  })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors cursor-pointer"
              >
                <span>Limpar campos</span>
              </button>
              <button
                type="button"
                onClick={onResetDemoData}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors cursor-pointer"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Restaurar exemplo</span>
              </button>
            </div>
          </div>
        </form>

        {/* Right Column: ISP Checklist + Optional Technical Export */}
        <div className="xl:col-span-4 space-y-5">
          {/* What to Request from ISP */}
          <section className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg p-5 space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ClipboardList className="h-4 w-4 text-[#1B4332] dark:text-[#52B788] shrink-0 mt-0.5" aria-hidden="true" />
                <div>
                  <h3 className="text-sm font-semibold text-[#141716] dark:text-[#F5F2EB]">
                    O que pedir ao ISP (provedor)
                  </h3>
                  <p className="text-xs text-[#6B665D] dark:text-[#8C948F] mt-0.5">
                    Lista rápida dos dados cruciais para iniciar.
                  </p>
                </div>
              </div>
            </div>

            <ul className="space-y-3 pt-1">
              {CRUCIAL_ITEMS.map((item, idx) => (
                <li
                  key={item.title}
                  className="text-xs border-t border-[#E8E2D5] dark:border-[#262C29] pt-2.5 first:border-t-0 first:pt-0"
                >
                  <p className="font-medium text-[#141716] dark:text-[#F2EFE9]">
                    {idx + 1}. {item.title}
                  </p>
                  <p className="text-[#57534E] dark:text-[#9CA39E] mt-0.5 leading-relaxed">
                    {item.detail}
                  </p>
                </li>
              ))}
            </ul>

            <button
              type="button"
              onClick={() => copyText(checklistText, 'checklist')}
              className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#F5F2EB] dark:bg-[#232926] hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] border border-[#D4CEC2] dark:border-[#343C38] rounded-md transition-colors cursor-pointer"
            >
              {copiedTarget === 'checklist' ? (
                <>
                  <Check className="h-3.5 w-3.5 text-[#15803D] dark:text-emerald-400" aria-hidden="true" />
                  <span>Lista copiada para enviar</span>
                </>
              ) : (
                <>
                  <Copy className="h-3.5 w-3.5 text-[#6B665D] dark:text-[#9CA39E]" aria-hidden="true" />
                  <span>Copiar lista para o ISP (provedor)</span>
                </>
              )}
            </button>
          </section>

          {/* Collapsible Technical Export (.env & Terminal) */}
          <section className="bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg overflow-hidden">
            <button
              type="button"
              onClick={() => setShowAdvanced((prev) => !prev)}
              aria-expanded={showAdvanced}
              className="w-full px-5 py-4 flex items-center justify-between gap-3 text-left hover:bg-[#F5F2EB]/70 dark:hover:bg-[#232926]/60 transition-colors cursor-pointer"
            >
              <div className="flex items-center gap-2">
                <Terminal className="h-4 w-4 text-[#1B4332] dark:text-[#52B788]" aria-hidden="true" />
                <div>
                  <p className="text-xs font-semibold text-[#141716] dark:text-[#F5F2EB]">
                    Exportar arquivo .env e comandos
                  </p>
                  <p className="text-[11px] text-[#6B665D] dark:text-[#8C948F]">
                    Área técnica opcional para rodar no computador
                  </p>
                </div>
              </div>
              {showAdvanced ? (
                <ChevronUp className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F] shrink-0" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-4 w-4 text-[#6B665D] dark:text-[#8C948F] shrink-0" aria-hidden="true" />
              )}
            </button>

            {showAdvanced && (
              <div className="px-5 pb-5 pt-3 border-t border-[#E8E2D5] dark:border-[#262C29] space-y-4">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={downloadEnv}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 text-xs font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-md transition-colors cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Baixar .env</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => copyText(envContent, 'env')}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#F5F2EB] dark:bg-[#232926] border border-[#D4CEC2] dark:border-[#343C38] rounded-md hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] transition-colors cursor-pointer"
                  >
                    {copiedTarget === 'env' ? (
                      <>
                        <Check className="h-3.5 w-3.5 text-[#15803D] dark:text-emerald-400" aria-hidden="true" />
                        <span>Copiado</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Copiar .env</span>
                      </>
                    )}
                  </button>
                </div>

                <div className="space-y-2 pt-2 border-t border-[#E8E2D5] dark:border-[#262C29]">
                  <div className="flex items-center justify-between gap-2">
                    <label
                      htmlFor="cli-action-select"
                      className="text-xs font-medium text-[#57534E] dark:text-[#A3ABA5]"
                    >
                      Comando para terminal
                    </label>
                    <button
                      type="button"
                      onClick={() => copyText(cliCommand, 'cli')}
                      className="text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline cursor-pointer"
                    >
                      {copiedTarget === 'cli' ? 'Copiado' : 'Copiar'}
                    </button>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <select
                      id="cli-action-select"
                      value={cliAction}
                      onChange={(e) => setCliAction(e.target.value as CliAction)}
                      className="px-2.5 py-1.5 text-xs font-mono bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] text-[#141716] dark:text-[#F2EFE9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
                    >
                      <option value="run">Executar (run)</option>
                      <option value="start">Segundo plano (start)</option>
                      <option value="sync">Atualizar planilha (sync)</option>
                      <option value="verify-acs">Confirmar Flashman</option>
                      <option value="export">Exportar CSV</option>
                      <option value="stop">Parar (stop)</option>
                    </select>

                    {cliAction === 'run' && (
                      <input
                        type="number"
                        min={1}
                        aria-label="Limite de clientes por execução"
                        value={cliLimit}
                        onChange={(e) => setCliLimit(e.target.value)}
                        placeholder="Limite"
                        className="px-2.5 py-1.5 text-xs font-mono bg-[#FCFBF8] dark:bg-[#111413] border border-[#D4CEC2] dark:border-[#343C38] text-[#141716] dark:text-[#F2EFE9] rounded-md focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788]"
                      />
                    )}
                  </div>

                  {(cliAction === 'run' || cliAction === 'start') && (
                    <label className="inline-flex items-center gap-2 text-xs text-[#57534E] dark:text-[#9CA39E] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={cliDryRun}
                        onChange={(e) => setCliDryRun(e.target.checked)}
                        className="h-3.5 w-3.5 rounded border-[#D4CEC2] dark:border-[#343C38] accent-[#1B4332]"
                      />
                      <span>Executar em modo teste (--dry-run)</span>
                    </label>
                  )}

                  <pre className="p-3 bg-[#141716] dark:bg-[#0D100F] border border-[#2C3330] text-[#ECE7DC] rounded-md font-mono text-[11px] overflow-x-auto">
                    {cliCommand}
                  </pre>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
