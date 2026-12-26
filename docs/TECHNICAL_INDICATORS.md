# Technical Indicator Intelligence

## Asset-detail experience

Every security detail page exposes a **Technical Indicators** tab backed by
`GET /api/securities/:ticker/technical-indicators`. The endpoint analyzes the
security's available OHLCV bars and returns the latest daily readings, their
family, value, rule-based bias, explanation, and the threshold/rule used.

The dashboard reports each reading as:
- **Bullish**: the rule currently points in a positive direction or identifies a
  positive-momentum / oversold-watch condition.
- **Hold / Neutral**: mixed, middle-of-range, or stretched conditions for which
  the indicator alone does not provide a directional conclusion.
- **Bearish**: the rule currently points in a negative direction.
- **Non-directional**: the indicator measures volatility or range size rather
  than direction and is excluded from directional vote counts.
- **Unavailable**: the input history or denominator is insufficient (for
  example, zero volume for a volume ratio). It is excluded from all scores and
  is not counted as neutral or non-directional.

## Indicator families

The initial implementation calculates a broad daily set across four families:

- **Trend**: SMA 20/50/200 positioning, SMA 20 slope, EMA 12/26 relationship,
  EMA 21 positioning, EMA 50 slope, MACD histogram, ADX/+DI/-DI, Ichimoku cloud,
  and Aroon.
- **Momentum**: RSI 14, Stochastic %K 14, Williams %R 14, CCI 20, ROC 12,
  and 10-session price momentum.
- **Volume**: MFI 14, OBV 20-session slope, Chaikin Money Flow 20, relative
  volume, 20-session VWAP positioning, and Accumulation/Distribution slope.
- **Volatility**: ATR 14, Bollinger %B and bandwidth, Donchian 20 position,
  and Keltner channel position.

Indicators requiring longer history are omitted until the required history
exists. Less than 30 valid daily bars returns an explicit insufficient-data
report; 30–199 bars are partial coverage; 200 or more bars are full coverage.

## Consensus methodology

The API provides raw bullish / neutral / bearish / non-directional counts,
per-family scores and assessments, and an overall family-balanced score.
Directional indicator readings are counted for transparency, but the composite
does **not** simply treat every reading as independent evidence. It calculates
a directional score within each family and then equally averages available
family scores. This limits domination by whichever family happens to contain
more indicators.

ADX is a trend-strength measure; its directional interpretation uses +DI versus
-DI. ATR and Bollinger bandwidth are explicitly non-directional. Momentum
extremes are interpreted as context rather than automatic reversals. For
example, high RSI / Stochastic / Williams %R readings are neutral caution
states, not automatic sell calls.

## Calculation conventions and data hygiene

Before calculation, bars are checked for finite OHLCV values, positive prices,
valid high/low containment, and non-negative volume. Duplicate timestamps are
all observations sharing a duplicate timestamp are excluded, then bars are
sorted chronologically. Invalid rows and unparseable timestamps are excluded.

- SMA uses the arithmetic mean of the trailing window.
- EMA is seeded with the first full-period SMA, then uses alpha = 2/(p+1).
- RSI and ATR use Wilder's initial arithmetic seed followed by Wilder recursion.
- DMI uses mutually exclusive +DM / -DM observations, Wilder-smoothed
  directional movement and true range, then Wilder-smoothed DX for ADX.
- MACD uses SMA-seeded EMA(12) minus EMA(26), with a 9-period EMA signal.
- Ichimoku compares price with the cloud spans displaced to the current
  session (spans calculated 26 sessions earlier).
- MFI compares each session's typical-price money flow with the preceding
  session over 14 periods; zero-flow edge cases return a neutral midpoint.
- Bollinger bands use population standard deviation. Donchian breakout checks
  the preceding 20 completed bars and excludes the current bar.
- The rolling 20-session VWAP is a volume-weighted typical-price average; it
  is distinct from intraday/session VWAP.
- Undefined zero-range or zero-volume readings return `N/A` with an
  **Unavailable** status; they do not cast a directional or non-directional
  vote. A true volatility measure such as ATR remains non-directional.

## Limitations and validation

- Readings are calculated from the supplied bars and currently use the daily
  timeframe. They are not intraday or weekly conclusions.
- Indicator votes are descriptive classifications, not probabilities,
  recommendations, or predictions.
- Many indicators are transformations of the same underlying OHLCV data and
  are correlated. Vote counts must not be described as independent
  confirmations.
- A price-based indicator cannot incorporate all company fundamentals,
  corporate events, market microstructure, or future information.
- Data quality and source provenance remain those of the underlying security
  bars. A simulated/reference feed must never be presented as live market data.
- The rules and score thresholds are transparent starting heuristics. They
  should be versioned and independently walk-forward tested before being used
  as a predictive ranking model.

## Automated validation

`tests/technicalIndicatorEngine.test.ts` covers data hygiene and edge cases.
`tests/technicalIndicatorValidation.test.ts` adds metamorphic checks for
chronological-order invariance, price-scale invariance, volume-scale invariance,
duplicate exclusion, finite outputs, bounded consensus scores, and golden
monotonic-series RSI / ATR / Aroon cases. Both run in the normal CI test suite.
These are strong deterministic regression checks, but they are not a substitute
for independently generated TA-Lib parity fixtures or validation on licensed,
corporate-action-adjusted market data.

## API

`GET /api/securities/:ticker/technical-indicators`

Returns:
- `overall`: directional counts, non-directional count, score, assessment,
  and category agreement.
- `families`: trend, momentum, volume and volatility counts / scores.
- `indicators`: per-indicator value, unit, bias, explanation, rule and weight.
- `methodology`: coverage and interpretation caveats.
