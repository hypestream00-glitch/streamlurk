import type { License } from '../types/license.js';

export interface ILicenseService {
  getMyLicense(): Promise<License | null>;
}







