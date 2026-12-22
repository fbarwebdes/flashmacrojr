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
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [showPassword, setShowPassword] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<AuthValidationErrors>({});
  const [formError, setFormError] = useState<string | null>(null);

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
      setResetError(res.error ?? 'Informe um e-mail válido.');
      return;
    }
    setResetError(null);
    setResetSentTo(resetEmail.trim().toLowerCase());
  };

  return (
    <div className="min-h-screen grid grid-cols-1 lg:grid-cols-12 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Left Brand Column */}
      <aside className="hidden lg:flex lg:col-span-5 flex-col justify-between bg-slate-900 text-white p-10 xl:p-12 border-r border-slate-800">
        <div>
          <BrandMark inverted showTagline />
        </div>

        <div className="space-y-7 max-w-md">
          <div className="space-y-3">
            <span className="inline-flex items-center px-2.5 py-1 rounded-full text-xs font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
              Operação TR-069 para provedores
            </span>
            <h1 className="text-3xl font-extrabold tracking-tight text-white leading-tight">
              Subida massiva de CPEs com clareza em 10 segundos
            </h1>
            <p className="text-sm text-slate-300 leading-relaxed">
              Veja imediatamente quantos roteadores já subiram no ACS, quantos faltam, o que está travando e qual é o próximo passo da operação.
            </p>
          </div>

          <ol className="space-y-4 pt-6 border-t border-slate-800 text-sm">
            <li className="flex gap-3">
              <span className="h-6 w-6 rounded-full bg-emerald-600/20 text-emerald-300 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                1
              </span>
              <div>
                <p className="font-semibold text-white">Visão real do ACS</p>
                <p className="text-xs text-slate-400">
                  Contagem sincronizada diretamente com o Flashman ACS, sem duplicar MACs.
                </p>
              </div>
            </li>
            <li className="flex gap-3">
              <span className="h-6 w-6 rounded-full bg-emerald-600/20 text-emerald-300 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                2
              </span>
              <div>
                <p className="font-semibold text-white">Diagnóstico do que trava</p>
                <p className="text-xs text-slate-400">
                  Bloqueios agrupados em linguagem simples com listas CSV prontas para o provedor.
                </p>
              </div>
            </li>
            <li className="flex gap-3">
              <span className="h-6 w-6 rounded-full bg-emerald-600/20 text-emerald-300 font-bold text-xs flex items-center justify-center shrink-0 mt-0.5">
                3
              </span>
              <div>
                <p className="font-semibold text-white">Execução segura ao vivo</p>
                <p className="text-xs text-slate-400">
                  Confirmação antes de cada ação e parada limpa sem risco para a rede do cliente.
                </p>
              </div>
            </li>
          </ol>
        </div>

        <p className="text-xs text-slate-400">
          TR.Up — subida massiva de CPEs via TR-069 · Criado e operado por Fabricio Puga
        </p>
      </aside>

      {/* Right Auth Form */}
      <main className="lg:col-span-7 flex flex-col justify-between p-6 sm:p-10">
        <div className="flex items-center justify-between gap-4">
          <div className="lg:hidden">
            <BrandMark showTagline />
          </div>
          <div className="ml-auto">
            <button
              type="button"
              onClick={onToggleTheme}
              aria-label={theme === 'dark' ? 'Usar tema claro' : 'Usar tema escuro'}
              className="inline-flex items-center gap-2 px-3 py-2 text-xs font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
            >
              {theme === 'dark' ? <Sun className="h-4 w-4 text-amber-400" /> : <Moon className="h-4 w-4" />}
              <span>{theme === 'dark' ? 'Tema claro' : 'Tema escuro'}</span>
            </button>
          </div>
        </div>

        <div className="w-full max-w-md mx-auto my-auto py-8">
          {mode === 'login' ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-6">
              <div className="space-y-1.5">
                <h2 className="text-2xl font-bold text-slate-900 dark:text-white">
                  Entrar no TR.Up
                </h2>
                <p className="text-sm text-slate-600 dark:text-slate-400">
                  Acesse o painel operacional para acompanhar e executar a subida dos CPEs.
                </p>
              </div>

              {formError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-800 text-xs text-red-800 dark:text-red-300"
                >
                  {formError}
                </div>
              )}

              <form onSubmit={handleLoginSubmit} className="space-y-4" noValidate>
                <div className="space-y-1.5">
                  <label htmlFor="login-email" className="block text-sm font-medium text-slate-800 dark:text-slate-200">
                    E-mail
                  </label>
                  <div className="relative">
                    <Mail className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-email"
                      type="email"
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="operador@provedor.com.br"
                      className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                  </div>
                  {fieldErrors.email && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.email}</p>
                  )}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label htmlFor="login-password" className="block text-sm font-medium text-slate-800 dark:text-slate-200">
                      Senha
                    </label>
                    <button
                      type="button"
                      onClick={() => setMode('reset')}
                      className="text-xs font-medium text-emerald-700 dark:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Esqueci minha senha
                    </button>
                  </div>
                  <div className="relative">
                    <Lock className="h-4 w-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Sua senha de acesso"
                      className="w-full pl-10 pr-10 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl text-slate-900 dark:text-white placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-emerald-600"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </button>
                  </div>
                  {fieldErrors.password && (
                    <p className="text-xs text-red-600 dark:text-red-400">{fieldErrors.password}</p>
                  )}
                </div>

                <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={remember}
                    onChange={(e) => setRemember(e.target.checked)}
                    className="h-4 w-4 rounded accent-emerald-600"
                  />
                  <span>Manter sessão conectada neste navegador</span>
                </label>

                <button
                  type="submit"
                  className="w-full py-3 px-4 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl transition-colors cursor-pointer"
                >
                  Entrar no painel
                </button>
              </form>

              <div className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-2.5">
                <button
                  type="button"
                  onClick={() => onAuthenticated(createDemoSession())}
                  className="w-full py-2.5 px-4 text-sm font-semibold text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors cursor-pointer"
                >
                  Abrir painel local direto
                </button>
                <p className="text-[11px] text-center text-slate-500 dark:text-slate-400">
                  No modo local (`127.0.0.1:8787`), conecta direto ao motor em execução.
                </p>
              </div>
            </div>
          ) : (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-8 shadow-sm space-y-5">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setResetSentTo(null);
                  setResetError(null);
                }}
                className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white cursor-pointer"
              >
                <ArrowLeft className="h-3.5 w-3.5" />
                <span>Voltar para entrar</span>
              </button>

              {resetSentTo ? (
                <div className="space-y-3 py-2">
                  <CheckCircle2 className="h-9 w-9 text-emerald-600" />
                  <h2 className="text-lg font-bold text-slate-900 dark:text-white">
                    Instruções enviadas
                  </h2>
                  <p className="text-sm text-slate-600 dark:text-slate-400">
                    Se o e-mail <strong>{resetSentTo}</strong> estiver cadastrado, você receberá um link para redefinir sua senha.
                  </p>
                </div>
              ) : (
                <form onSubmit={handleResetSubmit} className="space-y-4">
                  <div className="space-y-1">
                    <h2 className="text-xl font-bold text-slate-900 dark:text-white">
                      Recuperar acesso
                    </h2>
                    <p className="text-sm text-slate-600 dark:text-slate-400">
                      Informe seu e-mail cadastrado para receber as instruções.
                    </p>
                  </div>
                  <input
                    type="email"
                    value={resetEmail}
                    onChange={(e) => setResetEmail(e.target.value)}
                    placeholder="operador@provedor.com.br"
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-600"
                  />
                  {resetError && <p className="text-xs text-red-600">{resetError}</p>}
                  <button
                    type="submit"
                    className="w-full py-2.5 px-4 text-sm font-semibold text-white bg-emerald-600 hover:bg-emerald-700 rounded-xl cursor-pointer"
                  >
                    Enviar link de recuperação
                  </button>
                </form>
              )}
            </div>
          )}
        </div>

        <p className="text-xs text-center text-slate-500 dark:text-slate-400 lg:hidden">
          TR.Up — subida massiva de CPEs via TR-069 · Fabricio Puga
        </p>
      </main>
    </div>
  );
}
