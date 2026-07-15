import type {
  AdminUsersPresenceResponse,
  AutoSlotClientStatus,
  ConnectedKickChannel,
  ConnectedKickChannelsPayload,
  AutoSlotClientStatusInput,
  AutoSlotGlobalConfig,
  ConnectedRotationUser,
  RotationSnapshot
} from '@streamlurk/shared';
import { AdminUsersPresenceResponseSchema } from '@streamlurk/shared';
import { parseAutomaticQueue } from '@streamlurk/shared';

import { normalizeKickChannel } from '../live/normalizeKickChannel';
import { hasRequiredKickScopes } from '../kick/kickScopes';

import { getSupabaseAdminClient } from './supabaseClient';

interface AutoSlotConfigRow {
  id: number;
  enabled: boolean;
  queue_source_mode?: 'CONNECTED_USERS' | 'REGISTERED_KICK_USERS' | 'MANUAL' | null;
  fill_empty_slots: boolean;
  auto_switch: boolean;
  skip_offline: boolean;
  requeue_at_end: boolean;
  no_repeat_before_hours_enabled: boolean;
  no_repeat_before_hours: number;
  duration_hours: number;
  duration_minutes: number;
  global_queue: string[];
  favorites: string[];
  updated_at: string;
  updated_by: string | null;
}

interface AutoSlotClientStatusRow {
  user_id: string;
  email: string;
  display_name: string | null;
  app_version: string;
  total_slots: number;
  occupied_slots: number;
  slot_channels: Record<string, string | null>;
  last_seen_at: string;
  is_online: boolean;
  app_connected?: boolean;
  connected_at?: string;
  rotation_enabled?: boolean;
  rotation_channel_slug?: string | null;
  last_heartbeat_at?: string | null;
  status_checked?: boolean;
  is_live?: boolean;
  playback_available?: boolean;
  blocked?: boolean;
  removed?: boolean;
  last_kick_check_at?: string | null;
  assigned_slot_id?: number | null;
  last_assigned_at?: string | null;
  rotation_count?: number;
  error_code?: string | null;
  error_message?: string | null;
  title?: string | null;
  category?: string | null;
  thumbnail?: string | null;
  viewers?: number | null;
  updated_at?: string;
}

interface ProfileRow {
  id: string;
  status: 'pending' | 'approved' | 'blocked' | string;
  blocked_reason?: string | null;
}

interface KickAccountRow {
  profile_id: string;
  kick_user_id: string | null;
  kick_username: string | null;
  kick_channel_id?: string | null;
  kick_channel_slug?: string | null;
  granted_scopes?: string[] | null;
  reauthorization_required?: boolean | null;
  reauthorization_reason?: string | null;
}

interface ResolveLoggedUserKickChannelInput {
  kickChannelName?: string | null;
  kickUsername?: string | null;
  kickChannelUrl?: string | null;
}

interface ResolveLoggedUserKickChannelResult {
  channelName: string | null;
  status: 'CONFIGURED' | 'UNCONFIGURED';
}

function normalizeKickChannelName(value: string | null | undefined): string {
  if (!value) return '';

  return value
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?kick\.com\//, '')
    .replace(/^@/, '')
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
    .split('/')[0] ?? '';
}

function resolveLoggedUserKickChannel(user: ResolveLoggedUserKickChannelInput): ResolveLoggedUserKickChannelResult {
  const rawChannel = user.kickChannelName || user.kickUsername || user.kickChannelUrl;
  const normalizedChannel = normalizeKickChannelName(rawChannel);

  if (!normalizedChannel) {
    return {
      channelName: null,
      status: 'UNCONFIGURED'
    };
  }

  return {
    channelName: normalizedChannel,
    status: 'CONFIGURED'
  };
}

function getRecordValue(record: Record<string, unknown>, key: string): unknown {
  return key in record ? record[key] : undefined;
}

function resolveKickChannelFromConnectedAccounts(value: unknown): string {
  if (!value) return '';

  const accounts = Array.isArray(value) ? value : [value];
  for (const account of accounts) {
    if (!account || typeof account !== 'object') continue;
    const record = account as Record<string, unknown>;
    const platform = String(record.platform ?? record.provider ?? '').toLowerCase();
    if (platform && platform !== 'kick') continue;

    const normalized = normalizeKickChannelName(
      String(
        record.kickChannelName ??
          record.kickUsername ??
          record.kickChannelUrl ??
          record.kick_channel ??
          record.kick_username ??
          record.platformUsername ??
          record.channelName ??
          record.username ??
          ''
      )
    );

    if (normalized) {
      return normalized;
    }
  }

  return '';
}

function resolveKickChannelFromUser(user: Record<string, unknown>): string {
  const candidates = [
    getRecordValue(user, 'kickChannelName'),
    getRecordValue(user, 'kickUsername'),
    getRecordValue(user, 'kickChannelUrl'),
    getRecordValue(user, 'kick_channel'),
    getRecordValue(user, 'kick_username'),
    getRecordValue(user, 'platformUsername'),
    getRecordValue(user, 'channelName'),
    getRecordValue(user, 'rotation_channel_slug'),
    getRecordValue(user, 'kick_username')
  ];

  for (const value of candidates) {
    const normalized = normalizeKickChannelName(typeof value === 'string' ? value : String(value ?? ''));
    if (normalized) {
      return normalized;
    }
  }

  const fromConnectedAccounts = resolveKickChannelFromConnectedAccounts(getRecordValue(user, 'connectedAccounts'));
  if (fromConnectedAccounts) {
    return fromConnectedAccounts;
  }

  const fromConnectedAccountsSnake = resolveKickChannelFromConnectedAccounts(getRecordValue(user, 'connected_accounts'));
  if (fromConnectedAccountsSnake) {
    return fromConnectedAccountsSnake;
  }

  return '';
}

function buildAutomaticQueueText(channels: string[]): string {
  return channels.join('\n');
}

interface RotationSnapshotRow {
  id: number;
  generated_at: string;
  connected_users: number;
  rotation_enabled_users: number;
  eligible_online_users: number;
  queued_users: number;
  active_slots: unknown;
  queue: unknown;
  users: unknown;
  manager_instance_id: string | null;
  manager_lease_until: string | null;
}

