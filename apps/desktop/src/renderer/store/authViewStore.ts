import { create } from 'zustand';

export type AuthView = 'login' | 'register' | 'forgot-password';

interface AuthViewState {
  view: AuthView;
  setView: (view: AuthView) => void;
}

export const useAuthViewStore = create<AuthViewState>((set) => ({
  view: 'login',
  setView: (view) => set({ view })
}));



