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
  /** The runway and receipt reading: negative for a stale listing or a receipt, zero when neutral. */
  timing_component: number;
}

/**
 * Categories whose entry repeats a live token's TVL (a receipt, a bridge, a venue). The board's own
 * model prices them down; the opportunity score reads farm appeal, and a receipt's parent is usually
 * the thing that issues the token, so they are docked here too rather than scoring as a launch.
 */
const DERIVED_CATEGORIES = new Set(['CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaking', 'Restaked BTC', 'Staking Pool', 'Bridge', 'Canonical Bridge', 'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper']);

/** The flat seasonality an own product gets: the score is a farm read, not a forecast. */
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

/** The listing age that reads as a full track record; past it, the maturity part stops climbing. */
const HISTORY_SATURATION_DAYS = 365;

/**
 * The maturity part: how much of a track record the listing age shows, 4 to 22. A row's existence is
 * no achievement, so the part starts low; it reaches its ceiling at a year of history. It saturates
 * there, so a two-year protocol is not scored above a one-year one on age alone — the extra years are
 * the timing dock's business, not this part's, and the two were previously pulling against each other.
 */
function scoreMaturity(protocol: OpportunityInput): number {
  if (protocol.age_days !== undefined && protocol.age_days !== null && Number.isFinite(protocol.age_days)) {
    const days = clamp(protocol.age_days, 0, HISTORY_SATURATION_DAYS);
    return clamp(Math.round(4 + (days / HISTORY_SATURATION_DAYS) * 18), 4, 22);
  }
  if (protocol.maturity_multiplier !== undefined && Number.isFinite(protocol.maturity_multiplier)) {
    return clamp(Math.round(protocol.maturity_multiplier * 16), 3, 22);
  }
  return 11;
}

/** The category and scale part: a small band on top, 8 to 30, never a whole verdict on its own. */
function scoreCategoryAndScale(protocol: OpportunityInput): number {
  const catPts = categoryWeight(protocol.category);
  const tvl = Number.isFinite(protocol.tvl_usd) && protocol.tvl_usd > 0 ? protocol.tvl_usd : 0;
  const scalePts = tvl >= 1_000_000_000 ? 6 : tvl >= 250_000_000 ? 5 : tvl >= 50_000_000 ? 3 : tvl >= 10_000_000 ? 2 : 0;
  return clamp(catPts + scalePts, 8, 30);
}

/**
 * The timing dock, the same reading the board's model prices with: a listing years past its window
 * and a receipt of a live token both cut into farm appeal. Every part above is scale and seasonality,
 * so the dock is what makes the score read the moment rather than the size.
 */
function scoreTiming(protocol: OpportunityInput): number {
  let dock = 0;
  if (protocol.age_days !== undefined && protocol.age_days !== null && Number.isFinite(protocol.age_days)) {
    if (protocol.age_days >= 1095) dock -= 14;
    else if (protocol.age_days >= 730) dock -= 9;
  }
  if (protocol.category !== null && DERIVED_CATEGORIES.has(protocol.category)) dock -= 10;
  return dock;
}

/** Map a numeric 0..100 opportunity score into a concise qualitative tier label. */
export function opportunityLabel(score: number): OpportunityLabel {
  if (score >= 80) return 'Prime';
  if (score >= 65) return 'Strong';
  if (score >= 50) return 'Moderate';
  if (score >= 35) return 'Watch';
  return 'Speculative';
}

/** Score a pre-token protocol's opportunity from 0 to 100 using growth, maturity, category and timing. */
export function opportunityScore(protocol: OpportunityInput): number {
  const growth = scoreGrowth(protocol);
  const maturity = scoreMaturity(protocol);
  const category = scoreCategoryAndScale(protocol);
  return clamp(Math.round(growth + maturity + category + scoreTiming(protocol)), 0, 100);
}

/** Return the composite opportunity score, tier label, and component contributions. */
export function opportunityBreakdown(protocol: OpportunityInput): OpportunityBreakdown {
  const growth_component = scoreGrowth(protocol);
  const maturity_component = scoreMaturity(protocol);
  const category_component = scoreCategoryAndScale(protocol);
  const timing_component = scoreTiming(protocol);
  const score = clamp(Math.round(growth_component + maturity_component + category_component + timing_component), 0, 100);
  return {
    score,
    label: opportunityLabel(score),
    growth_component,
    maturity_component,
    category_component,
    timing_component,
  };
}
