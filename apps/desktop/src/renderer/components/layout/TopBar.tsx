import { useEffect, useMemo, useState } from 'react';

import { AppIcon } from '../ui/AppIcon';
import { AdminButton } from '../ui/AdminButton';
import { QualitySelector } from '../ui/QualitySelector';
import { StatusBadge } from '../ui/StatusBadge';
import { useAuthStore } from '../../store/authStore';
import { useAdminUsersStore } from '../../store/adminUsersStore';
import { useLivesStore } from '../../store/livesStore';
import { useNavigationStore } from '../../store/navigationStore';
import { usePreferencesStore } from '../../store/preferencesStore';
import { useAutoSlotManagerStore } from '../../store/autoSlotManagerStore';
import { useUpdateStore } from '../../store/updateStore';
import { useWorkspaceStore } from '../../store/workspaceStore';

function formatPresenceLastSeen(value: string | null): string {
  if (!value) return 'Sem heartbeat';

  const diffSeconds = Math.max(0, Math.floor((Date.now() - Date.parse(value)) / 1000));
  if (diffSeconds < 5) return 'Agora';
  if (diffSeconds < 60) return `${diffSeconds}s`;

  const diffMinutes = Math.floor(diffSeconds / 60);
  if (diffMinutes < 60) return `${diffMinutes}min`;

  const diffHours = Math.floor(diffMinutes / 60);
  return `${diffHours}h`;
}

