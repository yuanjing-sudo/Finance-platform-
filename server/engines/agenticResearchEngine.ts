/**
 * Evidence ledger and bounded specialist plan for Meridian's agentic research workflow.
 * Architectural ideas adapted from TradingAgents: specialist separation and evidence references.
 * Deterministic only; this module does not assign truth to LLM output or infer missing data.
 */
import { createHash, timingSafeEqual } from 'node:crypto';

export function canonicalResearchJson(value: unknown): string {
  const ancestors = new Set<object>();
  let visited = 0;
  const serialize = (item: unknown, depth: number, inArray = false): string | undefined => {
    if (++visited > 100_000 || depth > 40) throw new Error('Research memory JSON exceeds canonicalization limits.');
    if (item === null) return 'null';
    if (typeof item === 'string' || typeof item === 'boolean') return JSON.stringify(item);
    if (typeof item === 'number') return Number.isFinite(item) ? JSON.stringify(item) : 'null';
    if (typeof item === 'undefined' || typeof item === 'function' || typeof item === 'symbol') return inArray ? 'null' : undefined;
    if (Array.isArray(item)) {
      if (ancestors.has(item)) throw new Error('Research memory JSON cannot contain cycles.');
      ancestors.add(item);
      const values = item.map(value => serialize(value, depth + 1, true) ?? 'null');
      ancestors.delete(item);
      return '[' + values.join(',') + ']';
    }
    if (typeof item === 'object') {
      if (ancestors.has(item)) throw new Error('Research memory JSON cannot contain cycles.');
      ancestors.add(item);
      const object = item as Record<string, unknown>;
      const keys = Object.keys(object).sort((a,b)=>a<b?-1:a>b?1:0);
      const entries: string[] = [];
      for (const key of keys) {
        const encoded = serialize(object[key], depth + 1, false);
        if (encoded !== undefined) entries.push(JSON.stringify(key) + ':' + encoded);
      }
      ancestors.delete(item);
      return '{' + entries.join(',') + '}';
    }
    return inArray ? 'null' : undefined;
  };
  return serialize(value, 0, true) ?? 'null';
}

export function researchMemorySha256(value: unknown): string {
  return createHash('sha256').update(canonicalResearchJson(value), 'utf8').digest('hex');
}

export function verifyResearchMemoryHash(row: {
  report_json: unknown; content_sha256: unknown; content_hash_version: unknown;
}): boolean {
  if (!row || Number(row.content_hash_version) !== 2 ||
      typeof row.content_sha256 !== 'string' || !/^[a-f0-9]{64}$/i.test(row.content_sha256.trim())) return false;
  try {
    const report = typeof row.report_json === 'string' ? JSON.parse(row.report_json) : row.report_json;
    if (!report || typeof report !== 'object' || Array.isArray(report)) return false;
    const expected = Buffer.from(researchMemorySha256(report), 'hex');
    const supplied = Buffer.from(row.content_sha256.trim(), 'hex');
    return expected.length === supplied.length && timingSafeEqual(expected, supplied);
  } catch {
    return false;
  }
}

