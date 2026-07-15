import { appendFile } from 'node:fs/promises';
import { join } from 'node:path';

import { app } from 'electron';
import type {
  ChannelStatusCheck,
  ILiveRepository,
  ILiveService,
  ILogService,
  ISlotManager,
  IWebViewManager,
  Live,
  LiveEvent,
  LiveQuality,
  SlotConfigPatch
} from '@streamlurk/shared';

import { KickService } from './KickService';
import { getPlayerStrategy } from './getPlayerStrategy';
import { normalizeKickChannel } from './normalizeKickChannel';

const KICK_PLAYER_BASE_URL = 'https://player.kick.com';
const DEFAULT_PLAYER_QUALITY: LiveQuality = '160p';
const RECONCILE_INTERVAL_MS = Number.parseInt(process.env.STREAMLURK_LIVE_RECONCILE_INTERVAL_MS ?? '30000', 10);
const RECONNECT_BACKOFF_MS = [2_000, 5_000, 10_000, 20_000, 30_000] as const;
const RECONCILE_ALL_CONCURRENCY = Math.max(1, Number.parseInt(process.env.STREAMLURK_RECONCILE_CONCURRENCY ?? '3', 10) || 3);
const LIVE_PERF_LOG_FILE = 'live-perf.ndjson';
const PLAYER_HEALTH_ATTEMPTS = 5;
const PLAYER_HEALTH_INTERVAL_MS = 250;
const DIRECT_MODE_GRACE_MS = 120_000;

interface SlotRuntime {
  requestId: number;
  retryCount: number;
  retryTimer: NodeJS.Timeout | null;
  playbackUrl: string | null;
  directModeUntil: number;
}

interface ReconcileOptions {
  reason: string;
  forceRecreate?: boolean;
  skipRetry?: boolean;
}

export class LiveService implements ILiveService {
  private readonly listeners = new Set<(event: LiveEvent) => void>();
  private readonly slotQueue = new Map<number, Promise<void>>();
  private readonly slotRuntime = new Map<number, SlotRuntime>();
  private readonly kickService = new KickService();

  private reconcileTimer: NodeJS.Timeout | null = null;
  private reconcileInFlight = false;

  constructor(
    private readonly slotManager: ISlotManager,
    private readonly repository: ILiveRepository,
    private readonly webViewManager: IWebViewManager,
    private readonly logService?: ILogService
  ) {
    this.repository.onExternalChange((live) => {
      console.warn('[LiveService] external live update', {
        slot: live.slot,
        channel: live.channel,
        status: live.status
      });

      this.emit({ type: 'live:updated', live });
      void this.reconcileSlot(live.slot, { reason: 'external-change' });
    });

    this.startLiveMonitor();
  }

  getAll(): Live[] {
    return this.repository.getAll();
  }

  getBySlot(slot: number): Live | null {
    return this.repository.getBySlot(slot);
  }

  async updateConfig(slot: number, patch: SlotConfigPatch): Promise<Live> {
    this.assertValidSlot(slot);

    return this.runInSlotQueue(slot, async () => {
      const current = this.getLiveOrThrow(slot);
      const normalizedChannel = normalizeKickChannel(patch.channel);
      const channelChanged = normalizedChannel !== current.normalizedChannel;

      if (channelChanged) {
        const runtime = this.getRuntime(slot);
        runtime.directModeUntil = 0;
        this.webViewManager.unload(slot);
        this.clearRetryTimer(slot);
      }

      const updated = await this.repository.update(slot, {
        channel: normalizedChannel,
        normalizedChannel,
        status: 'idle',
        isApiOnline: false,
        isActuallyPlaying: false,
        playbackUrl: null,
        playbackParent: null,
        retryCount: 0,
        isLoaded: false,
        loadedAt: null,
        viewerCount: 0,
        title: null,
        category: null,
        description: null,
        thumbnail: null,
        startedAt: null,
        lastCheckedAt: null,
        lastError: null
      });

      this.emit({ type: 'live:updated', live: updated });

      if (normalizedChannel) {
        void this.reconcileSlot(slot, { reason: 'config-updated' });
      }

      return updated;
    });
  }

