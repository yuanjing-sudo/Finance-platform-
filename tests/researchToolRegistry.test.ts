import assert from 'node:assert/strict';
import { buildResearchEvidenceLedger, normalizeSpecialistAssessment, RESEARCH_SPECIALISTS, summarizeSpecialistDisagreement } from '../server/engines/agenticResearchEngine.ts';
const ledger = buildResearchEvidenceLedger({ ticker: 'TEST', price: 42, fundamentals: { revenueGrowthYoY: 12 }, news: [{ headline: 'Example headline' }], catalysts: [{ title: 'Earnings' }], analoguesSummary: [{ ticker: 'ABC', fwd60d: 8 }] });
assert.ok(ledger.length >= 5);
assert.equal(ledger[0].id, 'E001');
assert.equal(new Set(ledger.map(x => x.id)).size, ledger.length);
assert.ok(ledger.some(x => x.provenance === 'NEWS_FEED'));
assert.ok(ledger.some(x => x.provenance === 'CATALYST_FEED'));
const allowed = new Set(ledger.map(x => x.id));
const normalized = normalizeSpecialistAssessment({ stance: 'BULLISH', conclusion: 'Positive but conditional.', evidenceIds: [ledger[0].id, 'E999', ledger[0].id], confidence: 0.7, risks: ['Valuation'], limitations: [] }, RESEARCH_SPECIALISTS[0], allowed);
assert.ok(normalized);
assert.deepEqual(normalized.evidenceIds, [ledger[0].id]);
assert.equal(normalized.confidence, 0.7);
assert.equal(normalizeSpecialistAssessment({ stance: 'BULLISH', conclusion: 'Out-of-range confidence must be rejected.', evidenceIds: [ledger[0].id], confidence: 1.7 }, RESEARCH_SPECIALISTS[0], allowed), null);
assert.equal(normalizeSpecialistAssessment({ stance: 'UNKNOWN', conclusion: 'x' }, RESEARCH_SPECIALISTS[0], allowed), null);
const bearish = normalizeSpecialistAssessment({ stance: 'BEARISH', conclusion: 'Independent downside assessment.', evidenceIds: [ledger[0].id], confidence: 0.6 }, RESEARCH_SPECIALISTS[1], allowed)!;
const disagreement = summarizeSpecialistDisagreement([{ ...normalized!, stance: 'BULLISH' }, bearish]);
assert.equal(disagreement.status, 'MATERIAL_DISAGREEMENT');
assert.equal(disagreement.split, true);
assert.equal(disagreement.completedAgents, 2);
console.log('Agentic research engine tests passed.');

import { runResearchTools, selectResearchTools, listResearchToolIds } from '../server/engines/researchToolRegistry.ts';
const packet = {
  fundamentals: { revenueGrowthYoY: -4, operatingMargin: -2, fcfMargin: -8, revenueAcceleration: -3, dilutionRisk: 'High' },
  technicals: { trend: 'UP' }, technicalDeepDive: { barCount: 120 },
  earlyMove: { score: 70 }, catalysts: [{ title: 'Earnings', date: '2027-02-01', daysAway: 20 }],
  newsEvidence: { staleCount: 1 }, news: [{ headline: 'Headline' }],
  structure: { avgDollarVolumeM: 2, shortInterestPct: 25 },
  marketRegime: { primaryRegime: 'RISK_ON' },
  analoguesSummary: [{ fwd60d: 10 }, { fwd60d: -2 }, { fwd60d: 6 }],
  competitors: ['A', 'B'], sector: 'Technology', industry: 'Software',
};
const selected = selectResearchTools(['fundamentals', 'catalysts', 'fundamentals']);
assert.ok(selected.length >= 2);
assert.equal(new Set(selected.map(x => x.id)).size, selected.length);
const fundamentalTool = runResearchTools(packet, ['fundamentals']).find(x => x.toolId === 'fundamental_quality');
assert.ok(fundamentalTool);
assert.deepEqual(fundamentalTool.result.deterministicFlags, [
  'Negative reported revenue growth', 'Negative operating margin', 'Negative free-cash-flow margin',
  'Revenue growth deceleration', 'Platform labels dilution risk as high',
]);
const riskTool = runResearchTools(packet, ['structure']).find(x => x.toolId === 'balance_sheet_positioning');
assert.ok(riskTool);
assert.deepEqual(riskTool.result.liquidityFlags, [
  'Low average dollar volume relative to a $5m heuristic screen',
  'Elevated short interest relative to a 20% heuristic screen',
]);
const analogueTool = runResearchTools(packet, ['analoguesSummary']).find(x => x.toolId === 'historical_analogue_review');
assert.ok(analogueTool);
assert.equal(analogueTool.result.sampleCount, 3);
assert.equal(analogueTool.result.medianForwardReturnPct, 6);
assert.equal(listResearchToolIds().length, 7);
assert.equal(runResearchTools(packet, ['unknown-focus']).length, 0);
console.log('Research tool registry tests passed.');


const oversizedTools = runResearchTools({
  catalysts: Array.from({ length: 100 }, (_, i) => ({ title: 'Event ' + i, date: '2027-01-01' })),
  analoguesSummary: Array.from({ length: 100 }, (_, i) => ({ fwd60d: i - 50 })),
}, ['catalysts', 'analoguesSummary']);
const catalystSummary = oversizedTools.find(item => item.toolId === 'catalyst_calendar')!;
const analogueSummary = oversizedTools.find(item => item.toolId === 'historical_analogue_review')!;
assert.equal((catalystSummary.result.catalysts as unknown[]).length, 50);
assert.equal(catalystSummary.result.omittedCatalystCount, 50);
assert.equal(analogueSummary.result.sampleCount, 50);
assert.equal(analogueSummary.result.sourceSampleCount, 100);
assert.equal(analogueSummary.result.omittedCount, 50);


const invalidCatalystTool = runResearchTools({
  catalysts: [{ title: 'Impossible event', date: '2027-02-31' }, { title: 'Valid event', date: '2027-02-28' }],
}, ['catalysts']).find(x => x.toolId === 'catalyst_calendar')!;
assert.equal(invalidCatalystTool.result.datedCatalystCount, 1);
assert.equal((invalidCatalystTool.result.catalysts as Array<Record<string, unknown>>)[0].date, null);
assert.equal((invalidCatalystTool.result.catalysts as Array<Record<string, unknown>>)[0].dateStatus, 'INVALID_OR_MISSING_DATE');
assert.throws(() => selectResearchTools(['fundamentals'], Number.NaN), /maxTools must be an integer/);
assert.throws(() => selectResearchTools(null as unknown as string[]), /focus keys must be an array/);
const bounded = runResearchTools({ technicalDeepDive: { large: 'x'.repeat(50_000) } }, ['technicalDeepDive']);
assert.ok(JSON.stringify(bounded).length < 13_000);
