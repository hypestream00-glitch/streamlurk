import { contextBridge, ipcRenderer } from 'electron';
import { IpcChannel } from '@streamlurk/shared';
import type {
  AutoSlotClientStatus,
  AutoSlotClientStatusInput,
  ConnectedKickChannelsPayload,
  AutoSlotGlobalConfig,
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
  RotationSnapshot,
  SlotQueueAdminMoveInput,
  SlotQueueAdminSetRemainingInput,
  SlotQueueSnapshot,
  ChannelStatusCheck,
  AdminUser,
  AdminUsersPresenceResponse,
  AdminUserPatch,
  AppLog,
  AuthSession,
  KickOAuthErrorPayload,
  KickOAuthAttemptSnapshot,
  KickSignInOptions,
  KickSignInResult,
  License,
  Live,
  SlotRotation,
  SlotRotationCreateInput,
  SlotRotationUpdateInput,
  SlotRotationStatus,
  SignUpInput,
  SlotConfigPatch,
  PresencePointsState,
  UpdateProgress,
  UpdateState,
  ViewBounds
} from '@streamlurk/shared';

console.warn('[PRELOAD] loaded');
console.warn('[IPC] auth API exposed');

const api = {
  auth: {
    signUp: (input: SignUpInput): Promise<AuthSession> => ipcRenderer.invoke(IpcChannel.AuthSignUp, input),
    signIn: (email: string, password: string): Promise<AuthSession> =>
      ipcRenderer.invoke(IpcChannel.AuthSignIn, email, password),
    signInWithKick: async (options?: KickSignInOptions): Promise<KickSignInResult> => {
      const result = await ipcRenderer.invoke(IpcChannel.AuthSignInWithKick, options);
      if (!result?.ok) {
        const error = new Error(result?.error?.message ?? 'Não foi possível iniciar o login com a Kick.');
        error.name = result?.error?.name ?? 'KickAuthError';
        throw error;
      }

      return result.data as KickSignInResult;
    },
    getKickOAuthAttempt: (attemptId: string): Promise<KickOAuthAttemptSnapshot> =>
      ipcRenderer.invoke(IpcChannel.AuthGetKickOAuthAttempt, attemptId),
    resetLoginSession: (): Promise<void> => ipcRenderer.invoke(IpcChannel.AuthResetLoginSession),
    getLastKickDiagnostic: (): Promise<KickOAuthErrorPayload | null> => ipcRenderer.invoke(IpcChannel.AuthGetKickLastDiagnostic),
    exportKickDiagnostic: (): Promise<string | null> => ipcRenderer.invoke(IpcChannel.AuthExportKickDiagnostic),
    onOAuthError: (callback: (payload: KickOAuthErrorPayload) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: KickOAuthErrorPayload): void => callback(payload);
      ipcRenderer.on(IpcChannel.AuthOAuthError, listener);
      return () => ipcRenderer.removeListener(IpcChannel.AuthOAuthError, listener);
    },
    signOut: (): Promise<void> => ipcRenderer.invoke(IpcChannel.AuthSignOut),
    getSession: (): Promise<AuthSession | null> => ipcRenderer.invoke(IpcChannel.AuthGetSession),
    requestPasswordReset: (email: string): Promise<void> =>
      ipcRenderer.invoke(IpcChannel.AuthRequestPasswordReset, email),
    onSessionChanged: (callback: (session: AuthSession | null) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, session: AuthSession | null): void =>
        callback(session);
      ipcRenderer.on(IpcChannel.AuthSessionChanged, listener);
      console.warn('[IPC] renderer connected');
      return () => ipcRenderer.removeListener(IpcChannel.AuthSessionChanged, listener);
    }
  },
  license: {
    getMine: (): Promise<License | null> => ipcRenderer.invoke(IpcChannel.LicenseGetMine)
  },
  admin: {
    listUsers: (): Promise<AdminUser[]> => ipcRenderer.invoke(IpcChannel.AdminListUsers),
    getUsersPresence: (): Promise<AdminUsersPresenceResponse> => ipcRenderer.invoke(IpcChannel.AdminGetUsersPresence),
    onUsersPresenceChanged: (callback: () => void): (() => void) => {
      const listener = (): void => callback();
      ipcRenderer.on(IpcChannel.AdminUsersPresenceChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.AdminUsersPresenceChanged, listener);
    },
    updateUser: (userId: string, patch: AdminUserPatch): Promise<AdminUser> =>
      ipcRenderer.invoke(IpcChannel.AdminUpdateUser, userId, patch),
    removeUser: (userId: string): Promise<void> => ipcRenderer.invoke(IpcChannel.AdminRemoveUser, userId)
  },
  logs: {
    list: (): Promise<AppLog[]> => ipcRenderer.invoke(IpcChannel.LogsList)
  },
  points: {
    getState: (): Promise<PresencePointsState> => ipcRenderer.invoke(IpcChannel.PointsGetState),
    refresh: (): Promise<PresencePointsState> => ipcRenderer.invoke(IpcChannel.PointsRefresh),
    spend: (amount: number): Promise<PresencePointsState> => ipcRenderer.invoke(IpcChannel.PointsSpend, amount),
    onStateChanged: (callback: (state: PresencePointsState) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: PresencePointsState): void => callback(state);
      ipcRenderer.on(IpcChannel.PointsStateChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.PointsStateChanged, listener);
    }
  },
  system: {
    openExternal: (url: string): Promise<void> => ipcRenderer.invoke(IpcChannel.SystemOpenExternal, url),
    openLogs: (): Promise<void> => ipcRenderer.invoke(IpcChannel.SystemOpenLogs),
    openInApp: (
      url: string,
      options?: { width?: number; height?: number; title?: string }
    ): Promise<void> => ipcRenderer.invoke(IpcChannel.SystemOpenInApp, url, options)
  },
  lives: {
    getAll: (): Promise<Live[]> => ipcRenderer.invoke(IpcChannel.LivesGetAll),
    updateConfig: (slot: number, patch: SlotConfigPatch): Promise<Live> =>
      ipcRenderer.invoke(IpcChannel.LivesUpdateConfig, slot, patch),
    toggleMute: (slot: number): Promise<Live> => ipcRenderer.invoke(IpcChannel.LivesToggleMute, slot),
    requestLoad: (slot: number): Promise<Live> => ipcRenderer.invoke(IpcChannel.LivesRequestLoad, slot),
    requestUnload: (slot: number): Promise<Live> => ipcRenderer.invoke(IpcChannel.LivesRequestUnload, slot),
    reload: (slot: number): Promise<Live> => ipcRenderer.invoke(IpcChannel.LivesReload, slot),
    refreshStatus: (slot: number): Promise<Live> => ipcRenderer.invoke(IpcChannel.LivesRefreshStatus, slot),
    reconcileAll: (reason?: string): Promise<Live[]> => ipcRenderer.invoke(IpcChannel.LivesReconcileAll, reason),
    checkChannelStatus: (channel: string): Promise<ChannelStatusCheck> =>
      ipcRenderer.invoke(IpcChannel.LivesCheckChannelStatus, channel),
    setQuality: (slot: number, quality: string): Promise<void> =>
      ipcRenderer.invoke(IpcChannel.LivesSetQuality, slot, quality),
    setBounds: (slot: number, bounds: ViewBounds): void => {
      ipcRenderer.send(IpcChannel.LivesSetBounds, slot, bounds);
    },
    setZoom: (slot: number, zoomLevel: number): void => {
      ipcRenderer.send(IpcChannel.LivesSetZoom, slot, zoomLevel);
    },
    setVolume: (slot: number, volume: number): void => {
      ipcRenderer.send(IpcChannel.LivesSetVolume, slot, volume);
    },
    listRotations: (slot: number): Promise<SlotRotation[]> =>
      ipcRenderer.invoke(IpcChannel.LivesListRotations, slot),
    addRotation: (slot: number, input: SlotRotationCreateInput): Promise<SlotRotation[]> =>
      ipcRenderer.invoke(IpcChannel.LivesAddRotation, slot, input),
    removeRotation: (slot: number, rotationId: string): Promise<SlotRotation[]> =>
      ipcRenderer.invoke(IpcChannel.LivesRemoveRotation, slot, rotationId),
    updateRotation: (slot: number, rotationId: string, input: SlotRotationUpdateInput): Promise<SlotRotation[]> =>
      ipcRenderer.invoke(IpcChannel.LivesUpdateRotation, slot, rotationId, input),
    enableRotation: (slot: number): Promise<SlotRotationStatus> =>
      ipcRenderer.invoke(IpcChannel.LivesEnableRotation, slot),
    disableRotation: (slot: number): Promise<SlotRotationStatus> =>
      ipcRenderer.invoke(IpcChannel.LivesDisableRotation, slot),
    moveRotation: (slot: number, rotationId: string, toPosition: number): Promise<SlotRotation[]> =>
      ipcRenderer.invoke(IpcChannel.LivesMoveRotation, slot, rotationId, toPosition),
    advanceRotation: (slot: number): Promise<SlotRotationStatus> =>
      ipcRenderer.invoke(IpcChannel.LivesAdvanceRotation, slot),
    setRotationActive: (slot: number, isActive: boolean): Promise<SlotRotationStatus> =>
      ipcRenderer.invoke(IpcChannel.LivesSetRotationActive, slot, isActive),
    getRotationStatus: (slot: number): Promise<SlotRotationStatus> =>
      ipcRenderer.invoke(IpcChannel.LivesGetRotationStatus, slot),
    onUpdated: (callback: (live: Live) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, live: Live): void => callback(live);
      ipcRenderer.on(IpcChannel.LivesUpdated, listener);
      return () => ipcRenderer.removeListener(IpcChannel.LivesUpdated, listener);
    }
  },
  autoSlots: {
    getGlobalConfig: (): Promise<AutoSlotGlobalConfig> => ipcRenderer.invoke(IpcChannel.AutoSlotsGetGlobalConfig),
    updateGlobalConfig: (config: Partial<AutoSlotGlobalConfig>): Promise<AutoSlotGlobalConfig> =>
      ipcRenderer.invoke(IpcChannel.AutoSlotsUpdateGlobalConfig, config),
    getConnectedKickChannels: (): Promise<ConnectedKickChannelsPayload> =>
      ipcRenderer.invoke(IpcChannel.AutoSlotsGetConnectedKickChannels),
    syncConnectedKickChannels: (): Promise<ConnectedKickChannelsPayload> =>
      ipcRenderer.invoke(IpcChannel.AutoSlotsSyncConnectedKickChannels),
    getRegisteredKickChannels: (): Promise<ConnectedKickChannelsPayload> =>
      ipcRenderer.invoke(IpcChannel.AutoSlotsGetRegisteredKickChannels),
    syncRegisteredKickChannels: (): Promise<ConnectedKickChannelsPayload> =>
      ipcRenderer.invoke(IpcChannel.AutoSlotsSyncRegisteredKickChannels),
    reportClientStatus: (payload: AutoSlotClientStatusInput): Promise<void> =>
      ipcRenderer.invoke(IpcChannel.AutoSlotsReportClientStatus, payload),
    listClientStatus: (): Promise<AutoSlotClientStatus[]> => ipcRenderer.invoke(IpcChannel.AutoSlotsListClientStatus),
    getRotationSnapshot: (): Promise<RotationSnapshot> => ipcRenderer.invoke(IpcChannel.AutoSlotsGetRotationSnapshot),
    runReconcile: (): Promise<RotationSnapshot> => ipcRenderer.invoke(IpcChannel.AutoSlotsRunReconcile),
    onConfigChanged: (callback: (config: AutoSlotGlobalConfig) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, config: AutoSlotGlobalConfig): void => callback(config);
      ipcRenderer.on(IpcChannel.AutoSlotsConfigChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.AutoSlotsConfigChanged, listener);
    },
    onConnectedKickChannelsUpdated: (callback: (payload: ConnectedKickChannelsPayload) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: ConnectedKickChannelsPayload): void => callback(payload);
      ipcRenderer.on(IpcChannel.AutoSlotsConnectedKickChannelsUpdated, listener);
      return () => ipcRenderer.removeListener(IpcChannel.AutoSlotsConnectedKickChannelsUpdated, listener);
    },
    onRegisteredKickChannelsUpdated: (callback: (payload: ConnectedKickChannelsPayload) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, payload: ConnectedKickChannelsPayload): void => callback(payload);
      ipcRenderer.on(IpcChannel.AutoSlotsRegisteredKickChannelsUpdated, listener);
      return () => ipcRenderer.removeListener(IpcChannel.AutoSlotsRegisteredKickChannelsUpdated, listener);
    },
    onClientStatusChanged: (callback: (status: AutoSlotClientStatus) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, status: AutoSlotClientStatus): void => callback(status);
      ipcRenderer.on(IpcChannel.AutoSlotsClientStatusChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.AutoSlotsClientStatusChanged, listener);
    },
    onRotationSnapshotChanged: (callback: (snapshot: RotationSnapshot) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, snapshot: RotationSnapshot): void => callback(snapshot);
      ipcRenderer.on(IpcChannel.AutoSlotsRotationSnapshotChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.AutoSlotsRotationSnapshotChanged, listener);
    }
  },
  slotQueue: {
    getSnapshot: (): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueGetSnapshot),
    join: (slotId: number): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueJoin, slotId),
    joinFastest: (): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueJoinFastest),
    leave: (slotId: number): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueLeave, slotId),
    getPremiumState: (): Promise<PremiumSlotState> => ipcRenderer.invoke(IpcChannel.SlotQueuePremiumGetState),
    joinPremium: (input: PremiumJoinInput): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueuePremiumJoin, input),
    leavePremium: (): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueuePremiumLeave),
    endMyPremiumSession: (): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueuePremiumEndMySession),
    adminGetPremiumSettings: (): Promise<PremiumSlotSettings> => ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminGetSettings),
    adminUpdatePremiumSettings: (patch: Partial<PremiumSlotSettings>): Promise<PremiumSlotSettings> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminUpdateSettings, patch),
    adminPremiumReorder: (input: PremiumAdminReorderInput): Promise<SlotQueueSnapshot> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminReorder, input),
    adminPremiumRemove: (input: PremiumAdminRemoveInput): Promise<SlotQueueSnapshot> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminRemove, input),
    adminPremiumReleaseReservation: (entryId: string): Promise<SlotQueueSnapshot> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminReleaseReservation, entryId),
    adminPremiumAddUser: (input: PremiumAdminAddUserInput): Promise<SlotQueueSnapshot> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminAddUser, input),
    adminPremiumStartSession: (input: PremiumAdminStartSessionInput): Promise<SlotQueueSnapshot> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminStartSession, input),
    adminPremiumEndSession: (input: PremiumAdminEndSessionInput): Promise<SlotQueueSnapshot> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminEndSession, input),
    adminPremiumRefund: (input: PremiumAdminRefundInput): Promise<SlotQueueSnapshot> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminRefund, input),
    adminPremiumAdjustRemaining: (input: PremiumAdminAdjustRemainingInput): Promise<SlotQueueSnapshot> =>
      ipcRenderer.invoke(IpcChannel.SlotQueuePremiumAdminAdjustRemaining, input),
    adminMove: (input: SlotQueueAdminMoveInput): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueAdminMove, input),
    adminRemove: (slotId: number, entryId: string): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueAdminRemove, slotId, entryId),
    adminClear: (slotId: number): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueAdminClear, slotId),
    adminSetRemaining: (input: SlotQueueAdminSetRemainingInput): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueAdminSetRemaining, input),
    adminOpen: (slotId: number): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueAdminOpen, slotId),
    adminClose: (slotId: number): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueAdminClose, slotId),
    adminReconcile: (): Promise<SlotQueueSnapshot> => ipcRenderer.invoke(IpcChannel.SlotQueueAdminReconcile),
    onSnapshotChanged: (callback: (snapshot: SlotQueueSnapshot) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, snapshot: SlotQueueSnapshot): void => callback(snapshot);
      ipcRenderer.on(IpcChannel.SlotQueueSnapshotChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.SlotQueueSnapshotChanged, listener);
    },
    onPremiumStateChanged: (callback: (state: PremiumSlotState | null) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: PremiumSlotState | null): void => callback(state);
      ipcRenderer.on(IpcChannel.SlotQueuePremiumStateChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.SlotQueuePremiumStateChanged, listener);
    }
  },
  updates: {
    getState: (): Promise<UpdateState> => ipcRenderer.invoke(IpcChannel.UpdaterGetState),
    check: (): Promise<UpdateState> => ipcRenderer.invoke(IpcChannel.UpdaterCheck),
    download: (): Promise<UpdateState> => ipcRenderer.invoke(IpcChannel.UpdatesDownload),
    quitAndInstall: (): Promise<void> => ipcRenderer.invoke(IpcChannel.UpdaterInstall),
    onStateChanged: (callback: (state: UpdateState) => void): (() => void) => {
      const listener = (_event: Electron.IpcRendererEvent, state: UpdateState): void => callback(state);
      ipcRenderer.on(IpcChannel.UpdaterStateChanged, listener);
      return () => ipcRenderer.removeListener(IpcChannel.UpdaterStateChanged, listener);
    }
  }
} as const;

export type StreamLurkApi = typeof api;

const streamlurkUpdater = {
  getUpdaterState: (): Promise<UpdateState> => ipcRenderer.invoke(IpcChannel.UpdaterGetState),
  onUpdaterStateChanged: (callback: (state: UpdateState) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, state: UpdateState): void => callback(state);
    ipcRenderer.on(IpcChannel.UpdaterStateChanged, listener);
    return () => ipcRenderer.removeListener(IpcChannel.UpdaterStateChanged, listener);
  },
  onUpdaterProgress: (callback: (payload: UpdateProgress) => void): (() => void) => {
    const listener = (_event: Electron.IpcRendererEvent, payload: UpdateProgress): void => callback(payload);
    ipcRenderer.on(IpcChannel.UpdaterProgress, listener);
    return () => ipcRenderer.removeListener(IpcChannel.UpdaterProgress, listener);
  }
} as const;

export type StreamLurkUpdaterApi = typeof streamlurkUpdater;

contextBridge.exposeInMainWorld('streamlurk', api);
contextBridge.exposeInMainWorld('api', api);
contextBridge.exposeInMainWorld('streamlurkUpdater', streamlurkUpdater);




