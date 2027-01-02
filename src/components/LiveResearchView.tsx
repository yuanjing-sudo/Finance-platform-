import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, AlertTriangle, ArrowUpRight, Clock3, RefreshCw, Search, ShieldAlert } from 'lucide-react';
import { authFetch } from '../lib/firebase';

type SetupState='BASE_FORMATION'|'VOLATILITY_CONTRACTION'|'EARLY_ACCUMULATION'|'BREAKOUT_ATTEMPT'|'CONFIRMED_EXPANSION'|'EXTENDED';
interface ModelMetric {
  calibratedProbabilityPct:number|null;expectedExcessReturnPct:number|null;arenaWeightPct:number|null;validationPassed:boolean;rocAuc:number|null;rocAucLower95:number|null;
  brierScore:number|null;baselineBrierScore:number|null;brierUpper95:number|null;calibrationError:number|null;validationReason:string;foldRocAucMean:number|null;foldRocAucStdDev:number|null;foldBrierMean:number|null;foldBrierStdDev:number|null;
}
interface ModelSignal {
  status:'VALIDATED_CONSENSUS'|'LIMITED_VALIDATION'|'NO_MODEL_PASSES_VALIDATION'|'INSUFFICIENT_HISTORY'|'RUNTIME_UNAVAILABLE'|'MODEL_FITTING';
  targetDefinitionVersion:string;probabilityOutperformSPY20dPct:number|null;expectedExcessReturn20dPct:number|null;independentReturnForecast20dPct:number|null;researchRankScore:number|null;
  modelAgreement:'AGREE_OUTPERFORM'|'AGREE_UNDERPERFORM'|'MIXED'|'UNAVAILABLE';probabilityDispersionPp:number|null;validatedModels:number;
  models:Record<string,ModelMetric>;validationRunId?:string;
}
interface LiveSetup {
  symbol:string;company:string;sector:string;price:number;change1dPct:number;score:number;confidence:number;
  status:'HIGH_PRIORITY_RESEARCH'|'WATCH_FOR_CONFIRMATION'|'NOT_QUALIFIED';state:SetupState;scoreDelta:number|null;
  asOf:string;fetchedAt:string;source:string;
  metrics:{momentum20Pct:number;momentum60Pct:number;relativeStrength20Pct:number;relativeStrength60Pct:number;sectorRelativeStrength20Pct:number|null;relativeVolume:number;averageDollarVolume20d:number;atrPct:number;volatilityCompression:number;distanceSma20Pct:number;distanceSma50Pct:number;breakoutProximityPct:number;drawdownFromHigh20Pct:number};
  setup:{type:'BREAKOUT'|'PULLBACK'|'BASE';triggerPrice:number;entryZoneLow:number;entryZoneHigh:number;invalidationReference:number;illustrativeTarget2R:number;illustrativeTarget3R:number;conditions:string[]};
  fundamentals?:{status:'VERIFIED_SEC'|'NOT_AVAILABLE';fiscalPeriod?:string;reportDate?:string;filingDate?:string;availableAt?:string;revenueGrowthYoYPct:number|null;epsGrowthYoYPct:number|null;grossMarginPct:number|null;operatingMarginPct:number|null;freeCashFlowMarginPct:number|null;source:'SEC CompanyFacts'|'Unavailable';sourceRecordId?:string;reason?:string};
  evidence:string[];risks:string[];modelSignal?:ModelSignal;dataQuality:{status:'LIVE'|'STALE';identity:'SEC_CIK'|'PROVISIONAL_TICKER';bars:number;asOf:string;fetchedAt:string;fundamentals:'NOT_INCLUDED';catalysts:'NOT_INCLUDED'};
}
interface ReturnRegressionSummary {
  available?: boolean;
  ensemble?: {
    observations?: number; distinctDates?: number; mae?: number; rmse?: number;
    maeSkillVsZero?: number; directionalAccuracy?: number;
    bootstrap?: { available?: boolean; blockLengthSessions?: number; maeSkillVsZero95?: [number, number] };
  };
}
interface ScanResponse {
  generatedAt:string;marketAsOf:string;source:string;marketRegime:'BULL'|'BEAR'|'SIDEWAYS'|'UNAVAILABLE';
  coverage:{universe:number;live:number;fresh:number;qualified:number;provisionalIdentity:number;fundamentalsVerified:number};
  archive:{available:boolean;priceRowsUpserted:number;signalRowsUpserted:number;reason?:string};
  modelResearch:{status:ModelSignal['status'];featureSchemaVersion:string;targetDefinitionVersion:string;evaluatedAt:string;trainingObservations:number;distinctTrainingDates:number;positiveClassPct:number|null;validatedModels:number;validationRunId?:string;validationCutoff?:string;validationMatchesCurrentTraining?:boolean;returnRegression?:Record<string,unknown>|null;featureDrift?:{status:'LOW'|'MODERATE'|'MATERIAL'|'UNAVAILABLE';folds:number;materialShiftFeatureCount:number;moderateShiftFeatureCount:number;features:Record<string,{meanPsi:number;maximumPsi:number;materialShiftFolds:number;meanMissingRateDelta:number;status:'LOW'|'MODERATE'|'MATERIAL'}>};warning?:string};
  setups:LiveSetup[];warnings:string[];
}
const money=(n:number)=>'$'+n.toLocaleString('en-US',{maximumFractionDigits:2});
const pct=(n:number)=>(n>=0?'+':'')+n.toFixed(1)+'%';
const stateLabel=(s:SetupState)=>s.replaceAll('_',' ').toLowerCase().replace(/\b\w/g,x=>x.toUpperCase());
const statusLabel=(s:LiveSetup['status'])=>s==='HIGH_PRIORITY_RESEARCH'?'Priority research':s==='WATCH_FOR_CONFIRMATION'?'Watch for confirmation':'Not qualified';
const modelStatusLabel=(s:ModelSignal['status'])=>s==='VALIDATED_CONSENSUS'?'Validated multi-model consensus':s==='LIMITED_VALIDATION'?'Single model passed':s==='NO_MODEL_PASSES_VALIDATION'?'No model passed validation':s==='INSUFFICIENT_HISTORY'?'History/access not ready':s==='MODEL_FITTING'?'Model evaluation running':'Model runtime unavailable';
const statusClass=(s:LiveSetup['status'])=>s==='HIGH_PRIORITY_RESEARCH'?'border-emerald-500/40 bg-emerald-500/10 text-emerald-300':s==='WATCH_FOR_CONFIRMATION'?'border-amber-500/40 bg-amber-500/10 text-amber-300':'border-slate-700 bg-slate-800/50 text-slate-400';

