import assert from 'node:assert/strict';
import type { BacktestRequest } from '../src/types/terminal.ts';
import { runEventDrivenBacktest } from '../server/engines/backtestEngine.ts';

const params: BacktestRequest = {
  name: 'Event-driven integrity regression',
  minSetupScore: 0,
  minRelVolume: 0,
  minRs3m: -100,
  requireBullishTrend: false,
  holdingPeriodDays: 12,
  stopLossPct: 8,
  takeProfitPct: 18,
  transactionCostBps: 5,
  slippageBps: 3,
  trainSplitPct: 70,
  maxPositions: 5,
};
const result = runEventDrivenBacktest(params);
assert.ok(result.equityCurve.length > 100, 'Backtest should produce a full daily NAV path.');
assert.ok(result.equityCurve.some(point => point.sample === 'In-Sample'));
assert.ok(result.equityCurve.some(point => point.sample === 'Out-of-Sample'));
assert.ok(result.integrityChecks.some(check => check.includes('t-1 close')));
assert.ok(result.integrityChecks.some(check => check.includes('per side')));
assert.ok(result.equityCurve.every(point => Number.isFinite(point.strategy) && Number.isFinite(point.drawdown)));
assert.ok(result.trades.every(trade => Number.isFinite(trade.netReturnPct)));

const firstOutOfSample = result.equityCurve.find(point => point.sample === 'Out-of-Sample');
assert.ok(firstOutOfSample);
for (const trade of result.trades) {
  if (trade.sample === 'In-Sample') {
    assert.ok(trade.exitDate <= firstOutOfSample.date, 'In-sample holdings must be liquidated at the split boundary.');
  } else {
    assert.ok(trade.entryDate >= firstOutOfSample.date, 'Out-of-sample trades must not inherit in-sample positions.');
  }
}

const noFriction = runEventDrivenBacktest({ ...params, transactionCostBps: 0, slippageBps: 0 });
const highFriction = runEventDrivenBacktest({ ...params, transactionCostBps: 30, slippageBps: 30 });
assert.ok(highFriction.totalReturnPct <= noFriction.totalReturnPct + 1e-9, 'Higher execution friction must not improve realised strategy return.');

console.log('✓ Event-driven next-open execution, split-boundary purge, marked-to-market NAV and transaction-cost tests passed.');
