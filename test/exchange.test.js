// Exercises the inverse-perp bot against an in-memory stand-in for Bybit, so
// the order flow and the coin accounting can be checked without network
// access or API keys.
'use strict';

// Tests run on config.js defaults, never on the live control/settings.json.
process.env.TRADEBOT_SETTINGS = 'off';
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const exchange = require('../src/exchange');
const inverse = require('../src/inverse');
const { sign, createClient } = require('../src/bybit');
const config = require('../config');

// Pin the money rules so changing config.js doesn't change what's tested.
Object.assign(config.PORTFOLIO, {
  START_USD_PER_COIN: 200, RISK_PCT: 2.5, MARGIN_PCT: 25, LEVERAGE: 10,
  MAX_OPEN_POSITIONS: 4, MAX_SAME_DIRECTION: null, MAX_NEW_PER_CANDLE: null,
});
config.SYMBOLS = ['BTCUSD', 'ETHUSD', 'SOLUSD', 'XRPUSD', 'DOGEUSD'];
config.ALL_SYMBOLS = config.SYMBOLS.slice();
config.TARGETS_R = null;                 // the plan's own 1R / 2R / 3R
config.TARGET_SPLIT = [0.4, 0.35, 0.25];
config.LOCK_T1_AFTER_T2 = false;
config.LIMIT_ENTRY_ATR = null;           // market entries unless a test turns pullback limits on

const INST = {
  BTCUSD: { qtyStep: 1, minOrderQty: 1, tickSize: 0.5 },
  ETHUSD: { qtyStep: 1, minOrderQty: 1, tickSize: 0.05 },
  SOLUSD: { qtyStep: 1, minOrderQty: 1, tickSize: 0.01 },
  XRPUSD: { qtyStep: 1, minOrderQty: 1, tickSize: 0.0001 },
  DOGEUSD: { qtyStep: 1, minOrderQty: 1, tickSize: 0.00001 },
};
const marks = { BTCUSD: 100000, ETHUSD: 4000, SOLUSD: 100, XRPUSD: 2.5, DOGEUSD: 0.25 };
const near = (a, b, eps = 1e-9) => Math.abs(a - b) <= eps;
const coin = (s) => s.replace(/USD$/, '');

// wallet: coins held per coin (default: $1000 worth of each, 5x the bot's start)
function fakeBybit({ wallet = null, marks: m = marks } = {}) {
  let seq = 0;
  const ex = {
    marks: { ...m }, positions: {}, orders: {}, closedPnl: [], calls: [], funding: [],
    wallet: wallet || Object.fromEntries(Object.entries(m).map(([s, p]) => [coin(s), 1000 / p])),
    id: () => 'o' + (++seq),
    book(symbol, orderId, qty, exit, at = Date.now()) {
      const p = ex.positions[symbol];
      ex.closedPnl.push({ symbol, orderId, qty, exit, pnl: inverse.pnl(p.bias, qty, p.avgPrice, exit), at });
    },
    // Test helpers: fill a resting TP order / hit the stop at its price.
    fillOrder(orderId, at = Date.now()) {
      const o = ex.orders[orderId];
      const p = ex.positions[o.symbol];
      const qty = Math.min(o.qty, p.size);
      ex.book(o.symbol, orderId, qty, o.price, at);
      p.size -= qty;
      delete ex.orders[orderId];
      if (p.size <= 0) delete ex.positions[o.symbol];
    },
    fillEntry(orderId, qty = null) {
      const o = ex.orders[orderId];
      const q = qty == null ? o.qty - o.filled : qty;
      o.filled += q;
      const p = ex.positions[o.symbol];
      if (p) p.size += q;
      else ex.positions[o.symbol] = { symbol: o.symbol, bias: o.bias, size: q, avgPrice: o.price, stopLoss: o.stopLoss, markPrice: o.price };
      o.status = o.filled >= o.qty ? 'Filled' : 'PartiallyFilled';
    },
    hitStop(symbol, at = Date.now()) {
      const p = ex.positions[symbol];
      ex.book(symbol, ex.id(), p.size, p.stopLoss, at);
      delete ex.positions[symbol];
    },
  };
  const client = {
    async getWallet() {
      const out = {};
      for (const [c, q] of Object.entries(ex.wallet)) {
        const im = Object.values(ex.positions).filter(p => coin(p.symbol) === c).reduce((s, p) => s + p.size / p.avgPrice / 10, 0);
        out[c] = { equity: q, walletBalance: q, available: q - im, usdValue: q * (ex.marks[c + 'USD'] || 0) };
      }
      return out;
    },
    async getMarkPrices() { return { ...ex.marks }; },
    async getPositions() { return JSON.parse(JSON.stringify(ex.positions)); },
    async getInstrument(s) { return INST[s]; },
    async getMarkPrice(s) { return ex.marks[s]; },
    async setLeverage(s, l) { ex.calls.push(['setLeverage', s, l]); },
    async openMarket({ symbol, bias, qty, stopLoss }) {
      ex.calls.push(['openMarket', symbol, bias, qty, stopLoss]);
      ex.positions[symbol] = { symbol, bias, size: qty, avgPrice: ex.marks[symbol], stopLoss, markPrice: ex.marks[symbol] };
      return ex.id();
    },
    async openLimit({ symbol, bias, qty, price, stopLoss }) {
      const id = ex.id();
      ex.orders[id] = { symbol, bias, qty, price, stopLoss, entry: true, filled: 0, status: 'New' };
      ex.calls.push(['openLimit', symbol, bias, qty, price, stopLoss]);
      return id;
    },
    async getOrder(symbol, orderId) {
      const o = ex.orders[orderId];
      return o ? { status: o.status, filledQty: o.filled } : null;
    },
    async cancelOrder(symbol, orderId) {
      const o = ex.orders[orderId];
      if (o && o.status !== 'Filled') o.status = 'Cancelled';
      ex.calls.push(['cancelOrder', symbol, orderId]);
    },
    async placeTakeProfit({ symbol, bias, qty, price }) {
      const id = ex.id();
      ex.orders[id] = { symbol, bias, qty, price };
      return id;
    },
    async setStopLoss(symbol, sl) {
      const p = ex.positions[symbol];
      if ((ex.marks[symbol] - sl) * p.bias <= 0) throw new Error('SL on wrong side of mark');
      p.stopLoss = sl;
      ex.calls.push(['setStopLoss', symbol, sl]);
    },
    async closeMarket({ symbol, qty }) {
      const id = ex.id();
      ex.book(symbol, id, qty, ex.marks[symbol]);
      delete ex.positions[symbol];
      ex.calls.push(['closeMarket', symbol, qty]);
      return id;
    },
    async cancelAll(symbol) {
      for (const [id, o] of Object.entries(ex.orders)) if (o.symbol === symbol) delete ex.orders[id];
      ex.calls.push(['cancelAll', symbol]);
    },
    async getClosedPnl(symbol, since) { return ex.closedPnl.filter(r => r.symbol === symbol && (since == null || r.at >= since)); },
    async getFundingFees() { return ex.funding.slice(); },
    async getSpotInstrument() { return { basePrecision: 0.0001, minOrderQty: 0.0001, minOrderAmt: 1 }; },
    async spotBuy({ symbol, qty }) {
      ex.calls.push(['spotBuy', symbol, qty]);
      const c = symbol.replace(/USDT$/, '');
      ex.wallet[c] = (ex.wallet[c] || 0) + qty;
      return ex.id();
    },
    async spotSell({ symbol, qty }) {
      ex.calls.push(['spotSell', symbol, qty]);
      const c = symbol.replace(/USDT$/, '');
      ex.wallet[c] = (ex.wallet[c] || 0) - qty;
      ex.wallet.USDT = (ex.wallet.USDT || 0) + qty * (ex.marks[c + 'USD'] || 0);
      return ex.id();
    },
  };
  return { ex, client };
}

function freshState() {
  return {
    account: { coins: {}, prices: {} },
    positions: {}, pending: {}, trades: [], flipEntries: {}, scores: {}, closing: {}, seenOrderIds: [],
  };
}

