import { randomUUID } from 'node:crypto';

import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession } from '@streamlurk/shared';

import { HttpRequestError, safeFetchJson } from '../http/safeFetchJson';
import { getSupabaseAdminClient, getSupabaseClient } from '../supabase/supabaseClient';
import { loadAuthSession } from '../supabase/loadAuthSession';

import { encryptToken } from './tokenCrypto';
import { KickSessionStore } from './KickSessionStore';
import type { KickTokenResponse, KickUserProfile, NormalizedKickChannel } from './KickOAuthClient';

const KICK_SYNTHETIC_EMAIL_DOMAIN = 'kick.streamlurk.local';
const AUTH_CREATE_MAX_ATTEMPTS = 6;
const AUTH_CREATE_RETRY_DELAYS_MS = [400, 900, 1800, 3500, 6500];
const AUTH_LIST_MAX_ATTEMPTS = 5;
const AUTH_LIST_RETRY_DELAYS_MS = [300, 700, 1500, 3000];
const AUTH_DB_MAX_ATTEMPTS = 5;
const AUTH_DB_RETRY_DELAYS_MS = [350, 900, 1800, 3200];
const DEFAULT_BOOTSTRAP_ADMIN_USERNAMES = new Set(['mugao12']);

function isBootstrapAdminUsername(username: string | null | undefined): boolean {
  const normalized = (username ?? '').trim().toLowerCase();
  if (!normalized) return false;

  const envConfigured = (process.env.STREAMLURK_BOOTSTRAP_ADMIN_USERNAMES ?? '')
    .split(',')
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);

  if (envConfigured.length > 0) {
    return envConfigured.includes(normalized);
  }

  return DEFAULT_BOOTSTRAP_ADMIN_USERNAMES.has(normalized);
}

function serializeError(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack,
      cause: error.cause
    };
  }

  if (typeof error === 'object' && error !== null) {
    const value = error as Record<string, unknown>;
    return {
      name: String(value.name || 'UnknownError'),
      message: String(
        value.message || value.error_description || value.error || value.details || 'Erro desconhecido'
      ),
      code: value.code,
      status: value.status,
      details: value.details,
      hint: value.hint
    };
  }

  return {
    name: 'UnknownError',
    message: String(error || 'Erro desconhecido')
  };
}

function getErrorMessage(error: unknown): string {
  return serializeError(error).message;
}

function normalizeSupabaseErrorMessage(error: unknown): string {
  const serialized = serializeError(error);
  const raw = serialized.message || 'erro desconhecido';
  const lower = raw.toLowerCase();
  const htmlLike = lower.includes('<!doctype html') || lower.includes('<html');
  const infraTimeout =
    lower.includes('522') ||
    lower.includes('connection timed out') ||
    lower.includes('cloudflare') ||
    lower.includes('timeout') ||
    lower.includes('network') ||
    lower.includes('fetch');

  if ((htmlLike && infraTimeout) || infraTimeout) {
    return 'servidor temporariamente indisponível';
  }

  return raw;
}

function shouldRetrySupabaseAuthError(error: unknown): boolean {
  const message = normalizeSupabaseErrorMessage(error).toLowerCase();
  if (message === '{}' || message === 'erro desconhecido') return true;

  return (
    message.includes('network') ||
    message.includes('fetch') ||
    message.includes('timeout') ||
    message.includes('timed out') ||
    message.includes('522') ||
    message.includes('502') ||
    message.includes('503') ||
    message.includes('504') ||
    message.includes('econnreset') ||
    message.includes('etimedout') ||
    message.includes('temporar')
  );
}

function shouldUseLocalSessionFallback(error: unknown): boolean {
  if (shouldRetrySupabaseAuthError(error)) {
    return true;
  }

  const message = getErrorMessage(error).toLowerCase();
  return (
    message.includes('variável ausente') ||
    message.includes('variavel ausente') ||
    message.includes('supabase_service_role_key') ||
    message.includes('service_role') ||
    message.includes('kick_token_encryption_key')
  );
}

