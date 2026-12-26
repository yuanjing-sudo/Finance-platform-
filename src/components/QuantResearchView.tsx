import { useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowRightLeft, BarChart3, Boxes, CheckCircle2, ClipboardList, Database, Gauge, Play, RefreshCw, ShieldCheck } from 'lucide-react';
import { authFetch } from '../lib/firebase';

type ModuleId = 'returns' | 'robustness' | 'portfolio' | 'risk' | 'registry' | 'multiasset';
type ModuleSpec = { id: ModuleId; title: string; subtitle: string; endpoint: string; method?: 'GET' | 'POST'; description: string; placeholder: string; };
const modules: ModuleSpec[] = [
  { id:'returns', title:'Independent return sources', subtitle:'Factor attribution & redundancy', endpoint:'/api/research/factor-structure', description:'Evaluate factor overlap using VIF and chronological holdout incremental R². Pairwise correlation alone is not evidence of economic independence.', placeholder: JSON.stringify({ factors:['market','quality','momentum'], trainFraction:0.7, ridge:0.001, observations:[{time:'2025-01-02T00:00:00.000Z',target:0.01,factors:{market:0.004,quality:0.002,momentum:0.006}}] },null,2) },
  { id:'robustness', title:'Robustness testing', subtitle:'Costs, regimes & block bootstrap', endpoint:'/api/research/robustness-block-bootstrap', description:'Seeded moving-block bootstrap with explicit implementation costs. The input must be a chronological strategy return series, not prices.', placeholder: JSON.stringify({ observations:[{time:'2025-01-02T00:00:00.000Z',return:0.004}], costBps:3, slippageBps:2, blockLength:5, replicates:1000, seed:42, annualization:252 },null,2) },
  { id:'portfolio', title:'Portfolio optimisation', subtitle:'Risk parity & constrained weights', endpoint:'/api/research/portfolio-risk-parity', description:'Covariance-shrunk equal-risk-contribution portfolio construction with long-only bounds. Supply aligned return observations for every asset.', placeholder: JSON.stringify({ assets:[{symbol:'ASSET_A',assetClass:'equity',weightCap:0.6,returns:[]},{symbol:'ASSET_B',assetClass:'fixed_income',weightCap:0.6,returns:[]}], periodsPerYear:252, maxWeight:0.6, shrinkage:0.15, iterations:3000 },null,2) },
  { id:'risk', title:'Advanced risk modelling', subtitle:'Tail risk, contributions & stress', endpoint:'/api/research/portfolio-stress', description:'Portfolio-level stress and component risk diagnostics. Use a common chronological return history and explicit scenario shocks.', placeholder: JSON.stringify({ assets:[{symbol:'ASSET_A',weight:0.6,returns:[]},{symbol:'ASSET_B',weight:0.4,returns:[]}], periodsPerYear:252, covarianceShrinkage:0.1, confidence:0.975, stressScenarios:[{name:'risk-off',assetShocks:{ASSET_A:-0.2,ASSET_B:-0.08}}] },null,2) },
  { id:'registry', title:'Model registry & monitoring', subtitle:'Version lineage, validation & drift', endpoint:'/api/research/model-registry', method:'GET', description:'Tenant-scoped model inventory. Registration and monitoring are separate append-only operations; this screen never promotes a model automatically.', placeholder: JSON.stringify({ modelId:'factor-alpha',version:'1.0.0',featureSchema:'features-v1',targetDefinition:'next-20d-excess-return',trainingStart:'2023-01-01T00:00:00.000Z',trainingEnd:'2025-01-01T00:00:00.000Z',createdAt:'2025-01-02T00:00:00.000Z',dataFingerprint:'sha256:replace-with-real-data-hash',codeRevision:'abcdef1234567',metrics:{auc:0.56,brier:0.22,calibrationError:0.04},validationFolds:5 },null,2) },
  { id:'multiasset', title:'Multi-asset infrastructure', subtitle:'Cross-asset alignment & dependence', endpoint:'/api/research/multi-asset-dependence', description:'Cross-asset covariance and correlation using exact common timestamps. Returns must already include distributions, corporate actions and FX conversion to one base currency.', placeholder: JSON.stringify({ periodsPerYear:252, assets:[{symbol:'EQUITY',assetClass:'equity',baseCurrency:'USD',returns:[]},{symbol:'BOND',assetClass:'fixed_income',baseCurrency:'USD',returns:[]},{symbol:'GOLD',assetClass:'commodity',baseCurrency:'USD',returns:[]}] },null,2) },
];
const iconMap = { returns: Activity, robustness: ShieldCheck, portfolio: BarChart3, risk: Gauge, registry: ClipboardList, multiasset: Boxes };
export default function QuantResearchView() {
  const [active,setActive] = useState<ModuleId>('returns');
  const [payloads,setPayloads] = useState<Record<ModuleId,string>>(()=>Object.fromEntries(modules.map(m=>[m.id,m.placeholder])) as Record<ModuleId,string>);
  const [results,setResults] = useState<Record<string,unknown>>({});
  const [busy,setBusy] = useState(false);
  const [error,setError] = useState<string|null>(null);
  const [status,setStatus] = useState<string|null>(null);
  const spec = useMemo(()=>modules.find(m=>m.id===active)!,[active]);
  async function execute() {
    setBusy(true);setError(null);setStatus(null);
    try {
      const options:RequestInit = spec.method==='GET' ? {method:'GET'} : {method:'POST',headers:{'Content-Type':'application/json'},body:payloads[active]};
      if(spec.method!=='GET') JSON.parse(payloads[active]);
      const response=await authFetch(spec.endpoint,options);
      const body=await response.json();
      if(!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
      setResults(prev=>({...prev,[active]:body}));
      setStatus('Completed · server response received');
    } catch(e) { setError(e instanceof Error?e.message:'Request failed'); }
    finally { setBusy(false); }
  }
  return <div className="space-y-5">
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div><div className="text-[10px] uppercase tracking-[0.2em] text-sky-400">Quantitative research infrastructure</div><h1 className="mt-1 text-xl font-semibold text-white">Institutional Research Workbench</h1><p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">Six connected research capabilities, backed by versioned engines and authenticated research APIs. Supply real point-in-time observations to run the calculations.</p></div>
      <div className="flex items-center gap-2 border border-slate-800 bg-[#0D1320] px-3 py-2 text-[10px] text-slate-400"><Database className="h-3.5 w-3.5 text-sky-400"/> Research APIs · authenticated</div>
    </div>
    <div className="grid grid-cols-2 gap-2 md:grid-cols-3 xl:grid-cols-6">
      {modules.map(m=>{const Icon=iconMap[m.id];return <button key={m.id} onClick={()=>{setActive(m.id);setError(null);setStatus(null);}} className={`min-h-[105px] border p-3 text-left transition-colors ${active===m.id?'border-sky-500/60 bg-sky-500/10':'border-slate-800 bg-[#0D1320] hover:border-slate-600'}`}><Icon className={`h-4 w-4 ${active===m.id?'text-sky-300':'text-slate-500'}`}/><div className="mt-3 text-[11px] font-semibold text-slate-100">{m.title}</div><div className="mt-1 text-[10px] leading-4 text-slate-500">{m.subtitle}</div></button>})}
    </div>
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.1fr)_minmax(0,0.9fr)]">
      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3"><div><div className="text-sm font-semibold text-white">{spec.title}</div><div className="mt-0.5 text-[10px] text-slate-500">{spec.endpoint}</div></div><span className="border border-slate-700 px-2 py-1 text-[9px] uppercase tracking-wider text-slate-400">{spec.method??'POST'}</span></div>
        <div className="p-4"><p className="mb-3 text-xs leading-5 text-slate-400">{spec.description}</p>{spec.method!=='GET'&&<><label className="mb-2 block text-[10px] font-semibold uppercase tracking-wider text-slate-500">Request payload · JSON</label><textarea value={payloads[active]} onChange={e=>setPayloads(p=>({...p,[active]:e.target.value}))} spellCheck={false} className="min-h-[340px] w-full resize-y border border-slate-800 bg-[#080C14] p-3 font-mono text-[10px] leading-5 text-slate-300 outline-none focus:border-sky-500/60"/></>}
          <div className="mt-3 flex flex-wrap items-center gap-2"><button onClick={()=>void execute()} disabled={busy} className="inline-flex items-center gap-2 bg-sky-600 px-3 py-2 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50">{busy?<RefreshCw className="h-3.5 w-3.5 animate-spin"/>:<Play className="h-3.5 w-3.5"/>}{busy?'Running…':spec.method==='GET'?'Load registry':'Run analysis'}</button><button onClick={()=>setPayloads(p=>({...p,[active]:spec.placeholder}))} className="border border-slate-700 px-3 py-2 text-xs text-slate-300 hover:border-slate-500">Reset template</button></div>
          {error&&<div className="mt-3 flex items-start gap-2 border border-rose-500/30 bg-rose-500/5 p-3 text-xs text-rose-300"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/><span>{error}</span></div>}
          {status&&<div className="mt-3 flex items-center gap-2 text-xs text-emerald-300"><CheckCircle2 className="h-4 w-4"/>{status}</div>}
        </div>
      </section>
      <section className="border border-slate-800 bg-[#0D1320]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3"><div><div className="text-sm font-semibold text-white">Calculation output</div><div className="mt-0.5 text-[10px] text-slate-500">Raw structured server result</div></div><ArrowRightLeft className="h-4 w-4 text-slate-500"/></div>
        <div className="p-4">{results[active]!==undefined?<pre className="max-h-[560px] overflow-auto whitespace-pre-wrap break-words font-mono text-[10px] leading-5 text-slate-300">{JSON.stringify(results[active],null,2)}</pre>:<div className="flex min-h-[300px] flex-col items-center justify-center text-center"><BarChart3 className="h-8 w-8 text-slate-700"/><div className="mt-3 text-xs font-medium text-slate-400">No run result yet</div><p className="mt-1 max-w-xs text-[10px] leading-4 text-slate-600">Submit a complete, real dataset to inspect calculations, diagnostics and caveats.</p></div>}</div>
      </section>
    </div>
    <div className="flex items-start gap-2 border border-amber-500/20 bg-amber-500/5 p-3 text-[10px] leading-5 text-amber-200/80"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>Research outputs are estimates, not forecasts or trade instructions. Empty templates are illustrative schemas only. Never interpret missing-data placeholders or synthetic examples as empirical performance. Production use requires licensed point-in-time data, independent validation, operational monitoring and human approval.</div>
  </div>;
}
