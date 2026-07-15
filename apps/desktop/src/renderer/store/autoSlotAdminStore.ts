import { create } from 'zustand';
import type { AutoSlotClientStatus } from '@streamlurk/shared';

interface AutoSlotAdminState {
  clients: AutoSlotClientStatus[];
  hasBootstrapped: boolean;
  bootstrap: () => Promise<void>;
}

export const useAutoSlotAdminStore = create<AutoSlotAdminState>((set, get) => ({
  clients: [],
  hasBootstrapped: false,

  bootstrap: async () => {
    if (get().hasBootstrapped) return;
    set({ hasBootstrapped: true });

    try {
      const clients = await window.streamlurk.autoSlots.listClientStatus();
      set({ clients });
    } catch (error) {
      console.warn('[auto-slot-admin] failed to load client status', error);
    }

    window.streamlurk.autoSlots.onClientStatusChanged((status) => {
      set((state) => {
        const existing = state.clients.find((item) => item.userId === status.userId);
        if (!existing) {
          return { clients: [status, ...state.clients].slice(0, 300) };
        }

        const next = state.clients.map((item) => (item.userId === status.userId ? status : item));
        next.sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt));
        return { clients: next };
      });
    });
  }
}));
