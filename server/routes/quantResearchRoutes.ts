import { Router } from 'express';
import type { PoolClient } from 'pg';
import { createHash, timingSafeEqual } from 'node:crypto';
import { auditMarketData, runNestedWalkForward, verifySymmetricMatrix, calculateExtremeTailRisk, evaluateModelChallenger } from '../quant/qualityAssurance.ts';
import { pool } from '../../src/db/index.ts';
import { runRobustnessGrid, optimizeLongOnlyPortfolio, calculateAdvancedRisk, validateModelManifest, analyzeMultiAssetUniverse, analyzeFactorIndependence, analyzeFactorStructure, runBlockRobustness, optimizeRiskParity, calculatePortfolioStress, calculateFeatureDrift, calculateCrossAssetDependence } from '../quant/quantitativeExpansion.ts';

import { z } from 'zod';
import { requireAuth, requireRole, type AuthRequest } from '../../src/middleware/auth.ts';
import { createDistributedRateLimit } from '../../src/db/rateLimiter.ts';
import { calculatePerformanceAnalytics } from '../quant/performanceAnalytics.ts';
import { calculatePortfolioRisk } from '../quant/portfolioRisk.ts';
import { calculatePortfolioRiskDiagnostics } from '../quant/portfolioRiskDiagnostics.ts';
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
import { evaluateMonitoringSnapshot, type ModelMonitoringThresholds } from '../quant/modelMonitoring.ts';
import { calculateLiquidityRisk, calculateRegimeConditionalTailRisk } from '../quant/advancedRisk.ts';
import { runEndToEndNestedResearch } from '../quant/nestedResearchEngine.ts';
import { computeExperimentRunHashes, EXPERIMENT_RUN_METADATA_MAX_BYTES, fingerprintExperimentValue, isValidExperimentTimestamp, serializeExperimentValue, verifyExperimentRunIntegrity } from '../quant/experimentRunLedger.ts';

export const quantResearchRouter = Router();
const researchLimit = createDistributedRateLimit({ namespace: 'quant-research', limit: 30, windowSeconds: 60 });
const treeEnsembleLimit = createDistributedRateLimit({ namespace: 'tree-ensemble', limit: 3, windowSeconds: 600 });
function validModelMonitorCronSecret(req: import('express').Request): boolean {
  const expected = process.env.CRON_SECRET ?? '';
  const supplied = req.header('X-Cron-Secret') ?? '';
  if (expected.length < 32 || !supplied) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}
quantResearchRouter.use((req, res, next) => {
  if (req.path.toLowerCase().replace(/\/+$/, '') === '/jobs/model-drift-monitor') {
    if (!process.env.CRON_SECRET || process.env.CRON_SECRET.length < 32) return res.status(503).json({ error: 'Scheduled monitoring requires a CRON_SECRET of at least 32 characters.' });
    if (!validModelMonitorCronSecret(req)) return res.status(401).json({ error: 'A valid scheduled-job credential is required.' });
    return next();
  }
  return requireAuth(req, res, next);
}, researchLimit);

const timestamp = z.string().datetime({ offset: true }).refine(isValidExperimentTimestamp, {
  message: 'Timestamp must be a valid calendar date and time.',
});
const periodicReturn = z.object({ time: timestamp, return: z.number().finite().gt(-1) });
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

const experimentIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const experimentFingerprint = z.string().regex(/^[0-9a-f]{64}$/);
const experimentDataFingerprint = z.object({
  datasetId: z.string().min(1).max(160),
  source: z.string().min(1).max(160),
  sha256: experimentFingerprint,
  asOf: timestamp,
  recordCount: z.number().int().min(0).max(1_000_000_000).optional(),
});
const experimentArtifact = z.object({
  name: z.string().min(1).max(240),
  mediaType: z.string().min(1).max(120),
  bytes: z.number().int().min(0).max(1_000_000_000),
  sha256: experimentFingerprint,
});

