import { create } from 'zustand';
import type { UpdateState } from '@streamlurk/shared';

import { useToastStore } from './toastStore';

const LAST_SEEN_VERSION_KEY = 'streamlurk:last-seen-version';
const UPDATE_SNOOZE_KEY = 'streamlurk:update-snooze';
const UPDATER_BOOT_TIMEOUT_MS = 5_000;
const UPDATE_REMIND_LATER_MS = 6 * 60 * 60 * 1000;

interface UpdateSnoozeState {
  version: string;
  until: number;
}

interface UpdateStore {
  state: UpdateState | null;
  hasBootstrapped: boolean;
  showPrompt: boolean;
  bootstrap: () => Promise<void>;
  check: () => Promise<void>;
  startUpdateNow: () => Promise<void>;
  remindLater: () => void;
  dismissPrompt: () => void;
}

const notifiedKeys = new Set<string>();

function notifyOnce(key: string, callback: () => void): void {
  if (notifiedKeys.has(key)) {
    return;
  }

  notifiedKeys.add(key);
  callback();
}

function notifyState(next: UpdateState): void {
  const toastStore = useToastStore.getState();

  if (next.status === 'ERROR' && next.message) {
    notifyOnce(`error:${next.lastError ?? next.message}`, () => {
      toastStore.error('Falha ao atualizar', next.message ?? 'Não foi possível atualizar agora.');
    });
  }
}

function readSnoozeState(): UpdateSnoozeState | null {
  try {
    const raw = localStorage.getItem(UPDATE_SNOOZE_KEY);
    if (!raw) {
      return null;
    }

    const parsed = JSON.parse(raw) as Partial<UpdateSnoozeState>;
    if (!parsed.version || typeof parsed.until !== 'number') {
      return null;
    }

    return {
      version: parsed.version,
      until: parsed.until
    };
  } catch {
    return null;
  }
}

function shouldShowPromptForVersion(version: string | null): boolean {
  if (!version) {
    return false;
  }

  const snooze = readSnoozeState();
  if (!snooze) {
    return true;
  }

  if (snooze.version !== version) {
    return true;
  }

  return Date.now() > snooze.until;
}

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

export const useUpdateStore = create<UpdateStore>((set, get) => ({
  state: null,
  hasBootstrapped: false,
  showPrompt: false,

  bootstrap: async () => {
    if (get().hasBootstrapped) return;

    console.warn('[BOOT] Inicializando updater (background)');

    let state: UpdateState | null = null;
    try {
      state = await withTimeout(window.streamlurkUpdater.getUpdaterState(), UPDATER_BOOT_TIMEOUT_MS, 'UPDATER_BOOT');
    } catch (error) {
      console.error('[BOOT] Updater bootstrap timeout/error', error);
    }

    const shouldShowPrompt =
      state?.status === 'UPDATE_AVAILABLE' && shouldShowPromptForVersion(state.latestVersion);

    set({ state, hasBootstrapped: true, showPrompt: shouldShowPrompt });

    const currentVersion = state?.currentVersion ?? null;
    const lastSeenVersion = localStorage.getItem(LAST_SEEN_VERSION_KEY);
    if (!lastSeenVersion && currentVersion) {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
    } else if (lastSeenVersion && currentVersion && lastSeenVersion !== currentVersion) {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
      useToastStore.getState().success('StreamLurk atualizado', `StreamLurk atualizado para a versão ${currentVersion}.`);
    }

    window.streamlurkUpdater.onUpdaterStateChanged((nextState) => {
      const promptVisible =
        nextState.status === 'DOWNLOADING' ||
        nextState.status === 'INSTALLING' ||
        (nextState.status === 'UPDATE_AVAILABLE' && shouldShowPromptForVersion(nextState.latestVersion));

      set({ state: nextState, showPrompt: promptVisible });
      notifyState(nextState);
    });

    window.streamlurkUpdater.onUpdaterProgress((progress) => {
      set((current) => ({
        showPrompt: true,
        state: current.state
          ? {
              ...current.state,
              status: 'DOWNLOADING',
              progress,
              message: `Baixando atualização: ${Math.round(progress.percent)}%`
            }
          : current.state
      }));
    });

    const onlineListener = (): void => {
      void window.streamlurk.updates.check().then((nextState) => set({ state: nextState }));
    };
    window.addEventListener('online', onlineListener);
  },

  check: async () => {
    const state = await window.streamlurk.updates.check();
    const showPrompt = state.status === 'UPDATE_AVAILABLE' && shouldShowPromptForVersion(state.latestVersion);
    set({ state, showPrompt });
  },

  startUpdateNow: async () => {
    const state = await window.streamlurk.updates.download();
    set({ state, showPrompt: true });
  },

  remindLater: () => {
    const latestVersion = get().state?.latestVersion;
    if (!latestVersion) {
      set({ showPrompt: false });
      return;
    }

    const snoozeState: UpdateSnoozeState = {
      version: latestVersion,
      until: Date.now() + UPDATE_REMIND_LATER_MS
    };

    localStorage.setItem(UPDATE_SNOOZE_KEY, JSON.stringify(snoozeState));
    set({ showPrompt: false });

    useToastStore.getState().info('Atualização adiada', 'Vamos lembrar você novamente mais tarde.');
  },

  dismissPrompt: () => {
    set({ showPrompt: false });
  }
}));
