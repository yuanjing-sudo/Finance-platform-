import assert from 'node:assert/strict';
import { buildResearchEvidenceLedger, normalizeSpecialistAssessment, normalizeResearchDebateReview, RESEARCH_SPECIALISTS, summarizeSpecialistDisagreement, sanitizeEvidenceIds, canonicalResearchJson, researchMemorySha256, verifyResearchMemoryHash } from '../server/engines/agenticResearchEngine.ts';
const ledger = buildResearchEvidenceLedger({ ticker: 'TEST', price: 42, fundamentals: { revenueGrowthYoY: 12 }, news: [{ headline: 'Example headline' }], catalysts: [{ title: 'Earnings' }], analoguesSummary: [{ ticker: 'ABC', fwd60d: 8 }], researchTools: [{ toolId: 'fundamental_quality' }], priorResearch: [{ generatedAt: '2026-12-01T00:00:00Z', investmentCase: 'Old thesis' }] });
assert.ok(ledger.length >= 5);
assert.equal(ledger[0].id, 'E001');
assert.equal(new Set(ledger.map(x => x.id)).size, ledger.length);
assert.ok(ledger.some(x => x.provenance === 'NEWS_FEED'));
assert.ok(ledger.some(x => x.provenance === 'CATALYST_FEED'));
assert.ok(ledger.some(x => x.provenance === 'DETERMINISTIC_RESEARCH_TOOL'));
assert.ok(ledger.some(x => x.provenance === 'RESEARCH_MEMORY'));
assert.equal(RESEARCH_SPECIALISTS.length, 6);
assert.ok(RESEARCH_SPECIALISTS.some(x => x.id === 'BULL_CASE'));
assert.ok(RESEARCH_SPECIALISTS.some(x => x.id === 'BEAR_CASE'));
const allowed = new Set(ledger.map(x => x.id));
const normalized = normalizeSpecialistAssessment({ stance: 'BULLISH', conclusion: 'Positive but conditional.', evidenceIds: [ledger[0].id, 'E999', ledger[0].id], confidence: .7, risks: [' Valuation ', ''], limitations: [] }, RESEARCH_SPECIALISTS[0], allowed);
assert.ok(normalized);
assert.deepEqual(normalized.evidenceIds, [ledger[0].id]);
assert.equal(normalized.confidence, .7);
assert.deepEqual(normalized.risks, ['Valuation']);
assert.equal(normalizeSpecialistAssessment({ stance: 'BULLISH', conclusion: 'Overconfident.', evidenceIds: [ledger[0].id], confidence: 1.7 }, RESEARCH_SPECIALISTS[0], allowed), null);
assert.equal(normalizeSpecialistAssessment({ stance: 'UNKNOWN', conclusion: 'x' }, RESEARCH_SPECIALISTS[0], allowed), null);
const bearish = normalizeSpecialistAssessment({ stance: 'BEARISH', conclusion: 'Downside case.', evidenceIds: [ledger[0].id], confidence: .6 }, RESEARCH_SPECIALISTS[1], allowed)!;
const disagreement = summarizeSpecialistDisagreement([{ ...normalized!, stance: 'BULLISH' }, bearish]);
assert.throws(() => summarizeSpecialistDisagreement([{ ...normalized! }, { ...normalized! }]), /one assessment per registered agent/);
assert.equal(disagreement.status, 'MATERIAL_DISAGREEMENT');
assert.equal(disagreement.split, true);
assert.equal(disagreement.completedAgents, 2);
console.log('Agentic research engine tests passed.');

const debate = normalizeResearchDebateReview({
  bullRebuttal: ['Bull concedes the data is incomplete.'],
  bearRebuttal: ['Bear accepts revenue growth is positive.'],
  judgeFindings: ['Both cases depend on unverified forward assumptions.'],
  unresolvedDisputes: ['The catalyst probability is unknown.'],
  evidenceIds: [ledger[0].id, 'E999'],
}, allowed);
assert.ok(debate);
assert.deepEqual(debate.evidenceIds, [ledger[0].id]);
assert.equal(normalizeResearchDebateReview({ bullRebuttal: [], bearRebuttal: ['x'], judgeFindings: ['y'] }, allowed), null);
assert.equal(normalizeResearchDebateReview({ bullRebuttal: ['x'], bearRebuttal: ['y'], judgeFindings: ['z'], evidenceIds: ['E999'] }, allowed), null);
console.log('Research debate normalization tests passed.');


const oversizedEvidence = buildResearchEvidenceLedger({
  ticker: 'CAP',
  catalysts: Array.from({ length: 300 }, (_, i) => ({ title: 'Catalyst ' + i })),
  news: Array.from({ length: 300 }, (_, i) => ({ headline: 'News ' + i })),
  analoguesSummary: Array.from({ length: 300 }, (_, i) => ({ ticker: 'S' + i, fwd60d: i })),
});
assert.ok(oversizedEvidence.length <= 100);
assert.ok(oversizedEvidence.some(item => item.label === 'Evidence omitted by bounded context limit'));

const manyIds=Array.from({length:100},(_,i)=>'E'+String(i+1).padStart(3,'0'));
const cappedIds=sanitizeEvidenceIds(manyIds,new Set(manyIds));
assert.equal(cappedIds.length,20);


const canonicalA = { z: 3, nested: { b: 2, a: 1 }, a: 1 };
const canonicalB = { a: 1, nested: { a: 1, b: 2 }, z: 3 };
assert.equal(canonicalResearchJson(canonicalA), canonicalResearchJson(canonicalB));
const memoryReport = { ticker: 'AAPL', question: 'What changed?', confidence: 'Moderate', nested: { z: 1, a: 2 } };
const memoryHash = researchMemorySha256(memoryReport);
assert.equal(verifyResearchMemoryHash({ report_json: memoryReport, content_sha256: memoryHash, content_hash_version: 2 }), true);
assert.equal(verifyResearchMemoryHash({ report_json: memoryReport, content_sha256: memoryHash, content_hash_version: 1 }), false);
assert.equal(verifyResearchMemoryHash({ report_json: { ...memoryReport, confidence: 'High' }, content_sha256: memoryHash, content_hash_version: 2 }), false);
const cyclic: Record<string, unknown> = {}; cyclic.self = cyclic;
assert.throws(() => canonicalResearchJson(cyclic), /cannot contain cycles/);

assert.equal(verifyResearchMemoryHash({ report_json: ['not','a','report'], content_sha256: researchMemorySha256(['not','a','report']), content_hash_version: 2 }), false);
