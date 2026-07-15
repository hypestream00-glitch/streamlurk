import { z } from 'zod';

export const UpdateStatusSchema = z.enum([
  'IDLE',
  'CHECKING',
  'UPDATE_AVAILABLE',
  'DOWNLOADING',
  'READY_ON_QUIT',
  'INSTALLING',
  'UP_TO_DATE',
  'ERROR'
]);
export type UpdateStatus = z.infer<typeof UpdateStatusSchema>;

export const UpdateProgressSchema = z.object({
  percent: z.number().min(0).max(100),
  bytesPerSecond: z.number().nonnegative(),
  transferred: z.number().nonnegative(),
  total: z.number().nonnegative()
});
export type UpdateProgress = z.infer<typeof UpdateProgressSchema>;

export const UpdateStateSchema = z.object({
  status: UpdateStatusSchema,
  currentVersion: z.string(),
  latestVersion: z.string().nullable(),
  minimumSupportedVersion: z.string().nullable(),
  progress: UpdateProgressSchema.nullable(),
  message: z.string().nullable(),
  isMandatory: z.boolean(),
  blockUsage: z.boolean(),
  updatePending: z.boolean(),
  isUpdaterEnabled: z.boolean(),
  checkedAt: z.string().datetime().nullable(),
  providerConfigured: z.boolean(),
  lastError: z.string().nullable()
});
export type UpdateState = z.infer<typeof UpdateStateSchema>;
