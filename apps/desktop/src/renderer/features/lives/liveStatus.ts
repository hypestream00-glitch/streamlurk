import type { Live } from '@streamlurk/shared';

export function isPlayingStatus(status: Live['status']): boolean {
  return status === 'playing';
}

export function isOfflineStatus(status: Live['status']): boolean {
  return status === 'offline';
}

export function isLoadingStatus(status: Live['status']): boolean {
  return status === 'checking' || status === 'loading_player' || status === 'retrying';
}

export function statusToBadge(status: Live['status']): string {
  switch (status) {
    case 'idle':
      return 'AGUARDANDO';
    case 'checking':
      return 'VERIFICANDO';
    case 'offline':
      return 'OFFLINE';
    case 'online':
      return 'ONLINE';
    case 'loading_player':
      return 'CARREGANDO';
    case 'playing':
      return 'LIVE';
    case 'blocked':
      return 'BLOQUEADO';
    case 'retrying':
      return 'RECONECTANDO';
    case 'error':
      return 'ERRO';
    default:
      return 'AGUARDANDO';
  }
}

export function formatViewerLabel(viewers: number | null | undefined): string {
  return viewers == null ? 'sem viewers' : `${viewers} viewers`;
}
