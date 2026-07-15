import type { ChannelStatusCheck } from '@streamlurk/shared';

import type { LiveManager } from './LiveManager';

export type KickLiveState = 'LIVE' | 'OFFLINE' | 'UNKNOWN';

export interface KickLiveStatusResult {
  status: KickLiveState;
  checkedAt: string;
  statusChecked: boolean;
  isOnline: boolean;
  playbackAvailable: boolean;
  blocked: boolean;
  removed: boolean;
  errorCode: string | null;
  errorMessage: string | null;
  title: string | null;
  category: string | null;
  thumbnail: string | null;
  viewers: number | null;
}

export function normalizeKickLiveStatus(raw: unknown): KickLiveState {
  if (raw == null) return 'UNKNOWN';

  if (
    raw === true ||
    raw === 'LIVE' ||
    raw === 'live' ||
    raw === 'online' ||
    (typeof raw === 'object' && raw !== null && (raw as { isLive?: boolean }).isLive === true) ||
    (typeof raw === 'object' && raw !== null && (raw as { is_live?: boolean }).is_live === true) ||
    (typeof raw === 'object' && raw !== null && (raw as { online?: boolean }).online === true) ||
    (typeof raw === 'object' && raw !== null && (raw as { livestream?: unknown }).livestream != null)
  ) {
    return 'LIVE';
  }

  if (raw === false || raw === 'OFFLINE' || raw === 'offline') {
    return 'OFFLINE';
  }

  return 'UNKNOWN';
}

export class KickLiveStatusService {
  constructor(private readonly liveManager: LiveManager) {}

  async fetchKickLiveStatus(channelName: string): Promise<KickLiveStatusResult> {
    try {
      const rawStatus = await this.liveManager.checkChannelStatus(channelName);
      return this.toKickLiveStatusResult(rawStatus);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return {
        status: 'UNKNOWN',
        checkedAt: new Date().toISOString(),
        statusChecked: false,
        isOnline: false,
        playbackAvailable: false,
        blocked: false,
        removed: false,
        errorCode: 'UNKNOWN',
        errorMessage: message,
        title: null,
        category: null,
        thumbnail: null,
        viewers: null
      };
    }
  }

  private toKickLiveStatusResult(rawStatus: ChannelStatusCheck): KickLiveStatusResult {
    return {
      status: normalizeKickLiveStatus(rawStatus.isOnline ? 'LIVE' : rawStatus.errorCode ? 'UNKNOWN' : 'OFFLINE'),
      checkedAt: rawStatus.checkedAt,
      statusChecked: rawStatus.statusChecked,
      isOnline: rawStatus.isOnline,
      playbackAvailable: rawStatus.playbackAvailable,
      blocked: rawStatus.isBlocked,
      removed: rawStatus.isRemoved,
      errorCode: rawStatus.errorCode,
      errorMessage: rawStatus.errorMessage,
      title: rawStatus.title,
      category: rawStatus.category,
      thumbnail: rawStatus.thumbnail,
      viewers: rawStatus.viewerCount
    };
  }
}