async function sleep(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

async function retryDelay(delays: number[], attempt: number): Promise<void> {
  const ms = delays[attempt - 1] ?? delays.at(-1) ?? 500;
  await sleep(ms);
}

function buildReadableMessage(prefix: string, error: unknown): string {
  return `${prefix}: ${getErrorMessage(error)}`;
}

function requireEnv(name: string): string {
  const value = process.env[name];
  if (!value || value.trim().length === 0) {
    throw new Error(`Variável ausente: ${name}`);
  }

  return value;
}

function getSupabaseAuthAdminBaseUrl(): string {
  return new URL('/auth/v1/admin/', requireEnv('SUPABASE_URL')).toString();
}

async function callSupabaseAuthAdmin<T>(path: string, init: RequestInit, operation: string): Promise<T> {
  const serviceRoleKey = requireEnv('SUPABASE_SERVICE_ROLE_KEY');
  const url = new URL(path, getSupabaseAuthAdminBaseUrl()).toString();

  return safeFetchJson<T>(url, {
    ...init,
    headers: {
      Authorization: `Bearer ${serviceRoleKey}`,
      apikey: `${serviceRoleKey}`,
      Accept: 'application/json',
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers ?? {})
    },
    timeoutMs: 10_000,
    operation
  });
}

export class KickAuthBridge {
  private readonly sessionStore = new KickSessionStore();

  async ensureEmergencyLocalSession(
    profile: KickUserProfile,
    tokens: KickTokenResponse,
    channel: NormalizedKickChannel | null
  ): Promise<AuthSession> {
    return this.createEmergencyLocalSession(profile, tokens, channel);
  }

  async completeLogin(profile: KickUserProfile, tokens: KickTokenResponse, channel: NormalizedKickChannel | null): Promise<AuthSession> {
    await this.clearSupabaseAuthSession();

    let profileId: string;
    let admin: SupabaseClient;
    try {
      admin = getSupabaseAdminClient();
      profileId = await this.resolveProfileId(admin, profile.kickUserId);
      await this.upsertProfile(admin, profileId, profile);
      await this.upsertKickAccount(admin, profileId, profile, tokens, channel);
      await this.sessionStore.save(profileId);
    } catch (error) {
      if (shouldUseLocalSessionFallback(error)) {
        globalThis.console.warn(
          `[KickAuthBridge] Falha ao preparar sessão no Supabase (fallback local): ${normalizeSupabaseErrorMessage(error)}`
        );
        return this.createEmergencyLocalSession(profile, tokens, channel);
      }

      throw error;
    }

    try {
      const session = await loadAuthSession(admin, profileId, this.syntheticEmail(profile.kickUserId));
      await this.sessionStore.save(profileId, session);
      return session;
    } catch (error) {
      globalThis.console.warn('[AUTH_PREPARE] responseParsed=false');
      globalThis.console.warn(
        '[AUTH_PREPARE] failedCode=' +
          (error instanceof Error ? (error.message.includes('522') ? 'SUPABASE_TIMEOUT' : 'LOAD_SESSION_FAILED') : 'LOAD_SESSION_FAILED')
      );
      globalThis.console.warn('[AUTH_PREPARE] failedMessage=' + getErrorMessage(error));

      const fallbackSession = this.buildFallbackSession(profileId, profile, tokens, channel);
      await this.sessionStore.save(profileId, fallbackSession);
      return fallbackSession;
    }
  }

