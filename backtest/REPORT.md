# InversBot backtest

Generated 2026-12-17T20:16Z by `node scripts/backtest.js --days 2190`.

```
InversBot backtest · 2020-12-18 → 2026-12-17 (2190 days) · 17 coins · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 15% of the coin, margin    1971    40%  1.22 +177.1%       -23.5%  27,345    9,867     -87%      -15.7%
1% of all coins, no per-coin cap                      1376    40%  1.26 +233.4%       -27.7%  32,900    9,867     -87%     -127.9%
2.5% of the coin, margin ≤ 25% (first setup)          1976    40%  1.25  +41.1%       -12.6%  13,924    9,867     -86%       -2.7%
live, no BTC filter                                   2086    40%  1.18 +167.2%       -24.4%  26,368    9,867     -88%      -15.7%
live, market entries (no pullback limit)              2386    41%  1.31 +292.5%       -22.2%  38,728    9,867     -81%      -16.0%

Per calendar year, every coin fresh at $200 on 1 Jan: in coins vs holding (PF) · trades
variant                                                      2020               2021               2022               2023               2024               2025               2026   years +
LIVE                                               +3.4% (1.56) 9  +42.3% (1.00) 320   +5.0% (1.11) 283  +35.3% (1.26) 349  +40.7% (1.28) 332  +41.9% (1.21) 339   +2.5% (1.02) 334   7/7
2.5% of the coin, margin ≤ 25% (first setup)       +0.6% (1.50) 9  +10.4% (1.08) 320   +1.5% (1.12) 284   +6.6% (1.23) 349   +9.5% (1.26) 332   +7.9% (1.23) 339   +0.6% (1.01) 334   7/7
live, min score 70                                +2.6% (1.51) 11  +51.3% (1.28) 267   +1.8% (1.15) 245  +26.3% (1.16) 312  +28.2% (1.24) 267  +58.8% (1.39) 267   -3.1% (0.93) 285   6/7
live, min score 75                                 +0.8% (1.38) 8  +55.8% (1.41) 196  +42.1% (1.68) 167  +20.2% (1.15) 237  +18.7% (1.20) 190  +68.2% (1.73) 204  +21.9% (1.14) 200   7/7
live, no BTC filter                               +2.5% (1.26) 10  +49.3% (1.00) 342   -1.3% (1.05) 291  +28.9% (1.19) 371  +24.2% (1.15) 361  +36.3% (1.14) 354   +9.6% (1.11) 356   6/7

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
NEAR          158.73          3759   +2268.5%     122    60   1.260 → 2.329
XLM             1100         23220   +2010.4%     124    59   0.18177 → 0.12151
SUI           157.47          1402    +790.4%      77    40   1.270 → 0.57660
AVAX           58.57        337.76    +476.7%     109    53   3.415 → 6.028
SOL            66.23        127.11     +91.9%     118    48   3.020 → 57.89
DOGE           52411         94818     +80.9%     117    44   0.00382 → 0.04745
XRP           354.23        532.29     +50.3%     145    63   0.56460 → 0.77590
AAVE           2.346         2.090     -10.9%     119    45   85.24 → 94.30
BCH          0.64954       0.23863     -63.3%     131    55   307.91 → 184.81
ETH          0.30850       0.10392     -66.3%     109    41   648.30 → 1487
HYPE           8.044         2.548     -68.3%      35    12   24.86 → 65.06
LINK           14.85         3.177     -78.6%     133    51   13.46 → 7.585
ADA             1228        187.55     -84.7%     130    48   0.16286 → 0.12990
UNI            54.00         4.533     -91.6%     121    42   3.704 → 4.131
BTC          0.00879       0.00048     -94.5%     145    55   22761 → 46187
DOT            37.65         1.134     -97.0%     106    32   5.312 → 0.57930
LTC            1.867       0.02818     -98.5%     130    45   107.12 → 41.62

Missed limit entries (never filled): 1205 · still open at the end (marked at the last price): 1
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```
