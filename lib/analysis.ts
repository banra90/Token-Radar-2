// Pure protocol risk, category economics rationale, and pre-farm verification logic.
// Uses erasable TypeScript so Node 22 executes it directly without a build step.

export type RiskSeverity = 'high' | 'warn';

export interface RiskFlag {
  level: RiskSeverity;
  code: string;
  label: string;
  detail: string;
}

export interface CategoryRationaleEntry {
  category: string;
  typical_band: string;
  explanation: string;
  key_drivers: string[];
}

export interface ChecklistStep {
  id: string;
  phase: 'pre-deposit' | 'execution' | 'monitoring';
  title: string;
  verification: string;
  critical: boolean;
}

export interface ProtocolAnalysisInput {
  slug: string;
  name: string;
  category: string | null;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days?: number | null;
  tvl_7d_ratio?: number | null;
}

const CATEGORY_RATIONALES: Record<string, CategoryRationaleEntry> = {
  dexes: {
    category: 'Dexes',
    typical_band: '0.25x - 0.85x mcap/TVL',
    explanation: 'Spot DEXs turn over capital rapidly, so fee revenue scales with volume-to-TVL velocity rather than idle balances; markets discount pairs reliant on temporary emissions.',
    key_drivers: ['Swap fee take rate', 'Volume-to-TVL capital efficiency', 'LP retention after incentives'],
  },
  lending: {
    category: 'Lending',
    typical_band: '0.15x - 0.50x mcap/TVL',
    explanation: 'Money markets carry deep sticky deposits, yet net interest margins are thin and protocol revenue is mostly passed to suppliers, compressing market-cap-to-TVL.',
    key_drivers: ['Borrow utilization rate', 'Reserve factor capture', 'Bad-debt and oracle tail risk'],
  },
  'liquid staking': {
    category: 'Liquid Staking',
    typical_band: '0.10x - 0.35x mcap/TVL',
    explanation: 'LST issuers aggregate huge passive staking TVL at single-digit fee cuts on staking yield, creating large TVL denominators and modest per-dollar token multiples.',
    key_drivers: ['Commission on staking yield', 'LST secondary liquidity', 'Validator decentralization'],
  },
  'liquid restaking': {
    category: 'Liquid Restaking',
    typical_band: '0.12x - 0.45x mcap/TVL',
    explanation: 'Restaking wrappers attract rapid points-motivated deposits ahead of live AVS fee streams; valuations stay conservative until slashing and fee sharing stabilize.',
    key_drivers: ['Active AVS yield share', 'Points-driven mercenary TVL', 'Withdrawal queue depth'],
  },
  restaking: {
    category: 'Restaking',
    typical_band: '0.15x - 0.45x mcap/TVL',
    explanation: 'Base restaking hubs hold substantial collateral TVL whose token capture depends on future security-budget demand rather than current swap or borrow fees.',
    key_drivers: ['Operator adoption', 'AVS reward velocity', 'Stacked slashing correlation'],
  },
  bridge: {
    category: 'Bridge',
    typical_band: '0.30x - 1.10x mcap/TVL',
    explanation: 'Bridges monetize cross-chain message flow instead of locked custody alone, giving active routers higher multiples relative to locked pool TVL.',
    key_drivers: ['Cross-chain volume velocity', 'Relayer fee margins', 'Historical exploit risk discount'],
  },
  'cross chain': {
    category: 'Cross Chain',
    typical_band: '0.30x - 1.00x mcap/TVL',
    explanation: 'Cross-chain messaging protocols price throughput and chain coverage; locked liquidity is secondary to message settlement demand.',
    key_drivers: ['Verified message count', 'Supported chain breadth', 'Security model decentralization'],
  },
  derivatives: {
    category: 'Derivatives',
    typical_band: '0.50x - 1.60x mcap/TVL',
    explanation: 'Perpetual and options venues generate high fee revenue per dollar of margin TVL, allowing mature orderbook or vault venues to trade above passive TVL multiples.',
    key_drivers: ['Notional volume per TVL', 'Funding and liquidation fees', 'Insurance fund solvency'],
  },
  perpetuals: {
    category: 'Perpetuals',
    typical_band: '0.55x - 1.75x mcap/TVL',
    explanation: 'Perp exchanges convert modest collateral pools into levered notional volume, supporting elevated mcap/TVL when trader retention persists without rebates.',
    key_drivers: ['Open interest depth', 'Maker/taker fee net capture', 'Fee-rebate dilution'],
  },
  yield: {
    category: 'Yield',
    typical_band: '0.15x - 0.55x mcap/TVL',
    explanation: 'Yield optimizers and vaults collect performance cuts on underlying strategies, so token multiples reflect fee share sustainability and strategy capacity.',
    key_drivers: ['Net APY spread over base yield', 'Performance fee take rate', 'Strategy smart-contract complexity'],
  },
  cdp: {
    category: 'CDP',
    typical_band: '0.15x - 0.45x mcap/TVL',
    explanation: 'Collateralized debt issuers require heavy over-collateralization, keeping TVL high relative to circulating stablecoin supply and protocol interest capture.',
    key_drivers: ['Stablecoin mint demand', 'Stability fee rate', 'Peg stability module liquidity'],
  },
  rwa: {
    category: 'RWA',
    typical_band: '0.10x - 0.40x mcap/TVL',
    explanation: 'Tokenized treasury and credit protocols carry large institutional TVL at low basis-point management spreads, yielding lower mcap/TVL multiples.',
    key_drivers: ['Management fee bps', 'Off-chain custodian trust', 'Redemption settlement window'],
  },
  'basis trading': {
    category: 'Basis Trading',
    typical_band: '0.20x - 0.65x mcap/TVL',
    explanation: 'Delta-neutral basis protocols depend on positive funding regimes and exchange custody access, so markets apply a regime-shift discount to peak TVL.',
    key_drivers: ['Perp funding rate regime', 'CEX custody counterparty risk', 'Reserve fund coverage'],
  },
  'onchain capital allocator': {
    category: 'Onchain Capital Allocator',
    typical_band: '0.15x - 0.50x mcap/TVL',
    explanation: 'Curators route large passive deposits into underlying lending markets for slim curation fees, keeping mcap/TVL tied to net fee retention.',
    key_drivers: ['Curation fee bps', 'Underlying market diversification', 'Risk-mandate track record'],
  },
  'prediction market': {
    category: 'Prediction Market',
    typical_band: '0.40x - 1.40x mcap/TVL',
    explanation: 'Prediction venues turn over short-dated event liquidity quickly, so valuation tracks active trader volume and resolution integrity more than static TVL.',
    key_drivers: ['Event volume turnover', 'Market maker spread depth', 'Oracle dispute finality'],
  },
};

