import type { AdminUser, AdminUserPatch, IAdminService } from '@streamlurk/shared';

import { getSupabaseAdminClient } from './supabaseClient';


interface ProfileRow {
  id: string;
  username: string;
  role: 'admin' | 'user';
  status: 'pending' | 'approved' | 'blocked';
  blocked_reason: string | null;
  created_at: string;
  updated_at: string | null;
}

export class SupabaseAdminService implements IAdminService {
  private readonly client = getSupabaseAdminClient();

  async listUsers(): Promise<AdminUser[]> {
    const { data: profileRows, error: profilesError } = await this.client
      .from('profiles')
      .select('*')
      .order('created_at', { ascending: false });

    if (profilesError) {
      throw new Error(profilesError.message);
    }

    const { data: authUsersData, error: authUsersError } = await this.client.auth.admin.listUsers();
    if (authUsersError) {
      throw new Error(authUsersError.message);
    }

    const authUsers = new Map(authUsersData?.users.map((user) => [user.id, user.email ?? '']) ?? []);

    return (profileRows ?? []).map((row) => this.toAdminUser(row as ProfileRow, authUsers.get(row.id) ?? ''));
  }

  async updateUser(userId: string, patch: AdminUserPatch): Promise<AdminUser> {
    const nextPatch: Record<string, unknown> = { updated_at: new Date().toISOString() };

    if (patch.role) nextPatch.role = patch.role;
    if (patch.status) nextPatch.status = patch.status;
    if ('blockedReason' in patch) nextPatch.blocked_reason = patch.blockedReason ?? null;
    if (patch.username) nextPatch.username = patch.username.trim();

    const { data, error } = await this.client
      .from('profiles')
      .update(nextPatch)
      .eq('id', userId)
      .select('*')
      .single();

    if (error || !data) {
      throw new Error(error?.message ?? 'Não foi possível atualizar o usuário.');
    }

    return this.toAdminUser(data as ProfileRow, '');
  }

  async removeUser(userId: string): Promise<void> {
    const { error } = await this.client.auth.admin.deleteUser(userId);
    if (error) {
      throw new Error(error.message);
    }
  }

  private toAdminUser(row: ProfileRow, email: string): AdminUser {
    return {
      id: row.id,
      username: row.username,
      email,
      role: row.role,
      status: row.status,
      blockedReason: row.blocked_reason,
      displayName: null,
      avatarUrl: null,
      createdAt: row.created_at,
      updatedAt: row.updated_at ?? row.created_at
    };
  }
}
