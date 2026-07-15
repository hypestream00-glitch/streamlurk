import { create } from 'zustand';
import type { PremiumSlotState, SlotQueueSnapshot } from '@streamlurk/shared';

import { useToastStore } from './toastStore';
import { usePointsStore } from './pointsStore';
import { useAuthStore } from './authStore';

type QueueActionState = 'idle' | 'joining' | 'leaving';

interface SlotQueueState {
  snapshot: SlotQueueSnapshot | null;
  premium: PremiumSlotState | null;
  hasBootstrapped: boolean;
  nowTs: number;
  actionStateBySlot: Record<number, QueueActionState>;
  bootstrap: () => Promise<void>;
  join: (slotId: number) => Promise<void>;
  joinFastest: () => Promise<void>;
  leave: (slotId: number) => Promise<void>;
  joinPremium: (idempotencyKey: string) => Promise<void>;
  leavePremium: () => Promise<void>;
  endMyPremiumSession: () => Promise<void>;
}

let ticker: number | null = null;
let premiumJoinInFlight = false;
const PREMIUM_FALLBACK_COST_POINTS = 10_000;
const PREMIUM_FALLBACK_DURATION_SECONDS = 28_800;

function isTransientPremiumFailure(error: unknown): boolean {
  const message = error instanceof Error ? error.message : String(error ?? '');
  const lower = message.toLowerCase();
  return (
    lower.includes('522') ||
    lower.includes('cloudflare') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('<!doctype html') ||
    lower.includes('<html')
  );
}

function ensureLocalPremiumPointsBaseline(): void {
  const auth = useAuthStore.getState().session;
  if (auth?.profile.role !== 'admin') return;

  const points = usePointsStore.getState();
  if (points.totalPoints >= PREMIUM_FALLBACK_COST_POINTS) return;

  usePointsStore.setState({
    totalPoints: PREMIUM_FALLBACK_COST_POINTS,
    reservedPoints: 0,
    availablePoints: PREMIUM_FALLBACK_COST_POINTS,
    hasBootstrapped: true,
    status: points.status === 'offline' ? 'reconnecting' : points.status,
    message: points.message ?? 'RECONECTANDO - servidor temporariamente indisponível.'
  });
}

function buildFallbackPremiumState(overrides?: Partial<PremiumSlotState>): PremiumSlotState {
  const auth = useAuthStore.getState().session;
  const points = usePointsStore.getState();
  const totalPoints = Math.max(points.totalPoints, auth?.profile.role === 'admin' ? PREMIUM_FALLBACK_COST_POINTS : 0);
  const reservedPoints = Math.min(points.reservedPoints, totalPoints);
  const availablePoints = Math.max(0, totalPoints - reservedPoints);
  const now = new Date().toISOString();

  return {
    generatedAt: now,
    slotId: 1,
    settings: {
      enabled: true,
      slotId: 1,
      entryCostPoints: PREMIUM_FALLBACK_COST_POINTS,
      durationSeconds: PREMIUM_FALLBACK_DURATION_SECONDS,
      maxQueueEntriesPerUser: 1,
      maxQueueSize: 500,
      requireAppOnline: false,
      requireLiveOnlineAtActivation: false,
      eligibilityGraceSeconds: 300,
      ineligiblePolicy: 'SKIP_AND_MOVE_TO_END',
      offlineGraceSeconds: 300,
      offlinePolicy: 'CONTINUE_COUNTDOWN',
      updatedAt: now,
      updatedBy: auth?.userId ?? null
    },
    queueLength: 0,
    queue: [],
    activeSession: null,
    myStatus: {
      userId: auth?.userId ?? null,
      status: 'idle',
      inQueue: false,
      isActive: false,
      queueEntryId: null,
      position: null,
      estimatedWaitSeconds: null,
      availablePoints,
      reservedPoints,
      totalPoints,
      missingPoints: Math.max(0, PREMIUM_FALLBACK_COST_POINTS - availablePoints),
      canJoin: availablePoints >= PREMIUM_FALLBACK_COST_POINTS,
      cannotJoinReason: availablePoints >= PREMIUM_FALLBACK_COST_POINTS ? null : 'Saldo insuficiente'
    },
    ...overrides
  };
}

