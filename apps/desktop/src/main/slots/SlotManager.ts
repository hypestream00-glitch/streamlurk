const PREMIUM_SLOT_ID = 1;
const TOTAL_SLOTS = 15;

import type { ISlotManager, SlotDefinition } from '@streamlurk/shared';

export class SlotManager implements ISlotManager {
  private readonly slots: SlotDefinition[] = Array.from({ length: TOTAL_SLOTS }, (_, index) => {
    const id = index + 1;
    return { id, isPremium: id === PREMIUM_SLOT_ID };
  });

  getAllSlots(): SlotDefinition[] {
    return this.slots;
  }

  getSlot(slotId: number): SlotDefinition {
    const slot = this.slots.find((item) => item.id === slotId);
    if (!slot) {
      throw new Error(`Slot ${slotId} não existe. Os slots válidos vão de 1 a ${TOTAL_SLOTS}.`);
    }
    return slot;
  }

  isValidSlot(slotId: number): boolean {
    return this.slots.some((item) => item.id === slotId);
  }
}