  private async createEmergencyLocalSession(
    profile: KickUserProfile,
    tokens: KickTokenResponse,
    channel: NormalizedKickChannel | null
  ): Promise<AuthSession> {
    const cachedSession = await this.sessionStore.loadCachedSession();
    const existingProfileId = await this.sessionStore.loadProfileId();
    const profileId = cachedSession?.userId ?? existingProfileId ?? randomUUID();

    const baseSession = this.buildFallbackSession(profileId, profile, tokens, channel);
    const session: AuthSession =
      cachedSession && cachedSession.kickAccount?.kickUserId === profile.kickUserId
        ? {
            ...baseSession,
            email: cachedSession.email,
            role: cachedSession.role,
            status: cachedSession.status,
            profile: {
              ...cachedSession.profile,
              id: profileId,
              username: profile.kickUsername,
              displayName: profile.kickDisplayName ?? cachedSession.profile.displayName,
              avatarUrl: profile.kickAvatarUrl ?? cachedSession.profile.avatarUrl,
              email: cachedSession.profile.email
            }
          }
        : baseSession;

    await this.sessionStore.save(profileId, session);
    return session;
  }

  async loadPersistedSession(): Promise<AuthSession | null> {
    const cachedSession = await this.sessionStore.loadCachedSession();
    const profileId = (await this.sessionStore.loadProfileId()) ?? cachedSession?.userId ?? null;
    if (!profileId) {
      return cachedSession;
    }

    try {
      const session = await loadAuthSession(getSupabaseAdminClient(), profileId, '');
      await this.sessionStore.save(profileId, session);
      return session;
    } catch (error) {
      globalThis.console.warn('[KickAuthBridge] Falha ao reidratar sessão local da Kick:', error);
      const lower = getErrorMessage(error).toLowerCase();
      const profileUnavailable =
        lower.includes('perfil não encontrado') ||
        lower.includes('perfil nao encontrado') ||
        lower.includes('profile not found') ||
        lower.includes('row not found');
      const missingPrivilegedConfig =
        lower.includes('variável ausente') ||
        lower.includes('variavel ausente') ||
        lower.includes('supabase_service_role_key') ||
        lower.includes('service_role');

      if (shouldRetrySupabaseAuthError(error) || profileUnavailable || missingPrivilegedConfig) {
        if (cachedSession) {
          globalThis.console.warn('[KickAuthBridge] Usando sessão local em cache devido a indisponibilidade do Supabase/perfil.');
          return cachedSession;
        }
        return null;
      }

      await this.sessionStore.clear();
      return null;
    }
  }

  async clearPersistedSession(): Promise<void> {
    await this.sessionStore.clear();
  }

  private syntheticEmail(kickUserId: string): string {
    return `kick-${kickUserId}@${KICK_SYNTHETIC_EMAIL_DOMAIN}`;
  }

  private async clearSupabaseAuthSession(): Promise<void> {
    try {
      await getSupabaseClient().auth.signOut();
    } catch (error) {
      globalThis.console.warn('[KickAuthBridge] Falha ao encerrar sessão Supabase anterior:', error);
    }
  }

  private async findLinkedProfileId(admin: SupabaseClient, kickUserId: string): Promise<string | null> {
    const { data } = await this.runDbWithRetry(
      async () =>
        admin
          .from('kick_accounts')
          .select('profile_id')
          .eq('kick_user_id', kickUserId)
          .maybeSingle(),
      'Falha ao consultar vinculo Kick/Auth'
    );

    return data?.profile_id ?? null;
  }

  private async resolveProfileId(admin: SupabaseClient, kickUserId: string): Promise<string> {
    const linkedProfileId = await this.findLinkedProfileId(admin, kickUserId);
    if (linkedProfileId) {
      return linkedProfileId;
    }

    return this.ensureAuthUserIdForKick(admin, kickUserId);
  }

