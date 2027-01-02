import 'dotenv/config';
import express from 'express';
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
import { buildTechnicalIndicatorReport } from './server/engines/technicalIndicatorEngine.ts';
import { startAiJobWorker } from './server/engines/aiJobQueue.ts';
import { aiGatewayRouter } from './server/routes/aiGatewayRoutes.ts';
import { modelDiagnostics, runResearchOrchestrator } from './server/engines/researchPlatformEngine.ts';
import { runEndToEndNestedResearch } from './server/quant/nestedResearchEngine.ts';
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
import { advancedResearchRouter } from './server/routes/advancedResearchRoutes.ts';
import { experimentRecorderRouter } from './server/routes/experimentRecorderRoutes.ts';
import { enterpriseRouter } from './server/routes/enterpriseRoutes.ts';
import { emailRouter } from './server/routes/emailRoutes.ts';
import { quantResearchRouter } from './server/routes/quantResearchRoutes.ts';
import { institutionalResearchRouter } from './server/routes/institutionalResearchRoutes.ts';
import { getLiveSetupScan } from './server/data/liveResearchService.ts';
import { liveRouter } from './server/routes/liveRoutes.ts';
import { portfolioRiskDiagnosticsRouter } from './server/routes/portfolioRiskDiagnosticsRoutes.ts';
import { assessProviderFeedHealth, getFeedHealth } from './server/data/feedHealth.ts';
import { getProviderResilienceSnapshot } from './server/data/providerResilience.ts';
import { getPublicReferencePortfolio } from './server/store.ts';
import { createDistributedRateLimit, checkDbRateLimit } from './src/db/rateLimiter.ts';
import {
  cancelPaperOrderPg,
  createAlertPg,
  createSavedScreenPg,
  createWatchlistPg,
  deleteAlertPg,
  getBacktestByIdPg,
  getTenantPortfolioState,
  getTenantWorkflows,
  listBacktestsPg,
  placePaperOrderPg,
  saveBacktestPg,
  toggleWatchlistTickerPg,
} from './src/db/repository.ts';
import { optionalAuth, requireAuth, requireRole, type AuthRequest } from './src/middleware/auth.ts';
import { requestContext, apiErrorHandler } from './server/middleware/httpHardening.ts';

const PORT = Number(process.env.PORT) || 3000;
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use(requestContext);
app.use(express.json({ limit: '24mb' }));

// PostgreSQL-backed distributed rate limiters (shared across horizontally scaled instances)
const aiRateLimit = createDistributedRateLimit({
  namespace: 'ai-research',
  limit: 25,
  windowSeconds: 60,
  message: 'Rate limit exceeded for AI research endpoints. Please retry shortly.',
});

const orderRateLimit = createDistributedRateLimit({
  namespace: 'orders',
  limit: 30,
  windowSeconds: 60,
  message: 'Order submission rate limit reached. Please retry shortly.',
});

function getErrStatusAndMessage(err: unknown): { status: number; message: string } {
  const msg = err instanceof Error ? err.message : 'Unexpected server error';
  if (msg.includes('GEMINI_API_KEY')) return { status: 503, message: msg };
  if (msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED')) {
    return { status: 429, message: 'AI quota reached. Check Settings > Secrets for your API key billing tier.' };
  }
  if (msg.includes('403') || msg.includes('PERMISSION_DENIED') || msg.includes('API_KEY_INVALID')) {
    return { status: 403, message: 'API key rejected. Please verify your key in Settings > Secrets.' };
  }
  return { status: 500, message: msg };
}

