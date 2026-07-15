import { useEffect, useMemo, useState } from 'react';

import { autoSlotQueueToText, useAutoSlotManagerStore } from '../../store/autoSlotManagerStore';

export function AutoSlotManagerPanel(): JSX.Element {
  const queueSourceMode = useAutoSlotManagerStore((state) => state.queueSourceMode);
  const fillEmptySlots = useAutoSlotManagerStore((state) => state.fillEmptySlots);
  const autoSwitch = useAutoSlotManagerStore((state) => state.autoSwitch);
  const skipOffline = useAutoSlotManagerStore((state) => state.skipOffline);
  const requeueAtEnd = useAutoSlotManagerStore((state) => state.requeueAtEnd);
  const noRepeatBeforeHoursEnabled = useAutoSlotManagerStore((state) => state.noRepeatBeforeHoursEnabled);
  const noRepeatBeforeHours = useAutoSlotManagerStore((state) => state.noRepeatBeforeHours);
  const durationHours = useAutoSlotManagerStore((state) => state.durationHours);
  const durationMinutes = useAutoSlotManagerStore((state) => state.durationMinutes);
  const favorites = useAutoSlotManagerStore((state) => state.favorites);
  const globalQueue = useAutoSlotManagerStore((state) => state.globalQueue);
  const manualLockedSlots = useAutoSlotManagerStore((state) => state.manualLockedSlots);
  const channelRuntimeBySlug = useAutoSlotManagerStore((state) => state.channelRuntimeBySlug);
  const snapshot = useAutoSlotManagerStore((state) => state.snapshot);
  const isReadonlyByRole = useAutoSlotManagerStore((state) => state.isReadonlyByRole);
  const connectedKickChannelsTotal = useAutoSlotManagerStore((state) => state.connectedKickChannelsTotal);
  const isSyncingConnectedKickChannels = useAutoSlotManagerStore((state) => state.isSyncingConnectedKickChannels);

  const setFillEmptySlots = useAutoSlotManagerStore((state) => state.setFillEmptySlots);
  const setQueueSourceMode = useAutoSlotManagerStore((state) => state.setQueueSourceMode);
  const setAutoSwitch = useAutoSlotManagerStore((state) => state.setAutoSwitch);
  const setSkipOffline = useAutoSlotManagerStore((state) => state.setSkipOffline);
  const setRequeueAtEnd = useAutoSlotManagerStore((state) => state.setRequeueAtEnd);
  const setNoRepeatBeforeHoursEnabled = useAutoSlotManagerStore((state) => state.setNoRepeatBeforeHoursEnabled);
  const setNoRepeatBeforeHours = useAutoSlotManagerStore((state) => state.setNoRepeatBeforeHours);
  const setDurationHours = useAutoSlotManagerStore((state) => state.setDurationHours);
  const setDurationMinutes = useAutoSlotManagerStore((state) => state.setDurationMinutes);
  const applyGlobalQueueFromText = useAutoSlotManagerStore((state) => state.applyGlobalQueueFromText);
  const syncConnectedKickChannels = useAutoSlotManagerStore((state) => state.syncConnectedKickChannels);
  const addFavorite = useAutoSlotManagerStore((state) => state.addFavorite);
  const removeFavorite = useAutoSlotManagerStore((state) => state.removeFavorite);
  const runNow = useAutoSlotManagerStore((state) => state.runNow);

  const [favoriteDraft, setFavoriteDraft] = useState('');
  const [queueDraft, setQueueDraft] = useState(() => autoSlotQueueToText(globalQueue));

  useEffect(() => {
    setQueueDraft(autoSlotQueueToText(globalQueue));
  }, [globalQueue]);

  const lockedSlotsCount = useMemo(() => Object.keys(manualLockedSlots).length, [manualLockedSlots]);
  const diagnostics = useMemo(
    () => Object.values(channelRuntimeBySlug).sort((left, right) => left.slug.localeCompare(right.slug)),
    [channelRuntimeBySlug]
  );
  const activeAutomaticSlots = useMemo(
    () =>
      (snapshot?.activeSlots ?? []).filter(
        (slot) => slot.id !== 1 && (slot.playerStatus === 'live' || slot.playerStatus === 'playing')
      ).length,
    [snapshot]
  );
  const kickDiagnostics = useMemo(() => {
    const users = snapshot?.users ?? [];
    const connectedApps = users.filter((user) => user.appConnected).length;
    const kickLinked = users.filter((user) => Boolean(user.kickUserId)).length;
    const reauthRequired = users.filter((user) => Boolean(user.reauthorizationRequired)).length;
    const live = users.filter((user) => user.kickLiveStatus === 'LIVE').length;
    const offline = users.filter((user) => user.kickLiveStatus === 'OFFLINE').length;
    const unknown = users.filter((user) => user.kickLiveStatus === 'UNKNOWN').length;
    const unauthorized = users.filter((user) => user.kickLiveStatus === 'UNAUTHORIZED').length;

    return {
      connectedApps,
      kickLinked,
      reauthRequired,
      live,
      offline,
      unknown,
      unauthorized,
      checkedChannels: users.filter((user) => Boolean(user.lastKickCheckAt)).length
    };
  }, [snapshot]);

  return (
    <section className="minimal-panel space-y-2 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold uppercase tracking-[0.2em] text-white">Gerenciamento automatico</h2>
          <p className="mt-0.5 text-xs text-slate-400">Participacao na rotacao e automatica: app conectado + canal LIVE na Kick.</p>
        </div>
      </div>

      {isReadonlyByRole ? (
        <p className="text-[11px] text-amber-300/85">
          Configuracao central ativa. Apenas administradores podem alterar as regras automaticamente.
        </p>
      ) : null}

      <div className="grid gap-1.5 md:grid-cols-2 xl:grid-cols-4">
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          Conectados: <span className="font-semibold text-white">{snapshot?.connectedUsers ?? 0}</span>
        </div>
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          Slots LIVE agora: <span className="font-semibold text-white">{activeAutomaticSlots}</span>
        </div>
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          LIVE elegiveis: <span className="font-semibold text-white">{snapshot?.eligibleOnlineUsers ?? 0}</span>
        </div>
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          Fila aguardando: <span className="font-semibold text-white">{snapshot?.queuedUsers ?? 0}</span>
        </div>
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          Contas Kick vinculadas: <span className="font-semibold text-white">{kickDiagnostics.kickLinked}</span>
        </div>
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          Reautorizacao necessaria: <span className="font-semibold text-amber-300">{kickDiagnostics.reauthRequired}</span>
        </div>
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          Canais consultados: <span className="font-semibold text-white">{kickDiagnostics.checkedChannels}</span>
        </div>
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          LIVE/OFFLINE/UNKNOWN: <span className="font-semibold text-white">{kickDiagnostics.live}/{kickDiagnostics.offline}/{kickDiagnostics.unknown}</span>
        </div>
        <div className="rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          UNAUTHORIZED: <span className="font-semibold text-amber-300">{kickDiagnostics.unauthorized}</span>
        </div>

        <label className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={skipOffline}
            onChange={(event) => setSkipOffline(event.target.checked)}
            disabled={isReadonlyByRole}
          />
          Pular offline
        </label>

        <label className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={fillEmptySlots}
            onChange={(event) => setFillEmptySlots(event.target.checked)}
            disabled={isReadonlyByRole}
          />
          Preencher vazios
        </label>

        <label className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
          <input
            type="checkbox"
            checked={autoSwitch}
            onChange={(event) => setAutoSwitch(event.target.checked)}
            disabled={isReadonlyByRole}
          />
          Troca auto
        </label>

        <button
          type="button"
          onClick={() => void runNow()}
          disabled={isReadonlyByRole}
          className="rounded-md border border-[#70ff00]/35 bg-[#70ff00]/14 px-2.5 py-1.5 text-xs font-semibold text-[#ccff9e] disabled:cursor-not-allowed disabled:opacity-40"
        >
          Aplicar agora
        </button>
      </div>

      <div className="space-y-1.5 rounded-xl border border-white/10 bg-black/20 p-2.5">
        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-300">
          <span className="font-semibold uppercase tracking-[0.13em] text-slate-400">Origem da fila:</span>
          <label className="inline-flex items-center gap-1.5">
            <input
              type="radio"
              name="queue-source-mode"
              checked={queueSourceMode === 'CONNECTED_USERS'}
              onChange={() => void setQueueSourceMode('CONNECTED_USERS')}
              disabled={isReadonlyByRole}
            />
            Usuarios conectados
          </label>
          <label className="inline-flex items-center gap-1.5">
            <input
              type="radio"
              name="queue-source-mode"
              checked={queueSourceMode === 'MANUAL'}
              onChange={() => void setQueueSourceMode('MANUAL')}
              disabled={isReadonlyByRole}
            />
            Lista manual
          </label>
          <span className="ml-auto text-[11px] text-slate-400">{connectedKickChannelsTotal} canais encontrados</span>
        </div>

        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">CANAIS KICK DOS APPS CONECTADOS (1 canal por linha)</p>
        <textarea
          value={queueDraft}
          onChange={(event) => setQueueDraft(event.target.value)}
          disabled={isReadonlyByRole || queueSourceMode !== 'MANUAL'}
          rows={5}
          className="w-full rounded-md border border-white/10 bg-black/30 px-2.5 py-2 text-xs text-white outline-none placeholder:text-slate-500"
          placeholder="man0coxa\nmugao12\nlets_playgamr"
        />
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => void syncConnectedKickChannels()}
            disabled={isReadonlyByRole || isSyncingConnectedKickChannels || queueSourceMode !== 'CONNECTED_USERS'}
            className="rounded-md border border-cyan-300/35 bg-cyan-300/10 px-2.5 py-1 text-[11px] font-semibold text-cyan-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {isSyncingConnectedKickChannels ? 'Sincronizando...' : 'Sincronizar conectados'}
          </button>
          <button
            type="button"
            onClick={() => void applyGlobalQueueFromText(queueDraft)}
            disabled={isReadonlyByRole || queueSourceMode !== 'MANUAL'}
            className="rounded-md border border-[#70ff00]/35 bg-[#70ff00]/14 px-2.5 py-1 text-[11px] font-semibold text-[#ccff9e] disabled:cursor-not-allowed disabled:opacity-40"
          >
            Aplicar fila
          </button>
          <button
            type="button"
            onClick={() => {
              setQueueDraft('');
              void applyGlobalQueueFromText('');
            }}
            disabled={isReadonlyByRole || queueSourceMode !== 'MANUAL'}
            className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1 text-[11px] font-semibold text-slate-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            Limpar fila
          </button>
        </div>
        {queueSourceMode === 'CONNECTED_USERS' ? (
          <p className="text-[11px] text-slate-500">
            Modo AUTO: a fila e preenchida automaticamente pelos canais Kick dos usuarios conectados com heartbeat valido.
          </p>
        ) : (
          <p className="text-[11px] text-slate-500">Modo MANUAL: edite livremente e aplique quando quiser.</p>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-white/10 bg-black/20 p-2">
        <span className="text-[10px] font-semibold uppercase tracking-[0.15em] text-slate-400">Tempo por canal</span>
        <label className="text-xs text-slate-300">
          Horas
          <input
            type="number"
            min={0}
            max={72}
            value={durationHours}
            onChange={(event) => setDurationHours(Number.parseInt(event.target.value, 10) || 0)}
            disabled={isReadonlyByRole}
            className="ml-1.5 w-14 rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
          />
        </label>

        <label className="text-xs text-slate-300">
          Min
          <input
            type="number"
            min={0}
            max={59}
            value={durationMinutes}
            onChange={(event) => setDurationMinutes(Number.parseInt(event.target.value, 10) || 0)}
            disabled={isReadonlyByRole}
            className="ml-1.5 w-14 rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
          />
        </label>

        <span className="ml-auto text-[11px] text-slate-500">Travados manual: {lockedSlotsCount}</span>
      </div>

      <details className="rounded-xl border border-white/10 bg-black/20 p-2.5">
        <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">
          Opcoes avancadas
        </summary>

        <div className="mt-2 space-y-2">
          <div className="grid gap-1.5 md:grid-cols-2">
            <label className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={requeueAtEnd}
                onChange={(event) => setRequeueAtEnd(event.target.checked)}
                disabled={isReadonlyByRole}
              />
              Recolocar no fim da fila
            </label>

            <label className="inline-flex items-center gap-2 rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-slate-300">
              <input
                type="checkbox"
                checked={noRepeatBeforeHoursEnabled}
                onChange={(event) => setNoRepeatBeforeHoursEnabled(event.target.checked)}
                disabled={isReadonlyByRole}
              />
              Nao repetir antes de
              <input
                type="number"
                min={1}
                max={168}
                value={noRepeatBeforeHours}
                onChange={(event) => setNoRepeatBeforeHours(Number.parseInt(event.target.value, 10) || 1)}
                disabled={!noRepeatBeforeHoursEnabled || isReadonlyByRole}
                className="w-16 rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none disabled:opacity-50"
              />
              h
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              type="text"
              value={favoriteDraft}
              onChange={(event) => setFavoriteDraft(event.target.value)}
              disabled={isReadonlyByRole}
              placeholder="Adicionar favorito (kick.com/canal)"
              className="min-w-[240px] flex-1 rounded-md border border-white/10 bg-black/20 px-2.5 py-1.5 text-xs text-white outline-none placeholder:text-slate-500"
            />
            <button
              type="button"
              onClick={() => {
                addFavorite(favoriteDraft);
                setFavoriteDraft('');
              }}
              disabled={isReadonlyByRole}
              className="rounded-md border border-white/10 bg-white/[0.03] px-2.5 py-1.5 text-xs font-semibold text-slate-300"
            >
              Adicionar
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5">
            {favorites.length === 0 ? (
              <p className="text-xs text-slate-500">Nenhum favorito cadastrado.</p>
            ) : (
              favorites.map((channel) => (
                <button
                  key={channel}
                  type="button"
                  onClick={() => removeFavorite(channel)}
                  disabled={isReadonlyByRole}
                  className="rounded-full border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[11px] text-slate-300"
                >
                  {channel} x
                </button>
              ))
            )}
          </div>

          <p className="text-[11px] text-slate-500">Favoritos ficam salvos para referencia manual e nao entram na escala automatica.</p>
        </div>
      </details>

      {import.meta.env.DEV && (
        <details className="rounded-xl border border-white/10 bg-black/20 p-2.5">
          <summary className="cursor-pointer select-none text-xs font-semibold uppercase tracking-[0.16em] text-slate-300">
            Diagnostico de rotacao
          </summary>
          <div className="mt-2 max-h-[280px] space-y-1 overflow-auto text-[11px] text-slate-300">
            {snapshot ? (
              <div className="rounded-md border border-white/10 bg-black/25 p-2">
                <p>connectedUsers={snapshot.connectedUsers} activeSlots={activeAutomaticSlots}</p>
                <p>eligibleOnlineUsers={snapshot.eligibleOnlineUsers} queuedUsers={snapshot.queuedUsers}</p>
                <p>generatedAt={snapshot.generatedAt}</p>
              </div>
            ) : null}

            {diagnostics.length === 0 ? (
              <p className="text-slate-500">Sem canais no runtime.</p>
            ) : (
              diagnostics.map((channel) => (
                <div key={channel.slug} className="rounded-md border border-white/10 bg-black/25 p-2">
                  <p className="font-semibold text-white">{channel.slug}</p>
                  <p>enabled={String(channel.enabled)}</p>
                  <p>statusChecked={String(channel.statusChecked)} isOnline={String(channel.isOnline)} playbackAvailable={String(channel.playbackAvailable)}</p>
                  <p>eligible={String(channel.exclusionReason === null)} exclusionReason={channel.exclusionReason ?? 'none'}</p>
                  <p>assignedSlotId={channel.assignedSlotId ?? '--'} requestId={channel.requestId}</p>
                  <p>lastCheckedAt={channel.lastCheckedAt ?? '--'} statusFresh={String(Boolean(channel.lastCheckedAt && Date.now() - channel.lastCheckedAt <= 45_000))}</p>
                </div>
              ))
            )}

            {snapshot?.users?.length ? (
              snapshot.users.map((user) => (
                <div key={user.userId} className="rounded-md border border-white/10 bg-black/25 p-2">
                  <p className="font-semibold text-white">{user.username} ({user.userId})</p>
                  <p>canal={user.channelSlug ?? '--'} channelId={user.kickChannelId ?? '--'} kickUserId={user.kickUserId ?? '--'}</p>
                  <p>appConnected={String(user.appConnected)} lastHeartbeatAt={user.lastHeartbeatAt ?? '--'} checkedAt={user.lastKickCheckAt ?? '--'}</p>
                  <p>scopesOk={String(user.scopesValid ?? false)} reauthRequired={String(user.reauthorizationRequired ?? false)} kickStatus={user.kickLiveStatus}</p>
                  <p>playbackAvailable={String(user.playbackAvailable)} blocked={String(user.blocked)} removed={String(user.removed)}</p>
                  <p>eligible={String(user.exclusionReason === null)} exclusionReason={user.exclusionReason ?? 'none'}</p>
                  <p>slot={user.assignedSlotId ?? '--'} queuePosition={user.queuePosition ?? '--'} lastError={user.errorCode ?? '--'}</p>
                </div>
              ))
            ) : null}
          </div>
        </details>
      )}
    </section>
  );
}
