import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { randomUUID } from 'node:crypto';

import { app } from 'electron';
import type { AuthSession, IAuthService, IPointsService, PresencePointsState } from '@streamlurk/shared';

import { getSupabaseAdminClient } from '../supabase/supabaseClient';

const DEVICE_FILE_NAME = 'presence-device.json';
const DEFAULT_HEARTBEAT_INTERVAL_SECONDS = 20;
const DEFAULT_DISCONNECT_TIMEOUT_SECONDS = 60;
const DEFAULT_GRACE_PERIOD_SECONDS = 60;
const DEFAULT_POINTS_PER_HOUR = 84;
const DEFAULT_MAX_CREDITABLE_GAP_SECONDS = 45;

function isTransientInfraError(error: unknown): boolean {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();
  return (
    lower.includes('522') ||
    lower.includes('cloudflare') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('<!doctype html') ||
    lower.includes('<html') ||
    raw.trim() === '{}' ||
    raw.trim().length === 0
  );
}

function toFriendlyReconnectMessage(error: unknown): string {
  const raw = error instanceof Error ? error.message : String(error ?? '');
  const lower = raw.toLowerCase();

  const looksLikeHtml = lower.includes('<!doctype html') || lower.includes('<html');
  const isGatewayTimeout = lower.includes('522') || lower.includes('connection timed out') || lower.includes('cloudflare');
  const isNetwork =
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout');

  if ((looksLikeHtml && isGatewayTimeout) || isGatewayTimeout || isNetwork) {
    return 'RECONECTANDO - servidor temporariamente indisponível';
  }

  const compact = raw.replace(/\s+/g, ' ').trim();
  if (!compact) {
    return 'RECONECTANDO - acumulo pausado';
  }

  return `RECONECTANDO - ${compact.slice(0, 140)}`;
}

function createOfflineState(userId: string | null = null): PresencePointsState {
  return {
    userId,
    appVersion: null,
    totalPoints: 0,
    reservedPoints: 0,
    availablePoints: 0,
    pointsToday: 0,
    eligibleSeconds: 0,
    currentSessionSeconds: 0,
    pointsPerHour: DEFAULT_POINTS_PER_HOUR,
    heartbeatIntervalSeconds: DEFAULT_HEARTBEAT_INTERVAL_SECONDS,
    disconnectTimeoutSeconds: DEFAULT_DISCONNECT_TIMEOUT_SECONDS,
    gracePeriodSeconds: DEFAULT_GRACE_PERIOD_SECONDS,
    maxCreditableHeartbeatGapSeconds: DEFAULT_MAX_CREDITABLE_GAP_SECONDS,
    status: 'offline',
    isAccumulating: false,
    systemEnabled: true,
    sessionValid: false,
    userBlocked: false,
    activeDeviceId: null,
    activeSessionId: null,
    connectedAt: null,
    disconnectedAt: null,
    lastHeartbeatAt: null,
    message: 'OFFLINE - abra o aplicativo para ganhar pontos',
    checkedAt: new Date().toISOString()
  };
}

export class PresencePointsService implements IPointsService {
  private readonly client = getSupabaseAdminClient();
  private readonly listeners = new Set<(state: PresencePointsState) => void>();
  private readonly authUnsubscribe: (() => void) | null;
  private currentAuthSession: AuthSession | null = null;
  private currentPresenceSessionId: string | null = null;
  private deviceId: string | null = null;
  private heartbeatTimer: NodeJS.Timeout | null = null;
  private heartbeatInFlight = false;
  private state: PresencePointsState = createOfflineState();
  private degradedLastTickMs: number | null = null;
  private degradedFractionalPoints = 0;

  constructor(private readonly authService: IAuthService) {
    this.authUnsubscribe = this.authService.onSessionChange((session) => {
      void this.handleSessionChange(session);
    });

    void this.bootstrap();
  }

  async getState(): Promise<PresencePointsState> {
    return this.state;
  }

  async refresh(): Promise<PresencePointsState> {
    if (!this.currentAuthSession) {
      this.patchState(createOfflineState());
      return this.state;
    }

    let next: PresencePointsState;
    try {
      next = await this.fetchRemoteState(this.currentAuthSession.userId);
    } catch (error) {
      if (isTransientInfraError(error)) {
        next = this.buildDegradedOnlineState(this.currentAuthSession.userId, toFriendlyReconnectMessage(error));
      } else {
        throw error;
      }
    }

    this.patchState(next);
    this.scheduleHeartbeat(next.heartbeatIntervalSeconds);
    return next;
  }

  async spendPoints(amount: number): Promise<PresencePointsState> {
    const session = this.currentAuthSession ?? (await this.authService.getSession());
    if (!session) {
      throw new Error('Sessao nao encontrada para gastar pontos.');
    }

    const { data, error } = await this.client.rpc('points_spend', {
      p_user_id: session.userId,
      p_amount: Math.max(0, Math.floor(amount))
    });

    if (error) {
      throw new Error(error.message);
    }

    const next = this.normalizeRemoteState(data, session.userId);
    this.patchState(next);
    return next;
  }

