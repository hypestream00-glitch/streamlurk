import { create } from 'zustand';

export type WorkspaceMode = 'app' | 'admin';

interface WorkspaceState {
  mode: WorkspaceMode;
  setMode: (mode: WorkspaceMode) => void;
}

export const useWorkspaceStore = create<WorkspaceState>((set) => ({
  mode: 'app',
  setMode: (mode) => set({ mode })
}));



