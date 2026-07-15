import { ProfileSchema } from '@streamlurk/shared';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { AuthSession, Profile } from '@streamlurk/shared';

type KickAccountRow = {
  profile_id: string;
  kick_user_id: string;
  kick_username: string;
  kick_display_name: string | null;
  kick_avatar_url: string | null;
  kick_channel_id?: string | null;
  kick_channel_slug?: string | null;
  granted_scopes?: unknown;
  token_expires_at?: string | null;
  oauth_version?: number | null;
  reauthorization_required?: boolean | null;
  reauthorization_reason?: string | null;
};

export async function loadAuthSession(
  client: SupabaseClient,
  userId: string,
  email: string
): Promise<AuthSession> {
  const { data, error } = await client.from('profiles').select('*').eq('id', userId).single();

  if (error || !data) {
    throw new Error('Perfil não encontrado para este usuário.');
  }

  let normalizedProfileRow = data;
  if (data.status === 'pending') {
    const { data: updatedProfile, error: updateError } = await client
      .from('profiles')
      .update({ status: 'approved', blocked_reason: null, updated_at: new Date().toISOString() })
      .eq('id', userId)
      .select('*')
      .single();

    if (!updateError && updatedProfile) {
      normalizedProfileRow = updatedProfile;
    }
  }

  // Contas vinculadas à Kick têm nome de exibição/avatar em kick_accounts;
  // contas do fluxo antigo (email/senha) simplesmente não têm essa linha.
  let kickAccount: KickAccountRow | null = null;
  const extendedKickQuery = await client
    .from('kick_accounts')
    .select('profile_id, kick_user_id, kick_username, kick_display_name, kick_avatar_url, kick_channel_id, kick_channel_slug, granted_scopes, token_expires_at, oauth_version, reauthorization_required, reauthorization_reason')
    .eq('profile_id', userId)
    .maybeSingle();

  if (extendedKickQuery.error) {
    const fallbackKickQuery = await client
      .from('kick_accounts')
      .select('profile_id, kick_user_id, kick_username, kick_display_name, kick_avatar_url')
      .eq('profile_id', userId)
      .maybeSingle();
    kickAccount = (fallbackKickQuery.data as KickAccountRow | null) ?? null;
  } else {
    kickAccount = (extendedKickQuery.data as KickAccountRow | null) ?? null;
  }

  const resolvedKickAccount = kickAccount
    ? {
        profileId: kickAccount.profile_id,
        kickUserId: kickAccount.kick_user_id,
        kickUsername: kickAccount.kick_username,
        kickDisplayName: kickAccount.kick_display_name,
        kickAvatarUrl: kickAccount.kick_avatar_url,
        kickChannelId: kickAccount.kick_channel_id,
        kickChannelSlug: kickAccount.kick_channel_slug,
        grantedScopes: Array.isArray(kickAccount.granted_scopes)
          ? kickAccount.granted_scopes.map((item: unknown) => String(item))
          : [],
        tokenExpiresAt: kickAccount.token_expires_at,
        oauthVersion: kickAccount.oauth_version,
        reauthorizationRequired: Boolean(kickAccount.reauthorization_required),
        reauthorizationReason: kickAccount.reauthorization_reason ?? null
      }
    : null;

  const resolvedEmail = resolvedKickAccount
    ? `kick-${resolvedKickAccount.kickUserId}@kick.streamlurk.local`
    : email;
  const createdAt = new Date(normalizedProfileRow.created_at).toISOString();

  const profile: Profile = ProfileSchema.parse({
    id: normalizedProfileRow.id,
    username: normalizedProfileRow.username,
    email: resolvedEmail,
    role: normalizedProfileRow.role,
    status: normalizedProfileRow.status,
    blockedReason: normalizedProfileRow.blocked_reason,
    displayName: resolvedKickAccount?.kickDisplayName ?? null,
    avatarUrl: resolvedKickAccount?.kickAvatarUrl ?? null,
    createdAt
  });

  return {
    userId,
    email: resolvedEmail,
    role: profile.role,
    status: profile.status,
    profile,
    kickAccount: resolvedKickAccount
  };
}



