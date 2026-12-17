# InversBot backtest

Generated 2026-12-17T22:26Z by `node scripts/backtest.js --days 2190`.

```
InversBot backtest · 2020-12-18 → 2026-12-17 (2190 days) · 11 coins traded (BTC only as the filter) · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 10% of the coin, margin    1518    44%  1.47 +404.4%       -23.1%  44,269    8,776     -81%      -10.6%
1% of all coins, no per-coin cap                      1063    45%  1.45 +498.1%       -25.7%  52,491    8,776     -84%      -95.7%
2.5% of the coin, margin ≤ 25% (first setup)          1518    44%  1.47 +118.3%       -14.0%  19,162    8,776     -84%       -2.7%
live, no BTC filter                                   1613    42%  1.42 +420.8%       -26.1%  45,702    8,776     -82%      -10.6%
live, market entries (no pullback limit)              2137    44%  1.41 +556.3%       -23.1%  57,596    8,776     -80%      -10.9%

Per calendar year, every coin fresh at $200 on 1 Jan: in coins vs holding (PF) · trades
variant                                                      2020               2021               2022               2023               2024               2025               2026   years +
LIVE                                               -0.9% (0.59) 4  +42.8% (1.11) 234  +46.2% (1.45) 225  +40.8% (1.26) 251  +32.4% (1.24) 238  +50.9% (1.32) 281  +26.7% (1.27) 277   6/7
2.5% of the coin, margin ≤ 25% (first setup)       -0.3% (0.65) 4  +11.0% (1.07) 234  +14.5% (1.49) 225  +13.8% (1.26) 251  +11.2% (1.26) 238  +14.1% (1.34) 281   +5.0% (1.22) 277   6/7
live, min score 70                                 -2.2% (0.41) 5  +86.2% (1.45) 180  +17.7% (1.29) 183  +41.8% (1.36) 206  +45.2% (1.44) 183  +43.8% (1.33) 211  +14.0% (1.12) 220   6/7
live, min score 75                                 -3.6% (0.00) 4  +49.5% (1.64) 132  +34.3% (1.63) 121  +36.5% (1.36) 164  +29.9% (1.39) 129  +31.2% (1.36) 154  +13.2% (1.04) 157   6/7
live, no BTC filter                                -1.7% (0.42) 5  +53.5% (1.08) 250  +34.9% (1.33) 229  +39.1% (1.22) 268  +22.9% (1.14) 260  +41.5% (1.24) 290  +25.1% (1.24) 302   6/7

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
XLM             1080         49768   +4506.5%     152    77   0.18512 → 0.12176
NEAR          158.73          4070   +2464.2%     148    73   1.260 → 2.309
AVAX           58.74        317.44    +440.4%     137    65   3.405 → 6.027
DOGE           51733        217043    +319.5%     145    64   0.00387 → 0.04711
SOL            66.23        269.01    +306.2%     159    75   3.020 → 57.86
SUI           157.47        632.47    +301.6%      95    43   1.270 → 0.57710
AAVE           2.214         4.229     +91.0%     146    59   90.32 → 94.09
HYPE           8.044         3.740     -53.5%      50    17   24.86 → 64.01
BCH          0.63822       0.19051     -70.2%     167    69   313.37 → 184.74
XRP           342.64         44.60     -87.0%     176    68   0.58370 → 0.78000
ETH          0.30580       0.02407     -92.1%     143    51   654.02 → 1490

Missed limit entries (never filled): 917 · still open at the end (marked at the last price): 0
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```
