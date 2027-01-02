/**
 * Read-only, deterministic research tools exposed to specialist agents.
 * Tools select and structure platform facts; they never fetch arbitrary URLs,
 * mutate state, generate predictions, or execute orders.
 */
export interface ResearchToolResult {
  toolId: string;
  label: string;
  result: Record<string, unknown>;
  limitations: string[];
}
type Packet = Record<string, unknown>;
type ToolDefinition = {
  id: string;
  label: string;
  focusKeys: readonly string[];
  run: (packet: Packet) => Record<string, unknown>;
  limitations: readonly string[];
};
const record = (value: unknown): Packet =>
  typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Packet : {};
const array = (value: unknown): unknown[] => Array.isArray(value) ? value : [];
const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;
const mean = (values: number[]): number | null =>
  values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null;
const median = (values: number[]): number | null => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

const isValidCatalystDate = (value: unknown): value is string => {
  if (typeof value !== 'string') return false;
  const dateOnly = /^\d{4}-\d{2}-\d{2}$/;
  const timestamp = /^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d{1,9})?(?:Z|[+-](?:0\d|1[0-4]):[0-5]\d)$/;
  if (!dateOnly.test(value) && !timestamp.test(value)) return false;
  const datePart = value.slice(0, 10);
  const dayMs = Date.parse(datePart + 'T00:00:00.000Z');
  const instant = Date.parse(value);
  const offset = value.match(/[+-](\d{2}):(\d{2})$/);
  return Number.isFinite(dayMs) && Number.isFinite(instant) &&
    new Date(dayMs).toISOString().slice(0, 10) === datePart &&
    (!offset || Number(offset[1]) < 14 || Number(offset[2]) === 0);
};
function boundedToolOutput(value: unknown, budget = { remaining: 12_000 }, depth = 0): unknown {
  if (budget.remaining <= 0) return '[TRUNCATED: tool output character budget reached]';
  budget.remaining -= 8;
  if (value === null || typeof value === 'boolean' || typeof value === 'number') return value;
  if (typeof value === 'string') {
    const text = value.slice(0, Math.min(2_000, budget.remaining));
    budget.remaining -= text.length;
    return text;
  }
  if (depth >= 5) {
    let text: string;
    try { text = JSON.stringify(value); } catch { text = '[unserializable]'; }
    text = (text ?? String(value)).slice(0, Math.min(500, budget.remaining));
    budget.remaining -= text.length;
    return text;
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, 40).map(item => boundedToolOutput(item, budget, depth + 1));
    if (value.length > 40) items.push('[TRUNCATED: ' + (value.length - 40) + ' additional items]');
    return items;
  }
  if (typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>);
    const result: Record<string, unknown> = {};
    for (const [key, item] of entries.slice(0, 40)) {
      if (budget.remaining <= 0) break;
      result[key.slice(0, 80)] = boundedToolOutput(item, budget, depth + 1);
    }
    if (entries.length > 40) result._omittedKeys = entries.length - 40;
    return result;
  }
  return String(value).slice(0, 200);
}

