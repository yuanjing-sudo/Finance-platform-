import assert from "node:assert/strict";
import { calculateLiquidityRisk, calculateRegimeConditionalTailRisk } from "../server/quant/advancedRisk.ts";

const regimes = Array.from({ length: 80 }, (_, i) => ({
  time: new Date(Date.UTC(2025, 0, 1 + i)).toISOString(),
  value: i % 10 === 0 ? -0.08 : 0.01,
  regime: i < 40 ? "CALM" : "STRESS",
}));
const tail = calculateRegimeConditionalTailRisk(regimes, [0.95], 20);
assert.equal(tail.regimeCount, 2);
assert.equal(tail.regimes.every(x => x.status === "AVAILABLE"), true);
assert.ok(tail.regimes.every(x => x.varAndExpectedShortfall[0].empiricalExpectedShortfallLossPct >= 0));
assert.throws(() => calculateRegimeConditionalTailRisk(regimes.map((x, i) => ({ ...x, time: new Date(Date.UTC(2025,0,1+Math.floor(i/2))).toISOString() }))));
const sparse = calculateRegimeConditionalTailRisk([
  ...regimes.slice(0, 60),
  ...Array.from({length: 20}, (_,i)=>({time:new Date(Date.UTC(2025,4,1+i)).toISOString(),value:0.01,regime:"RARE"})),
], [0.95], 30);
assert.equal(sparse.regimes.find(x=>x.regime==="RARE")?.status, "INSUFFICIENT_SAMPLE");

const liquidity = calculateLiquidityRisk([{
  symbol: "TEST", currency: "USD", marketValue: 1_000_000, averageDailyDollarVolume: 2_000_000,
  dailyVolatilityPct: 3, quotedSpreadBps: 20, maxParticipationPct: 10, stressedGapPct: 12,
}]);
assert.equal(liquidity.positions[0].estimatedLiquidationDays, 5);
assert.equal(liquidity.positions[0].estimatedOneDayFillRatioPct, 20);
assert.equal(liquidity.positions[0].estimatedUnfilledNotionalAfterOneDay, 800_000);
assert.ok(liquidity.portfolio.totalEstimatedOneWayCost > 0);
assert.equal(liquidity.portfolio.totalStressedGapLoss, 120_000);
assert.throws(() => calculateLiquidityRisk([{symbol:"X",currency:"USD",marketValue:1,averageDailyDollarVolume:0,dailyVolatilityPct:1,quotedSpreadBps:1,maxParticipationPct:10,stressedGapPct:1}]));
assert.throws(() => calculateLiquidityRisk([{symbol:"Y",currency:"USD",marketValue:1e308,averageDailyDollarVolume:1e-308,dailyVolatilityPct:1,quotedSpreadBps:1,maxParticipationPct:10,stressedGapPct:1}]));
console.log("Advanced risk tests passed.");
