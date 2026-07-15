import path from 'node:path';
import { createHash } from 'node:crypto';
import { readdir } from 'node:fs/promises';
import { writeFile } from 'node:fs/promises';
import { appendFile, mkdir } from 'node:fs/promises';

import { app, BrowserWindow, dialog } from 'electron';

import { registerIpcHandlers } from './ipc/registerIpcHandlers';
import {
  extractKickCallbackUrl,
  KICK_PROTOCOL_SCHEME,
  parseKickCallbackUrl,
  validateKickCallbackPayload
} from './oauth/kickProtocol';
import { runDiagnostics } from './diagnostics/runDiagnostics';
import { LiveManager } from './services/live/LiveManager';
import { RotationManager } from './services/live/RotationManager';
import { SlotQueueService } from './services/queue/SlotQueueService';
import { ServiceContainer } from './services/container';
import { SupabaseAuthService } from './services/supabase/SupabaseAuthService';
import { SupabaseAutoSlotService } from './services/supabase/SupabaseAutoSlotService';
import { AutoUpdateService } from './services/updates/AutoUpdateService';
import { createMainWindow } from './windows/createMainWindow';

const SAFE_GPU_MODE_ENABLED = process.env.STREAMLURK_SAFE_GPU_MODE !== 'false';
const appState = app as Electron.App & { __streamlurkShuttingDown?: boolean };
appState.__streamlurkShuttingDown = false;

if (SAFE_GPU_MODE_ENABLED) {
  // Improves startup stability on machines with problematic GPU drivers.
  app.commandLine.appendSwitch('disable-gpu');
  app.disableHardwareAcceleration();
}

const SINGLE_INSTANCE_ACQUIRED = app.requestSingleInstanceLock();

