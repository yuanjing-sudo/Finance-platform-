import 'dotenv/config';
import express, { type Response } from 'express';
import path from 'path';
import fs from 'fs';
import { z } from 'zod';
import {
  DATA_SOURCE_LABEL,
  MARKET_INDICES,
  SECTOR_ROTATION,
  SNAPSHOT_TIMESTAMP,
  SPY_BARS,
} from './server/data/marketData.ts';
import {
  fetchLiveCrypto,
  getLiveDataSourceLabel,
  getLiveTimestamp,
  getLiveStatusSummary,
  syncLiveEquitiesAndIndices,
} from './server/data/liveMarketService.ts';
import { runEventDrivenBacktest } from './server/engines/backtestEngine.ts';
import {
  generateDailyMarketBrief,
  runCopilotQuery,
  runDeepWebResearch,
  runMultiAgentResearch,
  semanticSearchSecurities,
} from './server/engines/geminiService.ts';
import { computePortfolioAnalytics } from './server/engines/portfolioEngine.ts';
import {
  ALL_CATALYSTS,
  ALL_NEWS,
  ALL_SECURITY_SEEDS,
  getMarketRegime,
  getSecurityByTicker,
  getSecurityUniverse,
  invalidateQuantCache,
  runDataQualityChecks,
} from './server/engines/quantEngine.ts';
import { analyticsRouter } from './server/routes/analyticsRoutes.ts';
import { liveRouter } from './server/routes/liveRoutes.ts';
import { assessProviderFeedHealth, getFeedHealth } from './server/data/feedHealth.ts';
import { getProviderResilienceSnapshot } from './server/data/providerResilience.ts';
import { loadState, placePaperOrder, saveState } from './server/store.ts';
import { requestContext, createRateLimiter, apiErrorHandler } from './server/middleware/httpHardening.ts';
import { calculatePerformanceAnalytics } from './server/quant/performanceAnalytics.ts';
import { runRollingWalkForward } from './server/quant/rollingWalkForward.ts';
import { runFactorModel } from './server/quant/factorResearch.ts';
import { adjustMultipleTests, bootstrapMeanCI, evaluateRegimeStability } from './server/quant/researchValidation.ts';
import { createResearchRun, getResearchRun } from './server/db/researchRunRepository.ts';
import { randomUUID } from 'node:crypto';
import { runBlockBootstrapMonteCarlo } from './server/quant/monteCarlo.ts';
import { calculatePortfolioRisk } from './server/quant/portfolioRisk.ts';



const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.disable('x-powered-by');
app.use(requestContext);
app.use(express.json({ limit: '1mb', strict: true }));

// Bounded in-process limiter for single-instance deployments. Put a shared
// gateway/Redis limiter in front of horizontally scaled production instances.
const aiRateLimit = createRateLimiter({ keyPrefix: 'ai', windowMs: 60_000, maxRequests: 25 });
const quantRateLimit = createRateLimiter({ keyPrefix: 'quant', windowMs: 60_000, maxRequests: 12 });

