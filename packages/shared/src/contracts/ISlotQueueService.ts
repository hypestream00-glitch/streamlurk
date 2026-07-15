import type {
  PremiumAdminAddUserInput,
  PremiumAdminAdjustRemainingInput,
  PremiumAdminEndSessionInput,
  PremiumAdminRefundInput,
  PremiumAdminRemoveInput,
  PremiumAdminReorderInput,
  PremiumAdminStartSessionInput,
  PremiumJoinInput,
  PremiumSlotSettings,
  PremiumSlotState,
  SlotQueueAdminMoveInput,
  SlotQueueAdminSetRemainingInput,
  SlotQueueSnapshot
} from '../types/slot-queue.js';

export interface ISlotQueueService {
  getSnapshot(userId?: string | null): Promise<SlotQueueSnapshot>;
  joinSlot(userId: string, slotId: number): Promise<SlotQueueSnapshot>;
  joinFastest(userId: string): Promise<SlotQueueSnapshot>;
  leaveSlot(userId: string, slotId: number): Promise<SlotQueueSnapshot>;
  adminMove(input: SlotQueueAdminMoveInput): Promise<SlotQueueSnapshot>;
  adminRemove(slotId: number, entryId: string): Promise<SlotQueueSnapshot>;
  adminClear(slotId: number): Promise<SlotQueueSnapshot>;
  adminSetRemaining(input: SlotQueueAdminSetRemainingInput): Promise<SlotQueueSnapshot>;
  adminOpenSlot(slotId: number): Promise<SlotQueueSnapshot>;
  adminCloseSlot(slotId: number): Promise<SlotQueueSnapshot>;
  adminForceReconcile(): Promise<SlotQueueSnapshot>;
  getPremiumState(userId?: string | null): Promise<PremiumSlotState>;
  joinPremium(userId: string, input: PremiumJoinInput): Promise<SlotQueueSnapshot>;
  leavePremium(userId: string): Promise<SlotQueueSnapshot>;
  endMyPremiumSession(userId: string): Promise<SlotQueueSnapshot>;
  adminGetPremiumSettings(): Promise<PremiumSlotSettings>;
  adminUpdatePremiumSettings(patch: Partial<PremiumSlotSettings>, actorUserId: string): Promise<PremiumSlotSettings>;
  adminPremiumReorder(input: PremiumAdminReorderInput, actorUserId: string): Promise<SlotQueueSnapshot>;
  adminPremiumRemove(input: PremiumAdminRemoveInput, actorUserId: string): Promise<SlotQueueSnapshot>;
  adminPremiumReleaseReservation(entryId: string, actorUserId: string): Promise<SlotQueueSnapshot>;
  adminPremiumAddUser(input: PremiumAdminAddUserInput, actorUserId: string): Promise<SlotQueueSnapshot>;
  adminPremiumStartSession(input: PremiumAdminStartSessionInput, actorUserId: string): Promise<SlotQueueSnapshot>;
  adminPremiumEndSession(input: PremiumAdminEndSessionInput, actorUserId: string): Promise<SlotQueueSnapshot>;
  adminPremiumRefund(input: PremiumAdminRefundInput, actorUserId: string): Promise<SlotQueueSnapshot>;
  adminPremiumAdjustRemaining(input: PremiumAdminAdjustRemainingInput, actorUserId: string): Promise<SlotQueueSnapshot>;
  onSnapshotChange(callback: (snapshot: SlotQueueSnapshot) => void): () => void;
  start(): void;
  stop(): void;
}