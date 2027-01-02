/**
 * Forecast calibration, regime-transfer and sequential-drift diagnostics.
 *
 * These functions are deterministic, point-in-time-aware research diagnostics.
 * They do not approve, deploy, suspend or trade a model. Thresholds are explicit
 * inputs because universal calibration/drift cut-offs are not statistically sound.
 */
export interface ForecastObservation {
  time: string;
  predictionAvailableAt: string;
  labelAvailableAt: string;
  probability: number;
  outcome: 0 | 1;
  regime: string;
}
const finite = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);
function timeMs(value: string, label: string): number {
  const pattern = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
  if (typeof value !== "string" || !pattern.test(value)) throw new Error(label + " must be a timezone-qualified ISO-8601 timestamp.");
  const n = Date.parse(value);
  const datePart = value.slice(0, 10), dateMs = Date.parse(datePart + "T00:00:00.000Z");
  const offset = value.match(/[+-](\d{2}):(\d{2})$/);
  if (!Number.isFinite(n) || !Number.isFinite(dateMs) ||
      new Date(dateMs).toISOString().slice(0, 10) !== datePart ||
      (offset && Number(offset[1]) === 14 && Number(offset[2]) !== 0))
    throw new Error(label + " must be a valid timezone-qualified ISO-8601 timestamp.");
  return n;
}
function validateObservations(rows: ForecastObservation[], evaluatedAt: string, min = 100): void {
  const cutoff = timeMs(evaluatedAt, "evaluatedAt");
  if (!Array.isArray(rows) || rows.length < min || rows.length > 250000)
    throw new Error(`Provide ${min}–250,000 matured forecast observations.`);
  let prior = -Infinity;
  for (const [i, row] of rows.entries()) {
    const t = timeMs(row.time, `observations[${i}].time`);
    const available = timeMs(row.predictionAvailableAt, `observations[${i}].predictionAvailableAt`);
    const label = timeMs(row.labelAvailableAt, `observations[${i}].labelAvailableAt`);
    if (t <= prior || available > t || label < t || label > cutoff ||
        !finite(row.probability) || row.probability < 0 || row.probability > 1 ||
        (row.outcome !== 0 && row.outcome !== 1) || typeof row.regime !== "string" ||
        !row.regime.trim() || row.regime.length > 80)
      throw new Error(`Observation ${i} violates chronology, maturity, probability or outcome contracts.`);
    prior = t;
  }
}
function mean(x: number[]): number { return x.reduce((s,v)=>s+v,0)/x.length; }
function variance(x: number[]): number {
  if(x.length<2)return 0; const m=mean(x);
  return x.reduce((s,v)=>s+(v-m)**2,0)/(x.length-1);
}
function quantile(sorted: number[], p: number): number {
  const k=(sorted.length-1)*p,lo=Math.floor(k),hi=Math.ceil(k);
  return sorted[lo]+(sorted[hi]-sorted[lo])*(k-lo);
}
function auc(rows: ForecastObservation[]): number | null {
  const positives=rows.filter(r=>r.outcome===1).length, negatives=rows.length-positives;
  if(!positives||!negatives)return null;
  const sorted=[...rows].sort((a,b)=>a.probability-b.probability);
  let rankSum=0, i=0;
  while(i<sorted.length){
    let j=i+1; while(j<sorted.length&&sorted[j].probability===sorted[i].probability)j++;
    const averageRank=((i+1)+j)/2;
    for(let k=i;k<j;k++)if(sorted[k].outcome===1)rankSum+=averageRank;
    i=j;
  }
  return (rankSum-positives*(positives+1)/2)/(positives*negatives);
}
function logisticCalibration(rows: ForecastObservation[]) {
  const eps=1e-6, xs=rows.map(r=>Math.log(Math.min(1-eps,Math.max(eps,r.probability))/(1-Math.min(1-eps,Math.max(eps,r.probability)))));
  let a=0,b=1,converged=false;
  for(let iter=0;iter<60;iter++){
    let g0=0,g1=0,h00=0,h01=0,h11=0;
    for(let i=0;i<rows.length;i++){
      const x=xs[i],p=1/(1+Math.exp(-Math.max(-30,Math.min(30,a+b*x)))),w=Math.max(1e-9,p*(1-p)),e=rows[i].outcome-p;
      g0+=e;g1+=e*x;h00+=w;h01+=w*x;h11+=w*x*x;
    }
    const det=h00*h11-h01*h01;
    if(!Number.isFinite(det)||det<1e-12)break;
    const da=(g0*h11-g1*h01)/det,db=(g1*h00-g0*h01)/det;
    a+=da;b+=db;
    if(!Number.isFinite(a)||!Number.isFinite(b)||Math.abs(a)>30||Math.abs(b)>30)break;
    if(Math.max(Math.abs(da),Math.abs(db))<1e-8){converged=true;break;}
  }
  return {intercept:converged?a:null,slope:converged?b:null,converged,
    interpretation:"Ideal calibration has intercept 0 and slope 1; logistic recalibration is a diagnostic, not a fitted replacement model."};
}
function summarize(rows: ForecastObservation[], binCount=10) {
  const probs=rows.map(r=>r.probability), outcomes=rows.map(r=>r.outcome);
  const brier=mean(rows.map(r=>(r.probability-r.outcome)**2));
  const eps=1e-15, logLoss=mean(rows.map(r=>-(r.outcome*Math.log(Math.max(eps,r.probability))+(1-r.outcome)*Math.log(Math.max(eps,1-r.probability)))));
  const sorted=[...rows].sort((a,b)=>a.probability-b.probability), bins=[];
  for(let b=0;b<binCount;b++){
    const start=Math.floor(b*sorted.length/binCount),end=Math.floor((b+1)*sorted.length/binCount);
    if(end<=start)continue;
    const part=sorted.slice(start,end), predicted=mean(part.map(r=>r.probability)), observed=mean(part.map(r=>r.outcome));
    bins.push({bin:b+1,observations:part.length,meanPredicted:predicted,observedFrequency:observed,absoluteGap:Math.abs(predicted-observed)});
  }
  const ece=bins.reduce((s,b)=>s+b.observations/rows.length*b.absoluteGap,0);
  return {observations:rows.length,positiveRate:mean(outcomes),meanPredictedProbability:mean(probs),brierScore:brier,logLoss,
    auc:auc(rows),expectedCalibrationError:ece,maximumCalibrationError:Math.max(...bins.map(b=>b.absoluteGap)),
    reliabilityBins:bins,calibrationRegression:logisticCalibration(rows)};
}
/** Computes discrimination, proper scoring rules and equal-frequency reliability diagnostics. */
export function evaluateForecastCalibration(input:{observations:ForecastObservation[];evaluatedAt:string;bins?:number}) {
  const bins=input.bins??10;
  if(!Number.isInteger(bins)||bins<5||bins>20)throw new Error("Calibration bins must be an integer from 5 to 20.");
  validateObservations(input.observations,input.evaluatedAt,100);
  const result=summarize(input.observations,bins);
  return {...result,methodology:{auc:"Mann–Whitney rank statistic with average ranks for ties",calibration:"Equal-frequency bins; ECE is observation-weighted absolute gap",properScores:"Unweighted binary Brier score and log loss",
    pointInTime:"Prediction availability must precede its forecast timestamp; labels must mature no later than evaluatedAt.",
    warnings:["ECE and maximum calibration error depend on binning and sample size; inspect reliability bins and uncertainty intervals before acting.",
      "AUC is unavailable when the sample contains only one outcome class.",
      "Metrics are unweighted and assume supplied outcomes are correctly defined, matured and not selectively missing.",
      "The calibration regression is fitted diagnostically on the evaluation sample and must not be used as an in-sample performance claim."]}};
}
/** Compares forecast quality across caller-defined, point-in-time regime labels. */
export function evaluateRegimeTransfer(input:{observations:ForecastObservation[];evaluatedAt:string;minimumRegimeObservations?:number}) {
  const minimum=input.minimumRegimeObservations??30;
  if(!Number.isInteger(minimum)||minimum<20||minimum>5000)throw new Error("Minimum regime observations must be an integer from 20 to 5,000.");
  validateObservations(input.observations,input.evaluatedAt,100);
  const groups=new Map<string,ForecastObservation[]>();
  for(const row of input.observations){const group=groups.get(row.regime)??[];group.push(row);groups.set(row.regime,group);}
  if(groups.size<2||groups.size>30)throw new Error("Regime transfer requires 2–30 distinct regime labels.");
  const pooled=summarize(input.observations), regimes=[...groups.entries()].sort((a,b)=>a[0].localeCompare(b[0])).map(([regime,rows])=>{
    if(rows.length<minimum)throw new Error(`Regime ${regime} has ${rows.length} observations; ${minimum} required.`);
    const metrics=summarize(rows);
    return {regime,...metrics,brierDeltaVsPooled:metrics.brierScore-pooled.brierScore,
      aucDeltaVsPooled:metrics.auc===null||pooled.auc===null?null:metrics.auc-pooled.auc};
  });
  return {observations:input.observations.length,regimeCount:regimes.length,pooled:{brierScore:pooled.brierScore,logLoss:pooled.logLoss,auc:pooled.auc,expectedCalibrationError:pooled.expectedCalibrationError},
    regimes,weakestRegimeByBrier:[...regimes].sort((a,b)=>b.brierScore-a.brierScore)[0].regime,
    methodology:{regimeLabels:"Caller-supplied labels; the engine does not infer regimes or certify that labels were available in real time.",
      comparisons:"Within-regime metrics are compared with pooled metrics, not interpreted as causal regime effects.",
      warnings:["Regime labels must be generated from point-in-time information only; ex-post labels leak future information.",
        "Small or imbalanced regime samples make AUC and calibration estimates unstable.",
        "Pooled and regime-specific metrics share observations and are not independent statistical tests."]}};
}
/** Sequential one-sided deterioration monitors for matured Brier losses. */
export function evaluateSequentialForecastDrift(input:{
  observations:ForecastObservation[];evaluatedAt:string;baselineBrier:number;baselineLossStdDev:number;
  cusumAllowance:number;cusumThreshold:number;ewmaLambda:number;ewmaThreshold:number;
}) {
  validateObservations(input.observations,input.evaluatedAt,100);
  if(!finite(input.baselineBrier)||input.baselineBrier<0||input.baselineBrier>1||
    !finite(input.baselineLossStdDev)||input.baselineLossStdDev<=0||input.baselineLossStdDev>1||
    !finite(input.cusumAllowance)||input.cusumAllowance<0||input.cusumAllowance>1||
    !finite(input.cusumThreshold)||input.cusumThreshold<=0||input.cusumThreshold>100||
    !finite(input.ewmaLambda)||input.ewmaLambda<=0||input.ewmaLambda>1||
    !finite(input.ewmaThreshold)||input.ewmaThreshold<=0||input.ewmaThreshold>100)
    throw new Error("Sequential monitoring requires valid explicit baseline and positive CUSUM/EWMA thresholds.");
  const losses=input.observations.map(r=>(r.probability-r.outcome)**2), residuals=losses.map(x=>x-input.baselineBrier);
  const sd=Math.sqrt(variance(residuals)), scale=input.baselineLossStdDev;
  let cusum=0,maxCusum=0,ewma=0,pageHinkley=0,minPageHinkley=0,firstCusum=null as number|null,firstEwma=null as number|null,firstPageHinkley=null as number|null;
  const trace:{index:number;cusum:number;ewma:number;pageHinkley:number}[]=[];
  for(let i=0;i<residuals.length;i++){
    const z=residuals[i]/scale;
    cusum=Math.max(0,cusum+z-input.cusumAllowance);
    ewma=input.ewmaLambda*z+(1-input.ewmaLambda)*ewma;
    pageHinkley+=z-.1;minPageHinkley=Math.min(minPageHinkley,pageHinkley);
    const ph=pageHinkley-minPageHinkley;
    if(firstCusum===null&&cusum>=input.cusumThreshold)firstCusum=i+1;
    if(firstEwma===null&&ewma>=input.ewmaThreshold)firstEwma=i+1;
    if(firstPageHinkley===null&&ph>=input.cusumThreshold)firstPageHinkley=i+1;
    maxCusum=Math.max(maxCusum,cusum);
    if(i===residuals.length-1||((i+1)%Math.max(1,Math.floor(residuals.length/100))===0))trace.push({index:i+1,cusum,ewma,pageHinkley:ph});
  }
  const finalEwma=ewma, deterioration=mean(residuals);
  return {observations:losses.length,baselineBrier:input.baselineBrier,observedBrier:mean(losses),meanBrierExcess:deterioration,
    observedResidualStandardDeviation:sd,baselineLossStdDev:input.baselineLossStdDev,maximumCusum:maxCusum,finalCusum:cusum,finalEwma,finalPageHinkley:pageHinkley-minPageHinkley,
    signals:{cusum:firstCusum!==null,ewma:firstEwma!==null,pageHinkley:firstPageHinkley!==null},
    firstSignalObservation:{cusum:firstCusum,ewma:firstEwma,pageHinkley:firstPageHinkley},
    trace,thresholds:{cusumAllowance:input.cusumAllowance,cusumThreshold:input.cusumThreshold,ewmaLambda:input.ewmaLambda,ewmaThreshold:input.ewmaThreshold},
    warnings:["Threshold crossings are sequential screening alerts, not p-values or proof of structural change; calibrate false-alarm rates by simulation under the intended dependence structure.",
      "The supplied baseline Brier score must come from a frozen, comparable validation population and identical outcome definition.",
      "Residuals are standardized using the supplied frozen baseline loss standard deviation, not the evaluation sample; this avoids using future evaluation observations to set the scale. The baseline scale must be estimated on a comparable prior validation population. Seasonality, overlapping labels and changing class prevalence are not adjusted.",
      "No automatic model suspension, retraining, promotion or rollback is performed."]};
}
