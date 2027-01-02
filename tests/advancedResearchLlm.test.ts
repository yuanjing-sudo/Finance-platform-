import assert from 'node:assert/strict';
import { validateAdvancedResearchSynthesisOutput } from '../server/engines/advancedResearchLlm.ts';

const packet = { datasetId: 'dataset-v1', asOf: '2026-12-31' };
const valid = {
  executiveSynthesis: 'The evidence is mixed.',
  graphInterpretation: 'The graph shows association, not causation.',
  alphaAssessment: 'Exploratory only.',
  systemicRiskAssessment: 'Tail exposure remains material.',
  modelGovernanceAssessment: 'Independent review remains required.',
  crossModuleTensions: ['Alpha improves while concentration risk rises.'],
  criticalUnknowns: ['FX hedging is not represented.'],
  evidenceRefs: ['graph.centrality', 'risk.portfolioTailRisk', 'graph.centrality'],
  confidence: 'moderate',
  injectedField: 'must not be returned',
};
const result = validateAdvancedResearchSynthesisOutput(JSON.stringify(valid), packet, 'gemini-test');
assert.deepEqual(result.evidenceRefs, ['graph.centrality', 'risk.portfolioTailRisk']);
assert.equal(result.datasetId, packet.datasetId);
assert.equal(result.asOf, packet.asOf);
assert.equal(result.modelUsed, 'gemini-test');
assert.equal(result.status, 'LLM_INTERPRETATION_NOT_A_SOURCE_OF_MARKET_FACTS');
assert.equal('injectedField' in result, false);
assert.throws(() => validateAdvancedResearchSynthesisOutput('{bad json', packet, 'test'), /invalid JSON/);
assert.throws(() => validateAdvancedResearchSynthesisOutput(JSON.stringify({ ...valid, evidenceRefs: ['unknown.path'] }), packet, 'test'), /allowlist/);
assert.throws(() => validateAdvancedResearchSynthesisOutput(JSON.stringify({ ...valid, executiveSynthesis: 'x'.repeat(4001) }), packet, 'test'), /4,000 characters/);
assert.throws(() => validateAdvancedResearchSynthesisOutput(JSON.stringify({ ...valid, criticalUnknowns: Array(21).fill('unknown') }), packet, 'test'), /at most 20/);
console.log('Advanced research LLM output contract tests passed.');
