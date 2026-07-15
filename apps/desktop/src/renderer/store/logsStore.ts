import { create } from 'zustand';
import type { AppLog } from '@streamlurk/shared';

interface LogsState {
  logs: AppLog[];
  isLoading: boolean;
  errorMessage: string | null;
  bootstrap: () => Promise<void>;
}

export const useLogsStore = create<LogsState>((set) => ({
  logs: [],
  isLoading: true,
  errorMessage: null,

  bootstrap: async () => {
    set({ isLoading: true, errorMessage: null });
    try {
      const logs = await window.streamlurk.logs.list();
      set({ logs, isLoading: false });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Não foi possível carregar os logs.';
      set({ errorMessage: message, isLoading: false });
    }
  }
}));
