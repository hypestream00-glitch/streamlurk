import { create } from 'zustand';
import type { UpdateState } from '@streamlurk/shared';

import { useToastStore } from './toastStore';

const LAST_SEEN_VERSION_KEY = 'streamlurk:last-seen-version';
const UPDATER_BOOT_TIMEOUT_MS = 5_000;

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

  if (next.status === 'CHECKING') {
    notifyOnce(`checking:${next.checkedAt ?? 'unknown'}`, () => {
      toastStore.info('Atualizações', 'Verificando atualizações...');
    });
  }

  if (next.status === 'UPDATE_AVAILABLE' && next.latestVersion) {
    notifyOnce(`available:${next.latestVersion}`, () => {
      toastStore.info('Nova versão disponível', `Versão ${next.latestVersion} encontrada.`);
    });
  }

  if (next.status === 'READY_ON_QUIT') {
    notifyOnce(`ready-on-quit:${next.latestVersion ?? 'unknown'}`, () => {
      toastStore.success('Atualização pronta', 'Feche e abra o StreamLurk para concluir.');
    });
  }

  if (next.status === 'ERROR' && next.message) {
    notifyOnce(`error:${next.lastError ?? next.message}`, () => {
      toastStore.error('Falha ao atualizar', next.message ?? 'Não foi possível atualizar agora.');
    });
  }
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

    set({ state, hasBootstrapped: true });

    const currentVersion = state?.currentVersion ?? null;
    const lastSeenVersion = localStorage.getItem(LAST_SEEN_VERSION_KEY);
    if (!lastSeenVersion && currentVersion) {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
    } else if (lastSeenVersion && currentVersion && lastSeenVersion !== currentVersion) {
      localStorage.setItem(LAST_SEEN_VERSION_KEY, currentVersion);
      useToastStore.getState().success('StreamLurk atualizado', `StreamLurk atualizado para a versão ${currentVersion}.`);
    }

    window.streamlurkUpdater.onUpdaterStateChanged((nextState) => {
      set({
        state: nextState,
        showPrompt:
          nextState.status === 'UPDATE_AVAILABLE' ||
          nextState.status === 'DOWNLOADING' ||
          nextState.status === 'READY_ON_QUIT' ||
          nextState.status === 'INSTALLING'
      });
      notifyState(nextState);
    });

    window.streamlurkUpdater.onUpdaterProgress((progress) => {
      set((current) => ({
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

    try {
      const checkedState = await withTimeout(window.streamlurk.updates.check(), UPDATER_BOOT_TIMEOUT_MS, 'UPDATER_CHECK');
      set({
        state: checkedState,
        showPrompt:
          checkedState.status === 'UPDATE_AVAILABLE' ||
          checkedState.status === 'DOWNLOADING' ||
          checkedState.status === 'READY_ON_QUIT' ||
          checkedState.status === 'INSTALLING'
      });
    } catch (error) {
      console.error('[BOOT] Updater check timeout/error', error);
    }
  },

  check: async () => {
    const state = await window.streamlurk.updates.check();
    set({
      state,
      showPrompt:
        state.status === 'UPDATE_AVAILABLE' ||
        state.status === 'DOWNLOADING' ||
        state.status === 'READY_ON_QUIT' ||
        state.status === 'INSTALLING'
    });
  },

  startUpdateNow: async () => {
    const state = await window.streamlurk.updates.download();
    set({
      state,
      showPrompt:
        state.status === 'UPDATE_AVAILABLE' ||
        state.status === 'DOWNLOADING' ||
        state.status === 'READY_ON_QUIT' ||
        state.status === 'INSTALLING'
    });
  },

  remindLater: () => {
    const current = get().state;
    if (current?.status === 'UPDATE_AVAILABLE') {
      set({ showPrompt: false });
    }
  },

  dismissPrompt: () => {
    set({ showPrompt: false });
  }
}));
