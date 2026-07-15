import type {
  ConnectedRotationUser,
  RotationExclusionReason,
  RotationQueueItem,
  RotationSlotState,
  RotationSnapshot,
  SlotAssignmentSource,
  SlotAssignmentType,
  SlotPlayerStatus
} from '@streamlurk/shared';
import { parseAutomaticQueue } from '@streamlurk/shared';

import type {
  QueueControlledSlotAssignment,
  SupabaseAutoSlotService
} from '../supabase/SupabaseAutoSlotService';

import type { LiveManager } from './LiveManager';
import { KickLiveStatusService, normalizeKickLiveStatus } from './KickLiveStatusService';

const ROTATION_RECONCILE_INTERVAL_MS = 15_000;
const LEASE_MS = 25_000;
const PREMIUM_SLOT = 1;
const TOTAL_SLOTS = 15;
const SLOT_LOAD_TIMEOUT_MS = 25_000;
const SLOT_LOAD_POLL_MS = 1_000;
const SLOT_MAX_LOAD_ATTEMPTS = 2;
const APP_PRESENCE_TIMEOUT_MS = 60_000;
const KICK_OFFLINE_GRACE_PERIOD_MS = 30_000;
const KICK_UNKNOWN_GRACE_PERIOD_MS = 120_000;
const MAX_ASSIGNMENT_CYCLE_DURATION_MS = 10 * 60_000;
const QUEUE_CONTROLLED_CYCLE_ID = 'queue-controlled';
const UNHEALTHY_PLAYER_STATUSES = new Set(['offline', 'error', 'blocked', 'retrying', 'checking', 'online', 'loading_player']);

