import { create } from 'zustand';
import type { AuthSession, KickOAuthErrorPayload, KickSignInOptions, KickSignInResult, Profile, SignUpInput } from '@streamlurk/shared';

export type AuthStatus = 'checking' | 'unauthenticated' | 'pending' | 'blocked' | 'approved';

type KickAuthPhase =
  | 'IDLE'
  | 'RESTORING_SESSION'
  | 'PREPARING'
  | 'OPENING_BROWSER'
  | 'WAITING_CALLBACK'
  | 'FINALIZING_SESSION'
  | 'AUTHENTICATED'
  | 'ERROR';

const BOOT_TIMEOUT_MS = 10_000;
const KICK_POLL_INTERVAL_MS = 1_500;
const KICK_POLL_TIMEOUT_MS = 300_000;

let activeKickPollRun = 0;

const delay = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function statusFromProfile(profile: Profile): AuthStatus {
  switch (profile.status) {
    case 'approved':
      return 'approved';
    case 'pending':
      return 'pending';
    case 'blocked':
      return 'blocked';
    default:
      return 'unauthenticated';
  }
}

interface AuthState {
  status: AuthStatus;
  session: AuthSession | null;
  errorMessage: string | null;
  kickDiagnostic: KickOAuthErrorPayload | null;
  isAwaitingKickAuth: boolean;
  startupError: string | null;
  kickAuthPhase: KickAuthPhase;
  existingKickAttempt: KickSignInResult | null;
  currentKickAttemptId: string | null;
  bootstrap: () => Promise<void>;
  retryBootstrap: () => Promise<void>;
  signIn: (email: string, password: string) => Promise<void>;
  signInWithKick: (options?: KickSignInFlowOptions) => Promise<void>;
  continueKickAuthorization: () => Promise<void>;
  restartKickAuthorization: () => Promise<void>;
  resetLoginSession: () => Promise<void>;
  signUp: (input: SignUpInput) => Promise<void>;
  signOut: () => Promise<void>;
  requestPasswordReset: (email: string) => Promise<void>;
}

type KickSignInFlowOptions = KickSignInOptions & {
  modeSwitchAttempted?: boolean;
};