quantResearchRouter.post('/experiments', async (req: AuthRequest, res) => {
  const schema = z.object({
    name: z.string().trim().min(1).max(160),
    description: z.string().max(4000).default(''),
    tags: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid research experiment.', details: parsed.error.flatten() });
  try {
    const saved = await pool.query(
      'INSERT INTO research_experiments (tenant_id,name,description,tags_json,created_by) VALUES ($1,$2,$3,$4::jsonb,$5) RETURNING id,name,description,tags_json,created_at',
      [req.auth!.tenantId, parsed.data.name, parsed.data.description, JSON.stringify(parsed.data.tags), req.auth!.userId],
    );
    return res.status(201).json({ experiment: saved.rows[0] });
  } catch (error) {
    if ((error as { code?: string })?.code === '23505') return res.status(409).json({ error: 'An experiment with this name already exists in this tenant.' });
    return res.status(503).json({ error: 'Research experiment could not be persisted.' });
  }
});

quantResearchRouter.get('/experiments', async (req: AuthRequest, res) => {
  const rawLimit = Number(req.query.limit ?? 50);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) return res.status(400).json({ error: 'limit must be between 1 and 100.' });
  try {
    const result = await pool.query(
      `SELECT e.id,e.name,e.description,e.tags_json,e.created_at,
              COUNT(r.id)::INTEGER AS run_count,
              MAX(r.recorded_at) AS last_run_at
         FROM research_experiments e
         LEFT JOIN research_experiment_runs r
           ON r.tenant_id=e.tenant_id AND r.experiment_id=e.id
        WHERE e.tenant_id=$1
        GROUP BY e.id
        ORDER BY e.created_at DESC,e.id
        LIMIT $2`,
      [req.auth!.tenantId, rawLimit],
    );
    return res.json({ experiments: result.rows });
  } catch {
    return res.status(503).json({ error: 'Research experiment history is unavailable; apply migration 0011.' });
  }
});

quantResearchRouter.get('/experiments/:id/runs', async (req: AuthRequest, res) => {
  if (!experimentIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid experiment ID.' });
  const rawLimit = Number(req.query.limit ?? 50);
  if (!Number.isInteger(rawLimit) || rawLimit < 1 || rawLimit > 100) return res.status(400).json({ error: 'limit must be between 1 and 100.' });
  try {
    const experiment = await pool.query(
      'SELECT id FROM research_experiments WHERE tenant_id=$1 AND id=$2',
      [req.auth!.tenantId, req.params.id],
    );
    if (!experiment.rowCount) return res.status(404).json({ error: 'Research experiment not found.' });
    const result = await pool.query(
      `SELECT id,run_number,run_key,status,started_at,finished_at,recorded_at,
              code_revision,data_manifest_sha256,config_sha256,result_sha256,hash_version,
              data_fingerprints_json,parameters_json,metrics_json,artifacts_json,
              warnings_json,tags_json,summary,created_by
         FROM research_experiment_runs
        WHERE tenant_id=$1 AND experiment_id=$2
        ORDER BY run_number DESC
        LIMIT $3`,
      [req.auth!.tenantId, req.params.id, rawLimit],
    );
    const runs = result.rows.map((row) => ({
      ...row,
      integrityStatus: Number(row.hash_version) === 1 ? 'LEGACY_UNVERIFIED' :
        verifyExperimentRunIntegrity(row) ? 'VERIFIED' : 'CORRUPT',
    }));
    return res.json({ runs });
  } catch {
    return res.status(503).json({ error: 'Research run history is unavailable; apply migration 0011.' });
  }
});

quantResearchRouter.post('/experiments/:id/runs', async (req: AuthRequest, res) => {
  if (!experimentIdPattern.test(req.params.id)) return res.status(400).json({ error: 'Invalid experiment ID.' });
  const schema = z.object({
    runKey: z.string().min(8).max(120).regex(/^[A-Za-z0-9._:-]+$/),
    status: z.enum(['COMPLETED','FAILED','CANCELLED']),
    startedAt: timestamp,
    finishedAt: timestamp,
    codeRevision: z.string().regex(/^[0-9a-f]{7,64}$/),
    dataFingerprints: z.array(experimentDataFingerprint).min(1).max(100),
    parameters: z.record(z.string().min(1).max(120), z.unknown()).default({}),
    metrics: z.record(z.string().min(1).max(120), z.number().finite()).default({}),
    artifacts: z.array(experimentArtifact).max(100).default([]),
    warnings: z.array(z.string().max(1000)).max(100).default([]),
    tags: z.array(z.string().trim().min(1).max(80)).max(50).default([]),
    summary: z.string().max(4000).default(''),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid experiment run.', details: parsed.error.flatten() });
  if (Date.parse(parsed.data.startedAt) > Date.parse(parsed.data.finishedAt)) {
    return res.status(400).json({ error: 'finishedAt must not precede startedAt.' });
  }
  let serializedPayload: string;
  try { serializedPayload = serializeExperimentValue(parsed.data); }
  catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Experiment metadata is not valid bounded JSON.' }); }
  const payloadBytes = Buffer.byteLength(serializedPayload, 'utf8');
  if (payloadBytes > EXPERIMENT_RUN_METADATA_MAX_BYTES) return res.status(413).json({ error: 'Experiment run metadata exceeds the 128 KiB limit.' });

  let hashes: ReturnType<typeof computeExperimentRunHashes>;
  try {
    hashes = computeExperimentRunHashes({
      dataFingerprints: parsed.data.dataFingerprints, parameters: parsed.data.parameters, tags: parsed.data.tags,
      status: parsed.data.status, startedAt: parsed.data.startedAt, finishedAt: parsed.data.finishedAt,
      codeRevision: parsed.data.codeRevision, metrics: parsed.data.metrics, artifacts: parsed.data.artifacts,
      warnings: parsed.data.warnings, summary: parsed.data.summary,
    });
  } catch (error) { return res.status(400).json({ error: error instanceof Error ? error.message : 'Experiment run fingerprinting failed.' }); }
  const { dataManifestSha256, configSha256, resultSha256 } = hashes;
  // Pool.connect has callback and promise overloads; ReturnType resolves to the
  // callback overload (void), so use the concrete client type explicitly.
  let client: PoolClient;
  try {
    client = await pool.connect();
  } catch {
    return res.status(503).json({ error: 'Research run storage is unavailable.' });
  }
  try {
    await client.query('BEGIN');
    const experiment = await client.query(
      'SELECT id FROM research_experiments WHERE tenant_id=$1 AND id=$2 FOR UPDATE',
      [req.auth!.tenantId, req.params.id],
    );
    if (!experiment.rowCount) {
      await client.query('ROLLBACK');
      return res.status(404).json({ error: 'Research experiment not found.' });
    }
    const existing = await client.query(
      `SELECT id,run_number,status,code_revision,data_manifest_sha256,config_sha256,result_sha256,hash_version,
              started_at,finished_at,data_fingerprints_json,parameters_json,metrics_json,artifacts_json,
              warnings_json,tags_json,summary,recorded_at
         FROM research_experiment_runs
        WHERE tenant_id=$1 AND experiment_id=$2 AND run_key=$3`,
      [req.auth!.tenantId, req.params.id, parsed.data.runKey],
    );
    if (existing.rowCount) {
      const prior = existing.rows[0];
      if (Number(prior.hash_version) === 2 && !verifyExperimentRunIntegrity(prior)) {
        await client.query('COMMIT');
        return res.status(409).json({ error: 'Stored run failed its immutable payload integrity check; do not overwrite or replay it.' });
      }
      const samePayload = prior.data_manifest_sha256 === dataManifestSha256 &&
        prior.config_sha256 === configSha256 && prior.result_sha256 === resultSha256 &&
        prior.code_revision === parsed.data.codeRevision && prior.status === parsed.data.status;
      await client.query('COMMIT');
      if (!samePayload) return res.status(409).json({ error: 'runKey was already used for a different immutable run payload.' });
      return res.status(200).json({ run: prior, integrityStatus: Number(prior.hash_version) === 1 ? 'LEGACY_UNVERIFIED' : 'VERIFIED', idempotentReplay: true });
    }
    const sequence = await client.query(
      'SELECT COALESCE(MAX(run_number),0)::INTEGER + 1 AS next_run_number FROM research_experiment_runs WHERE tenant_id=$1 AND experiment_id=$2',
      [req.auth!.tenantId, req.params.id],
    );
    const runNumber = Number(sequence.rows[0].next_run_number);
    const inserted = await client.query(
      `INSERT INTO research_experiment_runs (
        tenant_id,experiment_id,run_key,run_number,status,started_at,finished_at,
        code_revision,data_manifest_sha256,config_sha256,result_sha256,
        data_fingerprints_json,parameters_json,metrics_json,artifacts_json,
        warnings_json,tags_json,summary,created_by,hash_version
      ) VALUES (
        $1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13::jsonb,$14::jsonb,
        $15::jsonb,$16::jsonb,$17::jsonb,$18,$19,2
      ) RETURNING id,run_number,run_key,status,started_at,finished_at,recorded_at,
        code_revision,data_manifest_sha256,config_sha256,result_sha256,hash_version,
        data_fingerprints_json,parameters_json,metrics_json,artifacts_json,
        warnings_json,tags_json,summary,created_by`,
      [
        req.auth!.tenantId, req.params.id, parsed.data.runKey, runNumber, parsed.data.status,
        parsed.data.startedAt, parsed.data.finishedAt, parsed.data.codeRevision,
        dataManifestSha256, configSha256, resultSha256,
        JSON.stringify(parsed.data.dataFingerprints), JSON.stringify(parsed.data.parameters),
        JSON.stringify(parsed.data.metrics), JSON.stringify(parsed.data.artifacts),
        JSON.stringify(parsed.data.warnings), JSON.stringify(parsed.data.tags),
        parsed.data.summary, req.auth!.userId,
      ],
    );
    await client.query('COMMIT');
    return res.status(201).json({ run: inserted.rows[0], integrityStatus: verifyExperimentRunIntegrity(inserted.rows[0]) ? 'VERIFIED' : 'CORRUPT', idempotentReplay: false });
  } catch (error) {
    await client.query('ROLLBACK').catch(() => undefined);
    if ((error as { code?: string })?.code === '23505') return res.status(409).json({ error: 'A conflicting run number or idempotency key was recorded; retry with a new runKey.' });
    return res.status(503).json({ error: 'Research run could not be persisted.' });
  } finally {
    client.release();
  }
});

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

quantResearchRouter.post('/portfolio-risk-diagnostics', (req, res) => {
  const schema = z.object({
    returns: z.array(z.number().finite().gt(-1).max(100)).min(30).max(100000),
    periodsPerYear: z.number().int().min(1).max(366),
    annualRiskFreeRate: z.number().finite().gt(-1).max(10).optional(),
    minimumAcceptableAnnualReturn: z.number().finite().gt(-1).max(10).optional(),
    confidence: z.number().min(0.8).lt(0.999).optional(),
    benchmarkReturns: z.array(z.number().finite().gt(-1).max(100)).min(30).max(100000).optional(),
    bootstrapIterations: z.number().int().min(100).max(5000).optional(),
    seed: z.number().int().min(0).max(2147483647).optional(),
  }).refine(value => !value.benchmarkReturns || value.benchmarkReturns.length === value.returns.length, {
    message: 'Benchmark returns must align one-for-one with portfolio returns.',
    path: ['benchmarkReturns'],
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid portfolio risk diagnostics request.', details: parsed.error.flatten() });
  try {
    return res.json({ result: calculatePortfolioRiskDiagnostics(parsed.data) });
  } catch (error) {
    return res.status(400).json({ error: error instanceof Error ? error.message : 'Portfolio risk diagnostics failed.' });
  }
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
 const schema=z.object({assets:z.array(z.object({symbol:z.string().min(1).max(20),assetClass:z.string().min(1).max(40),weightCap:z.number().gt(0).lte(1).optional(),returns:z.array(z.number().finite().gt(-1)).min(60).max(5000)})).min(2).max(40),periodsPerYear:z.number().int().min(1).max(366),maxWeight:z.number().gt(0).lte(1),iterations:z.number().int().min(100).max(10000).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid optimization request.',details:p.error.flatten()});
 try{return res.json({result:optimizeLongOnlyPortfolio(p.data.assets,p.data)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Optimization failed.'});}
});
quantResearchRouter.post('/advanced-risk', (req,res)=>{
 const schema=z.object({returns:z.array(z.number().finite().gt(-1)).min(60).max(10000),periodsPerYear:z.number().int().min(1).max(366),confidence:z.number().gt(.5).lt(1).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid advanced-risk request.',details:p.error.flatten()});
 try{return res.json({result:calculateAdvancedRisk(p.data.returns,p.data.periodsPerYear,p.data.confidence)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Risk analysis failed.'});}
});
quantResearchRouter.post('/model-registry/validate-manifest', requireRole(['admin','analyst']), (req,res)=>{
 const schema=z.object({modelId:z.string().min(1).max(120),version:z.string().min(1).max(80),featureSchema:z.string().min(1).max(120),targetDefinition:z.string().min(1).max(120),trainingStart:timestamp,trainingEnd:timestamp,createdAt:timestamp,dataFingerprint:z.string().min(16).max(256),codeRevision:z.string().min(7).max(80),metrics:z.object({auc:z.number().min(0).max(1).optional(),brier:z.number().min(0).max(1).optional(),calibrationError:z.number().min(0).max(1).optional()}),validationFolds:z.number().int().min(0).max(100),monitoringThresholds:z.object({
    maxAucDrop:z.number().gt(0).lte(1).optional(),
    maxBrierIncrease:z.number().gt(0).lte(1).optional(),
    maxCalibrationError:z.number().gt(0).lte(1).optional(),
    maxFeatureDriftPsi:z.number().gt(0).lte(10).optional()
  }).partial().refine(v=>Object.values(v).some(x=>x!==undefined),{message:'At least one monitoring threshold is required.'}).optional(),});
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
 const schema=z.object({modelId:z.string().min(1).max(120),version:z.string().min(1).max(80),featureSchema:z.string().min(1).max(120),targetDefinition:z.string().min(1).max(120),trainingStart:timestamp,trainingEnd:timestamp,createdAt:timestamp,dataFingerprint:z.string().min(16).max(256),codeRevision:z.string().min(7).max(80),metrics:z.object({auc:z.number().min(0).max(1).optional(),brier:z.number().min(0).max(1).optional(),calibrationError:z.number().min(0).max(1).optional()}),validationFolds:z.number().int().min(0).max(100),monitoringThresholds:z.object({
    maxAucDrop:z.number().gt(0).lte(1).optional(),
    maxBrierIncrease:z.number().gt(0).lte(1).optional(),
    maxCalibrationError:z.number().gt(0).lte(1).optional(),
    maxFeatureDriftPsi:z.number().gt(0).lte(10).optional()
  }).partial().refine(v=>Object.values(v).some(x=>x!==undefined),{message:'At least one monitoring threshold is required.'}).optional(),});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid model manifest.',details:p.error.flatten()});
 const result=validateModelManifest(p.data);if(!result.eligible)return res.status(422).json({error:'Model is not eligible for registry review.',result});
 try{const saved=await pool.query('INSERT INTO model_registry_versions (tenant_id,registered_by,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds,manifest_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12::jsonb,$13,$14::jsonb) RETURNING id,created_at',[req.auth!.tenantId,req.auth!.userId,p.data.modelId,p.data.version,p.data.featureSchema,p.data.targetDefinition,p.data.trainingStart,p.data.trainingEnd,p.data.createdAt,p.data.dataFingerprint,p.data.codeRevision,JSON.stringify(p.data.metrics),p.data.validationFolds,JSON.stringify(p.data)]);return res.status(201).json({result:{...result,record:saved.rows[0],status:'REGISTERED_FOR_REVIEW',promotion:'NOT_AUTOMATIC'}});}catch(e){return res.status(503).json({error:'Model registry storage unavailable; no registration was recorded.'});}
});
quantResearchRouter.get('/model-registry', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
 try{const rows=await pool.query('SELECT id,registered_by,model_id,model_version,feature_schema,target_definition,training_start,training_end,created_at,data_fingerprint,code_revision,metrics,validation_folds FROM model_registry_versions WHERE tenant_id=$1 ORDER BY created_at DESC LIMIT 100',[req.auth!.tenantId]);return res.json({items:rows.rows});}catch(e){return res.status(503).json({error:'Model registry storage unavailable.'});}
});

quantResearchRouter.post('/model-registry/monitor', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
 const schema=z.object({modelId:z.string().min(1).max(120),version:z.string().min(1).max(80),evaluationWindowStart:timestamp,evaluationWindowEnd:timestamp,sampleCount:z.number().int().min(1).max(1000000),auc:z.number().min(0).max(1).nullable().optional(),brier:z.number().min(0).max(1).nullable().optional(),calibrationError:z.number().min(0).max(1).nullable().optional(),featureDriftScore:z.number().min(0).nullable().optional(),labelDefinition:z.string().min(1).max(120),sourceFingerprint:z.string().min(16).max(256)});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid model monitoring observation.',details:p.error.flatten()});
 if(Date.parse(p.data.evaluationWindowStart)>=Date.parse(p.data.evaluationWindowEnd))return res.status(400).json({error:'Monitoring window start must precede end.'});
 try{const exists=await pool.query('SELECT 1 FROM model_registry_versions WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 LIMIT 1',[req.auth!.tenantId,p.data.modelId,p.data.version]);if(!exists.rowCount)return res.status(404).json({error:'Registered model version not found.'});
 const saved=await pool.query('INSERT INTO model_monitoring_observations (tenant_id,model_id,model_version,evaluation_window_start,evaluation_window_end,sample_count,auc,brier,calibration_error,feature_drift_score,label_definition,source_fingerprint) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING id,recorded_at',[req.auth!.tenantId,p.data.modelId,p.data.version,p.data.evaluationWindowStart,p.data.evaluationWindowEnd,p.data.sampleCount,p.data.auc??null,p.data.brier??null,p.data.calibrationError??null,p.data.featureDriftScore??null,p.data.labelDefinition,p.data.sourceFingerprint]);return res.status(201).json({result:saved.rows[0],status:'MONITORING_SNAPSHOT_RECORDED'});}catch(e){return res.status(503).json({error:'Model monitoring storage unavailable; no snapshot was recorded.'});}
});
quantResearchRouter.get('/model-registry/:modelId/:version/monitoring', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
 try{const rows=await pool.query('SELECT evaluation_window_start,evaluation_window_end,recorded_at,sample_count,auc,brier,calibration_error,feature_drift_score,label_definition,source_fingerprint FROM model_monitoring_observations WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 ORDER BY evaluation_window_end DESC LIMIT 200',[req.auth!.tenantId,req.params.modelId,req.params.version]);return res.json({items:rows.rows});}catch(e){return res.status(503).json({error:'Model monitoring storage unavailable.'});}
});


// Advanced v2 endpoints: deeper diagnostics for each of the six research capabilities.
quantResearchRouter.post('/factor-structure', (req,res)=>{
 const schema=z.object({factors:z.array(z.string().min(1).max(60)).min(2).max(12),observations:z.array(z.object({time:timestamp,target:z.number().finite().gt(-1),factors:z.record(z.string(),z.number().finite())})).min(80).max(5000),trainFraction:z.number().gt(.5).lt(.9).optional(),ridge:z.number().min(0).max(1).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid factor structure request.',details:p.error.flatten()});
 try{return res.json({result:analyzeFactorStructure(p.data.observations,p.data.factors,p.data)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Factor structure failed.'});}
});
quantResearchRouter.post('/robustness-block-bootstrap', (req,res)=>{
 const schema=z.object({observations:z.array(periodicReturn).min(80).max(10000),costBps:z.number().min(0).max(500),slippageBps:z.number().min(0).max(500),blockLength:z.number().int().min(1).max(500),replicates:z.number().int().min(200).max(10000),seed:z.number().int().min(0).max(2147483647),annualization:z.number().int().min(1).max(366)});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid block bootstrap request.',details:p.error.flatten()});
 try{return res.json({result:runBlockRobustness(p.data.observations.map(x=>({time:x.time,value:x.return})),p.data)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Block bootstrap failed.'});}
});
quantResearchRouter.post('/portfolio-risk-parity', (req,res)=>{
 const schema=z.object({assets:z.array(z.object({symbol:z.string().min(1).max(20),assetClass:z.string().min(1).max(40),weightCap:z.number().gt(0).lte(1).optional(),returns:z.array(z.number().finite().gt(-1)).min(80).max(5000)})).min(2).max(30),periodsPerYear:z.number().int().min(1).max(366),maxWeight:z.number().gt(0).lte(1),shrinkage:z.number().min(0).max(1),iterations:z.number().int().min(100).max(10000).optional()});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid risk-parity request.',details:p.error.flatten()});
 try{return res.json({result:optimizeRiskParity(p.data.assets,p.data)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Risk parity failed.'});}
});
quantResearchRouter.post('/portfolio-stress', (req,res)=>{
 const schema=z.object({assets:z.array(z.object({symbol:z.string().min(1).max(20),weight:z.number().min(0).max(1),returns:z.array(z.number().finite().gt(-1)).min(60).max(5000)})).min(1).max(40),scenarios:z.array(z.object({name:z.string().min(1).max(80),shocks:z.record(z.string(),z.number().finite().gt(-1).lt(10))})).max(50),periodsPerYear:z.number().int().min(1).max(366)});
 const p=schema.safeParse(req.body);if(!p.success)return res.status(400).json({error:'Invalid portfolio stress request.',details:p.error.flatten()});
 try{return res.json({result:calculatePortfolioStress(p.data.assets,p.data.scenarios,p.data.periodsPerYear)});}catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Portfolio stress failed.'});}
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


// Quality & accuracy gates v1: data provenance, nested selection validation,
// independent numerical checks, tail diagnostics and conservative model review.
quantResearchRouter.post('/quality/data-audit', requireRole(['admin','analyst']), async (req,res)=>{
  const bar=z.object({
    securityId:z.string().min(1).max(80),ticker:z.string().min(1).max(20),time:timestamp,
    availableAt:timestamp,ingestedAt:timestamp,open:z.number().positive().finite(),
    high:z.number().positive().finite(),low:z.number().positive().finite(),close:z.number().positive().finite(),
    adjustedClose:z.number().positive().finite(),volume:z.number().finite().nonnegative(),adjustmentAsOf:timestamp,
    adjustmentBasis:z.enum(['SPLIT_AND_DISTRIBUTION_ADJUSTED','SPLIT_ADJUSTED','UNADJUSTED','UNKNOWN']),
    currency:z.string().regex(/^[A-Z]{3}$/),source:z.string().min(1).max(120),sourceDatasetId:z.string().min(1).max(160),sourceRecordId:z.string().min(1).max(200)
  });
  const schema=z.object({decisionAsOf:timestamp,sourceName:z.string().min(1).max(120),expectedSessionsBySecurity:z.record(z.string(),z.number().int().min(1).max(100000)).optional(),observations:z.array(bar).min(1).max(100000)});
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid point-in-time data-audit request.',details:p.error.flatten()});
  try{
    const result=auditMarketData(p.data.observations,p.data.decisionAsOf,p.data.expectedSessionsBySecurity);
    const saved=await pool.query(
      'INSERT INTO quantitative_data_quality_runs (tenant_id,decision_as_of,source_name,observation_count,error_count,warning_count,valid_observation_pct,report_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) RETURNING id,created_at',
      [(req as AuthRequest).auth!.tenantId,p.data.decisionAsOf,p.data.sourceName,p.data.observations.length,result.errors.length,result.warnings.length,result.coverage.validObservationPct,JSON.stringify(result)]
    );
    return res.status(201).json({result,auditRecord:saved.rows[0]});
  }catch(e){
    return res.status(503).json({error:e instanceof Error?e.message:'Data audit persistence unavailable; no audit record was recorded.'});
  }
});

quantResearchRouter.post('/quality/nested-walk-forward', requireRole(['admin','analyst']), (req,res)=>{
  const candidate=z.object({id:z.string().min(1).max(80),returns:z.array(periodicReturn).min(160).max(10000)});
  const schema=z.object({
    candidates:z.array(candidate).min(2).max(30),
    trainWindow:z.number().int().min(80).max(8000),testWindow:z.number().int().min(10).max(2000),
    step:z.number().int().min(10).max(2000),purge:z.number().int().min(0).max(1000),
    periodsPerYear:z.number().int().min(1).max(366),costBps:z.number().min(0).max(500),
    slippageBps:z.number().min(0).max(500)
  });
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid nested walk-forward request.',details:p.error.flatten()});
  try{return res.json({result:runNestedWalkForward(p.data.candidates.map(x=>({id:x.id,returns:x.returns.map(r=>({time:r.time,value:r.return}))})),p.data)});}
  catch(e){return res.status(422).json({error:e instanceof Error?e.message:'Nested walk-forward evaluation failed.'});}
});


quantResearchRouter.post('/quality/nested-research', requireRole(['admin','analyst']), (req,res)=>{
  const bar=z.object({
    sessionTime:timestamp,open:z.number().positive().finite(),high:z.number().positive().finite(),
    low:z.number().positive().finite(),close:z.number().positive().finite(),volume:z.number().min(0).finite(),
    currency:z.string().regex(/^[A-Z]{3}$/),adjustmentBasis:z.literal('TOTAL_RETURN_ADJUSTED_OHLC'),
    adjustmentAsOf:timestamp,openAvailableAt:timestamp,openIngestedAt:timestamp,
    closeAvailableAt:timestamp,closeIngestedAt:timestamp,
    source:z.string().min(1).max(120),sourceDatasetId:z.string().min(1).max(240),
    sourceRecordId:z.string().min(1).max(240)
  });
  const membership=z.object({
    effectiveFrom:timestamp,effectiveTo:timestamp.nullable(),knownAt:timestamp,
    isMember:z.boolean(),source:z.string().min(1).max(120),sourceRecordId:z.string().min(1).max(240)
  });
  const candidate=z.object({
    id:z.string().min(1).max(80),momentumLookback:z.number().int().min(5).max(252),
    volatilityLookback:z.number().int().min(5).max(126),topK:z.number().int().min(1).max(20),
    minimumMomentum:z.number().min(-.95).max(5),maximumWeight:z.number().gt(0).max(1),
    maximumGrossExposure:z.number().gt(0).max(1),rebalanceEvery:z.number().int().min(1).max(63),
    minimumAverageDollarVolume:z.number().min(0).max(1e13)
  });
  const schema=z.object({
    sessions:z.array(z.object({openTime:timestamp,closeTime:timestamp})).min(300).max(1000),
    assets:z.array(z.object({
      permanentId:z.string().min(1).max(120),symbol:z.string().min(1).max(30),
      sector:z.string().min(1).max(100),currency:z.string().regex(/^[A-Z]{3}$/),
      bars:z.array(bar).min(1).max(1000),memberships:z.array(membership).min(1).max(500)
    })).min(2).max(15),
    benchmark:z.object({
      symbol:z.string().min(1).max(30),currency:z.string().regex(/^[A-Z]{3}$/),
      bars:z.array(bar).min(300).max(1000)
    }),
    candidates:z.array(candidate).min(2).max(30),
    outer:z.object({trainWindow:z.number().int().min(120).max(800),
      testWindow:z.number().int().min(20).max(500),step:z.number().int().min(20).max(500),
      purge:z.number().int().min(0).max(252)}),
    inner:z.object({minimumTrainingObservations:z.number().int().min(60).max(800),
      validationWindow:z.number().int().min(15).max(250),step:z.number().int().min(15).max(250)}),
    periodsPerYear:z.number().int().min(1).max(366),
    annualRiskFreeRate:z.number().gt(-1).max(1),
    transactionCostBpsPerSide:z.number().min(0).max(500),
    slippageBpsPerSide:z.number().min(0).max(500),initialCapital:z.number().positive().max(1e12),
    maximumParticipationPct:z.number().gt(0).max(50),impactCoefficient:z.number().gt(0).max(3),
    drawdownPenalty:z.number().min(0).max(10).optional()
  });
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid end-to-end nested research request.',details:p.error.flatten()});
  try{
    const result=runEndToEndNestedResearch(p.data);
    return res.json({result});
  }catch(e){
    return res.status(422).json({error:e instanceof Error?e.message:'End-to-end nested research failed.'});
  }
});

quantResearchRouter.post('/quality/matrix-check', requireRole(['admin','analyst']), (req,res)=>{
  const schema=z.object({matrix:z.array(z.array(z.number().finite()).min(1).max(50)).min(1).max(50),tolerance:z.number().positive().max(.001).optional()});
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid matrix-check request.',details:p.error.flatten()});
  try{return res.json({result:verifySymmetricMatrix(p.data.matrix,p.data.tolerance)});}
  catch(e){return res.status(422).json({error:e instanceof Error?e.message:'Matrix verification failed.'});}
});

quantResearchRouter.post('/quality/extreme-tail-risk', requireRole(['admin','analyst']), (req,res)=>{
  const schema=z.object({returns:z.array(z.number().finite().gt(-1)).min(250).max(100000),confidence:z.number().min(.95).lt(.999).optional(),minimumExceedances:z.number().int().min(20).max(500).optional()});
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid extreme-tail request.',details:p.error.flatten()});
  try{return res.json({result:calculateExtremeTailRisk(p.data.returns,p.data.confidence,p.data.minimumExceedances)});}
  catch(e){return res.status(422).json({error:e instanceof Error?e.message:'Extreme-tail calculation failed.'});}
});

quantResearchRouter.post('/model-registry/challenger-review', requireRole(['admin','analyst']), (req,res)=>{
  const schema=z.object({
    championReturns:z.array(periodicReturn).min(100).max(10000),
    challengerReturns:z.array(periodicReturn).min(100).max(10000),
    periodsPerYear:z.number().int().min(1).max(366),
    championMaxDrawdownPct:z.number().min(0).max(100),challengerMaxDrawdownPct:z.number().min(0).max(100),
    featureDriftPsi:z.number().min(0).max(100),dataCompleteness:z.number().min(0).max(1),
    foldWindows:z.array(z.object({start:timestamp,end:timestamp})).max(100)
  });
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid challenger-review request.',details:p.error.flatten()});
  try{return res.json({result:evaluateModelChallenger({...p.data,championReturns:p.data.championReturns.map(r=>({time:r.time,value:r.return})),challengerReturns:p.data.challengerReturns.map(r=>({time:r.time,value:r.return}))})});}
  catch(e){return res.status(422).json({error:e instanceof Error?e.message:'Challenger review failed.'});}
});


// Independent governance decisions and durable drift-alert lifecycle.
quantResearchRouter.post('/model-registry/governance-review', requireRole(['admin']), async (req:AuthRequest,res)=>{
  const schema=z.object({
    modelId:z.string().min(1).max(120),version:z.string().min(1).max(80),
    status:z.enum(['APPROVED_FOR_CANARY','REJECTED']),rationale:z.string().min(10).max(4000),
    championReturns:z.array(periodicReturn).min(100).max(10000),
    challengerReturns:z.array(periodicReturn).min(100).max(10000),
    periodsPerYear:z.number().int().min(1).max(366),
    championMaxDrawdownPct:z.number().min(0).max(100),challengerMaxDrawdownPct:z.number().min(0).max(100),
    featureDriftPsi:z.number().min(0).max(100),dataCompleteness:z.number().min(0).max(1),
    foldWindows:z.array(z.object({start:timestamp,end:timestamp})).max(100)
  });
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid governance review.',details:p.error.flatten()});
  try{
    const found=await pool.query('SELECT registered_by FROM model_registry_versions WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 LIMIT 1',[req.auth!.tenantId,p.data.modelId,p.data.version]);
    if(!found.rowCount)return res.status(404).json({error:'Registered model version not found.'});
    const submitter=found.rows[0].registered_by as string|null;
    if(!submitter)return res.status(409).json({error:'Legacy model registration has no submitter provenance; re-register a version before independent review.'});
    if(submitter===req.auth!.userId)return res.status(403).json({error:'The model submitter cannot independently review their own model.'});
    const evaluation=evaluateModelChallenger({...p.data,championReturns:p.data.championReturns.map(r=>({time:r.time,value:r.return})),challengerReturns:p.data.challengerReturns.map(r=>({time:r.time,value:r.return}))});
    if(p.data.status==='APPROVED_FOR_CANARY'&&!evaluation.eligibleForIndependentReview)
      return res.status(422).json({error:'Challenger did not pass the review gates; approval for canary is blocked.',evaluation});
    const saved=await pool.query(
      'INSERT INTO model_governance_reviews (tenant_id,model_id,model_version,review_status,created_by,reviewed_by,rationale,evidence_json,reviewed_at) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb,NOW()) RETURNING id,review_status,created_at,reviewed_at',
      [req.auth!.tenantId,p.data.modelId,p.data.version,p.data.status,submitter,req.auth!.userId,p.data.rationale,JSON.stringify({evaluation,periodsPerYear:p.data.periodsPerYear,foldWindows:p.data.foldWindows,pairedReturnFingerprint:createHash('sha256').update(JSON.stringify({championReturns:p.data.championReturns,challengerReturns:p.data.challengerReturns,foldWindows:p.data.foldWindows})).digest('hex')})]
    );
    return res.status(201).json({review:saved.rows[0],evaluation,promotion:'CANARY_REVIEW_ONLY_NO_AUTOMATIC_DEPLOYMENT'});
  }catch(e){return res.status(503).json({error:'Governance review could not be persisted.'});}
});

quantResearchRouter.post('/model-registry/drift-alerts', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
  const schema=z.object({
    modelId:z.string().min(1).max(120),version:z.string().min(1).max(80),
    metricName:z.string().min(1).max(120),observedValue:z.number().finite(),
    thresholdValue:z.number().finite(),severity:z.enum(['INFO','WARNING','CRITICAL']),
    evidence:z.record(z.string(),z.unknown())
  });
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid drift alert.',details:p.error.flatten()});
  try{
    const exists=await pool.query('SELECT 1 FROM model_registry_versions WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 LIMIT 1',[req.auth!.tenantId,p.data.modelId,p.data.version]);
    if(!exists.rowCount)return res.status(404).json({error:'Registered model version not found.'});
    const saved=await pool.query(
      "INSERT INTO model_drift_alerts (tenant_id,model_id,model_version,metric_name,observed_value,threshold_value,severity,evidence_json) VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb) ON CONFLICT (tenant_id,model_id,model_version,metric_name) WHERE alert_status IN ('OPEN','ACKNOWLEDGED') DO NOTHING RETURNING id,alert_status,opened_at",
      [req.auth!.tenantId,p.data.modelId,p.data.version,p.data.metricName,p.data.observedValue,p.data.thresholdValue,p.data.severity,JSON.stringify(p.data.evidence)]
    );
    if(saved.rowCount)return res.status(201).json({alert:saved.rows[0],deduplicated:false});
    const existing=await pool.query("SELECT id,alert_status,opened_at FROM model_drift_alerts WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 AND metric_name=$4 AND alert_status IN ('OPEN','ACKNOWLEDGED') LIMIT 1",[req.auth!.tenantId,p.data.modelId,p.data.version,p.data.metricName]);
    return res.status(200).json({alert:existing.rows[0]??null,deduplicated:true});
  }catch(e){return res.status(503).json({error:'Drift alert storage unavailable.'});}
});

quantResearchRouter.get('/model-registry/drift-alerts', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
  try{
    const rows=await pool.query('SELECT id,model_id,model_version,metric_name,observed_value,threshold_value,severity,alert_status,opened_at,acknowledged_by,resolved_by,resolved_at FROM model_drift_alerts WHERE tenant_id=$1 ORDER BY opened_at DESC LIMIT 500',[req.auth!.tenantId]);
    return res.json({alerts:rows.rows});
  }catch(e){return res.status(503).json({error:'Drift alert storage unavailable.'});}
});

quantResearchRouter.post('/model-registry/drift-alerts/:id/acknowledge', requireRole(['admin']), async (req:AuthRequest,res)=>{
  if(!/^[0-9a-f-]{36}$/i.test(req.params.id))return res.status(400).json({error:'Invalid alert ID.'});
  try{
    const saved=await pool.query("UPDATE model_drift_alerts SET alert_status='ACKNOWLEDGED',acknowledged_by=$3 WHERE tenant_id=$1 AND id=$2 AND alert_status='OPEN' RETURNING id,alert_status,acknowledged_by",[req.auth!.tenantId,req.params.id,req.auth!.userId]);
    if(!saved.rowCount)return res.status(404).json({error:'Open drift alert not found.'});
    return res.json({alert:saved.rows[0]});
  }catch(e){return res.status(503).json({error:'Drift alert acknowledgement failed.'});}
});

quantResearchRouter.post('/model-registry/drift-alerts/:id/resolve', requireRole(['admin']), async (req:AuthRequest,res)=>{
  if(!/^[0-9a-f-]{36}$/i.test(req.params.id))return res.status(400).json({error:'Invalid alert ID.'});
  try{
    const saved=await pool.query("UPDATE model_drift_alerts SET alert_status='RESOLVED',resolved_by=$3,resolved_at=NOW() WHERE tenant_id=$1 AND id=$2 AND alert_status IN ('OPEN','ACKNOWLEDGED') RETURNING id,alert_status,resolved_by,resolved_at",[req.auth!.tenantId,req.params.id,req.auth!.userId]);
    if(!saved.rowCount)return res.status(404).json({error:'Active drift alert not found.'});
    return res.json({alert:saved.rows[0]});
  }catch(e){return res.status(503).json({error:'Drift alert resolution failed.'});}
});

quantResearchRouter.get('/quality/data-audit', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
  const raw=Number(req.query.limit??50);
  if(!Number.isInteger(raw)||raw<1||raw>200)return res.status(400).json({error:'limit must be between 1 and 200.'});
  try{
    const rows=await pool.query('SELECT id,decision_as_of,source_name,observation_count,error_count,warning_count,valid_observation_pct,report_json,created_at FROM quantitative_data_quality_runs WHERE tenant_id=$1 ORDER BY decision_as_of DESC LIMIT $2',[req.auth!.tenantId,raw]);
    return res.json({audits:rows.rows});
  }catch(e){return res.status(503).json({error:'Data quality audit history unavailable; apply migration 0006.'});}
});

quantResearchRouter.get('/model-registry/:modelId/:version/reviews', requireRole(['admin','analyst']), async (req:AuthRequest,res)=>{
  try{
    const rows=await pool.query('SELECT id,review_status,created_by,reviewed_by,rationale,evidence_json,created_at,reviewed_at FROM model_governance_reviews WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 ORDER BY created_at DESC LIMIT 100',[req.auth!.tenantId,req.params.modelId,req.params.version]);
    return res.json({reviews:rows.rows});
  }catch(e){return res.status(503).json({error:'Model governance review history unavailable; apply migration 0006.'});}
});


// Scheduled monitoring evaluates every not-yet-evaluated immutable snapshot.
quantResearchRouter.post('/jobs/model-drift-monitor', async (_req, res) => {
  if (!process.env.CRON_SECRET) return res.status(503).json({ error: 'Scheduled monitoring is not configured.' });
  let snapshotsEvaluated = 0;
  let alertsCreated = 0;
  let alreadyEvaluated = 0;
  try {
    const rows = await pool.query(`
      SELECT r.tenant_id, r.model_id, r.model_version, r.metrics,
             r.manifest_json->'monitoringThresholds' AS monitoring_thresholds,
             o.id AS observation_id, o.evaluation_window_start, o.evaluation_window_end,
             o.sample_count, o.auc, o.brier, o.calibration_error, o.feature_drift_score,
             o.label_definition, o.source_fingerprint
      FROM model_registry_versions r
      JOIN model_monitoring_observations o
        ON o.tenant_id=r.tenant_id AND o.model_id=r.model_id AND o.model_version=r.model_version
      WHERE r.manifest_json ? 'monitoringThresholds'
        AND NOT EXISTS (
          SELECT 1 FROM model_monitoring_evaluations e
          WHERE e.tenant_id=o.tenant_id AND e.model_id=o.model_id
            AND e.model_version=o.model_version AND e.observation_id=o.id
        )
      ORDER BY o.recorded_at ASC, o.id ASC
      LIMIT 5000
    `);
    for (const row of rows.rows) {
      const thresholds = row.monitoring_thresholds as ModelMonitoringThresholds | undefined;
      if (!thresholds || typeof thresholds !== 'object') continue;
      const baseline = row.metrics as { auc?: number | null; brier?: number | null };
      const breaches = evaluateMonitoringSnapshot(baseline, {
        auc: row.auc, brier: row.brier,
        calibrationError: row.calibration_error,
        featureDriftScore: row.feature_drift_score,
      }, thresholds);
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        const lockKey = [row.tenant_id,row.model_id,row.model_version,row.observation_id].join('|');
        await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [lockKey]);
        const prior = await client.query(
          'SELECT 1 FROM model_monitoring_evaluations WHERE tenant_id=$1 AND model_id=$2 AND model_version=$3 AND observation_id=$4',
          [row.tenant_id,row.model_id,row.model_version,row.observation_id]
        );
        if (prior.rowCount) {
          await client.query('COMMIT');
          alreadyEvaluated++;
          continue;
        }
        let observationAlerts = 0;
        for (const breach of breaches) {
          const evidence = {
            observationId: row.observation_id,
            evaluationWindowStart: row.evaluation_window_start,
            evaluationWindowEnd: row.evaluation_window_end,
            sampleCount: row.sample_count,
            labelDefinition: row.label_definition,
            sourceFingerprint: row.source_fingerprint,
            baselineValue: breach.metric === 'auc' ? baseline.auc : breach.metric === 'brier' ? baseline.brier : null,
            observedValue: breach.observed,
            threshold: breach.threshold,
            direction: breach.direction,
            evaluatorVersion: 'registered-thresholds-v1',
            evaluatedAt: new Date().toISOString(),
          };
          const saved = await client.query(
            `INSERT INTO model_drift_alerts
              (tenant_id,model_id,model_version,metric_name,observed_value,threshold_value,severity,evidence_json)
             VALUES ($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
             ON CONFLICT (tenant_id,model_id,model_version,metric_name)
               WHERE alert_status IN ('OPEN','ACKNOWLEDGED')
             DO NOTHING
             RETURNING id`,
            [row.tenant_id,row.model_id,row.model_version,breach.metric,breach.observed,breach.threshold,breach.severity,JSON.stringify(evidence)]
          );
          if (saved.rowCount) observationAlerts++;
        }
        await client.query(
          'INSERT INTO model_monitoring_evaluations (tenant_id,model_id,model_version,observation_id,alerts_created,evidence_json) VALUES ($1,$2,$3,$4,$5,$6::jsonb)',
          [row.tenant_id,row.model_id,row.model_version,row.observation_id,observationAlerts,JSON.stringify({breachCount:breaches.length,breaches,sourceFingerprint:row.source_fingerprint,evaluatorVersion:'registered-thresholds-v1'})]
        );
        await client.query('COMMIT');
        snapshotsEvaluated++;
        alertsCreated += observationAlerts;
      } catch (error) {
        await client.query('ROLLBACK').catch(() => undefined);
        throw error;
      } finally {
        client.release();
      }
    }
    return res.json({ status: 'COMPLETED', snapshotsEvaluated, alertsCreated, alreadyEvaluated, pendingAtLeast: rows.rows.length === 5000 });
  } catch {
    return res.status(503).json({ error: 'Scheduled model monitoring failed; completed snapshot transactions remain durable and can be safely retried.' });
  }
});


// Regime-conditioned empirical tails and explicit liquidity/capacity diagnostics.
quantResearchRouter.post('/advanced-risk/regime-conditional', (req,res)=>{
  const schema=z.object({
    observations:z.array(z.object({time:timestamp,value:z.number().finite().gt(-1),regime:z.string().min(1).max(80)})).min(60).max(100000),
    confidenceLevels:z.array(z.number().gt(.5).lt(1)).min(1).max(3).default([.95,.99]),
    minimumRegimeObservations:z.number().int().min(20).max(1000).default(30)
  });
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid regime-conditioned risk request.',details:p.error.flatten()});
  try{return res.json({result:calculateRegimeConditionalTailRisk(p.data.observations,p.data.confidenceLevels,p.data.minimumRegimeObservations)});}
  catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Regime-conditioned risk failed.'});}
});
quantResearchRouter.post('/advanced-risk/liquidity', (req,res)=>{
  const schema=z.object({
    positions:z.array(z.object({
      symbol:z.string().min(1).max(30),currency:z.string().regex(/^[A-Z]{3}$/),marketValue:z.number().positive().finite(),
      averageDailyDollarVolume:z.number().positive().finite(),dailyVolatilityPct:z.number().min(0).max(100),
      quotedSpreadBps:z.number().min(0).max(10000),maxParticipationPct:z.number().gt(0).max(50),
      stressedGapPct:z.number().min(0).max(100)
    })).min(1).max(100),
    impactCoefficient:z.number().gt(0).max(3).optional()
  });
  const p=schema.safeParse(req.body);
  if(!p.success)return res.status(400).json({error:'Invalid liquidity-risk request.',details:p.error.flatten()});
  try{return res.json({result:calculateLiquidityRisk(p.data.positions,p.data.impactCoefficient)});}
  catch(e){return res.status(400).json({error:e instanceof Error?e.message:'Liquidity risk failed.'});}
});
