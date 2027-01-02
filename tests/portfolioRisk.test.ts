import assert from "node:assert/strict";
import { calculatePortfolioRisk } from "../server/quant/portfolioRisk.ts";
const a=Array.from({length:120},(_,i)=>Math.sin(i*.31)*.012+(i%17===0?-.025:.0005));
const b=Array.from({length:120},(_,i)=>a[i]*.65+Math.cos(i*.19)*.009);
const result=calculatePortfolioRisk([
 {symbol:"AAA",weight:.6,returns:a},{symbol:"BBB",weight:.4,returns:b},
],{periodsPerYear:252,covarianceShrinkage:.15,stressScenarios:[{name:"risk-off",assetShocks:{AAA:-.2,BBB:-.1}}]});
assert.equal(result.observations,120);assert.ok(result.annualizedVolatilityPct>0);assert.ok(result.ewmaAnnualizedVolatilityPct>0);
assert.ok(result.historicalCVaRPct>=result.historicalVaRPct);assert.equal(result.correlationMatrix.values[0][0],1);
assert.equal(result.stressResults[0].portfolioReturnPct,-16);
assert.ok(Math.abs(result.assets.reduce((s,x)=>s+x.componentRiskPct,0)-100)<1e-8);
assert.throws(()=>calculatePortfolioRisk([{symbol:"A",weight:1,returns:a},{symbol:"A",weight:1,returns:b}],{periodsPerYear:252}));
console.log("✓ Portfolio risk engine tests passed.");


// EWMA uses a 20-observation warm-up and each later return exactly once.
const shortHistory=Array.from({length:30},(_,i)=>i<20?0.01:0.02);
const shortRisk=calculatePortfolioRisk([{symbol:"EWMA",weight:1,returns:shortHistory}],{periodsPerYear:252,ewmaLambda:0.9});
let expectedEwma=0.01**2;
for(let i=20;i<30;i++)expectedEwma=0.9*expectedEwma+0.1*shortHistory[i]**2;
assert.ok(Math.abs(shortRisk.ewmaAnnualizedVolatilityPct-Math.sqrt(expectedEwma*252)*100)<1e-10);
assert.throws(()=>calculatePortfolioRisk([{symbol:"AAA",weight:1,returns:a}],{periodsPerYear:252,stressScenarios:[{name:"bad",assetShocks:{MISSING:-0.2}}]}),/unknown asset or invalid shock/);
assert.throws(()=>calculatePortfolioRisk([{symbol:"AAA",weight:1,returns:a}],{periodsPerYear:252,stressScenarios:[{name:"bad",assetShocks:{AAA:NaN}}]}),/unknown asset or invalid shock/);
assert.throws(()=>calculatePortfolioRisk([{symbol:"AAA",weight:1,returns:a}],{periodsPerYear:252,stressScenarios:[{name:"same",assetShocks:{}},{name:"SAME",assetShocks:{}}]}),/unique names/);
console.log("Portfolio risk EWMA warm-up and stress-input validation tests passed.");
