import assert from 'node:assert/strict';
import { assessNewsEvidence, classifyEvidenceSource } from '../server/engines/evidenceFusionEngine.ts';
import type { NewsArticle } from '../src/types/terminal.ts';
const base = (overrides: Partial<NewsArticle> = {}): NewsArticle => ({
  id:'n1',ticker:'ABC',tickers:['ABC'],headline:'Company reports quarterly results',summary:'Revenue increased.',
  source:'sec.gov',publishedAt:'2026-12-30T10:00:00.000Z',sentiment:'Positive',category:'Catalyst',
  noveltyScore:0.8,financialImpact:'High',clusterId:'cluster-1',duplicateCount:0,...overrides,
});
assert.equal(classifyEvidenceSource('https://www.sec.gov/Archives/edgar/data'),'PRIMARY');
assert.equal(classifyEvidenceSource('reuters.com'),'ESTABLISHED_MEDIA');
assert.equal(classifyEvidenceSource('Reuters'),'ESTABLISHED_MEDIA');
assert.equal(classifyEvidenceSource('SEC EDGAR'),'PRIMARY');
assert.equal(classifyEvidenceSource('random-blog.example'),'UNVERIFIED');
const result=assessNewsEvidence([
  base(),
  base({id:'n2',source:'reuters.com',sentiment:'Negative',headline:'Syndicated copy',clusterId:'cluster-1'}),
  base({id:'n3',ticker:'XYZ',source:'unknown.example',clusterId:'cluster-2',publishedAt:'2026-12-27T10:00:00.000Z'}),
  base({id:'n4',clusterId:'cluster-3',publishedAt:'2027-01-01T00:00:00.000Z'}),
],'2026-12-30T12:00:00.000Z');
assert.equal(result.totalItems,4);
assert.equal(result.usableItems,2);
assert.equal(result.evidence[0].duplicateCount,1);
assert.equal(result.evidence.find(x=>x.ticker==='XYZ')?.freshness,'STALE');
assert.equal(result.sentimentConflicts[0]?.ticker,'ABC');
assert.ok(result.warnings.some(x=>x.includes('Conflicting')));
console.log('News evidence fusion tests passed.');


// Cluster identifiers may be reused by separate upstream feeds; identical IDs
// for different securities must not collapse independent issuer evidence.
const crossTicker = assessNewsEvidence([
  base({ id:'same-id-a', ticker:'ABC', clusterId:'shared-upstream-id' }),
  base({ id:'same-id-b', ticker:'XYZ', clusterId:'shared-upstream-id' }),
], '2026-12-30T12:00:00.000Z');
assert.equal(crossTicker.usableItems, 2);
assert.equal(crossTicker.uniqueClusters, 2);
assert.deepEqual(crossTicker.evidence.map(x => x.ticker).sort(), ['ABC', 'XYZ']);
console.log('Cross-security evidence cluster isolation test passed.');
