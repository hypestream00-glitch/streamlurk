import { useEffect, useState } from 'react';

import { AuthFlow } from './app/AuthFlow';
import { AuthorizedArea } from './app/AuthorizedArea';
import { SplashScreen } from './app/SplashScreen';
import { ToastViewport } from './components/ui/ToastViewport';
import { BlockedAccountPage } from './features/auth/BlockedAccountPage';
import { PendingApprovalPage } from './features/auth/PendingApprovalPage';
import { UpdateAvailableModal } from './features/updates/UpdateAvailableModal';
import { useAuthStore } from './store/authStore';
import { usePreferencesStore } from './store/preferencesStore';
import { useUpdateStore } from './store/updateStore';

export function App(): JSX.Element {
  const [forceRecoveryDashboard, setForceRecoveryDashboard] = useState(false);
  const [recoveryReason, setRecoveryReason] = useState<string | null>(null);

  const status = useAuthStore((state) => state.status);
  const startupError = useAuthStore((state) => state.startupError);
  const retryBootstrap = useAuthStore((state) => state.retryBootstrap);
  const resetLoginSession = useAuthStore((state) => state.resetLoginSession);
  const bootstrap = useAuthStore((state) => state.bootstrap);
  const theme = usePreferencesStore((state) => state.theme);
  const bootstrapUpdates = useUpdateStore((state) => state.bootstrap);

  useEffect(() => {
    console.warn('[BOOT] Renderer iniciado');
    console.warn('[BOOT] Restaurando sessao');
    void bootstrap();
  }, [bootstrap]);

  useEffect(() => {
    console.warn('[BOOT] Inicializando updater');
    void bootstrapUpdates();
  }, [bootstrapUpdates]);

  useEffect(() => {
    if (status !== 'checking') {
      return;
    }

    const timeoutId = setTimeout(() => {
      console.error('[BOOT] Splash timeout atingido; abrindo dashboard em Recovery Mode');
      setRecoveryReason('Alguns serviços ainda estão iniciando...');
      setForceRecoveryDashboard(true);
    }, 3000);

    return () => clearTimeout(timeoutId);
  }, [status]);

  useEffect(() => {
    if (startupError) {
      console.error('[BOOT] startup error=', startupError);
      setRecoveryReason('Alguns serviços ainda estão iniciando...');
      setForceRecoveryDashboard(true);
      return;
    }

    if (status !== 'checking') {
      setForceRecoveryDashboard(false);
      setRecoveryReason(null);
      console.warn('[BOOT] Dashboard pronto');
    }
  }, [startupError, status]);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  let content: JSX.Element;

  if (forceRecoveryDashboard || startupError) {
    content = <AuthorizedArea />;
  } else {
    switch (status) {
    case 'checking':
      content = <SplashScreen />;
      break;
    case 'pending':
      content = <PendingApprovalPage />;
      break;
    case 'blocked':
      content = <BlockedAccountPage />;
      break;
    case 'approved':
      content = <AuthorizedArea />;
      break;
    default:
      content = <AuthFlow />;
    }
  }

  return (
    <>
      {(forceRecoveryDashboard || startupError) && recoveryReason ? (
        <div className="fixed left-1/2 top-3 z-[9999] -translate-x-1/2 rounded-md border border-amber-300/30 bg-amber-300/10 px-3 py-1 text-xs text-amber-200">
          {recoveryReason}
          <span className="ml-2 opacity-80">Tentar novamente</span>
          <button
            type="button"
            onClick={() => void retryBootstrap()}
            className="ml-1 underline"
          >
            agora
          </button>
          <span className="mx-2 opacity-60">|</span>
          <button
            type="button"
            onClick={() => void resetLoginSession()}
            className="underline"
          >
            Redefinir sessao
          </button>
        </div>
      ) : null}
      {content}
      <UpdateAvailableModal />
      <ToastViewport />
    </>
  );
}



