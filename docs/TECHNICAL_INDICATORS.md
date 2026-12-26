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

## API

`GET /api/securities/:ticker/technical-indicators`

Returns:
- `overall`: directional counts, non-directional count, score, assessment,
  and category agreement.
- `families`: trend, momentum, volume and volatility counts / scores.
- `indicators`: per-indicator value, unit, bias, explanation, rule and weight.
- `methodology`: coverage and interpretation caveats.
