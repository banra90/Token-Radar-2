// Opportunity-score unit checks: the score's bands, its timing dock, and its bounds. Run with
// `node test/opportunity.mjs`.

import { opportunityBreakdown, opportunityLabel, opportunityScore } from '../lib/opportunity.ts';

let bad = 0;
const t = (name, cond, extra) => { if (cond) return console.log(`ok   ${name}`); bad++; console.log(`FAIL ${name}${extra ? `: ${extra}` : ''}`); };

const base = { category: 'Lending', tvl_usd: 50_000_000, change_7d: 5, age_days: 400, chains: ['base'] };

t('label bands', opportunityLabel(80) === 'Prime' && opportunityLabel(65) === 'Strong' && opportunityLabel(50) === 'Moderate' && opportunityLabel(35) === 'Watch' && opportunityLabel(34) === 'Speculative');
t('score is within 0..100', opportunityScore(base) >= 0 && opportunityScore(base) <= 100);
t('a huge spike scores under a moderate gain', opportunityScore({ ...base, change_7d: 400 }) < opportunityScore({ ...base, change_7d: 40 }));
t('the maturity part saturates at a year', opportunityBreakdown({ ...base, age_days: 800 }).maturity_component === opportunityBreakdown({ ...base, age_days: 365 }).maturity_component);
t('two-year listing is docked against a one-year listing', opportunityScore({ ...base, age_days: 800 }) < opportunityScore({ ...base, age_days: 365 }));
t('three-year listing is docked further', opportunityScore({ ...base, age_days: 1200 }) < opportunityScore({ ...base, age_days: 800 }));
t('an unrecorded age carries no timing dock', opportunityBreakdown({ ...base, age_days: null }).timing_component === 0);
t('a year-old listing carries no timing dock', opportunityBreakdown({ ...base, age_days: 365 }).timing_component === 0);

// A receipt of a live token is docked against an own product of the same figures.
const live = { ...base, tvl_usd: 5_000_000_000, change_7d: 2 };
const receipt = opportunityScore({ ...live, category: 'Bridge' });
const own = opportunityScore({ ...live, category: 'Dexs' });
t('a bridge is docked against an own product', receipt < own, `${receipt} vs ${own}`);
t('a liquid staking token is docked', opportunityScore({ ...live, category: 'Liquid Staking' }) < opportunityScore({ ...live, category: 'Dexs' }));
t('unknown category is an own product', opportunityScore({ ...base, category: null, age_days: 1000 }) > opportunityScore({ ...base, category: 'Bridge', age_days: 1000 }));

// The breakdown's parts add up and carry the timing part.
const b = opportunityBreakdown({ ...base, age_days: 1200 });
t('breakdown parts sum to the score', b.growth_component + b.maturity_component + b.category_component + b.timing_component === b.score);
t('the timing part is negative for a stale listing', b.timing_component < 0);

// Bounds hold at the extremes.
for (const age of [0, 1, 89, 90, 179, 180, 364, 365, 729, 730, 1094, 1095, 5000]) {
  const s = opportunityScore({ category: 'Bridge', tvl_usd: 1, change_7d: -1000, age_days: age });
  if (s < 0 || s > 100) { bad++; console.log(`FAIL bounds at age ${age}: ${s}`); }
}
t('label never falls outside the type', ['Prime', 'Strong', 'Moderate', 'Watch', 'Speculative'].includes(opportunityLabel(opportunityScore(base))));

console.log(bad === 0 ? '\nALL OPPORTUNITY CHECKS PASSED' : `\n${bad} FAILED`);
process.exit(bad === 0 ? 0 : 1);
