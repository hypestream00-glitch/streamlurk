import { calculatePremiumAffordability, getUserPointsSummary as buildUserPointsSummary } from '@streamlurk/shared';
import type {
  AutoSlotClientStatus,
  ISlotQueueService,
  PremiumAdminAddUserInput,
  PremiumAdminAdjustRemainingInput,
  PremiumAdminEndSessionInput,
  PremiumAdminRefundInput,
  PremiumAdminRemoveInput,
  PremiumAdminReorderInput,
  PremiumAdminStartSessionInput,
  PremiumJoinInput,
  PremiumSlotSettings,
  PremiumSlotState,
  SlotQueueAdminMoveInput,
  SlotQueueAdminSetRemainingInput,
  SlotQueueConfig,
  SlotQueueEntry,
  SlotQueueSnapshot,
  SlotQueueSlot,
  SlotQueueUserParticipation
} from '@streamlurk/shared';

import { getSupabaseAdminClient } from '../supabase/supabaseClient';
import type { SupabaseAutoSlotService } from '../supabase/SupabaseAutoSlotService';
import type { LiveManager } from '../live/LiveManager';

const TOTAL_SLOTS = 15;
const PREMIUM_SLOT_ID = 1;
const RECONCILE_INTERVAL_MS = 10_000;
const SLOT_LOAD_TIMEOUT_MS = 25_000;
const SLOT_LOAD_POLL_MS = 1_000;
const SLOT_CHANGE_COOLDOWN_MS = 25_000;
const LEASE_MS = 25_000;
const PREMIUM_SESSION_END_REASON_TIMEOUT = 'premium_duration_elapsed';

interface SlotQueueConfigRow {
  id: number;
  enabled: boolean;
  default_duration_hours: number;
  max_queues_per_user: number;
  skip_offline_action: 'remove' | 'keep';
  allow_join_any_slot: boolean;
  updated_at: string;
}

interface SlotQueueStateRow {
  slot_id: number;
  status: 'empty' | 'waiting' | 'loading' | 'active' | 'finished' | 'error' | 'closed';
  current_user_id: string | null;
  current_queue_entry_id: string | null;
  current_channel_slug: string | null;
  started_at: string | null;
  ends_at: string | null;
  is_transitioning: boolean;
  loading_started_at: string | null;
  last_changed_at: string | null;
  next_rotation_at: string | null;
  is_closed: boolean;
  updated_at: string;
}

interface SlotQueueEntryRow {
  id: string;
  slot_id: number;
  user_id: string;
  position: number;
  joined_at: string;
  status: 'waiting' | 'ready' | 'loading' | 'active' | 'skipped' | 'finished' | 'left_queue';
  priority_score: number;
  estimated_entry_at: string | null;
  ready_at: string | null;
  loading_at: string | null;
  started_at: string | null;
  ended_at: string | null;
  skip_count: number;
  skip_reason: string | null;
  points: number;
  eligible_seconds: number;
  streak_days: number;
  updated_at: string;
}

interface ProfileRow {
  id: string;
  username: string;
  status: 'pending' | 'approved' | 'blocked';
}

interface PointsRow {
  user_id: string;
  total_points: number;
  eligible_seconds: number;
}

interface PremiumSettingsRow {
  id: number;
  enabled: boolean;
  slot_id: number;
  entry_cost_points: number;
  duration_seconds: number;
  max_queue_entries_per_user: number;
  max_queue_size: number;
  require_app_online: boolean;
  require_live_online_at_activation: boolean;
  eligibility_grace_seconds: number;
  ineligible_policy: 'SKIP_AND_KEEP' | 'SKIP_AND_MOVE_TO_END' | 'REMOVE_FROM_QUEUE';
  offline_grace_seconds: number;
  offline_policy: 'CONTINUE_COUNTDOWN' | 'PAUSE_COUNTDOWN' | 'END_SESSION';
  updated_by: string | null;
  updated_at: string;
}

interface PremiumQueueEntryRow {
  id: string;
  user_id: string;
  slot_id: number;
  status: 'waiting' | 'grace' | 'ready' | 'loading' | 'active' | 'completed' | 'left_queue' | 'cancelled' | 'skipped';
  joined_at: string;
  position: number;
  reserved_points: number;
  reservation_id: string | null;
  idempotency_key: string | null;
  eligibility_deadline_at: string | null;
  skip_count: number;
  last_skip_reason: string | null;
  activated_at: string | null;
  cancelled_at: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
}

interface PremiumSessionRow {
  id: string;
  user_id: string;
  slot_id: number;
  queue_entry_id: string;
  status: 'active' | 'completed' | 'ended_early' | 'cancelled';
  cost_points: number;
  duration_seconds: number;
  started_at: string;
  ends_at: string;
  remaining_seconds: number;
  player_confirmed_at: string | null;
  offline_started_at: string | null;
  completed_at: string | null;
  ended_early_at: string | null;
  end_reason: string | null;
  created_at: string;
  updated_at: string;
}

interface PointStateRow {
  user_id: string;
  total_points: number;
  reserved_points: number;
  last_heartbeat_at: string | null;
  active_session_id: string | null;
}

