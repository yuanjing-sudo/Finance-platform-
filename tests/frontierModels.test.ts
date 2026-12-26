import assert from 'node:assert/strict';
import { fitGaussianHiddenMarkovModel, fitGaussianHiddenMarkovModelMultiStart, fitGarch11, fitPeaksOverThresholdEVT, runFrontierModelSuite } from '../server/quant/frontierModels.ts';

const close=(actual:number,expected:number,tolerance=1e-8)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=tolerance*Math.max(1,Math.abs(expected)),`expected ${expected}, received ${actual}`);

const rows = Array.from({length:600},(_,i)=>{
  const regime = Math.floor(i/100)%2;
  const shock = Math.sin(i*1.71)*0.004 + Math.cos(i*.37)*0.002;
  const tail = i%47===0 ? -0.055 : 0;
  return {time:new Date(Date.UTC(2023,0,1+i)).toISOString(),return:(regime===0?.001:-.0004)+shock*(regime===0?0.65:2.6)+tail};
});

// HMM: normalized probabilities, stochastic transition matrix and volatility ordering.
{
  const result=fitGaussianHiddenMarkovModel(rows,{states:3,maxIterations:120});
  const multi=fitGaussianHiddenMarkovModelMultiStart(rows,{states:3,maxIterations:120,starts:4});
  assert.equal(multi.multiStart.starts,4);
  assert.ok(multi.multiStart.logLikelihoodRange.maximum>=multi.logLikelihood-1e-10);
  assert.equal(multi.multiStart.candidateConvergence.length,4);
  assert.equal(result.states.length,3);
  assert.ok(result.logLikelihood>0);
  assert.ok(result.states.every(s=>s.volatilityPerPeriod>0));
  assert.ok(result.states[0].volatilityPerPeriod<=result.states[1].volatilityPerPeriod);
  assert.ok(result.states[1].volatilityPerPeriod<=result.states[2].volatilityPerPeriod);
  for(const row of result.transitionMatrix) assert.ok(Math.abs(row.reduce((s,v)=>s+v,0)-1)<1e-8);
  assert.ok(Math.abs(result.filteredProbabilities.reduce((s,v)=>s+v,0)-1)<1e-8);
  assert.ok(Math.abs(result.nextPeriodProbabilities.reduce((s,v)=>s+v,0)-1)<1e-8);
  assert.ok(Number.isFinite(result.aic)&&Number.isFinite(result.bic));
}

// GARCH: positivity, stationarity and exact one-step variance recursion.
{
  const result=fitGarch11(rows);
  assert.ok(result.omega>0&&result.alpha>0&&result.beta>=0);
  assert.ok(result.persistence<.999);
  assert.ok(result.forecastVarianceNextPeriod>0);
  assert.ok(result.annualizedForecastVolatility>0);
  assert.ok(Number.isFinite(result.negativeLogLikelihood));
  assert.equal(result.parameterCount,4);
  assert.equal(result.likelihoodObservations,rows.length-1);
  const residuals=rows.map(row=>row.return-rows.reduce((sum,item)=>sum+item.return,0)/rows.length);
  const residualMean=residuals.reduce((sum,value)=>sum+value,0)/residuals.length;
  const sampleVariance=residuals.reduce((sum,value)=>sum+(value-residualMean)**2,0)/(residuals.length-1);
  const conditionalVariance=Array(rows.length).fill(sampleVariance);
  let referenceNll=0;
  for(let i=1;i<rows.length;i++){
    conditionalVariance[i]=result.omega+result.alpha*residuals[i-1]**2+result.beta*conditionalVariance[i-1];
    referenceNll+=.5*(Math.log(2*Math.PI)+Math.log(conditionalVariance[i])+residuals[i]**2/conditionalVariance[i]);
  }
  const referenceNextVariance=result.omega+result.alpha*residuals.at(-1)!**2+result.beta*conditionalVariance.at(-1)!;
  close(result.negativeLogLikelihood,referenceNll,1e-8);
  close(result.forecastVarianceNextPeriod,referenceNextVariance,1e-8);
  close(result.longRunVolatilityPerPeriod,Math.sqrt(result.omega/(1-result.persistence)),1e-8);
}

// POT EVT: fitted tail risk must not be below its threshold and ES must exceed VaR.
{
  const result=fitPeaksOverThresholdEVT(rows,{confidence:.99,thresholdQuantile:.85});
  assert.ok(result.exceedances>=30);
  assert.ok(result.valueAtRiskLoss>=result.lossThreshold);
  assert.ok(result.expectedShortfallLoss===null||result.expectedShortfallLoss>=result.valueAtRiskLoss);
  assert.ok(Number.isFinite(result.shape)&&result.scale>0);
}

// Suite contract and fail-closed chronology validation.
{
  const result=runFrontierModelSuite(rows);
  assert.equal(result.modelGovernance.status,'RESEARCH_ONLY_NOT_VALIDATED_FOR_PRODUCTION');
  assert.ok(result.models.regime.states.length===3);
  assert.throws(()=>fitGarch11([{time:rows[0].time,return:0},{time:rows[0].time,return:0}]));
}
console.log('Frontier model tests passed.');
