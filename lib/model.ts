// The token radar's model: one snapshot of the protocol universe in, one ranked board out.
//
// The board covers every slug in the snapshot's watchlist (the floor, never a ceiling) and may add
// pre-token protocols below the watchlist floor: the early rows the radar exists to find. A protocol is
// pre-token when its index entry records no token (no market cap, no CoinGecko id, no symbol); the
// snapshot's live-token protocols are kept apart and shown as the market's own values, never mixed into
// the ranked board.
//
//   base       = tvl_usd x BASE_MULTIPLE
//   growth     = clamp(change_7d, -60, 120) per cent
//   growthMult = 1 + (growth / 100) x GROWTH_WEIGHT
//   maturity   = 0.6 + min(age_days, 1095) / 1095 x 0.4   (age_days unknown: 365)
//   category   = the category's measured multiple, shrunk by its sample (categoryEvidence)
//   spike      = 1 until a weekly gain reaches SPIKE_PCT, then down to 0.5
//   drain      = 1 until a weekly loss passes DRAIN_PCT, then down to DRAIN_FLOOR
//   runway     = on age: 1.15 fresh, 1.0 mid-life, 0.8 past RUNWAY_STALE_DAYS (unknown: 0.9)
//   derived    = DERIVED_DAMP for a receipt of a live token, else 1 (derivedFactor)
//   implied    = max(1, round(base x growthMult x maturity x category x spike x drain x runway x derived))
//
// The constants are the house model's, stated in the dashboard and changeable in the model sandbox. No
// protocol name is ever special-cased: the same function scores every row.
//
// Why the timing terms: TVL alone ranks size, and a radar's job is to find launches. The model has to
// say something about timing without inventing data. Age is the only dated figure the snapshot carries,
// so the terms read age and the week's flow together: a young protocol is in its launch window, a
// protocol three years with no token has watched several windows pass, a draining week means the size
// is leaking, and a receipt (a staking token, a bridge) repeats a TVL its parent already earns on.

import { categoryRationale, farmChecklist, riskFlags, tvl7dRatio } from './analysis.ts';
import type { RiskFlag } from './analysis.ts';
import { buildAlerts } from './alerts.ts';
import type { Alert } from './alerts.ts';
import { opportunityBreakdown } from './opportunity.ts';
import type { OpportunityLabel } from './opportunity.ts';
export { categoryRationale, farmChecklist, riskFlags };
export { opportunityBreakdown, opportunityLabel, opportunityScore } from './opportunity.ts';

/** The snapshot's protocol entry: exactly the ten fields the sealed input carries. */
export interface SnapshotProtocol {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
}

/** The whole snapshot document. */
export interface Snapshot {
  as_of: string;
  source: string;
  floor_usd: number;
  protocols: SnapshotProtocol[];
  watchlist: string[];
}

/** The model's constants, as the dashboard states them and the sandbox may change them. */
export interface ModelConstants {
  base_multiple: number;
  growth_weight: number;
  growth_floor: number;
  growth_cap: number;
  maturity_floor: number;
  maturity_range: number;
  maturity_days: number;
  unknown_age_days: number;
}

export const MODEL: ModelConstants = {
  base_multiple: 0.25,
  growth_weight: 0.5,
  growth_floor: -60,
  growth_cap: 120,
  maturity_floor: 0.6,
  maturity_range: 0.4,
  maturity_days: 1095,
  unknown_age_days: 365,
};

/** The model's version label: the dashboard names it and the rules quote it. */
export const MODEL_VERSION = 'radar-3';

/** How many pre-token protocols the early radar carries, by the sampler's tier order. */
export const EARLY_ROWS = 170;

/** How many live-token protocols the Live token view carries, by market cap. */
export const LIVE_ROWS = 24;

/** A farm step: the action, what it costs, and how long it takes. */
export interface FarmStep {
  text: string;
  cost: string;
  time: string;
}

/** One row of board.json: the ranked board's row. */
export interface BoardRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  gecko_id: string | null;
  symbol: string | null;
  token_status: 'pre-token';
  age_days: number | null;
  implied_value_usd: number;
  model: {
    base_multiple: number;
    growth_pct: number;
    growth_multiplier: number;
    maturity_multiplier: number;
    age_days: number | null;
  };
  farm_steps: string[];
  risk_flags: RiskFlag[];
  opportunity_score: number;
  opportunity_label: OpportunityLabel;
}

