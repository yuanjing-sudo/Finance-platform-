import assert from 'node:assert/strict';
import { validateMultiAgentResearchResponse, validateModelArenaPassOutput, validateModelArenaSynthesisOutput } from '../server/engines/geminiService.ts';

const agents = ['MarketAnalyst','TechnicalAnalyst','FundamentalAnalyst','CatalystAnalyst','RiskAnalyst','QuantAnalyst'];
const valid = {
  investmentCase: 'A balanced case supported by the supplied snapshot.',
  bearCase: 'The valuation and execution risks remain material.',
  catalysts: ['A dated catalyst from the packet.'],
  invalidation: ['A measurable deterioration in the operating thesis.'],
  timeHorizon: '3–12 months',
  riskRewardSummary: 'Upside and downside are both scenario-dependent.',
  confidence: 'Moderate',
  confidenceExplanation: 'The supplied evidence is mixed and incomplete.',
  disagreementsReconciled: ['Momentum is positive while concentration risk remains high.'],
  agentPerspectives: agents.map(agent => ({
    agent, conclusion: 'A bounded specialist conclusion.',
    evidence: ['Evidence from the provided fact packet.'], confidence: .6, risks: ['Model uncertainty.'],
  })),
  injected: 'ignored',
};
const result = validateMultiAgentResearchResponse(JSON.stringify(valid), {
  ticker: 'TEST', question: 'Assess the evidence.', sources: [], modelUsed: 'gemini-test',
});
assert.equal(result.ticker, 'TEST');
assert.equal(result.agentPerspectives.length, 6);
assert.equal(result.modelUsed, 'gemini-test');
assert.equal('injected' in result, false);
assert.throws(() => validateMultiAgentResearchResponse(JSON.stringify({
  ...valid, agentPerspectives: valid.agentPerspectives.slice(1),
}), { ticker: 'TEST', question: 'q', sources: [] }), /exactly six/);
assert.throws(() => validateMultiAgentResearchResponse(JSON.stringify({
  ...valid, agentPerspectives: valid.agentPerspectives.map((agent, i) => i === 5 ? {...agent, confidence: 1.1} : agent),
}), { ticker: 'TEST', question: 'q', sources: [] }), /confidence is invalid/);
assert.throws(() => validateMultiAgentResearchResponse(JSON.stringify({
  ...valid, confidence: 'certain',
}), { ticker: 'TEST', question: 'q', sources: [] }), /confidence label/);
assert.throws(() => validateMultiAgentResearchResponse('not-json', { ticker: 'TEST', question: 'q', sources: [] }), /invalid JSON/);
console.log('Multi-agent Gemini response contract tests passed.');


const modelArenaReport = { models: ['rf', 'xgb'], comparison: [{ model: 'rf' }, { model: 'xgb' }] };
const reviewerPass = validateModelArenaPassOutput(JSON.stringify({
  findings: ['The OOS sample is small.'], strengths: [], risks: ['Calibration drift.'],
  evidenceGaps: ['No independent live sample.'], questions: ['Was the label horizon purged?'], extra: 'discarded',
}), 'Quantitative Validation Reviewer');
assert.equal(reviewerPass.reviewer, 'Quantitative Validation Reviewer');
assert.equal('extra' in reviewerPass, false);
const synthesis = validateModelArenaSynthesisOutput(JSON.stringify({
  executiveSummary: 'Evidence is mixed.',
  validationVerdict: 'MIXED_RESEARCH_EVIDENCE',
  modelAssessments: [{ modelId: 'rf', family: 'tree', interpretation: 'Calibration is adequate.', strengths: [], weaknesses: ['Sample size'], evidenceReferences: ['holdout.metrics'] }],
  ensembleInsights: [], disagreementAnalysis: [], riskFlags: [], dataGaps: [], nextResearchSteps: [],
  confidence: .55, confidenceExplanation: 'Uncertainty remains material.', ignored: true,
}), modelArenaReport);
assert.equal(synthesis.modelAssessments[0].modelId, 'rf');
assert.equal('ignored' in synthesis, false);
assert.throws(() => validateModelArenaSynthesisOutput(JSON.stringify({
  executiveSummary: 'Evidence is mixed.', validationVerdict: 'MIXED_RESEARCH_EVIDENCE',
  modelAssessments: [{ modelId: 'invented', family: 'tree', interpretation: 'Unsupported.', strengths: [], weaknesses: [], evidenceReferences: [] }],
  ensembleInsights: [], disagreementAnalysis: [], riskFlags: [], dataGaps: [], nextResearchSteps: [],
  confidence: .5, confidenceExplanation: 'Limited.',
}), modelArenaReport), /absent from the supplied report/);
assert.throws(() => validateModelArenaSynthesisOutput(JSON.stringify({
  executiveSummary: 'Evidence is mixed.', validationVerdict: 'MIXED_RESEARCH_EVIDENCE',
  modelAssessments: [], ensembleInsights: [], disagreementAnalysis: [], riskFlags: [], dataGaps: [], nextResearchSteps: [],
  confidence: 1.5, confidenceExplanation: 'Limited.',
}), modelArenaReport), /between zero and one/);
