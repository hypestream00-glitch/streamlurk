import { join } from 'node:path';
import { existsSync } from 'node:fs';

import { app, BrowserWindow, shell } from 'electron';

const MAX_RENDERER_RECOVERY_ATTEMPTS = 1;
const FORCE_WINDOW_SHOW_FALLBACK_MS = 2_500;

type CreateMainWindowOptions = {
  onRendererHardFailure?: (reason: string) => void;
};

function buildRendererCsp(): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "img-src 'self' data: https:",
    "connect-src 'self' https: wss:",
    "media-src 'self' blob: https:",
    "frame-src https://player.kick.com https://kick.com",
    "font-src 'self' data: https://fonts.gstatic.com"
  ].join('; ');
}

function isKickUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === 'kick.com' || host === 'www.kick.com' || host.endsWith('.kick.com');
  } catch {
    return false;
  }
}

function isRendererDocument(url: string): boolean {
  if (url.startsWith('file:')) {
    return url.toLowerCase().includes('/renderer/index.html');
  }

  try {
    const parsed = new URL(url);
    if (process.env.ELECTRON_RENDERER_URL) {
      const rendererParsed = new URL(process.env.ELECTRON_RENDERER_URL);
      return parsed.origin === rendererParsed.origin;
    }

    return false;
  } catch {
    return false;
  }
}

