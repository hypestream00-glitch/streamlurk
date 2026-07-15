import { REQUIRED_KICK_SCOPES } from './kickOAuthConfig';

export function normalizeScopes(scopes: unknown): string[] {
  if (Array.isArray(scopes)) {
    return scopes
      .map((scope) => String(scope ?? '').trim().toLowerCase())
      .filter((scope) => scope.length > 0);
  }

  if (typeof scopes === 'string') {
    return scopes
      .split(/[ ,]+/)
      .map((scope) => scope.trim().toLowerCase())
      .filter((scope) => scope.length > 0);
  }

  return [];
}

export function hasRequiredKickScopes(grantedScopes: string[] | null | undefined): boolean {
  const granted = new Set(normalizeScopes(grantedScopes));
  return REQUIRED_KICK_SCOPES.every((scope) => granted.has(scope));
}

export function missingRequiredKickScopes(grantedScopes: string[] | null | undefined): string[] {
  const granted = new Set(normalizeScopes(grantedScopes));
  return REQUIRED_KICK_SCOPES.filter((scope) => !granted.has(scope));
}
