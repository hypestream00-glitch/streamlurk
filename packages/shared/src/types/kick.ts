import { z } from 'zod';

export const KickProfileSchema = z.object({
  kickUserId: z.string(),
  kickUsername: z.string(),
  kickDisplayName: z.string().nullable(),
  kickAvatarUrl: z.string().nullable()
});
export type KickProfile = z.infer<typeof KickProfileSchema>;

export const KickAccountSchema = z.object({
  profileId: z.string().uuid(),
  kickUserId: z.string(),
  kickUsername: z.string(),
  kickDisplayName: z.string().nullable(),
  kickAvatarUrl: z.string().nullable(),
  kickChannelId: z.string().nullable().optional(),
  kickChannelSlug: z.string().nullable().optional(),
  grantedScopes: z.array(z.string()).optional(),
  tokenExpiresAt: z.string().datetime().nullable().optional(),
  oauthVersion: z.number().int().nullable().optional(),
  reauthorizationRequired: z.boolean().optional(),
  reauthorizationReason: z.string().nullable().optional()
});
export type KickAccount = z.infer<typeof KickAccountSchema>;