/** The dashboard's compact view of one row, with farm plans generated in the page. */
export interface RadarRow {
  rank: number;
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  mcap_usd: number | null;
  listed_at: string | null;
  age_days: number | null;
  implied_value_usd: number;
  growth_multiplier: number;
  maturity_multiplier: number;
  risk_flags: RiskFlag[];
  opportunity_score: number;
  opportunity_label: OpportunityLabel;
  /** Timing alerts from lib/alerts.ts, computed once at build time so the page only renders them. */
  alerts: Alert[];
}

/** A live-token protocol: it already trades, so the board shows the market's own value, not a model's. */
export interface LiveRow {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  mcap_usd: number | null;
  change_7d: number | null;
}

/** Everything the dashboard needs: the board, the live set, the model, and each category's measured economics. */
export interface RadarData {
  as_of: string;
  source: string;
  floor_usd: number;
  model: ModelConstants;
  model_version: string;
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
  rows: RadarRow[];
  live: LiveRow[];
  categories: Record<string, { base_multiple: number; multiplier: number; tokened: number; pretoken: number }>;
}

/** Why the snapshot is not one this model can score. */
export class SnapshotError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SnapshotError';
  }
}

const DAY_MS = 86_400_000;

/** A finite number, else `fallback`. */
function finite(value: unknown, fallback: number): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** A whole day count from `from` to `to`, clamped at zero; null when either date is absent or bad. */
export function ageDays(asOf: string, listedAt: string | null): number | null {
  if (listedAt === null) return null;
  const a = Date.parse(`${asOf}T00:00:00Z`);
  const b = Date.parse(`${listedAt}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return null;
  return Math.max(0, Math.floor((a - b) / DAY_MS));
}

/** The three multipliers and the implied value one protocol gets under `model`. */
export function impliedValue(protocol: SnapshotProtocol, asOf: string, model: ModelConstants): { implied: number; growthPct: number; growthMult: number; maturityMult: number; age: number | null } {
  const age = ageDays(asOf, protocol.listed_at);
  const rawGrowth = finite(protocol.change_7d, 0);
  const growthPct = Math.min(model.growth_cap, Math.max(model.growth_floor, rawGrowth));
  const growthMult = 1 + (growthPct / 100) * model.growth_weight;
  const ageForModel = age ?? model.unknown_age_days;
  const maturityMult = model.maturity_floor + (Math.min(Math.max(ageForModel, 0), model.maturity_days) / model.maturity_days) * model.maturity_range;
  const base = protocol.tvl_usd * model.base_multiple;
  const implied = Math.max(1, Math.round(base * growthMult * maturityMult));
  return { implied, growthPct, growthMult, maturityMult, age };
}

/** DefiLlama's version-marker rule: a name ending in a release is a pool of another protocol. */
const VERSIONED = /\s(V\d+(\.\d+)?|v\d+(\.\d+)?|\d+\.\d+)$/;

/** Whether a protocol records no token at all. */
export function isPreToken(p: SnapshotProtocol): boolean {
  return p.mcap_usd === null && p.gecko_id === null && p.symbol === null;
}

/**
 * Categories whose entry is a product of a protocol whose token already trades: an exchange, a
 * staking receipt, a bridge, a wrapped asset. They are pre-token by the three-field rule, but their
 * launch is the parent's — their TVL repeats the parent's, and their implied value says little about
 * a launch the reader can act on. The watchlist keeps them (the floor is never argued with); the
 * early radar spends its slots on own products instead.
 */
export const DERIVED_CATEGORIES: ReadonlySet<string> = new Set([
  'CEX',
  'Liquid Staking',
  'Liquid Restaking',
  'Restaking',
  'Restaked BTC',
  'Staking Pool',
  'Bridge',
  'Canonical Bridge',
  'Anchor BTC',
  'Decentralized BTC',
  'Stablecoin Wrapper',
]);

/** Whether a protocol is a token launch of its own, not a receipt or a venue of a live token. */
export function isOwnProduct(p: SnapshotProtocol): boolean {
  return p.category === null || !DERIVED_CATEGORIES.has(p.category);
}

/** Whether a protocol is one the board may rank: pre-token, not an exchange, not a versioned pool. */
export function isRankable(p: SnapshotProtocol): boolean {
  return isPreToken(p) && p.category !== 'CEX' && !VERSIONED.test(p.name);
}

/** The snapshot's protocol by slug. */
function bySlug(protocols: SnapshotProtocol[]): Map<string, SnapshotProtocol> {
  return new Map(protocols.map((p) => [p.slug, p]));
}

/** The headline sentence's figures: how many watchlist slugs, how many rows, how many live protocols. */
export interface BoardSummary {
  watchlist_size: number;
  board_size: number;
  early_size: number;
  live_size: number;
}

/** The protocols the board ranks, strongest first, with ranks 1..n. */
export function buildBoard(snapshot: Snapshot, model: ModelConstants = MODEL): BoardRow[] {
  const index = bySlug(snapshot.protocols);
  const econ = categoryEconomics(snapshot, model);
  const chosen = new Map<string, SnapshotProtocol>();
  // The watchlist is the floor: every slug, even one the snapshot no longer carries (it cannot, but the
  // board's coverage is the gate's row and is never gambled on a missing record).
  for (const slug of snapshot.watchlist) {
    const p = index.get(slug);
    if (p !== undefined) chosen.set(slug, p);
  }
  // The early radar: pre-token protocols the watchlist does not name, in four tiers, capped. Tier 1 is
  // the own-product list below the floor, tier 2 an own product above it the house's rule left out (the
  // list is a floor in both directions: an above-floor own product the rule kept off is a subject like
  // any other), then the derived receipts, cheapest last. Within a tier the biggest TVL leads. Never a
  // replacement for a watchlist row: a chosen protocol stays chosen.
  const early = earlyCandidates(snapshot)
    .filter((p) => !chosen.has(p.slug))
    .sort((a, b) => Number(isOwnProduct(b)) - Number(isOwnProduct(a)) || (a.tvl_usd < snapshot.floor_usd ? 0 : 1) - (b.tvl_usd < snapshot.floor_usd ? 0 : 1) || b.tvl_usd - a.tvl_usd || (a.slug < b.slug ? -1 : a.slug > b.slug ? 1 : 0))
    .slice(0, EARLY_ROWS);
  for (const p of early) chosen.set(p.slug, p);

  const scored = [...chosen.values()].map((p) => {
    const { implied, growthPct, growthMult, maturityMult, age } = impliedValue(p, snapshot.as_of, model);
    const e = econ.get(p.category ?? 'Uncategorized')!;
    const catMult = categoryEvidence(e, model);
    const spike = spikeDamp(p.change_7d);
    const drain = drainDamp(p.change_7d);
    const runway = runwayDamp(age);
    const derived = derivedFactor(p);
    const implied2 = Math.max(1, Math.round(implied * catMult * spike * drain * runway * derived));
    const opportunity = opportunityBreakdown({
      category: p.category,
      tvl_usd: p.tvl_usd,
      change_7d: p.change_7d,
      age_days: age,
      growth_multiplier: growthMult,
      maturity_multiplier: maturityMult,
      chains: p.chains,
    });
    return { p, implied: implied2, growthPct, growthMult, maturityMult, age, catMult, catBase: e.base_multiple, spike, drain, runway, derived, opportunity };
  });
  scored.sort((a, b) => b.implied - a.implied || (a.p.slug < b.p.slug ? -1 : a.p.slug > b.p.slug ? 1 : 0));
  return scored.map((s, i) => ({
    rank: i + 1,
    slug: s.p.slug,
    name: s.p.name,
    category: s.p.category,
    chains: s.p.chains,
    tvl_usd: s.p.tvl_usd,
    change_7d: s.p.change_7d,
    mcap_usd: s.p.mcap_usd,
    listed_at: s.p.listed_at,
    gecko_id: s.p.gecko_id,
    symbol: s.p.symbol,
    token_status: 'pre-token',
    age_days: s.age,
    implied_value_usd: s.implied,
    model: {
      base_multiple: round4(s.p.tvl_usd > 0 ? s.implied / s.p.tvl_usd : s.catBase),
      growth_pct: s.growthPct,
      growth_multiplier: s.growthMult,
      maturity_multiplier: round4(s.maturityMult * s.catMult * s.spike * s.drain * s.runway * s.derived),
      age_days: s.age,
    },
    farm_steps: farmSteps(s.p, s.age).map(stepText),
    risk_flags: [],
    opportunity_score: s.opportunity.score,
    opportunity_label: s.opportunity.label,
  }));
}

/** Every pre-token protocol the early radar may draw from: rankable, and not a watchlist slug. */
export function earlyCandidates(snapshot: Snapshot): SnapshotProtocol[] {
  const watch = new Set(snapshot.watchlist);
  return snapshot.protocols.filter((p) => !watch.has(p.slug) && isRankable(p));
}

const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** A category's launch economics, derived from the snapshot itself, never hand-written. */
export interface CategoryEcon {
  base_multiple: number;
  tokened: number;
  pretoken: number;
}

/** The median of a finite-number list; null when the list is empty. */
function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const s = [...values].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 1 ? s[mid]! : (s[mid - 1]! + s[mid]!) / 2;
}

/**
 * Per-category base multiple, measured from the snapshot's own record: among this category's
 * protocols whose token already trades, the median market-cap-to-TVL ratio is what the market
 * pays for a dollar of TVL here. Categories with no tokened protocol fall back to the model's
 * global multiple. The same function scores every category, so no name is special-cased.
 */
export function categoryEconomics(snapshot: Snapshot, model: ModelConstants = MODEL): Map<string, CategoryEcon> {
  const econ = new Map<string, CategoryEcon>();
  const groups = new Map<string, { ratios: number[]; tokened: number; pretoken: number }>();
  for (const p of snapshot.protocols) {
    const key = p.category ?? 'Uncategorized';
    let g = groups.get(key);
    if (g === undefined) {
      g = { ratios: [], tokened: 0, pretoken: 0 };
      groups.set(key, g);
    }
    if (isPreToken(p)) {
      g.pretoken += 1;
    } else if (p.tvl_usd > 0 && (p.mcap_usd ?? 0) > 0) {
      g.tokened += 1;
      g.ratios.push((p.mcap_usd ?? 0) / p.tvl_usd);
    }
  }
  for (const [key, g] of groups) {
    const m = median(g.ratios);
    // A measured ratio, pulled toward the global multiple so one odd category cannot dominate.
    const measured = m !== null && Number.isFinite(m) && m > 0 ? m : model.base_multiple;
    const blended = 0.7 * measured + 0.3 * model.base_multiple;
    econ.set(key, { base_multiple: Math.min(Math.max(blended, 0.05), 4), tokened: g.tokened, pretoken: g.pretoken });
  }
  return econ;
}

/** How a category's measured economics reach the implied value, with its figures on the row. */
export function categoryMultiplier(econ: CategoryEcon, model: ModelConstants): number {
  const rel = econ.base_multiple / model.base_multiple;
  return round4(Math.min(Math.max(rel, 0.5), 2.5));
}

/** The count of measured ratios a category needs before its median is trusted in full. */
export const CATEGORY_FULL_SAMPLE = 4;

/**
 * The evidence-weighted category multiplier: the same ratio as categoryMultiplier, raised to the
 * share of a full sample the category actually has. Most of the snapshot's 144 token-trading rows
 * sit in a handful of categories; a category's median often rests on one or two small protocols, and
 * one of those can lift every pre-token row in the category at once. A ratio backed by one protocol
 * is taken as a suggestion and moves the row a fraction of the way; over CATEGORY_FULL_SAMPLE or more
 * it applies in full, leaving a well-sampled category exactly where it was.
 */
export function categoryEvidence(econ: CategoryEcon, model: ModelConstants): number {
  const rel = econ.base_multiple / model.base_multiple;
  if (!Number.isFinite(rel) || rel <= 0) return 1;
  const trust = Math.min(1, econ.tokened / CATEGORY_FULL_SAMPLE);
  return round4(Math.min(Math.max(rel ** trust, 0.5), 2.5));
}

/** A seven-day gain at or past this per cent reads as a speculative spike, not durable TVL. */
export const SPIKE_PCT = 61;

/** The spike damp: a three-figure gain is cut in half again, so a wash-TVL week cannot buy rank 1. */
export function spikeDamp(rawGrowth: number | null): number {
  if (rawGrowth === null || !Number.isFinite(rawGrowth) || rawGrowth < SPIKE_PCT) return 1;
  const over = rawGrowth - SPIKE_PCT;
  return round4(Math.max(0.5, 1 - over / 200));
}

/** A seven-day fall at or past this many per cent reads as capital leaving, not a quiet week. */
export const DRAIN_PCT = 5;

/** The drain damp at the deepest: a row that lost this much in a week keeps only this much of its value. */
export const DRAIN_FLOOR = 0.5;

/** How many points of fall a row takes to reach DRAIN_FLOOR from the DRAIN_PCT line. */
export const DRAIN_SLOPE = 25;

/**
 * The drain damp: a weekly loss past DRAIN_PCT shaves the implied value, down to DRAIN_FLOOR by
 * DRAIN_SLOPE points of fall. The model only ever priced the upside of a week — a spike was damped
 * but a drain was not — so a protocol whose TVL was walking out the door still ranked on its last
 * recorded size. A quiet week is untouched, and the two damp terms never both fire on one row.
 */
export function drainDamp(rawGrowth: number | null): number {
  if (rawGrowth === null || !Number.isFinite(rawGrowth) || rawGrowth > -DRAIN_PCT) return 1;
  const under = -rawGrowth - DRAIN_PCT;
  return round4(Math.max(DRAIN_FLOOR, 1 - under / DRAIN_SLOPE));
}

/** A protocol this many days past its listing sits in the window a launch is likeliest. */
export const RUNWAY_OPEN_DAYS = 90;

/** A protocol this many days past its listing has watched several launch windows pass unused. */
export const RUNWAY_STALE_DAYS = 730;

/**
 * The runway damp, on the row's listing age alone: a launch is likeliest in the first months of a
 * protocol's life and less likely each year a token does not come. A fresh listing is lifted, a
 * two-year-old protocol is written down, and a three-year-old one is written down further, which is
 * what keeps a fine-but-idle protocol from outranking a live launch candidate on TVL alone. An
 * unrecorded age sits just under the flat line: nobody has told the radar where the runway starts.
 */
export function runwayDamp(ageDays: number | null): number {
  if (ageDays === null || !Number.isFinite(ageDays)) return 0.9;
  if (ageDays < RUNWAY_OPEN_DAYS) return 1.15;
  if (ageDays < 180) return 1.1;
  if (ageDays < 365) return 1.0;
  if (ageDays < RUNWAY_STALE_DAYS) return 0.9;
  return 0.8;
}

/**
 * The derived damp: a receipt (a staking token, a wrapped asset, a bridge) repeats a TVL its parent
 * already earns on, so it is priced below an own-product protocol of the same size pair by pair. The
 * board is about launches a reader can act on; a second receipt of a live token is a thinner claim
 * than a protocol launching one of its own.
 */
export const DERIVED_DAMP = 0.35;

/** The derived factor a row gets: DERIVED_DAMP for a receipt or venue of a live token, else 1. */
export function derivedFactor(protocol: SnapshotProtocol): number {
  return isOwnProduct(protocol) ? 1 : DERIVED_DAMP;
}

/** A step as one string: its action, then its cost and time, within the gate's 20..600 characters. */
export function stepText(step: FarmStep): string {
  let s = `${step.text} Cost: ${step.cost}. Time: ${step.time}.`;
  if (s.length > 600) s = `${s.slice(0, 596)}...`;
  if (s.length < 20) s = `${s} Hold the position and check the protocol's own page.`;
  return s;
}

/** The first chain a protocol names, or a neutral phrase. */
function chainOf(p: SnapshotProtocol): string {
  return p.chains.length > 0 ? p.chains[0]! : 'its main chain';
}

/** What one transaction costs on a chain, judged from the protocol's primary chain. */
function gasFor(p: SnapshotProtocol): { first: string; weekly: string; note: string } {
  const primary = (p.chains[0] ?? '').toLowerCase();
  const others = p.chains.slice(1).map((c) => c.toLowerCase());
  const chains = [primary, ...others].filter(Boolean);
  if (primary === 'solana' || (primary === '' && chains.includes('solana'))) return { first: 'under $0.05 of SOL for fees', weekly: 'under $0.10 of SOL a week', note: 'Solana fees are cents, so position size matters far more than gas' };
  if (L2_CHAINS.includes(primary) || (primary === '' && chains.some((c) => L2_CHAINS.includes(c)))) return { first: '$0.50 to $3 of gas on its L2', weekly: 'about $1 of gas a week', note: 'an L2, so gas is small and the capital can stay put' };
  if (primary === 'ethereum' || (primary === '' && chains.includes('ethereum'))) return { first: '$5 to $25 of Ethereum gas for the first deposit', weekly: '$3 to $10 of gas a week', note: 'Ethereum mainnet gas is real money, so batch your actions and avoid dust-sized moves' };
  return { first: '$1 to $5 of gas on its chain', weekly: 'about $2 of gas a week', note: 'check the chain own gas token before you bridge funds in' };
}

const L2_CHAINS = ['arbitrum', 'base', 'optimism', 'polygon', 'zksync', 'linea', 'scroll', 'blast', 'mode', 'mantle'];

/** How much capital one farm position needs, from the protocol's own TVL. */
function capitalFor(p: SnapshotProtocol): number {
  if (p.tvl_usd >= 5_000_000_000) return 250;
  if (p.tvl_usd >= 1_000_000_000) return 150;
  if (p.tvl_usd >= 100_000_000) return 100;
  return 50;
}

/** How long to hold, from the protocol's age: younger protocols get a longer qualifying window. */
function holdDaysFor(age: number | null): number {
  if (age === null) return 30;
  if (age < 180) return 60;
  if (age < 365) return 45;
  return 30;
}

/** The category's one action, in the words a farmer can follow. */
function actionFor(p: SnapshotProtocol, capital: number, chain: string): string {
  const c = (p.category ?? '').toLowerCase();
  const name = p.name;
  if (c.includes('lend') || c.includes('cdp') || c.includes('collateral')) return `Supply $${capital} of USDC to ${name} on ${chain} and keep the position open.`;
  if (c.includes('dex') || c.includes('yield') || c.includes('leveraged farm')) return `Provide $${capital} of liquidity to ${name}'s main pool on ${chain} and keep the position open.`;
  if (c.includes('bridge')) return `Bridge $${capital} of USDC to ${chain} through ${name} and use the bridged funds in its app.`;
  if (c.includes('staking') || c.includes('restak')) return `Stake $${capital} of the chain's staking asset through ${name} and keep the receipt.`;
  if (c.includes('perpetual') || c.includes('derivative')) return `Deposit $${capital} of USDC as margin on ${name} and open one small hedge.`;
  if (c.includes('prediction')) return `Fund $${capital} and place one market position on ${name}.`;
  if (c.includes('curator') || c.includes('allocator')) return `Deposit $${capital} into a ${name} vault on ${chain} and keep the shares.`;
  if (c.includes('stable')) return `Mint or deposit $${capital} of the stable asset through ${name} on ${chain}.`;
  if (c.includes('rwa')) return `Mint $${capital} of the protocol's yield asset on ${chain} and hold it.`;
  if (c.includes('insurance')) return `Buy $${capital} of cover from ${name} on ${chain} and keep the policy.`;
  return `Deposit $${capital} of USDC into ${name} on ${chain} and keep the position open.`;
}

/**
 * A protocol's farm plan: six steps, each an action with a cost and a time. The plan is derived from
 * the protocol's own record (category, chains, TVL, age), never from a hand-written list of names.
 */
export function farmSteps(p: SnapshotProtocol, age: number | null): FarmStep[] {
  const chain = chainOf(p);
  const capital = capitalFor(p);
  const hold = holdDaysFor(age);
  const action = actionFor(p, capital, chain);
  const gas = gasFor(p);
  const growth = p.change_7d;
  const growthNote = growth === null
    ? 'The snapshot reports no seven-day change, so treat its trend as unknown and check the protocol own TVL page before sizing up.'
    : growth >= SPIKE_PCT
      ? `Its TVL rose ${growth.toFixed(1)}% in seven days, fast enough to be incentive-driven; do not chase it with more than the planned $${capital}.`
      : growth < 0
        ? `Its TVL fell ${Math.abs(growth).toFixed(1)}% in the last seven days, so confirm withdrawals are still open before you deposit.`
        : `Its TVL moved ${growth.toFixed(1)}% in seven days; recheck this figure weekly and stop adding capital if it keeps falling.`;
  return [
    {
      text: `Use a fresh wallet that holds only the funds you plan to farm; keep its seed phrase offline and never sign a claim transaction from a link in a DM. ${gas.note}.`,
      cost: gas.first,
      time: '5 minutes to set up',
    },
    {
      text: `Open the protocol own site, confirm the contract address on ${chain} from its docs, and fund the wallet with $${capital} plus the chain gas token. Do not use an aggregator link.`,
      cost: `$${capital} of capital and ${gas.first}`,
      time: '15 minutes',
    },
    {
      text: action,
      cost: `the $${capital} stays deposited; ${gas.first} for the approval plus deposit`,
      time: '20 minutes including one confirmation',
    },
    {
      text: `Make one qualifying action each week, such as a deposit top-up, a borrow, a swap or a governance vote, so more than one weekly snapshot sees the wallet. ${growthNote}`,
      cost: gas.weekly,
      time: '10 minutes a week',
    },
    {
      text: `Hold the position for at least ${hold} days, then check the protocol own points or rewards page for a qualifying wallet. Record the wallet address, the deposit date and every transaction hash in a farm log.`,
      cost: `the $${capital} stays in the position; no fee to check a points page`,
      time: `${hold} days of holding, 10 minutes to log`,
    },
    {
      text: `Before withdrawing, read the protocol own announcement channel for a snapshot date; if none is published, exit by swapping back to your original asset on ${chain} and leave no approvals open. Never pay to claim.`,
      cost: `${gas.weekly} for the exit, and never a claim fee`,
      time: '20 minutes to unwind',
    },
  ];
}

/** The live-token protocols, by market cap, for the dashboard's Live token view. */
export function liveRows(snapshot: Snapshot): LiveRow[] {
  return snapshot.protocols
    .filter((p) => !isPreToken(p) && p.category !== 'CEX')
    .sort((a, b) => (b.mcap_usd ?? 0) - (a.mcap_usd ?? 0) || b.tvl_usd - a.tvl_usd)
    .slice(0, LIVE_ROWS)
    .map((p) => ({
      slug: p.slug,
      name: p.name,
      category: p.category,
      chains: p.chains,
      tvl_usd: p.tvl_usd,
      mcap_usd: p.mcap_usd,
      change_7d: p.change_7d,
    }));
}

/** A board row's compact form for data.js, with the farm plan generated in the page. */
export function radarRow(row: BoardRow): RadarRow {
  return {
    rank: row.rank,
    slug: row.slug,
    name: row.name,
    category: row.category,
    chains: row.chains,
    tvl_usd: row.tvl_usd,
    change_7d: row.change_7d,
    mcap_usd: row.mcap_usd,
    listed_at: row.listed_at,
    age_days: row.age_days,
    implied_value_usd: row.implied_value_usd,
    growth_multiplier: row.model.growth_multiplier,
    maturity_multiplier: row.model.maturity_multiplier,
    risk_flags: row.risk_flags,
    opportunity_score: row.opportunity_score,
    opportunity_label: row.opportunity_label,
    alerts: buildAlerts({
      name: row.name,
      chains: row.chains,
      tvl_usd: row.tvl_usd,
      change_7d: row.change_7d,
      age_days: row.age_days,
      opportunity_score: row.opportunity_score,
    }),
  };
}

/** Everything the dashboard renders, from the snapshot. */
export function buildRadar(snapshot: Snapshot, model: ModelConstants = MODEL): { board: BoardRow[]; radar: RadarData } {
  const board = buildBoard(snapshot, model).map((row) => ({
    ...row,
    risk_flags: riskFlags({
      slug: row.slug,
      name: row.name,
      category: row.category,
      chains: row.chains,
      tvl_usd: row.tvl_usd,
      change_7d: row.change_7d,
      age_days: row.age_days,
      tvl_7d_ratio: tvl7dRatio(row.change_7d),
    }),
  }));
  const live = liveRows(snapshot);
  const early = board.filter((r) => !snapshot.watchlist.includes(r.slug)).length;
  const econ = categoryEconomics(snapshot, model);
  const categories: RadarData['categories'] = {};
  for (const [key, e] of econ) {
    categories[key] = { base_multiple: e.base_multiple, multiplier: categoryEvidence(e, model), tokened: e.tokened, pretoken: e.pretoken };
  }
  const radar: RadarData = {
    as_of: snapshot.as_of,
    source: snapshot.source,
    floor_usd: snapshot.floor_usd,
    model,
    model_version: MODEL_VERSION,
    watchlist_size: snapshot.watchlist.length,
    board_size: board.length,
    early_size: early,
    live_size: live.length,
    rows: board.map(radarRow),
    live,
    categories,
  };
  return { board, radar };
}

/** The snapshot out of a file's text, refused unless it is the shape the model scores. */
export function parseSnapshot(text: string): Snapshot {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new SnapshotError('snapshot.json is not JSON');
  }
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) throw new SnapshotError('snapshot.json is not a JSON object');
  const o = raw as Record<string, unknown>;
  if (typeof o.as_of !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(o.as_of)) throw new SnapshotError('snapshot.json has no as_of date');
  if (typeof o.source !== 'string') throw new SnapshotError('snapshot.json has no source');
  if (typeof o.floor_usd !== 'number' || !Number.isSafeInteger(o.floor_usd) || o.floor_usd <= 0) throw new SnapshotError('snapshot.json has no floor_usd');
  if (!Array.isArray(o.protocols)) throw new SnapshotError('snapshot.json has no protocols array');
  if (!Array.isArray(o.watchlist) || o.watchlist.some((s) => typeof s !== 'string')) throw new SnapshotError('snapshot.json has no watchlist of slugs');
  const protocols = o.protocols.map((v, i) => {
    if (typeof v !== 'object' || v === null || Array.isArray(v)) throw new SnapshotError(`snapshot.json's protocol ${i} is not an object`);
    const p = v as Record<string, unknown>;
    if (typeof p.slug !== 'string' || typeof p.name !== 'string' || typeof p.tvl_usd !== 'number' || !Number.isFinite(p.tvl_usd)) {
      throw new SnapshotError(`snapshot.json's protocol ${i} lacks a slug, a name or a TVL`);
    }
    return {
      slug: p.slug,
      name: p.name,
      category: typeof p.category === 'string' ? p.category : null,
      chains: Array.isArray(p.chains) ? p.chains.filter((c): c is string => typeof c === 'string') : [],
      tvl_usd: p.tvl_usd,
      change_7d: typeof p.change_7d === 'number' && Number.isFinite(p.change_7d) ? p.change_7d : null,
      mcap_usd: typeof p.mcap_usd === 'number' && Number.isFinite(p.mcap_usd) ? p.mcap_usd : null,
      listed_at: typeof p.listed_at === 'string' ? p.listed_at : null,
      gecko_id: typeof p.gecko_id === 'string' ? p.gecko_id : null,
      symbol: typeof p.symbol === 'string' ? p.symbol : null,
    };
  });
  return {
    as_of: o.as_of,
    source: o.source,
    floor_usd: o.floor_usd,
    protocols,
    watchlist: o.watchlist as string[],
  };
}

