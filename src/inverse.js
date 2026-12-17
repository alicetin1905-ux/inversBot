// Inverse-contract math (Bybit coin-margined perps such as SOLUSD).
// One contract = 1 USD. A position of Q contracts opened at price E is worth
// Q / E coins; everything below is in COINS unless it says otherwise.
//
//   P&L (coin) of closing Q contracts at X:  Q * (1/E - 1/X) * bias
//   loss at the stop S:                      Q * |1/E - 1/S|
//   margin:                                  Q / E / leverage
'use strict';

function pnl(bias, qty, entry, exit) { return bias * qty * (1 / entry - 1 / exit); }
function lossAtStop(qty, entry, stop) { return qty * Math.abs(1 / entry - 1 / stop); }
function margin(qty, price, leverage) { return qty / price / leverage; }

// Contracts for one new trade on a coin balance of `balance` coins:
// sized so the stop loses riskPct % of `riskBalance` (in coins; defaults to
// the coin balance, or e.g. all coins' value in this coin when RISK_BASE is
// "total"), never more margin than marginPct % of the coin balance. stopRatio = stop / entry, so the
// size doesn't depend on which exchange's price the plan was built on.
// Returns USD contracts (not yet rounded to the exchange's lot step).
function contractsFor({ balance, riskBalance, price, stopRatio, riskPct, marginPct, leverage }) {
  if (!(balance > 0) || !(price > 0) || !(stopRatio > 0) || stopRatio === 1) return 0;
  const risk = (riskBalance > 0 ? riskBalance : balance) * riskPct / 100; // coins
  const lossPerContract = Math.abs(1 - 1 / stopRatio) / price; // coins lost per 1-USD contract at the stop
  const byRisk = risk / lossPerContract;
  const byMargin = balance * marginPct / 100 * leverage * price;
  return Math.min(byRisk, byMargin);
}

module.exports = { pnl, lossAtStop, margin, contractsFor };
