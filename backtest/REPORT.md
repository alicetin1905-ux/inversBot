# InversBot backtest

Generated 2026-12-17T19:21Z with `node scripts/backtest.js`, using the live control/settings.json. Prices are OKX 1H candles of each coin's USDT perp.

## Two years (--days 730)

```
InversBot backtest · 2024-12-17 → 2026-12-17 (730 days) · 17 coins · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 15% of the coin, margin     692    39%  1.05   +8.5%       -26.7%   1,438    1,326     -68%      -15.6%
1% of all coins, no per-coin cap                       692    39%  1.02   -0.8%       -40.9%   1,316    1,326     -73%      -71.8%
2.5% of the coin, margin ≤ 25% (first setup)           692    39%  1.06   +1.5%        -6.9%   1,345    1,326     -65%       -2.7%
live, no BTC filter                                    730    39%  1.04   +8.1%       -22.7%   1,433    1,326     -67%      -15.7%
live, market entries (no pullback limit)               808    38%  1.00  +13.3%       -23.1%   1,502    1,326     -59%      -16.0%

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
ETH          0.05080       0.15310    +201.4%      38    16   3937 → 1487
XLM           452.01          1332    +194.7%      35    16   0.44247 → 0.12053
DOGE          500.06        892.77     +78.5%      41    16   0.39995 → 0.04745
NEAR           30.37         49.03     +61.4%      40    17   6.585 → 2.335
XRP            76.57        118.04     +54.2%      40    18   2.612 → 0.77590
BCH          0.37258       0.39000      +4.7%      42    18   536.80 → 184.93
LTC            1.580         1.643      +4.0%      45    18   126.62 → 41.62
ADA           186.24        159.86     -14.2%      44    17   1.074 → 0.12990
AVAX           4.098         3.336     -18.6%      41    17   48.80 → 6.054
SUI            42.97         34.53     -19.7%      47    21   4.654 → 0.57390
HYPE           8.044         6.369     -20.8%      35    12   24.86 → 65.40
BTC          0.00187       0.00142     -24.1%      44    20   106733 → 46187
UNI            12.25         8.789     -28.3%      36    15   16.32 → 4.125
SOL          0.88331       0.49276     -44.2%      36    11   226.42 → 57.89
AAVE         0.54678       0.30417     -44.4%      43    14   365.78 → 93.96
LINK           7.159         2.784     -61.1%      46    16   27.94 → 7.585
DOT            23.14         6.373     -72.5%      39    11   8.644 → 0.57930

Missed limit entries (never filled): 386 · still open at the end (marked at the last price): 1
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```

## Previous year (--days 365 --end-days 365)

```
InversBot backtest · 2024-12-17 → 2025-12-17 (365 days) · 17 coins · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 15% of the coin, margin     345    40%  1.14  +35.0%       -13.8%   2,362    1,749     -54%      -15.6%
1% of all coins, no per-coin cap                       345    40%  1.15  +44.8%       -14.9%   2,534    1,749     -52%      -57.7%
2.5% of the coin, margin ≤ 25% (first setup)           345    40%  1.17   +7.2%        -2.8%   1,874    1,749     -55%       -2.6%
live, no BTC filter                                    361    39%  1.07  +28.7%       -14.1%   2,251    1,749     -54%      -15.6%
live, market entries (no pullback limit)               412    38%  1.00   +3.1%       -23.1%   1,803    1,749     -56%      -15.9%

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
ETH          0.05080       0.13785    +171.3%      15     9   3937 → 2819
XRP            76.57        176.11    +130.0%      24    14   2.612 → 1.864
XLM           452.01        945.83    +109.3%      13     6   0.44247 → 0.21202
ADA           186.24        329.27     +76.8%      16     7   1.074 → 0.36850
SOL          0.88331         1.489     +68.6%      17     7   226.42 → 122.31
DOT            23.14         35.97     +55.5%      15     6   8.644 → 1.815
UNI            12.25         19.03     +55.3%      16     8   16.32 → 4.949
HYPE           8.044         10.58     +31.6%      18     8   24.86 → 24.74
AVAX           4.098         5.347     +30.5%      20     8   48.80 → 11.87
BCH          0.37258       0.46680     +25.3%      30    14   536.80 → 546.00
BTC          0.00187       0.00176      -5.9%      21     9   106733 → 85977
NEAR           30.37         24.32     -19.9%      20     7   6.585 → 1.485
LINK           7.159         5.161     -27.9%      22     7   27.94 → 12.28
DOGE          500.06        233.40     -53.3%      19     5   0.39995 → 0.12637
LTC            1.580       0.73075     -53.7%      27     8   126.62 → 76.13
AAVE         0.54678       0.23961     -56.2%      28     9   365.78 → 179.91
SUI            42.97         15.52     -63.9%      24     7   4.654 → 1.424

Missed limit entries (never filled): 203 · still open at the end (marked at the last price): 4
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```

## Last year (--days 365)

```
InversBot backtest · 2025-12-17 → 2026-12-17 (365 days) · 17 coins · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 15% of the coin, margin     347    37%  1.00   -4.2%       -16.9%   2,213    2,309     -53%      -15.7%
1% of all coins, no per-coin cap                       347    37%  0.95  -10.5%       -20.2%   2,068    2,309     -53%      -65.8%
2.5% of the coin, margin ≤ 25% (first setup)           347    37%  0.97   -1.1%        -4.0%   2,284    2,309     -53%       -2.7%
live, no BTC filter                                    369    38%  1.06   +0.2%       -19.0%   2,314    2,309     -52%      -15.7%
live, market entries (no pullback limit)               397    37%  0.96   -2.2%       -28.3%   2,259    2,309     -54%      -16.0%

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
DOGE            1579          5644    +257.5%      22    11   0.12669 → 0.04745
LTC            2.626         6.311    +140.3%      17     9   76.16 → 41.62
SUI           140.17        316.73    +126.0%      23    14   1.427 → 0.57390
XLM           944.15          1391     +47.3%      21     9   0.21183 → 0.12053
NEAR          134.77        184.63     +37.0%      21     9   1.484 → 2.335
AAVE           1.116         1.493     +33.8%      15     5   179.23 → 93.96
ETH          0.07089       0.05980     -15.6%      23     7   2821 → 1487
BTC          0.00233       0.00183     -21.6%      23    11   85843 → 46187
UNI            40.56         30.92     -23.8%      19     6   4.931 → 4.125
BCH          0.36765       0.27237     -25.9%      12     4   544.00 → 184.93
LINK           16.34         8.788     -46.2%      24     9   12.24 → 7.585
AVAX           16.83         8.928     -46.9%      22     9   11.89 → 6.054
ADA           543.18        265.45     -51.1%      28    10   0.36820 → 0.12990
HYPE           8.040         2.844     -64.6%      17     4   24.88 → 65.40
XRP           106.61         36.83     -65.5%      17     4   1.876 → 0.77590
SOL            1.627       0.52221     -67.9%      19     4   122.92 → 57.89
DOT           110.50         18.77     -83.0%      24     5   1.810 → 0.57930

Missed limit entries (never filled): 184 · still open at the end (marked at the last price): 1
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```
