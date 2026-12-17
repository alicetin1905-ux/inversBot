// Health alarms, checked after every hourly run. Each turns a quiet failure
// that cost real trades or hid real numbers into a push:
//   - margin:   an entry was refused for lack of free margin while slots
//               were still free (seen 4-10 Dec: isolated margin made Bybit
//               report no free margin, 6 days without a single trade)
//   - mismatch: for some coin, what the Bybit wallet holds drifts from what
//               the bot's books say it should hold (its start, plus the coin's
//               realized P&L since, plus open P&L) by more than MISMATCH_USD
//               worth, for two runs in a row (unbooked fills, a manual trade
//               or transfer on the same account)
// One push when a problem starts, a reminder every REPEAT_H while it lasts,
// and an all-clear when it is gone. State lives in st.account.health.
'use strict';

const config = require('../config');
const { coinOf } = require('./symbols');

const MISMATCH_USD = 5;
const REPEAT_H = 12;

function check(st, events, now = Date.now()) {
  const P = config.PORTFOLIO;
  const health = st.account.health || (st.account.health = {});
  const out = [];

  const busy = Object.keys(st.positions).length + Object.keys(st.pending || {}).length;
  const marginHold = events.find(e => e.type === 'hold' && /not enough free .*margin|to margin .* with/.test(e.reason || ''));
  const marginBad = !!marginHold && busy < P.MAX_OPEN_POSITIONS;

  // Per coin: wallet equity vs walletBase + realized since start + open P&L, in USD.
  const gaps = [];
  const acc = st.account, wallet = acc.wallet || {}, prices = acc.prices || {};
  for (const [coin, c] of Object.entries(acc.coins || {})) {
    const w = wallet[coin];
    if (!w) continue;
    const pos = st.positions[coin + 'USD'];
    const expected = (c.walletBase || 0) + (c.balance - c.startingBalance) + (pos ? pos.unrealisedPnl || 0 : 0);
    const diff = w.equity - expected;
    const usd = diff * (prices[coin + 'USD'] || c.startPrice || 0);
    if (Math.abs(usd) > MISMATCH_USD) gaps.push({ coin, diff, usd });
  }
  const gapBad = gaps.length > 0;
  const fmtC = (x) => (x >= 0 ? '+' : '') + (+x.toPrecision(4));

  const conditions = {
    margin: {
      bad: marginBad, confirmRuns: 1,
      title: 'InversBot: no free coin margin for new trades',
      message: () => `${coinOf(marginHold.symbol)}: ${marginHold.reason}, with only ${busy} of ${P.MAX_OPEN_POSITIONS} slots in use. ` +
        'Inverse trades are margined in the coin itself: fund the wallet ("fund" command / --fund), check open orders and manual trades.',
      clear: 'InversBot: free coin margin is back, new trades possible again',
    },
    mismatch: {
      bad: gapBad, confirmRuns: 2,
      title: 'InversBot: coin balance differs from Bybit',
      message: () => gaps.map(g => `${g.coin}: Bybit wallet ${fmtC(g.diff)} ${g.coin} (${g.usd >= 0 ? '+' : '-'}$${Math.abs(g.usd).toFixed(2)}) vs the bot's books`).join('\n') +
        '\nA fill not booked yet, or a trade/transfer the bot didn\'t make? (adjust command to correct the books)',
      clear: 'InversBot: coin balances match Bybit again',
    },
  };

  for (const [key, c] of Object.entries(conditions)) {
    const h = health[key] || { runs: 0 };
    if (c.bad) {
      h.runs = (h.runs || 0) + 1;
      h.since = h.since || now;
      const due = h.runs >= c.confirmRuns && (!h.alertedAt || now - h.alertedAt >= REPEAT_H * 3600000);
      if (due) {
        out.push({ title: c.title, message: c.message(), tags: ['warning'], priority: 4 });
        h.alertedAt = now;
      }
      health[key] = h;
    } else {
      if (h.alertedAt) out.push({ title: c.clear, message: `Was a problem since ${new Date(h.since).toISOString().slice(0, 16).replace('T', ' ')} UTC.`, tags: ['white_check_mark'] });
      delete health[key];
    }
  }
  return out;
}

module.exports = { check, MISMATCH_USD, REPEAT_H };
