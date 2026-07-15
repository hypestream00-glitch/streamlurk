import { z } from 'zod';

export const InviteSchema = z.object({
  id: z.string().uuid(),
  code: z.string().min(6),
  used: z.boolean(),
  usedBy: z.string().uuid().nullable(),
  createdBy: z.string().uuid().nullable(),
  createdAt: z.string().datetime()
});
export type Invite = z.infer<typeof InviteSchema>;





