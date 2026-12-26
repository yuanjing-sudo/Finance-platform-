import assert from 'node:assert/strict';
import { runAllArenaEstimators, runArenaEstimator, type ArenaSample, type ArenaEstimatorId } from '../server/quant/modelArenaEstimators.ts';

const rows:ArenaSample[]=[];
let state=41;
const random=()=>{state=(state*1664525+1013904223)>>>0;return state/4294967296;};
for(let i=0;i<220;i++){
 const f1=Math.sin(i/9)+(.5-random())*.15;
 const f2=Math.cos(i/17)+(.5-random())*.2;
 const f3=(i%23)/23-.5;
 const f4=Math.sin(i/31);
 const target=1.1*f1-.55*f2+.25*f3+.18*f4+(.5-random())*.7;
 rows.push({time:new Date(Date.UTC(2024,0,1+i)).toISOString(),instrument:'TEST',features:{value:f1,quality:f2,cycle:f3,trend:f4},targetReturnPct:target});
}
const current={time:new Date(Date.UTC(2024,0,1+rows.length)).toISOString(),instrument:'TEST',features:{value:Math.sin(rows.length/9),quality:Math.cos(rows.length/17),cycle:(rows.length%23)/23-.5,trend:Math.sin(rows.length/31)}};
const ids:ArenaEstimatorId[]=['random_forest','xgboost','catboost','ridge_factor','bayesian_regression','elastic_net','cross_sectional_rank','momentum','mean_reversion','trend_following','arima','kalman_state_space','hmm_regime','quality_momentum','relative_value','neural_sequence'];
for(const id of ids){
 const result=runArenaEstimator(id,rows,current,{seed:19,treeCount:18,maxIterations:100});
 assert.equal(result.modelId,id);
 assert.equal(result.trainingObservations,220);
 assert.equal(result.holdoutObservations,44);
 assert.equal(result.forecastAt,current.time);
 assert.ok(Number.isFinite(result.expectedReturnPct),id+' expected return finite');
 assert.ok(result.probabilityPositive>=.01&&result.probabilityPositive<=.99,id+' probability bounded');
 assert.ok(Number.isFinite(result.holdoutMaePct)&&result.holdoutMaePct>=0,id+' holdout MAE');
 assert.ok(Number.isFinite(result.holdoutBrier)&&result.holdoutBrier>=0&&result.holdoutBrier<=1,id+' Brier bounded');
 assert.ok(result.diagnostics.split==='strict chronological holdout',id+' chronology documented');
}
const all=runAllArenaEstimators(rows,current,{seed:7,treeCount:12,maxIterations:60});
assert.equal(all.length,16);
assert.equal(new Set(all.map(x=>x.modelId)).size,16);
assert.throws(()=>runArenaEstimator('hmm_regime',rows.slice(0,100),current),/at least 120/);
assert.throws(()=>runArenaEstimator('ridge_factor',rows.slice(0,70),current),/80–100,000/);
const invalid=rows.map(x=>({...x,features:{...x.features,value:NaN}}));
assert.throws(()=>runArenaEstimator('ridge_factor',invalid,current),/identical and finite/);
const shuffled=[...rows];[shuffled[10],shuffled[11]]=[shuffled[11],shuffled[10]];
assert.throws(()=>runArenaEstimator('ridge_factor',shuffled,current),/strictly increasing/);
console.log('Alpha Arena specialist estimators: 16 model families, chronology, diagnostics and validation passed.');