  async toggleMute(slot: number): Promise<Live> {
    this.assertValidSlot(slot);

    return this.runInSlotQueue(slot, async () => {
      const current = this.getLiveOrThrow(slot);
      const nextMuted = !current.isMuted;
      this.webViewManager.setMuted(slot, nextMuted);

      const updated = await this.repository.update(slot, { isMuted: nextMuted });
      this.emit({ type: 'live:updated', live: updated });
      return updated;
    });
  }

  async requestLoad(slot: number): Promise<Live> {
    this.assertValidSlot(slot);
    return this.reconcileSlot(slot, { reason: 'manual-load', forceRecreate: true });
  }

  async requestUnload(slot: number): Promise<Live> {
    this.assertValidSlot(slot);

    return this.runInSlotQueue(slot, async () => {
      this.webViewManager.unload(slot);
      this.clearRetryTimer(slot);
      const runtime = this.getRuntime(slot);
      runtime.directModeUntil = 0;

      const current = this.getLiveOrThrow(slot);
      const updated = await this.repository.update(slot, {
        status: current.normalizedChannel ? 'offline' : 'idle',
        isApiOnline: false,
        isActuallyPlaying: false,
        isLoaded: false,
        loadedAt: null,
        playbackUrl: null,
        retryCount: 0,
        lastError: null
      });

      this.emit({ type: 'live:updated', live: updated });
      return updated;
    });
  }

  async reload(slot: number): Promise<Live> {
    this.assertValidSlot(slot);
    return this.reconcileSlot(slot, { reason: 'manual-reload', forceRecreate: true });
  }

  async refreshStatus(slot: number): Promise<Live> {
    this.assertValidSlot(slot);
    return this.reconcileSlot(slot, { reason: 'manual-refresh' });
  }

  async reconcileAll(reason = 'manual-reconcile'): Promise<Live[]> {
    if (this.reconcileInFlight) {
      return this.getAll();
    }

    this.reconcileInFlight = true;

    try {
      const slots = this.getAll().map((live) => live.slot);
      await this.runWithConcurrency(slots, RECONCILE_ALL_CONCURRENCY, async (slot) => {
        await this.reconcileSlot(slot, { reason }).catch((error) => {
          console.warn('[LiveService] slot reconcile failed', {
            slot,
            reason,
            error: error instanceof Error ? error.message : String(error)
          });
        });
      });

      return this.getAll();
    } finally {
      this.reconcileInFlight = false;
    }
  }

  async checkChannelStatus(channel: string): Promise<ChannelStatusCheck> {
    const normalized = normalizeKickChannel(channel);
    const checkedAt = new Date().toISOString();

    if (!normalized) {
      return {
        slug: '',
        exists: false,
        statusChecked: true,
        isOnline: false,
        playbackAvailable: false,
        isBlocked: false,
        isRemoved: true,
        checkedAt,
        viewerCount: null,
        title: null,
        category: null,
        thumbnail: null,
        startedAt: null,
        errorCode: 'INVALID_SLUG',
        errorMessage: 'Canal inválido para rotação.'
      };
    }

    try {
      const status = await this.kickService.getChannelStatus(normalized);
      const playbackAvailable =
        status.isLive &&
        Boolean(status.playbackUrl) &&
        (status.playbackUrl ? await this.kickService.validatePlaybackUrl(status.playbackUrl) : false);

      return {
        slug: normalized,
        exists: status.exists,
        statusChecked: true,
        isOnline: status.isLive,
        playbackAvailable,
        isBlocked: false,
        isRemoved: !status.exists,
        checkedAt,
        viewerCount: status.viewers,
        title: status.title,
        category: status.category,
        thumbnail: status.thumbnail,
        startedAt: status.startedAt,
        errorCode: null,
        errorMessage: null
      };
    } catch (error) {
      const serialized = this.kickService.classifyError(error);
      if (serialized.code === 'PLAYBACK_FORBIDDEN') {
        return {
          slug: normalized,
          exists: true,
          statusChecked: true,
          isOnline: true,
          playbackAvailable: true,
          isBlocked: false,
          isRemoved: false,
          checkedAt,
          viewerCount: null,
          title: null,
          category: null,
          thumbnail: null,
          startedAt: null,
          errorCode: serialized.code,
          errorMessage: serialized.message
        };
      }

      return {
        slug: normalized,
        exists: true,
        statusChecked: true,
        isOnline: false,
        playbackAvailable: false,
        isBlocked: serialized.code === 'EMBED_BLOCKED' || serialized.code === 'PLAYBACK_FORBIDDEN',
        isRemoved: false,
        checkedAt,
        viewerCount: null,
        title: null,
        category: null,
        thumbnail: null,
        startedAt: null,
        errorCode: serialized.code,
        errorMessage: serialized.message
      };
    }
  }

