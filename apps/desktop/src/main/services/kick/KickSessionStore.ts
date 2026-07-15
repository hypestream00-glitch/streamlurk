
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { app } from 'electron';
import type { AuthSession } from '@streamlurk/shared';

interface KickSessionRecord {
  profileId: string;
  cachedSession?: AuthSession;
}

export class KickSessionStore {
  private get filePath(): string {
    return path.join(app.getPath('userData'), 'kick-session.json');
  }

  private get forcedAdminFilePath(): string {
    return path.join(app.getPath('userData'), 'forced-admin-session.json');
  }

  async save(profileId: string, cachedSession?: AuthSession): Promise<void> {
    await mkdir(path.dirname(this.filePath), { recursive: true });
    const payload: KickSessionRecord = {
      profileId,
      ...(cachedSession ? { cachedSession } : {})
    };
    await writeFile(this.filePath, JSON.stringify(payload), 'utf8');
  }

  private async readJsonFile(filePath: string): Promise<Partial<KickSessionRecord> | null> {
    try {
      const raw = await readFile(filePath, 'utf8');
      // PowerShell may write UTF-8 BOM; strip it before JSON.parse.
      const normalized = raw.replace(/^\uFEFF/, '');
      return JSON.parse(normalized) as Partial<KickSessionRecord>;
    } catch {
      return null;
    }
  }

  private async readRecord(): Promise<Partial<KickSessionRecord> | null> {
    const forced = await this.readJsonFile(this.forcedAdminFilePath);
    if (forced?.cachedSession?.role === 'admin' && forced.cachedSession.profile.status === 'approved') {
      return forced;
    }

    return this.readJsonFile(this.filePath);
  }

  async loadProfileId(): Promise<string | null> {
    const parsed = await this.readRecord();
    if (!parsed) {
      return null;
    }

    return typeof parsed.profileId === 'string' && parsed.profileId.trim().length > 0
      ? parsed.profileId.trim()
      : null;
  }

  async loadCachedSession(): Promise<AuthSession | null> {
    const parsed = await this.readRecord();
    if (!parsed) {
      return null;
    }

    return parsed.cachedSession ?? null;
  }

  async clear(): Promise<void> {
    await rm(this.filePath, { force: true });
  }
}