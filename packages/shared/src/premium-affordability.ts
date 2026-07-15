export interface PremiumPointsSummary {
  totalPoints: number;
  reservedPoints: number;
  availablePoints: number;
}

export interface PremiumAffordabilityInput {
  totalPoints: unknown;
  reservedPoints: unknown;
  premiumCost: unknown;
}

export interface PremiumAffordability {
  total: number;
  reserved: number;
  available: number;
  cost: number;
  missing: number;
  canAfford: boolean;
}

export function normalizePoints(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? Math.max(0, Math.floor(value)) : 0;
  }

  if (typeof value !== 'string') {
    return 0;
  }

  const text = value.trim();
  if (!text) {
    return 0;
  }

  if (/^\d{1,3}(\.\d{3})+$/.test(text)) {
    return Number(text.replace(/\./g, ''));
  }

  if (/^\d+$/.test(text)) {
    return Number(text);
  }

  const normalized = text.replace(/\./g, '').replace(',', '.');
  const parsed = Number(normalized);
  return Number.isFinite(parsed) ? Math.max(0, Math.floor(parsed)) : 0;
}

export function getUserPointsSummary(totalPoints: unknown, reservedPoints: unknown): PremiumPointsSummary {
  const total = normalizePoints(totalPoints);
  const reserved = normalizePoints(reservedPoints);
  const available = Math.max(0, total - reserved);

  return {
    totalPoints: total,
    reservedPoints: reserved,
    availablePoints: available
  };
}

export function calculatePremiumAffordability(input: PremiumAffordabilityInput): PremiumAffordability {
  const summary = getUserPointsSummary(input.totalPoints, input.reservedPoints);
  const cost = normalizePoints(input.premiumCost);
  const missing = Math.max(0, cost - summary.availablePoints);

  let canAfford = summary.availablePoints >= cost;
  if (missing === 0 && summary.availablePoints >= cost) {
    canAfford = true;
  }

  return {
    total: summary.totalPoints,
    reserved: summary.reservedPoints,
    available: summary.availablePoints,
    cost,
    missing,
    canAfford
  };
}
