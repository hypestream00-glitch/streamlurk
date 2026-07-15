import { HttpRequestError, safeFetchJson } from '../http/safeFetchJson';
import { normalizeKickChannel } from '../live/normalizeKickChannel';

import { buildKickScopeParameter, getKickOAuthConfig } from './kickOAuthConfig';
import { normalizeScopes } from './kickScopes';

export interface KickTokenResponse {
  accessToken: string;
  refreshToken: string | null;
  expiresInSeconds: number | null;
  tokenType: string;
  grantedScopes: string[] | null;
  tokenHttpStatus: number;
}

interface TokenExchangeFunctionSuccess {
  ok: true;
  correlationId: string;
  endpoint: string;
  method: 'POST';
  status: number;
  request: Record<string, unknown>;
  responseHeaders: Record<string, string>;
  data: {
    access_token: string;
    refresh_token?: string;
    expires_in?: number;
    token_type?: string;
    scope?: string | string[];
    scopes?: string | string[];
  };
}

interface TokenExchangeFunctionFailure {
  ok: false;
  correlationId: string;
  endpoint: string;
  method: 'POST';
  status: number;
  request: Record<string, unknown>;
  responseHeaders: Record<string, string>;
  error: {
    error: string | null;
    error_description: string | null;
    body: unknown;
  };
}

export interface KickUserProfile {
  kickUserId: string;
  kickUsername: string;
  kickDisplayName: string | null;
  kickAvatarUrl: string | null;
}

export interface NormalizedKickChannel {
  channelId: string;
  broadcasterUserId: string;
  slug: string;
  displayName: string;
  isLive: boolean | null;
  livestreamId: string | null;
  startedAt: string | null;
  thumbnailUrl: string | null;
  viewerCount: number | null;
}

export class KickOAuthError extends Error {}

type JsonObject = Record<string, unknown>;

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asObject(value: unknown): JsonObject | null {
  return isObject(value) ? value : null;
}

