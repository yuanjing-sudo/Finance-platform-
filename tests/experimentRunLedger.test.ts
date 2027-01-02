import assert from 'node:assert/strict';
import {
  canonicalizeExperimentValue, serializeExperimentValue, fingerprintExperimentValue,
  isValidExperimentTimestamp, computeExperimentRunHashes, verifyExperimentRunIntegrity,
} from '../server/quant/experimentRunLedger.ts';

assert.equal(isValidExperimentTimestamp('2027-02-28T23:59:59Z'), true);
assert.equal(isValidExperimentTimestamp('2027-02-28T23:59:59+08:00'), true);
assert.equal(isValidExperimentTimestamp('2027-02-28T23:59:59'), false);
assert.equal(isValidExperimentTimestamp('2027-02-28T23:59:59+14:30'), false);
assert.equal(isValidExperimentTimestamp('2027-02-31T23:59:59Z'), false);
assert.equal(isValidExperimentTimestamp('2027-13-01T00:00:00Z'), false);

const first = { z: 1, nested: { b: 2, a: 1 }, a: 3 };
const second = { a: 3, nested: { a: 1, b: 2 }, z: 1 };
assert.equal(serializeExperimentValue(first), serializeExperimentValue(second));
assert.equal(fingerprintExperimentValue(first), fingerprintExperimentValue(second));
assert.notEqual(fingerprintExperimentValue([1, 2]), fingerprintExperimentValue([2, 1]));

const hostile = JSON.parse('{"__proto__":{"polluted":true},"safe":1}');
const canonical = canonicalizeExperimentValue(hostile) as Record<string, unknown>;
assert.equal(Object.prototype.hasOwnProperty.call(canonical, '__proto__'), true);
assert.equal((Object.prototype as { polluted?: boolean }).polluted, undefined);

let deep: unknown = 1;
for (let i = 0; i < 34; i++) deep = { nested: deep };
assert.throws(() => serializeExperimentValue(deep), /depth\/node limits/);
assert.throws(() => serializeExperimentValue({ n: Number.NaN }), /finite/);

const input = {
  dataFingerprints: [{ datasetId: 'fixture', source: 'CI', sha256: 'a'.repeat(64), asOf: '2027-01-01T00:00:00Z' }],
  parameters: { lookback: 20 }, tags: ['test'], status: 'COMPLETED',
  startedAt: '2027-01-01T00:00:00+08:00', finishedAt: '2027-01-01T00:01:00+08:00',
  codeRevision: 'abcdef1234567', metrics: { sharpe: .5 }, artifacts: [], warnings: [], summary: 'fixture',
};
const hashes = computeExperimentRunHashes(input);
const row = {
  data_manifest_sha256: hashes.dataManifestSha256,
  config_sha256: hashes.configSha256,
  result_sha256: hashes.resultSha256,
  hash_version: 2, data_fingerprints_json: input.dataFingerprints,
  parameters_json: input.parameters, tags_json: input.tags, status: input.status,
  started_at: new Date(input.startedAt), finished_at: new Date(input.finishedAt),
  code_revision: input.codeRevision, metrics_json: input.metrics, artifacts_json: input.artifacts,
  warnings_json: input.warnings, summary: input.summary,
};
assert.equal(verifyExperimentRunIntegrity(row), true);
assert.equal(verifyExperimentRunIntegrity({ ...row, metrics_json: { sharpe: .7 } }), false);
assert.equal(verifyExperimentRunIntegrity({ ...row, hash_version: 1 }), false);
console.log('Experiment run canonical hashing and integrity tests passed.');
