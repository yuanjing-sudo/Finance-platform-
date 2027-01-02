import type { NewsArticle } from '../../src/types/terminal.ts';

export type EvidenceSourceTier = 'PRIMARY' | 'ESTABLISHED_MEDIA' | 'UNVERIFIED';
export type EvidenceFreshness = 'FRESH' | 'RECENT' | 'STALE' | 'INVALID';
export interface NewsEvidenceRecord {
  id: string; ticker: string; headline: string; source: string; publishedAt: string;
  sentiment: NewsArticle['sentiment']; sourceTier: EvidenceSourceTier;
  freshness: EvidenceFreshness; evidenceWeight: number; clusterId: string; duplicateCount: number;
}
export interface NewsEvidenceAssessment {
  asOf: string; totalItems: number; usableItems: number; uniqueClusters: number;
  distinctPublishers: number; sourceCoverage: Record<EvidenceSourceTier, number>;
  freshnessCoverage: Record<EvidenceFreshness, number>;
  sentimentConflicts: Array<{ ticker: string; positive: number; negative: number; neutral: number; clusterCount: number }>;
  evidence: NewsEvidenceRecord[]; warnings: string[];
}
const PRIMARY_HOSTS = new Set([
  'sec.gov','investor.gov','federalreserve.gov','fda.gov','justice.gov','ftc.gov',
  'treasury.gov','cftc.gov','finra.org','nyse.com','nasdaq.com','hkex.com.hk',
]);
const MEDIA_HOSTS = new Set([
  'reuters.com','bloomberg.com','wsj.com','ft.com','apnews.com','cnbc.com','marketwatch.com','barrons.com',
]);
function normalizedHost(source: string): string {
  const raw = source.trim(); if (!raw) return '';
  try { return new URL(raw.includes('://') ? raw : 'https://' + raw).hostname.toLowerCase().replace(/^www\./, ''); }
  catch { return raw.toLowerCase().replace(/^www\./, ''); }
}
function hostMatches(host: string, allowed: Set<string>): boolean {
  return [...allowed].some(domain => host === domain || host.endsWith('.' + domain));
}
/** Transparent source classification, not a learned reliability claim. Unknown publishers stay unverified. */
export function classifyEvidenceSource(source: string): EvidenceSourceTier {
  const label = source.trim().toLowerCase().replace(/\s+/g, ' ');
  const primaryLabels = new Set(['sec', 'sec edgar', 'u.s. securities and exchange commission', 'federal reserve', 'fda', 'food and drug administration', 'department of justice', 'ftc', 'finra', 'nasdaq', 'nyse', 'hkex']);
  const mediaLabels = new Set(['reuters', 'bloomberg', 'the wall street journal', 'wsj', 'financial times', 'ft', 'associated press', 'ap', 'cnbc', 'marketwatch', 'barrons', "barron's"]);
  if (primaryLabels.has(label)) return 'PRIMARY';
  if (mediaLabels.has(label)) return 'ESTABLISHED_MEDIA';
  const host = normalizedHost(source);
  if (hostMatches(host, PRIMARY_HOSTS)) return 'PRIMARY';
  if (hostMatches(host, MEDIA_HOSTS)) return 'ESTABLISHED_MEDIA';
  return 'UNVERIFIED';
}
function freshnessOf(publishedAt: string, asOfMs: number): EvidenceFreshness {
  const timestamp = Date.parse(publishedAt);
  if (!Number.isFinite(timestamp) || timestamp > asOfMs + 5 * 60_000) return 'INVALID';
  const ageHours = Math.max(0, (asOfMs - timestamp) / 3_600_000);
  if (ageHours <= 24) return 'FRESH';
  if (ageHours <= 72) return 'RECENT';
  return 'STALE';
}
function titleKey(value: string): string {
  return value.toLowerCase().normalize('NFKC').replace(/[^a-z0-9\u4e00-\u9fff]+/g, ' ')
    .trim().replace(/\s+/g, ' ').slice(0, 180);
}
function weightFor(tier: EvidenceSourceTier, freshness: EvidenceFreshness): number {
  const sourceWeight = tier === 'PRIMARY' ? 1 : tier === 'ESTABLISHED_MEDIA' ? 0.7 : 0.35;
  const freshnessWeight = freshness === 'FRESH' ? 1 : freshness === 'RECENT' ? 0.8 : freshness === 'STALE' ? 0.35 : 0;
  return Number((sourceWeight * freshnessWeight).toFixed(4));
}
/** One canonical record per cluster; duplicate syndications do not count as independent corroboration. */
export function assessNewsEvidence(articles: NewsArticle[], asOf = new Date().toISOString()): NewsEvidenceAssessment {
  const asOfMs = Date.parse(asOf);
  if (!Number.isFinite(asOfMs)) throw new Error('asOf must be a valid ISO timestamp.');
  if (!Array.isArray(articles)) throw new Error('articles must be an array.');
  const grouped = new Map<string, NewsArticle[]>();
  for (const article of articles) {
    if (!article || typeof article.headline !== 'string' || !article.headline.trim()) continue;
    const tickerKey = typeof article.ticker === 'string' && article.ticker.trim()
      ? article.ticker.trim().toUpperCase()
      : 'MARKET';
    // Cluster IDs are not guaranteed to be globally unique across securities.
    // Scope them by normalized ticker to prevent unrelated issuers being merged.
    const localClusterId = article.clusterId?.trim() || titleKey(article.headline);
    const key = localClusterId ? `${tickerKey}::${localClusterId}` : '';
    if (key) grouped.set(key, [...(grouped.get(key) ?? []), article]);
  }
  const sourceCoverage = { PRIMARY: 0, ESTABLISHED_MEDIA: 0, UNVERIFIED: 0 };
  const freshnessCoverage = { FRESH: 0, RECENT: 0, STALE: 0, INVALID: 0 };
  const warnings: string[] = [];
  const evidence: NewsEvidenceRecord[] = [];
  const conflicts = new Map<string, { positive: number; negative: number; neutral: number; clusters: Set<string> }>();
  const distinctPublishers = new Set<string>();
  for (const [clusterId, members] of grouped) {
    const valid = members.map(article => {
      const sourceTier = classifyEvidenceSource(article.source);
      const freshness = freshnessOf(article.publishedAt, asOfMs);
      return { article, sourceTier, freshness, weight: weightFor(sourceTier, freshness) };
    }).filter(item => item.freshness !== 'INVALID')
      .sort((a,b) => b.weight-a.weight || Date.parse(b.article.publishedAt)-Date.parse(a.article.publishedAt));
    if (!valid.length) continue;
    const best = valid[0];
    const publishers = new Set(valid.map(x => normalizedHost(x.article.source)).filter(Boolean));
    sourceCoverage[best.sourceTier] += 1; freshnessCoverage[best.freshness] += 1;
    for (const publisher of publishers) distinctPublishers.add(publisher);
    const ticker = best.article.ticker || 'MARKET';
    const conflict = conflicts.get(ticker) ?? { positive: 0, negative: 0, neutral: 0, clusters: new Set<string>() };
    const hasPositive = valid.some(x=>x.article.sentiment==='Positive');
    const hasNegative = valid.some(x=>x.article.sentiment==='Negative');
    const hasNeutral = valid.some(x=>x.article.sentiment==='Neutral');
    if (hasPositive) conflict.positive += 1;
    if (hasNegative) conflict.negative += 1;
    if (hasNeutral || (!hasPositive && !hasNegative)) conflict.neutral += 1;
    const sentiment = hasPositive && hasNegative ? 'Neutral' : best.article.sentiment;
    conflict.clusters.add(clusterId); conflicts.set(ticker, conflict);
    evidence.push({
      id: best.article.id, ticker, headline: best.article.headline.trim(), source: best.article.source,
      publishedAt: best.article.publishedAt, sentiment, sourceTier: best.sourceTier,
      freshness: best.freshness, evidenceWeight: best.weight, clusterId, duplicateCount: Math.max(0,valid.length-1),
    });
  }
  evidence.sort((a,b)=>b.evidenceWeight-a.evidenceWeight || Date.parse(b.publishedAt)-Date.parse(a.publishedAt));
  const sentimentConflicts = [...conflicts].filter(([,v])=>v.positive>0&&v.negative>0).map(([ticker,v])=>({
    ticker, positive:v.positive, negative:v.negative, neutral:v.neutral, clusterCount:v.clusters.size,
  }));
  if (evidence.some(x=>x.sourceTier==='UNVERIFIED')) warnings.push('Some items come from unverified publishers; publisher tier is a domain heuristic, not a measured accuracy score.');
  if (evidence.some(x=>x.freshness==='STALE')) warnings.push('Stale items are retained for context but receive a lower evidence weight.');
  if (sentimentConflicts.length) warnings.push('Conflicting positive and negative news exists; do not collapse it into a single sentiment.');
  if (articles.length>evidence.length) warnings.push('Duplicate clusters or invalid timestamps were excluded from independent-evidence counts.');
  return {
    asOf, totalItems:articles.length, usableItems:evidence.length, uniqueClusters:evidence.length,
    distinctPublishers:distinctPublishers.size, sourceCoverage, freshnessCoverage, sentimentConflicts,
    evidence:evidence.slice(0,40), warnings,
  };
}