export function createMainWindow(options: CreateMainWindowOptions = {}): BrowserWindow {
  const preloadPath = join(__dirname, '../preload/index.js');
  const iconPath = join(process.cwd(), 'build/icon.ico');
  const icon = existsSync(iconPath) ? iconPath : undefined;
  console.warn('[MAIN] preload path:', preloadPath);
  const window = new BrowserWindow({
    width: 1280,
    height: 800,
    minWidth: 1024,
    minHeight: 700,
    show: false,
    autoHideMenuBar: true,
    ...(icon ? { icon } : {}),
    backgroundColor: '#0f1117',
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      autoplayPolicy: 'no-user-gesture-required'
    }
  });

  const session = window.webContents.session;
  let rendererRecoveryAttempts = 0;
  let recoveryInFlight = false;
  let rendererDidFinishLoad = false;
  let rendererLoadInFlight = false;

  const isAppShuttingDown = (): boolean => {
    const state = app as Electron.App & { __streamlurkShuttingDown?: boolean };
    return state.__streamlurkShuttingDown === true;
  };

  const showStartupRecoveryScreen = async (reason: string): Promise<void> => {
    const html = `<!doctype html>
<html><head><meta charset="utf-8"><title>StreamLurk</title>
<style>body{margin:0;background:#0f1117;color:#fff;font-family:Segoe UI,Arial,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center}main{max-width:540px;padding:24px;border:1px solid #2a2f3a;border-radius:12px;background:#131925}h1{font-size:20px;margin:0 0 8px}p{margin:0 0 8px;color:#b6beca;font-size:14px}button{margin-top:10px;padding:10px 14px;border-radius:8px;border:1px solid #2a2f3a;background:#1f2636;color:#fff;cursor:pointer}</style>
</head><body><main><h1>Nao foi possivel iniciar o StreamLurk.</h1><p>${reason}</p><p>Feche e abra novamente o aplicativo. Se persistir, use "Redefinir sessao de login" na tela de login.</p><button onclick="location.reload()">Tentar novamente</button></main></body></html>`;

    const encoded = `data:text/html;charset=utf-8,${encodeURIComponent(html)}`;
    await window.loadURL(encoded);
  };

  const loadRendererEntry = async (): Promise<void> => {
    if (!window || window.isDestroyed() || !window.webContents || window.webContents.isDestroyed()) {
      return;
    }

    if (rendererLoadInFlight) {
      return;
    }

    rendererLoadInFlight = true;
    try {
      if (process.env.ELECTRON_RENDERER_URL) {
        await window.loadURL(process.env.ELECTRON_RENDERER_URL);
        return;
      }

      await window.loadFile(join(__dirname, '../renderer/index.html'));
    } finally {
      rendererLoadInFlight = false;
    }
  };

  const attemptRendererRecovery = (reason: string): void => {
    if (recoveryInFlight) {
      return;
    }

    recoveryInFlight = true;

    if (rendererRecoveryAttempts < MAX_RENDERER_RECOVERY_ATTEMPTS) {
      rendererRecoveryAttempts += 1;
      console.warn('[WINDOW] renderer recovery attempt', { attempt: rendererRecoveryAttempts, reason });

      if (
        reason.startsWith('render-process-gone') ||
        reason.startsWith('preload-error') ||
        reason.startsWith('unresponsive')
      ) {
        options.onRendererHardFailure?.(reason);
        recoveryInFlight = false;
        return;
      }

      void loadRendererEntry()
        .catch((error) => {
          console.error('[WINDOW] renderer recovery load failed', error);
        })
        .finally(() => {
          recoveryInFlight = false;
        });
      return;
    }

    void showStartupRecoveryScreen(reason)
      .catch((error) => {
        console.error('[WINDOW] recovery screen failed', error);
      })
      .finally(() => {
        recoveryInFlight = false;
      });
  };

  session.setPermissionRequestHandler((webContents, permission, callback) => {
    const requestUrl = webContents.getURL();
    if (permission === 'media' && isKickUrl(requestUrl)) {
      callback(true);
      return;
    }

    callback(false);
  });

  session.webRequest.onHeadersReceived((details, callback) => {
    const responseHeaders = details.responseHeaders ?? {};

    if (details.resourceType === 'mainFrame' && isRendererDocument(details.url)) {
      responseHeaders['Content-Security-Policy'] = [buildRendererCsp()];
    }

    callback({ responseHeaders });
  });

  window.webContents.setWindowOpenHandler(({ url }) => {
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  window.webContents.on('will-navigate', (event, url) => {
    if (!isRendererDocument(url)) {
      event.preventDefault();
      void shell.openExternal(url);
    }
  });

  window.webContents.on('did-finish-load', () => {
    rendererDidFinishLoad = true;
    rendererRecoveryAttempts = 0;
  });

  window.webContents.on('did-fail-load', (_event, code, description, validatedUrl) => {
    if (isAppShuttingDown()) {
      return;
    }

    // Chromium uses ERR_ABORTED (-3) for intentional navigation interruption.
    if (code === -3) {
      return;
    }

    // Chromium can emit ERR_FAILED (-2) for interrupted same-document/main-frame
    // transitions while the renderer still starts correctly.
    if (code === -2 && rendererDidFinishLoad) {
      return;
    }

    console.error('[WINDOW] did-fail-load', { code, description, validatedUrl });
    attemptRendererRecovery(`did-fail-load: ${description} (${code})`);
  });

  window.webContents.on('render-process-gone', (_event, details) => {
    if (isAppShuttingDown()) {
      return;
    }

    console.error('[WINDOW] render-process-gone', details);
    attemptRendererRecovery(`render-process-gone: ${details.reason}`);
  });

  window.webContents.on('preload-error', (_event, preloadPath, error) => {
    if (isAppShuttingDown()) {
      return;
    }

    console.error('[WINDOW] preload-error', { preloadPath, error: error?.message ?? String(error) });
    attemptRendererRecovery('preload-error');
  });

  window.on('unresponsive', () => {
    console.error('[WINDOW] unresponsive');
    attemptRendererRecovery('unresponsive');
  });

  window.webContents.on('console-message', (_event, level, message, line, sourceId) => {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[renderer:console]', { level, message, line, sourceId });
    }
  });

  window.once('ready-to-show', () => {
    if (!window || window.isDestroyed()) {
      return;
    }

    if (!window.webContents || window.webContents.isDestroyed()) {
      return;
    }

    if (!window.isVisible()) {
      window.show();
    }
  });

  // Some machines never emit ready-to-show due to GPU/renderer startup quirks.
  // Force-show the window so the app does not stay running in background only.
  setTimeout(() => {
    if (!window || window.isDestroyed()) {
      return;
    }

    if (!window.webContents || window.webContents.isDestroyed()) {
      return;
    }

    if (!window.isVisible()) {
      console.warn('[WINDOW] force-show fallback triggered');
      window.show();
      window.focus();
    }
  }, FORCE_WINDOW_SHOW_FALLBACK_MS);

  void loadRendererEntry().catch((error) => {
    if (isAppShuttingDown()) {
      return;
    }

    const code = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : '';
    if (code === 'ERR_ABORTED' || code === 'ERR_FAILED') {
      return;
    }

    console.warn('[createMainWindow] renderer entry load failed:', error);
  });

  return window;
}