export default function LiveResearchView({onSelectTicker}:{onSelectTicker:(ticker:string)=>void}){
  const [data,setData]=useState<ScanResponse|null>(null);
  const [selected,setSelected]=useState<string>('');
  const [query,setQuery]=useState('');
  const [filter,setFilter]=useState<'ALL'|'HIGH_PRIORITY_RESEARCH'|'WATCH_FOR_CONFIRMATION'>('ALL');
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState<string|null>(null);
  const load=useCallback(async(force=false)=>{
    setBusy(true);setError(null);
    try{
      const res=await authFetch('/api/research/live-setups'+(force?'?refresh=1':''));
      const json=await res.json();
      if(!res.ok)throw new Error(json.error??'Unable to load live research scan.');
      setData(json);
      setSelected((old:string)=>json.setups.some((x:LiveSetup)=>x.symbol===old)?old:(json.setups[0]?.symbol??''));
    }catch(e){setError(e instanceof Error?e.message:'Live research scan failed.');}
    finally{setBusy(false);}
  },[]);
  useEffect(()=>{void load(false);const id=window.setInterval(()=>void load(false),300_000);return()=>window.clearInterval(id);},[load]);
  const visible=useMemo(()=>data?.setups.filter(s=>(filter==='ALL'||s.status===filter)&&((s.symbol+' '+s.company+' '+s.sector).toLowerCase().includes(query.toLowerCase())))??[],[data,filter,query]);
  const active=data?.setups.find(s=>s.symbol===selected)??visible[0]??null;
  const returnRegression=data?.modelResearch.returnRegression as ReturnRegressionSummary|undefined;
  const regressionMetrics: ReturnRegressionSummary['ensemble'] = returnRegression?.available ? returnRegression.ensemble : undefined;
  return <div className="space-y-5">
    <div className="flex flex-col gap-3 border-b border-slate-800/80 pb-4 sm:flex-row sm:items-end sm:justify-between">
      <div><div className="flex items-center gap-2"><Activity className="h-5 w-5 text-sky-400"/><h1 className="text-xl font-semibold text-white">Live Research Setups</h1></div>
        <p className="mt-1 max-w-3xl text-xs text-slate-400">A changing, live-market technical research screen. It ranks fresh price structures, relative strength, completed-session volume participation, volatility contraction and liquidity—without using simulated fundamentals. Scheduled feed refresh is every 15 minutes; this page checks for updates every five minutes.</p>
      </div>
      <button onClick={()=>void load(true)} disabled={busy} className="inline-flex items-center justify-center gap-2 border border-sky-500/40 bg-sky-500/10 px-3 py-2 text-xs font-medium text-sky-200 hover:bg-sky-500/20 disabled:opacity-50"><RefreshCw className={'h-3.5 w-3.5 '+(busy?'animate-spin':'')}/>{busy?'Refreshing feeds…':'Refresh live universe'}</button>
    </div>
    {error&&<div className="border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">{error}</div>}
    {!data&&!error&&<div className="border border-slate-800 bg-[#0F1522] p-8 text-center text-xs text-slate-400">Loading live market data and evaluating current setups…</div>}
    {data&&<>
      <div className="grid grid-cols-2 gap-2 lg:grid-cols-7">
        {[
          ['Market regime',data.marketRegime],
          ['Live coverage',data.coverage.live+'/'+data.coverage.universe],
          ['Fresh histories',String(data.coverage.fresh)],
          ['Qualified research',String(data.coverage.qualified)],
          ['SEC fundamentals',String(data.coverage.fundamentalsVerified)],
          ['Archive',data.archive.available?'Persisting':'Not connected'],
          ['Model validation',data.modelResearch.validatedModels+'/16 passed'],
        ].map(([label,value])=><div key={label} className="border border-slate-800 bg-[#0F1522] p-3"><div className="text-[10px] uppercase tracking-wide text-slate-500">{label}</div><div className="mt-1 text-lg font-semibold text-slate-100">{value}</div></div>)}
      </div>
      {regressionMetrics&&<div className="border border-slate-800 bg-[#0F1522] p-3">
        <div className="text-[10px] uppercase tracking-wide text-slate-500">Independent return-regression validation · untouched outer OOS</div>
        <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-5">
          <div><div className="text-[9px] text-slate-500">MAE</div><div className="text-sm font-semibold text-slate-100">{regressionMetrics.mae?.toFixed(4)??'—'}</div></div>
          <div><div className="text-[9px] text-slate-500">RMSE</div><div className="text-sm font-semibold text-slate-100">{regressionMetrics.rmse?.toFixed(4)??'—'}</div></div>
          <div><div className="text-[9px] text-slate-500">MAE skill vs zero</div><div className="text-sm font-semibold text-slate-100">{regressionMetrics.maeSkillVsZero===undefined?'—':pct(regressionMetrics.maeSkillVsZero*100)}</div></div>
          <div><div className="text-[9px] text-slate-500">Directional accuracy</div><div className="text-sm font-semibold text-slate-100">{regressionMetrics.directionalAccuracy===undefined?'—':(regressionMetrics.directionalAccuracy*100).toFixed(1)+'%'}</div></div>
          <div><div className="text-[9px] text-slate-500">OOS dates / rows</div><div className="text-sm font-semibold text-slate-100">{regressionMetrics.distinctDates??0} / {regressionMetrics.observations??0}</div></div>
        </div>
        <div className="mt-2 text-[9px] text-slate-500">Research diagnostic only. Date-block bootstrap uses {regressionMetrics.bootstrap?.blockLengthSessions??'—'}-session blocks; this is not a guaranteed return forecast.</div>
      </div>}
      {data.modelResearch.featureDrift&&data.modelResearch.featureDrift.status!=='UNAVAILABLE'&&<div className="border border-slate-800 bg-[#0F1522] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div><div className="text-[10px] font-semibold uppercase tracking-wide text-slate-300">Point-in-time feature drift</div>
            <p className="mt-1 text-[9px] text-slate-500">Reference-binned PSI measured on independent walk-forward test windows; bins are fitted only on earlier training data.</p></div>
          <span className={'border px-2 py-1 text-[9px] '+(data.modelResearch.featureDrift.status==='MATERIAL'?'border-rose-500/40 bg-rose-500/10 text-rose-300':data.modelResearch.featureDrift.status==='MODERATE'?'border-amber-500/40 bg-amber-500/10 text-amber-300':'border-emerald-500/40 bg-emerald-500/10 text-emerald-300')}>{data.modelResearch.featureDrift.status} · {data.modelResearch.featureDrift.folds} folds</span>
        </div>
        <div className="mt-2 flex flex-wrap gap-3 text-[9px] text-slate-400">
          <span>{data.modelResearch.featureDrift.materialShiftFeatureCount} material shifts</span>
          <span>{data.modelResearch.featureDrift.moderateShiftFeatureCount} moderate shifts</span>
        </div>
        <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {Object.entries(data.modelResearch.featureDrift.features).sort((a,b)=>b[1].maximumPsi-a[1].maximumPsi).slice(0,6).map(([name,drift])=><div key={name} className="bg-[#090D16] p-2">
            <div className="flex items-center justify-between gap-2"><span className="truncate text-[10px] text-slate-200">{name}</span><span className="font-mono text-[10px] text-slate-300">PSI {drift.maximumPsi.toFixed(3)}</span></div>
            <div className="mt-1 text-[9px] text-slate-500">Mean {drift.meanPsi.toFixed(3)} · material in {drift.materialShiftFolds} folds · missing Δ {(drift.meanMissingRateDelta*100).toFixed(1)}pp</div>
          </div>)}
        </div>
      </div>}
      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
        <span className="inline-flex items-center gap-1.5"><Clock3 className="h-3 w-3"/>Scan {new Date(data.generatedAt).toLocaleString()} · bars through {data.marketAsOf}</span>
        <span>{data.source}</span>
      </div>
      <div className="grid gap-4 xl:grid-cols-12">
        <section className="space-y-3 xl:col-span-7">
          <div className="flex flex-col gap-2 sm:flex-row">
            <div className="relative flex-1"><Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-500"/><input value={query} onChange={e=>setQuery(e.target.value)} placeholder="Search ticker, company or sector" className="w-full border border-slate-800 bg-[#0F1522] py-2 pl-9 pr-3 text-xs text-white outline-none focus:border-sky-500/50"/></div>
            <select value={filter} onChange={e=>setFilter(e.target.value as typeof filter)} className="border border-slate-800 bg-[#0F1522] px-3 py-2 text-xs text-slate-300"><option value="ALL">All candidates</option><option value="HIGH_PRIORITY_RESEARCH">Priority research</option><option value="WATCH_FOR_CONFIRMATION">Watch for confirmation</option></select>
          </div>
          <div className="overflow-hidden border border-slate-800 bg-[#0F1522]">
            <div className="grid grid-cols-[1.2fr_.65fr_.7fr_.7fr] gap-2 border-b border-slate-800 px-3 py-2 text-[9px] uppercase tracking-wide text-slate-500"><span>Security / setup</span><span>Tech score</span><span>Price</span><span>Relative strength</span></div>
            {visible.length===0&&<div className="p-6 text-center text-xs text-slate-500">No candidates match the current filter. The scanner deliberately omits stale and reference-only histories.</div>}
            {visible.map(s=><button key={s.symbol} onClick={()=>setSelected(s.symbol)} className={'grid w-full grid-cols-[1.2fr_.65fr_.7fr_.7fr] items-center gap-2 border-b border-slate-800/70 px-3 py-3 text-left hover:bg-slate-800/40 '+(active?.symbol===s.symbol?'bg-sky-500/5':'')}>
              <span className="min-w-0"><span className="block truncate text-xs font-semibold text-white">{s.symbol}</span><span className="block truncate text-[10px] text-slate-500">{s.company}</span><span className="mt-1 block truncate text-[9px] text-slate-400">{stateLabel(s.state)}</span></span>
              <span><span className="block font-mono text-sm font-semibold text-slate-100">{s.score}</span><span className={'text-[9px] '+(s.scoreDelta===null?'text-slate-500':s.scoreDelta>=0?'text-emerald-400':'text-rose-400')}>{s.scoreDelta===null?'new':(s.scoreDelta>=0?'+':'')+s.scoreDelta+' pts'}</span></span>
              <span><span className="block font-mono text-xs text-slate-200">{money(s.price)}</span><span className={'text-[10px] '+(s.change1dPct>=0?'text-emerald-400':'text-rose-400')}>{pct(s.change1dPct)}</span></span>
              <span className="font-mono text-xs text-slate-300">{pct(s.metrics.relativeStrength20Pct)}</span>
            </button>)}
          </div>
        </section>
        <section className="space-y-3 xl:col-span-5">
          {active?<div className="space-y-4 border border-slate-800 bg-[#0F1522] p-4">
            <div className="flex items-start justify-between gap-3"><div><div className="text-lg font-semibold text-white">{active.symbol}</div><div className="text-[11px] text-slate-400">{active.company} · {active.sector}</div></div><span className={'border px-2 py-1 text-[9px] '+statusClass(active.status)}>{statusLabel(active.status)}</span></div>
            <div className="flex items-end gap-3"><div><div className="text-[9px] uppercase tracking-wide text-slate-500">Technical score</div><div className="text-3xl font-semibold text-white">{active.score}<span className="ml-1 text-xs font-normal text-slate-500">/100</span></div></div><div className="pb-1 text-[10px] text-slate-500">Data confidence {active.confidence}/100 · {stateLabel(active.state)}</div></div>
            <div className="h-1.5 overflow-hidden bg-slate-800"><div className="h-full bg-sky-500" style={{width:active.score+'%'}}/></div>
            <div className="grid grid-cols-2 gap-2 text-[11px]">
              <div className="bg-[#090D16] p-2"><div className="text-slate-500">Setup type</div><div className="mt-1 text-slate-200">{active.setup.type}</div></div>
              <div className="bg-[#090D16] p-2"><div className="text-slate-500">Last completed-session rel. volume</div><div className="mt-1 text-slate-200">{active.metrics.relativeVolume.toFixed(2)}x</div></div>
              <div className="bg-[#090D16] p-2"><div className="text-slate-500">Trigger reference</div><div className="mt-1 font-mono text-slate-200">{money(active.setup.triggerPrice)}</div></div>
              <div className="bg-[#090D16] p-2"><div className="text-slate-500">Invalidation reference</div><div className="mt-1 font-mono text-rose-300">{money(active.setup.invalidationReference)}</div></div>
              <div className="bg-[#090D16] p-2"><div className="text-slate-500">Illustrative 2R</div><div className="mt-1 font-mono text-slate-200">{money(active.setup.illustrativeTarget2R)}</div></div>
              <div className="bg-[#090D16] p-2"><div className="text-slate-500">Illustrative 3R</div><div className="mt-1 font-mono text-slate-200">{money(active.setup.illustrativeTarget3R)}</div></div>
            </div>
            <div><div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Confirmation conditions</div><ul className="space-y-1.5">{active.setup.conditions.map(x=><li key={x} className="flex gap-2 text-[11px] text-slate-300"><ArrowUpRight className="mt-0.5 h-3 w-3 shrink-0 text-sky-400"/>{x}</li>)}</ul></div>
            <div><div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Evidence</div><ul className="space-y-1.5">{active.evidence.map(x=><li key={x} className="text-[10px] leading-relaxed text-slate-400">• {x}</li>)}</ul></div>
            <div className="border border-sky-500/25 bg-sky-500/5 p-3">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-sky-200">20-session excess-return model context</div>
              <p className="text-[9px] leading-relaxed text-slate-400">Calibrated estimate of positive return relative to SPY over the next 20 trading sessions. This is not the probability of a positive absolute return or profit.</p>
              <p className="mt-1 text-[9px] leading-relaxed text-slate-500">Classifier expected excess return is a training-only, probability-conditioned class-mean baseline. The independent return-regression estimate below comes from separate regression families and is evaluated on untouched walk-forward observations. Neither is a guaranteed forecast.</p>
              <div className="mt-2 flex flex-wrap items-end justify-between gap-2">
                <div><div className="text-[9px] text-slate-500">Probability of 20-session SPY outperformance</div><div className="text-2xl font-semibold text-white">{active.modelSignal?.probabilityOutperformSPY20dPct===null||active.modelSignal?.probabilityOutperformSPY20dPct===undefined?'—':active.modelSignal.probabilityOutperformSPY20dPct.toFixed(1)+'%'}</div><div className="text-[10px] text-slate-400">Classifier class-mean baseline {active.modelSignal?.expectedExcessReturn20dPct===null||active.modelSignal?.expectedExcessReturn20dPct===undefined?'—':(active.modelSignal.expectedExcessReturn20dPct>=0?'+':'')+active.modelSignal.expectedExcessReturn20dPct.toFixed(2)+'%'} · Independent regression {active.modelSignal?.independentReturnForecast20dPct===null||active.modelSignal?.independentReturnForecast20dPct===undefined?'—':(active.modelSignal.independentReturnForecast20dPct>=0?'+':'')+active.modelSignal.independentReturnForecast20dPct.toFixed(2)+'%'}</div></div>
                <div className="text-right"><div className="text-[9px] text-slate-500">Validation</div><div className="text-[10px] text-slate-200">{active.modelSignal?modelStatusLabel(active.modelSignal.status):'Not available'}</div><div className="text-[9px] text-slate-500">{active.modelSignal?.validatedModels??0}/16 model families passed</div></div>
              </div>
              {active.modelSignal?.researchRankScore!==null&&active.modelSignal?.researchRankScore!==undefined&&<div className="mt-2 text-[10px] text-sky-200">Combined research rank: {active.modelSignal.researchRankScore.toFixed(1)}/100 · 80% technical score + 20% validated model consensus</div>}
              {active.modelSignal?.probabilityDispersionPp!==null&&active.modelSignal?.probabilityDispersionPp!==undefined&&<div className="mt-1 text-[9px] text-slate-400">Validated-model probability spread: {active.modelSignal.probabilityDispersionPp.toFixed(1)} percentage points · {active.modelSignal.modelAgreement.replaceAll('_',' ').toLowerCase()}</div>}
              <div className="mt-3 space-y-2">
                {Object.entries(active.modelSignal?.models??{}).map(([name,m])=>{
                  return <div key={name} className="border-t border-slate-800 pt-2">
                    <div className="flex items-center justify-between gap-2"><span className="text-[10px] font-medium text-slate-200">{name.replaceAll('_',' ').replace(/\b\w/g,letter=>letter.toUpperCase())}</span><span className={'text-[9px] '+(m?.validationPassed?'text-emerald-300':'text-amber-300')}>{m?.validationPassed?'Passed validation':'Diagnostic only'}</span></div>
                    <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-slate-400">
                      <span>Probability {m?.calibratedProbabilityPct===null||m?.calibratedProbabilityPct===undefined?'—':m.calibratedProbabilityPct.toFixed(1)+'%'}</span>
                      <span>Expected excess return {m?.expectedExcessReturnPct===null||m?.expectedExcessReturnPct===undefined?'—':(m.expectedExcessReturnPct>=0?'+':'')+m.expectedExcessReturnPct.toFixed(2)+'%'}</span>
                      <span>Model Arena weight {m?.arenaWeightPct===null||m?.arenaWeightPct===undefined?'—':m.arenaWeightPct.toFixed(1)+'%'}</span>
                      <span>AUC {m?.rocAuc?.toFixed(3)??'—'} (lower 95% {m?.rocAucLower95?.toFixed(3)??'—'})</span>
                      <span>Brier {m?.brierScore?.toFixed(3)??'—'} / baseline {m?.baselineBrierScore?.toFixed(3)??'—'}</span>
                      <span>Brier upper 95% {m?.brierUpper95?.toFixed(3)??'—'}</span>
                      <span>Fold AUC σ {m?.foldRocAucStdDev?.toFixed(3)??'—'} · Brier σ {m?.foldBrierStdDev?.toFixed(3)??'—'}</span>
                    </div>
                  </div>;
                })}
              </div>
              {active.modelSignal?.status==='NO_MODEL_PASSES_VALIDATION'&&<p className="mt-2 text-[9px] text-amber-200">No model met every discrimination, calibration and date-block uncertainty requirement. Its diagnostic probabilities do not influence candidate ranking.</p>}
              {active.modelSignal?.status==='INSUFFICIENT_HISTORY'&&<p className="mt-2 text-[9px] text-amber-200">The point-in-time archive, account role or completed-session data is not yet sufficient for model inference.</p>}
              {active.modelSignal?.status==='MODEL_FITTING'&&<p className="mt-2 text-[9px] text-sky-200">Historical validation and model fitting are running in the background. The technical scan remains available while this completes.</p>}
              {active.modelSignal?.status==='RUNTIME_UNAVAILABLE'&&<p className="mt-2 text-[9px] text-amber-200">The optional Python ML runtime or archive is unavailable; technical screening continues independently.</p>}
            </div>
            <div className="border border-slate-700/70 bg-[#090D16] p-3">
              <div className="mb-2 text-[10px] font-semibold uppercase tracking-wide text-slate-400">Filed fundamentals · separate from technical score</div>
              {active.fundamentals?.status==='VERIFIED_SEC'?<>
                <div className="mb-2 text-[10px] text-emerald-300">SEC CompanyFacts · {active.fundamentals.fiscalPeriod} · filed {active.fundamentals.filingDate}</div>
                <div className="grid grid-cols-2 gap-2 text-[10px]">
                  <div><span className="text-slate-500">Revenue YoY</span><div className="mt-0.5 text-slate-200">{active.fundamentals.revenueGrowthYoYPct===null?'n/a':pct(active.fundamentals.revenueGrowthYoYPct)}</div></div>
                  <div><span className="text-slate-500">EPS YoY</span><div className="mt-0.5 text-slate-200">{active.fundamentals.epsGrowthYoYPct===null?'n/a':pct(active.fundamentals.epsGrowthYoYPct)}</div></div>
                  <div><span className="text-slate-500">Gross margin</span><div className="mt-0.5 text-slate-200">{active.fundamentals.grossMarginPct===null?'n/a':active.fundamentals.grossMarginPct.toFixed(1)+'%'}</div></div>
                  <div><span className="text-slate-500">Operating margin</span><div className="mt-0.5 text-slate-200">{active.fundamentals.operatingMarginPct===null?'n/a':active.fundamentals.operatingMarginPct.toFixed(1)+'%'}</div></div>
                  <div><span className="text-slate-500">FCF margin</span><div className="mt-0.5 text-slate-200">{active.fundamentals.freeCashFlowMarginPct===null?'n/a':active.fundamentals.freeCashFlowMarginPct.toFixed(1)+'%'}</div></div>
                  <div><span className="text-slate-500">Report period</span><div className="mt-0.5 text-slate-200">{active.fundamentals.reportDate}</div></div>
                </div>
              </>:<div className="text-[10px] text-slate-500">{active.fundamentals?.reason??'No verified point-in-time filing data available.'}</div>}
            </div>
            {active.risks.length>0&&<div className="border border-amber-500/20 bg-amber-500/5 p-2"><div className="mb-1 flex items-center gap-1 text-[10px] font-semibold text-amber-300"><ShieldAlert className="h-3 w-3"/>Risks / disqualifiers</div>{active.risks.map(x=><div key={x} className="mt-1 text-[10px] text-amber-100/80">• {x}</div>)}</div>}
            <button onClick={()=>onSelectTicker(active.symbol)} className="w-full border border-slate-700 px-3 py-2 text-xs text-slate-200 hover:border-sky-500/50 hover:text-white">Open full security research <ArrowUpRight className="ml-1 inline h-3 w-3"/></button>
          </div>:<div className="border border-slate-800 bg-[#0F1522] p-8 text-center text-xs text-slate-500">Select a live candidate to inspect its setup.</div>}
        </section>
      </div>
      <div className="space-y-2 border border-amber-500/20 bg-amber-500/5 p-3">
        <div className="flex items-center gap-2 text-[11px] font-semibold text-amber-200"><AlertTriangle className="h-3.5 w-3.5"/>Important research limitations</div>
        {data.warnings.map(w=><p key={w} className="text-[10px] leading-relaxed text-amber-100/75">• {w}</p>)}
        <p className="text-[10px] text-slate-400">Trigger, invalidation and 2R/3R levels are mechanical scenario references, not personalized recommendations, guaranteed targets or executable orders. Model probabilities estimate a versioned relative-return label and are shown only when their historical validation gates pass. Validate the full thesis and current quote independently.</p>
      </div>
    </>}
  </div>;
}
