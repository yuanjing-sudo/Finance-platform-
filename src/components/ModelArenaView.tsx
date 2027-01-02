import { useMemo, useState } from 'react';
import { BrainCircuit, CheckCircle2, Circle, Database, FlaskConical, Loader2, ShieldAlert, Sparkles } from 'lucide-react';
import { authFetch } from '../lib/firebase';

type TierId = 'core' | 'gbdt' | 'neural' | 'foundation' | 'interpretable' | 'ensemble' | 'all';
type ModelRow = {
  model: string;
  role?: { bestFor?: string; advantage?: string; watchout?: string };
  meanMetricRank?: number | null;
  overallCalibratedMetrics?: { rocAuc?: number | null; averagePrecision?: number | null; brierScore?: number | null; logLoss?: number | null; expectedCalibrationError10Bins?: number | null };
};
type ResearchResult = {
  modelVersion?: string; models?: string[];
  modelSelection?: { tiers?: string[]; baseModels?: string[]; challengerModels?: string[]; autoIncludedBaselines?: string[] };
  challengerTier?: { selected?: string[]; evaluated?: string[]; foldStatuses?: Array<{ status?: string; availability?: Record<string, unknown>; warnings?: string[] }> };
  comparison?: ModelRow[]; evaluation?: Record<string, unknown>; warnings?: string[];
  [key: string]: unknown;
};
type GeminiReview = {
  synthesis?: {
    executiveSummary?: string; validationVerdict?: string;
    modelAssessments?: Array<{ modelId: string; family: string; interpretation: string; strengths: string[]; weaknesses: string[] }>;
    ensembleInsights?: string[]; disagreementAnalysis?: string[]; riskFlags?: string[]; dataGaps?: string[];
    nextResearchSteps?: string[]; confidence?: number; confidenceExplanation?: string;
  };
  reviewerPasses?: Array<{ reviewer?: string; findings?: string[]; strengths?: string[]; risks?: string[]; evidenceGaps?: string[]; questions?: string[] }>;
  methodologyGrounding?: Array<{ title: string; url: string }>;
  modelUsed?: string; generatedAt?: string;
};
const TIERS: Array<{ id: TierId; name: string; count: string; description: string; models: string }> = [
  { id: 'core', name: 'Core specialist suite', count: '16 models', description: 'Full original research baseline, including linear, tree, kernel, neural and EBM specialists.', models: 'Random Forest · Extra Trees · XGBoost · CatBoost · LightGBM · HistGB · Gradient Boosting · AdaBoost · Ridge · ElasticNet · SVMs · KNN · MLP · Naive Bayes · EBM' },
  { id: 'gbdt', name: 'GBDT workhorses', count: '6 models', description: 'Dedicated boosted-tree comparison, including the production trio.', models: 'LightGBM · XGBoost · CatBoost · HistGradientBoosting · GradientBoosting · AdaBoost' },
  { id: 'neural', name: 'Tabular neural networks', count: '3 challengers', description: 'Neural inductive biases that can complement tree ensembles.', models: 'MLP · RealMLP · TabM' },
  { id: 'foundation', name: 'Tabular foundation models', count: '2 challengers', description: 'In-context pretrained tabular models; availability depends on runtime and licensing.', models: 'TabICLv2 · TabPFN-3.5 (separately gated research-only license)' },
  { id: 'interpretable', name: 'Interpretable & linear', count: '3 specialists', description: 'Auditable additive and regularized linear baselines.', models: 'EBM · Logistic Ridge · Logistic ElasticNet' },
  { id: 'ensemble', name: 'Cross-family ensemble', count: 'AutoGluon blend', description: 'Selects a diverse challenger pool and evaluates a validation-weighted AutoGluon blend.', models: 'RealMLP · TabM · TabICL · GBDT candidates · Weighted Ensemble' },
  { id: 'all', name: 'Run every tier', count: 'Full stack', description: 'Run all available core and challenger families, subject to configured packages, compute and license gates.', models: 'All core specialists + all enabled challengers' },
];
const fmt = (v: number | null | undefined, digits = 3) => v === null || v === undefined || !Number.isFinite(v) ? '—' : v.toFixed(digits);

