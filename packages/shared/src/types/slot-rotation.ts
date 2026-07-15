import { z } from 'zod';

export const SlotRotationSchema = z.object({
  id: z.string().uuid(),
  slot: z.number().int().min(1).max(15),
  channel: z.string().min(1),
  durationMinutes: z.number().int().min(1),
  position: z.number().int().min(1),
  isActive: z.boolean(),
  startsAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime()
});

export type SlotRotation = z.infer<typeof SlotRotationSchema>;

export const SlotRotationCreateInputSchema = z.object({
  channel: z.string().min(1),
  durationMinutes: z.number().int().min(1)
});

export type SlotRotationCreateInput = z.infer<typeof SlotRotationCreateInputSchema>;

export const SlotRotationUpdateInputSchema = z.object({
  channel: z.string().min(1).optional(),
  durationMinutes: z.number().int().min(1).optional(),
  toPosition: z.number().int().min(1).optional()
});

export type SlotRotationUpdateInput = z.infer<typeof SlotRotationUpdateInputSchema>;

export const SlotRotationStatusSchema = z.object({
  slot: z.number().int().min(1).max(15),
  isActive: z.boolean(),
  currentChannel: z.string().nullable(),
  nextChannel: z.string().nullable(),
  remainingSeconds: z.number().int().min(0).nullable(),
  rotatesAt: z.string().datetime().nullable(),
  startsAt: z.string().datetime().nullable()
});

export type SlotRotationStatus = z.infer<typeof SlotRotationStatusSchema>;
