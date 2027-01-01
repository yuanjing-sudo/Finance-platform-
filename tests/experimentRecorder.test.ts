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
