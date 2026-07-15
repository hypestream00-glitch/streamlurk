import { z } from 'zod';

import { ProfileSchema } from './user.js';

const AppPresenceStatusSchema = z.enum(['online', 'reconnecting', 'offline']);

export const AdminUserSchema = ProfileSchema.extend({
  updatedAt: z.string().datetime().nullable().optional()
});

export type AdminUser = z.infer<typeof AdminUserSchema>;

export interface AdminUserPatch {
  role?: 'admin' | 'user';
  status?: 'pending' | 'approved' | 'blocked';
  blockedReason?: string | null;
  username?: string;
}

export const AdminUsersPresenceUserSchema = z.object({
  userId: z.string().uuid(),
  name: z.string(),
  email: z.string().email().nullable(),
  role: z.enum(['admin', 'user']),
  channel: z.string().nullable(),
  accountStatus: z.enum(['pending', 'approved', 'blocked']),
  appStatus: AppPresenceStatusSchema,
  liveOnline: z.boolean(),
  slotCount: z.number().int().min(0),
  queueCount: z.number().int().min(0),
  points: z.number().int().min(0),
  lastHeartbeat: z.string().datetime().nullable(),
  connectedAt: z.string().datetime().nullable(),
  lastSeen: z.string().datetime().nullable(),
  version: z.string().nullable(),
  deviceId: z.string().nullable(),
  sessionId: z.string().nullable(),
  rotationChannel: z.string().nullable(),
  lastDisconnectedAt: z.string().datetime().nullable(),
  appLastSeen: z.string().datetime().nullable()
});

export type AdminUsersPresenceUser = z.infer<typeof AdminUsersPresenceUserSchema>;

export const AdminUsersPresenceSummarySchema = z.object({
  totalUsers: z.number().int().min(0),
  onlineUsers: z.number().int().min(0),
  reconnectingUsers: z.number().int().min(0),
  offlineUsers: z.number().int().min(0),
  liveOnlineUsers: z.number().int().min(0),
  connectedUsers: z.number().int().min(0),
  heartbeatIntervalSeconds: z.number().int().min(1),
  reconnectingAfterSeconds: z.number().int().min(1),
  offlineAfterSeconds: z.number().int().min(1),
  generatedAt: z.string().datetime()
});

export type AdminUsersPresenceSummary = z.infer<typeof AdminUsersPresenceSummarySchema>;

export const AdminUsersPresenceResponseSchema = z.object({
  summary: AdminUsersPresenceSummarySchema,
  users: z.array(AdminUsersPresenceUserSchema)
});

export type AdminUsersPresenceResponse = z.infer<typeof AdminUsersPresenceResponseSchema>;
