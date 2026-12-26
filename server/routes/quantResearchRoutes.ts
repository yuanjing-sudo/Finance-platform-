import { Router } from 'express';
import { pool } from '../../src/db/index.ts';
import { runRobustnessGrid, optimizeLongOnlyPortfolio, calculateAdvancedRisk, validateModelManifest, analyzeMultiAssetUniverse, analyzeFactorIndependence, analyzeFactorStructure, runBlockRobustness, optimizeRiskParity, calculatePortfolioStress, calculateFeatureDrift, calculateCrossAssetDependence, validateMonitoringSnapshot } from '../quant/quantitativeExpansion.ts';

import { z } from 'zod';
import { requireAuth, requireRole, type AuthRequest } from '../../src/middleware/auth.ts';
import { createDistributedRateLimit } from '../../src/db/rateLimiter.ts';
import { calculatePerformanceAnalytics } from '../quant/performanceAnalytics.ts';
import { calculatePortfolioRisk } from '../quant/portfolioRisk.ts';
import { runFactorModel } from '../quant/factorResearch.ts';
import { runBlockBootstrapMonteCarlo } from '../quant/monteCarlo.ts';
import { adjustMultipleTests, bootstrapMeanCI, evaluateRegimeStability } from '../quant/researchValidation.ts';
import { runRollingWalkForward } from '../quant/rollingWalkForward.ts';
import { runWalkForwardEvaluation } from '../quant/walkForwardEvaluation.ts';
import { estimateKalmanTimeVaryingBeta, testEngleGrangerCointegration, analyzePairSpread } from '../quant/timeSeriesResearch.ts';
import { runBayesianLinearRegression } from '../quant/bayesianRegression.ts';
import { computeStrategyDiagnostics, rankCrossSectionalResearch } from '../quant/strategyResearch.ts';
import { analyzeStockSelection, rankStockSelectionUniverse } from '../quant/stockSelection.ts';
import { validateStockSelectionMethods } from '../quant/stockSelectionValidation.ts';
import { backtestCompositeSetupSelection } from '../quant/compositeSelectionBacktest.ts';
import { runUniverseBacktest } from '../quant/universeBacktest.ts';
import { runTreeEnsembleModels } from '../quant/treeEnsembleRunner.ts';
import { ingestPITFeatureSnapshots, ingestPITModelLabels, loadPITModelTrainingRows, saveModelValidationRun, listModelValidationRuns, getModelValidationRun } from '../quant/pitFeatureStore.ts';
import { fetchYahooChart } from '../data/liveMarketService.ts';
import { LIVE_RESEARCH_UNIVERSE } from '../data/liveResearchUniverse.ts';
import { runFrontierModelSuite } from '../quant/frontierModels.ts';
import { ARENA_MODELS, calculateArenaWeights, combineArenaForecasts, type ArenaForecast, type ArenaRealization } from '../quant/modelArena.ts';
import { ARENA_MODEL_SPECS, fitArenaModel, type ModelTrainingRow, type ModelForecastInput } from '../quant/arenaModelAdapters.ts';
import { reviewFrontierModelResults } from '../engines/geminiService.ts';

export const quantResearchRouter = Router();
const researchLimit = createDistributedRateLimit({ namespace: 'quant-research', limit: 30, windowSeconds: 60 });
const treeEnsembleLimit = createDistributedRateLimit({ namespace: 'tree-ensemble', limit: 3, windowSeconds: 600 });
const frontierReviewLimit = createDistributedRateLimit({ namespace: 'frontier-model-review', limit: 5, windowSeconds: 600 });
const arenaEstimatorLimit = createDistributedRateLimit({ namespace: 'arena-estimators', limit: 5, windowSeconds: 60 });
quantResearchRouter.use(requireAuth, researchLimit);

const timestamp = z.string().datetime({ offset: true });
const periodicReturn = z.object({ time: timestamp, return: z.number().finite().gt(-1) });
function alignTimedAssetReturns<T extends {symbol:string;baseCurrency:string;returns:Array<{time:string;return:number}>}>(assets:T[],minimum:number){
 const currencies=assets.map(a=>a.baseCurrency.toUpperCase());
 if(currencies.some(c=>c!==currencies[0]))throw new Error('All portfolio return series must be converted to the same base currency before alignment.');
 const maps=assets.map(asset=>{
  let previous=-Infinity;const map=new Map<number,number>();
  for(const point of asset.returns){const time=Date.parse(point.time);if(!Number.isFinite(time)||time<=previous)throw new Error(`Return timestamps for ${asset.symbol} must be unique and strictly chronological.`);previous=time;map.set(time,point.return);}
  return map;
 });
 const common=[...maps[0].keys()].filter(time=>maps.every(map=>map.has(time))).sort((a,b)=>a-b);
 if(common.length<minimum)throw new Error(`At least ${minimum} exact common timestamps are required across all portfolio assets; missing observations are never forward-filled.`);
 return {baseCurrency:currencies[0],times:common,assets:assets.map((asset,i)=>({...asset,returns:common.map(time=>maps[i].get(time)!)})),coverage:assets.map((asset,i)=>({symbol:asset.symbol,availableObservations:asset.returns.length,matchedObservations:common.length,coveragePct:common.length/asset.returns.length*100}))};
}
const factorObservation = z.object({
  time: timestamp, portfolioReturn: z.number().finite().gt(-1),
  benchmarkReturn: z.number().finite().gt(-1).optional(),
  factors: z.record(z.string(), z.number().finite()),
});
const researchObservation = z.object({
  id: z.string().min(1).max(160), symbol: z.string().min(1).max(20),
  featureAvailableAt: timestamp, labelAvailableAt: timestamp,
  score: z.number().finite().min(0).max(100), forwardReturnPct: z.number().finite().gt(-100),
});
const pairObservation = z.object({ time: timestamp, x: z.number().positive().finite(), y: z.number().positive().finite() });