function readErrorMessage(error: unknown, fallback: string): string {
  const raw = error instanceof Error ? error.message : '';
  if (raw.trim().startsWith('{')) {
    try {
      const parsed = JSON.parse(raw) as { message?: string; error_description?: string; error?: string };
      const candidate = parsed.message ?? parsed.error_description ?? parsed.error ?? '';
      if (typeof candidate === 'string' && candidate.trim().length > 0) {
        return candidate.trim();
      }
    } catch {
      // segue fluxo normal
    }
  }

  const cleaned = raw
    .replace(/Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();

  if (!cleaned || cleaned === '{}' || cleaned.toLowerCase() === 'null' || cleaned.toLowerCase() === 'undefined') {
    return fallback;
  }

  return cleaned;
}

function toFriendlyKickAuthMessage(error: unknown): string {
  const message = readErrorMessage(error, 'Não foi possível concluir o login com a Kick.');
  const lower = message.toLowerCase();

  if (
    lower.includes('kickapierror') ||
    lower.includes('kick_http_error') ||
    lower.includes('erro http 400') ||
    lower.includes('http 400')
  ) {
    return 'Não foi possível concluir o login com a Kick.';
  }

  if (message.includes('STATE_NOT_FOUND') || message.includes('OAUTH_STATE_INVALID')) {
    return 'A sessão de login expirou. Clique em "Redefinir sessão de login" e tente novamente.';
  }

  if (message.includes('Já existe uma autorização em andamento')) {
    return 'Detectamos uma autorização pendente e já tentamos reiniciar automaticamente. Tente novamente agora.';
  }

  if (message.includes('KICK_LOGIN_TIMEOUT') || message.includes('KICK_LOGIN_DELAYED')) {
    return 'A autorização está demorando mais que o normal. Tente novamente agora ou aguarde mais um pouco.';
  }

  if (message.includes('KICK_LOGIN_CANCELLED')) {
    return 'A tentativa anterior foi cancelada automaticamente para recuperação. Tente novamente agora.';
  }

  return message;
}

function shouldRetryKickWithModeSwitch(rawMessage: string): boolean {
  return (
    rawMessage.includes('KICK_LOGIN_TIMEOUT') ||
    rawMessage.includes('KICK_LOGIN_DELAYED') ||
    rawMessage.includes('KICK_LOGIN_CANCELLED') ||
    rawMessage.includes('CALLBACK_TIMEOUT_SOFT')
  );
}

function getAlternateKickAuthMode(currentMode?: KickSignInOptions['authMode']): NonNullable<KickSignInOptions['authMode']> {
  return currentMode === 'embedded' ? 'external' : 'embedded';
}

function stopKickPolling(): void {
  activeKickPollRun += 1;
}

async function pollKickAttempt(attemptId: string): Promise<void> {
  const pollRunId = ++activeKickPollRun;
  const deadline = Date.now() + KICK_POLL_TIMEOUT_MS;

  console.warn('[KICK_LOGIN] pollingStarted=true');

  while (pollRunId === activeKickPollRun && Date.now() < deadline) {
    const state = useAuthStore.getState();
    if (!state.isAwaitingKickAuth) {
      return;
    }

    let result;
    try {
      result = await window.api.auth.getKickOAuthAttempt(attemptId);
    } catch (error) {
      const message = readErrorMessage(error, '');
      if (message.includes('STATE_NOT_FOUND') || message.includes('OAUTH_STATE_INVALID')) {
        const session = await window.streamlurk.auth.getSession();
        if (session) {
          useAuthStore.setState({
            session,
            status: statusFromProfile(session.profile),
            isAwaitingKickAuth: false,
            startupError: null,
            kickAuthPhase: 'AUTHENTICATED',
            existingKickAttempt: null,
            currentKickAttemptId: null,
            errorMessage: null
          });
          return;
        }

        throw new Error(
          'A sessão de login expirou. Clique em "Redefinir sessão de login" e tente novamente.'
        );
      }

      throw error;
    }
    console.warn(`[KICK_LOGIN] pollingStatus=${result.status}`);

    if (result.status === 'COMPLETED') {
      if (!result.session) {
        throw new Error('OAUTH_COMPLETED_WITHOUT_SESSION');
      }

      console.warn('[KICK_LOGIN] sessionReceived=true');

      useAuthStore.setState({
        kickAuthPhase: 'FINALIZING_SESSION',
        errorMessage: null
      });

      useAuthStore.setState({
        session: result.session,
        status: statusFromProfile(result.session.profile),
        isAwaitingKickAuth: false,
        startupError: null,
        kickAuthPhase: 'AUTHENTICATED',
        existingKickAttempt: null,
        currentKickAttemptId: null,
        errorMessage: null
      });

      console.warn('[KICK_LOGIN] sessionSaved=true');
      console.warn('[KICK_LOGIN] dashboardOpened=true');
      console.warn('[DASHBOARD] opened=true');
      return;
    }

    if (result.status === 'FAILED') {
      const failedMessage = String(result.errorMessage ?? result.errorCode ?? '');
      if (failedMessage.includes('STATE_NOT_FOUND') || failedMessage.includes('OAUTH_STATE_INVALID')) {
        const recovered = await window.streamlurk.auth.getSession().catch(() => null);
        if (recovered) {
          useAuthStore.setState({
            session: recovered,
            status: statusFromProfile(recovered.profile),
            isAwaitingKickAuth: false,
            startupError: null,
            kickAuthPhase: 'AUTHENTICATED',
            existingKickAttempt: null,
            currentKickAttemptId: null,
            errorMessage: null
          });
          return;
        }
      }

      const diagnostic = await window.streamlurk.auth.getLastKickDiagnostic().catch(() => null);
      if (diagnostic) {
        useAuthStore.setState({ kickDiagnostic: diagnostic });
      }

      throw new Error(result.errorMessage || result.errorCode || 'KICK_LOGIN_FAILED');
    }

    if (result.status === 'CANCELLED' || result.status === 'EXPIRED') {
      if (result.status === 'CANCELLED') {
        const recoveredSession = await window.streamlurk.auth.getSession().catch(() => null);
        if (recoveredSession) {
          useAuthStore.setState({
            session: recoveredSession,
            status: statusFromProfile(recoveredSession.profile),
            isAwaitingKickAuth: false,
            startupError: null,
            kickAuthPhase: 'AUTHENTICATED',
            existingKickAttempt: null,
            currentKickAttemptId: null,
            errorMessage: null
          });
          return;
        }
      }

      throw new Error(`KICK_LOGIN_${result.status}`);
    }

    await delay(KICK_POLL_INTERVAL_MS);
  }

  const recoveredSession = await window.streamlurk.auth.getSession().catch(() => null);
  if (recoveredSession) {
    useAuthStore.setState({
      session: recoveredSession,
      status: statusFromProfile(recoveredSession.profile),
      isAwaitingKickAuth: false,
      startupError: null,
      kickAuthPhase: 'AUTHENTICATED',
      existingKickAttempt: null,
      currentKickAttemptId: null,
      errorMessage: null
    });
    return;
  }

  throw new Error('KICK_LOGIN_DELAYED');
}

export const useAuthStore = create<AuthState>((set) => ({
  status: 'checking',
  session: null,
  errorMessage: null,
  kickDiagnostic: null,
  isAwaitingKickAuth: false,
  startupError: null,
  kickAuthPhase: 'RESTORING_SESSION',
  existingKickAttempt: null,
  currentKickAttemptId: null,

  bootstrap: async () => {
    let timeoutId: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      set({
        status: 'unauthenticated',
        startupError: 'Não foi possível iniciar o StreamLurk.'
      });
    }, BOOT_TIMEOUT_MS);

    try {
      console.warn('[BOOT] Auth bootstrap iniciado');
      window.streamlurk.auth.onSessionChanged((next) => {
        if (next && useAuthStore.getState().isAwaitingKickAuth) {
          console.warn('[KICK_LOGIN] sessionReceived=true');
          set({ kickAuthPhase: 'FINALIZING_SESSION' });
        }

        set({
          session: next,
          status: next ? statusFromProfile(next.profile) : 'unauthenticated',
          isAwaitingKickAuth: false,
          startupError: null,
          kickAuthPhase: next ? 'AUTHENTICATED' : 'IDLE',
          existingKickAttempt: null,
          currentKickAttemptId: null
        });

        if (next) {
          console.warn('[KICK_LOGIN] sessionSaved=true');
          console.warn('[KICK_LOGIN] dashboardOpened=true');
          console.warn('[DASHBOARD] opened=true');
        }
      });

      window.streamlurk.auth.onOAuthError((payload) => {
        stopKickPolling();
        set({
          errorMessage: payload.message,
          kickDiagnostic: payload,
          isAwaitingKickAuth: false,
          startupError: null,
          kickAuthPhase: 'ERROR',
          existingKickAttempt: null,
          currentKickAttemptId: null
        });
      });

      console.warn('[SESSION] restoring');
      const session = await window.streamlurk.auth.getSession();
      set({
        session,
        status: session ? statusFromProfile(session.profile) : 'unauthenticated',
        startupError: null,
        kickAuthPhase: session ? 'AUTHENTICATED' : 'IDLE'
      });
      console.warn(`[SESSION] authenticated=${Boolean(session)}`);
      console.warn('[BOOT] Auth bootstrap finalizado');
    } catch {
      console.error('[BOOT] Auth bootstrap falhou');
      set({ status: 'unauthenticated', startupError: 'Não foi possível iniciar o StreamLurk.' });
    } finally {
      if (timeoutId) {
        clearTimeout(timeoutId);
        timeoutId = null;
      }
    }
  },

  retryBootstrap: async () => {
    stopKickPolling();
    set({
      status: 'checking',
      startupError: null,
      errorMessage: null,
      kickDiagnostic: null,
      existingKickAttempt: null,
      currentKickAttemptId: null,
      kickAuthPhase: 'RESTORING_SESSION',
      isAwaitingKickAuth: false
    });
    await useAuthStore.getState().bootstrap();
  },

  signIn: async (email, password) => {
    set({ errorMessage: null, kickDiagnostic: null });
    try {
      const session = await window.streamlurk.auth.signIn(email, password);
      set({ session, status: statusFromProfile(session.profile) });
    } catch (error) {
      set({ errorMessage: readErrorMessage(error, 'Não foi possível entrar.') });
      throw error;
    }
  },

  signInWithKick: async (options?: KickSignInFlowOptions) => {
    const phase = useAuthStore.getState().kickAuthPhase;
    if (phase === 'PREPARING' || phase === 'OPENING_BROWSER' || phase === 'FINALIZING_SESSION') {
      return;
    }

    stopKickPolling();
    set({
      errorMessage: null,
      kickDiagnostic: null,
      isAwaitingKickAuth: true,
      kickAuthPhase: 'PREPARING',
      existingKickAttempt: null,
      currentKickAttemptId: null
    });

    try {
      console.warn('[RENDERER] chamando auth:sign-in-kick');
      set({ kickAuthPhase: 'OPENING_BROWSER' });
      const requestOptions: KickSignInOptions = {
        ...(options?.forceRestart ? { forceRestart: true } : {}),
        ...(options?.authMode ? { authMode: options.authMode } : {})
      };
      const result = await window.api.auth.signInWithKick(requestOptions);

      console.warn('[KICK_LOGIN] attemptId=' + result.attemptId);

      if (result.status === 'EXISTING_ATTEMPT') {
        set({
          kickAuthPhase: 'WAITING_CALLBACK',
          isAwaitingKickAuth: true,
          existingKickAttempt: result,
          currentKickAttemptId: result.attemptId,
          errorMessage: null
        });
        void pollKickAttempt(result.attemptId).catch((error: unknown) => {
          const rawMessage = readErrorMessage(error, '');
          const message = toFriendlyKickAuthMessage(error);

          if (!options?.modeSwitchAttempted && shouldRetryKickWithModeSwitch(rawMessage)) {
            const retryMode = getAlternateKickAuthMode(options?.authMode);
            void window.streamlurk.auth.resetLoginSession()
              .then(() =>
                useAuthStore.getState().signInWithKick({
                  forceRestart: true,
                  authMode: retryMode,
                  modeSwitchAttempted: true
                })
              )
              .catch(() => {
                set({
                  errorMessage: message,
                  isAwaitingKickAuth: false,
                  kickAuthPhase: 'ERROR',
                  existingKickAttempt: null,
                  currentKickAttemptId: null
                });
              });
            return;
          }

          if (rawMessage.includes('KICK_LOGIN_CANCELLED') && !options?.forceRestart) {
            void window.streamlurk.auth.resetLoginSession()
              .then(() => useAuthStore.getState().signInWithKick({ forceRestart: true }))
              .catch(() => {
                set({
                  errorMessage: toFriendlyKickAuthMessage(error),
                  isAwaitingKickAuth: false,
                  kickAuthPhase: 'ERROR',
                  existingKickAttempt: null,
                  currentKickAttemptId: null
                });
              });
            return;
          }

          set({
            errorMessage: message,
            isAwaitingKickAuth: false,
            kickAuthPhase: 'ERROR',
            existingKickAttempt: null,
            currentKickAttemptId: null
          });
        });
        return;
      }

      set({
        kickAuthPhase: 'WAITING_CALLBACK',
        isAwaitingKickAuth: true,
        existingKickAttempt: result,
        currentKickAttemptId: result.attemptId
      });

      void pollKickAttempt(result.attemptId).catch((error: unknown) => {
        const rawMessage = readErrorMessage(error, '');
        const message = toFriendlyKickAuthMessage(error);

        if (!options?.modeSwitchAttempted && shouldRetryKickWithModeSwitch(rawMessage)) {
          const retryMode = getAlternateKickAuthMode(options?.authMode);
          void window.streamlurk.auth.resetLoginSession()
            .then(() =>
              useAuthStore.getState().signInWithKick({
                forceRestart: true,
                authMode: retryMode,
                modeSwitchAttempted: true
              })
            )
            .catch(() => {
              set({
                errorMessage: message,
                isAwaitingKickAuth: false,
                kickAuthPhase: 'ERROR',
                existingKickAttempt: null,
                currentKickAttemptId: null
              });
            });
          return;
        }

        if (rawMessage.includes('KICK_LOGIN_CANCELLED') && !options?.forceRestart) {
          void window.streamlurk.auth.resetLoginSession()
            .then(() => useAuthStore.getState().signInWithKick({ forceRestart: true }))
            .catch(() => {
              set({
                errorMessage: toFriendlyKickAuthMessage(error),
                isAwaitingKickAuth: false,
                kickAuthPhase: 'ERROR',
                existingKickAttempt: null,
                currentKickAttemptId: null
              });
            });
          return;
        }

        set({
          errorMessage: message,
          isAwaitingKickAuth: false,
          kickAuthPhase: 'ERROR',
          existingKickAttempt: null,
          currentKickAttemptId: null
        });
      });
    } catch (error) {
      const rawMessage = readErrorMessage(error, 'Não foi possível iniciar o login com a Kick.');

      if (!options?.modeSwitchAttempted && shouldRetryKickWithModeSwitch(rawMessage)) {
        await window.streamlurk.auth.resetLoginSession().catch(() => undefined);
        await useAuthStore.getState().signInWithKick({
          forceRestart: true,
          authMode: getAlternateKickAuthMode(options?.authMode),
          modeSwitchAttempted: true
        });
        return;
      }

      if (!options?.forceRestart && rawMessage.includes('Já existe uma autorização em andamento')) {
        await window.streamlurk.auth.resetLoginSession().catch(() => undefined);
        await useAuthStore.getState().signInWithKick({ forceRestart: true });
        return;
      }

      if (!options?.forceRestart && rawMessage.includes('KICK_LOGIN_CANCELLED')) {
        await window.streamlurk.auth.resetLoginSession().catch(() => undefined);
        await useAuthStore.getState().signInWithKick({ forceRestart: true });
        return;
      }

      set({
        errorMessage: toFriendlyKickAuthMessage(error),
        isAwaitingKickAuth: false,
        kickAuthPhase: 'ERROR',
        existingKickAttempt: null,
        currentKickAttemptId: null
      });
      throw error;
    }
  },

  continueKickAuthorization: async () => {
    await useAuthStore.getState().signInWithKick();
  },

  restartKickAuthorization: async () => {
    await useAuthStore.getState().signInWithKick({ forceRestart: true, authMode: 'external' });
  },

  resetLoginSession: async () => {
    stopKickPolling();
    await window.streamlurk.auth.resetLoginSession();
    set({
      session: null,
      status: 'unauthenticated',
      errorMessage: null,
      kickDiagnostic: null,
      isAwaitingKickAuth: false,
      startupError: null,
      kickAuthPhase: 'IDLE',
      existingKickAttempt: null,
      currentKickAttemptId: null
    });
  },

  signUp: async (input) => {
    set({ errorMessage: null, kickDiagnostic: null });
    try {
      const session = await window.streamlurk.auth.signUp(input);
      set({ session, status: statusFromProfile(session.profile) });
    } catch (error) {
      set({ errorMessage: readErrorMessage(error, 'Não foi possível criar a conta.') });
      throw error;
    }
  },

  signOut: async () => {
    stopKickPolling();
    await window.streamlurk.auth.signOut();
    set({
      session: null,
      status: 'unauthenticated',
      errorMessage: null,
      kickDiagnostic: null,
      isAwaitingKickAuth: false,
      kickAuthPhase: 'IDLE',
      existingKickAttempt: null,
      currentKickAttemptId: null
    });
  },

  requestPasswordReset: async (email) => {
    set({ errorMessage: null, kickDiagnostic: null });
    try {
      await window.streamlurk.auth.requestPasswordReset(email);
    } catch (error) {
      set({ errorMessage: readErrorMessage(error, 'Não foi possível solicitar a recuperação.') });
      throw error;
    }
  }
}));




