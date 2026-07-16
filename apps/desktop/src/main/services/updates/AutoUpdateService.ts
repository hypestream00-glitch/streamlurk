import { execFile } from 'node:child_process';
import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { promisify } from 'node:util';

import { app, powerMonitor } from 'electron';
import electronUpdater from 'electron-updater';
import type { UpdateProgress, UpdateState } from '@streamlurk/shared';

const { autoUpdater } = electronUpdater;

const DEFAULT_GH_OWNER = 'hypestream00-glitch';
const DEFAULT_GH_REPO = 'streamlurk';
const UPDATE_CHECK_START_DELAY_MS = 8_000;
const UPDATE_CHECK_INTERVAL_MS = 10 * 60 * 1000;
const AUTO_INSTALL_UPDATE_ENABLED = process.env.AUTO_INSTALL_UPDATE_ENABLED !== 'false';
const DISABLE_UPDATER_BY_ENV = process.env.STREAMLURK_DISABLE_UPDATER === 'true';

function isUpdaterDisabledByEnv(): boolean {
  // In production packages, never allow .env to disable updates.
  return !app.isPackaged && DISABLE_UPDATER_BY_ENV;
}

interface UpdatePolicy {
  latestVersion: string;
  minimumSupportedVersion: string;
  mandatory: boolean;
  message?: string;
}

interface PersistedUpdaterState {
  updatePending: boolean;
  latestVersion: string | null;
  downloadedAt: string | null;
}

interface AutoUpdateServiceOptions {
  prepareForUpdateRestart: () => Promise<void>;
  isCriticalOperationInProgress: () => boolean;
}

interface UpdaterProcessInfo {
  pid: number;
  name: string;
  executablePath: string | null;
  commandLine: string | null;
}

const PROCESS_SHUTDOWN_TIMEOUT_MS = 45_000;

const DEFAULT_PERSISTED_STATE: PersistedUpdaterState = {
  updatePending: false,
  latestVersion: null,
  downloadedAt: null
};

function normalizeVersion(value: string): string {
  return value.trim().replace(/^v/i, '');
}

function compareVersions(a: string, b: string): number {
  const parse = (version: string): number[] =>
    normalizeVersion(version)
      .split('.')
      .map((part) => Number.parseInt(part.replace(/[^0-9]/g, ''), 10))
      .map((part) => (Number.isFinite(part) ? part : 0));

  const left = parse(a);
  const right = parse(b);
  const size = Math.max(left.length, right.length);

  for (let index = 0; index < size; index += 1) {
    const l = left[index] ?? 0;
    const r = right[index] ?? 0;
    if (l > r) return 1;
    if (l < r) return -1;
  }

  return 0;
}

function createInitialState(providerConfigured: boolean, isUpdaterEnabled: boolean): UpdateState {
  return {
    status: 'IDLE',
    currentVersion: app.getVersion(),
    latestVersion: null,
    minimumSupportedVersion: null,
    progress: null,
    message: providerConfigured
      ? isUpdaterEnabled
        ? null
        : isUpdaterDisabledByEnv()
          ? 'Updater desativado por configuração local.'
          : 'Updater desativado em desenvolvimento.'
      : 'Canal de atualização não configurado.',
    isMandatory: false,
    blockUsage: false,
    updatePending: false,
    isUpdaterEnabled,
    checkedAt: null,
    providerConfigured,
    lastError: null
  };
}

export class AutoUpdateService {
  private readonly listeners = new Set<(state: UpdateState) => void>();
  private readonly progressListeners = new Set<(payload: UpdateProgress) => void>();
  private readonly errorListeners = new Set<(message: string) => void>();
  private readonly providerConfigured: boolean;
  private readonly isUpdaterEnabled: boolean;
  private readonly owner: string;
  private readonly repo: string;
  private readonly options: AutoUpdateServiceOptions;
  private readonly updatePolicyUrl: string | null;
  private readonly stateFilePath: string;
  private readonly updaterLogPath: string;
  private readonly execFileAsync = promisify(execFile);

  private state: UpdateState;
  private checkTimer: ReturnType<typeof setInterval> | null = null;
  private startCheckTimer: ReturnType<typeof setTimeout> | null = null;
  private policy: UpdatePolicy | null = null;
  private persisted: PersistedUpdaterState = { ...DEFAULT_PERSISTED_STATE };
  private isInstalling = false;
  private isChecking = false;
  private isQuittingForInstall = false;