  private async ensureAuthUserIdForKick(admin: SupabaseClient, kickUserId: string): Promise<string> {
    const email = this.syntheticEmail(kickUserId);
    const generatedPassword = `${randomUUID()}${randomUUID()}`;

    // Evita createUser desnecessario quando o usuario ja existe.
    try {
      const preExistingUserIdByEmail = await this.findAuthUserIdByEmail(admin, email);
      if (preExistingUserIdByEmail) {
        return preExistingUserIdByEmail;
      }
    } catch (error) {
      globalThis.console.warn(
        `[KickAuthBridge] pre-check listUsers indisponivel; seguindo para createUser: ${normalizeSupabaseErrorMessage(error)}`
      );
    }

    let data: { user?: { id?: string | null } | null } | null = null;
    let error: unknown = null;

    for (let attempt = 1; attempt <= AUTH_CREATE_MAX_ATTEMPTS; attempt += 1) {
      try {
        data = await callSupabaseAuthAdmin<{ user?: { id?: string | null } | null }>('users', {
          method: 'POST',
          body: JSON.stringify({
            email,
            password: generatedPassword,
            email_confirm: true,
            user_metadata: {
              kick_user_id: kickUserId,
              username: `streamer_${kickUserId.slice(0, 8)}`
            }
          })
        }, 'auth-admin-create-user');
        error = null;

        if (data?.user?.id) {
          return data.user.id;
        }
      } catch (createError) {
        error = createError;
        if (createError instanceof HttpRequestError) {
          globalThis.console.warn('[AUTH_PREPARE] failedCode=' + createError.code);
          globalThis.console.warn('[AUTH_PREPARE] failedMessage=' + createError.message);
        }
      }

      if (!error && data?.user?.id) {
        return data.user.id;
      }

      if (!shouldRetrySupabaseAuthError(error) || attempt >= AUTH_CREATE_MAX_ATTEMPTS) {
        break;
      }

      const retryDelay = AUTH_CREATE_RETRY_DELAYS_MS[attempt - 1] ?? AUTH_CREATE_RETRY_DELAYS_MS.at(-1) ?? 500;
      globalThis.console.warn(
        `[KickAuthBridge] createUser tentativa ${attempt} falhou; retry em ${retryDelay}ms: ${normalizeSupabaseErrorMessage(error)}`
      );
      await sleep(retryDelay);
    }

    if (!error && data?.user?.id) {
      return data.user.id;
    }

    // Mesmo quando o Supabase devolve erro sem mensagem util (ex.: "{}"),
    // ainda pode ter um usuário existente para o e-mail sintético.
    try {
      const existingUserIdByEmail = await this.findAuthUserIdByEmail(admin, email);
      if (existingUserIdByEmail) {
        return existingUserIdByEmail;
      }
    } catch (errorLookupEmail) {
      globalThis.console.warn(
        `[KickAuthBridge] fallback listUsers(email) indisponivel: ${normalizeSupabaseErrorMessage(errorLookupEmail)}`
      );
    }

    try {
      const existingUserIdByKickId = await this.findAuthUserIdByKickUserId(admin, kickUserId);
      if (existingUserIdByKickId) {
        return existingUserIdByKickId;
      }
    } catch (errorLookupKick) {
      globalThis.console.warn(
        `[KickAuthBridge] fallback listUsers(kick_user_id) indisponivel: ${normalizeSupabaseErrorMessage(errorLookupKick)}`
      );
    }

    throw new Error(
      `Não foi possível preparar usuário Auth para conta Kick: ${getErrorMessage(error)}`
    );
  }

  private async findAuthUserIdByEmail(admin: SupabaseClient, email: string): Promise<string | null> {
    const target = email.toLowerCase();
    for (let page = 1; page <= 40; page += 1) {
      const data = await this.listUsersPageWithRetry(admin, page, 200);

      const users = data.users;
      const user = users.find((entry) => (entry.email ?? '').toLowerCase() === target);
      if (user?.id) {
        return user.id;
      }

      if (users.length < 200) {
        break;
      }
    }

    return null;
  }

