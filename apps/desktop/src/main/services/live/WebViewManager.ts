import { WebContentsView } from 'electron';
import type { BrowserWindow } from 'electron';
import type { IWebViewManager, LiveQuality, PlayerHealthProbeResult, ViewBounds } from '@streamlurk/shared';

interface ActiveView {
  view: WebContentsView;
  url: string;
  lastErrorAt: string | null;
}

const HIDDEN_BOUNDS: ViewBounds = { x: 0, y: 0, width: 0, height: 0 };
const LOAD_TIMEOUT_MS = 8_000;

function createKickViewportScript(): string {
  return `(() => {
    const STYLE_ID = 'streamlurk-kick-viewport-fix';
    const STYLE_TEXT = [
      'html, body { overflow: hidden !important; width: 100% !important; height: 100% !important; margin: 0 !important; padding: 0 !important; scrollbar-width: none !important; }',
      'html::-webkit-scrollbar, body::-webkit-scrollbar { width: 0 !important; height: 0 !important; display: none !important; }',
      '#root, #app, main, [data-testid="video-player"], [class*="player"], [class*="video"], video { width: 100% !important; height: 100% !important; max-width: none !important; max-height: none !important; }',
      'video { object-fit: cover !important; background: transparent !important; }'
    ].join('\\n');

    const ensureStyle = () => {
      if (!document.head) return;
      let style = document.getElementById(STYLE_ID);
      if (!(style instanceof HTMLStyleElement)) {
        style = document.createElement('style');
        style.id = STYLE_ID;
        document.head.appendChild(style);
      }
      style.textContent = STYLE_TEXT;
    };

    ensureStyle();
    const observer = new MutationObserver(() => ensureStyle());
    observer.observe(document.documentElement, { childList: true, subtree: true });
    setTimeout(() => observer.disconnect(), 15000);
    return true;
  })();`;
}

function createKickQualityScript(quality: LiveQuality): string {
  return `(() => new Promise((resolve) => {
    const desired = ${JSON.stringify(quality)};
    const normalize = (value) => String(value || '').toLowerCase().replace(/\\s+/g, '').trim();
    const isVisible = (element) => {
      if (!(element instanceof HTMLElement)) return false;
      const style = window.getComputedStyle(element);
      const rect = element.getBoundingClientRect();
      return rect.width > 0 && rect.height > 0 && style.display !== 'none' && style.visibility !== 'hidden';
    };
    const all = () => Array.from(document.querySelectorAll('button,[role="button"],[role="menuitem"],li,span,div')).filter(isVisible);
    const matchDesired = (value) => {
      const text = normalize(value);
      if (!text) return false;
      if (desired === 'auto') return text === 'auto' || text.includes('automatico') || text.includes('automatic');
      return text === normalize(desired) || text.includes(normalize(desired));
    };
    const clickBy = (matcher) => {
      const node = all().find((element) => matcher(element.innerText || element.textContent || '') || matcher(element.getAttribute('aria-label') || '') || matcher(element.getAttribute('title') || ''));
      if (!node) return false;
      node.dispatchEvent(new MouseEvent('mousemove', { bubbles: true }));
      node.click();
      return true;
    };
    const openQualityMenu = () => {
      return clickBy((value) => {
        const text = normalize(value);
        return text.includes('quality') || text.includes('qualidade') || text.includes('settings') || text.includes('config') || text.includes('opcoes') || text.includes('options');
      });
    };
    let attempts = 0;
    const tick = () => {
      attempts += 1;
      if (clickBy(matchDesired)) {
        resolve(true);
        return;
      }
      openQualityMenu();
      if (attempts >= 20) {
        resolve(false);
        return;
      }
      setTimeout(tick, 500);
    };
    tick();
  }))();`;
}

function createKickPlayerHealthProbeScript(): string {
  return `(() => {
    const read = (value) => String(value || '').toLowerCase();
    const chunks = [];

    chunks.push(read(document.title));
    chunks.push(read(document.body?.innerText));

    for (const element of Array.from(document.querySelectorAll('[aria-label],[title],img[alt],video[poster]'))) {
      chunks.push(read(element.getAttribute('aria-label')));
      chunks.push(read(element.getAttribute('title')));
      chunks.push(read(element.getAttribute('alt')));
      chunks.push(read(element.getAttribute('poster')));
      chunks.push(read((element).textContent));
    }

    const text = chunks.join(' ');
    if (!text.trim()) {
      return { state: 'empty', detail: 'empty document text' };
    }

    if (text.includes('this embed seems to be')) return { state: 'blocked', detail: 'kick embed blocked message' };
    if (text.includes('watch on kick.com')) return { state: 'blocked', detail: 'watch on kick.com fallback' };
    if (text.includes('watch this stream on kick.com')) return { state: 'blocked', detail: 'watch on kick.com fallback' };
    if (text.includes('embedding is disabled')) return { state: 'blocked', detail: 'embedding disabled by source' };
    if (text.includes('unable to play this content')) return { state: 'blocked', detail: 'unable to play content' };
    if (/\\b[a-z0-9_.-]{2,}\\s+is\\s+offline\\b/.test(text)) return { state: 'offline', detail: 'channel offline pattern' };
    if (text.includes('stream is offline')) return { state: 'offline', detail: 'stream is offline text' };
    if (text.includes('currently offline')) return { state: 'offline', detail: 'currently offline text' };

    const videoElements = Array.from(document.querySelectorAll('video'));
    if (videoElements.length > 0) {
      return { state: 'ok', detail: 'video element present' };
    }

    return { state: 'unknown', detail: 'no explicit failure signal found' };
  })();`;
}

