import { createHash, randomUUID } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { app, BrowserWindow, shell } from 'electron';
import type { AuthSession, KickAuthMode, KickOAuthAttemptSnapshot } from '@streamlurk/shared';

import { KickAuthBridge } from './KickAuthBridge';
import { KickOAuthClient, KickOAuthError } from './KickOAuthClient';
import { getKickOAuthConfig, isKickOAuthConfigured } from './kickOAuthConfig';
import { createOAuthState, createPkcePair } from './pkce';
import { hasRequiredKickScopes, missingRequiredKickScopes } from './kickScopes';
import { REQUIRED_KICK_SCOPES } from './kickOAuthConfig';

const OAUTH_ATTEMPT_TIMEOUT_MS = 10 * 60_000;
const DEVICE_FILE_NAME = 'presence-device.json';
const BRIDGE_LOGIN_MAX_ATTEMPTS = 2;
const BRIDGE_LOGIN_RETRY_DELAYS_MS = [500, 1200];
const USE_EMBEDDED_KICK_AUTH = process.env.STREAMLURK_USE_EMBEDDED_KICK_AUTH === 'true';
const IS_KICK_SELFTEST = process.env.STREAMLURK_SELFTEST_KICK_IPC === '1';

function resolveKickAuthLaunchMode(mode?: KickAuthMode): 'embedded' | 'external' {
  if (mode === 'embedded' || mode === 'external') {
    return mode;
  }

  return USE_EMBEDDED_KICK_AUTH ? 'embedded' : 'external';
}

function extractAttemptIdFromState(state: string | null): string | null {
  if (!state) return null;
  const [firstSegment] = state.split('.');
  if (/^[0-9a-fA-F-]{36}$/.test(firstSegment ?? '')) {
    return firstSegment ?? null;
  }
  return null;
}

