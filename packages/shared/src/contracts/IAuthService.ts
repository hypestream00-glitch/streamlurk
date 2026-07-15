import type { AuthSession } from '../types/auth.js';

export interface SignUpInput {
  email: string;
  password: string;
  username: string;
  inviteCode: string;
}

export type KickAuthMode = 'auto' | 'embedded' | 'external';

export interface KickSignInOptions {
  forceRestart?: boolean;
  authMode?: KickAuthMode;
}

export interface KickSignInResult {
  status: 'STARTED' | 'EXISTING_ATTEMPT';
  attemptId: string;
  expiresAt: string;
  authorizeUrl: string;
}

export interface IAuthService {
  /**
   * Fluxo de login/cadastro por convite (email + senha). Mantido como
   * fallback administrativo — o fluxo principal para a comunidade é
   * signInWithKick().
   */
  signUp(input: SignUpInput): Promise<AuthSession>;
  signInWithPassword(email: string, password: string): Promise<AuthSession>;
  requestPasswordReset(email: string): Promise<void>;

  /**
   * Inicia o login via OAuth da Kick, abrindo o navegador padrão do sistema.
   * Resolve assim que o navegador é aberto — a sessão resultante chega mais
   * tarde, de forma assíncrona, pelo mesmo onSessionChange() de sempre
   * (depois que o usuário autoriza e o callback é processado). Erros do
   * fluxo OAuth (negado, state inválido, falha na troca do token) chegam
   * por onOAuthError(), não pela Promise deste método.
   */
  signInWithKick(options?: KickSignInOptions): Promise<KickSignInResult>;
  onOAuthError(callback: (message: string) => void): () => void;

  signOut(): Promise<void>;
  getSession(): Promise<AuthSession | null>;
  onSessionChange(callback: (session: AuthSession | null) => void): () => void;
}







