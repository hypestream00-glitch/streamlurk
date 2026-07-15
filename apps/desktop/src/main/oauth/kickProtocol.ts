export const KICK_PROTOCOL_SCHEME = (process.env.APP_PROTOCOL ?? 'streamlurk').trim().toLowerCase() || 'streamlurk';

export interface ParsedKickCallback {
  url: string;
  scheme: string;
  host: string;
  path: string;
  code: string | null;
  state: string | null;
  error: string | null;
  errorDescription: string | null;
}

export function parseKickCallbackUrl(value: string): ParsedKickCallback | null {
  try {
    const parsed = new URL(value);
    const scheme = parsed.protocol.replace(/:$/, '').toLowerCase();
    if (scheme !== KICK_PROTOCOL_SCHEME) {
      return null;
    }

    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname;
    const validHost = host === 'auth';
    const validPath = path === '/kick/callback' || path === '/callback';
    if (!validHost || !validPath) {
      return null;
    }

    return {
      url: parsed.toString(),
      scheme,
      host,
      path,
      code: parsed.searchParams.get('code'),
      state: parsed.searchParams.get('state'),
      error: parsed.searchParams.get('error'),
      errorDescription: parsed.searchParams.get('error_description')
    };
  } catch {
    return null;
  }
}

export function validateKickCallbackPayload(parsed: ParsedKickCallback): { ok: boolean; reason?: string } {
  if (parsed.error) {
    // Error callbacks are valid payloads and must still be handled.
    return { ok: true };
  }

  if (!parsed.code) {
    return { ok: false, reason: 'missing_code' };
  }

  if (!parsed.state) {
    return { ok: false, reason: 'missing_state' };
  }

  return { ok: true };
}

export function isKickCallbackUrl(value: string): boolean {
  return parseKickCallbackUrl(value) !== null;
}

/**
 * No Windows/Linux, quando o SO abre o app via `streamlurk://...`, a URL
 * chega como um argumento de linha de comando — seja no `process.argv` da
 * primeira instância (app fechado, abre a frio) ou no argv repassado pelo
 * evento `second-instance` (app já aberto, o lock de instância única
 * redireciona pra a instância existente).
 */
export function extractKickCallbackUrl(argv: string[]): string | null {
  for (const rawArg of argv) {
    if (typeof rawArg !== 'string') continue;
    const candidate = rawArg.trim().replace(/^"+|"+$/g, '');
    const parsed = parseKickCallbackUrl(candidate);
    if (parsed) {
      return parsed.url;
    }

    const lower = candidate.toLowerCase();
    if (lower.startsWith(`${KICK_PROTOCOL_SCHEME}:%2f%2f`)) {
      try {
        const decoded = decodeURIComponent(candidate);
        const parsedDecoded = parseKickCallbackUrl(decoded);
        if (parsedDecoded) {
          return parsedDecoded.url;
        }
      } catch {
        // ignora argumento malformado e continua a busca.
      }
    }
  }

  return null;
}



