import type { PresencePointsState } from '../types/points.js';

export interface IPointsService {
  getState(): Promise<PresencePointsState>;
  refresh(): Promise<PresencePointsState>;
  spendPoints(amount: number): Promise<PresencePointsState>;
  onStateChange(callback: (state: PresencePointsState) => void): () => void;
  destroy(): Promise<void>;
}