interface SlotQueueStateAssignmentRow {
  slot_id: number;
  current_user_id: string | null;
  current_channel_slug: string | null;
  status: 'empty' | 'waiting' | 'loading' | 'active' | 'closed' | string;
}

export interface QueueControlledSlotAssignment {
  slotId: number;
  userId: string;
  channelSlug: string;
}

const DEFAULT_CONFIG: AutoSlotGlobalConfig = {
  enabled: false,
  queueSourceMode: 'CONNECTED_USERS',
  fillEmptySlots: true,
  autoSwitch: true,
  skipOffline: true,
  requeueAtEnd: true,
  noRepeatBeforeHoursEnabled: false,
  noRepeatBeforeHours: 4,
  durationHours: 1,
  durationMinutes: 0,
  globalQueue: [],
  favorites: [],
  updatedAt: null,
  updatedBy: null
};

const SUPABASE_TRANSIENT_RETRY_DELAYS_MS = [400, 900, 1600];
const SUPABASE_TRANSIENT_TIMEOUT_MS = 8_000;

export class SupabaseAutoSlotService {
  private readonly client = getSupabaseAdminClient();
  private readonly configListeners = new Set<(config: AutoSlotGlobalConfig) => void>();
  private readonly connectedKickChannelsListeners = new Set<(payload: ConnectedKickChannelsPayload) => void>();
  private readonly statusListeners = new Set<(status: AutoSlotClientStatus) => void>();
  private readonly snapshotListeners = new Set<(snapshot: RotationSnapshot) => void>();
  private readonly presenceListeners = new Set<() => void>();
  private synchronizeConnectedKickChannelsPromise: Promise<ConnectedKickChannelsPayload> | null = null;
  private snapshotTableUnavailable = false;
  private localSnapshot: RotationSnapshot = {
    generatedAt: new Date().toISOString(),
    connectedUsers: 0,
    eligibleOnlineUsers: 0,
    queuedUsers: 0,
    activeSlots: [],
    queue: [],
    users: []
  };
  private localLeaseOwner: string | null = null;
  private localLeaseUntil: string | null = null;
  private hasStarted = false;

  private async withTimeout<T>(promise: Promise<T>, operation: string): Promise<T> {
    let timeoutHandle: NodeJS.Timeout | null = null;
    const timeoutPromise = new Promise<T>((_, reject) => {
      timeoutHandle = setTimeout(() => {
        reject(new Error(`${operation}: timeout`));
      }, SUPABASE_TRANSIENT_TIMEOUT_MS);
    });

    try {
      return await Promise.race([promise, timeoutPromise]);
    } finally {
      if (timeoutHandle) {
        clearTimeout(timeoutHandle);
      }
    }
  }