  onStateChange(callback: (state: PresencePointsState) => void): () => void {
    this.listeners.add(callback);
    return () => this.listeners.delete(callback);
  }

  async destroy(): Promise<void> {
    this.stopHeartbeat();
    if (this.authUnsubscribe) {
      this.authUnsubscribe();
    }

    await this.disconnectCurrentSession();
  }

  private async bootstrap(): Promise<void> {
    this.deviceId = await this.resolveDeviceId();
    const session = await this.authService.getSession();
    await this.handleSessionChange(session);
  }

  private async handleSessionChange(session: AuthSession | null): Promise<void> {
    const previousUserId = this.currentAuthSession?.userId ?? null;
    const nextUserId = session?.userId ?? null;

    if (previousUserId && previousUserId !== nextUserId) {
      await this.disconnectCurrentSession();
    }

    if (!session) {
      this.currentAuthSession = null;
      this.currentPresenceSessionId = null;
      this.stopHeartbeat();
      this.patchState(createOfflineState());
      return;
    }

    this.currentAuthSession = session;
    this.currentPresenceSessionId = randomUUID();
    this.patchState({
      ...this.state,
      userId: session.userId,
      userBlocked: session.profile.status === 'blocked',
      status: session.profile.status === 'blocked' ? 'offline' : 'reconnecting',
      sessionValid: true,
      isAccumulating: false,
      message:
        session.profile.status === 'blocked'
          ? 'Usuario bloqueado. Acumulo de pontos pausado.'
          : 'RECONECTANDO - acumulo pausado'
    });

    await this.sendHeartbeat();
  }

  private async sendHeartbeat(): Promise<void> {
    if (this.heartbeatInFlight || !this.currentAuthSession || !this.currentPresenceSessionId) {
      return;
    }

    this.heartbeatInFlight = true;

    try {
      if (!this.deviceId) {
        this.deviceId = await this.resolveDeviceId();
      }

      const { data, error } = await this.client.rpc('points_heartbeat', {
        p_user_id: this.currentAuthSession.userId,
        p_device_id: this.deviceId,
        p_session_id: this.currentPresenceSessionId,
        p_app_version: app.getVersion()
      });

      if (error) {
        throw new Error(error.message);
      }

      const next = this.normalizeRemoteState(data, this.currentAuthSession.userId);
      this.degradedLastTickMs = null;
      this.degradedFractionalPoints = 0;
      this.patchState(next);
      this.scheduleHeartbeat(next.heartbeatIntervalSeconds);
    } catch (error) {
      const fallbackState =
        isTransientInfraError(error)
          ? this.buildDegradedOnlineState(this.currentAuthSession.userId, toFriendlyReconnectMessage(error))
          : {
              ...this.state,
              userId: this.currentAuthSession.userId,
              status: 'reconnecting' as const,
              isAccumulating: false,
              message: toFriendlyReconnectMessage(error),
              checkedAt: new Date().toISOString()
            };
      this.patchState(fallbackState);
      this.scheduleHeartbeat(this.state.heartbeatIntervalSeconds || DEFAULT_HEARTBEAT_INTERVAL_SECONDS);
    } finally {
      this.heartbeatInFlight = false;
    }
  }

  private async disconnectCurrentSession(): Promise<void> {
    if (!this.currentAuthSession || !this.currentPresenceSessionId || !this.deviceId) {
      return;
    }

    try {
      const { data } = await this.client.rpc('points_disconnect', {
        p_user_id: this.currentAuthSession.userId,
        p_device_id: this.deviceId,
        p_session_id: this.currentPresenceSessionId
      });

      const next = this.normalizeRemoteState(data, this.currentAuthSession.userId);
      this.patchState(next);
    } catch {
      this.patchState(createOfflineState(this.currentAuthSession.userId));
    }
  }

  private scheduleHeartbeat(intervalSeconds: number): void {
    this.stopHeartbeat();
    this.heartbeatTimer = setTimeout(() => {
      void this.sendHeartbeat();
    }, Math.max(5, intervalSeconds) * 1000);
  }

  private stopHeartbeat(): void {
    if (!this.heartbeatTimer) return;
    clearTimeout(this.heartbeatTimer);
    this.heartbeatTimer = null;
  }

