#!/usr/bin/env node
// Test the Bybit Demo API key in .env without trading:
//   node scripts/check-key.js           read-only checks
//   node scripts/check-key.js --order   ...plus place and cancel at once one
//                                       tiny BTCUSD limit buy far below the
//                                       market (it cannot fill): proves Demo
//                                       Trading accepts inverse orders.
// Prints what works and what to fix. Never prints the key or secret.
'use strict';

const path = require('path');
require('../src/env').loadEnv();
const { createClient } = require('../src/bybit');
const config = require('../config');

const PLACE_ORDER = process.argv.includes('--order');
let problems = 0;
let allFunded = false;
const ok = (msg) => console.log('  ✅ ' + msg);
const warn = (msg) => console.log('  ⚠️  ' + msg);
const bad = (msg) => { problems++; console.log('  ❌ ' + msg); };
const usd = (x) => '$' + Math.round(x).toLocaleString('en-US');

function explain(err) {
  const m = String(err && err.message || err);
  if (/10003|API key is invalid/i.test(m)) return m + '\n     → key not known on api-demo.bybit.com: create it while switched to Demo Trading';
  if (/10004|sign/i.test(m)) return m + '\n     → wrong BYBIT_API_SECRET (or spaces/quotes around it in .env)';
  if (/10010|unmatched IP/i.test(m)) return m + '\n     → this Mac\'s IP is not in the key\'s IP list';
  if (/10005|permission denied/i.test(m)) return m + '\n     → the key lacks a permission (Contract → Orders + Positions, Spot → Trade)';
  if (/10002|timestamp|recv_window/i.test(m)) return m + '\n     → the Mac\'s clock is off: System Settings → General → Date & Time → set automatically';
  if (/403|CloudFront|blocked/i.test(m)) return m + '\n     → Bybit blocks this network/region (VPN?)';
  return m;
}

async function step(title, fn) {
  console.log('\n' + title);
  try { return await fn(); } catch (err) { bad(explain(err)); return null; }
}