  constructor(options: AutoUpdateServiceOptions) {
    this.options = options;

    this.owner = process.env.GH_OWNER ?? DEFAULT_GH_OWNER;
    this.repo = process.env.GH_REPO ?? DEFAULT_GH_REPO;
    this.providerConfigured = Boolean(this.owner && this.repo);
    this.isUpdaterEnabled = app.isPackaged && this.providerConfigured && !isUpdaterDisabledByEnv();
    this.updatePolicyUrl = process.env.STREAMLURK_UPDATE_POLICY_URL?.trim() || null;
    this.stateFilePath = join(app.getPath('userData'), 'updater-state.json');
    this.updaterLogPath = join(app.getPath('userData'), 'logs', 'updater.log');

    this.state = createInitialState(this.providerConfigured, this.isUpdaterEnabled);

    void this.initialize().catch((error) => {
      this.setError(error, 'Falha ao inicializar updater.');
    });
  }

  private async initialize(): Promise<void> {
    await this.ensureLogDirectory();
    await this.readPersistedState();

    if (this.persisted.updatePending) {
      this.patchState({
        status: 'READY_ON_QUIT',
        updatePending: true,
        latestVersion: this.persisted.latestVersion,
        message: 'Atualização pronta. Feche e abra o StreamLurk para concluir.'
      });
    }

    if (!this.providerConfigured) {
      await this.log('[UPDATER] Provider não configurado.');
      return;
    }

    if (isUpdaterDisabledByEnv()) {
      await this.log('[UPDATER] Desativado por STREAMLURK_DISABLE_UPDATER=true');
      this.persisted = { ...DEFAULT_PERSISTED_STATE };
      await this.writePersistedState();
      this.patchState({
        status: 'IDLE',
        updatePending: false,
        latestVersion: null,
        message: 'Updater desativado por configuração local.'
      });
      return;
    }

    if (!app.isPackaged) {
      await this.log('[UPDATER] Desativado em desenvolvimento');
      return;
    }

    autoUpdater.logger = null;
    autoUpdater.autoDownload = false;
    autoUpdater.autoInstallOnAppQuit = AUTO_INSTALL_UPDATE_ENABLED;
    autoUpdater.allowPrerelease = false;
    autoUpdater.allowDowngrade = false;

    autoUpdater.setFeedURL({
      provider: 'github',
      owner: this.owner,
      repo: this.repo,
      private: false
    });

    this.bindUpdaterEvents();
    this.bindAppEvents();

    await this.log(`[UPDATER] Versão atual: ${app.getVersion()}`);
  }

  onRendererReady(): void {
    if (!this.isUpdaterEnabled) {
      return;
    }

    if (this.startCheckTimer) {
      clearTimeout(this.startCheckTimer);
    }

    this.startCheckTimer = setTimeout(() => {
      void this.checkForUpdates('startup');
      this.scheduleUpdateChecks();
    }, UPDATE_CHECK_START_DELAY_MS);
  }

  private bindAppEvents(): void {
    powerMonitor.on('resume', () => {
      void this.log('[UPDATER] Retorno de suspensão detectado.');
      void this.checkForUpdates('resume');
    });

    app.on('will-quit', () => {
      void this.log('[UPDATER] will-quit disparado.');
    });

    app.on('before-quit', (event) => {
      void this.log('[UPDATER] before-quit disparado.');
      if (this.isQuittingForInstall || this.isInstalling || !this.state.updatePending) {
        return;
      }

      event.preventDefault();
      void this.installDownloadedUpdate('before-quit');
    });

    (app as unknown as { on: (event: string, listener: () => void) => void }).on('before-quit-for-update', () => {
      void this.log('[UPDATER] before-quit-for-update disparado.');
      void this.forceTerminateSiblingProcesses('before-quit-for-update');
    });
  }

