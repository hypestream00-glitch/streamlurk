import { app, BrowserWindow, ipcMain, shell } from 'electron';
import { IpcChannel } from '@streamlurk/shared';
import type {
  AdminUserPatch,
  ConnectedKickChannelsPayload,
  KickSignInOptions,
  LiveQuality,
  PremiumAdminAddUserInput,
  PremiumAdminAdjustRemainingInput,
  PremiumAdminEndSessionInput,
  PremiumAdminRefundInput,
  PremiumAdminRemoveInput,
  PremiumAdminReorderInput,
  PremiumAdminStartSessionInput,
  PremiumJoinInput,
  PremiumSlotSettings,
  SignUpInput,
  SlotConfigPatch,
  SlotRotationCreateInput,
  SlotRotationUpdateInput,
  ViewBounds
} from '@streamlurk/shared';

import type { AutoUpdateService } from '../services/updates/AutoUpdateService';
import type { LiveManager } from '../services/live/LiveManager';
import type { RotationManager } from '../services/live/RotationManager';
import type { SlotQueueService } from '../services/queue/SlotQueueService';
import type { SupabaseAutoSlotService } from '../services/supabase/SupabaseAutoSlotService';
import { SupabaseAuthService } from '../services/supabase/SupabaseAuthService';
import type { ServiceContainer } from '../services/container';

interface RegisterIpcHandlersOptions {
  getWindow: () => BrowserWindow | null;
  services: ServiceContainer;
  liveManager: LiveManager;
  rotationManager: RotationManager;
  slotQueueService: SlotQueueService;
  autoUpdateService: AutoUpdateService;
  autoSlotService: SupabaseAutoSlotService;
}

interface SerializedIpcError {
  code?: string;
  status?: number;
  name: string;
  message: string;
  details?: unknown;
  hint?: string;
}

function serializeIpcError(error: unknown): SerializedIpcError {
  if (error instanceof Error) {
    try {
      const parsed = JSON.parse(error.message) as {
        name?: string;
        message?: string;
        code?: string;
        status?: number;
        details?: unknown;
        hint?: string;
      };
      if (parsed && typeof parsed === 'object' && typeof parsed.message === 'string') {
        const serialized: SerializedIpcError = {
          code: typeof parsed.code === 'string' ? parsed.code : 'KICK_AUTH_ERROR',
          name: parsed.name || error.name || 'KickAuthError',
          message: parsed.message,
          ...(typeof parsed.status === 'number' ? { status: parsed.status } : {}),
          ...(parsed.details !== undefined ? { details: parsed.details } : {}),
          ...(typeof parsed.hint === 'string' ? { hint: parsed.hint } : {})
        };
        return serialized;
      }
    } catch {
      // Mensagem nao-json; segue erro padrao abaixo.
    }

    return {
      code: 'KICK_AUTH_ERROR',
      name: error.name || 'KickAuthError',
      message: error.message || 'Não foi possível concluir o login com a Kick.'
    };
  }

  if (typeof error === 'object' && error !== null) {
    const value = error as Record<string, unknown>;
    const serialized: SerializedIpcError = {
      code: typeof value.code === 'string' ? value.code : 'KICK_AUTH_ERROR',
      name: typeof value.name === 'string' ? value.name : 'KickAuthError',
      message: String(value.message ?? value.error_description ?? value.error ?? 'Não foi possível concluir o login com a Kick.'),
      ...(typeof value.status === 'number' ? { status: value.status } : {}),
      ...(value.details !== undefined ? { details: value.details } : {}),
      ...(typeof value.hint === 'string' ? { hint: value.hint } : {})
    };
    return serialized;
  }

  return {
    code: 'KICK_AUTH_ERROR',
    name: 'KickAuthError',
    message: 'Não foi possível concluir o login com a Kick.'
  };
}

function isAllowedInAppUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    return host === 'kick.com' || host === 'www.kick.com';
  } catch {
    return false;
  }
}

function isAllowedExternalUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' || parsed.protocol === 'mailto:';
  } catch {
    return false;
  }
}

function isTransientUpstreamError(message: string): boolean {
  const lower = message.toLowerCase();
  return (
    lower.includes('upstream request timeout') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('network') ||
    lower.includes('fetch') ||
    lower.includes('cloudflare') ||
    lower.includes('522') ||
    lower.includes('<!doctype html')
  );
}

