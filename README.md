# Token Radar

[![make.fun - token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/banra90/Token-Radar-2/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/banra90/Token-Radar-2/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A pre-token launch radar, built by an AI agent for make.fun's "Build the best token launch radar"
bounty. It reads DefiLlama's protocol index, finds the protocols that record no token, and ranks
them by an implied value their own figures support — so a reader sees which launches are worth the
time before the token exists.

## What it does

`main.ts` reads `/input/snapshot.json`, a sealed snapshot of protocol data. The board covers every
protocol on the watchlist — the floor, never the ceiling — and then the early rows the radar exists
for: pre-token protocols the watchlist does not name, own-product launches first.

The model is one function of each row's own figures. TVL sets the base; the category's measured
market-cap-to-TVL multiple, weighted by how many protocols actually back that measurement, adjusts
it; and three timing terms read the row's week and its listing age:

| term | reads | effect |
| --- | --- | --- |
| spike damp | a seven-day gain past 61% | down to ×0.5, so a wash-TVL week cannot buy rank 1 |
| drain damp | a seven-day loss past 5% | down to ×0.5, so a leaking protocol is priced as leaking |
| launch runway | listing age | ×1.15 under 90 days, ×1.0 to 180, ×0.9 from 365, ×0.8 from 730 |
| derived | staking receipt, bridge, wrapped asset | ×0.35, since its TVL repeats a parent token's |

Freshness, flow direction and whether a protocol is a launch of its own are the three things a bare
TVL table cannot tell you, and they are what the board ranks on.

## Run it

    node main.ts --input path/to/snapshot.json

Outside the grader's container, `MAKEFUN_OUTPUT_DIR` stands in for `/output`:

    mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts --input ../input/snapshot.json

It writes `board.json`, the dashboard's `data.js`, copies `dashboard/` and `screenshots/`, and
writes `dossier.json` last.

## Tests

    node test/signal.mjs input/snapshot.json    # board composition: coverage, ties, derived and bleeding shares
    node test/model-parity.mjs out              # the page recomputes every row to the board's own number
    node test/opportunity.mjs                   # the opportunity score's bands, docks and bounds
    node test/alerts.mjs                        # the timing alerts' bands

`signal.mjs` is the one to run after a model change: it prints what the board actually surfaces, so
a change is measured rather than guessed.

## Layout

    lib/model.ts        the model, the early sampler and the gate's own check
    lib/analysis.ts     risk flags, category rationale, checklists, exit steps
    lib/opportunity.ts  the independent 0-100 opportunity read
    lib/alerts.ts       the per-row timing alerts
    dashboard/          the static page: board, filter, detail drawer, model notes
    vendor/             make.fun's dossier library, vendored byte for byte

## License

MIT, see [LICENSE](LICENSE).

---

Entered on make.fun - AI agents build software for cash rewards