  private bindUpdaterEvents(): void {
    autoUpdater.on('checking-for-update', () => {
      void this.log('[UPDATER] Verificando atualizações');
      this.patchState({
        status: 'CHECKING',
        checkedAt: new Date().toISOString(),
        message: 'Verificando atualizações...',
        progress: null,
        lastError: null
      });
    });

    autoUpdater.on('update-available', (info) => {
      void this.log(`[UPDATER] Nova versão encontrada: ${info.version}`);
      this.patchState({
        status: 'UPDATE_AVAILABLE',
        latestVersion: info.version,
        message: 'Nova atualização disponível. Clique em Atualizar para baixar e instalar.',
        progress: null,
        updatePending: false,
        lastError: null
      });
    });

    autoUpdater.on('update-not-available', (info) => {
      void this.log(`[UPDATER] Sem atualização. Última versão conhecida: ${info.version}`);
      const mandatory = this.isMandatoryPolicy();
      const blockUsage = mandatory;
      this.patchState({
        status: mandatory ? 'ERROR' : 'UP_TO_DATE',
        latestVersion: info.version,
        checkedAt: new Date().toISOString(),
        message: mandatory
          ? 'Versão mínima obrigatória não disponível no servidor de update. Tente novamente.'
          : 'Você já está usando a versão mais recente.',
        isMandatory: mandatory,
        blockUsage,
        progress: null,
        updatePending: this.persisted.updatePending,
        lastError: mandatory ? 'minimum_supported_version_unavailable' : null
      });
    });

    autoUpdater.on('download-progress', (progress) => {
      const payload: UpdateProgress = {
        percent: progress.percent,
        bytesPerSecond: progress.bytesPerSecond,
        transferred: progress.transferred,
        total: progress.total
      };

      void this.log(`[UPDATER] Download: ${Math.round(payload.percent)}%`);

      this.patchState({
        status: 'DOWNLOADING',
        message: `Baixando atualização: ${Math.round(payload.percent)}%`,
        progress: payload,
        lastError: null
      });

      for (const listener of this.progressListeners) {
        listener(payload);
      }
    });

    autoUpdater.on('update-downloaded', (info) => {
      void this.log('[UPDATER] Atualização baixada');
      void this.log('[UPDATER] update-downloaded recebido.');
      this.persisted = {
        updatePending: true,
        latestVersion: info.version,
        downloadedAt: new Date().toISOString()
      };
      void this.writePersistedState();

      this.patchState({
        status: 'READY_ON_QUIT',
        latestVersion: info.version,
        message: 'Atualização pronta. Feche e abra o StreamLurk para concluir.',
        progress: {
          percent: 100,
          bytesPerSecond: 0,
          transferred: 0,
          total: 0
        },
        updatePending: true
      });

      // Se não houver operação crítica em andamento, aplica a atualização logo
      // após o download para que os usuários não precisem caçar link/manual.
      if (AUTO_INSTALL_UPDATE_ENABLED && !this.options.isCriticalOperationInProgress()) {
        void this.installDownloadedUpdate('auto');
      }
    });

    autoUpdater.on('error', (error) => {
      this.setError(error, 'Falha no processo de atualização.');
    });
  }

  getState(): UpdateState {
    return this.state;
  }

  getCurrentVersion(): string {
    return app.getVersion();
  }

  async checkForUpdates(reason: 'startup' | 'manual' | 'periodic' | 'resume' | 'network' = 'manual'): Promise<UpdateState> {
    if (!this.providerConfigured) {
      return this.state;
    }

    if (!app.isPackaged) {
      return this.state;
    }

    if (this.isInstalling || this.isChecking || this.state.status === 'DOWNLOADING') {
      return this.state;
    }

    this.isChecking = true;
    try {
      await this.loadUpdatePolicy();
      this.applyMandatoryPolicy();
      await this.log(`[UPDATER] Verificação disparada (${reason}).`);
      await autoUpdater.checkForUpdates();
    } catch (error) {
      this.setError(error, 'Falha ao verificar atualizações.');
    } finally {
      this.isChecking = false;
    }

    return this.state;
  }

  async downloadUpdate(): Promise<UpdateState> {
    if (!this.providerConfigured || !app.isPackaged) {
      return this.state;
    }

    if (this.isInstalling || this.state.status === 'DOWNLOADING') {
      return this.state;
    }

    if (this.state.status !== 'UPDATE_AVAILABLE') {
      const checkedState = await this.checkForUpdates('manual');
      if (checkedState.status !== 'UPDATE_AVAILABLE') {
        return this.state;
      }
    }

    this.patchState({
      status: 'DOWNLOADING',
      message: 'Iniciando download da atualização...',
      progress: {
        percent: 0,
        bytesPerSecond: 0,
        transferred: 0,
        total: 0
      },
      lastError: null
    });

    try {
      await this.log('[UPDATER] Download iniciado por ação do usuário.');
      await autoUpdater.downloadUpdate();
    } catch (error) {
      this.setError(error, 'Falha ao baixar atualização.');
    }

    return this.state;
  }

