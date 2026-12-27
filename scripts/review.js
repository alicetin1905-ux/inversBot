#!/usr/bin/env node
// Trade review: the numbers behind the weekly report (agent/REVIEW.md).
//
//   node scripts/review.js            # last 7 days
//   node scripts/review.js --days 30
//   node scripts/review.js --all      # since the bot started
//   node scripts/review.js --json     # the same, as JSON
//   node scripts/review.js --min-score 60   # also list signals below the live min score
//
// Reads state/demo/*.json as committed by the Mac's runs, and walks the git
// history of state/demo to see every signal: which became a trade, which
// limit orders filled or expired, and why strong signals were skipped.
// Run `git pull` first so the history is complete. Read-only.
'use strict';

const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const STATE = 'state/demo';
const H = 3600e3, H4 = 4 * H;

const args = process.argv.slice(2);
const ALL = args.includes('--all');
const DAYS = args.includes('--days') ? +args[args.indexOf('--days') + 1] : 7;
const JSON_OUT = args.includes('--json');
const now = Date.now();
const from = ALL ? 0 : now - DAYS * 24 * H;

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'] });
const readNow = (f, d) => { try { return JSON.parse(fs.readFileSync(path.join(ROOT, STATE, f + '.json'), 'utf8')); } catch (e) { return d; } };
const readAt = (c, f, d) => { try { return JSON.parse(git('show', `${c}:${STATE}/${f}.json`)); } catch (e) { return d; } };
const day = (ms) => new Date(ms).toISOString().slice(0, 16).replace('T', ' ');
const r2 = (x, n = 2) => (x == null || !isFinite(x) ? null : +x.toFixed(n));

const account = readNow('account', {});
const S = account.settings || {};
const liveMin = S.ENTRY_MIN_SCORE ?? 65;                     // what the bot trades on
const minScore = args.includes('--min-score') ? +args[args.indexOf('--min-score') + 1] : liveMin; // what this review lists
if (!(minScore > 0)) { console.error('--min-score needs a number'); process.exit(1); }
const traded = S.SYMBOLS || Object.keys(account.coins || {}).map(c => c + 'USD');

/* ---------- closed positions (partial fills grouped) ---------- */

const fills = readNow('trades', []);
const byPos = new Map();
for (const t of fills) {
  const k = t.symbol + '@' + t.openedAt;
  if (!byPos.has(k)) byPos.set(k, []);
  byPos.get(k).push(t);
}
const positions = [];
for (const parts of byPos.values()) {
  parts.sort((a, b) => a.closedAt - b.closedAt);
  const f = parts[0], last = parts[parts.length - 1];
  const qtyTotal = f.qtyTotal || parts.reduce((a, x) => a + x.qty, 0);
  const closedQty = parts.reduce((a, x) => a + x.qty, 0);
  if (closedQty < qtyTotal) continue; // still partly open
  if (last.closedAt < from) continue;
  const riskCoin = qtyTotal * Math.abs(1 / f.entry - 1 / f.stop);
  const pnl = parts.reduce((a, x) => a + x.pnl, 0);
  const pnlUsd = parts.reduce((a, x) => a + (x.pnlUsd || 0), 0);
  positions.push({
    symbol: f.symbol, coin: f.coin, side: f.bias === 1 ? 'long' : 'short', score: f.score,
    entry: f.entry, stop: f.stop, targets: [f.t1, f.t2, f.t3], qty: qtyTotal,
    openedAt: day(f.openedAt), closedAt: day(last.closedAt), hours: r2((last.closedAt - f.openedAt) / H, 1),
    pnl: r2(pnl, 6), pnlUsd: r2(pnlUsd), R: r2(pnl / riskCoin), riskUsd: r2(riskCoin * f.entry),
    exits: parts.map(x => `${x.reason} @ ${x.exit} (${x.qty})`),
    targetsHit: parts.filter(x => /^T\d hit/.test(x.reason)).length,
  });
}

