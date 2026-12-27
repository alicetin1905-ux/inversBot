# InversBot backtest

Generated 2026-12-27T09:55Z by `node scripts/backtest.js --days 2190`.

```
InversBot backtest · 2020-12-28 → 2026-12-27 (2190 days) · 11 coins traded (BTC only as the filter) · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 2% of all coins, max 20% of the coin, margin    1614    52%  1.39+1520.9%       -35.0% 145,576    8,981     -73%      -20.7%
1% of all coins, no per-coin cap                      1239    53%  1.40 +441.3%       -27.4%  48,614    8,981     -80%      -91.6%
2.5% of the coin, margin ≤ 25% (first setup)          1639    52%  1.34  +76.6%       -10.8%  15,864    8,981     -83%       -2.7%
live, no BTC filter                                   1721    51%  1.38+1783.9%       -30.3% 169,190    8,981     -74%      -20.7%
live, market entries (no pullback limit)              2273    53%  1.22+1224.7%       -39.2% 118,971    8,981     -75%      -21.0%

Per calendar year, every coin fresh at $200 on 1 Jan: in coins vs holding (PF) · trades
variant                                                      2020               2021               2022               2023               2024               2025               2026   years +
LIVE                                               -2.1% (0.00) 1  +83.1% (1.25) 261 +125.0% (1.60) 241  +80.9% (1.43) 270  +74.6% (1.35) 258 +127.3% (1.49) 292   +7.5% (1.14) 308   6/7
2.5% of the coin, margin ≤ 25% (first setup)       -0.3% (0.00) 1   +8.2% (1.08) 261  +16.6% (1.48) 241  +18.8% (1.54) 270  +11.7% (1.29) 258  +16.0% (1.48) 292   -0.0% (1.10) 308   5/7
live, min score 70                                 -2.1% (0.00) 1 +101.3% (1.56) 183  +39.4% (1.28) 191  +88.4% (1.58) 210  +57.0% (1.39) 190 +111.8% (1.44) 212  +24.7% (1.15) 228   6/7
live, min score 75                                 -2.1% (0.00) 1  +25.7% (1.48) 143  +63.3% (1.47) 139  +50.7% (1.32) 163  +82.6% (1.40) 136  +50.1% (1.32) 160  +13.7% (1.02) 180   6/7
live, no BTC filter                                -4.2% (0.00) 2  +86.7% (1.22) 278 +108.4% (1.50) 246  +65.8% (1.31) 289  +35.9% (1.14) 287 +101.6% (1.42) 303  +14.1% (1.14) 343   6/7

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
XLM             1309        633988  +48327.2%     172   110   0.15277 → 0.11618
NEAR          167.03          6323   +3685.8%     158    95   1.197 → 2.240
DOGE           43039        610044   +1317.4%     158    82   0.00465 → 0.04888
SOL            66.23        442.61    +568.3%     161    83   3.020 → 60.46
AAVE           2.362         6.787    +187.3%     165    89   84.67 → 95.79
SUI           157.47        242.14     +53.8%     102    57   1.270 → 0.57570
AVAX           68.26         33.66     -50.7%     150    78   2.930 → 5.781
HYPE           8.044         2.588     -67.8%      52    25   24.86 → 69.17
BCH          0.54431       0.01868     -96.6%     172    83   367.44 → 187.20
XRP           666.00         10.38     -98.4%     196    90   0.30030 → 0.80720
ETH          0.27501       0.00026     -99.9%     128    52   727.25 → 1599

Missed limit entries (never filled): 1002 · still open at the end (marked at the last price): 1
Not included: funding (in the coin), the live order-flow part of the score (~17%), the daily loss limit.
```
