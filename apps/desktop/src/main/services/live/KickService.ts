import type { PlayerStrategy, SerializedError } from '@streamlurk/shared';

import { normalizeKickChannel } from './normalizeKickChannel';

const KICK_CHANNEL_API_BASE_URL = 'https://kick.com/api/v2/channels';
const KICK_API_TIMEOUT_MS = 7_000;
const PLAYBACK_URL_TIMEOUT_MS = 6_000;
const CHANNEL_STATUS_CACHE_TTL_MS = 5_000;
const PLAYBACK_VALIDATION_CACHE_TTL_MS = 15_000;

interface TimedPromiseCacheEntry<T> {
  expiresAt: number;
  promise: Promise<T>;
}

export interface NormalizedKickChannel {
  slug: string;
  exists: boolean;
  isLive: boolean;
  playbackUrl: string | null;
  viewers: number | null;
  title: string | null;
  category: string | null;
  thumbnail: string | null;
  startedAt: string | null;
  streamerName: string | null;
  avatarUrl: string | null;
  raw: unknown;
}

export interface KickPlaybackInfo {
  slug: string;
  playbackUrl: string | null;
  strategy: PlayerStrategy;
  parent: string | null;
}

export class KickService {
  private readonly channelStatusCache = new Map<string, TimedPromiseCacheEntry<NormalizedKickChannel>>();
  private readonly playbackValidationCache = new Map<string, TimedPromiseCacheEntry<boolean>>();

  async getChannelStatus(channelInput: string): Promise<NormalizedKickChannel> {
    const slug = normalizeKickChannel(channelInput);
    if (!slug) {
      throw new Error('Invalid channel slug');
    }

    const cached = this.channelStatusCache.get(slug);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.promise;
    }

    const promise = this.fetchChannelStatus(slug);
    this.channelStatusCache.set(slug, {
      expiresAt: Date.now() + CHANNEL_STATUS_CACHE_TTL_MS,
      promise
    });

