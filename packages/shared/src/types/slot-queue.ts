import { z } from 'zod';

export const SlotQueueEntryStatusSchema = z.enum([
  'waiting',
  'ready',
  'loading',
  'active',
  'skipped',
  'finished',
  'left_queue'
]);
export type SlotQueueEntryStatus = z.infer<typeof SlotQueueEntryStatusSchema>;

export const SlotQueueSlotStatusSchema = z.enum(['empty', 'waiting', 'loading', 'active', 'finished', 'error', 'closed']);
export type SlotQueueSlotStatus = z.infer<typeof SlotQueueSlotStatusSchema>;

export const SlotQueueConfigSchema = z.object({
  enabled: z.boolean(),
  defaultDurationHours: z.number().int().min(1).max(24),
  maxQueuesPerUser: z.number().int().min(1).max(20),
  skipOfflineAction: z.enum(['remove', 'keep']),
  allowJoinAnySlot: z.boolean(),
  updatedAt: z.string().datetime().nullable()
});
export type SlotQueueConfig = z.infer<typeof SlotQueueConfigSchema>;

export const PremiumIneligiblePolicySchema = z.enum(['SKIP_AND_KEEP', 'SKIP_AND_MOVE_TO_END', 'REMOVE_FROM_QUEUE']);
export type PremiumIneligiblePolicy = z.infer<typeof PremiumIneligiblePolicySchema>;

export const PremiumOfflinePolicySchema = z.enum(['CONTINUE_COUNTDOWN', 'PAUSE_COUNTDOWN', 'END_SESSION']);
export type PremiumOfflinePolicy = z.infer<typeof PremiumOfflinePolicySchema>;

export const PremiumSlotSettingsSchema = z.object({
  enabled: z.boolean(),
  slotId: z.number().int().min(1).max(15),
  entryCostPoints: z.number().int().min(0),
  durationSeconds: z.number().int().min(1),
  maxQueueEntriesPerUser: z.number().int().min(1).max(10),
  maxQueueSize: z.number().int().min(1).max(500),
  requireAppOnline: z.boolean(),
  requireLiveOnlineAtActivation: z.boolean(),
  eligibilityGraceSeconds: z.number().int().min(0).max(3600),
  ineligiblePolicy: PremiumIneligiblePolicySchema,
  offlineGraceSeconds: z.number().int().min(0).max(3600),
  offlinePolicy: PremiumOfflinePolicySchema,
  updatedAt: z.string().datetime().nullable(),
  updatedBy: z.string().uuid().nullable()
});
export type PremiumSlotSettings = z.infer<typeof PremiumSlotSettingsSchema>;

export const PremiumQueueEntryStatusSchema = z.enum([
  'waiting',
  'grace',
  'ready',
  'loading',
  'active',
  'completed',
  'left_queue',
  'cancelled',
  'skipped'
]);
export type PremiumQueueEntryStatus = z.infer<typeof PremiumQueueEntryStatusSchema>;

export const PremiumSessionStatusSchema = z.enum(['active', 'completed', 'ended_early', 'cancelled']);
export type PremiumSessionStatus = z.infer<typeof PremiumSessionStatusSchema>;

export const PremiumQueueEntrySchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  username: z.string(),
  channelSlug: z.string().nullable(),
  status: PremiumQueueEntryStatusSchema,
  joinedAt: z.string().datetime(),
  position: z.number().int().min(1),
  reservedPoints: z.number().int().min(0),
  eligibilityDeadlineAt: z.string().datetime().nullable(),
  skipCount: z.number().int().min(0),
  lastSkipReason: z.string().nullable(),
  activatedAt: z.string().datetime().nullable(),
  cancelledAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable()
});
export type PremiumQueueEntry = z.infer<typeof PremiumQueueEntrySchema>;

