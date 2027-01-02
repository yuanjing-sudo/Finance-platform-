import assert from "node:assert/strict";
import { fingerprintCanonicalResearchValue } from "../server/quant/experimentRecorder.ts";

const left = {
  parameters: { lookback: 60, sizing: { maxWeight: 0.1, minWeight: 0.02 } },
  tags: ["nested", "oos"],
};
const right = {
  tags: ["nested", "oos"],
  parameters: { sizing: { minWeight: 0.02, maxWeight: 0.1 }, lookback: 60 },
};
assert.equal(fingerprintCanonicalResearchValue(left), fingerprintCanonicalResearchValue(right));
assert.notEqual(
  fingerprintCanonicalResearchValue({ sequence: [1, 2, 3] }),
  fingerprintCanonicalResearchValue({ sequence: [3, 2, 1] }),
);
assert.notEqual(
  fingerprintCanonicalResearchValue({ metric: 1 }),
  fingerprintCanonicalResearchValue({ metric: 1.000001 }),
);
assert.equal(fingerprintCanonicalResearchValue({ nested: { a: 1, b: 2 } }).length, 64);

console.log("Canonical experiment recorder fingerprint tests passed.");


// Fingerprints must reject values whose JSON serialization is lossy or ambiguous.
assert.throws(() => fingerprintCanonicalResearchValue({ metric: Number.NaN }), /numbers must be finite/);
assert.throws(() => fingerprintCanonicalResearchValue({ metric: Number.POSITIVE_INFINITY }), /numbers must be finite/);
assert.throws(() => fingerprintCanonicalResearchValue({ date: new Date('2026-01-01T00:00:00.000Z') }), /plain JSON objects/);
const circular: Record<string, unknown> = {};
circular.self = circular;
assert.throws(() => fingerprintCanonicalResearchValue(circular), /circular references/);
assert.throws(() => fingerprintCanonicalResearchValue({ nested: [undefined] }), /JSON-compatible/);
console.log("Experiment recorder rejects lossy and non-canonical JSON inputs.");