    return promise;
  }

  async getPlaybackInfo(channelInput: string, parent: string | null): Promise<KickPlaybackInfo> {
    const status = await this.getChannelStatus(channelInput);
    const strategy: PlayerStrategy = status.playbackUrl ? 'webcontents_view' : 'external_fallback';

    console.warn(`[KickService][${status.slug}] playback strategy=${strategy}`);

    return {
      slug: status.slug,
      playbackUrl: status.playbackUrl,
      strategy,
      parent
    };
  }

  normalizeResponse(slug: string, raw: unknown): NormalizedKickChannel {
    const payload = (raw ?? {}) as {
      user?: {
        username?: string;
        slug?: string;
        display_name?: string;
        profilepic?: string;
        profile_picture?: string;
        profile_image?: string;
      };
      livestream?: {
        is_live?: boolean;
        playback_url?: string | null;
        viewers?: number;
        viewer_count?: number;
        session_title?: string | null;
        title?: string | null;
        categories?: Array<{ name?: string | null }>;
        category?: { name?: string | null } | string | null;
        thumbnail?: { url?: string | null } | string | null;
        created_at?: string | null;
        started_at?: string | null;
      } | null;
      playback_url?: string | null;
      is_live?: boolean;
    };

    const livestream = payload.livestream ?? null;
    const isLive = livestream?.is_live === true || payload.is_live === true;

    const viewersRaw = livestream?.viewer_count ?? livestream?.viewers;
    const viewers = typeof viewersRaw === 'number' && Number.isFinite(viewersRaw) ? Math.max(0, Math.floor(viewersRaw)) : null;

    const category = (() => {
      const maybeCategory = livestream?.category;
      if (typeof maybeCategory === 'string') return maybeCategory;
      if (maybeCategory && typeof maybeCategory === 'object' && typeof maybeCategory.name === 'string') return maybeCategory.name;
      const firstCategory = livestream?.categories?.[0]?.name;
      return typeof firstCategory === 'string' ? firstCategory : null;
    })();

    const thumbnail = (() => {
      const maybeThumbnail = livestream?.thumbnail;
      if (typeof maybeThumbnail === 'string') return maybeThumbnail;
      if (maybeThumbnail && typeof maybeThumbnail === 'object' && typeof maybeThumbnail.url === 'string') return maybeThumbnail.url;
      return null;
    })();

    const playbackUrlRaw = livestream?.playback_url ?? payload.playback_url ?? null;
    const playbackUrl = typeof playbackUrlRaw === 'string' && playbackUrlRaw.trim() ? playbackUrlRaw.trim() : null;

    const normalized: NormalizedKickChannel = {
      slug,
      exists: true,
      isLive,
      playbackUrl: isLive ? playbackUrl : null,
      viewers,
      title: livestream?.session_title ?? livestream?.title ?? null,
      category,
      thumbnail,
      startedAt: livestream?.started_at ?? livestream?.created_at ?? null,
      streamerName: payload.user?.username ?? payload.user?.display_name ?? payload.user?.slug ?? slug,
      avatarUrl: payload.user?.profilepic ?? payload.user?.profile_picture ?? payload.user?.profile_image ?? null,
      raw
    };

    return normalized;
  }

  async validatePlaybackUrl(url: string): Promise<boolean> {
    const cached = this.playbackValidationCache.get(url);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.promise;
    }

    const promise = this.fetchPlaybackValidation(url);
    this.playbackValidationCache.set(url, {
      expiresAt: Date.now() + PLAYBACK_VALIDATION_CACHE_TTL_MS,
      promise
    });

    return promise;
  }

  private async fetchChannelStatus(slug: string): Promise<NormalizedKickChannel> {
    console.warn(`[KickService][${slug}] checking channel`);

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), KICK_API_TIMEOUT_MS);

    try {
      const response = await fetch(`${KICK_CHANNEL_API_BASE_URL}/${encodeURIComponent(slug)}`, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          'accept-language': 'en-US,en;q=0.9,pt-BR;q=0.8',
          referer: 'https://kick.com/'
        }
      });

      if (response.status === 404) {
        const normalized: NormalizedKickChannel = {
          slug,
          exists: false,
          isLive: false,
          playbackUrl: null,
          viewers: null,
          title: null,
          category: null,
          thumbnail: null,
          startedAt: null,
          streamerName: null,
          avatarUrl: null,
          raw: null
        };

        console.warn(`[KickService][${slug}] channel does not exist`);
        return normalized;
      }

      if (!response.ok) {
        throw new Error(`Kick API HTTP ${response.status}`);
      }

      const raw = (await response.json()) as unknown;
      const normalized = this.normalizeResponse(slug, raw);

      console.warn(`[KickService][${slug}] api online=${normalized.isLive} viewers=${normalized.viewers ?? 'n/a'}`);

      return normalized;
    } finally {
      clearTimeout(timeout);
    }
  }

  private async fetchPlaybackValidation(url: string): Promise<boolean> {
    let parsedUrl: URL;

    try {
      parsedUrl = new URL(url);
    } catch {
      return false;
    }

    if (parsedUrl.protocol !== 'https:' && parsedUrl.protocol !== 'http:') {
      return false;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), PLAYBACK_URL_TIMEOUT_MS);

    try {
      const response = await fetch(url, {
        method: 'GET',
        signal: controller.signal,
        redirect: 'follow',
        headers: {
          accept: 'application/x-mpegURL,application/vnd.apple.mpegurl,text/plain,*/*',
          'cache-control': 'no-cache',
          pragma: 'no-cache',
          'accept-language': 'en-US,en;q=0.9,pt-BR;q=0.8',
          referer: 'https://kick.com/'
        }
      });

      if (!response.ok) {
        return false;
      }

      const contentType = (response.headers.get('content-type') ?? '').toLowerCase();
      const bodyText = await response.text();

      if (contentType.includes('text/html')) {
        return false;
      }

      if (bodyText.includes('#EXTM3U')) {
        return true;
      }

      return contentType.includes('mpegurl') || contentType.includes('application/octet-stream') || contentType.includes('video/');
    } catch {
      return false;
    } finally {
      clearTimeout(timeout);
    }
  }

  classifyError(error: unknown): SerializedError {
    const message = error instanceof Error ? error.message : String(error);
    const lowered = message.toLowerCase();

    if (lowered.includes('404') || lowered.includes('does not exist')) {
      return { code: 'CHANNEL_NOT_FOUND', message, status: 404, retryable: false };
    }

    if (lowered.includes('403') || lowered.includes('401')) {
      return { code: 'PLAYBACK_FORBIDDEN', message, status: lowered.includes('401') ? 401 : 403, retryable: true };
    }

    if (lowered.includes('embed') && lowered.includes('blocked')) {
      return { code: 'EMBED_BLOCKED', message, retryable: true };
    }

    if (lowered.includes('timeout') || lowered.includes('network') || lowered.includes('fetch')) {
      return { code: 'NETWORK', message, retryable: true };
    }

    return { code: 'UNKNOWN', message, retryable: true };
  }
}

