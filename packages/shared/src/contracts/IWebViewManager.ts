import type { LiveQuality } from '../types/live.js';
import type { ViewBounds } from '../types/view-bounds.js';

export interface WebViewState {
  bounds: ViewBounds;
  zoomLevel: number;
  volume: number;
  isMuted: boolean;
}

export interface PlayerHealthProbeResult {
  state: 'ok' | 'offline' | 'blocked' | 'empty' | 'unknown';
  detail: string;
}

export interface IWebViewManager {
  load(slot: number, url: string): Promise<void>;
  unload(slot: number): void;
  reload(slot: number): Promise<void>;
  detectOffline(slot: number, options?: { attempts?: number; intervalMs?: number }): Promise<boolean>;
  inspectPlayerHealth(slot: number): Promise<PlayerHealthProbeResult>;
  setMuted(slot: number, muted: boolean): void;
  setQuality(slot: number, quality: LiveQuality): Promise<void>;
  setBounds(slot: number, bounds: ViewBounds): void;
  setZoom(slot: number, zoomLevel: number): void;
  setVolume(slot: number, volume: number): void;
  getState(slot: number): WebViewState | null;
  isLoaded(slot: number): boolean;
  destroyAll(): void;
}







