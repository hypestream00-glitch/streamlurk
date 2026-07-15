import type {
  AuthSession,
  IAuthService,
  KickSignInOptions,
  KickSignInResult,
  Profile,
  SignUpInput
} from '@streamlurk/shared';

export const DEMO_PROFILE: Profile = {
  id: 'demo-0000-0000-0000-000000000000',
  username: 'convidado_demo',
  email: 'demo@streamlurk.local',
  role: 'user',
  status: 'approved',
  blockedReason: null,
  displayName: 'Convidado Demo',
  avatarUrl: null,
  createdAt: new Date().toISOString()
};

const DEMO_SESSION: AuthSession = {
  userId: DEMO_PROFILE.id,
  email: DEMO_PROFILE.email,
  role: DEMO_PROFILE.role,
  status: DEMO_PROFILE.status,
  profile: DEMO_PROFILE,
  kickAccount: null
};

/**
 * Implementação de demonstração do IAuthService, usada quando
 * SUPABASE_URL/SUPABASE_ANON_KEY estão ausentes ou inválidos.
 *
 * Nunca faz nenhuma chamada de rede: qualquer signIn/signUp/signInWithKick
 * simplesmente "loga" no usuário demo, já aprovado, para que o app funcione
 * localmente antes de o Supabase e o OAuth da Kick serem configurados.
 */
export class MockAuthService implements IAuthService {
  private session: AuthSession | null = DEMO_SESSION;
  private readonly listeners = new Set<(session: AuthSession | null) => void>();

  async signUp(_input: SignUpInput): Promise<AuthSession> {
    this.session = DEMO_SESSION;
    this.notify();
    return DEMO_SESSION;
  }

  async signInWithPassword(_email: string, _password: string): Promise<AuthSession> {
    this.session = DEMO_SESSION;
    this.notify();
    return DEMO_SESSION;
  }

  async signInWithKick(_options?: KickSignInOptions): Promise<KickSignInResult> {
    this.session = DEMO_SESSION;
    this.notify();
    const now = Date.now();
    return {
      status: 'STARTED',
      attemptId: 'mock-attempt',
      expiresAt: new Date(now + 120_000).toISOString(),
      authorizeUrl: 'https://kick.com'
    };
  }

  onOAuthError(_callback: (message: string) => void): () => void {
    // Modo demo nunca falha OAuth (não tenta rede nenhuma) — nada a assinar.
    return () => {};
  }

  async signOut(): Promise<void> {
    this.session = null;
    this.notify();
  }

  async getSession(): Promise<AuthSession | null> {
    return this.session;
  }

  async requestPasswordReset(_email: string): Promise<void> {
    // Modo demo: não existe e-mail real para enviar — no-op silencioso.
  }

  onSessionChange(callback: (session: AuthSession | null) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener(this.session);
    }
  }
}