app.post('/api/research/monte-carlo', quantRateLimit, (req, res) => {
  const schema = z.object({
    returns: z.array(z.number().finite().gt(-1)).min(30).max(5000),
    horizonObservations: z.number().int().min(1).max(1000),
    paths: z.number().int().min(100).max(20000),
    blockLength: z.number().int().min(1).max(60),
    seed: z.number().int().min(0).max(2147483647),
    drawdownThresholdPct: z.number().gt(0).lt(100).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid Monte Carlo request.', details: parsed.error.flatten() });
  try { return res.json({ result: runBlockBootstrapMonteCarlo(parsed.data.returns, parsed.data), requestId: res.getHeader('x-request-id') }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Monte Carlo simulation failed.' }); }
});

const factorObservationSchema = z.object({
  time: z.string().datetime({ offset: true }),
  portfolioReturn: z.number().finite().gt(-1),
  benchmarkReturn: z.number().finite().gt(-1).optional(),
  factors: z.record(z.string(), z.number().finite()),
});
app.post('/api/research/portfolio-risk', quantRateLimit, (req, res) => {
  const schema = z.object({
    assets: z.array(z.object({
      symbol: z.string().min(1).max(20),
      weight: z.number().finite().min(-5).max(5),
      returns: z.array(z.number().finite().gt(-1)).min(30).max(5000),
    })).min(1).max(50),
    periodsPerYear: z.number().int().min(1).max(366),
    covarianceShrinkage: z.number().min(0).max(1).optional(),
    ewmaLambda: z.number().gt(0).lt(1).optional(),
    varConfidence: z.number().gt(0.5).lt(1).optional(),
    stressScenarios: z.array(z.object({
      name: z.string().min(1).max(80),
      assetShocks: z.record(z.string(), z.number().finite().gt(-1).lt(10)),
    })).max(20).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid portfolio-risk request.', details: parsed.error.flatten() });
  try {
    return res.json({ result: calculatePortfolioRisk(parsed.data.assets, parsed.data), requestId: res.getHeader('x-request-id') });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : 'Portfolio risk analysis failed.' });
  }
});

app.post('/api/research/factor-model', quantRateLimit, (req, res) => {
  const schema = z.object({
    observations: z.array(factorObservationSchema).min(30).max(5000),
    factors: z.array(z.string().min(1).max(60)).min(1).max(12),
    periodsPerYear: z.number().int().min(1).max(366),
    rollingWindow: z.number().int().min(30).max(5000).optional(),
    bootstrapSamples: z.number().int().min(100).max(5000).optional(),
    seed: z.number().int().min(0).max(2147483647).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid factor-model request.', details: parsed.error.flatten() });
  try { return res.json({ result: runFactorModel(parsed.data.observations, parsed.data), requestId: res.getHeader('x-request-id') }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Factor model failed.' }); }
});

app.post('/api/research/validation', quantRateLimit, (req, res) => {
  const schema = z.object({
    returns: z.array(z.number().finite()).min(10).max(10000),
    observations: z.array(z.object({
      time: z.string().datetime({ offset: true }),
      strategyReturn: z.number().finite().gt(-1),
      regime: z.string().min(1).max(80),
    })).min(1).max(10000),
    tests: z.array(z.object({ id: z.string().min(1).max(120), pValue: z.number().min(0).max(1) })).max(1000),
    bootstrapSamples: z.number().int().min(500).max(10000).optional(),
    seed: z.number().int().min(0).max(2147483647).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid research-validation request.', details: parsed.error.flatten() });
  try {
    return res.json({
      bootstrapMean: bootstrapMeanCI(parsed.data.returns, parsed.data.bootstrapSamples, parsed.data.seed),
      regimeStability: evaluateRegimeStability(parsed.data.observations),
      multipleTesting: adjustMultipleTests(parsed.data.tests),
      caveats: ['IID bootstrap intervals may understate uncertainty with serial dependence.', 'Regime splits are descriptive and depend on the supplied regime labels.', 'Adjusted p-values do not correct data snooping outside the submitted test family.'],
      requestId: res.getHeader('x-request-id'),
    });
  } catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Validation analysis failed.' }); }
});

const researchRunSchema = z.object({
  strategyVersion: z.string().min(1).max(120),
  modelVersion: z.string().min(1).max(120),
  config: z.record(z.string(), z.unknown()),
  datasetManifest: z.record(z.string(), z.unknown()),
  codeCommit: z.string().max(80).optional(),
  randomSeed: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).optional(),
  inputs: z.array(z.object({
    inputType: z.string().min(1).max(80),
    inputKey: z.string().min(1).max(240),
    snapshotHash: z.string().regex(/^[a-f0-9]{64}$/i),
    asOf: z.string().datetime({ offset: true }),
  })).max(500),
});
app.post('/api/research/runs', quantRateLimit, async (req, res) => {
  const parsed = researchRunSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid research-run manifest.', details: parsed.error.flatten() });
  try {
    const runId = randomUUID();
    await createResearchRun({ runId, ...parsed.data });
    return res.status(201).json({ runId, status: 'queued', requestId: res.getHeader('x-request-id') });
  } catch (error) {
    const missingDb = !process.env.DATABASE_URL;
    return res.status(missingDb ? 503 : 500).json({ error: missingDb ? 'Research registry is unavailable: DATABASE_URL is not configured.' : 'Research run could not be persisted.' });
  }
});
app.get('/api/research/runs/:runId', quantRateLimit, async (req, res) => {
  if (!z.string().uuid().safeParse(req.params.runId).success) return res.status(400).json({ error: 'Invalid research run ID.' });
  try {
    const run = await getResearchRun(req.params.runId);
    return run ? res.json({ run }) : res.status(404).json({ error: 'Research run not found.' });
  } catch {
    return res.status(!process.env.DATABASE_URL ? 503 : 500).json({ error: !process.env.DATABASE_URL ? 'Research registry is unavailable.' : 'Research run lookup failed.' });
  }
});



function getErrStatusAndMessage(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : 'Unexpected server error';
  if (msg.includes('GEMINI_API_KEY')) return { status: 503, message: 'AI research provider is not configured on the server.' };
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return { status: 429, message: 'AI quota reached. Check Settings > Secrets for your API key billing tier.' };
  }
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return { status: 403, message: 'API key rejected. Please verify your key in Settings > Secrets.' };
  }
  return { status: 500, message: 'Internal server error. Use the request ID to locate the server log.' };
}

app.use('/api', analyticsRouter);
app.use('/api', liveRouter);
// ---------- Operational health and quantitative research APIs ----------
app.get('/api/system/health', (_req, res) => {
  res.json({ status: 'ok', service: 'meridian-api', timestamp: new Date().toISOString() });
});

app.get('/api/system/readiness', (_req, res) => {
  const redisConfigured = Boolean(process.env.REDIS_URL);
  const checks = {
    api: 'ready',
    persistence: 'portfolio_orders_still_use_prototype_json_store',
    researchRegistry: process.env.DATABASE_URL ? 'configured_connection_not_verified' : 'not_configured',
    distributedRateLimit: redisConfigured ? 'configured_not_verified' : 'single_process_only',
  };
  // DATABASE_URL alone is not evidence of a working, migrated, backed-up database.
  const ready = false;
  res.status(ready ? 200 : 503).json({
    status: ready ? 'ready' : 'degraded',
    checks,
    note: 'Configuration presence is not a successful connection check. Database migrations, connectivity, backups and restore tests must be verified separately.',
    timestamp: new Date().toISOString(),
  });
});

const periodicReturnSchema = z.object({
  time: z.string().datetime({ offset: true }),
  return: z.number().finite().gt(-1).lt(10),
});
app.post('/api/research/performance', quantRateLimit, (req, res) => {
  const schema = z.object({
    returns: z.array(periodicReturnSchema).min(1).max(5000),
    periodsPerYear: z.number().int().min(1).max(366),
    annualRiskFreeRate: z.number().gt(-1).optional(),
    varConfidence: z.number().gt(0.5).lt(1).optional(),
    minimumObservations: z.number().int().min(2).max(5000).optional(),
    hacLag: z.number().int().min(0).max(50).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid periodic return series.', details: parsed.error.flatten() });
  try {
    const analytics = calculatePerformanceAnalytics(parsed.data.returns, {
      periodsPerYear: parsed.data.periodsPerYear,
      annualRiskFreeRate: parsed.data.annualRiskFreeRate,
      varConfidence: parsed.data.varConfidence,
      minimumObservations: parsed.data.minimumObservations,
      hacLag: parsed.data.hacLag,
    });
    res.json({ analytics, methodology: 'Portfolio-level periodic return analytics; Sharpe/Sortino are suppressed below the configured minimum sample.', requestId: res.getHeader('x-request-id') });
  } catch {
    res.status(400).json({ error: 'Unable to calculate performance analytics from the supplied series.' });
  }
});

app.post('/api/research/walk-forward', quantRateLimit, (req, res) => {
  const observation = z.object({
    id: z.string().min(1).max(120),
    symbol: z.string().min(1).max(20),
    featureAvailableAt: z.string().datetime({ offset: true }),
    labelAvailableAt: z.string().datetime({ offset: true }),
    score: z.number().min(0).max(100),
    forwardReturnPct: z.number().finite().gt(-100),
  });
  const schema = z.object({
    observations: z.array(observation).min(20).max(10000),
    minimumTrainingObservations: z.number().int().min(10).max(8000),
    testWindowObservations: z.number().int().min(2).max(2000),
    stepObservations: z.number().int().min(1).max(2000).optional(),
    scoreThreshold: z.number().min(0).max(100),
    transactionCostBps: z.number().min(0).max(500),
    slippageBps: z.number().min(0).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid walk-forward evaluation request.', details: parsed.error.flatten() });
  try {
    const result = runRollingWalkForward(parsed.data.observations, {
      minimumTrainingObservations: parsed.data.minimumTrainingObservations,
      testWindowObservations: parsed.data.testWindowObservations,
      stepObservations: parsed.data.stepObservations,
      scoreThreshold: parsed.data.scoreThreshold,
      transactionCostBps: parsed.data.transactionCostBps,
      slippageBps: parsed.data.slippageBps,
    });
    res.json({ result, requestId: res.getHeader('x-request-id') });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Walk-forward evaluation failed.' });
  }
});

// ---------- Feed integrity / provider health ----------
app.get('/api/system/provider-resilience', (_req, res) => {
  const providers = getProviderResilienceSnapshot();
  res.json({ providers, checkedAt: new Date().toISOString() });
});

app.get('/api/system/feed-health', (_req, res) => {
  const referenceSnapshot = getFeedHealth({
    sourceLabel: DATA_SOURCE_LABEL,
    snapshotTimestamp: SNAPSHOT_TIMESTAMP,
    verifiedSource: false,
  });
  const providerFeeds = getLiveStatusSummary().providers.map((provider) =>
    assessProviderFeedHealth({
      providerId: provider.id,
      providerName: provider.name,
      providerStatus: provider.status,
      lastSync: provider.lastSync,
      recordsLoaded: provider.recordsLoaded,
    })
  );
  res.json({
    referenceSnapshot,
    providerFeeds,
    liveProviderCount: providerFeeds.filter((feed) => feed.liveSignalsEligible).length,
    checkedAt: new Date().toISOString(),
    policy: 'Fail closed: only provider-specific LIVE feeds with accepted records and fresh timestamps are eligible. The reference snapshot remains simulated.',
  });
});


// ---------- Market Overview & Regime ----------
app.get('/api/market/overview', (_req, res) => {
  const universe = getSecurityUniverse();
  const regime = getMarketRegime();
  const state = loadState();
  const portfolio = computePortfolioAnalytics(state.cash, state.positions, state.journal);

  const whatChangedFeed = universe
    .filter((s) => s.whatChangedToday.length > 0)
    .slice(0, 8)
    .map((s) => ({
      ticker: s.ticker,
      company: s.company,
      changePct: s.changePct,
      setupScore: s.setup.total,
      earlyMoveState: s.earlyMove.state,
      note: s.whatChangedToday[0],
    }));

  res.json({
    regime,
    indices: MARKET_INDICES,
    sectors: SECTOR_ROTATION,
    topSetups: universe.slice(0, 8).map(toSummary),
    upcomingCatalysts: [...ALL_CATALYSTS].sort((a, b) => a.daysAway - b.daysAway).slice(0, 7),
    breakingNews: ALL_NEWS.slice(0, 6),
    whatChanged: whatChangedFeed,
    portfolioAlerts: portfolio.hiddenConcentrationAlerts,
    triggeredAlerts: state.alerts.filter((a) => a.status === 'Triggered'),
    dataSource: getLiveDataSourceLabel(),
    timestamp: getLiveTimestamp(),
  });
});

function toSummary(s: ReturnType<typeof getSecurityUniverse>[number]) {
  return {
    ticker: s.ticker,
    company: s.company,
    sector: s.sector,
    industry: s.industry,
    marketCapB: s.marketCapB,
    marketCapTier: s.marketCapTier,
    themeTags: s.themeTags,
    price: s.price,
    change: s.change,
    changePct: s.changePct,
    beta: s.beta,
    riskScore: s.riskScore,
    setupScore: s.setup.total,
    setupConfidence: s.setup.confidenceLabel,
    setupPenalties: s.setup.penalties,
    setupComponents: s.setup.components,
    earlyMoveScore: s.earlyMove.score,
    earlyMoveState: s.earlyMove.state,
    earlyMoveDelta: s.earlyMove.deltaFromPrior,
    pattern: s.technicals.pattern,
    trend: s.technicals.trend,
    relVolume: s.technicals.relVolume,
    rsi14: s.technicals.rsi14,
    rs1m: s.technicals.rs1m,
    rs3m: s.technicals.rs3m,
    atrPct: s.technicals.atrPct,
    drawdownPct: s.technicals.drawdownFromHighPct,
    revenueGrowthYoY: s.fundamentals.revenueGrowthYoY,
    revenueAcceleration: s.fundamentals.revenueAcceleration,
    epsGrowthYoY: s.fundamentals.epsGrowthYoY,
    grossMargin: s.fundamentals.grossMargin,
    operatingMargin: s.fundamentals.operatingMargin,
    fcfYield: s.fundamentals.fcfYield,
    roic: s.fundamentals.roic,
    guidanceTrend: s.fundamentals.guidanceTrend,
    earningsRevision30dPct: s.fundamentals.earningsRevision30dPct,
    evRevenue: s.fundamentals.evRevenue,
    forwardPE: s.fundamentals.forwardPE,
    peg: s.fundamentals.peg,
    shortInterestPct: s.structure.shortInterestPct,
    shortUtilizationPct: s.structure.shortUtilizationPct,
    optionsFlow: s.structure.unusualOptionsFlow,
    optionsIvRank: s.structure.optionsIvRank,
    institutionalChangeQoQPct: s.structure.institutionalChangeQoQPct,
    insiderNet90dM: s.structure.insiderNet90dM,
    avgDollarVolumeM: s.structure.avgDollarVolumeM,
    nextCatalyst: s.catalysts[0] ?? null,
    whatChangedToday: s.whatChangedToday,
    riskRewardRatio: s.setup.riskRewardRatio,
    invalidationLevel: s.setup.invalidationLevel,
    dataQuality: s.dataQuality,
    lastUpdated: s.lastUpdated,
  };
}

// ---------- Securities & Discover ----------
app.get('/api/setups', (_req, res) => {
  const universe = getSecurityUniverse();
  res.json({
    items: universe.map(toSummary),
    regime: getMarketRegime(),
    dataSource: getLiveDataSourceLabel(),
    timestamp: getLiveTimestamp(),
  });
});

app.get('/api/setups/:ticker', (req, res) => {
  const sec = getSecurityByTicker(req.params.ticker);
  if (!sec) return res.status(404).json({ error: 'Security not found' });
  res.json({
    ticker: sec.ticker,
    setup: sec.setup,
    earlyMove: sec.earlyMove,
    signals: sec.signals,
    analogues: sec.analogues,
  });
});

app.get('/api/securities/:ticker', (req, res) => {
  const sec = getSecurityByTicker(req.params.ticker);
  if (!sec) return res.status(404).json({ error: 'Security not found' });
  res.json(sec);
});

app.get('/api/securities/:ticker/chart', (req, res) => {
  const sec = getSecurityByTicker(req.params.ticker);
  if (!sec) return res.status(404).json({ error: 'Security not found' });
  res.json({
    ticker: sec.ticker,
    bars: sec.bars,
    benchmark: SPY_BARS.map((b) => ({ time: b.time, close: b.close })),
    invalidationLevel: sec.setup.invalidationLevel,
    targetZoneLow: sec.setup.targetZoneLow,
    targetZoneHigh: sec.setup.targetZoneHigh,
  });
});

app.get('/api/securities/:ticker/fundamentals', (req, res) => {
  const sec = getSecurityByTicker(req.params.ticker);
  if (!sec) return res.status(404).json({ error: 'Security not found' });
  res.json(sec.fundamentals);
});

app.get('/api/securities/:ticker/catalysts', (req, res) => {
  const sec = getSecurityByTicker(req.params.ticker);
  if (!sec) return res.status(404).json({ error: 'Security not found' });
  res.json(sec.catalysts);
});

// ---------- Catalysts & News ----------
app.get('/api/catalysts', (_req, res) => {
  res.json({
    catalysts: [...ALL_CATALYSTS].sort((a, b) => a.daysAway - b.daysAway),
    news: ALL_NEWS,
    dataSource: DATA_SOURCE_LABEL,
    timestamp: SNAPSHOT_TIMESTAMP,
  });
});

// ---------- Data Quality & ML Metadata ----------
app.get('/api/data-quality', (_req, res) => {
  res.json({
    checks: runDataQualityChecks(),
    modelRegistry: [
      {
        name: 'SetupScoringEngine',
        version: 'factor-v1.0',
        type: 'Interpretable Multi-Factor Composite',
        features: 26,
        horizon: 'Weeks – Months',
        leakageGuard: 'Point-in-time lagged bars',
        status: 'Active',
      },
      {
        name: 'EarlyMoveDetector',
        version: 'transition-v1.0',
        type: 'Compression-to-Expansion Rule Model',
        features: 12,
        horizon: 'Days – Weeks',
        leakageGuard: 'Trailing rolling windows only',
        status: 'Active',
      },
      {
        name: 'SemanticSimilarityIndex',
        version: 'gemini-embedding-2',
        type: 'Dense Vector Cosine Ranking',
        features: 12,
        horizon: 'Cross-Sectional',
        leakageGuard: 'Current snapshot corpus',
        status: 'Active',
      },
      {
        name: 'MarketRegimeClassifier',
        version: 'macro-v1.0',
        type: 'Trend + Breadth + Vol Classifier',
        features: 6,
        horizon: 'Weeks',
        leakageGuard: 'End-of-day macro/breadth feeds',
        status: 'Active',
      },
    ],
    timestamp: SNAPSHOT_TIMESTAMP,
  });
});

// ---------- Portfolio & Paper Trading ----------
app.get('/api/portfolio', (_req, res) => {
  const s = loadState();
  res.json({
    analytics: computePortfolioAnalytics(s.cash, s.positions, s.journal),
    orders: s.orders,
    journal: s.journal,
    timestamp: SNAPSHOT_TIMESTAMP,
  });
});

app.get('/api/portfolio/risk', (_req, res) => {
  const s = loadState();
  const a = computePortfolioAnalytics(s.cash, s.positions, s.journal);
  res.json({
    portfolioBeta: a.portfolioBeta,
    annualizedVolPct: a.annualizedVolPct,
    concentrationHHI: a.concentrationHHI,
    hiddenConcentrationAlerts: a.hiddenConcentrationAlerts,
    correlationMatrix: a.correlationMatrix,
    catalystConcentration: a.catalystConcentration,
    factorExposure: a.factorExposure,
  });
});

const orderSchema = z.object({
  ticker: z.string().min(1).max(10),
  side: z.enum(['BUY', 'SELL']),
  orderType: z.enum(['MARKET', 'LIMIT', 'STOP']),
  quantity: z.number().positive().max(100000),
  limitPrice: z.number().positive().optional(),
  stopPrice: z.number().positive().optional(),
  strategyTag: z.string().max(60).optional(),
  notes: z.string().max(400).optional(),
});

app.get('/api/orders', (_req, res) => {
  res.json({ orders: loadState().orders });
});

app.post('/api/orders', (req, res) => {
  const parsed = orderSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid order parameters', details: parsed.error.flatten() });
  }
  try {
    const result = placePaperOrder(parsed.data);
    res.status(201).json({
      order: result.order,
      analytics: computePortfolioAnalytics(result.state.cash, result.state.positions, result.state.journal),
    });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Order rejected' });
  }
});

app.delete('/api/orders/:id', (req, res) => {
  const s = loadState();
  const ord = s.orders.find((o) => o.id === req.params.id);
  if (!ord) return res.status(404).json({ error: 'Order not found' });
  if (ord.status !== 'OPEN') return res.status(400).json({ error: 'Only open orders can be cancelled.' });
  ord.status = 'CANCELLED';
  saveState();
  res.json({ order: ord });
});

// ---------- Watchlists, Saved Screens & Alerts ----------
app.get('/api/watchlists', (_req, res) => {
  const s = loadState();
  const universe = getSecurityUniverse();
  res.json({
    watchlists: s.watchlists,
    savedScreens: s.savedScreens,
    alerts: s.alerts,
    securities: universe.map(toSummary),
  });
});

app.post('/api/watchlists', (req, res) => {
  const schema = z.object({ name: z.string().min(1).max(60), description: z.string().max(200).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid watchlist payload' });
  const s = loadState();
  const wl = {
    id: `wl-${Date.now()}`,
    name: parsed.data.name,
    description: parsed.data.description || '',
    tickers: [],
    notes: {},
    createdAt: new Date().toISOString(),
  };
  s.watchlists.push(wl);
  saveState();
  res.status(201).json(wl);
});

app.post('/api/watchlists/:id/toggle', (req, res) => {
  const schema = z.object({ ticker: z.string().min(1).max(10), note: z.string().max(300).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid payload' });
  const s = loadState();
  const wl = s.watchlists.find((w) => w.id === req.params.id);
  if (!wl) return res.status(404).json({ error: 'Watchlist not found' });
  const tk = parsed.data.ticker.toUpperCase();
  if (parsed.data.note !== undefined) {
    wl.notes[tk] = parsed.data.note;
  } else if (wl.tickers.includes(tk)) {
    wl.tickers = wl.tickers.filter((t: string) => t !== tk);
  } else {
    wl.tickers.push(tk);
  }
  saveState();
  res.json(wl);
});

app.post('/api/screens', (req, res) => {
  const schema = z.object({ name: z.string().min(1).max(60), filters: z.record(z.string(), z.unknown()) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid screen payload' });
  const s = loadState();
  const scr = {
    id: `scr-${Date.now()}`,
    name: parsed.data.name,
    filters: parsed.data.filters,
    createdAt: new Date().toISOString(),
  };
  s.savedScreens.unshift(scr);
  saveState();
  res.status(201).json(scr);
});

app.post('/api/alerts', (req, res) => {
  const schema = z.object({
    ticker: z.string().min(1).max(12),
    type: z.enum(['Setup Score', 'Relative Volume', 'Price Above', 'Price Below', 'Early Move', 'Catalyst Window', 'Thesis Change', 'Portfolio Risk']),
    threshold: z.number(),
    conditionText: z.string().min(1).max(200),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid alert parameters' });
  const s = loadState();
  const alert = {
    id: `alt-${Date.now()}`,
    ticker: parsed.data.ticker.toUpperCase(),
    type: parsed.data.type,
    threshold: parsed.data.threshold,
    conditionText: parsed.data.conditionText,
    status: 'Active' as const,
    createdAt: new Date().toISOString(),
  };
  s.alerts.unshift(alert);
  saveState();
  res.status(201).json(alert);
});

app.delete('/api/alerts/:id', (req, res) => {
  const s = loadState();
  s.alerts = s.alerts.filter((a) => a.id !== req.params.id);
  saveState();
  res.json({ ok: true });
});

// ---------- Backtesting Engine ----------
const backtestSchema = z.object({
  name: z.string().min(1).max(80).default('Custom Setup Strategy'),
  minSetupScore: z.number().min(0).max(100).default(62),
  minRelVolume: z.number().min(0).max(5).default(1.0),
  minRs3m: z.number().min(-50).max(50).default(0),
  requireBullishTrend: z.boolean().default(true),
  holdingPeriodDays: z.number().int().min(3).max(90).default(20),
  stopLossPct: z.number().min(1).max(35).default(8),
  takeProfitPct: z.number().min(2).max(100).default(18),
  transactionCostBps: z.number().min(0).max(50).default(5),
  slippageBps: z.number().min(0).max(100).default(8),
  trainSplitPct: z.number().min(40).max(85).default(65),
  maxPositions: z.number().int().min(1).max(10).default(5),
});

app.get('/api/backtests', (_req, res) => {
  res.json({ backtests: loadState().backtests });
});

app.post('/api/backtests', (req, res) => {
  const parsed = backtestSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'Invalid backtest parameters', details: parsed.error.flatten() });
  }
  const result = runEventDrivenBacktest(parsed.data);
  const s = loadState();
  s.backtests.unshift(result);
  if (s.backtests.length > 10) s.backtests = s.backtests.slice(0, 10);
  saveState();
  res.status(201).json(result);
});

app.get('/api/backtests/:id', (req, res) => {
  const found = loadState().backtests.find((b) => b.id === req.params.id);
  if (!found) return res.status(404).json({ error: 'Backtest not found' });
  res.json(found);
});

// ---------- Gemini AI Endpoints (Server-Side Only) ----------
app.post('/api/search/semantic', aiRateLimit, async (req, res) => {
  const schema = z.object({ query: z.string().min(2).max(300), limit: z.number().int().min(1).max(20).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Query must be between 2 and 300 characters.' });
  try {
    const results = await semanticSearchSecurities(parsed.data.query, parsed.data.limit ?? 8);
    res.json({ query: parsed.data.query, model: 'gemini-embedding-2', results });
  } catch (err) {
    const { status, message } = getErrStatusAndMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/ai/research', aiRateLimit, async (req, res) => {
  const schema = z.object({ ticker: z.string().min(1).max(10), question: z.string().max(400).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid research request.' });
  try {
    const analysis = await runMultiAgentResearch(parsed.data.ticker, parsed.data.question);
    res.json(analysis);
  } catch (err) {
    const { status, message } = getErrStatusAndMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/ai/deep-research', aiRateLimit, async (req, res) => {
  const schema = z.object({ query: z.string().min(4).max(500) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Research query must be at least 4 characters.' });
  try {
    const result = await runDeepWebResearch(parsed.data.query);
    res.json(result);
  } catch (err) {
    const { status, message } = getErrStatusAndMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/ai/copilot', aiRateLimit, async (req, res) => {
  const schema = z.object({ message: z.string().min(2).max(600) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Message must be between 2 and 600 characters.' });
  try {
    const result = await runCopilotQuery(parsed.data.message);
    res.json(result);
  } catch (err) {
    const { status, message } = getErrStatusAndMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/ai/daily-brief', aiRateLimit, async (_req, res) => {
  try {
    const brief = await generateDailyMarketBrief();
    res.json(brief);
  } catch (err) {
    const { status, message } = getErrStatusAndMessage(err);
    res.status(status).json({ error: message });
  }
});

// Unknown API routes return clean JSON 404
app.use('/api/*', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// Central final error boundary. Detailed exception messages are not returned to clients.
app.use(apiErrorHandler);

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';
  const distDir = path.resolve(process.cwd(), 'dist');

  if (!isProd && fs.existsSync(path.resolve(process.cwd(), 'vite.config.ts'))) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Meridian Terminal server running at http://0.0.0.0:${PORT}`);
    // Non-blocking boot sync against live public feeds (Yahoo Finance, CoinGecko, Coinbase, Binance)
    const tickers = ALL_SECURITY_SEEDS.map((s) => s.ticker);
    void Promise.all([
      syncLiveEquitiesAndIndices(tickers, invalidateQuantCache),
      fetchLiveCrypto(false),
    ])
      .then(([eq]) => {
        console.log(`Live feed sync complete: ${eq.equitiesSynced}/${tickers.length} equities, ${eq.indicesSynced} indices.`);
      })
      .catch((err) => {
        console.warn('Initial live sync warning (fallback active):', err instanceof Error ? err.message : err);
      });
  });
}

startServer().catch((err) => {
  console.error('Failed to start Meridian Terminal server:', err);
  process.exit(1);
});
