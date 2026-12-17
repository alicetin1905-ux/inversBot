// Daily summary push: coins won/lost since the start (per coin, and their
// USD worth at today's prices), realized P&L of the last 24h, overall win
// rate, open trades and what the Fibonacci check's blocked (shadow) trades
// would have made. Sent once a day by the
// first full hourly run at/after config.NOTIFY.DAILY_SUMMARY_HOUR (local time).
'use strict';

const config = require('../config');
const { coinOf } = require('./symbols');
const { fmtCoin, totalUsd } = require('./exchange');

const DAY_MS = 86400000;
const coin = (s) => coinOf(s);
const usd = (x) => `${x < 0 ? '-' : '+'}$${Math.abs(x).toFixed(2)}`;
const signedCoin = (x, c) => `${x < 0 ? '-' : '+'}${fmtCoin(Math.abs(x))} ${c}`;

function localDate(ms) {
  const d = new Date(ms);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// One P&L per real position: T1/T2/T3 fills of one trade are grouped.
// pnl in the coin, pnlUsd at each fill's price.
function positionsFrom(trades) {
  const g = {};
  for (const t of trades) {
    const k = t.symbol + ':' + t.openedAt;
    g[k] = g[k] || { symbol: t.symbol, pnl: 0, pnlUsd: 0, closedAt: 0 };
    g[k].pnl += t.pnl;
    g[k].pnlUsd += t.pnlUsd || 0;
    g[k].closedAt = Math.max(g[k].closedAt, t.closedAt);
  }
  return Object.values(g);
}

// Coin P&L since start, per coin, plus its USD worth at today's price.
function coinChanges(st) {
  const prices = st.account.prices || {};
  return Object.entries(st.account.coins || {})
    .map(([c, b]) => ({ coin: c, diff: b.balance - b.startingBalance, pct: b.startingBalance ? (b.balance / b.startingBalance - 1) * 100 : 0, usd: (b.balance - b.startingBalance) * (prices[c + 'USD'] || b.startPrice || 0) }))
    .filter(x => Math.abs(x.diff) > 0);
}

function build(st, now) {
  const total = totalUsd(st);
  const changes = coinChanges(st);
  const coinUsd = changes.reduce((s, x) => s + x.usd, 0);
  const day = st.trades.filter(t => t.closedAt >= now - DAY_MS);
  const pos = positionsFrom(st.trades);
  const wins = pos.filter(p => p.pnlUsd > 0.005).length, losses = pos.filter(p => p.pnlUsd < -0.005).length;
  const open = Object.values(st.positions);
  const shadow = (st.shadow && st.shadow.closed) || [];
  const shadowUsd = shadow.reduce((s, t) => s + (t.pnlUsd || 0), 0);

  const dayByCoin = {};
  for (const t of day) { const c = t.coin || coin(t.symbol); dayByCoin[c] = (dayByCoin[c] || 0) + t.pnl; }
  const lines = [
    `Coins won/lost since start: ${changes.length ? changes.sort((x, y) => y.usd - x.usd).map(x => `${signedCoin(x.diff, x.coin)} (${x.pct >= 0 ? '+' : ''}${x.pct.toFixed(1)}%)`).join(', ') : 'none yet'}`,
    `≈ ${usd(coinUsd)} at today's prices · all coins ≈ $${total.toFixed(2)}`,
    `Last 24h realized: ${Object.keys(dayByCoin).length ? Object.entries(dayByCoin).map(([c, x]) => signedCoin(x, c)).join(', ') : 'nothing'}`,
    pos.length ? `All trades: ${wins}W / ${losses}L (${Math.round((wins / pos.length) * 100)}% win)` : 'No closed trades yet',
    open.length
      ? `Open ${open.length}/${config.PORTFOLIO.MAX_OPEN_POSITIONS}: ${open.map(p => `${coin(p.symbol)} ${p.bias === 1 ? 'long' : 'short'}`).join(', ')}`
      : `Open 0/${config.PORTFOLIO.MAX_OPEN_POSITIONS}`,
  ];
  if (shadow.length) lines.push(`Fib-blocked trades: ${shadow.length}, would have made ≈ ${usd(shadowUsd)}`);
  return { title: `InversBot daily · ${usd(coinUsd)} in coins`, message: lines.join('\n'), tags: ['bar_chart'] };
}

// Returns the message if today's summary is due (and marks it sent), else null.
function due(st, now = Date.now()) {
  const today = localDate(now);
  if (new Date(now).getHours() < config.NOTIFY.DAILY_SUMMARY_HOUR) return null;
  if (st.summary && st.summary.date === today) return null;
  const msg = build(st, now);
  st.summary = { date: today, totalUsd: totalUsd(st) };
  return msg;
}

// Status push: each open trade's live P&L from Bybit (in its coin), targets
// hit, coin P&L since start, free slots and the strongest waiting coins.
// True on the runs that send the status push: the first run in every
// NOTIFY.STATUS_EVERY_H-th UTC hour (runs are at :01, right after a candle close).
function statusDue(now = Date.now()) {
  const every = config.NOTIFY.STATUS_EVERY_H || 1;
  return new Date(now).getUTCHours() % every === 0;
}

function hourly(st, now = Date.now()) {
  const open = Object.values(st.positions);
  const prices = st.account.prices || {};
  const upnlUsd = open.reduce((s, p) => s + (p.unrealisedPnl || 0) * (p.markPrice || prices[p.symbol] || p.entry), 0);
  const changes = coinChanges(st);
  const coinUsd = changes.reduce((s, x) => s + x.usd, 0);

  const lines = open.map((p) => {
    const u = p.unrealisedPnl || 0, c = coin(p.symbol);
    const onMargin = p.margin ? ` (${u >= 0 ? '+' : ''}${((u / p.margin) * 100).toFixed(1)}%)` : '';
    const hits = ['t1', 't2'].filter(k => p.filled && p.filled[k]).map(k => k.toUpperCase() + '✓');
    return `${c} ${p.bias === 1 ? 'long' : 'short'} ${signedCoin(u, c)}${onMargin}${hits.length ? ' · ' + hits.join(' ') : ''}${p.breakeven ? ' · SL at entry' : ''}`;
  });
  if (!open.length) lines.push('No open trades');
  lines.push(`Open P&L ≈ ${usd(upnlUsd)} · slots ${open.length}/${config.PORTFOLIO.MAX_OPEN_POSITIONS}`);
  if (changes.length) lines.push(`Since start: ${changes.sort((x, y) => y.usd - x.usd).slice(0, 6).map(x => signedCoin(x.diff, x.coin)).join(', ')}`);
  const waiting = Object.entries(st.scores || {})
    .filter(([s, v]) => !st.positions[s] && v.bias !== 0)
    .sort((x, y) => Math.abs(y[1].score) - Math.abs(x[1].score)).slice(0, 3)
    .map(([s, v]) => `${coin(s)} ${v.score > 0 ? '+' : ''}${v.score}${v.wait ? ' (' + ({ fib: 'fib', chase: 'chase', adx: 'ADX', limit: 'limit', taken: 'taken', used: 'used', stale: 'next 4H', btc: 'vs BTC', short: 'shorts only', weak: '<' + config.ENTRY_MIN_SCORE }[v.wait] || v.wait) + ')' : ''}`);
  if (waiting.length) lines.push(`Next up: ${waiting.join(', ')}`);

  return { title: `InversBot ${usd(coinUsd + upnlUsd)} in coins`, message: lines.join('\n'), tags: ['clock3'], priority: 2 };
}

module.exports = { due, build, hourly, statusDue, positionsFrom, coinChanges };
