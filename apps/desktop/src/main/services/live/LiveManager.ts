import type { BrowserWindow } from 'electron';
import type {
  ILiveRepository,
  ILogService,
  Live,
  ChannelStatusCheck,
  LiveEvent,
  LiveQuality,
  SlotConfigPatch,
  SlotRotation,
  SlotRotationCreateInput,
  SlotRotationUpdateInput,
  SlotRotationStatus,
  ViewBounds
} from '@streamlurk/shared';

import { SlotManager } from '../../slots/SlotManager';
import { getSupabaseAdminClient } from '../supabase/supabaseClient';
import { SupabaseLiveRepository } from '../supabase/SupabaseLiveRepository';

import { LiveRepository } from './LiveRepository';
import { LiveService } from './LiveService';
import { SlotRotationService } from './SlotRotationService';
import { WebViewManager } from './WebViewManager';


/**
 * Único ponto que conhece os detalhes de composição do subsistema de Lives —
 * o resto do app (IPC, renderer) só enxerga os métodos públicos desta classe.
 *
 * Escolhe o repository real (Supabase) ou o em memória (modo demo) com base
 * em `isDemoMode`, que vem do mesmo ServiceContainer que decide isso para
 * Auth/License — mantém a decisão de modo demo num único lugar.
 */
export class LiveManager {
  private readonly slotManager = new SlotManager();
  private readonly webViewManager = new WebViewManager();
  private readonly repository: ILiveRepository;
  private readonly service: LiveService;
  private readonly slotRotationService: SlotRotationService | null;

  constructor(isDemoMode: boolean, logService?: ILogService) {
    this.repository = isDemoMode
      ? new LiveRepository(this.slotManager.getAllSlots())
      : new SupabaseLiveRepository(this.slotManager.getAllSlots());

    this.service = new LiveService(this.slotManager, this.repository, this.webViewManager, logService);
    this.slotRotationService = isDemoMode
      ? null
      : new SlotRotationService({
          client: getSupabaseAdminClient(),
          getLiveBySlot: (slot) => this.service.getBySlot(slot),
          applyChannel: async (slot, channel, wasLoaded) => {
            await this.service.updateConfig(slot, { channel });
            if (wasLoaded) {
              await this.service.requestLoad(slot);
            }
          },
          log: (message, payload) => {
            console.warn(`[LiveManager] ${message}`, payload ?? '');
          }
        });

    this.slotRotationService?.start();
  }

  getAll(): Live[] {
    return this.service.getAll();
  }

  getBySlot(slot: number): Live | null {
    return this.service.getBySlot(slot);
  }

  updateConfig(slot: number, patch: SlotConfigPatch): Promise<Live> {
    return this.service.updateConfig(slot, patch);
  }

  toggleMute(slot: number): Promise<Live> {
    return this.service.toggleMute(slot);
  }

  requestLoad(slot: number): Promise<Live> {
    return this.service.requestLoad(slot);
  }

  requestUnload(slot: number): Promise<Live> {
    return this.service.requestUnload(slot);
  }

  reload(slot: number): Promise<Live> {
    return this.service.reload(slot);
  }

  refreshStatus(slot: number): Promise<Live> {
    return this.service.refreshStatus(slot);
  }

  reconcileAll(reason?: string): Promise<Live[]> {
    return this.service.reconcileAll(reason);
  }

  checkChannelStatus(channel: string): Promise<ChannelStatusCheck> {
    return this.service.checkChannelStatus(channel);
  }

  setQuality(slot: number, quality: LiveQuality): Promise<void> {
    return this.webViewManager.setQuality(slot, quality);
  }

  /**
   * Posicionar a view não é uma regra de negócio — vai direto ao
   * WebViewManager, sem passar pelo LiveService nem emitir LiveEvent, porque
   * os bounds podem mudar dezenas de vezes por segundo durante scroll/resize
   * e não fazem parte do estado de domínio de uma live.
   */
  setBounds(slot: number, bounds: ViewBounds): void {
    this.webViewManager.setBounds(slot, bounds);
  }

  setZoom(slot: number, zoomLevel: number): void {
    this.webViewManager.setZoom(slot, zoomLevel);
  }

  setVolume(slot: number, volume: number): void {
    this.webViewManager.setVolume(slot, volume);
  }

  listRotations(slot: number): Promise<SlotRotation[]> {
    if (!this.slotRotationService) return Promise.resolve([]);
    return this.slotRotationService.listBySlot(slot);
  }

  addRotation(slot: number, input: SlotRotationCreateInput): Promise<SlotRotation[]> {
    if (!this.slotRotationService) return Promise.resolve([]);
    return this.slotRotationService.add(slot, input);
  }

  removeRotation(slot: number, rotationId: string): Promise<SlotRotation[]> {
    if (!this.slotRotationService) return Promise.resolve([]);
    return this.slotRotationService.remove(slot, rotationId);
  }

  updateRotation(slot: number, rotationId: string, input: SlotRotationUpdateInput): Promise<SlotRotation[]> {
    if (!this.slotRotationService) return Promise.resolve([]);
    return this.slotRotationService.update(slot, rotationId, input);
  }

  moveRotation(slot: number, rotationId: string, toPosition: number): Promise<SlotRotation[]> {
    if (!this.slotRotationService) return Promise.resolve([]);
    return this.slotRotationService.move(slot, rotationId, toPosition);
  }

  advanceRotation(slot: number): Promise<SlotRotationStatus> {
    if (!this.slotRotationService) {
      return Promise.resolve({
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt: null
      });
    }

    return this.slotRotationService.advance(slot);
  }

  setRotationActive(slot: number, isActive: boolean): Promise<SlotRotationStatus> {
    if (!this.slotRotationService) {
      return Promise.resolve({
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt: null
      });
    }

    return this.slotRotationService.setActive(slot, isActive);
  }

  enableRotation(slot: number): Promise<SlotRotationStatus> {
    if (!this.slotRotationService) {
      return Promise.resolve({
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt: null
      });
    }

    return this.slotRotationService.enable(slot);
  }

  disableRotation(slot: number): Promise<SlotRotationStatus> {
    if (!this.slotRotationService) {
      return Promise.resolve({
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt: null
      });
    }

    return this.slotRotationService.disable(slot);
  }

  getRotationStatus(slot: number): Promise<SlotRotationStatus> {
    if (!this.slotRotationService) {
      return Promise.resolve({
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt: null
      });
    }

    return this.slotRotationService.getStatus(slot);
  }

  onUpdate(listener: (live: Live) => void): () => void {
    return this.service.subscribe((event: LiveEvent) => {
      if (event.type === 'live:updated') {
        listener(event.live);
      }
    });
  }

  attachToWindow(window: BrowserWindow): void {
    this.webViewManager.attachToWindow(window);
  }

  destroy(): void {
    this.slotRotationService?.stop();
    this.service.destroy();
    this.webViewManager.destroyAll();
  }
}