export type ResearchDomain = 'EQUITY' | 'MACRO' | 'QUANT' | 'RISK' | 'BULL_CASE' | 'BEAR_CASE';
export interface ResearchEvidenceRecord {
  id: string; domain: ResearchDomain | 'SHARED'; label: string; summary: string;
  provenance: 'PLATFORM_FACT_PACKET' | 'NEWS_FEED' | 'CATALYST_FEED' | 'ANALOGUE_FEED' | 'DETERMINISTIC_RESEARCH_TOOL' | 'RESEARCH_MEMORY';
  caveat: string;
}
export interface SpecialistDefinition {
  id: ResearchDomain; name: string; mandate: string; focusKeys: string[];
}
export interface SpecialistAssessment {
  agent: string; stance: 'BULLISH' | 'BEARISH' | 'MIXED' | 'NEUTRAL'; conclusion: string;
  evidenceIds: string[]; risks: string[]; confidence: number; limitations: string[];
}
export const RESEARCH_SPECIALISTS: readonly SpecialistDefinition[] = [
  { id: 'EQUITY', name: 'Equity Research',
    mandate: 'Assess business quality, revenue and margin trajectory, valuation context, competitive position, dilution and balance-sheet resilience. Separate reported facts from interpretation.',
    focusKeys: ['fundamentals', 'competitors', 'setupComponents'] },
  { id: 'MACRO', name: 'Macro Strategy',
    mandate: 'Assess market regime, sector context, cross-asset sensitivity, catalyst transmission and whether the environment supports or contradicts the thesis. Do not invent macro series.',
    focusKeys: ['marketRegime', 'sector', 'industry', 'catalysts'] },
  { id: 'QUANT', name: 'Quant Research',
    mandate: 'Assess technical structure, relative strength, volatility, volume, analogue sample limitations and statistical validity. Distinguish descriptive indicators from validated predictive evidence.',
    focusKeys: ['technicals', 'technicalDeepDive', 'earlyMove', 'analoguesSummary', 'setupComponents'] },
  { id: 'RISK', name: 'Risk Analysis',
    mandate: 'Take the skeptical view: identify downside pathways, liquidity/positioning risks, data-quality weaknesses, thesis invalidation and what would falsify the bullish case.',
    focusKeys: ['structure', 'penalties', 'newsEvidence', 'catalysts'] },
  { id: 'BULL_CASE', name: 'Independent Bull Analyst',
    mandate: 'Construct the strongest evidence-grounded positive thesis. Identify what must go right, what evidence supports upside, and what would invalidate the bull case. Do not suppress counter-evidence.',
    focusKeys: ['fundamentals', 'catalysts', 'technicals', 'competitors', 'marketRegime'] },
  { id: 'BEAR_CASE', name: 'Independent Bear Analyst',
    mandate: 'Construct the strongest evidence-grounded negative thesis. Stress-test valuation, cash generation, dilution, competitive threats, catalyst failure, liquidity and downside asymmetry. Do not invent risks unsupported by available facts.',
    focusKeys: ['fundamentals', 'structure', 'newsEvidence', 'catalysts', 'analoguesSummary'] }
] as const;
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const compact = (value: unknown, max = 700): string => {
  let rendered: string;
  try { rendered = typeof value === 'string' ? value : JSON.stringify(value); }
  catch { rendered = String(value); }
  if (rendered === undefined) rendered = String(value);
  return rendered.length > max ? rendered.slice(0, max) + '…' : rendered;
};
/** Curated stable evidence IDs. Specialist outputs may cite only these IDs. */
export function buildResearchEvidenceLedger(packet: Record<string, unknown>): ResearchEvidenceRecord[] {
  const records: ResearchEvidenceRecord[] = [];
  let omittedCount = 0;
  const add = (domain: ResearchEvidenceRecord['domain'], label: string, value: unknown,
    provenance: ResearchEvidenceRecord['provenance'], caveat: string) => {
    if (value === undefined || value === null) return;
    if (records.length >= 99) { omittedCount++; return; }
    records.push({ id: 'E' + String(records.length + 1).padStart(3, '0'),
      domain, label, summary: compact(value), provenance, caveat });
  };
  add('SHARED', 'Security identity and quoted snapshot', {
    ticker: packet.ticker, company: packet.company, sector: packet.sector,
    industry: packet.industry, price: packet.price, changePct: packet.changePct,
    marketCapB: packet.marketCapB,
  }, 'PLATFORM_FACT_PACKET', 'Use only as represented by the platform packet; verify timestamp and source status before treating as live.');
  add('EQUITY', 'Fundamentals and valuation fields', packet.fundamentals, 'PLATFORM_FACT_PACKET',
    'Check fiscal period, reporting date and point-in-time availability; absent metadata means the field is not independently verified here.');
  add('EQUITY', 'Competitive context', packet.competitors, 'PLATFORM_FACT_PACKET',
    'Competitor list is contextual, not proof of direct comparability.');
  add('QUANT', 'Technical indicators and price structure', packet.technicals, 'PLATFORM_FACT_PACKET',
    'Indicators are descriptive; do not describe them as statistically predictive without out-of-sample validation.');
  add('QUANT', 'Deterministic technical deep dive', packet.technicalDeepDive, 'PLATFORM_FACT_PACKET',
    'Computed from the platform bar history; interpret only after checking bar coverage, source and as-of timestamp.');
  add('QUANT', 'Early-move assessment', packet.earlyMove, 'PLATFORM_FACT_PACKET',
    'Platform-derived score; inspect component definitions and validation status before interpreting as probability.');
  add('QUANT', 'Setup score components and penalties', {
    setupScore: packet.setupScore, components: packet.setupComponents, penalties: packet.penalties,
  }, 'PLATFORM_FACT_PACKET', 'Composite scores are model outputs, not independent evidence.');
  add('RISK', 'Market structure and positioning', packet.structure, 'PLATFORM_FACT_PACKET',
    'Positioning data can be delayed, sampled or provider-dependent.');
  add('MACRO', 'Market regime', packet.marketRegime, 'PLATFORM_FACT_PACKET',
    'Regime label is a platform classification, not a causal explanation.');
  const catalysts = Array.isArray(packet.catalysts) ? packet.catalysts : [];
  omittedCount += Math.max(0, catalysts.length - 50);
  catalysts.slice(0, 50).forEach((item, index) =>
    add('MACRO', 'Catalyst ' + (index + 1), item, 'CATALYST_FEED',
      'Confirm event date, source and whether the event is already priced in.'));
  const news = Array.isArray(packet.news) ? packet.news : [];
  omittedCount += Math.max(0, news.length - 50);
  news.slice(0, 50).forEach((item, index) =>
    add('SHARED', 'News item ' + (index + 1), item, 'NEWS_FEED',
      'Headline-level evidence only; article body and factual claims have not been independently verified.'));
  add('RISK', 'News provenance and freshness diagnostics', packet.newsEvidence, 'NEWS_FEED',
    'Publisher tier and freshness are heuristic diagnostics, not measured publisher accuracy.');
  const analogues = Array.isArray(packet.analoguesSummary) ? packet.analoguesSummary : [];
  omittedCount += Math.max(0, analogues.length - 50);
  analogues.slice(0, 50).forEach((item, index) =>
    add('QUANT', 'Historical analogue ' + (index + 1), item, 'ANALOGUE_FEED',
      'Small or selected analogue sets are descriptive; inspect sample construction and survivorship/selection bias.'));
  add('SHARED', 'Deterministic specialist research tools', packet.researchTools, 'DETERMINISTIC_RESEARCH_TOOL',
    'Read-only registered tools structure platform data; tool output does not independently verify upstream facts or establish predictive validity.');
  add('SHARED', 'Prior tenant research memory', packet.priorResearch, 'RESEARCH_MEMORY',
    'Historical model-generated opinions, not verified facts. Preserve original timestamps and re-evaluate every claim against current evidence; do not treat prior conclusions as independent corroboration.');
  if (omittedCount > 0) records.push({
    id: 'E' + String(records.length + 1).padStart(3, '0'),
    domain: 'SHARED', label: 'Evidence omitted by bounded context limit',
    summary: String(omittedCount) + ' additional evidence items were not expanded into this specialist packet.',
    provenance: 'PLATFORM_FACT_PACKET',
    caveat: 'The specialist must not infer conclusions about omitted evidence; retrieve a narrower, paginated evidence set if needed.',
  });
  return records;
}
export function sanitizeEvidenceIds(ids: unknown, allowedIds: ReadonlySet<string>): string[] {
  if (!Array.isArray(ids)) return [];
  return [...new Set(ids.filter((id): id is string => typeof id === 'string' && allowedIds.has(id)))].slice(0, 20);
}
export function summarizeSpecialistDisagreement(assessments: readonly SpecialistAssessment[]) {
  const counts = { bullish: 0, bearish: 0, mixed: 0, neutral: 0 };
  const registered = new Set(RESEARCH_SPECIALISTS.map(agent => agent.name));
  const seen = new Set<string>();
  for (const item of assessments) {
    if (!item || !registered.has(item.agent) || seen.has(item.agent)) {
      throw new Error('Specialist disagreement requires one assessment per registered agent.');
    }
    seen.add(item.agent);
    if (item.stance === 'BULLISH') counts.bullish++;
    else if (item.stance === 'BEARISH') counts.bearish++;
    else if (item.stance === 'MIXED') counts.mixed++;
    else counts.neutral++;
  }
  const directional = counts.bullish + counts.bearish;
  const split = directional > 0 && counts.bullish > 0 && counts.bearish > 0;
  return { counts, split,
    status: split ? 'MATERIAL_DISAGREEMENT' as const
      : counts.mixed > 0 ? 'MIXED_OR_CONDITIONAL' as const
      : directional === 0 ? 'NO_DIRECTIONAL_CONSENSUS' as const
      : 'DIRECTIONALLY_ALIGNED' as const,
    completedAgents: assessments.length };
}
export function normalizeSpecialistAssessment(raw: unknown, agent: SpecialistDefinition,
  allowedIds: ReadonlySet<string>): SpecialistAssessment | null {
  if (!isRecord(raw)) return null;
  const stance = raw.stance;
  if (stance !== 'BULLISH' && stance !== 'BEARISH' && stance !== 'MIXED' && stance !== 'NEUTRAL') return null;
  const conclusion = typeof raw.conclusion === 'string' ? raw.conclusion.trim().slice(0, 2400) : '';
  if (!conclusion) return null;
  if (typeof raw.confidence !== 'number' || !Number.isFinite(raw.confidence) ||
      raw.confidence < 0 || raw.confidence > 1) return null;
  const confidence = raw.confidence;
  const strings = (value: unknown) => Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
      .map(item => item.trim().slice(0, 500)).filter(Boolean).slice(0, 8)
    : [];
  return { agent: agent.name, stance, conclusion, evidenceIds: sanitizeEvidenceIds(raw.evidenceIds, allowedIds),
    risks: strings(raw.risks), confidence, limitations: strings(raw.limitations) };
}

export interface ResearchDebateReview {
  bullRebuttal: string[];
  bearRebuttal: string[];
  judgeFindings: string[];
  unresolvedDisputes: string[];
  evidenceIds: string[];
}
export function normalizeResearchDebateReview(raw: unknown, allowedIds: ReadonlySet<string>): ResearchDebateReview | null {
  if (!isRecord(raw)) return null;
  const strings = (value: unknown): string[] => Array.isArray(value)
    ? value.filter((item): item is string => typeof item === 'string')
      .map((item) => item.trim().slice(0, 600)).filter(Boolean).slice(0, 8)
    : [];
  const bullRebuttal = strings(raw.bullRebuttal);
  const bearRebuttal = strings(raw.bearRebuttal);
  const judgeFindings = strings(raw.judgeFindings);
  const evidenceIds = sanitizeEvidenceIds(raw.evidenceIds, allowedIds);
  if (!bullRebuttal.length || !bearRebuttal.length || !judgeFindings.length || !evidenceIds.length) return null;
  return {
    bullRebuttal, bearRebuttal, judgeFindings,
    unresolvedDisputes: strings(raw.unresolvedDisputes),
    evidenceIds,
  };
}
