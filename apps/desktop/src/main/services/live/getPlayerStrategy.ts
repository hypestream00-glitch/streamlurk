import type { PlayerStrategy } from '@streamlurk/shared';

interface StrategyEnvironment {
  isDev: boolean;
  rendererOrigin: string | null;
}

interface StrategyCapabilities {
  hasPlaybackUrl: boolean;
  embedLikelyBlocked: boolean;
  canUseWebContentsView: boolean;
  allowHlsFallback: boolean;
}

export function getPlayerStrategy(environment: StrategyEnvironment, capabilities: StrategyCapabilities): PlayerStrategy {
  if (capabilities.embedLikelyBlocked) {
    if (capabilities.allowHlsFallback && capabilities.hasPlaybackUrl) {
      return 'hls';
    }

    return 'external_fallback';
  }

  if (capabilities.canUseWebContentsView && capabilities.hasPlaybackUrl) {
    return 'webcontents_view';
  }

  if (capabilities.allowHlsFallback && capabilities.hasPlaybackUrl) {
    return 'hls';
  }

  if (environment.isDev && capabilities.canUseWebContentsView) {
    return 'kick_embed';
  }

  return 'external_fallback';
}