function normalizeCategory(category: string | null): string {
  return (category ?? 'Uncategorized').trim().toLowerCase();
}

/** Convert 7-day percentage change into a TVL 7-day ratio (1.00 = flat). */
export function tvl7dRatio(change7d: number | null): number | null {
  if (change7d === null || !Number.isFinite(change7d)) return null;
  return Math.round((1 + change7d / 100) * 1e4) / 1e4;
}

/** Return the matching rationale record for a DeFi category, or a measured fallback. */
export function categoryProfile(category: string | null): CategoryRationaleEntry {
  const key = normalizeCategory(category);
  if (CATEGORY_RATIONALES[key]) return CATEGORY_RATIONALES[key]!;
  for (const [known, entry] of Object.entries(CATEGORY_RATIONALES)) {
    if (key.includes(known) || known.includes(key)) return entry;
  }
  const label = category && category.trim().length > 0 ? category.trim() : 'Uncategorized';
  return {
    category: label,
    typical_band: '0.20x - 0.60x mcap/TVL',
    explanation: `${label} protocols are priced on fee capture per dollar of sticky TVL and retention once token incentives normalize.`,
    key_drivers: ['Net protocol fee retention', 'TVL durability across market cycles', 'Smart-contract and governance risk'],
  };
}

/** Explain why a given DeFi category commands its observed mcap/TVL multiple. */
export function categoryRationale(category: string | null): string {
  const p = categoryProfile(category);
  return `${p.category} (${p.typical_band}): ${p.explanation} Key drivers: ${p.key_drivers.join(', ')}.`;
}

