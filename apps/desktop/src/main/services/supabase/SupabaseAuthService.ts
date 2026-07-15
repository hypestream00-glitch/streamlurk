import { createHash, randomUUID } from 'node:crypto';
import { execFile } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';

import { app, clipboard, shell } from 'electron';
import type {
  AuthSession,
  IAuthService,
  KickOAuthErrorPayload,
  KickOAuthAttemptSnapshot,
  KickSignInOptions,
  KickSignInResult,
  SignUpInput
} from '@streamlurk/shared';

import { KickOAuthFlow } from '../kick/KickOAuthFlow';
import { hasRequiredKickScopes, missingRequiredKickScopes } from '../kick/kickScopes';

import { loadAuthSession } from './loadAuthSession';
import { refreshKickToken } from './SupabaseTokenRefresh';
import { getSupabaseAdminClient, getSupabaseClient } from './supabaseClient';

type SerializedAuthError = {
  name?: string;
  message: string;
  stack?: string;
  cause?: unknown;
  code?: string;
  status?: number;
  details?: unknown;
  hint?: string;
};

function serializeError(error: unknown): SerializedAuthError {
  if (error instanceof Error) {
    try {
      const parsed = JSON.parse(error.message) as {
        name?: string;
        message?: string;
        code?: string;
        status?: number;
        details?: unknown;
        hint?: string;
      };

      if (parsed && typeof parsed === 'object' && typeof parsed.message === 'string') {
        const result: SerializedAuthError = {
          name: parsed.name ?? error.name,
          message: parsed.message,
          ...(typeof error.stack === 'string' ? { stack: error.stack } : {}),
          ...((error as Error & { cause?: unknown }).cause !== undefined
            ? { cause: (error as Error & { cause?: unknown }).cause }
            : {}),
          ...(typeof parsed.code === 'string' ? { code: parsed.code } : {}),
          ...(typeof parsed.status === 'number' ? { status: parsed.status } : {}),
          ...(parsed.details !== undefined ? { details: parsed.details } : {}),
          ...(typeof parsed.hint === 'string' ? { hint: parsed.hint } : {})
        };
        return result;
      }
    } catch {
      // Mensagem nao eh JSON serializado; segue fluxo normal.
    }

    const fallback: SerializedAuthError = {
      name: error.name,
      message: error.message,
      ...(typeof error.stack === 'string' ? { stack: error.stack } : {}),
      ...((error as Error & { cause?: unknown }).cause !== undefined
        ? { cause: (error as Error & { cause?: unknown }).cause }
        : {})
    };
    return fallback;
  }

  if (typeof error === 'object' && error !== null) {
    const value = error as Record<string, unknown>;
    const fallback: SerializedAuthError = {
      message: String(value.message ?? value.error_description ?? value.error ?? 'Erro desconhecido'),
      ...(typeof value.code === 'string' ? { code: value.code } : {}),
      ...(typeof value.status === 'number' ? { status: value.status } : {}),
      ...(value.details !== undefined ? { details: value.details } : {}),
      ...(typeof value.hint === 'string' ? { hint: value.hint } : {})
    };
    return fallback;
  }

  return { message: String(error) };
}

function isTransientInfraErrorMessage(raw: string): boolean {
  const lower = raw.toLowerCase();
  return (
    lower.includes('522') ||
    lower.includes('cloudflare') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('<!doctype html') ||
    lower.includes('<html') ||
    raw.trim() === '{}' ||
    raw.trim().length === 0
  );
}


export class SupabaseAuthService implements IAuthService {
  private static readonly AUTH_CALLBACK_TIMEOUT_MS = 300_000;

  private readonly client = getSupabaseClient();
  private readonly sessionClient = this.resolveSessionClient();
  private readonly kickFlow = new KickOAuthFlow();
  private readonly sessionListeners = new Set<(session: AuthSession | null) => void>();
  private readonly oauthErrorListeners = new Set<(message: string) => void>();
  private readonly oauthDiagnosticListeners = new Set<(payload: KickOAuthErrorPayload) => void>();
  private lastKickDiagnostic: KickOAuthErrorPayload | null = null;
  private kickAuthPending = false;
  private kickAuthTimeout: ReturnType<typeof setTimeout> | null = null;
  private readonly execFileAsync = promisify(execFile);

