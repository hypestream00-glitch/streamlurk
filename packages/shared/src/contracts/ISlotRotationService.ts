import type {
  SlotRotation,
  SlotRotationCreateInput,
  SlotRotationUpdateInput,
  SlotRotationStatus
} from '../types/slot-rotation.js';

export interface ISlotRotationService {
  listBySlot(slot: number): Promise<SlotRotation[]>;
  add(slot: number, input: SlotRotationCreateInput): Promise<SlotRotation[]>;
  remove(slot: number, rotationId: string): Promise<SlotRotation[]>;
  update(slot: number, rotationId: string, input: SlotRotationUpdateInput): Promise<SlotRotation[]>;
  move(slot: number, rotationId: string, toPosition: number): Promise<SlotRotation[]>;
  advance(slot: number): Promise<SlotRotationStatus>;
  enable(slot: number): Promise<SlotRotationStatus>;
  disable(slot: number): Promise<SlotRotationStatus>;
  setActive(slot: number, isActive: boolean): Promise<SlotRotationStatus>;
  getStatus(slot: number): Promise<SlotRotationStatus>;
}