function stats(list) {
  const n = list.length;
  if (!n) return { trades: 0 };
  const wins = list.filter(p => p.pnlUsd > 0);
  const gw = wins.reduce((a, p) => a + p.pnlUsd, 0);
  const gl = -list.filter(p => p.pnlUsd <= 0).reduce((a, p) => a + p.pnlUsd, 0);
  return {
    trades: n, winRate: r2(wins.length / n * 100, 0), profitFactor: gl ? r2(gw / gl) : null,
    netUsd: r2(gw - gl), avgR: r2(list.reduce((a, p) => a + p.R, 0) / n), avgHours: r2(list.reduce((a, p) => a + p.hours, 0) / n, 1),
  };
}
const group = (key) => {
  const g = {};
  for (const p of positions) (g[p[key]] = g[p[key]] || []).push(p);
  return Object.fromEntries(Object.entries(g).map(([k, v]) => [k, stats(v)]));
};
const exitReasons = {};
for (const p of positions) {
  const how = p.targetsHit === 3 ? 'all targets' : p.targetsHit ? `T${p.targetsHit} then ${/breakeven/.test(p.exits.at(-1)) ? 'breakeven' : p.exits.at(-1).split(' @')[0]}` : p.exits.at(-1).split(' @')[0];
  exitReasons[how] = (exitReasons[how] || 0) + 1;
}

/* ---------- history: signals, limit orders, balance ---------- */

// A fresh cloud clone is shallow (~50 commits): the run history would be cut
// short without a word. Fetch the rest first.
if (git('rev-parse', '--is-shallow-repository').trim() === 'true') {
  process.stderr.write('shallow clone: fetching the full history of main…\n');
  try { git('fetch', '-q', '--unshallow', 'origin', 'main'); } catch (e) {
    process.stderr.write('WARNING: could not fetch the full history; older runs are missing from this review\n');
  }
}

const log = git('log', '--reverse', `--since=${new Date(from || 0).toISOString()}`, '--format=%H %ct', 'origin/main', '--', STATE)
  .trim().split('\n').filter(Boolean).map(l => { const [c, t] = l.split(' '); return { c, t: +t * 1000 }; });

const signals = new Map();   // symbol@candle -> first sighting
const orders = new Map();    // orderId -> order
const opened = new Set();    // symbol@openedAt seen in positions
const entries = [];          // positions opened in the window
let startTotal = null, startAt = null;
for (const { c, t } of log) {
  const scores = readAt(c, 'scores', {});
  const pending = readAt(c, 'pending', {});
  const pos = readAt(c, 'positions', {});
  if (startTotal == null) {
    const acct = readAt(c, 'account', null);
    if (acct && acct.wallet) { startTotal = Object.values(acct.wallet).reduce((a, w) => a + (w.usdValue || 0), 0); startAt = t; }
  }
  for (const o of Object.values(pending)) if (o.orderId && !orders.has(o.orderId)) orders.set(o.orderId, { ...o, seenPending: true });
  for (const p of Object.values(pos)) {
    const k = p.symbol + '@' + p.openedAt;
    if (!opened.has(k)) { opened.add(k); if (p.openedAt >= from) entries.push(p); }
  }
  for (const sym of traded) {
    const s = scores[sym];
    if (!s || !s.candle || Math.abs(s.score) < minScore) continue;
    const k = sym + '@' + s.candle;
    if (!signals.has(k)) {
      const busy = Object.values(pos).some(p => p.symbol === sym) ? 'already in a trade'
        : Object.values(pending).some(o => o.symbol === sym && o.placedAt < s.candle + H4 - H) ? 'earlier limit still pending' : null;
      signals.set(k, { symbol: sym, candle: s.candle, score: s.score, firstSeen: t, wait: s.wait || busy, why: s.why || null, adx: s.adx });
    }
  }
}
// what became of each limit order
const fillsAll = readNow('trades', []);
const openNow = readNow('positions', {});
const allOpenedAt = [...fillsAll.map(x => [x.symbol, x.openedAt]), ...Object.values(openNow).map(p => [p.symbol, p.openedAt]), ...entries.map(p => [p.symbol, p.openedAt])];
const limitRows = [...orders.values()].map(o => {
  const filled = allOpenedAt.some(([s, at]) => s === o.symbol && at >= o.placedAt && at <= (o.expiresAt || o.placedAt + H4) + H);
  const stillPending = Object.values(readNow('pending', {})).some(p => p.orderId === o.orderId);
  return { symbol: o.symbol, side: o.bias === 1 ? 'long' : 'short', score: o.score, price: o.price, qty: o.qty, placedAt: day(o.placedAt), outcome: stillPending ? 'pending' : filled ? 'filled' : 'expired' };
});
// each strong signal: what the first run after its 4H close decided
const sigRows = [...signals.values()].map(s => {
  const order = [...orders.values()].find(o => o.symbol === s.symbol && o.placedAt >= s.candle + H4 - H && o.placedAt <= s.candle + 2 * H4);
  const entered = entries.find(p => p.symbol === s.symbol && p.openedAt >= s.candle + H4 - H && p.openedAt <= s.candle + 2 * H4);
  const expiredHere = [...orders.values()].some(o => o.symbol === s.symbol && o.expiresAt && Math.abs(o.expiresAt - s.firstSeen) <= H);
  let outcome = s.wait || (Math.abs(s.score) < liveMin ? `below min score ${liveMin}` : null) || (expiredHere ? 'own limit just expired (signal used)' : 'no entry (unknown)');
  if (order) outcome = 'limit order';
  else if (entered) outcome = 'entered at market';
  return { symbol: s.symbol, side: s.score > 0 ? 'long' : 'short', score: s.score, candleClose: day(s.candle + H4), outcome, why: order || entered ? null : s.why };
});
const funnel = {};
for (const s of sigRows) funnel[s.outcome] = (funnel[s.outcome] || 0) + 1;

