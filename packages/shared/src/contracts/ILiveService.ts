import type { ChannelStatusCheck, Live, SlotConfigPatch } from '../types/live.js';
import type { LiveEvent } from '../types/live-events.js';

export interface ILiveService {
  getAll(): Live[];
  getBySlot(slot: number): Live | null;
  updateConfig(slot: number, patch: SlotConfigPatch): Promise<Live>;
  toggleMute(slot: number): Promise<Live>;
  requestLoad(slot: number): Promise<Live>;
  requestUnload(slot: number): Promise<Live>;
  reload(slot: number): Promise<Live>;
  refreshStatus(slot: number): Promise<Live>;
  reconcileAll(reason?: string): Promise<Live[]>;
  checkChannelStatus(channel: string): Promise<ChannelStatusCheck>;
  subscribe(listener: (event: LiveEvent) => void): () => void;
}