const TOOL_DEFINITIONS: readonly ToolDefinition[] = [
  {
    id: 'fundamental_quality',
    label: 'Fundamental quality and valuation',
    focusKeys: ['fundamentals', 'competitors', 'setupComponents'],
    run: (p) => {
      const f = record(p.fundamentals);
      const metrics = {
        revenueGrowthYoY: finite(f.revenueGrowthYoY),
        revenueAcceleration: finite(f.revenueAcceleration),
        epsGrowthYoY: finite(f.epsGrowthYoY),
        grossMargin: finite(f.grossMargin),
        operatingMargin: finite(f.operatingMargin),
        fcfMargin: finite(f.fcfMargin),
        roic: finite(f.roic),
        evRevenue: finite(f.evRevenue),
        forwardPE: finite(f.forwardPE),
        peg: finite(f.peg),
        dilutionRisk: f.dilutionRisk ?? null,
        guidanceTrend: f.guidanceTrend ?? null,
      };
      const flags: string[] = [];
      if (metrics.revenueGrowthYoY !== null && metrics.revenueGrowthYoY < 0) flags.push('Negative reported revenue growth');
      if (metrics.operatingMargin !== null && metrics.operatingMargin < 0) flags.push('Negative operating margin');
      if (metrics.fcfMargin !== null && metrics.fcfMargin < 0) flags.push('Negative free-cash-flow margin');
      if (metrics.revenueAcceleration !== null && metrics.revenueAcceleration < 0) flags.push('Revenue growth deceleration');
      if (metrics.dilutionRisk !== null && metrics.dilutionRisk !== undefined &&
          String(metrics.dilutionRisk).toLowerCase().includes('high')) flags.push('Platform labels dilution risk as high');
      return { metrics, deterministicFlags: flags, competitors: array(p.competitors).slice(0, 12) };
    },
    limitations: ['Missing values remain unknown, not zero.', 'Platform fundamentals may be reference or delayed data; verify fiscal period and source.', 'Flags are transparent checks, not a valuation or quality rating.'],
  },
  {
    id: 'technical_structure',
    label: 'Technical and price-structure diagnostics',
    focusKeys: ['technicals', 'technicalDeepDive', 'earlyMove', 'setupComponents'],
    run: (p) => ({ technicals: p.technicals ?? null, technicalDeepDive: p.technicalDeepDive ?? null, earlyMove: p.earlyMove ?? null }),
    limitations: ['Indicators describe historical price/volume; they are not probabilities or validated predictors.', 'Bar coverage, corporate-action adjustment and as-of timestamp must be checked.'],
  },
  {
    id: 'catalyst_calendar',
    label: 'Catalyst calendar and event exposure',
    focusKeys: ['catalysts', 'marketRegime'],
    run: (p) => ({
      catalysts: array(p.catalysts).slice(0, 50).map((item) => {
        const c = record(item);
        const validDate = isValidCatalystDate(c.date);
        return {
          eventType: typeof c.eventType === 'string' ? c.eventType.trim().slice(0, 80) : null,
          title: typeof c.title === 'string' ? c.title.trim().slice(0, 500) : null,
          date: validDate ? c.date : null,
          dateStatus: validDate ? 'VALID_CALENDAR_DATE' : 'INVALID_OR_MISSING_DATE',
          daysAway: finite(c.daysAway), upside: c.upside ?? null, downside: c.downside ?? null,
        };
      }),
      omittedCatalystCount: Math.max(0, array(p.catalysts).length - 50),
      datedCatalystCount: array(p.catalysts).filter((item) => {
        return isValidCatalystDate(record(item).date);
      }).length,
    }),
    limitations: ['Catalyst dates and scenarios are only as reliable as their originating feed.', 'An event date does not establish probability or market expectations.'],
  },
  {
    id: 'news_evidence_quality',
    label: 'News provenance, freshness and disagreement',
    focusKeys: ['newsEvidence', 'news'],
    run: (p) => ({ diagnostics: p.newsEvidence ?? null, headlines: array(p.news).slice(0, 20) }),
    limitations: ['Headline records do not verify article bodies or underlying claims.', 'Publisher labels and freshness weights are heuristic, not empirically calibrated.'],
  },
  {
    id: 'balance_sheet_positioning',
    label: 'Capital structure, liquidity and positioning',
    focusKeys: ['structure', 'penalties'],
    run: (p) => {
      const s = record(p.structure);
      return {
        metrics: s,
        liquidityFlags: [
          finite(s.avgDollarVolumeM) !== null && (finite(s.avgDollarVolumeM) as number) < 5 ? 'Low average dollar volume relative to a $5m heuristic screen' : null,
          finite(s.shortInterestPct) !== null && (finite(s.shortInterestPct) as number) > 20 ? 'Elevated short interest relative to a 20% heuristic screen' : null,
        ].filter(Boolean),
      };
    },
    limitations: ['Positioning fields can be stale, sampled or provider-dependent.', 'Heuristic thresholds are screening prompts, not universal risk limits.'],
  },
  {
    id: 'market_regime_context',
    label: 'Market regime context',
    focusKeys: ['marketRegime', 'sector', 'industry'],
    run: (p) => ({ marketRegime: p.marketRegime ?? null, sector: p.sector ?? null, industry: p.industry ?? null }),
    limitations: ['Regime labels are platform classifications and do not establish causality or future returns.'],
  },
  {
    id: 'historical_analogue_review',
    label: 'Historical analogue sample diagnostics',
    focusKeys: ['analoguesSummary', 'analogues'],
    run: (p) => {
      const allRows = array(p.analoguesSummary);
      const rows = allRows.slice(0, 50).map(record);
      const returns = rows.map((row) => finite(row.fwd60d)).filter((value): value is number => value !== null);
      return {
        sampleCount: rows.length,
        sourceSampleCount: allRows.length,
        omittedCount: Math.max(0, allRows.length - rows.length),
        validForwardReturnCount: returns.length,
        meanForwardReturnPct: mean(returns),
        medianForwardReturnPct: median(returns),
        positiveOutcomePct: returns.length ? returns.filter((value) => value > 0).length / returns.length * 100 : null,
        observations: rows,
      };
    },
    limitations: ['Small analogue samples are descriptive, not reliable forecasts.', 'Selection, survivorship, regime and overlap bias may materially distort results.'],
  },
] as const;

/** Deterministic specialist-specific tool selection; unknown focus keys select nothing. */
export function selectResearchTools(focusKeys: readonly string[], maxTools = 5): readonly ToolDefinition[] {
  if (!Array.isArray(focusKeys) || focusKeys.length > 30 ||
      focusKeys.some(key => typeof key !== 'string' || !key.trim() || key.length > 80)) {
    throw new Error('Research tool focus keys must be an array of at most 30 non-empty strings.');
  }
  if (!Number.isInteger(maxTools) || maxTools < 0 || maxTools > 7) {
    throw new Error('maxTools must be an integer between 0 and 7.');
  }
  const focus = new Set(focusKeys);
  const safeLimit = maxTools;
  return TOOL_DEFINITIONS.filter((tool) => tool.focusKeys.some((key) => focus.has(key))).slice(0, safeLimit);
}

/** Run only registered read-only tools. Output order is stable for reproducibility. */
export function runResearchTools(packet: Packet, focusKeys: readonly string[], maxTools = 5): ResearchToolResult[] {
  const safePacket = record(packet);
  return selectResearchTools(focusKeys, maxTools).map((tool) => ({
    toolId: tool.id,
    label: tool.label,
    result: boundedToolOutput(tool.run(safePacket)) as Record<string, unknown>,
    limitations: [...tool.limitations],
  }));
}

/** Full deterministic tool catalogue for the evidence ledger and final audit. */
export function listResearchToolIds(): string[] {
  return TOOL_DEFINITIONS.map((tool) => tool.id);
}
