import { useState } from 'react';
import type { ReactNode } from 'react';
import { Activity, BrainCircuit, Database, GitBranch, Network, Play, RefreshCw, Save, ShieldCheck, Sparkles } from 'lucide-react';
import { authFetch } from '../lib/firebase';

type Result = Record<string, any>;
const EMPTY_ENTITIES: Array<{ symbol: string; name?: string; sector?: string; industry?: string; themes?: string[] }> = [];
const EMPTY_RELATIONS: Array<{ from: string; to: string; type: string; source: string; observedAt: string }> = [];

function Panel({ title, subtitle, icon: Icon, children }: { title: string; subtitle: string; icon: any; children: ReactNode }) {
  return <section className="border border-slate-800 bg-[#0D1320] p-4"><div className="mb-3 flex items-start gap-2"><Icon className="mt-0.5 h-4 w-4 text-sky-300"/><div><h3 className="text-sm font-semibold text-white">{title}</h3><p className="mt-1 text-[11px] leading-relaxed text-slate-400">{subtitle}</p></div></div>{children}</section>;
}
function Output({ value }: { value: unknown }) {
  return <pre className="mt-3 max-h-[420px] overflow-auto whitespace-pre-wrap break-words border border-slate-800 bg-[#080D16] p-3 text-[10px] leading-relaxed text-slate-300">{JSON.stringify(value, null, 2)}</pre>;
}
function JsonInput({ value, onChange, label, height = 'h-40' }: { value: string; onChange: (value: string) => void; label: string; height?: string }) {
  return <textarea aria-label={label} value={value} onChange={(event) => onChange(event.target.value)} spellCheck={false} className={`w-full ${height} resize-y border border-slate-700 bg-[#080D16] p-3 font-mono text-[10px] leading-relaxed text-slate-200 outline-none focus:border-sky-500`}/>;
}
function ActionButton({ onClick, busy, children, tone = 'sky' }: { onClick: () => void; busy?: boolean; children: React.ReactNode; tone?: 'sky' | 'violet' | 'emerald' }) {
  const color = tone === 'violet' ? 'bg-violet-600 hover:bg-violet-500' : tone === 'emerald' ? 'bg-emerald-700 hover:bg-emerald-600' : 'bg-sky-600 hover:bg-sky-500';
  return <button type="button" onClick={onClick} disabled={busy} className={`inline-flex items-center gap-2 ${color} px-3 py-2 text-[11px] font-semibold text-white disabled:opacity-50`}>{busy ? <RefreshCw className="h-3 w-3 animate-spin"/> : <Play className="h-3 w-3"/>}{children}</button>;
}

