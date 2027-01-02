# TradingAgents + daily_stock_analysis integration

## Scope and provenance

This integration adapts selected architectural ideas from:
- [TauricResearch/TradingAgents](https://github.com/TauricResearch/TradingAgents) (Apache-2.0): specialist separation (equity, macro, quant, risk), evidence references, bounded agent execution and explicit research roles.
- [ZhuLinsen/daily_stock_analysis](https://github.com/ZhuLinsen/daily_stock_analysis) (MIT): source-aware news intelligence, freshness/provenance diagnostics, source health and structured market review.

The projects are different applications and data stacks. Meridian remains TypeScript/Express/PostgreSQL; this is a native implementation, not a wholesale copy or an import of their Python runtimes.

## Implemented in this phase

- A deterministic evidence ledger gives each fact-packet item a stable per-run E### identifier.
- Six specialist roles are defined: Equity Research, Macro Strategy, Quant Research, Risk Analysis, Independent Bull Analyst and Independent Bear Analyst.
- Specialist outputs must cite only IDs in the supplied ledger. Unknown IDs are discarded at the boundary.
- Evidence records carry provenance and caveats. News headlines are not verified article contents; model scores are not independent evidence; technical indicators are not validated predictive signals by default.
- Specialist stance disagreement is measured explicitly rather than hidden inside a single narrative.
- A read-only deterministic tool registry selects specialist-specific tools for fundamental quality, technical structure, catalyst calendars, news evidence quality, positioning/liquidity, market regime and analogue diagnostics. Tool selection is bounded and deterministic; no arbitrary code or URL execution is exposed.
- The Gemini workflow now runs six bounded specialist stages in parallel, followed by an independent skeptical challenge and final synthesis. It reports actual completed specialists and never fabricates missing agents.
- Specialist-specific tool outputs are included alongside the shared fact packet and evidence ledger. The outputs expose deterministic flags and sample diagnostics, with explicit limitations.
- A separate debate-chair stage runs one Bull-versus-Bear rebuttal round, normalizes both sides' rebuttals and judge findings, and passes unresolved disputes to the skeptical reviewer and synthesis chair. If this stage fails, the report discloses the missing debate and cannot retain High confidence.

## Governance boundaries

- A specialist's confidence is a language-model self-assessment, not a calibrated probability.
- Evidence IDs are traceability handles, not cryptographic proof or source verification.
- The ledger does not independently fetch/verify news and does not upgrade seeded/reference feeds to live data.
- Authenticated research runs are stored in an append-only, tenant-scoped PostgreSQL table with a SHA-256 content digest. The latest three reports are provided to later research as explicitly historical model-generated context, never as independent evidence. A tenant-authenticated history endpoint exposes the most recent twenty reports per ticker.
- No LLM output directly changes Model Arena weights, promotion, portfolio allocation or order execution.
- Publisher tiers are heuristic diagnostics, not measured publisher reliability.
- Failed specialist calls are visible as incomplete coverage; missing reports must never be fabricated.

## Persistent research memory

Authenticated research requests load the latest three prior reports for the same tenant and ticker, then append the completed report with a SHA-256 digest. The database trigger prevents updates and deletes. The history endpoint is tenant-scoped and returns at most twenty reports. Anonymous requests remain stateless. Memory failures are non-fatal to report generation and are surfaced through the `X-Research-Memory` response header.

## Upstream concepts intentionally not copied wholesale

TradingAgents is a larger agentic research framework with role-specific analysts, bull/bear debate, risk discussion, research manager, tools and memory. Meridian now has a first bounded deterministic tool registry, explicit Bull/Bear roles and tenant-scoped historical research memory. It still does not implement adaptive multi-round rebuttal loops, a complete model-directed tool-call loop, scheduled source ingestion, source-health monitoring, or independently verified article retrieval. These remain separate milestones; do not describe them as completed.

daily_stock_analysis includes a Python service and source ingestion stack. Meridian should progressively port source registry, allowlisted ingestion, parser diagnostics, market-specific calendars and source-health UI using the existing TypeScript/PostgreSQL architecture. Do not expose arbitrary URL fetches from user input.

## References and licenses

- TradingAgents source: https://github.com/TauricResearch/TradingAgents — Apache License 2.0.
- daily_stock_analysis source: https://github.com/ZhuLinsen/daily_stock_analysis — MIT License.
- This phase is a clean-room architectural adaptation; no upstream source files are copied verbatim.