function normalizeChannelSlug(value: string): string {
  const withoutHost = value.trim().toLowerCase().replace(/^https?:\/\/(www\.)?kick\.com\//, '').replace(/^@/, '');
  const withoutQuery = withoutHost.split('?')[0] ?? '';
  return withoutQuery.replace(/\/+$/, '');
}

function toMillis(value: string | null): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

export class SlotQueueService implements ISlotQueueService {
  private readonly client = getSupabaseAdminClient();
  private readonly instanceId = `slot-queue-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
  private readonly listeners = new Set<(snapshot: SlotQueueSnapshot) => void>();
  private timer: NodeJS.Timeout | null = null;
  private reconcilePromise: Promise<void> | null = null;
  private hasStarted = false;
  private lastSnapshot: SlotQueueSnapshot | null = null;

  constructor(
    private readonly liveManager: LiveManager,
    private readonly autoSlotService: SupabaseAutoSlotService
  ) {}

  start(): void {
    if (this.hasStarted) return;
    this.hasStarted = true;

    this.client
      .channel('public:slot_queue_snapshot')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'slot_queue_snapshot' }, () => {
        void this.emitLatestSnapshot();
      })
      .subscribe();

    this.client
      .channel('public:premium_queue_entries')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'premium_queue_entries' }, () => {
        void this.emitLatestSnapshot();
      })
      .subscribe();

    this.client
      .channel('public:premium_sessions')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'premium_sessions' }, () => {
        void this.emitLatestSnapshot();
      })
      .subscribe();

    this.client
      .channel('public:premium_slot_settings')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'premium_slot_settings' }, () => {
        void this.reconcile('premium-settings-change');
      })
      .subscribe();

    this.autoSlotService.onClientStatusChange(() => {
      void this.reconcile('presence-change');
    });

    this.timer = setInterval(() => {
      void this.reconcile('interval');
    }, RECONCILE_INTERVAL_MS);

    void this.reconcile('startup');
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.hasStarted = false;
  }

  onSnapshotChange(callback: (snapshot: SlotQueueSnapshot) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  async getSnapshot(userId?: string | null): Promise<SlotQueueSnapshot> {
    const config = await this.getConfig();
    const stateRows = await this.getSlotStateRows();
    const entryRows = await this.getQueueEntryRows();
    const usernames = await this.getUsernames([
      ...new Set([
        ...entryRows.map((row) => row.user_id),
        ...stateRows.map((row) => row.current_user_id).filter((value): value is string => Boolean(value))
      ])
    ]);

    const entries = entryRows.map((row) => this.toEntry(row, usernames));
    const slots = stateRows.map((row) => this.toSlot(row, usernames, entries));

    const entriesBySlot = Object.fromEntries(
      Array.from({ length: TOTAL_SLOTS }, (_, index) => {
        const slotId = index + 1;
        return [String(slotId), entries.filter((entry) => entry.slotId === slotId && entry.status !== 'active')];
      })
    );

    const currentUserParticipation = userId
      ? this.buildUserParticipation(userId, entries)
      : null;

    const premium = await this.getPremiumState(userId ?? null);

    const snapshot: SlotQueueSnapshot = {
      generatedAt: new Date().toISOString(),
      config,
      slots,
      entriesBySlot,
      currentUserParticipation,
      premium
    };

    this.lastSnapshot = snapshot;
    return snapshot;
  }

  async joinSlot(userId: string, slotId: number): Promise<SlotQueueSnapshot> {
    if (slotId === PREMIUM_SLOT_ID) {
      return this.joinPremium(userId, { idempotencyKey: `${userId}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}` });
    }

    console.warn(`[QUEUE] join requested user=${userId} slot=${slotId}`);

    const config = await this.getConfig();
    if (!config.enabled) {
      throw new Error('Sistema de filas desabilitado.');
    }

    await this.assertUserCanJoinCommonQueue(userId);

    const slotState = await this.getSlotStateRow(slotId);
    if (slotState?.is_closed) {
      throw new Error('Este slot está fechado no momento.');
    }

    const existingEntries = await this.getQueueEntryRows();
    const userEntries = existingEntries.filter((entry) => entry.user_id === userId && entry.status !== 'finished' && entry.status !== 'left_queue');
    if (userEntries.some((entry) => entry.slot_id === slotId)) {
      console.warn('[QUEUE] duplicate join rejected', { userId, slotId });
      throw new Error('Você já participa da fila deste slot.');
    }

    const activeSlots = await this.getSlotStateRows();
    if (activeSlots.some((slot) => slot.slot_id === slotId && slot.current_user_id === userId)) {
      throw new Error('Você já está ocupando este slot.');
    }

    if (userEntries.length >= config.maxQueuesPerUser) {
      throw new Error(`Você já participa de ${config.maxQueuesPerUser} filas.`);
    }

    const priority = await this.computePriority(userId, existingEntries.filter((entry) => entry.slot_id === slotId));
    const nextPosition = existingEntries.filter((entry) => entry.slot_id === slotId && entry.status !== 'active').length + 1;

    const { error } = await this.client.from('slot_queue_entries').insert({
      slot_id: slotId,
      user_id: userId,
      position: nextPosition,
      status: 'waiting',
      priority_score: priority.priorityScore,
      points: priority.points,
      eligible_seconds: priority.eligibleSeconds,
      streak_days: priority.streakDays
    });

    if (error) {
      throw new Error(error.message);
    }

    await this.resequenceWaitingEntries(slotId);
    console.warn('[QUEUE] user added', { slotId, userId, position: nextPosition });
    await this.reconcile('join-slot');
    return this.getSnapshot(userId);
  }

  async joinFastest(userId: string): Promise<SlotQueueSnapshot> {
    const snapshot = await this.getSnapshot(userId);
    const openSlots = snapshot.slots.filter((slot) => !slot.isClosed);
    if (openSlots.length === 0) {
      throw new Error('Nenhum slot disponível para fila.');
    }

    const best = [...openSlots].sort((left, right) => {
      const leftWait = (left.remainingSeconds ?? 0) + left.queueLength * snapshot.config.defaultDurationHours * 3600;
      const rightWait = (right.remainingSeconds ?? 0) + right.queueLength * snapshot.config.defaultDurationHours * 3600;
      if (leftWait !== rightWait) return leftWait - rightWait;
      return left.slotId - right.slotId;
    })[0];

    if (!best) {
      throw new Error('Nenhum slot disponível para fila.');
    }

    return this.joinSlot(userId, best.slotId);
  }

  async leaveSlot(userId: string, slotId: number): Promise<SlotQueueSnapshot> {
    if (slotId === PREMIUM_SLOT_ID) {
      return this.leavePremium(userId);
    }

    const entry = await this.getEntryForUser(userId, slotId);
    if (!entry) {
      return this.getSnapshot(userId);
    }

    if (entry.status === 'active') {
      await this.finishActiveEntry(slotId, entry, 'left_queue', 'left manually');
    } else {
      const { error } = await this.client.from('slot_queue_entries').delete().eq('id', entry.id);
      if (error) {
        throw new Error(error.message);
      }
      await this.insertHistory(entry, 'left_queue', 'left manually');
      await this.resequenceWaitingEntries(slotId);
    }

    console.warn(`[QUEUE] user left slot=${slotId} user=${userId}`);

    await this.reconcile('leave-slot');
    return this.getSnapshot(userId);
  }

  async adminMove(input: SlotQueueAdminMoveInput): Promise<SlotQueueSnapshot> {
    const entries = await this.getQueueEntryRowsBySlot(input.slotId);
    const waiting = entries.filter((entry) => entry.status !== 'active');
    const fromIndex = waiting.findIndex((entry) => entry.id === input.entryId);
    if (fromIndex < 0) {
      throw new Error('Entrada da fila não encontrada.');
    }

    const clamped = Math.max(1, Math.min(input.toPosition, waiting.length));
    const [moved] = waiting.splice(fromIndex, 1);
    if (!moved) throw new Error('Entrada da fila não encontrada.');
    waiting.splice(clamped - 1, 0, moved);

    for (let index = 0; index < waiting.length; index += 1) {
      const item = waiting[index];
      if (!item) continue;
      await this.client.from('slot_queue_entries').update({ position: index + 1 }).eq('id', item.id);
    }

    await this.reconcile('admin-move');
    return this.getSnapshot();
  }

  async adminRemove(slotId: number, entryId: string): Promise<SlotQueueSnapshot> {
    const { data, error } = await this.client.from('slot_queue_entries').select('*').eq('id', entryId).maybeSingle();
    if (error) throw new Error(error.message);
    if (!data) return this.getSnapshot();

    const entry = data as SlotQueueEntryRow;
    if (entry.status === 'active') {
      await this.finishActiveEntry(slotId, entry, 'finished', 'removed by admin');
    } else {
      const { error: deleteError } = await this.client.from('slot_queue_entries').delete().eq('id', entryId);
      if (deleteError) throw new Error(deleteError.message);
      await this.insertHistory(entry, 'left_queue', 'removed by admin');
      await this.resequenceWaitingEntries(slotId);
    }

    await this.reconcile('admin-remove');
    return this.getSnapshot();
  }

  async adminClear(slotId: number): Promise<SlotQueueSnapshot> {
    const entries = await this.getQueueEntryRowsBySlot(slotId);
    for (const entry of entries) {
      await this.insertHistory(entry, entry.status === 'active' ? 'finished' : 'left_queue', 'queue cleared');
    }
    const { error } = await this.client.from('slot_queue_entries').delete().eq('slot_id', slotId);
    if (error) throw new Error(error.message);

    const active = await this.getSlotStateRow(slotId);
    if (active?.current_queue_entry_id) {
      await this.clearSlotState(slotId, 'queue cleared');
    }

    await this.reconcile('admin-clear');
    return this.getSnapshot();
  }

  async adminSetRemaining(input: SlotQueueAdminSetRemainingInput): Promise<SlotQueueSnapshot> {
    const now = Date.now();
    const endsAt = new Date(now + Math.max(0, input.remainingSeconds) * 1000).toISOString();
    const { error } = await this.client
      .from('slot_queue_state')
      .update({
        ends_at: endsAt,
        next_rotation_at: endsAt,
        last_changed_at: new Date(now).toISOString()
      })
      .eq('slot_id', input.slotId);
    if (error) throw new Error(error.message);

    await this.reconcile('admin-set-remaining');
    return this.getSnapshot();
  }

  async adminOpenSlot(slotId: number): Promise<SlotQueueSnapshot> {
    const { error } = await this.client.from('slot_queue_state').update({ is_closed: false, status: 'waiting' }).eq('slot_id', slotId);
    if (error) throw new Error(error.message);
    await this.reconcile('admin-open-slot');
    return this.getSnapshot();
  }

  async adminCloseSlot(slotId: number): Promise<SlotQueueSnapshot> {
    const { error } = await this.client.from('slot_queue_state').update({ is_closed: true, status: 'closed' }).eq('slot_id', slotId);
    if (error) throw new Error(error.message);
    await this.reconcile('admin-close-slot');
    return this.getSnapshot();
  }

  async adminForceReconcile(): Promise<SlotQueueSnapshot> {
    await this.reconcile('admin-force');
    return this.getSnapshot();
  }

  private async emitLatestSnapshot(): Promise<void> {
    const snapshot = await this.getSnapshot();
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    console.warn('[QUEUE] realtime state emitted');
  }

  private async reconcile(reason: string): Promise<void> {
    if (this.reconcilePromise) {
      return this.reconcilePromise;
    }

    this.reconcilePromise = this.performReconcile(reason);
    try {
      await this.reconcilePromise;
    } finally {
      this.reconcilePromise = null;
    }
  }

  private async performReconcile(reason: string): Promise<void> {
    const leaseAcquired = await this.autoSlotService.tryAcquireCoordinatorLease(this.instanceId, LEASE_MS);
    if (!leaseAcquired) {
      return;
    }

    const config = await this.getConfig();
    const states = await this.getSlotStateRows();
    const entries = await this.getQueueEntryRows();
    const eligibleUsers = await this.getEligibleUsers();
    const entriesBySlot = new Map<number, SlotQueueEntryRow[]>();

    for (const entry of entries) {
      const list = entriesBySlot.get(entry.slot_id) ?? [];
      list.push(entry);
      entriesBySlot.set(entry.slot_id, list);
    }

    for (let slotId = 1; slotId <= TOTAL_SLOTS; slotId += 1) {
      if (slotId === PREMIUM_SLOT_ID) {
        continue;
      }

      const state = states.find((item) => item.slot_id === slotId) ?? this.defaultSlotState(slotId);
      const slotEntries = (entriesBySlot.get(slotId) ?? []).sort((left, right) => {
        if (left.status === 'active' && right.status !== 'active') return -1;
        if (left.status !== 'active' && right.status === 'active') return 1;
        if (left.position !== right.position) return left.position - right.position;
        return left.joined_at.localeCompare(right.joined_at);
      });

      if (state.is_closed) {
        continue;
      }

      const activeEntry = slotEntries.find((entry) => entry.status === 'active' || entry.id === state.current_queue_entry_id) ?? null;
      const activeEligible = activeEntry ? eligibleUsers.get(activeEntry.user_id) ?? null : null;
      const now = Date.now();

      if (activeEntry && activeEligible && state.ends_at && toMillis(state.ends_at) > now && this.isSlotLiveHealthy(slotId, activeEligible.rotationChannelSlug)) {
        continue;
      }

      if (activeEntry) {
        const endedStatus = activeEligible ? 'finished' : 'skipped';
        const skipReason = activeEligible ? 'time elapsed' : 'user no longer eligible';
        await this.finishActiveEntry(slotId, activeEntry, endedStatus, skipReason);
      }

      const refreshedEntries = await this.getQueueEntryRowsBySlot(slotId);
      await this.promoteNextEligible(slotId, refreshedEntries, eligibleUsers, config, reason);
    }

    await this.reconcilePremium(reason);

    const snapshot = await this.getSnapshot();
    await this.saveSnapshot(snapshot);
    for (const listener of this.listeners) {
      listener(snapshot);
    }
    console.warn('[QUEUE] realtime state emitted');
  }

  private async promoteNextEligible(
    slotId: number,
    entries: SlotQueueEntryRow[],
    eligibleUsers: Map<string, AutoSlotClientStatus>,
    config: SlotQueueConfig,
    reason: string
  ): Promise<void> {
    const waitingEntries = entries.filter((entry) => entry.status !== 'active').sort((left, right) => left.position - right.position);

    for (const entry of waitingEntries) {
      const eligible = eligibleUsers.get(entry.user_id) ?? null;
      if (!eligible || !eligible.rotationChannelSlug) {
        await this.skipEntry(slotId, entry, config.skipOfflineAction, 'user offline/ineligible');
        continue;
      }

      const assigned = await this.assignEntryToSlot(slotId, entry, eligible.rotationChannelSlug, config.defaultDurationHours, reason);
      if (assigned) {
        await this.resequenceWaitingEntries(slotId);
        console.warn('[QUEUE] advanced slot=' + slotId + ' nextUser=' + entry.user_id);
        return;
      }

      console.warn('[QUEUE] skipped offline user=' + entry.user_id);
      await this.skipEntry(slotId, entry, config.skipOfflineAction, 'player load failed');
    }

    await this.markSlotWaiting(slotId);
  }

  private async assignEntryToSlot(
    slotId: number,
    entry: SlotQueueEntryRow,
    channelSlug: string,
    durationHours: number,
    reason: string
  ): Promise<boolean> {
    const state = (await this.getSlotStateRow(slotId)) ?? this.defaultSlotState(slotId);
    const now = Date.now();
    if (state.is_transitioning) {
      return false;
    }

    if (state.last_changed_at && now - toMillis(state.last_changed_at) < SLOT_CHANGE_COOLDOWN_MS) {
      return false;
    }

    const normalized = normalizeChannelSlug(channelSlug);

    await this.client.from('slot_queue_state').upsert({
      slot_id: slotId,
      status: 'loading',
      current_user_id: entry.user_id,
      current_queue_entry_id: entry.id,
      current_channel_slug: normalized,
      is_transitioning: true,
      loading_started_at: new Date(now).toISOString(),
      last_changed_at: new Date(now).toISOString(),
      is_closed: false
    });

    await this.client.from('slot_queue_entries').update({
      status: 'loading',
      loading_at: new Date(now).toISOString(),
      skip_reason: null
    }).eq('id', entry.id);

    try {
      const currentLive = this.liveManager.getBySlot(slotId);
      const currentSlug = currentLive?.channel ? normalizeChannelSlug(currentLive.channel) : null;
      if (currentSlug !== normalized) {
        await this.liveManager.updateConfig(slotId, { channel: normalized });
      }

      await this.liveManager.requestLoad(slotId);
      const loaded = await this.validatePlayerLoad(slotId, normalized);
      if (!loaded) {
        return false;
      }

      const startedAt = new Date();
      const endsAt = new Date(startedAt.getTime() + Math.max(1, durationHours) * 60 * 60 * 1000);

      await this.client.from('slot_queue_state').upsert({
        slot_id: slotId,
        status: 'active',
        current_user_id: entry.user_id,
        current_queue_entry_id: entry.id,
        current_channel_slug: normalized,
        started_at: startedAt.toISOString(),
        ends_at: endsAt.toISOString(),
        is_transitioning: false,
        loading_started_at: null,
        last_changed_at: startedAt.toISOString(),
        next_rotation_at: endsAt.toISOString(),
        is_closed: false
      });

      await this.client.from('slot_queue_entries').update({
        status: 'active',
        position: 0,
        ready_at: startedAt.toISOString(),
        started_at: startedAt.toISOString(),
        loading_at: entry.loading_at ?? startedAt.toISOString()
      }).eq('id', entry.id);

      console.warn('[SLOT_QUEUE] assigned', { slotId, entryId: entry.id, userId: entry.user_id, channel: normalized, reason });
      return true;
    } finally {
      await this.client.from('slot_queue_state').update({ is_transitioning: false, loading_started_at: null }).eq('slot_id', slotId);
    }
  }

  private async validatePlayerLoad(slotId: number, expectedChannelSlug: string): Promise<boolean> {
    const startedAt = Date.now();
    while (Date.now() - startedAt < SLOT_LOAD_TIMEOUT_MS) {
      const live = this.liveManager.getBySlot(slotId);
      if (!live) return false;

      const liveSlug = live.channel ? normalizeChannelSlug(live.channel) : null;
      if (liveSlug !== expectedChannelSlug) {
        return false;
      }

      if (live.status === 'playing' || live.isLoaded || live.isActuallyPlaying) {
        return true;
      }

      if (live.status === 'offline' || live.status === 'blocked' || live.status === 'error') {
        return false;
      }

      await new Promise((resolve) => setTimeout(resolve, SLOT_LOAD_POLL_MS));
    }

    return false;
  }

  private isSlotLiveHealthy(slotId: number, expectedChannelSlug: string | null): boolean {
    const live = this.liveManager.getBySlot(slotId);
    if (!live || !expectedChannelSlug) return false;
    const liveSlug = live.channel ? normalizeChannelSlug(live.channel) : null;
    if (liveSlug !== normalizeChannelSlug(expectedChannelSlug)) return false;

    return (
      live.status === 'playing' ||
      live.status === 'online' ||
      live.status === 'loading_player' ||
      live.status === 'checking' ||
      live.status === 'retrying'
    );
  }

  private async finishActiveEntry(
    slotId: number,
    entry: SlotQueueEntryRow,
    endedStatus: 'finished' | 'skipped' | 'left_queue',
    skipReason: string
  ): Promise<void> {
    const startedAtMs = toMillis(entry.started_at);
    const totalSeconds = startedAtMs > 0 ? Math.max(0, Math.floor((Date.now() - startedAtMs) / 1000)) : 0;

    await this.insertHistory(entry, endedStatus, skipReason, totalSeconds);
    await this.client.from('slot_queue_entries').delete().eq('id', entry.id);
    await this.clearSlotState(slotId, skipReason);
  }

  private async skipEntry(slotId: number, entry: SlotQueueEntryRow, action: 'remove' | 'keep', reason: string): Promise<void> {
    if (action === 'keep') {
      const slotEntries = await this.getQueueEntryRowsBySlot(slotId);
      const maxPosition = slotEntries.filter((item) => item.status !== 'active').reduce((max, item) => Math.max(max, item.position), 0);
      await this.client.from('slot_queue_entries').update({
        status: 'waiting',
        position: maxPosition + 1,
        skip_count: entry.skip_count + 1,
        skip_reason: reason,
        ended_at: null,
        ready_at: null,
        loading_at: null
      }).eq('id', entry.id);
      await this.resequenceWaitingEntries(slotId);
      return;
    }

    await this.insertHistory(entry, 'skipped', reason);
    await this.client.from('slot_queue_entries').delete().eq('id', entry.id);
    await this.resequenceWaitingEntries(slotId);
  }

  private async insertHistory(
    entry: SlotQueueEntryRow,
    endedStatus: 'finished' | 'skipped' | 'left_queue',
    skipReason: string,
    totalSeconds = 0
  ): Promise<void> {
    const usernames = await this.getUsernames([entry.user_id]);
    await this.client.from('slot_queue_history').insert({
      slot_id: entry.slot_id,
      user_id: entry.user_id,
      queue_entry_id: entry.id,
      username: usernames.get(entry.user_id) ?? null,
      started_at: entry.started_at,
      ended_at: new Date().toISOString(),
      total_seconds: totalSeconds,
      ended_status: endedStatus,
      skip_reason: skipReason,
      metadata: {}
    });
  }

  private async clearSlotState(slotId: number, reason: string): Promise<void> {
    const live = this.liveManager.getBySlot(slotId);
    if (live?.isLoaded) {
      await this.liveManager.requestUnload(slotId);
    }
    if (live?.channel) {
      await this.liveManager.updateConfig(slotId, { channel: null });
    }

    await this.client.from('slot_queue_state').upsert({
      slot_id: slotId,
      status: 'waiting',
      current_user_id: null,
      current_queue_entry_id: null,
      current_channel_slug: null,
      started_at: null,
      ends_at: null,
      is_transitioning: false,
      loading_started_at: null,
      last_changed_at: new Date().toISOString(),
      next_rotation_at: null,
      is_closed: false
    });

    console.warn('[SLOT_QUEUE] cleared slot', { slotId, reason });
  }

  private async markSlotWaiting(slotId: number): Promise<void> {
    await this.client.from('slot_queue_state').upsert({
      slot_id: slotId,
      status: 'waiting',
      current_user_id: null,
      current_queue_entry_id: null,
      current_channel_slug: null,
      started_at: null,
      ends_at: null,
      is_transitioning: false,
      loading_started_at: null,
      next_rotation_at: null,
      is_closed: false,
      last_changed_at: new Date().toISOString()
    });
  }

  private async resequenceWaitingEntries(slotId: number): Promise<void> {
    const entries = (await this.getQueueEntryRowsBySlot(slotId))
      .filter((entry) => entry.status !== 'active')
      .sort((left, right) => {
        if (left.priority_score !== right.priority_score) {
          return right.priority_score - left.priority_score;
        }
        return left.joined_at.localeCompare(right.joined_at);
      });

    for (let index = 0; index < entries.length; index += 1) {
      const entry = entries[index];
      if (!entry) continue;
      await this.client.from('slot_queue_entries').update({ position: index + 1 }).eq('id', entry.id);
    }

    console.warn('[QUEUE] positions recalculated', { slotId, total: entries.length });
  }

  private async assertUserCanJoinCommonQueue(userId: string): Promise<void> {
    const { data, error } = await this.client.from('profiles').select('id,status').eq('id', userId).maybeSingle();
    if (error) {
      throw new Error(error.message);
    }

    const profile = data as Pick<ProfileRow, 'id' | 'status'> | null;
    if (!profile || profile.status !== 'approved') {
      throw new Error('Sua conta precisa estar aprovada para entrar na fila.');
    }
  }

  private async computePriority(userId: string, slotEntries: SlotQueueEntryRow[]): Promise<{ priorityScore: number; points: number; eligibleSeconds: number; streakDays: number }> {
    const { data } = await this.client.from('user_points_state').select('total_points, eligible_seconds').eq('user_id', userId).maybeSingle();
    const pointsRow = (data as PointsRow | null) ?? null;
    const points = Math.max(0, Number(pointsRow?.total_points ?? 0));
    const eligibleSeconds = Math.max(0, Number(pointsRow?.eligible_seconds ?? 0));
    const streakDays = 0;
    const waitingWeight = slotEntries.length * 0.01;
    const priorityScore = points + eligibleSeconds / 3600 + streakDays * 100 + waitingWeight;
    return { priorityScore, points, eligibleSeconds, streakDays };
  }

  private async getEligibleUsers(): Promise<Map<string, AutoSlotClientStatus>> {
    const users = await this.autoSlotService.listClientStatus();
    const map = new Map<string, AutoSlotClientStatus>();
    for (const user of users) {
      const eligible =
        user.appConnected &&
        user.isOnline &&
        Boolean(user.rotationChannelSlug) &&
        user.statusChecked &&
        user.isOnlineKick &&
        user.playbackAvailable &&
        !user.blocked &&
        !user.removed;

      if (eligible) {
        map.set(user.userId, user);
      }
    }
    return map;
  }

  private async getConfig(): Promise<SlotQueueConfig> {
    const { data, error } = await this.client.from('slot_queue_config').select('*').eq('id', 1).maybeSingle();
    if (error) throw new Error(error.message);
    const row = (data as SlotQueueConfigRow | null) ?? {
      id: 1,
      enabled: true,
      default_duration_hours: 4,
      max_queues_per_user: 3,
      skip_offline_action: 'remove',
      allow_join_any_slot: true,
      updated_at: new Date().toISOString()
    };

    return {
      enabled: row.enabled,
      defaultDurationHours: row.default_duration_hours,
      maxQueuesPerUser: row.max_queues_per_user,
      skipOfflineAction: row.skip_offline_action,
      allowJoinAnySlot: row.allow_join_any_slot,
      updatedAt: row.updated_at
    };
  }

  private async getSlotStateRows(): Promise<SlotQueueStateRow[]> {
    const { data, error } = await this.client.from('slot_queue_state').select('*').order('slot_id', { ascending: true });
    if (error) throw new Error(error.message);
    return (data as SlotQueueStateRow[] | null) ?? [];
  }

  private async getSlotStateRow(slotId: number): Promise<SlotQueueStateRow | null> {
    const { data, error } = await this.client.from('slot_queue_state').select('*').eq('slot_id', slotId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as SlotQueueStateRow | null) ?? null;
  }

  private async getQueueEntryRows(): Promise<SlotQueueEntryRow[]> {
    const { data, error } = await this.client.from('slot_queue_entries').select('*').order('slot_id', { ascending: true }).order('position', { ascending: true });
    if (error) throw new Error(error.message);
    return (data as SlotQueueEntryRow[] | null) ?? [];
  }

  private async getQueueEntryRowsBySlot(slotId: number): Promise<SlotQueueEntryRow[]> {
    const { data, error } = await this.client.from('slot_queue_entries').select('*').eq('slot_id', slotId).order('position', { ascending: true });
    if (error) throw new Error(error.message);
    return (data as SlotQueueEntryRow[] | null) ?? [];
  }

  private async getEntryForUser(userId: string, slotId: number): Promise<SlotQueueEntryRow | null> {
    const { data, error } = await this.client.from('slot_queue_entries').select('*').eq('user_id', userId).eq('slot_id', slotId).maybeSingle();
    if (error) throw new Error(error.message);
    return (data as SlotQueueEntryRow | null) ?? null;
  }

  private async getUsernames(userIds: string[]): Promise<Map<string, string>> {
    if (userIds.length === 0) return new Map();
    const { data, error } = await this.client.from('profiles').select('id, username').in('id', userIds);
    if (error) throw new Error(error.message);

    return new Map((data as ProfileRow[] | null ?? []).map((row) => [row.id, row.username]));
  }

  private toEntry(row: SlotQueueEntryRow, usernames: Map<string, string>): SlotQueueEntry {
    return {
      id: row.id,
      slotId: row.slot_id,
      userId: row.user_id,
      username: usernames.get(row.user_id) ?? row.user_id,
      channelSlug: null,
      position: row.position,
      joinedAt: row.joined_at,
      status: row.status,
      priorityScore: row.priority_score,
      estimatedEntryAt: row.estimated_entry_at,
      estimatedWaitSeconds: row.estimated_entry_at ? Math.max(0, Math.floor((toMillis(row.estimated_entry_at) - Date.now()) / 1000)) : null,
      readyAt: row.ready_at,
      loadingAt: row.loading_at,
      startedAt: row.started_at,
      endedAt: row.ended_at,
      skipReason: row.skip_reason,
      points: row.points,
      eligibleSeconds: row.eligible_seconds,
      streakDays: row.streak_days
    };
  }

  private toSlot(row: SlotQueueStateRow, usernames: Map<string, string>, entries: SlotQueueEntry[]): SlotQueueSlot {
    const waitingEntries = entries.filter((entry) => entry.slotId === row.slot_id && entry.status !== 'active');
    return {
      slotId: row.slot_id,
      status: row.status,
      currentUserId: row.current_user_id,
      currentUsername: row.current_user_id ? (usernames.get(row.current_user_id) ?? row.current_user_id) : null,
      currentChannelSlug: row.current_channel_slug,
      currentQueueEntryId: row.current_queue_entry_id,
      startedAt: row.started_at,
      endsAt: row.ends_at,
      remainingSeconds: row.ends_at ? Math.max(0, Math.floor((toMillis(row.ends_at) - Date.now()) / 1000)) : null,
      queueLength: waitingEntries.length,
      isTransitioning: row.is_transitioning,
      loadingStartedAt: row.loading_started_at,
      lastChangedAt: row.last_changed_at,
      nextRotationAt: row.next_rotation_at,
      isClosed: row.is_closed
    };
  }

  private buildUserParticipation(userId: string, entries: SlotQueueEntry[]): SlotQueueUserParticipation {
    const userEntries = entries.filter((entry) => entry.userId === userId);
    return {
      userId,
      totalQueues: userEntries.length,
      entries: userEntries
    };
  }

  async getPremiumState(userId?: string | null): Promise<PremiumSlotState> {
    const { data, error } = await this.client.rpc('premium_get_state', {
      p_user_id: userId ?? null
    });

    if (error) {
      throw new Error(error.message);
    }

    return data as PremiumSlotState;
  }

  async joinPremium(userId: string, input: PremiumJoinInput): Promise<SlotQueueSnapshot> {
    const settings = await this.getPremiumSettingsRow();
    const pointsSummary = await this.getUserPointsSummaryState(userId);
    const affordability = calculatePremiumAffordability({
      totalPoints: pointsSummary.totalPoints,
      reservedPoints: pointsSummary.reservedPoints,
      premiumCost: settings.entry_cost_points
    });

    if (!affordability.canAfford) {
      throw new Error('INSUFFICIENT_POINTS');
    }

    const { error } = await this.client.rpc('premium_queue_join', {
      p_user_id: userId,
      p_idempotency_key: input.idempotencyKey
    });

    if (error) {
      throw this.mapPremiumJoinError(error.message);
    }

    await this.reconcile('premium-join');
    const snapshot = await this.getSnapshot(userId);
    const refreshedSummary = await this.getUserPointsSummaryState(userId);
    void refreshedSummary;
    return snapshot;
  }

  async leavePremium(userId: string): Promise<SlotQueueSnapshot> {
    const { error } = await this.client.rpc('premium_queue_leave', {
      p_user_id: userId,
      p_reason: 'left_by_user'
    });

    if (error) {
      throw new Error(error.message);
    }

    await this.reconcile('premium-leave');
    return this.getSnapshot(userId);
  }

  async endMyPremiumSession(userId: string): Promise<SlotQueueSnapshot> {
    const active = await this.getActivePremiumSession();
    if (!active || active.user_id !== userId) {
      throw new Error('Sessao premium ativa nao encontrada para este usuario.');
    }

    const { error } = await this.client.rpc('premium_complete_active_session', {
      p_end_reason: 'ended_by_user',
      p_end_early: true,
      p_actor_user_id: userId,
      p_refund_points: 0
    });

    if (error) {
      throw new Error(error.message);
    }

    await this.clearSlotState(PREMIUM_SLOT_ID, 'premium ended by user');
    await this.reconcile('premium-end-by-user');
    return this.getSnapshot(userId);
  }

  async adminGetPremiumSettings(): Promise<PremiumSlotSettings> {
    const row = await this.getPremiumSettingsRow();
    return this.toPremiumSettings(row);
  }

  async adminUpdatePremiumSettings(patch: Partial<PremiumSlotSettings>, actorUserId: string): Promise<PremiumSlotSettings> {
    const current = await this.getPremiumSettingsRow();
    const merged = {
      ...current,
      enabled: patch.enabled ?? current.enabled,
      slot_id: patch.slotId ?? current.slot_id,
      entry_cost_points: Math.max(0, Math.floor(patch.entryCostPoints ?? current.entry_cost_points)),
      duration_seconds: Math.max(1, Math.floor(patch.durationSeconds ?? current.duration_seconds)),
      max_queue_entries_per_user: Math.max(1, Math.floor(patch.maxQueueEntriesPerUser ?? current.max_queue_entries_per_user)),
      max_queue_size: Math.max(1, Math.floor(patch.maxQueueSize ?? current.max_queue_size)),
      require_app_online: patch.requireAppOnline ?? current.require_app_online,
      require_live_online_at_activation: patch.requireLiveOnlineAtActivation ?? current.require_live_online_at_activation,
      eligibility_grace_seconds: Math.max(0, Math.floor(patch.eligibilityGraceSeconds ?? current.eligibility_grace_seconds)),
      ineligible_policy: patch.ineligiblePolicy ?? current.ineligible_policy,
      offline_grace_seconds: Math.max(0, Math.floor(patch.offlineGraceSeconds ?? current.offline_grace_seconds)),
      offline_policy: patch.offlinePolicy ?? current.offline_policy,
      updated_by: actorUserId,
      updated_at: new Date().toISOString()
    };

    const { data, error } = await this.client
      .from('premium_slot_settings')
      .update(merged)
      .eq('id', 1)
      .select('*')
      .single();

    if (error) {
      throw new Error(error.message);
    }

    await this.insertPremiumAudit('admin-update-settings', actorUserId, merged);
    await this.reconcile('premium-admin-settings');
    return this.toPremiumSettings(data as PremiumSettingsRow);
  }

  async adminPremiumReorder(input: PremiumAdminReorderInput, actorUserId: string): Promise<SlotQueueSnapshot> {
    const waiting = await this.getPremiumQueueRows(['waiting', 'grace', 'ready', 'loading']);
    const fromIndex = waiting.findIndex((entry) => entry.id === input.entryId);
    if (fromIndex < 0) {
      throw new Error('Entrada premium nao encontrada.');
    }

    const clamped = Math.max(1, Math.min(input.toPosition, waiting.length));
    const [moved] = waiting.splice(fromIndex, 1);
    if (!moved) {
      throw new Error('Entrada premium nao encontrada.');
    }
    waiting.splice(clamped - 1, 0, moved);

    for (let index = 0; index < waiting.length; index += 1) {
      const item = waiting[index];
      if (!item) continue;
      await this.client.from('premium_queue_entries').update({ position: index + 1 }).eq('id', item.id);
    }

    await this.insertPremiumAudit('admin-reorder', actorUserId, input);
    await this.reconcile('premium-admin-reorder');
    return this.getSnapshot();
  }

  async adminPremiumRemove(input: PremiumAdminRemoveInput, actorUserId: string): Promise<SlotQueueSnapshot> {
    const { data, error } = await this.client
      .from('premium_queue_entries')
      .select('*')
      .eq('id', input.entryId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return this.getSnapshot();

    const entry = data as PremiumQueueEntryRow;

    if (entry.status === 'active') {
      await this.adminPremiumEndSession({ reason: 'removed-by-admin', refundPoints: false }, actorUserId);
      return this.getSnapshot();
    }

    await this.client.from('premium_queue_entries').update({
      status: 'cancelled',
      cancelled_at: new Date().toISOString(),
      last_skip_reason: 'removed-by-admin'
    }).eq('id', entry.id);

    if (input.releaseReservation) {
      await this.client.rpc('premium_release_reservation', {
        p_entry_id: entry.id,
        p_actor_user_id: actorUserId,
        p_reason: 'removed_by_admin'
      });
    }

    await this.resequencePremiumQueue();
    await this.insertPremiumAudit('admin-remove-entry', actorUserId, input);
    await this.reconcile('premium-admin-remove');
    return this.getSnapshot();
  }

  async adminPremiumReleaseReservation(entryId: string, actorUserId: string): Promise<SlotQueueSnapshot> {
    const { error } = await this.client.rpc('premium_release_reservation', {
      p_entry_id: entryId,
      p_actor_user_id: actorUserId,
      p_reason: 'released_by_admin'
    });

    if (error) {
      throw new Error(error.message);
    }

    await this.insertPremiumAudit('admin-release-reservation', actorUserId, { entryId });
    await this.reconcile('premium-admin-release-reservation');
    return this.getSnapshot();
  }

  async adminPremiumAddUser(input: PremiumAdminAddUserInput, actorUserId: string): Promise<SlotQueueSnapshot> {
    const { error } = await this.client.rpc('premium_queue_join', {
      p_user_id: input.userId,
      p_idempotency_key: input.idempotencyKey
    });

    if (error) {
      throw new Error(error.message);
    }

    await this.insertPremiumAudit('admin-add-user', actorUserId, input);
    await this.reconcile('premium-admin-add-user');
    return this.getSnapshot();
  }

  async adminPremiumStartSession(input: PremiumAdminStartSessionInput, actorUserId: string): Promise<SlotQueueSnapshot> {
    const started = await this.tryActivatePremiumEntry(input.entryId, actorUserId, 'admin-manual-start');
    if (!started) {
      throw new Error('Nao foi possivel iniciar sessao premium para a entrada selecionada.');
    }

    await this.insertPremiumAudit('admin-start-session', actorUserId, input);
    await this.reconcile('premium-admin-start-session');
    return this.getSnapshot();
  }

  async adminPremiumEndSession(input: PremiumAdminEndSessionInput, actorUserId: string): Promise<SlotQueueSnapshot> {
    const active = await this.getActivePremiumSession();
    const refundAmount = input.refundPoints ? Math.max(0, active?.cost_points ?? 0) : 0;

    const { error } = await this.client.rpc('premium_complete_active_session', {
      p_end_reason: input.reason,
      p_end_early: true,
      p_actor_user_id: actorUserId,
      p_refund_points: refundAmount
    });

    if (error) {
      throw new Error(error.message);
    }

    await this.clearSlotState(PREMIUM_SLOT_ID, input.reason);
    await this.insertPremiumAudit('admin-end-session', actorUserId, input);
    await this.reconcile('premium-admin-end-session');
    return this.getSnapshot();
  }

  async adminPremiumRefund(input: PremiumAdminRefundInput, actorUserId: string): Promise<SlotQueueSnapshot> {
    const { error } = await this.client.rpc('premium_refund_session_points', {
      p_session_id: input.sessionId,
      p_actor_user_id: actorUserId,
      p_amount_points: input.amountPoints,
      p_reason: input.reason
    });

    if (error) {
      throw new Error(error.message);
    }

    await this.insertPremiumAudit('admin-refund-points', actorUserId, input);
    await this.reconcile('premium-admin-refund');
    return this.getSnapshot();
  }

  async adminPremiumAdjustRemaining(input: PremiumAdminAdjustRemainingInput, actorUserId: string): Promise<SlotQueueSnapshot> {
    const { data, error } = await this.client
      .from('premium_sessions')
      .select('*')
      .eq('id', input.sessionId)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      throw new Error('Sessao premium nao encontrada para ajuste de tempo.');
    }

    const now = Date.now();
    const nextRemaining = Math.max(0, Math.floor(input.remainingSeconds));
    const endsAt = new Date(now + nextRemaining * 1000).toISOString();

    const { error: updateError } = await this.client
      .from('premium_sessions')
      .update({
        ends_at: endsAt,
        remaining_seconds: nextRemaining
      })
      .eq('id', input.sessionId);

    if (updateError) {
      throw new Error(updateError.message);
    }

    await this.client
      .from('slot_queue_state')
      .update({
        ends_at: endsAt,
        next_rotation_at: endsAt,
        last_changed_at: new Date(now).toISOString()
      })
      .eq('slot_id', PREMIUM_SLOT_ID);

    await this.insertPremiumAudit('admin-adjust-remaining', actorUserId, input);
    await this.reconcile('premium-admin-adjust-remaining');
    return this.getSnapshot();
  }

  private async reconcilePremium(reason: string): Promise<void> {
    const settings = await this.getPremiumSettingsRow();

    if (!settings.enabled) {
      return;
    }

    await this.client.rpc('premium_release_orphan_reservations');

    const activeSession = await this.getActivePremiumSession();
    if (activeSession) {
      const now = Date.now();
      const endsAtMs = toMillis(activeSession.ends_at);
      const remainingSeconds = Math.max(0, Math.floor((endsAtMs - now) / 1000));

      await this.client
        .from('premium_sessions')
        .update({ remaining_seconds: remainingSeconds })
        .eq('id', activeSession.id);

      await this.client.from('slot_queue_state').upsert({
        slot_id: PREMIUM_SLOT_ID,
        status: 'active',
        current_user_id: activeSession.user_id,
        current_queue_entry_id: activeSession.queue_entry_id,
        current_channel_slug: await this.resolvePremiumChannelSlug(activeSession.user_id),
        started_at: activeSession.started_at,
        ends_at: activeSession.ends_at,
        is_transitioning: false,
        loading_started_at: null,
        last_changed_at: new Date().toISOString(),
        next_rotation_at: activeSession.ends_at,
        is_closed: false
      });

      if (remainingSeconds <= 0) {
        await this.client.rpc('premium_complete_active_session', {
          p_end_reason: PREMIUM_SESSION_END_REASON_TIMEOUT,
          p_end_early: false,
          p_actor_user_id: null,
          p_refund_points: 0
        });
        await this.clearSlotState(PREMIUM_SLOT_ID, PREMIUM_SESSION_END_REASON_TIMEOUT);
      }

      return;
    }

    const waiting = await this.getPremiumQueueRows(['waiting', 'grace', 'ready', 'loading']);
    if (waiting.length === 0) {
      await this.markSlotWaiting(PREMIUM_SLOT_ID);
      return;
    }

    const first = waiting[0];
    if (!first) {
      await this.markSlotWaiting(PREMIUM_SLOT_ID);
      return;
    }

    const eligibility = await this.evaluatePremiumEligibility(first.user_id, settings, true);

    if (eligibility.isEligible) {
      await this.tryActivatePremiumEntry(first.id, null, reason);
      return;
    }

    const nowIso = new Date().toISOString();
    const deadlineMs = toMillis(first.eligibility_deadline_at);
    if (!deadlineMs) {
      await this.client
        .from('premium_queue_entries')
        .update({
          status: 'grace',
          eligibility_deadline_at: new Date(Date.now() + settings.eligibility_grace_seconds * 1000).toISOString(),
          last_skip_reason: eligibility.reason
        })
        .eq('id', first.id);
      return;
    }

    if (Date.now() <= deadlineMs) {
      return;
    }

    if (settings.ineligible_policy === 'SKIP_AND_KEEP') {
      await this.client
        .from('premium_queue_entries')
        .update({
          status: 'grace',
          skip_count: first.skip_count + 1,
          last_skip_reason: eligibility.reason,
          eligibility_deadline_at: new Date(Date.now() + settings.eligibility_grace_seconds * 1000).toISOString()
        })
        .eq('id', first.id);
    } else if (settings.ineligible_policy === 'SKIP_AND_MOVE_TO_END') {
      const maxPosition = waiting.reduce((max, item) => Math.max(max, item.position), 0);
      await this.client
        .from('premium_queue_entries')
        .update({
          status: 'waiting',
          position: maxPosition + 1,
          skip_count: first.skip_count + 1,
          last_skip_reason: eligibility.reason,
          eligibility_deadline_at: null
        })
        .eq('id', first.id);
      await this.resequencePremiumQueue();
    } else {
      await this.client
        .from('premium_queue_entries')
        .update({
          status: 'skipped',
          cancelled_at: nowIso,
          skip_count: first.skip_count + 1,
          last_skip_reason: eligibility.reason
        })
        .eq('id', first.id);

      await this.client.rpc('premium_release_reservation', {
        p_entry_id: first.id,
        p_actor_user_id: null,
        p_reason: 'ineligible_remove'
      });
      await this.resequencePremiumQueue();
    }
  }

  private async tryActivatePremiumEntry(entryId: string, actorUserId: string | null, reason: string): Promise<boolean> {
    const settings = await this.getPremiumSettingsRow();
    const { data, error } = await this.client
      .from('premium_queue_entries')
      .select('*')
      .eq('id', entryId)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      return false;
    }

    const entry = data as PremiumQueueEntryRow;
    if (!['waiting', 'grace', 'ready', 'loading'].includes(entry.status)) {
      return false;
    }

    const eligibility = await this.evaluatePremiumEligibility(entry.user_id, settings, true);
    if (!eligibility.isEligible || !eligibility.channelSlug) {
      return false;
    }

    const channelSlug = normalizeChannelSlug(eligibility.channelSlug);
    const nowIso = new Date().toISOString();

    await this.client.from('premium_queue_entries').update({
      status: 'loading',
      eligibility_deadline_at: null,
      last_skip_reason: null
    }).eq('id', entry.id);

    await this.client.from('slot_queue_state').upsert({
      slot_id: PREMIUM_SLOT_ID,
      status: 'loading',
      current_user_id: entry.user_id,
      current_queue_entry_id: entry.id,
      current_channel_slug: channelSlug,
      started_at: null,
      ends_at: null,
      is_transitioning: true,
      loading_started_at: nowIso,
      last_changed_at: nowIso,
      next_rotation_at: null,
      is_closed: false
    });

    try {
      const live = this.liveManager.getBySlot(PREMIUM_SLOT_ID);
      const currentSlug = live?.channel ? normalizeChannelSlug(live.channel) : null;
      if (currentSlug !== channelSlug) {
        await this.liveManager.updateConfig(PREMIUM_SLOT_ID, { channel: channelSlug });
      }

      await this.liveManager.requestLoad(PREMIUM_SLOT_ID);
      const loaded = await this.validatePlayerLoad(PREMIUM_SLOT_ID, channelSlug);
      if (!loaded) {
        await this.client.from('premium_queue_entries').update({
          status: 'waiting',
          skip_count: entry.skip_count + 1,
          last_skip_reason: 'player_load_failed'
        }).eq('id', entry.id);
        await this.resequencePremiumQueue();
        return false;
      }

      const { data: sessionData, error: activateError } = await this.client.rpc('premium_activate_session', {
        p_queue_entry_id: entry.id,
        p_actor_user_id: actorUserId
      });

      if (activateError) {
        throw new Error(activateError.message);
      }

      const startedAt = (sessionData as { startedAt?: string }).startedAt ?? nowIso;
      const endsAt = (sessionData as { endsAt?: string }).endsAt ?? new Date(Date.now() + settings.duration_seconds * 1000).toISOString();

      await this.client.from('slot_queue_state').upsert({
        slot_id: PREMIUM_SLOT_ID,
        status: 'active',
        current_user_id: entry.user_id,
        current_queue_entry_id: entry.id,
        current_channel_slug: channelSlug,
        started_at: startedAt,
        ends_at: endsAt,
        is_transitioning: false,
        loading_started_at: null,
        last_changed_at: new Date().toISOString(),
        next_rotation_at: endsAt,
        is_closed: false
      });

      await this.insertPremiumAudit('premium-session-activated', actorUserId, {
        entryId,
        userId: entry.user_id,
        reason
      });

      return true;
    } finally {
      await this.client
        .from('slot_queue_state')
        .update({
          is_transitioning: false,
          loading_started_at: null
        })
        .eq('slot_id', PREMIUM_SLOT_ID);
    }
  }

  private async evaluatePremiumEligibility(
    userId: string,
    settings: PremiumSettingsRow,
    activationPhase: boolean
  ): Promise<{ isEligible: boolean; reason: string | null; channelSlug: string | null }> {
    const [{ data: profileData }, { data: statusData }, { data: pointsData }] = await Promise.all([
      this.client.from('profiles').select('id,status').eq('id', userId).maybeSingle(),
      this.client
        .from('auto_slot_client_status')
        .select('rotation_channel_slug,is_live,status_checked,playback_available,blocked,removed,last_heartbeat_at')
        .eq('user_id', userId)
        .maybeSingle(),
      this.client
        .from('user_points_state')
        .select('total_points,reserved_points,last_heartbeat_at,active_session_id')
        .eq('user_id', userId)
        .maybeSingle()
    ]);

    const profile = profileData as { status?: string } | null;
    const status = statusData as {
      rotation_channel_slug?: string | null;
      is_live?: boolean;
      status_checked?: boolean;
      playback_available?: boolean;
      blocked?: boolean;
      removed?: boolean;
      last_heartbeat_at?: string | null;
    } | null;
    const points = pointsData as PointStateRow | null;

    if (!profile || profile.status !== 'approved') {
      return { isEligible: false, reason: 'account_not_approved', channelSlug: null };
    }

    if (settings.require_app_online) {
      const heartbeat = points?.last_heartbeat_at ?? null;
      const isFresh = heartbeat ? Date.now() - toMillis(heartbeat) <= 60_000 : false;
      const hasSession = Boolean(points?.active_session_id);
      if (!isFresh || !hasSession) {
        return { isEligible: false, reason: 'app_offline_or_heartbeat_expired', channelSlug: null };
      }
    }

    const channelSlug = status?.rotation_channel_slug ? normalizeChannelSlug(status.rotation_channel_slug) : null;
    if (!channelSlug) {
      return { isEligible: false, reason: 'channel_missing', channelSlug: null };
    }

    if (activationPhase && settings.require_live_online_at_activation) {
      if (!status?.status_checked || !status?.is_live || !status?.playback_available || status?.blocked || status?.removed) {
        return { isEligible: false, reason: 'live_not_eligible_at_activation', channelSlug };
      }
    }

    return { isEligible: true, reason: null, channelSlug };
  }

  private async getPremiumSettingsRow(): Promise<PremiumSettingsRow> {
    const { data, error } = await this.client
      .from('premium_slot_settings')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    const fallback: PremiumSettingsRow = {
      id: 1,
      enabled: true,
      slot_id: PREMIUM_SLOT_ID,
      entry_cost_points: 5000,
      duration_seconds: 28800,
      max_queue_entries_per_user: 1,
      max_queue_size: 500,
      require_app_online: true,
      require_live_online_at_activation: true,
      eligibility_grace_seconds: 300,
      ineligible_policy: 'SKIP_AND_MOVE_TO_END',
      offline_grace_seconds: 300,
      offline_policy: 'CONTINUE_COUNTDOWN',
      updated_by: null,
      updated_at: new Date().toISOString()
    };

    return (data as PremiumSettingsRow | null) ?? fallback;
  }

  private async getUserPointsSummaryState(userId: string): Promise<{ totalPoints: number; reservedPoints: number; availablePoints: number }> {
    const { data, error } = await this.client.rpc('points_get_state', {
      p_user_id: userId
    });

    if (error) {
      throw new Error(error.message);
    }

    const payload = (data ?? {}) as { totalPoints?: unknown; reservedPoints?: unknown };
    return buildUserPointsSummary(payload.totalPoints ?? 0, payload.reservedPoints ?? 0);
  }

  private mapPremiumJoinError(message: string): Error {
    const normalized = message.toLowerCase();

    if (normalized.includes('saldo')) {
      return new Error('INSUFFICIENT_POINTS');
    }

    if (normalized.includes('ja participa') || normalized.includes('ja ocupa')) {
      return new Error('ALREADY_IN_PREMIUM_QUEUE');
    }

    if (normalized.includes('slot premium')) {
      return new Error('INVALID_PREMIUM_SLOT');
    }

    if (
      normalized.includes('app offline') ||
      normalized.includes('heartbeat') ||
      normalized.includes('canal nao configurado') ||
      normalized.includes('rotacao precisa estar on')
    ) {
      return new Error('KICK_OFFLINE');
    }

    if (normalized.includes('sessao nao encontrada')) {
      return new Error('NOT_AUTHENTICATED');
    }

    return new Error(message);
  }

  private async getPremiumQueueRows(
    statuses: Array<PremiumQueueEntryRow['status']>
  ): Promise<PremiumQueueEntryRow[]> {
    const { data, error } = await this.client
      .from('premium_queue_entries')
      .select('*')
      .in('status', statuses)
      .order('position', { ascending: true })
      .order('joined_at', { ascending: true });

    if (error) {
      throw new Error(error.message);
    }

    return (data as PremiumQueueEntryRow[] | null) ?? [];
  }

  private async getActivePremiumSession(): Promise<PremiumSessionRow | null> {
    const { data, error } = await this.client
      .from('premium_sessions')
      .select('*')
      .eq('status', 'active')
      .order('started_at', { ascending: true })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    return (data as PremiumSessionRow | null) ?? null;
  }

  private async resolvePremiumChannelSlug(userId: string): Promise<string | null> {
    const { data, error } = await this.client
      .from('auto_slot_client_status')
      .select('rotation_channel_slug')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      return null;
    }

    const value = (data as { rotation_channel_slug?: string | null } | null)?.rotation_channel_slug ?? null;
    return value ? normalizeChannelSlug(value) : null;
  }

  private async resequencePremiumQueue(): Promise<void> {
    const rows = await this.getPremiumQueueRows(['waiting', 'grace', 'ready', 'loading']);
    for (let index = 0; index < rows.length; index += 1) {
      const row = rows[index];
      if (!row) continue;
      await this.client.from('premium_queue_entries').update({ position: index + 1 }).eq('id', row.id);
    }
  }

  private toPremiumSettings(row: PremiumSettingsRow): PremiumSlotSettings {
    return {
      enabled: row.enabled,
      slotId: row.slot_id,
      entryCostPoints: row.entry_cost_points,
      durationSeconds: row.duration_seconds,
      maxQueueEntriesPerUser: row.max_queue_entries_per_user,
      maxQueueSize: row.max_queue_size,
      requireAppOnline: row.require_app_online,
      requireLiveOnlineAtActivation: row.require_live_online_at_activation,
      eligibilityGraceSeconds: row.eligibility_grace_seconds,
      ineligiblePolicy: row.ineligible_policy,
      offlineGraceSeconds: row.offline_grace_seconds,
      offlinePolicy: row.offline_policy,
      updatedAt: row.updated_at,
      updatedBy: row.updated_by
    };
  }

  private async insertPremiumAudit(action: string, actorUserId: string | null, payload: Record<string, unknown>): Promise<void> {
    await this.client.from('app_logs').insert({
      level: 'info',
      scope: 'premium-slot-admin',
      message: action,
      meta: {
        actorUserId,
        ...payload
      }
    });
  }

  private async saveSnapshot(snapshot: SlotQueueSnapshot): Promise<void> {
    await this.client.from('slot_queue_snapshot').upsert({
      id: 1,
      generated_at: snapshot.generatedAt,
      snapshot,
      manager_instance_id: this.instanceId,
      manager_lease_until: new Date(Date.now() + LEASE_MS).toISOString(),
      updated_at: new Date().toISOString()
    });
  }

  private defaultSlotState(slotId: number): SlotQueueStateRow {
    return {
      slot_id: slotId,
      status: 'empty',
      current_user_id: null,
      current_queue_entry_id: null,
      current_channel_slug: null,
      started_at: null,
      ends_at: null,
      is_transitioning: false,
      loading_started_at: null,
      last_changed_at: null,
      next_rotation_at: null,
      is_closed: false,
      updated_at: new Date().toISOString()
    };
  }
}