// Strategy candidate as run.js builds it; empty candles => no liquidity nudge.
function candidate(symbol, bias, score, entry, stopPct, extra = {}) {
  const stop = entry * (1 - bias * stopPct);
  return {
    symbol, data: { candles: { [config.ENTRY_TF]: [] } }, fibCheck: { agrees: true, impulse: null },
    analysis: { bias, score, price: entry, closedAt: Date.now() - 1000, plan: { entry, stop }, ...extra },
  };
}
const run = (client, st, candidates = [], signals = {}, events = [], opts = {}) =>
  exchange.runExchange({ client, st, signals, candidates, events, ...opts });

/* ---------------- inverse math ---------------- */

test('inverse math: P&L and sizing in coins (1 contract = 1 USD)', () => {
  // 1000 contracts long from 100 to 110: 10 coins -> 9.0909 coins worth, +0.909 coin
  assert.ok(near(inverse.pnl(1, 1000, 100, 110), 10 - 1000 / 110));
  assert.ok(near(inverse.pnl(-1, 1000, 100, 90), -1 * 1000 * (1 / 100 - 1 / 90)));
  assert.ok(inverse.pnl(-1, 1000, 100, 90) > 0);                           // a short gains when price falls
  assert.ok(inverse.pnl(1, 1000, 100, 90) < 0);
  // sized so the stop loses 2.5% of 2 SOL = 0.05 SOL
  const q = inverse.contractsFor({ balance: 2, price: 100, stopRatio: 0.98, riskPct: 2.5, marginPct: 25, leverage: 10 });
  assert.ok(near(inverse.lossAtStop(q, 100, 98), 0.05));
  // a very tight stop is capped by the margin: 25% of 2 SOL x 10 = 5 SOL = $500
  assert.equal(inverse.contractsFor({ balance: 2, price: 100, stopRatio: 0.999, riskPct: 2.5, marginPct: 25, leverage: 10 }), 500);
  assert.equal(inverse.contractsFor({ balance: 0, price: 100, stopRatio: 0.98, riskPct: 2.5, marginPct: 25, leverage: 10 }), 0);
});

/* ---------------- entries ---------------- */

test('first run gives every coin $200 worth, in coins; entries sized on the coin balance', async () => {
  const { ex, client } = fakeBybit();
  const st = freshState();
  const events = [];
  await run(client, st, [
    candidate('SOLUSD', 1, 80, 100, 0.02),
    candidate('BTCUSD', 1, 70, 100000, 0.01),
    candidate('ETHUSD', -1, -60, 4000, 0.015),
    candidate('XRPUSD', 1, 50, 2.5, 0.02),
    candidate('DOGEUSD', 1, 40, 0.25, 0.02),
  ], {}, events);

  assert.deepEqual(Object.fromEntries(Object.entries(st.account.coins).map(([c, b]) => [c, b.balance])),
    { BTC: 0.002, ETH: 0.05, SOL: 2, XRP: 80, DOGE: 800 });
  assert.equal(st.account.coins.SOL.startPrice, 100);
  assert.ok(near(st.account.coins.SOL.walletBase, 10));          // what the wallet held at the start

  assert.equal(Object.keys(st.positions).length, 4);
  assert.ok(!st.positions.DOGEUSD, 'weakest candidate gets no slot');
  assert.ok(events.some(e => e.symbol === 'DOGEUSD' && /slots in use/.test(e.reason)));

  const s = st.positions.SOLUSD;
  assert.equal(s.qtyTotal, 245);                                 // $245 of contracts
  assert.ok(near(s.riskAmt, 245 * (1 / 98 - 1 / 100)));          // ≈ 0.05 SOL = 2.5% of 2 SOL
  assert.ok(near(s.riskAmt, 0.05, 1e-3));
  assert.ok(near(s.margin, 0.245));                              // 245 / 100 / 10, in SOL
  assert.equal(s.coin, 'SOL');
  assert.equal(s.stop, 98);
  assert.deepEqual([s.t1, s.t2, s.t3], [102, 104, 106]);
  assert.deepEqual([s.qtyT1, s.qtyT2, s.qtyT3], [98, 85, 62]);
  assert.equal(Object.values(ex.orders).filter(o => o.symbol === 'SOLUSD').length, 3);

  const b = st.positions.BTCUSD;                                 // 2.5% of 0.002 BTC at a 1% stop
  assert.equal(b.qtyTotal, 495);
  assert.ok(near(b.riskAmt, 0.00005, 1e-7));

  const e = st.positions.ETHUSD;                                 // short: stop above, targets below
  assert.equal(e.bias, -1);
  assert.ok(e.stop > e.entry && e.t1 < e.entry && e.t3 < e.t2);
  assert.ok(near(e.riskAmt, 0.00125, 1e-5));
  assert.ok(ex.calls.some(c => c[0] === 'setLeverage' && c[2] === 10));
  assert.ok(events.some(ev => ev.type === 'enter' && ev.coin === 'SOL'));
});

test('sizes off the bot\'s coin balance, not a bigger wallet; a smaller wallet caps it', async () => {
  let { client } = fakeBybit({ wallet: { SOL: 50, BTC: 1, ETH: 1, XRP: 1000, DOGE: 1e5 } });
  let st = freshState();
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
  assert.equal(st.positions.SOLUSD.qtyTotal, 245);               // still 2 SOL of balance

  ({ client } = fakeBybit({ wallet: { SOL: 1, BTC: 1, ETH: 1, XRP: 1000, DOGE: 1e5 } }));
  st = freshState();
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
  assert.equal(st.positions.SOLUSD.qtyTotal, 122);               // only 1 SOL in the wallet
});

test('RISK_BASE total: the stop loses RISK_PCT % of all coins\' value, paid in the coin, capped by its margin', async () => {
  const saved = { ...config.PORTFOLIO };
  Object.assign(config.PORTFOLIO, { RISK_BASE: 'total', RISK_PCT: 1, MARGIN_PCT: 90 });
  try {
    const { client } = fakeBybit();
    const st = freshState();
    await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
    const total = exchange.totalUsd(st);
    assert.ok(total > 200, 'more than one coin set up');
    const s = st.positions.SOLUSD;
    // 1% of all coins' USD value, in SOL at $100, lost at the 2% stop
    assert.ok(near(s.riskAmt, total * 0.01 / 100, 2e-3));
    assert.ok(s.riskAmt > 0.025 * 2, 'bigger than 2.5% of the 2 SOL balance');

    // a tight stop is still capped at MARGIN_PCT of the coin's own balance
    const { client: c2 } = fakeBybit();
    const st2 = freshState();
    await run(c2, st2, [candidate('SOLUSD', 1, 80, 100, 0.001)]);
    assert.ok(st2.positions.SOLUSD.margin <= 2 * 0.9 + 1e-9);
    assert.equal(st2.positions.SOLUSD.qtyTotal, 1800);            // 90% of 2 SOL x 10 x $100
  } finally {
    Object.keys(config.PORTFOLIO).forEach(k => delete config.PORTFOLIO[k]);
    Object.assign(config.PORTFOLIO, saved);
  }
});

test('MAX_COIN_RISK_PCT caps the loss at the stop to that % of the coin itself', async () => {
  const near2 = (a, b, eps = 1e-9) => Math.abs(a - b) < eps;
  // 1% of a $3,600 total in SOL at $100 = 0.36 SOL, but the coin holds 2 SOL: 15% cap = 0.3 SOL
  const capped = inverse.contractsFor({ balance: 2, riskBalance: 36, price: 100, stopRatio: 0.97, riskPct: 1, marginPct: 90, leverage: 10, maxCoinRiskPct: 15 });
  assert.ok(near2(inverse.lossAtStop(capped, 100, 97), 0.3, 1e-9));
  // below the cap nothing changes
  const free = inverse.contractsFor({ balance: 2, riskBalance: 20, price: 100, stopRatio: 0.97, riskPct: 1, marginPct: 90, leverage: 10, maxCoinRiskPct: 15 });
  assert.ok(near2(inverse.lossAtStop(free, 100, 97), 0.2, 1e-9));

  const saved = { ...config.PORTFOLIO };
  Object.assign(config.PORTFOLIO, { RISK_BASE: 'total', RISK_PCT: 1, MARGIN_PCT: 90, MAX_COIN_RISK_PCT: 1 });
  try {
    const { client } = fakeBybit();
    const st = freshState();
    await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
    assert.ok(near(st.positions.SOLUSD.riskAmt, 2 * 0.01, 2e-4)); // 1% of the 2 SOL, not 1% of all coins
  } finally {
    Object.keys(config.PORTFOLIO).forEach(k => delete config.PORTFOLIO[k]);
    Object.assign(config.PORTFOLIO, saved);
  }
});

