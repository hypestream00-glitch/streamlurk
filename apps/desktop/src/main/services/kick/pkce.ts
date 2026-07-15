import { createHash, createHmac, randomBytes } from 'node:crypto';

const STATE_TTL_MS = 5 * 60 * 1000;
let generatedStateSecret: string | null = null;
let fallbackWarningShown = false;

function base64UrlEncode(buffer: Buffer): string {
  return buffer.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
}

export function createPkcePair(): PkcePair {
  const codeVerifier = base64UrlEncode(randomBytes(32));
  const codeChallenge = base64UrlEncode(createHash('sha256').update(codeVerifier).digest());
  return { codeVerifier, codeChallenge };
}

function getStateSecret(): string {
  const configured = process.env.KICK_STATE_SECRET?.trim();
  if (configured && configured.length > 0) {
    return configured;
  }

  if (!generatedStateSecret) {
    generatedStateSecret = base64UrlEncode(randomBytes(32));
  }

  if (!fallbackWarningShown) {
    fallbackWarningShown = true;
    console.warn(
      '[Kick OAuth] KICK_STATE_SECRET ausente. Usando segredo efemero nesta execucao para evitar falha de login.'
    );
  }

  return generatedStateSecret;
}

export function createOAuthState(attemptId?: string): string {
  const stateSecret = getStateSecret();

  const nonce = base64UrlEncode(randomBytes(16));
  const expiresAt = String(Date.now() + STATE_TTL_MS);
  const payload = attemptId ? `${attemptId}.${nonce}.${expiresAt}` : `${nonce}.${expiresAt}`;
  const signature = createHmac('sha256', stateSecret)
    .update(payload)
    .digest('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');
  return `${payload}.${signature}`;
}



