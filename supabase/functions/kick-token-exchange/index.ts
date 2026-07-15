type TokenExchangeRequest = {
  correlationId?: string;
  code?: string;
  codeVerifier?: string;
  redirectUri?: string;
};

const KICK_TOKEN_ENDPOINT = 'https://id.kick.com/oauth/token';
const REQUEST_TIMEOUT_MS = 15_000;

function normalizeString(value: unknown): string {
  return typeof value === 'string' ? value.trim() : '';
}

function maskValue(value: string, visible = 6): string {
  if (!value) return '(empty)';
  if (value.length <= visible * 2) return `${value.slice(0, 2)}***${value.slice(-2)}`;
  return `${value.slice(0, visible)}***${value.slice(-visible)}`;
}

async function sha256Preview(value: string): Promise<string> {
  const bytes = new TextEncoder().encode(value);
  const buffer = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buffer))
    .slice(0, 8)
    .map((item) => item.toString(16).padStart(2, '0'))
    .join('');
}

function responseHeadersSnapshot(response: Response): Record<string, string> {
  const keys = ['content-type', 'cache-control', 'cf-ray', 'x-request-id', 'x-kick-request-id'];
  const result: Record<string, string> = {};
  for (const key of keys) {
    const value = response.headers.get(key);
    if (value) {
      result[key] = value;
    }
  }
  return result;
}

async function parseBody(response: Response): Promise<unknown> {
  const text = await response.text();
  try {
    return text ? JSON.parse(text) : null;
  } catch {
    return text;
  }
}

function json(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-headers': 'authorization, x-client-info, apikey, content-type',
      'access-control-allow-methods': 'POST, OPTIONS'
    }
  });
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return json({ ok: true }, 200);
  }

  if (request.method !== 'POST') {
    return json({ ok: false, error: 'Method Not Allowed' }, 405);
  }

  let payload: TokenExchangeRequest;
  try {
    payload = (await request.json()) as TokenExchangeRequest;
  } catch {
    return json({ ok: false, error: 'Invalid JSON payload' }, 400);
  }

  const correlationId = normalizeString(payload.correlationId) || crypto.randomUUID();
  const code = normalizeString(payload.code);
  const codeVerifier = normalizeString(payload.codeVerifier);
  const redirectUri = normalizeString(payload.redirectUri);

  const clientId = normalizeString(Deno.env.get('KICK_CLIENT_ID'));
  const clientSecret = normalizeString(Deno.env.get('KICK_CLIENT_SECRET'));
  const configuredRedirectUri = normalizeString(Deno.env.get('KICK_REDIRECT_URI'));

  const requestLog = {
    correlationId,
    endpoint: KICK_TOKEN_ENDPOINT,
    method: 'POST',
    grant_type: 'authorization_code',
    client_id: maskValue(clientId),
    code: maskValue(code),
    code_verifier_sha256_8: await sha256Preview(codeVerifier),
    redirect_uri: redirectUri,
    configured_redirect_uri: configuredRedirectUri,
    client_secret_included: clientSecret.length > 0
  };

  console.warn('[KICK_TOKEN_EXCHANGE] request', JSON.stringify(requestLog));

  if (!clientId || !clientSecret || !configuredRedirectUri) {
    return json({
      ok: false,
      correlationId,
      endpoint: KICK_TOKEN_ENDPOINT,
      method: 'POST',
      status: 500,
      request: requestLog,
      responseHeaders: {},
      error: {
        error: 'SERVER_CONFIG_INVALID',
        error_description: 'Kick OAuth credentials not configured in backend',
        body: null
      }
    }, 500);
  }

  if (redirectUri !== configuredRedirectUri) {
    return json({
      ok: false,
      correlationId,
      endpoint: KICK_TOKEN_ENDPOINT,
      method: 'POST',
      status: 400,
      request: requestLog,
      responseHeaders: {},
      error: {
        error: 'REDIRECT_URI_MISMATCH',
        error_description: 'redirect_uri in token exchange does not exactly match configured backend redirect URI',
        body: null
      }
    }, 400);
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientId,
    client_secret: clientSecret,
    code,
    redirect_uri: redirectUri,
    code_verifier: codeVerifier
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetch(KICK_TOKEN_ENDPOINT, {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        accept: 'application/json'
      },
      body,
      signal: controller.signal
    });

    const responseBody = await parseBody(response);
    const headers = responseHeadersSnapshot(response);

    console.warn('[KICK_TOKEN_EXCHANGE] response', JSON.stringify({
      correlationId,
      endpoint: KICK_TOKEN_ENDPOINT,
      method: 'POST',
      status: response.status,
      responseHeaders: headers,
      body: responseBody
    }));

    if (!response.ok) {
      const responseObject = typeof responseBody === 'object' && responseBody !== null ? responseBody as Record<string, unknown> : null;
      return json({
        ok: false,
        correlationId,
        endpoint: KICK_TOKEN_ENDPOINT,
        method: 'POST',
        status: response.status,
        request: requestLog,
        responseHeaders: headers,
        error: {
          error: typeof responseObject?.error === 'string' ? responseObject.error : null,
          error_description:
            typeof responseObject?.error_description === 'string'
              ? responseObject.error_description
              : typeof responseObject?.message === 'string'
                ? responseObject.message
                : null,
          body: responseBody
        }
      }, response.status);
    }

    return json({
      ok: true,
      correlationId,
      endpoint: KICK_TOKEN_ENDPOINT,
      method: 'POST',
      status: response.status,
      request: requestLog,
      responseHeaders: headers,
      data: responseBody
    }, 200);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return json({
      ok: false,
      correlationId,
      endpoint: KICK_TOKEN_ENDPOINT,
      method: 'POST',
      status: 500,
      request: requestLog,
      responseHeaders: {},
      error: {
        error: 'TOKEN_EXCHANGE_EXCEPTION',
        error_description: message,
        body: null
      }
    }, 500);
  } finally {
    clearTimeout(timeout);
  }
});