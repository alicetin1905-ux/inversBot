#!/usr/bin/env node
// InversBot backtest: replays the live rules on OKX history, in COINS.
//
//   node scripts/backtest.js                  last 365 days, live settings
//   node scripts/backtest.js --days 730
//   node scripts/backtest.js --end-days 365   a window that ends a year ago
//
// What it replays, as the live bot does (src/strategy.js, src/inverse.js):
//   - 4H ATLAS score on each coin's USDT perp (SOLUSD -> SOL-USDT-SWAP on
//     OKX), GoldenRatio/CRUCIBLE levels, fib / chase / ADX gates, BTC filter,
//     one trade per signal, strongest |score| first, slot limits;
//   - pullback limit entry (LIMIT_ENTRY_ATR x ATR better, LIMIT_ENTRY_HOURS),
//     T1/T2/T3 at TARGETS_R, breakeven after T1, stop to T1 after T2, flip exit;
//   - every coin its own balance, in that coin: START_USD_PER_COIN worth at
//     the window's first price, then only its own P&L and fees (in the coin);
//   - sizing with RISK_PCT of RISK_BASE, MAX_COIN_RISK_PCT, MARGIN_PCT, $5 minimum.
// Stops and targets are replayed on 1H candles, the stop first when a candle
// touches both (worst case). Limit entries and targets pay maker, stops and
// flips taker.
//
// Not in it: funding (paid in the coin, a few % a year either way), the
// live-only order-flow inputs of the score (funding, OI, long/short, book,
// tape — 19 of its 114 points of weight), the daily loss limit, and liquidation
// (a 10x position's stop sits far before it). The inverse contract is
// assumed to trade at the USDT perp's price.
//
// Output: a table on stdout and backtest/REPORT.md.
'use strict';

const fs = require('fs');
const path = require('path');
const config = require('../config');
require('../src/settings').load(config); // the live control/settings.json
const atlasScore = require('../src/atlasScore');
const strategy = require('../src/strategy');
const { sizeFor } = require('../src/risk');
const inverse = require('../src/inverse');
const { splitTargets } = require('../src/exchange');
const { coinOf, dataSymbol } = require('../src/symbols');
const okx = require('../src/okx');

const ROOT = path.join(__dirname, '..');
const CACHE = path.join(ROOT, 'backtest', 'cache');
const OUT = path.join(ROOT, 'backtest');
const HOUR = 3600000, DAY = 24 * HOUR;
const LOOKBACK = 400;
const FEES = { taker: 0.00055, maker: 0.0002 };

const args = process.argv.slice(2);
const arg = (k, d) => (args.includes(k) ? +args[args.indexOf(k) + 1] : d);
const DAYS = arg('--days', 365);
const END_AGO = arg('--end-days', 0);

/* ---------------- data ---------------- */

