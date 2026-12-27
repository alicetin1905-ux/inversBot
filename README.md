# InversBot

[TradeBot](https://github.com/alicetin1905-ux/TradeBot)'s strategy on **Bybit
inverse perpetuals** (coin-margined), on **Bybit Demo Trading**. Same signals,
same exits — but margin, fees, funding and **P&L are paid in the coin itself**:
a winning SOLUSD trade adds SOL, a winning BTCUSD trade adds BTC.

Coins (all of Bybit's inverse perps; FILUSD is delisted):
BTC, ETH, XRP, SOL, ADA, DOGE, DOT, MNT, LTC, LINK, NEAR, SUI, BCH, HYPE,
AAVE, AVAX, XLM, UNI — `BTCUSD`, `ETHUSD`, … in `config.js`.

## What is the same as TradeBot

- **Signals:** ATLAS score, GoldenRatio Fibonacci check, CRUCIBLE liquidity
  nudge, BTC filter, ADX cap, one trade per signal, 4H candles, entries only
  right after a 4H close, pullback limit entry (0.3 ATR, 4 h). The score is
  computed from the coin's **USDT perp** (SOLUSDT for SOLUSD): same price,
  far more flow data, and the market the strategy was built and tested on
  (the research is in TradeBot's `backtest/`). Levels are carried over to the
  inverse contract as % distances from its own fill price.
- **Bear-market switch:** `SHORT_ONLY` (off) skips every new long; open longs
  still run to their own exits. Backtest 2021-2026: shorts alone added
  +40% (2022) and +45% (2026) in coins in the bear years, longs alone +1% and
  -14%; in bull years both directions together did best.
- **Exits:** stop on the exchange, T1/T2/T3 at 1/2/3R (25/25/50%), stop
  to breakeven after T1, to T1 after T2, close on a firm score flip. The stop
  is the further of 1.5 ATR and the Chandelier Exit, then pulled in by
  `STOP_SCALE` (live **0.85**: 15% closer; the targets follow in R).
- **Running it:** cron on the Mac, state committed to `state/demo/`, the
  dashboard (`index.html`, GitHub Pages) reads it, ntfy pushes, watchdog,
  `control/settings.json` and `control/commands.json` from the phone.

## What is different: one balance per coin, in coins

Inverse contracts are margined in their own coin, so there is no shared USDT
pool. Every coin has its **own balance, counted in that coin**
(`state/demo/account.json` → `coins`):

- It starts at **$200 worth of the coin** (`START_USD_PER_COIN`) at the price
  of the bot's first run — e.g. 3.52 SOL at $56.75 — and from then on only
  moves with that coin's realized P&L, fees and funding, **in coins**, whatever
  the dollar price does.
- **Sizing:** a trade is sized so its stop loses `RISK_PCT` % of
  `RISK_BASE`, paid in the coin. `RISK_BASE` is `"coin"`, which means that coin's
  balance, or `"total"`, which means all coins together in USD, converted to the
  coin. Live it is **2% of the total**, but never more than
  `MAX_COIN_RISK_PCT` (**20%**) of that coin per stop. The margin never exceeds `MARGIN_PCT` of
  that coin's own balance (90% at 10x). Size is in contracts of 1 USD (`qty` =
  dollars).
- **Never more than the wallet holds:** a trade is sized on the smaller of the
  bot's balance and what the Bybit wallet holds of that coin, and only if the
  coin's free balance covers the margin.
- **Limits across all coins:** max 5 open positions, max 4 per direction, max
  3 new per 4H candle. The daily loss limit adds every coin's realized P&L in
  USD (each fill at its own close price).
- **Dashboard and pushes** show P&L in coins (`+0.25 LTC`) with its USD worth
  at today's price next to it. Every target shows what it books if it fills
  (after fees) and, once it has, the profit taken; "Coins" lists every coin's start, balance,
  change in coins and %. "If just held" is what the starting coins would be
  worth now — the total above it is what they've become.

The inverse math (`src/inverse.js`): Q contracts from entry E to exit X pay
`Q × (1/E − 1/X)` coins on a long (the opposite on a short); the margin is
`Q / E / leverage` coins.

## Setup

1. **A separate Bybit (sub-)account for this bot is best.** Both bots check
   their books against the wallet: TradeBot watches the USDT, InversBot every
   coin. `--fund` spends USDT, so on a shared account TradeBot's balance check
   would see that. Log in at bybit.com, switch to **Demo Trading**, top up
   demo USDT, then *API Management → Create New Key* (still in Demo
   Trading): **Unified Trading Account**, one-way mode, *System-generated*,
   **Read-Write**, permissions **Contract → Orders + Positions** and **Spot →
   Trade** (only used by `--fund`), **no withdrawal/transfer**, IP-restricted.
2. On the Mac (Node 18+, git):
   ```
   git clone https://github.com/alicetin1905-ux/inversBot.git && cd inversBot
   cp .env.example .env      # add the key
   npm test                  # offline tests
   npm run check             # tests the API key (read-only); add -- --order for a test order
   node src/run.js --fund    # buys each coin's starting balance on demo spot with USDT
   node src/run.js           # one run — check the output
   ```
3. `bash scripts/setup-mac.sh` — installs this bot's cron lines (hourly at
   :03, sync every 5 min) **next to TradeBot's** (only this checkout's lines
   are touched). It reuses the GitHub token TradeBot saved: add `inversBot`
   to that fine-grained token's repositories (*Contents: Read and write*).
   Note: re-running **TradeBot's** setup script removes every
   `exchange-run.sh` cron line, this bot's too — run this one again after it.