export const PremiumSessionSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  queueEntryId: z.string().uuid(),
  status: PremiumSessionStatusSchema,
  costPoints: z.number().int().min(0),
  durationSeconds: z.number().int().min(1),
  startedAt: z.string().datetime(),
  endsAt: z.string().datetime(),
  remainingSeconds: z.number().int().min(0),
  playerConfirmedAt: z.string().datetime().nullable(),
  offlineStartedAt: z.string().datetime().nullable(),
  completedAt: z.string().datetime().nullable(),
  endedEarlyAt: z.string().datetime().nullable(),
  endReason: z.string().nullable(),
  currentUsername: z.string().nullable(),
  currentChannelSlug: z.string().nullable(),
  liveStatus: z.enum(['online', 'offline', 'unknown'])
});
export type PremiumSession = z.infer<typeof PremiumSessionSchema>;

export const PremiumUserQueueStatusSchema = z.enum([
  'idle',
  'waiting',
  'grace',
  'loading',
  'active',
  'insufficient_points',
  'ineligible'
]);
export type PremiumUserQueueStatus = z.infer<typeof PremiumUserQueueStatusSchema>;

export const PremiumMyStatusSchema = z.object({
  userId: z.string().uuid().nullable(),
  status: PremiumUserQueueStatusSchema,
  inQueue: z.boolean(),
  isActive: z.boolean(),
  queueEntryId: z.string().uuid().nullable(),
  position: z.number().int().min(1).nullable(),
  estimatedWaitSeconds: z.number().int().min(0).nullable(),
  availablePoints: z.number().int().min(0),
  reservedPoints: z.number().int().min(0),
  totalPoints: z.number().int().min(0),
  missingPoints: z.number().int().min(0),
  canJoin: z.boolean(),
  cannotJoinReason: z.string().nullable()
});
export type PremiumMyStatus = z.infer<typeof PremiumMyStatusSchema>;

export const PremiumSlotStateSchema = z.object({
  generatedAt: z.string().datetime(),
  slotId: z.number().int().min(1).max(15),
  settings: PremiumSlotSettingsSchema,
  queueLength: z.number().int().min(0),
  queue: z.array(PremiumQueueEntrySchema),
  activeSession: PremiumSessionSchema.nullable(),
  myStatus: PremiumMyStatusSchema
});
export type PremiumSlotState = z.infer<typeof PremiumSlotStateSchema>;

export const SlotQueueSlotSchema = z.object({
  slotId: z.number().int().min(1).max(15),
  status: SlotQueueSlotStatusSchema,
  currentUserId: z.string().uuid().nullable(),
  currentUsername: z.string().nullable(),
  currentChannelSlug: z.string().nullable(),
  currentQueueEntryId: z.string().uuid().nullable(),
  startedAt: z.string().datetime().nullable(),
  endsAt: z.string().datetime().nullable(),
  remainingSeconds: z.number().int().min(0).nullable(),
  queueLength: z.number().int().min(0),
  isTransitioning: z.boolean(),
  loadingStartedAt: z.string().datetime().nullable(),
  lastChangedAt: z.string().datetime().nullable(),
  nextRotationAt: z.string().datetime().nullable(),
  isClosed: z.boolean()
});
export type SlotQueueSlot = z.infer<typeof SlotQueueSlotSchema>;

export const SlotQueueEntrySchema = z.object({
  id: z.string().uuid(),
  slotId: z.number().int().min(1).max(15),
  userId: z.string().uuid(),
  username: z.string(),
  channelSlug: z.string().nullable(),
  position: z.number().int().min(0),
  joinedAt: z.string().datetime(),
  status: SlotQueueEntryStatusSchema,
  priorityScore: z.number(),
  estimatedEntryAt: z.string().datetime().nullable(),
  estimatedWaitSeconds: z.number().int().min(0).nullable(),
  readyAt: z.string().datetime().nullable(),
  loadingAt: z.string().datetime().nullable(),
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  skipReason: z.string().nullable(),
  points: z.number().int().min(0),
  eligibleSeconds: z.number().int().min(0),
  streakDays: z.number().int().min(0)
});
export type SlotQueueEntry = z.infer<typeof SlotQueueEntrySchema>;

export const SlotQueueHistoryItemSchema = z.object({
  id: z.string().uuid(),
  slotId: z.number().int().min(1).max(15),
  userId: z.string().uuid(),
  username: z.string(),
  startedAt: z.string().datetime().nullable(),
  endedAt: z.string().datetime().nullable(),
  totalSeconds: z.number().int().min(0),
  endedStatus: SlotQueueEntryStatusSchema,
  skipReason: z.string().nullable()
});
export type SlotQueueHistoryItem = z.infer<typeof SlotQueueHistoryItemSchema>;