  private async retryTransient<T>(operation: string, task: () => Promise<T>): Promise<T> {
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= SUPABASE_TRANSIENT_RETRY_DELAYS_MS.length; attempt += 1) {
      try {
        return await this.withTimeout(task(), operation);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error ?? '');
        if (!this.isTransientPresenceError(message)) {
          throw error;
        }

        lastError = error;
        const delay = SUPABASE_TRANSIENT_RETRY_DELAYS_MS[Math.min(attempt, SUPABASE_TRANSIENT_RETRY_DELAYS_MS.length - 1)] ?? 400;
        if (attempt < SUPABASE_TRANSIENT_RETRY_DELAYS_MS.length) {
          console.warn(`[AUTO_SLOTS] transient ${operation}; retry=${attempt + 1} delayMs=${delay}`);
          await new Promise((resolve) => setTimeout(resolve, delay));
        }
      }
    }

    throw lastError instanceof Error ? lastError : new Error(`${operation}: transient failure`);
  }

  start(): void {
    if (this.hasStarted) return;
    this.hasStarted = true;

    this.client
      .channel('public:auto_slot_global_config')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auto_slot_global_config' }, (payload) => {
        const row = payload.new as AutoSlotConfigRow | undefined;
        if (!row) return;
        const config = this.toConfig(row);
        for (const listener of this.configListeners) {
          listener(config);
        }
      })
      .subscribe();

    this.client
      .channel('public:auto_slot_client_status')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auto_slot_client_status' }, (payload) => {
        const row = payload.new as AutoSlotClientStatusRow | undefined;
        if (!row) return;
        const status = this.toClientStatus(row);
        for (const listener of this.statusListeners) {
          listener(status);
        }

        void this.handleConnectedKickUsersChanged('auto_slot_client_status');
      })
      .subscribe();

    this.client
      .channel('public:profiles')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, () => {
        void this.handleConnectedKickUsersChanged('profiles');
      })
      .subscribe();

    this.client
      .channel('public:kick_accounts')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'kick_accounts' }, () => {
        void this.handleConnectedKickUsersChanged('kick_accounts');
      })
      .subscribe();

    this.client
      .channel('public:auto_slot_rotation_snapshot')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'auto_slot_rotation_snapshot' }, (payload) => {
        const row = payload.new as RotationSnapshotRow | undefined;
        if (!row) return;
        const snapshot = this.toRotationSnapshot(row);
        for (const listener of this.snapshotListeners) {
          listener(snapshot);
        }
        this.broadcastPresenceChange();
      })
      .subscribe();

    this.client
      .channel('public:user_points_state')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'user_points_state' }, () => {
        this.broadcastPresenceChange();
      })
      .subscribe();

    this.client
      .channel('public:slot_queue_state')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'slot_queue_state' }, () => {
        this.broadcastPresenceChange();
      })
      .subscribe();

    void this.handleConnectedKickUsersChanged('startup');
  }

  onUsersPresenceChanged(callback: () => void): () => void {
    this.presenceListeners.add(callback);
    return () => this.presenceListeners.delete(callback);
  }

  onConnectedKickChannelsChanged(callback: (payload: ConnectedKickChannelsPayload) => void): () => void {
    this.connectedKickChannelsListeners.add(callback);
    return () => this.connectedKickChannelsListeners.delete(callback);
  }

  async getConnectedKickChannels(): Promise<ConnectedKickChannelsPayload> {
    const users = await this.retryTransient('listConnectedRotationUsers', () => this.listConnectedRotationUsers()).catch((error) => {
      const message = error instanceof Error ? error.message : String(error ?? '');
      console.warn(`[AUTO_SLOTS] fallback empty channels due to connectivity issue: ${message}`);
      return [] as ConnectedRotationUser[];
    });
    const connectedUsers = users.filter((user) => user.appConnected && user.heartbeatValid && user.isApproved && !user.isBlocked && !user.isSuspended);

    const channels: ConnectedKickChannel[] = [];
    const seen = new Set<string>();

    console.warn(`[AUTO_LIST] connectedUsers=${connectedUsers.length}`);

    for (const user of connectedUsers) {
      if (user.reauthorizationRequired || user.scopesValid === false) {
        console.warn(`[KICK_ELIGIBILITY] user=${user.userId} excluded=missing_scopes`);
        await this.markKickReauthorizationRequired(user.userId, 'missing_scopes');
        continue;
      }

      const channelName = resolveKickChannelFromUser({
        kickChannelName: user.kickChannelName,
        kickUsername: user.kickChannelName,
        kickChannelUrl: user.kickChannelUrl,
        channelName: user.channelSlug
      });

      if (!channelName) {
        console.warn(`[AUTO_LIST] user=${user.userId} excluded=kick_channel_missing`);
        continue;
      }

      if (seen.has(channelName)) {
        continue;
      }

      seen.add(channelName);
      channels.push({
        userId: user.userId,
        username: user.username,
        channelName
      });
      console.warn(`[KICK_ELIGIBILITY] user=${user.userId} eligible=true`);
      console.warn(`[AUTO_LIST] channel user=${user.userId} name=${channelName}`);
    }

    channels.sort((left, right) => {
      const byChannel = left.channelName.localeCompare(right.channelName);
      if (byChannel !== 0) return byChannel;
      return left.userId.localeCompare(right.userId);
    });

    const queueText = buildAutomaticQueueText(channels.map((item) => item.channelName));
    console.warn(`[AUTO_LIST] uniqueChannels=${channels.length}`);
    console.warn(`[AUTO_LIST] queueTextLines=${channels.length}`);

    return {
      channels,
      queueText,
      total: channels.length,
      source: 'CONNECTED_USERS'
    };
  }

  async getRegisteredKickChannels(): Promise<ConnectedKickChannelsPayload> {
    return this.getConnectedKickChannels();
  }

  async syncConnectedKickChannels(actorUserId: string | null): Promise<ConnectedKickChannelsPayload> {
    return this.synchronizeConnectedKickChannels(actorUserId, true);
  }

  async syncRegisteredKickChannels(actorUserId: string | null): Promise<ConnectedKickChannelsPayload> {
    return this.syncConnectedKickChannels(actorUserId);
  }

  async getUsersPresence(): Promise<AdminUsersPresenceResponse> {
    try {
      const { data, error } = await this.client.rpc('admin_get_users_presences');

      if (error) {
        if (this.isTransientPresenceError(error.message)) {
          console.warn(`[ADMIN_PRESENCE] fallback due to transient error: ${error.message}`);
          return this.emptyUsersPresenceResponse();
        }

        throw new Error(error.message);
      }

      const normalized = this.normalizeAdminUsersPresencePayload(data);
      return AdminUsersPresenceResponseSchema.parse(normalized);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? '');
      if (this.isTransientPresenceError(message)) {
        console.warn(`[ADMIN_PRESENCE] fallback due to thrown exception: ${message}`);
        return this.emptyUsersPresenceResponse();
      }

      throw error;
    }
  }

  private isTransientPresenceError(message: string): boolean {
    const lower = message.toLowerCase();
    return (
      lower.includes('schema cache') ||
      lower.includes('could not query the database') ||
      lower.includes('retrying') ||
      lower.includes('timeout') ||
      lower.includes('timed out') ||
      lower.includes('connection') ||
      lower.includes('fetch') ||
      lower.includes('network')
    );
  }

  private emptyUsersPresenceResponse(): AdminUsersPresenceResponse {
    const now = new Date().toISOString();
    return {
      summary: {
        totalUsers: 0,
        onlineUsers: 0,
        reconnectingUsers: 0,
        offlineUsers: 0,
        liveOnlineUsers: 0,
        connectedUsers: 0,
        heartbeatIntervalSeconds: 30,
        reconnectingAfterSeconds: 90,
        offlineAfterSeconds: 300,
        generatedAt: now
      },
      users: []
    };
  }

  async getGlobalConfig(): Promise<AutoSlotGlobalConfig> {
    const { data, error } = await this.client
      .from('auto_slot_global_config')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    if (!data) {
      const created = await this.updateGlobalConfig({}, null);
      return created;
    }

    return this.toConfig(data as AutoSlotConfigRow);
  }

  async updateGlobalConfig(input: Partial<AutoSlotGlobalConfig>, actorUserId: string | null): Promise<AutoSlotGlobalConfig> {
    const current = await this.getGlobalConfigOrDefault();
    const merged: AutoSlotGlobalConfig = {
      ...current,
      ...input,
      queueSourceMode:
        input.queueSourceMode === 'MANUAL'
          ? 'MANUAL'
          : input.queueSourceMode === 'CONNECTED_USERS' || input.queueSourceMode === 'REGISTERED_KICK_USERS'
            ? 'CONNECTED_USERS'
            : current.queueSourceMode,
      noRepeatBeforeHours: Math.max(1, Math.min(168, Math.floor(input.noRepeatBeforeHours ?? current.noRepeatBeforeHours))),
      durationHours: Math.max(0, Math.min(72, Math.floor(input.durationHours ?? current.durationHours))),
      durationMinutes: Math.max(0, Math.min(59, Math.floor(input.durationMinutes ?? current.durationMinutes))),
      globalQueue: parseAutomaticQueue((input.globalQueue ?? current.globalQueue ?? []).join('\n')),
      favorites: (input.favorites ?? current.favorites ?? []).map((item) => item.trim()).filter(Boolean)
    };

    const payload = {
      id: 1,
      enabled: merged.enabled,
      queue_source_mode: merged.queueSourceMode,
      fill_empty_slots: merged.fillEmptySlots,
      auto_switch: merged.autoSwitch,
      skip_offline: merged.skipOffline,
      requeue_at_end: merged.requeueAtEnd,
      no_repeat_before_hours_enabled: merged.noRepeatBeforeHoursEnabled,
      no_repeat_before_hours: merged.noRepeatBeforeHours,
      duration_hours: merged.durationHours,
      duration_minutes: merged.durationMinutes,
      global_queue: merged.globalQueue,
      favorites: merged.favorites,
      updated_by: actorUserId,
      updated_at: new Date().toISOString()
    };

    const data = await this.upsertGlobalConfigRow(payload);
    return this.toConfig(data);
  }

  async reportClientStatus(
    user: { userId: string; email: string; displayName: string | null },
    payload: AutoSlotClientStatusInput
  ): Promise<void> {
    const now = new Date().toISOString();
    const existing = await this.getClientStatusRow(user.userId).catch((error) => {
      const message = error instanceof Error ? error.message : String(error ?? '');
      if (this.isTransientPresenceError(message)) {
        console.warn(`[AUTO_SLOTS] transient getClientStatusRow failure: ${message}`);
        return null;
      }

      throw error;
    });
    const normalizedIncomingChannel = normalizeKickChannel(payload.rotationChannelSlug);
    const preservedChannel = normalizeKickChannel(existing?.rotation_channel_slug ?? null);
    const resolvedChannel = normalizedIncomingChannel ?? preservedChannel;

    try {
      await this.upsertClientStatus({
        user_id: user.userId,
        email: user.email,
        display_name: user.displayName,
        app_version: payload.appVersion,
        total_slots: payload.totalSlots,
        occupied_slots: payload.occupiedSlots,
        slot_channels: payload.slotChannels,
        rotation_channel_slug: resolvedChannel,
        last_heartbeat_at: payload.heartbeatAt,
        last_seen_at: now,
        is_online: true,
        app_connected: true,
        connected_at: existing?.connected_at ?? now,
        updated_at: now
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error ?? '');
      if (this.isTransientPresenceError(message)) {
        console.warn(`[AUTO_SLOTS] transient upsertClientStatus failure: ${message}`);
        return;
      }

      throw error;
    }
  }

  private async getClientStatusRow(userId: string): Promise<AutoSlotClientStatusRow | null> {
    const { data, error } = await this.client
      .from('auto_slot_client_status')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) {
      throw new Error(error.message);
    }

    return (data as AutoSlotClientStatusRow | null) ?? null;
  }

  async listClientStatus(): Promise<AutoSlotClientStatus[]> {
    const { data, error } = await this.client
      .from('auto_slot_client_status')
      .select('*')
      .order('last_seen_at', { ascending: false })
      .limit(300);

    if (error) {
      throw new Error(error.message);
    }

    return (data ?? []).map((row) => this.toClientStatus(row as AutoSlotClientStatusRow));
  }

  async markOfflineByTimeout(timeoutMs: number): Promise<number> {
    const threshold = new Date(Date.now() - timeoutMs).toISOString();

    const { data, error } = await this.client
      .from('auto_slot_client_status')
      .update({
        is_online: false,
        app_connected: false,
        updated_at: new Date().toISOString()
      })
      .lt('last_seen_at', threshold)
      .eq('is_online', true)
      .select('user_id');

    if (error) {
      throw new Error(error.message);
    }

    return data?.length ?? 0;
  }

  async updateKickStatus(
    userId: string,
    patch: {
      statusChecked: boolean;
      isLive: boolean;
      playbackAvailable: boolean;
      blocked: boolean;
      removed: boolean;
      errorCode: string | null;
      errorMessage: string | null;
      title: string | null;
      category: string | null;
      thumbnail: string | null;
      viewers: number | null;
      lastKickCheckAt: string;
    }
  ): Promise<void> {
    await this.updateClientStatus(userId, {
        status_checked: patch.statusChecked,
        is_live: patch.isLive,
        playback_available: patch.playbackAvailable,
        blocked: patch.blocked,
        removed: patch.removed,
        error_code: patch.errorCode,
        error_message: patch.errorMessage,
        title: patch.title,
        category: patch.category,
        thumbnail: patch.thumbnail,
        viewers: patch.viewers,
        last_kick_check_at: patch.lastKickCheckAt,
        updated_at: new Date().toISOString()
      });
  }

  async setAssignedSlot(userId: string, slotId: number | null): Promise<void> {
    const now = new Date().toISOString();
    await this.updateClientStatus(userId, {
        assigned_slot_id: slotId,
        last_assigned_at: slotId ? now : null,
        updated_at: now
      });
  }

  async incrementRotationCount(userId: string): Promise<void> {
    const { data, error } = await this.client
      .from('auto_slot_client_status')
      .select('rotation_count')
      .eq('user_id', userId)
      .single();

    if (error) {
      if (this.extractMissingClientStatusColumn(error.message)) {
        return;
      }
      throw new Error(error.message);
    }

    const current = Math.max(0, Number(data?.rotation_count ?? 0));
    await this.updateClientStatus(userId, { rotation_count: current + 1, updated_at: new Date().toISOString() });
  }

  async listConnectedRotationUsers(): Promise<ConnectedRotationUser[]> {
    const rows = await this.retryTransient('query:auto_slot_client_status', async () => {
      const { data, error } = await this.client
        .from('auto_slot_client_status')
        .select('*')
        .order('last_seen_at', { ascending: false })
        .limit(500);

      if (error) {
        throw new Error(error.message);
      }

      return (data ?? []) as AutoSlotClientStatusRow[];
    });
    const userIds = rows.map((row) => row.user_id);

    const [profiles, kickAccounts] = await Promise.all([
      this.retryTransient('query:profiles', () => this.fetchProfilesByUserId(userIds)),
      this.retryTransient('query:kick_accounts', () => this.fetchKickAccountsByUserId(userIds))
    ]);

    return rows.map((row) =>
      this.toConnectedRotationUser(
        row,
        profiles.get(row.user_id) ?? null,
        kickAccounts.get(row.user_id) ?? null
      )
    );
  }

  private async fetchProfilesByUserId(userIds: string[]): Promise<Map<string, ProfileRow>> {
    const result = new Map<string, ProfileRow>();
    if (userIds.length === 0) {
      return result;
    }

    const { data, error } = await this.client
      .from('profiles')
      .select('id,status,blocked_reason')
      .in('id', userIds);

    if (error) {
      throw new Error(error.message);
    }

    for (const row of (data ?? []) as ProfileRow[]) {
      result.set(row.id, row);
    }

    return result;
  }

  private async fetchKickAccountsByUserId(userIds: string[]): Promise<Map<string, KickAccountRow>> {
    const result = new Map<string, KickAccountRow>();
    if (userIds.length === 0) {
      return result;
    }

    let data: unknown[] | null = null;

    const extended = await this.client
      .from('kick_accounts')
      .select('profile_id,kick_user_id,kick_username,kick_channel_id,kick_channel_slug,granted_scopes,reauthorization_required,reauthorization_reason')
      .in('profile_id', userIds);

    if (extended.error) {
      const fallback = await this.client
        .from('kick_accounts')
        .select('profile_id,kick_username')
        .in('profile_id', userIds);

      if (fallback.error) {
        throw new Error(fallback.error.message);
      }

      data = fallback.data as unknown[];
    } else {
      data = extended.data as unknown[];
    }

    for (const row of (data ?? []) as KickAccountRow[]) {
      result.set(row.profile_id, row);
    }

    return result;
  }

  async getRotationSnapshot(): Promise<RotationSnapshot> {
    if (this.snapshotTableUnavailable) {
      return this.localSnapshot;
    }

    const { data, error } = await this.client
      .from('auto_slot_rotation_snapshot')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      if (this.isMissingRotationSnapshotTable(error.message)) {
        this.snapshotTableUnavailable = true;
        return this.localSnapshot;
      }
      throw new Error(error.message);
    }

    if (!data) {
      const empty = this.emptySnapshot();
      await this.saveRotationSnapshot(empty, null, null);
      return empty;
    }

    const snapshot = this.toRotationSnapshot(data as RotationSnapshotRow);
    this.localSnapshot = snapshot;
    return snapshot;
  }

  async saveRotationSnapshot(
    snapshot: RotationSnapshot,
    managerInstanceId: string | null,
    managerLeaseUntil: string | null
  ): Promise<void> {
    this.localSnapshot = snapshot;
    this.localLeaseOwner = managerInstanceId;
    this.localLeaseUntil = managerLeaseUntil;

    if (this.snapshotTableUnavailable) {
      return;
    }

    const { error } = await this.client.from('auto_slot_rotation_snapshot').upsert({
      id: 1,
      generated_at: snapshot.generatedAt,
      connected_users: snapshot.connectedUsers,
      rotation_enabled_users: snapshot.eligibleOnlineUsers,
      eligible_online_users: snapshot.eligibleOnlineUsers,
      queued_users: snapshot.queuedUsers,
      active_slots: snapshot.activeSlots,
      queue: snapshot.queue,
      users: snapshot.users,
      manager_instance_id: managerInstanceId,
      manager_lease_until: managerLeaseUntil,
      updated_at: new Date().toISOString()
    });

    if (error) {
      if (this.isMissingRotationSnapshotTable(error.message)) {
        this.snapshotTableUnavailable = true;
        return;
      }
      throw new Error(error.message);
    }
  }

  async listQueueControlledCommonSlotAssignments(): Promise<QueueControlledSlotAssignment[]> {
    const { data, error } = await this.client
      .from('slot_queue_state')
      .select('slot_id,current_user_id,current_channel_slug,status')
      .gt('slot_id', 1)
      .lte('slot_id', 15)
      .in('status', ['loading', 'active']);

    if (error) {
      throw new Error(error.message);
    }

    const rows = (data ?? []) as SlotQueueStateAssignmentRow[];
    const assignments: QueueControlledSlotAssignment[] = [];

    for (const row of rows) {
      if (!row.current_user_id) continue;
      const channelSlug = normalizeKickChannel(row.current_channel_slug);
      if (!channelSlug) continue;
      assignments.push({
        slotId: row.slot_id,
        userId: row.current_user_id,
        channelSlug
      });
    }

    return assignments;
  }

  async countWaitingQueueEntries(): Promise<number> {
    const { count, error } = await this.client
      .from('slot_queue_entries')
      .select('*', { count: 'exact', head: true })
      .gt('slot_id', 1)
      .in('status', ['waiting', 'ready', 'loading']);

    if (error) {
      throw new Error(error.message);
    }

    return count ?? 0;
  }

  async tryAcquireCoordinatorLease(instanceId: string, leaseMs: number): Promise<boolean> {
    if (this.snapshotTableUnavailable) {
      return this.tryAcquireLocalLease(instanceId, leaseMs);
    }

    const current = await this.getRotationSnapshotRow();
    if (this.snapshotTableUnavailable) {
      return this.tryAcquireLocalLease(instanceId, leaseMs);
    }

    const now = Date.now();
    const leaseUntilMs = current?.manager_lease_until ? Date.parse(current.manager_lease_until) : 0;
    const ownedBySelf = current?.manager_instance_id === instanceId;
    const isExpired = !leaseUntilMs || Number.isNaN(leaseUntilMs) || leaseUntilMs < now;

    if (!ownedBySelf && !isExpired) {
      return false;
    }

    const nextLease = new Date(now + leaseMs).toISOString();
    const snapshot = current ? this.toRotationSnapshot(current) : this.emptySnapshot();
    await this.saveRotationSnapshot(snapshot, instanceId, nextLease);
    return true;
  }

  async renewCoordinatorLease(instanceId: string, leaseMs: number): Promise<boolean> {
    if (this.snapshotTableUnavailable) {
      return this.renewLocalLease(instanceId, leaseMs);
    }

    const current = await this.getRotationSnapshotRow();
    if (this.snapshotTableUnavailable) {
      return this.renewLocalLease(instanceId, leaseMs);
    }

    if (!current || current.manager_instance_id !== instanceId) {
      return false;
    }

    const nextLease = new Date(Date.now() + leaseMs).toISOString();
    await this.saveRotationSnapshot(this.toRotationSnapshot(current), instanceId, nextLease);
    return true;
  }

  onConfigChange(listener: (config: AutoSlotGlobalConfig) => void): () => void {
    this.configListeners.add(listener);
    return () => this.configListeners.delete(listener);
  }

  onClientStatusChange(listener: (status: AutoSlotClientStatus) => void): () => void {
    this.statusListeners.add(listener);
    return () => this.statusListeners.delete(listener);
  }

  onRotationSnapshotChange(listener: (snapshot: RotationSnapshot) => void): () => void {
    this.snapshotListeners.add(listener);
    return () => this.snapshotListeners.delete(listener);
  }

  private broadcastPresenceChange(): void {
    for (const listener of this.presenceListeners) {
      listener();
    }
  }

  private async getGlobalConfigOrDefault(): Promise<AutoSlotGlobalConfig> {
    const { data, error } = await this.client
      .from('auto_slot_global_config')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      return DEFAULT_CONFIG;
    }

    if (!data) return DEFAULT_CONFIG;
    return this.toConfig(data as AutoSlotConfigRow);
  }

  private async handleConnectedKickUsersChanged(reason: string): Promise<void> {
    await this.synchronizeConnectedKickChannels(null, false);
    console.warn(`[AUTO_LIST] refreshed reason=${reason}`);
  }

  private async synchronizeConnectedKickChannels(
    actorUserId: string | null,
    forceConfigSync: boolean
  ): Promise<ConnectedKickChannelsPayload> {
    if (!this.synchronizeConnectedKickChannelsPromise) {
      this.synchronizeConnectedKickChannelsPromise = (async () => {
        const payload = await this.getConnectedKickChannels();
        const config = await this.getGlobalConfigOrDefault();
        const shouldSyncConfig = forceConfigSync || config.queueSourceMode === 'CONNECTED_USERS';

        const queueChannels = payload.channels.map((item) => item.channelName);

        if (shouldSyncConfig && !this.sameStringArray(config.globalQueue, queueChannels)) {
          await this.updateGlobalConfig({ globalQueue: queueChannels }, actorUserId);
        }

        for (const listener of this.connectedKickChannelsListeners) {
          listener(payload);
        }

        return payload;
      })();
    }

    try {
      return await this.synchronizeConnectedKickChannelsPromise;
    } finally {
      this.synchronizeConnectedKickChannelsPromise = null;
    }
  }

  private sameStringArray(left: string[], right: string[]): boolean {
    if (left.length !== right.length) return false;
    for (let index = 0; index < left.length; index += 1) {
      if (left[index] !== right[index]) return false;
    }
    return true;
  }

  private async markKickReauthorizationRequired(userId: string, reason: string): Promise<void> {
    await this.client
      .from('kick_accounts')
      .update({
        reauthorization_required: true,
        reauthorization_reason: reason,
        updated_at: new Date().toISOString()
      })
      .eq('profile_id', userId);
  }

  private async listMergedRegisteredUsers(): Promise<Record<string, unknown>[]> {
    const [profilesResponse, kickAccountsResponse, clientStatusResponse] = await Promise.all([
      this.client.from('profiles').select('*').limit(2000),
      this.client.from('kick_accounts').select('*').limit(2000),
      this.client.from('auto_slot_client_status').select('*').limit(2000)
    ]);

    if (profilesResponse.error) {
      throw new Error(profilesResponse.error.message);
    }

    if (kickAccountsResponse.error) {
      throw new Error(kickAccountsResponse.error.message);
    }

    if (clientStatusResponse.error) {
      throw new Error(clientStatusResponse.error.message);
    }

    const mergedByUserId = new Map<string, Record<string, unknown>>();
    const touch = (userId: string): Record<string, unknown> => {
      const existing = mergedByUserId.get(userId) ?? { userId };
      mergedByUserId.set(userId, existing);
      return existing;
    };

    for (const row of (profilesResponse.data ?? []) as Array<Record<string, unknown>>) {
      const userId = String(row.id ?? '');
      if (!userId) continue;
      Object.assign(touch(userId), row);
    }

    for (const row of (kickAccountsResponse.data ?? []) as Array<Record<string, unknown>>) {
      const userId = String(row.profile_id ?? row.user_id ?? '');
      if (!userId) continue;
      const target = touch(userId);
      Object.assign(target, row);
      if (!target.kickUsername && typeof row.kick_username === 'string') {
        target.kickUsername = row.kick_username;
      }
      if (!target.kick_username && typeof row.kick_username === 'string') {
        target.kick_username = row.kick_username;
      }
    }

    for (const row of (clientStatusResponse.data ?? []) as Array<Record<string, unknown>>) {
      const userId = String(row.user_id ?? '');
      if (!userId) continue;
      const target = touch(userId);
      Object.assign(target, row);
      if (!target.kickChannelName && typeof row.rotation_channel_slug === 'string') {
        target.kickChannelName = row.rotation_channel_slug;
      }
      if (!target.kick_channel && typeof row.rotation_channel_slug === 'string') {
        target.kick_channel = row.rotation_channel_slug;
      }
    }

    return Array.from(mergedByUserId.values());
  }

  private isUserApprovedForAutomaticQueue(user: Record<string, unknown>): boolean {
    const rawStatus = String(user.status ?? '').toLowerCase();
    const blockedByStatus = rawStatus === 'blocked';
    const blockedReason = String(user.blocked_reason ?? '').trim();
    const isApproved = rawStatus ? rawStatus === 'approved' : true;
    const isBlocked = blockedByStatus || blockedReason.length > 0 || Boolean(user.isBlocked ?? user.blocked);
    const isSuspended = Boolean(user.isSuspended ?? user.suspended);

    return isApproved && !isBlocked && !isSuspended;
  }

  private extractMissingGlobalConfigColumn(message: string): string | null {
    const match = message.match(/Could not find the '([^']+)' column of 'auto_slot_global_config' in the schema cache/i);
    return match?.[1] ?? null;
  }

  private async upsertGlobalConfigRow(payload: Record<string, unknown>): Promise<AutoSlotConfigRow> {
    const candidate = { ...payload };

    while (true) {
      const { data, error } = await this.client.from('auto_slot_global_config').upsert(candidate).select('*').single();
      if (!error) {
        return data as AutoSlotConfigRow;
      }

      const missingColumn = this.extractMissingGlobalConfigColumn(error.message);
      if (!missingColumn || !(missingColumn in candidate)) {
        throw new Error(error.message);
      }

      delete candidate[missingColumn];
      if (Object.keys(candidate).length === 0) {
        throw new Error('Falha ao atualizar auto_slot_global_config: payload vazio apos fallback de colunas.');
      }
    }
  }

  private toConfig(row: AutoSlotConfigRow): AutoSlotGlobalConfig {
    return {
      enabled: row.enabled,
      queueSourceMode: row.queue_source_mode === 'MANUAL' ? 'MANUAL' : 'CONNECTED_USERS',
      fillEmptySlots: row.fill_empty_slots,
      autoSwitch: row.auto_switch,
      skipOffline: row.skip_offline,
      requeueAtEnd: row.requeue_at_end,
      noRepeatBeforeHoursEnabled: row.no_repeat_before_hours_enabled,
      noRepeatBeforeHours: row.no_repeat_before_hours,
      durationHours: row.duration_hours,
      durationMinutes: row.duration_minutes,
      globalQueue: parseAutomaticQueue((row.global_queue ?? []).join('\n')),
      favorites: row.favorites ?? [],
      updatedAt: row.updated_at,
      updatedBy: row.updated_by
    };
  }

  private toClientStatus(row: AutoSlotClientStatusRow): AutoSlotClientStatus {
    const safeNow = new Date().toISOString();
    const safeLastSeen = row.last_seen_at ?? safeNow;
    const staleMs = Date.now() - Date.parse(safeLastSeen);

    return {
      userId: row.user_id,
      email: row.email,
      displayName: row.display_name,
      appVersion: row.app_version,
      totalSlots: row.total_slots,
      occupiedSlots: row.occupied_slots,
      slotChannels: row.slot_channels ?? {},
      lastSeenAt: safeLastSeen,
      isOnline: row.is_online && staleMs < 120_000,
      appConnected: Boolean(row.app_connected ?? row.is_online),
      rotationChannelSlug: row.rotation_channel_slug ?? null,
      statusChecked: Boolean(row.status_checked),
      isOnlineKick: Boolean(row.is_live),
      playbackAvailable: Boolean(row.playback_available),
      blocked: Boolean(row.blocked),
      removed: Boolean(row.removed),
      lastHeartbeatAt: row.last_heartbeat_at ?? null,
      lastKickCheckAt: row.last_kick_check_at ?? null,
      assignedSlotId: row.assigned_slot_id ?? null,
      lastAssignedAt: row.last_assigned_at ?? null,
      rotationCount: Math.max(0, Number(row.rotation_count ?? 0)),
      errorCode: row.error_code ?? null,
      errorMessage: row.error_message ?? null
    };
  }

  private toConnectedRotationUser(
    row: AutoSlotClientStatusRow,
    profile: ProfileRow | null,
    kickAccount: KickAccountRow | null
  ): ConnectedRotationUser {
    const grantedScopes = Array.isArray(kickAccount?.granted_scopes)
      ? kickAccount.granted_scopes.map((scope) => String(scope).trim().toLowerCase()).filter(Boolean)
      : [];
    const scopesValid = hasRequiredKickScopes(grantedScopes);
    const reauthorizationRequired = Boolean(kickAccount?.reauthorization_required) || !scopesValid;

    const resolvedKick = resolveLoggedUserKickChannel({
      kickChannelName: (kickAccount?.kick_channel_slug ?? row.rotation_channel_slug) ?? null,
      kickUsername: kickAccount?.kick_username ?? null,
      kickChannelUrl: null
    });
    const isApproved = profile?.status === 'approved';
    const isBlocked = profile?.status === 'blocked' || Boolean(profile?.blocked_reason);
    const unauthorizedByError = String(row.error_code ?? '').toLowerCase().includes('scope') || ['401', '403'].includes(String(row.error_code ?? ''));
    const kickLiveStatus: 'LIVE' | 'OFFLINE' | 'UNKNOWN' | 'UNAUTHORIZED' | 'UNCONFIGURED' = reauthorizationRequired || unauthorizedByError
      ? 'UNAUTHORIZED'
      : !resolvedKick.channelName
      ? 'UNCONFIGURED'
      : row.status_checked
        ? row.is_live
          ? 'LIVE'
          : 'OFFLINE'
        : 'UNKNOWN';
    const heartbeatAt = row.last_heartbeat_at ?? row.last_seen_at ?? null;
    const heartbeatValid = heartbeatAt ? Date.now() - Date.parse(heartbeatAt) <= 60_000 : false;

    return {
      userId: row.user_id,
      username: row.display_name ?? row.email,
      kickUserId: kickAccount?.kick_user_id ?? null,
      kickChannelId: kickAccount?.kick_channel_id ?? null,
      kickChannelName: resolvedKick.channelName,
      kickChannelUrl: resolvedKick.channelName ? `https://kick.com/${resolvedKick.channelName}` : null,
      channelSlug: resolvedKick.channelName,
      kickLiveStatus,
      grantedScopes,
      scopesValid,
      reauthorizationRequired,
      reauthorizationReason: kickAccount?.reauthorization_reason ?? null,
      appConnected: Boolean(row.app_connected ?? row.is_online),
      connectedAt: row.connected_at ?? row.last_seen_at,
      lastHeartbeatAt: heartbeatAt,
      heartbeatValid,
      statusChecked: Boolean(row.status_checked),
      isOnline: Boolean(row.is_live),
      playbackAvailable: Boolean(row.playback_available),
      isApproved,
      isBlocked,
      isSuspended: false,
      viewers: row.viewers ?? null,
      title: row.title ?? null,
      category: row.category ?? null,
      thumbnail: row.thumbnail ?? null,
      lastKickCheckAt: row.last_kick_check_at ?? null,
      assignedSlotId: row.assigned_slot_id ?? null,
      rotationStartedAt: row.last_assigned_at ?? null,
      blocked: Boolean(row.blocked),
      removed: Boolean(row.removed),
      errorCode: row.error_code ?? null,
      exclusionReason: null,
      queuePosition: null,
      rotationCount: Math.max(0, Number(row.rotation_count ?? 0)),
      lastAssignedAt: row.last_assigned_at ?? null
    };
  }

  private toRotationSnapshot(row: RotationSnapshotRow): RotationSnapshot {
    return {
      generatedAt: row.generated_at,
      connectedUsers: Math.max(0, Number(row.connected_users ?? 0)),
      eligibleOnlineUsers: Math.max(0, Number(row.eligible_online_users ?? 0)),
      queuedUsers: Math.max(0, Number(row.queued_users ?? 0)),
      activeSlots: Array.isArray(row.active_slots) ? (row.active_slots as RotationSnapshot['activeSlots']) : [],
      queue: Array.isArray(row.queue) ? (row.queue as RotationSnapshot['queue']) : [],
      users: Array.isArray(row.users) ? (row.users as RotationSnapshot['users']) : []
    };
  }

  private emptySnapshot(): RotationSnapshot {
    return {
      generatedAt: new Date().toISOString(),
      connectedUsers: 0,
      eligibleOnlineUsers: 0,
      queuedUsers: 0,
      activeSlots: [],
      queue: [],
      users: []
    };
  }

  private async getRotationSnapshotRow(): Promise<RotationSnapshotRow | null> {
    if (this.snapshotTableUnavailable) {
      return null;
    }

    const { data, error } = await this.client
      .from('auto_slot_rotation_snapshot')
      .select('*')
      .eq('id', 1)
      .maybeSingle();

    if (error) {
      if (this.isMissingRotationSnapshotTable(error.message)) {
        this.snapshotTableUnavailable = true;
        return null;
      }
      throw new Error(error.message);
    }

    return (data as RotationSnapshotRow | null) ?? null;
  }

  private isMissingRotationSnapshotTable(message: string): boolean {
    return /Could not find the table 'public\.auto_slot_rotation_snapshot' in the schema cache/i.test(message);
  }

  private tryAcquireLocalLease(instanceId: string, leaseMs: number): boolean {
    const now = Date.now();
    const leaseUntilMs = this.localLeaseUntil ? Date.parse(this.localLeaseUntil) : 0;
    const ownedBySelf = this.localLeaseOwner === instanceId;
    const isExpired = !leaseUntilMs || Number.isNaN(leaseUntilMs) || leaseUntilMs < now;

    if (!ownedBySelf && !isExpired) {
      return false;
    }

    this.localLeaseOwner = instanceId;
    this.localLeaseUntil = new Date(now + leaseMs).toISOString();
    return true;
  }

  private renewLocalLease(instanceId: string, leaseMs: number): boolean {
    if (this.localLeaseOwner !== instanceId) {
      return false;
    }

    this.localLeaseUntil = new Date(Date.now() + leaseMs).toISOString();
    return true;
  }

  private extractMissingClientStatusColumn(message: string): string | null {
    const match = message.match(/Could not find the '([^']+)' column of 'auto_slot_client_status' in the schema cache/i);
    return match?.[1] ?? null;
  }

  private async upsertClientStatus(payload: Record<string, unknown>): Promise<void> {
    const candidate = { ...payload };

    while (true) {
      const { error } = await this.client.from('auto_slot_client_status').upsert(candidate);
      if (!error) return;

      const missingColumn = this.extractMissingClientStatusColumn(error.message);
      if (!missingColumn || !(missingColumn in candidate)) {
        throw new Error(error.message);
      }

      delete candidate[missingColumn];
      if (Object.keys(candidate).length === 0) {
        throw new Error('Falha ao atualizar auto_slot_client_status: payload vazio apos fallback de colunas.');
      }
    }
  }

  private async upsertClientStatusAndSelect(payload: Record<string, unknown>): Promise<AutoSlotClientStatusRow | null> {
    const candidate = { ...payload };

    while (true) {
      const { data, error } = await this.client.from('auto_slot_client_status').upsert(candidate).select('*').single();
      if (!error) {
        return (data as AutoSlotClientStatusRow | null) ?? null;
      }

      const missingColumn = this.extractMissingClientStatusColumn(error.message);
      if (!missingColumn || !(missingColumn in candidate)) {
        throw new Error(error.message);
      }

      delete candidate[missingColumn];
      if (Object.keys(candidate).length === 0) {
        throw new Error('Falha ao atualizar auto_slot_client_status: payload vazio apos fallback de colunas.');
      }
    }
  }

  private async updateClientStatus(userId: string, patch: Record<string, unknown>): Promise<void> {
    const candidate = { ...patch };

    while (true) {
      const { error } = await this.client
        .from('auto_slot_client_status')
        .update(candidate)
        .eq('user_id', userId);

      if (!error) return;

      const missingColumn = this.extractMissingClientStatusColumn(error.message);
      if (!missingColumn || !(missingColumn in candidate)) {
        throw new Error(error.message);
      }

      delete candidate[missingColumn];
      if (Object.keys(candidate).length === 0) return;
    }
  }

  private normalizeAdminUsersPresencePayload(payload: unknown): unknown {
    if (!payload || typeof payload !== 'object') {
      return payload;
    }

    const source = payload as {
      summary?: Record<string, unknown>;
      users?: Array<Record<string, unknown>>;
    };

    const summary = { ...(source.summary ?? {}) };
    summary.generatedAt = this.normalizeIsoDatetime(summary.generatedAt);

    const users = Array.isArray(source.users) ? source.users : [];
    const normalizedUsers = users.map((user) => {
      const next = { ...user };
      next.lastHeartbeat = this.normalizeIsoDatetime(next.lastHeartbeat);
      next.connectedAt = this.normalizeIsoDatetime(next.connectedAt);
      next.lastSeen = this.normalizeIsoDatetime(next.lastSeen);
      next.lastDisconnectedAt = this.normalizeIsoDatetime(next.lastDisconnectedAt);
      next.appLastSeen = this.normalizeIsoDatetime(next.appLastSeen);
      return next;
    });

    return {
      ...source,
      summary,
      users: normalizedUsers
    };
  }

  private normalizeIsoDatetime(value: unknown): unknown {
    if (value == null) {
      return null;
    }

    if (value instanceof Date && !Number.isNaN(value.getTime())) {
      return value.toISOString();
    }

    if (typeof value !== 'string') {
      return value;
    }

    const parsed = Date.parse(value);
    if (Number.isNaN(parsed)) {
      return value;
    }

    return new Date(parsed).toISOString();
  }
}