quantResearchRouter.post('/performance', (req, res) => {
  const schema = z.object({
    observations: z.array(periodicReturn).min(1).max(10000),
    periodsPerYear: z.number().int().min(1).max(366),
    annualRiskFreeRate: z.number().finite().gt(-1).optional(),
    varConfidence: z.number().gt(0.5).lt(1).optional(),
    minimumObservations: z.number().int().min(2).max(10000).optional(),
    hacLag: z.number().int().min(0).max(50).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid performance request.', details: parsed.error.flatten() });
  try { return res.json({ result: calculatePerformanceAnalytics(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Performance analytics failed.' }); }
});

quantResearchRouter.post('/portfolio-risk', (req, res) => {
  const schema = z.object({
    assets: z.array(z.object({
      symbol: z.string().min(1).max(20), weight: z.number().finite().min(-5).max(5),
      returns: z.array(z.number().finite().gt(-1)).min(30).max(5000),
    })).min(1).max(50),
    periodsPerYear: z.number().int().min(1).max(366),
    covarianceShrinkage: z.number().min(0).max(1).optional(),
    ewmaLambda: z.number().gt(0).lt(1).optional(),
    varConfidence: z.number().gt(0.5).lt(1).optional(),
    stressScenarios: z.array(z.object({ name: z.string().min(1).max(80), assetShocks: z.record(z.string(), z.number().finite().gt(-1).lt(10)) })).max(20).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid portfolio risk request.', details: parsed.error.flatten() });
  try { return res.json({ result: calculatePortfolioRisk(parsed.data.assets, parsed.data) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Portfolio risk analysis failed.' }); }
});

quantResearchRouter.post('/factor-model', (req, res) => {
  const schema = z.object({
    observations: z.array(factorObservation).min(30).max(5000),
    factors: z.array(z.string().min(1).max(60)).min(1).max(12),
    periodsPerYear: z.number().int().min(1).max(366),
    rollingWindow: z.number().int().min(30).max(5000).optional(),
    bootstrapSamples: z.number().int().min(100).max(5000).optional(),
    bootstrapBlockLength: z.number().int().min(1).max(5000).optional(),
    seed: z.number().int().min(0).max(2147483647).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid factor model request.', details: parsed.error.flatten() });
  try { return res.json({ result: runFactorModel(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Factor model failed.' }); }
});

quantResearchRouter.post('/walk-forward', (req, res) => {
  const schema = z.object({
    observations: z.array(researchObservation).min(4).max(20000),
    trainSplitPct: z.number().min(40).max(85),
    scoreThreshold: z.number().min(0).max(100),
    transactionCostBps: z.number().min(0).max(500),
    slippageBps: z.number().min(0).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid walk-forward request.', details: parsed.error.flatten() });
  try { return res.json({ result: runWalkForwardEvaluation(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Walk-forward evaluation failed.' }); }
});

quantResearchRouter.post('/rolling-walk-forward', (req, res) => {
  const schema = z.object({
    observations: z.array(researchObservation).min(12).max(20000),
    minimumTrainingObservations: z.number().int().min(10).max(15000),
    testWindowObservations: z.number().int().min(2).max(5000),
    stepObservations: z.number().int().min(2).max(5000).optional(),
    scoreThreshold: z.number().min(0).max(100),
    transactionCostBps: z.number().min(0).max(500),
    slippageBps: z.number().min(0).max(500),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid rolling walk-forward request.', details: parsed.error.flatten() });
  try { return res.json({ result: runRollingWalkForward(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Rolling walk-forward failed.' }); }
});

quantResearchRouter.post('/monte-carlo', (req, res) => {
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
  try { return res.json({ result: runBlockBootstrapMonteCarlo(parsed.data.returns, parsed.data) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Monte Carlo failed.' }); }
});

quantResearchRouter.post('/validation', (req, res) => {
  const schema = z.object({
    returns: z.array(z.number().finite()).min(10).max(10000),
    observations: z.array(z.object({ time: timestamp, strategyReturn: z.number().finite().gt(-1), regime: z.string().min(1).max(80) })).min(1).max(10000),
    tests: z.array(z.object({ id: z.string().min(1).max(120), pValue: z.number().min(0).max(1) })).max(1000),
    bootstrapSamples: z.number().int().min(500).max(10000).optional(),
    seed: z.number().int().min(0).max(2147483647).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid validation request.', details: parsed.error.flatten() });
  try { return res.json({
    bootstrapMean: bootstrapMeanCI(parsed.data.returns, parsed.data.bootstrapSamples, parsed.data.seed),
    regimeStability: evaluateRegimeStability(parsed.data.observations),
    multipleTesting: adjustMultipleTests(parsed.data.tests),
    caveats: ['IID bootstrap intervals may understate uncertainty with serial dependence.', 'Regime labels are descriptive inputs, not independently inferred states.', 'Adjusted p-values do not correct unsubmitted research trials or data snooping.'],
  }); } catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Validation failed.' }); }
});

quantResearchRouter.post('/cointegration', (req, res) => {
  const schema = z.object({ observations: z.array(pairObservation).min(40).max(5000), maxLag: z.number().int().min(0).max(12).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid cointegration request.', details: parsed.error.flatten() });
  try { return res.json({ result: testEngleGrangerCointegration(parsed.data.observations, parsed.data.maxLag) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Cointegration test failed.' }); }
});

const strategyBar = z.object({
  time: timestamp, open: z.number().positive(), high: z.number().positive(),
  low: z.number().positive(), close: z.number().positive(), volume: z.number().finite().min(0),
});
quantResearchRouter.post('/strategy-diagnostics', (req, res) => {
  const schema = z.object({ symbol: z.string().min(1).max(20), bars: z.array(strategyBar).min(61).max(5000) });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid strategy diagnostics request.', details: parsed.error.flatten() });
  try { return res.json({ result: computeStrategyDiagnostics(parsed.data.symbol, parsed.data.bars) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Strategy diagnostics failed.' }); }
});

quantResearchRouter.post('/cross-sectional-rank', (req, res) => {
  const diagnostic = z.object({
    symbol: z.string().min(1).max(20), observations: z.number().int().min(61),
    momentum20Pct: z.number().finite(), momentum60Pct: z.number().finite(),
    rsi14: z.number().finite(), atr14Pct: z.number().finite(),
    realizedVol20AnnualPct: z.number().finite(), relativeVolume20: z.number().finite(),
    bollingerZScore: z.number().finite(), drawdownFromHigh60Pct: z.number().finite(),
    trendScore: z.number().finite(), meanReversionScore: z.number().finite(),
    breakoutScore: z.number().finite(), regime: z.enum(['UPTREND','DOWNTREND','RANGE']),
    warnings: z.array(z.string()),
  });
  const parsed = z.object({ items: z.array(diagnostic).min(5).max(500) }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid cross-sectional ranking request.', details: parsed.error.flatten() });
  try { return res.json({ result: rankCrossSectionalResearch(parsed.data.items) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Cross-sectional ranking failed.' }); }
});

quantResearchRouter.post('/bayesian-regression', (req, res) => {
  const schema = z.object({
    observations: z.array(z.object({ time: timestamp, target: z.number().finite(), features: z.record(z.string(), z.number().finite()) })).min(30).max(5000),
    features: z.array(z.string().min(1).max(60)).min(1).max(12),
    priorMean: z.array(z.number().finite()).max(13).optional(),
    priorVariance: z.number().positive().max(1e8).optional(),
    priorAlpha: z.number().gt(1).max(1e6).optional(),
    priorBeta: z.number().positive().max(1e8).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid Bayesian regression request.', details: parsed.error.flatten() });
  try { return res.json({ result: runBayesianLinearRegression(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Bayesian regression failed.' }); }
});

quantResearchRouter.post('/pair-spread', (req, res) => {
  const schema = z.object({ observations: z.array(pairObservation).min(40).max(5000), rollingWindow: z.number().int().min(20).max(5000).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid pair-spread request.', details: parsed.error.flatten() });
  try { return res.json({ result: analyzePairSpread(parsed.data.observations, parsed.data.rollingWindow) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Pair-spread analysis failed.' }); }
});

quantResearchRouter.post('/kalman-beta', (req, res) => {
  const schema = z.object({
    observations: z.array(pairObservation).min(40).max(5000),
    observationVariance: z.number().positive().max(1).optional(),
    alphaProcessVariance: z.number().positive().max(0.1).optional(),
    betaProcessVariance: z.number().positive().max(0.1).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid Kalman beta request.', details: parsed.error.flatten() });
  try { return res.json({ result: estimateKalmanTimeVaryingBeta(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Kalman filter failed.' }); }
});


const selectionBar = z.object({
  time: timestamp, open: z.number().positive(), high: z.number().positive(),
  low: z.number().positive(), close: z.number().positive(), volume: z.number().finite().min(0),
});
const selectionFundamentals = z.object({
  revenueGrowthYoY: z.number().finite(), revenueAccelerationPp: z.number().finite(),
  epsGrowthYoY: z.number().finite(), grossMarginPct: z.number().finite(),
  operatingMarginPct: z.number().finite(), operatingMarginChangePp: z.number().finite(),
  fcfMarginPct: z.number().finite(), earningsRevision30dPct: z.number().finite(),
  guidance: z.enum(['RAISED','MAINTAINED','LOWERED','MIXED']),
  dilutionRisk: z.enum(['LOW','MODERATE','HIGH']),
  evToSales: z.number().finite().nonnegative().nullable(),
  forwardPE: z.number().finite().nonnegative().nullable(),
  peg: z.number().finite().nonnegative().nullable(),
});
const selectionCandidate = z.object({
  symbol: z.string().min(1).max(20),
  bars: z.array(selectionBar).min(61).max(5000),
  benchmarkBars: z.array(selectionBar).min(61).max(5000),
  sectorBars: z.array(selectionBar).min(61).max(5000).optional(),
  fundamentals: selectionFundamentals,
  avgDollarVolume20d: z.number().finite().nonnegative(),
  catalyst: z.object({
    daysAway: z.number().int().min(-30).max(365),
    importance: z.enum(['HIGH','MEDIUM','LOW']),
    evidence: z.string().min(1).max(500),
  }).optional(),
  marketRegimeScore: z.number().min(0).max(100),
  riskReward: z.object({upsidePct:z.number().positive(),downsidePct:z.number().positive()}).optional(),
  dataQuality: z.object({
    pointInTimeFundamentals:z.boolean(),corporateActionAdjustedBars:z.boolean(),
    source:z.string().min(1).max(200),asOf:timestamp,
  }),
  priorEarlyMoveScore:z.number().min(0).max(100).optional(),
});
quantResearchRouter.post('/stock-selection/analyze', (req,res) => {
  const parsed=selectionCandidate.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid stock-selection candidate.',details:parsed.error.flatten()});
  try{return res.json({result:analyzeStockSelection(parsed.data)});}
  catch(error){return res.status(400).json({error:error instanceof Error?error.message:'Stock-selection analysis failed.'});}
});
quantResearchRouter.post('/stock-selection/rank', (req,res) => {
  const parsed=z.object({items:z.array(z.any()).min(5).max(1000)}).safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid stock-selection ranking request.',details:parsed.error.flatten()});
  try{return res.json({result:rankStockSelectionUniverse(parsed.data.items)});}
  catch(error){return res.status(400).json({error:error instanceof Error?error.message:'Stock-selection ranking failed.'});}
});


// Optional Python-backed tree ensembles. The worker fails closed when the ML runtime is absent.
const treeModelRow = z.object({
  symbol: z.string().min(1).max(20),
  asOf: timestamp,
  featureAvailableAt: timestamp,
  labelAvailableAt: timestamp.optional(),
  target: z.union([z.literal(0), z.literal(1)]).optional(),
  features: z.record(z.string().min(1).max(80), z.union([z.number().finite(), z.string().max(120), z.null()]))
    .refine((value) => Object.keys(value).length > 0 && Object.keys(value).length <= 100, 'Provide 1–100 feature columns.'),
});
quantResearchRouter.post('/tree-ensembles', treeEnsembleLimit, async (req,res) => {
  const schema = z.object({
    training: z.array(treeModelRow).min(100).max(10000),
    prediction: z.array(treeModelRow).min(1).max(500),
    trainingCutoff: timestamp,
    seed: z.number().int().min(0).max(2147483647).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid tree-ensemble research request.', details: parsed.error.flatten() });
  if (parsed.data.training.some(row => row.target === undefined || row.labelAvailableAt === undefined)) {
    return res.status(400).json({ error: 'Every training row must include a binary target and labelAvailableAt timestamp.' });
  }
  if (parsed.data.prediction.some(row => row.target !== undefined || row.labelAvailableAt !== undefined)) {
    return res.status(400).json({ error: 'Prediction rows must not include labels or label-availability timestamps.' });
  }
  try {
    const result = await runTreeEnsembleModels(parsed.data);
    return res.json({ result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Tree-ensemble analysis failed.';
    const unavailable = message.includes('No module named') || message.includes('Unable to start the optional ML runtime') ||
      message.includes('Install requirements-ml.txt') || message.includes('capacity is full');
    const timedOut = message.includes('timed out after');
    return res.status(unavailable ? 503 : timedOut ? 504 : 422).json({
      error: message,
      setup: unavailable ? 'Install the optional Python runtime with: python3 -m pip install -r requirements-ml.txt' : undefined,
    });
  }
});

quantResearchRouter.post('/stock-selection/validate', (req,res) => {
  const validationBar=z.object({
    time:timestamp,open:z.number().positive(),high:z.number().positive(),
    low:z.number().positive(),close:z.number().positive(),volume:z.number().finite().min(0),
  });
  const schema=z.object({
    symbol:z.string().min(1).max(20),
    bars:z.array(validationBar).min(350).max(5000),
    benchmarkBars:z.array(validationBar).min(350).max(5000),
    initialTrainingBars:z.number().int().min(180).max(3000).optional(),
    testBars:z.number().int().min(30).max(252).optional(),
    stepBars:z.number().int().min(20).max(252).optional(),
    maximumHoldingBars:z.number().int().min(20).max(60).optional(),
    minimumTrainingTrades:z.number().int().min(3).max(100).optional(),
    transactionCostBpsPerSide:z.number().finite().min(0).max(200).optional(),
    slippageBpsPerSide:z.number().finite().min(0).max(200).optional(),
    annualPeriods:z.number().int().min(1).max(366).optional(),
    bootstrapIterations:z.number().int().min(100).max(5000).optional(),
    seed:z.number().int().optional(),
  });
  const parsed=schema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid stock-selection validation request.',details:parsed.error.flatten()});
  try{return res.json({result:validateStockSelectionMethods(parsed.data)});}
  catch(error){return res.status(400).json({error:error instanceof Error?error.message:'Stock-selection validation failed.'});}
});

const archiveStamp = z.string().datetime({ offset: true });
const archiveProvenance = {
  permanentId: z.string().min(1).max(120), availableAt: archiveStamp, publishedAt: archiveStamp, ingestedAt: archiveStamp,
  sourceVendor: z.string().min(1).max(120), sourceRecordId: z.string().min(1).max(240),
};
const archiveFundamental = z.object({
  ...archiveProvenance, fiscalPeriod: z.string().min(1).max(40), revision: z.number().int().min(1),
  revenueGrowthYoY: z.number().finite(), revenueAccelerationPp: z.number().finite(), epsGrowthYoY: z.number().finite(),
  grossMarginPct: z.number().finite(), operatingMarginPct: z.number().finite(), operatingMarginChangePp: z.number().finite(),
  fcfMarginPct: z.number().finite(), dilutionRisk: z.enum(['LOW','MODERATE','HIGH']),
});
const archiveValuation = z.object({
  ...archiveProvenance, evToSales: z.number().finite().nonnegative().nullable(),
  forwardPE: z.number().finite().nonnegative().nullable(), peg: z.number().finite().nonnegative().nullable(),
});
const archiveRevision = z.object({
  ...archiveProvenance, estimateChangePct: z.number().finite(), horizon: z.enum(['FY1','FY2','NTM']),
});
const archiveGuidance = z.object({
  ...archiveProvenance, guidance: z.enum(['RAISED','MAINTAINED','LOWERED','MIXED']), evidence: z.string().min(1).max(1000),
});
const archiveCatalyst = z.object({
  ...archiveProvenance, eventDate: archiveStamp, importance: z.enum(['HIGH','MEDIUM','LOW']),
  status: z.enum(['SCHEDULED','CONFIRMED','CANCELLED']), evidence: z.string().min(1).max(1000),
});
const archiveHistory = z.object({
  symbol: z.string().min(1).max(20),
  bars: selectionBar.array().min(61).max(5000),
  sectorBars: selectionBar.array().min(61).max(5000).optional(),
  fundamentals: archiveFundamental.array().max(5000),
  valuations: archiveValuation.array().max(10000),
  earningsRevisions: archiveRevision.array().max(20000),
  guidanceEvents: archiveGuidance.array().max(5000),
  catalysts: archiveCatalyst.array().max(10000),
  priceAdjustment: z.literal('SPLIT_AND_DISTRIBUTION_ADJUSTED'),
  sourceVendor: z.string().min(1).max(120), sourceDatasetId: z.string().min(1).max(240),
});
const archiveMembership = z.object({
  symbol: z.string().min(1).max(20), permanentId: z.string().min(1).max(120),
  validFrom: archiveStamp, validTo: archiveStamp.nullable(), publishedAt: archiveStamp, ingestedAt: archiveStamp,
  supersededAt: archiveStamp.nullable(), sourceVendor: z.string().min(1).max(120), sourceRecordId: z.string().min(1).max(240),
  sector: z.string().min(1).max(120), exchange: z.string().min(1).max(40),
  securityType: z.enum(['COMMON_STOCK','ADR','ETF']), delistedAt: archiveStamp.nullable(),
  finalSettlementPrice: z.number().positive().nullable(),
});
quantResearchRouter.post('/stock-selection/composite-backtest', (req,res) => {
  const schema = z.object({
    benchmarkBars: selectionBar.array().min(241).max(5000),
    securities: archiveHistory.array().min(5).max(100),
    universe: archiveMembership.array().min(5).max(5000),
    initialCapital: z.number().positive().max(1e12).optional(),
    topN: z.number().int().min(1).max(50).optional(),
    rebalanceEveryBars: z.number().int().min(5).max(126).optional(),
    transactionCostBpsPerSide: z.number().finite().min(0).max(200).optional(),
    slippageBpsPerSide: z.number().finite().min(0).max(200).optional(),
    maximumPositionWeight: z.number().finite().gt(0).max(1).optional(),
    maximumSectorWeight: z.number().finite().gt(0).max(1).optional(),
    minimumSetupScore: z.number().finite().min(0).max(100).optional(),
    startIndex: z.number().int().min(60).optional(),
    endIndex: z.number().int().min(60).optional(),
  });
  const parsed=schema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid composite point-in-time backtest request.',details:parsed.error.flatten()});
  try{return res.json({result:backtestCompositeSetupSelection(parsed.data)});}
  catch(error){return res.status(400).json({error:error instanceof Error?error.message:'Composite backtest failed.'});}
});


quantResearchRouter.post('/backtest/universe', async (req,res) => {
  const schema=z.object({
    scope:z.enum(['SECURITY','PORTFOLIO','SECTOR']),
    symbol:z.string().min(1).max(12).optional(),
    symbols:z.array(z.string().regex(/^[A-Z0-9.\-]{1,12}$/)).min(1).max(50).optional(),
    sector:z.string().min(1).max(80).optional(),
    weights:z.record(z.string(),z.number().finite().min(0).max(1)).optional(),
    initialCapital:z.number().positive().max(1e9).optional(),
    rebalanceEveryBars:z.number().int().min(5).max(252).optional(),
    transactionCostBpsPerSide:z.number().finite().min(0).max(200).optional(),
    slippageBpsPerSide:z.number().finite().min(0).max(200).optional(),
    trainSplitPct:z.number().min(40).max(85).optional(),
    annualRiskFreeRate:z.number().gt(-1).optional(),
  });
  const parsed=schema.safeParse(req.body);
  if(!parsed.success)return res.status(400).json({error:'Invalid multi-scope backtest request.',details:parsed.error.flatten()});
  const p=parsed.data;
  // Fail closed rather than publish a current-constituent sector backtest as unbiased.
  // A defensible sector simulation needs dated membership, delisted-security prices,
  // identifier continuity and point-in-time ingestion/publication cut-offs. The
  // current public-feed path only supplies today's curated constituents.
  if(p.scope==='SECTOR'){
    return res.status(422).json({
      error:'Bias-controlled sector backtesting is unavailable until point-in-time sector membership and delisted-security price histories are complete.',
      requiredData:['Historical membership intervals with publishedAt, ingestedAt and supersededAt','Permanent security identifiers and ticker-change history','Adjusted daily prices including delisted constituents and final settlement returns','Membership and price availability checks as of each rebalance date'],
      currentLimitation:'The curated live universe represents current coverage only. Using it retrospectively would introduce survivorship and membership look-ahead bias.',
    });
  }
  let selected=LIVE_RESEARCH_UNIVERSE;
  if(p.scope==='SECURITY'){
    if(!p.symbol)return res.status(400).json({error:'A ticker is required for single-security backtesting.'});
    selected=LIVE_RESEARCH_UNIVERSE.filter(x=>x.ticker===p.symbol!.toUpperCase());
    if(!selected.length)selected=[{ticker:p.symbol.toUpperCase(),company:p.symbol.toUpperCase(),sector:'Unclassified'}];
  } else if(p.scope==='PORTFOLIO'){
    if(!p.symbols?.length)return res.status(400).json({error:'Select at least one portfolio constituent.'});
    selected=p.symbols.map(symbol=>LIVE_RESEARCH_UNIVERSE.find(x=>x.ticker===symbol)||{ticker:symbol,company:symbol,sector:'Unclassified'});
  }
  const unique=[...new Map(selected.map(x=>[x.ticker,x])).values()];
  const histories: any[]=[];
  let cursor=0;
  const workers=Array.from({length:Math.min(5,unique.length)},async()=>{
    while(cursor<unique.length){
      const item=unique[cursor++];
      const result=await fetchYahooChart(item.ticker,'5y').catch(()=>null);
      if(result&&result.bars.length>=65)histories.push({symbol:item.ticker,sector:item.sector,bars:result.bars});
    }
  });
  await Promise.all(workers);
  if(!histories.length)return res.status(503).json({error:'No sufficiently long adjusted price histories could be retrieved from the public market-data source.'});
  const benchmark=await fetchYahooChart('SPY','5y').catch(()=>null);
  if(!benchmark||benchmark.bars.length<65)return res.status(503).json({error:'Benchmark history (SPY) is unavailable; benchmark-relative backtest cancelled.'});
  try{
    const result=runUniverseBacktest({...p,assets:histories,benchmarkBars:benchmark.bars});
    return res.json({result,data:{source:'Yahoo Finance Chart API',range:'5y',requestedSecurities:unique.length,loadedSecurities:histories.length,missingSymbols:unique.map(x=>x.ticker).filter(t=>!histories.some(h=>h.symbol===t)),benchmark:'SPY',adjustment:'split-and-distribution-adjusted OHLC series',fetchedAt:new Date().toISOString()}});
  }catch(error){return res.status(400).json({error:error instanceof Error?error.message:'Backtest failed.'});}
});


// Immutable, source-versioned point-in-time feature archive. Ingestion is restricted
// to research administrators/analysts; observation and ingestion timestamps are DB-owned.
const pitFeatureInput = z.object({
  permanentId: z.string().min(1).max(120), ticker: z.string().min(1).max(20),
  featureAvailableAt: timestamp, sourceRecordId: z.string().min(1).max(240),
  features: z.record(z.string().min(1).max(80), z.union([z.number().finite(), z.string().max(120), z.null()]))
    .refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 100, 'Provide 1–100 feature columns.'),
});
quantResearchRouter.post('/model-feature-archive/features', requireRole(['admin']), async (req,res) => {
  const parsed = z.object({
    featureSchemaVersion: z.string().min(1).max(80), sourceVendor: z.string().min(1).max(120),
    sourceDatasetId: z.string().min(1).max(240), rows: z.array(pitFeatureInput).min(1).max(500),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid point-in-time feature batch.', details: parsed.error.flatten() });
  try {
    const result = await ingestPITFeatureSnapshots(parsed.data);
    return res.status(201).json({ result, invariant: 'Observation and ingestion timestamps are assigned by PostgreSQL; future features are rejected.' });
  } catch (error) {
    return res.status(422).json({ error: error instanceof Error ? error.message : 'Feature archive ingestion failed.' });
  }
});

quantResearchRouter.post('/model-feature-archive/labels', requireRole(['admin','analyst']), async (req,res) => {
  const parsed = z.object({
    targetDefinitionVersion: z.string().min(1).max(100), sourceVendor: z.string().min(1).max(120),
    rows: z.array(z.object({
      snapshotId: z.string().min(1).max(160), target: z.union([z.literal(0),z.literal(1)]),
      labelAvailableAt: timestamp, sourceRecordId: z.string().min(1).max(240),
    })).min(1).max(1000),
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid point-in-time label batch.', details: parsed.error.flatten() });
  try {
    const result = await ingestPITModelLabels(parsed.data);
    return res.status(201).json({ result, invariant: 'Labels are separate immutable records and cannot be used before labelAvailableAt.' });
  } catch (error) {
    return res.status(422).json({ error: error instanceof Error ? error.message : 'Label archive ingestion failed.' });
  }
});

const modelWalkForwardConfig = {
  evaluationCutoff: timestamp,
  minimumTrainingDates: z.number().int().min(60).max(2000).optional(),
  testWindowDates: z.number().int().min(10).max(126).optional(),
  stepDates: z.number().int().min(10).max(252).optional(),
  maximumFolds: z.number().int().min(2).max(4).optional(),
  seed: z.number().int().min(0).max(2147483647).optional(),
};
quantResearchRouter.post('/tree-ensembles/walk-forward', requireRole(['admin','analyst']), treeEnsembleLimit, async (req,res) => {
  const row = z.object({
    permanentId: z.string().min(1).max(120),
    symbol: z.string().min(1).max(20), asOf: timestamp, featureAvailableAt: timestamp,
    labelAvailableAt: timestamp, target: z.union([z.literal(0),z.literal(1)]),
    features: z.record(z.string().min(1).max(80), z.union([z.number().finite(),z.string().max(120),z.null()]))
      .refine(value => Object.keys(value).length > 0 && Object.keys(value).length <= 100),
  });
  const parsed = z.object({
    observations: z.array(row).min(300).max(10000), targetDefinitionVersion: z.string().min(1).max(100), ...modelWalkForwardConfig,
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid multi-period model validation request.', details: parsed.error.flatten() });
  try {
    const result = await runTreeEnsembleModels({ mode: 'walk_forward', ...parsed.data });
    return res.json({ result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Walk-forward model intelligence failed.';
    const unavailable = message.includes('No module named') || message.includes('Unable to start the optional ML runtime') ||
      message.includes('Install requirements-ml.txt') || message.includes('capacity is full');
    const timedOut = message.includes('timed out after 240 seconds');
    return res.status(unavailable ? 503 : timedOut ? 504 : 422).json({ error: message });
  }
});

quantResearchRouter.post('/tree-ensembles/archive-walk-forward', requireRole(['admin','analyst']), treeEnsembleLimit, async (req,res) => {
  const parsed = z.object({
    featureSchemaVersion: z.string().min(1).max(80),
    targetDefinitionVersion: z.string().min(1).max(100),
    ...modelWalkForwardConfig,
  }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid archived model validation request.', details: parsed.error.flatten() });
  try {
    const observations = await loadPITModelTrainingRows({
      featureSchemaVersion: parsed.data.featureSchemaVersion,
      targetDefinitionVersion: parsed.data.targetDefinitionVersion,
      evaluationCutoff: parsed.data.evaluationCutoff,
    });
    if (observations.length < 300) return res.status(422).json({
      error: 'The point-in-time feature archive does not yet contain enough labelled observations.',
      availableObservations: observations.length, minimumRequired: 300,
      nextStep: 'Accumulate immutable feature snapshots and labels with valid availability timestamps; do not backfill fabricated historical ingestion times.',
    });
    const result = await runTreeEnsembleModels({
      mode: 'walk_forward', observations, evaluationCutoff: parsed.data.evaluationCutoff,
      targetDefinitionVersion: parsed.data.targetDefinitionVersion,
      minimumTrainingDates: parsed.data.minimumTrainingDates, testWindowDates: parsed.data.testWindowDates,
      stepDates: parsed.data.stepDates, maximumFolds: parsed.data.maximumFolds, seed: parsed.data.seed,
    });
    const runId = await saveModelValidationRun({
      tenantId: (req as AuthRequest).auth!.tenantId,
      featureSchemaVersion: parsed.data.featureSchemaVersion,
      targetDefinitionVersion: parsed.data.targetDefinitionVersion,
      evaluationCutoff: parsed.data.evaluationCutoff,
      trainingFingerprint: String((result as any).dataLineage?.trainingArchiveSha256 ?? 'unavailable'),
      result: result as Record<string, unknown>,
    });
    return res.json({ runId, observations: observations.length, result });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Archived model validation failed.';
    const unavailable = message.includes('No module named') || message.includes('Unable to start the optional ML runtime') ||
      message.includes('Install requirements-ml.txt') || message.includes('capacity is full');
    const timedOut = message.includes('timed out after 240 seconds');
    return res.status(unavailable ? 503 : timedOut ? 504 : 422).json({ error: message });
  }
});


quantResearchRouter.get('/tree-ensembles/runs', async (req,res) => {
  try {
    const rawLimit=Number(req.query.limit??20);
    if(!Number.isFinite(rawLimit)||rawLimit<1||rawLimit>50)return res.status(400).json({error:'limit must be between 1 and 50.'});
    const runs=await listModelValidationRuns((req as AuthRequest).auth!.tenantId,rawLimit);
    return res.json({runs});
  } catch(error) {
    return res.status(503).json({error:error instanceof Error?error.message:'Model validation history is unavailable.'});
  }
});
quantResearchRouter.get('/tree-ensembles/runs/:id', async (req,res) => {
  const runId=String(req.params.id??'');
  if(!/^[0-9a-f-]{36}$/i.test(runId))return res.status(400).json({error:'Invalid model validation run ID.'});
  try {
    const run=await getModelValidationRun((req as AuthRequest).auth!.tenantId,runId);
    if(!run)return res.status(404).json({error:'Model validation run not found.'});
    return res.json({run});
  } catch(error) {
    return res.status(503).json({error:error instanceof Error?error.message:'Model validation report is unavailable.'});
  }
});


// Quantitative platform expansion: robustness, constrained allocation, tail risk,
// model governance contract checks and cross-asset analysis.
quantResearchRouter.post('/robustness-grid', (req, res) => {
 const schema=z.object({observations:z.array(periodicReturn).min(60).max(10000),costBps:z.array(z.number().min(0).max(500)).min(1).max(5),slippageBps:z.array(z.number().min(0).max(500)).min(1).max(5),windows:z.array(z.number().int().min(20).max(10000)).min(1).max(4)});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid robustness request.',details:p.error.flatten()});
 try{return res.json({result:runRobustnessGrid(p.data.observations.map(x=>({time:x.time,value:x.return})),p.data)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Robustness analysis failed.'});}
});
quantResearchRouter.post('/portfolio-optimization', (req,res)=>{
 const schema=z.object({assets:z.array(z.object({symbol:z.string().min(1).max(20),assetClass:z.string().min(1).max(40),baseCurrency:z.string().regex(/^[A-Z]{3}$/i),weightCap:z.number().gt(0).lte(1).optional(),returns:z.array(periodicReturn).min(60).max(5000)})).min(2).max(40),periodsPerYear:z.number().int().min(1).max(366),maxWeight:z.number().gt(0).lte(1),riskAversion:z.number().positive().max(1000000).optional(),covarianceShrinkage:z.number().min(0).max(1).optional(),expectedReturnShrinkage:z.number().min(0).max(1).optional(),annualRiskFreeRate:z.number().gt(-1).max(1).optional(),iterations:z.number().int().min(100).max(20000).optional(),tolerance:z.number().positive().max(.01).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid optimization request.',details:p.error.flatten()});
 try{const aligned=alignTimedAssetReturns(p.data.assets,60);const result=optimizeLongOnlyPortfolio(aligned.assets,p.data);return res.json({result,alignment:{baseCurrency:aligned.baseCurrency,start:new Date(aligned.times[0]).toISOString(),end:new Date(aligned.times.at(-1)!).toISOString(),commonObservations:aligned.times.length,coverage:aligned.coverage}});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Optimization failed.'});}
});
quantResearchRouter.post('/advanced-risk', (req,res)=>{
 const schema=z.object({returns:z.array(z.number().finite().gt(-1)).min(60).max(10000),periodsPerYear:z.number().int().min(1).max(366),confidence:z.number().gt(.5).lt(1).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid advanced-risk request.',details:p.error.flatten()});
 try{return res.json({result:calculateAdvancedRisk(p.data.returns,p.data.periodsPerYear,p.data.confidence)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Risk analysis failed.'});}
});
quantResearchRouter.post('/model-registry/validate-manifest', requireRole(['admin','analyst']), (req,res)=>{
 const schema=z.object({modelId:z.string().min(1).max(120),version:z.string().min(1).max(80),featureSchema:z.string().min(1).max(120),targetDefinition:z.string().min(1).max(120),trainingStart:timestamp,trainingEnd:timestamp,createdAt:timestamp,dataFingerprint:z.string().regex(/^sha256:[a-f0-9]{64}$/i),codeRevision:z.string().regex(/^[a-f0-9]{7,64}$/i),metrics:z.object({auc:z.number().min(0).max(1).optional(),brier:z.number().min(0).max(1).optional(),calibrationError:z.number().min(0).max(1).optional()}),foldMetrics:z.array(z.object({evaluationWindowStart:timestamp,evaluationWindowEnd:timestamp,sampleCount:z.number().int().min(1).max(1000000),auc:z.number().min(0).max(1).optional(),brier:z.number().min(0).max(1).optional(),calibrationError:z.number().min(0).max(1).optional()})).min(3).max(20),validationFolds:z.number().int().min(3).max(20)}).refine(x=>x.foldMetrics.length===x.validationFolds,'foldMetrics length must equal validationFolds.');
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid model manifest.',details:p.error.flatten()});
 return res.json({result:validateModelManifest(p.data),persistence:'Manifest validation only; durable registry persistence and promotion workflow are separate operational gates.'});
});
quantResearchRouter.post('/multi-asset-analysis', (req,res)=>{
 const schema=z.object({periodsPerYear:z.number().int().min(1).max(366),assets:z.array(z.object({symbol:z.string().min(1).max(30),assetClass:z.enum(['equity','fixed_income','commodity','crypto','fx','real_estate','other']),baseCurrency:z.string().length(3),returns:z.array(z.object({time:timestamp,return:z.number().finite().gt(-1)})).min(30).max(10000)})).min(2).max(40)});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid multi-asset request.',details:p.error.flatten()});
 try{return res.json({result:analyzeMultiAssetUniverse(p.data.assets.map(a=>({...a,returns:a.returns.map(r=>({time:r.time,value:r.return}))})),p.data.periodsPerYear)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Multi-asset analysis failed.'});}
});

quantResearchRouter.post('/factor-independence', (req,res)=>{
 const schema=z.object({factors:z.array(z.string().min(1).max(60)).min(2).max(12),observations:z.array(z.object({time:timestamp,factors:z.record(z.string(),z.number().finite())})).min(30).max(5000)});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid factor-independence request.',details:p.error.flatten()});
 try{return res.json({result:analyzeFactorIndependence(p.data.observations,p.data.factors)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Factor independence analysis failed.'});}
});
quantResearchRouter.post('/model-registry/register', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
 const schema=z.object({modelId:z.string().min(1).max(120),version:z.string().min(1).max(80),featureSchema:z.string().min(1).max(120),targetDefinition:z.string().min(1).max(120),trainingStart:timestamp,trainingEnd:timestamp,createdAt:timestamp,dataFingerprint:z.string().regex(/^sha256:[a-f0-9]{64}$/i),codeRevision:z.string().regex(/^[a-f0-9]{7,64}$/i),metrics:z.object({auc:z.number().min(0).max(1).optional(),brier:z.number().min(0).max(1).optional(),calibrationError:z.number().min(0).max(1).optional()}),foldMetrics:z.array(z.object({evaluationWindowStart:timestamp,evaluationWindowEnd:timestamp,sampleCount:z.number().int().min(1).max(1000000),auc:z.number().min(0).max(1).optional(),brier:z.number().min(0).max(1).optional(),calibrationError:z.number().min(0).max(1).optional()})).min(3).max(20),validationFolds:z.number().int().min(3).max(20)}).refine(x=>x.foldMetrics.length===x.validationFolds,'foldMetrics length must equal validationFolds.');
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid model manifest.',details:p.error.flatten()});
 if(Date.parse(p.data.createdAt)>Date.now())return res.status(400).json({error:'Model creation timestamp cannot be in the future.'});const result=validateModelManifest(p.data);if(!result.eligible)return res.status(422).json({error:'Model is not eligible for registry review.',result});
 try{const saved=await pool.query('INSERT INTO model_registry_versions (tenant_id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13::jsonb) RETURNING id,created_at',[req.auth!.tenantId,p.data.modelId,p.data.version,p.data.featureSchema,p.data.targetDefinition,p.data.trainingStart,p.data.trainingEnd,p.data.createdAt,p.data.dataFingerprint,p.data.codeRevision,JSON.stringify(p.data.metrics),p.data.validationFolds,JSON.stringify(p.data)]);return res.status(201).json({result:{...result,record:saved.rows[0],status:'REGISTERED_FOR_REVIEW',promotion:'NOT_AUTOMATIC'}});}catch(e){if((e as any)?.code==='23505')return res.status(409).json({error:'This model ID and version are already registered and immutable.'});return res.status(503).json({error:'Model registry storage unavailable; no registration was recorded.'});}
});
quantResearchRouter.get('/model-registry', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
 try{const rows=await pool.query('SELECT id,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds FROM model_registry_versions WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100',[req.auth!.tenantId]);return res.json({items:rows.rows});}catch(e){return res.status(503).json({error:'Model registry storage unavailable.'});}
});

quantResearchRouter.post('/model-registry/monitor', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
 const schema=z.object({modelId:z.string().min(1).max(120),version:z.string().min(1).max(80),evaluationWindowStart:timestamp,evaluationWindowEnd:timestamp,sampleCount:z.number().int().min(1).max(1000000),auc:z.number().min(0).max(1).nullable().optional(),brier:z.number().min(0).max(1).nullable().optional(),calibrationError:z.number().min(0).max(1).nullable().optional(),featureDriftScore:z.number().min(0).nullable().optional(),labelDefinition:z.string().min(1).max(120),sourceFingerprint:z.string().regex(/^sha256:[a-f0-9]{64}$/i)}).refine(x=>x.auc!=null||x.brier!=null||x.calibrationError!=null||x.featureDriftScore!=null,'At least one measured performance or drift metric is required.');
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid model monitoring observation.',details:p.error.flatten()});
  try{
  const registered=await pool.query('SELECT target_definition,training_end,created_at FROM model_registry_versions WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 LIMIT 1',[req.auth!.tenantId,p.data.modelId,p.data.version]);
  if(!registered.rowCount)return res.status(404).json({error:'Registered model version not found.'});
  const model=registered.rows[0];
  const gate=validateMonitoringSnapshot({targetDefinition:model.target_definition,trainingEnd:new Date(model.training_end).toISOString(),createdAt:new Date(model.created_at).toISOString()},p.data);
  if(!gate.eligible)return res.status(422).json({error:'Monitoring snapshot failed governance validation.',details:gate.errors});
  const saved=await pool.query('INSERT INTO model_monitoring_observations (tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,sample_count,auc,brier,calibration_error,feature_drift_score,label_definition,source_fingerprint) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id,recorded_at',[req.auth!.tenantId,p.data.modelId,p.data.version,p.data.evaluationWindowStart,p.data.evaluationWindowEnd,p.data.sampleCount,p.data.auc??null,p.data.brier??null,p.data.calibrationError??null,p.data.featureDriftScore??null,p.data.labelDefinition,p.data.sourceFingerprint]);
 return res.status(201).json({result:saved.rows[0],status:'MONITORING_SNAPSHOT_RECORDED',invariants:{targetDefinitionMatched:true,windowAfterTrainingEnd:true,windowNotInFuture:true}});
 }catch(e){if((e as any)?.code==='23505')return res.status(409).json({error:'This monitoring source and evaluation window have already been recorded.'});if((e as any)?.code==='23503')return res.status(422).json({error:'Monitoring snapshot references an unregistered model version.'});return res.status(503).json({error:'Model monitoring storage unavailable; no snapshot was recorded.'});}
});
quantResearchRouter.get('/model-registry/:modelId/:version/monitoring', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
 try{const rows=await pool.query('SELECT evaluation_window_start,evaluation_window_end,recorded_at,sample_count,auc,brier,calibration_error,feature_drift_score,label_definition,source_fingerprint FROM model_monitoring_observations WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 ORDER BY evaluation_window_end DESC LIMIT 200',[req.auth!.tenantId,req.params.modelId,req.params.version]);return res.json({items:rows.rows});}catch(e){return res.status(503).json({error:'Model monitoring storage unavailable.'});}
});


// Advanced v2 endpoints: deeper diagnostics for each of the six research capabilities.
quantResearchRouter.post('/factor-structure', (req,res)=>{
 const schema=z.object({factors:z.array(z.string().min(1).max(60)).min(2).max(12),observations:z.array(z.object({time:timestamp,featureAvailableAt:timestamp,labelAvailableAt:timestamp,target:z.number().finite().gt(-1),factors:z.record(z.string(),z.number().finite())})).min(80).max(5000),trainFraction:z.number().gt(.5).max(.75).optional(),ridge:z.number().min(0).max(1).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid factor structure request.',details:p.error.flatten()});
 try{return res.json({result:analyzeFactorStructure(p.data.observations,p.data.factors,p.data)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Factor structure failed.'});}
});
quantResearchRouter.post('/robustness-block-bootstrap', (req,res)=>{
 const schema=z.object({observations:z.array(periodicReturn).min(80).max(10000),costBps:z.number().min(0).max(500),slippageBps:z.number().min(0).max(500),annualRiskFreeRate:z.number().finite().gt(-1).max(1).optional(),blockLength:z.number().int().min(1).max(500),replicates:z.number().int().min(200).max(10000),seed:z.number().int().min(0).max(2147483647),annualization:z.number().int().min(1).max(366),turnover:z.array(z.number().finite().min(0).max(10)).min(80).max(10000).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid block bootstrap request.',details:p.error.flatten()});
 try{return res.json({result:runBlockRobustness(p.data.observations.map(x=>({time:x.time,value:x.return})),p.data)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Block bootstrap failed.'});}
});
quantResearchRouter.post('/portfolio-risk-parity', (req,res)=>{
 const schema=z.object({assets:z.array(z.object({symbol:z.string().min(1).max(20),assetClass:z.string().min(1).max(40),baseCurrency:z.string().regex(/^[A-Z]{3}$/i),weightCap:z.number().gt(0).lte(1).optional(),returns:z.array(periodicReturn).min(80).max(5000)})).min(2).max(30),periodsPerYear:z.number().int().min(1).max(366),maxWeight:z.number().gt(0).lte(1),shrinkage:z.number().min(0).max(1),iterations:z.number().int().min(100).max(10000).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid risk-parity request.',details:p.error.flatten()});
 try{const aligned=alignTimedAssetReturns(p.data.assets,80);const result=optimizeRiskParity(aligned.assets,p.data);return res.json({result,alignment:{baseCurrency:aligned.baseCurrency,start:new Date(aligned.times[0]).toISOString(),end:new Date(aligned.times.at(-1)!).toISOString(),commonObservations:aligned.times.length,coverage:aligned.coverage}});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Risk parity failed.'});}
});
quantResearchRouter.post('/portfolio-stress', (req,res)=>{
 const schema=z.object({assets:z.array(z.object({symbol:z.string().min(1).max(20),baseCurrency:z.string().regex(/^[A-Z]{3}$/i),weight:z.number().min(0).max(1),returns:z.array(periodicReturn).min(60).max(5000)})).min(1).max(40),scenarios:z.array(z.object({name:z.string().min(1).max(80),shocks:z.record(z.string(),z.number().finite().gt(-1).lt(10))})).max(50),periodsPerYear:z.number().int().min(1).max(366)});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid portfolio stress request.',details:p.error.flatten()});
 try{const aligned=alignTimedAssetReturns(p.data.assets,60);const result=calculatePortfolioStress(aligned.assets,p.data.scenarios,p.data.periodsPerYear);return res.json({result,alignment:{baseCurrency:aligned.baseCurrency,start:new Date(aligned.times[0]).toISOString(),end:new Date(aligned.times.at(-1)!).toISOString(),commonObservations:aligned.times.length,coverage:aligned.coverage}});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Portfolio stress failed.'});}
});
quantResearchRouter.post('/model-registry/feature-drift', requireRole(['admin','analyst']), (req,res)=>{
 const schema=z.object({reference:z.array(z.number().finite()).min(100).max(100000),current:z.array(z.number().finite()).min(50).max(100000),bins:z.number().int().min(4).max(20).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid feature drift request.',details:p.error.flatten()});
 try{return res.json({result:calculateFeatureDrift(p.data.reference,p.data.current,p.data.bins)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Feature drift failed.'});}
});
quantResearchRouter.post('/multi-asset-dependence', (req,res)=>{
 const schema=z.object({periodsPerYear:z.number().int().min(1).max(366),assets:z.array(z.object({symbol:z.string().min(1).max(30),assetClass:z.enum(['equity','fixed_income','commodity','crypto','fx','real_estate','other']),baseCurrency:z.string().length(3),returns:z.array(periodicReturn).min(30).max(10000)})).min(2).max(40)});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid cross-asset dependence request.',details:p.error.flatten()});
 try{return res.json({result:calculateCrossAssetDependence(p.data.assets.map(a=>({...a,returns:a.returns.map(x=>({time:x.time,value:x.return}))})),p.data.periodsPerYear)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Cross-asset dependence failed.'});}
});


// Frontier models: latent regimes, conditional volatility and extreme-tail modelling.
quantResearchRouter.post('/frontier-models', (req,res)=>{
 const schema=z.object({
  observations:z.array(z.object({time:timestamp,return:z.number().finite().gt(-1).lte(10)})).min(120).max(20000),
  hmmStates:z.number().int().min(2).max(4).optional(),
  garchAnnualization:z.number().int().min(1).max(366).optional(),
  evtConfidence:z.number().gt(.90).lt(.9999).optional(),
  evtThresholdQuantile:z.number().min(.80).max(.97).optional(),
 });
 const p=schema.safeParse(req.body);
 if(!p.success)return res.status(400).json({error:'Invalid frontier model request.',details:p.error.flatten()});
 try{return res.json({result:runFrontierModelSuite(p.data.observations,p.data)});}
 catch(e){return res.status(422).json({error:e instanceof Error?e.message:'Frontier model suite failed.'});}
});

quantResearchRouter.post('/frontier-models/llm-review', frontierReviewLimit, async (req,res)=>{
 const schema=z.object({modelResults:z.object({models:z.record(z.string(),z.unknown()),modelGovernance:z.unknown()}).passthrough()});
 const p=schema.safeParse(req.body);
 if(!p.success)return res.status(400).json({error:'Provide a valid modelResults object.',details:p.error.flatten()});
 if(JSON.stringify(p.data.modelResults).length>30000)return res.status(413).json({error:'Model result payload exceeds 30 KB.'});
 try{return res.json({result:await reviewFrontierModelResults(p.data.modelResults)});}
 catch(e){
  const message=e instanceof Error?e.message:'Gemini review failed.';
  if(message.includes('GEMINI_API_KEY'))return res.status(503).json({error:'Gemini review is unavailable because GEMINI_API_KEY is not configured server-side.'});
  return res.status(502).json({error:'Gemini review could not be completed. Deterministic model results remain available.',details:message.slice(0,300)});
 }
});


// Alpha Arena: persistent, tenant-scoped OOS forecast ledger and adaptive 16-model ensemble.
const arenaModelIds = ARENA_MODELS.map(model=>model.id) as [typeof ARENA_MODELS[number]['id'],...typeof ARENA_MODELS[number]['id'][]];
const arenaForecastSchema = z.object({
 modelId:z.enum(arenaModelIds), modelVersion:z.string().regex(/^[A-Za-z0-9._+-]{1,64}$/),
 targetDefinition:z.string().regex(/^[A-Z0-9._:-]{1,80}$/), benchmarkId:z.string().regex(/^[A-Z0-9.^_:-]{1,32}$/),
 baseCurrency:z.string().regex(/^[A-Z]{3}$/), sourceFingerprint:z.string().regex(/^sha256:[0-9a-f]{64}$/i),
 codeRevision:z.string().regex(/^[0-9a-f]{7,64}$/i), instrument:z.string().regex(/^[A-Z0-9.^_:-]{1,32}$/),
 horizonDays:z.number().int().min(1).max(365), forecastAt:timestamp,
 expectedExcessReturnPct:z.number().finite().min(-100).max(500),
 probabilityPositive:z.number().min(0).max(1),
});
const arenaRealizationSchema = z.object({
 forecastId:z.string().min(1).max(80), actualExcessReturnPct:z.number().finite().min(-100).max(1000), realizedAt:timestamp,
});
const arenaConfigSchema = z.object({
 minimumObservations:z.number().int().min(10).max(500).optional(),
 priorStrength:z.number().min(1).max(1000).optional(),
 decayHalfLifeDays:z.number().min(1).max(3650).optional(),
 maximumModelWeight:z.number().min(.0625).max(.2).optional(),
 probabilitySkillShare:z.number().min(0).max(1).optional(),
});
async function loadArenaRealizations(tenantId:string,horizonDays:number,targetDefinition:string,benchmarkId:string,baseCurrency:string,limit=20000):Promise<ArenaRealization[]>{
 const rows=await pool.query(`SELECT f.model_id AS "modelId",f.model_version AS "modelVersion",f.target_definition AS "targetDefinition",f.benchmark_id AS "benchmarkId",f.base_currency AS "baseCurrency",f.source_fingerprint AS "sourceFingerprint",f.code_revision AS "codeRevision",f.instrument,f.horizon_days AS "horizonDays",f.forecast_at AS "forecastAt",
 f.expected_excess_return_pct AS "expectedExcessReturnPct",f.probability_positive AS "probabilityPositive",
 r.actual_excess_return_pct AS "actualExcessReturnPct",r.realized_at AS "realizedAt"
 FROM model_arena_forecasts f JOIN model_arena_realizations r ON r.forecast_id=f.id AND r.tenant_id=f.tenant_id
 WHERE f.tenant_id=$1 AND f.horizon_days=$2 AND f.target_definition=$3 AND f.benchmark_id=$4 AND f.base_currency=$5 ORDER BY r.realized_at DESC LIMIT $6`,[tenantId,horizonDays,targetDefinition,benchmarkId,baseCurrency,limit]);
 return rows.rows.map((row:any)=>({...row,forecastAt:new Date(row.forecastAt).toISOString(),realizedAt:new Date(row.realizedAt).toISOString(),horizonDays:Number(row.horizonDays)}));
}


const arenaAdapterIds = ARENA_MODEL_SPECS.map(model=>model.id) as [typeof ARENA_MODEL_SPECS[number]['id'],...typeof ARENA_MODEL_SPECS[number]['id'][]];
const arenaTrainingRowSchema = z.object({
 asOf:timestamp,labelAvailableAt:timestamp,instrument:z.string().min(1).max(64),category:z.string().max(80).optional(),
 features:z.record(z.string().min(1).max(80),z.number().finite()).refine(x=>Object.keys(x).length>0&&Object.keys(x).length<=256),
 targetExcessReturnPct:z.number().finite().min(-100).max(1000),
});
const arenaForecastInputSchema = z.object({
 asOf:timestamp,instrument:z.string().min(1).max(64),category:z.string().max(80).optional(),
 features:z.record(z.string().min(1).max(80),z.number().finite()).refine(x=>Object.keys(x).length>0&&Object.keys(x).length<=256),
 peerFeatures:z.array(z.object({asOf:timestamp,instrument:z.string().min(1).max(64),features:z.record(z.string().min(1).max(80),z.number().finite())})).max(500).optional(),
});
const arenaAdapterOptionsSchema = z.object({
 seed:z.number().int().min(0).max(2147483647).optional(),
 targetHistory:z.array(z.object({asOf:timestamp,labelAvailableAt:timestamp,targetExcessReturnPct:z.number().finite().min(-100).max(1000)})).min(12).max(10000).optional(),
 categoryHistory:z.array(z.string().max(80)).max(10000).optional(),
});
quantResearchRouter.post('/model-arena/forecast', arenaEstimatorLimit, requireRole(['admin','analyst']), (req,res)=>{
 const schema=z.object({modelId:z.enum(arenaAdapterIds),trainingRows:z.array(arenaTrainingRowSchema).min(30).max(100000),input:arenaForecastInputSchema,options:arenaAdapterOptionsSchema.optional()});
 const p=schema.safeParse(req.body);
 if(!p.success)return res.status(400).json({error:'Invalid specialist model forecast request.',details:p.error.flatten()});
 try{return res.json({result:fitArenaModel(p.data.modelId,p.data.trainingRows as ModelTrainingRow[],p.data.input as ModelForecastInput,p.data.options),publishedToArenaLedger:false});}
 catch(e){return res.status(422).json({error:e instanceof Error?e.message:'Specialist model forecast failed.'});}
});
quantResearchRouter.post('/model-arena/forecast-all', arenaEstimatorLimit, requireRole(['admin','analyst']), (req,res)=>{
 const schema=z.object({trainingRows:z.array(arenaTrainingRowSchema).min(30).max(100000),input:arenaForecastInputSchema,options:arenaAdapterOptionsSchema.optional()});
 const p=schema.safeParse(req.body);
 if(!p.success)return res.status(400).json({error:'Invalid 16-model forecast request.',details:p.error.flatten()});
 const results=ARENA_MODEL_SPECS.map((spec,index)=>{
  try{return {modelId:spec.id,status:'FORECAST_READY',result:fitArenaModel(spec.id,p.data.trainingRows as ModelTrainingRow[],p.data.input as ModelForecastInput,{...p.data.options,seed:(p.data.options?.seed??17)+index*7919})};}
  catch(e){return {modelId:spec.id,status:'SKIPPED',error:e instanceof Error?e.message:'Model prerequisites were not satisfied.'};}
 });
 const successfulCount=results.filter(item=>item.status==='FORECAST_READY').length;
 return res.json({results,modelCount:results.length,successfulCount,skippedCount:results.length-successfulCount,publishedToArenaLedger:false});
});

quantResearchRouter.get('/model-arena/operations', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
 try{
  const [runs,snapshot]=await Promise.all([
   pool.query('SELECT * FROM model_arena_pipeline_runs ORDER BY started_at DESC LIMIT 10'),
   pool.query("SELECT * FROM model_arena_weight_snapshots WHERE tenant_id=$1 AND horizon_days=20 AND target_definition='EXCESS_RETURN_20_CALENDAR_DAY_V1' AND benchmark_id='SPY' AND base_currency='USD' ORDER BY as_of DESC LIMIT 1",[req.auth!.tenantId])
  ]);
  return res.json({runs:runs.rows,latestTenantWeightSnapshot:snapshot.rows[0]??null,schedule:{frequency:'Weekdays after the US regular session close',workflow:'.github/workflows/alpha-arena-refresh.yml'},dataBoundary:'Daily Yahoo Finance price bars; current-universe historical cohort; no point-in-time fundamentals.'});
 }catch(error){return res.status(503).json({error:error instanceof Error?error.message:'Alpha Arena operations status unavailable.'});}
});

quantResearchRouter.get('/model-arena/catalog', (_req,res)=>res.json({models:ARENA_MODELS,modelSpecs:ARENA_MODEL_SPECS,modelCount:ARENA_MODELS.length,weighting:'Matured out-of-sample performance only'}));

quantResearchRouter.post('/model-arena/forecasts', async (req:AuthRequest,res)=>{
 const schema=z.object({forecasts:z.array(arenaForecastSchema).min(1).max(8000)});
 const p=schema.safeParse(req.body);
 if(!p.success)return res.status(400).json({error:'Invalid model forecast batch.',details:p.error.flatten()});
 if(p.data.forecasts.some(row=>Date.parse(row.forecastAt)>Date.now()))return res.status(400).json({error:'Forecast timestamps cannot be in the future.'});
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  const saved:string[]=[];
  for(const row of p.data.forecasts){
   const inserted=await client.query(`INSERT INTO model_arena_forecasts
    (tenant_id,model_id,model_version,target_definition,benchmark_id,base_currency,source_fingerprint,code_revision,instrument,horizon_days,forecast_at,expected_excess_return_pct,probability_positive)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
    ON CONFLICT (tenant_id,model_id,model_version,instrument,horizon_days,forecast_at) DO NOTHING RETURNING id`,
    [req.auth!.tenantId,row.modelId,row.modelVersion,row.targetDefinition,row.benchmarkId,row.baseCurrency,row.sourceFingerprint,row.codeRevision,row.instrument,row.horizonDays,row.forecastAt,row.expectedExcessReturnPct,row.probabilityPositive]);
   if(inserted.rows[0]){saved.push(inserted.rows[0].id);continue;}
   const existing=await client.query(`SELECT id,expected_excess_return_pct,probability_positive,target_definition,benchmark_id,base_currency,source_fingerprint,code_revision FROM model_arena_forecasts
    WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 AND instrument=$4 AND horizon_days=$5 AND forecast_at=$6`,
    [req.auth!.tenantId,row.modelId,row.modelVersion,row.instrument,row.horizonDays,row.forecastAt]);
   const prior=existing.rows[0];
   if(!prior||Number(prior.expected_excess_return_pct)!==row.expectedExcessReturnPct||Number(prior.probability_positive)!==row.probabilityPositive||prior.target_definition!==row.targetDefinition||prior.benchmark_id!==row.benchmarkId||prior.base_currency!==row.baseCurrency||prior.source_fingerprint!==row.sourceFingerprint||prior.code_revision!==row.codeRevision)
    throw Object.assign(new Error('A forecast with this identity already exists with different values; forecast history is immutable.'),{statusCode:409});
   saved.push(prior.id);
  }
  await client.query('COMMIT');
  return res.status(201).json({saved:saved.length,forecastIds:saved,duplicateSubmissionsAreIdempotent:true,modelCount:ARENA_MODELS.length});
 }catch(e){await client.query('ROLLBACK');return res.status((e as any)?.statusCode??503).json({error:e instanceof Error?e.message:'Forecast ledger storage unavailable; no batch was saved.'});}
 finally{client.release();}
});

quantResearchRouter.post('/model-arena/realizations', async (req:AuthRequest,res)=>{
 const schema=z.object({realizations:z.array(arenaRealizationSchema).min(1).max(8000)});
 const p=schema.safeParse(req.body);
 if(!p.success)return res.status(400).json({error:'Invalid realization batch.',details:p.error.flatten()});
 if(new Set(p.data.realizations.map(x=>x.forecastId)).size!==p.data.realizations.length)return res.status(400).json({error:'A realization batch cannot contain duplicate forecast IDs.'});
 const client=await pool.connect();
 try{
  await client.query('BEGIN');
  let inserted=0;
  for(const row of p.data.realizations){
   const result=await client.query(`INSERT INTO model_arena_realizations
    (tenant_id,forecast_id,actual_excess_return_pct,realized_at)
    SELECT $1,f.id,$3,$4 FROM model_arena_forecasts f
    WHERE f.id=$2 AND f.tenant_id=$1 AND $4::timestamptz >= f.forecast_at + (f.horizon_days * INTERVAL '1 day')
    ON CONFLICT (tenant_id,forecast_id) DO NOTHING RETURNING id`,
    [req.auth!.tenantId,row.forecastId,row.actualExcessReturnPct,row.realizedAt]);
   if(!result.rows[0])throw Object.assign(new Error('A forecast was missing, belongs to another tenant, has not matured, or already has an immutable realization.'),{statusCode:409});
   inserted++;
  }
  await client.query('COMMIT');
  return res.status(201).json({realized:inserted,immutable:true});
 }catch(e){await client.query('ROLLBACK');return res.status((e as any)?.statusCode??503).json({error:e instanceof Error?e.message:'Realization ledger storage unavailable; no outcomes were recorded.'});}
 finally{client.release();}
});

quantResearchRouter.get('/model-arena/pending-forecasts', async (req:AuthRequest,res)=>{
 const horizon=Number(req.query.horizonDays??20);
 const limit=Math.min(500,Math.max(1,Number(req.query.limit??100)));
 const target=String(req.query.targetDefinition??'EXCESS_RETURN_20_CALENDAR_DAY_V1'),benchmark=String(req.query.benchmarkId??'SPY'),currency=String(req.query.baseCurrency??'USD').toUpperCase();
 if(!Number.isInteger(horizon)||horizon<1||horizon>365||!Number.isInteger(limit))return res.status(400).json({error:'Invalid horizonDays or limit.'});
 try{
  const rows=await pool.query(`SELECT f.id AS "forecastId",f.model_id AS "modelId",f.model_version AS "modelVersion",f.target_definition AS "targetDefinition",f.benchmark_id AS "benchmarkId",f.base_currency AS "baseCurrency",f.source_fingerprint AS "sourceFingerprint",f.code_revision AS "codeRevision",f.instrument,f.horizon_days AS "horizonDays",
   f.forecast_at AS "forecastAt",f.expected_excess_return_pct AS "expectedExcessReturnPct",f.probability_positive AS "probabilityPositive",
   d.predictive_std_pct AS "predictiveStdPct",d.interval_lower_pct AS "intervalLowerPct",d.interval_upper_pct AS "intervalUpperPct",d.algorithm,
   d.training_rows AS "trainingRows",d.feature_count AS "featureCount",d.selected_features AS "selectedFeatures",d.regularization,d.warnings AS "modelWarnings"
   FROM model_arena_forecasts f LEFT JOIN model_arena_realizations r ON r.forecast_id=f.id AND r.tenant_id=f.tenant_id
   LEFT JOIN model_arena_forecast_diagnostics d ON d.tenant_id=f.tenant_id AND d.forecast_id=f.id
   WHERE f.tenant_id=$1 AND f.horizon_days=$2 AND f.target_definition=$3 AND f.benchmark_id=$4 AND f.base_currency=$5 AND r.id IS NULL
   ORDER BY f.forecast_at DESC LIMIT $6`,[req.auth!.tenantId,horizon,target,benchmark,currency,limit]);
  return res.json({items:rows.rows.map((row:any)=>({...row,forecastAt:new Date(row.forecastAt).toISOString(),horizonDays:Number(row.horizonDays)}))});
 }catch(e){return res.status(503).json({error:'Pending forecast ledger unavailable.'});}
});

quantResearchRouter.get('/model-arena/dashboard', async (req:AuthRequest,res)=>{
 const horizon=Number(req.query.horizonDays??20);
 const parsed=arenaConfigSchema.safeParse({minimumObservations:req.query.minimumObservations===undefined?undefined:Number(req.query.minimumObservations),decayHalfLifeDays:req.query.decayHalfLifeDays===undefined?undefined:Number(req.query.decayHalfLifeDays)});
 if(!Number.isInteger(horizon)||horizon<1||horizon>365||!parsed.success)return res.status(400).json({error:'Invalid horizon or arena configuration.'});
 try{
  const target=String(req.query.targetDefinition??'EXCESS_RETURN_20_CALENDAR_DAY_V1'),benchmark=String(req.query.benchmarkId??'SPY'),currency=String(req.query.baseCurrency??'USD').toUpperCase();
  const history=await loadArenaRealizations(req.auth!.tenantId,horizon,target,benchmark,currency);
  const latestVersions=await pool.query(`SELECT DISTINCT ON (model_id) model_id AS "modelId",model_version AS "modelVersion"
   FROM model_arena_forecasts WHERE tenant_id=$1 AND horizon_days=$2 AND target_definition=$3 AND benchmark_id=$4 AND base_currency=$5
   ORDER BY model_id,created_at DESC`,[req.auth!.tenantId,horizon,target,benchmark,currency]);
  const modelVersions=Object.fromEntries(latestVersions.rows.map((row:any)=>[row.modelId,row.modelVersion]));
  const allocation=calculateArenaWeights(history,new Date().toISOString(),{...parsed.data,modelVersions});
  return res.json({catalog:ARENA_MODELS,modelSpecs:ARENA_MODEL_SPECS,allocation});
 }catch(e){return res.status(503).json({error:e instanceof Error?e.message:'Model Arena dashboard unavailable.'});}
});

quantResearchRouter.post('/model-arena/ensemble', async (req:AuthRequest,res)=>{
 const schema=z.object({horizonDays:z.number().int().min(1).max(365),forecasts:z.array(arenaForecastSchema).min(1).max(8000),config:arenaConfigSchema.optional()});
 const p=schema.safeParse(req.body);
 if(!p.success)return res.status(400).json({error:'Invalid ensemble request.',details:p.error.flatten()});
 if(p.data.forecasts.some(x=>x.horizonDays!==p.data.horizonDays))return res.status(400).json({error:'All current forecasts must match the selected horizon.'});
 try{
  const first=p.data.forecasts[0];
  const history=await loadArenaRealizations(req.auth!.tenantId,p.data.horizonDays,first.targetDefinition,first.benchmarkId,first.baseCurrency);
  const modelVersions=Object.fromEntries(p.data.forecasts.map(row=>[row.modelId,row.modelVersion]));
  const allocation=calculateArenaWeights(history,new Date().toISOString(),{...p.data.config,modelVersions});
  const ensemble=combineArenaForecasts(p.data.forecasts,allocation);
  return res.json({allocation,ensemble,governance:{weightsLearnedFrom:'Tenant-isolated matured historical out-of-sample forecasts',unvalidatedModelsReceiveZeroWeight:true,maximumModelWeight:p.data.config?.maximumModelWeight??.20,unallocatedWeightIsNotRedistributedToUnvalidatedModels:true,notAnInvestmentRecommendation:true}});
 }catch(e){return res.status(422).json({error:e instanceof Error?e.message:'Alpha Arena ensemble failed.'});}
});
