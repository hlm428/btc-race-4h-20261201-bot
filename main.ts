// BTC 4h scalp bot — entry for btc-race-4h-20261201-1000.
//
// Idea: the 1-minute market is too noisy to time (mean |1m move| ~5 bps
// against a ~6 bps one-way cost), so the bot does not scalp. It holds the
// drift instead: the $1,000 goes in as ten $100 slices early, rides the
// window, and comes out as ten $100 slices at the end. Slicing is also what
// carries the 20-trade guardrail (10 in + 10 out is the most one $1,000
// round trip can produce at the $100 minimum order).
//
// One trend-filtered trim adds trade count and cuts drawdown: when the fast
// EMA falls under the slow EMA the bot sells $125 of the position; it buys
// back with all cash only when the fast EMA crosses back above the slow one
// AND the longer trend is up (EMA20 > EMA60) or the last 3 bars bounced
// at least +10 bps.
//
// Window length: the harness never says how many bars there are, so the bot
// plans the exit for a 240-bar race window (bars 229-238). If bars keep
// coming past 240 (the 1440-bar dev window) it re-enters in slices
// (bars 240-249) and plans the final exit for bars 1429-1438. No dates,
// no clock, no randomness: the same bars always give the same orders.

import { runBars, type BarsState } from './vendor/makefun-bars.ts';

const SYMBOL = 'CBBTC';

// Money, in micro-USDC (1 USDC = 1_000_000).
const SLICE = 100_000_000n; // $100 per entry / exit slice (the minimum order)
const TRIM = 125_000_000n; // $125 trim size
const TRIM_MIN_VALUE = 175_000_000n; // only trim while the position is worth > $175
const MAX_SLIPPAGE_BPS = 10_000; // wide open, like the kit baselines

// Schedule, in scored-bar index (batch seq minus any warm-up bars).
const ENTRY_FIRST = 10; // entry slices on bars 10..19
const REENTRY_FIRST = 240; // re-entry slices on bars 240..249 (dev window only)
const SLICE_COUNT = 10;
const EXIT_FIRST = 229; // race-window exit on bars 229..238
const EXIT_FINAL_FIRST = 1429; // dev-window final exit on bars 1429..1438
const FINAL_BAR = 1438; // last exit bar: sells everything left
const TRIM_AFTER = 20; // trim zone starts after the entry slices
const TRIM_BEFORE = 1429; // trim zone ends where the final exit starts
const BOUNCE_BPS = 10; // 3-bar bounce that allows a buy-back

// One exponential moving average over the raw closes (price_scale 5 ints,
// kept as JS numbers so the arithmetic matches the Python backtest exactly:
// seed = mean of the first `span` closes, then ema += k * (close - ema)).
class Ema {
  private value: number | null = null;
  private readonly k: number;
  private readonly span: number;
  private seen: number[] = [];

  constructor(span: number) {
    this.span = span;
    this.k = 2 / (span + 1);
  }

  push(close: number): number | null {
    this.seen.push(close);
    if (this.seen.length < this.span) return null;
    if (this.seen.length === this.span) {
      let sum = 0;
      for (const c of this.seen) sum += c;
      this.value = sum / this.span;
    } else {
      this.value = this.value! + this.k * (close - this.value!);
    }
    return this.value;
  }
}

const emaFast = new Ema(3);
const emaSlow = new Ema(8);
const emaMid = new Ema(20);
const emaLong = new Ema(60);
const closes: number[] = [];

let trimmed = false;
let prevDiff: number | null = null; // previous bar's (EMA3 - EMA8)

function heldQty(state: BarsState): bigint {
  return state.positions.get(SYMBOL)?.qty ?? 0n;
}

function heldValue(state: BarsState): bigint {
  const qty = heldQty(state);
  if (qty === 0n) return 0n;
  return state.value(SYMBOL, qty);
}

// Quantity that sells `notional` micro-USDC of value at the latest close,
// rounded UP so the sale is never a hair under the $100 minimum notional.
function qtyForValue(state: BarsState, notional: bigint): bigint {
  const qty = heldQty(state);
  const value = heldValue(state);
  if (qty === 0n || value === 0n) return 0n;
  const q = (qty * notional + value - 1n) / value;
  return q > qty ? qty : q;
}

