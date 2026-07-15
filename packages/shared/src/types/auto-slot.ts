import { z } from 'zod';

export const AutoQueueSourceModeSchema = z.enum(['CONNECTED_USERS', 'MANUAL']);
export type AutoQueueSourceMode = z.infer<typeof AutoQueueSourceModeSchema>;

export const ConnectedKickChannelSchema = z.object({
  userId: z.string().uuid(),
  username: z.string(),
  channelName: z.string().min(1)
});
export type ConnectedKickChannel = z.infer<typeof ConnectedKickChannelSchema>;

export const ConnectedKickChannelsPayloadSchema = z.object({
  channels: z.array(ConnectedKickChannelSchema),
  queueText: z.string(),
  total: z.number().int().min(0),
  source: AutoQueueSourceModeSchema
});
export type ConnectedKickChannelsPayload = z.infer<typeof ConnectedKickChannelsPayloadSchema>;

export const AutoSlotGlobalConfigSchema = z.object({
  enabled: z.boolean(),
  queueSourceMode: AutoQueueSourceModeSchema,
  fillEmptySlots: z.boolean(),
  autoSwitch: z.boolean(),
  skipOffline: z.boolean(),
  requeueAtEnd: z.boolean(),
  noRepeatBeforeHoursEnabled: z.boolean(),
  noRepeatBeforeHours: z.number().int().min(1).max(168),
  durationHours: z.number().int().min(0).max(72),
  durationMinutes: z.number().int().min(0).max(59),
  globalQueue: z.array(z.string().min(1)),
  favorites: z.array(z.string().min(1)),
  updatedAt: z.string().datetime().nullable(),
  updatedBy: z.string().uuid().nullable()
});

export type AutoSlotGlobalConfig = z.infer<typeof AutoSlotGlobalConfigSchema>;

export const AutoSlotClientStatusInputSchema = z.object({
  appVersion: z.string().min(1),
  totalSlots: z.number().int().min(0).max(50),
  occupiedSlots: z.number().int().min(0).max(50),
  slotChannels: z.record(z.string(), z.string().nullable()),
  rotationChannelSlug: z.string().nullable(),
  heartbeatAt: z.string().datetime()
});

export type AutoSlotClientStatusInput = z.infer<typeof AutoSlotClientStatusInputSchema>;

export const AutoSlotClientStatusSchema = z.object({
  userId: z.string().uuid(),
  email: z.string().email(),
  displayName: z.string().nullable(),
  appVersion: z.string(),
  totalSlots: z.number().int().min(0),
  occupiedSlots: z.number().int().min(0),
  slotChannels: z.record(z.string(), z.string().nullable()),
  lastSeenAt: z.string().datetime(),
  isOnline: z.boolean(),
  appConnected: z.boolean(),
  rotationChannelSlug: z.string().nullable(),
  statusChecked: z.boolean(),
  isOnlineKick: z.boolean(),
  playbackAvailable: z.boolean(),
  blocked: z.boolean(),
  removed: z.boolean(),
  lastHeartbeatAt: z.string().datetime().nullable(),
  lastKickCheckAt: z.string().datetime().nullable(),
  assignedSlotId: z.number().int().min(1).max(15).nullable(),
  lastAssignedAt: z.string().datetime().nullable(),
  rotationCount: z.number().int().min(0),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable()
});

export type AutoSlotClientStatus = z.infer<typeof AutoSlotClientStatusSchema>;

export const SlotAssignmentTypeSchema = z.enum(['automatic', 'manual', 'premium']);
export type SlotAssignmentType = z.infer<typeof SlotAssignmentTypeSchema>;

export const SlotAssignmentSourceSchema = z.enum([
  'automatic_rotation',
  'manual_admin',
  'points_claim',
  'premium_manual'
]);
export type SlotAssignmentSource = z.infer<typeof SlotAssignmentSourceSchema>;

export const SlotPlayerStatusSchema = z.enum([
  'empty',
  'searching',
  'reserved',
  'waiting',
  'loading',
  'live',
  'playing',
  'offline_grace_period',
  'error'
]);
export type SlotPlayerStatus = z.infer<typeof SlotPlayerStatusSchema>;

export const RotationExclusionReasonSchema = z.enum([
  'app_disconnected',
  'heartbeat_expired',
  'rotation_disabled',
  'channel_missing',
  'status_not_checked',
  'status_stale',
  'channel_offline',
  'playback_unavailable',
  'already_assigned',
  'blocked',
  'removed',
  'kick_http_403'
]);
export type RotationExclusionReason = z.infer<typeof RotationExclusionReasonSchema>;

