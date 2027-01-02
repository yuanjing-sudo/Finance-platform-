# Frontier tabular challenger tier

The core sixteen-specialist suite remains the deterministic baseline. This optional tier adds a separate challenger portfolio rather than replacing the GBDT trio or allowing one benchmark winner to dominate by default.

## Model layers

| Layer | Models | Purpose |
|---|---|---|
| Production workhorses | LightGBM, XGBoost, CatBoost | Independently trained, regularized GBDT baselines already present in the core suite |
| Neural challengers | RealMLP, TabM | Different tabular neural-network inductive biases |
| Foundation challenger | TabICLv2 | Open in-context tabular foundation model, orchestrated by AutoGluon |
| Licensed foundation challenger | TabPFN-3.5 | Separate opt-in research adapter; model weights are non-commercial |
| Meta-orchestration | AutoGluon weighted ensemble | Learns a blend of GBDT, RealMLP, TabM and TabICLv2 candidates on an internal historical tuning partition |

AutoGluon is an orchestrator, not another independent model family. Its base models are not counted as additional unique algorithms where they duplicate the core GBDT specialists.

## Enablement

Install the optional runtime separately from the base worker:

```bash
python3 -m pip install -r requirements-ml-challengers.txt
```

Enable the challenger suite explicitly:

```bash
TABULAR_CHALLENGER_ENABLE=1
TABULAR_CHALLENGER_TIME_LIMIT_SECONDS=45
TABULAR_CHALLENGER_CPUS=2
TABULAR_CHALLENGER_GPUS=0
```

The core suite remains operational when the optional packages are absent. The challenger tier is disabled by default. AutoGluon uses an explicit date-disjoint internal fit/tuning split, with bagging and stack levels disabled, so its tuning partition is not also included in base-model fitting. Outer OOF validation and final holdout rows are never passed to AutoGluon `fit()`.

TabPFN-3.5 is separately gated:

```bash
TABPFN_35_ENABLE=1
TABPFN_35_NONCOMMERCIAL_ACK=1
TABPFN_35_MAX_ROWS=5000
```

**Licensing boundary:** TabPFN-3.5 model weights are distributed under a non-commercial license. This adapter is research-only and must not be used for commercial or production deployment unless the necessary rights are separately obtained. The acknowledgement environment variable is an explicit operator gate, not a license grant. Review the current license terms before enabling it. TabICLv2, RealMLP and TabM have different licensing terms; verify each dependency and model artifact before deployment.

## Validation and interpretation

- Each challenger must be available in every purged OOF fold, the chronological holdout, and the final fit before it is surfaced as a complete model.
- Per-model sigmoid calibration is fitted only on purged chronological OOF predictions.
- Holdout metrics and date-clustered bootstrap intervals are reported separately from OOF calibration metrics.
- The outer walk-forward harness dynamically includes challengers that survive all fold-level availability gates and recomputes paired comparisons and Holm adjustment across the full evaluated family.
- Missing optional models are reported as unavailable; they are never silently replaced with another model's predictions.
- AutoGluon uses a bounded time budget and CPU/GPU limits. First-use model downloads, GPU memory, and inference latency are operational constraints.
- AutoGluon model artifacts are temporary and deleted after each run. Durable, signed, reproducible artifact storage is a separate release requirement.

## Important limits

TabArena and similar leaderboards primarily evaluate IID tabular tasks. Financial observations are cross-sectionally dependent, temporally non-stationary, subject to changing universes, corporate actions, delayed disclosures and label overlap. A leaderboard result does not establish investment alpha. The platform's date grouping, label-availability purging, untouched holdout and outer walk-forward checks are necessary controls, but still depend on complete point-in-time source data and a predeclared target.

This layer is research and paper-evaluation infrastructure only. It does not route orders, allocate capital, or authorize live deployment. Model-count increases and successful CI runs are not evidence of profitable or reliable real-world performance.
