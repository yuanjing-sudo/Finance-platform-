# HTTP hardening and event-driven backtest controls

## HTTP request controls

The server installs a per-request correlation ID before body parsing and route execution. Responses include the request ID and defensive browser headers. Completion logs contain only low-cardinality operational fields (method, path, status, duration and timestamp); request bodies, authorization headers, API keys and user payloads are not logged.

Unhandled API errors are converted to a generic response with the correlation ID. Internal exception messages are written only as an error type, not returned to clients. Existing PostgreSQL-backed distributed rate limits remain the authoritative shared rate limiter; the single-process fallback helper in the middleware is not mounted.

## Backtest execution model

- Signal features use bars through the prior close only.
- Orders execute at the next bar open.
- Transaction costs and slippage are charged on both entry and exit.
- Stop-loss is checked before take-profit when both are touched in one bar.
- In-sample positions are liquidated at the split boundary; the out-of-sample segment starts flat.
- NAV is marked to market daily using cash plus open-position value.

The engine remains a historical research simulation. The reference universe is a current snapshot, fills do not model order-book depth, and the risk-ratio calculation uses a zero risk-free-rate assumption. These controls reduce common backtest errors but do not establish live execution quality or predictive skill.