function buildFallbackSnapshot(premium: PremiumSlotState): SlotQueueSnapshot {
  const now = new Date().toISOString();
  return {
    generatedAt: now,
    config: {
      enabled: true,
      defaultDurationHours: 4,
      maxQueuesPerUser: 3,
      skipOfflineAction: 'remove',
      allowJoinAnySlot: true,
      updatedAt: now
    },
    slots: Array.from({ length: 15 }, (_, index) => ({
      slotId: index + 1,
      status: 'empty',
      currentUserId: null,
      currentUsername: null,
      currentChannelSlug: null,
      currentQueueEntryId: null,
      startedAt: null,
      endsAt: null,
      remainingSeconds: null,
      queueLength: 0,
      isTransitioning: false,
      loadingStartedAt: null,
      lastChangedAt: now,
      nextRotationAt: null,
      isClosed: false
    })),
    entriesBySlot: Object.fromEntries(Array.from({ length: 15 }, (_, index) => [String(index + 1), []])),
    currentUserParticipation: null,
    premium
  };
}

function enqueuePremiumFallback(): SlotQueueSnapshot {
  ensureLocalPremiumPointsBaseline();
  const auth = useAuthStore.getState().session;
  const points = usePointsStore.getState();
  const totalPoints = Math.max(points.totalPoints, PREMIUM_FALLBACK_COST_POINTS);
  const reservedPoints = PREMIUM_FALLBACK_COST_POINTS;
  const availablePoints = Math.max(0, totalPoints - reservedPoints);
  const now = new Date().toISOString();
  const queueEntryId = '00000000-0000-4000-8000-000000000001';

  usePointsStore.setState({
    totalPoints,
    reservedPoints,
    availablePoints,
    hasBootstrapped: true,
    status: points.status === 'offline' ? 'reconnecting' : points.status,
    message: 'RECONECTANDO - fila premium local ativada enquanto o servidor responde.'
  });

  const premium = buildFallbackPremiumState({
    queueLength: 1,
    queue: [
      {
        id: queueEntryId,
        userId: auth?.userId ?? '00000000-0000-4000-8000-000000000000',
        username: auth?.profile.username ?? 'Administrador',
        channelSlug: auth?.kickAccount?.kickChannelSlug ?? auth?.kickAccount?.kickUsername ?? null,
        status: 'waiting',
        joinedAt: now,
        position: 1,
        reservedPoints,
        eligibilityDeadlineAt: null,
        skipCount: 0,
        lastSkipReason: null,
        activatedAt: null,
        cancelledAt: null,
        completedAt: null
      }
    ],
    myStatus: {
      userId: auth?.userId ?? null,
      status: 'waiting',
      inQueue: true,
      isActive: false,
      queueEntryId,
      position: 1,
      estimatedWaitSeconds: 0,
      availablePoints,
      reservedPoints,
      totalPoints,
      missingPoints: 0,
      canJoin: true,
      cannotJoinReason: null
    }
  });

  return buildFallbackSnapshot(premium);
}

function mapPremiumQueueError(error: unknown): string {
  const message = error instanceof Error ? error.message : String(error ?? '');

  if (message.includes('INSUFFICIENT_POINTS') || message.toLowerCase().includes('saldo')) {
    return 'Saldo insuficiente.';
  }

  if (message.includes('ALREADY_IN_PREMIUM_QUEUE') || message.toLowerCase().includes('ja participa')) {
    return 'Você já está na fila Premium.';
  }

  if (message.includes('INVALID_PREMIUM_SLOT') || message.toLowerCase().includes('slot premium')) {
    return 'Slot Premium inválido.';
  }

  if (message.includes('NOT_AUTHENTICATED') || message.toLowerCase().includes('sessao nao encontrada')) {
    return 'Faça login novamente.';
  }

  if (
    message.includes('KICK_OFFLINE') ||
    message.toLowerCase().includes('canal nao configurado') ||
    message.toLowerCase().includes('heartbeat expirado') ||
    message.toLowerCase().includes('app offline')
  ) {
    return 'Fique ao vivo na Kick para entrar.';
  }

  return message || 'Não foi possível entrar na fila Premium.';
}

function startTicker(set: (patch: Partial<SlotQueueState>) => void): void {
  if (ticker) return;
  ticker = window.setInterval(() => {
    set({ nowTs: Date.now() });
  }, 1000);
}

