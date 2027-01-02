import assert from "node:assert/strict";
import { evaluateForecastCalibration, evaluateRegimeTransfer, evaluateSequentialForecastDrift } from "../server/quant/forecastIntelligence.ts";

const dates=(n:number)=>Array.from({length:n},(_,i)=>new Date(Date.UTC(2024,0,1+i)).toISOString());
const rows=dates(400).map((time,i)=>{
  const bucket=Math.floor(i/40), probability=.05+bucket*.1;
  const outcome=(i%40)<Math.round(probability*40)?1:0;
  return {time,predictionAvailableAt:time,labelAvailableAt:new Date(Date.parse(time)+86400000).toISOString(),probability,outcome:outcome as 0|1,regime:bucket<5?"low_vol":"high_vol"};
});
const evaluatedAt="2026-01-01T00:00:00.000Z";
const calibration=evaluateForecastCalibration({observations:rows,evaluatedAt,bins:10});
assert.equal(calibration.observations,400);
assert.ok(calibration.brierScore>=0&&calibration.brierScore<=1);
assert.ok(calibration.logLoss>0);
assert.ok(calibration.auc!==null&&calibration.auc>.5);
assert.equal(calibration.reliabilityBins.length,10);
assert.ok(Math.abs(calibration.expectedCalibrationError)<1e-12);
assert.ok(calibration.calibrationRegression.converged);
assert.ok(Math.abs((calibration.calibrationRegression.intercept??99))<1e-5);
assert.ok(Math.abs((calibration.calibrationRegression.slope??99)-1)<1e-5);

const transferRows=rows.map(r=>r.regime==="high_vol"?{...r,probability:.5}:r);
const transfer=evaluateRegimeTransfer({observations:transferRows,evaluatedAt,minimumRegimeObservations:100});
assert.equal(transfer.regimeCount,2);
assert.equal(transfer.regimes[0].observations,200);
assert.equal(transfer.weakestRegimeByBrier,"high_vol");
assert.ok(transfer.regimes.find(x=>x.regime==="low_vol")!.brierDeltaVsPooled<0);
assert.ok(transfer.regimes.find(x=>x.regime==="high_vol")!.brierDeltaVsPooled>0);

const degraded=rows.map((r,i)=>({...r,probability:i<200?r.probability:(r.outcome===1?.2:.8)}));
const drift=evaluateSequentialForecastDrift({observations:degraded,evaluatedAt,baselineBrier:.08,baselineLossStdDev:.15,cusumAllowance:.1,cusumThreshold:4,ewmaLambda:.2,ewmaThreshold:.5});
assert.ok(drift.observedBrier>.08);
assert.ok(drift.signals.cusum||drift.signals.ewma||drift.signals.pageHinkley);
assert.ok(drift.trace.length<=101);
const improving=evaluateSequentialForecastDrift({observations:rows.map(r=>({...r,probability:r.outcome===1?.95:.05})),evaluatedAt,baselineBrier:.3,baselineLossStdDev:.15,cusumAllowance:.1,cusumThreshold:4,ewmaLambda:.2,ewmaThreshold:.5});
assert.equal(improving.signals.ewma,false);

assert.throws(()=>evaluateForecastCalibration({observations:rows.map((r,i)=>i===0?{...r,predictionAvailableAt:"2027-01-01T00:00:00.000Z"}:r),evaluatedAt}));
assert.throws(()=>evaluateForecastCalibration({observations:rows.map((r,i)=>i===0?{...r,labelAvailableAt:"2027-01-01T00:00:00.000Z"}:r),evaluatedAt}));
assert.throws(()=>evaluateForecastCalibration({observations:rows.map((r,i)=>i===0?{...r,probability:1.1}:r),evaluatedAt}));
assert.throws(()=>evaluateRegimeTransfer({observations:rows.map(r=>({...r,regime:"one"})),evaluatedAt}));
assert.throws(()=>evaluateRegimeTransfer({observations:rows,evaluatedAt,minimumRegimeObservations:201}));
assert.throws(()=>evaluateSequentialForecastDrift({observations:rows,evaluatedAt,baselineBrier:.08,baselineLossStdDev:.15,cusumAllowance:.1,cusumThreshold:0,ewmaLambda:.2,ewmaThreshold:.5}));
assert.throws(()=>evaluateSequentialForecastDrift({observations:rows,evaluatedAt,baselineBrier:1.1,baselineLossStdDev:.15,cusumAllowance:.1,cusumThreshold:4,ewmaLambda:.2,ewmaThreshold:.5}));
console.log("✓ Forecast intelligence tests passed.");

assert.throws(()=>evaluateSequentialForecastDrift({observations:rows,evaluatedAt,baselineBrier:.08,baselineLossStdDev:0,cusumAllowance:.1,cusumThreshold:4,ewmaLambda:.2,ewmaThreshold:.5}));

assert.throws(()=>evaluateForecastCalibration({observations:rows.map((r,i)=>i===0?{...r,time:"2026-02-31T00:00:00.000Z"}:r),evaluatedAt}));
