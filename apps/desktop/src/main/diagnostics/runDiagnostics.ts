import os from 'node:os';
import path from 'node:path';
import { mkdir, readFile, writeFile } from 'node:fs/promises';

import { app } from 'electron';

import { KICK_PROTOCOL_SCHEME, parseKickCallbackUrl, validateKickCallbackPayload } from '../oauth/kickProtocol';

interface ConnectivityStatus {
  target: string;
  ok: boolean;
  status?: number;
  error?: string;
}

interface DiagnosticsContext {
  argv: string[];
  envStatus: Record<string, boolean>;
  runtime: {
    preload: { status: 'ok' | 'warning' | 'error' | 'unknown'; details?: string };
    renderer: { status: 'ok' | 'warning' | 'error' | 'unknown'; details?: string };
    ipc: { status: 'ok' | 'warning' | 'error' | 'unknown'; details?: string };
  };
  lastErrors: string[];
}

function redactValue(value: string | null | undefined): string {
  if (!value || value.trim().length === 0) {
    return 'missing';
  }

  return `${value.slice(0, 2)}***${value.slice(-2)}`;
}

async function checkUrl(url: string, timeoutMs = 7000): Promise<ConnectivityStatus> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Accept: 'application/json,text/plain,*/*'
      }
    });

    return {
      target: url,
      ok: response.ok,
      status: response.status
    };
  } catch (error) {
    return {
      target: url,
      ok: false,
      error: error instanceof Error ? error.message : String(error)
    };
  } finally {
    clearTimeout(timeout);
  }
}

async function readBootLogErrors(logsDir: string): Promise<string[]> {
  const bootLogPath = path.join(logsDir, 'boot.log');
  try {
    const contents = await readFile(bootLogPath, 'utf8');
    const lines = contents
      .split(/\r?\n/)
      .filter((line) => /error|exception|rejection|timeout|failed/i.test(line))
      .slice(-20);
    return lines;
  } catch {
    return [];
  }
}

export async function runDiagnostics(context: DiagnosticsContext): Promise<string> {
  const logsDir = app.getPath('logs');
  await mkdir(logsDir, { recursive: true });
  const desktopDir = app.getPath('desktop');
  await mkdir(desktopDir, { recursive: true });

  const supabaseUrl = process.env.SUPABASE_URL?.trim() ?? '';
  const apiUrl = process.env.API_URL?.trim() ?? '';
  const wsUrl = process.env.WS_URL?.trim() ?? '';

  const checks: ConnectivityStatus[] = [];
  if (supabaseUrl) {
    checks.push(await checkUrl(supabaseUrl));
  }
  if (apiUrl) {
    checks.push(await checkUrl(apiUrl));
  }
  if (wsUrl.startsWith('http://') || wsUrl.startsWith('https://')) {
    checks.push(await checkUrl(wsUrl));
  }

  const now = new Date().toISOString().replace(/[:.]/g, '-');
  const outputPath = path.join(desktopDir, `StreamLurk-diagnostics-${now}.json`);
  const deepLinkSelfTestUrl = `${KICK_PROTOCOL_SCHEME}://auth/kick/callback?code=diagnostics_code&state=diagnostics_state`;
  const deepLinkSelfTestParsed = parseKickCallbackUrl(deepLinkSelfTestUrl);
  const deepLinkSelfTestValidation = deepLinkSelfTestParsed ? validateKickCallbackPayload(deepLinkSelfTestParsed) : { ok: false };
  const bootLogErrors = await readBootLogErrors(logsDir);

  const report = {
    generatedAt: new Date().toISOString(),
    app: {
      version: app.getVersion(),
      electronVersion: process.versions.electron,
      nodeVersion: process.versions.node,
      chromeVersion: process.versions.chrome,
      platform: process.platform,
      windowsVersion: os.release(),
      arch: process.arch,
      isPackaged: app.isPackaged,
      appPath: app.getAppPath(),
      execPath: process.execPath,
      resourcesPath: process.resourcesPath,
      userDataPath: app.getPath('userData'),
      logsPath: logsDir
    },
    runtime: {
      preload: context.runtime.preload,
      renderer: context.runtime.renderer,
      ipc: context.runtime.ipc
    },
    protocol: {
      scheme: KICK_PROTOCOL_SCHEME,
      isDefault: app.isDefaultProtocolClient(KICK_PROTOCOL_SCHEME)
    },
    argv: context.argv,
    environment: {
      required: context.envStatus,
      hints: {
        SUPABASE_URL: redactValue(process.env.SUPABASE_URL),
        SUPABASE_ANON_KEY: redactValue(process.env.SUPABASE_ANON_KEY),
        KICK_CLIENT_ID: redactValue(process.env.KICK_CLIENT_ID),
        KICK_REDIRECT_URI: redactValue(process.env.KICK_REDIRECT_URI),
        APP_PROTOCOL: redactValue(process.env.APP_PROTOCOL),
        API_URL: redactValue(process.env.API_URL),
        WS_URL: redactValue(process.env.WS_URL)
      }
    },
    connectivity: {
      checks,
      supabase: checks.find((entry) => entry.target === supabaseUrl) ?? null,
      backend: checks.find((entry) => entry.target === apiUrl) ?? null
    },
    deepLinkSelfTest: {
      url: deepLinkSelfTestUrl,
      parsed: deepLinkSelfTestParsed !== null,
      validPayload: Boolean(deepLinkSelfTestValidation.ok)
    },
    lastErrors: {
      runtime: context.lastErrors.slice(-20),
      bootLog: bootLogErrors
    }
  };

  await writeFile(outputPath, JSON.stringify(report, null, 2), 'utf8');
  return outputPath;
}
