import assert from "node:assert/strict";
import { buildModelArenaWeights } from "../server/quant/modelArena.ts";

const cutoff = "2026-12-01T00:00:00.000Z";
function rows(modelId: string, n: number, mode: "good" | "bad" | "duplicate" = "good") {
  return Array.from({ length: n }, (_, i) => {
    const up = i % 2;
    const asOf = new Date(Date.parse("2026-01-01T00:00:00.000Z") + i * 86400000).toISOString();
    const probabilityUp = mode === "bad" ? (up ? 0.05 : 0.95) : (up ? 0.9 : 0.1);
    return { modelId, securityId: "SEC:" + i, asOf, labelAvailableAt: new Date(Date.parse(asOf) + 86400000).toISOString(),
      probabilityUp, baselineProbability: 0.5,
      expectedReturn: mode === "bad" ? (up ? -0.02 : 0.02) : (up ? 0.02 : -0.02),
      realizedUp: up as 0 | 1, realizedReturn: up ? 0.015 : -0.015 };
  });
}
const result = buildModelArenaWeights([
  ...rows("specialist-a", 80),
  ...rows("specialist-b", 80, "bad"),
  ...rows("insufficient", 12),
], { evaluationCutoff: cutoff, minimumObservations: 30, maxWeight: 0.2 });
assert.equal(result.models.length, 3);
assert.ok(result.models.find(x => x.modelId === "specialist-a")!.eligible);
assert.equal(result.models.find(x => x.modelId === "specialist-b")!.eligible, false);
assert.equal(result.models.find(x => x.modelId === "insufficient")!.eligible, false);
assert.ok(result.models.every(x => x.weight <= 0.2 + 1e-10));
assert.ok(result.models.reduce((s, x) => s + x.weight, 0) <= 1 + 1e-8);
assert.equal(result.models.find(x => x.modelId === "specialist-a")!.weight, 0.2);
assert.ok(result.models.find(x => x.modelId === "specialist-a")!.blockLength >= 20);
assert.ok(result.models.find(x => x.modelId === "specialist-a")!.hacStandardError >= 0);

const unmatured = buildModelArenaWeights([
  ...rows("matured", 40),
  { ...rows("matured", 1)[0], asOf: "2026-11-30T00:00:00.000Z", labelAvailableAt: "2026-12-02T00:00:00.000Z" },
], { evaluationCutoff: cutoff, minimumObservations: 30 });
assert.equal(unmatured.models[0].observations, 40);

assert.throws(() => buildModelArenaWeights([
  { ...rows("bad-time", 1)[0], asOf: "2026-01-01T00:00:00" },
], { evaluationCutoff: cutoff }));
assert.throws(() => buildModelArenaWeights([
  ...rows("duplicate", 2),
  ...rows("duplicate", 1),
], { evaluationCutoff: cutoff }));
assert.throws(() => buildModelArenaWeights([
  { ...rows("bad-probability", 1)[0], probabilityUp: 1.5 },
], { evaluationCutoff: cutoff }));
assert.throws(() => buildModelArenaWeights([
  { ...rows("bad-baseline", 1)[0], baselineProbability: -0.1 },
], { evaluationCutoff: cutoff }));

const sameTimestampDifferentSecurities = buildModelArenaWeights([
  ...rows("cross-sectional", 1),
  { ...rows("cross-sectional", 1)[0], securityId: "SEC:OTHER" },
], { evaluationCutoff: cutoff, minimumObservations: 30 });
assert.equal(sameTimestampDifferentSecurities.models[0].observations, 2);

const pseudoReplicatedCrossSection = buildModelArenaWeights(
  Array.from({length:100},(_,i)=>({...rows("one-date",1)[0],securityId:"SEC:"+i})),
  {evaluationCutoff:cutoff,minimumObservations:30},
);
assert.equal(pseudoReplicatedCrossSection.models[0].observations,100);
assert.equal(pseudoReplicatedCrossSection.models[0].distinctDates,1);
assert.equal(pseudoReplicatedCrossSection.models[0].effectiveObservations,1);
assert.equal(pseudoReplicatedCrossSection.models[0].eligible,false);

const noSkill = buildModelArenaWeights(rows("all-bad", 80, "bad"), {
  evaluationCutoff: cutoff, minimumObservations: 30,
});
assert.equal(noSkill.models[0].weight, 0);
assert.ok(noSkill.warnings.length > 0);
console.log("Model Arena governance and weighting tests passed.");