app.use('/api', analyticsRouter);
app.use('/api', advancedResearchRouter);
app.use('/api', emailRouter);
app.use('/api/research/institutional', institutionalResearchRouter);
app.use('/api/research', quantResearchRouter);
app.use('/api/quant-research', experimentRecorderRouter);
app.use('/api', enterpriseRouter);
app.use('/api', liveRouter);
app.use('/api/quant-research', portfolioRiskDiagnosticsRouter);
app.use('/api/ai', aiGatewayRouter);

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
app.get('/api/market/overview', optionalAuth, async (req: AuthRequest, res) => {
  const universe = getSecurityUniverse();
  const regime = getMarketRegime();

  let portfolioSource = getPublicReferencePortfolio();
  if (req.auth) {
    try {
      const [pf, wf] = await Promise.all([
        getTenantPortfolioState(req.auth.tenantId),
        getTenantWorkflows(req.auth.tenantId),
      ]);
      portfolioSource = { ...pf, ...wf };
    } catch {
      // Gracefully keep public overview responsive
    }
  }
  const portfolio = computePortfolioAnalytics(
    portfolioSource.cash,
    portfolioSource.positions,
    portfolioSource.journal,
  );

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
    triggeredAlerts: portfolioSource.alerts.filter((a) => a.status === 'Triggered'),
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


// ---------- Unified Quantitative Research Platform ----------
const researchPlatformRateLimit = createDistributedRateLimit({
  namespace: 'quant-research-platform', limit: 12, windowSeconds: 60,
  message: 'Research analysis rate limit reached. Retry shortly.',
});
const researchDatasetSchema = z.object({
  datasetId: z.string().min(3).max(120), source: z.string().min(1).max(200),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), universeAsOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  includeDelisted: z.boolean(), benchmark: z.string().max(24).optional(),
  modelEvaluation: z.object({predictions:z.array(z.number().min(0).max(1).finite()).min(30).max(100000),actuals:z.array(z.union([z.literal(0),z.literal(1)])).min(30).max(100000),referenceFeatures:z.array(z.array(z.number().finite()).min(30).max(100000)).max(500).optional(),currentFeatures:z.array(z.array(z.number().finite()).min(30).max(100000)).max(500).optional()}).strict().optional(),
  assets: z.array(z.object({
    symbol: z.string().min(1).max(24), assetClass: z.enum(['equity','etf','fx','rates','commodity','crypto','option']),
    currency: z.string().length(3), corporateActionAdjusted: z.boolean(),
    points: z.array(z.object({date:z.string().regex(/^\d{4}-\d{2}-\d{2}$/),close:z.number().positive().finite(),volume:z.number().nonnegative().finite().optional(),availableAt:z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional()}).strict()).min(40).max(10000),
  }).strict()).min(2).max(250),
}).strict();
app.post('/api/research-platform/orchestrate', optionalAuth, researchPlatformRateLimit, (req, res) => {
  const parsed=researchDatasetSchema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid research dataset contract.',details:parsed.error.flatten()});
  if(parsed.data.modelEvaluation && parsed.data.modelEvaluation.predictions.length!==parsed.data.modelEvaluation.actuals.length)return res.status(400).json({error:'Model predictions and actual labels must have equal lengths.'});
  try{res.json(runResearchOrchestrator(parsed.data));}
  catch(err){res.status(422).json({error:err instanceof Error?err.message:'Research analysis rejected.'});}
});
app.post('/api/research-platform/model-diagnostics', optionalAuth, researchPlatformRateLimit, (req, res) => {
  const schema=z.object({predictions:z.array(z.number().min(0).max(1).finite()).min(30).max(100000),actuals:z.array(z.union([z.literal(0),z.literal(1)])).min(30).max(100000),referenceFeatures:z.array(z.array(z.number().finite()).min(30).max(100000)).max(500).optional(),currentFeatures:z.array(z.array(z.number().finite()).min(30).max(100000)).max(500).optional()}).strict();
  const parsed=schema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid model diagnostic payload.',details:parsed.error.flatten()});
  if(parsed.data.predictions.length!==parsed.data.actuals.length)return res.status(400).json({error:'Prediction and label lengths must match.'});
  try{res.json(modelDiagnostics(parsed.data));}
  catch(err){res.status(422).json({error:err instanceof Error?err.message:'Model diagnostics rejected.'});}
});


// End-to-end nested PIT portfolio research. Fail closed on rate-limit storage errors.
const nestedResearchRateLimit = async (req: import('express').Request, res: express.Response, next: express.NextFunction) => {
  const tenantId=(req as AuthRequest).auth?.tenantId;
  if(!tenantId)return res.status(401).json({error:'Tenant authentication is required.'});
  try{
    const result=await checkDbRateLimit('nested-research:'+tenantId,2,600);
    res.setHeader('X-RateLimit-Limit',String(result.limit));
    res.setHeader('X-RateLimit-Remaining',String(result.remaining));
    res.setHeader('X-RateLimit-Reset',String(Math.floor(result.resetAt.getTime()/1000)));
    if(!result.allowed){const retryAfterSec=Math.max(1,Math.ceil((result.resetAt.getTime()-Date.now())/1000));res.setHeader('Retry-After',String(retryAfterSec));return res.status(429).json({error:'Nested research is limited to two runs per tenant every ten minutes.',retryAfterSec});}
    return next();
  }catch{return res.status(503).json({error:'Nested research is temporarily unavailable because its tenant rate-limit store could not be verified.'});}
};
const researchTimestamp=z.string().datetime({offset:true});
const nestedBarSchema=z.object({
 sessionTime:researchTimestamp,open:z.number().positive().finite(),high:z.number().positive().finite(),low:z.number().positive().finite(),close:z.number().positive().finite(),
 rawClose:z.number().positive().finite(),volume:z.number().nonnegative().finite(),currency:z.string().min(3).max(8),
 adjustmentBasis:z.literal('TOTAL_RETURN_ADJUSTED_OHLC'),adjustmentAsOf:researchTimestamp,
 openAvailableAt:researchTimestamp,openIngestedAt:researchTimestamp,closeAvailableAt:researchTimestamp,closeIngestedAt:researchTimestamp,
 source:z.string().min(1).max(120),sourceDatasetId:z.string().min(1).max(160),sourceRecordId:z.string().min(1).max(200)
}).strict();
const nestedResearchSchema=z.object({
 sessions:z.array(z.object({openTime:researchTimestamp,closeTime:researchTimestamp}).strict()).min(100).max(1000),
 assets:z.array(z.object({
  permanentId:z.string().min(1).max(100),symbol:z.string().min(1).max(20),sector:z.string().min(1).max(80),currency:z.string().min(3).max(8),
  bars:z.array(nestedBarSchema).min(60).max(1000),
  memberships:z.array(z.object({effectiveFrom:researchTimestamp,effectiveTo:researchTimestamp.nullable(),knownAt:researchTimestamp,isMember:z.boolean(),source:z.string().min(1).max(120),sourceRecordId:z.string().min(1).max(200)}).strict()).min(1).max(3000)
 }).strict()).min(2).max(15),
 benchmark:z.object({symbol:z.string().min(1).max(20),currency:z.string().min(3).max(8),bars:z.array(nestedBarSchema).min(60).max(1000)}).strict(),
 candidates:z.array(z.object({
  id:z.string().min(1).max(80),momentumLookback:z.number().int().min(2).max(252),volatilityLookback:z.number().int().min(2).max(252),
  topK:z.number().int().min(1).max(15),minimumMomentum:z.number().finite().min(-1).max(5),maximumWeight:z.number().positive().max(1),
  maximumGrossExposure:z.number().positive().max(1),rebalanceEvery:z.number().int().min(1).max(252),minimumAverageDollarVolume:z.number().nonnegative().finite()
 }).strict()).min(1).max(15),
 outer:z.object({trainWindow:z.number().int().min(80).max(800),testWindow:z.number().int().min(10).max(250),step:z.number().int().min(10).max(250),purge:z.number().int().min(0).max(252)}).strict(),
 inner:z.object({minimumTrainingObservations:z.number().int().min(30).max(800),validationWindow:z.number().int().min(5).max(200),step:z.number().int().min(5).max(200)}).strict(),
 periodsPerYear:z.number().int().min(1).max(366),annualRiskFreeRate:z.number().finite().min(-1).max(2),
 transactionCostBpsPerSide:z.number().finite().min(0).max(500),slippageBpsPerSide:z.number().finite().min(0).max(500),
 initialCapital:z.number().positive().finite(),maximumParticipationPct:z.number().positive().max(100),impactCoefficient:z.number().finite().min(0).max(10),drawdownPenalty:z.number().finite().min(0).max(10).optional()
}).strict();
app.post('/api/research-platform/nested-backtest',requireAuth,requireRole(['admin','analyst']),nestedResearchRateLimit,(req:AuthRequest,res)=>{
 const parsed=nestedResearchSchema.safeParse(req.body);
 if(!parsed.success)return res.status(400).json({error:'Invalid nested point-in-time research payload.',details:parsed.error.flatten()});
 try{return res.json(runEndToEndNestedResearch(parsed.data));}
 catch(err){return res.status(422).json({error:err instanceof Error?err.message:'Nested research run rejected.'});}
});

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

app.get('/api/securities/:ticker/technical-indicators', (req, res) => {
  const sec = getSecurityByTicker(req.params.ticker);
  if (!sec) return res.status(404).json({ error: 'Security not found' });
  const report = buildTechnicalIndicatorReport(sec.ticker, sec.bars);
  res.setHeader('Cache-Control', 'public, max-age=60, stale-while-revalidate=120');
  res.json(report);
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

// ---------- Portfolio & Paper Trading (Authenticated, Tenant-Isolated PostgreSQL) ----------
app.get('/api/portfolio', requireAuth, async (req: AuthRequest, res) => {
  try {
    const s = await getTenantPortfolioState(req.auth!.tenantId);
    res.json({
      analytics: computePortfolioAnalytics(s.cash, s.positions, s.journal),
      orders: s.orders,
      journal: s.journal,
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    console.error('Portfolio fetch error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load tenant portfolio.' });
  }
});

app.get('/api/portfolio/risk', requireAuth, async (req: AuthRequest, res) => {
  try {
    const s = await getTenantPortfolioState(req.auth!.tenantId);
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
  } catch (err) {
    console.error('Portfolio risk error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to compute portfolio risk.' });
  }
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

app.get('/api/orders', requireAuth, async (req: AuthRequest, res) => {
  try {
    const s = await getTenantPortfolioState(req.auth!.tenantId);
    res.json({ orders: s.orders });
  } catch (err) {
    console.error('Orders list error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load orders.' });
  }
});

app.post(
  '/api/orders',
  requireAuth,
  requireRole(['admin', 'trader']),
  orderRateLimit,
  async (req: AuthRequest, res) => {
    const parsed = orderSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid order parameters', details: parsed.error.flatten() });
      return;
    }
    try {
      const result = await placePaperOrderPg({
        tenantId: req.auth!.tenantId,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
        userRole: req.auth!.role,
        ipAddress: req.ip,
        ...parsed.data,
      });
      res.status(201).json({
        order: result.order,
        analytics: computePortfolioAnalytics(result.state.cash, result.state.positions, result.state.journal),
      });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Order rejected' });
    }
  },
);

app.delete(
  '/api/orders/:id',
  requireAuth,
  requireRole(['admin', 'trader']),
  orderRateLimit,
  async (req: AuthRequest, res) => {
    try {
      const ord = await cancelPaperOrderPg({
        tenantId: req.auth!.tenantId,
        orderId: req.params.id,
        userId: req.auth!.userId,
        userEmail: req.auth!.email,
        userRole: req.auth!.role,
        ipAddress: req.ip,
      });
      res.json({ order: ord });
    } catch (err) {
      const status = (err as Error & { statusCode?: number }).statusCode ?? 400;
      res.status(status).json({ error: err instanceof Error ? err.message : 'Cancellation failed' });
    }
  },
);

// ---------- Watchlists, Saved Screens & Alerts (Authenticated, Tenant-Isolated PostgreSQL) ----------
app.get('/api/watchlists', requireAuth, async (req: AuthRequest, res) => {
  try {
    const wf = await getTenantWorkflows(req.auth!.tenantId);
    const universe = getSecurityUniverse();
    res.json({
      watchlists: wf.watchlists,
      savedScreens: wf.savedScreens,
      alerts: wf.alerts,
      securities: universe.map(toSummary),
    });
  } catch (err) {
    console.error('Watchlists fetch error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load watchlists.' });
  }
});

app.post('/api/watchlists', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({ name: z.string().min(1).max(60), description: z.string().max(200).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid watchlist payload' });
    return;
  }
  try {
    const wl = await createWatchlistPg({
      tenantId: req.auth!.tenantId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      userRole: req.auth!.role,
      name: parsed.data.name,
      description: parsed.data.description,
    });
    res.status(201).json(wl);
  } catch (err) {
    console.error('Watchlist create error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to create watchlist.' });
  }
});

app.post('/api/watchlists/:id/toggle', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({ ticker: z.string().min(1).max(10), note: z.string().max(300).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid payload' });
    return;
  }
  try {
    const wl = await toggleWatchlistTickerPg({
      tenantId: req.auth!.tenantId,
      watchlistId: req.params.id,
      ticker: parsed.data.ticker,
      note: parsed.data.note,
    });
    if (!wl) {
      res.status(404).json({ error: 'Watchlist not found' });
      return;
    }
    res.json(wl);
  } catch (err) {
    console.error('Watchlist toggle error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to update watchlist.' });
  }
});

