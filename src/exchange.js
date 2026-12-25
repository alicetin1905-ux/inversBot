// Exchange executor — turns the strategy's decisions into real orders on
// Bybit INVERSE perpetuals (coin-margined) on a Demo Trading account (see
// bybit.js). Every coin trades out of its own balance, counted in the coin
// itself (st.account.coins.SOL.balance for SOLUSD); P&L, fees and funding
// are booked in that coin. Sizes are in USD contracts (1 contract = 1 USD).
//
// Per run:
//   1. Reconcile every tracked position with the exchange: record realized
//      fills (closed-pnl, net of fees), detect T1/T2 fills from the shrinking
//      position size, move the stop to breakeven after T1, close on a signal
//      flip, and forget positions the exchange has fully closed.
//   2. Open new positions into free slots (strongest |score| first): sized so
//      the stop loses RISK_PCT % of that coin's balance (max MARGIN_PCT % of it
//      as margin), market entry with the stop attached, then reduce-only
//      limit orders for T1/T2/T3.
//      With LIMIT_ENTRY_ATR set, the entry is a resting limit order that much
//      better than the price instead (pullback entry); it holds a slot until
//      it fills (targets are placed then) or expires after LIMIT_ENTRY_HOURS.
//
// The stop and targets live ON the exchange, so they still work if this
// machine goes down between runs. The strategy's levels come from the coin's
// USDT perp candles; they're carried over to the inverse contract as %
// distances from its own fill price (the two prices differ slightly).
'use strict';

const config = require('../config');
const strategy = require('./strategy');
const { sizeFor } = require('./risk');
const inverse = require('./inverse');
const { coinOf } = require('./symbols');

const P = config.PORTFOLIO;
const DAY_MS = 86400000;

function floorStep(x, step) { return Math.floor(x / step + 1e-9) * step; }
// Decimals of a lot/tick step, also for steps JS prints as 1e-7.
function decimals(step) {
  const [m, e] = String(step).split('e-');
  return Math.min(20, (m.split('.')[1] || '').length + (e ? +e : 0));
}
function roundStep(x, step) { return +(Math.round(x / step) * step).toFixed(decimals(step)); }
function fixStep(x, step) { return +x.toFixed(decimals(step)); }

// Each coin's balance (in that coin): starts at START_USD_PER_COIN worth of
// the coin at the first price the bot sees, then moves only with realized
// P&L and funding. walletBase remembers what the Bybit wallet held of the
// coin at that moment (plus what --fund bought since), so the health check
// can compare the bot's books with the wallet even when the wallet holds more.
function sigRound(x, digits = 8) { return x > 0 ? +x.toPrecision(digits) : 0; }
function ensureCoins(st, wallet, marks, now = Date.now()) {
  const acc = st.account;
  acc.coins = acc.coins || {};
  const syms = new Set([...config.SYMBOLS, ...Object.keys(st.positions || {})]);
  for (const sym of syms) {
    const coin = coinOf(sym), mark = marks[sym];
    if (acc.coins[coin] || !(mark > 0)) continue;
    const start = sigRound(P.START_USD_PER_COIN / mark, 6);
    acc.coins[coin] = { balance: start, startingBalance: start, startPrice: mark, startedAt: now, walletBase: (wallet[coin] && wallet[coin].equity) || 0 };
  }
}

// What a new trade on this coin may be sized on: the bot's balance of the
// coin, never more than the Bybit wallet actually holds of it.
function sizingBase(st, wallet, coin) {
  const c = st.account.coins && st.account.coins[coin];
  if (!c) return 0;
  const w = wallet[coin];
  return Math.max(0, Math.min(c.balance, w ? w.equity : 0));
}

// Margin (in the coin) held by the bot's open positions on one coin.
function usedMargin(positions, coin = null) {
  return Object.values(positions)
    .filter(p => coin == null || coinOf(p.symbol) === coin)
    .reduce((s, p) => s + p.margin * (p.qtyRemaining / p.qtyTotal), 0);
}

// USD value of every coin balance at the latest mark prices.
function totalUsd(st) {
  const acc = st.account, prices = acc.prices || {};
  return Object.entries(acc.coins || {}).reduce((s, [coin, c]) => s + c.balance * (prices[coin + 'USD'] || c.startPrice || 0), 0);
}

// When this position's stop goes to entry: fixed at open (BREAKEVEN_AFTER);
// positions opened before the setting existed used 't1'.
function beAfter(pos) { return pos.beAfter || 't1'; }

function reasonFor(pos, orderId) {
  const o = pos.orders || {};
  const be = beAfter(pos);
  if (orderId && orderId === o.t1) return be === 't1' ? 'T1 hit, stop moved to breakeven' : 'T1 hit';
  if (orderId && orderId === o.t2) return config.LOCK_T1_AFTER_T2 ? 'T2 hit, stop moved to T1' : be === 't2' ? 'T2 hit, stop moved to breakeven' : 'T2 hit';
  if (orderId && orderId === o.t3) return 'T3 hit, position closed';
  if (orderId && orderId === o.close) return pos.closedBy === 'command' ? 'closed by close-all' : 'signal-flip';
  return pos.lockedT1 ? 'stop hit at T1 (locked after T2)' : pos.breakeven ? 'breakeven stop hit' : 'stop hit';
}

