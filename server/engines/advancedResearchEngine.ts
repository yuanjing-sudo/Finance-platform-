import type { ResearchDataset } from './researchPlatformEngine.ts';

export type GraphEntityInput = {
  symbol: string;
  kind?: 'company' | 'macro_factor' | 'catalyst' | 'institution' | 'fund';
  name?: string;
  sector?: string;
  industry?: string;
  themes?: string[];
};
export type GraphRelationInput = {
  from: string;
  to: string;
  type: 'supplier' | 'customer' | 'competitor' | 'ownership' | 'partnership' | 'exposure' | 'catalyst' | 'macro_factor';
  source: string;
  observedAt: string;
};
type Edge = { from: string; to: string; type: string; weight: number; evidence: 'user-supplied' | 'return-derived' | 'metadata-derived'; source?: string; observedAt?: string };
const mean = (xs: number[]) => xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0;
const variance = (xs: number[]) => xs.length > 1 ? xs.reduce((s, x) => s + (x - mean(xs)) ** 2, 0) / (xs.length - 1) : 0;
const stdev = (xs: number[]) => Math.sqrt(Math.max(0, variance(xs)));
const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
const isValidDateOnly = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
};
const pearson = (a: number[], b: number[]) => {
  const n = Math.min(a.length, b.length);
  if (n < 3) return null;
  const x = a.slice(-n), y = b.slice(-n), sx = stdev(x), sy = stdev(y);
  if (sx < 1e-12 || sy < 1e-12) return null;
  return x.reduce((s, v, i) => s + (v - mean(x)) * (y[i] - mean(y)), 0) / ((n - 1) * sx * sy);
};
const quantile = (xs: number[], p: number) => {
  if (!xs.length) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const h = (sorted.length - 1) * p, lo = Math.floor(h), hi = Math.min(sorted.length - 1, lo + 1);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (h - lo);
};
const rank = (xs: number[]) => {
  const sorted = xs.map((value, index) => ({ value, index })).sort((a, b) => a.value - b.value);
  const out = new Array<number>(xs.length);
  for (let i = 0; i < sorted.length;) {
    let j = i + 1;
    while (j < sorted.length && sorted[j].value === sorted[i].value) j++;
    const r = (i + j - 1) / 2 + 1;
    for (let k = i; k < j; k++) out[sorted[k].index] = r;
    i = j;
  }
  return out;
};
const normalCdf = (x: number) => {
  const z = Math.abs(x) / Math.sqrt(2), t = 1 / (1 + 0.3275911 * z);
  const erf = 1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-z * z);
  return 0.5 * (1 + Math.sign(x) * erf);
};
function alignedReturns(ds: ResearchDataset) {
  const maps = ds.assets.map((a) => new Map(a.points.map((p) => [p.date, p.close])));
  const dates = [...maps[0].keys()].filter((date) => maps.every((m) => m.has(date)));
  const returns = maps.map((m) => dates.slice(1).map((date, i) => m.get(date)! / m.get(dates[i])! - 1));
  return { dates: dates.slice(1), returns };
}
function correlationMatrixFor(series: number[][]): Array<Array<number | null>> {
  const stats = series.map((values) => ({ mean: mean(values), sd: stdev(values), values }));
  return stats.map((left, i) => stats.map((right, j) => {
    if (i === j) return 1;
    const n = Math.min(left.values.length, right.values.length);
    if (n < 3 || left.sd < 1e-12 || right.sd < 1e-12) return null;
    let covariance = 0;
    for (let k = 0; k < n; k++) covariance += (left.values[k] - left.mean) * (right.values[k] - right.mean);
    return covariance / ((n - 1) * left.sd * right.sd);
  }));
}
function crossSectionalWeights(signal: number[]) {
  const ranks = rank(signal), centered = ranks.map((x) => x - mean(ranks));
  const gross = centered.reduce((s, x) => s + Math.abs(x), 0);
  return gross > 1e-12 ? centered.map((x) => x / gross) : centered.map(() => 0);
}
function neweyWestMeanT(xs: number[]) {
  const n = xs.length, m = mean(xs);
  if (n < 20) return 0;
  const centered = xs.map((x) => x - m);
  const gamma0 = centered.reduce((s, x) => s + x * x, 0) / n;
  const lag = Math.min(10, Math.floor(4 * Math.pow(n / 100, 2 / 9)));
  let longRunVariance = gamma0;
  for (let k = 1; k <= lag; k++) {
    const covariance = centered.slice(k).reduce((s, x, i) => s + x * centered[i], 0) / n;
    const bartlett = 1 - k / (lag + 1);
    longRunVariance += 2 * bartlett * covariance;
  }
  const standardError = Math.sqrt(Math.max(1e-12, longRunVariance) / n);
  return m / standardError;
}
function sharpe(xs: number[]) {
  const vol = stdev(xs);
  return vol > 1e-12 ? mean(xs) / vol * Math.sqrt(252) : 0;
}
function maxDrawdown(xs: number[]) {
  let nav = 1, peak = 1, worst = 0;
  for (const r of xs) { nav *= 1 + r; peak = Math.max(peak, nav); worst = Math.min(worst, nav / peak - 1); }
  return Math.abs(worst) * 100;
}
function empiricalPValue(observed: number, samples: number[]) {
  return (1 + samples.filter((x) => x >= observed).length) / (samples.length + 1);
}

