import { TOTAL_SLOTS } from '@streamlurk/shared';
import type {
  ISlotRotationService,
  Live,
  SlotRotation,
  SlotRotationCreateInput,
  SlotRotationUpdateInput,
  SlotRotationStatus
} from '@streamlurk/shared';
import type { SupabaseClient } from '@supabase/supabase-js';

import { normalizeKickChannel } from './normalizeKickChannel';

const KICK_CHANNEL_API_BASE_URL = 'https://kick.com/api/v2/channels';
const KICK_API_TIMEOUT_MS = 7000;

interface SlotRotationRow {
  id: string;
  slot_id: number;
  channel: string;
  duration_minutes: number;
  position: number;
  is_active: boolean;
  starts_at: string | null;
  created_at: string;
  updated_at: string;
}

interface SlotRotationServiceOptions {
  client: SupabaseClient;
  getLiveBySlot: (slot: number) => Live | null;
  applyChannel: (slot: number, channel: string, wasLoaded: boolean) => Promise<void>;
  log?: (message: string, payload?: unknown) => void;
}

export class SlotRotationService implements ISlotRotationService {
  private readonly inflightSlots = new Set<number>();
  private timer: NodeJS.Timeout | null = null;

  constructor(private readonly options: SlotRotationServiceOptions) {}

  start(): void {
    if (this.timer) return;

    this.timer = setInterval(() => {
      void this.tick();
    }, 15_000);

    void this.tick();
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
  }

  async listBySlot(slot: number): Promise<SlotRotation[]> {
    this.assertValidSlot(slot);

    const { data, error } = await this.options.client
      .from('slot_rotations')
      .select('*')
      .eq('slot_id', slot)
      .order('position', { ascending: true });

    if (error) {
      throw new Error(error.message);
    }

    return (data ?? []).map((row) => this.toRotation(row as SlotRotationRow));
  }

  async add(slot: number, input: SlotRotationCreateInput): Promise<SlotRotation[]> {
    this.assertValidSlot(slot);

    const channel = normalizeKickChannel(input.channel);
    if (!channel) {
      throw new Error('Canal inválido para rotação.');
    }

    const durationMinutes = Math.max(1, Math.floor(input.durationMinutes));

    const queue = await this.listBySlot(slot);
    const nextPosition = queue.length + 1;
    const queueIsActive = queue.length > 0 && queue.every((item) => item.isActive) && Boolean(queue[0]?.startsAt);
    const startsAt = queueIsActive ? (queue[0]?.startsAt ?? null) : null;

    const { error } = await this.options.client.from('slot_rotations').insert({
      slot_id: slot,
      channel,
      duration_minutes: durationMinutes,
      position: nextPosition,
      is_active: queueIsActive,
      starts_at: startsAt
    });

    if (error) {
      throw new Error(error.message);
    }

    return this.listBySlot(slot);
  }

  async remove(slot: number, rotationId: string): Promise<SlotRotation[]> {
    this.assertValidSlot(slot);

    const { error } = await this.options.client
      .from('slot_rotations')
      .delete()
      .eq('slot_id', slot)
      .eq('id', rotationId);

    if (error) {
      throw new Error(error.message);
    }

    await this.resequence(slot);
    return this.listBySlot(slot);
  }

  async update(slot: number, rotationId: string, input: SlotRotationUpdateInput): Promise<SlotRotation[]> {
    this.assertValidSlot(slot);

    const queue = await this.listBySlot(slot);
    const item = queue.find((entry) => entry.id === rotationId);
    if (!item) {
      throw new Error('Item de rotação não encontrado.');
    }

    if (typeof input.toPosition === 'number') {
      await this.move(slot, rotationId, input.toPosition);
      queue.splice(0, queue.length, ...(await this.listBySlot(slot)));
    }

    const hasFieldUpdate = typeof input.channel === 'string' || typeof input.durationMinutes === 'number';
    if (hasFieldUpdate) {
      const channel = typeof input.channel === 'string' ? normalizeKickChannel(input.channel) : item.channel;
      if (!channel) {
        throw new Error('Canal inválido para rotação.');
      }

      const durationMinutes =
        typeof input.durationMinutes === 'number' ? Math.max(1, Math.floor(input.durationMinutes)) : item.durationMinutes;

      const { error } = await this.options.client
        .from('slot_rotations')
        .update({
          channel,
          duration_minutes: durationMinutes,
          updated_at: new Date().toISOString()
        })
        .eq('slot_id', slot)
        .eq('id', rotationId);

      if (error) {
        throw new Error(error.message);
      }
    }

    return this.listBySlot(slot);
  }

  async move(slot: number, rotationId: string, toPosition: number): Promise<SlotRotation[]> {
    this.assertValidSlot(slot);

    const queue = await this.listBySlot(slot);
    const fromIndex = queue.findIndex((item) => item.id === rotationId);
    if (fromIndex < 0) {
      throw new Error('Item de rotação não encontrado.');
    }

    const clampedTo = Math.max(1, Math.min(toPosition, queue.length));
    const [moved] = queue.splice(fromIndex, 1);
    if (!moved) {
      throw new Error('Item de rotação não encontrado.');
    }
    queue.splice(clampedTo - 1, 0, moved);

    await this.persistOrder(slot, queue);
    return this.listBySlot(slot);
  }