export const RotationSlotStateSchema = z.object({
  id: z.number().int().min(1).max(15),
  assignmentType: SlotAssignmentTypeSchema,
  assignmentSource: SlotAssignmentSourceSchema,
  channelSlug: z.string().nullable(),
  userId: z.string().uuid().nullable(),
  assignedAt: z.string().datetime().nullable(),
  rotationExpiresAt: z.string().datetime().nullable(),
  playerStatus: SlotPlayerStatusSchema,
  assignmentCycleId: z.string().nullable().optional()
});
export type RotationSlotState = z.infer<typeof RotationSlotStateSchema>;

export const ConnectedRotationUserSchema = z.object({
  userId: z.string().uuid(),
  username: z.string(),
  kickUserId: z.string().nullable().optional(),
  kickChannelId: z.string().nullable().optional(),
  kickChannelName: z.string().nullable(),
  kickChannelUrl: z.string().nullable(),
  channelSlug: z.string().nullable(),
  kickLiveStatus: z.enum(['LIVE', 'OFFLINE', 'UNKNOWN', 'UNAUTHORIZED', 'UNCONFIGURED']),
  grantedScopes: z.array(z.string()).optional(),
  scopesValid: z.boolean().optional(),
  reauthorizationRequired: z.boolean().optional(),
  reauthorizationReason: z.string().nullable().optional(),
  appConnected: z.boolean(),
  connectedAt: z.string().datetime(),
  lastHeartbeatAt: z.string().datetime().nullable(),
  heartbeatValid: z.boolean(),
  statusChecked: z.boolean(),
  isOnline: z.boolean(),
  playbackAvailable: z.boolean(),
  isApproved: z.boolean(),
  isBlocked: z.boolean(),
  isSuspended: z.boolean(),
  viewers: z.number().int().min(0).nullable(),
  title: z.string().nullable(),
  category: z.string().nullable(),
  thumbnail: z.string().nullable(),
  lastKickCheckAt: z.string().datetime().nullable(),
  assignedSlotId: z.number().int().min(1).max(15).nullable(),
  rotationStartedAt: z.string().datetime().nullable(),
  blocked: z.boolean(),
  removed: z.boolean(),
  errorCode: z.string().nullable(),
  exclusionReason: RotationExclusionReasonSchema.nullable(),
  queuePosition: z.number().int().min(0).nullable(),
  rotationCount: z.number().int().min(0),
  lastAssignedAt: z.string().datetime().nullable()
});
export type ConnectedRotationUser = z.infer<typeof ConnectedRotationUserSchema>;

export const RotationQueueItemSchema = z.object({
  userId: z.string().uuid(),
  channelSlug: z.string(),
  queuePosition: z.number().int().min(0),
  lastAssignedAt: z.string().datetime().nullable(),
  rotationCount: z.number().int().min(0),
  exclusionReason: RotationExclusionReasonSchema.nullable(),
  streamStatus: z.enum(['LIVE', 'OFFLINE']).optional(),
  appPresence: z.enum(['ONLINE', 'OFFLINE']).optional(),
  queueJoinedAt: z.string().datetime().optional(),
  lastDisplayedAt: z.string().datetime().nullable().optional(),
  currentSlotId: z.number().int().min(1).max(15).nullable().optional(),
  totalDisplayTime: z.number().int().min(0).optional(),
  cycleDisplayCount: z.number().int().min(0).optional(),
  cooldownUntil: z.string().datetime().nullable().optional(),
  eligibilityStatus: z.string().optional(),
  inQueue: z.boolean().optional(),
  reservedForSlot: z.number().int().min(1).max(15).nullable().optional(),
  updatedAt: z.string().datetime().optional()
});
export type RotationQueueItem = z.infer<typeof RotationQueueItemSchema>;

export const RotationSnapshotSchema = z.object({
  generatedAt: z.string().datetime(),
  connectedUsers: z.number().int().min(0),
  eligibleOnlineUsers: z.number().int().min(0),
  queuedUsers: z.number().int().min(0),
  activeSlots: z.array(RotationSlotStateSchema),
  queue: z.array(RotationQueueItemSchema),
  users: z.array(ConnectedRotationUserSchema)
});
export type RotationSnapshot = z.infer<typeof RotationSnapshotSchema>;
