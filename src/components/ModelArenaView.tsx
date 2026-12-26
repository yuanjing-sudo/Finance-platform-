import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers3, Play, RefreshCw, Send, Trophy } from 'lucide-react';
import { authFetch } from '../lib/firebase';

type ArenaMode='ensemble'|'forecasts'|'realizations'|'forecast'|'forecast-all';
const templates:Record<ArenaMode,string>={
 ensemble:JSON.stringify({horizonDays:20,forecasts:[],config:{minimumObservations:30,decayHalfLifeDays:90,maximumModelWeight:0.2,probabilitySkillShare:0.65}},null,2),
 forecasts:JSON.stringify({forecasts:[]},null,2),
 realizations:JSON.stringify({realizations:[]},null,2),
 forecast:JSON.stringify({modelId:'xgboost',trainingRows:[],input:{asOf:'2026-12-27T00:00:00.000Z',instrument:'AAPL',features:{momentum_20d:1.2,momentum_60d:2.1,quality_score:0.7,volatility_20d:1.8}} ,options:{seed:42}},null,2),
 'forecast-all':JSON.stringify({trainingRows:[],input:{asOf:'2026-12-27T00:00:00.000Z',instrument:'AAPL',features:{momentum_20d:1.2,momentum_60d:2.1,quality_score:0.7,volatility_20d:1.8},peerFeatures:[]},options:{seed:42,targetHistory:[]}},null,2),
};
const endpoints:Record<ArenaMode,string>={ensemble:'/api/research/model-arena/ensemble',forecasts:'/api/research/model-arena/forecasts',realizations:'/api/research/model-arena/realizations',forecast:'/api/research/model-arena/forecast','forecast-all':'/api/research/model-arena/forecast-all'};
const descriptions:Record<ArenaMode,string>={
 ensemble:'Combine current forecasts using weights learned exclusively from matured out-of-sample outcomes for this tenant and horizon.',
 forecasts:'Append immutable, timestamped model forecasts to the tenant ledger. A repeated identical submission is idempotent; conflicting values are rejected.',
 realizations:'Attach each realized excess return to its original forecast exactly once. Outcomes cannot be edited or deleted after scoring.',
 forecast:'Run one specialist estimator on matured historical labels and a separate, unlabeled current feature row. The result is not automatically published.',
 'forecast-all':'Run all sixteen specialist estimators independently against the same point-in-time training panel and current feature row. Missing peer panels or return histories are reported as model-specific skips, not hidden or treated as predictions.',
};
function pct(value:number|null|undefined,digits=1){return value===null||value===undefined||!Number.isFinite(value)?'—':(value*100).toFixed(digits)+'%';}
function score(value:number|null|undefined){return value===null||value===undefined||!Number.isFinite(value)?'—':(value*100).toFixed(1)+'%';}

