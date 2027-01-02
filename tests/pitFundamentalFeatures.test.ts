import assert from 'node:assert/strict';
import { buildPITFundamentalFeatures } from '../server/quant/pitFundamentalFeatures.ts';

const observedAt = '2026-06-30T20:00:00.000Z';
const vintage = {
  vendor: 'LicensedProvider', datasetId: 'fundamentals-v1',
  sourceRecordId: 'fundamentals:2026Q1:issuer-1',
  availableAt: '2026-05-01T12:00:00.000Z',
  sourceIngestedAt: '2026-05-01T12:05:00.000Z',
};
const row = buildPITFundamentalFeatures({
  permanentId: 'CIK:0000000001', ticker: 'TEST', observedAt,
  fundamentals: { ...vintage, values: {
    marketCap: 1000, enterpriseValue: 1200, price: 20, revenueTtm: 500,
    priorRevenueTtm: 400, grossProfitTtm: 250, operatingIncomeTtm: 50,
    netIncomeTtm: 40, freeCashFlowTtm: 30, totalDebt: 100,
    cashAndEquivalents: 20, dilutedShares: 50, epsDiluted: 0.8, bookValuePerShare: 5,
  } },
  estimates: { ...vintage, datasetId: 'estimates-v1', sourceRecordId: 'estimates:2026-06-29', values: {
    revenueConsensus: 520, revenueConsensus30dAgo: 500, epsConsensus: 0.9,
    epsConsensus30dAgo: 0.85, targetPriceMean: 25, targetPriceMean30dAgo: 24,
    estimateCount: 12, estimateDispersionPct: 8,
  } },
  guidance: { ...vintage, datasetId: 'guidance-v1', sourceRecordId: 'guidance:2026-05-10', values: {
    revenueGuidanceMidpoint: 530, priorRevenueGuidanceMidpoint: 510,
    epsGuidanceMidpoint: 0.92, priorEpsGuidanceMidpoint: 0.88,
  } },
  catalyst: { ...vintage, datasetId: 'catalyst-v1', sourceRecordId: 'catalyst:2026-07-20', values: {
    nextEarningsDate: '2026-07-20T20:00:00.000Z', nextKnownCatalystDate: '2026-08-15T20:00:00.000Z',
    catalystType: 'earnings', catalystSeverity: 2,
  } },
});
assert.equal(row.observedAt, observedAt);
assert.equal(row.features.revenueGrowthTtm, 0.25);
assert.equal(row.features.grossMarginTtm, 0.5);
assert.equal(row.features.enterpriseValueToRevenue, 2.4);
assert.equal(row.features.analystEpsRevision30d, 0.9 / 0.85 - 1);
assert.equal(row.features.hasGuidance, 1);
assert.equal(row.features.catalystType, 'earnings');
assert.ok(typeof row.sourceRecordId === 'string' && row.sourceRecordId.length > 0);
assert.equal(row.sourceRecordId.length, 'pit-fundamental:'.length + 64);
assert.equal(row.features.fundamentalsVendor, 'LicensedProvider');
assert.equal(row.features.fundamentalsDatasetId, 'fundamentals-v1');
assert.equal(row.features.fundamentalsSourceRecordId, 'fundamentals:2026Q1:issuer-1');
assert.equal(row.features.estimatesDatasetId, 'estimates-v1');
assert.equal(row.features.guidanceSourceRecordId, 'guidance:2026-05-10');
assert.equal(row.features.catalystAvailableAt, vintage.availableAt);

const futureOnly = buildPITFundamentalFeatures({
  permanentId: 'CIK:0000000002', ticker: 'FUTR', observedAt,
  fundamentals: { ...vintage, availableAt: '2026-07-01T00:00:00.000Z', sourceIngestedAt: '2026-07-01T00:00:00.000Z', values: { revenueTtm: 10 } },
  estimates: { ...vintage, values: { epsConsensus: 1 } },
});
assert.equal(futureOnly.features.hasFundamentals, 0);
assert.equal(futureOnly.features.hasAnalystEstimates, 1);
assert.equal(futureOnly.features.fundamentalsSourceRecordId, null);
assert.throws(() => buildPITFundamentalFeatures({
  permanentId: 'CIK:0000000003', ticker: 'NONE', observedAt,
  fundamentals: { ...vintage, availableAt: '2026-07-01T00:00:00.000Z', sourceIngestedAt: '2026-07-01T00:00:00.000Z', values: { revenueTtm: 1 } },
}), /At least one source vintage/);
assert.throws(() => buildPITFundamentalFeatures({
  permanentId: 'CIK:0000000004', ticker: 'BAD', observedAt,
  fundamentals: { ...vintage, values: { revenueTtm: Number.NaN } },
}), /must be finite/);
assert.throws(() => buildPITFundamentalFeatures({
  permanentId: 'CIK:0000000005', ticker: 'TIME', observedAt,
  fundamentals: { ...vintage, sourceIngestedAt: '2026-05-01T11:00:00.000Z', values: { revenueTtm: 1 } },
}), /cannot precede vendor availability/);
console.log('Point-in-time multi-domain feature tests passed.');

assert.throws(() => buildPITFundamentalFeatures({
  permanentId: 'CIK:0000000005', ticker: 'BADVINTAGE', observedAt,
  fundamentals: { ...vintage, availableAt: '2026-07-01T00:00:00.000Z', sourceIngestedAt: '2026-06-30T00:00:00.000Z', values: { revenueTtm: 1 } },
}), /cannot precede vendor availability/);
