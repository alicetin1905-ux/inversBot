# InversBot backtest

Generated 2026-12-17T21:53Z by `node scripts/backtest.js --days 2190`.

```
InversBot backtest · 2020-12-18 → 2026-12-17 (2190 days) · 11 coins traded (BTC only as the filter) · $200 per coin at the start
no OKX history: MNTUSD

"coins" = what the trading added in coins: the end value vs just holding the start coins (same prices).
worst drop = deepest fall of that ratio; $ drop = deepest fall of the dollar value (price moves included).

variant                                             trades  win%    PF   coins   worst drop   $ end   held $   $ drop  worst trade
LIVE: 1% of all coins, max 10% of the coin, margin    1447    42%  1.43 +322.9%       -20.2%  37,459    8,857     -83%      -10.6%
1% of all coins, no per-coin cap                      1005    43%  1.43 +672.3%       -24.5%  68,402    8,857     -83%      -93.3%
2.5% of the coin, margin ≤ 25% (first setup)          1447    42%  1.42 +102.0%       -15.0%  17,887    8,857     -84%       -2.7%
live, no BTC filter                                   1533    41%  1.40 +294.3%       -22.4%  34,926    8,857     -84%      -10.6%
live, market entries (no pullback limit)              1940    43%  1.49 +604.6%       -18.7%  62,399    8,857     -77%      -10.9%

Per calendar year, every coin fresh at $200 on 1 Jan: in coins vs holding (PF) · trades
variant                                                      2020               2021               2022               2023               2024               2025               2026   years +
LIVE                                               +1.2% (1.41) 3  +40.8% (1.17) 223  +43.9% (1.45) 211  +58.4% (1.49) 238  +39.8% (1.35) 229  +53.4% (1.38) 268   -1.3% (1.04) 265   6/7
2.5% of the coin, margin ≤ 25% (first setup)       +0.3% (1.11) 3  +11.5% (1.10) 223  +14.0% (1.51) 211  +16.8% (1.44) 238  +11.6% (1.29) 229  +14.4% (1.38) 268   -1.8% (1.01) 265   6/7
live, min score 70                                 -0.1% (0.77) 4  +75.9% (1.61) 174  +21.2% (1.39) 175  +48.2% (1.50) 201  +43.1% (1.52) 177  +53.5% (1.51) 203   +4.6% (1.03) 213   6/7
live, min score 75                                 -1.1% (0.73) 4  +47.4% (1.81) 130  +43.6% (1.85) 116  +35.9% (1.39) 158  +24.5% (1.39) 124  +43.1% (1.59) 145   +9.4% (1.02) 154   6/7
live, no BTC filter                                +0.3% (0.78) 4  +45.4% (1.12) 237  +32.2% (1.33) 214  +48.5% (1.37) 251  +29.1% (1.30) 250  +46.7% (1.31) 275   +1.3% (1.06) 289   7/7

Per coin (live settings) — balance in the coin itself:
coin           start           end   in coins  trades  wins   price then → now
XLM             1080         45570   +4118.6%     146    74   0.18515 → 0.12145
NEAR          158.73          3529   +2123.2%     145    70   1.260 → 2.335
SOL            66.23        237.81    +259.1%     145    64   3.020 → 58.06
AVAX           58.48        208.28    +256.2%     132    59   3.420 → 6.045
DOGE           52342        160325    +206.3%     142    58   0.00382 → 0.04737
SUI           157.47        390.38    +147.9%      90    40   1.270 → 0.57980
AAVE           2.271         2.818     +24.1%     140    54   88.07 → 94.30
XRP           343.11        227.92     -33.6%     168    66   0.58290 → 0.78860
BCH          0.64365       0.23821     -63.0%     155    62   310.73 → 185.72
HYPE           8.044         2.820     -64.9%      48    14   24.86 → 65.12
ETH          0.30709       0.08323     -72.9%     136    49   651.28 → 1490

Missed limit entries (never filled): 871 · still open at the end (marked at the last price): 1
Not included: funding (in the coin), the live order-flow part of the score (~20%), the daily loss limit.
```
