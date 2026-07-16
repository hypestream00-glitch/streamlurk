import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, mkdir, readFile, stat, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { basename, join } from 'node:path';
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
const QUIT_AND_INSTALL_IS_SILENT = process.env.STREAMLURK_UPDATER_SILENT !== 'false';
const QUIT_AND_INSTALL_FORCE_RUN_AFTER = process.env.STREAMLURK_UPDATER_FORCE_RUN_AFTER !== 'false';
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
const INSTALLER_MONITOR_TIMEOUT_MS = 120_000;
const INSTALLER_MONITOR_POLL_MS = 500;

interface InstallerFileDiagnostics {
  path: string;
  exists: boolean;
  sizeBytes: number | null;
  sha256: string | null;
  aclSummary: string | null;
  signatureStatus: string | null;
  signatureSigner: string | null;
}

interface InstallerLifecycleDiagnostics {
  method: 'quitAndInstall' | 'manual-spawn';
  args: string[];
  fullCommand: string;
  createProcessObserved: boolean;
  shellExecuteObserved: boolean;
  spawnObserved: boolean;
  execFileObserved: boolean;
  startDetached: boolean;
  errorMessage: string | null;
  win32Code: number | null;
  getLastError: string | null;
  pid: number | null;
  exitCode: number | null;
  lifetimeMs: number | null;
  stdout: string;
  stderr: string;
}

