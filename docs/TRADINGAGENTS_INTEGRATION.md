# TradingAgents + daily_stock_analysis integration

## Scope and provenance

This integration adapts selected architectural ideas from:
- [TauricResearch/TradingAgents](https://github.com/TauricResearch/TradingAgents) (Apache-2.0): specialist separation (equity, macro, quant, risk), evidence references, bounded agent execution and explicit research roles.
- [ZhuLinsen/daily_stock_analysis](https://github.com/ZhuLinsen/daily_stock_analysis) (MIT): source-aware news intelligence, freshness/provenance diagnostics, source health and structured market review.

The projects are different applications and data stacks. Meridian remains TypeScript/Express/PostgreSQL; this is a native implementation, not a wholesale copy or an import of their Python runtimes.

## Implemented in this phase

- A deterministic evidence ledger gives each fact-packet item a stable per-run E### identifier.
- Four specialist roles are defined: Equity Research, Macro Strategy, Quant Research and Risk Analysis.
- Specialist outputs must cite only IDs in the supplied ledger. Unknown IDs are discarded at the boundary.
- Evidence records carry provenance and caveats. News headlines are not verified article contents; model scores are not independent evidence; technical indicators are not validated predictive signals by default.
- Specialist stance disagreement is measured explicitly rather than hidden inside a single narrative.
- The Gemini workflow now runs four bounded specialist stages in parallel, an independent skeptical challenge, and a final synthesis. It reports actual completed specialists, never invented agent names, and requires at least three specialist reports to proceed.

## Governance boundaries

- A specialist's confidence is a language-model self-assessment, not a calibrated probability.
- Evidence IDs are traceability handles, not cryptographic proof or source verification.
- The ledger does not independently fetch/verify news and does not upgrade seeded/reference feeds to live data.
- No LLM output directly changes Model Arena weights, promotion, portfolio allocation or order execution.
- Publisher tiers are heuristic diagnostics, not measured publisher reliability.
- Failed specialist calls are visible as incomplete coverage; missing reports must never be fabricated.

## Upstream concepts intentionally not copied wholesale

TradingAgents is a larger agentic research CLI with extensible agents/skills, tools, evidence retrieval, model providers and compute utilities. Meridian already has native quant engines, risk models, model monitoring, PIT archives, Gemini orchestration and a React interface. The useful design is to connect existing deterministic engines as evidence-producing tools over time, not duplicate a parallel agent platform or introduce a second runtime.

daily_stock_analysis includes a Python service and source ingestion stack. Meridian should progressively port source registry, allowlisted ingestion, parser diagnostics, market-specific calendars and source-health UI using the existing TypeScript/PostgreSQL architecture. Do not expose arbitrary URL fetches from user input.

## References and licenses

- TradingAgents source: https://github.com/TauricResearch/TradingAgents — Apache License 2.0.
- daily_stock_analysis source: https://github.com/ZhuLinsen/daily_stock_analysis — MIT License.
- This phase is a clean-room architectural adaptation; no upstream source files are copied verbatim.
