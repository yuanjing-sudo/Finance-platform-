import assert from 'node:assert/strict';
import { ARENA_MODEL_SPECS, fitArenaModel, type ModelTrainingRow } from '../server/quant/arenaModelAdapters';

const ids=ARENA_MODEL_SPECS.map(s=>s.id);
assert.equal(ids.length,16);
assert.equal(new Set(ids).size,16);
assert.ok(ARENA_MODEL_SPECS.every(s=>s.algorithm.length>25&&s.description.length>40&&s.minimumRows>=30));
const rows:ModelTrainingRow[]=[];
for(let day=0;day<15;day++)for(let asset=0;asset<12;asset++){
  const i=day*12+asset,momentum=Math.sin(i/11)*3+i*.012+asset*.07,quality=Math.cos(i/17+asset*.11),vol=1.2+(i%9)*.13;
  rows.push({asOf:new Date(Date.UTC(2025,0,1+day)).toISOString(),instrument:'T'+asset,category:['Tech','Health','Energy'][asset%3],labelAvailableAt:new Date(Date.UTC(2025,0,21+day)).toISOString(),features:{momentum_20d:momentum,momentum_60d:momentum*.8,momentum_120d:momentum*.6,quality_score:quality,profitability:quality*.8,leverage_score:-quality*.2,volatility_20d:vol,return_1d:Math.sin(i)*.8,return_5d:Math.cos(i/2),return_20d:momentum,zscore_20d:Math.sin(i/7),volume_zscore:Math.cos(i/9),breakout_20d:Math.sin(i/13),breakout_55d:Math.cos(i/15),value_score:quality*.5,low_volatility:1/vol,peer_residual_z:Math.sin(i/8),spread_zscore:Math.cos(i/8),beta:1+(i%4)*.1,sector_strength:momentum*.2,return_lag_1:Math.sin(i),return_lag_2:Math.sin(i-1),return_lag_3:Math.sin(i-2),return_lag_5:Math.sin(i-4)},targetExcessReturnPct:Math.sin(i/11)*1.2+quality*.4+Math.cos(i/8)*.15});
}
const history=Array.from({length:180},(_,i)=>({asOf:new Date(Date.UTC(2024,0,1+i)).toISOString(),labelAvailableAt:new Date(Date.UTC(2024,0,2+i)).toISOString(),targetExcessReturnPct:Math.sin(i/13)*1.1+Math.cos(i/31)*.4+(i%17===0?-1.2:0)}));
const input={asOf:'2026-01-01T00:00:00.000Z',instrument:'TEST',category:'Tech',features:{momentum_20d:2,momentum_60d:1.8,momentum_120d:1.1,quality_score:.7,profitability:.5,leverage_score:-.2,volatility_20d:1.8,return_1d:.4,return_5d:.8,return_20d:2,zscore_20d:.6,volume_zscore:.8,breakout_20d:1,breakout_55d:.5,value_score:.4,low_volatility:.7,peer_residual_z:-1.2,spread_zscore:-1,beta:1.1,sector_strength:1,return_lag_1:.4,return_lag_2:.3,return_lag_3:.2,return_lag_5:.1},peerFeatures:Array.from({length:11},(_,i)=>({asOf:'2026-01-01T00:00:00.000Z',instrument:'PEER'+i,features:{momentum_20d:i*.2,momentum_60d:i*.15,momentum_120d:i*.1,quality_score:i/10,profitability:i/12,leverage_score:-i/20,volatility_20d:1+i*.1,return_1d:i*.05,return_5d:i*.1,return_20d:i*.2,zscore_20d:i/10,volume_zscore:i/11,breakout_20d:i/8,breakout_55d:i/9,value_score:i/15,low_volatility:1/(1+i*.1),peer_residual_z:i/10,spread_zscore:i/10,beta:1+i*.01,sector_strength:i/10,return_lag_1:i/20,return_lag_2:i/25,return_lag_3:i/30,return_lag_5:i/35}}))};
for(const id of ids){
  const out=fitArenaModel(id,rows,input,{seed:42,targetHistory:history});
  assert.equal(out.modelId,id);
  assert.ok(Number.isFinite(out.expectedExcessReturnPct));
  assert.ok(out.probabilityPositive>=.01&&out.probabilityPositive<=.99);
  assert.ok(out.predictiveStdPct>0);
  assert.ok(out.interval90Pct[0]<out.interval90Pct[1]);
  assert.ok(out.diagnostics.algorithm.length>15);
  if(id==='arima'){const stable=out.diagnostics.regularization.stabilityScaledCoefficients as number[];assert.ok(stable.reduce((sum,v)=>sum+Math.abs(v),0)<=.980001,'AR coefficients satisfy the stability bound');}
  if(id==='kalman_state_space'){assert.ok(Number.isFinite(out.diagnostics.regularization.adaptiveProcessNoise),'Kalman process noise is adaptively estimated');}
}
const permuted=Array.from({length:15},(_,day)=>rows.slice(day*12,(day+1)*12).reverse()).flat();
const catOriginal=fitArenaModel('catboost',rows,input,{seed:42});
const catPermuted=fitArenaModel('catboost',permuted,input,{seed:42});
assert.ok(Math.abs(catOriginal.expectedExcessReturnPct-catPermuted.expectedExcessReturnPct)<1e-6,'ordered CatBoost encodings must not depend on row order within a shared timestamp');
assert.throws(()=>fitArenaModel('cross_sectional_rank',rows,{...input,peerFeatures:undefined}),/same-timestamp peer securities/);
assert.throws(()=>fitArenaModel('hmm_regime',rows,input),/at least 120 chronological return observations/);
assert.throws(()=>fitArenaModel('arima',rows,input,{targetHistory:history.slice(0,3)}),/at least 12/);
assert.throws(()=>fitArenaModel('momentum',rows,{...input,asOf:'2024-01-01T00:00:00.000Z'}),/strictly earlier/);
assert.throws(()=>fitArenaModel('ridge_factor',rows.map(r=>({...r,labelAvailableAt:'2026-02-01T00:00:00.000Z'})),input),/mature after its feature timestamp/);
assert.throws(()=>fitArenaModel('cross_sectional_rank',rows,{...input,peerFeatures:input.peerFeatures!.map(p=>({...p,asOf:'2025-12-31T00:00:00.000Z'}))}),/exact forecast timestamp/);

console.log('Alpha Arena 16 specialized model adapter tests passed.');