// Pulls closed-pnl records for one position since its last sync and appends
// any new ones to the trade log; returns the realized sum added.
// `until` (ms) and `skipIds` keep a closed position from claiming records
// that belong to a newer trade on the same coin.
async function recordFills(client, st, pos, events, { until = Infinity, skipIds = [] } = {}) {
  const seen = new Set([...st.seenOrderIds, ...skipIds]);
  // Bybit files a close under its order's creation time, and the stop rides on
  // the entry order — for a pullback limit that was placed up to
  // LIMIT_ENTRY_HOURS before the fill (seen live: XLM's final close, created
  // 2 min before the fill). So ask from well before the fill; which records
  // belong to this trade is still decided on their fill time below.
  const lookBack = ((config.LIMIT_ENTRY_HOURS || 4) + 1) * 3600000;
  let records = await client.getClosedPnl(pos.symbol, pos.openedAt - lookBack);
  // A close whose record didn't come back for that window (seen live: BLUR,
  // 5 Oct): ask again with Bybit's default last-7-days window.
  if (pos.closedDetectedAt && !records.some(r => r.at >= pos.openedAt - 60000 && r.at <= until && !seen.has(r.orderId))) {
    records = records.concat(await client.getClosedPnl(pos.symbol, null));
  }
  let added = 0;
  for (const r of records.sort((a, b) => a.at - b.at)) {
    if (seen.has(r.orderId) || r.at < pos.openedAt - 60000 || r.at > until) continue;
    seen.add(r.orderId);
    st.seenOrderIds.push(r.orderId);
    const reason = reasonFor(pos, r.orderId);
    const coin = coinOf(pos.symbol);
    st.trades.push({
      symbol: pos.symbol, coin, bias: pos.bias, entry: pos.entry, exit: r.exit, qty: r.qty, pnl: r.pnl,
      pnlUsd: r.exit > 0 ? r.pnl * r.exit : 0, // the coin P&L at the close's price, for USD totals
      reason, openedAt: pos.openedAt, closedAt: r.at, score: pos.score,
      // the trade's plan, for the dashboard's closed-positions list
      stop: pos.initialStop != null ? pos.initialStop : pos.stop, t1: pos.t1, t2: pos.t2, t3: pos.t3, qtyTotal: pos.qtyTotal,
    });
    events.push({ symbol: pos.symbol, type: /T[12] hit/.test(reason) ? 'partial' : 'exit', reason, pnl: r.pnl, coin, price: r.exit });
    const c = st.account.coins[coin] || (st.account.coins[coin] = { balance: 0, startingBalance: 0, startPrice: r.exit, startedAt: Date.now(), walletBase: 0 });
    c.balance += r.pnl;
    added += r.pnl;
  }
  if (st.seenOrderIds.length > 1000) st.seenOrderIds = st.seenOrderIds.slice(-1000);
  return added;
}

