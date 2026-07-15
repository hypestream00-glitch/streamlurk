import type { AppLog } from '../types/log.js';

export interface ILogService {
  list(limit?: number): Promise<AppLog[]>;
  append(level: 'info' | 'warn' | 'error', scope: string, message: string, meta?: Record<string, unknown>): Promise<AppLog>;
}
