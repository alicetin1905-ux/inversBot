// Symbol helpers. The bot trades Bybit INVERSE perpetuals (coin-margined,
// e.g. SOLUSD: 1 contract = 1 USD, margin and P&L in SOL). The score is still
// computed from the coin's USDT perp market (SOLUSDT): same price, far more
// volume and flow data (open interest, long/short, order book, tape) — and it
// is the market the ATLAS signal stack was built and tested on.
'use strict';

// 'SOLUSD' -> 'SOL'
function coinOf(symbol) { return String(symbol).replace(/USD$/, ''); }
// 'SOLUSD' -> 'SOLUSDT' (market data for the score, OKX fallback)
function dataSymbol(symbol) { return coinOf(symbol) + 'USDT'; }

module.exports = { coinOf, dataSymbol };
