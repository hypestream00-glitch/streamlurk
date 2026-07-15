import { create } from 'zustand';
import type { Live, SlotConfigPatch } from '@streamlurk/shared';

import { usePreferencesStore } from './preferencesStore';
import { useToastStore } from './toastStore';


interface LivesState {
  lives: Record<number, Live>;
  isLoading: boolean;
  hasBootstrapped: boolean;
  lastSyncedAt: string | null;
  bootstrap: () => Promise<void>;
  refreshAll: () => Promise<void>;
  updateConfig: (slot: number, patch: SlotConfigPatch) => Promise<void>;
  toggleMute: (slot: number) => Promise<void>;
  setQuality: (slot: number) => Promise<void>;
  applyQualityToOpenSlots: () => Promise<void>;
  muteAll: () => Promise<void>;
  unmuteAll: () => Promise<void>;
  reloadOpenSlots: () => Promise<void>;
  openOnKick: (slot: number) => Promise<void>;
  requestLoad: (slot: number) => Promise<void>;
  requestUnload: (slot: number) => Promise<void>;
  reload: (slot: number) => Promise<void>;
  refreshStatus: (slot: number) => Promise<void>;
}

const LIVES_BOOT_TIMEOUT_MS = 10_000;

async function withTimeout<T>(promise: Promise<T>, timeoutMs: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error(`${label}_TIMEOUT`)), timeoutMs);
  });

  try {
    return await Promise.race([promise, timeoutPromise]);
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

function toRecord(lives: Live[]): Record<number, Live> {
  const record: Record<number, Live> = {};
  for (const live of lives) {
    record[live.slot] = live;
  }
  return record;
}

async function applyPreferencesToLoadedSlot(slot: number, getState: () => LivesState): Promise<void> {
  const live = getState().lives[slot];
  if (!live?.isLoaded) return;

  const preferences = usePreferencesStore.getState();
  await window.streamlurk.lives.setQuality(slot, preferences.defaultQuality);

  if (live.isMuted !== preferences.startMuted) {
    await getState().toggleMute(slot);
  }
}

async function applyPreferencesToAllLoadedSlots(getState: () => LivesState): Promise<void> {
  const openSlots = Object.values(getState().lives)
    .filter((live) => live.isLoaded)
    .map((live) => live.slot);

  await Promise.allSettled(openSlots.map((slot) => applyPreferencesToLoadedSlot(slot, getState)));
}

export const useLivesStore = create<LivesState>((set, get) => ({
  lives: {},
  isLoading: true,
  hasBootstrapped: false,
  lastSyncedAt: null,

  bootstrap: async () => {
    // Vários componentes (Header, LivesPage, AdminLivesPage) chamam bootstrap
    // ao montar — só a primeira chamada busca dados e assina o evento.
    if (get().hasBootstrapped) return;
    set({ hasBootstrapped: true });

    window.streamlurk.lives.onUpdated((live) => {
      set((state) => ({
        lives: { ...state.lives, [live.slot]: live },
        lastSyncedAt: live.lastUpdate ?? new Date().toISOString()
      }));
    });

    console.warn('[BOOT] Inicializando lives (background)');
    try {
      const lives = await withTimeout(window.streamlurk.lives.getAll(), LIVES_BOOT_TIMEOUT_MS, 'LIVES_BOOT');
      set({ lives: toRecord(lives), isLoading: false, lastSyncedAt: new Date().toISOString() });
    } catch (error) {
      console.error('[BOOT] Lives bootstrap timeout/error', error);
      set({ isLoading: false, lastSyncedAt: new Date().toISOString() });
    }

    void applyPreferencesToAllLoadedSlots(get);
  },

  refreshAll: async () => {
    await window.streamlurk.lives.reconcileAll('renderer-refresh-all');
    const lives = await window.streamlurk.lives.getAll();
    set({ lives: toRecord(lives), isLoading: false, lastSyncedAt: new Date().toISOString() });

    await applyPreferencesToAllLoadedSlots(get);
  },

  updateConfig: async (slot, patch) => {
    const live = await window.streamlurk.lives.updateConfig(slot, patch);
    set((state) => ({ lives: { ...state.lives, [slot]: live }, lastSyncedAt: live.lastUpdate }));
    await applyPreferencesToLoadedSlot(slot, get);

    useToastStore
      .getState()
      .success(`Slot ${slot} sincronizado`, patch.channel ? 'Canal salvo e propagado para a comunidade.' : 'Slot limpo e removido para todos.');
  },

  toggleMute: async (slot) => {
    const live = await window.streamlurk.lives.toggleMute(slot);
    set((state) => ({ lives: { ...state.lives, [slot]: live }, lastSyncedAt: live.lastUpdate }));
  },

  setQuality: async (slot) => {
    const quality = usePreferencesStore.getState().defaultQuality;
    await window.streamlurk.lives.setQuality(slot, quality);
    useToastStore.getState().info(`Qualidade aplicada`, `Slot ${slot} agora prioriza ${quality}.`);
  },

  applyQualityToOpenSlots: async () => {
    const quality = usePreferencesStore.getState().defaultQuality;
    const openSlots = Object.values(get().lives).filter((live) => live.isLoaded);
    await Promise.allSettled(openSlots.map((live) => window.streamlurk.lives.setQuality(live.slot, quality)));
    useToastStore.getState().success('Qualidade sincronizada', `Aplicada em ${openSlots.length} slots abertos.`);
  },

  muteAll: async () => {
    const openSlots = Object.values(get().lives).filter((live) => live.isLoaded && !live.isMuted);
    await Promise.allSettled(openSlots.map((live) => get().toggleMute(live.slot)));
    useToastStore.getState().info('Áudio global', 'Todos os slots abertos foram mutados.');
  },

  unmuteAll: async () => {
    const openSlots = Object.values(get().lives).filter((live) => live.isLoaded && live.isMuted);
    await Promise.allSettled(openSlots.map((live) => get().toggleMute(live.slot)));
    useToastStore.getState().success('Áudio global', 'Todos os slots abertos foram desmutados.');
  },

  reloadOpenSlots: async () => {
    const openSlots = Object.values(get().lives).filter((live) => live.isLoaded);
    await Promise.allSettled(openSlots.map((live) => get().reload(live.slot)));
    useToastStore.getState().info('Slots atualizados', `${openSlots.length} players recarregados.`);
  },

  openOnKick: async (slot) => {
    const live = get().lives[slot];
    if (!live?.channel) return;
    await window.streamlurk.system.openExternal(`https://kick.com/${live.channel}`);
  },

  requestLoad: async (slot) => {
    const live = await window.streamlurk.lives.requestLoad(slot);
    set((state) => ({ lives: { ...state.lives, [slot]: live }, lastSyncedAt: live.lastUpdate }));
    await applyPreferencesToLoadedSlot(slot, get);
  },

  requestUnload: async (slot) => {
    const live = await window.streamlurk.lives.requestUnload(slot);
    set((state) => ({ lives: { ...state.lives, [slot]: live }, lastSyncedAt: live.lastUpdate }));
  },

  reload: async (slot) => {
    const live = await window.streamlurk.lives.reload(slot);
    set((state) => ({ lives: { ...state.lives, [slot]: live }, lastSyncedAt: live.lastUpdate }));
    await applyPreferencesToLoadedSlot(slot, get);
  },

  refreshStatus: async (slot) => {
    const live = await window.streamlurk.lives.refreshStatus(slot);
    set((state) => ({ lives: { ...state.lives, [slot]: live }, lastSyncedAt: live.lastUpdate }));
  }
}));