test('no coin in the wallet: no trade, and the hold says to fund it', async () => {
  const { client } = fakeBybit({ wallet: { BTC: 1, ETH: 1, XRP: 1000, DOGE: 1e5 } });
  const st = freshState();
  const events = [];
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)], {}, events);
  assert.ok(!st.positions.SOLUSD);
  assert.ok(events.some(e => e.symbol === 'SOLUSD' && /no SOL in the Bybit wallet.*fund/.test(e.reason)));
  assert.equal(st.account.coins.SOL.balance, 2, 'balance is set up anyway');
});

test('fund: buys only the missing coins on demo spot with USDT', async () => {
  const { ex, client } = fakeBybit({ wallet: { SOL: 0.5, BTC: 1, USDT: 5000 } });
  const st = freshState();
  const events = [];
  await exchange.fundCoins({ client, st, events });
  const bought = Object.fromEntries(ex.calls.filter(c => c[0] === 'spotBuy').map(c => [c[1], c[2]]));
  assert.deepEqual(Object.keys(bought).sort(), ['DOGEUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT']); // BTC already held
  assert.ok(near(bought.SOLUSDT, 2 * 1.03 - 0.5, 1e-4));          // up to the bot's 2 SOL + 3% buffer
  assert.ok(ex.wallet.SOL >= 2);
  assert.ok(near(st.account.coins.SOL.walletBase, 0.5 + bought.SOLUSDT));
  assert.ok(events.some(e => e.symbol === 'BTCUSD' && /already holds/.test(e.reason)));
  assert.ok(!events.some(e => e.type === 'error'));
  assert.ok(st.account.wallet.SOL.equity >= 2);
});

test('fund: a wallet just under balance + buffer (spot fee) buys nothing', async () => {
  const { ex, client } = fakeBybit({ wallet: { SOL: 2 * 1.029, BTC: 0.0101, ETH: 0.2525, XRP: 404, DOGE: 4040, USDT: 5000 } });
  const st = freshState();
  await exchange.fundCoins({ client, st, events: [] });
  assert.equal(ex.calls.filter(c => c[0] === 'spotBuy').length, 0);
});

test('sell-removed: sells coins taken off SYMBOLS and drops them from the books', async () => {
  const saved = config.SYMBOLS;
  const { ex, client } = fakeBybit({ wallet: { BTC: 0.01, ETH: 0.3, SOL: 2.5, XRP: 500, DOGE: 5000, USDT: 100 } });
  const st = freshState();
  await run(client, st);                                   // books all five coins
  assert.ok(st.account.coins.BTC && st.account.coins.ETH);
  st.pending = { ETHUSD: { symbol: 'ETHUSD' } };            // ETH still has a limit order
  config.SYMBOLS = ['SOLUSD', 'XRPUSD', 'DOGEUSD'];
  try {
    const events = [];
    await exchange.sellRemoved({ client, st, events });
    const sold = ex.calls.filter(c => c[0] === 'spotSell');
    assert.deepEqual(sold.map(c => c[1]), ['BTCUSDT']);
    assert.ok(near(sold[0][2], 0.01));
    assert.ok(!st.account.coins.BTC, 'BTC off the books');
    assert.ok(st.account.retired.BTC.soldQty > 0);
    assert.ok(st.account.coins.ETH, 'ETH kept while its order is open');
    assert.ok(events.some(e => e.symbol === 'ETHUSD' && /still has a position or order/.test(e.reason)));
    assert.ok(st.account.coins.SOL && st.account.coins.XRP && st.account.coins.DOGE);
    assert.ok(!events.some(e => e.type === 'error'));
  } finally {
    config.SYMBOLS = saved;
  }
});

/* ---------------- fills and exits ---------------- */

test('T1 fill moves the stop to breakeven; T2/T3 fills add SOL to the SOL balance', async () => {
  const { ex, client } = fakeBybit();
  const st = freshState();
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
  const pos = st.positions.SOLUSD;

  ex.marks.SOLUSD = 102.5;
  ex.fillOrder(pos.orders.t1);
  await run(client, st);
  assert.equal(st.positions.SOLUSD.breakeven, true);
  assert.equal(ex.positions.SOLUSD.stopLoss, 100.2);               // entry + 0.2% fee buffer
  const t1 = 98 * (1 / 100 - 1 / 102);
  assert.ok(near(st.account.coins.SOL.balance, 2 + t1));
  const rec = st.trades.at(-1);
  assert.equal(rec.reason, 'T1 hit, stop moved to breakeven');
  assert.equal(rec.coin, 'SOL');
  assert.ok(near(rec.pnlUsd, t1 * 102));

  ex.marks.SOLUSD = 106.5;
  ex.fillOrder(pos.orders.t2);
  ex.fillOrder(pos.orders.t3);
  await run(client, st);
  assert.ok(!st.positions.SOLUSD);
  assert.deepEqual(st.trades.map(t => t.reason), ['T1 hit, stop moved to breakeven', 'T2 hit', 'T3 hit, position closed']);
  const total = t1 + 85 * (1 / 100 - 1 / 104) + 62 * (1 / 100 - 1 / 106);
  assert.ok(near(st.account.coins.SOL.balance, 2 + total));
  assert.equal(st.account.coins.SOL.startingBalance, 2);

  await run(client, st);                                          // no double booking
  assert.equal(st.trades.length, 3);
});

test('stop hit: the loss is ≈ 2.5% of the coin balance, in the coin; leftover targets cancelled', async () => {
  const { ex, client } = fakeBybit();
  const st = freshState();
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
  ex.hitStop('SOLUSD');
  await run(client, st);
  assert.ok(!st.positions.SOLUSD);
  assert.equal(st.trades.at(-1).reason, 'stop hit');
  assert.ok(near(st.account.coins.SOL.balance, 2 - 245 * (1 / 98 - 1 / 100)));
  assert.ok(near(st.account.coins.SOL.balance, 1.95, 1e-3));
  assert.equal(Object.values(ex.orders).filter(o => o.symbol === 'SOLUSD').length, 0);
});

test('short wins coins when price falls', async () => {
  const { ex, client } = fakeBybit();
  const st = freshState();
  await run(client, st, [candidate('ETHUSD', -1, -70, 4000, 0.015)]);
  ex.marks.ETHUSD = 3700;
  await run(client, st, [], { ETHUSD: { analysis: { bias: 1, score: 40 } } }); // flip -> closed at 3700
  const q = ex.calls.find(c => c[0] === 'closeMarket')[2];
  assert.ok(near(st.account.coins.ETH.balance - 0.05, -1 * q * (1 / 4000 - 1 / 3700)));
  assert.ok(st.account.coins.ETH.balance > 0.05);
  assert.equal(st.trades.at(-1).reason, 'signal-flip');
});

test('BREAKEVEN_AFTER t2 and LOCK_T1_AFTER_T2', async () => {
  const { ex, client } = fakeBybit();
  const st = freshState();
  config.BREAKEVEN_AFTER = 't2';
  config.LOCK_T1_AFTER_T2 = true;
  try {
    await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
    const pos = st.positions.SOLUSD;
    assert.equal(pos.beAfter, 't2');
    ex.marks.SOLUSD = 103;
    ex.fillOrder(pos.orders.t1);
    await run(client, st);
    assert.equal(st.positions.SOLUSD.breakeven, false);
    assert.equal(ex.positions.SOLUSD.stopLoss, 98);
    ex.marks.SOLUSD = 105;
    ex.fillOrder(pos.orders.t2);
    await run(client, st);
    assert.equal(st.positions.SOLUSD.lockedT1, true);
    assert.equal(ex.positions.SOLUSD.stopLoss, 102);               // locked at T1
    ex.hitStop('SOLUSD');
    await run(client, st);
    assert.equal(st.trades.at(-1).reason, 'stop hit at T1 (locked after T2)');
  } finally { config.BREAKEVEN_AFTER = 't1'; config.LOCK_T1_AFTER_T2 = false; }
});

