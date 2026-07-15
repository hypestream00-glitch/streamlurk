const DEFAULT_ELECTRON_REDIRECT_URI = 'streamlurk://auth/kick/callback';

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function escapeHtmlAttribute(value: string): string {
  return escapeHtml(value).replace(/`/g, '&#96;');
}

function extractAttemptIdFromState(state: string | null): string | null {
  if (!state) return null;

  const [firstSegment] = state.split('.');
  if (/^[0-9a-fA-F-]{36}$/.test(firstSegment ?? '')) {
    return firstSegment ?? null;
  }

  return null;
}

function renderKickCallbackPage(params: {
  title: string;
  message: string;
  deepLink?: string;
  success: boolean;
}): string {
  const safeTitle = escapeHtml(params.title);
  const safeMessage = escapeHtml(params.message);
  const safeDeepLink = params.deepLink ? escapeHtmlAttribute(params.deepLink) : '';
  const deepLinkJson = JSON.stringify(params.deepLink ?? '');

  const button = params.deepLink
    ? `
      <a id="open-app" href="${safeDeepLink}" class="button">
        Voltar ao StreamLurk
      </a>
    `
    : '';

  return `<!doctype html>
<html lang="pt-BR">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Type" content="text/html; charset=utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${safeTitle}</title>
    <style>
      body {
        font-family: "Segoe UI", Arial, sans-serif;
        background: #0b1220;
        color: #e6edf7;
        margin: 0;
        min-height: 100vh;
        display: grid;
        place-items: center;
        padding: 24px;
      }

      main {
        width: min(720px, 92vw);
        background: #141d2f;
        border: 1px solid #24304a;
        border-radius: 14px;
        padding: 32px;
        text-align: center;
      }

      h1 {
        margin: 0 0 12px;
      }

      p {
        color: #b8c7e0;
        line-height: 1.5;
      }

      .button {
        display: inline-block;
        margin-top: 16px;
        padding: 12px 18px;
        border-radius: 10px;
        background: #4ade80;
        color: #081122;
        font-weight: 700;
        text-decoration: none;
      }
    </style>
  </head>
  <body>
    <main>
      <h1>${safeTitle}</h1>
      <p>${safeMessage}</p>
      ${button}
      <p>Você pode fechar esta aba depois que o StreamLurk abrir.</p>
    </main>
    <script>
      (function () {
        const deepLink = ${deepLinkJson};

        if (!deepLink) {
          return;
        }

        window.setTimeout(function () {
          window.location.href = deepLink;
        }, 300);
      })();
    </script>
  </body>
</html>`;
}

function respondHtml(html: string, status: number): Response {
  const body = new TextEncoder().encode(html);
  const headers = new Headers();
  headers.set('content-type', 'text/html; charset=utf-8');
  headers.set('cache-control', 'no-store, no-cache, must-revalidate');
  headers.set('pragma', 'no-cache');
  headers.set('x-content-type-options', 'nosniff');

  return new Response(body, {
    status,
    headers
  });
}

function respondRedirect(deepLink: string, status = 302): Response {
  const headers = new Headers();
  headers.set('location', deepLink);
  headers.set('cache-control', 'no-store, no-cache, must-revalidate');
  headers.set('pragma', 'no-cache');

  return new Response(null, {
    status,
    headers
  });
}

function requireEnv(name: string): string {
  const value = Deno.env.get(name);
  if (!value) {
    throw new Error(`MISSING_ENV:${name}`);
  }

  return value;
}

function appendIfPresent(target: URL, source: URL, key: string): void {
  const value = source.searchParams.get(key);
  if (value !== null) {
    target.searchParams.set(key, value);
  }
}

Deno.serve((request) => {
  const requestUrl = new URL(request.url);
  console.warn('[KICK_CALLBACK] received');

  let electronRedirectUri = DEFAULT_ELECTRON_REDIRECT_URI;
  try {
    electronRedirectUri = requireEnv('KICK_ELECTRON_REDIRECT_URI');
  } catch (error) {
    console.warn('[KICK_CALLBACK] missing env fallback=KICK_ELECTRON_REDIRECT_URI', error instanceof Error ? error.message : String(error));
  }

  const configuredKickRedirectUri = Deno.env.get('KICK_REDIRECT_URI') ?? 'missing';
  console.warn(`[KICK_CALLBACK] configuredRedirectUri=${configuredKickRedirectUri}`);
  const redirectUrl = new URL(electronRedirectUri);

  const hasCode = requestUrl.searchParams.has('code');
  const hasState = requestUrl.searchParams.has('state');
  const hasError = requestUrl.searchParams.has('error');
  const stateValue = requestUrl.searchParams.get('state');
  const attemptId = extractAttemptIdFromState(stateValue);

  console.warn(`[KICK_CALLBACK] code present=${hasCode}`);
  console.warn(`[KICK_CALLBACK] state present=${hasState}`);
  console.warn('[KICK_CALLBACK] codePresent=' + String(hasCode));
  console.warn('[KICK_CALLBACK] statePresent=' + String(hasState));

  // Mantemos code/state para o fluxo atual do desktop (troca de token no Electron).
  appendIfPresent(redirectUrl, requestUrl, 'code');
  appendIfPresent(redirectUrl, requestUrl, 'state');
  if (attemptId) {
    redirectUrl.searchParams.set('attemptId', attemptId);
  }
  appendIfPresent(redirectUrl, requestUrl, 'error');
  appendIfPresent(redirectUrl, requestUrl, 'error_description');
  appendIfPresent(redirectUrl, requestUrl, 'error_code');

  console.warn(
    '[KICK_CALLBACK] redirect payload',
    JSON.stringify(
      {
        hasCode,
        hasState,
        hasError
      },
      null,
      2
    )
  );

  const deepLink = redirectUrl.toString();
  console.warn(`[KICK_CALLBACK] attemptFound=${hasState}`);
  console.warn('[KICK_CALLBACK] tokenExchanged=delegated_to_desktop');
  console.warn('[KICK_CALLBACK] sessionCreated=delegated_to_desktop');
  console.warn('[KICK_CALLBACK] attemptCompleted=delegated_to_desktop');
  console.warn('[KICK_CALLBACK] responseContentType=text/html; charset=utf-8');
  console.warn(`[KICK_CALLBACK] deepLinkAttemptId=${attemptId ?? 'unknown'}`);

  if (hasError) {
    return respondRedirect(deepLink, 302);
  }

  if (!hasCode || !hasState) {
    const html = renderKickCallbackPage({
      title: 'Login inválido',
      message: 'O c\u00f3digo ou o estado da autoriza\u00e7\u00e3o n\u00e3o foi recebido.',
      success: false
    });
    return respondHtml(html, 400);
  }

  const html = renderKickCallbackPage({
    title: 'Login concluído',
    message: 'A autoriza\u00e7\u00e3o foi recebida. O StreamLurk ser\u00e1 aberto.',
    success: true,
    deepLink
  });

  void html;
  return respondRedirect(deepLink, 302);
});