export default function ModelArenaView(){
 const [mode,setMode]=useState<ArenaMode>('ensemble');
 const [horizon,setHorizon]=useState('20');
 const [payload,setPayload]=useState(templates.ensemble);
 const [dashboard,setDashboard]=useState<any>(null);
 const [operations,setOperations]=useState<any>(null);
 const [pending,setPending]=useState<any[]>([]);
 const [result,setResult]=useState<any>(null);
 const [busy,setBusy]=useState(false);
 const [loading,setLoading]=useState(false);
 const [error,setError]=useState<string|null>(null);
 const [message,setMessage]=useState<string|null>(null);
 const weights=dashboard?.allocation?.weights??[];
 const modelSpecs=dashboard?.modelSpecs??[];
 const catalog=dashboard?.catalog??[];
 const sorted=useMemo(()=>[...weights].sort((a:any,b:any)=>b.weight-a.weight),[weights]);
 async function loadDashboard(){
  setLoading(true);setError(null);
  try{
   const [response,pendingResponse]=await Promise.all([
    authFetch(`/api/research/model-arena/dashboard?horizonDays=${encodeURIComponent(horizon)}`),
    authFetch(`/api/research/model-arena/pending-forecasts?horizonDays=${encodeURIComponent(horizon)}&targetDefinition=EXCESS_RETURN_20_CALENDAR_DAY_V1&benchmarkId=SPY&baseCurrency=USD&limit=100`),
   ]);
   const [raw,pendingRaw]=await Promise.all([response.text(),pendingResponse.text()]);
   let body:any,pendingBody:any;
   try{body=raw?JSON.parse(raw):{};}catch{body={error:raw};}
   try{pendingBody=pendingRaw?JSON.parse(pendingRaw):{};}catch{pendingBody={error:pendingRaw};}
   if(!response.ok)throw new Error(body.error||'Could not load arena dashboard.');
   if(!pendingResponse.ok)throw new Error(pendingBody.error||'Could not load pending forecasts.');
   setDashboard(body);setPending(Array.isArray(pendingBody.items)?pendingBody.items:[]);
   const opsResponse=await authFetch('/api/research/model-arena/operations').catch(()=>null);
   if(opsResponse?.ok){const opsText=await opsResponse.text();try{setOperations(opsText?JSON.parse(opsText):null);}catch{setOperations(null);}}else setOperations(null); 
  }catch(e){setError(e instanceof Error?e.message:'Could not load arena dashboard.');}
  finally{setLoading(false);}
 }
 useEffect(()=>{void loadDashboard();},[]);
 async function execute(){
  setBusy(true);setError(null);setMessage(null);
  try{
   const body=JSON.parse(payload);
   const response=await authFetch(endpoints[mode],{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
   const raw=await response.text();let data:any;try{data=raw?JSON.parse(raw):{};}catch{data={error:raw};}
   if(!response.ok)throw new Error(data.error||'Arena request failed.');
   setResult(data);
   setMessage(mode==='forecasts'?'Forecast batch stored. Weights will update only after outcomes mature.':mode==='realizations'?'Realized outcomes recorded. Refresh the arena to recompute model weights.':mode==='forecast'?'Specialist forecast computed. It has not been published to the immutable ledger.':mode==='forecast-all'?'Specialist suite completed. Results have not been published to the immutable ledger.':'Weighted ensemble calculated from available out-of-sample evidence.');
   if(mode!=='ensemble')await loadDashboard();
  }catch(e){setError(e instanceof Error?e.message:'Arena request failed.');}
  finally{setBusy(false);}
 }
 function changeMode(next:ArenaMode){setMode(next);setPayload(templates[next]);setError(null);setMessage(null);}
 const allocation=dashboard?.allocation;
 return <div className="space-y-5">
  <header className="flex flex-wrap items-start justify-between gap-3">
   <div><div className="text-[10px] uppercase tracking-[0.2em] text-violet-300">Adaptive model competition</div><h1 className="mt-1 flex items-center gap-2 text-xl font-semibold text-white"><Trophy className="h-5 w-5 text-violet-300"/>Alpha Arena</h1><p className="mt-1 max-w-3xl text-xs leading-5 text-slate-400">Sixteen-model performance arena. Forecasts compete on matured, timestamped out-of-sample outcomes; stronger validated models earn more weight, weak or unproven models receive zero weight.</p></div>
   <button onClick={()=>void loadDashboard()} disabled={loading} className="inline-flex items-center gap-2 border border-slate-700 bg-[#0D1320] px-3 py-2 text-xs text-slate-300 hover:border-violet-400/50 disabled:opacity-50">{loading?<RefreshCw className="h-3.5 w-3.5 animate-spin"/>:<RefreshCw className="h-3.5 w-3.5"/>}Refresh weights</button>
  </header>
  <section className="border border-slate-800 bg-[#0D1320] p-4">
   <div className="flex flex-wrap items-center justify-between gap-2"><div><h2 className="text-sm font-semibold text-white">Automated execution monitor</h2><p className="mt-0.5 text-[10px] text-slate-500">Daily model run · matured-outcome reconciliation · immutable weight snapshots</p></div><span className="text-[10px] text-violet-300">{operations?.runs?.[0]?.status??'AWAITING FIRST SCHEDULED RUN'}</span></div>
   <div className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4"><div><div className="text-[9px] text-slate-500">Last execution</div><div className="mt-1 text-xs text-slate-200">{operations?.runs?.[0]?.started_at?new Date(operations.runs[0].started_at).toLocaleString():'Not yet recorded'}</div></div><div><div className="text-[9px] text-slate-500">Forecasts published</div><div className="mt-1 text-xs tabular-nums text-slate-200">{operations?.runs?.[0]?.forecasts_inserted??'—'}</div></div><div><div className="text-[9px] text-slate-500">Outcomes reconciled</div><div className="mt-1 text-xs tabular-nums text-slate-200">{operations?.runs?.[0]?.realized_outcomes??'—'}</div></div><div><div className="text-[9px] text-slate-500">Latest weight snapshot</div><div className="mt-1 text-xs text-slate-200">{operations?.latestTenantWeightSnapshot?.status??'Not yet recorded'}</div></div></div>
   <div className="mt-3 border-t border-slate-800 pt-3 text-[10px] leading-5 text-slate-500">{operations?.dataBoundary??'Automation status is unavailable until migration 0009 is applied and the scheduled workflow is deployed.'} The price-only runner intentionally skips Quality + Momentum until point-in-time fundamental snapshots are connected. Schedule: weekdays after the US session close; GitHub requires APP_URL and CRON_SECRET secrets.</div>
   {operations?.runs?.[0]?.error&&<div className="mt-2 text-[10px] text-rose-300">{operations.runs[0].error}</div>}
  </section>
  <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
   <div className="border border-slate-800 bg-[#0D1320] p-3"><div className="text-[10px] text-slate-500">Registered models</div><div className="mt-1 text-2xl font-semibold text-white">16</div><div className="text-[10px] text-slate-500">Fixed competition roster</div></div>
   <div className="border border-slate-800 bg-[#0D1320] p-3"><div className="text-[10px] text-slate-500">Models with weight</div><div className="mt-1 text-2xl font-semibold text-emerald-300">{allocation?.effectiveModelCount??'—'}</div><div className="text-[10px] text-slate-500">Positive benchmark-relative skill</div></div>
   <div className="border border-slate-800 bg-[#0D1320] p-3"><div className="text-[10px] text-slate-500">Matured OOS forecasts</div><div className="mt-1 text-2xl font-semibold text-white">{allocation?.totalMaturedObservations?.toLocaleString()??'—'}</div><div className="text-[10px] text-slate-500">Scored outcomes in this horizon</div></div>
   <div className="border border-slate-800 bg-[#0D1320] p-3"><div className="text-[10px] text-slate-500">Unallocated weight</div><div className="mt-1 text-2xl font-semibold text-amber-300">{allocation?pct(allocation.unallocatedWeight):'—'}</div><div className="text-[10px] text-slate-500">Held at neutral prior, not reassigned</div></div>
  </div>
  <section className="border border-slate-800 bg-[#0D1320]">
   <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 px-4 py-3"><div><h2 className="text-sm font-semibold text-white">Live model leaderboard</h2><p className="mt-0.5 text-[10px] text-slate-500">Forecast horizon · {horizon} days · tenant-isolated scoring</p></div><div className="flex items-center gap-2"><label className="text-[10px] text-slate-500">Horizon</label><input value={horizon} onChange={e=>setHorizon(e.target.value)} onBlur={()=>void loadDashboard()} type="number" min="1" max="365" className="w-20 border border-slate-700 bg-[#080C14] px-2 py-1.5 text-xs text-white"/></div></div>
   {allocation?.status==='COLD_START'&&<div className="border-b border-amber-500/20 bg-amber-500/5 px-4 py-3 text-[11px] leading-5 text-amber-200">Cold start: no matured outcome history is available yet. Every model currently has zero weight; the arena will not manufacture an ensemble prediction.</div>}
   {allocation?.status==='NO_VALIDATED_EDGE'&&<div className="border-b border-amber-500/20 bg-amber-500/5 px-4 py-3 text-[11px] leading-5 text-amber-200">No model currently beats the benchmark after evidence and reliability checks. Weights remain zero instead of forcing a winner.</div>}
   <div className="overflow-x-auto"><table className="w-full min-w-[850px] text-left text-[11px]"><thead className="bg-[#080C14] text-[9px] uppercase tracking-wider text-slate-500"><tr><th className="px-4 py-3">Model</th><th className="px-3 py-3">Weight</th><th className="px-3 py-3">Status</th><th className="px-3 py-3">OOS N / independent cohorts / ESS</th><th className="px-3 py-3">Brier skill</th><th className="px-3 py-3">Return MAE skill</th><th className="px-3 py-3">Composite skill</th><th className="px-3 py-3">90% lower bound</th></tr></thead><tbody>{sorted.map((item:any)=> <tr key={item.modelId} className="border-t border-slate-800/80"><td className="px-4 py-3"><div className="font-semibold text-slate-200">{item.name}</div><div className="mt-0.5 text-[9px] text-slate-500">{item.family} · {item.modelId} · v{item.modelVersion??'—'}</div></td><td className="px-3 py-3"><div className="flex items-center gap-2"><div className="h-1.5 w-24 overflow-hidden bg-slate-800"><div className="h-full bg-violet-400" style={{width:`${Math.min(100,item.weight*100/0.2)}%`}}/></div><span className="tabular-nums text-white">{pct(item.weight,2)}</span></div></td><td className="px-3 py-3"><span className={item.status==='WEIGHTED'?'text-emerald-300':item.status==='UNDERPERFORMING_BASELINE'?'text-rose-300':'text-slate-500'}>{item.status.replaceAll('_',' ')}</span></td><td className="px-3 py-3 tabular-nums text-slate-300">{item.observations} / {item.independentCohorts} / {item.effectiveObservations}</td><td className="px-3 py-3 tabular-nums text-slate-300">{score(item.brierSkill)}</td><td className="px-3 py-3 tabular-nums text-slate-300">{score(item.returnMaeSkill)}</td><td className="px-3 py-3 tabular-nums text-slate-300">{score(item.compositeSkill)}</td><td className="px-3 py-3 tabular-nums text-slate-300">{score(item.skillLower90)}</td></tr>)}</tbody></table></div>
   <div className="border-t border-slate-800 px-4 py-3 text-[10px] leading-5 text-slate-500">Weighting: 65% Brier skill + 35% expected-return MAE skill, horizon-aware decay ({allocation?.methodology?.decayHalfLifeDays??600}-day half-life by default), Bayesian reliability shrinkage and a hard 20% per-model cap. Daily forecasts are collapsed into cross-sectional date cohorts; only cohorts separated by at least the full forecast horizon count toward evidence. A model needs {allocation?.methodology?.minimumIndependentCohorts??30} non-overlapping cohorts and a positive one-sided 90% cohort lower bound. Residual time dependence, common market shocks and universe-selection bias still require independent testing.</div>
  </section>
  <section className="border border-slate-800 bg-[#0D1320]">
   <div className="border-b border-slate-800 px-4 py-3"><h2 className="text-sm font-semibold text-white">Specialist architecture registry</h2><p className="mt-0.5 text-[10px] text-slate-500">Sixteen different forecasting procedures, with explicit versions, feature expectations and minimum sample sizes.</p></div>
   <div className="grid gap-px bg-slate-800 md:grid-cols-2 xl:grid-cols-4">{modelSpecs.map((spec:any)=>{const model=catalog.find((item:any)=>item.id===spec.id);return <article key={spec.id} className="bg-[#0D1320] p-3"><div className="flex items-start justify-between gap-2"><div className="text-xs font-semibold text-slate-100">{model?.name??spec.id}</div><span className="shrink-0 text-[9px] text-violet-300">v{spec.version}</span></div><div className="mt-1 text-[10px] font-medium leading-4 text-violet-200">{spec.algorithm}</div><p className="mt-1 text-[10px] leading-4 text-slate-400">{spec.description}</p><div className="mt-2 text-[9px] text-slate-500">Minimum sample: {spec.minimumRows} · History: {spec.requiredHistory??'—'}</div><div className="mt-1 text-[9px] leading-4 text-slate-500">Preferred: {(spec.preferredFeatures??[]).join(' · ')}</div></article>})}</div>
  </section>
  <section className="border border-slate-800 bg-[#0D1320]">
   <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3"><div><h2 className="text-sm font-semibold text-white">Unscored forecast ledger</h2><p className="mt-0.5 text-[10px] text-slate-500">Pending forecasts · {pending.length} shown · latest 100</p></div><span className="text-[10px] text-slate-500">Horizon {horizon}d</span></div>
   <div className="overflow-x-auto"><table className="w-full min-w-[980px] text-left text-[10px]"><thead className="bg-[#080C14] uppercase tracking-wider text-slate-500"><tr><th className="px-4 py-2">Forecast ID</th><th className="px-3 py-2">Model</th><th className="px-3 py-2">Instrument</th><th className="px-3 py-2">Forecast date</th><th className="px-3 py-2">Expected excess</th><th className="px-3 py-2">P(positive)</th><th className="px-3 py-2">Model uncertainty / diagnostics</th></tr></thead><tbody>{pending.slice(0,100).map((row:any)=><tr key={row.forecastId} className="border-t border-slate-800/80"><td className="px-4 py-2 font-mono text-slate-400">{row.forecastId}</td><td className="px-3 py-2 text-slate-300">{row.modelId}</td><td className="px-3 py-2 font-semibold text-white">{row.instrument}</td><td className="px-3 py-2 text-slate-400">{new Date(row.forecastAt).toLocaleDateString()}</td><td className="px-3 py-2 tabular-nums text-slate-300">{Number(row.expectedExcessReturnPct).toFixed(2)}%</td><td className="px-3 py-2 tabular-nums text-slate-300">{pct(Number(row.probabilityPositive))}</td><td className="max-w-[360px] px-3 py-2 text-slate-400"><div>{row.predictiveStdPct==null?'No adapter diagnostics':`±${Number(row.predictiveStdPct).toFixed(2)}% · ${row.featureCount} features`}</div><div className="mt-0.5 text-[9px] text-slate-500">{row.algorithm??'Manual ledger entry'}</div><div className="mt-0.5 text-[9px] text-slate-500">{Array.isArray(row.selectedFeatures)?row.selectedFeatures.slice(0,6).join(' · '):''}</div>{Array.isArray(row.modelWarnings)&&row.modelWarnings.length>0&&<div className="mt-0.5 text-[9px] text-amber-300">{row.modelWarnings.join(' · ')}</div>}</td></tr>)}</tbody></table>{pending.length===0&&<div className="p-6 text-center text-xs text-slate-500">No pending forecasts for this horizon.</div>}</div>
  </section>
  <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
   <section className="border border-slate-800 bg-[#0D1320]">
    <div className="border-b border-slate-800 px-4 py-3"><h2 className="text-sm font-semibold text-white">Arena operations</h2><p className="mt-0.5 text-[10px] text-slate-500">Append forecasts, score matured outcomes, then run the weighted ensemble.</p></div>
    <div className="p-4">
     <div className="mb-3 flex flex-wrap gap-1.5">{(['ensemble','forecast','forecast-all','forecasts','realizations'] as ArenaMode[]).map(item=><button key={item} onClick={()=>changeMode(item)} className={`border px-2.5 py-1.5 text-[10px] ${mode===item?'border-violet-400/50 bg-violet-500/10 text-violet-200':'border-slate-700 text-slate-400 hover:border-slate-500'}`}>{item==='ensemble'?'Run ensemble':item==='forecast'?'One model':item==='forecast-all'?'All 16 models':item==='forecasts'?'Submit forecasts':'Record outcomes'}</button>)}</div>
     <p className="mb-3 text-[11px] leading-5 text-slate-400">{descriptions[mode]}</p>
     <div className="mb-2 text-[9px] uppercase tracking-wider text-slate-500">{endpoints[mode]} · JSON</div>
     <textarea value={payload} onChange={e=>setPayload(e.target.value)} spellCheck={false} className="min-h-[280px] w-full resize-y border border-slate-800 bg-[#080C14] p-3 font-mono text-[10px] leading-5 text-slate-300 outline-none focus:border-violet-400/60"/>
     <div className="mt-3 flex flex-wrap gap-2"><button onClick={()=>void execute()} disabled={busy} className="inline-flex items-center gap-2 bg-violet-600 px-3 py-2 text-xs font-semibold text-white hover:bg-violet-500 disabled:opacity-50">{busy?<RefreshCw className="h-3.5 w-3.5 animate-spin"/>:mode==='ensemble'?<Play className="h-3.5 w-3.5"/>:<Send className="h-3.5 w-3.5"/>}{busy?'Processing…':mode==='ensemble'?'Calculate ensemble':mode==='forecast'?'Run specialist':mode==='forecast-all'?'Run all 16 models':mode==='forecasts'?'Store forecasts':'Score outcomes'}</button><button onClick={()=>setPayload(templates[mode])} className="border border-slate-700 px-3 py-2 text-xs text-slate-300">Reset JSON</button></div>
     {error&&<div className="mt-3 flex items-start gap-2 border border-rose-500/30 bg-rose-500/5 p-3 text-[11px] text-rose-300"><AlertTriangle className="h-4 w-4 shrink-0"/>{error}</div>}
     {message&&<div className="mt-3 flex items-start gap-2 border border-emerald-500/20 bg-emerald-500/5 p-3 text-[11px] text-emerald-300"><CheckCircle2 className="h-4 w-4 shrink-0"/>{message}</div>}
    </div>
   </section>
   <section className="border border-slate-800 bg-[#0D1320]">
    <div className="border-b border-slate-800 px-4 py-3"><h2 className="text-sm font-semibold text-white">Latest arena result</h2><p className="mt-0.5 text-[10px] text-slate-500">Deterministic server-side calculation</p></div>
    <div className="max-h-[500px] overflow-auto p-4">{result?<pre className="whitespace-pre-wrap break-words font-mono text-[10px] leading-5 text-slate-300">{JSON.stringify(result,null,2)}</pre>:<div className="flex min-h-[280px] flex-col items-center justify-center text-center"><Layers3 className="h-8 w-8 text-slate-700"/><div className="mt-3 text-xs font-medium text-slate-400">No arena run yet</div><p className="mt-1 max-w-xs text-[10px] leading-5 text-slate-600">Submit point-in-time forecasts and realized outcomes before expecting adaptive weights. Empty model slots intentionally stay unweighted.</p></div>}</div>
   </section>
  </div>
  <div className="flex items-start gap-2 border border-amber-500/20 bg-amber-500/5 p-3 text-[10px] leading-5 text-amber-200/80"><AlertTriangle className="mt-0.5 h-4 w-4 shrink-0"/>Important: the scheduled runner executes price-supported specialists on a 20-security liquidity-selected universe, publishes immutable forecasts, reconciles matured 20-calendar-day excess returns and snapshots tenant-specific adaptive weights. Quality + Momentum is skipped because point-in-time accounting fundamentals are not connected. The historical training cohort uses the current universe and retains survivorship bias; Yahoo daily bars are not a licensed institutional point-in-time feed. Automation starts only after this branch is deployed, migration 0009 is applied, and APP_URL / CRON_SECRET are configured. No model receives positive weight until its live outcomes mature and pass the existing evidence gates.</div>
 </div>;
}