async function main() {
  console.log('InversBot — Bybit Demo API key check' + (PLACE_ORDER ? ' (with order test)' : ''));
  const key = process.env.BYBIT_API_KEY || '';
  if (!key || !process.env.BYBIT_API_SECRET) {
    bad('BYBIT_API_KEY / BYBIT_API_SECRET missing in ' + path.join(__dirname, '..', '.env') + ' (cp .env.example .env)');
    process.exit(1);
  }
  if ((process.env.TRADEBOT_MODE || 'demo') !== 'demo') bad('TRADEBOT_MODE must be demo');
  const client = createClient({ env: 'demo', apiKey: key, apiSecret: process.env.BYBIT_API_SECRET });

  await step('1. Key and permissions', async () => {
    const k = await client.signedGet('/v5/user/query-api');
    ok('key accepted by api-demo.bybit.com');
    const p = k.permissions || {};
    const has = (group, what) => (p[group] || []).some((x) => new RegExp(what, 'i').test(x));
    if (+k.readOnly === 1) bad('key is Read-Only — the bot needs Read-Write');
    else ok('Read-Write');
    if (has('ContractTrade', 'Order') && has('ContractTrade', 'Position')) ok('Contract → Orders + Positions');
    else bad('missing Contract → Orders + Positions (has: ' + JSON.stringify(p.ContractTrade || []) + ')');
    if (has('Spot', 'SpotTrade')) ok('Spot → Trade (for --fund)');
    else warn('no Spot → Trade: --fund cannot buy coins (fund the wallet by hand instead)');
    if ((p.Wallet || []).some((x) => /Withdraw|Transfer/i.test(x))) warn('key can move funds (' + p.Wallet.join(', ') + ') — not needed, better off');
    const ips = (k.ips || []).filter((x) => x && x !== '*');
    if (ips.length) ok('IP-restricted (' + ips.length + ' IP' + (ips.length > 1 ? 's' : '') + ')');
    else warn('not IP-restricted: the key works from anywhere');
    if (k.expiredAt) console.log('     expires ' + k.expiredAt);
  });

  await step('2. Account', async () => {
    const a = await client.signedGet('/v5/account/info');
    const uta = +a.unifiedMarginStatus >= 3;
    if (uta) ok('Unified Trading Account (status ' + a.unifiedMarginStatus + '), margin mode ' + a.marginMode);
    else bad('not a Unified Trading Account (status ' + a.unifiedMarginStatus + ') — upgrade it in Bybit');
    if (a.marginMode && a.marginMode !== 'REGULAR_MARGIN') warn('margin mode ' + a.marginMode + ': the bot is built for Cross (REGULAR_MARGIN)');
  });

  const marks = await step('3. Public market data (inverse)', async () => {
    const m = await client.getMarkPrices();
    const missing = config.SYMBOLS.filter((s) => !m[s]);
    if (missing.length) bad('no inverse ticker for ' + missing.join(', '));
    else ok('all ' + config.SYMBOLS.length + ' inverse contracts quoted (BTCUSD $' + m.BTCUSD.toLocaleString('en-US') + ')');
    return m;
  }) || {};

  await step('4. Wallet', async () => {
    const w = await client.getWallet();
    const usdt = w.USDT ? w.USDT.walletBalance : 0;
    const start = config.PORTFOLIO.START_USD_PER_COIN;
    let funded = 0;
    const lines = [];
    for (const s of config.SYMBOLS) {
      const coin = s.replace(/USD$/, '');
      const c = w[coin];
      const val = c ? (c.usdValue || c.walletBalance * (marks[s] || 0)) : 0;
      if (val >= start * 0.9) funded++;
      if (c && c.walletBalance) lines.push(coin + ' ' + (+c.walletBalance.toPrecision(6)) + ' (' + usd(val) + ')');
    }
    ok('USDT ' + usd(usdt));
    if (lines.length) console.log('     coins: ' + lines.join(', '));
    console.log('     ' + funded + '/' + config.SYMBOLS.length + ' coins hold ≥ ' + usd(start * 0.9) + ' worth');
    const need = (config.SYMBOLS.length - funded) * start * 1.03;
    allFunded = funded === config.SYMBOLS.length;
    if (allFunded) ok('every coin is funded');
    else if (usdt >= need) ok('enough USDT for --fund (≈ ' + usd(need) + ' needed)');
    else bad('--fund needs ≈ ' + usd(need) + ' USDT, wallet has ' + usd(usdt) + ' — top up demo USDT (Demo Trading → Assets)');
  });

  await step('5. Inverse positions and orders (read)', async () => {
    const pos = await client.getPositions();
    const n = Object.keys(pos).length;
    ok('position list readable — ' + (n ? n + ' open: ' + Object.keys(pos).join(', ') : 'none open'));
    const o = await client.signedGet('/v5/order/realtime', { category: 'inverse' });
    ok('order list readable — ' + (o.list || []).length + ' open order(s)');
  });

  if (PLACE_ORDER) {
    await step('6. Test order: BTCUSD limit buy 50% below market, cancelled at once', async () => {
      const inst = await client.getInstrument('BTCUSD');
      const mark = marks.BTCUSD || await client.getMarkPrice('BTCUSD');
      const tick = inst.tickSize;
      const price = Math.round(mark * 0.5 / tick) * tick;
      const stop = Math.round(price * 0.9 / tick) * tick;
      const qty = Math.ceil(Math.max(inst.minOrderQty, 10) / inst.qtyStep) * inst.qtyStep; // $10: Bybit's minimum is $5
      let id;
      try {
        id = await client.openLimit({ symbol: 'BTCUSD', bias: 1, qty, price: price.toFixed(1), stopLoss: stop.toFixed(1) });
      } catch (err) {
        if (/11000[47]|110012|110045|insufficient|not enough/i.test(err.message)) {
          warn('Bybit took the inverse order but there is no BTC to margin it yet (' + err.message.replace(/^.*Bybit /, '') + ')');
          console.log('     → normal before funding: run node src/run.js --fund, then this test again');
          return;
        }
        throw err;
      }
      ok('inverse order accepted (' + qty + ' contracts ($' + qty + ') @ $' + price.toFixed(1) + ')');
      await client.cancelOrder('BTCUSD', id);
      ok('cancelled again');
    });
  } else {
    console.log('\n6. Order test skipped — run with --order to place and cancel one BTCUSD order far below the market');
  }

  console.log('\n' + (problems ? '❌ ' + problems + ' problem(s) — fix the ones above and run again.' : '✅ Key works. Next: ' + (allFunded ? 'node src/run.js' : 'node src/run.js --fund')));
  process.exit(problems ? 1 : 0);
}

main().catch((err) => { console.error(explain(err)); process.exit(1); });
