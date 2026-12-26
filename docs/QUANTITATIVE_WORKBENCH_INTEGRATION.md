# Quantitative Research Workbench Integration

## Integration status

The six quantitative research capabilities are exposed through a single authenticated application workspace. This is an application integration layer over the existing server engines and routes; it does not replace the underlying model-specific acceptance gates.

## Capability-to-API map

| Workbench capability | Operations |
|---|---|
| Independent return sources | Factor structure; pairwise factor overlap |
| Robustness testing | Moving-block bootstrap; cost/window sensitivity grid |
| Portfolio optimisation | Equal-risk-contribution; constrained mean–variance |
| Advanced risk modelling | Historical return-series risk; portfolio stress; extreme-tail EVT |
| Model registry and monitoring | Inventory, manifest validation, registration, monitoring snapshots/history, feature drift, challenger comparison, independent governance review, drift-alert lifecycle, data-audit and review history |
| Multi-asset infrastructure | Cross-asset dependence; asset-class summary |

Every operation is mapped to a route mounted under `/api/research`. The workbench uses the existing authenticated fetch client. The router applies authentication and distributed rate limiting globally; registry, monitoring and audit actions retain their analyst/admin role requirements.

## User workflow

1. Select one of the six capability groups.
2. Select a concrete operation within that capability.
3. Supply timestamped observations and required provenance in the JSON editor.
4. Run the request through the authenticated API.
5. Inspect the structured result, validation warnings and methodology caveats.
6. Retain the response with the underlying dataset and code/data fingerprints in the user's research record outside this transient UI session.

The editor includes empty data arrays by design. It does not manufacture synthetic evidence or silently substitute sample observations. Each request is schema-validated by the server. The UI preserves the last result for each operation during the current session and prevents stale asynchronous responses from replacing newer results.

## Important limitations

- The workbench is a client for the current API contracts, not a data-vendor ingestion service. Users must supply accurate point-in-time data, adjustment basis, currencies and timestamps.
- Current factor structure uses a chronological holdout, not a fully nested, repeated model-selection pipeline.
- Robustness bootstrap operates on supplied return streams and does not regenerate strategy signals inside each resample.
- Portfolio optimizers remain deterministic heuristics; inspect feasibility, covariance conditioning and convergence diagnostics.
- Historical VaR, expected shortfall and Gaussian stress are diagnostics, not loss guarantees.
- Model registration and monitoring snapshots are evidence records, not automated approval, promotion or deployment.
- Cross-asset results require already-converted total returns and exact common timestamps; non-synchronous trading and stale marks can bias estimates.
- A green CI run proves tested code paths in CI, not licensed data quality, production database readiness or investment efficacy.

### Registry evidence contract

The manifest editor supplies aggregate metrics plus 3–20 fold-level metric records. Each fold record must include a valid window inside the declared training/evaluation history; windows must be chronological and non-overlapping. AUC must exceed chance at aggregate and median-fold level when supplied. Data and monitoring source fingerprints must use SHA-256 form, and the code revision must be a hexadecimal Git commit identifier.

Monitoring snapshots are checked against the registered target definition and model lineage before persistence: the evaluation window must start after training end and model creation, end by the current time, and contain a positive sample count plus at least one measured metric.

## Automated integration checks

`tests/quantitativeWorkbenchIntegration.test.ts` verifies all six modules, that each configured operation maps to an existing route and method, that global authentication/rate-limiting and role guards remain present, that example payloads are valid JSON, and that the application mounts the workbench in navigation.