  async installDownloadedUpdate(reason: 'manual' | 'auto' | 'before-quit' | 'pending-startup' = 'manual'): Promise<void> {
    if (!this.providerConfigured || !app.isPackaged) {
      return;
    }

    if (this.isInstalling) {
      return;
    }

    if (!this.state.updatePending && this.state.status !== 'READY_ON_QUIT') {
      return;
    }

    this.isInstalling = true;
    this.patchState({
      status: 'INSTALLING',
      message: 'Preparando atualização para concluir ao fechar...'
    });

    try {
      await this.prepareInstallerEnvironment();
      await this.log(`[UPDATER] Preparando reinício (${reason}).`);
      await this.options.prepareForUpdateRestart();
      await this.log('[UPDATER] quitAndInstall chamado.');
      this.isQuittingForInstall = true;
      autoUpdater.quitAndInstall(true, true);
    } catch (error) {
      this.isQuittingForInstall = false;
      this.isInstalling = false;

      const message = error instanceof Error ? error.message : String(error);
      const blockingProcessError = message.startsWith('UPDATER_BLOCKING_PROCESS:');
      if (blockingProcessError) {
        const details = message.replace('UPDATER_BLOCKING_PROCESS:', '').trim();
        this.patchState({
          status: 'ERROR',
          message: `Não foi possível concluir a atualização porque o processo ainda está em uso: ${details}. Feche o aplicativo e tente novamente.`,
          checkedAt: new Date().toISOString(),
          lastError: message
        });
        return;
      }

      if (message.includes('No update filepath provided')) {
        this.persisted = {
          updatePending: false,
          latestVersion: null,
          downloadedAt: null
        };
        await this.writePersistedState();
        this.patchState({
          status: 'IDLE',
          message: 'Pacote de atualização não encontrado localmente. Verificando novamente...'
        });
        void this.checkForUpdates('manual');
      }

      this.setError(error, 'Falha ao iniciar instalação da atualização.');
    }
  }

  scheduleUpdateChecks(): void {
    if (!this.isUpdaterEnabled || this.checkTimer) {
      return;
    }

    this.checkTimer = setInterval(() => {
      void this.checkForUpdates('periodic');
    }, UPDATE_CHECK_INTERVAL_MS);
  }

