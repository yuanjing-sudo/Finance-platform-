import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowRightLeft, BarChart3, Boxes, CheckCircle2, ClipboardList, Database, Gauge, Play, RefreshCw, ShieldCheck, ChevronRight, FileJson, History, SlidersHorizontal, BrainCircuit } from 'lucide-react';
import { authFetch } from '../lib/firebase';

type ModuleId = 'returns' | 'robustness' | 'portfolio' | 'risk' | 'registry' | 'multiasset' | 'frontier';
type RegistryAction = 'list' | 'validate' | 'register' | 'monitor' | 'feature-drift' | 'history';
type ModuleSpec = { id: ModuleId; title: string; subtitle: string; endpoint: string; description: string; minimum: string; placeholder: string; };
const modules: ModuleSpec[] = [
  { id:'returns', title:'Independent return sources', subtitle:'Factor redundancy & incremental OOS value', endpoint:'/api/research/factor-structure', description:'Tests whether factors contribute distinct information rather than merely exhibiting low pairwise correlation. Includes training-only VIF, expanding-window out-of-sample fit, conditional incremental contribution and label-availability purging.', minimum:'80+ chronological observations · 2–12 factors · featureAvailableAt ≤ time < labelAvailableAt · labels must already be realized; unavailable forward labels are purged.', placeholder: JSON.stringify({ factors:['market','quality','momentum'], trainFraction:0.6, ridge:0.001, observations:[] },null,2) },
  { id:'robustness', title:'Robustness testing', subtitle:'Block bootstrap, costs & path risk', endpoint:'/api/research/robustness-block-bootstrap', description:'Resamples contiguous return blocks to preserve some serial dependence. Reports total-return, Sharpe and drawdown distributions under explicit implementation costs.', minimum:'80+ chronological strategy returns. Optional turnover must be a optional one-way turnover multiple per period; omit turnover to use conservative round-trip costs; do not enter percentage points.', placeholder: JSON.stringify({ observations:[], costBps:3, slippageBps:2, turnover:[], blockLength:5, replicates:2000, seed:42, annualization:252 },null,2) },
  { id:'portfolio', title:'Portfolio optimisation', subtitle:'Covariance shrinkage & equal risk contribution', endpoint:'/api/research/portfolio-risk-parity', description:'Builds a long-only, fully-invested equal-risk-contribution allocation under asset-level caps. Reports convergence, risk-share error, concentration and equal-weight volatility comparison.', minimum:'2–30 assets · 80+ exact common timestamps · one base currency · shrinkage 0 = sample covariance; 1 = diagonal target.', placeholder: JSON.stringify({ assets:[{symbol:'ASSET_A',assetClass:'equity',baseCurrency:'USD',weightCap:0.6,returns:[]},{symbol:'ASSET_B',assetClass:'fixed_income',baseCurrency:'USD',weightCap:0.6,returns:[]}], periodsPerYear:252, maxWeight:0.6, shrinkage:0.15, iterations:3000 },null,2) },
  { id:'risk', title:'Advanced risk modelling', subtitle:'Historical tails, stress & risk contributions', endpoint:'/api/research/portfolio-stress', description:'Combines empirical portfolio VaR/expected shortfall, Gaussian diagnostics, drawdown, component variance and user-defined instantaneous scenario shocks.', minimum:'60+ exact common timestamps · weights must sum to 1 · one base currency · scenario shocks are simple returns, not percentages.', placeholder: JSON.stringify({ assets:[{symbol:'ASSET_A',baseCurrency:'USD',weight:0.6,returns:[]},{symbol:'ASSET_B',baseCurrency:'USD',weight:0.4,returns:[]}], periodsPerYear:252, scenarios:[{name:'risk-off',shocks:{ASSET_A:-0.2,ASSET_B:-0.08}}] },null,2) },
  { id:'registry', title:'Model registry & monitoring', subtitle:'Immutable versions, evaluation & drift', endpoint:'/api/research/model-registry', description:'Tenant-scoped model inventory, registration eligibility, monitoring snapshots and feature drift. Registration requires a SHA-256 data fingerprint, a Git revision and at least three dated, non-overlapping OOS folds with sample counts; it does not promote a model.', minimum:'Admin/analyst role required. Each model version is immutable; monitoring label definitions must match the registered target; source fingerprints must be valid SHA-256 digests.', placeholder: JSON.stringify({ modelId:'factor-alpha',version:'1.0.0',featureSchema:'features-v1',targetDefinition:'next-20d-excess-return',trainingStart:'2023-01-01T00:00:00.000Z',trainingEnd:'2025-01-01T00:00:00.000Z',createdAt:'2025-07-01T00:00:00.000Z',dataFingerprint:'sha256:replace-with-real-data-hash',codeRevision:'abcdef1234567',metrics:{auc:0.56,brier:0.22,calibrationError:0.04},foldMetrics:[{evaluationWindowStart:'2025-02-01T00:00:00.000Z',evaluationWindowEnd:'2025-02-28T00:00:00.000Z',sampleCount:100,auc:0.54,brier:0.23,calibrationError:0.05},{evaluationWindowStart:'2025-03-01T00:00:00.000Z',evaluationWindowEnd:'2025-03-31T00:00:00.000Z',sampleCount:100,auc:0.55,brier:0.22,calibrationError:0.045},{evaluationWindowStart:'2025-04-01T00:00:00.000Z',evaluationWindowEnd:'2025-04-30T00:00:00.000Z',sampleCount:100,auc:0.56,brier:0.22,calibrationError:0.04},{evaluationWindowStart:'2025-05-01T00:00:00.000Z',evaluationWindowEnd:'2025-05-31T00:00:00.000Z',sampleCount:100,auc:0.57,brier:0.21,calibrationError:0.038},{evaluationWindowStart:'2025-06-01T00:00:00.000Z',evaluationWindowEnd:'2025-06-30T00:00:00.000Z',sampleCount:100,auc:0.58,brier:0.20,calibrationError:0.035}],validationFolds:5 },null,2) },
  { id:'multiasset', title:'Multi-asset infrastructure', subtitle:'Synchronized covariance & rolling dependence', endpoint:'/api/research/multi-asset-dependence', description:'Aligns return series on exact common timestamps, estimates annualized covariance/correlation and tracks short/long rolling dependence without forward-filling missing periods.', minimum:'2–40 assets · 30+ common timestamps · same base currency · total-return series with FX conversion already applied.', placeholder: JSON.stringify({ periodsPerYear:252, assets:[{symbol:'EQUITY',assetClass:'equity',baseCurrency:'USD',returns:[]},{symbol:'BOND',assetClass:'fixed_income',baseCurrency:'USD',returns:[]},{symbol:'GOLD',assetClass:'commodity',baseCurrency:'USD',returns:[]}] },null,2) },
  { id:'frontier', title:'Frontier models', subtitle:'HMM regimes · GARCH · EVT tails · Gemini', endpoint:'/api/research/frontier-models', description:'Fits a deterministic multi-start Gaussian hidden Markov regime model, Gaussian-QMLE GARCH(1,1) volatility model and peaks-over-threshold generalized Pareto tail model. Gemini provides an optional evidence-linked qualitative review; it never computes or changes model statistics.', minimum:'120–20,000 chronological simple returns · timestamped rows · at least 30 EVT exceedances · rolling out-of-sample validation is required before model promotion.', placeholder: JSON.stringify({ observations:[], hmmStates:3, garchAnnualization:252, evtConfidence:0.99, evtThresholdQuantile:0.90 },null,2) },
];
const registryActions: {id:RegistryAction;label:string;method:'GET'|'POST';endpoint:string;description:string;placeholder:string}[] = [
 {id:'list',label:'Inventory',method:'GET',endpoint:'/api/research/model-registry',description:'List the latest tenant-scoped registered model versions.',placeholder:''},
 {id:'validate',label:'Validate manifest',method:'POST',endpoint:'/api/research/model-registry/validate-manifest',description:'Validate lineage and out-of-sample evidence without persisting a model.',placeholder:modules.find(x=>x.id==='registry')!.placeholder},
 {id:'register',label:'Register version',method:'POST',endpoint:'/api/research/model-registry/register',description:'Append an eligible immutable model version for review. Registration is not promotion.',placeholder:modules.find(x=>x.id==='registry')!.placeholder},
 {id:'monitor',label:'Record monitoring',method:'POST',endpoint:'/api/research/model-registry/monitor',description:'Append an out-of-sample performance and drift snapshot for an already registered version.',placeholder:JSON.stringify({modelId:'factor-alpha',version:'1.0.0',evaluationWindowStart:'2025-07-02T00:00:00.000Z',evaluationWindowEnd:'2025-08-01T00:00:00.000Z',sampleCount:500,auc:0.57,brier:0.21,calibrationError:0.05,featureDriftScore:0.08,labelDefinition:'next-20d-excess-return',sourceFingerprint:'sha256:replace-with-real-source-hash'},null,2)},
 {id:'feature-drift',label:'Feature drift',method:'POST',endpoint:'/api/research/model-registry/feature-drift',description:'Calculate PSI using reference-derived quantile bins; inspect feature-level causes and label quality before reacting.',placeholder:JSON.stringify({reference:[],current:[],bins:10},null,2)},
 {id:'history',label:'Monitoring history',method:'GET',endpoint:'/api/research/model-registry/{modelId}/{version}/monitoring',description:'Retrieve monitoring snapshots for the model ID and version in the JSON editor.',placeholder:JSON.stringify({modelId:'factor-alpha',version:'1.0.0'},null,2)},
];
const iconMap = { returns: Activity, robustness: ShieldCheck, portfolio: BarChart3, risk: Gauge, registry: ClipboardList, multiasset: Boxes, frontier: BrainCircuit };
export default function QuantResearchView() {
  const [active,setActive] = useState<ModuleId>('returns');
  const [registryAction,setRegistryAction] = useState<RegistryAction>('list');
  const [payloads,setPayloads] = useState<Record<ModuleId,string>>(()=>Object.fromEntries(modules.map(m=>[m.id,m.placeholder])) as Record<ModuleId,string>);
  const [registryPayloads,setRegistryPayloads] = useState<Record<RegistryAction,string>>(()=>Object.fromEntries(registryActions.map(a=>[a.id,a.placeholder])) as Record<RegistryAction,string>);
  const [results,setResults] = useState<Record<string,unknown>>({});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<string|null>(null);
  const [status,setStatus] = useState<string|null>(null);\n  const [llmBusy,setLlmBusy] = useState(false);\n  const [llmReview,setLlmReview] = useState<unknown>(null);
  const spec = useMemo(()=>modules.find(m=>m.id===active)!,[active]);
  const registrySpec = useMemo(()=>registryActions.find(a=>a.id===registryAction)!,[registryAction]);
  const currentKey = active==='registry' ? `registry:${registryAction}` : active;
  const currentPayload = active==='registry' ? registryPayloads[registryAction] : payloads[active];
  const currentMethod = active==='registry' ? registrySpec.method : 'POST';
  const currentEndpoint = active==='registry' ? registrySpec.endpoint : spec.endpoint;
  const currentDescription = active==='registry' ? registrySpec.description : spec.description;
  const currentPlaceholder = active==='registry' ? registrySpec.placeholder : spec.placeholder;
  async function execute() {
    setBusy(true);setError(null);setStatus(null);
    try {
      let endpoint=currentEndpoint,options:RequestInit;
      if(currentMethod==='GET'){
        if(active==='registry'&&registryAction==='history'){
          const parsed=JSON.parse(currentPayload);
          if(!parsed.modelId||!parsed.version)throw new Error('Monitoring history requires modelId and version.');
          endpoint=endpoint.replace('{modelId}',encodeURIComponent(parsed.modelId)).replace('{version}',encodeURIComponent(parsed.version));
        }
        options={method:'GET'};
      } else {
        JSON.parse(currentPayload);
        options={method:'POST',headers:{'Content-Type':'application/json'},body:currentPayload};
      }
      const response=await authFetch(endpoint,options);
      const raw=await response.text();
      let body: any;
      try{body=raw?JSON.parse(raw):{};}catch{body={error:raw||'Server returned a non-JSON response.'};}
      if(!response.ok)throw new Error(body.error||`Request failed (${response.status})`);
      setResults(prev=>({...prev,[currentKey]:body}));
      setStatus('Completed · authenticated server response received');
    } catch(e) { setError(e instanceof Error?e.message:'Request failed'); }
    finally { setBusy(false); }
  }
  async function requestGeminiReview(){\n    const output:any=results.frontier;\n    if(!output?.result) { setError('Run the deterministic frontier models first.'); return; }\n    setLlmBusy(true);setError(null);setLlmReview(null);\n    try { const response=await authFetch('/api/research/frontier-models/llm-review',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({modelResults:output.result})}); const raw=await response.text(); let body:any; try{body=raw?JSON.parse(raw):{};}catch{body={error:raw};} if(!response.ok)throw new Error(body.error||'Gemini review failed.'); setLlmReview(body.result); } catch(e){setError(e instanceof Error?e.message:'Gemini review failed.');} finally{setLlmBusy(false);}\n  }\n  function updatePayload(value:string){
    if(active==='registry')setRegistryPayloads(p=>({...p,[registryAction]:value}));
    else setPayloads(p=>({...p,[active]:value}));
  }
  function resetPayload(){
    if(active==='registry')setRegistryPayloads(p=>({...p,[registryAction]:currentPlaceholder}));
    else setPayloads(p=>({...p,[active]:currentPlaceholder}));
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="text-[10px] uppercase tracking-[0.2em] text-sky-400">Quantitative research infrastructure</div><h1 className="mt-1 text-xl font-semibold text-white">Institutional Research Workbench</h1><p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">Seven connected research capabilities with explicit methodology, data requirements, authenticated APIs and inspectable outputs. These are research diagnostics, not production investment decisions.</p></div>
      <div className="flex items-center gap-2 border border-slate-800 bg-[#0D1320] px-3 py-2 text-[10px] text-slate-400"><Database className="h-3.5 w-3.5 text-sky-400"/> Authenticated research APIs</div>
    </div>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-7">
      {modules.map(m=>{const Icon=iconMap[m.id];return <button key={m.id} onClick={()=>{setActive(m.id);setError(null);setStatus(null);}} className={`min-h-[105px] border p-3 text-left transition-colors ${active===m.id?'border-sky-500/60 bg-sky-500/10':'border-slate-800 bg-[#0D1320] hover:border-slate-600'}`}><Icon className={`h-4 w-4 ${active===m.id?'text-sky-300':'text-slate-500'}`}/><div className="mt-3 text-[11px] font-semibold text-slate-100">{m.title}</div><div className="mt-1 text-[10px] leading-4 text-slate-500">{m.subtitle}</div></button>})}
    </div>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3"><div><div className="text-sm font-semibold text-white">{spec.title}</div><div className="mt-0.5 text-[10px] text-slate-500">{currentEndpoint}</div></div><span className="border border-slate-700 px-2 py-1 text-[9px] uppercase tracking-wider text-slate-400">{currentMethod}</span></div>
        <div className="p-4">
          {active==='registry'&&<div className="mb-4 flex flex-wrap gap-1.5">{registryActions.map(a=><button key={a.id} onClick={()=>{setRegistryAction(a.id);setError(null);setStatus(null);}} className={`border px-2.5 py-1.5 text-[10px] ${registryAction===a.id?'border-sky-500/60 bg-sky-500/10 text-sky-200':'border-slate-700 text-slate-400 hover:border-slate-500'}`}>{a.label}</button>)}</div>}
          <p className="mb-3 text-xs leading-5 text-slate-400">{currentDescription}</p>
          <div className="mb-3 flex items-start gap-2 border border-sky-500/20 bg-sky-500/5 p-3 text-[10px] leading-5 text-sky-100/80"><SlidersHorizontal className="mt-0.5 h-3.5 w-3.5 shrink-0"/><span><strong>Data requirements:</strong> {spec.minimum}</span></div>
          {currentMethod!=='GET'||(active==='registry'&&registryAction==='history')?<><label className="mb-2 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Request payload · JSON</label><textarea value={currentPayload} onChange={e=>updatePayload(e.target.value)} spellCheck={false} className="min-h-[340px] w-full resize-y border border-slate-800 bg-[#080C14] p-3 font-mono text-[10px] leading-5 text-slate-300 outline-none focus:border-sky-500/60"/></>:<div className="mb-3 border border-slate-800 bg-[#080C14] p-4 text-xs text-slate-400">No request body required. The server returns only records belonging to the authenticated tenant.</div>}
          <div className="mt-3 flex flex-wrap items-center gap-2"><button onClick={()=>void execute()} disabled={busy} className="inline-flex items-center gap-2 bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50">{busy?<RefreshCw className="h-3.5 w-3.5 animate-spin"/>:<Play className="h-3.5 w-3.5"/>}{busy?'Running…':currentMethod==='GET'?'Load records':'Run analysis'}</button><button onClick={resetPayload} className="border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-slate-500">Reset template</button>{active==='frontier'&&<button onClick={()=>void requestGeminiReview()} disabled={llmBusy||!results.frontier} className="inline-flex items-center gap-2 border border-violet-500/40 bg-violet-500/10 px-3 py-2 text-xs font-semibold text-violet-200 disabled:opacity-50">{llmBusy?<RefreshCw className="h-3.5 w-3.5 animate-spin"/>:<BrainCircuit className="h-3.5 w-3.5"/>}{llmBusy?'Reviewing…':'Gemini qualitative review'}</button>}</div>
          {error&&<div className="mt-3 flex items-start gap-2 border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/><span>{error}</span></div>}
          {status&&<div className="mt-3 flex items-center gap-2 text-xs text-emerald-300"><CheckCircle2 className="h-4 w-4"/>{status}</div>}
        </div>
      </section>
      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3"><div><div className="text-sm font-semibold text-white">Calculation output</div><div className="mt-0.5 text-[10px] text-slate-500">Structured server result · {currentKey}</div></div><div className="flex items-center gap-2 text-slate-500"><FileJson className="h-4 w-4"/><History className="h-4 w-4"/></div></div>
        <div className="p-4">{active==='frontier'&&llmReview!==null&&<div className="mb-4 border border-violet-500/30 bg-violet-500/5 p-3"><div className="mb-2 flex items-center gap-2 text-xs font-semibold text-violet-200"><BrainCircuit className="h-4 w-4"/>Gemini qualitative review</div><pre className="max-h-[360px] overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-5 text-violet-100/80">{JSON.stringify(llmReview,null,2)}</pre></div>}{results[currentKey]!==undefined?<pre className="max-h-[640px] overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-5 text-slate-300">{JSON.stringify(results[currentKey],null,2)}</pre>:<div className="flex min-h-[300px] flex-col items-center justify-center text-center"><BarChart3 className="h-8 w-8 text-slate-700"/><div className="mt-3 text-xs font-medium text-slate-400">No run result yet</div><p className="mt-1 max-w-xs text-[10px] leading-4 text-slate-600">Supply a complete dataset to inspect estimates, convergence, validation folds and caveats.</p></div>}</div>
      </section>
    </div>
    <div className="flex items-start gap-2 border border-amber-500/20 bg-amber-500/5 p-3 text-[10px] leading-5 text-amber-200/80"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>Research outputs are not forecasts or trade instructions. Never interpret missing-data placeholders or synthetic examples as empirical performance. Production use requires point-in-time licensed data, independent math validation, survivorship-bias controls, reproducible research trials, operational monitoring and human governance approval.</div>
  </div>;
}