  private async findAuthUserIdByKickUserId(admin: SupabaseClient, kickUserId: string): Promise<string | null> {
    for (let page = 1; page <= 40; page += 1) {
      const data = await this.listUsersPageWithRetry(admin, page, 200);

      const user = data.users.find((entry) => {
        const metadata = (entry.user_metadata ?? {}) as Record<string, unknown>;
        const metadataKickUserId = metadata.kick_user_id;
        if (typeof metadataKickUserId === 'string') {
          return metadataKickUserId === kickUserId;
        }

        if (typeof metadataKickUserId === 'number') {
          return String(metadataKickUserId) === kickUserId;
        }

        return false;
      });

      if (user?.id) {
        return user.id;
      }

      if (data.users.length < 200) {
        break;
      }
    }

    return null;
  }

  private async listUsersPageWithRetry(
    admin: SupabaseClient,
    page: number,
    perPage: number
  ): Promise<{ users: Array<{ id?: string | null; email?: string | null; user_metadata?: unknown }> }> {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= AUTH_LIST_MAX_ATTEMPTS; attempt += 1) {
      try {
        const data = await callSupabaseAuthAdmin<{
          users: Array<{ id?: string | null; email?: string | null; user_metadata?: unknown }>;
        }>(`users?page=${page}&per_page=${perPage}`, { method: 'GET' }, 'auth-admin-list-users');

        return data;
      } catch (listError) {
        lastError = listError;
        if (listError instanceof HttpRequestError) {
          globalThis.console.warn('[AUTH_PREPARE] failedCode=' + listError.code);
          globalThis.console.warn('[AUTH_PREPARE] failedMessage=' + listError.message);
        }

        if (!shouldRetrySupabaseAuthError(listError) || attempt >= AUTH_LIST_MAX_ATTEMPTS) {
          break;
        }

        globalThis.console.warn(
          `[KickAuthBridge] listUsers page=${page} tentativa ${attempt} falhou; retry: ${normalizeSupabaseErrorMessage(listError)}`
        );
        await retryDelay(AUTH_LIST_RETRY_DELAYS_MS, attempt);
      }
    }