function classifyVelocityRisk(ratio: number | null, change7d: number | null): RiskFlag {
  if (ratio === null) {
    return { level: 'warn', code: 'FLOW_UNKNOWN', label: 'Unverified 7d TVL flow', detail: 'Seven-day TVL ratio is unavailable in the snapshot; confirm deposit trends on-chain before sizing.' };
  }
  const pct = change7d !== null && Number.isFinite(change7d) ? change7d : (ratio - 1) * 100;
  if (ratio >= 1.61) {
    return { level: 'high', code: 'SPIKE_VELOCITY', label: `Speculative 7d TVL surge (${ratio.toFixed(2)}x)`, detail: `TVL expanded ${pct.toFixed(1)}% in 7 days; rapid mercenary inflows often reverse after snapshot cutoffs.` };
  }
  if (ratio >= 1.25) {
    return { level: 'warn', code: 'FAST_INFLOW', label: `Elevated 7d TVL inflow (${ratio.toFixed(2)}x)`, detail: `TVL rose ${pct.toFixed(1)}% this week; monitor whether organic usage keeps pace with points campaigns.` };
  }
  if (ratio <= 0.78) {
    return { level: 'high', code: 'SEVERE_OUTFLOW', label: `Sharp 7d TVL contraction (${ratio.toFixed(2)}x)`, detail: `TVL dropped ${Math.abs(pct).toFixed(1)}% in 7 days; verify pool solvency and withdrawal queues first.` };
  }
  if (ratio < 0.93) {
    return { level: 'warn', code: 'MILD_OUTFLOW', label: `Net 7d TVL outflow (${ratio.toFixed(2)}x)`, detail: `TVL slipped ${Math.abs(pct).toFixed(1)}% over 7 days; check if incentives expired or capital rotated.` };
  }
  return { level: 'warn', code: 'STABLE_FLOW', label: `Steady 7d TVL ratio (${ratio.toFixed(2)}x)`, detail: `TVL moved ${pct >= 0 ? '+' : ''}${pct.toFixed(1)}% in 7 days; watch for sudden whale concentration shifts.` };
}

function classifyAgeRisk(ageDays: number | null): RiskFlag {
  if (ageDays === null || !Number.isFinite(ageDays)) {
    return { level: 'warn', code: 'AGE_UNKNOWN', label: 'Unlisted deployment age', detail: 'Listing date is missing from the index; verify contract deployment timestamps and audit history manually.' };
  }
  if (ageDays < 90) {
    return { level: 'high', code: 'EARLY_CONTRACTS', label: `Early-stage protocol (${ageDays}d old)`, detail: 'Operating under 90 days in production; smart-contract and oracle edge cases remain lightly battle-tested.' };
  }
  if (ageDays < 270) {
    return { level: 'warn', code: 'YOUNG_HISTORY', label: `Limited market history (${ageDays}d old)`, detail: 'Less than 9 months since listing; protocol has not yet weathered a full multi-quarter volatility cycle.' };
  }
  if (ageDays >= 730) {
    return { level: 'warn', code: 'TGE_TIMING_LAG', label: `Long pre-token runway (${Math.round(ageDays / 365)}y+ old)`, detail: 'Protocol has operated over two years without a token; opportunity cost is real if TGE remains unscheduled.' };
  }
  return { level: 'warn', code: 'MATURING_PROTOCOL', label: `Mid-cycle maturity (${ageDays}d old)`, detail: 'Track governance upgrades and proxy admin timelocks even on established pre-token deployments.' };
}

function classifyCategoryRisk(category: string | null): RiskFlag {
  const key = normalizeCategory(category);
  if (key.includes('bridge') || key.includes('cross chain')) {
    return { level: 'high', code: 'BRIDGE_SURFACE', label: 'Cross-chain messaging risk', detail: 'Bridges concentrate wrapped collateral and relayer verification risk; avoid leaving unmonitored funds idle.' };
  }
  if (key.includes('perpetual') || key.includes('derivative') || key.includes('basis')) {
    return { level: 'high', code: 'LEVERAGE_FUNDING', label: 'Leverage & funding-regime risk', detail: 'Derivatives and basis vaults depend on oracle latency, liquidation engines, and positive funding spreads.' };
  }
  if (key.includes('lend') || key.includes('cdp') || key.includes('allocator')) {
    return { level: 'warn', code: 'COLLATERAL_CONTAGION', label: 'Collateral & bad-debt risk', detail: 'Lending and curator vaults inherit correlated collateral depegs and utilization spikes during drawdowns.' };
  }
  if (key.includes('restak') || key.includes('staking')) {
    return { level: 'warn', code: 'EXIT_QUEUE', label: 'Unbonding & slashing delay', detail: 'Staking positions may face multi-day exit queues or secondary LST/LRT depegs during mass exits.' };
  }
  if (key.includes('rwa')) {
    return { level: 'warn', code: 'CUSTODY_REDEMPTION', label: 'Off-chain custody & KYC gate', detail: 'RWA yields rely on off-chain legal wrappers, banking rails, and T+1 or longer redemption windows.' };
  }
  return { level: 'warn', code: 'CATEGORY_COMPETITION', label: `${category ?? 'DeFi'} fee compression`, detail: 'Liquidity can migrate rapidly if rival venues launch higher points multipliers or lower fees.' };
}

