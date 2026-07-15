import { create } from 'zustand';

export type AppView =
  | 'dashboard'
  | 'lives'
  | 'community'
  | 'announcements'
  | 'events'
  | 'stats'
  | 'settings'
  | 'about';

interface NavigationState {
  currentView: AppView;
  setView: (view: AppView) => void;
}

export const useNavigationStore = create<NavigationState>((set) => ({
  currentView: 'lives',
  setView: (view) => set({ currentView: view })
}));



