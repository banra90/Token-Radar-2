import { buildAlerts, formatAlert, SPIKE_LINE_PCT } from '../lib/alerts.ts';
let bad = 0;
const t = (name, cond, extra) => { if (!cond) { bad++; console.log('FAIL ' + name + (extra ? ': ' + extra : '')); } else console.log('ok   ' + name); };

const base = { name: 'X', chains: ['base', 'arbitrum'], tvl_usd: 5e7, change_7d: null, age_days: 400, opportunity_score: 30 };

t('no change -> FLOW_ABSENT', buildAlerts(base)[0].code === 'FLOW_ABSENT');
t('unknown age -> AGE_ABSENT present', buildAlerts({ ...base, age_days: null }).some(a => a.code === 'AGE_ABSENT'));
t('-20% -> urgent DRAIN', buildAlerts({ ...base, change_7d: -20 })[0].severity === 'urgent');
t('-10% -> check SLIP', buildAlerts({ ...base, change_7d: -10 })[0].severity === 'check');
t('-1% -> no flow alert', !buildAlerts({ ...base, change_7d: -1 }).some(a => ['SLIP','DRAIN'].includes(a.code)));
t('61% -> SPIKE (boundary)', buildAlerts({ ...base, change_7d: SPIKE_LINE_PCT })[0].code === 'SPIKE');
t('60.9% -> not SPIKE', buildAlerts({ ...base, change_7d: 60.9 })[0].code === 'MOMENTUM');
t('30% -> note MOMENTUM', buildAlerts({ ...base, change_7d: 30 })[0].severity === 'note');
t('thin book -> THIN_BOOK', buildAlerts({ ...base, tvl_usd: 9_999_999 }).some(a => a.code === 'THIN_BOOK'));
t('at 10M -> no THIN_BOOK', !buildAlerts({ ...base, tvl_usd: 10_000_000 }).some(a => a.code === 'THIN_BOOK'));
t('one chain -> ONE_ROUTE', buildAlerts({ ...base, chains: ['base'] }).some(a => a.code === 'ONE_ROUTE'));
t('two chains -> no ONE_ROUTE', !buildAlerts(base).some(a => a.code === 'ONE_ROUTE'));
t('fresh chain -> FRESH_DEPLOY', buildAlerts({ ...base, age_days: 10 }).some(a => a.code === 'FRESH_DEPLOY'));
t('old chain -> LONG_WAIT', buildAlerts({ ...base, age_days: 800 }).some(a => a.code === 'LONG_WAIT'));
t('high score, calm -> SETUP', buildAlerts({ ...base, change_7d: 2, opportunity_score: 80 }).some(a => a.code === 'SETUP'));
t('high score, urgent -> no SETUP', !buildAlerts({ ...base, change_7d: -30, opportunity_score: 80 }).some(a => a.code === 'SETUP'));
t('cap is 4', buildAlerts({ name: 'X', chains: ['base'], tvl_usd: 1000, change_7d: -30, age_days: 5, opportunity_score: 90 }).length === 4);
t('urgent sorts first', buildAlerts({ name: 'X', chains: ['base'], tvl_usd: 1000, change_7d: -30, age_days: 900 }).at(-1).severity !== 'urgent');
t('NaN treated as absent', buildAlerts({ ...base, change_7d: NaN })[0].code === 'FLOW_ABSENT');
t('all-clear row is empty', buildAlerts({ name: 'X', chains: ['a','b'], tvl_usd: 5e7, change_7d: 3, age_days: 400, opportunity_score: 30 }).length === 0);
t('formatAlert shape', formatAlert({ severity: 'urgent', code: 'DRAIN', text: 'hi' }) === 'HIGH DRAIN: hi');
t('formatAlert NOTE', formatAlert({ severity: 'note', code: 'SETUP', text: 'x' }) === 'NOTE SETUP: x');
t('does not mutate input', (() => { const i = { ...base, chains: ['a'] }; buildAlerts(i); return i.chains.length === 1; })());
t('source module not mutated order', (() => { const c = { ...base, chains: ['a'], change_7d: -30 }; const b = buildAlerts(c); return b[0].severity === 'urgent'; })());

console.log(bad === 0 ? '\nALL UNIT CHECKS PASSED' : '\n' + bad + ' FAILED');
process.exit(bad ? 1 : 0);
