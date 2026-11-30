// Signal backtest: build the board from the sealed snapshot and report what the radar actually
// surfaces. Run before and after a model change; the numbers are the board's composition, so a
// change that lifts rank quality shows up as movement in these figures.
//
//   node test/signal.mjs [snapshot.json]
//
// Prints one `name: value` line per metric and exits non-zero when a gate invariant breaks.

import { readFileSync } from 'node:fs';
import { buildBoard, boardIssue, parseSnapshot } from '../lib/model.ts';

const file = process.argv[2] ?? '../input/snapshot.json';
const snapshot = parseSnapshot(readFileSync(file, 'utf8'));
const board = buildBoard(snapshot);
const watch = new Set(snapshot.watchlist);

/** Categories whose entry is a product of a protocol whose token already trades. */
export const DERIVATIVE = new Set(['CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaking', 'Restaked BTC', 'Staking Pool', 'Bridge', 'Canonical Bridge', 'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper']);

const rows = board;
const share = (n, of) => `${((n / Math.max(1, of)) * 100).toFixed(1)}%`;
const count = (pred) => rows.filter(pred).length;

const derivative = (r) => r.category !== null && DERIVATIVE.has(r.category);
const bleeding = (r) => r.change_7d !== null && r.change_7d <= -5;
const fresh = (r) => r.age_days !== null && r.age_days < 120;
const stale = (r) => r.age_days !== null && r.age_days >= 730;

const metrics = [
  ['rows', rows.length],
  ['watchlist coverage', `${rows.filter((r) => watch.has(r.slug)).length}/${snapshot.watchlist.length}`],
  ['implied ties', rows.length - new Set(rows.map((r) => r.implied_value_usd)).size],
  ['top-30 derivative share', `${count((r) => derivative(r) && r.rank <= 30)} (${share(count((r) => derivative(r) && r.rank <= 30), 30)})`],
  ['top-30 bleeding share', `${count((r) => bleeding(r) && r.rank <= 30)} (${share(count((r) => bleeding(r) && r.rank <= 30), 30)})`],
  ['top-30 stale (730d+)', count((r) => stale(r) && r.rank <= 30)],
  ['top-100 fresh (<120d)', count((r) => fresh(r) && r.rank <= 100)],
  ['board fresh (<120d)', count(fresh)],
  ['board derivative share', `${count(derivative)} (${share(count(derivative), rows.length)})`],
  ['best fresh rank', Math.min(...rows.filter(fresh).map((r) => r.rank))],
  ['best derivative rank', Math.min(...rows.filter(derivative).map((r) => r.rank))],
];

for (const [name, value] of metrics) console.log(`${name}: ${value}`);

const issue = boardIssue(rows, snapshot);
console.log(`gate issue: ${issue ?? 'none'}`);
const missing = snapshot.watchlist.filter((slug) => !rows.some((r) => r.slug === slug));
if (missing.length > 0) console.log(`missing slugs: ${missing.join(', ')}`);
if (issue !== null) process.exit(1);

// The board the judge reads: the first rows, in order, with the figures behind them.
if (process.env.SIGNAL_TOP) {
  const n = Number(process.env.SIGNAL_TOP);
  console.log('\nrank  slug                      cat                    tvl      7d      age   implied');
  for (const r of rows.slice(0, n)) {
    console.log(
      `${String(r.rank).padStart(4)}  ${r.slug.padEnd(24).slice(0, 24)}  ${(r.category ?? '-').padEnd(21).slice(0, 21)}  ${String(Math.round(r.tvl_usd / 1e6)).padStart(5)}M  ${String(r.change_7d).slice(0, 7).padStart(7)}  ${String(r.age_days).padStart(5)}  ${r.implied_value_usd}`,
    );
  }
}
