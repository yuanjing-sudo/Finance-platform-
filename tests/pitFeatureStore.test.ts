import assert from 'node:assert/strict';
import { validatePITFeatureInput, validatePITLabelInput } from '../server/quant/pitFeatureStore.ts';

const validFeature = {
  permanentId: 'CIK:0000000001',
  ticker: 'TEST',
  featureAvailableAt: '2026-12-26T12:00:00.000Z',
  observedAt: '2026-12-26T12:30:00.000Z',
  sourceIngestedAt: '2026-12-26T12:10:00.000Z',
  sourceRecordId: 'TEST:2026-12-26:live-tech-v2',
  features: { momentum20Pct: 4.2, sector: 'Technology', missingValue: null },
};
validatePITFeatureInput(validFeature);
validatePITLabelInput({
  snapshotId: 'snapshot-1', target: 1,
  labelAvailableAt: '2026-12-26T13:00:00.000Z', sourceRecordId: 'outcome-1',
});
validatePITLabelInput({
  snapshotId: 'snapshot-return-positive', target: 1, realizedExcessReturn: 0.037,
  labelAvailableAt: '2026-12-26T13:00:00.000Z', sourceRecordId: 'outcome-return-positive',
});
validatePITLabelInput({
  snapshotId: 'snapshot-return-negative', target: 0, realizedExcessReturn: -0.021,
  labelAvailableAt: '2026-12-26T13:00:00.000Z', sourceRecordId: 'outcome-return-negative',
});
assert.throws(() => validatePITLabelInput({
  snapshotId: 'snapshot-mismatch', target: 0, realizedExcessReturn: 0.02,
  labelAvailableAt: '2026-12-26T13:00:00.000Z', sourceRecordId: 'outcome-mismatch',
}), /match the sign/);
assert.throws(() => validatePITLabelInput({
  snapshotId: 'snapshot-nan', target: 0, realizedExcessReturn: Number.NaN,
  labelAvailableAt: '2026-12-26T13:00:00.000Z', sourceRecordId: 'outcome-nan',
}), /must be finite/);
assert.throws(() => validatePITFeatureInput({ ...validFeature, features: { flag: true } } as any), /Boolean feature values/);
assert.throws(() => validatePITFeatureInput({ ...validFeature, featureAvailableAt: '2026-12-26' }), /offset-aware/);
assert.throws(() => validatePITFeatureInput({ ...validFeature, featureAvailableAt: '2026-12-26T13:00:00.000Z' }), /cannot follow observedAt/);
assert.throws(() => validatePITFeatureInput({ ...validFeature, sourceIngestedAt: '2026-12-26T13:00:00.000Z' }), /cannot follow observedAt/);
assert.throws(() => validatePITFeatureInput({ ...validFeature, featureAvailableAt: '2026-12-26T12:15:00.000Z', sourceIngestedAt: '2026-12-26T12:10:00.000Z' }), /cannot precede feature availability/);
assert.throws(() => validatePITFeatureInput({ ...validFeature, features: {} }), /1–100/);
assert.throws(() => validatePITLabelInput({
  snapshotId: 'snapshot-1', target: 2 as 0 | 1,
  labelAvailableAt: '2026-12-26T13:00:00.000Z', sourceRecordId: 'outcome-1',
}), /binary 0 or 1/);
console.log('Point-in-time feature-store contract tests passed.');
