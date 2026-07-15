const STATUS_TTL_MS = 45_000;
const HEARTBEAT_TIMEOUT_MS = 60_000;

function normalizeChannelSlug(value) {
  const withoutHost = value.trim().toLowerCase().replace(/^https?:\/\/(www\.)?kick\.com\//, '').replace(/^@/, '');
  const withoutQuery = withoutHost.split('?')[0] ?? '';
  const withoutHash = withoutQuery.split('#')[0] ?? '';
  return withoutHash.replace(/\/+$/, '');
}

function hasFreshStatus(user, nowTs) {
  if (!user.statusChecked) return false;
  if (!user.lastKickCheckAt) return false;
  return nowTs - user.lastKickCheckAt <= STATUS_TTL_MS;
}

function isEligibleUser(user, nowTs) {
  if (!user.appConnected) return false;
  if (!user.channelSlug) return false;
  if (!hasFreshStatus(user, nowTs)) return false;
  if (!user.isOnline) return false;
  if (!user.playbackAvailable) return false;
  if (user.blocked) return false;
  if (user.removed) return false;
  if (!user.lastHeartbeatAt) return false;
  if (nowTs - user.lastHeartbeatAt > HEARTBEAT_TIMEOUT_MS) return false;
  return true;
}

function orderEligibleUsers(users) {
  const copy = [...users];
  copy.sort((left, right) => {
    if (left.queueJoinedAt !== right.queueJoinedAt) return left.queueJoinedAt - right.queueJoinedAt;
    if (left.connectedAt !== right.connectedAt) return left.connectedAt - right.connectedAt;
    return left.userId.localeCompare(right.userId);
  });
  return copy;
}

function getAutomaticSlotIds(totalSlots, premiumSlotId = 1) {
  const slots = [];
  for (let id = 1; id <= totalSlots; id += 1) {
    if (id === premiumSlotId) continue;
    slots.push(id);
  }
  return slots;
}

function calculateBalancedAssignments(slotIds, eligibleUsers, cycleOffset = 0) {
  if (eligibleUsers.length === 0) {
    return slotIds.map((slotId) => ({ slotId, userId: null, channelSlug: null }));
  }

  return slotIds.map((slotId, index) => {
    const user = eligibleUsers[(index + cycleOffset) % eligibleUsers.length];
    return {
      slotId,
      userId: user.userId,
      channelSlug: user.channelSlug
    };
  });
}

function distribution(assignments) {
  const map = new Map();
  for (const item of assignments) {
    if (!item.channelSlug) continue;
    map.set(item.channelSlug, (map.get(item.channelSlug) ?? 0) + 1);
  }
  return map;
}

function maxCountDiff(assignments) {
  const values = [...distribution(assignments).values()];
  if (values.length <= 1) return 0;
  return Math.max(...values) - Math.min(...values);
}

function changedSlots(currentAssignments, desiredAssignments) {
  const bySlot = new Map(currentAssignments.map((item) => [item.slotId, item]));
  return desiredAssignments.filter((item) => {
    const current = bySlot.get(item.slotId);
    if (!current) return true;
    return current.userId !== item.userId || current.channelSlug !== item.channelSlug;
  });
}

function uniqueKickQueriesForCycle(users) {
  const unique = new Set();
  for (const user of users) {
    if (!user.channelSlug) continue;
    unique.add(normalizeChannelSlug(user.channelSlug));
  }
  return unique.size;
}

function makeUser(overrides = {}) {
  const nowTs = Date.now();
  return {
    userId: 'u',
    channelSlug: 'canal',
    appConnected: true,
    statusChecked: true,
    lastKickCheckAt: nowTs,
    isOnline: true,
    playbackAvailable: true,
    blocked: false,
    removed: false,
    lastHeartbeatAt: nowTs,
    queueJoinedAt: nowTs - 1_000,
    connectedAt: nowTs - 10_000,
    ...overrides
  };
}

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function runCase(name, fn) {
  try {
    fn();
    return { name, status: 'PASS', detail: '' };
  } catch (error) {
    return {
      name,
      status: 'FAIL',
      detail: error instanceof Error ? error.message : String(error)
    };
  }
}

const nowTs = Date.now();
const autoSlots = getAutomaticSlotIds(15, 1);

const cases = [
  runCase('01 normalize slug full URL', () => {
    assert(normalizeChannelSlug('https://kick.com/Teste?x=1#top') === 'teste', 'slug normalization failed');
  }),
  runCase('02 normalize slug with @', () => {
    assert(normalizeChannelSlug('@Canal/') === 'canal', 'handle @ and trailing slash failed');
  }),
  runCase('03 eligible user happy path', () => {
    assert(isEligibleUser(makeUser(), nowTs) === true, 'eligible user should pass');
  }),
  runCase('04 stale status excluded', () => {
    assert(isEligibleUser(makeUser({ lastKickCheckAt: nowTs - 70_000 }), nowTs) === false, 'stale status must exclude');
  }),
  runCase('05 stale heartbeat excluded', () => {
    assert(isEligibleUser(makeUser({ lastHeartbeatAt: nowTs - 120_000 }), nowTs) === false, 'stale heartbeat must exclude');
  }),
  runCase('06 deterministic eligibility ordering', () => {
    const ordered = orderEligibleUsers([
      makeUser({ userId: 'u2', queueJoinedAt: nowTs - 1_000, connectedAt: nowTs - 8_000 }),
      makeUser({ userId: 'u1', queueJoinedAt: nowTs - 2_000, connectedAt: nowTs - 7_000 }),
      makeUser({ userId: 'u3', queueJoinedAt: nowTs - 1_000, connectedAt: nowTs - 9_000 })
    ]);
    assert(ordered.map((item) => item.userId).join(',') === 'u1,u3,u2', 'priority order mismatch');
  }),
  runCase('07 no eligible users empties automatic slots', () => {
    const assignments = calculateBalancedAssignments(autoSlots, []);
    assert(assignments.every((item) => item.userId === null), 'all auto slots should be empty');
  }),
  runCase('08 single eligible repeats across slots', () => {
    const users = [makeUser({ userId: 'u1', channelSlug: 'one' })];
    const assignments = calculateBalancedAssignments(autoSlots, users);
    assert(assignments.every((item) => item.channelSlug === 'one'), 'single channel must fill all slots');
  }),
  runCase('09 two users balance across slots', () => {
    const users = [
      makeUser({ userId: 'u1', channelSlug: 'a' }),
      makeUser({ userId: 'u2', channelSlug: 'b' })
    ];
    const assignments = calculateBalancedAssignments(autoSlots, users);
    assert(maxCountDiff(assignments) <= 1, 'distribution diff must be <= 1');
  }),
  runCase('10 three users over fourteen slots stay balanced', () => {
    const users = [
      makeUser({ userId: 'u1', channelSlug: 'a' }),
      makeUser({ userId: 'u2', channelSlug: 'b' }),
      makeUser({ userId: 'u3', channelSlug: 'c' })
    ];
    const assignments = calculateBalancedAssignments(autoSlots, users);
    const counts = distribution(assignments);
    assert((counts.get('a') ?? 0) === 5, 'a should appear 5 times');
    assert((counts.get('b') ?? 0) === 5, 'b should appear 5 times');
    assert((counts.get('c') ?? 0) === 4, 'c should appear 4 times');
  }),
  runCase('11 more users than slots picks first window', () => {
    const users = Array.from({ length: 20 }, (_, index) =>
      makeUser({ userId: `u${index + 1}`, channelSlug: `c${index + 1}`, queueJoinedAt: nowTs - (index + 1) * 1_000 })
    );
    const eligible = orderEligibleUsers(users);
    const assignments = calculateBalancedAssignments(autoSlots, eligible);
    const assignedUserIds = new Set(assignments.map((item) => item.userId));
    assert(assignedUserIds.size === autoSlots.length, 'all automatic slots should have unique users when pool is larger');
  }),
  runCase('12 cycle offset rotates window fairly', () => {
    const users = [
      makeUser({ userId: 'u1', channelSlug: 'a' }),
      makeUser({ userId: 'u2', channelSlug: 'b' }),
      makeUser({ userId: 'u3', channelSlug: 'c' }),
      makeUser({ userId: 'u4', channelSlug: 'd' })
    ];
    const base = calculateBalancedAssignments(autoSlots.slice(0, 4), users, 0);
    const shifted = calculateBalancedAssignments(autoSlots.slice(0, 4), users, 1);
    assert(base[0].userId === 'u1' && shifted[0].userId === 'u2', 'cycle shift should rotate first assignment');
  }),
  runCase('13 same channel in multiple users is allowed', () => {
    const users = [
      makeUser({ userId: 'u1', channelSlug: 'dup' }),
      makeUser({ userId: 'u2', channelSlug: 'dup' })
    ];
    const assignments = calculateBalancedAssignments(autoSlots.slice(0, 4), users);
    const counts = distribution(assignments);
    assert((counts.get('dup') ?? 0) === 4, 'same channel should occupy multiple slots');
  }),
  runCase('14 premium slot stays outside automatic set', () => {
    assert(autoSlots.includes(1) === false, 'premium slot must not be automatically assigned');
  }),
  runCase('15 minimal diff no changes for same desired', () => {
    const current = [
      { slotId: 2, userId: 'u1', channelSlug: 'a' },
      { slotId: 3, userId: 'u2', channelSlug: 'b' }
    ];
    const desired = [
      { slotId: 2, userId: 'u1', channelSlug: 'a' },
      { slotId: 3, userId: 'u2', channelSlug: 'b' }
    ];
    assert(changedSlots(current, desired).length === 0, 'no slot should be changed');
  }),
  runCase('16 minimal diff changes only mismatched slots', () => {
    const current = [
      { slotId: 2, userId: 'u1', channelSlug: 'a' },
      { slotId: 3, userId: 'u2', channelSlug: 'b' },
      { slotId: 4, userId: 'u3', channelSlug: 'c' }
    ];
    const desired = [
      { slotId: 2, userId: 'u1', channelSlug: 'a' },
      { slotId: 3, userId: 'u4', channelSlug: 'd' },
      { slotId: 4, userId: 'u3', channelSlug: 'c' }
    ];
    assert(changedSlots(current, desired).length === 1, 'only one slot should change');
  }),
  runCase('17 kick checks deduplicate same channel', () => {
    const users = [
      makeUser({ userId: 'u1', channelSlug: 'same' }),
      makeUser({ userId: 'u2', channelSlug: 'https://kick.com/same' }),
      makeUser({ userId: 'u3', channelSlug: '@same/' })
    ];
    assert(uniqueKickQueriesForCycle(users) === 1, 'kick checks should run once per normalized channel');
  }),
  runCase('18 rebalance after one user leaves keeps diff <= 1', () => {
    const users = [
      makeUser({ userId: 'u1', channelSlug: 'a' }),
      makeUser({ userId: 'u2', channelSlug: 'b' }),
      makeUser({ userId: 'u3', channelSlug: 'c' })
    ];
    const before = calculateBalancedAssignments(autoSlots, users);
    const after = calculateBalancedAssignments(autoSlots, users.slice(0, 2));
    assert(maxCountDiff(before) <= 1, 'before diff must be <= 1');
    assert(maxCountDiff(after) <= 1, 'after diff must be <= 1');
  }),
  runCase('19 rebalance after newcomer joins keeps diff <= 1', () => {
    const users = [
      makeUser({ userId: 'u1', channelSlug: 'a' }),
      makeUser({ userId: 'u2', channelSlug: 'b' })
    ];
    const before = calculateBalancedAssignments(autoSlots, users);
    const after = calculateBalancedAssignments(autoSlots, [...users, makeUser({ userId: 'u3', channelSlug: 'c' })]);
    assert(maxCountDiff(before) <= 1, 'before diff must be <= 1');
    assert(maxCountDiff(after) <= 1, 'after diff must be <= 1');
  }),
  runCase('20 deterministic output for same input', () => {
    const users = orderEligibleUsers([
      makeUser({ userId: 'u3', channelSlug: 'c', queueJoinedAt: nowTs - 1_000 }),
      makeUser({ userId: 'u1', channelSlug: 'a', queueJoinedAt: nowTs - 3_000 }),
      makeUser({ userId: 'u2', channelSlug: 'b', queueJoinedAt: nowTs - 2_000 })
    ]);
    const first = calculateBalancedAssignments(autoSlots, users, 0);
    const second = calculateBalancedAssignments(autoSlots, users, 0);
    assert(JSON.stringify(first) === JSON.stringify(second), 'assignment should be deterministic');
  })
];

const passed = cases.filter((item) => item.status === 'PASS').length;
const failed = cases.length - passed;

console.log('Rotation Rules Validation Matrix');
console.log('='.repeat(80));
for (const item of cases) {
  const detail = item.detail ? ` - ${item.detail}` : '';
  console.log(`${item.status.padEnd(4)} | ${item.name}${detail}`);
}
console.log('='.repeat(80));
console.log(`Summary: ${passed}/${cases.length} passed, ${failed} failed`);

if (failed > 0) {
  process.exitCode = 1;
}