if (!SINGLE_INSTANCE_ACQUIRED) {
  app.quit();
} else {
  const bootLogPath = path.join(app.getPath('userData'), 'logs', 'boot.log');
  const appendBootLog = async (message: string): Promise<void> => {
    try {
      await mkdir(path.dirname(bootLogPath), { recursive: true });
      await appendFile(bootLogPath, `${new Date().toISOString()} ${message}\n`, 'utf8');
    } catch {
      // Nao bloqueia o app por falha de log.
    }
  };

  const formatUnknownError = (error: unknown): { message: string; stack?: string; cause?: string } => {
    if (error instanceof Error) {
      const message = String(error.message ?? 'Erro desconhecido').slice(0, 1200);
      const stack = typeof error.stack === 'string' ? error.stack.slice(0, 2000) : undefined;
      const cause = (error as Error & { cause?: unknown }).cause;
      return {
        message,
        ...(stack ? { stack } : {}),
        ...(cause !== undefined ? { cause: String(cause).slice(0, 500) } : {})
      };
    }

    const raw = String(error ?? 'Erro desconhecido');
    return { message: raw.slice(0, 1200) };
  };

  console.warn('[BOOT] app starting');
  void appendBootLog('[BOOT] app starting');

  process.on('unhandledRejection', (reason) => {
    const serialized = formatUnknownError(reason);
    console.error('[BOOT] unhandledRejection', serialized);
    pushRuntimeError('unhandledRejection', serialized.message);
    void appendBootLog(`[BOOT] unhandledRejection=${serialized.message}`);
    if (serialized.stack) {
      void appendBootLog(`[BOOT] unhandledRejection.stack=${serialized.stack}`);
    }
    if (serialized.cause) {
      void appendBootLog(`[BOOT] unhandledRejection.cause=${serialized.cause}`);
    }
  });

  process.on('uncaughtException', (error) => {
    const serialized = formatUnknownError(error);
    console.error('[BOOT] uncaughtException', serialized);
    pushRuntimeError('uncaughtException', serialized.message);
    void appendBootLog(`[BOOT] uncaughtException=${serialized.message}`);
    if (serialized.stack) {
      void appendBootLog(`[BOOT] uncaughtException.stack=${serialized.stack}`);
    }
    if (serialized.cause) {
      void appendBootLog(`[BOOT] uncaughtException.cause=${serialized.cause}`);
    }
  });

  console.warn(`[BOOT] version=${app.getVersion()}`);
  void appendBootLog(`[BOOT] version=${app.getVersion()}`);
  console.warn(`[BOOT] appPath=${app.getAppPath()}`);
  void appendBootLog(`[BOOT] appPath=${app.getAppPath()}`);
  console.warn(`[BOOT] userDataPath=${app.getPath('userData')}`);
  void appendBootLog(`[BOOT] userDataPath=${app.getPath('userData')}`);
  console.warn(`[BOOT] resourcesPath=${process.resourcesPath}`);
  void appendBootLog(`[BOOT] resourcesPath=${process.resourcesPath}`);
  console.warn(`[BOOT] sessionDataPath=${app.getPath('sessionData')}`);
  void appendBootLog(`[BOOT] sessionDataPath=${app.getPath('sessionData')}`);
  console.warn(`[BOOT] cachePath=${app.getPath('cache')}`);
  void appendBootLog(`[BOOT] cachePath=${app.getPath('cache')}`);

  const logRuntimeDirectories = async (): Promise<void> => {
    const resourceDir = process.resourcesPath;
    const sessionDataPath = app.getPath('sessionData');
    const cachePath = app.getPath('cache');

    const logDirectory = async (label: string, directoryPath: string): Promise<void> => {
      try {
        const entries = await readdir(directoryPath, { withFileTypes: true });
        const names = entries.slice(0, 40).map((entry) => `${entry.isDirectory() ? '[D]' : '[F]'} ${entry.name}`);
        console.warn(`[BOOT] ${label} entries=`, names);
        void appendBootLog(`[BOOT] ${label} entries=${names.join(' | ')}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        console.warn(`[BOOT] ${label} read failed`, message);
        void appendBootLog(`[BOOT] ${label} read failed=${message}`);
      }
    };

    await logDirectory('resources', resourceDir);
    await logDirectory('sessionData', sessionDataPath);
    await logDirectory('cache', cachePath);
  };

  void logRuntimeDirectories();

  let mainWindow: BrowserWindow | null = null;
  let liveManager: LiveManager | null = null;
  let services: ServiceContainer | null = null;
  let autoUpdateService: AutoUpdateService | null = null;
  let autoSlotService: SupabaseAutoSlotService | null = null;
  let rotationManager: RotationManager | null = null;
  let slotQueueService: SlotQueueService | null = null;
  let rendererReady = false;
  let servicesReady = false;
  const pendingDeepLinks: string[] = [];
  let lastHandledCallbackUrl: string | null = null;
  let lastHandledCallbackAt = 0;
  const handledCallbackFingerprints = new Map<string, number>();
  let updateShutdownPrepared = false;
  const startupOpenedAt = Date.now();
  let startupWindowRecoveryAttempts = 0;
  const MAX_STARTUP_WINDOW_RECOVERY_ATTEMPTS = 2;
  let mainWindowRecreateScheduled = false;
  let preloadStatus: { status: 'ok' | 'warning' | 'error' | 'unknown'; details?: string } = { status: 'unknown' };
  let rendererStatus: { status: 'ok' | 'warning' | 'error' | 'unknown'; details?: string } = { status: 'unknown' };
  let ipcStatus: { status: 'ok' | 'warning' | 'error' | 'unknown'; details?: string } = { status: 'unknown' };
  const runtimeErrorRing: string[] = [];

  const pushRuntimeError = (source: string, message: string): void => {
    runtimeErrorRing.push(`${new Date().toISOString()} [${source}] ${message}`);
    if (runtimeErrorRing.length > 30) {
      runtimeErrorRing.splice(0, runtimeErrorRing.length - 30);
    }
  };

  const registerKickProtocol = (): void => {
    console.warn(`[PROTOCOL] registering=${KICK_PROTOCOL_SCHEME}`);

    // Em dev no Windows, o handler precisa apontar para o Electron + o
    // entrypoint do app; sem isso o SO relança o Electron passando a URL
    // como se fosse o módulo principal, gerando "Unable to find Electron app".
    if (process.defaultApp && process.argv[1]) {
      const registered = app.setAsDefaultProtocolClient(KICK_PROTOCOL_SCHEME, process.execPath, [path.resolve(process.argv[1])]);
      const isDefault = app.isDefaultProtocolClient(KICK_PROTOCOL_SCHEME);
      console.warn(`[PROTOCOL] registered=${String(registered)}`);
      console.warn(`[PROTOCOL] isDefault=${String(isDefault)}`);
      return;
    }

    const registered = app.setAsDefaultProtocolClient(KICK_PROTOCOL_SCHEME);
    const isDefault = app.isDefaultProtocolClient(KICK_PROTOCOL_SCHEME);
    console.warn(`[PROTOCOL] registered=${String(registered)}`);
    console.warn(`[PROTOCOL] isDefault=${String(isDefault)}`);
  };

  registerKickProtocol();

  const getRequiredEnvStatus = (): Record<string, boolean> => ({
    SUPABASE_URL: Boolean(process.env.SUPABASE_URL?.trim()),
    SUPABASE_ANON_KEY: Boolean(process.env.SUPABASE_ANON_KEY?.trim()),
    KICK_CLIENT_ID: Boolean(process.env.KICK_CLIENT_ID?.trim()),
    KICK_REDIRECT_URI: Boolean(process.env.KICK_REDIRECT_URI?.trim()),
    APP_PROTOCOL: Boolean((process.env.APP_PROTOCOL ?? KICK_PROTOCOL_SCHEME).trim())
  });
  const diagnosticsRequested = process.argv.includes('--diagnostics');

  const showStartupError = (stage: string, errorMessage: string): void => {
    const details = [
      `Etapa: ${stage}`,
      `Erro: ${errorMessage}`,
      `Log: ${bootLogPath}`
    ].join('\n');
    dialog.showErrorBox('StreamLurk - Falha de inicializacao', details);
  };

  const canProcessDeepLinks = (): boolean => {
    return servicesReady && rendererReady && services?.auth instanceof SupabaseAuthService;
  };

  const processDeepLink = (url: string): void => {
    if (!(services?.auth instanceof SupabaseAuthService)) {
      return;
    }

    const parsed = parseKickCallbackUrl(url);
    if (!parsed) {
      console.warn('[DEEP_LINK] ignored invalid protocol/route');
      return;
    }

    const validation = validateKickCallbackPayload(parsed);
    if (!validation.ok) {
      console.warn(`[DEEP_LINK] invalid payload reason=${validation.reason ?? 'unknown'}`);
      return;
    }

    const now = Date.now();
    const callbackFingerprint = (() => {
      if (!parsed.code || !parsed.state) return null;
      return createHash('sha256').update(`${parsed.code}::${parsed.state}`).digest('hex');
    })();

    if (callbackFingerprint) {
      const seenAt = handledCallbackFingerprints.get(callbackFingerprint);
      if (seenAt && now - seenAt < 15 * 60_000) {
        console.warn('[DEEP_LINK] duplicate callback fingerprint ignored');
        return;
      }
      handledCallbackFingerprints.set(callbackFingerprint, now);
      for (const [fingerprint, ts] of handledCallbackFingerprints.entries()) {
        if (now - ts > 20 * 60_000) {
          handledCallbackFingerprints.delete(fingerprint);
        }
      }
    }

    const duplicateCallback =
      lastHandledCallbackUrl === parsed.url &&
      now - lastHandledCallbackAt < 10_000;

    if (duplicateCallback) {
      console.warn('[DEEP_LINK] duplicate callback ignored');
      return;
    }

    lastHandledCallbackUrl = parsed.url;
    lastHandledCallbackAt = now;

    void appendBootLog('[AUTH] completeKickCallback dispatch');
    void services.auth.completeKickCallback(parsed.url);
    showAndFocusMainWindow();
  };

  const flushPendingDeepLinks = (): void => {
    if (!canProcessDeepLinks()) {
      return;
    }

    while (pendingDeepLinks.length > 0) {
      const next = pendingDeepLinks.shift();
      if (!next) continue;
      processDeepLink(next);
    }
  };

  const handleDeepLink = (url: string, source: string): void => {
    const normalizedUrl = String(url ?? '').trim();
    if (!normalizedUrl) {
      return;
    }

    if (!parseKickCallbackUrl(normalizedUrl)) {
      console.warn(`[DEEP_LINK] rejected source=${source} reason=invalid_url`);
      return;
    }

    console.warn('[DEEP_LINK] received=streamlurk://auth/kick/callback');
    void appendBootLog(`[DEEP_LINK] received source=${source}`);

    pendingDeepLinks.push(normalizedUrl);

    ensureMainWindow();
    showAndFocusMainWindow();
    flushPendingDeepLinks();
  };

  const isWindowAlive = (window: BrowserWindow | null): window is BrowserWindow => {
    if (!window || window.isDestroyed()) return false;
    if (!window.webContents || window.webContents.isDestroyed()) return false;
    return true;
  };

  const scheduleMainWindowRecreate = (reason: string): void => {
    if (mainWindowRecreateScheduled || appState.__streamlurkShuttingDown) {
      return;
    }

    mainWindowRecreateScheduled = true;
    console.warn(`[BOOT] agendando recriacao da janela reason=${reason}`);
    void appendBootLog(`[BOOT] window-recreate reason=${reason}`);

    const current = mainWindow;
    if (current && !current.isDestroyed()) {
      current.destroy();
    }

    setTimeout(() => {
      try {
        if (appState.__streamlurkShuttingDown) {
          return;
        }

        const recreated = ensureMainWindow();
        if (isWindowAlive(recreated)) {
          showAndFocusMainWindow();
          flushPendingDeepLinks();
        }
      } finally {
        mainWindowRecreateScheduled = false;
      }
    }, 350);
  };

  const createAndAttachMainWindow = (): BrowserWindow => {
    const window = createMainWindow({
      onRendererHardFailure: (reason) => {
        scheduleMainWindowRecreate(reason);
      }
    });
    attachMainWindowLifecycle(window);
    liveManager?.attachToWindow(window);
    window.webContents.on('did-start-loading', () => {
      console.warn('[WINDOW] did-start-loading');
      void appendBootLog('[WINDOW] did-start-loading');
    });
    window.webContents.on('dom-ready', () => {
      console.warn('[WINDOW] dom-ready');
      void appendBootLog('[WINDOW] dom-ready');
    });
    window.webContents.on('did-frame-finish-load', (_event, isMainFrame) => {
      console.warn('[WINDOW] did-frame-finish-load', { isMainFrame });
      void appendBootLog(`[WINDOW] did-frame-finish-load isMainFrame=${String(isMainFrame)}`);
    });
    window.webContents.once('did-finish-load', () => {
      console.warn('[BOOT] Renderer carregado');
      void appendBootLog('[BOOT] Renderer carregado');
      rendererStatus = { status: 'ok', details: 'renderer did-finish-load' };
      preloadStatus = { status: 'ok', details: 'preload active without reported error' };
      rendererReady = true;
      flushPendingDeepLinks();
      autoUpdateService?.onRendererReady();
    });
    window.webContents.on('preload-error', (_event, preloadPath, error) => {
      const message = error instanceof Error ? error.message : String(error ?? 'preload-error');
      preloadStatus = { status: 'error', details: `${preloadPath}: ${message}` };
      pushRuntimeError('preload-error', message);
      void appendBootLog(`[BOOT] preload-error=${preloadPath}:${message}`);
    });
    window.webContents.on('did-fail-load', (_event, code, description) => {
      rendererStatus = { status: 'error', details: `did-fail-load ${String(code)} ${description}` };
      pushRuntimeError('renderer-fail-load', `${String(code)} ${description}`);
      void appendBootLog(`[BOOT] did-fail-load=${String(code)} ${description}`);
    });
    window.webContents.on('render-process-gone', (_event, details) => {
      rendererStatus = { status: 'error', details: `render-process-gone ${details.reason}` };
      pushRuntimeError('render-process-gone', `${details.reason} exitCode=${String(details.exitCode)}`);
      void appendBootLog(
        `[BOOT] render-process-gone reason=${details.reason} exitCode=${String(details.exitCode)} details=${JSON.stringify(details)}`
      );
    });
    mainWindow = window;
    return window;
  };

  const prepareForUpdateRestart = async (): Promise<void> => {
    if (updateShutdownPrepared) {
      return;
    }

    updateShutdownPrepared = true;
    try {
      await services?.points.destroy();
    } catch (error) {
      console.warn('[UPDATER] falha ao encerrar points service', error);
    }

    try {
      slotQueueService?.stop();
    } catch (error) {
      console.warn('[UPDATER] falha ao parar slot queue', error);
    }

    try {
      liveManager?.destroy();
    } catch (error) {
      console.warn('[UPDATER] falha ao destruir live manager', error);
    }

    try {
      rotationManager?.stop();
    } catch (error) {
      console.warn('[UPDATER] falha ao parar rotation manager', error);
    }
  };

  const isCriticalOperationInProgress = (): boolean => {
    if (!liveManager) {
      return false;
    }

    return liveManager
      .getAll()
      .some((live) => live.status === 'loading_player' || live.status === 'checking' || live.status === 'retrying');
  };

  const ensureMainWindow = (): BrowserWindow | null => {
    if (isWindowAlive(mainWindow)) {
      return mainWindow;
    }

    if (!app.isReady()) {
      return null;
    }

    return createAndAttachMainWindow();
  };

  const showAndFocusMainWindow = (): void => {
    const window = ensureMainWindow();
    if (!isWindowAlive(window)) {
      return;
    }

    if (window.isMinimized()) {
      window.restore();
    }

    if (!window.isVisible()) {
      window.show();
    }

    window.focus();
    console.warn('[WINDOW] focused=true');
  };

  const attachMainWindowLifecycle = (window: BrowserWindow): void => {
    window.on('closed', () => {
      if (mainWindow === window) {
        mainWindow = null;
      }
    });
  };

  const setupKickIpcSelfTest = (window: BrowserWindow): void => {
    const outputPath = process.env.STREAMLURK_SELFTEST_OUTPUT;
    if (process.env.STREAMLURK_SELFTEST_KICK_IPC !== '1' || !outputPath) {
      return;
    }

    window.webContents.once('did-finish-load', () => {
      void window.webContents
        .executeJavaScript(`
          (async () => {
            try {
              if (!window.streamlurk?.auth?.signInWithKick) {
                return { ok: false, message: 'window.streamlurk.auth.signInWithKick indisponível' };
              }

              const started = await window.streamlurk.auth.signInWithKick();
              let state = null;
              try {
                if (window.streamlurk?.auth?.getKickOAuthAttempt && started?.attemptId) {
                  const snapshot = await window.streamlurk.auth.getKickOAuthAttempt(started.attemptId);
                  state = snapshot?.state ?? null;
                }
              } catch {
                // Mantem self-test util mesmo se o snapshot nao estiver disponivel.
              }

              return {
                ok: true,
                message: 'Kick OAuth iniciado via renderer/preload/main',
                attemptId: started?.attemptId ?? null,
                authorizeUrl: started?.authorizeUrl ?? null,
                state
              };
            } catch (error) {
              return {
                ok: false,
                message: error instanceof Error ? error.message : String(error)
              };
            }
          })();
        `)
        .then(async (result) => {
          const payload = {
            ...result,
            timestamp: new Date().toISOString()
          };
          await writeFile(outputPath, JSON.stringify(payload, null, 2), 'utf8');
          console.warn('[SELFTEST] Kick IPC result written to', outputPath, payload);
          app.quit();
        })
        .catch(async (error) => {
          const payload = {
            ok: false,
            message: error instanceof Error ? error.message : String(error),
            timestamp: new Date().toISOString()
          };
          await writeFile(outputPath, JSON.stringify(payload, null, 2), 'utf8');
          console.error('[SELFTEST] Kick IPC self-test failed', payload);
          app.quit();
        });
    });
  };

  const setupUpdaterSelfTest = (window: BrowserWindow): void => {
    const outputPath = process.env.STREAMLURK_SELFTEST_OUTPUT;
    const expectedVersion = process.env.STREAMLURK_SELFTEST_FROM_VERSION?.trim() || null;
    if (process.env.STREAMLURK_SELFTEST_UPDATER !== '1' || !outputPath || !expectedVersion) {
      return;
    }

    if (app.getVersion() !== expectedVersion) {
      return;
    }

    window.webContents.once('did-finish-load', () => {
      void window.webContents
        .executeJavaScript(`
          (async () => {
            try {
              const api = window.streamlurk?.updates;
              if (!api) {
                return { ok: false, stage: 'bootstrap', message: 'window.streamlurk.updates indisponivel' };
              }

              const waitFor = async (predicate, timeoutMs = 180000, intervalMs = 1200) => {
                const started = Date.now();
                while (Date.now() - started < timeoutMs) {
                  const value = await predicate();
                  if (value) {
                    return value;
                  }
                  await new Promise((resolve) => setTimeout(resolve, intervalMs));
                }
                return null;
              };

              const before = await api.getState();
              await api.check();

              const available = await waitFor(async () => {
                const state = await api.getState();
                if (state.status === 'UPDATE_AVAILABLE') {
                  return state;
                }
                return null;
              });

              if (!available) {
                return { ok: false, stage: 'check', message: 'Nenhuma atualização disponível durante self-test.', before };
              }

              await api.download();

              const finalState = await waitFor(async () => {
                const state = await api.getState();
                if (state.status === 'DOWNLOADING' || state.status === 'INSTALLING' || state.status === 'READY_ON_QUIT') {
                  return state;
                }
                return null;
              });

              const readyState = await waitFor(async () => {
                const state = await api.getState();
                if (state.status === 'READY_ON_QUIT' || state.status === 'INSTALLING') {
                  return state;
                }
                return null;
              });

              if (readyState) {
                await api.quitAndInstall();
              }

              return {
                ok: Boolean(finalState),
                stage: readyState ? 'install-requested' : finalState ? 'download' : 'download-timeout',
                before,
                available,
                finalState,
                readyState
              };
            } catch (error) {
              return {
                ok: false,
                stage: 'exception',
                message: error instanceof Error ? error.message : String(error)
              };
            }
          })();
        `)
        .then(async (result) => {
          const payload = {
            ...result,
            timestamp: new Date().toISOString()
          };
          await writeFile(outputPath, JSON.stringify(payload, null, 2), 'utf8');
          console.warn('[SELFTEST] Updater result written to', outputPath, payload);
        })
        .catch(async (error) => {
          const payload = {
            ok: false,
            stage: 'bridge-error',
            message: error instanceof Error ? error.message : String(error),
            timestamp: new Date().toISOString()
          };
          await writeFile(outputPath, JSON.stringify(payload, null, 2), 'utf8');
          console.error('[SELFTEST] Updater self-test failed', payload);
        });
    });
  };

  // macOS entrega o callback por este evento.
  app.on('open-url', (event, url) => {
    event.preventDefault();
    handleDeepLink(url, 'open-url');
  });

  app.on('second-instance', (_event, argv) => {
    void appendBootLog(`[AUTH] second-instance argv=${argv.join(' ')}`);
    // Windows/Linux: o callback chega como argv da segunda instância.
    const callbackUrl = extractKickCallbackUrl(argv);
    if (callbackUrl) handleDeepLink(callbackUrl, 'second-instance');

    showAndFocusMainWindow();
  });

  app.on('render-process-gone', (_event, webContents, details) => {
    if (appState.__streamlurkShuttingDown) {
      return;
    }

    const currentMainWindow = mainWindow;
    const isMainWindowRenderer =
      Boolean(currentMainWindow) &&
      !currentMainWindow.isDestroyed() &&
      !currentMainWindow.webContents.isDestroyed() &&
      webContents.id === currentMainWindow.webContents.id;

    if (!isMainWindowRenderer) {
      return;
    }

    console.error('[BOOT] render-process-gone', { details, url: webContents.getURL() });
    rendererStatus = { status: 'error', details: `render-process-gone ${details.reason}` };
    pushRuntimeError('app-render-process-gone', details.reason);
    void appendBootLog(`[BOOT] render-process-gone=${details.reason}`);
  });

  app.on('child-process-gone', (_event, details) => {
    if (appState.__streamlurkShuttingDown) {
      return;
    }

    // Utility/GPU subprocesses can be restarted by Chromium without user-visible impact.
    // Keep runtime noise low and only treat non-recoverable process exits as crash signals.
    if (details.type === 'Utility' || details.type === 'GPU') {
      console.warn('[BOOT] child-process-gone (recoverable)', details);
      return;
    }

    console.error('[BOOT] child-process-gone', details);
    pushRuntimeError('child-process-gone', `${details.type}:${details.reason}`);
    void appendBootLog(`[BOOT] child-process-gone=${details.type}:${details.reason}`);
  });

  app.on('before-quit', () => {
    void appendBootLog('[BOOT] before-quit');
    appState.__streamlurkShuttingDown = true;
  });

  app.on('will-quit', () => {
    void appendBootLog('[BOOT] will-quit');
  });

  void app.whenReady().then(async () => {
    console.warn('[BOOT] Electron pronto');
    await appendBootLog('[BOOT] Electron pronto');
    console.warn('[MAIN] app.whenReady resolved');
    registerKickProtocol();

    try {
      const requiredEnvStatus = getRequiredEnvStatus();
      const missingRequiredEnv = Object.entries(requiredEnvStatus)
        .filter(([, ok]) => !ok)
        .map(([key]) => key);

      if (missingRequiredEnv.length > 0) {
        const message = `Variaveis obrigatorias ausentes: ${missingRequiredEnv.join(', ')}`;
        console.error(`[BOOT] config error=${message}`);
        await appendBootLog(`[BOOT] config error=${message}`);
      }

      console.warn('[BOOT] Inicializando banco');
      await appendBootLog('[BOOT] Inicializando banco');
      // ServiceContainer decide o modo demo primeiro — LiveManager reaproveita
      // exatamente essa decisão para escolher entre Supabase real e memória.
      services = new ServiceContainer();

      console.warn('[BOOT] Inicializando lives');
      await appendBootLog('[BOOT] Inicializando lives');
      liveManager = new LiveManager(services.isDemoMode, services.logs);

      console.warn('[BOOT] Inicializando updater');
      await appendBootLog('[BOOT] Inicializando updater');
      autoUpdateService = new AutoUpdateService({
        prepareForUpdateRestart,
        isCriticalOperationInProgress
      });

      console.warn('[BOOT] Inicializando heartbeat');
      await appendBootLog('[BOOT] Inicializando heartbeat');
      autoSlotService = new SupabaseAutoSlotService();
      autoSlotService.start();

      console.warn('[BOOT] Inicializando slots/rotacao');
      await appendBootLog('[BOOT] Inicializando slots/rotacao');
      rotationManager = new RotationManager(liveManager, autoSlotService);
      slotQueueService = new SlotQueueService(liveManager, autoSlotService);
      slotQueueService.start();

      console.warn('[BOOT] Inicializando Kick');
      await appendBootLog('[BOOT] Inicializando Kick');
      console.warn('[MAIN] registrando IPC handlers');
      registerIpcHandlers({
        getWindow: () => mainWindow,
        services,
        liveManager,
        rotationManager: rotationManager!,
        slotQueueService: slotQueueService!,
        autoUpdateService,
        autoSlotService
      });
      ipcStatus = { status: 'ok', details: 'IPC handlers registered' };
      console.warn('[MAIN] IPC handlers registrados');
      servicesReady = true;
      flushPendingDeepLinks();

      console.warn('[BOOT] Criando janela');
      await appendBootLog('[BOOT] Criando janela');
      console.warn('[MAIN] criando janela principal');
      mainWindow = createAndAttachMainWindow();
      if (mainWindow) {
        setupKickIpcSelfTest(mainWindow);
        setupUpdaterSelfTest(mainWindow);
      }

      // Windows/Linux: se o app abriu via deep link em cold start, a URL
      // vem em process.argv da primeira instancia.
      const startupCallbackUrl = extractKickCallbackUrl(process.argv);
      if (startupCallbackUrl) {
        void appendBootLog('[DEEP_LINK] startup argv callback detected');
        handleDeepLink(startupCallbackUrl, 'startup-argv');
      }

      if (diagnosticsRequested) {
        const diagnosticsPath = await runDiagnostics({
          argv: process.argv,
          envStatus: requiredEnvStatus,
          runtime: {
            preload: preloadStatus,
            renderer: rendererStatus,
            ipc: ipcStatus
          },
          lastErrors: runtimeErrorRing
        });
        console.warn(`[DIAGNOSTICS] report=${diagnosticsPath}`);
        await appendBootLog(`[DIAGNOSTICS] report=${diagnosticsPath}`);
      }
      console.warn('[BOOT] Carregando configuração');
      await appendBootLog('[BOOT] Carregando configuração');
    } catch (error) {
      console.error(`[BOOT] startup error=${error instanceof Error ? error.message : String(error)}`);
      ipcStatus = { status: 'error', details: error instanceof Error ? error.message : String(error) };
      pushRuntimeError('startup', error instanceof Error ? error.message : String(error));
      await appendBootLog(`[BOOT] startup error=${error instanceof Error ? error.message : String(error)}`);
      showStartupError('startup', error instanceof Error ? error.message : String(error));
      showAndFocusMainWindow();
      return;
    }

    // Windows/Linux: se o app foi aberto a frio pelo protocolo, o callback
    // já vem no argv da primeira instância.
    const initialCallbackUrl = extractKickCallbackUrl(process.argv);
    if (initialCallbackUrl) {
      handleDeepLink(initialCallbackUrl, 'initial-argv');
    }
    flushPendingDeepLinks();

    console.warn('[BOOT] dashboard ready');
    await appendBootLog('[BOOT] dashboard ready');

    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        ensureMainWindow();
      }
    });
  });

  app.on('window-all-closed', () => {
    if (appState.__streamlurkShuttingDown) {
      void services?.points.destroy();
      slotQueueService?.stop();
      liveManager?.destroy();
      rotationManager?.stop();
      if (process.platform !== 'darwin') {
        app.quit();
      }
      return;
    }

    const startupWindowClosedUnexpectedly =
      process.platform !== 'darwin' &&
      Date.now() - startupOpenedAt < 60_000 &&
      startupWindowRecoveryAttempts < MAX_STARTUP_WINDOW_RECOVERY_ATTEMPTS;

    if (startupWindowClosedUnexpectedly) {
      startupWindowRecoveryAttempts += 1;
      console.warn('[BOOT] janela fechou cedo; tentando recuperar automaticamente');
      void appendBootLog('[BOOT] janela fechou cedo; tentando recuperar automaticamente');
      setTimeout(() => {
        ensureMainWindow();
        showAndFocusMainWindow();
      }, 700);
      return;
    }

    void services?.points.destroy();
    slotQueueService?.stop();
    liveManager?.destroy();
    rotationManager?.stop();
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}




