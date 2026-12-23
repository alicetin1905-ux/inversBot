# InversBot backtest

Generated 2026-12-23T22:56Z by `node scripts/backtest.js --days 2190`.

```
InversBot backtest · 2020-12-24 → 2026-12-23 (2190 days) · 11 coins traded (BTC only as the filter) · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 20% of the coin, margin    1558    53%  1.44 +433.2%       -22.4%  47,546    8,917     -81%      -20.7%
1% of all coins, no per-coin cap                      1209    54%  1.48 +468.3%       -21.8%  50,677    8,917     -82%      -99.9%
2.5% of the coin, margin ≤ 25% (first setup)          1571    53%  1.48  +99.1%       -11.1%  17,758    8,917     -83%       -2.7%
live, no BTC filter                                   1658    52%  1.39 +436.4%       -24.7%  47,833    8,917     -83%      -20.7%
live, market entries (no pullback limit)              2210    53%  1.25 +356.1%       -29.4%  40,674    8,917     -79%      -21.0%

Per calendar year, every coin fresh at $200 on 1 Jan: in coins vs holding (PF) · trades
variant                                                      2020               2021               2022               2023               2024               2025               2026   years +
LIVE                                               +0.3% (1.48) 2  +76.5% (1.18) 243  +54.2% (1.49) 229  +47.1% (1.35) 255  +42.9% (1.34) 251  +65.7% (1.34) 290  +22.0% (1.25) 295   7/7
2.5% of the coin, margin ≤ 25% (first setup)       +0.1% (1.68) 2   +8.5% (1.07) 243  +15.6% (1.61) 229  +15.4% (1.48) 255  +11.6% (1.31) 251  +14.6% (1.39) 290   +4.0% (1.25) 295   7/7
live, min score 70                                 +0.0% (1.13) 2  +81.3% (1.39) 185  +24.6% (1.30) 183  +44.4% (1.44) 209  +37.3% (1.37) 189  +57.5% (1.37) 219  +15.6% (1.13) 232   7/7
live, min score 75                                 -1.0% (0.00) 1  +52.2% (1.48) 134  +40.6% (1.64) 122  +31.8% (1.39) 166  +35.2% (1.29) 133  +40.2% (1.46) 155  +13.3% (1.04) 165   6/7
live, no BTC filter                                -1.7% (0.39) 4  +86.3% (1.18) 260  +38.2% (1.36) 234  +41.4% (1.24) 272  +33.7% (1.23) 275  +54.8% (1.27) 299  +15.7% (1.20) 324   6/7

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
XLM             1263        117179   +9180.0%     162   104   0.15839 → 0.11395
NEAR          188.50          3320   +1661.4%     153    93   1.061 → 2.193
AAVE           2.490         22.95    +821.5%     153    84   80.31 → 91.58
DOGE           43621        188478    +332.1%     150    78   0.00458 → 0.04939
SOL            66.23        243.61    +267.8%     159    85   3.020 → 58.86
AVAX           64.29        169.19    +163.2%     141    78   3.111 → 5.789
SUI           157.47        115.31     -26.8%      99    53   1.270 → 0.56630
HYPE           8.044         1.362     -83.1%      50    23   24.86 → 67.78
BCH          0.67360       0.09404     -86.0%     170    85   296.91 → 181.54
XRP           589.80         10.48     -98.2%     187    87   0.33910 → 0.77070
ETH          0.32661       0.00053     -99.8%     134    56   612.35 → 1519

Missed limit entries (never filled): 944 · still open at the end (marked at the last price): 0
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```