/**
 * Gerencia o ciclo de vida real das WebContentsView que renderizam cada live.
 *
 * Regras de performance:
 * - Nenhuma view é criada no boot do app — só em load(), chamado quando o
 *   usuário abre aquele slot explicitamente (lazy loading).
 * - unload() remove a view da janela e derruba toda referência a ela, o que
 *   permite ao Electron liberar o processo de renderização e a memória
 *   associada (não existe um "destroy()" público para WebContentsView —
 *   remover a última referência é o que aciona a coleta).
 * - backgroundThrottling fica ativo, então uma view fora do topo da janela
 *   consome menos CPU automaticamente.
 */
export class WebViewManager implements IWebViewManager {
  private readonly activeViews = new Map<number, ActiveView>();
  private window: BrowserWindow | null = null;

  attachToWindow(window: BrowserWindow): void {
    this.window = window;
    window.on('closed', () => {
      if (this.window === window) {
        this.destroyAll();
        this.window = null;
      }
    });
  }

  async load(slot: number, url: string): Promise<void> {
    const window = this.getAliveWindow();
    if (!window) {
      throw new Error('Nenhuma janela disponível para anexar a WebView.');
    }

    const existing = this.activeViews.get(slot);
    if (existing) {
      if (!this.isActiveViewAlive(existing)) {
        this.unload(slot);
      } else if (existing.url !== url) {
        console.warn('[webview:load] updating existing slot url', { slot, url });
        try {
          await this.withTimeout(existing.view.webContents.loadURL(url), 'Tempo esgotado ao carregar a live.');
        } catch (error) {
          this.unload(slot);
          throw error;
        }
        existing.url = url;
      }
      return;
    }

    const view = new WebContentsView({
      webPreferences: {
        contextIsolation: true,
        sandbox: true,
        nodeIntegration: false,
        backgroundThrottling: true
      }
    });

    window.contentView.addChildView(view);
    view.setBounds(HIDDEN_BOUNDS);

    this.activeViews.set(slot, { view, url, lastErrorAt: null });
    console.warn('[webview:load] creating new slot view', { slot, url });

    try {
      await this.withTimeout(view.webContents.loadURL(url), 'Tempo esgotado ao carregar a live.');
      await this.applyKickViewportFix(slot);
    } catch (error) {
      this.unload(slot);
      throw error;
    }
  }

  unload(slot: number): void {
    const active = this.activeViews.get(slot);
    if (!active) return;

    console.warn('[webview:unload] unloading slot view', { slot, url: active.url });

    const window = this.getAliveWindow();
    if (window) {
      try {
        window.contentView.removeChildView(active.view);
      } catch {
        // View pode ter sido removida como efeito colateral de fechamento da janela.
      }
    }

    this.activeViews.delete(slot);
  }

  async reload(slot: number): Promise<void> {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) {
      this.unload(slot);
      throw new Error(`Slot ${slot} não está carregado.`);
    }

    await this.withTimeout(
      new Promise<void>((resolve, reject) => {
        if (!this.isActiveViewAlive(active)) {
          reject(new Error(`Slot ${slot} foi destruído antes do reload.`));
          return;
        }

        const onFinish = (): void => {
          cleanup();
          resolve();
        };
        const onFail = (_event: Electron.Event, _code: number, description: string): void => {
          cleanup();
          reject(new Error(description || 'Falha ao recarregar a live.'));
        };
        const onDestroyed = (): void => {
          cleanup();
          reject(new Error(`Slot ${slot} foi destruído durante o reload.`));
        };
        const cleanup = (): void => {
          active.view.webContents.off('did-finish-load', onFinish);
          active.view.webContents.off('did-fail-load', onFail);
          active.view.webContents.off('destroyed', onDestroyed);
        };

        active.view.webContents.on('did-finish-load', onFinish);
        active.view.webContents.on('did-fail-load', onFail);
        active.view.webContents.on('destroyed', onDestroyed);
        active.view.webContents.reload();
      }),
      'Tempo esgotado ao recarregar a live.'
    );