test('FLIP_EXIT false: a score flip leaves the position open', async () => {
  const { ex, client } = fakeBybit();
  const st = freshState();
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
  config.FLIP_EXIT = false;
  try {
    await run(client, st, [], { SOLUSD: { analysis: { bias: -1, score: -40 } } });
  } finally { config.FLIP_EXIT = true; }
  assert.ok(ex.positions.SOLUSD && st.positions.SOLUSD);
});

test('halt and the daily loss limit (all coins, in USD) block new entries only', async () => {
  const { client } = fakeBybit();
  let st = freshState();
  let events = [];
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)], {}, events, { halt: true });
  assert.equal(Object.keys(st.positions).length, 0);
  assert.ok(events.some(e => /halted/.test(e.reason)));

  // 5 coins at $200 = $1000 now; -$300 realized today -> started the day at $1300 -> 23% down
  st = freshState();
  st.trades.push({ symbol: 'BTCUSD', pnl: -0.003, pnlUsd: -300, closedAt: Date.now() });
  events = [];
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)], {}, events);
  assert.equal(Object.keys(st.positions).length, 0);
  assert.ok(events.some(e => /daily loss limit/.test(e.reason)));

  st = freshState();
  st.trades.push({ symbol: 'BTCUSD', pnl: -0.002, pnlUsd: -200, closedAt: Date.now() }); // 16.7%: fine
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
  assert.ok(st.positions.SOLUSD);
});

test('an untracked position on the exchange takes a slot and blocks that coin', async () => {
  const { ex, client } = fakeBybit();
  ex.positions.SOLUSD = { symbol: 'SOLUSD', bias: 1, size: 10, avgPrice: 100, stopLoss: 0 };
  const st = freshState();
  const events = [];
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)], {}, events);
  assert.ok(!st.positions.SOLUSD);
  assert.ok(events.some(e => /already open on the exchange/.test(e.reason)));
});

test('only full-size trades: waits when the coin\'s free margin is short', async () => {
  // 2 SOL balance but only 0.2 SOL free in the wallet (rest locked elsewhere)
  const { client } = fakeBybit();
  const orig = client.getWallet;
  client.getWallet = async () => { const w = await orig(); w.SOL.available = 0.2; return w; };
  const st = freshState();
  const events = [];
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)], {}, events);
  assert.ok(!st.positions.SOLUSD);
  assert.ok(events.some(e => /not enough free SOL margin/.test(e.reason)));
});

test('max per direction and per candle still count across all coins', async () => {
  const { client } = fakeBybit();
  const st = freshState();
  const events = [];
  Object.assign(config.PORTFOLIO, { MAX_SAME_DIRECTION: 2, MAX_NEW_PER_CANDLE: 3 });
  try {
    await run(client, st, [
      candidate('SOLUSD', 1, 90, 100, 0.02), candidate('BTCUSD', 1, 80, 100000, 0.01),
      candidate('XRPUSD', 1, 70, 2.5, 0.02), candidate('ETHUSD', -1, -60, 4000, 0.015), candidate('DOGEUSD', -1, -55, 0.25, 0.02),
    ], {}, events);
  } finally { Object.assign(config.PORTFOLIO, { MAX_SAME_DIRECTION: null, MAX_NEW_PER_CANDLE: null }); }
  assert.deepEqual(Object.keys(st.positions).sort(), ['BTCUSD', 'ETHUSD', 'SOLUSD']);
  assert.ok(events.some(e => e.symbol === 'XRPUSD' && /2 longs open/.test(e.reason)));
  assert.ok(events.some(e => e.symbol === 'DOGEUSD' && /new trades on this candle/.test(e.reason)));
});

test('funding fees: booked once, in the coin, per coin and on the open position', async () => {
  const { ex, client } = fakeBybit();
  const st = freshState();
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
  const at = Date.now() + 1000;
  ex.funding.push({ id: 'f1', symbol: 'SOLUSD', amount: -0.001, at }, { id: 'f2', symbol: 'LINKUSDT', amount: 5, at });
  await run(client, st);
  await run(client, st);
  assert.ok(near(st.account.coins.SOL.balance, 1.999));
  assert.ok(near(st.account.funding.bySymbol.SOLUSD, -0.001));
  assert.ok(near(st.account.funding.totalUsd, -0.1));
  assert.ok(near(st.positions.SOLUSD.funding, -0.001));
});

test('funding fees: a payment from before the open position counts for the coin, not for that position', async () => {
  const { ex, client } = fakeBybit();
  const st = freshState();
  await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02)]);
  const openedAt = st.positions.SOLUSD.openedAt;
  st.account.fundingSince = openedAt - 2 * 86400000;
  const before = st.account.coins.SOL.balance;
  ex.funding.push({ id: 'old', symbol: 'SOLUSD', amount: -0.002, at: openedAt - 86400000 }, { id: 'new', symbol: 'SOLUSD', amount: -0.001, at: openedAt + 1 });
  await run(client, st);
  assert.ok(near(st.account.coins.SOL.balance, before - 0.003));
  assert.ok(near(st.account.funding.bySymbol.SOLUSD, -0.003));
  assert.ok(near(st.positions.SOLUSD.funding, -0.001));
});

test('pullback limit entry: rests 0.3 ATR better, holds a slot, sets up targets once filled', async () => {
  const saved = [config.LIMIT_ENTRY_ATR, config.LIMIT_ENTRY_HOURS];
  config.LIMIT_ENTRY_ATR = 0.3; config.LIMIT_ENTRY_HOURS = 4;
  try {
    const { ex, client } = fakeBybit();
    const st = freshState();
    const events = [];
    await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02, { atr: 2 })], {}, events);
    const o = st.pending.SOLUSD;
    assert.equal(o.price, 99.4);                                  // 100 - 0.3 x 2
    assert.ok(near(o.stopLoss, 97.41));                           // same 2% under the limit price
    assert.ok(near(inverse.lossAtStop(o.qty, o.price, o.stopLoss), 0.05, 1e-3));
    assert.ok(events.some(e => e.type === 'order'));
    ex.fillEntry(o.orderId);
    await run(client, st);
    assert.ok(!st.pending.SOLUSD);
    assert.equal(st.positions.SOLUSD.entry, 99.4);
    assert.equal(Object.values(ex.orders).filter(x => x.symbol === 'SOLUSD' && !x.entry).length, 3);
  } finally { [config.LIMIT_ENTRY_ATR, config.LIMIT_ENTRY_HOURS] = saved; }
});

test('pullback limit entry: cancelled after LIMIT_ENTRY_HOURS', async () => {
  const saved = config.LIMIT_ENTRY_ATR;
  config.LIMIT_ENTRY_ATR = 0.3;
  try {
    const { ex, client } = fakeBybit();
    const st = freshState();
    await run(client, st, [candidate('SOLUSD', 1, 80, 100, 0.02, { atr: 2 })]);
    const id = st.pending.SOLUSD.orderId;
    const events = [];
    await run(client, st, [], {}, events, { now: Date.now() + 5 * 3600000 });
    assert.ok(!st.pending.SOLUSD);
    assert.equal(ex.orders[id].status, 'Cancelled');
    assert.ok(events.some(e => e.type === 'expired'));
  } finally { config.LIMIT_ENTRY_ATR = saved; }
});

test('closing: a position with only its T1 booked is kept and retried, not dropped after a day', async () => {
  const { client } = fakeBybit();
  const st = freshState();
  const t0 = Date.now() - 2 * 86400000;
  st.closing.SOLUSD = { symbol: 'SOLUSD', bias: 1, entry: 100, qtyTotal: 100, openedAt: t0, closedDetectedAt: t0 + 3600000, orders: {}, filled: { t1: true } };
  st.trades.push({ symbol: 'SOLUSD', openedAt: t0, qty: 25, pnl: 0.01 });
  await run(client, st);
  assert.ok(st.closing.SOLUSD, 'kept: 25 of 100 booked');
  st.trades.push({ symbol: 'SOLUSD', openedAt: t0, qty: 75, pnl: 0.02 });
  await run(client, st);
  assert.equal(st.closing.SOLUSD, undefined, 'dropped once fully booked');
});