async function reconcile({ client, st, exPos, signals, events, now }) {
  // Positions closed earlier whose final closed-pnl record may have landed
  // late. Only records from around the close count, and never the orders of
  // a newer open trade on the same coin — otherwise that trade's target
  // fills get booked under the old trade (and mislabelled 'stop hit').
  const CLOSE_GRACE_MS = 5 * 60000;
  for (const [key, pos] of Object.entries(st.closing)) {
    const sym = pos.symbol || key; // a re-booked trade is keyed symbol:openedAt (see run.js rebook)
    const newer = st.positions[sym];
    await recordFills(client, st, pos, events, {
      until: pos.bookUntil || (pos.closedDetectedAt || now) + CLOSE_GRACE_MS,
      skipIds: newer && newer.orders ? Object.values(newer.orders) : [],
    });
    // Forget it a day after the close once its P&L is fully booked (closed
    // qty adds up to the position; a T1 partial alone doesn't count); one
    // still missing records is retried for up to 7 days.
    const fills = st.trades.filter(t => t.symbol === sym && t.openedAt === pos.openedAt);
    const bookedQty = fills.reduce((s, t) => s + (t.qty || 0), 0);
    const booked = fills.length > 0 && (!(pos.qtyTotal > 0) || bookedQty >= pos.qtyTotal * 0.999);
    if (now - pos.closedDetectedAt > (booked ? DAY_MS : 7 * DAY_MS)) delete st.closing[key];
  }

  for (const sym of Object.keys(st.positions)) {
    const pos = st.positions[sym];
    try {
      await recordFills(client, st, pos, events);
      const live = exPos[sym];

      if (!live || live.bias !== pos.bias) {
        await client.cancelAll(sym); // leftover reduce-only target orders
        pos.closedDetectedAt = now;
        toClosing(st, sym, pos);
        delete st.positions[sym];
        if (!events.some(e => e.symbol === sym && e.type === 'exit')) {
          events.push({ symbol: sym, type: 'exit', reason: 'closed on exchange (P&L record pending)', pnl: 0 });
        }
        continue;
      }

      pos.qtyRemaining = live.size;
      pos.markPrice = live.markPrice;         // Bybit's own live view, for the hourly status
      pos.unrealisedPnl = live.unrealisedPnl;
      const eps = pos.qtyTotal * 1e-6;
      if (!pos.filled.t1 && live.size <= pos.qtyTotal - pos.qtyT1 + eps) pos.filled.t1 = true;
      if (!pos.filled.t2 && pos.qtyT2 > 0 && live.size <= pos.qtyT3 + eps) pos.filled.t2 = true;

      const be = beAfter(pos);
      if (be !== 'off' && pos.filled[be] && !pos.breakeven) {
        try {
          // entry plus a small buffer into profit so fees are covered (BREAKEVEN_BUFFER_PCT)
          const raw = pos.entry * (1 + pos.bias * (config.BREAKEVEN_BUFFER_PCT || 0) / 100);
          const bePrice = pos.tickSize ? roundStep(raw, pos.tickSize) : raw;
          await client.setStopLoss(sym, bePrice);
          pos.stop = bePrice;
          pos.breakeven = true;
          events.push({ symbol: sym, type: 'info', reason: `${be.toUpperCase()} filled, exchange stop moved to breakeven` });
        } catch (err) {
          // Price already back through entry: a breakeven stop would have
          // triggered, so close what's left now.
          const id = await client.closeMarket({ symbol: sym, bias: pos.bias, qty: live.size });
          pos.orders = { ...pos.orders, close: id };
          pos.breakeven = true;
          events.push({ symbol: sym, type: 'info', reason: `couldn't move stop to breakeven (${err.message}) — closed at market` });
          await recordFills(client, st, pos, events);
          pos.closedDetectedAt = now;
          toClosing(st, sym, pos);
          delete st.positions[sym];
          delete exPos[sym];
          continue;
        }
      }

      // LOCK_T1_AFTER_T2: once T2 fills, the exchange stop goes up to T1 so
      // the last part of the trade can't give back more than T1's profit.
      // Applies to every open position, including ones opened before it was on.
      if (config.LOCK_T1_AFTER_T2 && pos.filled.t2 && !pos.lockedT1 && st.positions[sym]) {
        const lockPrice = pos.tickSize ? roundStep(pos.t1, pos.tickSize) : pos.t1;
        try {
          await client.setStopLoss(sym, lockPrice);
          pos.stop = lockPrice;
          pos.lockedT1 = true;
          events.push({ symbol: sym, type: 'info', reason: `T2 filled, exchange stop moved to T1 (${lockPrice})` });
        } catch (err) {
          const mark = live.markPrice;
          if (mark && (mark - lockPrice) * pos.bias <= 0) {
            // Price already back through T1: the locked stop would have hit — close the rest now.
            const id = await client.closeMarket({ symbol: sym, bias: pos.bias, qty: live.size });
            pos.orders = { ...pos.orders, close: id };
            pos.lockedT1 = true;
            events.push({ symbol: sym, type: 'info', reason: `couldn't move stop to T1 (${err.message}) — price is past T1, closed at market` });
            await recordFills(client, st, pos, events);
            pos.closedDetectedAt = now;
            toClosing(st, sym, pos);
            delete st.positions[sym];
            delete exPos[sym];
            continue;
          }
          events.push({ symbol: sym, type: 'error', reason: `couldn't move stop to T1 (${err.message}) — will retry next run` });
        }
      }

      const sig = signals[sym];
      if (config.FLIP_EXIT !== false && st.positions[sym] && sig && sig.analysis.bias !== 0 && sig.analysis.bias !== pos.bias) {
        await client.cancelAll(sym);
        const id = await client.closeMarket({ symbol: sym, bias: pos.bias, qty: live.size });
        pos.orders = { ...pos.orders, close: id };
        events.push({ symbol: sym, type: 'info', reason: 'score flipped against open position — closed at market' });
        await recordFills(client, st, pos, events);
        pos.closedDetectedAt = now;
        toClosing(st, sym, pos);
        delete st.positions[sym];
        delete exPos[sym];
      }
    } catch (err) {
      events.push({ symbol: sym, type: 'error', reason: err.message });
    }
  }
}

// Bybit refuses inverse orders worth under $5 (retCode 110094); 1 contract = $1.
const MIN_ORDER_USD = 5;
const minQty = (inst) => Math.max(inst.minOrderQty || 0, MIN_ORDER_USD);

