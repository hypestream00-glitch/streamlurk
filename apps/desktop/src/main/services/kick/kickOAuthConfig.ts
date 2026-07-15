/**
 * ============================================================================
 * ATENÇÃO — VALORES A CONFIRMAR ANTES DE USAR EM PRODUÇÃO
 * ============================================================================
 * Não tive acesso às ferramentas de navegação/busca neste ambiente para
 * verificar ao vivo a documentação oficial da Kick (docs.kick.com) no momento
 * em que este arquivo foi escrito. Os endpoints abaixo refletem o que existe
 * no meu conhecimento sobre a API pública OAuth da Kick (lançada em 2025,
 * baseada em OAuth 2.1 + PKCE obrigatório, domínio de identidade
 * `id.kick.com` separado do domínio de API `api.kick.com`).
 *
 * Antes de usar isso de verdade:
 * 1. Confirme os 4 endpoints abaixo em https://docs.kick.com
 * 2. Confirme os nomes exatos dos scopes necessários
 * 3. Confirme o formato da resposta de /users (json — ajuste
 *    `KickOAuthClient.fetchProfile` se os nomes dos campos forem diferentes)
 * 4. Confirme se o Kick Developer Portal aceita redirect_uri com esquema
 *    customizado (`streamlurk://...`) ou exige um redirect http(s)/loopback
 *    — se exigir, troque a estratégia em `protocolHandler.ts` por um
 *    servidor HTTP local (`http://127.0.0.1:PORT/callback`).
 *
 * Isolar esses valores aqui (em vez de espalhá-los pelo código) é
 * exatamente para tornar essa correção, se necessária, um ajuste em um
 * único arquivo.
 * ============================================================================
 */

const defaultRedirectUri = 'https://ezbsdzngtxdznnrjktid.supabase.co/functions/v1/kick-callback';
export const REQUIRED_KICK_SCOPES = ['user:read', 'channel:read', 'events:subscribe'] as const;

export function buildKickScopeParameter(): string {
  return REQUIRED_KICK_SCOPES.join(' ');
}

export function getKickOAuthConfig() {
  return {
    authorizeUrl: 'https://id.kick.com/oauth/authorize',
    tokenUrl: 'https://id.kick.com/oauth/token',
    revokeUrl: 'https://id.kick.com/oauth/revoke',
    userInfoUrl: 'https://api.kick.com/public/v1/users',
    scopes: [...REQUIRED_KICK_SCOPES],
    clientId: process.env.KICK_CLIENT_ID ?? '',
    clientSecret: process.env.KICK_CLIENT_SECRET ?? '',
    redirectUri: process.env.KICK_REDIRECT_URI ?? defaultRedirectUri,
    electronRedirectUri: process.env.KICK_ELECTRON_REDIRECT_URI ?? 'streamlurk://auth/kick/callback'
  } as const;
}

export function isKickOAuthConfigured(): boolean {
  const config = getKickOAuthConfig();
  return config.clientId.trim().length > 0;
}