  async advance(slot: number): Promise<SlotRotationStatus> {
    this.assertValidSlot(slot);

    const queue = await this.listBySlot(slot);
    const status = this.computeStatus(slot, queue, new Date());
    if (!status.isActive || !status.startsAt || status.remainingSeconds === null) {
      throw new Error('Ative a rotação antes de avançar para o próximo canal.');
    }

    const startDate = new Date(status.startsAt);
    const nextStart = new Date(startDate.getTime() - status.remainingSeconds * 1000).toISOString();

    const { error } = await this.options.client
      .from('slot_rotations')
      .update({ starts_at: nextStart, updated_at: new Date().toISOString() })
      .eq('slot_id', slot)
      .eq('is_active', true);

    if (error) {
      throw new Error(error.message);
    }

    await this.syncCurrentChannel(slot);
    return this.getStatus(slot);
  }

  async setActive(slot: number, isActive: boolean): Promise<SlotRotationStatus> {
    this.assertValidSlot(slot);

    const queue = await this.listBySlot(slot);
    if (isActive && queue.length === 0) {
      throw new Error('Adicione ao menos um canal para ativar a rotação.');
    }

    const startsAt = isActive ? new Date().toISOString() : null;

    const { error } = await this.options.client
      .from('slot_rotations')
      .update({ is_active: isActive, starts_at: startsAt, updated_at: new Date().toISOString() })
      .eq('slot_id', slot);

    if (error) {
      throw new Error(error.message);
    }

    return this.getStatus(slot);
  }

  async enable(slot: number): Promise<SlotRotationStatus> {
    return this.setActive(slot, true);
  }

  async disable(slot: number): Promise<SlotRotationStatus> {
    return this.setActive(slot, false);
  }

  async getStatus(slot: number): Promise<SlotRotationStatus> {
    this.assertValidSlot(slot);
    const queue = await this.listBySlot(slot);
    return this.computeStatus(slot, queue, new Date());
  }

  private async tick(): Promise<void> {
    for (let slot = 1; slot <= TOTAL_SLOTS; slot += 1) {
      if (this.inflightSlots.has(slot)) continue;

      try {
        this.inflightSlots.add(slot);
        await this.syncCurrentChannel(slot);
      } catch (error) {
        this.log('rotation:error', {
          slot,
          error: error instanceof Error ? error.message : String(error)
        });
      } finally {
        this.inflightSlots.delete(slot);
      }
    }
  }

  private async syncCurrentChannel(slot: number): Promise<void> {
    const queue = await this.listBySlot(slot);
    let status = this.computeStatus(slot, queue, new Date());

    if (!status.isActive || !status.currentChannel) return;

    const currentLive = this.options.getLiveBySlot(slot);

    // Rotacao deve atuar apenas quando a live daquele slot estiver aberta.
    if (!currentLive?.isLoaded) {
      return;
    }

    let selectedChannel: string | null = null;
    for (let attempt = 0; attempt < queue.length; attempt += 1) {
      const candidate = status.currentChannel;
      if (!candidate) break;

      const isAvailable = await this.isChannelAvailable(candidate);
      if (isAvailable) {
        selectedChannel = candidate;
        break;
      }

      this.log('rotation:skip-offline', { slot, channel: candidate, attempt: attempt + 1 });
      await this.shiftToNextChannel(slot, status);
      status = this.computeStatus(slot, queue, new Date());
      if (!status.isActive || !status.currentChannel || status.remainingSeconds === null || !status.startsAt) {
        break;
      }
    }

    if (!selectedChannel) {
      this.log('rotation:no-online-channel', { slot });
      return;
    }

    if (currentLive.channel === selectedChannel) return;

    const wasLoaded = currentLive?.isLoaded ?? false;

    this.log('rotation:switch', {
      slot,
      from: currentLive?.channel ?? null,
      to: selectedChannel,
      wasLoaded
    });

    await this.options.applyChannel(slot, selectedChannel, wasLoaded);
  }

  private async shiftToNextChannel(slot: number, status: SlotRotationStatus): Promise<void> {
    if (!status.startsAt || status.remainingSeconds === null) {
      return;
    }

    const startDate = new Date(status.startsAt);
    const nextStart = new Date(startDate.getTime() - status.remainingSeconds * 1000).toISOString();

    const { error } = await this.options.client
      .from('slot_rotations')
      .update({ starts_at: nextStart, updated_at: new Date().toISOString() })
      .eq('slot_id', slot)
      .eq('is_active', true);

    if (error) {
      throw new Error(error.message);
    }
  }