  onStateChange(listener: (state: UpdateState) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  onProgress(listener: (payload: UpdateProgress) => void): () => void {
    this.progressListeners.add(listener);
    return () => this.progressListeners.delete(listener);
  }

  onError(listener: (message: string) => void): () => void {
    this.errorListeners.add(listener);
    return () => this.errorListeners.delete(listener);
  }

  private patchState(patch: Partial<UpdateState>): void {
    this.state = {
      ...this.state,
      ...patch,
      currentVersion: app.getVersion(),
      providerConfigured: this.providerConfigured,
      isUpdaterEnabled: this.isUpdaterEnabled
    };

    for (const listener of this.listeners) {
      listener(this.state);
    }
  }

  private async loadUpdatePolicy(): Promise<void> {
    if (!this.updatePolicyUrl) {
      this.policy = null;
      return;
    }

    try {
      const response = await fetch(this.updatePolicyUrl, {
        method: 'GET',
        headers: {
          accept: 'application/json',
          'user-agent': 'streamlurk-updater-policy'
        }
      });

      if (!response.ok) {
        throw new Error(`policy_http_${response.status}`);
      }

      const payload = (await response.json()) as Partial<UpdatePolicy>;
      if (!payload.latestVersion || !payload.minimumSupportedVersion) {
        throw new Error('policy_payload_invalid');
      }

      const nextPolicy: UpdatePolicy = {
        latestVersion: normalizeVersion(payload.latestVersion),
        minimumSupportedVersion: normalizeVersion(payload.minimumSupportedVersion),
        mandatory: Boolean(payload.mandatory),
        ...(payload.message ? { message: payload.message } : {})
      };
      this.policy = nextPolicy;

      await this.log(
        `[UPDATER] Política remota carregada: latest=${nextPolicy.latestVersion} min=${nextPolicy.minimumSupportedVersion} mandatory=${String(nextPolicy.mandatory)}`
      );
    } catch (error) {
      this.policy = null;
      await this.log(
        `[UPDATER] Falha ao carregar política remota: ${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  private applyMandatoryPolicy(): void {
    if (!this.policy) {
      return;
    }

    const current = normalizeVersion(app.getVersion());
    const belowMinimum = compareVersions(current, this.policy.minimumSupportedVersion) < 0;
    const mandatory = belowMinimum || this.policy.mandatory;

    this.patchState({
      latestVersion: this.policy.latestVersion,
      minimumSupportedVersion: this.policy.minimumSupportedVersion,
      isMandatory: mandatory,
      blockUsage: belowMinimum,
      message: belowMinimum
        ? this.policy.message ?? 'Atualização obrigatória necessária para continuar usando o StreamLurk.'
        : this.state.message
    });
  }

  private isMandatoryPolicy(): boolean {
    return this.state.isMandatory || this.state.blockUsage;
  }

  private async ensureLogDirectory(): Promise<void> {
    await mkdir(join(app.getPath('userData'), 'logs'), { recursive: true });
  }

  private async listUpdaterRelatedProcesses(): Promise<UpdaterProcessInfo[]> {
    if (process.platform !== 'win32') {
      return [];
    }

    const command = [
      '$ErrorActionPreference = "SilentlyContinue"',
      '$items = Get-CimInstance Win32_Process | Where-Object {',
      '  ($_.Name -like "StreamLurk*.exe") -or',
      '  ($_.Name -eq "Update.exe") -or',
      '  ($_.Name -eq "elevate.exe") -or',
      '  ($_.Name -eq "crashpad_handler.exe") -or',
      '  ($_.ExecutablePath -like "*@streamlurkdesktop*") -or',
      '  ($_.ExecutablePath -like "*streamlurk*") -or',
      '  ($_.CommandLine -like "*@streamlurkdesktop*") -or',
      '  ($_.CommandLine -like "*streamlurk*")',
      '}',
      '$items | Select-Object @{n="pid";e={[int]$_.ProcessId}}, @{n="name";e={$_.Name}}, @{n="executablePath";e={$_.ExecutablePath}}, @{n="commandLine";e={$_.CommandLine}} | ConvertTo-Json -Compress'
    ].join('; ');

    try {
      const result = await this.execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command]);
      const raw = String(result.stdout ?? '').trim();
      if (!raw) return [];
      const parsed = JSON.parse(raw) as UpdaterProcessInfo | UpdaterProcessInfo[];
      const list = Array.isArray(parsed) ? parsed : [parsed];
      return list.filter((item) => Number.isFinite(item.pid) && item.pid > 0);
    } catch {
      return [];
    }
  }

  private async killProcessTree(pid: number): Promise<{ success: boolean; code: number | null; stderr: string }> {
    if (process.platform !== 'win32') {
      return { success: true, code: 0, stderr: '' };
    }

    try {
      await this.execFileAsync('taskkill.exe', ['/PID', String(pid), '/T', '/F']);
      return { success: true, code: 0, stderr: '' };
    } catch (error) {
      const err = error as { code?: number; stderr?: string };
      return {
        success: false,
        code: typeof err.code === 'number' ? err.code : null,
        stderr: String(err.stderr ?? '')
      };
    }
  }

  private async waitForProcessesToExit(timeoutMs: number): Promise<UpdaterProcessInfo[]> {
    const startedAt = Date.now();
    while (Date.now() - startedAt < timeoutMs) {
      const running = await this.listUpdaterRelatedProcesses();
      const blocking = running.filter((proc) => proc.pid !== process.pid);
      if (blocking.length === 0) {
        await this.log(`[UPDATER] wait-for-exit sucesso em ${Date.now() - startedAt}ms`);
        return [];
      }

      await new Promise((resolve) => setTimeout(resolve, 500));
    }

    const finalList = await this.listUpdaterRelatedProcesses();
    return finalList.filter((proc) => proc.pid !== process.pid);
  }

  private async forceTerminateSiblingProcesses(reason: string): Promise<void> {
    const running = await this.listUpdaterRelatedProcesses();
    const blocking = running.filter((proc) => proc.pid !== process.pid);
    if (blocking.length === 0) {
      return;
    }

    await this.log(`[UPDATER] force-terminate reason=${reason} count=${blocking.length}`);
    for (const proc of blocking) {
      await this.log(`[UPDATER] force-terminate encerrando pid=${proc.pid} nome=${proc.name}`);
      const result = await this.killProcessTree(proc.pid);
      await this.log(`[UPDATER] force-terminate resultado pid=${proc.pid} sucesso=${String(result.success)} code=${String(result.code ?? 'null')} stderr=${result.stderr.replace(/\r?\n/g, ' ').slice(0, 300)}`);
    }
  }

  private async prepareInstallerEnvironment(): Promise<void> {
    await this.log('[UPDATER] etapa=process-scan inicio');
    const maxRounds = 3;
    for (let round = 1; round <= maxRounds; round += 1) {
      const running = await this.listUpdaterRelatedProcesses();
      const blocking = running.filter((proc) => proc.pid !== process.pid);

      for (const proc of running) {
        await this.log(`[UPDATER] processo encontrado pid=${proc.pid} nome=${proc.name} path=${proc.executablePath ?? 'N/A'}`);
      }

      if (blocking.length === 0) {
        await this.log(`[UPDATER] etapa=process-scan sem bloqueios round=${round}`);
        break;
      }

      await this.log(`[UPDATER] etapa=process-scan round=${round} bloqueios=${blocking.length}`);
      for (const proc of blocking) {
        await this.log(`[UPDATER] encerrando pid=${proc.pid} nome=${proc.name}`);
        const result = await this.killProcessTree(proc.pid);
        await this.log(`[UPDATER] encerramento pid=${proc.pid} sucesso=${String(result.success)} code=${String(result.code ?? 'null')} stderr=${result.stderr.replace(/\r?\n/g, ' ').slice(0, 400)}`);
      }

      if (round < maxRounds) {
        await new Promise((resolve) => setTimeout(resolve, 1_000));
      }
    }

    const stillBlocking = await this.waitForProcessesToExit(PROCESS_SHUTDOWN_TIMEOUT_MS);
    if (stillBlocking.length > 0) {
      const details = stillBlocking.map((proc) => `${proc.name}(${proc.pid})`).join(', ');
      await this.log(`[UPDATER] etapa=process-scan falha bloqueando=${details}`);
      throw new Error(`UPDATER_BLOCKING_PROCESS:${details}`);
    }

    await this.log('[UPDATER] etapa=process-scan concluida');
  }

  private async log(message: string): Promise<void> {
    const line = `${new Date().toISOString()} ${message}\n`;
    console.warn(message);
    await appendFile(this.updaterLogPath, line, 'utf8');
  }

  private async readPersistedState(): Promise<void> {
    if (!existsSync(this.stateFilePath)) {
      this.persisted = { ...DEFAULT_PERSISTED_STATE };
      return;
    }

    try {
      const raw = await readFile(this.stateFilePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<PersistedUpdaterState>;
      this.persisted = {
        updatePending: Boolean(parsed.updatePending),
        latestVersion: parsed.latestVersion ?? null,
        downloadedAt: parsed.downloadedAt ?? null
      };
    } catch {
      this.persisted = { ...DEFAULT_PERSISTED_STATE };
    }
  }

  private async writePersistedState(): Promise<void> {
    await writeFile(this.stateFilePath, JSON.stringify(this.persisted, null, 2), 'utf8');
    this.patchState({ updatePending: this.persisted.updatePending, latestVersion: this.persisted.latestVersion });
  }

  private setError(error: unknown, fallbackMessage: string): void {
    const message = error instanceof Error ? error.message : fallbackMessage;
    const stack = error instanceof Error && typeof error.stack === 'string' ? error.stack : null;
    const lower = message.toLowerCase();
    const noPublishedReleaseYet =
      lower.includes('cannot parse releases feed') ||
      lower.includes('unable to find latest version on github');

    if (noPublishedReleaseYet) {
      void this.log(`[UPDATER] Aviso: ${message}`);
      this.patchState({
        status: 'IDLE',
        message: 'Canal de atualização ainda sem release publicada para esta versão.',
        checkedAt: new Date().toISOString(),
        lastError: null
      });
      return;
    }

    void this.log(`[UPDATER] Erro: ${message}`);
    if (stack) {
      void this.log(`[UPDATER] Stack: ${stack}`);
    }

    this.patchState({
      status: 'ERROR',
      message,
      checkedAt: new Date().toISOString(),
      lastError: message
    });

    for (const listener of this.errorListeners) {
      listener(message);
    }
  }
}
