import assert from "node:assert/strict";
import { normalizeMultiAssetReturnsToBaseCurrency } from "../server/quant/multiAssetResearch.ts";

const time=(i:number)=>new Date(Date.UTC(2025,0,1+i)).toISOString();
const fx=Array.from({length:62},(_,i)=>({time:time(i),basePerLocal:1.1+i*.001,availableAt:time(i),ingestedAt:time(i)}));
const local=Array.from({length:61},(_,i)=>({time:time(i+1),return:.002+(i%5)*.0001,availableAt:time(i+1),ingestedAt:time(i+1)}));
const usd=Array.from({length:61},(_,i)=>({time:time(i+1),return:.001+(i%3)*.0001,availableAt:time(i+1),ingestedAt:time(i+1)}));
const input={
  baseCurrency:"USD",evaluationAsOf:time(100),periodsPerYear:252,minimumCommonObservations:60,
  assets:[{symbol:"USD_A",currency:"USD",observations:usd},{symbol:"EUR_A",currency:"EUR",observations:local}],
  fxRates:[{currency:"EUR",observations:fx}],
};
const result=normalizeMultiAssetReturnsToBaseCurrency(input);
assert.equal(result.commonObservations,60);
assert.equal(result.assets.length,2);
assert.equal(result.fxDecomposition[0].meanFXReturnPct,0);
const expected=(1+local[1].return)*(fx[2].basePerLocal/fx[1].basePerLocal)-1;
assert.ok(Math.abs(result.assets[1].returns[0]-expected)<1e-12);
assert.ok(Math.abs(Number(result.alignedReturns[0].EUR_A)-expected)<1e-12);
assert.equal(result.quoteConvention,"basePerLocal = units of base currency for one unit of local currency");
assert.ok(result.annualizedCovariance.every(row=>row.every(Number.isFinite)));
assert.throws(()=>normalizeMultiAssetReturnsToBaseCurrency({...input,fxRates:[]}),/Missing explicit FX series/);
const lateFx=structuredClone(input);
lateFx.fxRates[0].observations[5].ingestedAt=time(101);
assert.throws(()=>normalizeMultiAssetReturnsToBaseCurrency(lateFx),/not matured/);
const missingFx=structuredClone(input);
missingFx.minimumCommonObservations=50;
missingFx.fxRates[0].observations=missingFx.fxRates[0].observations.filter((_,i)=>i!==10);
const sparse=normalizeMultiAssetReturnsToBaseCurrency(missingFx);
assert.equal(sparse.commonObservations,58);
assert.ok(sparse.diagnostics.excludedObservations.EUR_A.missingFx>=2);
const reversed=structuredClone(input);
reversed.assets[0].observations.reverse();
assert.throws(()=>normalizeMultiAssetReturnsToBaseCurrency(reversed),/strictly chronological/);
const baseOnly=normalizeMultiAssetReturnsToBaseCurrency({...input,assets:input.assets.map(a=>({...a,currency:"USD"})),fxRates:[]});
assert.equal(baseOnly.commonObservations,60);
console.log("✓ Point-in-time multi-asset FX normalization tests passed.");
