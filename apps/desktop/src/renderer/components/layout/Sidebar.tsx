import { useEffect } from 'react';

import { AppIcon } from '../ui/AppIcon';
import streamlurkEmblem from '../../assets/streamlurk-emblem.svg';
import { useAuthStore } from '../../store/authStore';
import { selectPointsAveragePerHour, selectTotalHoursWithBonus, usePointsStore } from '../../store/pointsStore';
import { useNavigationStore } from '../../store/navigationStore';
import type { AppView } from '../../store/navigationStore';

const MENU_ITEMS: Array<{ view: AppView; label: string; icon: 'live' | 'star' | 'settings' | 'community' }> = [
  { view: 'lives', label: 'Lives', icon: 'live' },
  { view: 'settings', label: 'Configuracoes', icon: 'settings' },
  { view: 'about', label: 'Sobre', icon: 'community' }
];

function initialsFrom(username: string): string {
  return username.slice(0, 2).toUpperCase();
}

function formatHourValue(value: number): string {
  return `${value.toFixed(1)}h`;
}

function formatPoints(value: number): string {
  return new Intl.NumberFormat('pt-BR', { maximumFractionDigits: 0 }).format(Math.floor(value));
}

function formatSessionLabel(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const hours = Math.floor(safe / 3600)
    .toString()
    .padStart(2, '0');
  const minutes = Math.floor((safe % 3600) / 60)
    .toString()
    .padStart(2, '0');
  return `${hours}h ${minutes}m online`;
}

function statusTone(status: 'online' | 'reconnecting' | 'offline'): string {
  if (status === 'online') return 'bg-emerald-400';
  if (status === 'reconnecting') return 'bg-amber-400';
  return 'bg-slate-500';
}

function safeStatusMessage(message: string | null): string {
  if (!message) return 'OFFLINE - abra o aplicativo para ganhar pontos';
  const normalized = message.trim().toLowerCase();
  const htmlLike =
    normalized.startsWith('<!doctype html') ||
    normalized.startsWith('<html') ||
    normalized.includes('<title>supabase.co') ||
    normalized.includes('cloudflare');

  if (htmlLike) {
    return 'Servidor temporariamente indisponível. Reconectando...';
  }

  return message;
}

