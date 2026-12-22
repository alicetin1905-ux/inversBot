// Central knobs for the whole bot. Everything else reads from here.
// control/settings.json can override the adjustable ones (src/settings.js)
// without touching this file — these are the defaults.
const config = module.exports = {
  // Bybit INVERSE perpetuals (coin-margined): 1 contract = 1 USD, margin,
  // fees, funding and P&L are paid in the coin itself — a winning SOLUSD
  // trade adds SOL, a winning BTCUSD trade adds BTC. FILUSD is delisted.
  SYMBOLS: ['BTCUSD', 'ETHUSD', 'XRPUSD', 'SOLUSD', 'ADAUSD', 'DOGEUSD', 'DOTUSD', 'MNTUSD', 'LTCUSD', 'LINKUSD', 'NEARUSD', 'SUIUSD', 'BCHUSD', 'HYPEUSD', 'AAVEUSD', 'AVAXUSD', 'XLMUSD', 'UNIUSD'],
  // Every coin the bot knows (SYMBOLS can be narrowed to a subset of these;
  // close-all always covers all of them).
  ALL_SYMBOLS: ['BTCUSD', 'ETHUSD', 'XRPUSD', 'SOLUSD', 'ADAUSD', 'DOGEUSD', 'DOTUSD', 'MNTUSD', 'LTCUSD', 'LINKUSD', 'NEARUSD', 'SUIUSD', 'BCHUSD', 'HYPEUSD', 'AAVEUSD', 'AVAXUSD', 'XLMUSD', 'UNIUSD'],

  // Signal timeframe: entries, flips and levels are decided on closed 4H
  // candles (OKX "4H", UTC-aligned). The 1H version didn't cover its fees in
  // the backtest (backtest/REPORT.md); 4H with wider targets did.
  ENTRY_TF: '240',
  // New entries only on the run right after a signal candle closes (within
  // this many minutes of the close), like the backtest; a signal that's still
  // standing an hour or more later isn't chased. null = any time.
  ENTRY_FRESH_MIN: 60,

  // Where the score's candles and flow data come from: 'bybit' (the coin's
  // USDT perp on Bybit, e.g. SOLUSDT for SOLUSD — OKX as fallback) or 'okx'.
  MARKET_DATA: 'bybit',

  // Multi-timeframe alignment check, same set ATLAS's own panel uses.
  MTF_TFS: ['30', '60', '240', 'D'],

  // How the score is computed (src/atlasScore.js): 'classic' (flat sum of
  // -1/0/+1 votes) or 'graded' (ATLAS's newer strength-weighted group blend);
  // MTF_TRIM shrinks it up to 35% when higher timeframes disagree. The 2020-26
  // score lab (backtest/SCORE_LAB.md) found neither better than classic.
  SCORE_MODE: 'classic',
  MTF_TRIM: false,

  // ATLAS's bias threshold: |score| below this is "stand aside".
  SCORE_THRESHOLD: 25,
  // A new trade needs a stronger score than that: |score| of at least this.
  // (SCORE_THRESHOLD still decides when a signal counts as flipped — which
  // closes an open trade — and when a used signal has reset.)
  ENTRY_MIN_SCORE: 50,
  // Per-coin override of ENTRY_MIN_SCORE, e.g. { SUIUSDT: 35 }. Empty: the
  // walk-forward check (backtest/SCORE_WF.md) found per-coin scores don't
  // beat a flat 50 once coins share the slots.
  ENTRY_MIN_SCORE_BY_SYMBOL: {},

  // GoldenRatio's own per-coin impulse thresholds (%) — set earlier on the
  // FIBO page itself, reused here so the confluence check agrees with what
  // that page would actually flag as an impulse for each coin.
  // HYPE / SUI weren't on the FIBO page: set from their own 1H volatility
  // (HYPE moves like SOL/XRP, SUI a bit more — median 12h move ~1.7% / ~1.9%).
  FIB_THRESHOLD: { BTCUSD: 2, ETHUSD: 1, SOLUSD: 3, XRPUSD: 3, DOGEUSD: 2, HYPEUSD: 3, SUIUSD: 4 }, // other coins: the 2% default
  FIB_WINDOW: 12,
  // A contradicting impulse only blocks while it's fresh (ended within this
  // many closed signal candles — 4H now, so 24h) AND price hasn't won back this share of it yet —
  // i.e. "don't buy right into a fresh dump", not "never buy after a dump".
  FIB_MAX_AGE_H: 6,
  FIB_RECOVERY: 0.618,

  // CRUCIBLE's own leverage-tier mix, used to estimate where clustered
  // liquidations sit above/below price.
  LEV_TIERS: [{ lev: 10, w: 35 }, { lev: 25, w: 30 }, { lev: 50, w: 22 }, { lev: 100, w: 13 }],
  LIQ_MMR: 0.005,

  // Don't chase a flip that's drifted too far from the current price before
  // this run got to it — matches "a trade plan whose entry keeps sliding
  // isn't a plan" from ATLAS's own flip-entry comment, capped at 1x ATR.
  MAX_CHASE_ATR: 1,
  // no new entry when the signal candle's 4H ADX(14) is at or above this (null = off)
  ADX_MAX: 40,

  // Pullback entry: instead of buying/selling at market, rest a limit order
  // this many ATRs better than the price at the signal, for LIMIT_ENTRY_HOURS;
  // unfilled orders are cancelled. null = market entry.
  // backtest/LIMIT_ROBUST.md: 0.3 ATR / 4h -> PF 1.34 -> 1.40, worst drop 37% -> 29%.
  LIMIT_ENTRY_ATR: 0.3,
  LIMIT_ENTRY_HOURS: 4,

  // Scaled exit ladder — close part of the position at each target instead
  // of all-or-nothing, and move the stop to breakeven once T1 fills so a
  // full round-trip back to entry can't turn a winner into a loser.
  TARGET_SPLIT: [0.40, 0.35, 0.25], // T1 / T2 / T3 shares, must sum to 1
  // T1 / T2 / T3 at these multiples of the stop distance (R) from entry.
  // null = the strategy's own levels (1R / 2R / 3R, T2 liquidity-refined).
  // Backtest 2020-26 (live rules): 1/2/3R PF 1.43 -> 1.48, higher every year.
  TARGETS_R: [1, 2, 3],
  // Stop = entry -/+ this many ATRs, widened to the Chandelier Exit stop when that's further.
  STOP_ATR: 1.5,
  // The final stop distance (after the Chandelier and liquidity checks) times
  // this; targets stay TARGETS_R multiples of the new distance. 1 = as is.
  STOP_SCALE: 1,
  // Move the stop to entry once this target fills: 't1', 't2' or 'off'.
  BREAKEVEN_AFTER: 't1',
  // "Breakeven" stop = entry moved this % into profit, so the round-trip fees
  // (0.055% taker in + out) and a little slippage are covered and a breakeven
  // stop nets about $0 instead of a small loss. 0 = exactly the entry price.
  BREAKEVEN_BUFFER_PCT: 0.2,
  // After T2 fills, move the stop up to T1 (locks T1's profit on the rest).
  LOCK_T1_AFTER_T2: true,
  // Close at market when the score flips firmly against an open trade.
  FLIP_EXIT: true,
  // GoldenRatio Fibonacci confluence check on entries.
  USE_FIB: true,
  // No altcoin entry while BTC's own signal points the other way.
  BTC_FILTER: true,
  // Bear-market switch: only new SHORT entries (open longs still run to their
  // own exits). Off by default; turn it on by hand once the bear market starts.
  SHORT_ONLY: false,

  // Money rules. Inverse contracts are margined in their own coin, so every
  // coin has its OWN balance, counted in that coin (SOL for SOLUSD, BTC for
  // BTCUSD). It starts at START_USD_PER_COIN worth of the coin (at the price
  // when the bot first sees it) and from then on only moves with that coin's
  // realized P&L, fees and funding — in coins, whatever the dollar price does.
  PORTFOLIO: {
    START_USD_PER_COIN: 200, // starting balance per coin, in USD at the first run's price (then fixed in coins)
    RISK_PCT: 2.5,           // the stop loses this % of RISK_BASE (paid in that coin)
    MAX_COIN_RISK_PCT: null, // never lose more than this % of that coin on one stop (null = no cap)
    RISK_BASE: 'coin',       // 'coin' = % of that coin's balance; 'total' = % of all coins' value (USD, converted to the coin)
    MARGIN_PCT: 25,          // max margin per trade, % of that coin's balance (position up to MARGIN_PCT x LEVERAGE %)
    LEVERAGE: 10,
    MAX_OPEN_POSITIONS: 5,
    MAX_NEW_PER_CANDLE: 3,   // at most this many new trades per 4H signal candle (null = no limit)
    MAX_SAME_DIRECTION: 4,   // at most this many longs (and this many shorts) open at once
  },

  // Bybit execution safety limits.
  EXECUTION: {
    // No new entries for the rest of the UTC day once today's realized loss
    // (all coins together, in USD at each close's price) reaches this % of
    // the day's starting value. Open positions keep their exchange-side
    // stops/targets either way.
    DAILY_LOSS_LIMIT_PCT: 20,
  },

  // Phone alerts through the ntfy app (src/notify.js). Subscribe to this
  // topic in ntfy; NTFY_TOPIC in .env overrides it, NTFY_TOPIC=off disables.
  NOTIFY: {
    SERVER: 'https://ntfy.sh/',
    NTFY_TOPIC: 'inversbot-' + 'q7m2xk4v9pzt',
    CLICK_URL: 'https://alicetin1905-ux.github.io/inversBot/',
    // Daily summary: sent by the first hourly run at/after this hour, in the
    // running Mac's local time.
    DAILY_SUMMARY_HOUR: 8,
    // Status push (open trades with live P&L, equity, free slots), sent at
    // low priority (quiet). false turns it off.
    HOURLY_STATUS: true,
    // ...only on the run right after every Nth UTC hour — 4 = after each 4H
    // close (00/04/08/12/16/20 UTC), in step with the 4H signals. 1 = hourly.
    STATUS_EVERY_H: 4,
    // Watchdog (GitHub Actions, scripts/watchdog.js): alert when the bot's
    // last hourly run is older than this, repeat every REPEAT_H while it stays down.
    WATCHDOG_MAX_AGE_MIN: 130,
    WATCHDOG_REPEAT_H: 6,
  },
};

// control/settings.json overrides (validated; see src/settings.js).
const settings = require('./src/settings').load(config);
config.SETTINGS_APPLIED = settings.applied;
config.SETTINGS_ERRORS = settings.errors;
config.SETTINGS_DEFAULTS = settings.defaults;