4. GitHub → inversBot → Settings → Pages → deploy from branch `main`, root.
   Dashboard: <https://alicetin1905-ux.github.io/inversBot/>.
5. ntfy: subscribe to the topic in `config.js` → `NOTIFY.NTFY_TOPIC`.

## Commands

```
node src/run.js              # one run: sync with Bybit, score, open/close trades
node src/run.js --sync       # sync positions/fills only — no new entries
node scripts/check-key.js    # test the API key: permissions, account, wallet (read-only)
node scripts/check-key.js --order  # ...plus one BTCUSD order far below market, cancelled at once
node src/run.js --fund       # buy (demo spot, USDT) the coins the wallet is missing
node src/run.js --close-all  # cancel all orders + close every inverse position
bash scripts/reset.sh demo   # close everything, every coin back to $200 worth
npm test                     # offline tests
npm run backtest             # replay the live rules on OKX history, in coins (-- --days 730)
```

From the phone, `control/commands.json` (each `id` runs once):

```json
[
  { "id": "fund-1", "action": "fund" },
  { "id": "sell-1", "action": "sell-removed" },
  { "id": "fix-1", "action": "adjust", "coin": "SOL", "amount": -0.12, "note": "manual trade" },
  { "id": "rebase-1", "action": "rebase" },
  { "id": "close-1", "action": "close-all" },
  { "id": "reset-1", "action": "reset", "clearHistory": true }
]
```

- `fund` — same as `--fund`.
- `sell-removed` — sell, at market on spot for USDT, the coins taken off
  `SYMBOLS`, and drop them from the books (kept in `account.retired`). A coin
  with an open position or order waits until that is closed.
- `adjust` — correct one coin's books by an amount **in that coin**.
- `rebase` — the wallet holds more or less of some coins for a reason that
  isn't a bot trade (bought/moved by hand): take the wallet as it is now as
  the reference for the balance check. The bot's balances don't change.

## TradingView

`tradingview/inversbot.pine` is the same strategy as a Pine Script v6
strategy: paste it into TradingView's Pine Editor and add it to a 4H chart of
the coin's USDT perp (e.g. `BYBIT:SOLUSDT.P`). The score matched the
backtest's score on 99% of 4H candles before the backtest got the daily pivot
(27-12-2026); the script doesn't have that pivot. The live order-flow part of
the score is not in it either. Not included: the limits across all coins (max open, per direction, per
candle, daily loss). TradingView counts P&L in USD, not in the coin.

## Weekly review

Every Sunday evening a scheduled Claude session reviews the week's trades and
writes a report in Dutch to `reports/` (`reports/YYYY-MM-DD.md`), with
improvement proposals. Each proposal has been tested on the 6-year backtest
and holds up in both halves. The session follows `agent/REVIEW.md`.

It never changes settings or code: it only proposes. The owner decides.

`npm run review` (or `node scripts/review.js --days 30` / `--all`) prints the
numbers it starts from:
- closed trades in R and coins;
- open positions;
- limit orders, filled or expired;
- every strong signal, with why it was or wasn't taken.

These come from the Mac's committed runs.

## Safety

- `TRADEBOT_HALT=1` in `.env` stops new entries; stops/targets stay on Bybit.
- **Health alarms** (ntfy): an entry refused for lack of the coin's free
  margin while slots are free (→ fund it), and a coin whose Bybit wallet
  differs from the bot's books by more than $5 worth for two runs in a row.
- Watchdog (GitHub Actions) alarms when the hourly run stops.
- Demo only: the Bybit client knows nothing but `api-demo.bybit.com`.

## Good to know

- **A long on an inverse contract is doubly long the coin in dollars**: the
  coin balance itself moves with the price, and so does the position. A short
  of about the coin balance's size is roughly dollar-neutral. Counted in
  coins — what this bot optimizes — only the trade's P&L matters.
- MNT has no OKX market: if Bybit's market data fails, MNT is skipped that run.
- **Backtest** (`scripts/backtest.js`, results in `backtest/REPORT.md`): it
  replays the live settings on OKX 1H history of each coin's USDT perp, with
  inverse P&L, fees and a balance per coin, all in coins. It compares the
  result with just holding the start coins. The score includes the daily pivot,
  as live. It leaves out funding, the live
  order-flow part of the score, and MNT, which has no OKX history.
