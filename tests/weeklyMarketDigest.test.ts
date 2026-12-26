import assert from 'node:assert/strict';
import { buildWeeklyMarketDigest, isoWeekKey } from '../server/services/weeklyMarketDigest.ts';
import { createUnsubscribeToken, verifyUnsubscribeToken } from '../server/services/emailDelivery.ts';

const input = {
  reportWeek: '2026-W52',
  generatedAt: '2026-12-27T09:00:00.000Z',
  dataSource: 'Reference Market Snapshot (Simulated Feed)',
  regime: { label: 'Mixed', score: 51, confidence: 'Moderate', summary: 'Breadth is mixed; volatility remains elevated.' },
  indices: [{ symbol: 'SPY', name: 'S&P 500 ETF', price: 690.2, changePct: 0.4, trend: 'Bullish' }],
  sectors: [{ sector: 'Technology', etf: 'XLK', change1w: 1.2, change1m: 2.3, rank: 1 }],
  researchWatchlist: [{ ticker: 'TEST', company: '<script>alert(1)</script>', sector: 'Technology', price: 12.3, changePct: -0.5, setupScore: 78, confidence: 'Moderate' }],
  catalysts: [{ date: '2026-12-30', ticker: 'TEST', title: 'Earnings', importance: 'High', source: 'Issuer calendar' }],
  news: [{ publishedAt: '2026-12-26T12:00:00.000Z', ticker: 'TEST', headline: 'A & B < C', source: 'Wire', sentiment: 'Neutral' }],
  warnings: ['Simulated values present.'],
};
const report = buildWeeklyMarketDigest(input, 'https://example.com/api/email/unsubscribe?token=abc');
assert.match(report.subject, /2026-W52/);
assert.match(report.html, /Reference Market Snapshot/);
assert.match(report.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
assert.doesNotMatch(report.html, /<script>alert\(1\)<\/script>/);
assert.match(report.text, /not investment advice/);
assert.equal(isoWeekKey(new Date('2026-12-27T09:00:00.000Z')), '2026-W52');
assert.equal(isoWeekKey(new Date('2027-01-01T09:00:00.000Z')), '2026-W53');
process.env.EMAIL_UNSUBSCRIBE_SECRET = 'test-only-secret-with-at-least-32-characters';
const issuedAt = Date.now();
const token = createUnsubscribeToken('firebase-user-123', issuedAt);
assert.equal(verifyUnsubscribeToken(token, issuedAt + 1000), 'firebase-user-123');
assert.equal(verifyUnsubscribeToken(token + 'tampered', issuedAt + 1000), null);
assert.equal(verifyUnsubscribeToken(token, issuedAt + 401 * 86400_000), null);
console.log('✓ Weekly market digest, ISO-week and unsubscribe-token tests passed.');
