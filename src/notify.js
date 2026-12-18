// Phone alerts via ntfy (https://ntfy.sh): one push per trade event — entry,
// T1/T2 fill, exit. Subscribe to the topic in the ntfy app to receive them.
//
// Topic: NTFY_TOPIC from the environment / .env, else config.NOTIFY.NTFY_TOPIC;
// NTFY_TOPIC=off turns alerts off. The topic name is effectively the password
// (anyone who knows it can read and post), but everything it carries is also
// on the public dashboard. A failed push is logged and never stops a run.
'use strict';

const config = require('../config');
const { coinOf } = require('./symbols');
const { targetGain } = require('./inverse');

const LABEL = (symbol) => coinOf(symbol);

function px(x) {
  const a = Math.abs(x);
  const dp = a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 4 : 5;
  return (+x).toFixed(dp);
}
// Coin amounts: P&L, margin and risk of inverse trades are in the coin.
function amt(x) {
  const a = Math.abs(x);
  if (!a) return '0';
  return String(+a.toPrecision(a >= 1 ? Math.max(4, Math.floor(Math.log10(a)) + 3) : 4));
}
function money(x, coin) { return `${x < 0 ? '-' : '+'}${amt(x)} ${coin}`; }
// " (≈ $7.28)": a coin amount at a price, in USD
function usd(x, price) { return price > 0 ? ` (≈ ${x < 0 ? '-' : '+'}$${Math.abs(x * price).toFixed(2)})` : ''; }
// What each target books if it fills, and all three together (after fees).
function gainsLine(ev, coin) {
  if (!ev.qtyT) return '';
  const g = ['t1', 't2', 't3'].map((k, i) => targetGain(ev.bias, ev.qtyT[i], ev.entry, ev[k]));
  const all = g.reduce((a, b) => a + b, 0);
  return `Profit at T1 ${money(g[0], coin)} · T2 ${money(g[1], coin)} · T3 ${money(g[2], coin)} · all ${money(all, coin)}${usd(all, ev.t3)}\n`;
}

// Turns run events into ntfy messages. Events that repeat or carry no news
// (holds, flats, info lines, the "P&L record pending" placeholder that is
// followed by the real exit) are left out.
function messagesFor(events, st) {
  const out = [];
  const coinOfMsg = []; // which coin's balance goes in each message's footer
  const add = (m, c = null) => { coinOfMsg.push(c); out.push(m); };
  for (const ev of events) {
    const coin = LABEL(ev.symbol || '');
    if (ev.type === 'enter') {
      const dir = ev.bias === 1 ? 'LONG' : 'SHORT';
      add({
        title: `${coin} ${dir} opened${ev.note ? ' (limit filled)' : ''}`,
        message: `Entry ${px(ev.entry)} · SL ${px(ev.stop)}\nT1 ${px(ev.t1)} · T2 ${px(ev.t2)} · T3 ${px(ev.t3)}\n${gainsLine(ev, coin)}$${ev.qty} contracts · margin ${amt(ev.margin)} ${coin} · loss at stop ${amt(ev.riskAmt)} ${coin} · score ${ev.score}`,
        tags: [ev.bias === 1 ? 'chart_with_upwards_trend' : 'chart_with_downwards_trend'],
      }, coin);
    } else if (ev.type === 'order') {
      const dir = ev.bias === 1 ? 'LONG' : 'SHORT';
      add({
        title: `${coin} ${dir} limit order placed`,
        message: `Waiting for a pullback to ${px(ev.price)} (now ${px(ev.mark)}) · valid ${ev.hours}h · SL ${px(ev.stop)} · score ${ev.score}`,
        tags: ['hourglass_flowing_sand'],
      });
    } else if (ev.type === 'expired') {
      add({ title: `${coin} limit entry cancelled`, message: ev.reason, tags: ['heavy_multiplication_x'] });
    } else if (ev.type === 'partial') {
      add({
        title: `${coin} ${ev.reason.split(',')[0]} ${money(ev.pnl, coin)}`,
        message: `${ev.reason} @ ${px(ev.price)}\nProfit taken: ${money(ev.pnl, coin)}${usd(ev.pnl, ev.price)}`,
        tags: ['dart'],
      }, coin);
    } else if (ev.type === 'exit' && !/record pending/.test(ev.reason)) {
      add({
        title: `${coin} closed ${money(ev.pnl, coin)}`,
        message: `${ev.reason}${ev.price ? ' @ ' + px(ev.price) : ''}\n${ev.pnl >= 0 ? 'Profit taken' : 'Loss'}: ${money(ev.pnl, coin)}${usd(ev.pnl, ev.price)}`,
        tags: [ev.pnl >= 0 ? 'white_check_mark' : 'x'],
      }, coin);
    }
  }
  if (out.length && st) {
    const open = Object.keys(st.positions).length;
    out.forEach((m, i) => {
      const c = coinOfMsg[i], bal = c && st.account.coins && st.account.coins[c];
      m.message += `\n${bal ? `${c} balance ${amt(bal.balance)} (${money(bal.balance - bal.startingBalance, c)} since start) · ` : ''}${open}/${config.PORTFOLIO.MAX_OPEN_POSITIONS} open`;
    });
  }
  return out;
}

function topic() {
  const t = (process.env.NTFY_TOPIC || config.NOTIFY.NTFY_TOPIC || '').trim();
  return /^(off|none|false|0)?$/i.test(t) ? null : t;
}

async function send(events, st, opts) {
  return push(messagesFor(events, st), opts);
}

// Posts ready-made { title, message, tags } messages; returns how many went out.
async function push(messages, { fetchImpl = fetch, log = console.log } = {}) {
  const t = topic();
  if (!t) return 0;
  let sent = 0;
  for (const m of messages) {
    try {
      const res = await fetchImpl(config.NOTIFY.SERVER, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic: t, click: config.NOTIFY.CLICK_URL, ...m }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      sent++;
    } catch (err) {
      log(`ntfy push failed (${m.title}): ${err.message}`);
    }
  }
  return sent;
}

module.exports = { send, push, messagesFor, topic };
