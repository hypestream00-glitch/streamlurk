import { create } from 'zustand';
import type { AdminUserPatch, AdminUsersPresenceResponse, AdminUsersPresenceSummary, AdminUsersPresenceUser } from '@streamlurk/shared';

interface AdminUsersState {
  users: AdminUsersPresenceUser[];
  summary: AdminUsersPresenceSummary | null;
  isLoading: boolean;
  hasBootstrapped: boolean;
  errorMessage: string | null;
  bootstrap: () => Promise<void>;
  refresh: () => Promise<void>;
  updateUser: (userId: string, patch: AdminUserPatch) => Promise<void>;
}

function toFriendlyAdminUsersError(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const cleaned = raw
    .replace(/Error invoking remote method '[^']+':\s*/i, '')
    .replace(/^Error:\s*/i, '')
    .trim();

  const lower = cleaned.toLowerCase();
  if (
    lower.includes('schema cache') ||
    lower.includes('could not query the database') ||
    lower.includes('retrying') ||
    lower.includes('timeout') ||
    lower.includes('network') ||
    lower.includes('fetch')
  ) {
    return 'Servicos temporariamente indisponiveis. Atualize em alguns segundos.';
  }

  return cleaned || 'Nao foi possivel carregar os usuarios.';
}

export const useAdminUsersStore = create<AdminUsersState>((set, get) => ({
  users: [],
  summary: null,
  isLoading: true,
  hasBootstrapped: false,
  errorMessage: null,

  bootstrap: async () => {
    if (get().hasBootstrapped) return;
    set({ hasBootstrapped: true });
    await get().refresh();

    window.streamlurk.admin.onUsersPresenceChanged(() => {
      void get().refresh();
    });
  },

  refresh: async () => {
    const shouldShowLoading = get().users.length === 0 && get().summary === null;
    if (shouldShowLoading) {
      set({ isLoading: true });
    }

    set({ errorMessage: null });
    try {
      const response: AdminUsersPresenceResponse = await window.streamlurk.admin.getUsersPresence();
      set({ users: response.users, summary: response.summary, isLoading: false });
    } catch (error) {
      const message = toFriendlyAdminUsersError(error);
      set({ errorMessage: message, isLoading: false });
    }
  },

  updateUser: async (userId, patch) => {
    try {
      const updatedUser = await window.streamlurk.admin.updateUser(userId, patch);
      set((state) => ({
        users: state.users.map((user) =>
          user.userId === userId
            ? {
                ...user,
                name: updatedUser.displayName ?? updatedUser.username,
                email: updatedUser.email,
                accountStatus: updatedUser.status
              }
            : user
        )
      }));
      await get().refresh();
    } catch (error) {
      const message = toFriendlyAdminUsersError(error);
      set({ errorMessage: message });
      throw error;
    }
  }
}));