/* ---------- now ---------- */

const wallet = account.wallet || {};
const totalNow = Object.values(wallet).reduce((a, w) => a + (w.usdValue || 0), 0);
const coins = Object.entries(account.coins || {}).map(([c, b]) => ({
  coin: c, balance: r2(b.balance, 6), start: r2(b.startingBalance, 6), changePct: r2((b.balance / b.startingBalance - 1) * 100, 1),
}));
const openRows = Object.values(openNow).map(p => ({
  symbol: p.symbol, side: p.bias === 1 ? 'long' : 'short', entry: p.entry, stop: p.stop, targets: [p.t1, p.t2, p.t3],
  qty: p.qtyTotal, remaining: p.qtyRemaining, filled: p.filled, breakeven: p.breakeven, mark: p.markPrice, uPnl: r2(p.unrealisedPnl, 6), openedAt: day(p.openedAt),
}));

let backtestLive = null;
try {
  const rep = fs.readFileSync(path.join(ROOT, 'backtest', 'REPORT.md'), 'utf8');
  backtestLive = (rep.match(/^LIVE:.*$/m) || [null])[0];
} catch (e) { /* no report */ }

const out = {
  window: ALL ? 'since start' : `last ${DAYS} days`, from: day(from || (log[0] && log[0].t) || now), to: day(now), runs: log.length,
  settings: {
    risk: `${account.riskPct}% of ${account.riskBase}, cap ${account.maxCoinRiskPct}% of the coin`, targetsR: account.targetsR, minScore: liveMin, listedFrom: minScore,
    leverage: account.leverage, maxOpen: account.maxOpenPositions, btcFilter: S.BTC_FILTER, shortOnly: S.SHORT_ONLY, limitEntryAtr: S.LIMIT_ENTRY_ATR, stopScale: S.STOP_SCALE,
  },
  balance: { startUsd: r2(startTotal), startAt: startAt ? day(startAt) : null, nowUsd: r2(totalNow), changePct: startTotal ? r2((totalNow / startTotal - 1) * 100, 1) : null, note: 'USD includes price moves; coins are what the bot books' },
  closed: { all: stats(positions), bySide: group('side'), byCoin: group('coin'), exits: exitReasons, list: positions },
  open: openRows,
  limitOrders: { placed: limitRows.length, filled: limitRows.filter(x => x.outcome === 'filled').length, expired: limitRows.filter(x => x.outcome === 'expired').length, list: limitRows },
  signals: { strong: sigRows.length, funnel, list: sigRows },
  coins,
  backtestLive,
};

