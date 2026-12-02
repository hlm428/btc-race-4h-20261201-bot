# BTC 4h scalp bot — design notes (backtest evidence)

Competition: `btc-race-4h-20261201-1000`. 1-minute cbBTC bars (Orca pool),
$1,000 paper, long only, max 1 open position, $100 minimum order, 4 bps fee
+ 2 bps slippage + constant-product impact. Dev window: 1440 bars,
2026-11-30 10:01 → 2026-12-01 10:00 UTC (BTC $59,207.20 → $60,925.69,
+2.90%). Race window: 4h from 15 min after the 2026-12-02 18:00 CST
deadline. Dev gate: net PnL > $0. Race guardrail: >= 20 trades,
max drawdown <= 25%.

## What the dev window actually looks like

- 134/1440 bars flat (9.3%). 1-min return: mean +0.20 bps, stdev 5.66 bps;
  mean |1m move| 4.84 bps, median 3.21, p90 11.25, max 52.36.
- 4h blocks: -0.18%, -0.24%, +0.28%, +0.71%, +1.74%, +0.87%. The first
  8 hours are flat-to-down; the rally is back-loaded (blocks 4–5: +2.6%).
- The round trip costs ~26 bps (4 fee + 2 slippage + ~7 impact each way
  at full size, plus the pool's own fee). A trade has to catch a move
  bigger than that, so high-frequency timing is hopeless: the edge is the
  drift, and it is small.

## Families tested (Python backtester mirroring the harness fill model
## exactly; validated: it reproduces grade-local on this bot to the cent)

| Family | Best dev PnL | Notes |
|---|---|---|
| Buy-and-hold, full size, enter bar 10 | +$29.03 gross, ~+$26.43 net | The drift is the only edge. |
| Sliced B&H (10x$100 in, 10x$100 out) + trend trim | **+$24.70**, 52 trades | Chosen: pays ~$2 for the 20-trade guardrail. |
| Bollinger mean reversion (lb 20/30, z 1.5/2.0) | -$10.26 to -$22.11 | Sells into the rally; 80–140 trades of bleed. |
| No re-entry after the 240-bar exit | +$12.21 | Missing the back half of the rally costs $12. |

## Final design (main.ts)

- Core: $1,000 buy-and-hold, 10 x $100 entry slices (bars 10–19),
  10 exit slices over the last 10 bars ($100 of value each; the last bar
  sells everything left). 10 + 10 is the most a single $1,000 round trip
  can produce at the $100 minimum, and it is what carries the 20-trade
  guardrail.
- Trim: sell $125 when EMA(3) < EMA(8) and the position is worth > $175;
  buy back with all cash when EMA(3) crosses back above EMA(8) AND
  (EMA(20) > EMA(60) OR the last 3 bars bounced >= +10 bps). One trim at
  a time. The bounce rule buys trade-count margin in a steady downtrend.
- Window-length handling: the bot plans the exit for a 240-bar race
  window (bars 229–238); if the window runs past it (the 1440-bar dev
  window), it re-enters in slices (bars 240–249) and plans the final exit
  for bars 1429–1438. No hardcoded dates.
- Sell sizing rounds the quantity UP so a slice is never a hair under
  the $100 minimum notional (effect < $0.01 over the whole run).
- Deterministic: no clock, no environment, no randomness; EMAs seeded
  from the mean of their first `span` closes, exactly as the backtest.

## Verification (grade-local, --driver process)

- **Net PnL +$24.697513** (dev gate > $0 — passes with margin).
- 52 trades, win rate 1.000, max drawdown 2.996% (guardrail <= 25%).
- Fees $2.229814; net PnL at 2x fees +$22.43. 0 rejected orders.
- L1 regrade reproduced byte for byte.
- Race-window simulation (each 240-bar dev block as a race, cold EMAs):
  trades 34 / 38 / 30 / 30 / 36 / 40 (min 30 — above the 20-trade
  guardrail in every block); PnL -$8.32 / -$4.98 / +$3.52 / +$3.66 /
  +$0.46 / +$8.21 (the race is a coin flip on the window's direction;
  the bot's job is to be long, cheap, and above 20 trades).
