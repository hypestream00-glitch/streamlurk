import { memo, useMemo, useState } from 'react';
import { calculatePremiumAffordability } from '@streamlurk/shared';

import { AppIcon } from '../ui/AppIcon';
import { StatusBadge } from '../ui/StatusBadge';
import { useElapsedLabel } from '../../hooks/useElapsedLabel';
import { useWebViewMount } from '../../hooks/useWebViewMount';
import { useAutoSlotManagerStore } from '../../store/autoSlotManagerStore';
import { useAuthStore } from '../../store/authStore';
import { useLivesStore } from '../../store/livesStore';
import { usePointsStore } from '../../store/pointsStore';
import { useSlotQueueStore } from '../../store/slotQueueStore';
import { formatViewerLabel, isLoadingStatus, isPlayingStatus, statusToBadge } from '../../features/lives/liveStatus';

interface PlayerCardProps {
  slot: number;
}

const PREMIUM_SLOT_NUMBER = 1;

function PlayerCardComponent({ slot }: PlayerCardProps): JSX.Element | null {
  const live = useLivesStore((state) => state.lives[slot]);
  const toggleMute = useLivesStore((state) => state.toggleMute);
  const reload = useLivesStore((state) => state.reload);
  const openOnKick = useLivesStore((state) => state.openOnKick);
  const slotDisplayStatus = useAutoSlotManagerStore((state) => state.slotDisplayStatus[slot]);
  const rotationSlot = useAutoSlotManagerStore(
    (state) => state.snapshot?.activeSlots.find((activeSlot) => activeSlot.id === slot) ?? null
  );
  const queueSlot = useSlotQueueStore((state) => state.snapshot?.slots.find((item) => item.slotId === slot) ?? null);
  const queueEntries = useSlotQueueStore((state) => state.snapshot?.entriesBySlot[String(slot)] ?? []);
  const premiumState = useSlotQueueStore((state) => state.premium);
  const currentParticipation = useSlotQueueStore((state) => state.snapshot?.currentUserParticipation ?? null);
  const currentUserId = useAuthStore((state) => state.session?.userId ?? null);
  const totalPoints = usePointsStore((state) => state.totalPoints);
  const reservedPoints = usePointsStore((state) => state.reservedPoints);
  const queueNowTs = useSlotQueueStore((state) => state.nowTs);
  const queueActionState = useSlotQueueStore((state) => state.actionStateBySlot[slot] ?? 'idle');
  const joinQueue = useSlotQueueStore((state) => state.join);
  const leaveQueue = useSlotQueueStore((state) => state.leave);
  const joinPremium = useSlotQueueStore((state) => state.joinPremium);
  const leavePremium = useSlotQueueStore((state) => state.leavePremium);
  const endMyPremiumSession = useSlotQueueStore((state) => state.endMyPremiumSession);
  const [premiumActionLoading, setPremiumActionLoading] = useState(false);

  const mountRef = useWebViewMount(slot, live?.isLoaded ?? false, { bottom: 38 });
  const elapsedLabel = useElapsedLabel(live?.loadedAt ?? null);

  const isPremiumSlot = slot === PREMIUM_SLOT_NUMBER;
  const isFallbackSlot =
    rotationSlot?.assignmentSource === 'automatic_rotation' &&
    Boolean(rotationSlot.channelSlug) &&
    !rotationSlot.userId;
  const currentQueueEntry =
    currentParticipation?.entries.find((entry) => entry.slotId === slot) ??
    queueEntries.find((entry) => currentUserId !== null && entry.userId === currentUserId) ??
    null;
  const premiumQueue = isPremiumSlot ? premiumState?.queue ?? [] : [];
  const premiumMyStatus = isPremiumSlot ? premiumState?.myStatus ?? null : null;
  const premiumSettings = isPremiumSlot ? premiumState?.settings ?? null : null;
  const premiumActiveSession = isPremiumSlot ? premiumState?.activeSession ?? null : null;
  const premiumCostRaw = premiumSettings?.entryCostPoints ?? 0;
  const premiumAffordability = useMemo(
    () =>
      calculatePremiumAffordability({
        totalPoints,
        reservedPoints,
        premiumCost: premiumCostRaw
      }),
    [premiumCostRaw, reservedPoints, totalPoints]
  );
  const isInQueue = Boolean(currentQueueEntry);
  const queuePreview = isPremiumSlot ? premiumQueue.slice(0, 4) : queueEntries.slice(0, 4);
  const remainingSeconds = isPremiumSlot
    ? premiumActiveSession?.remainingSeconds ?? null
    : queueSlot?.endsAt
      ? Math.max(0, Math.floor((Date.parse(queueSlot.endsAt) - queueNowTs) / 1000))
      : null;

  const premiumBlockedReason = useMemo(() => {
    if (!isPremiumSlot) return null;
    if (!currentUserId) return 'Faça login novamente.';
    if (!premiumSettings?.enabled) return 'Fila Premium indisponível.';
    if (!premiumAffordability.canAfford) return 'Saldo insuficiente';

    const backendReason = premiumMyStatus?.cannotJoinReason?.trim() ?? '';
    if (backendReason.length === 0) {
      return null;
    }

    const lower = backendReason.toLowerCase();
    if (lower.includes('saldo')) return 'Saldo insuficiente';
    if (lower.includes('ja esta na fila')) return `Na fila Premium — posição ${premiumMyStatus?.position ?? '--'}`;
    if (lower.includes('app offline') || lower.includes('heartbeat') || lower.includes('canal nao configurado') || lower.includes('rotacao')) {
      return 'Fique ao vivo na Kick para entrar';
    }

    return backendReason;
  }, [currentUserId, isPremiumSlot, premiumAffordability.canAfford, premiumMyStatus?.cannotJoinReason, premiumMyStatus?.position, premiumSettings?.enabled]);

  if (!live) {
    return (
      <article className="player-card animate-fadeIn grid-rows-[auto_minmax(112px,1fr)_auto]">
        <header className="mb-2 flex items-center justify-between gap-2">
          <span className="inline-flex rounded-md border border-white/10 bg-white/[0.03] px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.1em] text-slate-300">
            Slot {slot}
          </span>
          <StatusBadge label="AGUARDANDO" tone="default" />
        </header>
        <div className="player-frame mb-2">
          <div className="flex h-full items-center justify-center text-xs text-slate-400">Aguardando canal</div>
        </div>
        <div className="text-xs text-slate-400">Aguardando canal</div>
      </article>
    );
  }

  const hasChannel = Boolean(live.channel);
  const isMuted = live.isMuted;
  const statusLabel = statusToBadge(live.status);
  const channelSlug = live.channel ? encodeURIComponent(live.channel.trim()) : null;
  const openFollow = async (): Promise<void> => {
    if (!channelSlug) return;
    await window.streamlurk.system.openInApp(`https://kick.com/${channelSlug}`, {
      width: 1260,
      height: 900,
      title: `Kick - ${live.channel}`
    });
  };
  const openChat = async (): Promise<void> => {
    if (!channelSlug) return;
    await window.streamlurk.system.openInApp(`https://kick.com/${channelSlug}/chatroom`, {
      width: 720,
      height: 920,
      title: `Chat - ${live.channel}`
    });
  };
  const placeholderLabel =
    !hasChannel && slotDisplayStatus === 'waiting_online_channel'
      ? 'Buscando canal online com aplicativo conectado...'
      : slotDisplayStatus === 'assigning'
        ? 'Buscando canal online...'
        : slotDisplayStatus === 'offline_grace_period'
          ? 'Canal oscilando offline. Confirmando status...'
      : live.status === 'checking'
      ? 'Verificando transmissao...'
      : live.status === 'loading_player'
        ? 'Carregando transmissao...'
        : live.status === 'retrying'
          ? `Reconectando, tentativa ${Math.max(1, live.retryCount)}...`
          : live.status === 'blocked'
            ? 'A Kick bloqueou este embed.'
            : live.status === 'offline'
              ? 'Canal offline no momento.'
              : live.status === 'error'
                ? live.lastError?.message ?? 'Falha ao carregar. Tente recarregar.'
                : 'Pronto para abrir a live.';
  const placeholderToneClass =
    isLoadingStatus(live.status)
      ? 'border-[#70ff00]/30 bg-[#70ff00]/12 text-[#c9ff93]'
      : live.status === 'error' || live.status === 'blocked'
        ? 'border-rose-400/30 bg-rose-400/10 text-rose-200'
        : 'border-white/15 bg-white/[0.05] text-slate-300';

  const handlePremiumJoin = async (): Promise<void> => {
    if (!premiumSettings || !premiumMyStatus || premiumActionLoading) {
      return;
    }

    const estimatedLabel = premiumMyStatus.estimatedWaitSeconds
      ? new Date(premiumMyStatus.estimatedWaitSeconds * 1000).toISOString().slice(11, 19)
      : '--:--:--';

    const confirmed = window.confirm(
      `ENTRAR NA FILA PREMIUM\n\nCusto: ${premiumSettings.entryCostPoints.toLocaleString('pt-BR')} pontos\nDuração: ${Math.floor(premiumSettings.durationSeconds / 3600)} horas\nSaldo atual: ${premiumMyStatus.totalPoints.toLocaleString('pt-BR')}\nSaldo disponível após reserva: ${Math.max(0, premiumMyStatus.availablePoints - premiumSettings.entryCostPoints).toLocaleString('pt-BR')}\nPosição estimada: ${(premiumState?.queueLength ?? 0) + 1}º\nTempo estimado: ${estimatedLabel}\n\nConfirmar entrada?`
    );

    if (!confirmed) {
      return;
    }

    setPremiumActionLoading(true);
    try {
      await joinPremium(`${Date.now()}-${Math.random().toString(36).slice(2, 10)}`);
    } finally {
      setPremiumActionLoading(false);
    }
  };

  const handlePremiumButton = async (): Promise<void> => {
    if (!isPremiumSlot) {
      await (isInQueue ? leaveQueue(slot) : joinQueue(slot));
      return;
    }

    if (!premiumMyStatus) {
      return;
    }

    if (premiumActionLoading) {
      return;
    }

    if (premiumMyStatus.isActive) {
      const confirmed = window.confirm('Você está usando o Slot Premium. Ao sair agora, seus pontos não serão devolvidos. Deseja encerrar sessão?');
      if (!confirmed) return;
      setPremiumActionLoading(true);
      try {
        await endMyPremiumSession();
      } finally {
        setPremiumActionLoading(false);
      }
      return;
    }

    if (premiumMyStatus.inQueue) {
      setPremiumActionLoading(true);
      try {
        await leavePremium();
      } finally {
        setPremiumActionLoading(false);
      }
      return;
    }

    if (!premiumAffordability.canAfford) {
      return;
    }

    if (premiumMyStatus && !premiumMyStatus.canJoin) {
      return;
    }

    await handlePremiumJoin();
  };

  const premiumButtonLabel = !isPremiumSlot
    ? queueActionState === 'joining'
      ? 'Entrando...'
      : queueActionState === 'leaving'
        ? 'Saindo...'
        : currentQueueEntry?.position === 1
          ? 'Você é o próximo'
          : isInQueue
            ? `Na fila — posição ${currentQueueEntry?.position ?? '--'}`
            : queueSlot?.isClosed
              ? 'Fila indisponível'
              : 'Entrar na fila'
    : premiumMyStatus?.isActive
      ? 'Encerrar sessão Premium'
      : premiumMyStatus?.inQueue
        ? `Na fila Premium — posição ${premiumMyStatus.position ?? '--'}`
        : premiumActionLoading
          ? 'Entrando...'
          : premiumAffordability.canAfford && (premiumMyStatus?.canJoin || !premiumBlockedReason)
          ? 'Entrar na fila Premium'
          : premiumBlockedReason ?? 'Entrada indisponível';

  return (
    <article className={`player-card group animate-fadeIn grid-rows-[auto_auto_minmax(112px,1fr)_auto] ${isPremiumSlot ? 'premium-slot-card' : ''}`}>
      <header className="mb-1 flex flex-col gap-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-slate-300">
            Slot {slot}
          </span>
          {isPremiumSlot ? (
            <span className="inline-flex items-center gap-1 rounded-md border border-[#f1c760]/45 bg-[#f1c760]/14 px-1.5 py-0.5 text-[9px] font-semibold uppercase tracking-[0.08em] text-[#f9e2a1]">
              <AppIcon name="crown" className="h-3 w-3" />
              Premium
            </span>
          ) : null}
          <StatusBadge
            label={statusLabel}
            tone={isPlayingStatus(live.status) ? 'success' : 'default'}
            pulse={isPlayingStatus(live.status)}
          />
          {isFallbackSlot ? <StatusBadge label="FALLBACK" tone="default" /> : null}
        </div>
        {elapsedLabel && <span className="self-end text-[10px] uppercase tracking-[0.1em] text-slate-500">{elapsedLabel}</span>}
      </header>

      <div className="mb-1 min-w-0">
        <p className="truncate text-xs font-semibold text-white">{live.channel ?? 'Aguardando canal'}</p>
        <div className="mt-0.5 flex items-center gap-1.5">
          <span className="rounded border border-[#70ff00]/30 bg-[#70ff00]/10 px-1 py-0.5 text-[9px] font-semibold uppercase tracking-[0.06em] text-[#c9ff93]">
            Kick
          </span>
          <p className="text-[10px] text-slate-400">{formatViewerLabel(live.isApiOnline ? live.viewerCount : null)}</p>
        </div>
        <div className="mt-1 space-y-1 rounded-md border border-white/10 bg-black/20 p-2">
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>Fila</span>
            <span>{isPremiumSlot ? premiumState?.queueLength ?? 0 : queueSlot?.queueLength ?? 0} aguardando</span>
          </div>
          <div className="flex items-center justify-between text-[10px] text-slate-400">
            <span>Tempo restante</span>
            <span>{remainingSeconds === null ? '--:--:--' : new Date(remainingSeconds * 1000).toISOString().slice(11, 19)}</span>
          </div>
          {isPremiumSlot && premiumSettings ? (
            <>
              <div className="flex items-center justify-between text-[10px] text-[#f9e2a1]">
                <span>Custo Premium</span>
                <span>{premiumSettings.entryCostPoints.toLocaleString('pt-BR')} pontos</span>
              </div>
              <div className="flex items-center justify-between text-[10px] text-[#f9e2a1]">
                <span>Duração</span>
                <span>{Math.floor(premiumSettings.durationSeconds / 3600)} horas</span>
              </div>
            </>
          ) : null}
          {queuePreview.length > 0 ? (
            <div className="space-y-0.5 text-[10px] text-slate-300">
              {queuePreview.map((entry) => (
                <p key={entry.id}>{entry.position}. {entry.username}</p>
              ))}
            </div>
          ) : (
            <p className="text-[10px] text-slate-500">Fila vazia</p>
          )}
          {isPremiumSlot && premiumMyStatus ? (
            <p className="text-[10px] text-[#c9ff93]">
              {premiumMyStatus.inQueue
                ? `Posição: ${premiumMyStatus.position ?? '--'}º · estimativa ${premiumMyStatus.estimatedWaitSeconds ? new Date(premiumMyStatus.estimatedWaitSeconds * 1000).toISOString().slice(11, 16) : '--:--'}`
                : premiumAffordability.canAfford
                  ? premiumBlockedReason && premiumBlockedReason !== 'Saldo insuficiente'
                    ? premiumBlockedReason
                    : `Disponível: ${premiumAffordability.available.toLocaleString('pt-BR')} pontos`
                  : `Faltam ${premiumAffordability.missing.toLocaleString('pt-BR')} pontos`}
            </p>
          ) : currentQueueEntry ? (
            <p className="text-[10px] text-[#c9ff93]">Voce e o {currentQueueEntry.position}° · estimativa {currentQueueEntry.estimatedWaitSeconds ? new Date(currentQueueEntry.estimatedWaitSeconds * 1000).toISOString().slice(11, 16) : '--:--'}</p>
          ) : null}
        </div>
      </div>

      <div ref={mountRef} className="player-frame relative z-0 mb-1">
        {!hasChannel && (
          <div className="flex h-full items-center justify-center text-xs text-slate-400">Aguardando canal</div>
        )}
        {hasChannel && !live.isLoaded && (
          <div className={`inline-flex items-center rounded-lg border px-3 py-1.5 text-xs font-semibold ${placeholderToneClass}`}>
            {placeholderLabel}
          </div>
        )}
      </div>

      <footer className="grid grid-cols-2 gap-0.5">
        <button
          type="button"
          disabled={!hasChannel || !live.isLoaded}
          onClick={() => void toggleMute(slot)}
          className="player-action"
        >
          {isMuted ? 'Desmutar' : 'Mutar'}
        </button>
        <button
          type="button"
          disabled={!hasChannel || !live.isLoaded}
          onClick={() => void reload(slot)}
          className="player-action"
        >
          Recarreg.
        </button>
        <button
          type="button"
          disabled={!hasChannel}
          onClick={() => void openChat()}
          className="player-action"
        >
          Chat
        </button>
        <button
          type="button"
          disabled={!hasChannel}
          onClick={() => void openFollow()}
          className="player-action"
        >
          Seguir
        </button>
        <button
          type="button"
          disabled={!hasChannel}
          onClick={() => void openOnKick(slot)}
          className="player-action col-span-2"
        >
          Abrir Kick
        </button>
        <button
          type="button"
          onClick={() => void handlePremiumButton()}
          disabled={
            (!isPremiumSlot && (queueActionState === 'joining' || queueActionState === 'leaving' || (Boolean(queueSlot?.isClosed) && !isInQueue))) ||
            (isPremiumSlot && premiumActionLoading)
          }
          className={`player-action col-span-2 ${
            isPremiumSlot
              ? premiumAffordability.canAfford || premiumMyStatus?.inQueue || premiumMyStatus?.isActive
                ? premiumMyStatus?.inQueue || premiumMyStatus?.isActive
                  ? 'border-rose-400/25 bg-rose-400/10 text-rose-200'
                  : 'border-[#f1c760]/45 bg-[#f1c760]/14 text-[#f9e2a1]'
                : 'border-white/15 bg-white/[0.04] text-slate-300'
              : isInQueue
                ? 'border-rose-400/25 bg-rose-400/10 text-rose-200'
                : 'border-[#70ff00]/35 bg-[#70ff00]/12 text-[#c9ff93]'
          }`}
        >
          {premiumButtonLabel}
        </button>
      </footer>

      {import.meta.env.DEV && (
        <details className="mt-1 rounded-md border border-white/10 bg-black/20 p-2 text-[10px] text-slate-300">
          <summary className="cursor-pointer font-semibold uppercase tracking-[0.12em] text-slate-400">Diagnostico</summary>
          <div className="mt-2 space-y-1">
            <p>slug: {live.normalizedChannel ?? '--'}</p>
            <p>status api: {String(live.isApiOnline)}</p>
            <p>status player: {String(live.isActuallyPlaying)}</p>
            <p>status stream: {live.status}</p>
            <p>playback: {live.playbackUrl ? `${live.playbackUrl.slice(0, 36)}...` : '--'}</p>
            <p>estrategia: {live.playerStrategy}</p>
            <p>parent: {live.playbackParent ?? '--'}</p>
            <p>retry: {live.retryCount}</p>
            <p>erro: {live.lastError?.code ?? '--'} · {live.lastError?.message ?? '--'}</p>
            <p>checked: {live.lastCheckedAt ?? '--'}</p>
            <p>origem: {window.location.origin}</p>
          </div>
        </details>
      )}
    </article>
  );
}

export const PlayerCard = memo(PlayerCardComponent);
