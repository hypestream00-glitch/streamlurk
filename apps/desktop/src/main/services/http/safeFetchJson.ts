export class HttpRequestError extends Error {
  code: string;
  status?: number;
  details?: unknown;

  constructor({
    code,
    message,
    status,
    details
  }: {
    code: string;
    message: string;
    status?: number;
    details?: unknown;
  }) {
    super(message);
    this.name = 'HttpRequestError';
    this.code = code;
    if (typeof status === 'number') {
      this.status = status;
    }
    this.details = details;
  }
}

function sanitizeBodyPreview(raw: string, maxLength = 240): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (!normalized) return '(empty)';
  return normalized.length > maxLength ? `${normalized.slice(0, maxLength)}…` : normalized;
}

function isHtmlBody(value: string): boolean {
  const text = value.trim().toLowerCase();
  return (
    text.startsWith('<!doctype html') ||
    text.startsWith('<html') ||
    text.includes('<title>supabase.co') ||
    text.includes('<title>cloudflare')
  );
}

export async function parseJsonResponse(response: Response): Promise<unknown> {
  const contentType = response.headers.get('content-type')?.toLowerCase() || '';
  const rawText = await response.text();

  const isHtml =
    contentType.includes('text/html') ||
    /^\s*<!doctype html/i.test(rawText) ||
    /^\s*<html/i.test(rawText);

  let body: unknown = null;

  if (contentType.includes('application/json')) {
    try {
      body = rawText ? JSON.parse(rawText) : null;
    } catch {
      throw {
        code: 'INVALID_JSON_RESPONSE',
        status: response.status,
        message: 'O servidor retornou um JSON inválido.'
      };
    }
  }

  if (!response.ok) {
    throw {
      code: isHtml ? 'HTML_ERROR_RESPONSE' : (body as Record<string, unknown> | null)?.code || 'HTTP_ERROR',
      status: response.status,
      message: isHtml
        ? `Servidor indisponível. HTTP ${response.status}.`
        : (body as Record<string, unknown> | null)?.message ||
          (body as Record<string, unknown> | null)?.error_description ||
          (body as Record<string, unknown> | null)?.error ||
          `Erro HTTP ${response.status}`,
      details: isHtml ? { contentType } : body
    };
  }

  if (isHtml) {
    throw {
      code: 'UNEXPECTED_HTML_RESPONSE',
      status: response.status,
      message: 'O servidor retornou uma página HTML em vez de JSON.'
    };
  }

  return body;
}

export async function safeFetchJson<T>(
  url: string,
  options: RequestInit & {
    timeoutMs?: number;
    operation?: string;
  } = {}
): Promise<T> {
  const controller = new AbortController();
  const timeoutMs = options.timeoutMs ?? 10_000;
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  const startedAt = Date.now();

  try {
    const response = await fetch(url, {
      ...options,
      signal: options.signal ?? controller.signal
    });

    const contentType = response.headers.get('content-type')?.toLowerCase() ?? '';
    const raw = await response.text();
    const elapsedMs = Date.now() - startedAt;
    const responseType = contentType.includes('application/json')
      ? 'json'
      : isHtmlBody(raw)
        ? 'html'
        : 'text';
    const bodyPreview = sanitizeBodyPreview(raw);

    console.warn(
      `[HTTP] operation=${options.operation ?? 'unknown'} url=${url} status=${response.status} contentType=${contentType || 'unknown'} elapsedMs=${elapsedMs} ok=${String(response.ok)} responseType=${responseType} bodyPreview=${bodyPreview}`
    );

    if (!response.ok) {
      const html = contentType.includes('text/html') || isHtmlBody(raw);
      let parsedError: Record<string, unknown> | null = null;

      if (contentType.includes('application/json')) {
        try {
          parsedError = raw ? (JSON.parse(raw) as Record<string, unknown>) : null;
        } catch {
          parsedError = null;
        }
      }

      throw new HttpRequestError({
        code: response.status === 522 ? 'SUPABASE_TIMEOUT' : html ? 'HTML_ERROR_RESPONSE' : 'HTTP_ERROR',
        status: response.status,
        message:
          response.status === 522
            ? 'O servidor demorou para responder.'
            : (typeof parsedError?.message === 'string' && parsedError.message) ||
              (typeof parsedError?.error_description === 'string' && parsedError.error_description) ||
              (typeof parsedError?.error === 'string' && parsedError.error) ||
              `Erro HTTP ${response.status}`,
        details: {
          contentType,
          isHtml: html,
          operation: options.operation
        }
      });
    }

    if (!contentType.includes('application/json')) {
      throw new HttpRequestError({
        code: 'UNEXPECTED_CONTENT_TYPE',
        status: response.status,
        message: 'O servidor retornou um formato inesperado.',
        details: {
          contentType,
          operation: options.operation
        }
      });
    }

    try {
      return JSON.parse(raw) as T;
    } catch {
      throw new HttpRequestError({
        code: 'INVALID_JSON_RESPONSE',
        status: response.status,
        message: 'O servidor retornou uma resposta inválida.',
        details: {
          operation: options.operation
        }
      });
    }
  } catch (error) {
    if (error instanceof DOMException && error.name === 'AbortError') {
      throw new HttpRequestError({
        code: 'REQUEST_TIMEOUT',
        message: 'A conexão demorou demais.',
        details: {
          operation: options.operation
        }
      });
    }

    if (error instanceof HttpRequestError) {
      throw error;
    }

    throw new HttpRequestError({
      code: 'NETWORK_ERROR',
      message: error instanceof Error ? error.message : String(error),
      details: {
        operation: options.operation
      }
    });
  } finally {
    clearTimeout(timeoutId);
  }
}
