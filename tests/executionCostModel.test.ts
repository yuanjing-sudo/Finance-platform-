import assert from "node:assert/strict";
import {
  estimateExecutionCost,
  estimateFixedFrictionBps,
  estimateOrderCapacity,
  estimateSquareRootImpactBps,
  estimateMultiDayLiquidationCost,
} from "../server/quant/executionCostModel.ts";

const capacity = estimateOrderCapacity({
  orderNotional: 1_000_000,
  averageDailyDollarVolume: 2_000_000,
  maxParticipationPct: 10,
});
assert.equal(capacity.maximumDailyFillNotional, 200_000);
assert.equal(capacity.estimatedOneDayFillNotional, 200_000);
assert.equal(capacity.estimatedUnfilledNotional, 800_000);
assert.equal(capacity.oneDayFillRatioPct, 20);
assert.equal(capacity.estimatedLiquidationDays, 5);

const fullyFillable = estimateOrderCapacity({
  orderNotional: 100_000,
  averageDailyDollarVolume: 2_000_000,
  maxParticipationPct: 10,
});
assert.equal(fullyFillable.estimatedOneDayFillNotional, 100_000);
assert.equal(fullyFillable.estimatedUnfilledNotional, 0);
assert.equal(fullyFillable.oneDayFillRatioPct, 100);
assert.equal(fullyFillable.estimatedLiquidationDays, 0.5);

const impact = estimateSquareRootImpactBps(0.02, 0.1, 0.75);
assert.ok(Math.abs(impact - 47.4341649025) < 1e-8);
const costs = estimateExecutionCost({
  filledNotional: 1_000_000,
  quotedSpreadBps: 20,
  commissionBpsPerSide: 1.5,
  fixedSlippageBps: 3,
  dailyVolatilityDecimal: 0.02,
  participationRate: 0.1,
  impactCoefficient: 0.75,
});
assert.equal(costs.spreadCostBps, 10);
assert.equal(costs.commissionCostBps, 1.5);
assert.equal(costs.fixedSlippageCostBps, 3);
assert.ok(Math.abs(costs.totalOneWayCostBps - (14.5 + impact)) < 1e-10);
assert.ok(Math.abs(costs.estimatedOneWayCost - costs.filledNotional * costs.totalOneWayCostBps / 10000) < 1e-8);
assert.equal(estimateFixedFrictionBps(5, 7), 12);
assert.equal(estimateExecutionCost({ filledNotional: 1000 }).totalOneWayCostBps, 0);

assert.throws(() => estimateOrderCapacity({ orderNotional: 0, averageDailyDollarVolume: 1, maxParticipationPct: 10 }));
assert.throws(() => estimateOrderCapacity({ orderNotional: 1, averageDailyDollarVolume: 0, maxParticipationPct: 10 }));
assert.throws(() => estimateOrderCapacity({ orderNotional: 1, averageDailyDollarVolume: 1, maxParticipationPct: 51 }));
assert.throws(() => estimateSquareRootImpactBps(-0.01, 0.1));
assert.throws(() => estimateSquareRootImpactBps(0.01, -0.1));
assert.throws(() => estimateExecutionCost({ filledNotional: 1000, quotedSpreadBps: -1 }));
assert.throws(() => estimateFixedFrictionBps(1, -1));

console.log("Shared execution model tests passed.");

const multiDayExit = estimateMultiDayLiquidationCost({
  orderNotional: 1_100_000, averageDailyDollarVolume: 2_000_000, maxParticipationPct: 10,
  dailyVolatilityDecimal: .02, commissionBpsPerSide: 1.5, fixedSlippageBpsPerSide: 3, impactCoefficient: .75,
});
assert.equal(multiDayExit.estimatedLiquidationDays, 5.5);
assert.equal(multiDayExit.estimatedLiquidationSessions, 6);
assert.ok(multiDayExit.estimatedOneWayCost > 0);
assert.throws(() => estimateSquareRootImpactBps(.02, .51), /supported finite range/);
assert.throws(() => estimateSquareRootImpactBps(.02, 1), /supported finite range/);