  subscribe(listener: (event: LiveEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  destroy(): void {
    if (this.reconcileTimer) {
      clearInterval(this.reconcileTimer);
      this.reconcileTimer = null;
    }

    for (const runtime of this.slotRuntime.values()) {
      if (runtime.retryTimer) {
        clearTimeout(runtime.retryTimer);
      }
    }

    this.slotRuntime.clear();
    this.slotQueue.clear();
  }

  private startLiveMonitor(): void {
    const intervalMs = Number.isFinite(RECONCILE_INTERVAL_MS) && RECONCILE_INTERVAL_MS > 0 ? RECONCILE_INTERVAL_MS : 30_000;

    this.reconcileTimer = setInterval(() => {
      void this.reconcileAll('monitor-interval');
    }, intervalMs);

    console.warn('[LiveMonitor] started', { intervalMs });
    void this.reconcileAll('startup');
  }

  private async reconcileSlot(slot: number, options: ReconcileOptions): Promise<Live> {
    this.assertValidSlot(slot);

    return this.runInSlotQueue(slot, async () => {
      const startedAtMs = Date.now();
      const runtime = this.getRuntime(slot);
      const requestId = ++runtime.requestId;
      const current = this.getLiveOrThrow(slot);

      if (!current.normalizedChannel) {
        runtime.directModeUntil = 0;
        this.webViewManager.unload(slot);
        const idle = await this.repository.update(slot, {
          status: 'idle',
          isApiOnline: false,
          isActuallyPlaying: false,
          isLoaded: false,
          loadedAt: null,
          playbackUrl: null,
          retryCount: 0,
          lastCheckedAt: new Date().toISOString(),
          lastError: null
        });
        this.emit({ type: 'live:updated', live: idle });
        return idle;
      }

      const checking = await this.repository.update(slot, {
        status: runtime.retryCount > 0 ? 'retrying' : 'checking',
        isApiOnline: false,
        isActuallyPlaying: false,
        isLoaded: false,
        loadedAt: null,
        retryCount: runtime.retryCount,
        lastCheckedAt: new Date().toISOString(),
        lastError: null
      });
      this.emit({ type: 'live:updated', live: checking });
      this.logPerformanceSample('slot-checking', slot, {
        reason: options.reason,
        retryCount: runtime.retryCount,
        channel: current.normalizedChannel
      });

      if (runtime.directModeUntil > Date.now() && this.webViewManager.isLoaded(slot) && !options.forceRecreate) {
        const directHealth = await this.waitForPlayerHealth(slot);
        if (directHealth.state === 'ok') {
          const keepPlaying = await this.repository.update(slot, {
            status: 'playing',
            isApiOnline: false,
            isActuallyPlaying: true,
            isLoaded: true,
            loadedAt: current.loadedAt ?? new Date().toISOString(),
            retryCount: 0,
            lastError: null,
            lastCheckedAt: new Date().toISOString()
          });

          this.emit({ type: 'live:updated', live: keepPlaying });
          this.logPerformanceSample('slot-direct-reused', slot, {
            reason: options.reason,
            channel: current.normalizedChannel
          });
          return keepPlaying;
        }

        runtime.directModeUntil = 0;
      }

      try {
        const statusStartedAtMs = Date.now();
        const channelSnapshot = await this.kickService.getChannelStatus(current.normalizedChannel);
        const statusDurationMs = Date.now() - statusStartedAtMs;
        if (requestId !== runtime.requestId) {
          return this.getLiveOrThrow(slot);
        }

        if (!channelSnapshot.exists || !channelSnapshot.isLive) {
          this.webViewManager.unload(slot);
          runtime.playbackUrl = null;

          const offline = await this.repository.update(slot, {
            status: 'offline',
            isApiOnline: false,
            isActuallyPlaying: false,
            isLoaded: false,
            loadedAt: null,
            playbackUrl: null,
            viewerCount: channelSnapshot.viewers ?? 0,
            title: channelSnapshot.title,
            category: channelSnapshot.category,
            description: channelSnapshot.category,
            thumbnail: channelSnapshot.thumbnail,
            startedAt: channelSnapshot.startedAt,
            streamerName: channelSnapshot.streamerName,
            avatarUrl: channelSnapshot.avatarUrl,
            retryCount: 0,
            lastCheckedAt: new Date().toISOString(),
            lastError: null
          });

          this.emit({ type: 'live:updated', live: offline });
          return offline;
        }

        const playbackUrl = channelSnapshot.playbackUrl;
        if (!playbackUrl) {
          throw new Error('Canal online, mas sem playback_url válida.');
        }

        const validationStartedAtMs = Date.now();
        const playbackValid = await this.kickService.validatePlaybackUrl(playbackUrl);
        const validationDurationMs = Date.now() - validationStartedAtMs;
        if (!playbackValid) {
          throw new Error('URL de reprodução expirada ou inválida.');
        }

        const strategy = getPlayerStrategy(
          {
            isDev: Boolean(process.env.ELECTRON_RENDERER_URL),
            rendererOrigin: this.getEmbedParent()
          },
          {
            hasPlaybackUrl: Boolean(playbackUrl),
            embedLikelyBlocked: false,
            canUseWebContentsView: true,
            allowHlsFallback: false
          }
        );

        const online = await this.repository.update(slot, {
          status: 'online',
          isApiOnline: true,
          isActuallyPlaying: false,
          isLoaded: false,
          loadedAt: null,
          playbackUrl,
          playbackParent: this.getEmbedParent(),
          playerStrategy: strategy,
          retryCount: runtime.retryCount,
          viewerCount: channelSnapshot.viewers ?? 0,
          title: channelSnapshot.title,
          category: channelSnapshot.category,
          description: channelSnapshot.category,
          thumbnail: channelSnapshot.thumbnail,
          startedAt: channelSnapshot.startedAt,
          streamerName: channelSnapshot.streamerName,
          avatarUrl: channelSnapshot.avatarUrl,
          lastCheckedAt: new Date().toISOString()
        });
        this.emit({ type: 'live:updated', live: online });

        const loadingPlayer = await this.repository.update(slot, {
          status: 'loading_player',
          isApiOnline: true,
          isActuallyPlaying: false,
          isLoaded: false,
          loadedAt: null,
          playbackUrl,
          playbackParent: this.getEmbedParent(),
          playerStrategy: strategy,
          retryCount: runtime.retryCount,
          viewerCount: channelSnapshot.viewers ?? 0,
          title: channelSnapshot.title,
          category: channelSnapshot.category,
          description: channelSnapshot.category,
          thumbnail: channelSnapshot.thumbnail,
          startedAt: channelSnapshot.startedAt,
          streamerName: channelSnapshot.streamerName,
          avatarUrl: channelSnapshot.avatarUrl,
          lastCheckedAt: new Date().toISOString()
        });
        this.emit({ type: 'live:updated', live: loadingPlayer });

        const shouldRecreate = options.forceRecreate || !this.webViewManager.isLoaded(slot) || runtime.playbackUrl !== playbackUrl;

        if (shouldRecreate) {
          this.webViewManager.unload(slot);
          const playerUrl = this.buildPlayerUrl(current.normalizedChannel);

          console.warn(`[PlayerManager][slot-${slot}] creating player`, {
            channel: current.normalizedChannel,
            strategy,
            playerUrl
          });

          const loadStartedAtMs = Date.now();
          await this.webViewManager.load(slot, playerUrl);
          const loadDurationMs = Date.now() - loadStartedAtMs;
          this.webViewManager.setMuted(slot, current.isMuted);

          console.warn(`[LivePerf][slot-${slot}] recreate`, {
            reason: options.reason,
            statusMs: statusDurationMs,
            playbackValidationMs: validationDurationMs,
            webViewLoadMs: loadDurationMs
          });
          this.logPerformanceSample('slot-recreate', slot, {
            reason: options.reason,
            statusMs: statusDurationMs,
            playbackValidationMs: validationDurationMs,
            webViewLoadMs: loadDurationMs,
            channel: current.normalizedChannel,
            strategy
          });
        }

        const healthStartedAtMs = Date.now();
        const health = await this.waitForPlayerHealth(slot);
        const healthDurationMs = Date.now() - healthStartedAtMs;
        if (health.state === 'blocked') {
          throw new Error(`Embed bloqueado pela Kick: ${health.detail}`);
        }
        if (health.state === 'offline') {
          throw new Error(`Canal online na API, mas player reportou offline: ${health.detail}`);
        }
        if (health.state === 'empty') {
          throw new Error(`Player vazio após carregamento: ${health.detail}`);
        }
        if (health.state !== 'ok') {
          throw new Error(`Nao foi possivel confirmar reproducao do player: ${health.detail}`);
        }

        runtime.playbackUrl = playbackUrl;
        runtime.retryCount = 0;
        runtime.directModeUntil = 0;
        this.clearRetryTimer(slot);

        const playing = await this.repository.update(slot, {
          status: 'playing',
          isApiOnline: true,
          isActuallyPlaying: true,
          isLoaded: true,
          loadedAt: new Date().toISOString(),
          playbackUrl,
          retryCount: 0,
          lastError: null,
          lastCheckedAt: new Date().toISOString()
        });

        console.warn(`[PlayerManager][slot-${slot}] playing`);
        console.warn(`[LivePerf][slot-${slot}] ready`, {
          reason: options.reason,
          totalMs: Date.now() - startedAtMs,
          statusMs: statusDurationMs,
          playbackValidationMs: validationDurationMs,
          healthMs: healthDurationMs
        });
        this.logPerformanceSample('slot-ready', slot, {
          reason: options.reason,
          totalMs: Date.now() - startedAtMs,
          statusMs: statusDurationMs,
          playbackValidationMs: validationDurationMs,
          healthMs: healthDurationMs,
          channel: current.normalizedChannel,
          strategy
        });

        this.emit({ type: 'live:updated', live: playing });
        this.scheduleInitialQuality(slot);
        return playing;
      } catch (error) {
        const serializedError = this.kickService.classifyError(error);
        const lowerMessage = serializedError.message.toLowerCase();
        const forbidden = serializedError.code === 'PLAYBACK_FORBIDDEN';
        const network = serializedError.code === 'NETWORK';
        const blocked = lowerMessage.includes('embed bloqueado') || lowerMessage.includes('blocked');

        if ((forbidden || network) && current.normalizedChannel) {
          const directLoad = await this.tryDirectPlayerLoad(slot, current.normalizedChannel, current.isMuted, options.forceRecreate ?? false);
          if (directLoad) {
            runtime.retryCount = 0;
            if (forbidden) {
              runtime.directModeUntil = Date.now() + DIRECT_MODE_GRACE_MS;
            }
            this.clearRetryTimer(slot);
            return directLoad;
          }
        }

        this.webViewManager.unload(slot);
        runtime.playbackUrl = null;
        runtime.directModeUntil = 0;

        if (!options.skipRetry && serializedError.retryable && !forbidden) {
          runtime.retryCount += 1;
          this.scheduleRetry(slot, runtime.retryCount);
        } else if (forbidden) {
          runtime.retryCount = 0;
        }

        const status = forbidden ? 'offline' : blocked ? 'blocked' : 'error';

        const failed = await this.repository.update(slot, {
          status,
          isApiOnline: false,
          isActuallyPlaying: false,
          isLoaded: false,
          loadedAt: null,
          retryCount: runtime.retryCount,
          lastError: forbidden ? null : serializedError,
          lastCheckedAt: new Date().toISOString()
        });

        this.emit({ type: 'live:updated', live: failed });
        if (!forbidden) {
          this.emit({ type: 'live:error', slot, error: serializedError });
        }

        console.warn(`[PlayerManager][slot-${slot}] ${status}`, {
          code: serializedError.code,
          message: serializedError.message,
          retryCount: runtime.retryCount
        });
        this.logPerformanceSample('slot-failed', slot, {
          reason: options.reason,
          status,
          code: serializedError.code,
          message: serializedError.message,
          retryCount: runtime.retryCount,
          channel: current.normalizedChannel
        });

        return failed;
      }
    });
  }

  private scheduleRetry(slot: number, retryCount: number): void {
    const runtime = this.getRuntime(slot);
    this.clearRetryTimer(slot);

    const backoffIndex = Math.min(Math.max(0, retryCount - 1), RECONNECT_BACKOFF_MS.length - 1);
    const delayMs = RECONNECT_BACKOFF_MS[backoffIndex];

    runtime.retryTimer = setTimeout(() => {
      runtime.retryTimer = null;
      console.warn(`[PlayerManager][slot-${slot}] retry ${retryCount}/${RECONNECT_BACKOFF_MS.length}`);
      void this.reconcileSlot(slot, { reason: 'auto-retry', skipRetry: true });
    }, delayMs);
  }

  private clearRetryTimer(slot: number): void {
    const runtime = this.slotRuntime.get(slot);
    if (!runtime?.retryTimer) return;
    clearTimeout(runtime.retryTimer);
    runtime.retryTimer = null;
  }

  private getEmbedParent(): string | null {
    try {
      const rendererUrl = process.env.ELECTRON_RENDERER_URL;
      if (rendererUrl) {
        return new URL(rendererUrl).hostname;
      }
      return null;
    } catch {
      return null;
    }
  }

  private buildPlayerUrl(channel: string): string {
    return `${KICK_PLAYER_BASE_URL}/${encodeURIComponent(channel)}`;
  }

  private async tryDirectPlayerLoad(
    slot: number,
    channel: string,
    isMuted: boolean,
    forceRecreate: boolean
  ): Promise<Live | null> {
    try {
      const startedAtMs = Date.now();
      const strategy = getPlayerStrategy(
        {
          isDev: Boolean(process.env.ELECTRON_RENDERER_URL),
          rendererOrigin: this.getEmbedParent()
        },
        {
          hasPlaybackUrl: false,
          embedLikelyBlocked: false,
          canUseWebContentsView: true,
          allowHlsFallback: false
        }
      );

      const loadingPlayer = await this.repository.update(slot, {
        status: 'loading_player',
        isApiOnline: false,
        isActuallyPlaying: false,
        isLoaded: false,
        loadedAt: null,
        playbackUrl: null,
        playbackParent: this.getEmbedParent(),
        playerStrategy: strategy,
        lastCheckedAt: new Date().toISOString(),
        lastError: null
      });
      this.emit({ type: 'live:updated', live: loadingPlayer });

      if (forceRecreate || !this.webViewManager.isLoaded(slot)) {
        this.webViewManager.unload(slot);
        const playerUrl = this.buildPlayerUrl(channel);

        const loadStartedAtMs = Date.now();
        await this.webViewManager.load(slot, playerUrl);
        const loadDurationMs = Date.now() - loadStartedAtMs;
        this.webViewManager.setMuted(slot, isMuted);

        console.warn(`[LivePerf][slot-${slot}] direct-load`, {
          webViewLoadMs: loadDurationMs
        });
        this.logPerformanceSample('slot-direct-load', slot, {
          webViewLoadMs: loadDurationMs,
          channel,
          strategy
        });
      }

      const healthStartedAtMs = Date.now();
      const health = await this.waitForPlayerHealth(slot);
      const healthDurationMs = Date.now() - healthStartedAtMs;
      if (health.state !== 'ok') {
        return null;
      }

      const playing = await this.repository.update(slot, {
        status: 'playing',
        isApiOnline: false,
        isActuallyPlaying: true,
        isLoaded: true,
        loadedAt: new Date().toISOString(),
        retryCount: 0,
        lastError: null,
        lastCheckedAt: new Date().toISOString()
      });

      console.warn(`[LivePerf][slot-${slot}] direct-ready`, {
        totalMs: Date.now() - startedAtMs,
        healthMs: healthDurationMs
      });
      this.logPerformanceSample('slot-direct-ready', slot, {
        totalMs: Date.now() - startedAtMs,
        healthMs: healthDurationMs,
        channel,
        strategy
      });

      this.emit({ type: 'live:updated', live: playing });
      this.scheduleInitialQuality(slot);
      return playing;
    } catch {
      return null;
    }
  }

  private scheduleInitialQuality(slot: number): void {
    void this.webViewManager.setQuality(slot, DEFAULT_PLAYER_QUALITY).catch((error) => {
      console.warn('[LiveService] failed to apply initial quality', {
        slot,
        error: error instanceof Error ? error.message : String(error)
      });
    });
  }

  private async waitForPlayerHealth(slot: number): Promise<ReturnType<IWebViewManager['inspectPlayerHealth']> extends Promise<infer T> ? T : never> {
    let lastProbe = await this.webViewManager.inspectPlayerHealth(slot);

    for (let attempt = 0; attempt < PLAYER_HEALTH_ATTEMPTS; attempt += 1) {
      if (lastProbe.state === 'ok' || lastProbe.state === 'blocked' || lastProbe.state === 'offline') {
        return lastProbe;
      }

      if (attempt === PLAYER_HEALTH_ATTEMPTS - 1) {
        return lastProbe;
      }

      await new Promise((resolve) => setTimeout(resolve, PLAYER_HEALTH_INTERVAL_MS));
      lastProbe = await this.webViewManager.inspectPlayerHealth(slot);
    }

    return lastProbe;
  }

  private logPerformanceSample(message: string, slot: number, meta: Record<string, unknown>): void {
    const payload = {
      slot,
      ...meta,
      sampledAt: new Date().toISOString()
    };

    if (this.logService) {
      void this.logService.append('info', 'live-perf', message, payload);
    }

    void this.appendPerformanceFileSample(message, payload);
  }

  private async runWithConcurrency<T>(items: T[], concurrency: number, worker: (item: T) => Promise<void>): Promise<void> {
    if (items.length === 0) return;

    const limit = Math.max(1, concurrency);
    let index = 0;

    const runner = async (): Promise<void> => {
      while (index < items.length) {
        const currentIndex = index;
        index += 1;
        const item = items[currentIndex];
        if (typeof item === 'undefined') {
          continue;
        }
        await worker(item);
      }
    };

    const runners = Array.from({ length: Math.min(limit, items.length) }, () => runner());
    await Promise.all(runners);
  }

  private async appendPerformanceFileSample(message: string, meta: Record<string, unknown>): Promise<void> {
    try {
      const filePath = join(app.getPath('userData'), LIVE_PERF_LOG_FILE);
      const line = JSON.stringify({ scope: 'live-perf', message, meta }) + '\n';
      await appendFile(filePath, line, 'utf8');
    } catch (error) {
      console.warn('[LiveService] failed to write local performance sample', {
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  private getRuntime(slot: number): SlotRuntime {
    const existing = this.slotRuntime.get(slot);
    if (existing) {
      return existing;
    }

    const created: SlotRuntime = {
      requestId: 0,
      retryCount: 0,
      retryTimer: null,
      playbackUrl: null,
      directModeUntil: 0
    };

    this.slotRuntime.set(slot, created);
    return created;
  }

  private runInSlotQueue(slot: number, task: () => Promise<Live>): Promise<Live> {
    const previous = this.slotQueue.get(slot) ?? Promise.resolve();
    let result = this.getLiveOrThrow(slot);

    const next = previous
      .catch(() => {
        return;
      })
      .then(async () => {
        result = await task();
      });

    this.slotQueue.set(slot, next);
    return next.then(() => result);
  }

  private assertValidSlot(slot: number): void {
    if (!this.slotManager.isValidSlot(slot)) {
      throw new Error(`Slot ${slot} inválido.`);
    }
  }

  private getLiveOrThrow(slot: number): Live {
    const live = this.repository.getBySlot(slot);
    if (!live) {
      throw new Error(`Não existe live registrada para o slot ${slot}.`);
    }

    return live;
  }

  private emit(event: LiveEvent): void {
    for (const listener of this.listeners) {
      listener(event);
    }
  }
}