// Splits qty into the T1/T2/T3 shares on the exchange's lot step; a slice
// below the minimum order size is folded into the next target, and a T3 that
// is still too small takes T2 and then T1 back.
function splitTargets(qty, inst) {
  const min = minQty(inst);
  const [a, b] = config.TARGET_SPLIT;
  let q1 = floorStep(qty * a, inst.qtyStep);
  let q2 = floorStep(qty * b, inst.qtyStep);
  let q3 = qty - q1 - q2;
  if (q1 < min) { q2 += q1; q1 = 0; }
  if (q2 < min) { q3 += q2; q2 = 0; }
  if (q3 < min) { q3 += q2; q2 = 0; }
  if (q3 < min) { q3 += q1; q1 = 0; }
  return [q1, q2, q3].map(q => fixStep(q, inst.qtyStep));
}

// Across all coins, in USD (each fill at its own close price).
function dailyLossHit(st, now) {
  const dayStart = Math.floor(now / DAY_MS) * DAY_MS;
  const today = st.trades.filter(t => t.closedAt >= dayStart).reduce((s, t) => s + (t.pnlUsd || 0), 0);
  const startOfDay = totalUsd(st) - today;
  return today < 0 && -today >= startOfDay * config.EXECUTION.DAILY_LOSS_LIMIT_PCT / 100;
}

// After an entry fills (market, or a pullback limit): place the T1/T2/T3
// reduce-only orders at the strategy's % distances from the real fill price
// and start tracking the position. ratios = { t1, t2, t3 } as fractions of entry.
async function trackPosition({ client, st, sym, bias, score, live, ratios, inst, stopLoss, orders, now, events, note }) {
  const entry = live.avgPrice;
  const tp = [ratios.t1, ratios.t2, ratios.t3].map(r => roundStep(entry * r, inst.tickSize));
  const [q1, q2, q3] = splitTargets(live.size, inst);
  const slices = [['t1', q1, tp[0]], ['t2', q2, tp[1]], ['t3', q3, tp[2]]];
  for (const [k, q, price] of slices) {
    if (q <= 0) continue;
    try {
      orders[k] = await client.placeTakeProfit({ symbol: sym, bias, qty: q, price });
    } catch (err) {
      events.push({ symbol: sym, type: 'error', reason: `${k.toUpperCase()} order failed (stop is still in place): ${err.message}` });
    }
  }
  const posMargin = inverse.margin(live.size, entry, P.LEVERAGE); // in the coin
  st.positions[sym] = {
    symbol: sym, coin: coinOf(sym), bias, entry, stop: stopLoss, initialStop: stopLoss,
    t1: tp[0], t2: tp[1], t3: tp[2],
    qtyTotal: live.size, qtyRemaining: live.size, qtyT1: q1, qtyT2: q2, qtyT3: q3,
    // margin / notional / riskAmt in the coin; qty in USD contracts
    margin: posMargin, notional: live.size / entry, riskAmt: inverse.lossAtStop(live.size, entry, stopLoss),
    filled: { t1: q1 === 0, t2: q2 === 0, t3: false }, breakeven: false, beAfter: config.BREAKEVEN_AFTER || 't1',
    openedAt: now, score, orders, tickSize: inst.tickSize,
    markPrice: live.markPrice || entry, unrealisedPnl: live.unrealisedPnl || 0,
  };
  events.push({
    symbol: sym, coin: coinOf(sym), type: 'enter', bias, score, entry, stop: stopLoss,
    t1: tp[0], t2: tp[1], t3: tp[2], qty: live.size, qtyT: [q1, q2, q3], margin: posMargin, riskAmt: st.positions[sym].riskAmt, note,
  });
  return posMargin;
}

// Resting pullback limit entries: once filled, set up the targets and track
// the position; past their expiry, cancel (a partly filled order keeps what
// filled); cancelled/rejected on the exchange, forget them.
async function processPending({ client, st, exPos, events, now }) {
  for (const [sym, o] of Object.entries(st.pending || {})) {
    try {
      const live = exPos[sym];
      const ord = await client.getOrder(sym, o.orderId);
      const status = ord ? ord.status : null;
      const resting = status === 'New' || status === 'PartiallyFilled' || status === 'Untriggered';
      if (resting && now < o.expiresAt) continue;
      if (resting) {
        try { await client.cancelOrder(sym, o.orderId); } catch (err) { /* filled or gone meanwhile */ }
      }
      if (live && live.bias === o.bias && !st.positions[sym]) {
        delete st.pending[sym];
        await trackPosition({
          client, st, sym, bias: o.bias, score: o.score, live, ratios: o.ratios, inst: o.inst,
          stopLoss: live.stopLoss || o.stopLoss, orders: { entry: o.orderId }, now, events,
          note: `limit entry filled (${o.price})${resting ? ' — partly, rest cancelled' : ''}`,
        });
        exPos[sym] = live;
        continue;
      }
      delete st.pending[sym];
      if (status === 'Filled') {
        // Filled and already closed again between two syncs: book it.
        const pos = { symbol: sym, bias: o.bias, entry: o.price, orders: { entry: o.orderId }, openedAt: o.placedAt, score: o.score, filled: {}, closedDetectedAt: now };
        toClosing(st, sym, pos);
        events.push({ symbol: sym, type: 'info', reason: 'limit entry filled and closed again before the next sync' });
      } else {
        events.push({ symbol: sym, type: 'expired', bias: o.bias, price: o.price,
          reason: resting ? `limit entry at ${o.price} not filled within ${config.LIMIT_ENTRY_HOURS}h — cancelled` : `limit entry order ${status || 'not found'} on Bybit — dropped` });
      }
    } catch (err) {
      events.push({ symbol: sym, type: 'error', reason: `pending entry: ${err.message}` });
    }
  }
}