test('close-all: a coin the exchange rejects (nothing open) does not block the reset', async () => {
  const calls = [];
  const client = {
    getPositions: async () => ({ SOLUSD: { bias: 1, size: 300 } }),
    cancelAll: async (sym) => { calls.push('cancel ' + sym); if (sym === 'XRPUSD') throw new Error('Bybit 10001: symbol invalid'); },
    closeMarket: async ({ symbol }) => { calls.push('close ' + symbol); return 'id1'; },
  };
  const st = freshState();
  st.positions.SOLUSD = { symbol: 'SOLUSD', bias: 1, orders: {} };
  const events = [];
  await exchange.closeAll({ client, st, events });
  assert.ok(calls.includes('close SOLUSD'));
  assert.ok(!events.some(e => e.type === 'error'));
  assert.ok(events.some(e => e.symbol === 'XRPUSD' && e.type === 'info'));
  assert.ok(!st.positions.SOLUSD && st.closing.SOLUSD);
});

test('target split folds slices below the minimum order size', () => {
  assert.deepEqual(exchange.splitTargets(3, { qtyStep: 1, minOrderQty: 1 }), [0, 0, 3]); // under Bybit's $5 minimum
  assert.deepEqual(exchange.splitTargets(14, { qtyStep: 1, minOrderQty: 1 }), [5, 0, 9]);
  assert.deepEqual(exchange.splitTargets(12, { qtyStep: 1, minOrderQty: 1 }), [0, 0, 12]);
  assert.deepEqual(exchange.splitTargets(2, { qtyStep: 1, minOrderQty: 1 }), [0, 0, 2]);
  assert.deepEqual(exchange.splitTargets(245, { qtyStep: 1, minOrderQty: 1 }), [98, 85, 62]);
});

test('coin amounts print with useful decimals', () => {
  assert.equal(exchange.fmtCoin(0.000049), '0.000049');
  assert.equal(exchange.fmtCoin(1.95), '1.95');
  assert.equal(exchange.fmtCoin(812.3456), '812.35');
  assert.equal(exchange.fmtCoin(0), '0');
});

/* ---------------- Bybit client ---------------- */

test('request signing matches Bybit v5, orders go to the inverse category on api-demo', async () => {
  const expected = crypto.createHmac('sha256', 'sec').update('1700000000000' + 'key' + '10000' + 'category=inverse').digest('hex');
  assert.equal(sign('sec', '1700000000000', 'key', 'category=inverse'), expected);

  let seen;
  const fetchImpl = async (url, opts) => { seen = { url, opts }; return { status: 200, text: async () => JSON.stringify({ retCode: 0, result: { orderId: 'x1' } }) }; };
  const c = createClient({ env: 'demo', apiKey: 'key', apiSecret: 'sec', fetchImpl });
  await c.openMarket({ symbol: 'SOLUSD', bias: 1, qty: 245, stopLoss: 98 });
  assert.equal(seen.url, 'https://api-demo.bybit.com/v5/order/create');
  const body = JSON.parse(seen.opts.body);
  assert.deepEqual([body.side, body.orderType, body.qty, body.stopLoss, body.category], ['Buy', 'Market', '245', '98', 'inverse']);
  assert.equal(seen.opts.headers['X-BAPI-SIGN'], sign('sec', seen.opts.headers['X-BAPI-TIMESTAMP'], 'key', seen.opts.body));
  await c.spotBuy({ symbol: 'SOLUSDT', qty: 2.06 });
  assert.deepEqual(JSON.parse(seen.opts.body), { category: 'spot', symbol: 'SOLUSDT', side: 'Buy', orderType: 'Market', qty: '2.06', marketUnit: 'baseCoin' });
  assert.throws(() => createClient({ apiKey: 'k', apiSecret: 's', env: 'live' }), /only supports demo/);
});

test('client: per-coin wallet, inverse positions and mark prices; public calls carry no key', async () => {
  const seen = [];
  const fetchImpl = async (url, opts) => {
    seen.push({ url, headers: opts.headers || {} });
    const result = url.includes('wallet-balance')
      ? { list: [{ coin: [
        { coin: 'SOL', equity: '2.1', walletBalance: '2', totalPositionIM: '0.245', totalOrderIM: '0', locked: '0', usdValue: '210' },
        { coin: 'USDT', equity: '5000', walletBalance: '5000', totalPositionIM: '', totalOrderIM: '', locked: '', usdValue: '5000' },
      ] }] }
      : url.includes('position/list') ? { list: [{ symbol: 'SOLUSD', side: 'Sell', size: '245', avgPrice: '100', stopLoss: '102', markPrice: '99', unrealisedPnl: '0.0247', positionIM: '0.245' }] }
        : url.includes('tickers') ? { list: [{ symbol: 'SOLUSD', markPrice: '99' }, { symbol: 'BTCUSD', markPrice: '100000' }, { symbol: 'FILUSD', markPrice: '' }] }
          : { list: [{ lotSizeFilter: { qtyStep: '1', minOrderQty: '1' }, priceFilter: { tickSize: '0.01' }, status: 'Trading' }] };
    return { status: 200, text: async () => JSON.stringify({ retCode: 0, result }) };
  };
  const c = createClient({ env: 'demo', apiKey: 'key', apiSecret: 'sec', fetchImpl });
  const w = await c.getWallet();
  assert.equal(w.SOL.equity, 2.1);
  assert.ok(near(w.SOL.available, 1.755));
  assert.equal(w.USDT.available, 5000);
  const p = await c.getPositions();
  assert.deepEqual([p.SOLUSD.bias, p.SOLUSD.size, p.SOLUSD.unrealisedPnl], [-1, 245, 0.0247]);
  assert.ok(seen[1].url.includes('category=inverse'));
  assert.deepEqual(await c.getMarkPrices(), { SOLUSD: 99, BTCUSD: 100000 });
  assert.deepEqual(await c.getInstrument('SOLUSD'), { qtyStep: 1, minOrderQty: 1, tickSize: 0.01, status: 'Trading' });
  for (const r of seen.slice(2)) {
    assert.ok(r.url.startsWith('https://api.bybit.com/v5/market/'), r.url);
    assert.ok(r.url.includes('category=inverse'));
    assert.equal(r.headers['X-BAPI-API-KEY'], undefined, 'public calls must not carry the key');
  }
});

test('closed-pnl: asks the whole span since the position opened in 7-day windows', async () => {
  const seen = [];
  const day = 86400000, now = Date.now();
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams;
    seen.push([+q.get('startTime'), +q.get('endTime'), q.get('category')]);
    const created = now - 9 * day;
    const list = created >= +q.get('startTime') && created <= +q.get('endTime')
      ? [{ orderId: 'tp1', closedSize: '100', avgExitPrice: '110', closedPnl: '0.0909', updatedTime: String(now - day) }] : [];
    return { status: 200, text: async () => JSON.stringify({ retCode: 0, result: { list } }) };
  };
  const c = createClient({ env: 'demo', apiKey: 'key', apiSecret: 'sec', fetchImpl });
  const recs = await c.getClosedPnl('SOLUSD', now - 10 * day);
  assert.deepEqual(recs.map(r => [r.orderId, r.pnl]), [['tp1', 0.0909]]);
  assert.equal(seen.length, 2);
  assert.ok(seen.every(s => s[2] === 'inverse'));
  for (const [s, e] of seen) assert.ok(e - s <= 7 * day, 'each window at most 7 days');
});

/* ---------------- signals ---------------- */

test('funding log: asks up to now, at most 7 days back, on every page', async () => {
  const urls = [];
  const fetchImpl = async (url) => {
    const q = new URL(url).searchParams;
    urls.push(q);
    const first = !q.get('cursor');
    const list = [{ id: first ? 'a' : 'b', symbol: 'AVAXUSD', change: '-0.01', transactionTime: '1000' }];
    return { status: 200, text: async () => JSON.stringify({ retCode: 0, result: { list, nextPageCursor: first ? 'p2' : '' } }) };
  };
  const c = createClient({ env: 'demo', apiKey: 'key', apiSecret: 'sec', fetchImpl });
  const DAY = 86400000, t0 = Date.now();
  const rows = await c.getFundingFees(t0 - 30 * DAY);
  assert.deepEqual(rows.map(r => r.id), ['a', 'b']);
  assert.equal(urls.length, 2);
  for (const q of urls) {
    const span = +q.get('endTime') - +q.get('startTime');
    assert.ok(+q.get('endTime') >= t0, 'up to now');
    assert.ok(span > 6.9 * DAY && span <= 7 * DAY, 'the full 7 days Bybit allows');
  }
  assert.equal(urls[0].get('endTime'), urls[1].get('endTime'));
  urls.length = 0;
  await c.getFundingFees(t0 - DAY);
  assert.equal(+urls[0].get('startTime'), t0 - DAY);
});