/** Generate 3 to 5 concrete risk flags using tvl_7d_ratio, protocol age, category, and liquidity scale. */
export function riskFlags(protocol: ProtocolAnalysisInput): RiskFlag[] {
  const ratio = protocol.tvl_7d_ratio !== undefined ? protocol.tvl_7d_ratio : tvl7dRatio(protocol.change_7d);
  const flags: RiskFlag[] = [
    classifyVelocityRisk(ratio, protocol.change_7d),
    classifyAgeRisk(protocol.age_days ?? null),
    classifyCategoryRisk(protocol.category),
  ];
  if (protocol.tvl_usd < 10_000_000) {
    flags.push({ level: 'high', code: 'THIN_TVL', label: 'Shallow TVL depth (<$10M)', detail: `Current TVL of $${Math.round(protocol.tvl_usd / 1e6)}M leaves limited slippage cushion on exits.` });
  } else if (protocol.tvl_usd < 50_000_000) {
    flags.push({ level: 'warn', code: 'MODERATE_TVL', label: 'Mid-tier TVL cushion (<$50M)', detail: 'Position sizing should stay conservative relative to total pool depth to avoid exit impact.' });
  }
  if (protocol.chains.length <= 1) {
    const chain = protocol.chains[0] ?? 'single chain';
    flags.push({ level: 'warn', code: 'SINGLE_CHAIN', label: `Single-chain exposure (${chain})`, detail: `All tracked liquidity sits on ${chain}; sequencer downtime or bridge congestion affects the entire position.` });
  } else if (flags.length < 4 && protocol.chains.length >= 4) {
    flags.push({ level: 'warn', code: 'MULTI_CHAIN_FRAGMENTATION', label: `Multi-chain footprint (${protocol.chains.length} chains)`, detail: 'Verify which specific chain deployment qualifies for points before bridging collateral.' });
  }
  return flags.slice(0, 5);
}

/** Build an ordered pre-farming verification checklist tailored to the protocol's metrics and category. */
export function farmChecklist(protocol: ProtocolAnalysisInput): ChecklistStep[] {
  const primaryChain = protocol.chains[0] ?? 'the primary chain';
  const category = protocol.category ?? 'DeFi';
  const ratio = protocol.tvl_7d_ratio !== undefined ? protocol.tvl_7d_ratio : tvl7dRatio(protocol.change_7d);
  const ratioNote = ratio === null ? 'missing 7d delta' : `${ratio.toFixed(2)}x 7d TVL ratio`;
  return [
    { id: 'verify-domain', phase: 'pre-deposit', title: `Confirm official ${protocol.name} domain and contracts`, verification: `Cross-check the app URL and ${primaryChain} contract addresses against official docs and DefiLlama links.`, critical: true },
    { id: 'audit-timelock', phase: 'pre-deposit', title: 'Inspect audits and admin key timelocks', verification: 'Verify published audit scope covers the active pool/vault contracts and check multisig signer thresholds.', critical: true },
    { id: 'category-check', phase: 'pre-deposit', title: `Validate ${category} mechanics & exit liquidity`, verification: `${categoryRationale(protocol.category)} Confirm withdrawal path has no unexpected lockup.`, critical: false },
    { id: 'size-cap', phase: 'execution', title: 'Cap allocation against TVL velocity', verification: `With ${ratioNote} and $${Math.round(protocol.tvl_usd / 1e6)}M TVL, limit initial deposit to a size you can leave untouched for 30-60 days.`, critical: ratio !== null && (ratio >= 1.61 || ratio <= 0.78) },
    { id: 'isolated-wallet', phase: 'execution', title: 'Use a dedicated farm wallet with exact token approvals', verification: `Fund gas on ${primaryChain}, grant exact-amount ERC-20 approvals instead of unlimited allowances, and log tx hashes.`, critical: true },
    { id: 'weekly-audit', phase: 'monitoring', title: 'Review TVL retention and governance announcements weekly', verification: 'Re-check 7d TVL changes, snapshot announcements, and revoke idle approvals immediately after unwinding.', critical: false },
  ];
}
