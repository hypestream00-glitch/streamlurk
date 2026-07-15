import { z } from 'zod';

export const UserRoleSchema = z.enum(['admin', 'user']);
export type UserRole = z.infer<typeof UserRoleSchema>;

export const ProfileStatusSchema = z.enum(['pending', 'approved', 'blocked']);
export type ProfileStatus = z.infer<typeof ProfileStatusSchema>;

export const ProfileSchema = z.object({
  id: z.string().uuid(),
  username: z.string().min(3).max(24),
  email: z.string().email(),
  role: UserRoleSchema,
  status: ProfileStatusSchema,
  blockedReason: z.string().nullable(),
  displayName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  createdAt: z.string().datetime()
});
export type Profile = z.infer<typeof ProfileSchema>;