  private async isChannelAvailable(channel: string): Promise<boolean> {
    const apiStatus = await this.fetchKickApiStatus(channel);
    // Se a API estiver indisponivel, evitamos falso negativo para nao travar
    // a rotacao inteira por erro de rede momentaneo.
    if (apiStatus === 'unknown') return true;
    return apiStatus === 'live';
  }

  private async fetchKickApiStatus(channel: string): Promise<'live' | 'offline' | 'unknown'> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), KICK_API_TIMEOUT_MS);

    try {
      const response = await fetch(`${KICK_CHANNEL_API_BASE_URL}/${encodeURIComponent(channel)}`, {
        method: 'GET',
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          'user-agent': 'StreamLurk/desktop'
        }
      });

      if (!response.ok) {
        return 'unknown';
      }

      const payload = (await response.json()) as {
        livestream?: { is_live?: boolean } | null;
      };

      const livestream = payload?.livestream ?? null;
      if (!livestream) {
        return 'offline';
      }

      if (livestream.is_live === false) {
        return 'offline';
      }

      return 'live';
    } catch {
      return 'unknown';
    } finally {
      clearTimeout(timeout);
    }
  }

  private computeStatus(slot: number, queue: SlotRotation[], now: Date): SlotRotationStatus {
    if (queue.length === 0) {
      return {
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt: null
      };
    }

    const allActive = queue.every((item) => item.isActive);
    const startsAt = queue[0]?.startsAt ?? null;

    if (!allActive || !startsAt) {
      return {
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt
      };
    }

    const startDate = new Date(startsAt);
    if (Number.isNaN(startDate.getTime())) {
      return {
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt: null
      };
    }

    const cycleSeconds = queue.reduce((sum, item) => sum + item.durationMinutes * 60, 0);
    if (cycleSeconds <= 0) {
      return {
        slot,
        isActive: false,
        currentChannel: null,
        nextChannel: null,
        remainingSeconds: null,
        rotatesAt: null,
        startsAt
      };
    }

    const elapsedSeconds = Math.max(0, Math.floor((now.getTime() - startDate.getTime()) / 1000));
    const offsetInCycle = elapsedSeconds % cycleSeconds;

    let cursor = 0;
    for (let index = 0; index < queue.length; index += 1) {
      const item = queue[index];
      if (!item) continue;
      const itemSeconds = item.durationMinutes * 60;
      const end = cursor + itemSeconds;

      if (offsetInCycle < end) {
        const remainingSeconds = end - offsetInCycle;
        const rotatesAt = new Date(now.getTime() + remainingSeconds * 1000).toISOString();
        const next = queue[(index + 1) % queue.length] ?? null;

        return {
          slot,
          isActive: true,
          currentChannel: item.channel,
          nextChannel: next?.channel ?? null,
          remainingSeconds,
          rotatesAt,
          startsAt
        };
      }

      cursor = end;
    }

    return {
      slot,
      isActive: true,
      currentChannel: queue[0]?.channel ?? null,
      nextChannel: queue[1]?.channel ?? queue[0]?.channel ?? null,
      remainingSeconds: queue[0] ? queue[0].durationMinutes * 60 : null,
      rotatesAt: queue[0] ? new Date(now.getTime() + queue[0].durationMinutes * 60 * 1000).toISOString() : null,
      startsAt
    };
  }

  private async resequence(slot: number): Promise<void> {
    const queue = await this.listBySlot(slot);
    await this.persistOrder(slot, queue);
  }

  private async persistOrder(slot: number, queue: SlotRotation[]): Promise<void> {
    // Evita colisao do unique(slot_id, position) durante reorder.
    for (const [index, item] of queue.entries()) {
      const temporaryPosition = index + 1_000;

      const { error } = await this.options.client
        .from('slot_rotations')
        .update({ position: temporaryPosition, updated_at: new Date().toISOString() })
        .eq('slot_id', slot)
        .eq('id', item.id);

      if (error) {
        throw new Error(error.message);
      }
    }

    for (const [index, item] of queue.entries()) {
      const position = index + 1;

      const { error } = await this.options.client
        .from('slot_rotations')
        .update({ position, updated_at: new Date().toISOString() })
        .eq('slot_id', slot)
        .eq('id', item.id);

      if (error) {
        throw new Error(error.message);
      }
    }
  }

  private toRotation(row: SlotRotationRow): SlotRotation {
    return {
      id: row.id,
      slot: row.slot_id,
      channel: row.channel,
      durationMinutes: row.duration_minutes,
      position: row.position,
      isActive: row.is_active,
      startsAt: row.starts_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at
    };
  }

  private assertValidSlot(slot: number): void {
    if (!Number.isInteger(slot) || slot < 1 || slot > TOTAL_SLOTS) {
      throw new Error(`Slot ${slot} inválido.`);
    }
  }

  private log(message: string, payload?: unknown): void {
    if (this.options.log) {
      this.options.log(message, payload);
      return;
    }

    console.warn(`[slot-rotation] ${message}`, payload ?? '');
  }
}

