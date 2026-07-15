import { create } from 'zustand';
import type {
  AutoQueueSourceMode,
  AutoSlotClientStatus,
  AutoSlotGlobalConfig,
  ConnectedKickChannelsPayload,
  RotationExclusionReason,
  RotationSnapshot
} from '@streamlurk/shared';
import { parseAutomaticQueue } from '@streamlurk/shared';

import { useAuthStore } from './authStore';
import { useToastStore } from './toastStore';
import { useLivesStore } from './livesStore';

const STORAGE_KEY = 'streamlurk:auto-slot-manager:v3';
const REPORT_INTERVAL_MS = 20_000;
const CONNECTED_SYNC_INTERVAL_MS = 15_000;

export type SlotAssignmentType = 'automatic' | 'manual' | 'premium';

export type SlotDisplayStatus =
  | 'empty'
  | 'waiting_online_channel'
  | 'assigning'
  | 'loading'
  | 'playing'
  | 'offline_grace_period'
  | 'error';

export interface ChannelRotationState {
  id: string;
  slug: string;
  enabled: boolean;
  statusChecked: boolean;
  isOnline: boolean;
  playbackAvailable: boolean;
  assignedSlotId?: string;
  manuallyPinned: boolean;
  blocked: boolean;
  removed: boolean;
  lastCheckedAt?: number;
  statusExpiresAt?: number;
  exclusionReason: RotationExclusionReason | null;
  requestId: number;
}

interface AutoSlotSettings {
  queueSourceMode: AutoQueueSourceMode;
  fillEmptySlots: boolean;
  autoSwitch: boolean;
  skipOffline: boolean;
  requeueAtEnd: boolean;
  noRepeatBeforeHoursEnabled: boolean;
  noRepeatBeforeHours: number;
  durationHours: number;
  durationMinutes: number;
  globalQueue: string[];
  favorites: string[];
}

interface PersistedShape {
  settings: AutoSlotSettings;
  manualLockedSlots: Record<number, string>;
}

interface AutoSlotManagerState extends AutoSlotSettings {
  hasBootstrapped: boolean;
  manualLockedSlots: Record<number, string>;
  onlineClientsByUserId: Record<string, AutoSlotClientStatus>;
  remoteUpdatedAt: string | null;
  isReadonlyByRole: boolean;
  connectedKickChannelsTotal: number;
  isSyncingConnectedKickChannels: boolean;
  activeTab: 'queue' | 'favorites';
  channelRuntimeBySlug: Record<string, ChannelRotationState>;
  slotDisplayStatus: Record<number, SlotDisplayStatus>;
  lastReconciledAt: number | null;
  snapshot: RotationSnapshot | null;
  bootstrap: () => void;
  setActiveTab: (tab: 'queue' | 'favorites') => void;
  setQueueSourceMode: (mode: AutoQueueSourceMode) => Promise<void>;
  setFillEmptySlots: (value: boolean) => void;
  setAutoSwitch: (value: boolean) => void;
  setSkipOffline: (value: boolean) => void;
  setRequeueAtEnd: (value: boolean) => void;
  setNoRepeatBeforeHoursEnabled: (value: boolean) => void;
  setNoRepeatBeforeHours: (value: number) => void;
  setDurationHours: (value: number) => void;
  setDurationMinutes: (value: number) => void;
  setGlobalQueueFromText: (raw: string) => void;
  applyGlobalQueueFromText: (raw: string) => Promise<void>;
  syncConnectedKickChannels: () => Promise<void>;
  addFavorite: (rawChannel: string) => void;
  removeFavorite: (channel: string) => void;
  buildQueueFromFavorites: () => void;
  lockSlotManual: (slot: number, channel: string) => void;
  unlockSlotManual: (slot: number) => void;
  runNow: () => Promise<void>;
}

let reportTimer: ReturnType<typeof setInterval> | null = null;
let connectedSyncTimer: ReturnType<typeof setInterval> | null = null;
let remoteSubscriptionRegistered = false;
let lastPresenceErrorLogAt = 0;

function logPresenceTransientError(scope: string, error: unknown): void {
  const now = Date.now();
  if (now - lastPresenceErrorLogAt < 30_000) {
    return;
  }

  lastPresenceErrorLogAt = now;
  console.warn(`[Rotation] ${scope} transient failure`, error instanceof Error ? error.message : String(error));
}