export function TopBar(): JSX.Element {
  const [presenceExpanded, setPresenceExpanded] = useState(false);
  const profile = useAuthStore((state) => state.session?.profile ?? null);
  const totalSlots = useLivesStore((state) => {
    const configured = Object.keys(state.lives).length;
    return configured > 0 ? configured : 15;
  });
  const openPlayers = useLivesStore((state) => {
    let total = 0;
    for (const live of Object.values(state.lives)) {
      if (live.isLoaded) total += 1;
    }
    return total;
  });
  const reloadOpenSlots = useLivesStore((state) => state.reloadOpenSlots);
  const unmuteAll = useLivesStore((state) => state.unmuteAll);
  const applyQualityToOpenSlots = useLivesStore((state) => state.applyQualityToOpenSlots);
  const quality = usePreferencesStore((state) => state.defaultQuality);
  const setDefaultQuality = usePreferencesStore((state) => state.setDefaultQuality);
  const setView = useNavigationStore((state) => state.setView);
  const setMode = useWorkspaceStore((state) => state.setMode);
  const updateState = useUpdateStore((state) => state.state);
  const eligibleOnlineChannels = useAutoSlotManagerStore((state) => state.snapshot?.eligibleOnlineUsers ?? 0);
  const connectedClients = useAutoSlotManagerStore((state) => state.snapshot?.connectedUsers ?? 0);
  const adminPresenceUsers = useAdminUsersStore((state) => state.users);
  const adminPresenceSummary = useAdminUsersStore((state) => state.summary);
  const bootstrapAdminUsers = useAdminUsersStore((state) => state.bootstrap);
  const isAdmin = profile?.role === 'admin';

  useEffect(() => {
    if (!isAdmin) {
      setPresenceExpanded(false);
      return;
    }

    void bootstrapAdminUsers();
  }, [isAdmin, bootstrapAdminUsers]);

  const onlineAppUsers = useMemo(
    () =>
      adminPresenceUsers
        .filter((user) => user.appStatus === 'online' || user.appStatus === 'reconnecting')
        .sort((a, b) => {
          if (a.appStatus !== b.appStatus) {
            return a.appStatus === 'online' ? -1 : 1;
          }
          return a.name.localeCompare(b.name, 'pt-BR');
        })
        .slice(0, 20),
    [adminPresenceUsers]
  );

  const connectedUsersCount = adminPresenceSummary?.connectedUsers ?? connectedClients;
  const updateLabel =
    updateState?.status === 'CHECKING'
      ? 'Verificando atualizações...'
      : updateState?.status === 'UPDATE_AVAILABLE'
        ? 'Nova atualização disponível. Baixando em segundo plano...'
        : updateState?.status === 'DOWNLOADING'
          ? `Baixando atualização: ${Math.round(updateState?.progress?.percent ?? 0)}%`
          : updateState?.status === 'READY_ON_QUIT'
            ? 'Atualização pronta. Feche e abra o StreamLurk para concluir.'
              : updateState?.status === 'UP_TO_DATE'
                ? 'Você já está na versão mais recente.'
                : null;

  return (
    <header className="topbar-compact minimal-panel mb-1.5 flex flex-col gap-1.5 p-2">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h2 className="text-[15px] font-semibold tracking-tight text-white">StreamLurk Control Hub</h2>
          <div className="mt-0.5 flex flex-wrap items-center gap-1">
            <StatusBadge label="Realtime ativo" tone="success" pulse />
            <StatusBadge label={`${totalSlots} slots configurados`} />
            <StatusBadge label={`${openPlayers} players abertos`} />
            <StatusBadge label={`${eligibleOnlineChannels} canais online elegiveis`} />
            {isAdmin ? (
              <button
                type="button"
                onClick={() => setPresenceExpanded((current) => !current)}
                className="inline-flex items-center gap-2 rounded-full border border-cyan-300/35 bg-cyan-300/10 px-2.5 py-1 text-[11px] uppercase tracking-[0.14em] text-cyan-100"
              >
                <span className={`h-1.5 w-1.5 rounded-full ${connectedUsersCount > 0 ? 'bg-cyan-300 animate-pulse' : 'bg-slate-400'}`} />
                {connectedUsersCount} apps conectados
              </button>
            ) : (
              <StatusBadge label={`${connectedClients} apps conectados`} />
            )}
            <StatusBadge label={`qualidade ${quality === 'auto' ? 'Auto' : quality}`} />
            {updateLabel ? <StatusBadge label={updateLabel} tone="default" /> : null}
          </div>
        </div>

        <AdminButton visible={isAdmin} onClick={() => setMode('admin')} />
      </div>

      <div className="flex flex-wrap items-center gap-1">
        <button
          type="button"
          onClick={() => void reloadOpenSlots()}
          className="topbar-action"
        >
          <AppIcon name="refresh" className="h-4 w-4" />
          Atualizar Tudo
        </button>

        <button type="button" onClick={() => void unmuteAll()} className="topbar-action">
          <AppIcon name="volume" className="h-4 w-4" />
          Desmutar Tudo
        </button>

        <QualitySelector
          value={quality}
          onChange={(nextQuality) => {
            setDefaultQuality(nextQuality);
            void applyQualityToOpenSlots();
          }}
        />

        <button type="button" onClick={() => setView('settings')} className="topbar-action">
          <AppIcon name="settings" className="h-4 w-4" />
          Configuracoes
        </button>
      </div>

      {isAdmin && presenceExpanded ? (
        <section className="rounded-md border border-white/10 bg-black/30 p-2">
          <div className="mb-2 flex items-center justify-between text-[11px] uppercase tracking-[0.12em] text-slate-300">
            <span>Usuarios no app agora</span>
            <span>
              Online: {adminPresenceSummary?.onlineUsers ?? 0} | Reconectando: {adminPresenceSummary?.reconnectingUsers ?? 0}
            </span>
          </div>

          {onlineAppUsers.length === 0 ? (
            <p className="text-xs text-slate-400">Nenhum usuario com app online neste momento.</p>
          ) : (
            <ul className="grid gap-1 sm:grid-cols-2 xl:grid-cols-3">
              {onlineAppUsers.map((user) => (
                <li key={user.userId} className="rounded-md border border-white/10 bg-black/35 px-2 py-1.5 text-xs text-slate-200">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium text-white">{user.name}</span>
                    <span className={`text-[10px] ${user.appStatus === 'online' ? 'text-emerald-300' : 'text-amber-300'}`}>
                      {user.appStatus === 'online' ? 'ONLINE' : 'RECONECTANDO'}
                    </span>
                  </div>
                  <div className="mt-0.5 truncate text-[11px] text-slate-400">
                    {user.channel ? `canal: ${user.channel}` : 'canal: nao vinculado'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate-500">heartbeat: {formatPresenceLastSeen(user.lastHeartbeat)}</div>
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </header>
  );
}