    globalThis.console.warn(
      `[KickAuthBridge] listUsers indisponivel; seguindo sem pre-check. detalhe=${normalizeSupabaseErrorMessage(lastError)}`
    );
    return { users: [] };
  }

  private async upsertProfile(admin: SupabaseClient, profileId: string, profile: KickUserProfile): Promise<void> {
    const { data: existingProfile } = await this.runDbWithRetry(
      async () =>
        admin
          .from('profiles')
          .select('role, status, blocked_reason')
          .eq('id', profileId)
          .maybeSingle(),
      'Falha ao consultar perfil existente'
    );

    const now = new Date().toISOString();
    const forceAdmin = isBootstrapAdminUsername(profile.kickUsername);
    const nextStatus = existingProfile?.status === 'blocked' ? 'blocked' : 'approved';
    const nextBlockedReason = nextStatus === 'blocked' ? (existingProfile?.blocked_reason ?? 'Bloqueado pelo administrador.') : null;
    const payload = existingProfile
      ? {
          id: profileId,
          username: profile.kickUsername,
          role: forceAdmin ? 'admin' : existingProfile.role,
          status: nextStatus,
          blocked_reason: nextBlockedReason,
          updated_at: now
        }
      : {
          id: profileId,
          username: profile.kickUsername,
          role: forceAdmin ? 'admin' : 'user',
          status: 'approved',
          blocked_reason: null,
          updated_at: now
        };

    await this.runDbWithRetry(
      async () => admin.from('profiles').upsert(payload, { onConflict: 'id' }),
      'Não foi possível salvar o perfil da Kick'
    );
  }

  private async upsertKickAccount(
    admin: SupabaseClient,
    profileId: string,
    profile: KickUserProfile,
    tokens: KickTokenResponse,
    channel: NormalizedKickChannel | null
  ): Promise<void> {
    const expiresAt = tokens.expiresInSeconds
      ? new Date(Date.now() + tokens.expiresInSeconds * 1000).toISOString()
      : null;

    const payload: Record<string, unknown> = {
      profile_id: profileId,
      kick_user_id: profile.kickUserId,
      kick_username: profile.kickUsername,
      kick_display_name: profile.kickDisplayName,
      kick_avatar_url: profile.kickAvatarUrl,
      kick_channel_id: channel?.channelId ?? null,
      kick_channel_slug: channel?.slug ?? profile.kickUsername,
      granted_scopes: tokens.grantedScopes ?? [],
      oauth_version: 2,
      reauthorization_required: false,
      reauthorization_reason: null,
      access_token_encrypted: encryptToken(tokens.accessToken),
      refresh_token_encrypted: tokens.refreshToken ? encryptToken(tokens.refreshToken) : null,
      token_expires_at: expiresAt,
      updated_at: new Date().toISOString()
    };

    while (true) {
      const result = await this.runDbWithRetry(
        async () => admin.from('kick_accounts').upsert(payload, { onConflict: 'profile_id' }),
        'Não foi possível salvar os dados da conta Kick',
        false
      );

      if (!result.error) {
        return;
      }

      const missingColumn = result.error.message.match(/Could not find the '([^']+)' column/)?.[1] ?? null;
      if (!missingColumn || !(missingColumn in payload)) {
        throw new Error(buildReadableMessage('Não foi possível salvar os dados da conta Kick', result.error));
      }

      delete payload[missingColumn];
      if (Object.keys(payload).length === 0) {
        throw new Error('Não foi possível salvar os dados da conta Kick: payload vazio após fallback.');
      }
    }
  }

  private async runDbWithRetry<T extends { error: unknown }>(
    operation: () => Promise<T>,
    failurePrefix: string,
    throwOnError = true
  ): Promise<T> {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= AUTH_DB_MAX_ATTEMPTS; attempt += 1) {
      const result = await operation();
      if (!result.error) {
        return result;
      }

      lastError = result.error;
      if (!shouldRetrySupabaseAuthError(result.error) || attempt >= AUTH_DB_MAX_ATTEMPTS) {
        if (!throwOnError) {
          return result;
        }
        break;
      }

      globalThis.console.warn(
        `[KickAuthBridge] db tentativa ${attempt} falhou; retry: ${normalizeSupabaseErrorMessage(result.error)}`
      );
      await retryDelay(AUTH_DB_RETRY_DELAYS_MS, attempt);
    }

    if (!throwOnError) {
      return { error: lastError } as T;
    }

    throw new Error(buildReadableMessage(failurePrefix, lastError));
  }

  private buildFallbackSession(
    profileId: string,
    profile: KickUserProfile,
    tokens: KickTokenResponse,
    channel: NormalizedKickChannel | null
  ): AuthSession {
    const now = new Date().toISOString();
    return {
      userId: profileId,
      email: this.syntheticEmail(profile.kickUserId),
      role: 'user',
      status: 'approved',
      profile: {
        id: profileId,
        username: profile.kickUsername,
        email: this.syntheticEmail(profile.kickUserId),
        role: 'user',
        status: 'approved',
        blockedReason: null,
        displayName: profile.kickDisplayName ?? profile.kickUsername,
        avatarUrl: profile.kickAvatarUrl,
        createdAt: now
      },
      kickAccount: {
        profileId,
        kickUserId: profile.kickUserId,
        kickUsername: profile.kickUsername,
        kickDisplayName: profile.kickDisplayName,
        kickAvatarUrl: profile.kickAvatarUrl,
        kickChannelId: channel?.channelId ?? null,
        kickChannelSlug: channel?.slug ?? profile.kickUsername,
        grantedScopes: tokens.grantedScopes ?? [],
        tokenExpiresAt: tokens.expiresInSeconds ? new Date(Date.now() + tokens.expiresInSeconds * 1000).toISOString() : null,
        oauthVersion: 2,
        reauthorizationRequired: false,
        reauthorizationReason: null
      }
    };
  }
}



