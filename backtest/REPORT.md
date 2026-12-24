# InversBot backtest

Generated 2026-12-24T01:33Z by `node scripts/backtest.js --days 2190`.

```
InversBot backtest · 2020-12-25 → 2026-12-24 (2190 days) · 11 coins traded (BTC only as the filter) · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 2% of all coins, max 20% of the coin, margin    1558    53%  1.48+1454.8%       -30.4% 140,068    9,009     -74%      -20.7%
1% of all coins, no per-coin cap                      1209    54%  1.48 +472.5%       -21.7%  51,574    9,009     -82%     -100.8%
2.5% of the coin, margin ≤ 25% (first setup)          1571    53%  1.48  +99.2%       -11.2%  17,944    9,009     -83%       -2.7%
live, no BTC filter                                   1657    52%  1.42+1552.3%       -34.5% 148,852    9,009     -77%      -20.7%
live, market entries (no pullback limit)              2210    53%  1.25+1065.1%       -38.9% 104,963    9,009     -75%      -21.0%

Per calendar year, every coin fresh at $200 on 1 Jan: in coins vs holding (PF) · trades
variant                                                      2020               2021               2022               2023               2024               2025               2026   years +
LIVE                                               +0.5% (1.48) 2 +103.2% (1.11) 243 +117.0% (1.65) 229  +75.9% (1.43) 255  +58.8% (1.30) 251 +106.6% (1.37) 290  +30.5% (1.25) 295   7/7
2.5% of the coin, margin ≤ 25% (first setup)       +0.1% (1.63) 2   +8.5% (1.07) 243  +15.6% (1.61) 229  +15.4% (1.48) 255  +11.6% (1.31) 251  +14.6% (1.39) 290   +4.0% (1.25) 295   7/7
live, min score 70                                 +0.0% (1.12) 2 +119.9% (1.34) 185  +37.5% (1.28) 183  +79.3% (1.51) 209  +46.9% (1.33) 189  +97.0% (1.37) 219  +20.5% (1.13) 232   7/7
live, min score 75                                 -2.0% (0.00) 1  +61.5% (1.50) 134  +70.8% (1.57) 122  +58.2% (1.45) 166  +47.8% (1.19) 133  +66.3% (1.36) 155  +16.9% (1.04) 165   6/7
live, no BTC filter                                -3.3% (0.39) 4 +133.8% (1.10) 260  +91.1% (1.49) 234  +78.2% (1.38) 272  +38.2% (1.17) 275  +90.4% (1.31) 299  +29.5% (1.22) 324   6/7

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
XLM             1269        440753  +34635.7%     162   104   0.15762 → 0.11453
NEAR          191.11          7007   +3566.6%     153    93   1.046 → 2.198
DOGE           44843        607459   +1254.6%     150    78   0.00446 → 0.04952
SOL            66.23        697.94    +953.9%     159    85   3.020 → 58.92
AAVE           2.560         19.72    +670.0%     153    84   78.11 → 92.44
AVAX           64.23        166.72    +159.6%     141    78   3.114 → 5.824
SUI           157.47        115.31     -26.8%      99    53   1.270 → 0.56960
HYPE           8.044         1.396     -82.6%      50    23   24.86 → 68.41
BCH          0.67299       0.10878     -83.8%     170    85   297.18 → 182.29
XRP           578.03         9.392     -98.4%     187    87   0.34600 → 0.77290
ETH          0.32837       0.00054     -99.8%     134    56   609.07 → 1525

Missed limit entries (never filled): 945 · still open at the end (marked at the last price): 1
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```
