// Composite pre-token opportunity scoring combining growth, maturity, and category economics.
// Written in erasable TypeScript for direct execution under Node 22.

export type OpportunityLabel = 'Prime' | 'Strong' | 'Moderate' | 'Watch' | 'Speculative';

export interface OpportunityInput {
  category: string | null;
  tvl_usd: number;
  change_7d: number | null;
  age_days?: number | null;
  growth_multiplier?: number;
  maturity_multiplier?: number;
  chains?: string[];
}

export interface OpportunityBreakdown {
  score: number;
  label: OpportunityLabel;
  growth_component: number;
  maturity_component: number;
  category_component: number;
}

const CATEGORY_OPPORTUNITY_WEIGHTS: Record<string, number> = {
  perpetuals: 24,
  derivatives: 23,
  dexes: 22,
  'prediction market': 22,
  bridge: 21,
  'cross chain': 21,
  lending: 19,
  'liquid restaking': 19,
  restaking: 18,
  'onchain capital allocator': 18,
  cdp: 17,
  yield: 17,
  'basis trading': 16,
  'liquid staking': 15,
  rwa: 14,
};

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function categoryWeight(category: string | null): number {
  const key = (category ?? 'Uncategorized').trim().toLowerCase();
  if (CATEGORY_OPPORTUNITY_WEIGHTS[key] !== undefined) return CATEGORY_OPPORTUNITY_WEIGHTS[key]!;
  for (const [known, weight] of Object.entries(CATEGORY_OPPORTUNITY_WEIGHTS)) {
    if (key.includes(known) || known.includes(key)) return weight;
  }
  return 16;
}

function scoreGrowth(protocol: OpportunityInput): number {
  const raw = protocol.change_7d;
  if (raw === null || !Number.isFinite(raw)) {
    const mult = protocol.growth_multiplier ?? 1;
    return clamp(Math.round((mult - 0.7) * 40), 5, 35);
  }
  // Reward organic positive 7d growth while tapering speculative spikes (>= 61%).
  if (raw >= 61) {
    const penalty = Math.min(12, (raw - 61) * 0.18);
    return clamp(Math.round(31 - penalty), 15, 35);
  }
  if (raw >= 0) {
    return clamp(Math.round(18 + (raw / 61) * 17), 18, 35);
  }
  return clamp(Math.round(18 + (raw / 60) * 14), 4, 18);
}

function scoreMaturity(protocol: OpportunityInput): number {
  if (protocol.age_days !== undefined && protocol.age_days !== null && Number.isFinite(protocol.age_days)) {
    const days = clamp(protocol.age_days, 0, 1095);
    return clamp(Math.round(10 + (days / 1095) * 25), 10, 35);
  }
  if (protocol.maturity_multiplier !== undefined && Number.isFinite(protocol.maturity_multiplier)) {
    return clamp(Math.round(protocol.maturity_multiplier * 26), 8, 35);
  }
  return 18;
}

function scoreCategoryAndScale(protocol: OpportunityInput): number {
  const catPts = categoryWeight(protocol.category);
  const tvl = Number.isFinite(protocol.tvl_usd) && protocol.tvl_usd > 0 ? protocol.tvl_usd : 0;
  const scalePts = tvl >= 1_000_000_000 ? 6 : tvl >= 250_000_000 ? 5 : tvl >= 50_000_000 ? 3 : tvl >= 10_000_000 ? 2 : 0;
  return clamp(catPts + scalePts, 8, 30);
}

/** Map a numeric 0..100 opportunity score into a concise qualitative tier label. */
export function opportunityLabel(score: number): OpportunityLabel {
  if (score >= 80) return 'Prime';
  if (score >= 65) return 'Strong';
  if (score >= 50) return 'Moderate';
  if (score >= 35) return 'Watch';
  return 'Speculative';
}

/** Score a pre-token protocol's opportunity from 0 to 100 using growth, maturity, and category. */
export function opportunityScore(protocol: OpportunityInput): number {
  const growth = scoreGrowth(protocol);
  const maturity = scoreMaturity(protocol);
  const category = scoreCategoryAndScale(protocol);
  return clamp(Math.round(growth + maturity + category), 0, 100);
}

/** Return the composite opportunity score, tier label, and component contributions. */
export function opportunityBreakdown(protocol: OpportunityInput): OpportunityBreakdown {
  const growth_component = scoreGrowth(protocol);
  const maturity_component = scoreMaturity(protocol);
  const category_component = scoreCategoryAndScale(protocol);
  const score = clamp(Math.round(growth_component + maturity_component + category_component), 0, 100);
  return {
    score,
    label: opportunityLabel(score),
    growth_component,
    maturity_component,
    category_component,
  };
}
