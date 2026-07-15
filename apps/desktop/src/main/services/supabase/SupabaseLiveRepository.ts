
import type { ILiveRepository, Live, SlotDefinition } from '@streamlurk/shared';

import { normalizeKickChannel } from '../live/normalizeKickChannel';

import { getSupabaseAdminClient } from './supabaseClient';

interface SlotRow {
  id: number;
  channel: string | null;
  updated_at: string;
}

const PERSISTED_FIELDS = ['channel'] as const;

function isTransientSupabaseWriteFailure(message: string): boolean {
  const lower = message.trim().toLowerCase();
  return (
    lower.includes('522') ||
    lower.includes('cloudflare') ||
    lower.includes('timed out') ||
    lower.includes('timeout') ||
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('<!doctype html') ||
    lower.includes('<html')
  );
}

function rowToLive(row: SlotRow, previous?: Live): Live {
  const didChannelChange = !!previous && previous.channel !== row.channel;

  return {
    id: `slot-${row.id}`,
    slot: row.id,
    platform: 'kick',
    channel: row.channel,
    normalizedChannel: normalizeKickChannel(row.channel),
    streamerName: didChannelChange ? null : previous?.streamerName ?? null,
    avatarUrl: didChannelChange ? null : previous?.avatarUrl ?? null,
    isPremium: previous?.isPremium ?? false,
    isEnabled: previous?.isEnabled ?? true,
    defaultMuted: previous?.defaultMuted ?? true,
    priority: previous?.priority ?? 0,
    // Campos de runtime nunca vêm do banco — preserva o que já existia
    // localmente (ou usa um default seguro na primeira carga).
    status: didChannelChange ? (row.channel ? 'offline' : 'idle') : previous?.status ?? (row.channel ? 'offline' : 'idle'),
    isApiOnline: didChannelChange ? false : previous?.isApiOnline ?? false,
    isActuallyPlaying: didChannelChange ? false : previous?.isActuallyPlaying ?? false,
    title: didChannelChange ? null : previous?.title ?? null,
    description: didChannelChange ? null : previous?.description ?? null,
    thumbnail: didChannelChange ? null : previous?.thumbnail ?? null,
    category: didChannelChange ? null : previous?.category ?? null,
    startedAt: didChannelChange ? null : previous?.startedAt ?? null,
    viewerCount: didChannelChange ? 0 : previous?.viewerCount ?? 0,
    playbackUrl: didChannelChange ? null : previous?.playbackUrl ?? null,
    playbackParent: didChannelChange ? null : previous?.playbackParent ?? null,
    playerStrategy: previous?.playerStrategy ?? 'webcontents_view',
    retryCount: didChannelChange ? 0 : previous?.retryCount ?? 0,
    lastCheckedAt: didChannelChange ? null : previous?.lastCheckedAt ?? null,
    lastError: didChannelChange ? null : previous?.lastError ?? null,
    isMuted: previous?.isMuted ?? true,
    isLoaded: didChannelChange ? false : previous?.isLoaded ?? false,
    loadedAt: didChannelChange ? null : previous?.loadedAt ?? null,
    lastUpdate: row.updated_at
  };
}

/**
 * Implementação real do ILiveRepository sobre a tabela `public.slots` do
 * Supabase. Mantém uma cache local em memória (para getAll/getBySlot
 * responderem na hora, sem round-trip de rede a cada leitura) e:
 *  - carrega o estado persistido assim que é construída;
 *  - escreve no Supabase apenas os campos mínimos de slot (channel,
 *    updated_at) — nada de runtime é persistido;
 *  - assina Realtime na tabela para refletir mudanças feitas por qualquer
 *    outra sessão (outro admin, ou o mesmo admin em outra janela).
 */
export class SupabaseLiveRepository implements ILiveRepository {
  private readonly client = getSupabaseAdminClient();
  private readonly lives = new Map<number, Live>();
  private readonly listeners = new Set<(live: Live) => void>();

  constructor(slots: SlotDefinition[]) {
    // Preenche a cache com defaults imediatamente, para que getAll()/
    // getBySlot() nunca fiquem vazios enquanto a carga inicial não chega.
    for (const slot of slots) {
      this.lives.set(
        slot.id,
        rowToLive({
          id: slot.id,
          channel: null,
          updated_at: new Date().toISOString()
        })
      );
    }

    void this.loadInitial().then(() => this.subscribeToChanges());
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

    const merged: Live = {
      ...current,
      ...patch,
      slot: current.slot,
      lastUpdate: new Date().toISOString()
    };

    // Aplica local imediatamente — cobre também os campos de runtime, que
    // nunca são escritos no Supabase (status, viewerCount, isLoaded etc.).
    this.lives.set(slot, merged);

    const hasPersistedChange = PERSISTED_FIELDS.some((field) => field in patch);
    if (hasPersistedChange) {
      const updatePayload = {
        channel: merged.channel,
        updated_at: merged.lastUpdate
      };
      console.warn('[slots:update] sending payload', { id: slot, ...updatePayload });

      const { error } = await this.client
        .from('slots')
        .update(updatePayload)
        .eq('id', slot);

      console.warn('[slots:update] supabase response', {
        id: slot,
        ok: !error,
        error: error?.message ?? null
      });

      if (error) {
        if (isTransientSupabaseWriteFailure(error.message)) {
          console.warn('[slots:update] transient failure, keeping local slot state', {
            id: slot,
            channel: merged.channel,
            error: error.message
          });
          return merged;
        }

        // Reverte a cache local se a escrita falhar — a UI não pode achar
        // que algo foi salvo quando na verdade não foi.
        this.lives.set(slot, current);
        throw new Error(error.message);
      }
    }

    return merged;
  }

  reset(): void {
    this.lives.clear();
  }

  onExternalChange(listener: (live: Live) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private async loadInitial(): Promise<void> {
    const { data, error } = await this.client
      .from('slots')
      .select('id, channel, updated_at')
      .order('id', { ascending: true });
    console.warn('[slots:getAll] supabase response', {
      ok: !error,
      error: error?.message ?? null,
      count: data?.length ?? 0,
      data
    });
    if (error || !data) return;

    for (const row of data as SlotRow[]) {
      const live = rowToLive(row, this.lives.get(row.id));
      this.lives.set(row.id, live);
      this.notify(live);
    }
  }

  private subscribeToChanges(): void {
    this.client
      .channel('public:slots')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'slots' }, (payload) => {
        const row = payload.new as SlotRow | undefined;
        if (!row || typeof row.id !== 'number') return;

        const live = rowToLive(row, this.lives.get(row.id));
        this.lives.set(row.id, live);
        this.notify(live);
      })
      .subscribe();
  }

  private notify(live: Live): void {
    for (const listener of this.listeners) {
      listener(live);
    }
  }
}