  private patchState(next: PresencePointsState): void {
    this.state = next;
    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private async fetchRemoteState(userId: string): Promise<PresencePointsState> {
    const { data, error } = await this.client.rpc('points_get_state', {
      p_user_id: userId
    });

    if (error) {
      throw new Error(error.message);
    }

    return this.normalizeRemoteState(data, userId);
  }

  private normalizeRemoteState(raw: unknown, fallbackUserId: string): PresencePointsState {
    const payload = (raw ?? {}) as Record<string, unknown>;
    return {
      userId: typeof payload.userId === 'string' ? payload.userId : fallbackUserId,
      appVersion: typeof payload.appVersion === 'string' ? payload.appVersion : null,
      totalPoints: Number(payload.totalPoints ?? 0),
      reservedPoints: Number(payload.reservedPoints ?? 0),
      availablePoints: Number(payload.availablePoints ?? payload.totalPoints ?? 0),
      pointsToday: Number(payload.pointsToday ?? 0),
      eligibleSeconds: Number(payload.eligibleSeconds ?? 0),
      currentSessionSeconds: Number(payload.currentSessionSeconds ?? 0),
      pointsPerHour: Number(payload.pointsPerHour ?? DEFAULT_POINTS_PER_HOUR),
      heartbeatIntervalSeconds: Number(payload.heartbeatIntervalSeconds ?? DEFAULT_HEARTBEAT_INTERVAL_SECONDS),
      disconnectTimeoutSeconds: Number(payload.disconnectTimeoutSeconds ?? DEFAULT_DISCONNECT_TIMEOUT_SECONDS),
      gracePeriodSeconds: Number(payload.gracePeriodSeconds ?? DEFAULT_GRACE_PERIOD_SECONDS),
      maxCreditableHeartbeatGapSeconds: Number(
        payload.maxCreditableHeartbeatGapSeconds ?? DEFAULT_MAX_CREDITABLE_GAP_SECONDS
      ),
      status:
        payload.status === 'online' || payload.status === 'reconnecting' || payload.status === 'offline'
          ? payload.status
          : 'offline',
      isAccumulating: Boolean(payload.isAccumulating),
      systemEnabled: Boolean(payload.systemEnabled ?? true),
      sessionValid: Boolean(payload.sessionValid),
      userBlocked: Boolean(payload.userBlocked),
      activeDeviceId: typeof payload.activeDeviceId === 'string' ? payload.activeDeviceId : null,
      activeSessionId: typeof payload.activeSessionId === 'string' ? payload.activeSessionId : null,
      connectedAt: typeof payload.connectedAt === 'string' ? payload.connectedAt : null,
      disconnectedAt: typeof payload.disconnectedAt === 'string' ? payload.disconnectedAt : null,
      lastHeartbeatAt: typeof payload.lastHeartbeatAt === 'string' ? payload.lastHeartbeatAt : null,
      message: typeof payload.message === 'string' ? payload.message : null,
      checkedAt: typeof payload.checkedAt === 'string' ? payload.checkedAt : new Date().toISOString()
    };
  }

  private buildDegradedOnlineState(userId: string, reconnectMessage: string): PresencePointsState {
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const base = this.state.userId === userId ? this.state : createOfflineState(userId);

    const tickSeconds =
      this.degradedLastTickMs === null
        ? Math.max(1, base.heartbeatIntervalSeconds || DEFAULT_HEARTBEAT_INTERVAL_SECONDS)
        : Math.max(1, Math.floor((nowMs - this.degradedLastTickMs) / 1000));

    const maxGap = Math.max(1, base.maxCreditableHeartbeatGapSeconds || DEFAULT_MAX_CREDITABLE_GAP_SECONDS);
    const creditedSeconds = Math.min(tickSeconds, maxGap);

    const pointsPerHour = Math.max(1, base.pointsPerHour || DEFAULT_POINTS_PER_HOUR);
    const rawGain = (creditedSeconds * pointsPerHour) / 3600 + this.degradedFractionalPoints;
    const gain = Math.max(0, Math.floor(rawGain));
    this.degradedFractionalPoints = rawGain - gain;
    this.degradedLastTickMs = nowMs;

    const totalPoints = Math.max(0, base.totalPoints + gain);
    const reservedPoints = Math.max(0, base.reservedPoints);
    const availablePoints = Math.max(0, totalPoints - reservedPoints);

    return {
      ...base,
      userId,
      totalPoints,
      reservedPoints,
      availablePoints,
      eligibleSeconds: Math.max(0, base.eligibleSeconds + creditedSeconds),
      currentSessionSeconds: Math.max(0, base.currentSessionSeconds + creditedSeconds),
      status: 'online',
      isAccumulating: true,
      sessionValid: true,
      appVersion: app.getVersion(),
      lastHeartbeatAt: nowIso,
      checkedAt: nowIso,
      connectedAt: base.connectedAt ?? nowIso,
      disconnectedAt: null,
      message: `ONLINE (modo degradado) - ${reconnectMessage}`
    };
  }

  private async resolveDeviceId(): Promise<string> {
    const filePath = join(app.getPath('userData'), DEVICE_FILE_NAME);
    await mkdir(dirname(filePath), { recursive: true });

    try {
      const raw = await readFile(filePath, 'utf8');
      const parsed = JSON.parse(raw) as { deviceId?: string };
      if (parsed.deviceId && parsed.deviceId.trim()) {
        return parsed.deviceId;
      }
    } catch {
      // Sem arquivo anterior: cria novo id abaixo.
    }

    const created = randomUUID();
    await writeFile(filePath, JSON.stringify({ deviceId: created }, null, 2), 'utf8');
    return created;
  }
}