function emptyConnectedKickChannelsPayload(source: 'CONNECTED_USERS' | 'MANUAL' = 'CONNECTED_USERS'): ConnectedKickChannelsPayload {
  return {
    channels: [],
    queueText: '',
    total: 0,
    source
  };
}

export function registerIpcHandlers({ getWindow, services, liveManager, rotationManager, slotQueueService, autoUpdateService, autoSlotService }: RegisterIpcHandlersOptions): void {
  const send = <T>(channel: string, payload: T): void => {
    const window = getWindow();
    if (!window || window.isDestroyed()) {
      return;
    }

    if (!window.webContents || window.webContents.isDestroyed()) {
      return;
    }

    try {
      window.webContents.send(channel, payload);
    } catch (error) {
      console.warn('[ipc:send] skipped update because window/webContents is unavailable', {
        channel,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  };

  // --- Auth ---
  ipcMain.handle(IpcChannel.AuthSignUp, (_event, input: SignUpInput) => services.auth.signUp(input));

  ipcMain.handle(IpcChannel.AuthSignIn, (_event, email: string, password: string) =>
    services.auth.signInWithPassword(email, password)
  );

  ipcMain.handle(IpcChannel.AuthSignInWithKick, async (_event, options?: KickSignInOptions) => {
    try {
      const data = await services.auth.signInWithKick(options);
      return { ok: true, data };
    } catch (error) {
      const serialized = serializeIpcError(error);
      console.error('[AUTH:sign-in-kick]', serialized);
      return { ok: false, error: serialized };
    }
  });
  console.warn('[IPC] auth:sign-in-kick registrado');

  ipcMain.handle(IpcChannel.AuthGetKickOAuthAttempt, async (_event, attemptId: string) => {
    if (!(services.auth instanceof SupabaseAuthService)) {
      throw new Error('KICK_OAUTH_UNAVAILABLE');
    }

    return services.auth.getKickOAuthAttempt(attemptId);
  });

  ipcMain.handle(IpcChannel.AuthResetLoginSession, async () => {
    if (services.auth instanceof SupabaseAuthService) {
      await services.auth.resetLoginSession();
      return;
    }

    await services.auth.signOut();
  });

  ipcMain.handle(IpcChannel.AuthGetKickLastDiagnostic, async () => {
    if (!(services.auth instanceof SupabaseAuthService)) {
      return null;
    }

    return services.auth.getLastKickDiagnostic();
  });

  ipcMain.handle(IpcChannel.AuthExportKickDiagnostic, async () => {
    if (!(services.auth instanceof SupabaseAuthService)) {
      return null;
    }

    return services.auth.exportLatestKickDiagnosticBundle();
  });

  if (services.auth instanceof SupabaseAuthService) {
    services.auth.onOAuthDiagnostic((payload) => send(IpcChannel.AuthOAuthError, payload));
  } else {
    services.auth.onOAuthError((message) =>
      send(IpcChannel.AuthOAuthError, {
        message,
        attemptTime: new Date().toISOString(),
        correlationId: 'N/A',
        diagnosticCode: 'N/A',
        diagnosticFilePath: null,
        stage: 'AUTH_ERROR',
        endpoint: null,
        method: null,
        status: null,
        requestId: null,
        redirectUri: null,
        statePreview: null,
        codeChallengePreview: null,
        pkcePreview: null,
        error: null,
        errorDescription: message
      })
    );
  }

  ipcMain.handle(IpcChannel.AuthSignOut, () => services.auth.signOut());

  ipcMain.handle(IpcChannel.AuthGetSession, () => services.auth.getSession());

  ipcMain.handle(IpcChannel.AuthRequestPasswordReset, (_event, email: string) =>
    services.auth.requestPasswordReset(email)
  );

  services.auth.onSessionChange((session) => send(IpcChannel.AuthSessionChanged, session));

  // --- License ---
  ipcMain.handle(IpcChannel.LicenseGetMine, () => services.license.getMyLicense());

  // --- Admin ---
  ipcMain.handle(IpcChannel.AdminListUsers, () => services.admin.listUsers());
  ipcMain.handle(IpcChannel.AdminGetUsersPresence, () => autoSlotService.getUsersPresence());
  ipcMain.handle(IpcChannel.AdminUpdateUser, (_event, userId: string, patch: AdminUserPatch) =>
    services.admin.updateUser(userId, patch)
  );
  ipcMain.handle(IpcChannel.AdminRemoveUser, (_event, userId: string) => services.admin.removeUser(userId));

  // --- Logs ---
  ipcMain.handle(IpcChannel.LogsList, () => services.logs.list());

  // --- Points ---
  ipcMain.handle(IpcChannel.PointsGetState, () => services.points.getState());
  ipcMain.handle(IpcChannel.PointsRefresh, () => services.points.refresh());
  ipcMain.handle(IpcChannel.PointsSpend, (_event, amount: number) => services.points.spendPoints(amount));

  // --- System ---
  ipcMain.handle(IpcChannel.SystemOpenExternal, (_event, url: string) => {
    if (!isAllowedExternalUrl(url)) {
      throw new Error('URL não permitida para abertura externa.');
    }

    return shell.openExternal(url);
  });
  ipcMain.handle(IpcChannel.SystemOpenLogs, async () => {
    const result = await shell.openPath(app.getPath('logs'));
    if (result) {
      throw new Error('Não foi possível abrir a pasta de logs.');
    }
  });
  ipcMain.handle(
    IpcChannel.SystemOpenInApp,
    (_event, url: string, options?: { width?: number; height?: number; title?: string }) => {
      if (!isAllowedInAppUrl(url)) {
        throw new Error('URL não permitida para abertura interna.');
      }

      const parent = getWindow();
      const width = Math.max(520, Math.min(1600, Math.floor(options?.width ?? 1200)));
      const height = Math.max(520, Math.min(1200, Math.floor(options?.height ?? 860)));

      const child = new BrowserWindow({
        width,
        height,
        minWidth: 520,
        minHeight: 520,
        title: options?.title ?? 'Kick',
        ...(parent ? { parent } : {}),
        autoHideMenuBar: true,
        webPreferences: {
          contextIsolation: true,
          sandbox: true,
          nodeIntegration: false
        }
      });

      void child.loadURL(url);
    }
  );

  // --- Lives ---
  ipcMain.handle(IpcChannel.LivesGetAll, () => liveManager.getAll());

  ipcMain.handle(IpcChannel.LivesUpdateConfig, (_event, slot: number, patch: SlotConfigPatch) =>
    liveManager.updateConfig(slot, patch)
  );

  ipcMain.handle(IpcChannel.LivesToggleMute, (_event, slot: number) => liveManager.toggleMute(slot));

  ipcMain.handle(IpcChannel.LivesRequestLoad, (_event, slot: number) => liveManager.requestLoad(slot));

  ipcMain.handle(IpcChannel.LivesRequestUnload, (_event, slot: number) => liveManager.requestUnload(slot));

  ipcMain.handle(IpcChannel.LivesReload, (_event, slot: number) => liveManager.reload(slot));

  ipcMain.handle(IpcChannel.LivesRefreshStatus, (_event, slot: number) => liveManager.refreshStatus(slot));

  ipcMain.handle(IpcChannel.LivesReconcileAll, (_event, reason?: string) => liveManager.reconcileAll(reason));

  ipcMain.handle(IpcChannel.LivesCheckChannelStatus, (_event, channel: string) => liveManager.checkChannelStatus(channel));

  ipcMain.handle(IpcChannel.LivesSetQuality, (_event, slot: number, quality: LiveQuality) =>
    liveManager.setQuality(slot, quality)
  );

  ipcMain.handle(IpcChannel.LivesListRotations, (_event, slot: number) => liveManager.listRotations(slot));

  ipcMain.handle(IpcChannel.LivesAddRotation, (_event, slot: number, input: SlotRotationCreateInput) =>
    liveManager.addRotation(slot, input)
  );

  ipcMain.handle(IpcChannel.LivesRemoveRotation, (_event, slot: number, rotationId: string) =>
    liveManager.removeRotation(slot, rotationId)
  );

  ipcMain.handle(
    IpcChannel.LivesUpdateRotation,
    (_event, slot: number, rotationId: string, input: SlotRotationUpdateInput) =>
      liveManager.updateRotation(slot, rotationId, input)
  );

  ipcMain.handle(IpcChannel.LivesMoveRotation, (_event, slot: number, rotationId: string, toPosition: number) =>
    liveManager.moveRotation(slot, rotationId, toPosition)
  );

  ipcMain.handle(IpcChannel.LivesAdvanceRotation, (_event, slot: number) => liveManager.advanceRotation(slot));

  ipcMain.handle(IpcChannel.LivesEnableRotation, (_event, slot: number) => liveManager.enableRotation(slot));

  ipcMain.handle(IpcChannel.LivesDisableRotation, (_event, slot: number) => liveManager.disableRotation(slot));

  ipcMain.handle(IpcChannel.LivesSetRotationActive, (_event, slot: number, isActive: boolean) =>
    liveManager.setRotationActive(slot, isActive)
  );

  ipcMain.handle(IpcChannel.LivesGetRotationStatus, (_event, slot: number) => liveManager.getRotationStatus(slot));

  // --- Slot Queue ---
  ipcMain.handle(IpcChannel.SlotQueueGetSnapshot, async () => {
    const session = await services.auth.getSession();
    return slotQueueService.getSnapshot(session?.userId ?? null);
  });

  ipcMain.handle(IpcChannel.SlotQueueJoin, async (_event, slotId: number) => {
    const session = await services.auth.getSession();
    if (!session) throw new Error('Sessao nao encontrada.');
    return slotQueueService.joinSlot(session.userId, slotId);
  });

  ipcMain.handle(IpcChannel.SlotQueueJoinFastest, async () => {
    const session = await services.auth.getSession();
    if (!session) throw new Error('Sessao nao encontrada.');
    return slotQueueService.joinFastest(session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueueLeave, async (_event, slotId: number) => {
    const session = await services.auth.getSession();
    if (!session) throw new Error('Sessao nao encontrada.');
    return slotQueueService.leaveSlot(session.userId, slotId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumGetState, async () => {
    const session = await services.auth.getSession();
    return slotQueueService.getPremiumState(session?.userId ?? null);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumJoin, async (_event, input: PremiumJoinInput) => {
    const session = await services.auth.getSession();
    if (!session) throw new Error('Sessao nao encontrada.');
    return slotQueueService.joinPremium(session.userId, input);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumLeave, async () => {
    const session = await services.auth.getSession();
    if (!session) throw new Error('Sessao nao encontrada.');
    return slotQueueService.leavePremium(session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumEndMySession, async () => {
    const session = await services.auth.getSession();
    if (!session) throw new Error('Sessao nao encontrada.');
    return slotQueueService.endMyPremiumSession(session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminGetSettings, async () => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem acessar configuracoes premium.');
    return slotQueueService.adminGetPremiumSettings();
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminUpdateSettings, async (_event, patch: Partial<PremiumSlotSettings>) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem atualizar configuracoes premium.');
    return slotQueueService.adminUpdatePremiumSettings(patch, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminReorder, async (_event, input: PremiumAdminReorderInput) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem reordenar a fila premium.');
    return slotQueueService.adminPremiumReorder(input, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminRemove, async (_event, input: PremiumAdminRemoveInput) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem remover da fila premium.');
    return slotQueueService.adminPremiumRemove(input, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminReleaseReservation, async (_event, entryId: string) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem liberar reserva premium.');
    return slotQueueService.adminPremiumReleaseReservation(entryId, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminAddUser, async (_event, input: PremiumAdminAddUserInput) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem adicionar usuario na fila premium.');
    return slotQueueService.adminPremiumAddUser(input, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminStartSession, async (_event, input: PremiumAdminStartSessionInput) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem iniciar sessao premium.');
    return slotQueueService.adminPremiumStartSession(input, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminEndSession, async (_event, input: PremiumAdminEndSessionInput) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem encerrar sessao premium.');
    return slotQueueService.adminPremiumEndSession(input, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminRefund, async (_event, input: PremiumAdminRefundInput) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem reembolsar pontos premium.');
    return slotQueueService.adminPremiumRefund(input, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueuePremiumAdminAdjustRemaining, async (_event, input: PremiumAdminAdjustRemainingInput) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem ajustar tempo premium.');
    return slotQueueService.adminPremiumAdjustRemaining(input, session.userId);
  });

  ipcMain.handle(IpcChannel.SlotQueueAdminMove, async (_event, input) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem mover filas.');
    return slotQueueService.adminMove(input);
  });

  ipcMain.handle(IpcChannel.SlotQueueAdminRemove, async (_event, slotId: number, entryId: string) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem remover filas.');
    return slotQueueService.adminRemove(slotId, entryId);
  });

  ipcMain.handle(IpcChannel.SlotQueueAdminClear, async (_event, slotId: number) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem limpar filas.');
    return slotQueueService.adminClear(slotId);
  });

  ipcMain.handle(IpcChannel.SlotQueueAdminSetRemaining, async (_event, input) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem alterar tempo restante.');
    return slotQueueService.adminSetRemaining(input);
  });

  ipcMain.handle(IpcChannel.SlotQueueAdminOpen, async (_event, slotId: number) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem abrir slots.');
    return slotQueueService.adminOpenSlot(slotId);
  });

  ipcMain.handle(IpcChannel.SlotQueueAdminClose, async (_event, slotId: number) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem fechar slots.');
    return slotQueueService.adminCloseSlot(slotId);
  });

  ipcMain.handle(IpcChannel.SlotQueueAdminReconcile, async () => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') throw new Error('Apenas administradores podem reconciliar filas.');
    return slotQueueService.adminForceReconcile();
  });

  // Fire-and-forget: bounds podem mudar dezenas de vezes por segundo durante
  // scroll/resize, então usamos .send/.on em vez de .invoke/.handle para
  // evitar o overhead de uma Promise a cada atualização de posição.
  ipcMain.on(IpcChannel.LivesSetBounds, (_event, slot: number, bounds: ViewBounds) => {
    liveManager.setBounds(slot, bounds);
  });

  ipcMain.on(IpcChannel.LivesSetZoom, (_event, slot: number, zoomLevel: number) => {
    liveManager.setZoom(slot, zoomLevel);
  });

  ipcMain.on(IpcChannel.LivesSetVolume, (_event, slot: number, volume: number) => {
    liveManager.setVolume(slot, volume);
  });

  liveManager.onUpdate((live) => send(IpcChannel.LivesUpdated, live));

  autoSlotService.onUsersPresenceChanged(() => {
    send(IpcChannel.AdminUsersPresenceChanged, null);
  });

  // --- Auto Slots ---
  ipcMain.handle(IpcChannel.AutoSlotsGetGlobalConfig, () => autoSlotService.getGlobalConfig());

  ipcMain.handle(IpcChannel.AutoSlotsUpdateGlobalConfig, async (_event, config: Record<string, unknown>) => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') {
      throw new Error('Apenas administradores podem alterar configuracoes globais de slots.');
    }

    return autoSlotService.updateGlobalConfig(config, session.userId);
  });

  ipcMain.handle(IpcChannel.AutoSlotsGetRegisteredKickChannels, async () => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') {
      throw new Error('Apenas administradores podem listar canais Kick cadastrados.');
    }

    try {
      return await autoSlotService.getConnectedKickChannels();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isTransientUpstreamError(message)) {
        console.warn('[AUTO_SLOTS] get-registered-kick-channels transient failure:', message);
        return emptyConnectedKickChannelsPayload('CONNECTED_USERS');
      }
      throw error;
    }
  });

  ipcMain.handle(IpcChannel.AutoSlotsGetConnectedKickChannels, async () => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') {
      throw new Error('Apenas administradores podem listar canais Kick conectados.');
    }

    try {
      return await autoSlotService.getConnectedKickChannels();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isTransientUpstreamError(message)) {
        console.warn('[AUTO_SLOTS] get-connected-kick-channels transient failure:', message);
        return emptyConnectedKickChannelsPayload('CONNECTED_USERS');
      }
      throw error;
    }
  });

  ipcMain.handle(IpcChannel.AutoSlotsSyncRegisteredKickChannels, async () => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') {
      throw new Error('Apenas administradores podem sincronizar canais Kick cadastrados.');
    }

    try {
      return await autoSlotService.syncConnectedKickChannels(session.userId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isTransientUpstreamError(message)) {
        console.warn('[AUTO_SLOTS] sync-registered-kick-channels transient failure:', message);
        return emptyConnectedKickChannelsPayload('CONNECTED_USERS');
      }
      throw error;
    }
  });

  ipcMain.handle(IpcChannel.AutoSlotsSyncConnectedKickChannels, async () => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') {
      throw new Error('Apenas administradores podem sincronizar canais Kick conectados.');
    }

    try {
      return await autoSlotService.syncConnectedKickChannels(session.userId);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (isTransientUpstreamError(message)) {
        console.warn('[AUTO_SLOTS] sync-connected-kick-channels transient failure:', message);
        return emptyConnectedKickChannelsPayload('CONNECTED_USERS');
      }
      throw error;
    }
  });

  ipcMain.handle(IpcChannel.AutoSlotsReportClientStatus, async (_event, payload: Record<string, unknown>) => {
    const session = await services.auth.getSession();
    if (!session) return;

    try {
      await autoSlotService.reportClientStatus(
        {
          userId: session.userId,
          email: session.email,
          displayName: session.profile.displayName ?? session.profile.username
        },
        payload as never
      );
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const lower = message.toLowerCase();
      const transient =
        lower.includes('timeout') ||
        lower.includes('timed out') ||
        lower.includes('network') ||
        lower.includes('fetch') ||
        lower.includes('cloudflare') ||
        lower.includes('522') ||
        lower.includes('<!doctype html');

      if (transient) {
        console.warn('[AUTO_SLOTS] report-client-status transient failure:', message);
        return;
      }

      throw error;
    }
  });

  ipcMain.handle(IpcChannel.AutoSlotsListClientStatus, async () => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') {
      throw new Error('Apenas administradores podem listar status dos clientes.');
    }

    return autoSlotService.listClientStatus();
  });

  ipcMain.handle(IpcChannel.AutoSlotsGetRotationSnapshot, () => autoSlotService.getRotationSnapshot());

  ipcMain.handle(IpcChannel.AutoSlotsRunReconcile, async () => {
    const session = await services.auth.getSession();
    if (!session || session.profile.role !== 'admin') {
      throw new Error('Apenas administradores podem forcar reconciliacao.');
    }

    await rotationManager.runNow();
    return autoSlotService.getRotationSnapshot();
  });

  autoSlotService.onConfigChange((config) => send(IpcChannel.AutoSlotsConfigChanged, config));
  autoSlotService.onConnectedKickChannelsChanged((payload) => {
    send(IpcChannel.AutoSlotsConnectedKickChannelsUpdated, payload);
    send(IpcChannel.AutoSlotsRegisteredKickChannelsUpdated, payload);
  });
  autoSlotService.onClientStatusChange((status) => send(IpcChannel.AutoSlotsClientStatusChanged, status));
  autoSlotService.onRotationSnapshotChange((snapshot) => send(IpcChannel.AutoSlotsRotationSnapshotChanged, snapshot));

  // --- Updates ---
  ipcMain.handle(IpcChannel.UpdatesGetState, () => autoUpdateService.getState());
  ipcMain.handle(IpcChannel.UpdatesCheck, () => autoUpdateService.checkForUpdates('manual'));
  ipcMain.handle(IpcChannel.UpdatesDownload, () => autoUpdateService.downloadUpdate());
  ipcMain.handle(IpcChannel.UpdatesQuitAndInstall, () => autoUpdateService.installDownloadedUpdate('before-quit'));

  ipcMain.handle(IpcChannel.UpdaterGetState, () => autoUpdateService.getState());
  ipcMain.handle(IpcChannel.UpdaterCheck, () => autoUpdateService.checkForUpdates('manual'));
  ipcMain.handle(IpcChannel.UpdaterInstall, () => autoUpdateService.installDownloadedUpdate('before-quit'));

  autoUpdateService.onStateChange((state) => send(IpcChannel.UpdatesStateChanged, state));
  autoUpdateService.onStateChange((state) => send(IpcChannel.UpdaterStateChanged, state));
  autoUpdateService.onProgress((progress) => send(IpcChannel.UpdaterProgress, progress));
  autoUpdateService.onError((message) => send(IpcChannel.UpdaterError, message));
  services.points.onStateChange((state) => send(IpcChannel.PointsStateChanged, state));
  slotQueueService.onSnapshotChange((snapshot) => {
    send(IpcChannel.SlotQueueSnapshotChanged, snapshot);
    send(IpcChannel.SlotQueuePremiumStateChanged, snapshot.premium ?? null);
  });
}