// Moves a position into closing (awaiting its final records). An older trade
// on the same coin still waiting there is kept under symbol:openedAt so the
// new one doesn't overwrite it.
function toClosing(st, sym, pos) {
  const old = st.closing[sym];
  if (old && old.openedAt !== pos.openedAt) st.closing[sym + ':' + old.openedAt] = old;
  st.closing[sym] = pos;
}

function pendingMargin(st, coin) { return Object.values(st.pending || {}).filter(o => coinOf(o.symbol) === coin).reduce((s, o) => s + o.margin, 0); }

// Plan levels only: the strategy's sizer wants an account size, but only its
// entry/stop/target LEVELS are used here (as ratios of entry); the real size
// comes from the coin balance below.
const PLAN_EQUITY = 10000;

async function openEntries({ client, st, exPos, wallet, marks = {}, candidates, events, halt, now }) {
  if (!candidates.length) return;
  const block =
    halt ? 'trading halted (TRADEBOT_HALT) — no new entries'
      : dailyLossHit(st, now) ? `daily loss limit (${config.EXECUTION.DAILY_LOSS_LIMIT_PCT}%) reached — no new entries until 00:00 UTC`
        : null;
  if (block) {
    for (const c of candidates) events.push({ symbol: c.symbol, type: 'hold', reason: block, score: c.analysis.score });
    return;
  }

  // free coin per wallet, reduced as this run's entries take margin
  const available = Object.fromEntries(Object.entries(wallet).map(([c, w]) => [c, w.available]));
  // Trades opened since the current signal candle began (still open or already
  // closed) count toward MAX_NEW_PER_CANDLE — correlated alts tend to fire
  // together, so this spreads them out.
  const tfMs = config.ENTRY_TF === 'D' ? DAY_MS : +config.ENTRY_TF * 60000;
  const candleStart = Math.floor(now / tfMs) * tfMs;
  let newThisCandle = Object.values(st.positions).filter(p => p.openedAt >= candleStart).length
    + new Set(st.trades.filter(t => t.openedAt >= candleStart && !st.positions[t.symbol]).map(t => t.symbol + ':' + t.openedAt)).size;
  for (const c of candidates) {
    const sym = c.symbol;
    const hold = (reason) => events.push({ symbol: sym, type: 'hold', reason, score: c.analysis.score });
    try {
      if (exPos[sym]) { hold('a position is already open on the exchange for this coin'); continue; }
      if (st.pending[sym]) { hold('a limit entry order is already waiting for this coin'); continue; }
      if (P.MAX_NEW_PER_CANDLE != null && newThisCandle >= P.MAX_NEW_PER_CANDLE) {
        hold(`already ${newThisCandle} new trade${newThisCandle === 1 ? '' : 's'} on this candle (max ${P.MAX_NEW_PER_CANDLE})`);
        continue;
      }
      // waiting limit entries hold their slot like an open position
      const waiting = Object.values(st.pending).filter(o => !exPos[o.symbol]);
      if (Object.keys(exPos).length + waiting.length >= P.MAX_OPEN_POSITIONS) { hold(`all ${P.MAX_OPEN_POSITIONS} position slots in use`); continue; }
      const sameDir = Object.values(exPos).filter(p => p.bias === c.analysis.bias).length + waiting.filter(o => o.bias === c.analysis.bias).length;
      if (P.MAX_SAME_DIRECTION != null && sameDir >= P.MAX_SAME_DIRECTION) {
        hold(`already ${sameDir} ${c.analysis.bias === 1 ? 'longs' : 'shorts'} open (max ${P.MAX_SAME_DIRECTION} in one direction)`);
        continue;
      }

      const coin = coinOf(sym);
      const base = sizingBase(st, wallet, coin);
      if (!(base > 0)) {
        hold(st.account.coins && st.account.coins[coin]
          ? `no ${coin} in the Bybit wallet to margin ${sym} with — fund it (node src/run.js --fund, or the "fund" command)`
          : `no ${coin} balance set up yet (no Bybit price for ${sym})`);
        continue;
      }
      // Strategy levels (with GoldenRatio/CRUCIBLE refinement) as % of entry.
      const basePlan = sizeFor({
        symbol: sym, equity: PLAN_EQUITY, bias: c.analysis.bias, entry: c.analysis.plan.entry, stop: c.analysis.plan.stop,
        leverage: P.LEVERAGE, marginPct: 10,
      });
      const opened = strategy.openEntry({ symbol: sym, data: c.data, analysis: c.analysis, plan: basePlan, fibCheck: c.fibCheck });
      if (!opened.position) { hold(opened.reason); continue; }
      const lv = opened.position;
      const ratio = (x) => x / lv.entry;
      const stopRatio = ratio(lv.stop);

      const inst = await client.getInstrument(sym);
      const mark = marks[sym] > 0 ? marks[sym] : await client.getMarkPrice(sym);
      const bias = c.analysis.bias;
      // Pullback entry: a resting limit order LIMIT_ENTRY_ATR x ATR better than now.
      const atrFrac = c.analysis.atr > 0 && c.analysis.price > 0 ? c.analysis.atr / c.analysis.price : 0;
      const limit = config.LIMIT_ENTRY_ATR > 0 && atrFrac > 0;
      const price = limit ? roundStep(mark * (1 - bias * config.LIMIT_ENTRY_ATR * atrFrac), inst.tickSize) : mark;

      // Contracts so the stop loses RISK_PCT % of the coin balance — or of all
      // coins' value when RISK_BASE is "total" — capped by MARGIN_PCT of the coin.
      const riskBalance = P.RISK_BASE === 'total' ? totalUsd(st) / price : base;
      const contracts = inverse.contractsFor({ balance: base, riskBalance, price, stopRatio, riskPct: P.RISK_PCT, marginPct: P.MARGIN_PCT, leverage: P.LEVERAGE, maxCoinRiskPct: P.MAX_COIN_RISK_PCT });
      const qty = fixStep(floorStep(contracts, inst.qtyStep), inst.qtyStep);
      if (qty < minQty(inst) || qty <= 0) { hold(`size ${qty} contracts is below Bybit's minimum order ($${minQty(inst)})`); continue; }
      const margin = inverse.margin(qty, price, P.LEVERAGE);

      // Only full-size trades: if the coin's free balance can't fund this
      // trade's margin, wait instead of opening an odd, undersized position.
      const free = Math.min(base - usedMargin(st.positions, coin) - pendingMargin(st, coin), (available[coin] || 0) * 0.95);
      if (free < margin * 0.99) { hold(`not enough free ${coin} margin for a full trade (needs ${fmtCoin(margin)} ${coin}, ${fmtCoin(Math.max(0, free))} free)`); continue; }

      const stopLoss = roundStep(price * stopRatio, inst.tickSize);
      if ((stopLoss - price) * bias >= 0) { hold('stop would be on the wrong side of the Bybit price'); continue; }

      await client.setLeverage(sym, P.LEVERAGE);
      const ratios = { t1: ratio(lv.t1), t2: ratio(lv.t2), t3: ratio(lv.t3) };

      if (limit) {
        const orderId = await client.openLimit({ symbol: sym, bias, qty, price, stopLoss });
        const hours = config.LIMIT_ENTRY_HOURS || 4;
        st.pending[sym] = {
          symbol: sym, coin, bias, score: c.analysis.score, orderId, price, qty, stopLoss, ratios,
          inst, margin, placedAt: now, expiresAt: now + hours * 3600000,
        };
        available[coin] = (available[coin] || 0) - margin;
        newThisCandle++;
        events.push({ symbol: sym, coin, type: 'order', bias, score: c.analysis.score, price, mark, stop: stopLoss, qty, margin, hours });
        continue;
      }

      const entryId = await client.openMarket({ symbol: sym, bias, qty, stopLoss });
      const after = await client.getPositions();
      const live = after[sym];
      if (!live) { events.push({ symbol: sym, type: 'error', reason: `entry order ${entryId} sent but no position showed up` }); continue; }
      const posMargin = await trackPosition({ client, st, sym, bias, score: c.analysis.score, live, ratios, inst, stopLoss, orders: { entry: entryId }, now, events });
      exPos[sym] = live;
      available[coin] = (available[coin] || 0) - posMargin;
      newThisCandle++;
    } catch (err) {
      events.push({ symbol: sym, type: 'error', reason: err.message });
    }
  }
}