function normalizeChannelSlug(value: string): string {
  const withoutHost = value.trim().toLowerCase().replace(/^https?:\/\/(www\.)?kick\.com\//, '').replace(/^@/, '');
  const withoutQuery = withoutHost.split('?')[0] ?? '';
  return withoutQuery.replace(/\/+$/, '');
}

function normalizeMaybe(value: string | null | undefined): string | null {
  if (!value) return null;
  const normalized = normalizeChannelSlug(value);
  return normalized.length > 0 ? normalized : null;
}

function toMillis(value: string | null): number {
  if (!value) return 0;
  const parsed = Date.parse(value);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function getAutomaticRotationDuration(hours: number, minutes: number, defaultMinutes: number): number {
  const totalMinutes = Number(hours || 0) * 60 + Number(minutes || 0);
  return totalMinutes > 0 ? totalMinutes : defaultMinutes;
}

interface SlotRuntimeControl {
  isTransitioning: boolean;
  loadingStartedAt: number | null;
  lastChannelChangeAt: number;
  nextRotationAt: number;
}

interface RotationUserRuntime {
  eligibleSince: string | null;
  lastDisplayedAt: string | null;
  totalDisplayTimeMs: number;
  cycleDisplayCount: number;
  inQueue: boolean;
  updatedAt: string;
}

interface EligibleChannel {
  user: ConnectedRotationUser;
  runtime: RotationUserRuntime;
  channelSlug: string;
}

interface DesiredAssignment {
  slotId: number;
  userId: string | null;
  channelSlug: string | null;
}

interface EligibilityEvaluation {
  eligible: EligibleChannel[];
  excluded: Array<{ userId: string; channelSlug: string | null; reason: RotationExclusionReason }>;
}

interface AutomaticManagementSettings {
  fillEmptySlots: boolean;
  autoSwitch: boolean;
  skipOffline: boolean;
  globalQueue: string[];
  durationMinutes: number;
}

export interface RotationAssignmentCandidate {
  userId: string;
  channelSlug: string;
}

export interface RotationAssignment {
  slotId: number;
  userId: string | null;
  channelSlug: string | null;
}

export function calculateBalancedAssignmentsForSlots(
  slotIds: number[],
  candidates: RotationAssignmentCandidate[],
  cycleOffset: number
): RotationAssignment[] {
  if (candidates.length === 0) {
    return slotIds.map((slotId) => ({
      slotId,
      userId: null,
      channelSlug: null
    }));
  }

  return slotIds.map((slotId, index) => {
    const selected = candidates[(index + cycleOffset) % candidates.length];
    return {
      slotId,
      userId: selected?.userId ?? null,
      channelSlug: selected?.channelSlug ?? null
    };
  });
}

export function diffSlotAssignments(current: RotationAssignment[], desired: RotationAssignment[]): RotationAssignment[] {
  const currentBySlot = new Map(current.map((entry) => [entry.slotId, entry]));

  return desired.filter((entry) => {
    const existing = currentBySlot.get(entry.slotId);
    if (!existing) return true;
    return existing.userId !== entry.userId || existing.channelSlug !== entry.channelSlug;
  });
}

export function buildDistributionForAssignments(assignments: Array<{ channelSlug: string | null }>): Record<string, number> {
  const distribution: Record<string, number> = {};

  for (const assignment of assignments) {
    if (!assignment.channelSlug) continue;
    distribution[assignment.channelSlug] = (distribution[assignment.channelSlug] ?? 0) + 1;
  }

  return distribution;
}

export class RotationManager {
  private readonly instanceId = `rotation-${process.pid}-${Math.random().toString(36).slice(2, 10)}`;
  private readonly requestIds = new Map<string, number>();
  private readonly slotState = new Map<number, RotationSlotState>();
  private readonly runtimeKickStatus = new Map<
    string,
    {
      statusChecked: boolean;
      isOnline: boolean;
      playbackAvailable: boolean;
      blocked: boolean;
      removed: boolean;
      errorCode: string | null;
      title: string | null;
      category: string | null;
      thumbnail: string | null;
      viewers: number | null;
      lastKickCheckAt: string;
      liveStatus: 'LIVE' | 'OFFLINE' | 'UNKNOWN' | 'UNAUTHORIZED' | 'UNCONFIGURED';
    }
  >();

  private timer: NodeJS.Timeout | null = null;
  private reconcilePromise: Promise<void> | null = null;
  private started = false;
  private readonly slotRuntime = new Map<number, SlotRuntimeControl>();
  private readonly userRuntime = new Map<string, RotationUserRuntime>();
  private readonly offlineGraceByUserId = new Map<string, number>();
  private readonly kickLiveStatusService: KickLiveStatusService;
  private cycleOffset = 0;
  private currentCycleId = 1;
  private cycleStartedAt = Date.now();
  private readonly queueControlledSlotIds = new Set<number>();

  constructor(
    private readonly liveManager: LiveManager,
    private readonly autoSlotService: SupabaseAutoSlotService
  ) {
    this.kickLiveStatusService = new KickLiveStatusService(liveManager);
  }

  start(): void {
    if (this.started) return;
    this.started = true;

    this.autoSlotService.onClientStatusChange(() => {
      void this.reconcile('user:presence_changed');
    });

    this.autoSlotService.onConfigChange(() => {
      void this.reconcile('config:updated');
    });

    this.liveManager.onUpdate((live) => {
      if (live.status === 'offline' || live.status === 'error' || live.status === 'blocked' || live.status === 'playing') {
        void this.reconcile(`stream:status_changed:slot-${live.slot}`);
      }
    });

    this.timer = setInterval(() => {
      void this.reconcile('interval');
    }, ROTATION_RECONCILE_INTERVAL_MS);

    void this.bootstrap().then(() => this.reconcile('startup'));
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    this.started = false;
  }

  async runNow(): Promise<void> {
    await this.reconcile('manual-run');
  }

  private async bootstrap(): Promise<void> {
    const previousSnapshot = await this.autoSlotService.getRotationSnapshot();
    if (previousSnapshot.activeSlots.length > 0) {
      for (const slot of previousSnapshot.activeSlots) {
        const shouldNormalizeToAutomatic =
          slot.id !== PREMIUM_SLOT &&
          slot.assignmentType === 'automatic' &&
          slot.assignmentSource === 'manual_admin';

        this.slotState.set(slot.id, {
          ...slot,
          ...(shouldNormalizeToAutomatic
            ? {
                assignmentSource: 'automatic_rotation',
                assignmentType: 'automatic'
              }
            : {})
        });
      }
      return;
    }

    const lives = this.liveManager.getAll();
    for (let slot = 1; slot <= TOTAL_SLOTS; slot += 1) {
      const live = lives.find((item) => item.slot === slot) ?? null;
      const hasChannel = Boolean(live?.normalizedChannel ?? live?.channel);
      const assignmentType: SlotAssignmentType = slot === PREMIUM_SLOT ? 'premium' : 'automatic';
      const assignmentSource: SlotAssignmentSource = slot === PREMIUM_SLOT && hasChannel ? 'manual_admin' : 'automatic_rotation';
      const playerStatus: SlotPlayerStatus = hasChannel
        ? live?.status === 'playing'
          ? 'playing'
          : 'loading'
        : 'empty';

      this.slotState.set(slot, {
        id: slot,
        assignmentType,
        assignmentSource,
        channelSlug: normalizeMaybe(live?.channel),
        userId: null,
        assignedAt: null,
        rotationExpiresAt: null,
        playerStatus,
        assignmentCycleId: null
      });
    }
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
    const startedAt = Date.now();
    const leaseAcquired = await this.autoSlotService.tryAcquireCoordinatorLease(this.instanceId, LEASE_MS);
    if (!leaseAcquired) {
      return;
    }

    const leaseUntil = new Date(Date.now() + LEASE_MS).toISOString();

    await this.autoSlotService.markOfflineByTimeout(APP_PRESENCE_TIMEOUT_MS);

    const config = await this.autoSlotService.getGlobalConfig();
    const users = await this.autoSlotService.listConnectedRotationUsers();
    await this.refreshKickStatuses(users);

    const refreshedUsers = await this.autoSlotService.listConnectedRotationUsers();
    const runtimeUsers = refreshedUsers.map((user) => this.withRuntimeKickStatus(user));
    this.synchronizeUserRuntime(runtimeUsers);

    for (const user of runtimeUsers) {
      console.warn(
        `[SESSION] userId=${user.userId} login=${user.username} kickChannel=${user.channelSlug ?? '(none)'} appPresence=${user.appConnected ? 'ONLINE' : 'OFFLINE'} heartbeat=${user.lastHeartbeatAt ?? '(none)'} approved=${String(user.isApproved)} blocked=${String(user.isBlocked)} suspended=${String(user.isSuspended)}`
      );
    }

    const queueAssignments = await this.autoSlotService.listQueueControlledCommonSlotAssignments();
    this.applyQueueControlledAssignments(queueAssignments);

    const automaticSettings: AutomaticManagementSettings = {
      fillEmptySlots: config.fillEmptySlots,
      autoSwitch: config.autoSwitch,
      skipOffline: config.skipOffline,
      globalQueue: parseAutomaticQueue(config.globalQueue.join('\n')),
      durationMinutes: getAutomaticRotationDuration(config.durationHours, config.durationMinutes, 60)
    };

    console.warn(`[AUTO] rawQueue="${config.globalQueue.join('\\n')}"`);
    console.warn(`[AUTO] parsedQueue=${automaticSettings.globalQueue.join(',') || '(empty)'}`);
    console.warn(`[AUTO_QUEUE] source=${config.queueSourceMode}`);
    console.warn(`[AUTO_QUEUE] textarea_lines=${automaticSettings.globalQueue.length}`);

    const automaticSlots = this.getAutomaticSlots(this.queueControlledSlotIds);
    const eligibility = this.getEligibleLiveChannels(runtimeUsers, automaticSettings);
    const eligibleChannels = eligibility.eligible;

    console.warn('[ELIGIBILITY] apps conectados:', runtimeUsers.filter((user) => user.appConnected).length);
    console.warn(
      '[ELIGIBILITY] LIVE encontrados:',
      eligibleChannels.length > 0 ? eligibleChannels.map((entry) => entry.channelSlug).join(', ') : '(nenhum)'
    );
    console.warn('[ELIGIBILITY] total=', eligibleChannels.length);
    console.warn(
      '[ELIGIBILITY] elegiveis:',
      eligibleChannels.length > 0 ? eligibleChannels.map((entry) => entry.channelSlug).join(', ') : '(nenhum)'
    );

    for (const item of eligibility.excluded) {
      console.warn(`[ELIGIBILITY] ${item.channelSlug ?? item.userId} excluido: ${this.exclusionReasonToLogLabel(item.reason)}`);
    }

    this.advanceCycleIfNeeded(eligibleChannels.length, automaticSlots.length);

    const desiredAssignments = this.applyAutomaticManagementPolicy(
      automaticSlots,
      this.calculateBalancedSlotAssignments(automaticSlots, eligibleChannels),
      runtimeUsers,
      automaticSettings
    );
    const currentAssignments = automaticSlots.map((slot) => {
      const runtimeLive = this.liveManager.getBySlot(slot.id);
      const runtimeSlug = normalizeMaybe(runtimeLive?.normalizedChannel ?? runtimeLive?.channel);

      return {
      slotId: slot.id,
      userId: slot.userId,
      channelSlug: runtimeSlug ? normalizeChannelSlug(runtimeSlug) : null
      };
    });

    const changes = diffSlotAssignments(currentAssignments, desiredAssignments);

    const previousDistribution = buildDistributionForAssignments(currentAssignments);
    if (automaticSettings.fillEmptySlots || changes.some((item) => item.userId !== null)) {
      await this.applySlotAssignmentChanges(changes, eligibleChannels, automaticSettings.durationMinutes);
      await this.reconcileAssignedSlotPlayers(desiredAssignments, eligibleChannels, automaticSettings.durationMinutes);
    }

    console.warn('[DISTRIBUTION] slots comuns:', automaticSlots.length);
    console.warn(`[KICK_DISTRIBUTION] channels=${eligibleChannels.length} slots=${automaticSlots.length}`);
    for (const item of desiredAssignments) {
      console.warn(`[DISTRIBUTION] slot${item.slotId}=${item.channelSlug ?? 'EMPTY'}`);
      if (item.slotId >= 2) {
        console.warn(`[KICK_DISTRIBUTION] slot${item.slotId}=${item.channelSlug ?? 'EMPTY'}`);
      }
    }
    console.warn(
      '[DISTRIBUTION] distribuicao desejada:',
      desiredAssignments
        .map((item) => `slot${item.slotId}=${item.channelSlug ?? 'WAITING'}`)
        .join(' | ')
    );
    console.warn('[DISTRIBUTION] assignments aplicados:', changes.length);

    const nextAssignments = Array.from(this.slotState.values())
      .filter((slot) => slot.id !== PREMIUM_SLOT)
      .map((slot) => ({
      slotId: slot.id,
      userId: slot.userId,
      channelSlug: slot.channelSlug ? normalizeChannelSlug(slot.channelSlug) : null
      }));
    const nextDistribution = buildDistributionForAssignments(nextAssignments);

    const waitingQueueCount = await this.autoSlotService.countWaitingQueueEntries();
    console.warn(`[AUTO] connectedApps=${runtimeUsers.filter((item) => item.appConnected).length}`);
    console.warn(`[AUTO] eligibleCount=${eligibleChannels.length}`);
    console.warn(`[AUTO] commonSlots=${automaticSlots.length}`);
    console.warn(`[AUTO] assignedSlots=${nextAssignments.filter((item) => item.userId !== null).length}`);
    console.warn(`[AUTO] waitingQueue=${waitingQueueCount}`);

    await this.broadcastSnapshot(runtimeUsers, leaseUntil, eligibleChannels, waitingQueueCount);
    await this.autoSlotService.renewCoordinatorLease(this.instanceId, LEASE_MS);

    console.warn('[REALTIME] complete state emitted');
    console.warn('[AUTO] stateEmitted=true');
    console.warn('[METRICS]', `eligible=${eligibleChannels.length} players=${nextAssignments.filter((item) => item.userId !== null).length} apps=${runtimeUsers.filter((item) => item.appConnected).length}`);

    const elapsedMs = Date.now() - startedAt;
    console.warn('[DISTRIBUTION] reconcile completed', {
      assignmentCycleId: this.currentCycleId,
      reason,
      eligibleChannels: eligibleChannels.length,
      slots: automaticSlots.length,
      changedSlots: changes.length,
      previousDistribution,
      nextDistribution,
      elapsedMs
    });
  }

  private async reconcileAssignedSlotPlayers(
    desiredAssignments: DesiredAssignment[],
    eligibleChannels: EligibleChannel[],
    durationMinutes: number
  ): Promise<void> {
    const byUserId = new Map(eligibleChannels.map((entry) => [entry.user.userId, entry]));

    for (const desired of desiredAssignments) {
      if (!desired.userId || !desired.channelSlug) {
        continue;
      }

      const candidate = byUserId.get(desired.userId);
      if (!candidate) {
        continue;
      }

      const live = this.liveManager.getBySlot(desired.slotId);
      const liveSlug = normalizeMaybe(live?.normalizedChannel ?? live?.channel);
      const normalizedDesiredSlug = normalizeChannelSlug(desired.channelSlug);
      const channelMismatch = !liveSlug || normalizeChannelSlug(liveSlug) !== normalizedDesiredSlug;
      const playerUnhealthy = !live?.isLoaded || UNHEALTHY_PLAYER_STATUSES.has(live.status);

      if (!channelMismatch && !playerUnhealthy) {
        continue;
      }

      console.warn('[DISTRIBUTION] forcing slot reload for assigned channel', {
        slotId: desired.slotId,
        expectedChannel: normalizedDesiredSlug,
        liveChannel: liveSlug,
        liveStatus: live?.status ?? 'missing',
        isLoaded: Boolean(live?.isLoaded)
      });

      await this.assignCandidateToSlot(desired.slotId, candidate, durationMinutes);
    }
  }

  private applyQueueControlledAssignments(assignments: QueueControlledSlotAssignment[]): void {
    this.queueControlledSlotIds.clear();

    const activeBySlotId = new Map<number, QueueControlledSlotAssignment>();
    for (const assignment of assignments) {
      activeBySlotId.set(assignment.slotId, assignment);
      this.queueControlledSlotIds.add(assignment.slotId);

      this.updateSlotState(assignment.slotId, {
        assignmentSource: 'manual_admin',
        assignmentType: 'manual',
        userId: assignment.userId,
        channelSlug: assignment.channelSlug,
        playerStatus: 'live',
        assignmentCycleId: QUEUE_CONTROLLED_CYCLE_ID,
        assignedAt: new Date().toISOString(),
        rotationExpiresAt: null
      });
    }

    for (const [slotId, slot] of this.slotState.entries()) {
      if (slot.id === PREMIUM_SLOT) {
        continue;
      }

      if (slot.assignmentCycleId !== QUEUE_CONTROLLED_CYCLE_ID) {
        continue;
      }

      if (activeBySlotId.has(slotId)) {
        continue;
      }

      this.updateSlotState(slotId, {
        assignmentSource: 'automatic_rotation',
        assignmentType: 'automatic',
        userId: null,
        channelSlug: null,
        playerStatus: 'empty',
        assignmentCycleId: String(this.currentCycleId),
        assignedAt: null,
        rotationExpiresAt: null
      });
    }
  }

  private synchronizeUserRuntime(users: ConnectedRotationUser[]): void {
    const seen = new Set<string>();
    const nowIso = new Date().toISOString();

    for (const user of users) {
      seen.add(user.userId);
      const existing = this.userRuntime.get(user.userId);
      if (existing) {
        existing.updatedAt = nowIso;
        continue;
      }

      this.userRuntime.set(user.userId, {
        eligibleSince: null,
        lastDisplayedAt: user.lastAssignedAt ?? null,
        totalDisplayTimeMs: 0,
        cycleDisplayCount: Math.max(0, Number(user.rotationCount ?? 0)),
        inQueue: false,
        updatedAt: nowIso
      });
    }

    for (const userId of this.userRuntime.keys()) {
      if (!seen.has(userId)) {
        this.userRuntime.delete(userId);
        this.offlineGraceByUserId.delete(userId);
      }
    }
  }

  private getEligibleLiveChannels(users: ConnectedRotationUser[], settings: AutomaticManagementSettings): EligibilityEvaluation {
    const now = Date.now();
    const eligible: EligibleChannel[] = [];
    const excluded: Array<{ userId: string; channelSlug: string | null; reason: RotationExclusionReason }> = [];
    const priorityOrder = new Map<string, number>();

    for (let index = 0; index < settings.globalQueue.length; index += 1) {
      const channel = settings.globalQueue[index];
      if (!channel) continue;
      priorityOrder.set(channel, index);
    }

    for (const user of users) {
      const channelSlug = normalizeMaybe(user.channelSlug);
      if (!channelSlug) {
        excluded.push({ userId: user.userId, channelSlug: null, reason: 'channel_missing' });
        continue;
      }

      const runtime = this.userRuntime.get(user.userId);
      if (!runtime) continue;

      const exclusion = this.getRotationExclusionReason(user, now);
      runtime.inQueue = exclusion === null;
      runtime.updatedAt = new Date(now).toISOString();

      if (exclusion !== null) {
        runtime.eligibleSince = null;
        console.warn(`[AUTO] channel=${channelSlug} excluded=${this.exclusionReasonToAutoLabel(exclusion)}`);
        excluded.push({ userId: user.userId, channelSlug, reason: exclusion });
        continue;
      }

      if (!runtime.eligibleSince) {
        runtime.eligibleSince = new Date(now).toISOString();
      }

      eligible.push({ user, runtime, channelSlug });
    }

    eligible.sort((left, right) => {
      const leftPriority = priorityOrder.get(left.channelSlug);
      const rightPriority = priorityOrder.get(right.channelSlug);
      if (typeof leftPriority === 'number' || typeof rightPriority === 'number') {
        if (typeof leftPriority !== 'number') return 1;
        if (typeof rightPriority !== 'number') return -1;
        if (leftPriority !== rightPriority) return leftPriority - rightPriority;
      }

      const leftEligibleSince = toMillis(left.runtime.eligibleSince);
      const rightEligibleSince = toMillis(right.runtime.eligibleSince);
      if (leftEligibleSince !== rightEligibleSince) return leftEligibleSince - rightEligibleSince;

      const leftLiveSince = toMillis(left.user.lastAssignedAt ?? left.user.connectedAt);
      const rightLiveSince = toMillis(right.user.lastAssignedAt ?? right.user.connectedAt);
      if (leftLiveSince !== rightLiveSince) return leftLiveSince - rightLiveSince;

      return left.user.userId.localeCompare(right.user.userId);
    });

    return { eligible, excluded };
  }

  private isEligibleLiveUser(user: ConnectedRotationUser, now: number): boolean {
    if (!user.appConnected) return false;
    if (!user.heartbeatValid) return false;
    if (!user.channelSlug) return false;
    if (!user.isApproved) return false;
    if (user.isBlocked) return false;
    if (user.isSuspended) return false;
    if (user.kickLiveStatus !== 'LIVE') return false;

    const heartbeatFresh = now - toMillis(user.lastHeartbeatAt) <= APP_PRESENCE_TIMEOUT_MS;
    if (!heartbeatFresh) return false;

    return true;
  }

  private advanceCycleIfNeeded(eligibleCount: number, slotCount: number): void {
    if (eligibleCount <= 0 || slotCount <= 0) {
      this.cycleOffset = 0;
      this.currentCycleId += 1;
      this.cycleStartedAt = Date.now();
      return;
    }

    if (eligibleCount <= slotCount) {
      this.cycleOffset = 0;
      this.cycleStartedAt = Date.now();
      return;
    }

    const elapsed = Date.now() - this.cycleStartedAt;
    if (elapsed < MAX_ASSIGNMENT_CYCLE_DURATION_MS) {
      return;
    }

    this.cycleOffset = (this.cycleOffset + slotCount) % eligibleCount;
    this.currentCycleId += 1;
    this.cycleStartedAt = Date.now();
  }

  private calculateBalancedSlotAssignments(
    slots: RotationSlotState[],
    eligibleChannels: EligibleChannel[]
  ): DesiredAssignment[] {
    const slotIds = slots.map((slot) => slot.id);
    const candidates: RotationAssignmentCandidate[] = eligibleChannels.map((entry) => ({
      userId: entry.user.userId,
      channelSlug: entry.channelSlug
    }));
    return calculateBalancedAssignmentsForSlots(slotIds, candidates, this.cycleOffset);
  }

  private applyAutomaticManagementPolicy(
    slots: RotationSlotState[],
    desiredAssignments: DesiredAssignment[],
    users: ConnectedRotationUser[],
    settings: AutomaticManagementSettings
  ): DesiredAssignment[] {
    if (settings.autoSwitch && settings.skipOffline) {
      return desiredAssignments;
    }

    const now = Date.now();
    const desiredBySlotId = new Map(desiredAssignments.map((assignment) => [assignment.slotId, assignment]));
    const usersById = new Map(users.map((user) => [user.userId, user]));

    for (const slot of slots) {
      if (!slot.userId || !slot.channelSlug) {
        continue;
      }

      const currentUser = usersById.get(slot.userId);
      if (!currentUser) {
        continue;
      }

      const exclusionReason = this.getRotationExclusionReason(currentUser, now);
      const channelSlug = normalizeChannelSlug(slot.channelSlug);
      const shouldPreserveOfflineAssignment =
        !settings.skipOffline && (exclusionReason === 'channel_offline' || exclusionReason === 'status_not_checked' || exclusionReason === 'status_stale');
      const shouldPreserveAutomaticAssignment = !settings.autoSwitch && exclusionReason === null;

      if (!shouldPreserveOfflineAssignment && !shouldPreserveAutomaticAssignment) {
        continue;
      }

      desiredBySlotId.set(slot.id, {
        slotId: slot.id,
        userId: slot.userId,
        channelSlug
      });
    }

    return slots
      .map((slot) => desiredBySlotId.get(slot.id) ?? {
        slotId: slot.id,
        userId: null,
        channelSlug: null
      })
      .sort((left, right) => left.slotId - right.slotId);
  }

  private async applySlotAssignmentChanges(
    changes: DesiredAssignment[],
    eligibleChannels: EligibleChannel[],
    durationMinutes: number
  ): Promise<void> {
    const byUserId = new Map(eligibleChannels.map((entry) => [entry.user.userId, entry]));

    for (const change of changes) {
      if (!change.userId || !change.channelSlug) {
        await this.releaseSlot(change.slotId, 'no_eligible_channel');
        continue;
      }

      const candidate = byUserId.get(change.userId);
      if (!candidate) {
        await this.releaseSlot(change.slotId, 'candidate_not_found');
        continue;
      }

      const assigned = await this.assignCandidateToSlot(change.slotId, candidate, durationMinutes);
      if (!assigned) {
        await this.releaseSlot(change.slotId, 'assignment_failed');
      }
    }
  }

  private async assignCandidateToSlot(slotId: number, candidate: EligibleChannel, durationMinutes: number): Promise<boolean> {
    const control = this.getSlotRuntimeControl(slotId);
    if (control.isTransitioning) return false;

    const now = Date.now();
    const normalized = normalizeChannelSlug(candidate.channelSlug);
    const runtime = candidate.runtime;
    control.isTransitioning = true;
    control.loadingStartedAt = now;

    try {
      this.updateSlotState(slotId, {
        assignmentSource: 'automatic_rotation',
        assignmentType: 'automatic',
        userId: candidate.user.userId,
        channelSlug: normalized,
        playerStatus: 'loading',
        assignedAt: new Date(now).toISOString(),
        rotationExpiresAt: null,
        assignmentCycleId: String(this.currentCycleId)
      });

      const currentLive = this.liveManager.getBySlot(slotId);
      const currentSlug = normalizeMaybe(currentLive?.normalizedChannel ?? currentLive?.channel);
      if (currentSlug !== normalized) {
        await this.liveManager.updateConfig(slotId, { channel: normalized });
      }

      let loaded = false;
      for (let attempt = 1; attempt <= SLOT_MAX_LOAD_ATTEMPTS; attempt += 1) {
        await this.liveManager.requestLoad(slotId);
        loaded = await this.validatePlayerLoad(slotId, normalized);
        if (loaded) break;
      }

      if (!loaded) {
        const assignedAtMs = Date.now();
        control.lastChannelChangeAt = assignedAtMs;
        control.nextRotationAt = assignedAtMs + Math.max(1, durationMinutes) * 60_000;

        this.updateSlotState(slotId, {
          assignmentSource: 'automatic_rotation',
          assignmentType: 'automatic',
          userId: candidate.user.userId,
          channelSlug: normalized,
          assignedAt: new Date(assignedAtMs).toISOString(),
          rotationExpiresAt: new Date(control.nextRotationAt).toISOString(),
          playerStatus: 'loading',
          assignmentCycleId: String(this.currentCycleId)
        });

        console.warn('[DISTRIBUTION] slot kept assigned after delayed load', {
          slotId,
          userId: candidate.user.userId,
          channelName: normalized
        });
        return true;
      }

      const assignedAtMs = Date.now();
      control.lastChannelChangeAt = assignedAtMs;
      control.nextRotationAt = assignedAtMs + Math.max(1, durationMinutes) * 60_000;

      runtime.lastDisplayedAt = new Date(assignedAtMs).toISOString();
      runtime.cycleDisplayCount += 1;
      runtime.updatedAt = new Date(assignedAtMs).toISOString();

      this.updateSlotState(slotId, {
        assignmentSource: 'automatic_rotation',
        assignmentType: 'automatic',
        userId: candidate.user.userId,
        channelSlug: normalized,
        assignedAt: new Date(assignedAtMs).toISOString(),
        rotationExpiresAt: new Date(control.nextRotationAt).toISOString(),
        playerStatus: 'live',
        assignmentCycleId: String(this.currentCycleId)
      });

      return true;
    } catch (error) {
      console.warn('[DISTRIBUTION] assignment error', {
        slotId,
        userId: candidate.user.userId,
        channelName: normalized,
        error: error instanceof Error ? error.message : String(error)
      });
      return false;
    } finally {
      control.isTransitioning = false;
      control.loadingStartedAt = null;
    }
  }

  private async refreshKickStatuses(users: ConnectedRotationUser[]): Promise<void> {
    const onlineCandidates = users.filter((user) => user.appConnected);

    const slugRequestCache = new Map<string, ReturnType<KickLiveStatusService['fetchKickLiveStatus']>>();
    const limit = 4;
    let index = 0;

    const workers = Array.from({ length: Math.min(limit, onlineCandidates.length) }, async () => {
      while (index < onlineCandidates.length) {
        const currentIndex = index;
        index += 1;

        const user = onlineCandidates[currentIndex];
        if (!user) continue;
        if (user.reauthorizationRequired || user.scopesValid === false) {
          const nowIso = new Date().toISOString();
          this.runtimeKickStatus.set(user.userId, {
            statusChecked: true,
            isOnline: false,
            playbackAvailable: false,
            blocked: false,
            removed: false,
            errorCode: 'INSUFFICIENT_SCOPE',
            title: null,
            category: null,
            thumbnail: null,
            viewers: null,
            lastKickCheckAt: nowIso,
            liveStatus: 'UNAUTHORIZED'
          });
          await this.autoSlotService.updateKickStatus(user.userId, {
            statusChecked: true,
            isLive: false,
            playbackAvailable: false,
            blocked: false,
            removed: false,
            errorCode: 'INSUFFICIENT_SCOPE',
            errorMessage: 'Kick scope update required',
            title: null,
            category: null,
            thumbnail: null,
            viewers: null,
            lastKickCheckAt: nowIso
          });
          console.warn(`[KICK_ELIGIBILITY] user=${user.userId} excluded=missing_scopes`);
          continue;
        }

        if (!user.channelSlug) {
          const nowIso = new Date().toISOString();
          this.runtimeKickStatus.set(user.userId, {
            statusChecked: false,
            isOnline: false,
            playbackAvailable: false,
            blocked: false,
            removed: false,
            errorCode: 'UNCONFIGURED',
            title: null,
            category: null,
            thumbnail: null,
            viewers: null,
            lastKickCheckAt: nowIso,
            liveStatus: 'UNCONFIGURED'
          });
          await this.autoSlotService.updateKickStatus(user.userId, {
            statusChecked: false,
            isLive: false,
            playbackAvailable: false,
            blocked: false,
            removed: false,
            errorCode: 'UNCONFIGURED',
            errorMessage: 'Kick channel unconfigured',
            title: null,
            category: null,
            thumbnail: null,
            viewers: null,
            lastKickCheckAt: nowIso
          });
          console.warn(`[KICK] channel=(unconfigured) status=UNCONFIGURED userId=${user.userId}`);
          continue;
        }

        const requestId = (this.requestIds.get(user.userId) ?? 0) + 1;
        this.requestIds.set(user.userId, requestId);

        const normalized = normalizeChannelSlug(user.channelSlug);
        if (!slugRequestCache.has(normalized)) {
          console.warn(`[AUTO] checking=${normalized}`);
          console.warn(`[Kick][${normalized}] checking`);
          slugRequestCache.set(normalized, this.kickLiveStatusService.fetchKickLiveStatus(normalized));
        }

        const status = await slugRequestCache.get(normalized)!;

        const latestRequestId = this.requestIds.get(user.userId) ?? 0;
        if (latestRequestId !== requestId) {
          continue;
        }

        const previous = this.runtimeKickStatus.get(user.userId);
        const isTransientError = Boolean(status.errorCode) && (status.errorCode === 'NETWORK' || status.errorCode === 'UNKNOWN');
        const previousKickCheckAtMs = previous ? toMillis(previous.lastKickCheckAt) : 0;
        const previousLiveStillValid =
          Boolean(previous?.isOnline) &&
          previousKickCheckAtMs > 0 &&
          Date.now() - previousKickCheckAtMs <= KICK_UNKNOWN_GRACE_PERIOD_MS;
        const effectiveIsOnline = isTransientError && previousLiveStillValid ? true : status.isOnline;
        const effectivePlaybackAvailable = isTransientError && previousLiveStillValid ? true : status.playbackAvailable;
        const effectiveStatusChecked = isTransientError && previousLiveStillValid ? true : status.statusChecked;
        const liveStatus = normalizeKickLiveStatus(
          isTransientError
            ? previousLiveStillValid
              ? 'LIVE'
              : 'UNKNOWN'
            : status.status
        );

        console.warn(`[KICK] channel=${normalized} status=${liveStatus}`);
  console.warn(`[AUTO] channel=${normalized} appConnected=${user.appConnected ? 'true' : 'false'} kick=${liveStatus}`);

        this.runtimeKickStatus.set(user.userId, {
          statusChecked: effectiveStatusChecked,
          isOnline: effectiveIsOnline,
          playbackAvailable: effectivePlaybackAvailable,
          blocked: status.blocked,
          removed: status.removed,
          errorCode: status.errorCode,
          title: status.title,
          category: status.category,
          thumbnail: status.thumbnail,
          viewers: status.viewers,
          lastKickCheckAt: status.checkedAt,
          liveStatus
        });

        await this.autoSlotService.updateKickStatus(user.userId, {
          statusChecked: effectiveStatusChecked,
          isLive: effectiveIsOnline,
          playbackAvailable: effectivePlaybackAvailable,
          blocked: status.blocked,
          removed: status.removed,
          errorCode: status.errorCode,
          errorMessage: status.errorMessage,
          title: status.title,
          category: status.category,
          thumbnail: status.thumbnail,
          viewers: status.viewers,
          lastKickCheckAt: status.checkedAt
        });
      }
    });

    await Promise.all(workers);
  }

  private async releaseSlot(slotId: number, reason: string): Promise<void> {
    const slot = this.slotState.get(slotId);
    if (!slot) return;

    if (slot.assignmentSource !== 'automatic_rotation') {
      return;
    }

    const previousUserId = slot.userId;
    const previousAssignedAtMs = toMillis(slot.assignedAt);

    const live = this.liveManager.getBySlot(slotId);
    if (live?.isLoaded) {
      await this.liveManager.requestUnload(slotId);
    }

    if (live?.channel) {
      await this.liveManager.updateConfig(slotId, { channel: null });
    }

    this.updateSlotState(slotId, {
      assignmentSource: 'automatic_rotation',
      assignmentType: slotId === PREMIUM_SLOT ? 'premium' : 'automatic',
      channelSlug: null,
      userId: null,
      assignedAt: null,
      rotationExpiresAt: null,
      playerStatus: 'empty',
      assignmentCycleId: String(this.currentCycleId)
    });

    const control = this.getSlotRuntimeControl(slotId);
    control.isTransitioning = false;
    control.loadingStartedAt = null;
    control.nextRotationAt = 0;

    if (previousUserId) {
      const runtime = this.userRuntime.get(previousUserId);
      if (runtime) {
        const nowMs = Date.now();
        if (previousAssignedAtMs > 0) {
          runtime.totalDisplayTimeMs += Math.max(0, nowMs - previousAssignedAtMs);
        }
        runtime.lastDisplayedAt = new Date(nowMs).toISOString();
        runtime.updatedAt = new Date(nowMs).toISOString();
      }
    }

    console.warn('[DISTRIBUTION] slot released', { slotId, reason });
  }

  private async validatePlayerLoad(slotId: number, expectedChannelSlug: string): Promise<boolean> {
    const startedAt = Date.now();
    const expected = normalizeChannelSlug(expectedChannelSlug);

    while (Date.now() - startedAt < SLOT_LOAD_TIMEOUT_MS) {
      const live = this.liveManager.getBySlot(slotId);
      if (!live) return false;

      const liveSlug = normalizeMaybe(live.normalizedChannel ?? live.channel);
      if (!liveSlug || normalizeChannelSlug(liveSlug) !== expected) {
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

  private getSlotRuntimeControl(slotId: number): SlotRuntimeControl {
    const existing = this.slotRuntime.get(slotId);
    if (existing) return existing;

    const created: SlotRuntimeControl = {
      isTransitioning: false,
      loadingStartedAt: null,
      lastChannelChangeAt: 0,
      nextRotationAt: 0
    };

    this.slotRuntime.set(slotId, created);
    return created;
  }

  private getAutomaticSlots(excludedSlotIds: Set<number> = new Set()): RotationSlotState[] {
    const result: RotationSlotState[] = [];

    for (let slotId = 1; slotId <= TOTAL_SLOTS; slotId += 1) {
      if (slotId === PREMIUM_SLOT) {
        continue;
      }

      if (excludedSlotIds.has(slotId)) {
        continue;
      }

      const existing = this.slotState.get(slotId);
      if (existing) {
        if (
          existing.assignmentSource === 'manual_admin' ||
          existing.assignmentSource === 'points_claim' ||
          existing.assignmentSource === 'premium_manual'
        ) {
          continue;
        }
        result.push(existing);
        continue;
      }

      result.push({
        id: slotId,
        assignmentType: slotId === PREMIUM_SLOT ? 'premium' : 'automatic',
        assignmentSource: 'automatic_rotation',
        channelSlug: null,
        userId: null,
        assignedAt: null,
        rotationExpiresAt: null,
        playerStatus: 'empty',
        assignmentCycleId: null
      });
    }

    return result.sort((a, b) => a.id - b.id);
  }

  private updateSlotState(slotId: number, patch: Partial<RotationSlotState>): void {
    const current = this.slotState.get(slotId) ?? {
      id: slotId,
      assignmentType: slotId === PREMIUM_SLOT ? ('premium' as SlotAssignmentType) : ('automatic' as SlotAssignmentType),
      assignmentSource: 'automatic_rotation' as SlotAssignmentSource,
      channelSlug: null,
      userId: null,
      assignedAt: null,
      rotationExpiresAt: null,
      playerStatus: 'empty' as SlotPlayerStatus,
      assignmentCycleId: null
    };

    this.slotState.set(slotId, {
      ...current,
      ...patch
    });
  }

  private getRotationExclusionReason(user: ConnectedRotationUser, now: number): RotationExclusionReason | null {
    const channelSlug = user.channelSlug ? normalizeChannelSlug(user.channelSlug) : null;
    const heartbeatFresh = now - toMillis(user.lastHeartbeatAt) <= APP_PRESENCE_TIMEOUT_MS;

    if (!user.appConnected) return 'app_disconnected';
    if (!heartbeatFresh) return 'heartbeat_expired';
    if (!channelSlug) return 'channel_missing';
    if (!user.isApproved) return 'rotation_disabled';
    if (user.isBlocked) return 'blocked';
    if (user.isSuspended) return 'rotation_disabled';

    if (!this.isEligibleLiveUser(user, now)) {
      if (user.kickLiveStatus === 'UNKNOWN') return 'status_not_checked';
      if (user.kickLiveStatus === 'UNCONFIGURED') return 'channel_missing';
    }

    if (user.kickLiveStatus !== 'LIVE') {
      const offlineSince = this.offlineGraceByUserId.get(user.userId) ?? now;
      if (!this.offlineGraceByUserId.has(user.userId)) {
        this.offlineGraceByUserId.set(user.userId, now);
      }
      if (now - offlineSince <= KICK_OFFLINE_GRACE_PERIOD_MS) {
        return null;
      }
      return 'channel_offline';
    }

    this.offlineGraceByUserId.delete(user.userId);

    if (!user.playbackAvailable && user.errorCode === 'PLAYBACK_FORBIDDEN') return 'kick_http_403';
    if (user.blocked) return 'blocked';
    if (user.removed) return 'removed';

    return null;
  }

  private exclusionReasonToLogLabel(reason: RotationExclusionReason): string {
    switch (reason) {
      case 'app_disconnected':
        return 'app desconectado';
      case 'heartbeat_expired':
        return 'heartbeat expirado';
      case 'channel_missing':
        return 'canal ausente';
      case 'status_not_checked':
        return 'status Kick nao verificado';
      case 'status_stale':
        return 'status Kick expirado';
      case 'channel_offline':
        return 'Kick OFFLINE';
      case 'playback_unavailable':
        return 'playback indisponivel';
      case 'blocked':
        return 'canal bloqueado';
      case 'removed':
        return 'canal removido';
      case 'kick_http_403':
        return 'Kick 403';
      case 'rotation_disabled':
        return 'rotacao desabilitada';
      case 'already_assigned':
        return 'ja atribuido';
      default:
        return reason;
    }
  }

  private exclusionReasonToAutoLabel(reason: RotationExclusionReason): string {
    switch (reason) {
      case 'app_disconnected':
        return 'APP_DISCONNECTED';
      case 'channel_offline':
        return 'KICK_OFFLINE';
      case 'status_not_checked':
      case 'status_stale':
        return 'KICK_UNKNOWN';
      case 'channel_missing':
        return 'KICK_CHANNEL_MISSING';
      default:
        return reason.toUpperCase();
    }
  }

  private async broadcastSnapshot(
    users: ConnectedRotationUser[],
    leaseUntil: string,
    eligible: EligibleChannel[],
    waitingQueueCount: number
  ): Promise<void> {
    const activeSlots = Array.from(this.slotState.values()).sort((a, b) => a.id - b.id);
    const assignedSlotsByUser = new Map<string, number[]>();

    for (const slot of activeSlots) {
      if (!slot.userId) continue;
      const list = assignedSlotsByUser.get(slot.userId) ?? [];
      list.push(slot.id);
      assignedSlotsByUser.set(slot.userId, list);
    }

    const eligibleOrderMap = new Map<string, number>();
    for (let index = 0; index < eligible.length; index += 1) {
      const item = eligible[index];
      if (!item) continue;
      eligibleOrderMap.set(item.user.userId, index);
    }

    const usersWithReason = users.map((user) => {
      const runtime = this.userRuntime.get(user.userId);
      const exclusionReason = this.getRotationExclusionReason(user, Date.now());
      const assignedSlots = assignedSlotsByUser.get(user.userId) ?? [];
      return {
        ...user,
        exclusionReason,
        queuePosition: eligibleOrderMap.get(user.userId) ?? null,
        appPresence: user.appConnected ? ('ONLINE' as const) : ('OFFLINE' as const),
        streamStatus: user.isOnline ? ('LIVE' as const) : ('OFFLINE' as const),
        currentSlotId: assignedSlots[0] ?? null,
        totalDisplayTime: Math.floor((runtime?.totalDisplayTimeMs ?? 0) / 1000),
        cycleDisplayCount: runtime?.cycleDisplayCount ?? user.rotationCount,
        cooldownUntil: null,
        inQueue: exclusionReason === null,
        reservedForSlot: null,
        updatedAt: runtime?.updatedAt ?? new Date().toISOString()
      };
    });

    const queue: RotationQueueItem[] = eligible.map((entry, index) => ({
      userId: entry.user.userId,
      channelSlug: entry.channelSlug,
      queuePosition: index,
      lastAssignedAt: entry.user.lastAssignedAt,
      rotationCount: entry.user.rotationCount,
      exclusionReason: null,
      streamStatus: 'LIVE',
      appPresence: 'ONLINE',
      queueJoinedAt: entry.runtime.eligibleSince ?? entry.user.connectedAt,
      lastDisplayedAt: entry.runtime.lastDisplayedAt,
      currentSlotId: (assignedSlotsByUser.get(entry.user.userId) ?? [])[0] ?? null,
      totalDisplayTime: Math.floor(entry.runtime.totalDisplayTimeMs / 1000),
      cycleDisplayCount: entry.runtime.cycleDisplayCount,
      cooldownUntil: null,
      eligibilityStatus: 'eligible',
      inQueue: true,
      reservedForSlot: null,
      updatedAt: entry.runtime.updatedAt
    }));

    const snapshot: RotationSnapshot = {
      generatedAt: new Date().toISOString(),
      connectedUsers: users.filter((item) => item.appConnected).length,
      eligibleOnlineUsers: eligible.length,
      queuedUsers: waitingQueueCount,
      activeSlots,
      queue,
      users: usersWithReason
    };

    await this.autoSlotService.saveRotationSnapshot(snapshot, this.instanceId, leaseUntil);
  }

  private withRuntimeKickStatus(user: ConnectedRotationUser): ConnectedRotationUser {
    const runtime = this.runtimeKickStatus.get(user.userId);
    if (!runtime) return user;

    return {
      ...user,
      kickLiveStatus: runtime.liveStatus,
      statusChecked: runtime.statusChecked,
      isOnline: runtime.isOnline,
      playbackAvailable: runtime.playbackAvailable,
      blocked: runtime.blocked,
      removed: runtime.removed,
      errorCode: runtime.errorCode,
      title: runtime.title,
      category: runtime.category,
      thumbnail: runtime.thumbnail,
      viewers: runtime.viewers,
      lastKickCheckAt: runtime.lastKickCheckAt
    };
  }
}
