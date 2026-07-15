import type { SupabaseClient } from '@supabase/supabase-js';

import { KickOAuthClient } from '../kick/KickOAuthClient';
import { hasRequiredKickScopes, missingRequiredKickScopes } from '../kick/kickScopes';
import { decryptToken, encryptToken } from '../kick/tokenCrypto';

import { getSupabaseAdminClient } from './supabaseClient';


export async function refreshKickToken(client: SupabaseClient, profileId: string): Promise<void> {
  const adminClient = getSupabaseAdminClient();

  const { data, error } = await adminClient
    .from('kick_accounts')
    .select('refresh_token_encrypted, token_expires_at')
    .eq('profile_id', profileId)
    .maybeSingle();

  if (error) {
    throw new Error(error.message);
  }

  if (!data?.refresh_token_encrypted) {
    return;
  }

  const expiresAt = data.token_expires_at ? new Date(data.token_expires_at) : null;
  const shouldRefresh = !expiresAt || expiresAt.getTime() <= Date.now() + 5 * 60 * 1000;
  if (!shouldRefresh) {
    return;
  }

  const refreshToken = decryptToken(data.refresh_token_encrypted);
  const kickClient = new KickOAuthClient();
  const refreshed = await kickClient.refreshToken(refreshToken);

  const nextExpiresAt = refreshed.expiresInSeconds
    ? new Date(Date.now() + refreshed.expiresInSeconds * 1000).toISOString()
    : null;

  const fullUpdate = await adminClient
    .from('kick_accounts')
    .update({
      access_token_encrypted: encryptToken(refreshed.accessToken),
      refresh_token_encrypted: refreshed.refreshToken ? encryptToken(refreshed.refreshToken) : null,
      granted_scopes: refreshed.grantedScopes ?? [],
      oauth_version: 2,
      reauthorization_required: !hasRequiredKickScopes(refreshed.grantedScopes),
      reauthorization_reason: hasRequiredKickScopes(refreshed.grantedScopes)
        ? null
        : `missing_scopes:${missingRequiredKickScopes(refreshed.grantedScopes).join(',')}`,
      token_expires_at: nextExpiresAt,
      updated_at: new Date().toISOString()
    })
    .eq('profile_id', profileId);

  const updateError = fullUpdate.error;

  if (updateError && updateError.message.toLowerCase().includes('granted_scopes')) {
    const fallbackUpdate = await adminClient
      .from('kick_accounts')
      .update({
        access_token_encrypted: encryptToken(refreshed.accessToken),
        refresh_token_encrypted: refreshed.refreshToken ? encryptToken(refreshed.refreshToken) : null,
        token_expires_at: nextExpiresAt,
        updated_at: new Date().toISOString()
      })
      .eq('profile_id', profileId);

    if (fallbackUpdate.error) {
      throw new Error(fallbackUpdate.error.message);
    }
    return;
  }

  if (updateError) {
    throw new Error(updateError.message);
  }
}