async function fetchHistory(symbol, fromMs) {
  fs.mkdirSync(CACHE, { recursive: true });
  const file = path.join(CACHE, `${symbol}-1H.json`);
  let rows = [];
  try { rows = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { /* no cache yet */ }
  const have = new Set(rows.map(r => r.t));
  const oldest = () => (rows.length ? rows.reduce((m, r) => Math.min(m, r.t), Infinity) : Infinity);
  const instId = okx.instId(symbol);
  let after = '';
  for (let page = 0; page < 1500; page++) {
    const url = `https://www.okx.com/api/v5/market/history-candles?instId=${instId}&bar=1H&limit=100${after ? '&after=' + after : ''}`;
    const d = await (await fetch(url)).json();
    if (d.code !== '0') throw new Error(`${symbol}: ${d.msg}`);
    if (!d.data.length) break;
    let fresh = 0;
    for (const k of d.data) {
      const t = +k[0];
      if (k[8] !== '1') continue; // still-forming candle
      if (!have.has(t)) { rows.push({ t, o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[6] }); have.add(t); fresh++; }
    }
    after = d.data[d.data.length - 1][0];
    if (+after <= fromMs) break;
    if (!fresh) {
      if (oldest() <= fromMs) break;
      after = String(oldest());
    }
    await new Promise(r => setTimeout(r, 120)); // OKX rate limit
  }
  rows.sort((a, b) => a.t - b.t);
  fs.writeFileSync(file, JSON.stringify(rows));
  return rows;
}

// UTC-aligned 4H candles from 1H candles; incomplete buckets are dropped.
function to4h(h1) {
  const out = [];
  for (let i = 0; i + 3 < h1.length; i++) {
    const c = h1[i];
    if (c.t % (4 * HOUR) !== 0 || h1[i + 3].t !== c.t + 3 * HOUR) continue;
    const g = h1.slice(i, i + 4);
    out.push({ t: c.t, o: g[0].o, h: Math.max(...g.map(x => x.h)), l: Math.min(...g.map(x => x.l)), c: g[3].c, v: g.reduce((a, x) => a + x.v, 0) });
  }
  return out;
}

// UTC days from 4H candles: day start -> { t, o, h, l, c }. Only full days.
function toDays(h4) {
  const g = new Map();
  for (const c of h4) { const d = c.t - (c.t % DAY); if (!g.has(d)) g.set(d, []); g.get(d).push(c); }
  const out = new Map();
  for (const [d, cs] of g) if (cs.length === 6) out.set(d, { t: d, o: cs[0].o, h: Math.max(...cs.map(x => x.h)), l: Math.min(...cs.map(x => x.l)), c: cs[5].c });
  return out;
}

/* ---------------- signals ---------------- */

// Per closed 4H candle: score, bias, ATR, whether the live entry gates pass,
// and the refined stop/targets as ratios of the entry. Keyed by the open time
// of the candle's last 1H candle (when the signal becomes actionable).
// The daily pivot reads the last closed UTC day at the candle's close, as
// live does (Bybit's daily candles). dayPivot: false leaves it out.
function signals(symbol, h4, fromMs, { dayPivot = true } = {}) {
  const days = dayPivot ? toDays(h4) : null;
  const flipStore = {};
  const out = new Map();
  for (let i = 221; i < h4.length - 1; i++) {
    const closed = h4.slice(Math.max(0, i - LOOKBACK + 1), i + 1);
    const withForming = closed.concat([h4[i + 1]]); // analyse() drops the last (forming) bar
    const candles = { [config.ENTRY_TF]: withForming };
    if (dayPivot) {
      const closeAt = h4[i].t + 4 * HOUR, prev = days.get(closeAt - (closeAt % DAY) - DAY);
      if (prev) candles.D = [prev, prev, h4[i]]; // analyse() reads the second last: the closed day before the forming one
    }
    let analysis;
    try {
      analysis = atlasScore.analyse({
        symbol, candles, ticker: null, oi: [], ratio: null, book: null, tape: null,
        entryTf: config.ENTRY_TF, mtfTfs: [], flipStore, account: 1000, riskPct: 10, leverage: 10,
        scoreThreshold: config.SCORE_THRESHOLD, scoreMode: config.SCORE_MODE || 'classic',
      });
    } catch (err) { continue; }
    if (!analysis) continue;
    const at = h4[i].t + 3 * HOUR;
    if (at < fromMs) continue;
    const rec = { t: at, close: h4[i].c, score: analysis.score, bias: analysis.bias, atr: analysis.atr };
    if (analysis.bias !== 0 && analysis.plan) {
      const data = { candles: { [config.ENTRY_TF]: withForming } };
      const gate = strategy.entryFilters({ symbol, data, analysis });
      const plan = sizeFor({ symbol, equity: 1000, bias: analysis.bias, entry: analysis.plan.entry, stop: analysis.plan.stop, leverage: 10, marginPct: 10 });
      const opened = strategy.openEntry({ symbol, data, analysis, plan, fibCheck: gate.fibCheck || { impulse: null } });
      if (opened.position) {
        const p = opened.position, e = p.entry;
        rec.ok = gate.ok;
        rec.gate = gate.code || null;
        rec.ratio = { stop: p.stop / e, t1: p.t1 / e, t2: p.t2 / e, t3: p.t3 / e };
      }
    }
    out.set(at, rec);
  }
  return out;
}

/* ---------------- simulation, in coins ---------------- */

function liveRules() {
  const P = config.PORTFOLIO;
  return {
    startUsd: P.START_USD_PER_COIN, riskPct: P.RISK_PCT, riskBase: P.RISK_BASE || 'coin', maxCoinRiskPct: P.MAX_COIN_RISK_PCT,
    marginPct: P.MARGIN_PCT, leverage: P.LEVERAGE, maxOpen: P.MAX_OPEN_POSITIONS, maxSameDir: P.MAX_SAME_DIRECTION,
    maxNewPerCandle: P.MAX_NEW_PER_CANDLE, minScore: config.ENTRY_MIN_SCORE, minScoreBySymbol: config.ENTRY_MIN_SCORE_BY_SYMBOL || {},
    split: config.TARGET_SPLIT, breakevenAfter: config.BREAKEVEN_AFTER || 't1', beBufferPct: config.BREAKEVEN_BUFFER_PCT || 0,
    lockT1AfterT2: !!config.LOCK_T1_AFTER_T2, flipExit: config.FLIP_EXIT !== false, btcFilter: config.BTC_FILTER !== false, shortOnly: !!config.SHORT_ONLY,
    limit: config.LIMIT_ENTRY_ATR > 0 ? { atr: config.LIMIT_ENTRY_ATR, hours: config.LIMIT_ENTRY_HOURS || 4 } : null,
  };
}

function simulate(series, symbols, times, rules) {
  const R = { ...liveRules(), ...rules };
  const INST = { qtyStep: 1, minOrderQty: 1 };
  const idx = Object.fromEntries(symbols.map(s => [s, new Map(series[s].h1.map((c, i) => [c.t, i]))]));
  const last = {};    // symbol -> last close seen
  const coins = {};   // coin -> { start, balance, startPrice }
  const open = {}, pending = {}, used = {};
  const trades = [];
  let missed = 0, peakRatio = 1, maxDD = 0, peakUsd = 0, maxDDUsd = 0;
  const priceOf = (s) => last[s];

  const usedMargin = (coin) => Object.values(open).filter(p => p.coin === coin).reduce((a, p) => a + p.margin * p.qtyRem / p.qty, 0)
    + Object.values(pending).filter(o => o.coin === coin).reduce((a, o) => a + o.margin, 0);
  const totalUsd = () => Object.entries(coins).reduce((a, [c, b]) => a + b.balance * (priceOf(c + 'USD') || b.startPrice), 0);

  function fill(p, qty, price, reason, fee, t) {
    const pnl = inverse.pnl(p.bias, qty, p.entry, price) - qty / price * fee;
    p.pnl += pnl; p.pnlUsd += pnl * price; coins[p.coin].balance += pnl; p.qtyRem -= qty; p.exits.push(reason);
    if (p.qtyRem <= 0) {
      trades.push({ symbol: p.symbol, coin: p.coin, bias: p.bias, score: p.score, openedAt: p.openedAt, closedAt: t, pnl: p.pnl, pnlUsd: p.pnlUsd,
        pnlPct: p.pnl / p.balAtOpen * 100, exit: reason, path: p.exits.join(' > ') });
      delete open[p.symbol];
    }
  }

  function manage(p, c, t) {
    if (p.bias === 1 ? c.l <= p.stop : c.h >= p.stop) {
      fill(p, p.qtyRem, p.stop, p.lockedT1 ? 'T1-lock stop' : p.breakeven ? 'breakeven stop' : 'stop', FEES.taker, t);
      return;
    }
    for (const k of ['t1', 't2', 't3']) {
      if (p.filled[k]) continue;
      if (!(p.bias === 1 ? c.h >= p[k] : c.l <= p[k])) break;
      p.filled[k] = true;
      // a slice folded into the next target (under $5) has no order, but reaching it still moves the stop
      if (k === 't3' || p.q[k]) fill(p, k === 't3' ? p.qtyRem : Math.min(p.q[k], p.qtyRem), p[k], k.toUpperCase(), FEES.maker, t);
      if (!open[p.symbol]) return;
      if (k === R.breakevenAfter) { p.stop = p.entry * (1 + p.bias * R.beBufferPct / 100); p.breakeven = true; }
      if (k === 't2' && R.lockT1AfterT2) { p.stop = p.t1; p.lockedT1 = true; p.breakeven = false; }
    }
  }

  function openPos(s, o, entry, t, fee) {
    const coin = coinOf(s), r = o.sig.ratio;
    const [q1, q2, q3] = splitTargets(o.qty, INST);
    const feeCoin = o.qty / entry * fee;
    coins[coin].balance -= feeCoin;
    open[s] = {
      symbol: s, coin, bias: o.sig.bias, score: o.sig.score, entry, stop: entry * r.stop, t1: entry * r.t1, t2: entry * r.t2, t3: entry * r.t3,
      qty: o.qty, qtyRem: o.qty, q: { t1: q1, t2: q2, t3: q3 }, margin: o.qty / entry / R.leverage,
      pnl: -feeCoin, pnlUsd: -feeCoin * entry, filled: {}, breakeven: false, lockedT1: false, openedAt: t, exits: [], balAtOpen: coins[coin].balance + feeCoin,
    };
  }

  for (const t of times) {
    for (const s of symbols) { const i = idx[s].get(t); if (i != null) last[s] = series[s].h1[i].c; }
    // every coin starts at startUsd worth of itself, at its first price in the window
    for (const s of symbols) {
      const coin = coinOf(s);
      if (!coins[coin] && last[s] > 0) coins[coin] = { start: R.startUsd / last[s], balance: R.startUsd / last[s], startPrice: last[s] };
    }

    // 1) resting limit entries
    for (const [s, o] of Object.entries(pending)) {
      const i = idx[s].get(t);
      if (i == null) continue;
      const c = series[s].h1[i];
      if (o.sig.bias === 1 ? c.l <= o.price : c.h >= o.price) {
        delete pending[s];
        openPos(s, o, o.price, t, FEES.maker);
        manage(open[s], c, t);
      } else if (t >= o.expires) { delete pending[s]; missed++; }
    }

    // 2) exits
    for (const p of Object.values(open)) {
      const i = idx[p.symbol].get(t);
      if (i == null || t <= p.openedAt) continue;
      manage(p, series[p.symbol].h1[i], t);
      if (!open[p.symbol]) continue;
      const sig = series[p.symbol].sig.get(t);
      if (R.flipExit && sig && sig.bias !== 0 && sig.bias !== p.bias) fill(p, p.qtyRem, series[p.symbol].h1[i].c, 'signal flip', FEES.taker, t);
    }

    // 3) one trade per signal
    for (const s of symbols) {
      const sig = series[s].sig.get(t), m = used[s];
      if (sig && m && sig.bias !== m.bias) m.reset = true;
      if (m && m.reset && !open[s] && !pending[s]) delete used[s];
    }

    // 4) new entries, strongest |score| first
    const btc = series.BTCUSD && series.BTCUSD.sig.get(t);
    const cands = [];
    for (const s of symbols) {
      if (open[s] || pending[s]) continue;
      const sig = series[s].sig.get(t);
      if (!sig || sig.bias === 0 || !sig.ratio || !sig.ok) continue;
      if (Math.abs(sig.score) < (R.minScoreBySymbol[s] ?? R.minScore)) continue;
      if (R.shortOnly && sig.bias === 1) continue;
      if (used[s] && !used[s].reset && used[s].bias === sig.bias) continue;
      if (R.btcFilter && s !== 'BTCUSD' && btc && btc.bias === -sig.bias) continue;
      cands.push({ s, sig });
    }
    cands.sort((a, b) => Math.abs(b.sig.score) - Math.abs(a.sig.score));
    let newNow = 0;
    for (const { s, sig } of cands) {
      const busy = [...Object.values(open), ...Object.values(pending).map(o => o.sig)];
      if (busy.length >= R.maxOpen) break;
      if (R.maxSameDir != null && busy.filter(p => p.bias === sig.bias).length >= R.maxSameDir) continue;
      if (R.maxNewPerCandle && newNow >= R.maxNewPerCandle) break;
      const coin = coinOf(s), bal = coins[coin];
      if (!bal || !(bal.balance > 0)) continue;
      const price = R.limit ? sig.close - sig.bias * R.limit.atr * sig.atr : sig.close;
      const riskBalance = R.riskBase === 'total' ? totalUsd() / price : bal.balance;
      const qty = Math.floor(inverse.contractsFor({ balance: bal.balance, riskBalance, price, stopRatio: sig.ratio.stop, riskPct: R.riskPct,
        marginPct: R.marginPct, leverage: R.leverage, maxCoinRiskPct: R.maxCoinRiskPct }) + 1e-9);
      if (qty < 5) continue;                                     // Bybit's $5 minimum
      const margin = qty / price / R.leverage;
      if (bal.balance - usedMargin(coin) < margin * 0.99) continue; // full-size trades only
      used[s] = { bias: sig.bias, reset: false };
      const o = { sig, qty, coin, margin };
      if (R.limit) pending[s] = { ...o, price, expires: t + R.limit.hours * HOUR };
      else openPos(s, o, sig.close, t, FEES.taker);
      newNow++;
    }

    // equity: coins (with open P&L) at this hour's prices, vs just holding the start coins
    let usd = 0, held = 0;
    for (const [c, b] of Object.entries(coins)) {
      const px = priceOf(c + 'USD') || b.startPrice;
      let bal = b.balance;
      const p = open[c + 'USD'];
      if (p) bal += inverse.pnl(p.bias, p.qtyRem, p.entry, px);
      usd += bal * px; held += b.start * px;
    }
    if (held > 0) {
      const ratio = usd / held;
      if (ratio > peakRatio) peakRatio = ratio;
      maxDD = Math.max(maxDD, 1 - ratio / peakRatio);
      if (usd > peakUsd) peakUsd = usd;
      if (peakUsd > 0) maxDDUsd = Math.max(maxDDUsd, 1 - usd / peakUsd);
    }
  }

  // close what's still open at the last price (marked, not traded)
  for (const p of Object.values(open)) {
    const px = priceOf(p.symbol);
    coins[p.coin].balance += inverse.pnl(p.bias, p.qtyRem, p.entry, px);
  }
  const wins = trades.filter(x => x.pnlUsd > 0), losses = trades.filter(x => x.pnlUsd <= 0);
  const gw = wins.reduce((a, x) => a + x.pnlUsd, 0), gl = -losses.reduce((a, x) => a + x.pnlUsd, 0);
  let usd = 0, held = 0;
  const byCoin = {};
  for (const [c, b] of Object.entries(coins)) {
    const px = priceOf(c + 'USD') || b.startPrice;
    usd += b.balance * px; held += b.start * px;
    const tr = trades.filter(x => x.coin === c);
    byCoin[c] = { start: b.start, end: b.balance, pct: (b.balance / b.start - 1) * 100, trades: tr.length, wins: tr.filter(x => x.pnl > 0).length, startPrice: b.startPrice, endPrice: px };
  }
  return {
    trades: trades.length, winRate: trades.length ? wins.length / trades.length : 0, profitFactor: gl ? gw / gl : null,
    coinsPct: (usd / held - 1) * 100, usd, held, startUsd: R.startUsd * Object.keys(coins).length,
    maxDDPct: maxDD * 100, maxDDUsdPct: maxDDUsd * 100, missed, stillOpen: Object.keys(open).length, byCoin, tradeList: trades,
    worstTradePct: trades.reduce((m, x) => Math.min(m, x.pnlPct), 0),
  };
}

/* ---------------- report ---------------- */

const f0 = (x) => Math.round(x).toLocaleString('en-US');
const pct = (x) => (x >= 0 ? '+' : '') + x.toFixed(1) + '%';
const amt = (x) => { const a = Math.abs(x); return (+x).toFixed(a >= 1000 ? 0 : a >= 10 ? 2 : a >= 1 ? 3 : 5); };

async function main() {
  const symbols = config.SYMBOLS.slice();
  // The BTC filter needs BTC's signal even when BTCUSD itself isn't traded.
  if (!symbols.includes('BTCUSD') && config.BTC_FILTER !== false) symbols.unshift('BTCUSD');
  const now = Date.now() - END_AGO * 24 * HOUR;
  const start = now - DAYS * 24 * HOUR;
  const from = start - (LOOKBACK * 4 + 48) * HOUR;
  const series = {};
  const skipped = [];
  for (const s of symbols.slice()) {
    process.stderr.write(`fetching ${dataSymbol(s)}… `);
    let h1;
    try { h1 = (await fetchHistory(dataSymbol(s), from)).filter(c => c.t >= from && c.t < now); } catch (err) {
      process.stderr.write(`skipped (${err.message})\n`); skipped.push(s); symbols.splice(symbols.indexOf(s), 1); continue;
    }
    process.stderr.write(`${h1.length} 1H candles\n`);
    series[s] = { h1 };
  }
  for (const s of symbols) {
    process.stderr.write(`scoring ${s}…\n`);
    series[s].sig = signals(s, to4h(series[s].h1), start);
  }
  const traded = symbols.filter(s => config.SYMBOLS.includes(s));
  const times = [...new Set(symbols.flatMap(s => series[s].h1.map(c => c.t)))].filter(t => t >= start && t < now).sort((a, b) => a - b);

  const P = config.PORTFOLIO;
  const live = `${P.RISK_PCT}% of ${P.RISK_BASE === 'total' ? 'all coins' : 'the coin'}${P.MAX_COIN_RISK_PCT ? `, max ${P.MAX_COIN_RISK_PCT}% of the coin` : ''}, margin ≤ ${P.MARGIN_PCT}%`;
  const VARIANTS = [
    ['LIVE: ' + live, {}],
    ['1% of all coins, no per-coin cap', { riskBase: 'total', riskPct: 1, maxCoinRiskPct: null, marginPct: 90 }],
    ['2.5% of the coin, margin ≤ 25% (first setup)', { riskBase: 'coin', riskPct: 2.5, maxCoinRiskPct: null, marginPct: 25 }],
    ['live, no BTC filter', { btcFilter: false }],
    ['live, market entries (no pullback limit)', { limit: null }],
  ];
  const results = VARIANTS.map(([name, rules]) => ({ name, r: simulate(series, traded, times, rules) }));

  const d = (t) => new Date(t).toISOString().slice(0, 10);
  const lines = [];
  lines.push(`InversBot backtest · ${d(start)} → ${d(now)} (${DAYS} days) · ${traded.length} coins traded${traded.includes('BTCUSD') ? '' : ' (BTC only as the filter)'} · $${P.START_USD_PER_COIN} per coin at the start`);
  if (skipped.length) lines.push(`no OKX history: ${skipped.join(', ')}`);
  lines.push('');
  lines.push('"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).');
  lines.push('worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).');
  lines.push('');
  lines.push('variant'.padEnd(52) + 'trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade');
  for (const { name, r } of results) {
    lines.push(name.slice(0, 51).padEnd(52) + String(r.trades).padStart(6) + (r.winRate * 100).toFixed(0).padStart(6) + '%'
      + (r.profitFactor == null ? '   —' : r.profitFactor.toFixed(2)).padStart(6) + pct(r.coinsPct).padStart(8)
      + ('-' + r.maxDDPct.toFixed(1) + '%').padStart(13) + f0(r.usd).padStart(8) + f0(r.held).padStart(9)
      + ('-' + r.maxDDUsdPct.toFixed(0) + '%').padStart(9) + pct(r.worstTradePct).padStart(12));
  }
  // Per calendar year: every coin starts fresh at $startUsd worth on 1 January
  // (or at its first candle), so one year's result doesn't carry into the next.
  const years = [];
  for (let y = new Date(start).getUTCFullYear(); y <= new Date(now - 1).getUTCFullYear(); y++) years.push(y);
  if (years.length > 1) {
    const YEAR_VARIANTS = [
      ['LIVE', {}],
      ['2.5% of the coin, margin ≤ 25% (first setup)', { riskBase: 'coin', riskPct: 2.5, maxCoinRiskPct: null, marginPct: 25 }],
      ['live, min score 70', { minScore: 70 }],
      ['live, min score 75', { minScore: 75 }],
      ['live, no BTC filter', { btcFilter: false }],
    ];
    lines.push('');
    lines.push('Per calendar year, every coin fresh at $' + P.START_USD_PER_COIN + ' on 1 Jan: in coins vs holding (PF) · trades');
    lines.push('variant'.padEnd(46) + years.map(y => String(y).padStart(19)).join('') + '   years +');
    for (const [name, rules] of YEAR_VARIANTS) {
      let row = name.padEnd(46), plus = 0;
      for (const y of years) {
        const a = Math.max(start, Date.UTC(y, 0, 1)), b = Math.min(now, Date.UTC(y + 1, 0, 1));
        const r = simulate(series, traded, times.filter(t => t >= a && t < b), rules);
        if (r.coinsPct > 0) plus++;
        row += (pct(r.coinsPct) + ' (' + (r.profitFactor == null ? '—' : r.profitFactor.toFixed(2)) + ') ' + r.trades).padStart(19);
      }
      lines.push(row + `   ${plus}/${years.length}`);
    }
  }

  const L = results[0].r;
  lines.push('');
  lines.push('Per coin (live settings) — balance in the coin itself:');
  lines.push('coin'.padEnd(6) + 'start'.padStart(14) + 'end'.padStart(14) + '   in coins  trades  wins   price then → now');
  for (const [c, b] of Object.entries(L.byCoin).sort((a, b) => b[1].pct - a[1].pct)) {
    lines.push(c.padEnd(6) + amt(b.start).padStart(14) + amt(b.end).padStart(14) + pct(b.pct).padStart(11) + String(b.trades).padStart(8)
      + String(b.wins).padStart(6) + `   ${amt(b.startPrice)} → ${amt(b.endPrice)}`);
  }
  lines.push('');
  lines.push(`Missed limit entries (never filled): ${L.missed} · still open at the end (marked at the last price): ${L.stillOpen}`);
  lines.push('Not included: funding (in the coin), the live order-flow part of the score (~17%), the daily loss limit.');
  const text = lines.join('\n');
  console.log(text);
  if (!END_AGO) {
    fs.writeFileSync(path.join(OUT, 'REPORT.md'), `# InversBot backtest\n\nGenerated ${new Date().toISOString().slice(0, 16)}Z by \`node scripts/backtest.js --days ${DAYS}\`.\n\n\`\`\`\n${text}\n\`\`\`\n`);
  }
}

if (require.main === module) main().catch((err) => { console.error(err); process.exit(1); });
module.exports = { simulate, signals, to4h, toDays };
