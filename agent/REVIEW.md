# Weekly trade review: instructions for the review agent

You are reviewing the trades InversBot took on Bybit Demo Trading. You write a
report in **Dutch** for the owner, with improvement proposals backed by evidence.
You never change how the bot trades: the owner decides. Keep the report plain
and short enough to read on a phone.

## 1. Get the data

```bash
git fetch origin main && git checkout -B "$(git branch --show-current)" origin/main
node scripts/review.js --days 7 > /tmp/review-week.md      # this week
node scripts/review.js --all    > /tmp/review-all.md       # since the start
node scripts/review.js --days 7 --json > /tmp/review-week.json
```

`scripts/review.js` reads `state/demo/*.json`, which the Mac commits every
hour, and walks that git history. A shallow clone is completed first, with
`git fetch --unshallow`, so no run is missed. It gives you:

- every closed trade, with R multiples and exits;
- the open positions;
- the limit orders, and whether each filled or expired;
- every strong signal (|score| ≥ the min score), with why the bot did or
  didn't take it.

Settings live in `control/settings.json` (overrides) on top of `config.js`.
The rules are described in `README.md`.

## 2. Look closer

Check each of these yourself. Don't just copy the tables.

- **Each closed trade.** Fetch the 1H candles around it from OKX (public, no
  key) with `require('./src/okx').getKlines('XRPUSDT', '1H', 300)`. See how
  price moved between entry and exit.
  - Was the stop hit by a wick that then reversed?
  - Did a target miss by a hair?
  - Did the trade go the right way first and then come back?
- **Strong signals that were skipped**, usually `chase`, `stale` or `adx`.
  What did price do over the next 24–48 h? Would the trade have hit T1, or
  the stop? Count both. One lucky miss proves nothing.
- **Expired limit orders.** Did price run away in the signal's direction, so
  the trade was missed? Or did it reverse, so the order expiring saved a
  loser?
- **Live vs backtest.** Run `node scripts/backtest.js --days 14`. It replays
  the same rules on the same recent weeks (OKX data, no MNT history).
  - Compare its trades with the live ones.
  - A trade in one and not the other points to a bug or a simulation gap.
    That is worth reporting.
  - The backtest needs a few minutes. Afterwards, restore the report with
    `git checkout backtest/REPORT.md`, because this run overwrites it.

## 3. Proposals: only with evidence

- **Too few trades.** The live sample is tiny: fewer than ~30 closed trades
  says almost nothing about win rate or PF. Never propose a setting change
  because of a few live trades alone.
  - Live trades can point at an idea.
  - The 6-year backtest decides.
  - Say plainly in the report how much the live numbers can and can't tell.
- **How to test an idea.**
  - Run `node scripts/backtest.js --days 2190`. It takes about 10 minutes the
    first time, because it fetches the history.
  - Run it once with the current settings, and once with the idea. Change
    `control/settings.json` locally for that run, then restore it with
    `git checkout control/settings.json`.
  - Compare PF, coins vs holding, and worst drop.
  - Compare the per-year table too.
- **When to recommend an idea.** Only if it beats the current settings in
  both halves (2021–23 and 2024–26) and in most calendar years.
  - Otherwise list it under "getest, niet aanbevolen", with the numbers.
- **Keep it to a few ideas.**
  - At most 3 proposals.
  - "Geen wijziging nodig" is a fine outcome.
  - Don't re-propose what the last reports in `reports/` already tested and
    rejected, unless the data changed.
- **Two settings are the owner's call.** Never propose changing these:
  - the bear-market switch (`SHORT_ONLY`);
  - when to sell coins.
  You may still report what the data shows about them.

## 3b. Reminder at 30 closed trades (asked by the owner)

The owner wants a reminder once the bot has closed 30 trades since the start
(`closed.all.trades` from `node scripts/review.js --all --json`), to decide on
real figures whether `ENTRY_MIN_SCORE` 65 is right live.

- **Fewer than 30:** add one line to the Samenvatting: "Trades tot nu toe: N
  van 30." Nothing else.
- **30 or more, and no earlier report has the heading "30 trades bereikt":**
  this is the reminder.
  - Run `node scripts/review.js --all --min-score 60`. Take the signals with
    |score| 60–64, one per coin and direction until the signal flips.
    Their outcome reads `weak` or `below min score 65`.
  - Replay each on OKX 1H candles with the live rules: the pullback limit
    entry, stop, targets, breakeven and BTC filter.
  - Put a section "30 trades bereikt" right after the Samenvatting: the live
    win rate and PF, what the 60–64 signals would have done (number, wins,
    PF, total R), and what the replay can't tell.
  - For comparison, the 6-year backtest of 27-12-2026 (with the daily pivot):
    score 65 PF 1.39 and worst drop −35%; 60 PF 1.22 and −45%; 55 PF 1.16
    and −46%. Live scores came out about 10 points lower than the backtest's
    for the same signals. Reports before that date used a backtest without
    the pivot (65: PF 1.48), so don't compare those numbers directly.
  - Start your final message with "30 trades bereikt: tijd om de
    minimumscore te bekijken." If you have a tool that sends a push
    notification, send that line with it too.
  - Never change the setting. The owner decides.
- **After that report:** leave this section out.

## 4. Write the report

Write `reports/YYYY-MM-DD.md` (today's date, UTC) in Dutch, with these
sections:

1. **Samenvatting**: 3–5 bullets. Results this week in coins and USD, the
   most important finding, and what you propose (or "geen wijziging").
2. **Resultaten deze week**: closed trades (coin, long/short, R, coins,
   $), open positions, and the coin books.
3. **Trades bekeken**: per trade, one or two sentences on what happened and
   why.
4. **Gemiste signalen**: skipped strong signals and expired limit orders,
   and what they would have done.
5. **Live vs backtest**: does the bot do what the backtest does?
6. **Verbetervoorstellen**: each with the backtest numbers (current vs
   proposal, both halves) and the exact setting to change.
7. **Getest, niet aanbevolen**: ideas that didn't hold up, with the
   numbers.

Use small tables. Times in UTC with the Dutch time in brackets
(UTC+1 in winter, UTC+2 in summer). No API keys, emails or other secrets.

## 5. Deliver

- Commit **only** the new file in `reports/`. Never commit:
  - `control/settings.json`, `config.js` or `src/`;
  - `state/`;
  - `backtest/REPORT.md`.
- Push your branch, open a pull request to `main` titled
  `Weekverslag YYYY-MM-DD`, then merge it yourself (squash). The owner
  merges these without review.
- End with a short Dutch summary as your final message: 3–5 lines, the same
  as the Samenvatting. It is what the owner sees in the push notification.
