import type { KickAccount } from './kick.js';
import type { Profile, ProfileStatus, UserRole } from './user.js';

export interface AuthSession {
  userId: string;
  email: string;
  role: UserRole;
  status: ProfileStatus;
  profile: Profile;
  kickAccount: KickAccount | null;
}

export type KickOAuthAttemptStatus = 'PENDING' | 'COMPLETED' | 'FAILED' | 'CANCELLED' | 'EXPIRED';

export interface KickOAuthAttemptSnapshot {
  attemptId: string;
  status: KickOAuthAttemptStatus;
  errorCode: string | null;
  errorMessage: string | null;
  expiresAt: string;
  updatedAt: string;
  state: string;
  callbackReceived: boolean;
  codePresent: boolean;
  statePresent: boolean;
  attemptFound: boolean;
  verifierFound: boolean;
  tokenHttpStatus: number | null;
  accessTokenReceived: boolean;
  kickUserLoaded: boolean;
  streamlurkSessionCreated: boolean;
  sessionId: string | null;
  session: AuthSession | null;
}

export interface KickOAuthErrorPayload {
  message: string;
  attemptTime: string;
  correlationId: string;
  diagnosticCode: string;
  diagnosticFilePath: string | null;
  stage: string;
  endpoint: string | null;
  method: string | null;
  status: number | null;
  requestId: string | null;
  redirectUri: string | null;
  statePreview: string | null;
  codeChallengePreview: string | null;
  pkcePreview: string | null;
  error: string | null;
  errorDescription: string | null;
}







