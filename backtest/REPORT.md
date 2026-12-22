# InversBot backtest

Generated 2026-12-22T00:14Z by `node scripts/backtest.js --days 2190`.

```
InversBot backtest · 2020-12-23 → 2026-12-22 (2190 days) · 11 coins traded (BTC only as the filter) · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 10% of the coin, margin    1570    53%  1.52 +396.0%       -19.1%  42,633    8,595     -81%      -10.6%
1% of all coins, no per-coin cap                      1178    54%  1.48 +470.2%       -21.9%  49,009    8,595     -82%      -96.4%
2.5% of the coin, margin ≤ 25% (first setup)          1570    53%  1.48 +100.1%       -10.9%  17,201    8,595     -83%       -2.7%
live, no BTC filter                                   1673    52%  1.46 +401.4%       -21.7%  43,094    8,595     -82%      -10.6%
live, market entries (no pullback limit)              2292    53%  1.26 +283.6%       -25.6%  32,973    8,595     -79%      -10.9%

Per calendar year, every coin fresh at $200 on 1 Jan: in coins vs holding (PF) · trades
variant                                                      2020               2021               2022               2023               2024               2025               2026   years +
LIVE                                               -0.5% (0.72) 3  +48.7% (1.17) 243  +48.1% (1.55) 229  +43.6% (1.40) 255  +33.6% (1.31) 251  +57.9% (1.40) 290  +18.0% (1.26) 293   6/7
2.5% of the coin, margin ≤ 25% (first setup)       -0.2% (0.72) 3   +8.5% (1.07) 243  +15.6% (1.61) 229  +15.4% (1.48) 255  +11.6% (1.31) 251  +14.6% (1.39) 290   +4.4% (1.26) 293   6/7
live, min score 70                                 -1.8% (0.41) 4  +56.8% (1.43) 185  +20.4% (1.29) 183  +42.9% (1.52) 209  +28.6% (1.32) 189  +51.8% (1.41) 219  +11.7% (1.13) 231   6/7
live, min score 75                                 -2.9% (0.00) 3  +30.0% (1.58) 134  +35.1% (1.61) 122  +33.0% (1.49) 166  +26.3% (1.25) 133  +35.9% (1.43) 155  +10.6% (1.05) 164   6/7
live, no BTC filter                                -1.3% (0.43) 4  +60.9% (1.16) 260  +38.1% (1.42) 234  +41.1% (1.31) 272  +26.2% (1.21) 275  +50.5% (1.33) 299  +15.2% (1.21) 322   6/7

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
XLM             1269         88412   +6864.6%     161   104   0.15755 → 0.11143
NEAR          172.67          3403   +1871.1%     154    94   1.158 → 2.177
AAVE           2.425         21.96    +805.5%     152    84   82.46 → 91.74
DOGE           43365        170042    +292.1%     149    77   0.00461 → 0.04772
SOL            66.23        228.68    +245.3%     159    85   3.020 → 58.01
AVAX           66.49        215.74    +224.5%     142    78   3.008 → 5.728
SUI           157.47        253.28     +60.8%      99    53   1.270 → 0.55940
BCH          0.63026       0.50396     -20.0%     170    85   317.33 → 176.73
HYPE           8.044         4.549     -43.4%      50    23   24.86 → 65.23
XRP           484.97        179.84     -62.9%     186    86   0.41240 → 0.75390
ETH          0.31844       0.05312     -83.3%     148    65   628.06 → 1487

Missed limit entries (never filled): 950 · still open at the end (marked at the last price): 1
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```