function isValidCalendarDateOnly(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const timestamp = Date.parse(value + 'T00:00:00.000Z');
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value;
}

export function buildMarketIntelligenceGraph(
  ds: ResearchDataset,
  entities: GraphEntityInput[] = [],
  relations: GraphRelationInput[] = [],
) {
  if (!isValidCalendarDateOnly(ds.asOf)) throw new Error('Research dataset as-of must be a valid calendar date.');
  if (!Array.isArray(entities) || entities.length > 1_000 || !Array.isArray(relations) || relations.length > 500) {
    throw new Error('Market intelligence graph input exceeds entity/relation limits.');
  }
  const { returns } = alignedReturns(ds);
  const correlations = correlationMatrixFor(returns);
  const entitySymbols = new Set<string>();
  for (const entity of entities) {
    if (!entity || typeof entity.symbol !== 'string' || !entity.symbol.trim() || entity.symbol.length > 32) {
      throw new Error('Graph entity symbols must be non-empty strings of at most 32 characters.');
    }
    const symbol = entity.symbol.trim().toUpperCase();
    if (!symbol || entitySymbols.has(symbol)) throw new Error('Graph entity symbols must be non-empty and unique after normalization.');
    entitySymbols.add(symbol);
  }
  const entityBySymbol = new Map(entities.map((e) => [e.symbol.trim().toUpperCase(), e]));
  const nodes = new Map<string, { id: string; label: string; kind: string; metadata: Record<string, unknown> }>();
  const edges: Edge[] = [];
  for (const asset of ds.assets) {
    const assetSymbol = asset.symbol.trim().toUpperCase();
    const meta: GraphEntityInput = entityBySymbol.get(assetSymbol) ?? { symbol: assetSymbol };
    nodes.set(assetSymbol, { id: assetSymbol, label: meta.name || assetSymbol, kind: 'security', metadata: { assetClass: asset.assetClass, currency: asset.currency, sector: meta.sector ?? null, industry: meta.industry ?? null, themes: meta.themes ?? [] } });
    for (const [kind, value] of [['sector', meta.sector], ['industry', meta.industry]] as const) {
      if (!value) continue;
      const id = `${kind}:${value.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      if (!nodes.has(id)) nodes.set(id, { id, label: value, kind, metadata: {} });
      edges.push({ from: asset.symbol, to: id, type: `belongs-to-${kind}`, weight: 1, evidence: 'metadata-derived' });
    }
    for (const theme of meta.themes ?? []) {
      const id = `theme:${theme.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      if (!nodes.has(id)) nodes.set(id, { id, label: theme, kind: 'theme', metadata: {} });
      edges.push({ from: asset.symbol, to: id, type: 'exposed-to-theme', weight: 1, evidence: 'metadata-derived' });
    }
  }
  // Counterparties without a price series remain first-class graph nodes.
  for (const entity of entities) {
    const id = entity.symbol.trim().toUpperCase();
    if (!nodes.has(id)) nodes.set(id, { id, label: entity.name || id, kind: entity.kind ?? 'company', metadata: { sector: entity.sector ?? null, industry: entity.industry ?? null, themes: entity.themes ?? [], priceSeriesAvailable: false } });
    for (const [kind, value] of [['sector', entity.sector], ['industry', entity.industry]] as const) {
      if (!value) continue;
      const target = `${kind}:${value.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      if (!nodes.has(target)) nodes.set(target, { id: target, label: value, kind, metadata: {} });
      if (!edges.some((edge) => edge.from === id && edge.to === target && edge.type === `belongs-to-${kind}`)) edges.push({ from: id, to: target, type: `belongs-to-${kind}`, weight: 1, evidence: 'metadata-derived' });
    }
    for (const theme of entity.themes ?? []) {
      const target = `theme:${theme.toLowerCase().replace(/[^a-z0-9]+/g, '-')}`;
      if (!nodes.has(target)) nodes.set(target, { id: target, label: theme, kind: 'theme', metadata: {} });
      if (!edges.some((edge) => edge.from === id && edge.to === target && edge.type === 'exposed-to-theme')) edges.push({ from: id, to: target, type: 'exposed-to-theme', weight: 1, evidence: 'metadata-derived' });
    }
  }
  for (const relation of relations) {
    const relationType = typeof relation?.type === 'string' ? relation.type.trim().toLowerCase() : '';
    if (!relation || typeof relation.from !== 'string' || typeof relation.to !== 'string' ||
        !/^[a-z][a-z0-9_-]{0,49}$/.test(relationType) ||
        typeof relation.source !== 'string' || !relation.source.trim() || relation.source.length > 500) {
      throw new Error('Every factual graph relation requires valid endpoints, a relation type and a source.');
    }
    const from = relation.from.trim().toUpperCase(), to = relation.to.trim().toUpperCase();
    if (!nodes.has(from) || !nodes.has(to) || from === to) throw new Error(`Graph relation references unknown or identical entities: ${from} -> ${to}`);
    if (!isValidCalendarDateOnly(relation.observedAt) || relation.observedAt > ds.asOf) {
      throw new Error('Every factual graph relation requires a source and a valid observedAt date no later than the dataset as-of date.');
    }
    edges.push({ from, to, type: relationType, weight: 1, evidence: 'user-supplied', source: relation.source.trim(), observedAt: relation.observedAt });
  }
  const correlationEdges: Edge[] = [];
  for (let i = 0; i < ds.assets.length; i++) for (let j = i + 1; j < ds.assets.length; j++) {
    const c = correlations[i][j];
    if (c !== null && Math.abs(c) >= 0.65) correlationEdges.push({ from: ds.assets[i].symbol.trim().toUpperCase(), to: ds.assets[j].symbol.trim().toUpperCase(), type: 'return-correlation', weight: Number(Math.abs(c).toFixed(4)), evidence: 'return-derived' });
  }
  edges.push(...correlationEdges);
  const degree = new Map<string, number>();
  for (const edge of edges) { degree.set(edge.from, (degree.get(edge.from) ?? 0) + edge.weight); degree.set(edge.to, (degree.get(edge.to) ?? 0) + edge.weight); }
  // Deterministic label propagation is a lightweight community diagnostic, not a causal taxonomy.
  const labels = new Map([...nodes.keys()].map((id) => [id, id]));
  for (let pass = 0; pass < 6; pass++) {
    for (const id of nodes.keys()) {
      const votes = new Map<string, number>();
      for (const edge of edges) {
        const neighbor = edge.from === id ? edge.to : edge.to === id ? edge.from : null;
        if (neighbor) { const label = labels.get(neighbor)!; votes.set(label, (votes.get(label) ?? 0) + edge.weight); }
      }
      const winner = [...votes.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))[0];
      if (winner) labels.set(id, winner[0]);
    }
  }
  return {
    datasetId: ds.datasetId,
    asOf: ds.asOf,
    nodes: [...nodes.values()].map((node) => ({ ...node, weightedDegree: Number((degree.get(node.id) ?? 0).toFixed(4)), community: labels.get(node.id) })),
    edges,
    communities: [...new Set(labels.values())].map((community) => ({ id: community, members: [...labels.entries()].filter(([, label]) => label === community).map(([id]) => id) })),
    centrality: [...nodes.keys()].map((id) => ({ id, weightedDegree: Number((degree.get(id) ?? 0).toFixed(4)) })).sort((a, b) => b.weightedDegree - a.weightedDegree),
    evidenceContract: { factualRelations: 'Only user-supplied relations with explicit source/date are treated as factual.', correlation: 'Return correlation is a statistical association, not evidence of causation, ownership or supply-chain links. Correlations use supplied local-currency returns and are not FX hedged.', metadata: 'Sector/theme edges inherit the supplied entity metadata and are not independently verified.' },
  };
}

type AlphaCandidate = { name: string; returns: number[]; meanRankIC: number; icObservations: number; sharpe: number; maxDrawdownPct: number; dsrProbability: number; fdrQValue: number; realityCheckPValue: number; pbo: number | null };
function approximateDsr(returns: number[], trials: number) {
  const n = returns.length, s = stdev(returns), sr = s > 0 ? mean(returns) / s : 0;
  if (n < 20 || s < 1e-12) return 0;
  const centered = returns.map((x) => (x - mean(returns)) / s);
  const skew = mean(centered.map((x) => x ** 3));
  const kurtosis = mean(centered.map((x) => x ** 4));
  const trialCount = Math.max(2, trials);
  const expectedMaxStandardNormal = Math.sqrt(2 * Math.log(trialCount)) - (Math.log(Math.log(trialCount)) + Math.log(4 * Math.PI)) / (2 * Math.sqrt(2 * Math.log(trialCount)));
  // Sharpe is measured at the return sampling frequency; do not mix it with an annualized threshold.
  const varianceSr = Math.max(1e-8, (1 - skew * sr + ((kurtosis - 1) / 4) * sr * sr) / (n - 1));
  const expectedMaxSr = Math.sqrt(varianceSr) * expectedMaxStandardNormal;
  return clamp(normalCdf((sr - expectedMaxSr) / Math.sqrt(varianceSr)), 0, 1);
}
function blockRealityCheck(candidateReturns: number[][], replicates = 1000, blockLength = 5, seed = 1729) {
  if (!candidateReturns.length || candidateReturns[0].length < 30) return candidateReturns.map(() => 1);
  const n = candidateReturns[0].length;
  if (candidateReturns.some((series) => series.length !== n)) throw new Error('Reality Check candidates must share the same observation window.');
  const observed = Math.max(...candidateReturns.map((r) => mean(r) / Math.max(1e-9, stdev(r)) * Math.sqrt(n)));
  const nullReturns = candidateReturns.map((r) => r.map((x) => x - mean(r)));
  let state = seed >>> 0;
  const nextRandom = () => {
    state ^= state << 13; state ^= state >>> 17; state ^= state << 5;
    return (state >>> 0) / 0x1_0000_0000;
  };
  let exceed = 0;
  // Use common circular block-bootstrap indices across candidates to preserve their cross-strategy dependence.
  for (let b = 0; b < replicates; b++) {
    const indices: number[] = [];
    while (indices.length < n) {
      const start = Math.floor(nextRandom() * n);
      for (let k = 0; k < blockLength && indices.length < n; k++) indices.push((start + k) % n);
    }
    const maxStatistic = Math.max(...nullReturns.map((series) => {
      const sample = indices.map((index) => series[index]);
      return mean(sample) / Math.max(1e-9, stdev(sample)) * Math.sqrt(n);
    }));
    if (maxStatistic >= observed) exceed++;
  }
  // This is one family-wise Reality Check p-value, repeated on each candidate for convenient comparison.
  const p = (exceed + 1) / (replicates + 1);
  return candidateReturns.map(() => p);
}
function estimatePbo(matrix: number[][], blocks = 8): number | null {
  const n = matrix[0]?.length ?? 0;
  if (matrix.length < 2 || n < blocks * 8) return null;
  const half = Math.floor(blocks / 2);
  const combinations: number[][] = [];
  const choose = (start: number, picked: number[]) => {
    if (picked.length === half) { combinations.push([...picked]); return; }
    for (let i = start; i < blocks; i++) choose(i + 1, [...picked, i]);
  };
  choose(0, []);
  const selected = combinations.length > 70 ? combinations.filter((_, i) => i % Math.ceil(combinations.length / 70) === 0) : combinations;
  let overfit = 0, valid = 0;
  for (const inBlocks of selected) {
    const inSet = new Set(inBlocks), inIdx: number[] = [], outIdx: number[] = [];
    for (let b = 0; b < blocks; b++) {
      const start = Math.floor(b * n / blocks), end = Math.floor((b + 1) * n / blocks);
      for (let k = start; k < end; k++) (inSet.has(b) ? inIdx : outIdx).push(k);
    }
    if (outIdx.length < 8) continue;
    const score = (series: number[], idx: number[]) => {
      const values = idx.map((i) => series[i]);
      return mean(values) / Math.max(1e-9, stdev(values));
    };
    let best = 0;
    for (let i = 1; i < matrix.length; i++) if (score(matrix[i], inIdx) > score(matrix[best], inIdx)) best = i;
    const outRanks = rank(matrix.map((series) => score(series, outIdx)));
    const percentile = (outRanks[best] - 0.5) / matrix.length;
    if (percentile < 0.5) overfit++;
    valid++;
  }
  return valid ? overfit / valid : null;
}
export function runAlphaDiscoveryLab(ds: ResearchDataset, oneWayCostBps = 10) {
  const { dates, returns } = alignedReturns(ds);
  if (dates.length < 90) throw new Error('Alpha discovery requires at least 90 aligned return observations for robust diagnostics.');
  if (!Number.isFinite(oneWayCostBps) || oneWayCostBps < 0 || oneWayCostBps > 200) throw new Error('One-way transaction cost must be between 0 and 200 bps.');
  const definitions = [
    { name: 'Cross-sectional momentum 20d', lookback: 20, kind: 'momentum' },
    { name: 'Short-term reversal 5d', lookback: 5, kind: 'reversal' },
    { name: 'Low volatility 20d', lookback: 20, kind: 'lowvol' },
    { name: 'Volume surprise 20d', lookback: 20, kind: 'volume' },
  ] as const;
  const volumeSurpriseByAsset = ds.assets.map((asset) => new Map(asset.points.map((point, index) => {
    const history = asset.points.slice(Math.max(0, index - 20), index).map((item) => item.volume ?? 0);
    const surprise = index >= 20 ? Math.log1p(point.volume ?? 0) - Math.log1p(mean(history)) : 0;
    return [point.date, surprise] as [string, number];
  })));
  const series = definitions.map(() => [] as number[]);
  const ics = definitions.map(() => [] as number[]);
  const priorWeights: Array<number[] | null> = definitions.map(() => null);
  const turnoverSeries = definitions.map(() => [] as number[]);
  for (let t = 25; t < dates.length - 1; t++) {
    const signals = definitions.map((d) => returns.map((r, i) => {
      if (d.kind === 'momentum') return r.slice(t - d.lookback + 1, t + 1).reduce((p, x) => p * (1 + x), 1) - 1;
      if (d.kind === 'reversal') return -r.slice(t - d.lookback + 1, t + 1).reduce((p, x) => p * (1 + x), 1) + 1;
      if (d.kind === 'lowvol') return -stdev(r.slice(t - d.lookback + 1, t + 1));
      return volumeSurpriseByAsset[i].get(dates[t]) ?? 0;
    }));
    const next = returns.map((r) => r[t + 1]);
    signals.forEach((signal, k) => {
      const weights = crossSectionalWeights(signal);
      const grossReturn = weights.reduce((sum, weight, i) => sum + weight * next[i], 0);
      const previous = priorWeights[k];
      const turnover = previous ? 0.5 * weights.reduce((sum, weight, i) => sum + Math.abs(weight - previous[i]), 0) : 0.5;
      turnoverSeries[k].push(turnover);
      series[k].push(grossReturn - turnover * oneWayCostBps / 10000);
      priorWeights[k] = weights;
      const ic = pearson(rank(signal), rank(next));
      if (ic !== null) ics[k].push(ic);
    });
  }
  const pValues = series.map((r) => 1 - normalCdf(neweyWestMeanT(r)));
  const order = pValues.map((p, i) => ({ p, i })).sort((a, b) => a.p - b.p);
  const q = new Array<number>(pValues.length).fill(1);
  let running = 1;
  for (let k = order.length - 1; k >= 0; k--) { running = Math.min(running, order[k].p * order.length / (k + 1)); q[order[k].i] = clamp(running, 0, 1); }
  const rc = blockRealityCheck(series);
  const pbo = estimatePbo(series);
  const candidates: AlphaCandidate[] = definitions.map((d, i) => ({
    name: d.name, returns: series[i], meanRankIC: mean(ics[i]), icObservations: ics[i].length,
    sharpe: sharpe(series[i]), maxDrawdownPct: maxDrawdown(series[i]),
    dsrProbability: approximateDsr(series[i], definitions.length), fdrQValue: q[i], realityCheckPValue: rc[i], pbo,
  }));
  return {
    datasetId: ds.datasetId, observations: dates.length,
    executionAssumptions: { oneWayCostBps, costModel: 'Net factor returns deduct estimated one-way cost times 50% of gross-weight turnover at each rebalance; no spread, market-impact or capacity model.' },
    candidates: candidates.map(({ returns: _returns, ...candidate }) => ({ ...candidate, averageOneWayTurnoverPct: Number((mean(turnoverSeries[definitions.findIndex((d) => d.name === candidate.name)]) * 100).toFixed(2)) })).sort((a, b) => b.sharpe - a.sharpe),
    controls: { falseDiscoveryRate: 'Benjamini-Hochberg q-values across this declared factor family, using Newey-West/Bartlett long-run variance t-statistics.', deflatedSharpe: 'Approximation using sample skew/kurtosis and an expected-maximum Sharpe adjustment; not a substitute for a full probabilistic Sharpe implementation.', realityCheck: 'Circular moving-block bootstrap of the maximum studentized mean; 1,000 deterministic resamples, exploratory resolution only.', pbo: 'Combinatorially symmetric cross-validation proxy using up to 70 train/test block partitions; small candidate families produce coarse estimates.', serialDependence: 'Newey-West mean t-statistic with data-dependent lag capped at 10; block bootstrap separately accounts for short-range dependence.', overlappingWindows: 'Signals are evaluated one step ahead; serial dependence and multiple research iterations remain material risks.' },
    researchGate: candidates.some((candidate) => candidate.dsrProbability > 0.95 && candidate.fdrQValue < 0.05 && candidate.realityCheckPValue < 0.05 && (candidate.pbo ?? 1) < 0.5) ? 'CANDIDATE_FOR_INDEPENDENT_HOLDOUT' : 'NO_ALPHA_PROMOTION',
    currencyCaveat: 'Returns are calculated in each asset’s supplied local currency. No FX conversion or hedge is applied; mixed-currency portfolios must be normalized before investment interpretation.',
    warning: 'These diagnostics are screening evidence only. They do not prove persistent alpha, capacity, execution feasibility or live profitability.',
  };
}

export function runSystemicRiskObservatory(ds: ResearchDataset) {
  const { dates, returns } = alignedReturns(ds);
  if (dates.length < 40) throw new Error('Systemic risk analysis requires at least 40 aligned observations.');
  const portfolio = dates.map((_, t) => mean(returns.map((r) => r[t])));
  const var95 = -quantile(portfolio, 0.05), var99 = -quantile(portfolio, 0.01);
  const tailThreshold = quantile(portfolio, 0.05);
  const tailIdx = portfolio.map((r, i) => r <= tailThreshold ? i : -1).filter((i) => i >= 0);
  const pairwiseCorrelations = correlationMatrixFor(returns);
  const assets = ds.assets.map((asset, i) => {
    const tailReturns = tailIdx.map((t) => returns[i][t]);
    const beta = pearson(returns[i], portfolio);
    const corr = pairwiseCorrelations[i].filter((_, j) => j !== i);
    const crashProbability = returns[i].filter((r) => r < -0.03).length / returns[i].length;
    return { symbol: asset.symbol, componentExpectedShortfallPct: -mean(tailReturns) * 100 / ds.assets.length, volatilityPct: stdev(returns[i]) * Math.sqrt(252) * 100, betaToEqualWeight: beta, marginalExpectedShortfallPct: -mean(tailReturns) * 100, crashDayLossPct: -quantile(returns[i], 0.01) * 100, probabilityDailyLossOver3Pct: crashProbability, averageAbsoluteCorrelation: mean(corr.filter((x): x is number => x !== null).map((x) => Math.abs(x))), tailObservations: tailReturns.length };
  });
  const correlationMatrix = ds.assets.map((asset, i) => ({ symbol: asset.symbol, values: pairwiseCorrelations[i] }));
  const scenarios = [
    { name: 'Global risk-off', shockPct: -8, highBetaMultiplier: 1.35, liquidityHaircutPct: 35 },
    { name: 'Rates repricing', shockPct: -5, highBetaMultiplier: 1.15, liquidityHaircutPct: 20 },
    { name: 'Technology drawdown', shockPct: -12, highBetaMultiplier: 1.45, liquidityHaircutPct: 40 },
    { name: 'Energy supply shock', shockPct: -4, highBetaMultiplier: 0.9, liquidityHaircutPct: 25 },
    { name: 'Funding and liquidity squeeze', shockPct: -10, highBetaMultiplier: 1.25, liquidityHaircutPct: 60 },
  ].map((s) => ({ ...s, equalWeightPortfolioLossPct: s.shockPct, stressLossPct: s.shockPct * s.highBetaMultiplier }));
  return {
    datasetId: ds.datasetId, observations: dates.length,
    portfolioTailRisk: { historicalVaR95DailyPct: var95 * 100, historicalVaR99DailyPct: var99 * 100, historicalExpectedShortfall95DailyPct: -mean(tailIdx.map((i) => portfolio[i])) * 100, tailObservationCount: tailIdx.length },
    correlationMatrix, assetContributions: assets.sort((a, b) => b.componentExpectedShortfallPct - a.componentExpectedShortfallPct),
    contagionNetwork: assets.map((a) => ({ symbol: a.symbol, systemicImportance: Number((a.averageAbsoluteCorrelation * (1 + a.marginalExpectedShortfallPct / 100)).toFixed(4)), avgAbsCorrelation: a.averageAbsoluteCorrelation, marginalExpectedShortfallPct: a.marginalExpectedShortfallPct })).sort((a, b) => b.systemicImportance - a.systemicImportance),
    scenarios,
    currencyCaveat: 'Historical returns remain in each asset’s local currency. Cross-currency aggregation is not hedged or converted into a common base currency.',
    liquidityCaveat: 'Volume, bid-ask spread, market depth, borrow availability and market impact are not represented by close-only data. Liquidity haircuts are scenario assumptions, not measured execution costs.',
    methodology: 'Equal-weighted aligned return proxy, historical tail conditioning and pairwise Pearson dependence. Not a full structural contagion, copula, liquidity-adjusted VaR or regulatory capital model.',
  };
}

export type GovernedModelInput = {
  modelId: string; version: string; family: string; datasetId: string; codeHash: string; featureSchemaHash: string;
  randomSeed: number; oosSamples: number; oosSharpe: number; maxDrawdownPct: number; dsrProbability: number;
  psiMax: number; calibrationError: number; pointInTimeValidated: boolean; independentHoldout: boolean;
  residualCorrelation?: Record<string, number>;
};
export function evaluateModelGovernance(models: GovernedModelInput[]) {
  if (models.length > 64) throw new Error('At most 64 models can be evaluated in one governance batch.');
  const ids = new Set<string>();
  const evaluations = models.map((m) => {
    if (!m.modelId || !m.version || !m.datasetId || !m.codeHash || !m.featureSchemaHash) throw new Error('Model lineage identifiers and hashes are mandatory.');
    if (ids.has(m.modelId)) throw new Error(`Duplicate modelId: ${m.modelId}`);
    ids.add(m.modelId);
    const reasons: string[] = [];
    if (m.oosSamples < 100) reasons.push('Fewer than 100 independent OOS observations.');
    if (!m.pointInTimeValidated) reasons.push('Point-in-time data validation not attested.');
    if (!m.independentHoldout) reasons.push('No independent holdout evaluation.');
    if (m.dsrProbability < 0.95) reasons.push('Deflated Sharpe probability below 95%.');
    if (m.maxDrawdownPct > 30) reasons.push('Maximum drawdown exceeds 30%.');
    if (m.psiMax > 0.25) reasons.push('Feature drift PSI exceeds 0.25.');
    if (m.calibrationError > 0.1) reasons.push('Calibration error exceeds 10%.');
    const eligible = reasons.length === 0;
    const score = eligible ? Math.max(0, m.oosSharpe) * m.dsrProbability * (1 - clamp(m.maxDrawdownPct / 100, 0, 0.8)) * (1 - clamp(m.psiMax, 0, 0.8)) * (1 - clamp(m.calibrationError, 0, 0.8)) : 0;
    return { ...m, eligibleForPaper: eligible, recommendedStage: eligible ? 'PAPER' : 'RESEARCH', reasons, governanceScore: score };
  });
  const eligible = evaluations.filter((m) => m.eligibleForPaper && m.governanceScore > 0);
  const raw = eligible.map((m) => {
    const peerCorrelations = eligible.filter((peer) => peer.modelId !== m.modelId).map((peer) => {
      const direct = m.residualCorrelation?.[peer.modelId];
      const reverse = peer.residualCorrelation?.[m.modelId];
      return Math.abs(direct ?? reverse ?? 0.5);
    });
    const averageResidualCorrelation = mean(peerCorrelations);
    const diversityMultiplier = Math.max(0.25, 1 - 0.65 * averageResidualCorrelation);
    return { id: m.modelId, weight: m.governanceScore * diversityMultiplier, averageResidualCorrelation, diversityMultiplier };
  });
  const total = raw.reduce((s, x) => s + x.weight, 0);
  const weights = new Map<string, number>();
  if (total > 0) {
    let remaining = 1, active = raw.map((x) => ({ ...x }));
    while (active.length && remaining > 1e-9) {
      const sum = active.reduce((s, x) => s + x.weight, 0);
      let capped = false;
      for (const item of [...active]) {
        const proposed = remaining * item.weight / sum;
        if (proposed > 0.35) { weights.set(item.id, 0.35); remaining -= 0.35; active = active.filter((x) => x.id !== item.id); capped = true; }
      }
      if (!capped) { for (const item of active) weights.set(item.id, remaining * item.weight / sum); remaining = 0; }
    }
  }
  return {
    evaluations: evaluations.map((m) => {
      const diversity = raw.find((item) => item.id === m.modelId);
      return { ...m, averageResidualCorrelation: diversity?.averageResidualCorrelation ?? null, diversityMultiplier: diversity?.diversityMultiplier ?? 0, diversityAdjustedScore: diversity?.weight ?? 0, proposedEnsembleWeightPct: Number(((weights.get(m.modelId) ?? 0) * 100).toFixed(2)), productionPromotion: 'REQUIRES_HUMAN_APPROVAL_AND_SEPARATE_PAPER_EVIDENCE' };
    }),
    ensemble: { eligibleModelCount: eligible.length, weights: [...weights.entries()].map(([modelId, weightPct]) => ({ modelId, weightPct: Number((weightPct * 100).toFixed(2)) })), allocatedWeightPct: Number((([...weights.values()].reduce((sum, weight) => sum + weight, 0)) * 100).toFixed(2)), unallocatedWeightPct: Number((Math.max(0, 1 - [...weights.values()].reduce((sum, weight) => sum + weight, 0)) * 100).toFixed(2)), weighting: 'OOS performance utility multiplied by a residual-diversity discount, with a hard 35% per-model cap; any weight that cannot be allocated without breaching the cap remains explicitly unallocated rather than being silently redistributed.', note: 'Residual correlation is caller-supplied and must be computed from strictly OOS residuals on the same evaluation window. Missing pairwise values use a conservative 0.5 correlation prior. Unallocated weight is cash/reserve, not a missing model weight.' },
    releasePolicy: ['Research -> Paper requires independent holdout, PIT lineage, >=100 OOS samples, DSR probability >=95%, max drawdown <=30%, PSI <=0.25 and calibration error <=10%.', 'Paper -> Production is never automatic; requires human approval, deployment review, rollback plan and independently verified live/paper evidence.'],
  };
}
