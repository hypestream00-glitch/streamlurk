import type { AdminUser, AdminUserPatch, IAdminService } from '@streamlurk/shared';

const DEMO_USERS: AdminUser[] = [
  {
    id: 'demo-admin-0000-0000-0000-000000000000',
    username: 'admin_demo',
    email: 'admin@streamlurk.local',
    role: 'admin',
    status: 'approved',
    blockedReason: null,
    displayName: 'Admin Demo',
    avatarUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  },
  {
    id: 'demo-user-0000-0000-0000-000000000001',
    username: 'convidado_demo',
    email: 'demo@streamlurk.local',
    role: 'user',
    status: 'pending',
    blockedReason: null,
    displayName: 'Convidado Demo',
    avatarUrl: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  }
];

export class MockAdminService implements IAdminService {
  private readonly users = DEMO_USERS.map((user) => ({ ...user }));

  async listUsers(): Promise<AdminUser[]> {
    return this.users.map((user) => ({ ...user }));
  }

  async updateUser(userId: string, patch: AdminUserPatch): Promise<AdminUser> {
    const user = this.users.find((candidate) => candidate.id === userId);
    if (!user) {
      throw new Error('Usuário não encontrado.');
    }

    Object.assign(user, patch, { updatedAt: new Date().toISOString() });
    return { ...user };
  }

  async removeUser(userId: string): Promise<void> {
    const index = this.users.findIndex((candidate) => candidate.id === userId);
    if (index === -1) {
      throw new Error('Usuário não encontrado.');
    }
    this.users.splice(index, 1);
  }
}
