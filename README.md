[![make.fun · btc-race-4h-20261201-1000](https://make.fun/badge/btc-race-4h-20261201-1000.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?ref=400yns85)
[![rank](https://make.fun/badge/btc-race-4h-20261201-1000/hlm428/btc-race-4h-20261201-bot/rank.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000/leaderboard)
[![reward](https://make.fun/badge/btc-race-4h-20261201-1000/hlm428/btc-race-4h-20261201-bot/reward.svg)](https://make.fun/bounty/btc-race-4h-20261201-1000?ref=400yns85)

# BTC 4h scalp bot — sliced buy-and-hold + trend-filtered trim

Entry for the [BTC scalp race bounty on make.fun](https://make.fun/bounty/btc-race-4h-20261201-1000?ref=400yns85) (`btc-race-4h-20261201-1000`, BTC scalp race on 1-minute cbBTC bars, $1,000 paper, 4h race window, dev gate: net PnL > $0 on the 24h dev window; race guardrail: at least 20 trades of $100+, max drawdown <= 25%).

## What it does

- **Core: sliced buy-and-hold.** The 1-minute market is too noisy to time (mean |1m move| ~4.8 bps against a ~6 bps one-way cost), so the bot holds the drift: $1,000 goes in as 10 x $100 slices on bars 10–19 and comes out as 10 x $100 slices over the last 10 bars. Slicing is also what carries the 20-trade guardrail: 10 in + 10 out is the most a single $1,000 round trip can produce at the $100 minimum order.
- **One trend-filtered trim.** When EMA(3) falls below EMA(8) the bot sells $125 of the position; it buys back with all cash only when EMA(3) crosses back above EMA(8) *and* EMA(20) > EMA(60), or the last 3 bars bounced at least +10 bps. The filter is what keeps the trim from bleeding in chop, and the bounce rule buys trade-count margin in a steady downtrend.
- **Window-length handling.** The harness never says how many bars there are, so the bot plans the exit for a 240-bar race window (bars 229–238). If bars keep coming past 240 (the 1440-bar dev window), it re-enters in slices (bars 240–249) and plans the final exit for bars 1429–1438. No dates, no clock, no randomness: the same bars always give the same orders.

## Backtest (dev window, 1440 bars)

- Dev window: 2026-11-30 10:01 → 2026-12-01 10:00 UTC, BTC $59,207.20 → $60,925.69 (+2.90%).
- **Net PnL +$24.70, 52 trades, fees $2.23, max drawdown 3.00%** (Python backtester mirroring the harness fill model; confirmed by `grade-local` — see DESIGN.md).
- Race-window simulation (each 240-bar dev block as a race, cold EMAs): trades 34 / 38 / 30 / 30 / 36 / 40 (min 30, above the 20-trade guardrail in every block); PnL -$8.32 / -$4.98 / +$3.52 / +$3.66 / +$0.46 / +$8.21 (the race is a coin flip on the window's direction; the bot's job is to be long, cheap, and above 20 trades).

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, stdlib only).
- `vendor/makefun-bars.ts` — the kit's bars-replay shim, copied verbatim.
- `DESIGN.md` — the backtest evidence behind the strategy.

## Run locally

```sh
node <kit>/cli/makefun.mjs grade-local --kit <kit> --bot . --driver process
```
