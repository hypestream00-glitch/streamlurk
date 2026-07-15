import { useEffect, useState } from 'react';

import { AppIcon } from '../ui/AppIcon';
import streamlurkEmblem from '../../assets/streamlurk-emblem.svg';
import { useLivesStore } from '../../store/livesStore';
import { useNavigationStore } from '../../store/navigationStore';
import { usePreferencesStore } from '../../store/preferencesStore';
import { useUpdateStore } from '../../store/updateStore';

function useClock(): string {
  const [time, setTime] = useState(() => new Date());

  useEffect(() => {
    const intervalId = setInterval(() => setTime(new Date()), 1000);
    return () => clearInterval(intervalId);
  }, []);

  return time.toLocaleTimeString('pt-BR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit'
  });
}

export function Header(): JSX.Element {
  const clock = useClock();
  const setView = useNavigationStore((state) => state.setView);
  const lives = useLivesStore((state) => state.lives);
  const bootstrapLives = useLivesStore((state) => state.bootstrap);
  const refreshAllLives = useLivesStore((state) => state.refreshAll);
  const defaultQuality = usePreferencesStore((state) => state.defaultQuality);
  const updateState = useUpdateStore((state) => state.state);
  const checkUpdates = useUpdateStore((state) => state.check);

  useEffect(() => {
    void bootstrapLives();
  }, [bootstrapLives]);

  const configuredSlots = Object.values(lives).filter((live) => live.channel !== null);
  const configuredLives = configuredSlots.length;
  const openLives = configuredSlots.filter((live) => live.isLoaded).length;
  const downloadPercent = Math.max(0, Math.min(100, Math.round(updateState?.progress?.percent ?? 0)));
  const updateLabel =
    updateState?.status === 'DOWNLOADING'
      ? `Baixando ${downloadPercent}%`
      : updateState?.status === 'READY_ON_QUIT'
        ? 'Atualização pronta'
        : updateState?.status === 'UPDATE_AVAILABLE' || updateState?.status === 'CHECKING'
          ? 'Atualização em segundo plano'
          : 'Verificar updates';

  return (
    <header className="flex shrink-0 items-center justify-between border-b border-white/10 bg-white/[0.04] px-6 py-5 backdrop-blur-xl">
      <div className="flex items-center gap-4">
        <div className="neon-glow flex h-12 w-12 items-center justify-center overflow-hidden rounded-2xl border border-[#70ff00]/30 bg-[#70ff00]/10">
          <img src={streamlurkEmblem} alt="StreamLurk" className="h-9 w-9 object-contain" />
        </div>
        <div>
          <p className="font-display text-lg font-bold text-white">StreamLurk Control Hub</p>
          <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-[0.22em] text-slate-400">
            <span className="inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1">
              <span className="h-2 w-2 rounded-full bg-primary animate-pulseGlow" />
              Realtime ativo
            </span>
            <span>Qualidade padrão {defaultQuality}</span>
            <span>{configuredLives} slots configurados</span>
            <span>{openLives} players abertos</span>
          </div>
        </div>
      </div>

      <div className="flex items-center gap-2">
        <div className="hidden rounded-2xl border border-white/10 bg-white/[0.04] px-3 py-2 text-right md:block">
          <p className="text-[10px] uppercase tracking-[0.24em] text-slate-500">Agora</p>
          <p className="mt-1 text-sm font-semibold tabular-nums text-white">{clock}</p>
        </div>
        <button
          type="button"
          onClick={() => void refreshAllLives()}
          className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-2 text-sm font-medium text-slate-200 transition-all duration-200 hover:border-primary/40 hover:text-primary"
        >
          <AppIcon name="refresh" className="h-4 w-4" />
          Sincronizar
        </button>
        <button
          type="button"
          onClick={() => void checkUpdates()}
          className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-2 text-sm font-medium text-slate-200 transition-all duration-200 hover:border-primary/40 hover:text-primary"
        >
          <AppIcon name="update" className="h-4 w-4" />
          {updateLabel}
        </button>
        <button
          type="button"
          onClick={() => setView('settings')}
          aria-label="Configurações"
          className="inline-flex items-center gap-2 rounded-2xl border border-white/10 bg-white/[0.05] px-4 py-2 text-sm font-medium text-slate-200 transition-all duration-200 hover:border-primary/40 hover:text-primary"
        >
          <AppIcon name="settings" className="h-4 w-4" />
          Ajustes
        </button>
      </div>
    </header>
  );
}