    await this.applyKickViewportFix(slot);
  }

  async detectOffline(slot: number, options?: { attempts?: number; intervalMs?: number }): Promise<boolean> {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) {
      return false;
    }

    const attempts = Math.max(1, options?.attempts ?? 6);
    const intervalMs = Math.max(0, options?.intervalMs ?? 1200);
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      if (!this.isActiveViewAlive(active)) {
        return false;
      }

      try {
        const probe = await this.inspectPlayerHealth(slot);
        if (probe.state === 'offline' || probe.state === 'blocked') {
          return true;
        }
      } catch (error) {
        console.warn('[webview:offline-probe] failed', {
          slot,
          attempt: attempt + 1,
          error: error instanceof Error ? error.message : String(error)
        });
      }

      if (attempt < attempts - 1 && intervalMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    }

    return false;
  }

  async inspectPlayerHealth(slot: number): Promise<PlayerHealthProbeResult> {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) {
      return { state: 'empty', detail: 'slot has no active view' };
    }

    try {
      const probe = await this.withTimeout(
        active.view.webContents.executeJavaScript(createKickPlayerHealthProbeScript(), true) as Promise<PlayerHealthProbeResult>,
        'Tempo esgotado ao inspecionar a saúde do player.'
      );

      if (!probe || typeof probe !== 'object' || typeof probe.state !== 'string') {
        return { state: 'unknown', detail: 'invalid probe payload' };
      }

      return probe;
    } catch (error) {
      return {
        state: 'unknown',
        detail: error instanceof Error ? error.message : String(error)
      };
    }
  }

  setMuted(slot: number, muted: boolean): void {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) return;
    try {
      active.view.webContents.setAudioMuted(muted);
    } catch {
      // Slot pode ter sido destruido entre a verificacao e a chamada.
    }
  }

  async setQuality(slot: number, quality: LiveQuality): Promise<void> {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) return;
    try {
      await this.withTimeout(
        active.view.webContents.executeJavaScript(createKickQualityScript(quality), true),
        'Tempo esgotado ao aplicar a qualidade da live.'
      );
    } catch (error) {
      console.warn('[webview:quality] failed', {
        slot,
        quality,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  setBounds(slot: number, bounds: ViewBounds): void {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) return;
    active.view.setBounds(bounds);
  }

  setZoom(slot: number, zoomLevel: number): void {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) return;
    try {
      active.view.webContents.setZoomLevel(zoomLevel);
    } catch {
      // Slot pode ter sido destruido entre a verificacao e a chamada.
    }
  }

  setVolume(slot: number, volume: number): void {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) return;
    try {
      active.view.webContents.setAudioMuted(volume <= 0);
    } catch {
      // Slot pode ter sido destruido entre a verificacao e a chamada.
    }
  }

  getState(slot: number): { bounds: ViewBounds; zoomLevel: number; volume: number; isMuted: boolean } | null {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) return null;
    return {
      bounds: { x: 0, y: 0, width: 0, height: 0 },
      zoomLevel: 0,
      volume: 0,
      isMuted: false
    };
  }

  isLoaded(slot: number): boolean {
    const active = this.activeViews.get(slot);
    return !!active && this.isActiveViewAlive(active);
  }

  destroyAll(): void {
    for (const slot of [...this.activeViews.keys()]) {
      this.unload(slot);
    }
  }

  private async withTimeout<T>(promise: Promise<T>, message: string): Promise<T> {
    let timeoutId: NodeJS.Timeout | undefined;
    const timeout = new Promise<never>((_, reject) => {
      timeoutId = setTimeout(() => reject(new Error(message)), LOAD_TIMEOUT_MS);
    });

    try {
      return await Promise.race([promise, timeout]);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  private async applyKickViewportFix(slot: number): Promise<void> {
    const active = this.activeViews.get(slot);
    if (!active || !this.isActiveViewAlive(active)) return;

    try {
      await active.view.webContents.executeJavaScript(createKickViewportScript(), true);
    } catch (error) {
      console.warn('[webview:viewport] failed', {
        slot,
        error: error instanceof Error ? error.message : String(error)
      });
    }
  }

  private getAliveWindow(): BrowserWindow | null {
    if (!this.window || this.window.isDestroyed()) return null;
    if (!this.window.webContents || this.window.webContents.isDestroyed()) return null;
    return this.window;
  }

  private isActiveViewAlive(active: ActiveView): boolean {
    try {
      if (!active.view || !active.view.webContents) return false;
      return !active.view.webContents.isDestroyed();
    } catch {
      return false;
    }
  }
}




