import type { IAdminService, IAuthService, ILicenseService, ILogService, IPointsService } from '@streamlurk/shared';

import { isSupabaseConfigured } from './supabase/supabaseClient';
import { SupabaseAdminService } from './supabase/SupabaseAdminService';
import { SupabaseAuthService } from './supabase/SupabaseAuthService';
import { SupabaseLicenseService } from './supabase/SupabaseLicenseService';
import { SupabaseLogService } from './supabase/SupabaseLogService';
import { PresencePointsService } from './points/PresencePointsService';


/**
 * Ponto único de wiring dos serviços em modo real (sem mocks). Se as
 * variáveis de Supabase não estiverem configuradas, falha cedo no startup.
 */
export class ServiceContainer {
  readonly auth: IAuthService;
  readonly license: ILicenseService;
  readonly admin: IAdminService;
  readonly logs: ILogService;
  readonly points: IPointsService;
  readonly isDemoMode: boolean;

  constructor() {
    if (!isSupabaseConfigured()) {
      throw new Error(
        '[StreamLurk] SUPABASE_URL e SUPABASE_ANON_KEY são obrigatórias. Modo demo foi desativado para testes públicos.'
      );
    }

    this.isDemoMode = false;
    this.auth = new SupabaseAuthService();
    this.license = new SupabaseLicenseService();
    this.admin = new SupabaseAdminService();
    this.logs = new SupabaseLogService();
    this.points = new PresencePointsService(this.auth);
  }
}