if (JSON_OUT) { console.log(JSON.stringify(out, null, 1)); process.exit(0); }

/* ---------- markdown ---------- */

const L = [];
const row = (cells) => L.push('| ' + cells.join(' | ') + ' |');
const table = (head, rows) => { row(head); row(head.map(() => '---')); rows.forEach(row); L.push(''); };
L.push(`# Trade review · ${out.window} (${out.from} → ${out.to} UTC, ${out.runs} runs)`, '');
L.push(`Settings: risk ${out.settings.risk} · targets ${JSON.stringify(out.settings.targetsR)}R · min score ${liveMin} · ${out.settings.leverage}x · max ${out.settings.maxOpen} open · BTC filter ${out.settings.btcFilter} · short only ${out.settings.shortOnly} · limit ${out.settings.limitEntryAtr} ATR · stop scale ${out.settings.stopScale}`, '');
L.push(`Account: $${out.balance.startUsd} → $${out.balance.nowUsd} (${out.balance.changePct}%, price moves included)`, '');
const a = out.closed.all;
L.push('## Closed trades', '');
if (!a.trades) L.push('None in this window.', '');
else {
  L.push(`${a.trades} trades · win ${a.winRate}% · PF ${a.profitFactor ?? '∞'} · net $${a.netUsd} · avg ${a.avgR}R · avg ${a.avgHours} h`, '');
  table(['coin', 'side', 'score', 'opened', 'closed', 'h', 'R', 'pnl', '$', 'exits'], positions.map(p => [p.coin, p.side, p.score, p.openedAt, p.closedAt, p.hours, p.R, p.pnl, p.pnlUsd, p.exits.join('; ')]));
  table(['by side', 'trades', 'win%', 'PF', 'net $', 'avg R'], Object.entries(out.closed.bySide).map(([k, s]) => [k, s.trades, s.winRate, s.profitFactor ?? '∞', s.netUsd, s.avgR]));
  table(['by coin', 'trades', 'win%', 'PF', 'net $', 'avg R'], Object.entries(out.closed.byCoin).map(([k, s]) => [k, s.trades, s.winRate, s.profitFactor ?? '∞', s.netUsd, s.avgR]));
  table(['how it ended', 'trades'], Object.entries(exitReasons));
}
L.push('## Open now', '');
if (!openRows.length) L.push('Nothing open.', '');
else table(['symbol', 'side', 'opened', 'entry', 'stop', 'T1/T2/T3', 'qty', 'left', 'BE', 'mark', 'uPnL'], openRows.map(p => [p.symbol, p.side, p.openedAt, p.entry, p.stop, p.targets.join(' / '), p.qty, p.remaining, p.breakeven, p.mark, p.uPnl]));
L.push('## Limit orders', '');
L.push(`${out.limitOrders.placed} placed · ${out.limitOrders.filled} filled · ${out.limitOrders.expired} expired`, '');
if (limitRows.length) table(['symbol', 'side', 'score', 'placed', 'price', 'qty', 'outcome'], limitRows.map(o => [o.symbol, o.side, o.score, o.placedAt, o.price, o.qty, o.outcome]));
L.push(`## Strong signals (|score| ≥ ${minScore}) and what the bot did`, '');
L.push(Object.entries(funnel).map(([k, v]) => `${k}: ${v}`).join(' · ') || 'None.', '');
if (sigRows.length) table(['symbol', 'side', 'score', '4H close', 'outcome', 'why'], sigRows.map(s => [s.symbol, s.side, s.score, s.candleClose, s.outcome, s.why || '']));
L.push('## Coin books (vs start)', '');
table(['coin', 'start', 'now', 'change'], coins.map(c => [c.coin, c.start, c.balance, `${c.changePct}%`]));
if (backtestLive) L.push('## Backtest expectation (backtest/REPORT.md)', '', '```', backtestLive, '```', '');
console.log(L.join('\n'));