export const SlotQueueUserParticipationSchema = z.object({
  userId: z.string().uuid(),
  totalQueues: z.number().int().min(0),
  entries: z.array(SlotQueueEntrySchema)
});
export type SlotQueueUserParticipation = z.infer<typeof SlotQueueUserParticipationSchema>;

export const SlotQueueSnapshotSchema = z.object({
  generatedAt: z.string().datetime(),
  config: SlotQueueConfigSchema,
  slots: z.array(SlotQueueSlotSchema),
  entriesBySlot: z.record(z.string(), z.array(SlotQueueEntrySchema)),
  currentUserParticipation: SlotQueueUserParticipationSchema.nullable(),
  premium: PremiumSlotStateSchema.nullable().optional()
});
export type SlotQueueSnapshot = z.infer<typeof SlotQueueSnapshotSchema>;

export const SlotQueueJoinInputSchema = z.object({
  slotId: z.number().int().min(1).max(15)
});
export type SlotQueueJoinInput = z.infer<typeof SlotQueueJoinInputSchema>;

export const SlotQueueLeaveInputSchema = z.object({
  slotId: z.number().int().min(1).max(15)
});
export type SlotQueueLeaveInput = z.infer<typeof SlotQueueLeaveInputSchema>;

export const SlotQueueAdminMoveInputSchema = z.object({
  slotId: z.number().int().min(1).max(15),
  entryId: z.string().uuid(),
  toPosition: z.number().int().min(1)
});
export type SlotQueueAdminMoveInput = z.infer<typeof SlotQueueAdminMoveInputSchema>;

export const SlotQueueAdminSetRemainingInputSchema = z.object({
  slotId: z.number().int().min(1).max(15),
  remainingSeconds: z.number().int().min(0)
});
export type SlotQueueAdminSetRemainingInput = z.infer<typeof SlotQueueAdminSetRemainingInputSchema>;

export const PremiumJoinInputSchema = z.object({
  idempotencyKey: z.string().min(8).max(120)
});
export type PremiumJoinInput = z.infer<typeof PremiumJoinInputSchema>;

export const PremiumAdminReorderInputSchema = z.object({
  entryId: z.string().uuid(),
  toPosition: z.number().int().min(1)
});
export type PremiumAdminReorderInput = z.infer<typeof PremiumAdminReorderInputSchema>;

export const PremiumAdminRemoveInputSchema = z.object({
  entryId: z.string().uuid(),
  releaseReservation: z.boolean().default(true)
});
export type PremiumAdminRemoveInput = z.infer<typeof PremiumAdminRemoveInputSchema>;

export const PremiumAdminAddUserInputSchema = z.object({
  userId: z.string().uuid(),
  idempotencyKey: z.string().min(8).max(120)
});
export type PremiumAdminAddUserInput = z.infer<typeof PremiumAdminAddUserInputSchema>;

export const PremiumAdminStartSessionInputSchema = z.object({
  entryId: z.string().uuid()
});
export type PremiumAdminStartSessionInput = z.infer<typeof PremiumAdminStartSessionInputSchema>;

export const PremiumAdminEndSessionInputSchema = z.object({
  reason: z.string().min(1).max(120),
  refundPoints: z.boolean().default(false)
});
export type PremiumAdminEndSessionInput = z.infer<typeof PremiumAdminEndSessionInputSchema>;

export const PremiumAdminRefundInputSchema = z.object({
  sessionId: z.string().uuid(),
  amountPoints: z.number().int().min(1),
  reason: z.string().min(1).max(120)
});
export type PremiumAdminRefundInput = z.infer<typeof PremiumAdminRefundInputSchema>;

export const PremiumAdminAdjustRemainingInputSchema = z.object({
  sessionId: z.string().uuid(),
  remainingSeconds: z.number().int().min(0)
});
export type PremiumAdminAdjustRemainingInput = z.infer<typeof PremiumAdminAdjustRemainingInputSchema>;