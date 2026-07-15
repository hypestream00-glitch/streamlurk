import { memo } from 'react';
import type { Live } from '@streamlurk/shared';

import { AppIcon } from '../../components/ui/AppIcon';
import { useElapsedLabel } from '../../hooks/useElapsedLabel';
import { useWebViewMount } from '../../hooks/useWebViewMount';
import { useLivesStore } from '../../store/livesStore';
import { usePreferencesStore } from '../../store/preferencesStore';

import { isLoadingStatus, statusToBadge } from './liveStatus';


interface SlotCardProps {
  slot: number;
}

const STATUS_DOT_CLASS: Record<Live['status'], string> = {
  idle: 'bg-slate-500',
  checking: 'bg-amber-400 animate-pulse',
  offline: 'bg-slate-500',
  online: 'bg-emerald-300',
  loading_player: 'bg-amber-400 animate-pulse',
  playing: 'bg-emerald-400',
  blocked: 'bg-rose-400',
  retrying: 'bg-amber-400 animate-pulse',
  error: 'bg-rose-400'
};

const ACTION_BUTTON_CLASS =
  'inline-flex items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-slate-300 transition-all duration-150 hover:border-primary/40 hover:text-primary disabled:cursor-not-allowed disabled:opacity-40';

function SlotCardComponent({ slot }: SlotCardProps): JSX.Element | null {
  // Assina só o próprio slot: uma atualização em qualquer outro slot não
  // recalcula este seletor, então este card não re-renderiza à toa.
  const live = useLivesStore((state) => state.lives[slot]);
  const toggleMute = useLivesStore((state) => state.toggleMute);
  const requestUnload = useLivesStore((state) => state.requestUnload);
  const reload = useLivesStore((state) => state.reload);
  const setQuality = useLivesStore((state) => state.setQuality);
  const openOnKick = useLivesStore((state) => state.openOnKick);
  const quality = usePreferencesStore((state) => state.defaultQuality);

  const mountRef = useWebViewMount(slot, live?.isLoaded ?? false);
  const elapsedLabel = useElapsedLabel(live?.loadedAt ?? null);

  if (!live) return null;

  const hasChannel = live.channel !== null;
  const isBusy = isLoadingStatus(live.status);
  const canInteract = hasChannel;
  const displayName = live.channel;

  return (
    <div className="group relative flex aspect-video flex-col overflow-hidden rounded-[28px] border border-white/10 bg-[linear-gradient(180deg,rgba(255,255,255,0.06),rgba(255,255,255,0.02))] shadow-panel shadow-black/25 transition-all duration-300 hover:-translate-y-1 hover:border-primary/30 hover:shadow-glow">
      <div className="absolute inset-0 bg-[radial-gradient(circle_at_top_right,_rgba(124,255,0,0.14),_transparent_26%),linear-gradient(180deg,rgba(11,15,19,0.2),rgba(11,15,19,0.82))]" />
      <div className="relative flex items-center justify-between gap-2 px-4 pt-4">
        <div>
          <p className="text-[10px] uppercase tracking-[0.24em] text-slate-500">Slot {live.slot}</p>
          <p className="mt-2 truncate text-lg font-semibold text-white">{displayName ?? 'Aguardando canal'}</p>
        </div>
      </div>

      <div ref={mountRef} className="relative mx-4 mt-4 flex flex-1 items-center justify-center overflow-hidden rounded-[22px] border border-white/8 bg-[#090d11]">
        {!live.isLoaded && (
          <div className="flex flex-col items-center gap-3 px-4 text-center">
            <span className="flex h-14 w-14 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-primary shadow-glow">
              <AppIcon name="live" className="h-6 w-6" />
            </span>
            <div>
              <p className="text-sm font-semibold text-white">{hasChannel ? displayName : 'Sem canal configurado'}</p>
              <p className="mt-1 text-xs text-slate-400">
                {isBusy ? 'Abrindo player da Kick...' : hasChannel ? `Inicia em ${quality}` : 'Aguardando configuração do admin'}
              </p>
            </div>
          </div>
        )}
      </div>

      <div className="relative flex items-center justify-between gap-3 px-4 pb-4 pt-4">
        <div className="flex min-w-0 items-center gap-2">
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${STATUS_DOT_CLASS[live.status]}`} />
          <span className="truncate text-[11px] uppercase tracking-[0.16em] text-slate-400">
            {statusToBadge(live.status)}
            {elapsedLabel && ` · ${elapsedLabel}`}
          </span>
        </div>

        {canInteract && (
          <div className="flex shrink-0 flex-wrap gap-2">
            {live.isLoaded ? (
              <>
                <button
                  type="button"
                  title="Recarregar"
                  disabled={isBusy}
                  onClick={() => void reload(slot)}
                  className={ACTION_BUTTON_CLASS}
                >
                  <AppIcon name="refresh" className="h-3.5 w-3.5" />
                  Recarregar
                </button>
                <button
                  type="button"
                  title={live.isMuted ? 'Desmutar' : 'Mutar'}
                  onClick={() => void toggleMute(slot)}
                  className={ACTION_BUTTON_CLASS}
                >
                  <AppIcon name={live.isMuted ? 'mute' : 'volume'} className="h-3.5 w-3.5" />
                  {live.isMuted ? 'Desmutar' : 'Mutar'}
                </button>
                <button
                  type="button"
                  title="Aplicar qualidade"
                  onClick={() => void setQuality(slot)}
                  className={ACTION_BUTTON_CLASS}
                >
                  <AppIcon name="spark" className="h-3.5 w-3.5" />
                  {quality}
                </button>
                <button
                  type="button"
                  title="Abrir na Kick"
                  onClick={() => void openOnKick(slot)}
                  className={ACTION_BUTTON_CLASS}
                >
                  <AppIcon name="external" className="h-3.5 w-3.5" />
                  Kick
                </button>
                <button
                  type="button"
                  title="Fechar"
                  onClick={() => void requestUnload(slot)}
                  className="inline-flex items-center gap-1.5 rounded-full border border-rose-400/18 bg-rose-400/10 px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.14em] text-rose-200 transition-colors duration-150 hover:border-rose-400/35"
                >
                  Fechar
                </button>
              </>
            ) : (
              <div className="flex flex-wrap gap-2">
                <span className="inline-flex items-center gap-2 rounded-full bg-primary/20 px-4 py-2 text-xs font-semibold uppercase tracking-[0.14em] text-primary">
                  <AppIcon name="live" className="h-3.5 w-3.5" />
                  {isBusy ? 'Abrindo...' : 'Auto carregando'}
                </span>
                <button type="button" onClick={() => void openOnKick(slot)} className={ACTION_BUTTON_CLASS}>
                  <AppIcon name="external" className="h-3.5 w-3.5" />
                  Kick
                </button>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

export const SlotCard = memo(SlotCardComponent);



