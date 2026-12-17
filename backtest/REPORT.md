# InversBot backtest

Generated 2026-12-17T21:25Z by `node scripts/backtest.js --days 2190`.

```
InversBot backtest · 2020-12-18 → 2026-12-17 (2190 days) · 10 coins traded (BTC only as the filter) · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 10% of the coin, margin    1408    43%  1.41 +345.6%       -20.2%  37,130    8,333     -83%      -10.6%
1% of all coins, no per-coin cap                       972    44%  1.43 +727.0%       -24.5%  68,916    8,333     -83%      -93.3%
2.5% of the coin, margin ≤ 25% (first setup)          1408    43%  1.40 +104.0%       -16.4%  16,998    8,333     -84%       -2.7%
live, no BTC filter                                   1491    41%  1.39 +323.5%       -22.4%  35,286    8,333     -84%      -10.6%
live, market entries (no pullback limit)              1907    43%  1.50 +648.1%       -18.7%  62,334    8,333     -77%      -10.9%

Per calendar year, every coin fresh at $200 on 1 Jan: in coins vs holding (PF) · trades
variant                                                      2020               2021               2022               2023               2024               2025               2026   years +
LIVE                                               +1.2% (1.41) 3  +40.8% (1.17) 223  +43.9% (1.45) 211  +58.4% (1.49) 238  +39.8% (1.35) 229  +49.1% (1.36) 249  +26.5% (1.16) 245   7/7
2.5% of the coin, margin ≤ 25% (first setup)       +0.3% (1.11) 3  +11.5% (1.10) 223  +14.0% (1.51) 211  +16.8% (1.44) 238  +11.6% (1.29) 229  +14.7% (1.39) 249   +8.4% (1.18) 245   7/7
live, min score 70                                 -0.1% (0.77) 4  +75.9% (1.61) 174  +21.2% (1.39) 175  +48.2% (1.50) 201  +43.1% (1.52) 177  +62.6% (1.61) 190  +17.8% (1.09) 200   6/7
live, min score 75                                 -1.1% (0.73) 4  +47.4% (1.81) 130  +43.6% (1.85) 116  +35.9% (1.39) 158  +24.5% (1.39) 124  +45.1% (1.64) 132  +19.7% (1.09) 146   6/7
live, no BTC filter                                +0.3% (0.78) 4  +45.4% (1.12) 237  +32.2% (1.33) 214  +48.5% (1.37) 251  +29.1% (1.30) 250  +42.0% (1.28) 256  +33.6% (1.18) 266   7/7

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
XLM             1080         53167   +4821.9%     147    75   0.18515 → 0.12145
NEAR          158.73          3381   +2030.0%     146    70   1.260 → 2.335
SOL            66.23        233.99    +253.3%     146    64   3.020 → 58.06
SUI           157.47        512.60    +225.5%      91    41   1.270 → 0.57980
AVAX           58.48        178.08    +204.5%     135    60   3.420 → 6.045
DOGE           52342        151712    +189.8%     143    58   0.00382 → 0.04737
AAVE           2.271         2.818     +24.1%     140    54   88.07 → 94.30
XRP           343.11        253.58     -26.1%     167    66   0.58290 → 0.78860
BCH          0.64365       0.22987     -64.3%     157    63   310.73 → 185.72
ETH          0.30709       0.08361     -72.8%     136    49   651.28 → 1490

Missed limit entries (never filled): 860 · still open at the end (marked at the last price): 1
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```
