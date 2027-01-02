# Daily-stock-analysis research integration

This integration adapts selected design ideas from ZhuLinsen/daily_stock_analysis (MIT): source-aware news evidence, explicit freshness/coverage diagnostics, and keeping the LLM downstream of normalized evidence.

## Adopted
- Deterministic evidence normalization ahead of Gemini research.
- News deduplication by cluster identity, with normalized headline fallback.
- Explicit source tiers (primary / established media / unverified), timestamp freshness, duplicate counts and contradictory-sentiment flags.
- LLM context receives evidence metadata so it can distinguish corroboration from repeated syndication and stale headlines.

## Deliberately not copied
The upstream repository is a separate Python/FastAPI/Electron multi-market application with its own provider, database, scheduling and notification stack. Meridian is a TypeScript/Express + PostgreSQL research platform with a PIT model archive and Model Arena. Copying the upstream app wholesale would duplicate infrastructure and create conflicting data contracts. This is a native integration of selected concepts, not a fork or full port.

## Limitations
- Source tiers are a transparent domain allowlist heuristic, not empirically estimated publisher accuracy.
- A news cluster counts once; syndication count is not independent corroboration.
- Future-dated or unparsable timestamps are excluded.
- This module does not fetch news, validate article contents, or treat LLM sentiment as truth.
- The current seeded news feed may contain reference/simulated items; inspect source and timestamps before treating it as live evidence.
- Evidence weighting is explanatory context only. It does not set model weights, alter the Model Arena, or generate trade instructions.

Upstream inspiration: src/agent/news_evidence.py, src/services/intelligence_service.py, src/market_analyzer.py, and source/freshness diagnostics. Adapted independently for this repository's contracts.
