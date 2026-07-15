import { z } from 'zod';

export const LivePlatformSchema = z.enum(['kick']);
export type LivePlatform = z.infer<typeof LivePlatformSchema>;

export const LiveStatusSchema = z.enum([
  'idle',
  'checking',
  'offline',
  'online',
  'loading_player',
  'playing',
  'blocked',
  'retrying',
  'error'
]);
export type LiveStatus = z.infer<typeof LiveStatusSchema>;

export const SerializedErrorSchema = z.object({
  code: z.string(),
  message: z.string(),
  status: z.number().int().optional(),
  retryable: z.boolean()
});
export type SerializedError = z.infer<typeof SerializedErrorSchema>;

export const PlayerStrategySchema = z.enum(['kick_embed', 'hls', 'webcontents_view', 'external_fallback']);
export type PlayerStrategy = z.infer<typeof PlayerStrategySchema>;

export const ChannelStatusCheckSchema = z.object({
  slug: z.string(),
  exists: z.boolean(),
  statusChecked: z.boolean(),
  isOnline: z.boolean(),
  playbackAvailable: z.boolean(),
  isBlocked: z.boolean(),
  isRemoved: z.boolean(),
  checkedAt: z.string().datetime(),
  viewerCount: z.number().int().min(0).nullable(),
  title: z.string().nullable(),
  category: z.string().nullable(),
  thumbnail: z.string().nullable(),
  startedAt: z.string().datetime().nullable(),
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable()
});
export type ChannelStatusCheck = z.infer<typeof ChannelStatusCheckSchema>;

export const LiveQualitySchema = z.enum(['160p', '360p', '480p', '720p', 'auto']);
export type LiveQuality = z.infer<typeof LiveQualitySchema>;

export const LiveSchema = z.object({
  id: z.string(),
  slot: z.number().int().min(1).max(15),
  platform: LivePlatformSchema,
  channel: z.string().nullable(),
  normalizedChannel: z.string().nullable(),
  streamerName: z.string().nullable(),
  avatarUrl: z.string().nullable(),
  status: LiveStatusSchema,
  isApiOnline: z.boolean(),
  isActuallyPlaying: z.boolean(),
  title: z.string().nullable(),
  description: z.string().nullable(),
  thumbnail: z.string().nullable(),
  category: z.string().nullable(),
  startedAt: z.string().datetime().nullable(),
  viewerCount: z.number().int().min(0),
  playbackUrl: z.string().nullable(),
  playbackParent: z.string().nullable(),
  playerStrategy: PlayerStrategySchema,
  retryCount: z.number().int().min(0),
  lastCheckedAt: z.string().datetime().nullable(),
  lastError: SerializedErrorSchema.nullable(),
  isPremium: z.boolean(),
  isEnabled: z.boolean(),
  defaultMuted: z.boolean(),
  priority: z.number().int(),
  isMuted: z.boolean(),
  isLoaded: z.boolean(),
  loadedAt: z.string().datetime().nullable(),
  lastUpdate: z.string().datetime()
});
export type Live = z.infer<typeof LiveSchema>;

// Subconjunto de campos que o painel admin edita e que são persistidos no
// Supabase — os demais campos de Live (status, viewerCount, isLoaded,
// isMuted, loadedAt) são estado de runtime local, nunca vão para o banco.
export type SlotConfigPatch = Partial<
  Pick<Live, 'channel'>
>;

export interface SlotDefinition {
  id: number;
  isPremium: boolean;
}





