import { z } from 'zod';

export const LicenseStatusSchema = z.enum(['active', 'expired', 'blocked']);
export type LicenseStatus = z.infer<typeof LicenseStatusSchema>;

export const LicenseSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  status: LicenseStatusSchema,
  expiresAt: z.string().datetime().nullable(),
  createdAt: z.string().datetime()
});
export type License = z.infer<typeof LicenseSchema>;