export function normalizeChannelSlug(value: string): string {
  const withoutHost = value.trim().toLowerCase().replace(/^https?:\/\/(www\.)?kick\.com\//, '').replace(/^@/, '');
  const withoutQuery = withoutHost.split('?')[0] ?? '';
  const withoutHash = withoutQuery.split('#')[0] ?? '';
  return withoutHash.replace(/\/+$/, '');
}

function normalizeMaybe(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = normalizeChannelSlug(value);
  return normalized.length > 0 ? normalized : null;
}

function uniqueChannels(channels: string[]): string[] {
  const deduped: string[] = [];
  const seen = new Set<string>();

  for (const item of channels) {
    const normalized = normalizeMaybe(item);
    if (!normalized || seen.has(normalized)) continue;
    seen.add(normalized);
    deduped.push(normalized);
  }

  return deduped;
}

function parseChannels(raw: string): string[] {
  return uniqueChannels(parseAutomaticQueue(raw));
}

function toQueueText(queue: string[]): string {
  return queue.join('\n');
}

function clampInt(value: number, min: number, max: number): number {
  if (Number.isNaN(value)) return min;
  return Math.max(min, Math.min(max, Math.floor(value)));
}

function toRemoteConfig(state: AutoSlotManagerState): Partial<AutoSlotGlobalConfig> {
  return {
    enabled: true,
    queueSourceMode: state.queueSourceMode,
    fillEmptySlots: state.fillEmptySlots,
    autoSwitch: state.autoSwitch,
    skipOffline: state.skipOffline,
    requeueAtEnd: state.requeueAtEnd,
    noRepeatBeforeHoursEnabled: state.noRepeatBeforeHoursEnabled,
    noRepeatBeforeHours: state.noRepeatBeforeHours,
    durationHours: state.durationHours,
    durationMinutes: state.durationMinutes,
    globalQueue: state.globalQueue,
    favorites: state.favorites
  };
}

function saveSnapshot(state: AutoSlotManagerState): void {
  const payload: PersistedShape = {
    settings: {
      queueSourceMode: state.queueSourceMode,
      fillEmptySlots: state.fillEmptySlots,
      autoSwitch: state.autoSwitch,
      skipOffline: state.skipOffline,
      requeueAtEnd: state.requeueAtEnd,
      noRepeatBeforeHoursEnabled: state.noRepeatBeforeHoursEnabled,
      noRepeatBeforeHours: state.noRepeatBeforeHours,
      durationHours: state.durationHours,
      durationMinutes: state.durationMinutes,
      globalQueue: state.globalQueue,
      favorites: state.favorites
    },
    manualLockedSlots: state.manualLockedSlots
  };

  localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
}

function loadSnapshot(): PersistedShape | null {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (!raw) return null;

  try {
    const parsed = JSON.parse(raw) as PersistedShape;
    return {
      settings: {
        fillEmptySlots: parsed.settings?.fillEmptySlots ?? true,
        queueSourceMode:
          parsed.settings?.queueSourceMode === 'MANUAL' ? 'MANUAL' : 'CONNECTED_USERS',
        autoSwitch: parsed.settings?.autoSwitch ?? true,
        skipOffline: parsed.settings?.skipOffline ?? true,
        requeueAtEnd: parsed.settings?.requeueAtEnd ?? true,
        noRepeatBeforeHoursEnabled: parsed.settings?.noRepeatBeforeHoursEnabled ?? false,
        noRepeatBeforeHours: clampInt(parsed.settings?.noRepeatBeforeHours ?? 4, 1, 168),
        durationHours: clampInt(parsed.settings?.durationHours ?? 1, 0, 72),
        durationMinutes: clampInt(parsed.settings?.durationMinutes ?? 0, 0, 59),
        globalQueue: uniqueChannels(parsed.settings?.globalQueue ?? []),
        favorites: uniqueChannels(parsed.settings?.favorites ?? [])
      },
      manualLockedSlots: parsed.manualLockedSlots ?? {}
    };
  } catch {
    return null;
  }
}

function ownRotationChannelSlug(): string | null {
  const session = useAuthStore.getState().session;
  if (!session) return null;

  const candidate = session.kickAccount?.kickUsername ?? null;

  return normalizeMaybe(candidate);
}

async function publishRemoteConfig(): Promise<void> {
  const auth = useAuthStore.getState().session;
  if (!auth || auth.profile.role !== 'admin') return;

  const snapshot = useAutoSlotManagerStore.getState();
  await window.streamlurk.autoSlots.updateGlobalConfig(toRemoteConfig(snapshot));
}

function applyRemoteConfig(config: AutoSlotGlobalConfig): void {
  useAutoSlotManagerStore.setState({
    queueSourceMode: config.queueSourceMode,
    fillEmptySlots: config.fillEmptySlots,
    autoSwitch: config.autoSwitch,
    skipOffline: config.skipOffline,
    requeueAtEnd: config.requeueAtEnd,
    noRepeatBeforeHoursEnabled: config.noRepeatBeforeHoursEnabled,
    noRepeatBeforeHours: clampInt(config.noRepeatBeforeHours, 1, 168),
    durationHours: clampInt(config.durationHours, 0, 72),
    durationMinutes: clampInt(config.durationMinutes, 0, 59),
    globalQueue: uniqueChannels(config.globalQueue),
    favorites: uniqueChannels(config.favorites),
    remoteUpdatedAt: config.updatedAt
  });

  saveSnapshot(useAutoSlotManagerStore.getState());
}

function applyRotationSnapshot(snapshot: RotationSnapshot): void {
  const channelRuntimeBySlug: Record<string, ChannelRotationState> = {};
  const slotDisplayStatus: Record<number, SlotDisplayStatus> = {};

  for (const slot of snapshot.activeSlots) {
    const mappedStatus: SlotDisplayStatus =
      slot.playerStatus === 'waiting' || slot.playerStatus === 'searching'
        ? 'waiting_online_channel'
        : slot.playerStatus === 'reserved'
          ? 'assigning'
        : slot.playerStatus === 'loading'
          ? 'loading'
          : slot.playerStatus === 'playing' || slot.playerStatus === 'live'
            ? 'playing'
            : slot.playerStatus === 'offline_grace_period'
              ? 'offline_grace_period'
            : slot.playerStatus === 'error'
              ? 'error'
              : 'empty';

    slotDisplayStatus[slot.id] = mappedStatus;
  }

  for (const user of snapshot.users) {
    const slug = normalizeMaybe(user.channelSlug);
    if (!slug) continue;

    channelRuntimeBySlug[slug] = {
      id: user.userId,
      slug,
      enabled: true,
      statusChecked: user.statusChecked,
      isOnline: user.isOnline,
      playbackAvailable: user.playbackAvailable,
      ...(user.assignedSlotId ? { assignedSlotId: String(user.assignedSlotId) } : {}),
      manuallyPinned: false,
      blocked: user.blocked,
      removed: user.removed,
      ...(user.lastKickCheckAt ? { lastCheckedAt: Date.parse(user.lastKickCheckAt) } : {}),
      exclusionReason: user.exclusionReason,
      requestId: 0
    };
  }

  useAutoSlotManagerStore.setState({
    snapshot,
    slotDisplayStatus,
    channelRuntimeBySlug,
    lastReconciledAt: Date.now()
  });
}

function applyConnectedKickChannelsPayload(payload: ConnectedKickChannelsPayload): void {
  console.warn(`[AUTO_QUEUE] source=${payload.source}`);
  console.warn(`[AUTO_QUEUE] textarea_lines=${payload.total}`);

  useAutoSlotManagerStore.setState((current) => {
    if (current.queueSourceMode !== 'CONNECTED_USERS') {
      return {
        connectedKickChannelsTotal: payload.total
      };
    }

    return {
      globalQueue: uniqueChannels(payload.channels.map((item) => item.channelName)),
      connectedKickChannelsTotal: payload.total
    };
  });

  saveSnapshot(useAutoSlotManagerStore.getState());
}

async function applyLocalOnlineFallback(reason: string): Promise<boolean> {
  const state = useAutoSlotManagerStore.getState();
  const candidates = uniqueChannels([...state.globalQueue, ...state.favorites]);

  if (candidates.length === 0) {
    return false;
  }

  const onlineChannels: string[] = [];
  for (const candidate of candidates.slice(0, 30)) {
    try {
      const status = await window.streamlurk.lives.checkChannelStatus(candidate);
      if (status.isOnline && !status.isRemoved && (status.playbackAvailable || !status.isBlocked)) {
        onlineChannels.push(status.slug || candidate);
      }
    } catch (error) {
      console.warn('[Rotation] local fallback channel check failed', { candidate, reason, error });
    }

    if (onlineChannels.length >= 15) {
      break;
    }
  }

  if (onlineChannels.length === 0) {
    return false;
  }

  const generatedAt = new Date().toISOString();
  const nextSnapshot: RotationSnapshot = {
    generatedAt,
    connectedUsers: onlineChannels.length,
    eligibleOnlineUsers: onlineChannels.length,
    queuedUsers: onlineChannels.length,
    activeSlots: onlineChannels.map((channelSlug, index) => ({
      id: index + 1,
      assignmentType: index === 0 ? 'premium' : 'automatic',
      assignmentSource: index === 0 ? 'premium_manual' : 'automatic_rotation',
      channelSlug,
      userId: null,
      assignedAt: generatedAt,
      rotationExpiresAt: null,
      playerStatus: 'waiting',
      assignmentCycleId: 'local-fallback'
    })),
    queue: [],
    users: []
  };

  applyRotationSnapshot(nextSnapshot);
  useAutoSlotManagerStore.setState({ connectedKickChannelsTotal: onlineChannels.length });

  const livesStore = useLivesStore.getState();
  for (let index = 0; index < onlineChannels.length; index += 1) {
    const slot = index + 1;
    const channel = onlineChannels[index];
    if (!channel) {
      continue;
    }
    const current = livesStore.lives[slot];
    if (current?.channel === channel) {
      continue;
    }

    try {
      await livesStore.updateConfig(slot, { channel });
      await livesStore.refreshStatus(slot);
    } catch (error) {
      console.warn('[Rotation] local fallback slot apply failed', { slot, channel, reason, error });
    }
  }

  return true;
}

async function syncConnectedKickChannelsFromBackend(options: {
  forceSync: boolean;
  reconcile: boolean;
  toast: boolean;
}): Promise<ConnectedKickChannelsPayload> {
  useAutoSlotManagerStore.setState({ isSyncingConnectedKickChannels: true });

  try {
    const payload = options.forceSync
      ? await window.streamlurk.autoSlots.syncConnectedKickChannels()
      : await window.streamlurk.autoSlots.getConnectedKickChannels();

    applyConnectedKickChannelsPayload(payload);

    if (options.reconcile) {
      const snapshot = await window.streamlurk.autoSlots.runReconcile();
      applyRotationSnapshot(snapshot);
    }

    if (options.toast) {
      useToastStore.getState().success('Gerenciamento automático', `${payload.total} canais conectados sincronizados.`);
    }

    return payload;
  } finally {
    useAutoSlotManagerStore.setState({ isSyncingConnectedKickChannels: false });
  }
}

function startConnectedSyncLoop(): void {
  if (connectedSyncTimer) return;

  connectedSyncTimer = setInterval(() => {
    if (useAutoSlotManagerStore.getState().queueSourceMode !== 'CONNECTED_USERS') {
      return;
    }
    void syncConnectedKickChannelsFromBackend({ forceSync: false, reconcile: false, toast: false }).catch((error) => {
      logPresenceTransientError('connected-sync-loop', error);
    });
  }, CONNECTED_SYNC_INTERVAL_MS);
}

async function refreshOnlineClients(): Promise<void> {
  const clients = await window.streamlurk.autoSlots.listClientStatus();
  const nextClients: Record<string, AutoSlotClientStatus> = {};

  for (const client of clients) {
    nextClients[client.userId] = client;
  }

  useAutoSlotManagerStore.setState({
    onlineClientsByUserId: nextClients
  });
}

async function reportClientPresence(): Promise<void> {
  const session = useAuthStore.getState().session;
  if (!session) return;

  const slots: Record<string, string | null> = {};
  const ownChannel = ownRotationChannelSlug();

  for (let slot = 1; slot <= 15; slot += 1) {
    slots[String(slot)] = null;
  }

  const updaterState = await window.streamlurkUpdater.getUpdaterState().catch(() => null);

  await window.streamlurk.autoSlots.reportClientStatus({
    appVersion: updaterState?.currentVersion ?? 'unknown',
    totalSlots: 15,
    occupiedSlots: 0,
    slotChannels: slots,
    rotationChannelSlug: ownChannel,
    heartbeatAt: new Date().toISOString()
  });
}

function startPresenceLoop(): void {
  if (reportTimer) return;

  reportTimer = setInterval(() => {
    void reportClientPresence().catch((error) => {
      logPresenceTransientError('presence-loop', error);
    });
  }, REPORT_INTERVAL_MS);
}

const defaults: AutoSlotSettings = {
  queueSourceMode: 'CONNECTED_USERS',
  fillEmptySlots: true,
  autoSwitch: true,
  skipOffline: true,
  requeueAtEnd: true,
  noRepeatBeforeHoursEnabled: false,
  noRepeatBeforeHours: 4,
  durationHours: 1,
  durationMinutes: 0,
  globalQueue: [],
  favorites: []
};

export const useAutoSlotManagerStore = create<AutoSlotManagerState>((set, get) => ({
  ...defaults,
  hasBootstrapped: false,
  manualLockedSlots: {},
  onlineClientsByUserId: {},
  remoteUpdatedAt: null,
  isReadonlyByRole: false,
  connectedKickChannelsTotal: 0,
  isSyncingConnectedKickChannels: false,
  activeTab: 'queue',
  channelRuntimeBySlug: {},
  slotDisplayStatus: {},
  lastReconciledAt: null,
  snapshot: null,

  bootstrap: () => {
    if (get().hasBootstrapped) return;

    const snapshot = loadSnapshot();
    if (snapshot) {
      set({
        ...snapshot.settings,
        manualLockedSlots: snapshot.manualLockedSlots,
        hasBootstrapped: true
      });
    } else {
      set({ hasBootstrapped: true });
    }

    const session = useAuthStore.getState().session;
    const isAdmin = session?.profile.role === 'admin';
    set({ isReadonlyByRole: !isAdmin });

    void window.streamlurk.autoSlots
      .getGlobalConfig()
      .then((config) => {
        applyRemoteConfig(config);
        if (config.queueSourceMode === 'CONNECTED_USERS') {
          return syncConnectedKickChannelsFromBackend({ forceSync: false, reconcile: false, toast: false }).then(() => undefined);
        }
        return undefined;
      })
      .catch(async (error) => {
        console.warn('[Rotation] failed to load remote config', error);
        await applyLocalOnlineFallback('remote-config-failed');
      });

    void window.streamlurk.autoSlots
      .getRotationSnapshot()
      .then(async (rotationSnapshot) => {
        applyRotationSnapshot(rotationSnapshot);
        if (rotationSnapshot.eligibleOnlineUsers === 0) {
          await applyLocalOnlineFallback('empty-rotation-snapshot');
        }
      })
      .catch(async (error) => {
        console.warn('[Rotation] failed to load rotation snapshot', error);
        await applyLocalOnlineFallback('rotation-snapshot-failed');
      });

    void refreshOnlineClients().catch((error) => {
      console.warn('[Rotation] failed to load online client status', error);
    });

    if (!remoteSubscriptionRegistered) {
      remoteSubscriptionRegistered = true;

      window.streamlurk.autoSlots.onConfigChanged((config) => {
        applyRemoteConfig(config);
      });

      window.streamlurk.autoSlots.onConnectedKickChannelsUpdated((payload) => {
        applyConnectedKickChannelsPayload(payload);
      });

      window.streamlurk.autoSlots.onRegisteredKickChannelsUpdated((payload) => {
        applyConnectedKickChannelsPayload(payload);
      });

      window.streamlurk.autoSlots.onClientStatusChanged((status) => {
        set((current) => ({
          onlineClientsByUserId: {
            ...current.onlineClientsByUserId,
            [status.userId]: status
          }
        }));
      });

      window.streamlurk.autoSlots.onRotationSnapshotChanged((rotationSnapshot) => {
        applyRotationSnapshot(rotationSnapshot);
      });
    }

    startPresenceLoop();
    startConnectedSyncLoop();
    void reportClientPresence().catch((error) => {
      logPresenceTransientError('presence-bootstrap', error);
    });
  },

  setActiveTab: (tab) => set({ activeTab: tab }),

  setQueueSourceMode: async (mode) => {
    set({ queueSourceMode: mode });
    saveSnapshot(get());
    await publishRemoteConfig();

    if (mode === 'CONNECTED_USERS') {
      await syncConnectedKickChannelsFromBackend({ forceSync: true, reconcile: false, toast: false });
    }
  },

  setFillEmptySlots: (value) => {
    set({ fillEmptySlots: value });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  setAutoSwitch: (value) => {
    set({ autoSwitch: value });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  setSkipOffline: (value) => {
    set({ skipOffline: value });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  setRequeueAtEnd: (value) => {
    set({ requeueAtEnd: value });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  setNoRepeatBeforeHoursEnabled: (value) => {
    set({ noRepeatBeforeHoursEnabled: value });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  setNoRepeatBeforeHours: (value) => {
    set({ noRepeatBeforeHours: clampInt(value, 1, 168) });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  setDurationHours: (value) => {
    set({ durationHours: clampInt(value, 0, 72) });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  setDurationMinutes: (value) => {
    set({ durationMinutes: clampInt(value, 0, 59) });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  setGlobalQueueFromText: (raw) => {
    if (get().queueSourceMode !== 'MANUAL') {
      return;
    }

    const queue = parseChannels(raw);
    set({ globalQueue: queue });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  applyGlobalQueueFromText: async (raw) => {
    if (get().queueSourceMode !== 'MANUAL') {
      useToastStore.getState().info('Modo automático ativo', 'Altere para Manual para editar a fila manualmente.');
      return;
    }

    const queue = parseChannels(raw);
    console.warn(`[AUTO_QUEUE] raw=${JSON.stringify(raw)}`);
    console.warn(`[AUTO_QUEUE] parsedCount=${queue.length}`);
    console.warn(`[AUTO_QUEUE] channels=${queue.join(',') || '(empty)'}`);
    set({ globalQueue: queue });
    saveSnapshot(get());
    await publishRemoteConfig();
    const snapshot = await window.streamlurk.autoSlots.runReconcile();
    applyRotationSnapshot(snapshot);
    useToastStore.getState().success('Fila automática', `Fila automática aplicada: ${queue.length} canais.`);
  },

  syncConnectedKickChannels: async () => {
    await syncConnectedKickChannelsFromBackend({ forceSync: true, reconcile: false, toast: true });
  },

  addFavorite: (rawChannel) => {
    const channel = normalizeMaybe(rawChannel);
    if (!channel) return;

    const favorites = uniqueChannels([...get().favorites, channel]);
    set({ favorites });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  removeFavorite: (channel) => {
    const normalized = normalizeMaybe(channel);
    if (!normalized) return;

    set({ favorites: get().favorites.filter((item) => item !== normalized) });
    saveSnapshot(get());
    void publishRemoteConfig();
  },

  buildQueueFromFavorites: () => {
    const favorites = get().favorites;
    if (favorites.length === 0) {
      useToastStore.getState().info('Favoritos vazios', 'Adicione favoritos para montar a fila automaticamente.');
      return;
    }

    set({ globalQueue: uniqueChannels(favorites) });
    saveSnapshot(get());
    void publishRemoteConfig();
    useToastStore.getState().success('Fila global atualizada', `${favorites.length} canais aplicados na rotacao.`);
  },

  lockSlotManual: (slot, channel) => {
    if (!Number.isInteger(slot) || slot < 1 || slot > 15) return;

    const normalized = normalizeMaybe(channel);
    if (!normalized) return;

    set((state) => ({
      manualLockedSlots: {
        ...state.manualLockedSlots,
        [slot]: normalized
      }
    }));

    saveSnapshot(get());
  },

  unlockSlotManual: (slot) => {
    if (!Number.isInteger(slot) || slot < 1 || slot > 15) return;

    set((state) => {
      if (!state.manualLockedSlots[slot]) return state;
      const next = { ...state.manualLockedSlots };
      delete next[slot];
      return { manualLockedSlots: next };
    });

    saveSnapshot(get());
  },

  runNow: async () => {
    if (get().queueSourceMode === 'CONNECTED_USERS') {
      await syncConnectedKickChannelsFromBackend({ forceSync: true, reconcile: false, toast: false });
    }

    try {
      const snapshot = await window.streamlurk.autoSlots.runReconcile();
      applyRotationSnapshot(snapshot);
      if (snapshot.eligibleOnlineUsers === 0) {
        await applyLocalOnlineFallback('manual-run-empty');
      }
    } catch (error) {
      console.warn('[Rotation] reconcile failed, using local fallback', error);
      await applyLocalOnlineFallback('manual-run-failed');
    }
  }
}));

export function autoSlotQueueToText(queue: string[]): string {
  return toQueueText(queue);
}
