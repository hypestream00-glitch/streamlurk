import { LicenseSchema } from '@streamlurk/shared';
import type { ILicenseService, License } from '@streamlurk/shared';

import { getSupabaseClient } from './supabaseClient';


export class SupabaseLicenseService implements ILicenseService {
  private readonly client = getSupabaseClient();

  async getMyLicense(): Promise<License | null> {
    const { data: userData } = await this.client.auth.getUser();
    const userId = userData.user?.id;
    if (!userId) return null;

    const { data, error } = await this.client
      .from('licenses')
      .select('*')
      .eq('user_id', userId)
      .maybeSingle();

    if (error) throw new Error(error.message);
    if (!data) return null;

    return LicenseSchema.parse({
      id: data.id,
      userId: data.user_id,
      status: data.status,
      expiresAt: data.expires_at,
      createdAt: data.created_at
    });
  }
}



