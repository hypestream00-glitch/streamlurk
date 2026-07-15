export type LogLevel = 'info' | 'warn' | 'error';

export interface AppLog {
  id: string;
  level: LogLevel;
  scope: string;
  message: string;
  meta: Record<string, unknown>;
  createdAt: string;
}
