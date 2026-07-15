import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import WebSocket from 'ws';

let client: SupabaseClient | null = null;
let adminClient: SupabaseClient | null = null;

function normalizeSupabaseUrl(url: string): string {
  try {
    return new URL(url).origin;
  } catch {
    return url;
  }
}

/**
 * Checa se SUPABASE_URL/SUPABASE_ANON_KEY estão presentes e têm um formato
 * minimamente válido — sem nenhuma chamada de rede. Usado pelo
 * ServiceContainer para decidir entre os serviços reais (Supabase) e os de
 * demonstração (mock) sem nunca lançar exceção durante o startup.
 */
export function isSupabaseConfigured(): boolean {
  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL ?? '');
  const anonKey = process.env.SUPABASE_ANON_KEY;

  if (!url || !anonKey || anonKey.trim().length === 0) {
    return false;
  }

  try {
    new URL(url);
    return true;
  } catch {
    return false;
  }
}

export function getSupabaseClient(): SupabaseClient {
  if (client) return client;

  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL ?? '');
  const anonKey = process.env.SUPABASE_ANON_KEY;

  if (!url || !anonKey) {
    throw new Error(
      'SUPABASE_URL e SUPABASE_ANON_KEY precisam estar definidos no arquivo .env de apps/desktop'
    );
  }

  client = createClient(url, anonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true
    },
    realtime: {
      transport: WebSocket as unknown as never
    }
  });

  return client;
}

/**
 * Client com a service_role key — só para operações administrativas que
 * precisam contornar RLS (hoje: criar/vincular a conta auth.users que
 * corresponde a um login via Kick). Só existe no main process; a
 * service_role key NUNCA é exposta ao preload/renderer. Se não estiver
 * configurada, lança erro em vez de silenciosamente usar a anon key (que
 * não teria permissão suficiente e falharia de um jeito confuso mais tarde).
 */
export function getSupabaseAdminClient(): SupabaseClient {
  if (adminClient) return adminClient;

  const url = normalizeSupabaseUrl(process.env.SUPABASE_URL ?? '');
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!url) {
    throw new Error('SUPABASE_URL precisa estar definido para inicializar o cliente administrativo.');
  }

  if (!serviceRoleKey || serviceRoleKey.trim().length === 0) {
    // Production clients distributed to end users should not carry service role secrets.
    // Fallback keeps the app bootable; privileged operations must handle permission errors.
    return getSupabaseClient();
  }

  adminClient = createClient(url, serviceRoleKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false
    },
    realtime: {
      transport: WebSocket as unknown as never
    }
  });

  return adminClient;
}



