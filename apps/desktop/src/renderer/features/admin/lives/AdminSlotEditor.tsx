import { useCallback, useEffect, useState } from 'react';
import type { Live, PremiumSlotSettings, SlotQueueSnapshot } from '@streamlurk/shared';

import { StatusBadge } from '../../../components/admin/StatusBadge';
import { useLivesStore } from '../../../store/livesStore';

interface AdminSlotEditorProps {
  slot: number;
  view?: 'all' | 'channel' | 'queue';
}

type SaveState = 'idle' | 'saving' | 'saved' | 'error';

interface SlotDraft {
  channel: string;
}

function toDraft(live: Live | null | undefined): SlotDraft {
  return {
    channel: live?.channel ?? ''
  };
}

export function AdminSlotEditor({ slot, view = 'all' }: AdminSlotEditorProps): JSX.Element {
  const live = useLivesStore((state) => state.lives[slot]);
  const updateConfig = useLivesStore((state) => state.updateConfig);
  const reload = useLivesStore((state) => state.reload);
  const requestLoad = useLivesStore((state) => state.requestLoad);

  const [draft, setDraft] = useState<SlotDraft>(() => toDraft(live));
  const [saveState, setSaveState] = useState<SaveState>('idle');
  const [queueSnapshot, setQueueSnapshot] = useState<SlotQueueSnapshot | null>(null);
  const [queueBusy, setQueueBusy] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [remainingMinutes, setRemainingMinutes] = useState('240');
  const [premiumSettingsDraft, setPremiumSettingsDraft] = useState<PremiumSlotSettings | null>(null);
  const [premiumBusy, setPremiumBusy] = useState(false);
  const [premiumAddUserId, setPremiumAddUserId] = useState('');
  const [premiumAddIdempotencyKey, setPremiumAddIdempotencyKey] = useState('');
  const [premiumTargetEntryId, setPremiumTargetEntryId] = useState('');
  const [premiumTargetSessionId, setPremiumTargetSessionId] = useState('');
  const [premiumRefundAmount, setPremiumRefundAmount] = useState('5000');
  const [premiumAdjustSeconds, setPremiumAdjustSeconds] = useState('28800');

  const getQueueApi = useCallback((): Record<string, unknown> => {
    const primary = (window.streamlurk as unknown as { slotQueue?: Record<string, unknown> })?.slotQueue;
    const fallback = (window.api as unknown as { slotQueue?: Record<string, unknown> })?.slotQueue;
    return (primary ?? fallback ?? {}) as Record<string, unknown>;
  }, []);

  useEffect(() => {
    setDraft(toDraft(live));
    setSaveState('idle');
  }, [slot, live]);

  useEffect(() => {
    let isMounted = true;

    const refreshQueueData = async (): Promise<void> => {
      try {
        const api = getQueueApi();
        const candidate = api.getSnapshot;
        if (typeof candidate !== 'function') {
          throw new Error('API de fila indisponível. Reinicie o app para recarregar o preload.');
        }

        const snapshot = await (candidate as () => Promise<SlotQueueSnapshot>)();
        if (!isMounted) return;
        setQueueSnapshot(snapshot);
        setQueueError(null);
      } catch (error) {
        if (!isMounted) return;
        setQueueError(error instanceof Error ? error.message : 'Falha ao carregar fila do slot.');
      }
    };

    void refreshQueueData();

    const queueApi = getQueueApi();
    const unsubscribe =
      typeof queueApi.onSnapshotChanged === 'function'
        ? (queueApi.onSnapshotChanged as (callback: (snapshot: SlotQueueSnapshot) => void) => () => void)((snapshot) => {
            if (!isMounted) return;
            setQueueSnapshot(snapshot);
          })
        : null;

    return () => {
      isMounted = false;
      unsubscribe?.();
    };
  }, [slot, getQueueApi]);

  const save = async (nextDraft: SlotDraft): Promise<void> => {
    setSaveState('saving');
    try {
      const nextChannel = nextDraft.channel.trim();
      await updateConfig(slot, { channel: nextChannel || null });

      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  };

  const handleRemove = async (): Promise<void> => {
    await save({ channel: '' });
  };

  const handleTestPlayer = async (): Promise<void> => {
    try {
      if (live?.isLoaded) {
        await reload(slot);
        return;
      }

      await requestLoad(slot);
    } catch {
      setSaveState('error');
    }
  };

  const refreshQueueData = async (): Promise<void> => {
    const api = getQueueApi();
    const candidate = api.getSnapshot;
    if (typeof candidate !== 'function') {
      throw new Error('API de fila indisponível. Reinicie o app para recarregar o preload.');
    }
    const snapshot = await (candidate as () => Promise<SlotQueueSnapshot>)();
    setQueueSnapshot(snapshot);
  };

  const runQueueMutation = async (action: (api: Record<string, unknown>) => Promise<void>): Promise<void> => {
    setQueueBusy(true);
    setQueueError(null);
    try {
      const api = getQueueApi();
      await action(api);
      await refreshQueueData();
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : 'Falha ao atualizar fila do slot.');
    } finally {
      setQueueBusy(false);
    }
  };

  const runPremiumMutation = async (action: (api: Record<string, unknown>) => Promise<void>): Promise<void> => {
    setPremiumBusy(true);
    setQueueError(null);
    try {
      const api = getQueueApi();
      await action(api);
      await refreshQueueData();
    } catch (error) {
      setQueueError(error instanceof Error ? error.message : 'Falha ao atualizar premium.');
    } finally {
      setPremiumBusy(false);
    }
  };

  const formatRemaining = (seconds: number | null): string => {
    if (seconds === null) return '--';

    const safeSeconds = Math.max(0, seconds);
    const minutes = Math.floor(safeSeconds / 60)
      .toString()
      .padStart(2, '0');
    const restSeconds = (safeSeconds % 60).toString().padStart(2, '0');
    return `${minutes}:${restSeconds}`;
  };

  const statusTone = live?.status === 'playing' ? 'positive' : live?.status === 'error' || live?.status === 'blocked' ? 'critical' : 'neutral';
  const statusLabel =
    live?.status === 'playing'
      ? 'LIVE'
      : live?.status === 'offline'
        ? 'OFFLINE'
        : live?.status === 'checking'
          ? 'VERIFICANDO'
          : live?.status === 'loading_player'
            ? 'CARREGANDO'
            : live?.status === 'retrying'
              ? 'RECONECTANDO'
              : live?.status === 'blocked'
                ? 'BLOQUEADO'
                : live?.status === 'error'
                  ? 'ERRO'
                  : 'AGUARDANDO';
  const showChannelControls = view !== 'queue';
  const showRotationControls = view !== 'channel';
  const slotQueue = queueSnapshot?.slots.find((item) => item.slotId === slot) ?? null;
  const waitingEntries = queueSnapshot?.entriesBySlot[String(slot)] ?? [];
  const activeEntry = queueSnapshot?.currentUserParticipation?.entries.find((item) => item.slotId === slot && item.status === 'active') ?? null;
  const premiumState = slot === 1 ? queueSnapshot?.premium ?? null : null;
  const premiumQueue = premiumState?.queue ?? [];
  const premiumSession = premiumState?.activeSession ?? null;

  useEffect(() => {
    if (slot !== 1) {
      setPremiumSettingsDraft(null);
      return;
    }

    setPremiumSettingsDraft(premiumState?.settings ?? null);
  }, [slot, premiumState]);

  return (
    <div className="minimal-panel flex flex-col gap-2 p-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <p className="text-[10px] uppercase tracking-[0.2em] text-slate-400">Slot {slot}</p>
          <p className="text-sm font-semibold text-white">{draft.channel || 'Aguardando canal'}</p>
        </div>
        <StatusBadge label={statusLabel} tone={statusTone} />
      </div>

      {showChannelControls ? (
        <>
          <label className="space-y-1">
            <span className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">Canal da Kick</span>
            <input
              type="text"
              value={draft.channel}
              onChange={(event) => setDraft((current) => ({ ...current, channel: event.target.value }))}
              className="w-full rounded-xl border border-white/10 bg-black/20 px-3 py-2 text-sm text-white outline-none transition-colors duration-150 placeholder:text-slate-500 focus:border-[#70ff00]/35"
              placeholder="kick.com/canal"
            />
          </label>

          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              {saveState === 'saving'
                ? 'Salvando...'
                : saveState === 'saved'
                  ? 'Alterações salvas'
                  : saveState === 'error'
                    ? 'Erro ao salvar'
                    : 'Edite e clique em Salvar'}
            </span>

            <div className="grid grid-cols-2 gap-1.5 lg:flex">
              <button
                type="button"
                onClick={() => void handleTestPlayer()}
                disabled={!live?.channel}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] font-semibold text-slate-300 transition-colors duration-150 hover:border-[#70ff00]/35 hover:text-[#c9ff93] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Testar
              </button>
              <button
                type="button"
                onClick={() => void handleRemove()}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] font-semibold text-slate-300 transition-colors duration-150 hover:border-[#70ff00]/35 hover:text-[#c9ff93]"
              >
                Limpar
              </button>
              <button
                type="button"
                onClick={() => void save(draft)}
                disabled={saveState === 'saving'}
                className="rounded-md border border-[#70ff00]/35 bg-[#70ff00]/14 px-2 py-1 text-[11px] font-semibold text-[#ccff9e] transition-colors duration-150 hover:border-[#70ff00]/50 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {saveState === 'saving' ? 'Salvando...' : 'Salvar'}
              </button>
            </div>
          </div>
        </>
      ) : null}

      {showRotationControls ? (
        <details className="rounded-xl border border-white/10 bg-black/20 p-2.5" open={view === 'queue'}>
          <summary className="cursor-pointer select-none text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
            Fila do slot
          </summary>

          <div className="mt-2 space-y-2">
            <div className="rounded-md border border-white/10 bg-black/20 p-2 text-[11px] text-slate-300">
              <p>Status: <span className="font-semibold text-white">{slotQueue?.status ?? 'waiting'}</span></p>
              <p>Canal atual: <span className="font-semibold text-white">{slotQueue?.currentChannelSlug ?? '--'}</span></p>
              <p>Usuário atual: <span className="font-semibold text-white">{slotQueue?.currentUsername ?? '--'}</span></p>
              <p>Tempo restante: <span className="font-semibold text-white">{formatRemaining(slotQueue?.remainingSeconds ?? null)}</span></p>
              <p>Pessoas aguardando: <span className="font-semibold text-white">{slotQueue?.queueLength ?? 0}</span></p>
            </div>

            <div className="flex flex-wrap gap-1.5">
              <input
                type="number"
                min={0}
                value={remainingMinutes}
                onChange={(event) => setRemainingMinutes(event.target.value)}
                className="w-28 rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                placeholder="Minutos"
              />
              <button
                type="button"
                onClick={() =>
                  void runQueueMutation(async (api) => {
                    const minutes = Math.max(0, Number.parseInt(remainingMinutes, 10) || 0);
                    const candidate = api.adminSetRemaining;
                    if (typeof candidate !== 'function') throw new Error('API adminSetRemaining indisponível.');
                    await (candidate as (input: { slotId: number; remainingSeconds: number }) => Promise<SlotQueueSnapshot>)({
                      slotId: slot,
                      remainingSeconds: minutes * 60
                    });
                  })
                }
                disabled={queueBusy}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] font-semibold text-slate-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Alterar tempo
              </button>
              <button
                type="button"
                onClick={() =>
                  void runQueueMutation(async (api) => {
                    const candidate = api.adminReconcile;
                    if (typeof candidate !== 'function') throw new Error('API adminReconcile indisponível.');
                    await (candidate as () => Promise<SlotQueueSnapshot>)();
                  })
                }
                disabled={queueBusy}
                className="rounded-md border border-[#70ff00]/35 bg-[#70ff00]/14 px-2 py-1 text-[11px] font-semibold text-[#ccff9e] disabled:cursor-not-allowed disabled:opacity-40"
              >
                Aplicar agora
              </button>
              <button
                type="button"
                onClick={() =>
                  void runQueueMutation(async (api) => {
                    const candidate = slotQueue?.isClosed ? api.adminOpen : api.adminClose;
                    if (typeof candidate !== 'function') throw new Error('API de abrir/fechar slot indisponível.');
                    await (candidate as (slotId: number) => Promise<SlotQueueSnapshot>)(slot);
                  })
                }
                disabled={queueBusy}
                className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] font-semibold text-slate-300 disabled:cursor-not-allowed disabled:opacity-40"
              >
                {slotQueue?.isClosed ? 'Abrir slot' : 'Fechar slot'}
              </button>
              <button
                type="button"
                onClick={() =>
                  void runQueueMutation(async (api) => {
                    const candidate = api.adminClear;
                    if (typeof candidate !== 'function') throw new Error('API adminClear indisponível.');
                    await (candidate as (slotId: number) => Promise<SlotQueueSnapshot>)(slot);
                  })
                }
                disabled={queueBusy}
                className="rounded-md border border-rose-400/25 bg-rose-400/10 px-2 py-1 text-[11px] font-semibold text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
              >
                Limpar fila
              </button>
            </div>

            <div className="space-y-1.5">
              {slot === 1 && premiumState ? (
                <div className="space-y-2 rounded-md border border-[#f1c760]/30 bg-[#f1c760]/10 p-2 text-[11px] text-slate-200">
                  <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#f9e2a1]">Configurações do Slot Premium</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Ativo</span>
                      <input
                        type="checkbox"
                        checked={premiumSettingsDraft?.enabled ?? false}
                        onChange={(event) =>
                          setPremiumSettingsDraft((current) =>
                            current ? { ...current, enabled: event.target.checked } : current
                          )
                        }
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Custo (pontos)</span>
                      <input
                        type="number"
                        min={0}
                        value={premiumSettingsDraft?.entryCostPoints ?? 5000}
                        onChange={(event) =>
                          setPremiumSettingsDraft((current) =>
                            current
                              ? { ...current, entryCostPoints: Math.max(0, Number.parseInt(event.target.value, 10) || 0) }
                              : current
                          )
                        }
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Duração (segundos)</span>
                      <input
                        type="number"
                        min={1}
                        value={premiumSettingsDraft?.durationSeconds ?? 28800}
                        onChange={(event) =>
                          setPremiumSettingsDraft((current) =>
                            current
                              ? { ...current, durationSeconds: Math.max(1, Number.parseInt(event.target.value, 10) || 1) }
                              : current
                          )
                        }
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Tolerância elegibilidade (s)</span>
                      <input
                        type="number"
                        min={0}
                        value={premiumSettingsDraft?.eligibilityGraceSeconds ?? 300}
                        onChange={(event) =>
                          setPremiumSettingsDraft((current) =>
                            current
                              ? { ...current, eligibilityGraceSeconds: Math.max(0, Number.parseInt(event.target.value, 10) || 0) }
                              : current
                          )
                        }
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Exigir app online</span>
                      <input
                        type="checkbox"
                        checked={premiumSettingsDraft?.requireAppOnline ?? true}
                        onChange={(event) =>
                          setPremiumSettingsDraft((current) =>
                            current ? { ...current, requireAppOnline: event.target.checked } : current
                          )
                        }
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Exigir live online na ativação</span>
                      <input
                        type="checkbox"
                        checked={premiumSettingsDraft?.requireLiveOnlineAtActivation ?? true}
                        onChange={(event) =>
                          setPremiumSettingsDraft((current) =>
                            current ? { ...current, requireLiveOnlineAtActivation: event.target.checked } : current
                          )
                        }
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      disabled={premiumBusy || !premiumSettingsDraft}
                      onClick={() =>
                        void runPremiumMutation(async (api) => {
                          const candidate = api.adminUpdatePremiumSettings;
                          if (typeof candidate !== 'function') throw new Error('API adminUpdatePremiumSettings indisponível.');
                          await (candidate as (patch: Partial<PremiumSlotSettings>) => Promise<PremiumSlotSettings>)(premiumSettingsDraft ?? {});
                        })
                      }
                      className="rounded-md border border-[#f1c760]/45 bg-[#f1c760]/14 px-2 py-1 text-[11px] font-semibold text-[#f9e2a1] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Salvar Premium
                    </button>
                    <button
                      type="button"
                      disabled={premiumBusy || !premiumSession}
                      onClick={() =>
                        void runPremiumMutation(async (api) => {
                          const candidate = api.adminPremiumEndSession;
                          if (typeof candidate !== 'function') throw new Error('API adminPremiumEndSession indisponível.');
                          await (candidate as (input: { reason: string; refundPoints: boolean }) => Promise<SlotQueueSnapshot>)({
                            reason: 'ended_by_admin',
                            refundPoints: false
                          });
                        })
                      }
                      className="rounded-md border border-rose-400/25 bg-rose-400/10 px-2 py-1 text-[11px] font-semibold text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Encerrar sessão premium
                    </button>
                  </div>

                  <div className="grid gap-2 md:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Adicionar usuário</span>
                      <input
                        type="text"
                        value={premiumAddUserId}
                        onChange={(event) => setPremiumAddUserId(event.target.value)}
                        placeholder="uuid do usuário"
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Idempotency key</span>
                      <input
                        type="text"
                        value={premiumAddIdempotencyKey}
                        onChange={(event) => setPremiumAddIdempotencyKey(event.target.value)}
                        placeholder="chave unica"
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={premiumBusy || !premiumAddUserId || !premiumAddIdempotencyKey}
                      onClick={() =>
                        void runPremiumMutation(async (api) => {
                          const candidate = api.adminPremiumAddUser;
                          if (typeof candidate !== 'function') throw new Error('API adminPremiumAddUser indisponível.');
                          await (candidate as (input: { userId: string; idempotencyKey: string }) => Promise<SlotQueueSnapshot>)({
                            userId: premiumAddUserId.trim(),
                            idempotencyKey: premiumAddIdempotencyKey.trim()
                          });
                        })
                      }
                      className="rounded-md border border-[#f1c760]/45 bg-[#f1c760]/14 px-2 py-1 text-[11px] font-semibold text-[#f9e2a1] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Adicionar na fila premium
                    </button>
                    <button
                      type="button"
                      disabled={premiumBusy || !premiumTargetEntryId}
                      onClick={() =>
                        void runPremiumMutation(async (api) => {
                          const candidate = api.adminPremiumReleaseReservation;
                          if (typeof candidate !== 'function') throw new Error('API adminPremiumReleaseReservation indisponível.');
                          await (candidate as (entryId: string) => Promise<SlotQueueSnapshot>)(premiumTargetEntryId.trim());
                        })
                      }
                      className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] font-semibold text-slate-300 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Liberar reserva
                    </button>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Sessão / Entrada alvo</span>
                      <input
                        type="text"
                        value={premiumTargetEntryId}
                        onChange={(event) => setPremiumTargetEntryId(event.target.value)}
                        placeholder="uuid da entrada"
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={premiumBusy || !premiumTargetEntryId}
                      onClick={() =>
                        void runPremiumMutation(async (api) => {
                          const candidate = api.adminPremiumStartSession;
                          if (typeof candidate !== 'function') throw new Error('API adminPremiumStartSession indisponível.');
                          await (candidate as (input: { entryId: string }) => Promise<SlotQueueSnapshot>)({
                            entryId: premiumTargetEntryId.trim()
                          });
                        })
                      }
                      className="rounded-md border border-white/10 bg-white/[0.03] px-2 py-1 text-[11px] font-semibold text-slate-300 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Iniciar sessão manual
                    </button>
                    <button
                      type="button"
                      disabled={premiumBusy || !premiumTargetSessionId}
                      onClick={() =>
                        void runPremiumMutation(async (api) => {
                          const candidate = api.adminPremiumRefund;
                          if (typeof candidate !== 'function') throw new Error('API adminPremiumRefund indisponível.');
                          await (candidate as (input: { sessionId: string; amountPoints: number; reason: string }) => Promise<SlotQueueSnapshot>)({
                            sessionId: premiumTargetSessionId.trim(),
                            amountPoints: Math.max(1, Number.parseInt(premiumRefundAmount, 10) || 0),
                            reason: 'manual_refund'
                          });
                        })
                      }
                      className="rounded-md border border-emerald-400/25 bg-emerald-400/10 px-2 py-1 text-[11px] font-semibold text-emerald-200 disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Reembolsar pontos
                    </button>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Sessão alvo</span>
                      <input
                        type="text"
                        value={premiumTargetSessionId}
                        onChange={(event) => setPremiumTargetSessionId(event.target.value)}
                        placeholder="uuid da sessão"
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Valor do reembolso</span>
                      <input
                        type="number"
                        min={1}
                        value={premiumRefundAmount}
                        onChange={(event) => setPremiumRefundAmount(event.target.value)}
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={premiumBusy || !premiumTargetSessionId}
                      onClick={() =>
                        void runPremiumMutation(async (api) => {
                          const candidate = api.adminPremiumAdjustRemaining;
                          if (typeof candidate !== 'function') throw new Error('API adminPremiumAdjustRemaining indisponível.');
                          await (candidate as (input: { sessionId: string; remainingSeconds: number }) => Promise<SlotQueueSnapshot>)({
                            sessionId: premiumTargetSessionId.trim(),
                            remainingSeconds: Math.max(0, Number.parseInt(premiumAdjustSeconds, 10) || 0)
                          });
                        })
                      }
                      className="rounded-md border border-[#70ff00]/35 bg-[#70ff00]/14 px-2 py-1 text-[11px] font-semibold text-[#ccff9e] disabled:cursor-not-allowed disabled:opacity-40"
                    >
                      Ajustar tempo restante
                    </button>
                    <label className="space-y-1">
                      <span className="text-[10px] uppercase tracking-[0.12em] text-slate-400">Tempo restante (s)</span>
                      <input
                        type="number"
                        min={0}
                        value={premiumAdjustSeconds}
                        onChange={(event) => setPremiumAdjustSeconds(event.target.value)}
                        className="w-full rounded-md border border-white/10 bg-black/20 px-2 py-1 text-xs text-white outline-none"
                      />
                    </label>
                  </div>

                  <div className="rounded-md border border-white/10 bg-black/20 p-2 text-[11px] text-slate-300">
                    <p>Fila premium: <span className="font-semibold text-white">{premiumState.queueLength}</span></p>
                    <p>Sessão ativa: <span className="font-semibold text-white">{premiumSession ? 'SIM' : 'NÃO'}</span></p>
                    <p>Tempo restante: <span className="font-semibold text-white">{formatRemaining(premiumSession?.remainingSeconds ?? null)}</span></p>
                  </div>

                  {premiumQueue.length > 0 ? (
                    <div className="space-y-1.5">
                      {premiumQueue.map((entry, index) => (
                        <div key={entry.id} className="rounded-md border border-white/10 bg-black/20 p-2 text-[11px] text-slate-300">
                          <div className="flex items-center justify-between gap-2">
                            <div>
                              <p className="font-semibold text-white">{entry.position}. {entry.username}</p>
                              <p>Status: {entry.status} · Reserva: {entry.reservedPoints} pts</p>
                            </div>
                            <div className="flex gap-1">
                              <button
                                type="button"
                                disabled={premiumBusy || index === 0}
                                onClick={() =>
                                  void runPremiumMutation(async (api) => {
                                    const candidate = api.adminPremiumReorder;
                                    if (typeof candidate !== 'function') throw new Error('API adminPremiumReorder indisponível.');
                                    await (candidate as (input: { entryId: string; toPosition: number }) => Promise<SlotQueueSnapshot>)({
                                      entryId: entry.id,
                                      toPosition: Math.max(1, entry.position - 1)
                                    });
                                  })
                                }
                                className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                subir
                              </button>
                              <button
                                type="button"
                                disabled={premiumBusy || index === premiumQueue.length - 1}
                                onClick={() =>
                                  void runPremiumMutation(async (api) => {
                                    const candidate = api.adminPremiumReorder;
                                    if (typeof candidate !== 'function') throw new Error('API adminPremiumReorder indisponível.');
                                    await (candidate as (input: { entryId: string; toPosition: number }) => Promise<SlotQueueSnapshot>)({
                                      entryId: entry.id,
                                      toPosition: entry.position + 1
                                    });
                                  })
                                }
                                className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                descer
                              </button>
                              <button
                                type="button"
                                disabled={premiumBusy}
                                onClick={() =>
                                  void runPremiumMutation(async (api) => {
                                    const candidate = api.adminPremiumRemove;
                                    if (typeof candidate !== 'function') throw new Error('API adminPremiumRemove indisponível.');
                                    await (candidate as (input: { entryId: string; releaseReservation: boolean }) => Promise<SlotQueueSnapshot>)({
                                      entryId: entry.id,
                                      releaseReservation: true
                                    });
                                  })
                                }
                                className="rounded-md border border-rose-400/25 bg-rose-400/10 px-1.5 py-0.5 text-[11px] text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
                              >
                                remover
                              </button>
                            </div>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-slate-500">Fila premium vazia.</p>
                  )}
                </div>
              ) : null}

              {activeEntry ? (
                <div className="rounded-md border border-[#70ff00]/25 bg-[#70ff00]/10 p-2 text-[11px] text-slate-200">
                  <p className="font-semibold text-white">Ocupante atual</p>
                  <p>{activeEntry.username}</p>
                </div>
              ) : null}

              {waitingEntries.length === 0 ? (
                <p className="text-[11px] text-slate-500">Fila vazia.</p>
              ) : (
                waitingEntries.map((entry, index) => (
                  <div key={entry.id} className="rounded-md border border-white/10 bg-black/20 p-2 text-[11px] text-slate-300">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-semibold text-white">{entry.position}. {entry.username}</p>
                        <p>Status: {entry.status} · Prioridade: {entry.priorityScore.toFixed(2)}</p>
                        <p>Estimativa: {formatRemaining(entry.estimatedWaitSeconds)}</p>
                      </div>

                      <div className="flex gap-1">
                        <button
                          type="button"
                          onClick={() =>
                            void runQueueMutation(async (api) => {
                              const candidate = api.adminMove;
                              if (typeof candidate !== 'function') throw new Error('API adminMove indisponível.');
                              await (candidate as (input: { slotId: number; entryId: string; toPosition: number }) => Promise<SlotQueueSnapshot>)({
                                slotId: slot,
                                entryId: entry.id,
                                toPosition: Math.max(1, entry.position - 1)
                              });
                            })
                          }
                          disabled={queueBusy || index === 0}
                          className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          subir
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void runQueueMutation(async (api) => {
                              const candidate = api.adminMove;
                              if (typeof candidate !== 'function') throw new Error('API adminMove indisponível.');
                              await (candidate as (input: { slotId: number; entryId: string; toPosition: number }) => Promise<SlotQueueSnapshot>)({
                                slotId: slot,
                                entryId: entry.id,
                                toPosition: entry.position + 1
                              });
                            })
                          }
                          disabled={queueBusy || index === waitingEntries.length - 1}
                          className="rounded-md border border-white/10 bg-white/[0.03] px-1.5 py-0.5 text-[11px] disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          descer
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void runQueueMutation(async (api) => {
                              const candidate = api.adminRemove;
                              if (typeof candidate !== 'function') throw new Error('API adminRemove indisponível.');
                              await (candidate as (slotId: number, entryId: string) => Promise<SlotQueueSnapshot>)(slot, entry.id);
                            })
                          }
                          disabled={queueBusy}
                          className="rounded-md border border-rose-400/25 bg-rose-400/10 px-1.5 py-0.5 text-[11px] text-rose-200 disabled:cursor-not-allowed disabled:opacity-40"
                        >
                          remover
                        </button>
                      </div>
                    </div>
                  </div>
                ))
              )}
            </div>

            {queueError ? <p className="text-[11px] text-rose-300">{queueError}</p> : null}
          </div>
        </details>
      ) : null}
    </div>
  );
}