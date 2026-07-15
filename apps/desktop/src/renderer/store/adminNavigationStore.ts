import { create } from 'zustand';

export type AdminView =
  | 'dashboard'
  | 'users'
  | 'lives'
  | 'campaigns'
  | 'announcements'
  | 'events'
  | 'settings'
  | 'logs'
  | 'licenses'
  | 'updates';

interface AdminNavigationState {
  currentView: AdminView;
  setView: (view: AdminView) => void;
}

export const useAdminNavigationStore = create<AdminNavigationState>((set) => ({
  currentView: 'lives',
  setView: (view) => set({ currentView: view })
}));