export default function ModelArenaView() {
  const [tiers, setTiers] = useState<TierId[]>(['all']);
  const [featureSchemaVersion, setFeatureSchemaVersion] = useState('');
  const [targetDefinitionVersion, setTargetDefinitionVersion] = useState('');
  const [evaluationCutoff, setEvaluationCutoff] = useState(new Date().toISOString().slice(0, 10));
  const [useGoogleSearch, setUseGoogleSearch] = useState(true);
  const [busy, setBusy] = useState(false);
  const [reviewBusy, setReviewBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [runId, setRunId] = useState<string | null>(null);
  const [observations, setObservations] = useState<number | null>(null);
  const [result, setResult] = useState<ResearchResult | null>(null);
  const [review, setReview] = useState<GeminiReview | null>(null);
  const selectedNames = useMemo(() => TIERS.filter(t => tiers.includes(t.id)), [tiers]);
  const comparison = result?.comparison ?? [];
  const challengerNames = result?.challengerTier?.selected ?? [];
  const challengerEvaluated = result?.challengerTier?.evaluated ?? result?.modelSelection?.challengerModels ?? [];

  function toggleTier(id: TierId) {
    setTiers(current => {
      if (id === 'all') return current.includes('all') ? [] : ['all'];
      const next = current.filter(x => x !== 'all');
      return next.includes(id) ? next.filter(x => x !== id) : [...next, id];
    });
  }

  async function runResearch() {
    setError(null); setResult(null); setReview(null); setRunId(null); setObservations(null);
    if (!featureSchemaVersion.trim() || !targetDefinitionVersion.trim()) { setError('Enter the exact feature-schema and target-definition versions from PIT & Delisted.'); return; }
    if (!tiers.length) { setError('Choose at least one model tier.'); return; }
    setBusy(true);
    try {
      const cutoff = new Date(evaluationCutoff + 'T23:59:59.999Z').toISOString();
      const response = await authFetch('/api/research/tree-ensembles/archive-walk-forward', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          featureSchemaVersion: featureSchemaVersion.trim(), targetDefinitionVersion: targetDefinitionVersion.trim(),
          evaluationCutoff: cutoff, modelSelection: { tiers },
          minimumTrainingDates: 120, testWindowDates: 20, stepDates: 20, maximumFolds: 3,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Model tier evaluation failed.');
      setResult(payload.result); setRunId(payload.runId ?? null);
      setObservations(payload.observations ?? payload.result?.dataLineage?.observations ?? null);
    } catch (err) { setError(err instanceof Error ? err.message : 'Unable to run the selected model tiers.'); }
    finally { setBusy(false); }
  }

  async function runGeminiReview() {
    if (!result) return;
    setReviewBusy(true); setError(null); setReview(null);
    try {
      const response = await authFetch('/api/research/model-arena/gemini-review', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          report: result,
          question: 'Critically assess the selected model tiers, family-level performance, calibration, diversity, statistical uncertainty, runtime gaps and next validation steps. Do not recommend trades or assign capital weights.',
          useGoogleSearch,
        }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || 'Gemini model review failed.');
      setReview(payload.result);
    } catch (err) { setError(err instanceof Error ? err.message : 'Gemini review failed.'); }
    finally { setReviewBusy(false); }
  }

  return <div className="space-y-5">
    <header className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-800 pb-4">
      <div><div className="flex items-center gap-2"><BrainCircuit className="h-5 w-5 text-sky-300"/><h1 className="text-xl font-semibold text-white">Model Arena & Tier Laboratory</h1></div>
        <p className="mt-1 max-w-3xl text-xs leading-relaxed text-slate-400">Select the model families you want to train and evaluate. Each selected family is passed through chronological, purged walk-forward validation; unavailable optional runtimes are reported rather than silently substituted.</p></div>
      <div className="flex items-center gap-2 border border-slate-800 bg-[#0F1522] px-3 py-2 text-[10px] text-slate-400"><Database className="h-3.5 w-3.5 text-sky-300"/>Point-in-time archive only</div>
    </header>

    <section className="space-y-3 border border-slate-800 bg-[#0F1522] p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div><h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">1. Choose model tiers</h2><p className="mt-1 text-[10px] text-slate-500">Select any combination, or choose Run every tier. A foundation-only run automatically includes a disclosed linear reference baseline.</p></div>
        <button onClick={() => setTiers(['all'])} className="border border-sky-500/40 px-3 py-1.5 text-[10px] text-sky-200 hover:bg-sky-500/10">Select all tiers</button>
      </div>
      <div className="grid gap-2 md:grid-cols-2 xl:grid-cols-3">
        {TIERS.map(tier => {
          const active = tiers.includes(tier.id);
          return <button key={tier.id} type="button" onClick={() => toggleTier(tier.id)} aria-pressed={active}
            className={'border p-3 text-left transition-colors '+(active?'border-sky-500/60 bg-sky-500/10':'border-slate-800 bg-[#090D16] hover:border-slate-600')}>
            <div className="flex items-start justify-between gap-2"><div><div className="text-xs font-semibold text-slate-100">{tier.name}</div><div className="mt-0.5 font-mono text-[9px] text-sky-300">{tier.count}</div></div>{active?<CheckCircle2 className="h-4 w-4 text-sky-300"/>:<Circle className="h-4 w-4 text-slate-600"/>}</div>
            <p className="mt-2 text-[10px] leading-relaxed text-slate-400">{tier.description}</p><p className="mt-2 text-[9px] leading-relaxed text-slate-500">{tier.models}</p>
          </button>;
        })}
      </div>
      <div className="flex flex-wrap gap-2 text-[10px] text-slate-400"><span>Selected:</span>{selectedNames.length?selectedNames.map(t=><span key={t.id} className="border border-slate-700 px-2 py-0.5">{t.name}</span>):<span className="text-amber-300">None</span>}</div>
    </section>

    <section className="grid gap-3 border border-slate-800 bg-[#0F1522] p-4 md:grid-cols-4">
      <div className="md:col-span-4"><h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">2. Point-in-time dataset & evaluation window</h2><p className="mt-1 text-[10px] text-slate-500">Use exact version identifiers already present in your feature archive. This page does not fabricate or backfill historical observations.</p></div>
      <label className="space-y-1 text-[10px] text-slate-400">Feature schema version<input value={featureSchemaVersion} onChange={e=>setFeatureSchemaVersion(e.target.value)} placeholder="Exact PIT feature schema" className="w-full border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-white outline-none focus:border-sky-500"/></label>
      <label className="space-y-1 text-[10px] text-slate-400">Target definition version<input value={targetDefinitionVersion} onChange={e=>setTargetDefinitionVersion(e.target.value)} placeholder="Exact labelled target version" className="w-full border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-white outline-none focus:border-sky-500"/></label>
      <label className="space-y-1 text-[10px] text-slate-400">Evaluation cutoff (UTC)<input type="date" value={evaluationCutoff} onChange={e=>setEvaluationCutoff(e.target.value)} className="w-full border border-slate-700 bg-[#090D16] px-3 py-2 text-xs text-white outline-none focus:border-sky-500"/></label>
      <div className="flex items-end"><button onClick={()=>void runResearch()} disabled={busy||tiers.length===0} className="inline-flex w-full items-center justify-center gap-2 bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50">{busy?<Loader2 className="h-3.5 w-3.5 animate-spin"/>:<FlaskConical className="h-3.5 w-3.5"/>}{busy?'Training & validating…':'Run selected tiers'}</button></div>
      <div className="md:col-span-4 flex flex-wrap gap-3 text-[9px] text-slate-500"><span>Expanding windows · 120 minimum training dates · 20-date OOS windows · 3 folds · label-availability purge · date-block bootstrap · Holm correction</span></div>
    </section>

    {error&&<div className="border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>}

    {result&&<>
      <section className="space-y-3 border border-slate-800 bg-[#0F1522] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">3. Walk-forward results</h2><p className="mt-1 text-[10px] text-slate-500">{result.modelVersion??'Model version unavailable'} · {observations??'—'} archive observations · {result.models?.length??0} models evaluated</p></div><div className="text-right text-[10px] text-slate-500">{runId?'Saved run '+runId:'Run not persisted'}</div></div>
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="bg-[#090D16] p-3"><div className="text-[9px] uppercase text-slate-500">Models evaluated</div><div className="mt-1 text-2xl font-semibold text-white">{result.models?.length??0}</div></div>
          <div className="bg-[#090D16] p-3"><div className="text-[9px] uppercase text-slate-500">Challenger families evaluated / selected</div><div className="mt-1 text-2xl font-semibold text-white">{challengerEvaluated.length} / {challengerNames.length}</div></div>
          <div className="bg-[#090D16] p-3"><div className="text-[9px] uppercase text-slate-500">Out-of-sample observations</div><div className="mt-1 text-2xl font-semibold text-white">{String((result.evaluation as any)?.outOfSampleObservations??'—')}</div></div>
        </div>
        {result.modelSelection?.autoIncludedBaselines?.length?<p className="text-[10px] text-amber-300">Reference baseline automatically included for a challenger-only run: {result.modelSelection.autoIncludedBaselines.join(', ')}.</p>:null}
        {result.challengerTier?.foldStatuses?.length?<div className="border border-slate-800 bg-[#090D16] p-3"><div className="mb-2 text-[10px] font-semibold text-slate-200">Optional challenger runtime status</div>{result.challengerTier.foldStatuses.map((fold,i)=><div key={i} className="mb-2 last:mb-0"><div className="text-[9px] text-sky-200">Fold {i+1}: {fold.status??'status unavailable'}</div>{fold.warnings?.map((warning,j)=><p key={j} className="mt-1 text-[9px] text-amber-200/80">{warning}</p>)}{fold.availability&&Object.keys(fold.availability).length>0?<pre className="mt-1 overflow-x-auto whitespace-pre-wrap text-[8px] text-slate-500">{JSON.stringify(fold.availability,null,2)}</pre>:null}</div>)}</div>:null}

        <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-[10px]">
          <thead className="border-b border-slate-800 text-[9px] uppercase tracking-wide text-slate-500"><tr><th className="py-2 pr-3">Model</th><th className="py-2 pr-3">Mean rank</th><th className="py-2 pr-3">AUC</th><th className="py-2 pr-3">Avg precision</th><th className="py-2 pr-3">Brier ↓</th><th className="py-2 pr-3">Log loss ↓</th><th className="py-2 pr-3">ECE ↓</th></tr></thead>
          <tbody className="divide-y divide-slate-800/70">{comparison.map(row=><tr key={row.model}>
            <td className="py-2.5 pr-3"><div className="font-medium text-slate-100">{row.model}</div><div className="mt-0.5 max-w-xs text-[9px] text-slate-500">{row.role?.bestFor??''}</div></td>
            <td className="py-2.5 pr-3 font-mono text-slate-200">{fmt(row.meanMetricRank,2)}</td><td className="py-2.5 pr-3 font-mono text-slate-200">{fmt(row.overallCalibratedMetrics?.rocAuc)}</td><td className="py-2.5 pr-3 font-mono text-slate-200">{fmt(row.overallCalibratedMetrics?.averagePrecision)}</td><td className="py-2.5 pr-3 font-mono text-slate-200">{fmt(row.overallCalibratedMetrics?.brierScore)}</td><td className="py-2.5 pr-3 font-mono text-slate-200">{fmt(row.overallCalibratedMetrics?.logLoss)}</td><td className="py-2.5 pr-3 font-mono text-slate-200">{fmt(row.overallCalibratedMetrics?.expectedCalibrationError10Bins)}</td>
          </tr>)}</tbody></table></div>
        <div className="grid gap-2 md:grid-cols-2">{comparison.map(row=><div key={row.model} className="border border-slate-800 bg-[#090D16] p-3"><div className="text-[10px] font-semibold text-slate-200">{row.model}</div><p className="mt-1 text-[9px] text-slate-400">{row.role?.advantage??'Model role metadata unavailable.'}</p><p className="mt-1 text-[9px] text-amber-200/80">Watchout: {row.role?.watchout??'No watchout supplied.'}</p></div>)}</div>
        {(result.warnings??[]).map((warning,i)=><p key={i} className="text-[9px] leading-relaxed text-amber-200/80">• {warning}</p>)}
      </section>

      <section className="space-y-3 border border-slate-800 bg-[#0F1522] p-4">
        <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-xs font-semibold uppercase tracking-wide text-slate-200">4. Gemini multi-agent research review</h2><p className="mt-1 text-[10px] text-slate-500">Independent quant, ML-systems and adversarial-data reviewers, followed by a structured synthesis.</p></div>
          <button onClick={()=>void runGeminiReview()} disabled={reviewBusy} className="inline-flex items-center gap-2 border border-violet-500/40 bg-violet-500/10 px-3 py-2 text-[10px] text-violet-200 hover:bg-violet-500/20 disabled:opacity-50">{reviewBusy?<Loader2 className="h-3.5 w-3.5 animate-spin"/>:<Sparkles className="h-3.5 w-3.5"/>}{reviewBusy?'Reviewing evidence…':'Run Gemini review'}</button></div>
        <label className="flex items-center gap-2 text-[10px] text-slate-400"><input type="checkbox" checked={useGoogleSearch} onChange={e=>setUseGoogleSearch(e.target.checked)} className="accent-violet-500"/>Include Google Search-grounded public methodology research (the submitted model report is not sent to Search).</label>
        {review?.synthesis&&<>
          <div className="border border-violet-500/30 bg-violet-500/5 p-3"><div className="text-[10px] font-semibold text-violet-200"><Sparkles className="mr-1 inline h-3.5 w-3.5"/>Gemini synthesis · {review.synthesis.validationVerdict??'No verdict'}</div><p className="mt-2 text-xs leading-relaxed text-slate-200">{review.synthesis.executiveSummary}</p><p className="mt-2 text-[9px] text-slate-500">Confidence {typeof review.synthesis.confidence==='number'?(review.synthesis.confidence*100).toFixed(0)+'%':'—'} · {review.modelUsed} · {review.generatedAt?new Date(review.generatedAt).toLocaleString():''}</p><p className="mt-1 text-[9px] text-slate-400">{review.synthesis.confidenceExplanation}</p></div>
          <div className="grid gap-2 md:grid-cols-2">{[['Ensemble insights',review.synthesis.ensembleInsights],['Disagreements',review.synthesis.disagreementAnalysis],['Risk flags',review.synthesis.riskFlags],['Data gaps',review.synthesis.dataGaps],['Next research steps',review.synthesis.nextResearchSteps]].map(([title,items])=><div key={String(title)} className="border border-slate-800 bg-[#090D16] p-3"><div className="mb-2 text-[10px] font-semibold text-slate-200">{String(title)}</div><ul className="space-y-1.5">{(items as string[]??[]).map((item,i)=><li key={i} className="text-[9px] leading-relaxed text-slate-400">• {item}</li>)}</ul></div>)}</div>
          <div className="space-y-2"><div className="text-[10px] font-semibold text-slate-200">Model-family assessments</div>{review.synthesis.modelAssessments?.map((item,i)=><div key={item.modelId+i} className="border border-slate-800 bg-[#090D16] p-3"><div className="text-[10px] font-semibold text-sky-200">{item.modelId} · {item.family}</div><p className="mt-1 text-[10px] text-slate-300">{item.interpretation}</p><div className="mt-2 grid gap-2 md:grid-cols-2"><div className="text-[9px] text-emerald-200/80">Strengths: {item.strengths.join(' · ')||'—'}</div><div className="text-[9px] text-amber-200/80">Weaknesses: {item.weaknesses.join(' · ')||'—'}</div></div></div>)}</div>
          {review.reviewerPasses?.map((pass,i)=><details key={i} className="border border-slate-800 bg-[#090D16] p-3"><summary className="cursor-pointer text-[10px] font-semibold text-slate-200">{pass.reviewer??'Independent reviewer'}</summary><div className="mt-2 space-y-2">{[['Findings',pass.findings],['Strengths',pass.strengths],['Risks',pass.risks],['Evidence gaps',pass.evidenceGaps],['Questions',pass.questions]].map(([title,items])=><p key={String(title)} className="text-[9px] text-slate-400"><b className="text-slate-300">{String(title)}:</b> {(items as string[]??[]).join(' · ')||'—'}</p>)}</div></details>)}
          {review.methodologyGrounding?.length?<div className="space-y-1 text-[9px] text-slate-500"><div className="font-semibold text-slate-300">Google Search sources</div>{review.methodologyGrounding.map(source=><a key={source.url} href={source.url} target="_blank" rel="noreferrer" className="block text-sky-300 hover:underline">{source.title}</a>)}</div>:null}
        </>}
      </section>
    </>}

    <section className="flex items-start gap-2 border border-amber-500/20 bg-amber-500/5 p-3 text-[10px] leading-relaxed text-amber-100/75"><ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-300"/><p>Research-only. Gemini explains evidence but cannot modify model weights, promote models, allocate capital or execute orders. Model availability depends on installed packages, server configuration, hardware and licensing. TabPFN-3.5 remains non-commercial and separately gated. Strong leaderboard performance does not establish prospective financial alpha.</p></section>
  </div>;
}
