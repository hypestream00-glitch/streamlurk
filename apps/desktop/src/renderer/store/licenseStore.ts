import { create } from 'zustand';

export type Plan = 'free' | 'premium';

interface LicenseState {
  plan: Plan;
  hasBootstrapped: boolean;
  bootstrap: () => Promise<void>;
}

export const useLicenseStore = create<LicenseState>((set, get) => ({
  plan: 'free',
  hasBootstrapped: false,

  bootstrap: async () => {
    if (get().hasBootstrapped) return;
    set({ hasBootstrapped: true });

    const license = await window.streamlurk.license.getMine();
    set({ plan: license?.status === 'active' ? 'premium' : 'free' });
  }
}));