  async signUp(input: SignUpInput): Promise<AuthSession> {
    const { data, error } = await this.client.auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        data: {
          username: input.username,
          invite_code: input.inviteCode
        }
      }
    });

    if (error || !data.user) {
      throw new Error(this.translateError(error?.message) ?? 'Não foi possível criar a conta.');
    }

    return loadAuthSession(this.sessionClient, data.user.id, input.email);
  }

  async signInWithPassword(email: string, password: string): Promise<AuthSession> {
    let data: Awaited<ReturnType<typeof this.client.auth.signInWithPassword>>['data'] | null = null;
    let error: Awaited<ReturnType<typeof this.client.auth.signInWithPassword>>['error'] | null = null;

    try {
      const result = await this.client.auth.signInWithPassword({ email, password });
      data = result.data;
      error = result.error;
    } catch (thrown) {
      const message = thrown instanceof Error ? thrown.message : String(thrown ?? '');
      if (isTransientInfraErrorMessage(message)) {
        const persisted = await this.kickFlow.loadPersistedSession();
        if (this.shouldPreferPersistedSession(persisted) && persisted) {
          return persisted;
        }
        throw new Error('Servidor temporariamente indisponível. Tente novamente em alguns minutos.');
      }
      throw new Error(this.translateError(message) ?? 'Não foi possível entrar.');
    }

    if (error || !data.session) {
      const raw = error?.message ?? '';
      if (isTransientInfraErrorMessage(raw)) {
        const persisted = await this.kickFlow.loadPersistedSession();
        if (this.shouldPreferPersistedSession(persisted) && persisted) {
          return persisted;
        }
      }
      throw new Error(this.translateError(raw) ?? 'Não foi possível entrar.');
    }

    await this.kickFlow.clearPersistedSession();

    return loadAuthSession(this.sessionClient, data.session.user.id, email);
  }

  async requestPasswordReset(email: string): Promise<void> {
    const { error } = await this.client.auth.resetPasswordForEmail(email);
    if (error) {
      throw new Error(
        this.translateError(error.message) ?? 'Não foi possível enviar o email de recuperação.'
      );
    }
  }

  async signInWithKick(options?: KickSignInOptions): Promise<KickSignInResult> {
    console.warn('[KICK_AUTH] login clicked');
    console.warn('[KICK_LOGIN] click');

    // Always start from a clean pending state to avoid stale-attempt lock loops
    // on client machines where callback delivery is unstable.
    await this.kickFlow.cancelActiveKickOAuthAttempt(
      'AUTO_FORCE_RESTART',
      'Tentativa anterior foi reiniciada automaticamente para evitar bloqueio de login.'
    );
    this.kickAuthPending = false;
    this.clearKickAuthTimeout();

    await this.kickFlow.recoverPendingKickOAuthState();

    if (this.kickAuthPending) {
      const active = await this.kickFlow.getActivePendingAttempt();
      if (!active) {
        this.kickAuthPending = false;
        this.clearKickAuthTimeout();
      }
    }

    try {
      const result = await this.kickFlow.start({ forceRestart: true, ...(options ?? {}) });
      this.kickAuthPending = true;
      this.startKickAuthTimeout(result.expiresAt);
      console.warn('[KICK_LOGIN] pollingStarted=true');
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? '');
      if (!options?.forceRestart && message.includes('Já existe uma autorização em andamento')) {
        await this.kickFlow.cancelActiveKickOAuthAttempt(
          'AUTO_RECOVER_STUCK_ATTEMPT',
          'Tentativa anterior foi reiniciada automaticamente.'
        );
        const retried = await this.kickFlow.start({ forceRestart: true });
        this.kickAuthPending = true;
        this.startKickAuthTimeout(retried.expiresAt);
        console.warn('[KICK_LOGIN] auto-recovered-stuck-attempt=true');
        return retried;
      }

      this.kickAuthPending = false;
      this.clearKickAuthTimeout();

      const serialized = serializeError(error);
      const diagnostic = await this.persistKickDiagnostic(serialized);
      const payload: KickOAuthErrorPayload = {
        ...diagnostic,
        attemptTime: new Date().toISOString(),
        message: 'Não foi possível concluir o login.'
      };
      this.lastKickDiagnostic = payload;
      this.oauthErrorListeners.forEach((listener) => listener(payload.message));
      this.oauthDiagnosticListeners.forEach((listener) => listener(payload));
      void this.exportLatestKickDiagnosticBundle({ auto: true }).catch((exportError) => {
        console.warn('[KICK_AUTH] failed to auto-export diagnostic bundle', exportError);
      });

      throw error;
    }
  }

  async getKickOAuthAttempt(attemptId: string): Promise<KickOAuthAttemptSnapshot> {
    try {
      return await this.kickFlow.getAttemptSnapshot(attemptId);
    } catch (error) {
      const serialized = serializeError(error);
      const message = serialized.message ?? '';
      if (message.includes('STATE_NOT_FOUND') || message.includes('OAUTH_STATE_INVALID')) {
        const nowIso = new Date().toISOString();
        return {
          attemptId,
          status: 'EXPIRED',
          errorCode: 'STATE_NOT_FOUND',
          errorMessage: 'A sessão de login expirou. Clique em "Redefinir sessão de login" e tente novamente.',
          expiresAt: nowIso,
          updatedAt: nowIso,
          state: '',
          callbackReceived: false,
          codePresent: false,
          statePresent: false,
          attemptFound: false,
          verifierFound: false,
          tokenHttpStatus: null,
          accessTokenReceived: false,
          kickUserLoaded: false,
          streamlurkSessionCreated: false,
          sessionId: null,
          session: null
        };
      }

      throw error;
    }
  }

  onOAuthError(callback: (message: string) => void): () => void {
    this.oauthErrorListeners.add(callback);
    return () => this.oauthErrorListeners.delete(callback);
  }

  getLastKickDiagnostic(): KickOAuthErrorPayload | null {
    return this.lastKickDiagnostic;
  }

  private sanitizeLogContent(raw: string): string {
    return raw
      .replace(/(access[_-]?token\s*[=:]\s*)([^\s,;]+)/gi, '$1***')
      .replace(/(refresh[_-]?token\s*[=:]\s*)([^\s,;]+)/gi, '$1***')
      .replace(/(authorization\s*:\s*bearer\s+)([^\s]+)/gi, '$1***')
      .replace(/(client_secret\s*[=:]\s*)([^\s,;]+)/gi, '$1***')
      .replace(/(cookie\s*:\s*)(.+)$/gim, '$1***');
  }

  private async writeDiagnosticReadme(options: {
    readmePath: string;
    attemptTime: string;
    diagnosticCode: string;
    correlationId: string;
    appVersion: string;
    commit: string;
    environment: string;
    backendVersion: string;
    zipPath: string;
  }): Promise<void> {
    const content = [
      'StreamLurk - Diagnostic Bundle',
      '',
      `Attempt Time: ${options.attemptTime}`,
      `Diagnostic Code: ${options.diagnosticCode}`,
      `CorrelationId: ${options.correlationId}`,
      `Version: ${options.appVersion}`,
      `Commit: ${options.commit}`,
      `Environment: ${options.environment}`,
      `Backend Version: ${options.backendVersion}`,
      `ZIP: ${options.zipPath}`,
      '',
      'Included files:',
      '- oauth-diagnostic.json',
      '- boot.log',
      '- app.log',
      '- renderer.log',
      '- updater.log',
      '',
      'Sensitive data was redacted (tokens/cookies/client_secret).'
    ].join('\n');

    await writeFile(options.readmePath, content, 'utf8');
  }

  async exportLatestKickDiagnosticBundle(options?: { auto?: boolean }): Promise<string | null> {
    const logsDir = app.getPath('logs');
    const latestDiagnosticPath = this.getLatestDiagnosticJsonPath();
    const diagnosticCode = this.lastKickDiagnostic?.diagnosticCode ?? 'SL-LATEST';
    const correlationId = this.lastKickDiagnostic?.correlationId ?? 'N/A';
    const attemptTime = this.lastKickDiagnostic?.attemptTime ?? new Date().toISOString();
    const commit = await this.readRuntimeEnvValue('STREAMLURK_BUILD_COMMIT') ?? 'unknown';
    const environment = await this.readRuntimeEnvValue('STREAMLURK_BUILD_ENV') ?? 'diagnostic';
    const backendVersion = await this.readRuntimeEnvValue('STREAMLURK_BACKEND_VERSION') ?? 'kick-token-exchange v2';
    const timestamp = new Date().toISOString().replace(/[:.]/g, '-');
    const exportDir = path.join(logsDir, `oauth-diagnostic-${diagnosticCode}-${timestamp}`);
    await mkdir(exportDir, { recursive: true });

    const copyIfExists = async (sourcePath: string, targetName: string, fallbackContent = ''): Promise<void> => {
      try {
        const content = await readFile(sourcePath, 'utf8');
        await writeFile(path.join(exportDir, targetName), this.sanitizeLogContent(content), 'utf8');
      } catch {
        await writeFile(path.join(exportDir, targetName), fallbackContent, 'utf8');
      }
    };

    await copyIfExists(
      latestDiagnosticPath,
      'oauth-diagnostic.json',
      JSON.stringify({ generatedAt: new Date().toISOString(), message: 'No oauth diagnostic found' }, null, 2)
    );

    const bootLogPath = path.join(logsDir, 'boot.log');
    const updaterLogPath = path.join(logsDir, 'updater.log');
    await copyIfExists(bootLogPath, 'boot.log', '');
    await copyIfExists(updaterLogPath, 'updater.log', '');

    const bootContent = await readFile(bootLogPath, 'utf8').catch(() => '');
    const appLog = bootContent
      .split(/\r?\n/)
      .filter((line) => line.length > 0 && !line.includes('[renderer:console]'))
      .join('\n');
    const rendererLog = bootContent
      .split(/\r?\n/)
      .filter((line) => line.includes('[renderer:console]') || line.includes('[BOOT] Renderer'))
      .join('\n');

    await writeFile(path.join(exportDir, 'app.log'), this.sanitizeLogContent(appLog), 'utf8');
    await writeFile(path.join(exportDir, 'renderer.log'), this.sanitizeLogContent(rendererLog), 'utf8');

    const summary = {
      version: app.getVersion(),
      commit,
      environment,
      backendVersion,
      attemptTime,
      diagnosticCode,
      correlationId
    };
    await writeFile(path.join(exportDir, 'diagnostic-summary.json'), JSON.stringify(summary, null, 2), 'utf8');

    const zipPath = path.join(app.getPath('desktop'), 'StreamLurk-Diagnostic.zip');
    await this.execFileAsync('powershell.exe', [
      '-NoProfile',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      `Compress-Archive -Path '${exportDir.replace(/'/g, "''")}\\*' -DestinationPath '${zipPath.replace(/'/g, "''")}' -Force`
    ]);

    const readmePath = path.join(app.getPath('desktop'), 'README.txt');
    await this.writeDiagnosticReadme({
      readmePath,
      attemptTime,
      diagnosticCode,
      correlationId,
      appVersion: app.getVersion(),
      commit,
      environment,
      backendVersion,
      zipPath
    });

    if (options?.auto) {
      clipboard.writeText(diagnosticCode);
      shell.showItemInFolder(zipPath);
      void shell.openPath(readmePath);
    }

    return zipPath;
  }

  /**
   * Chamado pelo protocol handler do main process quando
   * streamlurk://auth/kick/callback chega. Não faz parte de IAuthService —
   * é um método de wiring interno, só usado por quem registra o protocolo
   * (ver main/index.ts).
   */
  async completeKickCallback(callbackUrl: string): Promise<void> {
    try {
      // O callback chegou: não podemos deixar o timer de AUTH cancelar
      // a tentativa no meio da finalização de sessão.
      this.clearKickAuthTimeout();
      const session = await this.kickFlow.handleCallback(callbackUrl);
      this.kickAuthPending = false;
      console.warn('[KICK_AUTH] session persisted');
      this.sessionListeners.forEach((listener) => listener(session));
      console.warn('[AUTH] renderer notified');
    } catch (error) {
      this.clearKickAuthTimeout();
      this.kickAuthPending = false;
      console.warn('[AUTH] token exchange success=false');
      const serialized = serializeError(error);
      const diagnostic = await this.persistKickDiagnostic(serialized);
      console.error('[KICK_AUTH] failed', {
        ...serialized,
        correlationId: diagnostic.correlationId,
        diagnosticCode: diagnostic.diagnosticCode,
        diagnosticFilePath: diagnostic.diagnosticFilePath
      });

      const safeMessage = 'Não foi possível concluir o login.';
      const payload: KickOAuthErrorPayload = {
        ...diagnostic,
        attemptTime: new Date().toISOString(),
        message: safeMessage
      };
      this.lastKickDiagnostic = payload;
      this.oauthErrorListeners.forEach((listener) => listener(safeMessage));
      this.oauthDiagnosticListeners.forEach((listener) => listener(payload));

      void this.exportLatestKickDiagnosticBundle({ auto: true }).catch((exportError) => {
        console.warn('[KICK_AUTH] failed to auto-export diagnostic bundle', exportError);
      });
    }
  }

  onOAuthDiagnostic(callback: (payload: KickOAuthErrorPayload) => void): () => void {
    this.oauthDiagnosticListeners.add(callback);
    return () => this.oauthDiagnosticListeners.delete(callback);
  }

  async signOut(): Promise<void> {
    try {
      await this.client.auth.signOut();
    } catch (error) {
      globalThis.console.warn('[SupabaseAuthService] signOut Supabase failed:', error);
    }

    try {
      await this.kickFlow.clearPersistedSession();
    } catch (error) {
      globalThis.console.warn('[SupabaseAuthService] clearPersistedSession failed:', error);
    }
  }

  async resetLoginSession(): Promise<void> {
    this.clearKickAuthTimeout();
    this.kickAuthPending = false;
    await this.kickFlow.cancelActiveKickOAuthAttempt('USER_RESET', 'Tentativa de login cancelada pelo usuário.');
    try {
      await this.client.auth.signOut();
    } catch {
      // ignora falhas locais de sign-out para não bloquear recuperação.
    }
    await this.kickFlow.clearPersistedSession();
  }

  async refreshSession(): Promise<void> {
    const { data } = await this.client.auth.getSession();
    if (!data.session) return;

    const userId = data.session.user.id;
    await refreshKickToken(this.client, userId);
  }

  async getSession(): Promise<AuthSession | null> {
    await this.kickFlow.recoverPendingKickOAuthState();
    const persisted = await this.kickFlow.loadPersistedSession();
    if (this.shouldPreferPersistedSession(persisted)) {
      console.warn('[SESSION] using persisted admin override=true');
      console.warn('[SESSION] authenticated=true');
      return persisted;
    }

    const activeAttempt = await this.kickFlow.getActivePendingAttempt();
    if (activeAttempt) {
      const now = Date.now();
      const createdAtMs = Number(activeAttempt.createdAt ?? 0);
      const updatedAtMs = Number(activeAttempt.updatedAt ?? createdAtMs);
      const ageMs = Number.isFinite(createdAtMs) && createdAtMs > 0 ? now - createdAtMs : 0;
      const idleMs = Number.isFinite(updatedAtMs) && updatedAtMs > 0 ? now - updatedAtMs : 0;

      // Only auto-cancel attempts that are truly stale. Fresh attempts may be
      // in progress while renderer/state bootstrap calls getSession().
      const isOrphanPending =
        activeAttempt.status === 'PENDING' &&
        !activeAttempt.callbackReceived &&
        !activeAttempt.codePresent &&
        ageMs > 120_000 &&
        idleMs > 60_000;

      if (isOrphanPending) {
        await this.kickFlow.cancelActiveKickOAuthAttempt(
          'STARTUP_STALE_ATTEMPT',
          'Tentativa anterior foi encerrada automaticamente ao iniciar o app.'
        );
        this.kickAuthPending = false;
        this.clearKickAuthTimeout();
      } else {
        this.kickAuthPending = true;
        this.startKickAuthTimeout(new Date(activeAttempt.expiresAt).toISOString());
      }
    } else {
      this.kickAuthPending = false;
      this.clearKickAuthTimeout();
    }

    console.warn('[SESSION] restoring');
    const { data } = await this.client.auth.getSession();
    if (data.session) {
      console.warn('[SESSION] token found=true');
      console.warn('[SESSION] refresh success=true');
      const session = await loadAuthSession(this.sessionClient, data.session.user.id, data.session.user.email ?? '');
      if (this.shouldPreferPersistedSession(persisted)) {
        return persisted;
      }
      if (!(await this.ensureKickScopesOrRequestReauth(session.userId))) {
        return null;
      }
      return session;
    }

    console.warn('[SESSION] token found=false');
    console.warn('[SESSION] refresh success=false');
    if (persisted && !(await this.ensureKickScopesOrRequestReauth(persisted.userId))) {
      return null;
    }
    console.warn(`[SESSION] authenticated=${Boolean(persisted)}`);
    return persisted;
  }

  onSessionChange(callback: (session: AuthSession | null) => void): () => void {
    this.sessionListeners.add(callback);

    const { data } = this.client.auth.onAuthStateChange((_event, authSession) => {
      void this.kickFlow.loadPersistedSession().then((persisted) => {
        if (this.shouldPreferPersistedSession(persisted)) {
          this.sessionListeners.forEach((listener) => listener(persisted));
          return;
        }

      if (!authSession) {
          if (persisted) {
            this.sessionListeners.forEach((listener) => listener(persisted));
            return;
          }
          this.sessionListeners.forEach((listener) => listener(null));
        return;
      }
      void loadAuthSession(this.sessionClient, authSession.user.id, authSession.user.email ?? '')
        .then(async (session) => {
          if (this.shouldPreferPersistedSession(persisted)) {
            this.sessionListeners.forEach((listener) => listener(persisted));
            return;
          }
          if (!(await this.ensureKickScopesOrRequestReauth(session.userId))) {
            this.sessionListeners.forEach((listener) => listener(null));
            return;
          }
          this.sessionListeners.forEach((listener) => listener(session));
        })
        .catch(() => this.sessionListeners.forEach((listener) => listener(null)));
      }).catch(() => {
        if (!authSession) {
          this.sessionListeners.forEach((listener) => listener(null));
          return;
        }
        void loadAuthSession(this.sessionClient, authSession.user.id, authSession.user.email ?? '')
          .then((session) => this.sessionListeners.forEach((listener) => listener(session)))
          .catch(() => this.sessionListeners.forEach((listener) => listener(null)));
      });
    });

    return () => {
      this.sessionListeners.delete(callback);
      data.subscription.unsubscribe();
    };
  }

  // Traduz as mensagens mais comuns do Supabase Auth para PT-BR; demais mensagens passam direto.
  private translateError(message: string | undefined): string | null {
    if (!message) return null;
    if (message.trim() === '{}' || message.trim().length === 0) {
      return 'Servidor temporariamente indisponível. Tente novamente em alguns minutos.';
    }
    if (isTransientInfraErrorMessage(message)) {
      return 'Servidor temporariamente indisponível. Tente novamente em alguns minutos.';
    }
    if (message.includes('Invalid login credentials')) return 'Email ou senha incorretos.';
    if (message.includes('User already registered')) return 'Já existe uma conta com este email.';
    if (message.toLowerCase().includes('invite')) return 'Código de convite inválido ou já utilizado.';
    return message;
  }

  private resolveSessionClient() {
    try {
      return getSupabaseAdminClient();
    } catch {
      return this.client;
    }
  }

  private startKickAuthTimeout(expiresAtIso?: string): void {
    this.clearKickAuthTimeout();

    let timeoutMs = SupabaseAuthService.AUTH_CALLBACK_TIMEOUT_MS;
    if (typeof expiresAtIso === 'string' && expiresAtIso.length > 0) {
      const expiresAtMs = new Date(expiresAtIso).getTime();
      if (Number.isFinite(expiresAtMs)) {
        timeoutMs = Math.max(60_000, Math.min(SupabaseAuthService.AUTH_CALLBACK_TIMEOUT_MS, (expiresAtMs - Date.now()) + 180_000));
      }
    }

    this.kickAuthTimeout = setTimeout(() => {
      this.oauthErrorListeners.forEach((listener) => listener(this.mapAuthError(new Error('CALLBACK_TIMEOUT_SOFT'))));
    }, timeoutMs);
  }

  private clearKickAuthTimeout(): void {
    if (!this.kickAuthTimeout) return;
    clearTimeout(this.kickAuthTimeout);
    this.kickAuthTimeout = null;
  }

  private mapAuthError(error: unknown): string {
    const serialized = serializeError(error);
    const message = serialized.message;
    const lowerMessage = message.toLowerCase();

    if (message.includes('OAUTH_CODE_MISSING')) return 'A Kick não retornou o código de acesso.';
    if (message.includes('STATE_NOT_FOUND') || message.includes('OAUTH_STATE_INVALID')) {
      return 'A tentativa de login expirou.';
    }
    if (message.includes('PKCE_VERIFIER_MISSING')) return 'A autorização não pôde ser validada.';
    if (message.includes('MISSING_REQUIRED_SCOPES')) return 'Entre novamente com a Kick para atualizar as permissões.';
    if (message.includes('KICK_USER_READ_SCOPE_MISSING')) return 'A Kick não concedeu permissão para ler seu usuário.';
    if (message.includes('INSUFFICIENT_SCOPE')) return 'Entre novamente com a Kick para ativar a identificação automática da live.';
    if (message.includes('CHANNEL_NOT_FOUND')) return 'Não foi possível localizar seu canal da Kick.';
    if (message.includes('REDIRECT_URI_MISMATCH')) {
      return 'A configuração de retorno da Kick está divergente. Verifique o Redirect URI cadastrado.';
    }
    if (serialized.code === 'TOKEN_EXCHANGE_HTTP_400' || serialized.code === 'TOKEN_EXCHANGE_HTTP_401') {
      return 'A Kick rejeitou o código de autorização. Tente entrar novamente.';
    }
    if (lowerMessage.includes('invalid redirect uri')) {
      return 'Kick retornou erro: invalid redirect uri. Verifique o Redirect URI cadastrado no painel da Kick.';
    }
    if (message.includes('KICK_OAUTH_DENIED')) return 'A autorização foi cancelada na Kick.';
    if (message.includes('TOKEN_EXCHANGE_FAILED') || serialized.code === 'TOKEN_EXCHANGE_FAILED') {
      return 'A Kick não conseguiu concluir a autorização.';
    }
    if (serialized.code === 'KICK_ACCESS_TOKEN_MISSING') {
      return 'A Kick não retornou token de acesso válido.';
    }
    if (serialized.code === 'KICK_USER_REQUEST_FAILED') {
      if (serialized.status === 401) return 'Sua autorização da Kick expirou. Tente novamente.';
      if (serialized.status === 403) return 'A Kick não concedeu permissão para ler seu usuário.';
      return 'A Kick não retornou os dados da conta.';
    }
    if (serialized.code === 'KICK_USER_DATA_EMPTY') {
      return 'A Kick não retornou os dados da conta.';
    }
    if (serialized.code === 'KICK_USER_ID_MISSING' || serialized.code === 'KICK_USER_NAME_MISSING') {
      return 'A resposta do perfil da Kick veio incompleta.';
    }
    if (serialized.code === 'KICK_USER_PARSE_FAILED') {
      return 'A resposta da Kick não pôde ser processada.';
    }
    if (serialized.code === 'KICK_CHANNEL_REQUEST_FAILED') {
      return 'Seu login foi concluído, mas não foi possível carregar o canal.';
    }
    if (serialized.code === 'KICK_CHANNEL_PARSE_FAILED') {
      return 'Seu login foi concluído, mas a resposta do canal da Kick é inválida.';
    }
    if (message.includes('trocar o código por token') || message.includes('trocar o codigo por token')) {
      return 'Não foi possível concluir o login com a Kick.';
    }
    if (message.includes('PROFILE_FETCH_FAILED')) {
      const detailedMessage = message.replace(/^PROFILE_FETCH_FAILED\s*:\s*/i, '').trim();
      const lowerDetail = detailedMessage.toLowerCase();
      const htmlLike = lowerDetail.includes('<!doctype html') || lowerDetail.includes('<html');
      const infraTimeout =
        lowerDetail.includes('522') ||
        lowerDetail.includes('connection timed out') ||
        lowerDetail.includes('cloudflare') ||
        lowerDetail.includes('timeout') ||
        lowerDetail.includes('network') ||
        lowerDetail.includes('fetch');

      if ((htmlLike && infraTimeout) || infraTimeout) {
        return 'Servidor temporariamente indisponível. Tente novamente em alguns minutos.';
      }

      if (detailedMessage.length > 0 && detailedMessage !== message) {
        return detailedMessage;
      }
      return 'Não foi possível carregar o perfil da Kick.';
    }
    if (message.includes('OAUTH_COMPLETED_WITHOUT_SESSION')) return 'O login foi autorizado, mas a sessão não foi criada.';
    if (message.includes('CALLBACK_TIMEOUT_SOFT')) return 'Alguns serviços ainda estão iniciando. Tente novamente agora ou aguarde mais um pouco.';
    if (message.includes('CALLBACK_TIMEOUT') || message.includes('KICK_LOGIN_TIMEOUT')) return 'A autorização demorou mais que o normal. Tente novamente agora.';
    if (message.includes('Já existe uma autorização em andamento')) return 'Já existe uma autorização em andamento.';
    if (message.includes('sessão') || message.includes('session')) return 'Sua sessão precisa ser renovada.';
    if (lowerMessage.includes('network') || lowerMessage.includes('fetch') || lowerMessage.includes('failed to fetch')) {
      return 'Não foi possível conectar ao servidor.';
    }

    if (message.trim().length > 0) {
      return message;
    }

    return 'Não foi possível concluir o login com a Kick.';
  }

  private getDiagnosticsFilePath(): string {
    return path.join(app.getPath('logs'), 'kick-oauth-diagnostics.ndjson');
  }

  private getLatestDiagnosticJsonPath(): string {
    return path.join(app.getPath('logs'), 'oauth-diagnostic.json');
  }

  private getDiagnosticsSequenceFilePath(): string {
    return path.join(app.getPath('userData'), 'kick-oauth-diagnostic-seq.txt');
  }

  private async nextDiagnosticCode(): Promise<string> {
    const sequencePath = this.getDiagnosticsSequenceFilePath();
    await mkdir(path.dirname(sequencePath), { recursive: true });

    let current = 0;
    try {
      const raw = await readFile(sequencePath, 'utf8');
      const parsed = Number.parseInt(raw.trim(), 10);
      if (Number.isFinite(parsed) && parsed > 0) {
        current = parsed;
      }
    } catch {
      current = 0;
    }

    const next = (current + 1) % 1_000_000;
    await writeFile(sequencePath, String(next), 'utf8');
    return `SL-${String(next).padStart(6, '0')}`;
  }

  private mask(value: string | null | undefined, keep = 6): string | null {
    if (!value) return null;
    if (value.length <= keep * 2) return `${value.slice(0, 2)}***${value.slice(-2)}`;
    return `${value.slice(0, keep)}***${value.slice(-keep)}`;
  }

  private toHashPreview(value: string | null | undefined): string | null {
    if (!value) return null;
    return createHash('sha256').update(value).digest('hex').slice(0, 12);
  }

  private async readRuntimeEnvValue(key: string): Promise<string | null> {
    try {
      const runtimeEnvPath = path.join(app.getAppPath(), 'src', 'main', 'generated', 'runtimeEnv.ts');
      const raw = await readFile(runtimeEnvPath, 'utf8');
      const regex = new RegExp(`"${key}"\\s*:\\s*"([^"]*)"`);
      const match = raw.match(regex);
      return match?.[1] ?? null;
    } catch {
      return null;
    }
  }

  private async persistKickDiagnostic(error: SerializedAuthError): Promise<Omit<KickOAuthErrorPayload, 'message'>> {
    const correlationId = randomUUID();
    const diagnosticCode = await this.nextDiagnosticCode();
    const nowIso = new Date().toISOString();

    const details = (error.details && typeof error.details === 'object' ? error.details as Record<string, unknown> : null) ?? null;
    const endpoint = typeof details?.endpoint === 'string' ? details.endpoint : null;
    const method = typeof details?.method === 'string' ? details.method : null;
    const status = typeof error.status === 'number' ? error.status : null;
    const stage = typeof error.code === 'string' ? error.code : 'KICK_AUTH_UNKNOWN_STAGE';
    const responseHeaders =
      details && typeof details.responseHeaders === 'object' && details.responseHeaders !== null
        ? (details.responseHeaders as Record<string, unknown>)
        : null;
    const requestId =
      (typeof responseHeaders?.['x-request-id'] === 'string' ? responseHeaders['x-request-id'] : null) ??
      (typeof responseHeaders?.['x-kick-request-id'] === 'string' ? responseHeaders['x-kick-request-id'] : null) ??
      (typeof responseHeaders?.['cf-ray'] === 'string' ? responseHeaders['cf-ray'] : null);

    const pendingPath = path.join(app.getPath('userData'), 'kick-oauth-pending.json');
    let pending: Record<string, unknown> | null = null;
    try {
      const rawPending = await readFile(pendingPath, 'utf8');
      pending = JSON.parse(rawPending) as Record<string, unknown>;
    } catch {
      pending = null;
    }

    const redirectUri =
      (details?.request && typeof details.request === 'object' && typeof (details.request as Record<string, unknown>).redirect_uri === 'string'
        ? (details.request as Record<string, unknown>).redirect_uri as string
        : null) ??
      (typeof pending?.redirectUri === 'string' ? pending.redirectUri : null) ??
      process.env.KICK_REDIRECT_URI ??
      (await this.readRuntimeEnvValue('KICK_REDIRECT_URI'));

    const stateRaw =
      (details?.request && typeof details.request === 'object' && typeof (details.request as Record<string, unknown>).state === 'string'
        ? (details.request as Record<string, unknown>).state as string
        : null) ??
      (typeof pending?.state === 'string' ? pending.state : null) ??
      null;

    const stateSegments = stateRaw ? stateRaw.split('.') : [];
    const nonceRaw = stateSegments.length >= 2 ? stateSegments[1] ?? null : null;

    const codeChallengeRaw =
      (details?.request && typeof details.request === 'object' && typeof (details.request as Record<string, unknown>).code_challenge === 'string'
        ? (details.request as Record<string, unknown>).code_challenge as string
        : null) ??
      (typeof pending?.codeChallenge === 'string' ? pending.codeChallenge : null) ??
      null;

    const codeRaw =
      (details?.request && typeof details.request === 'object' && typeof (details.request as Record<string, unknown>).code === 'string'
        ? (details.request as Record<string, unknown>).code as string
        : null) ??
      null;

    const pkceRaw =
      (details?.request && typeof details.request === 'object' && typeof (details.request as Record<string, unknown>).code_verifier === 'string'
        ? (details.request as Record<string, unknown>).code_verifier as string
        : null) ??
      (typeof pending?.codeVerifier === 'string' ? pending.codeVerifier : null) ??
      null;

    const requestMasked =
      details && 'request' in details && typeof details.request === 'object' && details.request !== null
        ? ({ ...(details.request as Record<string, unknown>) } as Record<string, unknown>)
        : {};

    if (requestMasked.client_id && typeof requestMasked.client_id === 'string') {
      requestMasked.client_id = this.mask(requestMasked.client_id);
    }
    requestMasked.grant_type = typeof requestMasked.grant_type === 'string' ? requestMasked.grant_type : 'authorization_code';
    requestMasked.code = this.mask(codeRaw);
    requestMasked.redirect_uri = redirectUri;
    requestMasked.state = this.mask(stateRaw);
    requestMasked.nonce = this.mask(nonceRaw);
    requestMasked.code_challenge = this.mask(codeChallengeRaw);
    requestMasked.code_verifier = this.mask(pkceRaw);
    requestMasked.content_type = 'application/x-www-form-urlencoded';

    const payload = {
      time: nowIso,
      appVersion: app.getVersion(),
      correlationId,
      diagnosticCode,
      stage,
      endpoint,
      method,
      status,
      requestId,
      redirectUri,
      state: this.mask(stateRaw),
      nonce: this.mask(nonceRaw),
      code: this.mask(codeRaw),
      codeChallenge: this.mask(codeChallengeRaw),
      pkce: {
        verifierHash12: this.toHashPreview(pkceRaw),
        verifierMasked: this.mask(pkceRaw)
      },
      response: {
        error: typeof error.code === 'string' ? error.code : null,
        errorDescription: error.message,
        body:
          details && 'body' in details
            ? details.body
            : null
      },
      responseHeaders: responseHeaders,
      requestMasked,
      stackTrace: error.stack ?? null
    };

    const filePath = this.getDiagnosticsFilePath();
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeFile(filePath, `${JSON.stringify(payload)}\n`, { encoding: 'utf8', flag: 'a' });
    await writeFile(this.getLatestDiagnosticJsonPath(), JSON.stringify(payload, null, 2), 'utf8');

    return {
      correlationId,
      diagnosticCode,
      diagnosticFilePath: filePath,
      stage,
      endpoint,
      method,
      status,
      requestId,
      redirectUri,
      statePreview: this.mask(stateRaw),
      codeChallengePreview: this.mask(codeChallengeRaw),
      pkcePreview: this.toHashPreview(pkceRaw),
      error: typeof error.code === 'string' ? error.code : null,
      errorDescription: error.message
    };
  }

  private async ensureKickScopesOrRequestReauth(userId: string): Promise<boolean> {
    try {
      const admin = getSupabaseAdminClient();
      const { data, error } = await admin
        .from('kick_accounts')
        .select('granted_scopes')
        .eq('profile_id', userId)
        .maybeSingle();

      if (error) {
        if (error.message.toLowerCase().includes('granted_scopes')) {
          return true;
        }
        return true;
      }

      if (!data) {
        return true;
      }

      const grantedScopes = Array.isArray(data.granted_scopes)
        ? data.granted_scopes.map((item) => String(item))
        : [];

      const hasScopes = hasRequiredKickScopes(grantedScopes);
      console.warn(`[KICK_AUTH] user=${userId} grantedScopes=${grantedScopes.join(',')}`);
      console.warn(`[KICK_AUTH] user=${userId} reauthorizationRequired=${hasScopes ? 'false' : 'true'}`);

      if (hasScopes) {
        await admin
          .from('kick_accounts')
          .update({ reauthorization_required: false, reauthorization_reason: null })
          .eq('profile_id', userId);
        return true;
      }

      const missing = missingRequiredKickScopes(grantedScopes);
      await admin
        .from('kick_accounts')
        .update({
          reauthorization_required: true,
          reauthorization_reason: `missing_scopes:${missing.join(',')}`,
          updated_at: new Date().toISOString()
        })
        .eq('profile_id', userId);

      // Missing optional scopes should not break authentication flow. Keep the
      // user logged in and only flag reauthorization as recommended.
      return true;
    } catch (error) {
      console.warn(
        '[KICK_AUTH] validação de scopes indisponível; mantendo sessão local:',
        error instanceof Error ? error.message : String(error)
      );
      return true;
    }
  }

  private shouldPreferPersistedSession(session: AuthSession | null): boolean {
    return Boolean(session && session.role === 'admin' && session.profile.status === 'approved');
  }
}