function normalizeString(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function parseGrantedScopes(raw: unknown): string[] | null {
  if (Array.isArray(raw)) {
    const scopes = normalizeScopes(raw.filter((item): item is string => typeof item === 'string'));
    return scopes.length > 0 ? scopes : null;
  }

  const scopeString = normalizeString(raw);
  if (!scopeString) return null;

  const scopes = normalizeScopes(scopeString.split(/[\s,]+/));
  return scopes.length > 0 ? scopes : null;
}

function serializeKickError(payload: {
  code: string;
  message: string;
  status?: number;
  details?: unknown;
}): KickOAuthError {
  return new KickOAuthError(JSON.stringify(payload));
}

function bodyShape(raw: unknown): string {
  if (Array.isArray(raw)) return 'array';
  if (!isObject(raw)) return typeof raw;
  return Object.keys(raw).join(',') || 'object(empty)';
}

function normalizeKickUserResponse(raw: unknown): KickUserProfile {
  const root = asObject(raw);
  const data = Array.isArray(root?.data) ? root.data : [];
  const user = asObject(data[0]);

  if (!user) {
    throw serializeKickError({
      code: 'KICK_USER_DATA_EMPTY',
      message: 'A Kick não retornou os dados do seu perfil.',
      details: { bodyShape: bodyShape(raw), dataCount: data.length }
    });
  }

  const userId = user.user_id ?? user.id;
  if (typeof userId !== 'string' && typeof userId !== 'number') {
    throw serializeKickError({
      code: 'KICK_USER_ID_MISSING',
      message: 'A Kick não retornou o identificador do usuário.',
      details: { bodyShape: bodyShape(raw) }
    });
  }

  const name =
    normalizeString(user.name) ??
    normalizeString(user.username) ??
    normalizeString(user.slug) ??
    normalizeString(user.display_name) ??
    null;

  if (!name) {
    throw serializeKickError({
      code: 'KICK_USER_NAME_MISSING',
      message: 'A Kick não retornou um identificador de perfil utilizável.',
      details: { bodyShape: bodyShape(raw) }
    });
  }

  return {
    kickUserId: String(userId),
    kickUsername: name,
    kickDisplayName: normalizeString(user.display_name) ?? name,
    kickAvatarUrl:
      normalizeString(user.profile_picture) ??
      normalizeString(user.avatar) ??
      normalizeString(user.avatar_url) ??
      null
  };
}

function validateKickTokenResponse(tokenResponse: {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  token_type?: string;
  scope?: string | string[];
  scopes?: string | string[];
}, tokenHttpStatus: number): KickTokenResponse {
  const accessToken = normalizeString(tokenResponse?.access_token);
  if (!tokenResponse || !accessToken) {
    throw serializeKickError({
      code: 'KICK_ACCESS_TOKEN_MISSING',
      message: 'A Kick não retornou access_token na troca do código.'
    });
  }

  const grantedScopes = parseGrantedScopes(tokenResponse.scope ?? tokenResponse.scopes);
  return {
    accessToken,
    refreshToken: normalizeString(tokenResponse.refresh_token) ?? null,
    expiresInSeconds: typeof tokenResponse.expires_in === 'number' ? tokenResponse.expires_in : null,
    tokenType: normalizeString(tokenResponse.token_type) ?? 'Bearer',
    grantedScopes,
    tokenHttpStatus
  };
}

function parseSerializedKickError(error: unknown): { code: string; message: string; status: number | null } {
  if (!(error instanceof Error)) {
    return { code: 'KICK_UNKNOWN_ERROR', message: String(error), status: null };
  }

  try {
    const parsed = JSON.parse(error.message) as { code?: string; message?: string; status?: number };
    return {
      code: typeof parsed.code === 'string' ? parsed.code : error.name || 'KICK_UNKNOWN_ERROR',
      message: typeof parsed.message === 'string' ? parsed.message : error.message,
      status: typeof parsed.status === 'number' ? parsed.status : null
    };
  } catch {
    return {
      code: error.name || 'KICK_UNKNOWN_ERROR',
      message: error.message,
      status: null
    };
  }
}

/**
 * Cliente do fluxo OAuth 2.1 + PKCE da Kick. Todas as chamadas aqui usam
 * fetch nativo do Node (disponível no main process do Electron) e o
 * client_secret nunca sai do processo main.
 */
export class KickOAuthClient {
  buildAuthorizeUrl(params: { state: string; codeChallenge: string; redirectUri?: string }): string {
    const config = getKickOAuthConfig();
    const url = new URL(config.authorizeUrl);
    const redirectUri = params.redirectUri ?? config.redirectUri;
    const requestedScopes = buildKickScopeParameter();
    url.searchParams.set('response_type', 'code');
    url.searchParams.set('client_id', config.clientId);
    url.searchParams.set('redirect_uri', redirectUri);
    url.searchParams.set('scope', requestedScopes);
    url.searchParams.set('state', params.state);
    url.searchParams.set('code_challenge', params.codeChallenge);
    url.searchParams.set('code_challenge_method', 'S256');
    console.warn('[KICK_AUTH] requestedScopes=user:read,channel:read,events:subscribe');
    console.warn(`[KICK_AUTH] authorizeUrlScope=${requestedScopes}`);
    console.warn(`[KICK_AUTH] redirectUri=${redirectUri}`);
    return url.toString();
  }

  async exchangeCodeForToken(params: { code: string; codeVerifier: string; redirectUri?: string; correlationId?: string }): Promise<KickTokenResponse> {
    const config = getKickOAuthConfig();
    const redirectUri = params.redirectUri ?? config.redirectUri;
    const supabaseUrl = process.env.SUPABASE_URL?.trim();
    const anonKey = process.env.SUPABASE_ANON_KEY?.trim();

    if (!supabaseUrl || !anonKey) {
      throw serializeKickError({
        code: 'SUPABASE_FUNCTION_UNCONFIGURED',
        message: 'Função backend de troca do token da Kick não está configurada.'
      });
    }

    const startedAt = Date.now();
    const response = await fetch(`${supabaseUrl.replace(/\/+$/, '')}/functions/v1/kick-token-exchange`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`
      },
      body: JSON.stringify({
        correlationId: params.correlationId ?? 'kick-token-exchange',
        code: params.code,
        codeVerifier: params.codeVerifier,
        redirectUri
      })
    });

    const elapsedMs = Date.now() - startedAt;
    console.warn(`[KICK_CALLBACK] tokenRedirectUri=${redirectUri}`);
    console.warn(`[KICK_CALLBACK] tokenExchangeStatus=${response.status}`);
    console.warn(`[KICK_CALLBACK] tokenExchangeContentType=${response.headers.get('content-type') ?? 'unknown'}`);
    console.warn(`[KICK_CALLBACK] tokenExchangeElapsedMs=${elapsedMs}`);
    console.warn(`[KICK_CALLBACK] redirectUriUsedForTokenExchange=${redirectUri}`);

    const rawPayload = await response.text();
    let payload: TokenExchangeFunctionSuccess | TokenExchangeFunctionFailure;
    try {
      payload = JSON.parse(rawPayload) as TokenExchangeFunctionSuccess | TokenExchangeFunctionFailure;
    } catch {
      throw serializeKickError({
        code: 'TOKEN_EXCHANGE_BACKEND_INVALID_JSON',
        message: 'A função backend da Kick retornou uma resposta inválida.',
        status: response.status,
        details: rawPayload
      });
    }

    if (!payload.ok) {
      console.error('[KICK_TOKEN_EXCHANGE] failed', {
        correlationId: payload.correlationId,
        endpoint: payload.endpoint,
        method: payload.method,
        status: payload.status,
        request: payload.request,
        responseHeaders: payload.responseHeaders,
        error: payload.error.error,
        errorDescription: payload.error.error_description,
        body: payload.error.body
      });

      throw serializeKickError({
        code: payload.error.error ?? `TOKEN_EXCHANGE_HTTP_${payload.status}`,
        message: payload.error.error_description ?? `Kick token endpoint returned HTTP ${payload.status}.`,
        status: payload.status,
        details: {
          correlationId: payload.correlationId,
          endpoint: payload.endpoint,
          method: payload.method,
          request: payload.request,
          responseHeaders: payload.responseHeaders,
          body: payload.error.body
        }
      });
    }

    console.warn('[KICK_TOKEN_EXCHANGE] success', {
      correlationId: payload.correlationId,
      endpoint: payload.endpoint,
      method: payload.method,
      status: payload.status,
      request: payload.request,
      responseHeaders: payload.responseHeaders
    });

    const rawData = payload.data;

    const token = validateKickTokenResponse(rawData, response.status);

    if (token.grantedScopes) {
      const missingScopes = config.scopes.filter((scope) => !token.grantedScopes?.includes(scope));
      if (missingScopes.length > 0) {
        globalThis.console.warn(
          `[KickOAuth] Access token sem todos os escopos esperados. Ausentes: ${missingScopes.join(', ')}`
        );
      }
    } else {
      globalThis.console.warn(
        '[KickOAuth] A resposta de token da Kick não informou scopes; não foi possível validar o escopo concedido.'
      );
    }

    return token;
  }

  async refreshToken(refreshToken: string): Promise<KickTokenResponse> {
    const config = getKickOAuthConfig();
    const body = new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: config.clientId,
      refresh_token: refreshToken
    });

    if (config.clientSecret.trim().length > 0) {
      body.set('client_secret', config.clientSecret);
    }

    const data = (await safeFetchJson(config.tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      timeoutMs: 10_000,
      operation: 'kick-token-refresh'
    })) as {
      access_token: string;
      refresh_token?: string;
      expires_in?: number;
      token_type?: string;
      scope?: string | string[];
      scopes?: string | string[];
    };

    const grantedScopes = parseGrantedScopes(data.scope ?? data.scopes);

    return {
      accessToken: data.access_token,
      refreshToken: data.refresh_token ?? refreshToken,
      expiresInSeconds: data.expires_in ?? null,
      tokenType: normalizeString(data.token_type) ?? 'Bearer',
      grantedScopes,
      tokenHttpStatus: 200
    };
  }

  async fetchProfile(accessToken: string): Promise<KickUserProfile> {
    return this.loadAuthenticatedKickUser(accessToken);
  }

  async loadAuthenticatedKickUser(accessToken: string): Promise<KickUserProfile> {
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      try {
        const config = getKickOAuthConfig();
        console.warn('[KICK_USER] request started');
        console.warn(`[KICK_USER] endpoint=${config.userInfoUrl}`);
        const body = await safeFetchJson<unknown>(config.userInfoUrl, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            Accept: 'application/json'
          },
          timeoutMs: 10_000,
          operation: 'kick-user-info'
        });

        const bodyObj = asObject(body);
        const dataCount = Array.isArray(bodyObj?.data) ? bodyObj.data.length : 0;
        console.warn(`[KICK_USER] bodyShape=${bodyShape(body)}`);
        console.warn(`[KICK_USER] dataCount=${dataCount}`);

        const normalized = normalizeKickUserResponse(body);
        console.warn(`[KICK_USER] normalizedUserId=${normalized.kickUserId}`);
        return normalized;
      } catch (error) {
        lastError = error;
        if (error instanceof HttpRequestError) {
          const parsed = {
            code: 'KICK_USER_REQUEST_FAILED',
            ...(typeof error.status === 'number' ? { status: error.status } : {}),
            message: error.message,
            details: error.details
          };

          console.warn(
            `[KICK_USER] failed code=${parsed.code} status=${parsed.status ?? 'n/a'} message=${parsed.message}`
          );

          if (attempt < 3 && (error.status === 401 || error.status === 503 || error.status === 522)) {
            await new Promise((resolve) => setTimeout(resolve, 500 * attempt));
            continue;
          }

          throw serializeKickError(parsed);
        }

        const parsed = parseSerializedKickError(error);
        console.error(
          `[KICK_USER] failed code=${parsed.code} status=${parsed.status ?? 'n/a'} message=${parsed.message}`
        );
        throw error;
      }
    }

    const parsed = parseSerializedKickError(lastError);
    throw serializeKickError({
      code: parsed.code || 'KICK_USER_REQUEST_FAILED',
      message: parsed.message,
      ...(typeof parsed.status === 'number' ? { status: parsed.status } : {}),
      details: lastError
    });
  }

  async loadKickChannel(params: {
    accessToken: string;
    kickUserId: string;
    storedChannelId?: string | null;
    storedChannelSlug?: string | null;
    fallbackUsername?: string | null;
  }): Promise<NormalizedKickChannel> {
    let body: unknown;
    try {
      body = await safeFetchJson<unknown>('https://api.kick.com/public/v1/channels', {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${params.accessToken}`,
          Accept: 'application/json'
        },
        timeoutMs: 10_000,
        operation: 'kick-channels-list'
      });
    } catch (error) {
      if (error instanceof HttpRequestError) {
        if (error.status === 401) {
          throw new KickOAuthError(
            JSON.stringify({
              code: 'KICK_USER_REQUEST_FAILED',
              status: 401,
              message: 'Sua autorização da Kick expirou. Tente novamente.'
            })
          );
        }

        if (error.status === 403) {
          throw new KickOAuthError(
            JSON.stringify({
              code: 'KICK_USER_REQUEST_FAILED',
              status: 403,
              message: 'A Kick não concedeu permissão para ler seu usuário.'
            })
          );
        }

        throw serializeKickError({
          code: error.code,
          ...(typeof error.status === 'number' ? { status: error.status } : {}),
          message: error.message,
          details: error.details
        });
      }

      throw error;
    }

    const normalized = this.normalizeKickChannel(
      body,
      params.kickUserId,
      normalizeKickChannel(params.storedChannelSlug ?? params.fallbackUsername ?? '') ?? params.fallbackUsername ?? ''
    );

    if (!normalized.channelId) {
      throw new KickOAuthError('CHANNEL_NOT_FOUND');
    }

    console.warn(`[KICK_CHANNEL] channelId=${normalized.channelId} slug=${normalized.slug}`);
    console.warn(`[KICK_CHANNEL] isLive=${normalized.isLive === true ? 'true' : normalized.isLive === false ? 'false' : 'null'}`);
    return normalized;
  }

  private normalizeKickChannel(raw: unknown, fallbackUserId: string, fallbackSlug: string): NormalizedKickChannel {
    const root = asObject(raw) ?? {};
    const dataArray = Array.isArray(root.data) ? root.data : null;
    const payload = (asObject(dataArray?.[0]) ?? root) as Record<string, unknown>;
    const stream =
      (payload.stream as Record<string, unknown> | null | undefined) ??
      (payload.livestream as Record<string, unknown> | null | undefined) ??
      ((payload.data as Record<string, unknown> | null | undefined)?.stream as Record<string, unknown> | null | undefined) ??
      ((payload.data as Record<string, unknown> | null | undefined)?.livestream as Record<string, unknown> | null | undefined) ??
      null;

    const rawIsLive =
      payload.isLive ??
      payload.is_live ??
      payload.live ??
      (payload.data as Record<string, unknown> | null | undefined)?.isLive ??
      (payload.data as Record<string, unknown> | null | undefined)?.is_live ??
      stream?.isLive ??
      stream?.is_live;

    const isLive = rawIsLive === true || stream !== null;

    const channelId = String(payload.id ?? payload.channel_id ?? (payload.data as Record<string, unknown> | null | undefined)?.id ?? '');
    const broadcasterUserId = String(
      payload.broadcaster_user_id ??
        payload.user_id ??
        (payload.data as Record<string, unknown> | null | undefined)?.broadcaster_user_id ??
        fallbackUserId ??
        ''
    );

    const slug = normalizeKickChannel(
      String(payload.slug ?? payload.username ?? payload.channel_slug ?? (payload.data as Record<string, unknown> | null | undefined)?.slug ?? fallbackSlug ?? '')
    ) ?? fallbackSlug;

    const displayName = String(
      payload.name ?? payload.display_name ?? payload.username ?? payload.slug ?? slug ?? ''
    );

    const viewerRaw = stream?.viewer_count ?? stream?.viewers ?? null;

    return {
      channelId,
      broadcasterUserId,
      slug,
      displayName,
      isLive: isLive ? true : false,
      livestreamId: stream?.id ? String(stream.id) : null,
      startedAt: typeof stream?.started_at === 'string' ? stream.started_at : typeof stream?.start_time === 'string' ? stream.start_time : null,
      thumbnailUrl:
        typeof stream?.thumbnail_url === 'string'
          ? stream.thumbnail_url
          : typeof payload.thumbnail_url === 'string'
            ? payload.thumbnail_url
            : null,
      viewerCount: typeof viewerRaw === 'number' ? viewerRaw : null
    };
  }
}



