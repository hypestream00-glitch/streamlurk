import { useState } from 'react';
import type { FormEvent } from 'react';

import { BUILD_INFO } from '../../generated/buildInfo';
import { Button } from '../../components/ui/Button';
import { AuthLayout } from '../../components/auth/AuthLayout';
import { FormField } from '../../components/ui/FormField';
import { useAuthStore } from '../../store/authStore';
import { useAuthViewStore } from '../../store/authViewStore';


export function LoginPage(): JSX.Element {
  const signIn = useAuthStore((state) => state.signIn);
  const signInWithKick = useAuthStore((state) => state.signInWithKick);
  const continueKickAuthorization = useAuthStore((state) => state.continueKickAuthorization);
  const restartKickAuthorization = useAuthStore((state) => state.restartKickAuthorization);
  const resetLoginSession = useAuthStore((state) => state.resetLoginSession);
  const errorMessage = useAuthStore((state) => state.errorMessage);
  const kickDiagnostic = useAuthStore((state) => state.kickDiagnostic);
  const isAwaitingKickAuth = useAuthStore((state) => state.isAwaitingKickAuth);
  const kickAuthPhase = useAuthStore((state) => state.kickAuthPhase);
  const existingKickAttempt = useAuthStore((state) => state.existingKickAttempt);
  const setView = useAuthViewStore((state) => state.setView);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isLoading, setIsLoading] = useState(false);
  const [showPasswordFallback, setShowPasswordFallback] = useState(false);
  const [copiedDiagnostic, setCopiedDiagnostic] = useState(false);
  const [exportedDiagnostic, setExportedDiagnostic] = useState(false);
  const [copiedAll, setCopiedAll] = useState(false);

  const handleKickClick = async (): Promise<void> => {
    try {
      await resetLoginSession();
      await signInWithKick({ forceRestart: true, authMode: 'external' });
    } catch {
      // a mensagem de erro já fica disponível via errorMessage
    }
  };

  const handleSubmit = async (event: FormEvent): Promise<void> => {
    event.preventDefault();
    setIsLoading(true);
    try {
      await signIn(email, password);
    } catch {
      // a mensagem de erro já fica disponível via errorMessage
    } finally {
      setIsLoading(false);
    }
  };

  const isKickButtonDisabled =
    kickAuthPhase === 'PREPARING' ||
    kickAuthPhase === 'OPENING_BROWSER' ||
    kickAuthPhase === 'WAITING_CALLBACK' ||
    kickAuthPhase === 'FINALIZING_SESSION';

  const handleCopyDiagnostic = async (): Promise<void> => {
    if (!kickDiagnostic) return;

    const diagnosticText = [
      `Codigo de diagnostico: ${kickDiagnostic.diagnosticCode}`,
      `CorrelationId: ${kickDiagnostic.correlationId}`,
      `Etapa: ${kickDiagnostic.stage}`,
      `Endpoint: ${kickDiagnostic.endpoint ?? '-'}`,
      `Status HTTP: ${kickDiagnostic.status ?? '-'}`,
      `Redirect URI: ${kickDiagnostic.redirectUri ?? '-'}`,
      `Error: ${kickDiagnostic.error ?? '-'}`,
      `Error Description: ${kickDiagnostic.errorDescription ?? '-'}`,
      `Arquivo: ${kickDiagnostic.diagnosticFilePath ?? '-'}`
    ].join('\n');

    await navigator.clipboard.writeText(diagnosticText);
    setCopiedDiagnostic(true);
    setTimeout(() => setCopiedDiagnostic(false), 2000);
  };

  const handleExportDiagnostic = async (): Promise<void> => {
    const exportedPath = await window.streamlurk.auth.exportKickDiagnostic();
    if (!exportedPath) return;
    setExportedDiagnostic(true);
    setTimeout(() => setExportedDiagnostic(false), 2000);
  };

  const handleCopyAll = async (): Promise<void> => {
    if (!kickDiagnostic) return;

    const payload = [
      `Código SL: ${kickDiagnostic.diagnosticCode}`,
      `Horário: ${kickDiagnostic.attemptTime}`,
      `Versão: v${BUILD_INFO.version}`,
      `Commit: ${BUILD_INFO.commitShort}`
    ].join('\n');

    await navigator.clipboard.writeText(payload);
    setCopiedAll(true);
    setTimeout(() => setCopiedAll(false), 2000);
  };

  return (
    <AuthLayout title="Entrar no StreamLurk" subtitle="Comunidade privada de streamers da Kick">
      <div className="space-y-4">
        <button
          type="button"
          onClick={() => void handleKickClick()}
          disabled={isKickButtonDisabled}
          className="flex w-full items-center justify-center gap-2 rounded-lg bg-primary px-4 py-2.5 text-sm font-medium text-neutral-950 transition-colors duration-150 hover:bg-primary-dark disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span className="text-base leading-none">🟢</span>
          {isAwaitingKickAuth ? 'Aguardando autorização no navegador...' : 'Entrar com Kick'}
        </button>

        {isAwaitingKickAuth && (
          <p className="text-center text-xs text-neutral-500">
            Autorize o StreamLurk na aba que abriu no seu navegador. Esta janela atualiza sozinha
            assim que você confirmar.
          </p>
        )}

        {errorMessage && (
          <div className="space-y-2 rounded-lg border border-red-500/25 bg-red-500/5 p-3">
            <p className="text-center text-xs text-red-300">{errorMessage}</p>
            {kickDiagnostic && (
              <>
                <p className="text-center text-[11px] text-red-200">
                  Codigo de diagnostico: <span className="font-semibold">{kickDiagnostic.diagnosticCode}</span>
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
                  <button
                    type="button"
                    onClick={() => void handleCopyDiagnostic()}
                    className="w-full rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-100 transition-colors hover:border-red-300/45"
                  >
                    {copiedDiagnostic ? 'Diagnostico copiado' : '📋 Copiar diagnostico'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void window.api.system.openLogs()}
                    className="w-full rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-100 transition-colors hover:border-red-300/45"
                  >
                    📂 Abrir pasta de logs
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleExportDiagnostic()}
                    className="w-full rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-100 transition-colors hover:border-red-300/45"
                  >
                    {exportedDiagnostic ? 'Pacote exportado' : '📦 Enviar diagnóstico'}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyAll()}
                    className="w-full rounded-lg border border-red-400/30 bg-red-500/10 px-3 py-2 text-xs font-medium text-red-100 transition-colors hover:border-red-300/45"
                  >
                    {copiedAll ? 'Dados copiados' : '📋 Copiar tudo para área de transferência'}
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        {existingKickAttempt && (
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => void continueKickAuthorization()}
              className="rounded-lg border border-border px-3 py-2 text-xs text-neutral-200 transition-colors duration-150 hover:border-neutral-500"
            >
              Continuar autorizacao
            </button>
            <button
              type="button"
              onClick={() => void resetLoginSession()}
              className="rounded-lg border border-border px-3 py-2 text-xs text-neutral-200 transition-colors duration-150 hover:border-neutral-500"
            >
              Cancelar tentativa
            </button>
            <button
              type="button"
              onClick={() => void restartKickAuthorization()}
              className="rounded-lg border border-border px-3 py-2 text-xs text-neutral-200 transition-colors duration-150 hover:border-neutral-500"
            >
              Iniciar novamente
            </button>
          </div>
        )}

        <button
          type="button"
          onClick={() => void resetLoginSession()}
          className="w-full text-center text-xs text-neutral-500 transition-colors duration-150 hover:text-neutral-300"
        >
          Redefinir sessao de login
        </button>

        <button
          type="button"
          onClick={() => setShowPasswordFallback((value) => !value)}
          className="w-full text-center text-xs text-neutral-600 transition-colors duration-150 hover:text-neutral-400"
        >
          {showPasswordFallback ? 'Ocultar login administrativo' : 'Sou admin e uso email/senha'}
        </button>

        {showPasswordFallback && (
          <form className="space-y-4 border-t border-border pt-4" onSubmit={handleSubmit}>
            <FormField
              label="Email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <FormField
              label="Senha"
              type="password"
              autoComplete="current-password"
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
            />

            <Button isLoading={isLoading}>Entrar</Button>

            <div className="flex items-center justify-between text-xs text-neutral-500">
              <button
                type="button"
                onClick={() => setView('register')}
                className="transition-colors duration-150 hover:text-primary"
              >
                Criar conta
              </button>
              <button
                type="button"
                onClick={() => setView('forgot-password')}
                className="transition-colors duration-150 hover:text-primary"
              >
                Esqueci minha senha
              </button>
            </div>
          </form>
        )}
      </div>
      <div className="pt-2 text-center text-[11px] text-neutral-600">
        <p>Versão: v{BUILD_INFO.version}</p>
        <p>Commit: {BUILD_INFO.commitShort}</p>
        <p>Build: {BUILD_INFO.builtAt}</p>
        <p>Backend: {BUILD_INFO.backendVersion}</p>
        <p>Ambiente: {BUILD_INFO.environment}</p>
      </div>
    </AuthLayout>
  );
}



