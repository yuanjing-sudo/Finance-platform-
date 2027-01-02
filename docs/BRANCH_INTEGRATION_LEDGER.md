# Branch Integration Ledger

**Purpose:** preserve and account for every feature branch before integration into `main`.
**Policy:** no feature branch is considered integrated merely because a related PR exists or because its diff is empty against one comparison branch. Verify unique commits, file content, tests, and runtime contracts. Do not delete source branches or discard either side of a conflict.

## Integration tracks

| Track | Pull request | Scope | Current state |
|---|---:|---|---|
| Institutional model suite | [#38](https://github.com/yuanjing-sudo/Finance-platform-/pull/38) | Specialist models, model governance, nested tuning, walk-forward, portfolio risk and model arena | Open draft; not merged |
| Research data plane | [#39](https://github.com/yuanjing-sudo/Finance-platform-/pull/39) | Market-data integrity, PIT data, persistence, factor/backtest and risk foundations | Open draft; not merged |
| Advanced research intelligence | [#40](https://github.com/yuanjing-sudo/Finance-platform-/pull/40) | Advanced research engine, LLM/AI gateway, ML worker and workbench | Open draft; not merged |

## CI evidence

The latest inspected workflow runs for the three integration tracks completed successfully:
- PR #38: `Backend integrity checks`; jobs `verify` and `ml-model-integration` succeeded.
- PR #39: `Backend integrity checks`; job `verify` succeeded.
- PR #40: `Quant Research CI`; jobs `verify` and `ml-worker-smoke` succeeded.

Passing branch CI is necessary but not sufficient: cross-branch integration and full `main` validation remain outstanding.

## Cross-track overlap requiring reconciliation

The changed-file comparison found:
- #38 and #39 share 18 paths, including `server.ts`, `package.json`, `server/data/liveMarketService.ts`, multiple `server/quant/*` engines, terminal types, and corresponding tests.
- #38 and #40 share 6 paths: `.env.example`, `package.json`, `requirements-ml.txt`, `server.ts`, `server/routes/analyticsRoutes.ts`, and `src/db/schema.ts`.
- #39 and #40 share 2 paths: `package.json` and `server.ts`.

These overlaps must be merged additively and reviewed for route registration, dependency versions, schema/migration compatibility, and duplicate exports. Do not resolve by blindly choosing one branch's whole file.

## Feature branch inventory

All 37 feature branches are retained. Status is **audit pending** until their unique commits and resulting behavior are accounted for in an integration PR or proven already present in `main`.

| # | Feature branch | Initial routing / note | Status |
|---:|---|---|---|
| 1 | `feat/advanced-research-intelligence` | Track #40 | Audit pending |
| 2 | `feat/ai-gateway-job-orchestration` | Track #40; overlaps advanced research/AI gateway | Audit pending |
| 3 | `feat/automated-model-drift-monitoring` | Model governance track; verify PR coverage | Audit pending |
| 4 | `feat/daily-stock-analysis-evidence-integration` | Evidence fusion / research agents | Audit pending |
| 5 | `feat/deepen-eight-research-domains` | Research-domain expansion | Audit pending |
| 6 | `feat/eight-pillar-quant-research` | Advanced research track; verify unique delta | Audit pending |
| 7 | `feat/eight-pillar-research-platform` | Research platform expansion | Audit pending |
| 8 | `feat/end-to-end-nested-research` | Nested research / validation | Audit pending |
| 9 | `feat/hac-challenger-inference` | Model validation / challenger inference | Audit pending |
| 10 | `feat/independent-quant-reference-validation` | Reference validation | Audit pending |
| 11 | `feat/institutional-16-model-arena-hardening` | Model arena; zero-file compare against model-suite branch needs content verification | Audit pending |
| 12 | `feat/institutional-eight-upgrades` | Institutional research upgrades | Audit pending |
| 13 | `feat/institutional-model-suite-hardening` | Track #38 | Audit pending |
| 14 | `feat/institutional-platform-foundation` | Platform foundation | Audit pending |
| 15 | `feat/institutional-quant-platform-v1` | Quant platform foundation | Audit pending |
| 16 | `feat/knn-temporal-resampling-fix` | Model-suite regression fix; verify latest tests and worker contract | Audit pending |
| 17 | `feat/lean-inspired-execution-models` | Execution-cost / capacity research | Audit pending |
| 18 | `feat/market-data-integrity-v2` | Historical predecessor candidate of Track #39; verify content before marking covered | Audit pending |
| 19 | `feat/model-monitoring-automation-integration` | Monitoring automation | Audit pending |
| 20 | `feat/model-monitoring-ops-current` | Monitoring operations; zero-file compare requires content verification | Audit pending |
| 21 | `feat/model-tier-controls-gemini-orchestration` | Model tiers and Gemini orchestration | Audit pending |
| 22 | `feat/model-validation-milestone` | Model validation | Audit pending |
| 23 | `feat/nested-pit-research-integration` | Nested PIT research | Audit pending |
| 24 | `feat/nested-research-run-recorder` | Immutable research run ledger | Audit pending |
| 25 | `feat/nested-temporal-hyperparameter-tuning` | Nested temporal tuning | Audit pending |
| 26 | `feat/nested-tuning-oof-crossfit` | OOF/cross-fit tuning | Audit pending |
| 27 | `feat/qlib-inspired-experiment-run-ledger` | Experiment ledger | Audit pending |
| 28 | `feat/quantitative-reference-validation-clean` | Reference validation | Audit pending |
| 29 | `feat/quantitative-reference-validation-final` | Reference validation | Audit pending |
| 30 | `feat/quantitative-research-mainline` | Quantitative research mainline | Audit pending |
| 31 | `feat/quantitative-workbench-full-integration` | Research workbench | Audit pending |
| 32 | `feat/research-agent-tooling-and-debate` | Agent tooling / evidence debate | Audit pending |
| 33 | `feat/research-data-plane-v1` | Track #39 | Audit pending |
| 34 | `feat/research-platform-hardening` | Advanced platform hardening; compare against Track #40 | Audit pending |
| 35 | `feat/skfolio-inspired-portfolio-risk-suite` | Portfolio risk suite | Audit pending |
| 36 | `feat/tradingagents-multiagent-research` | Multi-agent research | Audit pending |
| 37 | `feat/16-specialist-model-suite-v2` | Specialist model suite; substantial divergence from main requires full audit | Audit pending |

## Completion criteria

A branch can be marked **integrated** only after:
1. Its unique commits and file-level changes are mapped to the integration PR(s).
2. Every overlapping file is reconciled additively, retaining behavior from both sides or documenting a justified replacement.
3. Relevant unit, integration, migration, type-check, build, and ML-worker tests pass on the combined integration branch.
4. The final integrated PR is merged into `main` and the branch's functionality is verified on `main`.

A branch can be marked **already represented** only after a file/content and behavior comparison demonstrates that its unique work is present on `main`. A zero-file compare by itself is not enough.

**Current completion:** 0 of 37 feature branches certified integrated; 37 retained for audit. PRs #38–#40 are still drafts and have not been merged.


## First-pass conflict audit (source-level evidence)

The three PRs are not safe to merge as independent whole-file changes:

- **`server.ts`**: PR #38 adds the technical-indicator endpoint, email and quantitative research routers, and live setup scan bootstrapping; it changes the JSON body limit to 8 MB. PR #39 adds provider-health/resilience and multiple research endpoints directly in the server entrypoint, installs request-context/error-hardening middleware, and replaces the existing in-process AI limiter; it keeps a 1 MB strict JSON limit. PR #40 registers the advanced-research router and changes the JSON body limit to 24 MB. A correct integration must preserve all route registrations and middleware protections while selecting a deliberate, documented payload policy (prefer route-specific limits over globally raising the limit).
- **`package.json`**: all three PRs extend the test command differently. PR #38 adds a broad suite of technical-indicator, research, portfolio, PIT, monitoring and model-arena tests; PR #39 adds feed-integrity, provider-resilience, persistence and research analytics tests plus a migration script; PR #40 adds advanced-research tests and Drizzle database scripts. Reconcile scripts and dependencies rather than replacing one branch's scripts with another's.
- **`server/data/liveMarketService.ts`**: PR #38 adds adjusted-close normalization, permanent security identifiers, benchmark-live tracking and sync coordination. PR #39 adds provider integrity checks, resilient fetches, persistence, and more truthful provider status/freshness reporting. These changes affect the same data path and require a merged implementation with regression tests for adjusted prices, provider freshness, retries, and persistence.
- **`src/db/schema.ts`**: PR #38 adds email preference/delivery tables and expands PIT fundamentals with permanent identifiers and availability/ingestion timestamps; PR #40 adds model registry and experiment ledger tables. Keep both schema families and reconcile migrations/indexes/constraints. Schema declarations alone are not proof that deployed databases can migrate safely.

**Important:** these are source-level patch observations, not a completed merge. No conflict has been resolved by dropping one side. The current three track PRs remain separate and unmerged while this reconciliation is pending.


## Targeted branch audits and fixes (2027-01-02)

### AI gateway orchestration — `feat/ai-gateway-job-orchestration`

- Compared with `feat/advanced-research-intelligence`: 20 commits ahead, 19 behind, with 26 changed paths in the branch-to-branch comparison. The AI gateway contributes distinct queue/provider/routes/UI/test files and cannot be assumed covered by PR #40 merely because the branches share history.
- Audited `server/engines/aiJobQueue.ts`, `aiProviderRegistry.ts`, `aiGatewayRoutes.ts`, the Copilot view, schema, and the existing queue test.
- **Defect found:** a worker whose three-minute lease expired could continue running after another worker reclaimed the same job. The old worker's heartbeat and terminal update were keyed only by job ID, so it could extend or overwrite the newer worker's lease/result (a stale-worker race).
- **Fix committed on the source branch:** commit `33605636a7a10e99b55e61f38ca557346df42d61`. The monotonically increasing attempt count is now used as a fencing token for heartbeat, success, and failure updates. A worker that has lost ownership cannot overwrite a later attempt, and stale completion does not emit a webhook.
- **Validation status:** GitHub Actions had not yet produced a workflow run for this exact commit when checked. The existing unit test only validates webhook signatures; it does not exercise lease reclamation or stale-worker fencing. Add a database-backed concurrency regression test and run the complete branch suite before this track can be accepted.
- **Integration caution:** the queue currently creates its table/indexes at runtime while the Drizzle schema also declares `ai_jobs`. Reconcile this with a versioned migration and schema ownership before production use; do not treat runtime `CREATE TABLE IF NOT EXISTS` as a substitute for reviewed migrations.

### Model drift monitoring — `feat/automated-model-drift-monitoring`

- Compared with `feat/institutional-model-suite-hardening`: 14 commits ahead, 276 behind, 10 changed paths.
- The unique delta includes a scheduled GitHub Actions monitor, operations documentation, model-monitoring evaluation logic, route additions, migration `0007_model_monitoring_evaluations.sql`, and migration/integration tests.
- This is a distinct governance capability; retain it when consolidating the model-suite track. Its route and migration changes overlap the main quantitative research route/schema/test surface and need explicit migration-order and authorization review.
- Status remains audit pending; no branch merge or test certification is claimed.

### Daily stock-analysis evidence integration — `feat/daily-stock-analysis-evidence-integration`

- Compared with `feat/institutional-model-suite-hardening`: 26 commits ahead, 180 behind, 14 changed paths.
- The unique delta includes `server/engines/evidenceFusionEngine.ts`, changes to Gemini and tree-ensemble worker integration, a Model Arena UI, evidence-fusion tests, and challenger-model documentation/tests.
- This capability is not safely represented by the model-suite branch's broader file overlap alone. Preserve its evidence provenance and model-worker behavior, and review the modifications to existing worker code additively rather than replacing the model-suite implementation.
- Status remains audit pending; no branch merge or test certification is claimed.

**Updated progress:** 3 additional feature branches have concrete comparison and source-audit notes. One targeted concurrency defect has been fixed on its source branch, but its new commit is not yet CI-validated. All 37 feature branches remain retained; 0 are certified integrated into `main`.


### Evidence fusion / daily stock analysis — follow-up source audit

- Inspected `server/engines/evidenceFusionEngine.ts` and `tests/evidenceFusionEngine.test.ts` on `feat/daily-stock-analysis-evidence-integration`.
- **Defect found:** article groups were keyed by `clusterId` alone. Since upstream cluster identifiers are not guaranteed to be globally unique across securities, unrelated issuers could be collapsed into one evidence record. This could undercount independent evidence and contaminate ticker-level sentiment/conflict summaries.
- **Fix committed:** `72d18b937ff3139eb564194616fcb5239d43312f`. Cluster keys now include a normalized ticker/security scope. Duplicate counts now use valid timestamped members, rather than counting invalid-timestamp records as valid duplicate syndications.
- **Regression test committed:** `0a6fd5323c895cefb7f439da5055e0e2204dfb11`. It reuses one upstream cluster ID across two tickers and asserts that both issuer records survive as distinct evidence clusters.
- **Validation status:** these commits were made to the source branch, but no CI result has yet been observed for the new head. The tests are added, not yet reported as passing.

### Model monitoring — first-pass logic review

- Reviewed `server/quant/modelMonitoring.ts` and its unit tests. The current implementation is intentionally threshold-driven and does not establish model quality by itself. The monitor skips absent/non-finite observed metrics rather than converting missing telemetry into a breach; before operational promotion, the caller must distinguish "no breach" from "not evaluable" and alert on missing monitoring coverage.
- Threshold validation currently validates known supplied values but does not reject unknown object keys. This should be tightened at the route/schema boundary so misspelled thresholds cannot be silently ignored.
- Status remains audit pending; no merge or CI certification is claimed.


### Follow-up model-monitoring fix

- Added strict rejection of unknown/misspelled threshold keys in `validateMonitoringThresholds`.
- Implementation commit: `18f188813b5bcd275e41d2f5e2da780ec99c6f77`.
- Regression test commit: `7511ca7814f790a2c3a37d37081aa61ac30c5f52`.
- The workflow API had not yet returned a run for the latest test commit at the time of this check. Missing telemetry still needs an explicit not-evaluable/coverage state; this fix does not address that operational gap.

### Latest CI observations for targeted fixes

- AI gateway fencing fix `33605636a7a10e99b55e61f38ca557346df42d61`: the `verify` job passed, including type-check, backend tests, Python syntax validation, PostgreSQL test and build. The ML worker smoke job was still running at the latest poll. Lease-reclamation concurrency coverage is still outstanding.
- Evidence fusion test head `0a6fd5323c895cefb7f439da5055e0e2204dfb11`: new `Backend integrity checks` runs were in progress (type-check/backend tests, migration validation and build not yet complete). The engine-only commit's run was cancelled because the regression-test commit followed immediately; the latest head is the one to judge.
- Model-monitoring test head `7511ca7814f790a2c3a37d37081aa61ac30c5f52`: no workflow run had appeared in the Actions API at the time of the check.

These are source-branch fixes and partial/in-progress CI results, not merged or certified integration.


## Additional multi-branch audit and quantitative fixes (2027-01-02)

### Independent quantitative reference validation / Alpha Arena

Branch: `feat/independent-quant-reference-validation` (PR #5; remains open and unmerged).

Source audit of `server/quant/modelArenaPipelineMath.ts` found that `cleanBars` silently overwrote duplicate daily bars and did not reject malformed OHLCV records. This could make the same historical date depend on input ordering and allow malformed volume/price data into feature generation.

- Fixed duplicate-date handling to fail closed.
- Added strict calendar-date, OHLC, volume and optional VWAP validation.
- Added bounds/validation for the horizon, cohort count, security-universe size, duplicate symbols and missing sectors.
- Added regression coverage for duplicate bars, malformed volume, invalid horizons/cohort counts and duplicate security symbols.
- Implementation commit: `5e0108c3260c447b67d6dc6714026c374faecfc8`.
- Test commit: `5fa1de62588cc465c0e010560a1a1eba13382f35`.
- CI for the test commit was cancelled after another push to the same branch; the latest branch head has not yet produced a confirmed passing run. Do not mark validated yet.

A second audit found an EWMA initialization defect in `server/quant/portfolioRisk.ts`: the engine initialized with full-sample portfolio variance and then replayed every observation, effectively double-counting the historical sample.

- Changed EWMA to initialize from a 20-observation squared-return warm-up and apply subsequent observations once.
- Added validation for stress scenario count, unique names, known asset keys and finite bounded shocks.
- Added deterministic EWMA recursion and invalid stress-input tests.
- Implementation commit: `2de184f8f641c078b54e80b5bb784b28d86fe872`.
- Test commit: `db0a23dcaed9d8ddd9febdb4bf015022e65dab79`.
- No completed CI run has yet been observed for this latest risk-test commit. Pending.

### Additional branch-family comparison findings

- `feat/deepen-eight-research-domains`, `feat/eight-pillar-research-platform`, `feat/end-to-end-nested-research`, and `feat/institutional-eight-upgrades` contain overlapping but non-identical nested research, quantitative expansion, monitoring, workbench, route and migration changes. They must be consolidated by capability and tests, not merged as four independent whole branches.
- `feat/eight-pillar-quant-research` has a comparatively small nine-file delta against the institutional model-suite track, including a distinct research platform engine, route registration, UI view and CI workflow.
- `feat/independent-quant-reference-validation` has a large unique model-arena, reference-validation, migration and test surface. It cannot be considered subsumed by PR #38.
- `feat/model-validation-milestone` has a focused delta in tree-ensemble diagnostics, nested tuning and worker implementation. It overlaps PR #38's ML worker files and needs an additive reconciliation.
- `feat/nested-research-run-recorder` adds an experiment recorder, migration `0010_research_experiment_run_ledger.sql`, risk diagnostics and worker changes; its 73-commit divergence from the institutional branch means it needs targeted file-level reconciliation.
- `feat/nested-temporal-hyperparameter-tuning` adds a substantial worker tuning delta and tests; compare its final worker implementation with the run-recorder and model-validation branches before choosing an integration base.
- `feat/model-monitoring-automation-integration` overlaps the monitoring capability already audited. `feat/model-monitoring-ops-current` has zero changed paths against the institutional branch in the compare result and should be treated as a likely historical ancestor, not counted as integrated until its content is verified.
- `feat/lean-inspired-execution-models` has extreme divergence and a broad snapshot-like diff including generated `server.js`, lockfile/state files, routes, data services, UI, models and migrations. It must not be wholesale merged; extract and validate the execution-cost model and any truly unique capabilities separately.

### CI status update

- Evidence fusion regression head `0a6fd5323c895cefb7f439da5055e0e2204dfb11`: both `verify` and `ml-model-integration` passed.
- Model monitoring regression head `7511ca7814f790a2c3a37d37081aa61ac30c5f52`: both `verify` and `ml-model-integration` passed.
- AI gateway fencing commit `33605636a7a10e99b55e61f38ca557346df42d61`: both `verify` and `ml-worker-smoke` passed.
- Alpha Arena latest regression-test commit `5fa1de62588cc465c0e010560a1a1eba13382f35`: its observed workflow run was cancelled after a subsequent branch push; latest status is pending.
- Portfolio-risk latest regression-test commit `db0a23dcaed9d8ddd9febdb4bf015022e65dab79`: no completed workflow run observed; pending.

All work above remains on source branches. No feature branch has been merged into `main` as part of this audit.


## Second-pass reliability work (2027-01-02)

### Model monitoring: make telemetry gaps explicit

The original scheduled monitor treated missing observed metrics as "no breach" because the evaluator returned an empty breach list when a value was absent. The cron route then wrote a durable evaluation row, preventing the missing observation from being retried or distinguished from a healthy model.

Fixes on `feat/automated-model-drift-monitoring`:
- Added `assessMonitoringCoverage`, which validates the registered thresholds and checks that every configured metric has the required baseline/observed telemetry.
- Absolute calibration-error and feature-drift thresholds require observed telemetry but do not incorrectly require a baseline.
- Scheduled monitoring now records `evaluationStatus: EVALUABLE|NOT_EVALUABLE`, configured metrics and missing metric names in the append-only evidence JSON.
- The cron response includes a `notEvaluable` count; missing telemetry is no longer silently represented as a healthy evaluation.
- Implementation commits: `95736e13`, `25d2f6ba`, `63a1473c`.
- Regression tests for missing telemetry, invalid threshold manifests and absolute-threshold coverage: `ddffb341`, `ab8fddd9`.
- The first latest-head workflow was cancelled by a subsequent push; the most recent test commit should be used for CI certification. Pending.

### Immutable experiment recorder: reject ambiguous fingerprints

The first-pass recorder used `JSON.stringify`-style canonicalization that could silently collapse non-finite numbers to `null`, convert dates differently from plain objects, or recurse indefinitely on circular metadata. Idempotent replay also did not include the original run timestamps and creating user in its payload equality check.

Fixes on `feat/nested-research-run-recorder`:
- Added recursive validation for finite, acyclic JSON values and plain objects.
- Added validation for tenant/experiment/user identifiers, source-vintage fingerprints, optional record counts, artifact manifests, warnings, tags and summary bounds.
- Included start/end timestamps and user identity in the configuration fingerprint and idempotent replay comparison.
- Replaced locale-sensitive key ordering with deterministic code-unit ordering.
- Implementation commits: `038a5dc8`, `c2727668`.
- Regression tests for NaN, Infinity, Date objects, circular values and undefined array elements: `0be117f0`.
- The branch's test script includes `tests/experimentRecorder.test.ts`. Latest CI has a passing `verify` job; ML integration was still running when last checked, and a newer canonical-ordering source commit has since been pushed. Latest head therefore remains pending.

### Updated branch acceptance notes

- PR #5 remains open/unmerged; the Alpha Arena and portfolio-risk fixes are source-branch work, not mainline integration.
- PR #9 remains open/unmerged; telemetry coverage is now explicitly persisted, but latest-head CI is pending.
- PR #37 remains open/unmerged; recorder input validation and idempotency hardening are committed, with latest-head CI pending.
- The source branch for each fix remains intact. No mainline merge is claimed.


## Latest audit outcomes and CI-driven correction

### Alpha Arena CI correction

The first CI run after the Alpha Arena validation patch failed type-checking at the two new `cleanBars(..., label)` call sites: the call sites had been updated to pass a diagnostic label, but the function signature replacement had not applied. I corrected the function itself and retained the stricter duplicate/date/OHLCV/VWAP checks.

- Type-check failure observed on commit `db0a23dcaed9d8ddd9febdb4bf015022e65dab79`: `modelArenaPipelineMath.ts` expected two arguments but received three at lines 96 and 99.
- Corrected implementation: `d40edfb02271d018d4e9c2a939f00e76e78daf9d`.
- Added malformed-calendar-date and inconsistent-OHLC regression cases: `4773d19f21572194bccae3f56d4a8cc88caf0a44`.
- The latest corrected head has not yet returned a workflow run in the Actions API; the earlier type-check failure is not being hidden or described as passed.

### Research agent / tool payload bounds

- `feat/research-agent-tooling-and-debate` was audited for unbounded catalyst/news/analogue expansion into specialist context.
- The evidence ledger now caps expanded records at 100 and emits an explicit omission record; catalyst, news and analogue feeds are individually bounded.
- Registered catalyst and analogue tools cap output payloads and report omitted counts/source sample count.
- Implementation commits: `f69c432d`, `dc11bcb5`; regression commits: `bb186a89`, `65ad31fc`.
- Latest workflow run `53267288146` was in progress at the last poll.

### Branch ancestry / consolidation evidence

- `feat/skfolio-inspired-portfolio-risk-suite` compares as 0 commits ahead / 30 behind `feat/nested-research-run-recorder`, with no changed paths. Its current tree is therefore already represented in the nested run-recorder candidate; this is candidate-to-candidate containment, not integration into `main`.
- `feat/qlib-inspired-experiment-run-ledger` compares as 0 ahead / 18 behind the same candidate, also with no changed paths. Its current tree is likewise represented in that candidate, not yet in `main`.
- `feat/research-agent-tooling-and-debate` and `feat/tradingagents-multiagent-research` contain a shared broad platform snapshot plus distinct agent/tool registry, memory migration and debate/evidence features. Preserve the distinct files, but avoid merging the large divergent snapshots wholesale.
- `feat/quantitative-workbench-full-integration` contributes a focused UI/workbench delta and corresponding expansion tests.
- `feat/quantitative-reference-validation-final` contains additional quality-assurance engines, route changes and governance SQL beyond the independent-reference-validation branch; it remains a separate reconciliation requirement.
- The large `feat/lean-inspired-execution-models` diff includes generated bundle and state/lockfile churn; treat it as a source for selectively extracted execution-model capabilities, not a safe whole-branch merge.

### Current CI evidence

- Model monitoring latest test commit `ab8fddd942338560b3d8cfc5529bfdf652ea0167`: Backend integrity checks passed.
- Experiment recorder test commit `0be117f02c53781c749abe0f920db140ff68536a`: verify passed; ML-model integration was still in progress. A later deterministic-ordering source commit `c2727668` is also pending full validation.
- Research-agent latest test commit `65ad31fcbbe7c69d2e3c7d091caf46233df513e3`: workflow in progress.
- Alpha Arena corrected test head `4773d19f21572194bccae3f56d4a8cc88caf0a44`: no completed workflow result observed yet.

All branches remain preserved; no merge to `main` has been performed.


## Statistical tail-risk and bounded-agent CI update

### Hill/Pareto tail extrapolation correction

In `feat/quantitative-reference-validation-final`, I reviewed `calculateExtremeTailRisk` and found that the Hill log-excess estimate was combined with a mean-excess term as though it were a generalized-Pareto scale parameter. That produced a tail quantile formula inconsistent with the Hill/Pareto estimator.

- Corrected the extrapolation to `u × (N_u / (N × (1-p))) ^ mean(log(X/u))`, where `u` is the threshold and `N_u` is the number of exceedances.
- Added a deterministic Pareto(alpha=2) test with a known 99% quantile; the expected estimator is close to the theoretical quantile.
- Implementation commit: `d7a18d07d569126399516395f979a1e323cd6060`.
- Regression test commit: `b5f16471ccbb6de3471ed7dbe54a3fadbad8c2cf`.
- Backend integrity checks run `53267446498` was still in progress at the latest poll. Pending.

### Research-agent bounded context CI

- Latest agent/tool payload test commit `65ad31fcbbe7c69d2e3c7d091caf46233df513e3`: both `verify` and `ml-model-integration` passed.
- Latest model-monitoring telemetry coverage test commit `ab8fddd942338560b3d8cfc5529bfdf652ea0167`: Backend integrity checks passed.
- Experiment recorder commit `c272766849cf74cf44c704151ef106be8d459410`: `verify` passed; `ml-model-integration` remained in progress.
- Alpha Arena corrected test commit `4773d19f21572194bccae3f56d4a8cc88caf0a44`: ML-model integration passed; `verify` remained in progress.


## Nested ML branch dependency audit

### KNN temporal feature branch versus nested temporal tuning

- PR #30: base `feat/institutional-model-suite-hardening`, head `feat/nested-temporal-hyperparameter-tuning`; currently open and non-mergeable due branch divergence.
- PR #32: base `feat/nested-temporal-hyperparameter-tuning`, head `feat/knn-temporal-resampling-fix`; currently open and non-mergeable due branch divergence.
- Compare result: the KNN-fix branch is 7 commits ahead / 32 behind the nested-temporal branch. The nested-temporal implementation already contains the core fix: KNN's synthetic time coordinate is normalized using the training partition, included in the KNN preprocessor, and retained when balanced resampling selects rows (`fit_x.iloc[sampled]`).
- The KNN-fix branch also had a valuable integration regression test proving that the temporal feature survives class-balanced resampling. I transplanted that test into the nested-temporal candidate's `tests/treeEnsembleIntegration.test.py` in commit `dce32f95bd0333f70b7e76ca61d74beb5b42c2c1`.
- CI for the transplanted test was in progress at the last poll. The rest of PR #32's seven-commit delta still requires file-level reconciliation; this does not certify the entire branch as integrated.

### Closed OOF-calibration PR

- PR #31 (`Prevent temporal OOF calibration leakage with fold-local tuning`) is **closed but unmerged**; it must not be counted as a merged branch.
- Its source branch `feat/nested-tuning-oof-crossfit` is 7 commits ahead / 49 behind `feat/nested-temporal-hyperparameter-tuning`. The nested-temporal candidate already contains the fold-local OOF tuning design and adds stronger baseline, temporal-stability and feature-drift diagnostics. The old OOF branch's remaining deltas include import compatibility and older implementation/test variants; they need final content review, not a blind merge.

### PR dependency graph (not yet mainline integration)

- #25: `feat/16-specialist-model-suite-v2` → `feat/institutional-model-suite-hardening`; compare confirms the source branch is an ancestor of the institutional suite candidate.
- #35: `feat/skfolio-inspired-portfolio-risk-suite` → `feat/qlib-inspired-experiment-run-ledger`.
- #37: `feat/qlib-inspired-experiment-run-ledger` → `feat/nested-research-run-recorder`.
- #36: `feat/qlib-inspired-experiment-run-ledger` → `feat/lean-inspired-execution-models`; the head contains a broad divergent snapshot, so selectively retain the execution-cost model rather than merging the snapshot wholesale.
- #29: `feat/tradingagents-multiagent-research` → `feat/research-agent-tooling-and-debate`.
- #30 and #32 form the nested-temporal/KNN sequence above.
- These are branch-to-branch pull requests; their existence does not mean any work has reached `main`.

### Statistical quality CI

- Quality-assurance test commit `655a23c94bdf1b274d8799054d05d27478383481` passed Backend integrity checks. This run includes the corrected Hill/Pareto quantile formula and turnover-aware cost application during both candidate selection and test evaluation.
- The Hill test uses deterministic synthetic Pareto(alpha=2) data and checks the 99% tail estimate against the known quantile.
- The nested walk-forward engine now accepts explicit per-observation turnover, validates it, and applies transaction costs to the training selection metric as well as out-of-sample returns. Missing turnover is explicitly documented as a conservative 100% one-way turnover assumption.
- Alpha Arena strict OHLCV validation exposed an invalid benchmark fixture in its test data (the synthetic close could exceed the declared high or fall below the declared low). The fixture was corrected in `3080516edb14c581a54fc307e02fef675e36681a`; latest workflow pending.


## Research data-plane reliability audit (PR #39 track)

### Provider resilience and circuit-breaker semantics

- Validated provider ID, timeout, retry count, retry delay, failure threshold and cooldown bounds before acquiring a circuit. Invalid values can no longer leave a half-open probe stuck.
- Caller cancellation no longer increments provider failure counts or trips the circuit; a cancelled half-open probe is released for a later caller.
- Commits: `ad6572f4`, `42bf5959`; tests: `bcea4216`, `673ace16`.

### Cross-venue quote integrity

- Prevented overflow in bid/ask midpoint calculations by half-summing each side.
- Repeated/case-variant records from the same venue are collapsed to one provider-level median, so duplicate prints cannot masquerade as independent corroborating venues.
- Added validation for the consensus outlier threshold and input size.
- Commit: `b360f977`; test: `9bce3082`.

### Normalized OHLCV ingestion

- Enforced ISO-8601 timestamps with explicit timezones and real calendar dates; rejected bars materially timestamped after they were observed.
- Canonicalized timestamp instants and added currency to the natural key, preventing different currency series from overwriting one another.
- Made revision selection input-order independent. The latest ingestion wins; conflicting latest revisions with the same ingestion timestamp are rejected rather than silently selecting whichever arrived first.
- Clarified that detected gaps are wall-clock intervals only; the service does not have exchange-session/holiday calendars and must not claim every wall-clock gap is a missing trading session.
- Commits: `c7459619`, `a87ff027`, `9e0fc262`; tests: `4972c038`, `1c8c3ba9`.

### Point-in-time fundamentals

- Enforced explicit-timezone ISO-8601 timestamps and real calendar dates for period end, publication, ingestion and decision cutoffs.
- Added rejected-record counts and bounded rejection examples instead of silently dropping malformed source observations without a quality signal.
- Commits: `00c70148`, `f54b81f1`; test: `7f5eeb73`.

### Data-plane CI result

- The first verification run on commit `9e0fc262` exposed a test-harness error: asynchronous option validation was asserted with synchronous `assert.throws`. The test was corrected to use `await assert.rejects` in commit `a73ad317`.
- Backend integrity checks passed on `a73ad317`, covering the combined provider, quote, OHLCV and PIT changes.
- The data-plane branch remains 112 commits ahead / 9 behind `main` with 40 changed paths and is still unmerged. CI passing on the feature branch does not certify cross-track integration.

## Advanced research intelligence hardening (PR #40 track)

- The workbench now clears stale advanced-research, synthesis, governance, training and registry results when a new request starts, preventing failed requests from leaving old results available for subsequent actions.
- Added accessible labels to JSON editors and model ID/rollback inputs; action buttons explicitly use `type="button"`.
- LLM synthesis input is capped at 500 KB and output at 30 KB. Required text/list lengths are bounded, evidence references must belong to the supplied allowlist, duplicate references are removed, and unrecognized model output fields are not passed through.
- Graph relations now require valid calendar dates, graph entity identifiers are unique after normalization, and graph symbol IDs are normalized consistently.
- PBO partitions now include the full observation range (including remainder observations) and use average ranks for ties; the documented Reality Check resample count now matches the 1,000 actually used.
- The first Quant Research CI run caught missing SDK/type imports after the synthesis helper extraction. Those imports and the packet type were restored in `d5e3a9cf`; latest CI was queued at the last poll.
- Implementation commits include `80d83180`, `82510991`, `09299b0e`, `efec2ea4`, `db1343dd`, `b4e6db77`, `8addf8bb`, `31f05260`, and `d5e3a9cf`. The advanced research head still requires a passing complete workflow before acceptance.

## Additional CI-driven corrections

- Nested temporal walk-forward CI found that fold prevalence probabilities were rounded to six decimals before a strict 1e-8 comparison against the full-precision purged-training prevalence. The worker now retains full precision in per-prediction baseline probabilities (`b76c629c`). New full CI was in progress at last poll.
- Alpha Arena CI found that the daily-bar date regex had been double-escaped and rejected every valid date. Corrected the regex in `f64893e8`; new Backend integrity checks were in progress at last poll.
- The earlier Alpha Arena CI failure was therefore a real implementation defect, not a fixture-only issue. Both the invalid fixture bounds and the regex defect are recorded; neither is described as passing until the new run completes.


## Confirmed merged pull-request baselines (2027-01-02 recheck)

A fresh GitHub `is:merged` query returned 10 merged PRs. This corrects the earlier provisional count of zero; that earlier count was wrong.

### Merged directly into `main` (4 PRs)

- #15 — integrated eight-pillar quantitative research platform.
- #18 — end-to-end point-in-time nested portfolio research.
- #21 — research platform data, database and release foundations.
- #22 — advanced research intelligence and ensemble model governance.

### Merged into feature integration branches (6 PRs)

- #7 — independent quantitative formula verification → `feat/quantitative-research-mainline`.
- #10 — quantitative workbench/model validation → `feat/quantitative-research-mainline`.
- #11 — scheduled model monitoring/governance → `feat/quantitative-research-mainline`.
- #14 — eight institutional quantitative research upgrades → `feat/quantitative-research-mainline`.
- #20 — deeper eight-domain research → `feat/quantitative-research-mainline`.
- #31 — temporal OOF calibration leakage fix → `feat/nested-temporal-hyperparameter-tuning`.

### Why this does not mean all 37 feature branches are finished

- Four branches with PRs merged directly to `main` still have non-empty current-head deltas relative to `main`: `feat/eight-pillar-quant-research` (5 ahead / 8 behind; 9 files), `feat/nested-pit-research-integration` (3 ahead / 3 behind; 5 files), `feat/research-platform-hardening` (11 ahead / 2 behind; 9 files), and `feat/advanced-research-intelligence` (29 ahead / 1 behind; 20 files). These are post-merge changes that still need accounting.
- The five PRs merged into `feat/quantitative-research-mainline` do not reach `main` until the mainline PR #4 is reconciled and validated.
- PR #31's OOF branch still has a distinct 7-commit delta relative to the nested-temporal branch; its fold-local calibration design is present in the newer candidate, but its remaining code/test differences still need review.
- Therefore the confirmed status is **10 merged PRs, 4 direct mainline merges, 6 branch-to-branch merges, and 0 of the 37 feature branches certified complete at their current heads**. No PR has been force-merged as part of this audit.

## HAC challenger / statistical inference second-pass audit (PR #19 track)

- CSCV/PBO now partitions the entire aligned return history using proportional block boundaries; remainder observations are no longer silently discarded.
- Statistical inference validates candidate/benchmark arrays, return bounds, annualization, seed and candidate counts, and enforces a combined bootstrap+CSCV operation budget.
- Forecast calibration and regime-risk inputs now require valid calendar timestamps with explicit timezones; malformed calendar dates are rejected. Duplicate confidence levels and malformed regime records are rejected.
- Robustness confidence intervals now resample each outer OOS fold independently; moving blocks cannot bridge disjoint folds. Regime-conditioned reporting uses mean-period returns and per-observation Sharpe, not synthetic cumulative returns/drawdowns compounded across non-contiguous regime episodes.
- Robustness folds/candidates/rankings and independent-market experiments now receive explicit bounds and integrity checks; cross-market source dataset IDs and market IDs are normalized for duplicate detection.
- The first CI run exposed a TypeScript narrowing issue in the new CSCV test; it was fixed in `5c6625f1`. The latest follow-up includes compute-budget controls (`25ebb960`) and was awaiting a new workflow result at the last poll.
- The earlier PR #19 comment about Hill/Pareto quantiles and turnover-aware walk-forward costs actually referred to the separate `feat/quantitative-reference-validation-final` branch (PR #13), not PR #19's HAC challenger head. This is corrected in the PR comments and tracked separately.

## Model-tier / challenger / Gemini second-pass audit (PR #26 track)

- Found and fixed inner AutoGluon tuning leakage: its earlier split used feature `asOf` only, allowing a fit row's forward label to become available during the tuning period. The new split purges fit rows unless `labelAvailableAt` is strictly before the first tuning feature date; diagnostics report purged rows and the purge rule.
- Weighted-ensemble fitting now runs only when the weighted-ensemble challenger was requested, and diagnostics report the actual state.
- Gemini multi-agent responses now require exactly six unique registered specialists, bounded text/list sizes, valid confidence values, and evidence/risk lists. Unknown output fields are not passed through.
- Gemini Model Arena reviewer and synthesis responses now have strict bounded contracts; model assessments must reference model IDs present in the submitted report.
- Semantic search now validates query/limit/vector dimensions, rejects non-finite or mismatched embedding vectors, and uses a single-flight embedding-index promise to avoid duplicate concurrent full-universe embedding requests.
- The Model Arena UI clears stale results/reviews when a new request starts.
- Added `tabularChallenger.test.py` and `geminiService.test.ts` to the CI test script. Latest branch workflow was not yet visible after the final update at the last poll.


## TradingAgents / research-agent orchestration hardening (PR #28–29 track)

### Specialist, debate and evidence integrity

- Specialist confidence outside `[0,1]` is now rejected instead of clipped to 0 or 1, avoiding false certainty. Specialist disagreement rejects duplicate or unregistered agents so repeated votes cannot inflate consensus.
- Debate output must cite at least one evidence ID from the supplied ledger; unknown/duplicate references are filtered and the final evidence-reference count is capped.
- Deterministic research-tool selectors now validate focus keys and tool limits. Tool outputs are recursively bounded by node/depth/character budgets, and catalyst dates must be real calendar dates with explicit timezone information when timestamps are supplied.
- Specialist-specific tool outputs are now included in each specialist's prompt instead of being computed and discarded. The shared ledger remains available for cross-specialist evidence.
- Agentic context is capped at 250 KB, model outputs are size-bounded at each stage, JSON output is shape-checked, and all packet/news/memory/tool/reviewer text is explicitly treated as untrusted data rather than instructions.
- Final synthesis requires bounded non-empty investment/bear cases, horizon and risk/reward fields, a recognized confidence label, and bounded catalyst/invalidation/disagreement lists.

### Copilot tool execution

- Copilot messages and tool arguments now have explicit length/type/range validation; ticker IDs are normalized; limits are bounded; only registered read-only tools can execute.
- One model turn is limited to eight tool calls. Tool traces preserve request order, result payloads are bounded, and the second synthesis turn is not given tools it cannot execute.
- Both Copilot interactions disable provider-side storage. General conceptual questions may be answered directly; market/platform facts must use structured data tools.

### Research-memory privacy and integrity

- Found an append-only trigger conflict: the old audit trigger rejected every DELETE, including FK cascades. This prevented privacy/tenant lifecycle cleanup for `agent_research_runs`. Migration `0013_audit_cascade_privacy.sql` permits nested FK cascade DELETE and only the narrowly defined nested `ON DELETE SET NULL` operation that clears `created_by`; direct mutations and every other UPDATE remain blocked. This preserves the privacy behavior required by the experiment recorder migration without opening a general nested-update bypass.
- Added a composite `(tenant_id,user_id)` foreign key to `users(tenant_id,id)`; independent user and tenant FKs alone did not guarantee that a memory row's user actually belonged to the recorded tenant. The migration checks existing rows before adding the constraint.
- Added versioned canonical SHA-256 integrity hashes. New records use hash version 2, canonical JSON key ordering, and a timing-safe verification helper. Prior research is supplied to Gemini only when the stored hash verifies. Legacy version-1 history is labelled `LEGACY_UNVERIFIED`; corrupt version-2 history is returned without its report body.
- Research history ticker parsing now trims/normalizes and accepts only valid security identifiers.
- Added migration and unit tests for canonical hash stability, tamper detection, object-only report payloads, tenant-scoped FK constraints, and cascade/privacy migration semantics.
- Implementation commits include `33f76a24`, `85e09d42`, `391d5942`, `2324360b`, `7eb6b0b8`, `98d18038`, `f8f0ee34`, `c46810ed`, and `00353249`. The backend-integrity workflow previously exposed a stale specialist-validation test; that test was corrected to match strict confidence bounds and distinct registered-agent identity. A fresh CI run for the latest commit is still pending verification.