function buySlice(state: BarsState) {
  const stake = state.cash < SLICE ? state.cash : SLICE;
  if (stake < SLICE) return null;
  return { side: 'buy' as const, symbol: SYMBOL, notional_quote_units: stake, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

function sellSlice(state: BarsState, notional: bigint) {
  const qty = heldQty(state);
  if (qty === 0n) return null;
  const q = qtyForValue(state, notional);
  if (q === 0n) return null;
  return { side: 'sell' as const, symbol: SYMBOL, qty: q, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

function sellAll(state: BarsState) {
  const qty = heldQty(state);
  if (qty === 0n) return null;
  return { side: 'sell' as const, symbol: SYMBOL, qty, max_slippage_bps: MAX_SLIPPAGE_BPS };
}

await runBars({
  onBatch(state) {
    const close = state.close(SYMBOL);
    if (close === null) return [];
    const closeNum = Number(close);
    closes.push(closeNum);
    const e3 = emaFast.push(closeNum);
    const e8 = emaSlow.push(closeNum);
    const e20 = emaMid.push(closeNum);
    const e60 = emaLong.push(closeNum);
    // The previous bar's (EMA3 - EMA8), whatever kind of bar it was: the
    // cross-up check compares this bar against the bar right before it,
    // even across the exit / re-entry stretches where no trim runs.
    const prev = prevDiff;
    if (e3 !== null && e8 !== null) prevDiff = e3 - e8;

    // Warm-up bars build history only; every order on one is rejected.
    if (state.warmingUp) return [];
    const idx = state.seq - state.warmupBars;

    // Entry slices: bars 10..19.
    if (idx >= ENTRY_FIRST && idx < ENTRY_FIRST + SLICE_COUNT) {
      const order = buySlice(state);
      if (order) console.error(`bar ${idx}: entry slice ${order.notional_quote_units}`);
      return order ? [order] : [];
    }

    // Re-entry slices, only reachable on a window longer than 240 bars.
    if (idx >= REENTRY_FIRST && idx < REENTRY_FIRST + SLICE_COUNT) {
      const order = buySlice(state);
      if (order) console.error(`bar ${idx}: re-entry slice ${order.notional_quote_units}`);
      return order ? [order] : [];
    }

    // Exit slices: race window bars 229..238, dev window bars 1429..1438.
    // Every slice sells $100 of value; the very last bar sells all.
    const inRaceExit = idx >= EXIT_FIRST && idx < EXIT_FIRST + SLICE_COUNT;
    const inFinalExit = idx >= EXIT_FINAL_FIRST && idx < EXIT_FINAL_FIRST + SLICE_COUNT;
    if (inRaceExit || inFinalExit) {
      if (idx === FINAL_BAR) {
        const order = sellAll(state);
        if (order) console.error(`bar ${idx}: final exit, qty ${order.qty}`);
        return order ? [order] : [];
      }
      if (heldValue(state) > SLICE) {
        const order = sellSlice(state, SLICE);
        if (order) console.error(`bar ${idx}: exit slice, qty ${order.qty}`);
        return order ? [order] : [];
      }
      return [];
    }

    // Trend trim, between the entry and the final exit.
    if (idx > TRIM_AFTER && idx < TRIM_BEFORE && e3 !== null && e8 !== null) {
      const diff = e3 - e8;
      const n = closes.length;
      const r3 = n >= 4 ? (closes[n - 1] / closes[n - 4] - 1) * 10000 : 0;
      if (e20 !== null && e60 !== null) {
        const crossUp = prev !== null && prev <= 0 && diff > 0;
        if (trimmed && crossUp && (e20 > e60 || r3 >= BOUNCE_BPS)) {
          const stake = state.cash;
          if (stake >= SLICE) {
            trimmed = false;
            console.error(`bar ${idx}: buy-back ${stake} (r3 ${r3.toFixed(1)} bps)`);
            return [{ side: 'buy' as const, symbol: SYMBOL, notional_quote_units: stake, max_slippage_bps: MAX_SLIPPAGE_BPS }];
          }
        } else if (!trimmed && diff < 0 && heldValue(state) > TRIM_MIN_VALUE) {
          const order = sellSlice(state, TRIM);
          if (order) {
            trimmed = true;
            console.error(`bar ${idx}: trim, qty ${order.qty}`);
            return [order];
          }
        }
      }
    }
    return [];
  },
});
