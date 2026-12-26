import assert from 'node:assert/strict';
import { ARENA_MODELS, calculateArenaWeights, combineArenaForecasts, type ArenaRealization, type ArenaForecast, type ArenaModelId } from '../server/quant/modelArena.ts';

const close=(a:number,b:number,t=1e-8)=>assert.ok(Math.abs(a-b)<=t*Math.max(1,Math.abs(b)),`expected ${b}, got ${a}`);
const now=Date.now();
const asOf=new Date(now).toISOString();
const history:ArenaRealization[]=[];
function forecast(modelId:ArenaModelId,forecastAt:string,expectedExcessReturnPct:number,probabilityPositive:number,extra:Partial<ArenaForecast>={}):ArenaForecast{
 return {modelId,modelVersion:'1.0.0',targetDefinition:'EXCESS_RETURN_V1',benchmarkId:'SPY',baseCurrency:'USD',
  sourceFingerprint:'sha256:'+'a'.repeat(64),codeRevision:'abcdef1234567',instrument:'AAA',horizonDays:1,forecastAt,
  expectedExcessReturnPct,probabilityPositive,...extra};
}
for(let i=0;i<80;i++){
 const forecastAt=new Date(now-(90-i)*86400000).toISOString();
 const realizedAt=new Date(now-(89-i)*86400000).toISOString();
 const actual=i%2===0?2:-2;
 history.push({
  modelId:'xgboost',modelVersion:'1.0.0',targetDefinition:'EXCESS_RETURN_V1',benchmarkId:'SPY',baseCurrency:'USD',sourceFingerprint:'sha256:'+'a'.repeat(64),codeRevision:'abcdef1234567',instrument:'AAA',horizonDays:1,forecastAt,
  expectedExcessReturnPct:actual,probabilityPositive:actual>0?.9:.1,
  actualExcessReturnPct:actual,realizedAt,
 });
 history.push({
  modelId:'random_forest',modelVersion:'1.0.0',targetDefinition:'EXCESS_RETURN_V1',benchmarkId:'SPY',baseCurrency:'USD',sourceFingerprint:'sha256:'+'a'.repeat(64),codeRevision:'abcdef1234567',instrument:'AAA',horizonDays:1,forecastAt,
  expectedExcessReturnPct:-actual,probabilityPositive:actual>0?.1:.9,
  actualExcessReturnPct:actual,realizedAt,
 });
}
const allocation=calculateArenaWeights(history,asOf,{minimumObservations:20,decayHalfLifeDays:365,maximumModelWeight:.2});
assert.equal(ARENA_MODELS.length,16);
assert.equal(allocation.weights.length,16);
assert.equal(allocation.status,'WEIGHTED');
const good=allocation.weights.find(x=>x.modelId==='xgboost')!;
const bad=allocation.weights.find(x=>x.modelId==='random_forest')!;
assert.equal(good.status,'WEIGHTED');
close(good.brierScore!,0.01);
close(good.baselineBrierScore!,0.25);
close(good.brierSkill!,0.96);
close(good.returnMaePct!,0);
close(good.returnMaeSkill!,1);
close(good.compositeSkill!,0.974);
assert.ok(good.skillLower90!>0);
assert.equal(good.modelVersion,'1.0.0');
const newVersionOnly=calculateArenaWeights(history,asOf,{minimumObservations:20,decayHalfLifeDays:365,modelVersions:{xgboost:'2.0.0'}});
assert.equal(newVersionOnly.weights.find(x=>x.modelId==='xgboost')?.weight,0);
assert.equal(newVersionOnly.weights.find(x=>x.modelId==='xgboost')?.observations,0);
assert.ok(good.weight>0&&good.weight<=.2+1e-10);
assert.equal(bad.status,'UNDERPERFORMING_BASELINE');
assert.equal(bad.weight,0);
assert.ok(allocation.weights.every(x=>x.weight>=0&&x.weight<=.2+1e-10));
assert.ok(allocation.unallocatedWeight>=0&&allocation.unallocatedWeight<=1);
assert.ok(allocation.weights.filter(x=>x.status==='INSUFFICIENT_EVIDENCE').length>=14);

const forecastAt=new Date(now-1000).toISOString();
const ensemble=combineArenaForecasts([
 forecast('xgboost',forecastAt,4,.8),
 forecast('random_forest',forecastAt,-8,.1),
],allocation);
assert.equal(ensemble.status,'ENSEMBLE_AVAILABLE');
const combined=ensemble.instruments[0];
assert.ok(combined.allocatedWeight>0&&combined.allocatedWeight<=.2+1e-10);
assert.ok(combined.expectedExcessReturnPct!==null);
assert.ok(combined.expectedExcessReturnPct!<=4*.2+1e-8);
assert.ok(combined.probabilityPositive!==null);
assert.ok(combined.probabilityPositive!<.8); // Unallocated weight contributes a neutral 50% prior.
assert.equal(ensemble.weights.length,16);

const overlapping20d:ArenaRealization[]=Array.from({length:40},(_,i)=>{
 const forecastAt=new Date(now-(60-i)*86400000).toISOString();
 const actual=i%2===0?1.5:-1.5;
 return {...forecast('xgboost',forecastAt,actual,actual>0?.85:.15,{horizonDays:20}),actualExcessReturnPct:actual,realizedAt:new Date(Date.parse(forecastAt)+20*86400000).toISOString()};
});
const overlapGuard=calculateArenaWeights(overlapping20d,asOf,{minimumObservations:10,decayHalfLifeDays:600});
const overlapModel=overlapGuard.weights.find(x=>x.modelId==='xgboost')!;
assert.equal(overlapModel.observations,40);
assert.equal(overlapModel.independentCohorts,2,'forty daily 20-day forecasts collapse to only two non-overlapping time cohorts');
assert.equal(overlapModel.status,'INSUFFICIENT_EVIDENCE','overlapping daily forecasts cannot create false independent sample size');
assert.equal(overlapModel.weight,0);

const cold=calculateArenaWeights([],asOf);
assert.equal(cold.status,'COLD_START');
assert.ok(cold.weights.every(x=>x.weight===0));
assert.equal(combineArenaForecasts([forecast('xgboost',forecastAt,3,.8)],cold).status,'COLD_START');

assert.throws(()=>calculateArenaWeights([history[0],{...history[1],benchmarkId:'QQQ'}],asOf),/benchmark/);
assert.throws(()=>calculateArenaWeights([history[0],history[0]],asOf),/Duplicate/);
assert.throws(()=>calculateArenaWeights([{...history[0],realizedAt:new Date(now+10000).toISOString()}],asOf),/no later/);
assert.throws(()=>combineArenaForecasts([
 forecast('xgboost',forecastAt,3,.8),
 forecast('xgboost',forecastAt,4,.7),
],allocation),/Duplicate/);
assert.throws(()=>calculateArenaWeights(history.map(x=>({...x,horizonDays:2,realizedAt:new Date(Date.parse(x.forecastAt)+2*86400000).toISOString()})).concat(history.slice(0,1)),asOf),/Duplicate|horizons/);
assert.throws(()=>combineArenaForecasts([
 forecast('xgboost',forecastAt,3,.8),
 forecast('catboost',new Date(now-2000).toISOString(),2,.7),
],allocation),/share the same forecastAt/);
assert.throws(()=>combineArenaForecasts([
 forecast('xgboost',forecastAt,3,.8),
 forecast('xgboost',forecastAt,3,.8,{modelVersion:'2.0.0',instrument:'BBB'}),
],allocation),/mix model versions/);
console.log('Alpha Arena tests passed.');
