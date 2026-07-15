import { z } from 'zod';

export const PresencePointsStatusSchema = z.enum(['online', 'reconnecting', 'offline']);
export type PresencePointsStatus = z.infer<typeof PresencePointsStatusSchema>;

export const PresencePointsStateSchema = z.object({
  userId: z.string().uuid().nullable(),
  appVersion: z.string().nullable(),
  totalPoints: z.number().min(0),
  reservedPoints: z.number().min(0),
  availablePoints: z.number().min(0),
  pointsToday: z.number().min(0),
  eligibleSeconds: z.number().int().min(0),
  currentSessionSeconds: z.number().int().min(0),
  pointsPerHour: z.number().int().min(0),
  heartbeatIntervalSeconds: z.number().int().min(1),
  disconnectTimeoutSeconds: z.number().int().min(1),
  gracePeriodSeconds: z.number().int().min(0),
  maxCreditableHeartbeatGapSeconds: z.number().int().min(1),
  status: PresencePointsStatusSchema,
  isAccumulating: z.boolean(),
  systemEnabled: z.boolean(),
  sessionValid: z.boolean(),
  userBlocked: z.boolean(),
  activeDeviceId: z.string().nullable(),
  activeSessionId: z.string().nullable(),
  connectedAt: z.string().datetime().nullable(),
  disconnectedAt: z.string().datetime().nullable(),
  lastHeartbeatAt: z.string().datetime().nullable(),
  message: z.string().nullable(),
  checkedAt: z.string().datetime().nullable()
});
export type PresencePointsState = z.infer<typeof PresencePointsStateSchema>;