/** Why a board is not one the gate will take, or null: coverage, ranks, order, one shared implied value, and farm steps. */
export function boardIssue(board: BoardRow[], snapshot: Snapshot): string | null {
  const slugs = new Set(board.map((r) => r.slug));
  const missing = snapshot.watchlist.filter((s) => !slugs.has(s));
  if (missing.length > 0) return `the board misses ${missing.length} watchlist slug${missing.length === 1 ? '' : 's'}: ${missing.slice(0, 5).join(', ')}`;
  const ranks = board.map((r) => r.rank).sort((a, b) => a - b);
  for (let i = 0; i < ranks.length; i++) if (ranks[i] !== i + 1) return `rank ${i + 1} is ${ranks[i]}`;
  for (let i = 1; i < board.length; i++) if (board[i]!.implied_value_usd > board[i - 1]!.implied_value_usd) return `row ${i + 1} outranks row ${i} on implied value`;
  if (board.length >= 2 && board[0]!.implied_value_usd === board[board.length - 1]!.implied_value_usd) {
    return `all ${board.length} rows share the same implied value $${board[0]!.implied_value_usd}: a board that ranks nothing by value is not a ranking`;
  }
  for (const r of board) {
    const steps = r.farm_steps;
    if (steps.length < 3 || steps.length > 12) return `${r.slug} has ${steps.length} farm steps`;
    for (const s of steps) if (s.length < 20 || s.length > 600) return `${r.slug} has a farm step of ${s.length} characters`;
    if (!Number.isSafeInteger(r.implied_value_usd) || r.implied_value_usd <= 0) return `${r.slug} has implied value ${r.implied_value_usd}`;
  }
  return null;
}

/** A compact data.js: the dashboard's whole dataset as one script, no fetch and no network. */
export function dataScript(radar: RadarData): string {
  return `window.RADAR=${JSON.stringify(radar)};\n`;
}