test('score data comes from the coin\'s USDT perp', () => {
  const { coinOf, dataSymbol } = require('../src/symbols');
  assert.equal(coinOf('SOLUSD'), 'SOL');
  assert.equal(dataSymbol('SOLUSD'), 'SOLUSDT');
  assert.equal(dataSymbol('BTCUSD'), 'BTCUSDT');
});

test('BTC filter: no altcoin entry against BTCUSD\'s signal; BTC itself and agreeing alts still enter', () => {
  const { entryCandidates } = require('../src/run');
  const now = Date.now();
  const sig = (symbol, bias, score) => ({
    symbol, data: { candles: { [config.ENTRY_TF]: [] } },
    analysis: { bias, score, price: 100, closedAt: now - 4 * 3600000 - 60000, atr: 2, plan: { entry: 100, stop: 97 } },
  });
  const signals = { BTCUSD: sig('BTCUSD', -1, -55), XRPUSD: sig('XRPUSD', 1, 70), SOLUSD: sig('SOLUSD', -1, -60) };
  const st = { positions: {}, usedSignals: {}, scores: { XRPUSD: {}, SOLUSD: {}, BTCUSD: {} } };
  const saved = [config.BTC_FILTER, config.USE_FIB, config.ENTRY_FRESH_MIN, config.SYMBOLS];
  config.USE_FIB = false; config.ENTRY_FRESH_MIN = 60;
  config.SYMBOLS = ['BTCUSD', 'XRPUSD', 'SOLUSD'];
  try {
    config.BTC_FILTER = true;
    assert.deepEqual(entryCandidates(signals, st, [], [], now).map(c => c.symbol), ['SOLUSD', 'BTCUSD']);
    assert.equal(st.scores.XRPUSD.wait, 'btc');
    config.BTC_FILTER = false;
    assert.deepEqual(entryCandidates(signals, st, [], [], now).map(c => c.symbol), ['XRPUSD', 'SOLUSD', 'BTCUSD']);
    config.BTC_FILTER = true; config.SYMBOLS = ['XRPUSD', 'SOLUSD'];
    assert.deepEqual(entryCandidates(signals, st, [], [], now).map(c => c.symbol), ['SOLUSD']);
  } finally { [config.BTC_FILTER, config.USE_FIB, config.ENTRY_FRESH_MIN, config.SYMBOLS] = saved; }
});

test('SHORT_ONLY: long signals are skipped (and not marked used), shorts still enter', () => {
  const { entryCandidates } = require('../src/run');
  const now = Date.now();
  const sig = (symbol, bias, score) => ({
    symbol, data: { candles: { [config.ENTRY_TF]: [] } },
    analysis: { bias, score, price: 100, closedAt: now - 4 * 3600000 - 60000, atr: 2, plan: { entry: 100, stop: 97 } },
  });
  const signals = { XRPUSD: sig('XRPUSD', 1, 70), SOLUSD: sig('SOLUSD', -1, -60) };
  const st = { positions: {}, usedSignals: {}, scores: { XRPUSD: {}, SOLUSD: {} } };
  const saved = [config.SHORT_ONLY, config.BTC_FILTER, config.USE_FIB, config.ENTRY_FRESH_MIN, config.SYMBOLS];
  config.USE_FIB = false; config.ENTRY_FRESH_MIN = 60; config.BTC_FILTER = false;
  config.SYMBOLS = ['XRPUSD', 'SOLUSD'];
  try {
    config.SHORT_ONLY = true;
    const events = [];
    assert.deepEqual(entryCandidates(signals, st, events, [], now).map(c => c.symbol), ['SOLUSD']);
    assert.equal(st.scores.XRPUSD.wait, 'short');
    assert.ok(events.some(e => e.symbol === 'XRPUSD' && /short-only/.test(e.reason)));
    assert.ok(!st.usedSignals.XRPUSD);
    config.SHORT_ONLY = false;
    assert.deepEqual(entryCandidates(signals, st, [], [], now).map(c => c.symbol), ['XRPUSD', 'SOLUSD']);
  } finally { [config.SHORT_ONLY, config.BTC_FILTER, config.USE_FIB, config.ENTRY_FRESH_MIN, config.SYMBOLS] = saved; }
});

test('one trade per signal: no re-entry in the same direction until the signal resets', () => {
  const { rememberSignals, signalUsed } = require('../src/strategy');
  const sig = (bias) => ({ SOLUSD: { analysis: { bias } } });
  const mem = {};
  rememberSignals(mem, sig(1), { SOLUSD: { bias: 1 } });
  assert.equal(signalUsed(mem, 'SOLUSD', 1), true);
  rememberSignals(mem, sig(1), {});
  assert.equal(signalUsed(mem, 'SOLUSD', 1), true);
  assert.equal(signalUsed(mem, 'SOLUSD', -1), false);
  rememberSignals(mem, sig(0), {});
  assert.equal(signalUsed(mem, 'SOLUSD', 1), false);
});

test('Fibonacci check only blocks on a fresh, unrecovered contradicting move', () => {
  const fib = require('../src/fib');
  const mk = (after) => {
    const c = [];
    for (let i = 0; i < 20; i++) c.push({ t: i, o: 100, h: 100.2, l: 99.8, c: 100 });
    [98.5, 96.5, 95].forEach((p, i) => c.push({ t: 20 + i, o: p + 1, h: p + 1.2, l: p, c: p + 0.2 }));
    after.forEach((p, i) => c.push({ t: 23 + i, o: p, h: p + 0.1, l: p - 0.1, c: p }));
    c.push({ t: 999, o: 0, h: 0, l: 0, c: 0 });
    return c;
  };
  const check = (after) => fib.confluence({ candles1h: mk(after), thresholdPct: 3, windowN: 12, bias: 1, maxAgeH: 6, recovery: 0.618 });
  assert.equal(check([95.3, 95.5]).agrees, false);
  assert.equal(check([95.5, 96, 96.5, 97, 97.5, 98, 97.2, 97.3]).agrees, true);
  assert.equal(check([96, 97.5, 98.5]).agrees, true);
});

test('ADX cap: the entry gate holds a signal back when the 4H ADX is at or above ADX_MAX', () => {
  const strategy = require('../src/strategy');
  const saved = { fib: config.USE_FIB, adx: config.ADX_MAX };
  config.USE_FIB = false;
  try {
    const analysis = (adx) => ({ bias: 1, price: 100, atr: 2, adx, plan: { entry: 100 } });
    config.ADX_MAX = 40;
    assert.equal(strategy.entryFilters({ symbol: 'SOLUSD', data: {}, analysis: analysis(39.9) }).ok, true);
    assert.equal(strategy.entryFilters({ symbol: 'SOLUSD', data: {}, analysis: analysis(40) }).code, 'adx');
  } finally { config.USE_FIB = saved.fib; config.ADX_MAX = saved.adx; }
});

test('shadow trades: sized on the coin balance, P&L in the coin', () => {
  const shadow = require('../src/shadow');
  const sh = shadow.empty();
  const blocked = [{ symbol: 'SOLUSD', analysis: { bias: 1, score: 50, price: 100, closedAt: 10, plan: { entry: 100, stop: 98 } }, fibCheck: { impulse: { dir: 'down', movePct: 4 } } }];
  const sig = (bias, price, candles) => ({ SOLUSD: { analysis: { bias, price, closedAt: candles.length ? candles[candles.length - 1].t : 10 }, data: { candles: { [config.ENTRY_TF]: [...candles, { t: 999, h: 0, l: 0, c: 0 }] } } } });
  const coins = { SOL: { balance: 2, startingBalance: 2 } };
  shadow.update({ shadow: sh, signals: sig(1, 100, []), blocked, coins });
  assert.equal(sh.open.SOLUSD.qty, 245);
  assert.deepEqual([sh.open.SOLUSD.t1, sh.open.SOLUSD.t2, sh.open.SOLUSD.t3], [102, 104, 106]);
  shadow.update({ shadow: sh, signals: sig(1, 97, [{ t: 11, h: 100.5, l: 97.5, c: 97.6 }]), blocked: [], coins });
  const done = sh.closed[0];
  assert.equal(done.exitReason, 'stop hit');
  assert.ok(near(done.pnl, 245 * (1 / 100 - 1 / 98)));
  assert.ok(near(done.pnlUsd, done.pnl * 98));
  assert.equal(done.coin, 'SOL');
});