// Funding fees: every funding payment on the bot's coins since the account
// (re)started is added to that coin's balance (paid = negative, in the coin)
// and tallied in account.funding { bySymbol (coin), totalUsd } and on the
// open position. Tracking only; a failed lookup is retried next sync.
async function recordFunding(client, st, events, now) {
  if (!client.getFundingFees) return;
  const acc = st.account;
  if (!acc.fundingSince) acc.fundingSince = now;
  acc.funding = acc.funding || { totalUsd: 0, bySymbol: {} };
  let rows;
  try { rows = await client.getFundingFees(acc.fundingSince - 60000); acc.fundingError = null; } catch (err) {
    acc.fundingError = err.message;
    events.push({ symbol: '-', type: 'info', reason: `funding fees not read (${err.message}) — retrying next sync` });
    return;
  }
  const seen = new Set(st.seenOrderIds);
  const coins = config.ALL_SYMBOLS || config.SYMBOLS;
  for (const r of rows.sort((a, b) => a.at - b.at)) {
    const key = 'funding:' + r.id;
    if (!r.id || seen.has(key) || r.at < acc.fundingSince || !coins.includes(r.symbol) || !r.amount) continue;
    const c = acc.coins && acc.coins[coinOf(r.symbol)];
    if (!c) continue;
    seen.add(key);
    st.seenOrderIds.push(key);
    c.balance += r.amount;
    acc.funding.bySymbol[r.symbol] = (acc.funding.bySymbol[r.symbol] || 0) + r.amount;
    acc.funding.totalUsd = (acc.funding.totalUsd || 0) + r.amount * ((acc.prices || {})[r.symbol] || c.startPrice || 0);
    const pos = st.positions[r.symbol];
    // a late payment can belong to an earlier trade in the same coin
    if (pos && r.at >= pos.openedAt) pos.funding = (pos.funding || 0) + r.amount;
  }
}

