import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDistributionForAssignments,
  calculateBalancedAssignmentsForSlots,
  diffSlotAssignments,
  type RotationAssignment,
  type RotationAssignmentCandidate
} from '../src/main/services/live/RotationManager';

function makeCandidates(items: Array<{ userId: string; channelSlug: string }>): RotationAssignmentCandidate[] {
  return items.map((item) => ({
    userId: item.userId,
    channelSlug: item.channelSlug
  }));
}

function automaticSlotIds(): number[] {
  return Array.from({ length: 14 }, (_, index) => index + 2);
}

test('fills all automatic slots when one candidate is eligible', () => {
  const slotIds = automaticSlotIds();
  const assignments = calculateBalancedAssignmentsForSlots(
    slotIds,
    makeCandidates([{ userId: 'u1', channelSlug: 'same' }]),
    0
  );

  assert.equal(assignments.length, slotIds.length);
  assert.ok(assignments.every((entry) => entry.userId === 'u1'));
  assert.ok(assignments.every((entry) => entry.channelSlug === 'same'));
});

test('keeps distribution balanced with difference <= 1', () => {
  const assignments = calculateBalancedAssignmentsForSlots(
    automaticSlotIds(),
    makeCandidates([
      { userId: 'u1', channelSlug: 'a' },
      { userId: 'u2', channelSlug: 'b' },
      { userId: 'u3', channelSlug: 'c' }
    ]),
    0
  );

  const distribution = buildDistributionForAssignments(assignments);
  const counts = Object.values(distribution);
  const minCount = Math.min(...counts);
  const maxCount = Math.max(...counts);

  assert.equal(maxCount - minCount <= 1, true);
});

test('cycle offset rotates starting assignment deterministically', () => {
  const slotIds = [2, 3, 4, 5];
  const candidates = makeCandidates([
    { userId: 'u1', channelSlug: 'a' },
    { userId: 'u2', channelSlug: 'b' },
    { userId: 'u3', channelSlug: 'c' },
    { userId: 'u4', channelSlug: 'd' }
  ]);

  const first = calculateBalancedAssignmentsForSlots(slotIds, candidates, 0);
  const shifted = calculateBalancedAssignmentsForSlots(slotIds, candidates, 1);

  assert.equal(first[0]?.userId, 'u1');
  assert.equal(shifted[0]?.userId, 'u2');
  assert.notDeepEqual(first, shifted);
});

test('returns empty assignments when no candidate is eligible', () => {
  const assignments = calculateBalancedAssignmentsForSlots(automaticSlotIds(), [], 0);

  assert.ok(assignments.every((entry) => entry.userId === null));
  assert.ok(assignments.every((entry) => entry.channelSlug === null));
});

test('allows same channel to appear in multiple slots', () => {
  const assignments = calculateBalancedAssignmentsForSlots(
    [2, 3, 4, 5],
    makeCandidates([
      { userId: 'u1', channelSlug: 'dup' },
      { userId: 'u2', channelSlug: 'dup' }
    ]),
    0
  );

  const distribution = buildDistributionForAssignments(assignments);
  assert.equal(distribution.dup, 4);
});

test('diffSlotAssignments changes only mismatched slots', () => {
  const current: RotationAssignment[] = [
    { slotId: 2, userId: 'u1', channelSlug: 'a' },
    { slotId: 3, userId: 'u2', channelSlug: 'b' },
    { slotId: 4, userId: 'u3', channelSlug: 'c' }
  ];

  const desired: RotationAssignment[] = [
    { slotId: 2, userId: 'u1', channelSlug: 'a' },
    { slotId: 3, userId: 'u4', channelSlug: 'd' },
    { slotId: 4, userId: 'u3', channelSlug: 'c' }
  ];

  const changes = diffSlotAssignments(current, desired);
  assert.deepEqual(changes, [{ slotId: 3, userId: 'u4', channelSlug: 'd' }]);
});

test('premium slot stays outside automatic ids set', () => {
  const slots = automaticSlotIds();
  assert.equal(slots.includes(1), false);
});
