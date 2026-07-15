import type { Live } from '../types/live.js';

export interface ILiveRepository {
  getAll(): Live[];
  getBySlot(slot: number): Live | null;
  update(slot: number, patch: Partial<Live>): Promise<Live>;
  reset(): void;
  /**
   * Notifica sobre mudanças que NÃO vieram de update() local — ex: outro
   * admin alterando um slot em outra sessão, propagado via Supabase
   * Realtime. Implementações puramente em memória nunca disparam isso.
   */
  onExternalChange(listener: (live: Live) => void): () => void;
}







