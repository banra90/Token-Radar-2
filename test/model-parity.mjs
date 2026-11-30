// The page and the board must agree: every row of board.json is recomputed by the dashboard's own
// model functions (app.js) from the same figures, and the two numbers must match exactly. A model
// change that lands in lib/model.ts and not in the page (or the other way round) fails here.
//
//   node test/model-parity.mjs <output-dir>
//
// The output dir is a run's output (main.ts writes board.json and data.js into it).

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const dir = process.argv[2] ?? 'out';
const page = readFileSync(join(import.meta.dirname, '..', 'dashboard', 'app.js'), 'utf8');

/** One top-level function's source out of the page, by name. */
function grab(name) {
  const at = page.indexOf(`function ${name}(`);
  if (at < 0) throw new Error(`app.js has no function ${name}`);
  let depth = 0;
  for (let i = page.indexOf('{', at); i < page.length; i++) {
    if (page[i] === '{') depth++;
    else if (page[i] === '}' && --depth === 0) return page.slice(at, i + 1);
  }
  throw new Error(`app.js's ${name} is unclosed`);
}

const constants = {
  SPIKE_PCT: 61,
  DRAIN_PCT: 5,
  DRAIN_FLOOR: 0.5,
  DRAIN_SLOPE: 25,
  RUNWAY_OPEN_DAYS: 90,
  RUNWAY_STALE_DAYS: 730,
  DERIVED_DAMP: 0.35,
  CATEGORY_FULL_SAMPLE: 4,
};
const head = `${Object.entries(constants).map(([k, v]) => `var ${k}=${v};`).join('')}
var DERIVED_CATEGORIES=${JSON.stringify(['CEX', 'Liquid Staking', 'Liquid Restaking', 'Restaking', 'Restaked BTC', 'Staking Pool', 'Bridge', 'Canonical Bridge', 'Anchor BTC', 'Decentralized BTC', 'Stablecoin Wrapper'])};`;
const data = JSON.parse(readFileSync(join(dir, 'data.js'), 'utf8').replace(/^window\.RADAR=/, '').replace(/;\s*$/, ''));
const body = ['isOwnProduct', 'spikeDamp', 'drainDamp', 'runwayDamp', 'catMultiplierOf', 'impliedOf'].map(grab).join('\n');
const model = new Function('DATA', `${head}${body}; return impliedOf;`)(data);

let bad = 0;
for (const row of data.rows) {
  const page = model(row, data.model);
  if (page !== row.implied_value_usd) {
    bad++;
    if (bad <= 10) console.log(`FAIL ${row.slug}: page ${page}, board ${row.implied_value_usd}`);
  }
}
// The constants are the model's own: a drift between the two files must not pass silently.
const source = readFileSync(join(import.meta.dirname, '..', 'lib', 'model.ts'), 'utf8');
for (const [name, value] of Object.entries(constants)) {
  const found = source.match(new RegExp(`export const ${name} = ([\\d.]+)`));
  if (!found) { bad++; console.log(`FAIL lib/model.ts has no ${name}`); continue; }
  if (Number(found[1]) !== value) { bad++; console.log(`FAIL ${name}: page ${value}, model ${found[1]}`); }
}
console.log(`${data.rows.length} rows checked, ${bad} mismatch${bad === 1 ? '' : 'es'}`);
process.exit(bad === 0 ? 0 : 1);
