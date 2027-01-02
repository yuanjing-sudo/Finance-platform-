import assert from 'node:assert/strict';
import { buildFmpPITFeatureValues } from '../server/data/fmpPITIngestion.ts';

const asOf = '2026-06-30T20:00:00.000Z';
const annualCurrent = [
  { date: '2027-12-31', revenueAvg: 1200, revenueLow: 1100, revenueHigh: 1300,
    epsAvg: 4.2, numAnalystsRevenue: 12, numAnalystsEps: 10 },
  { date: '2028-12-31', revenueAvg: 1400, epsAvg: 5.1 },
];
const annualPrior = [
  { date: '2027-12-31', revenueAvg: 1100, epsAvg: 4.0 },
];
const quarterly = [
  { date: '2026-09-30', epsAvg: 1.15 },
];
const calendar = [
  { symbol: 'TEST', date: '2026-06-20', epsEstimated: 1.0 },
  { symbol: 'TEST', date: '2026-07-28', epsEstimated: 1.2, revenueEstimated: 450000000 },
];
const features = buildFmpPITFeatureValues({
  annualCurrent, annualPrior, quarterlyCurrent: quarterly, calendarCurrent: calendar, asOf,
});
assert.equal(features.fmpAnalystEstimatesAvailable, 1);
assert.equal(features.fmpForwardRevenueConsensus, 1200);
assert.equal(features.fmpForwardEpsConsensus, 4.2);
assert.ok(Math.abs(Number(features.fmpForwardRevenueRevision) - (1200 / 1100 - 1)) < 1e-12);
assert.ok(Math.abs(Number(features.fmpForwardEpsRevision) - (4.2 / 4.0 - 1)) < 1e-12);
assert.equal(features.fmpAnalystCount, 12);
assert.ok(Math.abs(Number(features.fmpRevenueEstimateDispersionPct) - (200 / 1200 * 100)) < 1e-12);
assert.equal(features.fmpNextQuarterEpsConsensus, 1.15);
assert.equal(features.fmpNextEarningsDate, '2026-07-28');
assert.equal(features.fmpCatalystType, 'EARNINGS');
assert.equal(features.fmpNextEarningsDateStatus, 'VENDOR_CALENDAR_NOT_CONFIRMED');
assert.equal(features.fmpCalendarEpsEstimate, 1.2);
assert.equal(features.fmpCalendarRevenueEstimate, 450000000);
assert.ok(Number(features.fmpDaysToNextEarnings) > 0);

const empty = buildFmpPITFeatureValues({ asOf, annualCurrent: [], calendarCurrent: [
  { symbol: 'TEST', date: '2026-06-01' },
] });
assert.equal(empty.fmpAnalystEstimatesAvailable, 0);
assert.equal(empty.fmpForwardRevenueConsensus, null);
assert.equal(empty.fmpNextEarningsDate, null);
console.log('FMP prospective PIT feature tests passed.');