export default function AdvancedResearchWorkbench({ datasetPayload }: { datasetPayload: string }) {
  const [entities, setEntities] = useState(JSON.stringify(EMPTY_ENTITIES, null, 2));
  const [relations, setRelations] = useState(JSON.stringify(EMPTY_RELATIONS, null, 2));
  const [oneWayCostBps, setOneWayCostBps] = useState('10');
  const [advanced, setAdvanced] = useState<Result | null>(null);
  const [advancedError, setAdvancedError] = useState('');
  const [advancedBusy, setAdvancedBusy] = useState(false);
  const [synthesis, setSynthesis] = useState<Result | null>(null);
  const [synthesisError, setSynthesisError] = useState('');
  const [synthesisBusy, setSynthesisBusy] = useState(false);
  const [governancePayload, setGovernancePayload] = useState(JSON.stringify({ models: [] }, null, 2));
  const [governance, setGovernance] = useState<Result | null>(null);
  const [governanceError, setGovernanceError] = useState('');
  const [governanceBusy, setGovernanceBusy] = useState(false);
  const [trainPayload, setTrainPayload] = useState(JSON.stringify({
    task: 'binary_classification',
    dataset_id: 'replace-with-point-in-time-dataset-id',
    feature_names: ['momentum_20d', 'volatility_20d'],
    rows: [],
    target: [],
    timestamps: [],
    model_families: ['catboost', 'lightgbm', 'xgboost', 'random_forest', 'linear', 'neural', 'ebm'],
    random_seed: 17,
    purge_gap: 5,
    holdout_fraction: 0.2,
  }, null, 2));
  const [training, setTraining] = useState<Result | null>(null);
  const [trainingError, setTrainingError] = useState('');
  const [trainingBusy, setTrainingBusy] = useState(false);
  const [registry, setRegistry] = useState<Result | null>(null);
  const [experiments, setExperiments] = useState<Result | null>(null);
  const [ledgerError, setLedgerError] = useState('');
  const [ledgerBusy, setLedgerBusy] = useState(false);
  const [saveBusy, setSaveBusy] = useState(false);
  const [saveMessage, setSaveMessage] = useState('');
  const [selectedModelId, setSelectedModelId] = useState('');
  const [promotionPayload, setPromotionPayload] = useState(JSON.stringify({ stage: 'PAPER', reason: 'Reviewed independent holdout and lineage evidence; authorizing controlled paper-stage evaluation.', evidenceId: 'replace-with-completed-experiment-id', riskApproval: true, dataLineageApproval: true }, null, 2));
  const [rollbackReason, setRollbackReason] = useState('');
  const [promotionBusy, setPromotionBusy] = useState(false);
  const [promotionMessage, setPromotionMessage] = useState('');

  async function runAdvanced() {
    setAdvancedBusy(true); setAdvancedError(''); setAdvanced(null); setSynthesis(null);
    try {
      const response = await authFetch('/api/research-platform/advanced', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ dataset: JSON.parse(datasetPayload), entities: JSON.parse(entities), relations: JSON.parse(relations), oneWayCostBps: Number(oneWayCostBps) }),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Advanced research run failed.');
      setAdvanced(json);
    } catch (error) { setAdvancedError(error instanceof Error ? error.message : 'Invalid JSON or research input.'); }
    finally { setAdvancedBusy(false); }
  }

  async function runSynthesis() {
    if (!advanced) return;
    setSynthesisBusy(true); setSynthesisError(''); setSynthesis(null);
    try {
      const response = await authFetch('/api/research-platform/advanced/synthesize', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          datasetId: advanced.datasetId, asOf: advanced.asOf, graph: advanced.graph,
          alphaDiscovery: advanced.alphaDiscovery, systemicRisk: advanced.systemicRisk,
          modelGovernance: { governance: governance ?? { status: 'NOT_EVALUATED' }, ensembleTraining: training ?? { status: 'NOT_TRAINED' } },
        }),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'LLM synthesis failed. Sign in with an analyst/admin account.');
      setSynthesis(json);
    } catch (error) { setSynthesisError(error instanceof Error ? error.message : 'LLM synthesis unavailable.'); }
    finally { setSynthesisBusy(false); }
  }

  async function runGovernance() {
    setGovernanceBusy(true); setGovernanceError(''); setGovernance(null);
    try {
      const response = await authFetch('/api/research/models/governance', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: governancePayload });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Model governance failed. Sign in with an analyst/admin account.');
      setGovernance(json);
      await loadLedger();
    } catch (error) { setGovernanceError(error instanceof Error ? error.message : 'Invalid governance payload.'); }
    finally { setGovernanceBusy(false); }
  }

  async function trainModels() {
    setTrainingBusy(true); setTrainingError(''); setTraining(null);
    try {
      const response = await authFetch('/api/research-platform/models/train', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: trainPayload });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Model training failed. Check the private Python worker configuration.');
      setTraining(json);
      await loadLedger();
    } catch (error) { setTrainingError(error instanceof Error ? error.message : 'Invalid model training payload.'); }
    finally { setTrainingBusy(false); }
  }

  async function loadLedger() {
    setLedgerBusy(true); setLedgerError(''); setRegistry(null); setExperiments(null);
    try {
      const [modelsResponse, experimentsResponse] = await Promise.all([
        authFetch('/api/research/models'), authFetch('/api/research/experiments?limit=50'),
      ]);
      const [modelsJson, experimentsJson] = await Promise.all([modelsResponse.json(), experimentsResponse.json()]);
      if (!modelsResponse.ok) throw new Error(modelsJson.error || 'Model registry unavailable.');
      if (!experimentsResponse.ok) throw new Error(experimentsJson.error || 'Experiment ledger unavailable.');
      setRegistry(modelsJson); setExperiments(experimentsJson);
    } catch (error) { setLedgerError(error instanceof Error ? error.message : 'Sign in to inspect the tenant registry.'); }
    finally { setLedgerBusy(false); }
  }

  async function saveAdvancedExperiment() {
    if (!advanced) return;
    setSaveBusy(true); setSaveMessage('');
    try {
      const response = await authFetch('/api/research/experiments', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          experimentFamily: 'market-intelligence-alpha-systemic-risk',
          datasetId: advanced.datasetId,
          config: { asOf: advanced.asOf, graphNodeCount: advanced.graph.nodes.length, graphEdgeCount: advanced.graph.edges.length },
          metrics: { alphaCandidates: advanced.alphaDiscovery.candidates, portfolioTailRisk: advanced.systemicRisk.portfolioTailRisk },
          resultSummary: { executionStatus: advanced.executionStatus, researchGate: advanced.alphaDiscovery.researchGate },
        }),
      });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Could not save experiment. Sign in with an analyst/admin account.');
      setSaveMessage(`Saved experiment ${json.experiment.id}`);
      await loadLedger();
    } catch (error) { setSaveMessage(error instanceof Error ? error.message : 'Experiment save failed.'); }
    finally { setSaveBusy(false); }
  }

  async function promoteModel() {
    if (!selectedModelId.trim()) { setPromotionMessage('Select or paste a model registry ID first.'); return; }
    setPromotionBusy(true); setPromotionMessage('');
    try {
      const response = await authFetch(`/api/research/models/${encodeURIComponent(selectedModelId)}/promote`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: promotionPayload });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Promotion rejected. Admin approval is required.');
      setPromotionMessage(`Stage transition recorded: ${json.model.stage}. No deployment was performed.`);
      await loadLedger();
    } catch (error) { setPromotionMessage(error instanceof Error ? error.message : 'Promotion failed.'); }
    finally { setPromotionBusy(false); }
  }

  async function rollbackModel() {
    if (!selectedModelId.trim()) { setPromotionMessage('Select or paste a model registry ID first.'); return; }
    setPromotionBusy(true); setPromotionMessage('');
    try {
      const response = await authFetch(`/api/research/models/${encodeURIComponent(selectedModelId)}/rollback`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: rollbackReason }) });
      const json = await response.json();
      if (!response.ok) throw new Error(json.error || 'Rollback rejected. Admin approval is required.');
      setPromotionMessage('Rollback recorded. External deployment must be handled separately.');
      await loadLedger();
    } catch (error) { setPromotionMessage(error instanceof Error ? error.message : 'Rollback failed.'); }
    finally { setPromotionBusy(false); }
  }

  const bestAlpha = advanced?.alphaDiscovery?.candidates?.[0];
  return <div className="mt-6 space-y-4 border-t border-slate-800 pt-6">
    <div className="flex flex-wrap items-end justify-between gap-3"><div><div className="flex items-center gap-2 text-violet-300"><Network className="h-4 w-4"/><span className="text-[10px] font-semibold uppercase tracking-[.18em]">Advanced research suite</span></div><h2 className="mt-1 text-lg font-semibold text-white">Intelligence Graph · Alpha Lab · Systemic Risk · Model Governance</h2><p className="mt-1 max-w-4xl text-[11px] leading-relaxed text-slate-400">Four linked research modules, a Gemini interpretation layer, an ensemble/stacking training service and a tenant-scoped model registry. These modules are intentionally evidence-led: no fabricated supply-chain facts and no automatic model promotion.</p></div><button onClick={() => void loadLedger()} disabled={ledgerBusy} className="inline-flex items-center gap-2 border border-slate-700 px-3 py-2 text-[11px] text-slate-300 disabled:opacity-50"><Database className="h-3 w-3"/>Refresh registry</button></div>

    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="1 · Market intelligence graph" subtitle="Add company metadata and sourced relationships. Counterparties may be unlisted and need not have a price series." icon={Network}>
        <label className="mb-1 block text-[10px] text-slate-400">Entity metadata JSON</label><JsonInput label="Entity metadata JSON" value={entities} onChange={setEntities}/>
        <label className="mb-1 mt-3 block text-[10px] text-slate-400">Sourced relationship edges JSON</label><JsonInput label="Sourced relationship edges JSON" value={relations} onChange={setRelations} height="h-28"/>
        <p className="mt-2 text-[10px] text-amber-300">Every factual relation must include a source and observedAt date no later than the dataset as-of date. Correlation edges are associations, never causal claims.</p><label className="mt-3 block text-[10px] text-slate-400">One-way turnover cost assumption (basis points)</label><input type="number" min="0" max="200" step="1" value={oneWayCostBps} onChange={(event) => setOneWayCostBps(event.target.value)} className="mt-1 w-32 border border-slate-700 bg-[#080D16] p-2 text-[11px] text-slate-200 outline-none focus:border-sky-500"/>
      </Panel>
      <Panel title="2 + 3 · Alpha discovery and systemic risk" subtitle="One run computes factor ICs, net factor returns, multiple-testing diagnostics, portfolio tail risk, conditional losses and a dependence network." icon={Activity}>
        <div className="space-y-2 text-[11px] text-slate-300"><p>• Cross-sectional momentum, reversal, low-volatility and volume-surprise candidates.</p><p>• Newey-West mean t-statistics, Benjamini-Hochberg FDR, DSR approximation, block-bootstrap Reality Check and PBO proxy.</p><p>• Net returns include a configurable engine default of 10 bps one-way turnover cost.</p><p>• Historical VaR/ES, marginal expected shortfall, correlation and scenario stress diagnostics.</p></div>
        <div className="mt-4 flex flex-wrap gap-2"><ActionButton onClick={() => void runAdvanced()} busy={advancedBusy}>{advancedBusy ? 'Running research…' : 'Run graph + alpha + systemic risk'}</ActionButton><ActionButton onClick={() => void saveAdvancedExperiment()} busy={saveBusy || !advanced} tone="emerald"><Save className="h-3 w-3"/>Save experiment</ActionButton></div>
        {advancedError && <p className="mt-3 text-[11px] text-rose-300">{advancedError}</p>}{saveMessage && <p className="mt-2 text-[10px] text-emerald-300">{saveMessage}</p>}
        {advanced && <div className="mt-3 grid grid-cols-2 gap-2 text-[10px]"><div className="border border-slate-800 p-2"><span className="text-slate-500">Graph nodes / edges</span><div className="mt-1 text-sm font-semibold text-white">{advanced.graph.nodes.length} / {advanced.graph.edges.length}</div></div><div className="border border-slate-800 p-2"><span className="text-slate-500">Alpha candidates</span><div className="mt-1 text-sm font-semibold text-white">{advanced.alphaDiscovery.candidates.length}</div></div><div className="border border-slate-800 p-2"><span className="text-slate-500">Best net Sharpe</span><div className="mt-1 text-sm font-semibold text-white">{Number(bestAlpha?.sharpe ?? 0).toFixed(2)}</div></div><div className="border border-slate-800 p-2"><span className="text-slate-500">Historical 99% VaR</span><div className="mt-1 text-sm font-semibold text-white">{Number(advanced.systemicRisk.portfolioTailRisk.historicalVaR99DailyPct).toFixed(2)}%</div></div></div>}
      </Panel>
    </div>
    {advanced && <Panel title="Gemini research synthesis" subtitle="A second-pass research committee interprets the quantitative outputs, challenges assumptions and cites a fixed evidence allowlist. It cannot create market facts." icon={Sparkles}>
      <div className="flex flex-wrap items-center gap-2"><ActionButton onClick={() => void runSynthesis()} busy={synthesisBusy} tone="violet"><BrainCircuit className="h-3 w-3"/>Generate evidence-bounded LLM analysis</ActionButton><span className="text-[10px] text-slate-500">Requires analyst/admin login and GEMINI_API_KEY.</span></div>
      {synthesisError && <p className="mt-2 text-[11px] text-rose-300">{synthesisError}</p>}{synthesis && <Output value={synthesis}/>}
    </Panel>}

    <div className="grid gap-3 xl:grid-cols-2">
      <Panel title="4 · Model governance and ensemble allocation" subtitle="Evaluate immutable model versions using OOS sample count, PIT lineage, independent holdout, DSR, drawdown, PSI and calibration gates. Residual correlations reduce redundant weights." icon={ShieldCheck}>
        <JsonInput label="Model governance JSON payload" value={governancePayload} onChange={setGovernancePayload} height="h-44"/>
        <div className="mt-3 flex flex-wrap items-center gap-2"><ActionButton onClick={() => void runGovernance()} busy={governanceBusy} tone="emerald">Evaluate + register versions</ActionButton><span className="text-[10px] text-slate-500">Analyst/Admin · new version for every artifact change.</span></div>
        {governanceError && <p className="mt-2 text-[11px] text-rose-300">{governanceError}</p>}{governance && <Output value={governance}/>}
      </Panel>
      <Panel title="Ensemble training workbench" subtitle="Optional private Python worker trains CatBoost, LightGBM, XGBoost, linear and neural baselines, plus an interpretable EBM. The meta-model learns only from purged chronological OOF predictions." icon={GitBranch}>
        <JsonInput label="Model training JSON payload" value={trainPayload} onChange={setTrainPayload} height="h-44"/>
        <div className="mt-3 flex flex-wrap items-center gap-2"><ActionButton onClick={() => void trainModels()} busy={trainingBusy} tone="violet">Train and compare all model families</ActionButton><span className="text-[10px] text-slate-500">200+ ordered rows + strictly increasing ISO timestamps · private worker required.</span></div>
        {trainingError && <p className="mt-2 text-[11px] text-rose-300">{trainingError}</p>}{training && <Output value={training}/>}
      </Panel>
    </div>

    <Panel title="Tenant model registry and experiment ledger" subtitle="Immutable model versions and experiment summaries are stored in PostgreSQL and isolated by authenticated tenant." icon={Database}>
      <div className="flex flex-wrap gap-2"><button onClick={() => void loadLedger()} disabled={ledgerBusy} className="border border-slate-700 px-3 py-2 text-[10px] text-slate-300 disabled:opacity-50">{ledgerBusy ? 'Loading…' : 'Load model registry + experiments'}</button></div>
      {ledgerError && <p className="mt-2 text-[11px] text-rose-300">{ledgerError}</p>}
      {registry && <div className="mt-3"><h4 className="text-[11px] font-semibold text-white">Registered model versions ({registry.models?.length ?? 0})</h4><Output value={registry.models}/></div>}
      {experiments && <div className="mt-3"><h4 className="text-[11px] font-semibold text-white">Recent experiments ({experiments.experiments?.length ?? 0})</h4><Output value={experiments.experiments}/></div>}
      <div className="mt-4 border-t border-slate-800 pt-3"><h4 className="text-[11px] font-semibold text-white">Human-reviewed paper-stage record / rollback</h4><p className="mt-1 text-[10px] text-slate-500">Admin only. Paper promotion must reference a completed experiment for the same dataset. Production promotion is disabled until independent evidence verification, deployment controls and rollback validation exist. Registry stages never deploy artifacts or route orders.</p><input aria-label="Model registry record ID" value={selectedModelId} onChange={(event) => setSelectedModelId(event.target.value)} placeholder="Model registry record ID" className="mt-2 w-full border border-slate-700 bg-[#080D16] p-2 font-mono text-[10px] text-slate-200 outline-none focus:border-sky-500"/><label className="mb-1 mt-3 block text-[10px] text-slate-400">Promotion approval JSON (evidenceId must be a completed experiment ID for this dataset)</label><JsonInput label="Promotion approval JSON" value={promotionPayload} onChange={setPromotionPayload} height="h-36"/><div className="mt-2 flex flex-wrap gap-2"><ActionButton onClick={() => void promoteModel()} busy={promotionBusy} tone="emerald">Record approved promotion</ActionButton><ActionButton onClick={() => void rollbackModel()} busy={promotionBusy} tone="violet">Record rollback</ActionButton></div><input aria-label="Rollback reason" value={rollbackReason} onChange={(event) => setRollbackReason(event.target.value)} placeholder="Rollback reason (at least 20 characters)" className="mt-2 w-full border border-slate-700 bg-[#080D16] p-2 text-[10px] text-slate-200 outline-none focus:border-sky-500"/>{promotionMessage && <p className="mt-2 text-[10px] text-amber-300">{promotionMessage}</p>}</div>
    </Panel>
    <p className="text-[10px] leading-relaxed text-slate-500">Interpretability note: EBM/GAM shape functions provide transparent additive structure; tree importances and coefficient magnitudes are descriptive, not causal. A good holdout score is not a production promotion. Human approval, independently authenticated data lineage and paper evidence remain mandatory.</p>
  </div>;
}
