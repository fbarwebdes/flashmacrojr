import { useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  Lock,
  Mail,
  Moon,
  Sun,
} from 'lucide-react';
import type { ThemeMode } from '../hooks/useTheme';
import {
  createDemoSession,
  requestPasswordResetAsync,
  signInWithPasswordAsync,
  type AuthSession,
  type AuthValidationErrors,
} from '../services/authService';
import { BrandMark } from './BrandMark';

interface LoginViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  onAuthenticated: (session: AuthSession) => void;
}

export function LoginView({
  theme,
  onToggleTheme,
  onAuthenticated,
}: LoginViewProps) {
  const [mode, setMode] = useState<'login' | 'reset'>('login');

  // Login form state
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<AuthValidationErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

  // Recovery form state
  const [resetEmail, setResetEmail] = useState('');
  const [resetError, setResetError] = useState<string | null>(null);
  const [resetSentTo, setResetSentTo] = useState<string | null>(null);

  const handleLoginSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError(null);
    const result = await signInWithPasswordAsync(email, password, remember);
    if (!result.ok || !result.session) {
      setFieldErrors(result.fieldErrors ?? {});
      if (result.error) setFormError(result.error);
      return;
    }
    setFieldErrors({});
    onAuthenticated(result.session);
  };

  const handleResetSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const res = await requestPasswordResetAsync(resetEmail);
    if (!res.ok) {
      setResetError(res.error ?? 'E-mail inválido.');
      return;
    }
    setResetError(null);
    setResetSentTo(resetEmail.trim().toLowerCase());
  };

  const handleDemoAccess = () => {
    onAuthenticated(createDemoSession());
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-[#F5F2EB] dark:bg-[#141716] text-[#141716] dark:text-[#F2EFE9]">
      {/* Left Brand Panel: Fake Black + Canopy Green Architectural Accent */}
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-[#141716] text-[#F5F2EB] p-10 xl:p-12 border-r border-[#232926] relative overflow-hidden">
        {/* Subtle atmospheric Canopy Green radial glow */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-28 -right-28 h-80 w-80 rounded-full bg-[#1B4332]/45 blur-3xl"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-32 -left-24 h-72 w-72 rounded-full bg-[#2D6A4F]/25 blur-3xl"
        />

        <div className="relative z-10">
          <BrandMark inverted />
        </div>

        <div className="relative z-10 space-y-8 max-w-md">
          <div className="space-y-3">
            <p className="text-xs font-semibold tracking-wider uppercase text-[#52B788]">
              Automação para ISP (provedor)
            </p>
            <h1 className="text-3xl xl:text-[34px] font-bold tracking-tight text-[#F5F2EB] leading-tight">
              Configuração de roteadores organizada em um só lugar
            </h1>
            <p className="text-sm text-[#B7BEB9] leading-relaxed">
              Preencha os dados do ISP (provedor) com ajuda em cada campo, acompanhe a fila de clientes e consulte o passo a passo sem complicação.
            </p>
          </div>

          <ol className="space-y-5 pt-6 border-t border-[#232926] text-sm">
            <li className="space-y-1">
              <p className="font-semibold text-[#F5F2EB]">
                <span className="text-[#52B788] mr-1.5">01.</span>
                Configure os dados essenciais
              </p>
              <p className="text-xs text-[#9CA39E] leading-relaxed">
                Cada campo mostra um exemplo do que digitar e explica o que solicitar ao ISP (provedor) antes de começar.
              </p>
            </li>
            <li className="space-y-1">
              <p className="font-semibold text-[#F5F2EB]">
                <span className="text-[#52B788] mr-1.5">02.</span>
                Acompanhe os clientes da fila
              </p>
              <p className="text-xs text-[#9CA39E] leading-relaxed">
                Veja rapidamente quem já foi concluído, quem aguarda confirmação e quem precisa de revisão.
              </p>
            </li>
            <li className="space-y-1">
              <p className="font-semibold text-[#F5F2EB]">
                <span className="text-[#52B788] mr-1.5">03.</span>
                Consulte instruções e modelos aprovados
              </p>
              <p className="text-xs text-[#9CA39E] leading-relaxed">
                Confira o roteador validado em produção e os manuais de apoio conforme novos modelos forem adicionados.
              </p>
            </li>
          </ol>
        </div>

        <div className="relative z-10 text-xs text-[#8C948F] flex items-center justify-between gap-4 pt-6 border-t border-[#232926]">
          <span>ISP (provedor) · Painel Operacional</span>
        </div>
      </aside>

      {/* Right Authentication Form Area */}
      <div className="lg:col-span-7 flex flex-col min-h-screen">
        <header className="px-6 py-4 flex items-center justify-between lg:justify-end gap-4">
          <div className="lg:hidden">
            <BrandMark />
          </div>

          <button
            type="button"
            onClick={onToggleTheme}
            aria-label={theme === 'dark' ? 'Ativar tema claro' : 'Ativar tema escuro'}
            className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-lg hover:bg-[#ECE7DC] dark:hover:bg-[#232926] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B4332]"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="h-3.5 w-3.5 text-amber-400" aria-hidden="true" />
                <span>Tema claro</span>
              </>
            ) : (
              <>
                <Moon className="h-3.5 w-3.5 text-[#57534E]" aria-hidden="true" />
                <span>Tema escuro</span>
              </>
            )}
          </button>
        </header>

        <main className="flex-1 flex items-center justify-center px-5 py-8 sm:px-8">
          <div className="w-full max-w-md bg-[#FCFBF8] dark:bg-[#1B1F1D] border border-[#DDD6C7] dark:border-[#2C3330] rounded-xl p-6 sm:p-8 space-y-6">
            {mode === 'login' ? (
              <>
                <div>
                  <h2 className="text-xl font-bold text-[#141716] dark:text-[#F5F2EB]">
                    Entrar no painel
                  </h2>
                  <p className="mt-1 text-sm text-[#57534E] dark:text-[#9CA39E]">
                    Informe seu e-mail e senha para acessar a ferramenta.
                  </p>
                </div>

                {formError && (
                  <div
                    role="alert"
                    className="p-3 text-xs font-medium text-[#B91C1C] dark:text-rose-300 bg-red-50 dark:bg-rose-950/50 border border-red-200 dark:border-rose-900 rounded-lg"
                  >
                    {formError}
                  </div>
                )}

                <form onSubmit={handleLoginSubmit} noValidate className="space-y-4">
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-[13px] font-medium text-[#141716] dark:text-[#E8E2D5] mb-1.5"
                    >
                      E-mail
                    </label>
                    <div className="relative">
                      <Mail
                        className="h-4 w-4 text-[#78716C] dark:text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="login-email"
                        type="email"
                        autoComplete="email"
                        value={email}
                        onChange={(e) => {
                          setEmail(e.target.value);
                          setFieldErrors((prev) => ({ ...prev, email: undefined }));
                        }}
                        placeholder="nome@empresa.com.br"
                        aria-invalid={fieldErrors.email ? 'true' : 'false'}
                        className={`w-full pl-9 pr-3 py-2.5 text-sm bg-[#FCFBF8] dark:bg-[#111413] border rounded-lg text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788] ${
                          fieldErrors.email
                            ? 'border-red-500 dark:border-rose-500'
                            : 'border-[#D4CEC2] dark:border-[#343C38]'
                        }`}
                      />
                    </div>
                    {fieldErrors.email && (
                      <p className="mt-1 text-xs text-[#B91C1C] dark:text-rose-400" role="alert">
                        {fieldErrors.email}
                      </p>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1.5">
                      <label
                        htmlFor="login-password"
                        className="block text-[13px] font-medium text-[#141716] dark:text-[#E8E2D5]"
                      >
                        Senha
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setResetEmail(email);
                          setResetError(null);
                          setResetSentTo(null);
                          setMode('reset');
                        }}
                        className="text-xs font-medium text-[#1B4332] dark:text-[#52B788] hover:underline cursor-pointer"
                      >
                        Esqueci minha senha
                      </button>
                    </div>
                    <div className="relative">
                      <Lock
                        className="h-4 w-4 text-[#78716C] dark:text-[#8C948F] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                        aria-hidden="true"
                      />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => {
                          setPassword(e.target.value);
                          setFieldErrors((prev) => ({ ...prev, password: undefined }));
                        }}
                        placeholder="Digite sua senha"
                        aria-invalid={fieldErrors.password ? 'true' : 'false'}
                        className={`w-full pl-9 pr-10 py-2.5 text-sm bg-[#FCFBF8] dark:bg-[#111413] border rounded-lg text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788] ${
                          fieldErrors.password
                            ? 'border-red-500 dark:border-rose-500'
                            : 'border-[#D4CEC2] dark:border-[#343C38]'
                        }`}
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                        className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 text-[#78716C] hover:text-[#141716] dark:hover:text-[#F2EFE9] cursor-pointer"
                      >
                        {showPassword ? (
                          <EyeOff className="h-4 w-4" aria-hidden="true" />
                        ) : (
                          <Eye className="h-4 w-4" aria-hidden="true" />
                        )}
                      </button>
                    </div>
                    {fieldErrors.password && (
                      <p className="mt-1 text-xs text-[#B91C1C] dark:text-rose-400" role="alert">
                        {fieldErrors.password}
                      </p>
                    )}
                  </div>

                  <label className="inline-flex items-center gap-2 text-xs text-[#57534E] dark:text-[#9CA39E] cursor-pointer select-none pt-0.5">
                    <input
                      type="checkbox"
                      checked={remember}
                      onChange={(e) => setRemember(e.target.checked)}
                      className="h-4 w-4 rounded border-[#D4CEC2] dark:border-[#343C38] accent-[#1B4332]"
                    />
                    <span>Manter conectado neste computador</span>
                  </label>

                  <button
                    type="submit"
                    className="w-full py-2.5 px-4 text-sm font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-lg transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1B4332]"
                  >
                    Entrar no painel
                  </button>
                </form>

                <div className="pt-4 border-t border-[#E8E2D5] dark:border-[#262C29] space-y-3">
                  <button
                    type="button"
                    onClick={handleDemoAccess}
                    className="w-full py-2.5 px-4 text-xs font-medium text-[#141716] dark:text-[#F2EFE9] bg-[#F5F2EB] dark:bg-[#232926] hover:bg-[#ECE7DC] dark:hover:bg-[#2C3330] border border-[#DDD6C7] dark:border-[#343C38] rounded-lg transition-colors cursor-pointer"
                  >
                    Entrar com conta demonstração
                  </button>
                  <p className="text-xs text-[#6B665D] dark:text-[#8C948F] text-center leading-relaxed">
                    Acesso restrito aos operadores autorizados.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div>
                  <button
                    type="button"
                    onClick={() => setMode('login')}
                    className="inline-flex items-center gap-1.5 text-xs font-medium text-[#57534E] dark:text-[#9CA39E] hover:text-[#141716] dark:hover:text-[#F5F2EB] mb-4 cursor-pointer"
                  >
                    <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Voltar para o login</span>
                  </button>
                  <h2 className="text-xl font-bold text-[#141716] dark:text-[#F5F2EB]">
                    Recuperar acesso
                  </h2>
                  <p className="mt-1 text-sm text-[#57534E] dark:text-[#9CA39E]">
                    Informe seu e-mail para solicitar uma nova senha.
                  </p>
                </div>

                {resetSentTo ? (
                  <div className="space-y-4">
                    <div className="p-4 bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 rounded-lg flex items-start gap-3">
                      <CheckCircle2
                        className="h-4 w-4 text-[#15803D] dark:text-emerald-400 shrink-0 mt-0.5"
                        aria-hidden="true"
                      />
                      <div className="text-xs text-[#141716] dark:text-[#E8E2D5] leading-relaxed">
                        Solicitação registrada para{' '}
                        <span className="font-mono font-medium">
                          {resetSentTo}
                        </span>
                        . Quando o serviço de contas estiver conectado, o link de redefinição será enviado para este e-mail.
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setMode('login')}
                      className="w-full py-2.5 px-4 text-sm font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-lg transition-colors cursor-pointer"
                    >
                      Retornar ao login
                    </button>
                  </div>
                ) : (
                  <form onSubmit={handleResetSubmit} noValidate className="space-y-4">
                    <div>
                      <label
                        htmlFor="reset-email"
                        className="block text-[13px] font-medium text-[#141716] dark:text-[#E8E2D5] mb-1.5"
                      >
                        E-mail cadastrado
                      </label>
                      <input
                        id="reset-email"
                        type="email"
                        autoComplete="email"
                        value={resetEmail}
                        onChange={(e) => {
                          setResetEmail(e.target.value);
                          setResetError(null);
                        }}
                        placeholder="nome@empresa.com.br"
                        aria-invalid={resetError ? 'true' : 'false'}
                        className={`w-full px-3 py-2.5 text-sm bg-[#FCFBF8] dark:bg-[#111413] border rounded-lg text-[#141716] dark:text-[#F2EFE9] placeholder:text-[#8C867C] dark:placeholder:text-[#7A847E] focus:outline-none focus:ring-2 focus:ring-[#1B4332] dark:focus:ring-[#52B788] ${
                          resetError
                            ? 'border-red-500 dark:border-rose-500'
                            : 'border-[#D4CEC2] dark:border-[#343C38]'
                        }`}
                      />
                      {resetError && (
                        <p className="mt-1 text-xs text-[#B91C1C] dark:text-rose-400" role="alert">
                          {resetError}
                        </p>
                      )}
                    </div>

                    <button
                      type="submit"
                      className="w-full py-2.5 px-4 text-sm font-medium text-[#F5F2EB] bg-[#1B4332] hover:bg-[#143326] dark:bg-[#2D6A4F] dark:hover:bg-[#40916C] rounded-lg transition-colors cursor-pointer"
                    >
                      Enviar link de recuperação
                    </button>
                  </form>
                )}
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
