import assert from 'node:assert/strict';
import { ARENA_MODEL_SPECS, fitArenaModel, type ModelTrainingRow } from '../server/quant/arenaModelAdapters';

const ids=ARENA_MODEL_SPECS.map(s=>s.id);
assert.equal(ids.length,16);
assert.equal(new Set(ids).size,16);
assert.ok(ARENA_MODEL_SPECS.every(s=>s.algorithm.length>25&&s.description.length>40&&s.minimumRows>=30));
const rows:ModelTrainingRow[]=[];
for(let i=0;i<180;i++){
  const momentum=Math.sin(i/11)*3+i*.012, quality=Math.cos(i/17), vol=1.2+(i%9)*.13;
  rows.push({asOf:new Date(Date.UTC(2025,0,1+i)).toISOString(),instrument:'T'+(i%12),category:['Tech','Health','Energy'][i%3],features:{momentum_20d:momentum,momentum_60d:momentum*.8,momentum_120d:momentum*.6,quality_score:quality,profitability:quality*.8,leverage_score:-quality*.2,volatility_20d:vol,return_1d:Math.sin(i)*.8,return_5d:Math.cos(i/2),return_20d:momentum,zscore_20d:Math.sin(i/7),volume_zscore:Math.cos(i/9),breakout_20d:Math.sin(i/13),breakout_55d:Math.cos(i/15),value_score:quality*.5,low_volatility:1/vol,peer_residual_z:Math.sin(i/8),spread_zscore:Math.cos(i/8),beta:1+(i%4)*.1,sector_strength:momentum*.2,return_lag_1:Math.sin(i),return_lag_2:Math.sin(i-1),return_lag_3:Math.sin(i-2),return_lag_5:Math.sin(i-4)},targetExcessReturnPct:Math.sin(i/11)*1.2+quality*.4+Math.cos(i/8)*.15});
}
const input={asOf:'2026-01-01T00:00:00.000Z',instrument:'TEST',category:'Tech',features:{momentum_20d:2,momentum_60d:1.8,momentum_120d:1.1,quality_score:.7,profitability:.5,leverage_score:-.2,volatility_20d:1.8,return_1d:.4,return_5d:.8,return_20d:2,zscore_20d:.6,volume_zscore:.8,breakout_20d:1,breakout_55d:.5,value_score:.4,low_volatility:.7,peer_residual_z:-1.2,spread_zscore:-1,beta:1.1,sector_strength:1,return_lag_1:.4,return_lag_2:.3,return_lag_3:.2,return_lag_5:.1}};
for(const id of ids){
  const out=fitArenaModel(id,rows,input,{seed:42,targetHistory:rows.slice(-40).map(r=>r.targetExcessReturnPct)});
  assert.equal(out.modelId,id);
  assert.ok(Number.isFinite(out.expectedExcessReturnPct));
  assert.ok(out.probabilityPositive>=.01&&out.probabilityPositive<=.99);
  assert.ok(out.predictiveStdPct>0);
  assert.ok(out.interval90Pct[0]<out.interval90Pct[1]);
  assert.ok(out.diagnostics.algorithm.length>15);
}
assert.throws(()=>fitArenaModel('arima',rows,input,{targetHistory:[1,2,3]}),/at least 12/);
assert.throws(()=>fitArenaModel('momentum',rows,{...input,asOf:'2024-01-01T00:00:00.000Z'}),/strictly earlier/);
console.log('Alpha Arena 16 specialized model adapter tests passed.');
