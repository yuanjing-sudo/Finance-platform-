import assert from 'node:assert/strict';
import { validateMultiAgentResearchResponse } from '../server/engines/geminiService.ts';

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
