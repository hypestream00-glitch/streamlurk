import type { AdminUser, AdminUserPatch } from '../types/admin.js';

export interface IAdminService {
  listUsers(): Promise<AdminUser[]>;
  updateUser(userId: string, patch: AdminUserPatch): Promise<AdminUser>;
  removeUser(userId: string): Promise<void>;
}
