import { create } from 'zustand';
import type { LiveQuality } from '@streamlurk/shared';

export type AppTheme = 'neon-noir' | 'carbon' | 'midnight';
export type AppLanguage = 'pt-BR' | 'en-US';

interface PreferencesState {
  theme: AppTheme;
  language: AppLanguage;
  defaultQuality: LiveQuality;
  startMuted: boolean;
  autoRefresh: boolean;
  favoriteSlots: number[];
  setTheme: (theme: AppTheme) => void;
  setLanguage: (language: AppLanguage) => void;
  setDefaultQuality: (quality: LiveQuality) => void;
  setStartMuted: (enabled: boolean) => void;
  setAutoRefresh: (enabled: boolean) => void;
  toggleFavorite: (slot: number) => void;
  isFavorite: (slot: number) => boolean;
}

const STORAGE_KEY = 'streamlurk.preferences.v1';

const defaultState = {
  theme: 'neon-noir' as AppTheme,
  language: 'pt-BR' as AppLanguage,
  defaultQuality: '160p' as LiveQuality,
  startMuted: true,
  autoRefresh: true,
  favoriteSlots: [] as number[]
};

function readPersistedState(): typeof defaultState {
  if (typeof window === 'undefined') return defaultState;

  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return defaultState;
    const parsed = JSON.parse(raw) as Partial<typeof defaultState>;
    return {
      ...defaultState,
      ...parsed,
      favoriteSlots: Array.isArray(parsed.favoriteSlots)
        ? parsed.favoriteSlots.filter((slot): slot is number => typeof slot === 'number')
        : []
    };
  } catch {
    return defaultState;
  }
}

function persistState(state: Pick<PreferencesState, keyof typeof defaultState>): void {
  if (typeof window === 'undefined') return;
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
}

export const usePreferencesStore = create<PreferencesState>((set, get) => ({
  ...readPersistedState(),

  setTheme: (theme) => {
    set({ theme });
    persistState(get());
  },
  setLanguage: (language) => {
    set({ language });
    persistState(get());
  },
  setDefaultQuality: (defaultQuality) => {
    set({ defaultQuality });
    persistState(get());
  },
  setStartMuted: (startMuted) => {
    set({ startMuted });
    persistState(get());
  },
  setAutoRefresh: (autoRefresh) => {
    set({ autoRefresh });
    persistState(get());
  },
  toggleFavorite: (slot) => {
    const favoriteSlots = get().favoriteSlots.includes(slot)
      ? get().favoriteSlots.filter((item) => item !== slot)
      : [...get().favoriteSlots, slot].sort((left, right) => left - right);
    set({ favoriteSlots });
    persistState(get());
  },
  isFavorite: (slot) => get().favoriteSlots.includes(slot)
}));