function hasKickOAuthCallbackParams(navigationUrl: string): boolean {
  try {
    const parsed = new URL(navigationUrl);
    const hashParams = new URLSearchParams(parsed.hash.replace(/^#/, ''));
    const code = parsed.searchParams.get('code') ?? hashParams.get('code');
    const state = parsed.searchParams.get('state') ?? hashParams.get('state');
    return Boolean(code && state);
  } catch {
    return false;
  }
}

function isElectronKickCallback(navigationUrl: string): boolean {
  return navigationUrl.toLowerCase().startsWith('streamlurk://auth/kick/callback');
}

function resolveRedirectUriForDesktop(config: ReturnType<typeof getKickOAuthConfig>): string {
  // Keep the web redirect as default because it is the most broadly
  // compatible option across all user machines and Kick app settings.
  // Electron deep-link redirect remains available via env opt-in.
  const preferElectronRedirect = process.env.STREAMLURK_PREFER_ELECTRON_REDIRECT === 'true';
  if (!preferElectronRedirect) {
    return config.redirectUri;
  }

  const electronRedirect = config.electronRedirectUri?.trim();
  return electronRedirect || config.redirectUri;
}

function resolveAlternateRedirectUri(
  config: ReturnType<typeof getKickOAuthConfig>,
  currentRedirectUri: string
): string | null {
  const electronRedirect = config.electronRedirectUri?.trim();
  const webRedirect = config.redirectUri?.trim();

  if (currentRedirectUri === webRedirect && electronRedirect) {
    return electronRedirect;
  }

  if (currentRedirectUri === electronRedirect && webRedirect) {
    return webRedirect;
  }

  return null;
}

function readOAuthParam(url: URL, key: string): string | null {
  const fromQuery = url.searchParams.get(key);
  if (fromQuery) return fromQuery;

  const hashParams = new URLSearchParams(url.hash.replace(/^#/, ''));
  return hashParams.get(key);
}

type OAuthAttemptStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';

interface PendingAuthorization {
  attemptId: string;
  status: OAuthAttemptStatus;
  deviceId: string;
  state: string;
  codeVerifier: string;
  codeChallenge: string;
  redirectUri: string;
  authorizeUrl: string;
  createdAt: number;
  updatedAt: number;
  expiresAt: number;
  errorCode: string | null;
  errorMessage: string | null;
  callbackReceived: boolean;
  codePresent: boolean;
  statePresent: boolean;
  attemptFound: boolean;
  verifierFound: boolean;
  tokenHttpStatus: number | null;
  accessTokenReceived: boolean;
  kickUserLoaded: boolean;
  streamlurkSessionCreated: boolean;
  sessionId: string | null;
  callbackFingerprint: string | null;
  callbackProcessingStartedAt: number | null;
}

export interface KickStartResult {
  status: 'STARTED' | 'EXISTING_ATTEMPT';
  attemptId: string;
  expiresAt: string;
  authorizeUrl: string;
}

export interface KickStartOptions {
  forceRestart?: boolean;
  authMode?: KickAuthMode;
}

export class KickOAuthFlow {
  private readonly client = new KickOAuthClient();
  private readonly bridge = new KickAuthBridge();
  private pendingAttempt: PendingAuthorization | null = null;
  private authWindow: BrowserWindow | null = null;
  private readonly inflightCallbacks = new Map<string, Promise<AuthSession>>();
  private readonly recentCallbackOutcomes = new Map<string, { completedAt: number; success: boolean }>();

  private get pendingFilePath(): string {
    return path.join(app.getPath('userData'), 'kick-oauth-pending.json');
  }

  private get deviceFilePath(): string {
    return path.join(app.getPath('userData'), DEVICE_FILE_NAME);
  }

  async loadPersistedSession(): Promise<AuthSession | null> {
    return this.bridge.loadPersistedSession();
  }

  async clearPersistedSession(): Promise<void> {
    await this.bridge.clearPersistedSession();
  }

  async start(options?: KickStartOptions): Promise<KickStartResult> {
    if (!isKickOAuthConfigured()) {
      throw new KickOAuthError(
        'KICK_CLIENT_ID não configurado — não é possível entrar com a Kick.'
      );
    }

    const existing = await this.getActivePendingAttempt();
    if (existing) {
      if (this.isOAuthAttemptExpired(existing)) {
        await this.expireKickOAuthAttempt(existing, 'TIMEOUT', 'A tentativa anterior expirou.');
      } else if (
        existing.callbackReceived ||
        existing.codePresent ||
        existing.kickUserLoaded ||
        (existing.streamlurkSessionCreated === false && existing.attemptFound)
      ) {
        await this.cancelKickOAuthAttempt(
          existing,
          'RECOVER_RESTART',
          'Tentativa anterior ficou incompleta após callback; reiniciando automaticamente.'
        );
      } else {
        await this.cancelKickOAuthAttempt(
          existing,
          options?.forceRestart ? 'USER_RESTART' : 'AUTO_RESTART_ACTIVE_ATTEMPT',
          'Tentativa anterior cancelada automaticamente para reiniciar o login.'
        );
      }
    }

    const deviceId = await this.resolveDeviceId();
    const config = getKickOAuthConfig();
    const attemptId = randomUUID();
    const state = createOAuthState(attemptId);
    const { codeVerifier, codeChallenge } = createPkcePair();
    const selectedRedirectUri = resolveRedirectUriForDesktop(config);
    const now = Date.now();
    const authorizeUrl = this.client.buildAuthorizeUrl({
      state,
      codeChallenge,
      redirectUri: selectedRedirectUri
    });

    const pending = {
      attemptId,
      status: 'PENDING' as const,
      deviceId,
      state,
      codeVerifier,
      codeChallenge,
      redirectUri: selectedRedirectUri,
      authorizeUrl,
      createdAt: now,
      updatedAt: now,
      expiresAt: now + OAUTH_ATTEMPT_TIMEOUT_MS,
      errorCode: null,
      errorMessage: null,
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
      callbackFingerprint: null,
      callbackProcessingStartedAt: null
    };
    this.pendingAttempt = pending;
    await this.persistPendingAttempt(pending);

    console.warn(`[KICK_AUTH] attemptId=${pending.attemptId}`);
    console.warn('[KICK_AUTH] attempt status=PENDING');
    console.warn('[KICK_LOGIN] attemptId=' + pending.attemptId);
    console.warn('[KICK_LOGIN] stateIssued=true');
    console.warn('[KICK_LOGIN] pollingStatus=PENDING');

    const parsedAuthorize = new URL(authorizeUrl);
    const parsedRedirect = parsedAuthorize.searchParams.get('redirect_uri');
    const finalScopes = parsedAuthorize.searchParams.get('scope') ?? '';
    console.warn(`[KICK_AUTH] requestedScopes=${REQUIRED_KICK_SCOPES.join(',')}`);
    console.warn('[AUTH] login requested');
    console.warn(`[AUTH] authorizeUrl=${authorizeUrl}`);
    console.warn(`[AUTH] redirectUri=${parsedRedirect ?? '(missing)'}`);
    console.warn(`[KICK_AUTH] finalAuthorizeUrl=${authorizeUrl}`);
    console.warn(`[KICK_AUTH] finalScopes=${finalScopes}`);

    try {
      if (!app.isDefaultProtocolClient('streamlurk')) {
        app.setAsDefaultProtocolClient('streamlurk');
      }
    } catch (error) {
      console.warn('[KICK_AUTH] protocol re-register skipped:', error instanceof Error ? error.message : String(error));
    }

    const launchMode = resolveKickAuthLaunchMode(options?.authMode);
    console.warn(`[KICK_AUTH] launchMode=${launchMode}`);

    if (IS_KICK_SELFTEST) {
      console.warn('[KICK_AUTH] selftest mode=true; browser launch skipped');
      console.warn('[KICK_AUTH] waiting callback');
      console.warn('[KICK_LOGIN] browserOpened=true');
      return {
        status: 'STARTED',
        attemptId: pending.attemptId,
        expiresAt: new Date(pending.expiresAt).toISOString(),
        authorizeUrl
      };
    }

    if (launchMode === 'embedded') {
      void this.openAuthWindow(authorizeUrl, selectedRedirectUri, {
        state,
        codeChallenge
      });
    } else {
      void shell.openExternal(authorizeUrl).catch((error) => {
        console.warn('[KICK_AUTH] external browser open failed; falling back to embedded auth window');
        console.warn('[KICK_AUTH] external browser error:', error instanceof Error ? error.message : String(error));
        void this.openAuthWindow(authorizeUrl, selectedRedirectUri, {
          state,
          codeChallenge
        });
      });
    }
    console.warn('[AUTH] browser opened');
    console.warn('[KICK_AUTH] browser opened');
    console.warn('[KICK_AUTH] waiting callback');
    console.warn('[KICK_LOGIN] browserOpened=true');

    return {
      status: 'STARTED',
      attemptId: pending.attemptId,
      expiresAt: new Date(pending.expiresAt).toISOString(),
      authorizeUrl
    };
  }

  /** Chamado pelo protocol handler quando streamlurk://auth/kick/callback chega. */
  async handleCallback(callbackUrl: string): Promise<AuthSession> {
    const url = new URL(callbackUrl);

    const oauthError = readOAuthParam(url, 'error');
    if (oauthError) {
      const oauthMessage =
        readOAuthParam(url, 'error_description') ?? `Autorização negada pela Kick (${oauthError}).`;
      await this.cancelActiveKickOAuthAttempt('OAUTH_DENIED', oauthMessage);
      console.error(`[KICK_AUTH] failed code=OAUTH_DENIED message=${oauthMessage}`);
      throw new KickOAuthError(oauthMessage);
    }

    const code = readOAuthParam(url, 'code');
    const state = readOAuthParam(url, 'state');
    console.warn('[AUTH] callback received');
    console.warn('[DEEP_LINK] received=streamlurk://auth/kick/callback');
    console.warn('[KICK_CALLBACK] received=true');
    console.warn(`[AUTH] code received=${Boolean(code)}`);
    console.warn('[KICK_CALLBACK] codePresent=' + String(Boolean(code)));
    console.warn('[KICK_CALLBACK] statePresent=' + String(Boolean(state)));

    if (!code) {
      await this.cancelActiveKickOAuthAttempt('OAUTH_CODE_MISSING', 'A Kick não retornou o código de acesso.');
      console.error('[KICK_AUTH] failed code=OAUTH_CODE_MISSING message=A Kick não retornou o código de acesso.');
      throw new KickOAuthError('OAUTH_CODE_MISSING');
    }

    if (!state) {
      await this.cancelActiveKickOAuthAttempt('OAUTH_STATE_INVALID', 'A validação do login expirou. Tente novamente.');
      console.error('[KICK_AUTH] failed code=OAUTH_STATE_INVALID message=A validação do login expirou.');
      throw new KickOAuthError('OAUTH_STATE_INVALID');
    }

    const callbackFingerprint = createHash('sha256').update(`${code}::${state}`).digest('hex');
    const previousOutcome = this.recentCallbackOutcomes.get(callbackFingerprint);
    if (previousOutcome?.success) {
      const persistedSession = await this.bridge.loadPersistedSession();
      if (persistedSession) {
        console.warn('[KICK_CALLBACK] duplicate callback ignored after successful exchange');
        return persistedSession;
      }
    }

    const inflight = this.inflightCallbacks.get(callbackFingerprint);
    if (inflight) {
      console.warn('[KICK_CALLBACK] duplicate callback joined inflight processing');
      return inflight;
    }

    const promise = this.handleCallbackInternal(url, code, state, callbackFingerprint);
    this.inflightCallbacks.set(callbackFingerprint, promise);

    try {
      const session = await promise;
      this.recentCallbackOutcomes.set(callbackFingerprint, { completedAt: Date.now(), success: true });
      return session;
    } catch (error) {
      this.recentCallbackOutcomes.set(callbackFingerprint, { completedAt: Date.now(), success: false });
      throw error;
    } finally {
      this.inflightCallbacks.delete(callbackFingerprint);
      for (const [fingerprint, outcome] of this.recentCallbackOutcomes.entries()) {
        if (Date.now() - outcome.completedAt > 10 * 60_000) {
          this.recentCallbackOutcomes.delete(fingerprint);
        }
      }
    }
  }

  private async handleCallbackInternal(
    url: URL,
    code: string,
    state: string,
    callbackFingerprint: string
  ): Promise<AuthSession> {
    const callbackAttemptId = url.searchParams.get('attemptId') ?? extractAttemptIdFromState(state);
    const pending = await this.findPendingByState(state, callbackAttemptId);

    const stateValid = Boolean(pending);
    console.warn(`[AUTH] state valid=${stateValid}`);
    console.warn('[KICK_CALLBACK] attemptFound=' + String(stateValid));

    if (!pending) {
      await this.cancelActiveKickOAuthAttempt(
        'OAUTH_STATE_INVALID',
        'A validação do login expirou. Gere um novo login com a Kick.'
      );
      console.error('[KICK_AUTH] failed code=OAUTH_STATE_INVALID message=Tentativa não encontrada para o state.');
      throw new KickOAuthError('OAUTH_STATE_INVALID');
    }

    console.warn('[DEEP_LINK] attemptId=' + pending.attemptId);

    pending.callbackReceived = true;
    pending.codePresent = true;
    pending.statePresent = true;
    pending.attemptFound = true;
    pending.verifierFound = typeof pending.codeVerifier === 'string' && pending.codeVerifier.length > 0;
    pending.callbackFingerprint = callbackFingerprint;
    pending.callbackProcessingStartedAt = Date.now();
    await this.persistPendingAttempt(pending);
    console.warn('[KICK_CALLBACK] verifierFound=' + String(pending.verifierFound));

    if (!pending.verifierFound) {
      await this.failKickOAuthAttempt(pending, 'PKCE_VERIFIER_MISSING', 'A autorização não pôde ser validada.');
      throw new KickOAuthError('PKCE_VERIFIER_MISSING');
    }

    if (this.isOAuthAttemptExpired(pending)) {
      await this.expireKickOAuthAttempt(pending, 'TIMEOUT', 'A tentativa anterior expirou.');
      console.error('[KICK_AUTH] failed code=TIMEOUT message=A tentativa anterior expirou.');
      throw new KickOAuthError('OAUTH_STATE_INVALID');
    }

    console.warn('[AUTH] exchanging code');
    let tokens;
    try {
      tokens = await this.client.exchangeCodeForToken({
        code,
        codeVerifier: pending.codeVerifier,
        redirectUri: pending.redirectUri,
        correlationId: pending.attemptId
      });
      pending.tokenHttpStatus = tokens.tokenHttpStatus;
      pending.accessTokenReceived = Boolean(tokens.accessToken);
      await this.persistPendingAttempt(pending);
      console.warn('[KICK_CALLBACK] tokenHttpStatus=' + String(tokens.tokenHttpStatus));
      console.warn('[KICK_CALLBACK] accessTokenReceived=' + String(Boolean(tokens.accessToken)));
    } catch (error) {
      await this.failKickOAuthAttempt(
        pending,
        'TOKEN_EXCHANGE_FAILED',
        error instanceof Error ? error.message : String(error)
      );
      const message = error instanceof Error ? error.message : String(error);
      console.error(`[KICK_AUTH] failed code=TOKEN_EXCHANGE_FAILED message=${message}`);
      throw error;
    }

    console.warn('[AUTH] token exchange success=true');
    console.warn(`[KICK_AUTH] requiredScopes=${REQUIRED_KICK_SCOPES.join(',')}`);
    console.warn(`[KICK_AUTH] user=(pending) grantedScopes=${(tokens.grantedScopes ?? []).join(',')}`);

    const grantedScopes = new Set((tokens.grantedScopes ?? []).map((scope) => scope.toLowerCase()));
    if (!grantedScopes.has('user:read')) {
      throw new KickOAuthError('KICK_USER_READ_SCOPE_MISSING');
    }

    if (!hasRequiredKickScopes(tokens.grantedScopes)) {
      console.warn(
        `[KICK_AUTH] user=(pending) reauthorizationRequired=true missing=${missingRequiredKickScopes(tokens.grantedScopes).join(',')}`
      );
    }

    let profile: Awaited<ReturnType<KickOAuthClient['loadAuthenticatedKickUser']>> | null = null;
    let channel: Awaited<ReturnType<KickOAuthClient['loadKickChannel']>> | null = null;
    try {
      profile = await this.client.loadAuthenticatedKickUser(tokens.accessToken);
      console.warn('[AUTH] user profile loaded=true');
      console.warn(`[KICK_USER] kickUserId=${profile.kickUserId}`);
      pending.kickUserLoaded = true;
      await this.persistPendingAttempt(pending);
      console.warn('[KICK_CALLBACK] kickUserLoaded=true');

      try {
        channel = await this.client.loadKickChannel({
          accessToken: tokens.accessToken,
          kickUserId: profile.kickUserId,
          storedChannelId: null,
          storedChannelSlug: profile.kickUsername,
          fallbackUsername: profile.kickUsername
        });
      } catch (channelError) {
        console.warn('[KICK_CHANNEL] channel loaded=false', channelError instanceof Error ? channelError.message : String(channelError));
      }

      const session = await this.completeLoginWithRetry(profile, tokens, channel);
      pending.streamlurkSessionCreated = true;
      pending.sessionId = session.userId;
      await this.persistPendingAttempt(pending);
      console.warn('[KICK_CALLBACK] streamlurkSessionCreated=true');
      console.warn(`[KICK_AUTH] user=${session.userId} grantedScopes=${(tokens.grantedScopes ?? []).join(',')}`);
      console.warn('[KICK_AUTH] user=' + session.userId + ' reauthorizationRequired=false');
      console.warn('[KICK_AUTH] attempt status=COMPLETED');
      console.warn('[DEEP_LINK] attemptStatus=COMPLETED');
      console.warn('[KICK_AUTH] session received');
      console.warn('[SESSION] received=true');
      console.warn('[AUTH] session saved=true');
      console.warn('[SESSION] persisted=true');
      await this.completeKickOAuthAttempt(pending);
      console.warn('[KICK_CALLBACK] attemptCompleted=true');
      return session;
    } catch (error) {
      console.warn('[AUTH] user profile loaded=false');
      const message = error instanceof Error ? error.message : String(error);
      const lower = message.toLowerCase();
      const transientFailure =
        lower.includes('522') ||
        lower.includes('timeout') ||
        lower.includes('timed out') ||
        lower.includes('network') ||
        lower.includes('fetch') ||
        lower.includes('connection timed out') ||
        lower.includes('cloudflare') ||
        lower.includes('temporariamente indispon') ||
        lower.includes('supabase_timeout') ||
        lower.includes('html_error_response') ||
        lower.includes('request_timeout');

      if (transientFailure && profile) {
        const recoveredSession = await this.bridge.loadPersistedSession();
        if (recoveredSession && recoveredSession.kickAccount?.kickUserId === profile.kickUserId) {
          pending.streamlurkSessionCreated = true;
          pending.sessionId = recoveredSession.userId;
          await this.persistPendingAttempt(pending);
          await this.completeKickOAuthAttempt(pending);
          console.warn('[KICK_AUTH] sessão restaurada do cache local após falha transitória.');
          return recoveredSession;
        }

        const emergencySession = await this.bridge.ensureEmergencyLocalSession(profile, tokens, channel);
        pending.streamlurkSessionCreated = true;
        pending.sessionId = emergencySession.userId;
        await this.persistPendingAttempt(pending);
        await this.completeKickOAuthAttempt(pending);
        console.warn('[KICK_AUTH] sessão local de emergência criada após falha transitória.');
        return emergencySession;
      }

      if (profile) {
        try {
          const emergencySession = await this.bridge.ensureEmergencyLocalSession(profile, tokens, channel);
          pending.streamlurkSessionCreated = true;
          pending.sessionId = emergencySession.userId;
          await this.persistPendingAttempt(pending);
          await this.completeKickOAuthAttempt(pending);
          console.warn('[KICK_AUTH] sessão local de emergência criada após falha de finalização.');
          return emergencySession;
        } catch (emergencyError) {
          console.warn(
            '[KICK_AUTH] falha ao criar sessão local de emergência:',
            emergencyError instanceof Error ? emergencyError.message : String(emergencyError)
          );
        }
      }

      await this.failKickOAuthAttempt(pending, 'PROFILE_FETCH_FAILED', message);
      console.error(`[KICK_AUTH] failed code=PROFILE_FETCH_FAILED message=${message}`);
      if (error instanceof KickOAuthError) {
        throw error;
      }
      throw new KickOAuthError(`PROFILE_FETCH_FAILED: ${message}`);
    }
  }

  private async completeLoginWithRetry(
    profile: Parameters<KickAuthBridge['completeLogin']>[0],
    tokens: Parameters<KickAuthBridge['completeLogin']>[1],
    channel: Parameters<KickAuthBridge['completeLogin']>[2]
  ): Promise<AuthSession> {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= BRIDGE_LOGIN_MAX_ATTEMPTS; attempt += 1) {
      try {
        return await this.bridge.completeLogin(profile, tokens, channel);
      } catch (error) {
        lastError = error;
        const message = (error instanceof Error ? error.message : String(error)).toLowerCase();
        const transient =
          message.includes('522') ||
          message.includes('timeout') ||
          message.includes('timed out') ||
          message.includes('network') ||
          message.includes('fetch') ||
          message.includes('connection timed out') ||
          message.includes('cloudflare') ||
          message.includes('temporariamente indispon') ||
          message.includes('supabase_timeout') ||
          message.includes('html_error_response') ||
          message.includes('request_timeout') ||
          message.includes('prepare') ||
          message.includes('{}');

        if (!transient || attempt >= BRIDGE_LOGIN_MAX_ATTEMPTS) {
          break;
        }

        const waitMs = BRIDGE_LOGIN_RETRY_DELAYS_MS[attempt - 1] ?? BRIDGE_LOGIN_RETRY_DELAYS_MS.at(-1) ?? 1000;
        console.warn(
          `[KICK_AUTH] bridge completeLogin tentativa ${attempt} falhou; retry em ${waitMs}ms: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        await new Promise((resolve) => setTimeout(resolve, waitMs));
      }
    }

    throw (lastError instanceof Error ? lastError : new Error(String(lastError)));
  }

  async recoverPendingKickOAuthState(): Promise<void> {
    const active = await this.getActivePendingAttempt();
    if (!active) {
      return;
    }

    if (this.isOAuthAttemptExpired(active)) {
      await this.expireKickOAuthAttempt(active, 'TIMEOUT', 'A tentativa anterior expirou.');
      return;
    }

    if (
      active.callbackReceived &&
      active.codePresent &&
      active.kickUserLoaded &&
      !active.streamlurkSessionCreated
    ) {
      await this.cancelKickOAuthAttempt(
        active,
        'RECOVER_RESTART',
        'Tentativa anterior ficou incompleta após callback; reiniciando automaticamente.'
      );
      return;
    }

    this.pendingAttempt = active;
  }

  async getActivePendingAttempt(): Promise<PendingAuthorization | null> {
    if (this.pendingAttempt && this.pendingAttempt.status === 'PENDING') {
      return this.pendingAttempt;
    }

    const persisted = await this.loadPersistedPendingAttempt();
    if (!persisted || persisted.status !== 'PENDING') {
      return null;
    }

    this.pendingAttempt = persisted;
    return persisted;
  }

  async getAttemptSnapshot(attemptId: string): Promise<KickOAuthAttemptSnapshot> {
    const persisted = await this.loadPersistedPendingAttempt();
    if (!persisted || persisted.attemptId !== attemptId) {
      throw new KickOAuthError('STATE_NOT_FOUND');
    }

    let session: AuthSession | null = null;
    if (persisted.status === 'COMPLETED') {
      session = await this.bridge.loadPersistedSession();
    }

    return {
      attemptId: persisted.attemptId,
      status: persisted.status,
      errorCode: persisted.errorCode,
      errorMessage: persisted.errorMessage,
      expiresAt: new Date(persisted.expiresAt).toISOString(),
      updatedAt: new Date(persisted.updatedAt).toISOString(),
      state: persisted.state,
      callbackReceived: persisted.callbackReceived,
      codePresent: persisted.codePresent,
      statePresent: persisted.statePresent,
      attemptFound: persisted.attemptFound,
      verifierFound: persisted.verifierFound,
      tokenHttpStatus: persisted.tokenHttpStatus,
      accessTokenReceived: persisted.accessTokenReceived,
      kickUserLoaded: persisted.kickUserLoaded,
      streamlurkSessionCreated: persisted.streamlurkSessionCreated,
      sessionId: persisted.sessionId,
      session
    };
  }

  async cancelActiveKickOAuthAttempt(errorCode = 'USER_RESET', errorMessage = 'Tentativa cancelada pelo usuário.'): Promise<void> {
    const active = await this.getActivePendingAttempt();
    if (!active) {
      this.pendingAttempt = null;
      return;
    }

    await this.cancelKickOAuthAttempt(active, errorCode, errorMessage);
  }

  private isOAuthAttemptExpired(attempt: PendingAuthorization): boolean {
    const expiresAt = Number(attempt.expiresAt);
    if (Number.isFinite(expiresAt) && expiresAt > 0) {
      return Date.now() >= expiresAt;
    }

    const createdAt = Number(attempt.createdAt);
    return !Number.isFinite(createdAt) || Date.now() - createdAt > OAUTH_ATTEMPT_TIMEOUT_MS;
  }

  private async findPendingByState(state: string, callbackAttemptId?: string | null): Promise<PendingAuthorization | null> {
    const active = await this.getActivePendingAttempt();
    if (!active) {
      return null;
    }

    const normalizedIncoming = state.trim();
    const normalizedActive = active.state.trim();
    const stateAttemptId = extractAttemptIdFromState(normalizedIncoming);
    const incomingAttemptId = callbackAttemptId ?? stateAttemptId;

    if (!incomingAttemptId || incomingAttemptId !== active.attemptId) {
      return null;
    }

    if (normalizedActive !== normalizedIncoming) {
      return null;
    }

    return active;
  }

  private async persistPendingAttempt(entry: PendingAuthorization): Promise<void> {
    await mkdir(path.dirname(this.pendingFilePath), { recursive: true });
    await writeFile(this.pendingFilePath, JSON.stringify(entry), 'utf8');
  }

  private async loadPersistedPendingAttempt(): Promise<PendingAuthorization | null> {
    try {
      const raw = await readFile(this.pendingFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PendingAuthorization>;
      const status: OAuthAttemptStatus =
        parsed.status === 'PENDING' ||
        parsed.status === 'COMPLETED' ||
        parsed.status === 'FAILED' ||
        parsed.status === 'CANCELLED' ||
        parsed.status === 'EXPIRED'
          ? parsed.status
          : 'PENDING';

      if (
        typeof parsed.state !== 'string' ||
        typeof parsed.createdAt !== 'number'
      ) {
        return null;
      }

      if (status === 'PENDING' && typeof parsed.codeVerifier !== 'string') {
        return null;
      }

      const config = getKickOAuthConfig();
      const deviceId = typeof parsed.deviceId === 'string' && parsed.deviceId.trim().length > 0
        ? parsed.deviceId
        : await this.resolveDeviceId();

      const codeChallenge =
        typeof parsed.codeChallenge === 'string' && parsed.codeChallenge.trim().length > 0
          ? parsed.codeChallenge
          : this.deriveCodeChallenge(parsed.codeVerifier);

      const parsedRedirectUri = typeof parsed.redirectUri === 'string' ? parsed.redirectUri : config.redirectUri;
      const authorizeUrl =
        typeof parsed.authorizeUrl === 'string' && parsed.authorizeUrl.trim().length > 0
          ? parsed.authorizeUrl
          : this.client.buildAuthorizeUrl({
              state: parsed.state,
              codeChallenge,
              redirectUri: parsedRedirectUri
            });

      const attemptId = typeof parsed.attemptId === 'string' && parsed.attemptId.trim().length > 0
        ? parsed.attemptId
        : randomUUID();

      const updatedAt = typeof parsed.updatedAt === 'number' ? parsed.updatedAt : parsed.createdAt;
      const expiresAt =
        typeof parsed.expiresAt === 'number' && Number.isFinite(parsed.expiresAt)
          ? parsed.expiresAt
          : parsed.createdAt + OAUTH_ATTEMPT_TIMEOUT_MS;

      return {
        attemptId,
        status,
        deviceId,
        state: parsed.state,
        codeVerifier: typeof parsed.codeVerifier === 'string' ? parsed.codeVerifier : '',
        codeChallenge,
        redirectUri: parsedRedirectUri,
        authorizeUrl,
        createdAt: parsed.createdAt,
        updatedAt,
        expiresAt,
        errorCode: typeof parsed.errorCode === 'string' ? parsed.errorCode : null,
        errorMessage: typeof parsed.errorMessage === 'string' ? parsed.errorMessage : null,
        callbackReceived: parsed.callbackReceived === true,
        codePresent: parsed.codePresent === true,
        statePresent: parsed.statePresent === true,
        attemptFound: parsed.attemptFound === true,
        verifierFound: parsed.verifierFound === true,
        tokenHttpStatus: typeof parsed.tokenHttpStatus === 'number' ? parsed.tokenHttpStatus : null,
        accessTokenReceived: parsed.accessTokenReceived === true,
        kickUserLoaded: parsed.kickUserLoaded === true,
        streamlurkSessionCreated: parsed.streamlurkSessionCreated === true,
        sessionId: typeof parsed.sessionId === 'string' ? parsed.sessionId : null,
        callbackFingerprint: typeof parsed.callbackFingerprint === 'string' ? parsed.callbackFingerprint : null,
        callbackProcessingStartedAt:
          typeof parsed.callbackProcessingStartedAt === 'number' ? parsed.callbackProcessingStartedAt : null
      };
    } catch {
      return null;
    }
  }

  private async resolveDeviceId(): Promise<string> {
    await mkdir(path.dirname(this.deviceFilePath), { recursive: true });
    try {
      const raw = await readFile(this.deviceFilePath, 'utf8');
      const parsed = JSON.parse(raw) as { deviceId?: string };
      if (typeof parsed.deviceId === 'string' && parsed.deviceId.trim().length > 0) {
        return parsed.deviceId;
      }
    } catch {
      // Sem arquivo anterior.
    }

    const deviceId = randomUUID();
    await writeFile(this.deviceFilePath, JSON.stringify({ deviceId }, null, 2), 'utf8');
    return deviceId;
  }

  private deriveCodeChallenge(codeVerifier: string): string {
    return createHash('sha256')
      .update(codeVerifier)
      .digest('base64')
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
  }

  private async completeKickOAuthAttempt(attempt: PendingAuthorization): Promise<void> {
    const updated: PendingAuthorization = {
      ...attempt,
      status: 'COMPLETED',
      updatedAt: Date.now(),
      errorCode: null,
      errorMessage: null,
      codeVerifier: '',
      callbackProcessingStartedAt: null
    };
    this.pendingAttempt = null;
    await this.persistPendingAttempt(updated);
    this.closeAuthWindow();
  }

  private async failKickOAuthAttempt(
    attempt: PendingAuthorization,
    errorCode: string,
    errorMessage: string
  ): Promise<void> {
    const updated: PendingAuthorization = {
      ...attempt,
      status: 'FAILED',
      updatedAt: Date.now(),
      errorCode,
      errorMessage,
      codeVerifier: '',
      callbackProcessingStartedAt: null
    };
    this.pendingAttempt = null;
    await this.persistPendingAttempt(updated);
    this.closeAuthWindow();
  }

  private async cancelKickOAuthAttempt(
    attempt: PendingAuthorization,
    errorCode: string,
    errorMessage: string
  ): Promise<void> {
    const updated: PendingAuthorization = {
      ...attempt,
      status: 'CANCELLED',
      updatedAt: Date.now(),
      errorCode,
      errorMessage,
      codeVerifier: '',
      callbackProcessingStartedAt: null
    };
    this.pendingAttempt = null;
    await this.persistPendingAttempt(updated);
  }

  private async expireKickOAuthAttempt(
    attempt: PendingAuthorization,
    errorCode: string,
    errorMessage: string
  ): Promise<void> {
    const updated: PendingAuthorization = {
      ...attempt,
      status: 'EXPIRED',
      updatedAt: Date.now(),
      errorCode,
      errorMessage,
      codeVerifier: '',
      callbackProcessingStartedAt: null
    };
    this.pendingAttempt = null;
    await this.persistPendingAttempt(updated);
    this.closeAuthWindow();
  }

  private closeAuthWindow(): void {
    if (this.authWindow && !this.authWindow.isDestroyed()) {
      this.authWindow.close();
    }

    this.authWindow = null;
  }

  private async openAuthWindow(
    authorizeUrl: string,
    redirectUri: string,
    options?: { state?: string; codeChallenge?: string }
  ): Promise<void> {
    this.closeAuthWindow();

    const window = new BrowserWindow({
      width: 560,
      height: 780,
      minWidth: 520,
      minHeight: 640,
      autoHideMenuBar: true,
      title: 'Autorizar com Kick',
      webPreferences: {
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    });

    this.authWindow = window;
  let callbackProcessed = false;

    const autoAcceptScript = `
      (() => {
        const matchers = ['permitir acesso', 'allow access', 'authorize', 'autorizar'];
        const clickConsent = () => {
          const candidates = Array.from(document.querySelectorAll('button, input[type="submit"], a[role="button"], [role="button"]'));
          for (const element of candidates) {
            const text = String((element.innerText || element.value || element.getAttribute('aria-label') || '')).trim().toLowerCase();
            if (!text) continue;
            if (!matchers.some((matcher) => text.includes(matcher))) continue;
            const checkbox = document.querySelector('input[type="checkbox"]');
            if (checkbox && !checkbox.checked) {
              checkbox.click();
            }
            if (typeof element.click === 'function') {
              element.click();
              return true;
            }
          }
          return false;
        };

        const run = () => {
          if (location.hostname !== 'id.kick.com') {
            return;
          }

          if (clickConsent()) {
            return;
          }

          const observer = new MutationObserver(() => {
            if (clickConsent()) {
              observer.disconnect();
            }
          });
          observer.observe(document.documentElement, { subtree: true, childList: true, attributes: true });
          setTimeout(() => observer.disconnect(), 120000);
        };

        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', run, { once: true });
        } else {
          run();
        }
      })();
    `;

    const executeConsentAutomation = (): void => {
      if (window.isDestroyed()) {
        return;
      }

      void window.webContents.executeJavaScript(autoAcceptScript, true).catch((error) => {
        console.warn('[KICK_AUTH] consent automation failed:', error instanceof Error ? error.message : String(error));
      });
    };

    let switchedRedirectOnce = false;

    window.webContents.on('did-finish-load', () => {
      executeConsentAutomation();

      // Some machines/providers render a generic 400 in embedded auth windows.
      // Fallback to the user's default browser to complete OAuth reliably.
      const title = window.webContents.getTitle();
      if (!title || callbackProcessed) {
        return;
      }

      const normalizedTitle = title.trim().toLowerCase();
      if (normalizedTitle === '400 bad request' || normalizedTitle.includes('bad request')) {
        const config = getKickOAuthConfig();
        const alternateRedirect = resolveAlternateRedirectUri(config, redirectUri);

        if (!switchedRedirectOnce && alternateRedirect && options?.state && options?.codeChallenge) {
          switchedRedirectOnce = true;
          const alternateAuthorizeUrl = this.client.buildAuthorizeUrl({
            state: options.state,
            codeChallenge: options.codeChallenge,
            redirectUri: alternateRedirect
          });

          console.warn('[KICK_AUTH] embedded auth returned 400; switching redirect URI fallback');

          if (this.pendingAttempt && this.pendingAttempt.status === 'PENDING') {
            this.pendingAttempt = {
              ...this.pendingAttempt,
              redirectUri: alternateRedirect,
              authorizeUrl: alternateAuthorizeUrl,
              updatedAt: Date.now()
            };
            void this.persistPendingAttempt(this.pendingAttempt);
          }

          void window.loadURL(alternateAuthorizeUrl).catch((error) => {
            console.warn('[KICK_AUTH] redirect fallback load failed:', error instanceof Error ? error.message : String(error));
          });
          return;
        }

        console.warn('[KICK_AUTH] embedded auth returned 400; falling back to external browser');
        callbackProcessed = true;
        void shell.openExternal(authorizeUrl);
        this.closeAuthWindow();
      }
    });
    const handleRedirect = (navigationUrl: string): void => {
      if (callbackProcessed) {
        return;
      }

      const matchesConfiguredRedirect = navigationUrl.startsWith(redirectUri);
      const matchesElectronRedirect = isElectronKickCallback(navigationUrl);
      const matchesOAuthParams = hasKickOAuthCallbackParams(navigationUrl);

      if (matchesConfiguredRedirect || matchesElectronRedirect || matchesOAuthParams) {
        callbackProcessed = true;
        void this.handleCallback(navigationUrl).catch((error) => {
          console.warn('[KICK_AUTH] callback processing failed:', error instanceof Error ? error.message : String(error));
        });
        window.close();
        return;
      }

      executeConsentAutomation();
    };

    window.webContents.on('did-navigate', (_event, navigationUrl) => {
      handleRedirect(navigationUrl);
    });
    window.webContents.on('did-start-navigation', (_event, navigationUrl) => {
      handleRedirect(navigationUrl);
    });
    window.webContents.on('did-navigate-in-page', (_event, navigationUrl) => {
      handleRedirect(navigationUrl);
    });
    window.webContents.on('will-redirect', (_event, navigationUrl) => {
      handleRedirect(navigationUrl);
    });
    window.webContents.on('did-fail-load', (_event, code, description, validatedUrl) => {
      const maybeUrl = String(validatedUrl ?? '');
      if (!maybeUrl) {
        return;
      }

      // Custom protocol redirects can fail-load with ERR_UNKNOWN_URL_SCHEME
      // before regular navigation handlers run; still process callback URL.
      if (isElectronKickCallback(maybeUrl) || hasKickOAuthCallbackParams(maybeUrl)) {
        console.warn('[KICK_CALLBACK] captured via did-fail-load', { code, description });
        handleRedirect(maybeUrl);
      }
    });
    window.on('closed', () => {
      if (this.authWindow === window) {
        this.authWindow = null;
      }
    });

    await window.loadURL(authorizeUrl);
    executeConsentAutomation();
    window.show();
    window.focus();
  }
}



