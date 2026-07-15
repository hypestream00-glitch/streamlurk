import type { ILiveRepository, Live, SlotDefinition } from '@streamlurk/shared';

/**
 * Implementação em memória usada no modo demo (Supabase não configurado).
 * Nada aqui é persistido nem compartilhado entre instâncias do app.
 */
export class LiveRepository implements ILiveRepository {
  private readonly lives = new Map<number, Live>();

  constructor(slots: SlotDefinition[]) {
    this.seed(slots);
  }

  getAll(): Live[] {
    return Array.from(this.lives.values()).sort((a, b) => a.slot - b.slot);
  }

  getBySlot(slot: number): Live | null {
    return this.lives.get(slot) ?? null;
  }

  async update(slot: number, patch: Partial<Live>): Promise<Live> {
    const current = this.lives.get(slot);
    if (!current) {
      throw new Error(`Não existe live registrada para o slot ${slot}.`);
    }

    const updated: Live = {
      ...current,
      ...patch,
      slot: current.slot,
      lastUpdate: new Date().toISOString()
    };

    this.lives.set(slot, updated);
    return updated;
  }

  reset(): void {
    this.lives.clear();
  }

  // Implementação em memória não tem fonte externa de mudanças.
  onExternalChange(_listener: (live: Live) => void): () => void {
    return () => {};
  }

  private seed(slots: SlotDefinition[]): void {
    for (const slot of slots) {
      this.lives.set(slot.id, {
        id: `slot-${slot.id}`,
        slot: slot.id,
        platform: 'kick',
        channel: null,
        normalizedChannel: null,
        streamerName: null,
        avatarUrl: null,
        status: 'idle',
        isApiOnline: false,
        isActuallyPlaying: false,
        title: null,
        description: null,
        thumbnail: null,
        category: null,
        startedAt: null,
        viewerCount: 0,
        playbackUrl: null,
        playbackParent: null,
        playerStrategy: 'webcontents_view',
        retryCount: 0,
        lastCheckedAt: null,
        lastError: null,
        isPremium: slot.isPremium,
        isEnabled: true,
        defaultMuted: true,
        priority: 0,
        isMuted: true,
        isLoaded: false,
        loadedAt: null,
        lastUpdate: new Date().toISOString()
      });
    }
  }
}



