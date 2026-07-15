import type { ILicenseService, License } from '@streamlurk/shared';

import { DEMO_PROFILE } from './MockAuthService';


const DEMO_LICENSE: License = {
  id: 'demo-license-0000-0000-0000-000000000000',
  userId: DEMO_PROFILE.id,
  status: 'active',
  expiresAt: null,
  createdAt: new Date().toISOString()
};

/**
 * Implementação de demonstração do ILicenseService — devolve uma licença
 * ativa fixa, sem nenhuma chamada de rede, para permitir explorar as áreas
 * Premium do app antes de o Supabase real estar configurado.
 */
export class MockLicenseService implements ILicenseService {
  async getMyLicense(): Promise<License | null> {
    return DEMO_LICENSE;
  }
}