// Wallet snapshot of the bot's coins, for the dashboard and the health check.
function walletSnapshot(wallet) {
  const out = {};
  for (const sym of config.ALL_SYMBOLS) {
    const w = wallet[coinOf(sym)];
    if (w) out[coinOf(sym)] = { balance: w.walletBalance, equity: w.equity, available: w.available, usdValue: w.usdValue };
  }
  // USDT is not traded, but the dashboard shows it as the wallet's reserve
  if (wallet.USDT) out.USDT = { balance: wallet.USDT.walletBalance, equity: wallet.USDT.equity, available: wallet.USDT.available, usdValue: wallet.USDT.usdValue };
  return out;
}

async function getMarks(client, events) {
  try { return await client.getMarkPrices(); } catch (err) {
    events.push({ symbol: '-', type: 'info', reason: `mark prices not read (${err.message})` });
    return {};
  }
}

async function runExchange({ client, st, signals, candidates, events, halt = false, now = Date.now() }) {
  const wallet = await client.getWallet();
  const marks = await getMarks(client, events);
  st.account.prices = { ...(st.account.prices || {}), ...Object.fromEntries(config.ALL_SYMBOLS.filter(s => marks[s] > 0).map(s => [s, marks[s]])) };
  ensureCoins(st, wallet, marks, now);
  const exPos = await client.getPositions();
  await reconcile({ client, st, exPos, signals, events, now });
  await recordFunding(client, st, events, now);
  if (!st.pending) st.pending = {};
  await processPending({ client, st, exPos, events, now });
  await openEntries({ client, st, exPos, wallet, marks, candidates, events, halt, now });
  st.account.wallet = walletSnapshot(wallet);
}

// Demo funding: inverse contracts are margined in their own coin, so each
// traded coin needs that coin in the wallet. Buys, with demo USDT on Bybit
// spot, whatever is missing when the wallet holds less than the bot's
// balance of the coin, up to that balance + FUND_BUFFER. Coins already held
// are left alone.
const FUND_BUFFER = 0.03;
async function fundCoins({ client, st, events, now = Date.now() }) {
  const wallet = await client.getWallet();
  const marks = await getMarks(client, events);
  st.account.prices = { ...(st.account.prices || {}), ...Object.fromEntries(config.ALL_SYMBOLS.filter(s => marks[s] > 0).map(s => [s, marks[s]])) };
  ensureCoins(st, wallet, marks, now);
  for (const sym of config.SYMBOLS) {
    const coin = coinOf(sym);
    const c = st.account.coins[coin];
    try {
      if (!c) { events.push({ symbol: sym, type: 'error', reason: `no Bybit price for ${sym} — ${coin} not funded` }); continue; }
      const have = wallet[coin] ? wallet[coin].equity : 0;
      // Top up only when the wallet holds less than the bot's balance; the
      // buffer is added to what is bought, not used as the trigger (the spot
      // fee leaves a fresh buy just under +3%, which would otherwise buy a
      // minimum-size top-up on every fund).
      const need = have >= c.balance ? 0 : c.balance * (1 + FUND_BUFFER) - have;
      if (need <= 0) { events.push({ symbol: sym, type: 'info', reason: `${coin}: wallet already holds ${fmtCoin(have)} (bot balance ${fmtCoin(c.balance)})` }); continue; }
      const spot = await client.getSpotInstrument(coin + 'USDT');
      const step = spot.basePrecision || 1e-8;
      let qty = Math.max(need, spot.minOrderQty || 0);
      if (spot.minOrderAmt && marks[sym] > 0) qty = Math.max(qty, (spot.minOrderAmt * 1.05) / marks[sym]);
      qty = fixStep(Math.ceil(qty / step - 1e-9) * step, step);
      await client.spotBuy({ symbol: coin + 'USDT', qty });
      c.walletBase = (c.walletBase || 0) + qty;
      events.push({ symbol: sym, type: 'info', reason: `${coin}: bought ${qty} on spot with USDT (wallet had ${fmtCoin(have)}, bot balance ${fmtCoin(c.balance)})` });
    } catch (err) {
      events.push({ symbol: sym, type: 'error', reason: `${coin} funding failed: ${err.message}` });
    }
  }
  st.account.wallet = walletSnapshot(await client.getWallet().catch(() => wallet));
}

