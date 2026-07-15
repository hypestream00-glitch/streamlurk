import type { AppLog, ILogService } from '@streamlurk/shared';

export class MockLogService implements ILogService {
  private readonly logs: AppLog[] = [];

  async list(limit = 50): Promise<AppLog[]> {
    return this.logs.slice(-limit).reverse();
  }

  async append(level: 'info' | 'warn' | 'error', scope: string, message: string, meta?: Record<string, unknown>): Promise<AppLog> {
    const entry: AppLog = {
      id: crypto.randomUUID(),
      level,
      scope,
      message,
      meta: meta ?? {},
      createdAt: new Date().toISOString()
    };
    this.logs.push(entry);
    return entry;
  }
}