/* ---------------- reporting ---------------- */

function reportState() {
  return {
    account: {
      coins: { SOL: { balance: 2.1, startingBalance: 2, startPrice: 100 }, BTC: { balance: 0.00195, startingBalance: 0.002, startPrice: 100000 } },
      prices: { SOLUSD: 110, BTCUSD: 100000 },
    },
    trades: [], positions: {}, scores: {}, shadow: { closed: [] }, summary: null,
  };
}

test('ntfy alerts: entries and fills in coins, coin balance in the footer', async () => {
  const notify = require('../src/notify');
  const st = reportState();
  st.positions.SOLUSD = {};
  const events = [
    { symbol: 'SOLUSD', type: 'enter', bias: 1, score: 82, entry: 100, stop: 98, t1: 102, t2: 104, t3: 106, qty: 245, margin: 0.245, riskAmt: 0.05 },
    { symbol: 'SOLUSD', type: 'partial', reason: 'T1 hit, stop moved to breakeven', pnl: 0.0192, price: 102 },
    { symbol: 'BTCUSD', type: 'exit', reason: 'stop hit', pnl: -0.00005, price: 99000 },
    { symbol: 'BTCUSD', type: 'exit', reason: 'closed on exchange (P&L record pending)', pnl: 0 },
    { symbol: 'XRPUSD', type: 'hold', reason: 'waiting', score: 60 },
  ];
  const msgs = notify.messagesFor(events, st);
  assert.deepEqual(msgs.map(m => m.title), ['SOL LONG opened', 'SOL T1 hit +0.0192 SOL', 'BTC closed -0.00005 BTC']);
  assert.match(msgs[0].message, /\$245 contracts · margin 0\.245 SOL · loss at stop 0\.05 SOL/);
  assert.match(msgs[1].message, /SOL balance 2\.1 \(\+0\.1 SOL since start\) · 1\/4 open/);
  assert.match(msgs[2].message, /BTC balance 0\.00195 \(-0\.00005 BTC since start\)/);

  const posted = [];
  process.env.NTFY_TOPIC = 'test-topic';
  try {
    assert.equal(await notify.send(events, st, { fetchImpl: async (url, opts) => { posted.push(JSON.parse(opts.body)); return { ok: true }; } }), 3);
    assert.equal(posted[0].topic, 'test-topic');
  } finally { process.env.NTFY_TOPIC = 'off'; }
});

test('ntfy alerts: profit per target up front, profit taken (in USD too) when a target fills', () => {
  const notify = require('../src/notify');
  const inverse = require('../src/inverse');
  const st = reportState();
  st.positions.AVAXUSD = {};
  // the live AVAX trade of 18 Dec: 735 contracts, 183 / 183 / 369
  const enter = { symbol: 'AVAXUSD', type: 'enter', bias: 1, score: 68, entry: 5.976, stop: 5.817, t1: 6.215, t2: 6.374, t3: 6.533,
    qty: 735, qtyT: [183, 183, 369], margin: 12.3, riskAmt: 3.36 };
  const g = [[183, 6.215], [183, 6.374], [369, 6.533]].map(([q, x]) => inverse.targetGain(1, q, 5.976, x));
  assert.ok(Math.abs(g[0] - 1.165) < 0.005 && Math.abs(g[2] - 5.241) < 0.005, g.join());
  const [m1, m2] = notify.messagesFor([enter, { symbol: 'AVAXUSD', type: 'partial', reason: 'T1 hit, stop moved to breakeven', pnl: 1.17, price: 6.215 }], st);
  assert.match(m1.message, /Profit at T1 \+1\.166 AVAX · T2 \+1\.9 AVAX · T3 \+5\.241 AVAX · all \+8\.307 AVAX \(≈ \+\$54\.27\)/);
  assert.match(m2.message, /Profit taken: \+1\.17 AVAX \(≈ \+\$7\.27\)/);
  // a short's targets sit below entry and still gain
  assert.ok(inverse.targetGain(-1, 100, 100, 95) > 0);
});