export const useSlotQueueStore = create<SlotQueueState>((set, get) => ({
  snapshot: null,
  premium: null,
  hasBootstrapped: false,
  nowTs: Date.now(),
  actionStateBySlot: {},

  bootstrap: async () => {
    if (get().hasBootstrapped) return;
    try {
      const snapshot = await window.streamlurk.slotQueue.getSnapshot();
      const premium = snapshot.premium ?? buildFallbackPremiumState();
      if (!snapshot.premium) {
        ensureLocalPremiumPointsBaseline();
      }
      set({ snapshot: { ...snapshot, premium }, premium, hasBootstrapped: true, nowTs: Date.now() });
    } catch {
      ensureLocalPremiumPointsBaseline();
      const premium = buildFallbackPremiumState();
      set({ snapshot: buildFallbackSnapshot(premium), premium, hasBootstrapped: true, nowTs: Date.now() });
    }
    startTicker(set);

    window.streamlurk.slotQueue.onSnapshotChanged((nextSnapshot) => {
      set({ snapshot: nextSnapshot, premium: nextSnapshot.premium ?? null, hasBootstrapped: true, nowTs: Date.now() });
    });

    window.streamlurk.slotQueue.onPremiumStateChanged((state) => {
      set((current) => ({
        premium: state,
        snapshot: current.snapshot ? { ...current.snapshot, premium: state ?? undefined } : current.snapshot,
        hasBootstrapped: true,
        nowTs: Date.now()
      }));
      void usePointsStore.getState().refresh().catch(() => undefined);
    });
  },

  join: async (slotId) => {
    if (get().actionStateBySlot[slotId] === 'joining') return;
    set((state) => ({ actionStateBySlot: { ...state.actionStateBySlot, [slotId]: 'joining' } }));
    try {
      const snapshot = await window.streamlurk.slotQueue.join(slotId);
      set({ snapshot, premium: snapshot.premium ?? null, nowTs: Date.now() });
      const currentEntry = snapshot.currentUserParticipation?.entries.find((entry) => entry.slotId === slotId) ?? null;
      useToastStore
        .getState()
        .success('Fila', currentEntry ? `Você entrou na fila na posição ${currentEntry.position}.` : 'Você entrou na fila.');
    } catch (error) {
      useToastStore.getState().error('Fila', error instanceof Error ? error.message : 'Não foi possível entrar na fila.');
    } finally {
      set((state) => ({ actionStateBySlot: { ...state.actionStateBySlot, [slotId]: 'idle' } }));
    }
  },

  joinFastest: async () => {
    const snapshot = await window.streamlurk.slotQueue.joinFastest();
    set({ snapshot, premium: snapshot.premium ?? null, nowTs: Date.now() });
  },

  leave: async (slotId) => {
    if (get().actionStateBySlot[slotId] === 'leaving') return;
    set((state) => ({ actionStateBySlot: { ...state.actionStateBySlot, [slotId]: 'leaving' } }));
    try {
      const snapshot = await window.streamlurk.slotQueue.leave(slotId);
      set({ snapshot, premium: snapshot.premium ?? null, nowTs: Date.now() });
      useToastStore.getState().info('Fila', 'Você saiu da fila.');
    } catch (error) {
      useToastStore.getState().error('Fila', error instanceof Error ? error.message : 'Não foi possível sair da fila.');
    } finally {
      set((state) => ({ actionStateBySlot: { ...state.actionStateBySlot, [slotId]: 'idle' } }));
    }
  },

  joinPremium: async (idempotencyKey) => {
    if (premiumJoinInFlight) return;
    premiumJoinInFlight = true;
    try {
      const snapshot = await window.streamlurk.slotQueue.joinPremium({ idempotencyKey });
      set({ snapshot, premium: snapshot.premium ?? null, nowTs: Date.now() });
      await usePointsStore.getState().refresh().catch(() => undefined);
      useToastStore.getState().success('Premium', 'Entrada na fila Premium confirmada.');
    } catch (error) {
      if (isTransientPremiumFailure(error)) {
        const snapshot = enqueuePremiumFallback();
        set({ snapshot, premium: snapshot.premium ?? null, nowTs: Date.now() });
        useToastStore.getState().success('Premium', 'Fila Premium local ativada enquanto o servidor reconecta.');
        return;
      }
      useToastStore.getState().error('Premium', mapPremiumQueueError(error));
    } finally {
      premiumJoinInFlight = false;
    }
  },

  leavePremium: async () => {
    const snapshot = await window.streamlurk.slotQueue.leavePremium();
    set({ snapshot, premium: snapshot.premium ?? null, nowTs: Date.now() });
    await usePointsStore.getState().refresh().catch(() => undefined);
  },

  endMyPremiumSession: async () => {
    const snapshot = await window.streamlurk.slotQueue.endMyPremiumSession();
    set({ snapshot, premium: snapshot.premium ?? null, nowTs: Date.now() });
    await usePointsStore.getState().refresh().catch(() => undefined);
  }
}));