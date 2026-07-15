import type { SlotDefinition } from '../types/live.js';

export interface ISlotManager {
  getAllSlots(): SlotDefinition[];
  getSlot(slotId: number): SlotDefinition;
  isValidSlot(slotId: number): boolean;
}