interface UpdaterTransitionDiagnostics {
  timestamp: string;
  reason: string;
  mode: 'quitAndInstall' | 'manual';
  installer: InstallerFileDiagnostics;
  lifecycle: InstallerLifecycleDiagnostics;
  windowsChecks: string[];
}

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
  private readonly transitionDiagnosticsPath: string;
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
    this.transitionDiagnosticsPath = join(app.getPath('userData'), 'logs', 'updater-install-transition.json');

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
    // We perform an explicit handoff via quitAndInstall to avoid conflicting install triggers.
    autoUpdater.autoInstallOnAppQuit = false;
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

      const transitionMode = process.env.STREAMLURK_UPDATER_SELFTEST_MANUAL === '1' ? 'manual' : 'quitAndInstall';
      const transition = await this.collectTransitionDiagnostics(reason, transitionMode);

      if (transitionMode === 'manual') {
        await this.executeManualInstaller(transition);
        this.isInstalling = false;
        return;
      }

      await this.log(
        `[UPDATER] quitAndInstall chamado isSilent=${String(QUIT_AND_INSTALL_IS_SILENT)} isForceRunAfter=${String(
          QUIT_AND_INSTALL_FORCE_RUN_AFTER
        )} autoInstallOnAppQuit=${String(autoUpdater.autoInstallOnAppQuit)}`
      );
      this.isQuittingForInstall = true;
      transition.lifecycle.fullCommand = `autoUpdater.quitAndInstall(${String(QUIT_AND_INSTALL_IS_SILENT)}, ${String(QUIT_AND_INSTALL_FORCE_RUN_AFTER)})`;
      transition.lifecycle.args = [
        `quitAndInstall(isSilent=${String(QUIT_AND_INSTALL_IS_SILENT)},isForceRunAfter=${String(QUIT_AND_INSTALL_FORCE_RUN_AFTER)})`
      ];

      this.startDetachedInstallerProbe(transition.installer.path);

      try {
        autoUpdater.quitAndInstall(QUIT_AND_INSTALL_IS_SILENT, QUIT_AND_INSTALL_FORCE_RUN_AFTER);
        await this.log('[UPDATER] quitAndInstall retorno=void (sem exceção síncrona).');
      } catch (error) {
        transition.lifecycle.errorMessage = error instanceof Error ? error.message : String(error);
        transition.lifecycle.win32Code = this.extractWin32Code(transition.lifecycle.errorMessage);
        transition.lifecycle.getLastError = transition.lifecycle.errorMessage;
        await this.persistTransitionDiagnostics(transition);
        throw error;
      }

      await this.monitorInstallerLifecycleAfterQuitAndInstall(transition);
      await this.persistTransitionDiagnostics(transition);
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

  private async executeManualInstaller(transition: UpdaterTransitionDiagnostics): Promise<void> {
    const installerPath = transition.installer.path;
    if (!installerPath || !transition.installer.exists) {
      transition.lifecycle.errorMessage = 'manual_installer_path_not_found';
      await this.persistTransitionDiagnostics(transition);
      throw new Error('manual_installer_path_not_found');
    }

    const nsisLogPath =
      process.env.STREAMLURK_NSIS_LOG_PATH?.trim() ||
      join(app.getPath('userData'), 'logs', `nsis-install-${Date.now()}.log`);
    const args = ['--updated', '/S', `/LOG=${nsisLogPath}`];

    transition.lifecycle.method = 'manual-spawn';
    transition.lifecycle.args = args;
    transition.lifecycle.fullCommand = `"${installerPath}" ${args.join(' ')}`;
    transition.lifecycle.spawnObserved = true;
    transition.lifecycle.execFileObserved = false;
    transition.lifecycle.startDetached = false;

    await this.log(`[UPDATER] manual-installer comando=${transition.lifecycle.fullCommand}`);
    await this.log(`[UPDATER] manual-installer nsis-log=${nsisLogPath}`);

    const startedAt = Date.now();
    const stdoutChunks: Buffer[] = [];
    const stderrChunks: Buffer[] = [];

    const child = spawn(installerPath, args, {
      detached: false,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe']
    });

    transition.lifecycle.pid = child.pid ?? null;
    transition.lifecycle.createProcessObserved = Boolean(child.pid);

    child.stdout.on('data', (chunk: Buffer) => {
      stdoutChunks.push(chunk);
    });
    child.stderr.on('data', (chunk: Buffer) => {
      stderrChunks.push(chunk);
    });

    const closeResult = await new Promise<{ code: number | null; error: string | null }>((resolve) => {
      let settled = false;
      child.once('error', (error) => {
        if (settled) return;
        settled = true;
        resolve({ code: null, error: error instanceof Error ? error.message : String(error) });
      });
      child.once('close', (code) => {
        if (settled) return;
        settled = true;
        resolve({ code, error: null });
      });
    });

    transition.lifecycle.exitCode = closeResult.code;
    transition.lifecycle.lifetimeMs = Date.now() - startedAt;
    transition.lifecycle.stdout = Buffer.concat(stdoutChunks).toString('utf8').slice(-8_000);
    transition.lifecycle.stderr = Buffer.concat(stderrChunks).toString('utf8').slice(-8_000);
    transition.lifecycle.errorMessage = closeResult.error;
    transition.lifecycle.win32Code = this.extractWin32Code(closeResult.error ?? transition.lifecycle.stderr);
    transition.lifecycle.getLastError = closeResult.error;

    await this.log(
      `[UPDATER] manual-installer pid=${String(transition.lifecycle.pid)} lifetimeMs=${String(
        transition.lifecycle.lifetimeMs
      )} exitCode=${String(transition.lifecycle.exitCode)} error=${transition.lifecycle.errorMessage ?? 'null'}`
    );

    await this.persistTransitionDiagnostics(transition);
  }

  private async monitorInstallerLifecycleAfterQuitAndInstall(transition: UpdaterTransitionDiagnostics): Promise<void> {
    const installerFileName = basename(transition.installer.path).toLowerCase();
    const startedAt = Date.now();
    let seenPid: number | null = null;
    let seenAt: number | null = null;
    let goneAt: number | null = null;

    while (Date.now() - startedAt < INSTALLER_MONITOR_TIMEOUT_MS) {
      const processes = await this.listUpdaterRelatedProcesses();
      const candidate = processes.find((proc) => {
        const cmd = (proc.commandLine ?? '').toLowerCase();
        const path = (proc.executablePath ?? '').toLowerCase();
        return (installerFileName && cmd.includes(installerFileName)) || (installerFileName && path.includes(installerFileName));
      });

      if (candidate && seenPid === null) {
        seenPid = candidate.pid;
        seenAt = Date.now();
        await this.log(`[UPDATER] quitAndInstall monitor: instalador detectado pid=${candidate.pid}`);
      }

      if (seenPid !== null && !candidate) {
        goneAt = Date.now();
        break;
      }

      await new Promise((resolve) => setTimeout(resolve, INSTALLER_MONITOR_POLL_MS));
    }

    transition.lifecycle.method = 'quitAndInstall';
    transition.lifecycle.createProcessObserved = seenPid !== null;
    transition.lifecycle.shellExecuteObserved = false;
    transition.lifecycle.spawnObserved = false;
    transition.lifecycle.execFileObserved = false;
    transition.lifecycle.startDetached = true;
    transition.lifecycle.pid = seenPid;
    transition.lifecycle.lifetimeMs = seenAt !== null && goneAt !== null ? goneAt - seenAt : null;
    transition.lifecycle.exitCode = null;
    transition.lifecycle.stdout = '';
    transition.lifecycle.stderr = '';

    await this.log(
      `[UPDATER] quitAndInstall monitor resultado createProcess=${String(
        transition.lifecycle.createProcessObserved
      )} pid=${String(transition.lifecycle.pid)} lifetimeMs=${String(transition.lifecycle.lifetimeMs)}`
    );
  }

  private async collectTransitionDiagnostics(
    reason: string,
    mode: 'quitAndInstall' | 'manual'
  ): Promise<UpdaterTransitionDiagnostics> {
    const installerPath = await this.resolveInstallerPath();
    const installer = await this.collectInstallerDiagnostics(installerPath);
    const windowsChecks = await this.collectWindowsExecutionChecks();

    await this.log(`[UPDATER] installer-path=${installer.path}`);
    await this.log(`[UPDATER] installer-exists=${String(installer.exists)} size=${String(installer.sizeBytes)} sha256=${installer.sha256 ?? 'null'}`);
    await this.log(`[UPDATER] installer-acl=${installer.aclSummary ?? 'null'}`);
    await this.log(
      `[UPDATER] installer-signature status=${installer.signatureStatus ?? 'null'} signer=${installer.signatureSigner ?? 'null'}`
    );
    for (const line of windowsChecks) {
      await this.log(`[UPDATER] windows-check ${line}`);
    }

    return {
      timestamp: new Date().toISOString(),
      reason,
      mode,
      installer,
      lifecycle: {
        method: mode === 'manual' ? 'manual-spawn' : 'quitAndInstall',
        args: [],
        fullCommand: '',
        createProcessObserved: false,
        shellExecuteObserved: false,
        spawnObserved: false,
        execFileObserved: false,
        startDetached: false,
        errorMessage: null,
        win32Code: null,
        getLastError: null,
        pid: null,
        exitCode: null,
        lifetimeMs: null,
        stdout: '',
        stderr: ''
      },
      windowsChecks
    };
  }

  private async collectInstallerDiagnostics(installerPath: string): Promise<InstallerFileDiagnostics> {
    if (!installerPath) {
      return {
        path: '',
        exists: false,
        sizeBytes: null,
        sha256: null,
        aclSummary: null,
        signatureStatus: null,
        signatureSigner: null
      };
    }

    const exists = existsSync(installerPath);
    if (!exists) {
      return {
        path: installerPath,
        exists: false,
        sizeBytes: null,
        sha256: null,
        aclSummary: null,
        signatureStatus: null,
        signatureSigner: null
      };
    }

    const fileStat = await stat(installerPath);
    const sha256 = await this.computeSha256(installerPath);
    const command = [
      '$ErrorActionPreference = "SilentlyContinue"',
      `$p = '${installerPath.replace(/'/g, "''")}'`,
      '$acl = Get-Acl -Path $p',
      '$sig = Get-AuthenticodeSignature -FilePath $p',
      '$aclSummary = if($acl){ ($acl.Access | Select-Object -First 6 | ForEach-Object { "{0}:{1}:{2}" -f $_.IdentityReference, $_.FileSystemRights, $_.AccessControlType }) -join " | " } else { $null }',
      '$signer = if($sig -and $sig.SignerCertificate){ $sig.SignerCertificate.Subject } else { $null }',
      '[pscustomobject]@{ aclSummary = $aclSummary; signatureStatus = if($sig){ [string]$sig.Status } else { $null }; signatureSigner = $signer } | ConvertTo-Json -Compress'
    ].join('; ');

    let aclSummary: string | null = null;
    let signatureStatus: string | null = null;
    let signatureSigner: string | null = null;

    try {
      const result = await this.execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command]);
      const raw = String(result.stdout ?? '').trim();
      if (raw) {
        const parsed = JSON.parse(raw) as { aclSummary?: string | null; signatureStatus?: string | null; signatureSigner?: string | null };
        aclSummary = parsed.aclSummary ?? null;
        signatureStatus = parsed.signatureStatus ?? null;
        signatureSigner = parsed.signatureSigner ?? null;
      }
    } catch {
      // Ignore PowerShell metadata failures and preserve null fields.
    }

    return {
      path: installerPath,
      exists,
      sizeBytes: fileStat.size,
      sha256,
      aclSummary,
      signatureStatus,
      signatureSigner
    };
  }

  private async collectWindowsExecutionChecks(): Promise<string[]> {
    if (process.platform !== 'win32') {
      return [];
    }

    const command = [
      '$ErrorActionPreference = "SilentlyContinue"',
      '$rows = New-Object System.Collections.Generic.List[string]',
      '$rows.Add(("ExecutionPolicy.Process={0}" -f (Get-ExecutionPolicy -Scope Process)))',
      '$rows.Add(("ExecutionPolicy.CurrentUser={0}" -f (Get-ExecutionPolicy -Scope CurrentUser)))',
      '$rows.Add(("ExecutionPolicy.LocalMachine={0}" -f (Get-ExecutionPolicy -Scope LocalMachine)))',
      '$sm = Get-MpComputerStatus',
      'if($sm){',
      '  $rows.Add(("Defender.RealTime={0}" -f $sm.RealTimeProtectionEnabled))',
      '  $rows.Add(("Defender.IOAV={0}" -f $sm.IoavProtectionEnabled))',
      '  $rows.Add(("Defender.Antispyware={0}" -f $sm.AntispywareEnabled))',
      '}',
      '$pref = Get-MpPreference',
      'if($pref){ $rows.Add(("Defender.CFA={0}" -f $pref.EnableControlledFolderAccess)) }',
      '$rows.Add(("UAC.EnableLUA={0}" -f (Get-ItemPropertyValue "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System" -Name EnableLUA -ErrorAction SilentlyContinue)))',
      '$rows.Add(("UAC.ConsentPromptBehaviorAdmin={0}" -f (Get-ItemPropertyValue "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Policies\\System" -Name ConsentPromptBehaviorAdmin -ErrorAction SilentlyContinue)))',
      '$rows.Add(("SmartScreen.EnableSmartScreen={0}" -f (Get-ItemPropertyValue "HKLM:\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\Explorer" -Name SmartScreenEnabled -ErrorAction SilentlyContinue)))',
      '$rows.Add(("AppLocker.Service={0}" -f ((Get-Service -Name AppIDSvc -ErrorAction SilentlyContinue).Status)))',
      '$rows | ConvertTo-Json -Compress'
    ].join('; ');

    try {
      const result = await this.execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command]);
      const raw = String(result.stdout ?? '').trim();
      if (!raw) return [];
      const parsed = JSON.parse(raw) as string | string[];
      return Array.isArray(parsed) ? parsed : [parsed];
    } catch {
      return [];
    }
  }

  private async resolveInstallerPath(): Promise<string> {
    const helper = (autoUpdater as unknown as { downloadedUpdateHelper?: { downloadedFile?: string; filePath?: string } })
      .downloadedUpdateHelper;
    const fromHelper = helper?.downloadedFile ?? helper?.filePath ?? null;
    if (fromHelper && existsSync(fromHelper)) {
      return fromHelper;
    }

    if (process.platform === 'win32') {
      const localAppData = process.env.LOCALAPPDATA ?? join(app.getPath('home'), 'AppData', 'Local');
      const pendingDir = join(localAppData, '@streamlurkdesktop-updater', 'pending');
      const command = [
        '$ErrorActionPreference = "SilentlyContinue"',
        `$dir = '${pendingDir.replace(/'/g, "''")}'`,
        'if(Test-Path $dir){',
        '  Get-ChildItem $dir -Filter "*.exe" | Sort-Object LastWriteTime -Descending | Select-Object -First 1 -ExpandProperty FullName',
        '}'
      ].join('; ');

      try {
        const result = await this.execFileAsync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command]);
        const candidate = String(result.stdout ?? '').trim();
        if (candidate) {
          return candidate;
        }
      } catch {
        // Ignore fallback failures.
      }
    }

    return '';
  }

  private async computeSha256(filePath: string): Promise<string | null> {
    try {
      const buffer = await readFile(filePath);
      return createHash('sha256').update(buffer).digest('hex').toUpperCase();
    } catch {
      return null;
    }
  }

  private startDetachedInstallerProbe(installerPath: string): void {
    if (process.platform !== 'win32' || !installerPath) {
      return;
    }

    const installerName = basename(installerPath).replace(/'/g, "''");
    const outputPath = this.transitionDiagnosticsPath.replace(/\.json$/i, '.probe.json').replace(/'/g, "''");

    const command = [
      '$ErrorActionPreference = "SilentlyContinue"',
      `$installerName = '${installerName}'`,
      `$outputPath = '${outputPath}'`,
      '$started = Get-Date',
      '$deadline = (Get-Date).AddMinutes(3)',
      '$firstSeen = $null',
      '$lastSeen = $null',
      '$seenPid = $null',
      '$seenPath = $null',
      '$seenCmd = $null',
      'while((Get-Date) -lt $deadline){',
      '  $proc = Get-CimInstance Win32_Process | Where-Object {',
      '    ($_.Name -eq $installerName) -or',
      '    ($_.ExecutablePath -like "*" + $installerName) -or',
      '    ($_.CommandLine -like "*" + $installerName + "*")',
      '  } | Select-Object -First 1',
      '  if($proc){',
      '    if(-not $firstSeen){',
      '      $firstSeen = Get-Date',
      '      $seenPid = [int]$proc.ProcessId',
      '      $seenPath = $proc.ExecutablePath',
      '      $seenCmd = $proc.CommandLine',
      '    }',
      '    $lastSeen = Get-Date',
      '  }',
      '  Start-Sleep -Milliseconds 400',
      '}',
      '$lifetimeMs = $null',
      'if($firstSeen -and $lastSeen){ $lifetimeMs = [int](($lastSeen - $firstSeen).TotalMilliseconds) }',
      '$payload = [pscustomobject]@{',
      '  timestamp = (Get-Date).ToString("o");',
      '  installerName = $installerName;',
      '  createProcessObserved = [bool]$firstSeen;',
      '  shellExecuteObserved = $false;',
      '  pid = $seenPid;',
      '  executablePath = $seenPath;',
      '  commandLine = $seenCmd;',
      '  firstSeen = if($firstSeen){$firstSeen.ToString("o")}else{$null};',
      '  lastSeen = if($lastSeen){$lastSeen.ToString("o")}else{$null};',
      '  lifetimeMs = $lifetimeMs',
      '}',
      '$payload | ConvertTo-Json -Depth 6 | Set-Content -Path $outputPath -Encoding UTF8'
    ].join('; ');

    try {
      const probe = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command], {
        detached: true,
        windowsHide: true,
        stdio: 'ignore'
      });
      probe.unref();
      void this.log(`[UPDATER] detached-installer-probe iniciado output=${this.transitionDiagnosticsPath.replace(/\.json$/i, '.probe.json')}`);
    } catch (error) {
      void this.log(
        `[UPDATER] detached-installer-probe erro=${error instanceof Error ? error.message : String(error)}`
      );
    }
  }

  private extractWin32Code(input: string): number | null {
    if (!input) {
      return null;
    }

    const match = input.match(/(?:code|errno|win32)\s*[:=]?\s*(\d+)/i);
    if (!match) {
      return null;
    }

    const captured = match[1];
    if (!captured) {
      return null;
    }

    const parsed = Number.parseInt(captured, 10);
    return Number.isFinite(parsed) ? parsed : null;
  }

  private async persistTransitionDiagnostics(payload: UpdaterTransitionDiagnostics): Promise<void> {
    try {
      await writeFile(this.transitionDiagnosticsPath, JSON.stringify(payload, null, 2), 'utf8');
      const explicitOutput = process.env.STREAMLURK_UPDATER_DIAG_OUTPUT?.trim();
      if (explicitOutput) {
        await writeFile(explicitOutput, JSON.stringify(payload, null, 2), 'utf8');
      }
    } catch {
      // Keep updater flow alive even when diagnostics persistence fails.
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
