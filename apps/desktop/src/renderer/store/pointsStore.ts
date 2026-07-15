import { create } from 'zustand';
import type { PresencePointsState } from '@streamlurk/shared';

import { useToastStore } from './toastStore';

interface PointsState extends PresencePointsState {
  hasBootstrapped: boolean;
  bootstrap: () => Promise<void>;
  refresh: () => Promise<void>;
  spendPoints: (amount: number) => Promise<boolean>;
}

function isHtmlLike(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const text = value.trim().toLowerCase();
  return text.startsWith('<!doctype html') || text.startsWith('<html') || text.includes('<title>supabase.co');
}

function sanitizePointsState(state: PresencePointsState): PresencePointsState {
  if (isHtmlLike(state.message)) {
    return {
      ...state,
      status: 'reconnecting',
      message: 'Servidor temporariamente indisponível. Reconectando...'
    };
  }

  return state;
}

const defaultState: PresencePointsState = {
  userId: null,
  appVersion: null,
  totalPoints: 0,
  reservedPoints: 0,
  availablePoints: 0,
  pointsToday: 0,
  eligibleSeconds: 0,
  currentSessionSeconds: 0,
  pointsPerHour: 84,
  heartbeatIntervalSeconds: 20,
  disconnectTimeoutSeconds: 60,
  gracePeriodSeconds: 60,
  maxCreditableHeartbeatGapSeconds: 45,
  status: 'offline',
  isAccumulating: false,
  systemEnabled: true,
  sessionValid: false,
  userBlocked: false,
  activeDeviceId: null,
  activeSessionId: null,
  connectedAt: null,
  disconnectedAt: null,
  lastHeartbeatAt: null,
  message: 'OFFLINE - abra o aplicativo para ganhar pontos',
  checkedAt: null
};

export const usePointsStore = create<PointsState>((set, get) => ({
  ...defaultState,
  hasBootstrapped: false,

  bootstrap: async () => {
    if (get().hasBootstrapped) return;

    const state = sanitizePointsState(await window.streamlurk.points.refresh());
    set({ ...state, hasBootstrapped: true });

    window.streamlurk.points.onStateChanged((nextState) => {
      set({ ...sanitizePointsState(nextState), hasBootstrapped: true });
    });
  },

  refresh: async () => {
    const state = sanitizePointsState(await window.streamlurk.points.refresh());
    set({ ...state, hasBootstrapped: true });
  },

  spendPoints: async (amount) => {
    try {
      const nextState = sanitizePointsState(await window.streamlurk.points.spend(amount));
      set({ ...nextState, hasBootstrapped: true });
      return true;
    } catch (error) {
      useToastStore
        .getState()
        .error('Falha ao gastar pontos', error instanceof Error ? error.message : String(error));
      return false;
    }
  }
}));

export function selectPointsAveragePerHour(state: PointsState): number {
  return state.pointsPerHour;
}

export function selectTotalHoursWithBonus(state: PointsState): number {
  return Math.round((state.eligibleSeconds / 3600) * 10) / 10;
}
