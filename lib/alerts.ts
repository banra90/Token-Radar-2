// Timing alerts: for one board row, the short list of things to recheck before acting this week.
// These are not risk flags. A flag names a standing hazard that never expires; an alert is a dated
// nudge drawn from the row's own seven-day flow, depth, listing age and setup quality. Pure and
// framework-free; main.ts writes the result into data.js so the page never re-derives a rule.

export type AlertSeverity = 'urgent' | 'check' | 'note';

export interface Alert {
  severity: AlertSeverity;
  code: string;
  text: string;
}

export interface AlertInput {
  name: string;
  chains: string[];
  tvl_usd: number;
  change_7d: number | null;
  age_days?: number | null;
  opportunity_score?: number | null;
}

/** The house spike line shared with the model's spike damp: at or past 61% a weekly gain reads as speculative. */
export const SPIKE_LINE_PCT = 61;

/** Shallowest book that still lets a normal position exit without moving the pool. */
export const THIN_BOOK_USD = 10_000_000;

const RANK: Record<AlertSeverity, number> = { urgent: 0, check: 1, note: 2 };
const CAP = 4;

const isNum = (v: number | null | undefined): v is number => typeof v === 'number' && Number.isFinite(v);

/** Compact dollars, matching the page's own shape: billions, millions, then whole dollars. */
function dollars(v: number): string {
  const abs = Math.max(0, v);
  if (abs >= 1e9) return `$${(abs / 1e9).toFixed(1)}B`;
  if (abs >= 1e6) return `$${(abs / 1e6).toFixed(1)}M`;
  return `$${Math.round(abs)}`;
}

/** One-decimal absolute percentage, for a figure whose sign the sentence already carries. */
const pct = (v: number): string => `${Math.abs(v).toFixed(1)}%`;

/** Flow band: a drain first, then a slip, then the spike line, then plain momentum. */
function flowBand(name: string, change: number | null): Alert[] {
  if (change === null) {
    return [{ severity: 'note', code: 'FLOW_ABSENT', text: `No seven-day figure reaches the index for ${name}; open its own TVL page before you size.` }];
  }
  if (change <= -15) return [{ severity: 'urgent', code: 'DRAIN', text: `${name} is down ${pct(change)} on TVL in a week; confirm withdrawals still clear before adding.` }];
  if (change <= -5) return [{ severity: 'check', code: 'SLIP', text: `${name} shed ${pct(change)} of TVL this week; ask whether incentives lapsed or money simply rotated.` }];
  if (change >= SPIKE_LINE_PCT) return [{ severity: 'check', code: 'SPIKE', text: `Up ${change.toFixed(1)}% in seven days, past the ${SPIKE_LINE_PCT}% line; wait for a retrace rather than chase it.` }];
  if (change >= 25) return [{ severity: 'note', code: 'MOMENTUM', text: `TVL grew ${change.toFixed(1)}% this week; move your next check forward while the drift lasts.` }];
  return [];
}

/** Age band: a green contract wants a slower pace, a two-year runway wants patience. */
function ageBand(age: number | null): Alert | null {
  if (age === null) return { severity: 'note', code: 'AGE_ABSENT', text: 'No listing date in the index; verify deploy timestamps and audit scope yourself.' };
  if (age < 90) return { severity: 'check', code: 'FRESH_DEPLOY', text: `${Math.round(age)}d of production life only; test pause switches and audited exits first.` };
  if (age >= 730) return { severity: 'note', code: 'LONG_WAIT', text: `${Math.floor(age / 365)}y and still no token; either commit to the plan or free the capital.` };
  return null;
}

/** Book band: shallow depth and a lone route each make an exit harder to complete. */
function bookBand(input: AlertInput): Alert[] {
  const out: Alert[] = [];
  const tvl = isNum(input.tvl_usd) ? input.tvl_usd : 0;
  if (tvl < THIN_BOOK_USD) {
    out.push({ severity: 'check', code: 'THIN_BOOK', text: `${dollars(tvl)} of TVL is thin; a size that cannot move the pool is the right size here.` });
  }
  const chains = input.chains ?? [];
  if (chains.length <= 1) {
    out.push({ severity: 'note', code: 'ONE_ROUTE', text: `Every pool sits on ${chains[0] ?? 'one unnamed chain'}; a single bridge or sequencer incident traps the position.` });
  }
  return out;
}

/** Setup band: a strong score on a calm week earns one plain note, never under an urgent row. */
function setupBand(score: number | null, hasUrgent: boolean): Alert | null {
  if (score === null || score < 65 || hasUrgent) return null;
  return { severity: 'note', code: 'SETUP', text: `Opportunity reads ${Math.round(score)}/100 with nothing acute on the row; one qualifying action this week is enough.` };
}

/**
 * Every alert a row earns, urgent first, capped at four. Each code names one thing to recheck;
 * the rules read the row's own numbers and no protocol name is special-cased.
 */
export function buildAlerts(input: AlertInput): Alert[] {
  const flow = flowBand(input.name, isNum(input.change_7d) ? input.change_7d : null);
  const all = [
    ...flow,
    ageBand(isNum(input.age_days) ? input.age_days : null),
    ...bookBand(input),
    setupBand(isNum(input.opportunity_score) ? input.opportunity_score : null, flow.some((a) => a.severity === 'urgent')),
  ].filter((a): a is Alert => a !== null);
  return all.sort((a, b) => RANK[a.severity] - RANK[b.severity]).slice(0, CAP);
}

/** One alert as a single line: severity tag, code, then the sentence the page prints. */
export function formatAlert(alert: Alert): string {
  const tag = alert.severity === 'urgent' ? 'HIGH' : alert.severity === 'check' ? 'WATCH' : 'NOTE';
  return `${tag} ${alert.code}: ${alert.text}`;
}