test('daily summary: coins won/lost since start, their USD worth, stats', () => {
  const summary = require('../src/summary');
  const at = (h, day = 23) => new Date(2026, 8, day, h, 10).getTime();
  const st = reportState();
  st.trades = [
    { symbol: 'SOLUSD', coin: 'SOL', openedAt: 1, closedAt: at(3), pnl: 0.04, pnlUsd: 4.2 },
    { symbol: 'SOLUSD', coin: 'SOL', openedAt: 1, closedAt: at(4), pnl: 0.06, pnlUsd: 6.4 },
    { symbol: 'BTCUSD', coin: 'BTC', openedAt: 2, closedAt: at(5), pnl: -0.00005, pnlUsd: -5 },
  ];
  st.positions = { ETHUSD: { symbol: 'ETHUSD', bias: -1 } };
  assert.equal(summary.due(st, at(7)), null);
  const m = summary.due(st, at(8));
  assert.match(m.message, /Coins won\/lost since start: \+0\.1 SOL \(\+5\.0%\), -0\.00005 BTC \(-2\.5%\)/);
  assert.match(m.message, /≈ \+\$6\.00 at today's prices/);          // +0.1 x 110 - 0.00005 x 100000
  assert.match(m.message, /All trades: 1W \/ 1L \(50% win\)/);
  assert.match(m.message, /Open 1\/4: ETH short/);
  assert.equal(summary.due(st, at(9)), null);
});

test('status push: open P&L per trade in its coin, coins since start, next-up coins', () => {
  const summary = require('../src/summary');
  const st = reportState();
  st.positions = {
    SOLUSD: { symbol: 'SOLUSD', bias: 1, margin: 0.245, unrealisedPnl: 0.0123, markPrice: 110, filled: { t1: true }, breakeven: true },
  };
  st.scores = { BTCUSD: { score: 55, bias: 1 }, XRPUSD: { score: 49, bias: 1, wait: 'fib' }, SOLUSD: { score: 70, bias: 1 } };
  const m = summary.hourly(st);
  assert.equal(m.priority, 2);
  assert.match(m.message, /SOL long \+0\.0123 SOL \(\+5\.0%\) · T1✓ · SL at entry/);
  assert.match(m.message, /Since start: \+0\.1 SOL, -0\.00005 BTC/);
  assert.match(m.message, /Next up: BTC \+55, XRP \+49 \(fib\)/);
  assert.match(m.title, /^InversBot \+\$7\.35 in coins$/);          // 6.00 realized + 0.0123 x 110 open
  assert.deepEqual([0, 1, 4, 5].map(h => summary.statusDue(Date.UTC(2026, 8, 24, h, 6))), [true, false, true, false]);
});

test('health: "no free coin margin" alarm while slots are free; per-coin balance check vs the wallet', () => {
  const health = require('../src/health');
  const st = reportState();
  st.positions = {};
  const hold = [{ symbol: 'SOLUSD', type: 'hold', reason: 'not enough free SOL margin for a full trade (needs 0.245 SOL, 0 free)' }];
  let m = health.check(st, hold, 1000);
  assert.equal(m.length, 1);
  assert.match(m[0].title, /no free coin margin/);
  assert.equal(health.check(st, hold, 2000).length, 0, 'no repeat within REPEAT_H');
  assert.match(health.check(st, [], 3000)[0].title, /margin is back/);

  // wallet held 10 SOL at the start; the bot has made +0.1 SOL since -> expects 10.1 (+ open P&L)
  st.account.coins.SOL.walletBase = 10;
  st.account.coins.BTC.walletBase = 0.002;
  st.account.wallet = { SOL: { equity: 10.1 }, BTC: { equity: 0.00195 } };
  assert.equal(health.check(st, [], 4000).length, 0);
  st.account.wallet.SOL.equity = 9.9;                                // 0.2 SOL ($22) missing
  assert.equal(health.check(st, [], 5000).length, 0, 'first run: could be a fill not booked yet');
  m = health.check(st, [], 6000);
  assert.equal(m.length, 1);
  assert.match(m[0].message, /SOL: Bybit wallet -0\.2 SOL \(-\$22\.00\)/);
  st.account.wallet.SOL.equity = 10.12;                              // within $5
  assert.match(health.check(st, [], 7000)[0].title, /match Bybit again/);
});

test('watchdog: alert when the bot stops, repeat every 6h, all-clear when back', () => {
  const { check } = require('../scripts/watchdog');
  const H = 3600000, t0 = Date.UTC(2026, 8, 23, 0, 6);
  let wd = { down: false };
  assert.equal(check({ lastRun: t0, wd, now: t0 + 1.5 * H }).message, null);
  let r = check({ lastRun: t0, wd, now: t0 + 2.5 * H });
  assert.equal(r.message.title, 'InversBot is not running'); wd = r.wd;
  r = check({ lastRun: t0, wd, now: t0 + 4 * H });
  assert.equal(r.message, null); wd = r.wd;
  r = check({ lastRun: t0 + 9 * H, wd, now: t0 + 9.2 * H });
  assert.equal(r.message.title, 'InversBot is running again');
});

/* ---------------- settings ---------------- */

test('settings.json: valid overrides apply, bad ones keep the default and are reported', () => {
  const settings = require('../src/settings');
  const cfg = {
    SYMBOLS: ['BTCUSD', 'ETHUSD', 'SOLUSD'], ALL_SYMBOLS: ['BTCUSD', 'ETHUSD', 'SOLUSD'],
    PORTFOLIO: { RISK_PCT: 2.5, MARGIN_PCT: 25, START_USD_PER_COIN: 200, LEVERAGE: 10, MAX_OPEN_POSITIONS: 5, MAX_SAME_DIRECTION: 3 },
    EXECUTION: { DAILY_LOSS_LIMIT_PCT: 20 }, NOTIFY: { STATUS_EVERY_H: 4 },
    TARGETS_R: [1.5, 3, 4.5], TARGET_SPLIT: [0.4, 0.35, 0.25], STOP_ATR: 1.5, BREAKEVEN_AFTER: 't1', FLIP_EXIT: true,
    ENTRY_TF: '240', ENTRY_MIN_SCORE: 50, USE_FIB: true, MAX_CHASE_ATR: 1, ENTRY_FRESH_MIN: 60,
  };
  const r = settings.apply(cfg, {
    _note: 'comments are ignored',
    RISK_PCT: 2, LEVERAGE: 5, START_USD_PER_COIN: 500, SYMBOLS: ['SOLUSD', 'BTCUSD'], MAX_SAME_DIRECTION: null,
    MARGIN_PCT: 500, SYMBOLS_X: 1, RISK_USDT: 50, TARGET_SPLIT: [0.5, 0.5, 0.5],
  });
  assert.equal(cfg.PORTFOLIO.RISK_PCT, 2);
  assert.equal(cfg.PORTFOLIO.LEVERAGE, 5);
  assert.equal(cfg.PORTFOLIO.START_USD_PER_COIN, 500);
  assert.equal(cfg.PORTFOLIO.MAX_SAME_DIRECTION, null);
  assert.deepEqual(cfg.SYMBOLS, ['BTCUSD', 'SOLUSD']);
  assert.equal(cfg.PORTFOLIO.MARGIN_PCT, 25);                         // rejected: over 100
  assert.deepEqual(cfg.TARGET_SPLIT, [0.4, 0.35, 0.25]);
  assert.equal(r.errors.length, 4);
  assert.ok(r.errors.some(e => e.startsWith('RISK_USDT: unknown')));
  assert.equal(settings.apply(cfg, { SYMBOLS: ['SOLUSDT'] }).errors.length, 1);
});

/* ---------------- market data (the coin's USDT perp) ---------------- */

function fakeMarket({ down = [] } = {}) {
  const calls = [];
  const ok = (result) => ({ status: 200, text: async () => JSON.stringify({ retCode: 0, result }) });
  const okxOk = (data) => ({ json: async () => ({ code: '0', data }) });
  const fn = async (url) => {
    calls.push(url);
    const u = new URL(url);
    if (u.host === 'api.bybit.com') {
      const p = u.pathname.split('/').pop();
      if (down.includes(p)) return { status: 403, text: async () => '<html>blocked</html>' };
      const n = +u.searchParams.get('limit');
      if (p === 'kline') return ok({ list: Array.from({ length: n }, (_, i) => [String(1e12 - i * 3600000), '10', '11', '9', '10.5', '100', '1000']) });
      if (p === 'tickers') return ok({ list: [{ fundingRate: '0.0001' }] });
      if (p === 'open-interest') return ok({ list: [{ openInterest: '2', timestamp: '2' }, { openInterest: '1', timestamp: '1' }] });
      if (p === 'account-ratio') return ok({ list: [{ buyRatio: '0.6', sellRatio: '0.4' }] });
      if (p === 'orderbook') return ok({ b: [['10', '5']], a: [['10.1', '3']] });
      if (p === 'recent-trade') return ok({ list: [{ side: 'Buy', size: '2' }] });
    }
    if (u.pathname.endsWith('/market/candles')) return okxOk(Array.from({ length: 300 }, (_, i) => [String(1e12 - i * 3600000), '20', '21', '19', '20', 'x', '50', 'x', '1']));
    return okxOk([]);
  };
  return { fn, calls };
}

test('market data: Bybit linear candles for SOLUSDT (score), OKX as fallback', async () => {
  const bm = require('../src/bybitMarket');
  const saved = global.fetch;
  try {
    let m = fakeMarket(); global.fetch = m.fn;
    let d = await bm.loadSymbolData('SOLUSDT', ['30', '60', '240', 'D'], '240');
    assert.equal(d.source, 'bybit');
    assert.equal(d.candles['240'].length, 401);
    assert.ok(m.calls.every(u => !u.includes('bybit') || (u.includes('category=linear') && u.includes('symbol=SOLUSDT'))));
    m = fakeMarket({ down: ['kline'] }); global.fetch = m.fn;
    d = await bm.loadSymbolData('SOLUSDT', ['60'], '240');
    assert.equal(d.source, 'okx');
    assert.ok(m.calls.some(u => u.includes('instId=SOL-USDT-SWAP')));
  } finally { global.fetch = saved; }
});

test('STOP_SCALE pulls the final stop in; targets follow in R', () => {
  const strategy = require('../src/strategy');
  const saved = [config.STOP_SCALE, config.TARGETS_R];
  config.TARGETS_R = [1.5, 2.5, 3.5];
  try {
    config.STOP_SCALE = 0.85;
    const p = strategy.withTargetsR(strategy.scaleStop({ bias: 1, entry: 100, stop: 90 }));
    assert.ok(near(p.stop, 91.5));
    assert.ok(near(p.t1, 100 + 1.5 * 8.5) && near(p.t3, 100 + 3.5 * 8.5));
    const s = strategy.scaleStop({ bias: -1, entry: 100, stop: 110 });
    assert.ok(near(s.stop, 108.5));
    config.STOP_SCALE = 1;
    assert.equal(strategy.scaleStop({ bias: 1, entry: 100, stop: 90 }).stop, 90);
  } finally {
    [config.STOP_SCALE, config.TARGETS_R] = saved;
  }
});

test('backtest: day candles are full UTC days, for the daily pivot', () => {
  const { toDays } = require('../scripts/backtest');
  const H4 = 4 * 3600000, d0 = Date.UTC(2026, 0, 5);
  const h4 = Array.from({ length: 14 }, (_, i) => ({ t: d0 + (i - 1) * H4, o: i, h: i + 10, l: i - 10, c: i + 1, v: 1 }));
  const days = toDays(h4);
  assert.deepEqual([...days.keys()], [d0, d0 + 6 * H4]);          // the lone candles around them are no full day
  assert.deepEqual(days.get(d0), { t: d0, o: 1, h: 16, l: -9, c: 7 });
});
