import type { AppLog, ILogService } from '@streamlurk/shared';

import { getSupabaseClient } from './supabaseClient';


export class SupabaseLogService implements ILogService {
  private readonly client = getSupabaseClient();

  async list(limit = 50): Promise<AppLog[]> {
    const { data, error } = await this.client.from('app_logs').select('*').order('created_at', { ascending: false }).limit(limit);

    if (error) {
      throw new Error(error.message);
    }

    return (data ?? []).map((row) => ({
      id: row.id,
      level: row.level,
      scope: row.scope,
      message: row.message,
      meta: row.meta ?? {},
      createdAt: row.created_at
    }));
  }

  async append(level: 'info' | 'warn' | 'error', scope: string, message: string, meta?: Record<string, unknown>): Promise<AppLog> {
    const { data, error } = await this.client
      .from('app_logs')
      .insert({ level, scope, message, meta: meta ?? {} })
      .select('*')
      .single();

    if (error || !data) {
      globalThis.console.warn('[SupabaseLogService] append failed:', error?.message ?? 'Sem detalhes');
      // Fallback local para não derrubar o fluxo principal quando o log remoto falha.
      return {
        id: `local-${Date.now()}`,
        level,
        scope,
        message,
        meta: meta ?? {},
        createdAt: new Date().toISOString()
      };
    }

    return {
      id: data.id,
      level: data.level,
      scope: data.scope,
      message: data.message,
      meta: data.meta ?? {},
      createdAt: data.created_at
    };
  }
}