// Coins taken off SYMBOLS: sell what the wallet holds of each for USDT on
// spot, at market, and drop the coin from the bot's books (kept in
// account.retired) so it no longer counts in the total that RISK_BASE
// "total" sizes on. A coin with an open position or limit order is left
// alone until that is gone. Errors leave the coin in place, to retry.
async function sellRemoved({ client, st, events, now = Date.now() }) {
  const acc = st.account;
  const wallet = await client.getWallet();
  const exPos = await client.getPositions();
  const marks = await getMarks(client, events);
  for (const coin of Object.keys(acc.coins || {})) {
    const sym = coin + 'USD';
    if (config.SYMBOLS.includes(sym)) continue;
    if (st.positions[sym] || (st.pending && st.pending[sym]) || exPos[sym]) {
      events.push({ symbol: sym, type: 'info', reason: `${coin}: still has a position or order — sold once it is closed` });
      continue;
    }
    try {
      const w = wallet[coin], have = w ? w.available : 0;
      const spot = await client.getSpotInstrument(coin + 'USDT');
      const step = spot.basePrecision || 1e-8;
      const qty = fixStep(Math.floor(have / step + 1e-9) * step, step);
      const price = marks[sym] || (acc.prices || {})[sym] || 0;
      const sellable = qty > 0 && qty >= (spot.minOrderQty || 0) && (!spot.minOrderAmt || !(price > 0) || qty * price >= spot.minOrderAmt);
      if (sellable) await client.spotSell({ symbol: coin + 'USDT', qty });
      acc.retired = acc.retired || {};
      acc.retired[coin] = { ...acc.coins[coin], retiredAt: now, soldQty: sellable ? qty : 0, soldPrice: price, soldUsd: sellable ? qty * price : 0 };
      delete acc.coins[coin];
      events.push({ symbol: sym, type: 'info', reason: sellable
        ? `${coin}: sold ${qty} on spot for ≈ $${(qty * price).toFixed(2)} USDT — off the books`
        : `${coin}: nothing to sell in the wallet (${fmtCoin(have)}) — off the books` });
    } catch (err) {
      events.push({ symbol: sym, type: 'error', reason: `${coin} sell failed: ${err.message}` });
    }
  }
  st.account.wallet = walletSnapshot(await client.getWallet().catch(() => wallet));
}

// Emergency flatten: cancel every order and market-close every position on
// the bot's coins, tracked or not.
async function closeAll({ client, st, events, now = Date.now() }) {
  const exPos = await client.getPositions();
  for (const sym of config.ALL_SYMBOLS || config.SYMBOLS) {
    try {
      const live = exPos[sym];
      try {
        await client.cancelAll(sym);
      } catch (err) {
        // A coin with nothing open (e.g. one the exchange doesn't list) must
        // not block a close-all / reset: note it and move on.
        if (!live) { events.push({ symbol: sym, type: 'info', reason: `no orders cancelled: ${err.message}` }); continue; }
        throw err;
      }
      if (st.pending) delete st.pending[sym]; // its limit order went with cancelAll
      if (!live) continue;
      const id = await client.closeMarket({ symbol: sym, bias: live.bias, qty: live.size });
      events.push({ symbol: sym, type: 'info', reason: `closed ${live.size} at market` });
      const pos = st.positions[sym];
      if (pos) {
        pos.orders = { ...pos.orders, close: id };
        pos.closedBy = 'command';
        pos.closedDetectedAt = now;
        toClosing(st, sym, pos);
        delete st.positions[sym];
      }
    } catch (err) {
      events.push({ symbol: sym, type: 'error', reason: err.message });
    }
  }
}

// Coin amounts with enough decimals to matter (0.00012345 BTC, 12.35 SOL).
function fmtCoin(x) {
  const a = Math.abs(x);
  if (!a) return '0';
  return (+x).toPrecision(a >= 1 ? Math.max(4, Math.floor(Math.log10(a)) + 3) : 4).replace(/\.?0+$/, '');
}

module.exports = { runExchange, closeAll, fundCoins, sellRemoved, ensureCoins, splitTargets, sizingBase, usedMargin, totalUsd, fmtCoin, dailyLossHit };