export function Sidebar(): JSX.Element {
  const currentView = useNavigationStore((state) => state.currentView);
  const setView = useNavigationStore((state) => state.setView);
  const profile = useAuthStore((state) => state.session?.profile ?? null);
  const signOut = useAuthStore((state) => state.signOut);
  const bootstrapPoints = usePointsStore((state) => state.bootstrap);

  const totalPoints = usePointsStore((state) => state.totalPoints);
  const reservedPoints = usePointsStore((state) => state.reservedPoints);
  const availablePoints = usePointsStore((state) => state.availablePoints);
  const pointsToday = usePointsStore((state) => state.pointsToday);
  const eligibleSeconds = usePointsStore((state) => state.eligibleSeconds);
  const currentSessionSeconds = usePointsStore((state) => state.currentSessionSeconds);
  const appStatus = usePointsStore((state) => state.status);
  const pointsMessage = usePointsStore((state) => state.message);
  const isAccumulating = usePointsStore((state) => state.isAccumulating);
  const averagePerHour = usePointsStore(selectPointsAveragePerHour);
  const totalHoursWithBonus = usePointsStore(selectTotalHoursWithBonus);
  const displayStatusMessage = safeStatusMessage(pointsMessage);

  const username = profile?.username ?? 'Convidado';
  const roleLabel = profile?.role === 'admin' ? 'ADMIN' : 'ESPECTADOR';

  const baseGoalHours = 168;
  const progressRatio = Math.min(1, totalHoursWithBonus / baseGoalHours);

  useEffect(() => {
    void bootstrapPoints();
  }, [bootstrapPoints]);

  return (
    <aside className="minimal-panel flex w-full shrink-0 flex-col p-2.5 lg:w-[208px]">
      <div className="mb-3 flex items-center gap-2">
        <div className="neon-glow flex h-10 w-10 items-center justify-center overflow-hidden rounded-xl border border-[#70ff00]/30 bg-[#70ff00]/10">
          <img src={streamlurkEmblem} alt="StreamLurk" className="h-8 w-8 object-contain" />
        </div>
        <div>
          <p className="text-sm font-semibold text-white">StreamLurk</p>
          <p className="text-[10px] uppercase tracking-[0.16em] text-slate-400">Control Hub</p>
        </div>
      </div>

      <nav className="flex flex-1 flex-col gap-2">
        {MENU_ITEMS.map((item) => {
          const isActive = currentView === item.view;
          return (
            <button
              key={item.view}
              type="button"
              onClick={() => setView(item.view)}
              className={`group flex items-center gap-2.5 rounded-xl border px-2.5 py-2 text-xs transition-all duration-150 ${
                isActive
                  ? 'border-[#70ff00]/30 bg-[#70ff00]/10 text-[#c9ff93] neon-glow'
                  : 'border-transparent bg-transparent text-slate-300 hover:border-white/10 hover:bg-white/[0.03] hover:text-white'
              }`}
            >
              <AppIcon name={item.icon} className="h-4 w-4" />
              <span>{item.label}</span>
            </button>
          );
        })}
      </nav>

      <div className="mb-3 rounded-xl border border-[#70ff00]/25 bg-[#70ff00]/[0.05] p-2.5">
        <div className="mb-2 flex items-center justify-between gap-2">
          <p className="truncate text-sm font-semibold text-white">{username}</p>
          <span className="rounded-md border border-[#70ff00]/30 bg-[#70ff00]/15 px-1.5 py-0.5 text-[10px] font-semibold tracking-[0.08em] text-[#d6ffb3]">
            {roleLabel}
          </span>
        </div>

        <div className="mb-2 flex items-center justify-between rounded-lg border border-[#70ff00]/20 bg-black/30 px-2.5 py-2">
          <div className="flex items-center gap-2 text-[#ffb13b]">
            <span className="text-base font-semibold">+</span>
            <span className="text-2xl font-bold leading-none">{formatPoints(totalPoints)}</span>
          </div>
          <p className="text-xs font-medium text-slate-300">Pontos</p>
        </div>

        <div className="mb-2 rounded-lg border border-white/10 bg-black/25 px-2.5 py-2">
          <div className="flex items-center gap-2">
            <span className={`h-2.5 w-2.5 rounded-full ${statusTone(appStatus)} ${isAccumulating ? 'animate-pulse' : ''}`} />
            <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-slate-300">Status do app</p>
          </div>
          <p className="mt-1 text-sm font-semibold text-white">{displayStatusMessage}</p>
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs text-slate-300">
            <span>Meta de Horas</span>
            <span>
              {formatHourValue(totalHoursWithBonus)} / {baseGoalHours}h
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
            <div className="h-full rounded-full bg-[#41d88d] transition-all duration-300" style={{ width: `${progressRatio * 100}%` }} />
          </div>
          <div className="flex items-center justify-between text-[11px] text-slate-400">
            <span>Media/h: {formatPoints(Math.floor(averagePerHour))} pts</span>
            <span>Sessao: {formatSessionLabel(currentSessionSeconds)}</span>
          </div>
          <p className="text-[10px] leading-relaxed text-slate-500">
            Pontos acumulam por presenca confirmada no app principal. A live online so e exigida na hora de usar o slot.
          </p>
          <p className="text-[10px] text-slate-600">Pontos ganhos hoje: {formatPoints(pointsToday)}</p>
          <p className="text-[10px] text-slate-600">Pontos reservados: {formatPoints(reservedPoints)}</p>
          <p className="text-[10px] text-slate-600">Saldo disponivel: {formatPoints(availablePoints)}</p>
          <p className="text-[10px] text-slate-600">Horas confirmadas: {formatHourValue(eligibleSeconds / 3600)}</p>
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-white/10 bg-black/20 p-2">
        <div className="mb-2.5 flex items-center gap-2.5">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-white/10 bg-white/[0.04] text-xs font-semibold text-white">
            {initialsFrom(username)}
          </div>
          <div className="min-w-0">
            <p className="truncate text-xs font-medium text-white">{username}</p>
            <p className="text-xs uppercase tracking-[0.12em] text-slate-400">Cargo: {roleLabel}</p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void signOut()}
          className="w-full rounded-lg border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-medium text-slate-200 transition-all duration-150 hover:border-[#70ff00]/35 hover:text-[#c9ff93]"
        >
          Sair
        </button>
      </div>
    </aside>
  );
}