app.post('/api/screens', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({ name: z.string().min(1).max(60), filters: z.record(z.string(), z.unknown()) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid screen payload' });
    return;
  }
  try {
    const scr = await createSavedScreenPg({
      tenantId: req.auth!.tenantId,
      name: parsed.data.name,
      filters: parsed.data.filters,
    });
    res.status(201).json(scr);
  } catch (err) {
    console.error('Screen save error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to save screen.' });
  }
});

app.post('/api/alerts', requireAuth, async (req: AuthRequest, res) => {
  const schema = z.object({
    ticker: z.string().min(1).max(12),
    type: z.enum([
      'Setup Score',
      'Relative Volume',
      'Price Above',
      'Price Below',
      'Early Move',
      'Catalyst Window',
      'Thesis Change',
      'Portfolio Risk',
    ]),
    threshold: z.number(),
    conditionText: z.string().min(1).max(200),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid alert parameters' });
    return;
  }
  try {
    const alert = await createAlertPg({
      tenantId: req.auth!.tenantId,
      userId: req.auth!.userId,
      userEmail: req.auth!.email,
      userRole: req.auth!.role,
      ...parsed.data,
    });
    res.status(201).json(alert);
  } catch (err) {
    console.error('Alert create error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to create alert.' });
  }
});

app.delete('/api/alerts/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    await deleteAlertPg(req.auth!.tenantId, req.params.id);
    res.json({ ok: true });
  } catch (err) {
    console.error('Alert delete error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to delete alert.' });
  }
});

