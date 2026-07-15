import { useMemo } from 'react';

import { useLivesStore } from '../../store/livesStore';

import { PlayerCard } from './PlayerCard';

const SLOT_NUMBERS = Array.from({ length: 15 }, (_, index) => index + 1);

export function PlayerGrid(): JSX.Element {
  const isLoading = useLivesStore((state) => state.isLoading);
  const slots = useMemo(() => [...SLOT_NUMBERS], []);

  if (isLoading) {
    return (
      <div className="player-grid">
        {Array.from({ length: 15 }, (_, index) => (
          <div key={index} className="player-card h-[190px] animate-pulse" />
        ))}
      </div>
    );
  }

  if (slots.length === 0) {
    return (
      <div className="player-card flex h-[220px] items-center justify-center text-sm text-slate-400">
        Nenhum slot encontrado.
      </div>
    );
  }

  return (
    <div className="player-grid">
      {slots.map((slot) => (
        <PlayerCard key={slot} slot={slot} />
      ))}
    </div>
  );
}
