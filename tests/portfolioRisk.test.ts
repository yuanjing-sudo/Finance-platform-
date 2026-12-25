import assert from "node:assert/strict";
import { calculatePortfolioRisk } from "../server/quant/portfolioRisk.ts";

const a = Array.from({length:120},(_,i)=>Math.sin(i*0.31)*0.012 + (i%17===0?-0.025:0.0005));
const b = Array.from({length:120},(_,i)=>a[i]*0.65 + Math.cos(i*0.19)*0.009);
const result = calculatePortfolioRisk([
 {symbol:"AAA",weight:0.6,returns:a},
 {symbol:"BBB",weight:0.4,returns:b},
],{periodsPerYear:252,covarianceShrinkage:0.15,stressScenarios:[{name:"risk-off",assetShocks:{AAA:-0.2,BBB:-0.1}}]});
assert.equal(result.observations,120);
assert.ok(result.annualizedVolatilityPct>0);
assert.ok(result.ewmaAnnualizedVolatilityPct>0);
assert.ok(result.historicalCVaRPct>=result.historicalVaRPct);
assert.equal(result.correlationMatrix.values[0][0],1);
assert.equal(result.stressResults[0].portfolioReturnPct,-16);
assert.ok(Math.abs(result.assets.reduce((s,x)=>s+x.componentRiskPct,0)-100)<1e-8);
assert.throws(()=>calculatePortfolioRisk([{symbol:"A",weight:1,returns:a},{symbol:"A",weight:1,returns:b}],{periodsPerYear:252}));
console.log("✓ Portfolio risk engine tests passed.");