// ---------- Backtesting Engine (Tenant-Persisted in PostgreSQL) ----------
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

app.get('/api/backtests', requireAuth, async (req: AuthRequest, res) => {
  try {
    const items = await listBacktestsPg(req.auth!.tenantId);
    res.json({ backtests: items });
  } catch (err) {
    console.error('Backtests list error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load backtests.' });
  }
});

app.post('/api/backtests', requireAuth, async (req: AuthRequest, res) => {
  const parsed = backtestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Invalid backtest parameters', details: parsed.error.flatten() });
    return;
  }
  try {
    const result = runEventDrivenBacktest(parsed.data);
    await saveBacktestPg(req.auth!.tenantId, result);
    res.status(201).json(result);
  } catch (err) {
    console.error('Backtest save error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to save backtest.' });
  }
});

app.get('/api/backtests/:id', requireAuth, async (req: AuthRequest, res) => {
  try {
    const found = await getBacktestByIdPg(req.auth!.tenantId, req.params.id);
    if (!found) {
      res.status(404).json({ error: 'Backtest not found' });
      return;
    }
    res.json(found);
  } catch (err) {
    console.error('Backtest lookup error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load backtest.' });
  }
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

app.post('/api/ai/copilot', optionalAuth, aiRateLimit, async (req: AuthRequest, res) => {
  const schema = z.object({ message: z.string().min(2).max(600) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Message must be between 2 and 600 characters.' });
  try {
    const result = await runCopilotQuery(parsed.data.message, req.auth?.tenantId);
    res.json(result);
  } catch (err) {
    const { status, message } = getErrStatusAndMessage(err);
    res.status(status).json({ error: message });
  }
});

app.post('/api/ai/daily-brief', optionalAuth, aiRateLimit, async (req: AuthRequest, res) => {
  try {
    const brief = await generateDailyMarketBrief(req.auth?.tenantId);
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
    void startAiJobWorker();
    // Non-blocking boot sync against live public feeds (Yahoo Finance, CoinGecko, Coinbase, Binance)
    const tickers = ALL_SECURITY_SEEDS.map((s) => s.ticker);
    void Promise.all([
      syncLiveEquitiesAndIndices(tickers, invalidateQuantCache),
      fetchLiveCrypto(false),
    ])
      .then(([eq]) => {
        console.log(`Live feed sync complete: ${eq.equitiesSynced}/${tickers.length} equities, ${eq.indicesSynced} indices.`);
        void getLiveSetupScan(false, false)
          .then((scan) => console.log(`Initial live research snapshot: ${scan.setups.length} securities scored, ${scan.coverage.qualified} qualified.`))
          .catch((error) => console.warn('Initial live research snapshot skipped:', error instanceof Error ? error.message : error));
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
