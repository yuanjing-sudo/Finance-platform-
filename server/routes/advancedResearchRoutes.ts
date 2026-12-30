import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { and, desc, eq } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '../../src/db/index.ts';
import { auditLogs, researchExperiments, researchModels } from '../../src/db/schema.ts';
import { requireAuth, requireRole, type AuthRequest } from '../../src/middleware/auth.ts';
import { createDistributedRateLimit } from '../../src/db/rateLimiter.ts';
import {
  buildMarketIntelligenceGraph,
  evaluateModelGovernance,
  runAlphaDiscoveryLab,
  runSystemicRiskObservatory,
  type GraphEntityInput,
  type GraphRelationInput,
  type GovernedModelInput,
} from '../engines/advancedResearchEngine.ts';
import { validateResearchDataset, type ResearchDataset } from '../engines/researchPlatformEngine.ts';
import { synthesizeAdvancedResearch } from '../engines/advancedResearchLlm.ts';

export const advancedResearchRouter = Router();
const researchLimit = createDistributedRateLimit({ namespace: 'advanced-research', limit: 10, windowSeconds: 60, message: 'Advanced research rate limit reached.' });
const aiLimit = createDistributedRateLimit({ namespace: 'advanced-research-llm', limit: 4, windowSeconds: 60, message: 'LLM research synthesis rate limit reached.' });

const pointSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  close: z.number().positive().finite(),
  volume: z.number().nonnegative().finite().optional(),
  availableAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
}).strict();
const datasetSchema = z.object({
  datasetId: z.string().min(3).max(120),
  source: z.string().min(1).max(200),
  asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  universeAsOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  includeDelisted: z.boolean(),
  benchmark: z.string().max(24).optional(),
  assets: z.array(z.object({
    symbol: z.string().min(1).max(24),
    assetClass: z.enum(['equity', 'etf', 'fx', 'rates', 'commodity', 'crypto', 'option']),
    currency: z.string().length(3),
    corporateActionAdjusted: z.boolean(),
    points: z.array(pointSchema).min(40).max(10000),
  }).strict()).min(2).max(250),
}).strict();

const entitySchema = z.object({
  symbol: z.string().min(1).max(24),
  kind: z.enum(['company', 'macro_factor', 'catalyst', 'institution', 'fund']).optional(),
  name: z.string().max(200).optional(),
  sector: z.string().max(100).optional(),
  industry: z.string().max(100).optional(),
  themes: z.array(z.string().max(80)).max(20).optional(),
}).strict();
const relationSchema = z.object({
  from: z.string().min(1).max(24),
  to: z.string().min(1).max(24),
  type: z.enum(['supplier', 'customer', 'competitor', 'ownership', 'partnership', 'exposure', 'catalyst', 'macro_factor']),
  source: z.string().min(1).max(500),
  observedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
}).strict();

advancedResearchRouter.post('/research-platform/advanced', requireAuth, requireRole(['admin', 'analyst']), researchLimit, (req, res) => {
  const parsed = z.object({
    dataset: datasetSchema,
    entities: z.array(entitySchema).max(250).default([]),
    relations: z.array(relationSchema).max(1000).default([]),
    oneWayCostBps: z.number().finite().min(0).max(200).default(10),
  }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid advanced research request.', details: parsed.error.flatten() });
  try {
    const dataset = parsed.data.dataset as ResearchDataset;
    const dataQuality = validateResearchDataset(dataset);
    const graph = buildMarketIntelligenceGraph(dataset, parsed.data.entities as GraphEntityInput[], parsed.data.relations as GraphRelationInput[]);
    const alphaDiscovery = runAlphaDiscoveryLab(dataset, parsed.data.oneWayCostBps);
    const systemicRisk = runSystemicRiskObservatory(dataset);
    return res.json({ datasetId: dataset.datasetId, asOf: dataset.asOf, dataQuality, graph, alphaDiscovery, systemicRisk, executionStatus: 'COMPLETED_WITH_EXPLICIT_LIMITATIONS' });
  } catch (error) {
    return res.status(422).json({ error: error instanceof Error ? error.message : 'Advanced research rejected.' });
  }
});

advancedResearchRouter.post('/research-platform/advanced/synthesize', requireAuth, requireRole(['admin', 'analyst']), aiLimit, async (req: AuthRequest, res) => {
  const schema = z.object({
    datasetId: z.string().min(3).max(120),
    asOf: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    graph: z.unknown(),
    alphaDiscovery: z.unknown(),
    systemicRisk: z.unknown(),
    modelGovernance: z.unknown(),
  }).strict();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid LLM synthesis packet.', details: parsed.error.flatten() });
  const graph = parsed.data.graph && typeof parsed.data.graph === 'object' ? parsed.data.graph as Record<string, unknown> : {};
  const risk = parsed.data.systemicRisk && typeof parsed.data.systemicRisk === 'object' ? parsed.data.systemicRisk as Record<string, unknown> : {};
  const governance = parsed.data.modelGovernance && typeof parsed.data.modelGovernance === 'object' ? parsed.data.modelGovernance as Record<string, unknown> : {};
  const graphEdges = Array.isArray(graph.edges) ? graph.edges as Array<Record<string, unknown>> : [];
  const compactGraph = {
    datasetId: graph.datasetId,
    asOf: graph.asOf,
    nodes: Array.isArray(graph.nodes) ? graph.nodes.slice(0, 120) : [],
    sourcedRelations: graphEdges.filter((edge) => edge.evidence === 'user-supplied').slice(0, 80),
    strongestCorrelationEdges: graphEdges.filter((edge) => edge.evidence === 'return-derived').sort((a, b) => Number(b.weight ?? 0) - Number(a.weight ?? 0)).slice(0, 40),
    centrality: Array.isArray(graph.centrality) ? graph.centrality.slice(0, 30) : [],
    communities: Array.isArray(graph.communities) ? graph.communities.slice(0, 20) : [],
    evidenceContract: graph.evidenceContract,
  };
  const compactRisk = {
    datasetId: risk.datasetId,
    observations: risk.observations,
    portfolioTailRisk: risk.portfolioTailRisk,
    assetContributions: Array.isArray(risk.assetContributions) ? risk.assetContributions.slice(0, 20) : [],
    contagionNetwork: Array.isArray(risk.contagionNetwork) ? risk.contagionNetwork.slice(0, 20) : [],
    scenarios: risk.scenarios,
    liquidityCaveat: risk.liquidityCaveat,
    methodology: risk.methodology,
  };
  const governanceResult = governance.governance && typeof governance.governance === 'object' ? governance.governance as Record<string, unknown> : governance;
  const trainingResult = governance.ensembleTraining && typeof governance.ensembleTraining === 'object' ? governance.ensembleTraining as Record<string, unknown> : {};
  const rawBaseModels = trainingResult.baseModels && typeof trainingResult.baseModels === 'object' ? trainingResult.baseModels as Record<string, Record<string, unknown>> : {};
  const compactBaseModels = Object.fromEntries(Object.entries(rawBaseModels).slice(0, 12).map(([name, model]) => [name, {
    metrics: model.metrics,
    featureImportance: Array.isArray(model.featureImportance) ? model.featureImportance.slice(0, 12) : [],
    globalExplanation: model.globalExplanation,
  }]));
  const compactGovernance = {
    evaluations: Array.isArray(governanceResult.evaluations) ? governanceResult.evaluations.slice(0, 32) : [],
    ensemble: governanceResult.ensemble,
    releasePolicy: governanceResult.releasePolicy,
    training: {
      task: trainingResult.task,
      split: trainingResult.split,
      modelFamiliesTrained: trainingResult.modelFamiliesTrained,
      baseModels: compactBaseModels,
      stacking: trainingResult.stacking,
      equalWeightBlend: trainingResult.equalWeightBlend,
      trainingFailures: trainingResult.trainingFailures,
      governance: trainingResult.governance,
    },
  };
  const compactPacket = { ...parsed.data, graph: compactGraph, systemicRisk: compactRisk, modelGovernance: compactGovernance };
  const packetBytes = Buffer.byteLength(JSON.stringify(compactPacket), 'utf8');
  if (packetBytes > 180_000) return res.status(413).json({ error: 'Compacted LLM synthesis packet exceeds the 180 KB evidence limit.' });
  try {
    const result = await synthesizeAdvancedResearch(compactPacket);
    return res.json(result);
  } catch (error) {
    console.error('Advanced LLM synthesis failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: error instanceof Error ? error.message : 'LLM synthesis unavailable.' });
  }
});

const governedModelSchema = z.object({
  modelId: z.string().min(1).max(120),
  version: z.string().min(1).max(40),
  family: z.string().min(1).max(80),
  datasetId: z.string().min(3).max(120),
  codeHash: z.string().min(8).max(128),
  featureSchemaHash: z.string().min(8).max(128),
  randomSeed: z.number().int().min(0).max(2147483647),
  oosSamples: z.number().int().min(0).max(1000000),
  oosSharpe: z.number().finite().min(-20).max(20),
  maxDrawdownPct: z.number().finite().min(0).max(100),
  dsrProbability: z.number().finite().min(0).max(1),
  psiMax: z.number().finite().min(0).max(10),
  calibrationError: z.number().finite().min(0).max(1),
  pointInTimeValidated: z.boolean(),
  independentHoldout: z.boolean(),
  residualCorrelation: z.record(z.string(), z.number().finite().min(-1).max(1)).optional(),
}).strict();

advancedResearchRouter.get('/research/models', requireAuth, async (req: AuthRequest, res) => {
  try {
    const rows = await db.select().from(researchModels).where(eq(researchModels.tenantId, req.auth!.tenantId)).orderBy(desc(researchModels.createdAt)).limit(200);
    return res.json({ models: rows });
  } catch (error) {
    console.error('Model registry read failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: 'Model registry database unavailable.' });
  }
});

advancedResearchRouter.post('/research/models/governance', requireAuth, requireRole(['admin', 'analyst']), researchLimit, async (req: AuthRequest, res) => {
  const parsed = z.object({ models: z.array(governedModelSchema).min(1).max(64) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid model governance batch.', details: parsed.error.flatten() });
  try {
    const result = evaluateModelGovernance(parsed.data.models as GovernedModelInput[]);
    const weights = new Map<string, number>(result.ensemble.weights.map((item) => [item.modelId, item.weightPct] as [string, number]));
    const records = result.evaluations.map((model) => ({
      id: randomUUID(),
      tenantId: req.auth!.tenantId,
      modelKey: model.modelId,
      version: model.version,
      family: model.family,
      task: 'unspecified',
      datasetId: model.datasetId,
      codeHash: model.codeHash,
      featureSchemaHash: model.featureSchemaHash,
      randomSeed: model.randomSeed,
      parameters: {},
      metrics: { oosSamples: model.oosSamples, oosSharpe: model.oosSharpe, maxDrawdownPct: model.maxDrawdownPct, dsrProbability: model.dsrProbability, psiMax: model.psiMax, calibrationError: model.calibrationError, residualCorrelation: model.residualCorrelation ?? {} },
      governance: { eligibleForPaper: model.eligibleForPaper, reasons: model.reasons, governanceScore: model.governanceScore, productionPromotion: model.productionPromotion },
      governanceScore: model.governanceScore,
      proposedWeightPct: weights.get(model.modelId) ?? 0,
      stage: 'RESEARCH',
      status: model.eligibleForPaper ? 'PAPER_ELIGIBLE_PENDING_REVIEW' : 'BLOCKED',
      createdByUserId: req.auth!.userId,
    }));
    await db.transaction(async (tx) => {
      await tx.insert(researchModels).values(records);
      await tx.insert(auditLogs).values({ tenantId: req.auth!.tenantId, actorUserId: req.auth!.userId, actorEmail: req.auth!.email, actorRole: req.auth!.role, action: 'MODEL_GOVERNANCE_EVALUATED', resourceType: 'research_model_batch', metadata: { modelIds: records.map((record) => record.modelKey), eligibleCount: result.ensemble.eligibleModelCount, modelCount: records.length } });
    });
    return res.status(201).json({ ...result, persisted: true, persistenceNote: 'Immutable version records are tenant-scoped. A new version should be registered for every changed artifact or evaluation.' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    if (message.toLowerCase().includes('duplicate') || message.includes('unique constraint')) return res.status(409).json({ error: 'A model key/version already exists in this tenant. Register a new version rather than overwriting lineage.' });
    console.error('Model governance persistence failed:', message);
    return res.status(503).json({ error: 'Unable to persist model governance results.' });
  }
});


const promotionSchema = z.object({
  stage: z.enum(['PAPER', 'PRODUCTION']),
  reason: z.string().min(20).max(1000),
  evidenceId: z.string().min(8).max(200),
  riskApproval: z.literal(true),
  dataLineageApproval: z.literal(true),
  paperPerformanceEvidenceId: z.string().min(8).max(200).optional(),
  rollbackPlanReviewed: z.literal(true).optional(),
  securityReviewApproved: z.literal(true).optional(),
  humanApproval: z.literal(true).optional(),
}).strict().superRefine((data, ctx) => {
  if (data.stage === 'PRODUCTION') {
    if (!data.paperPerformanceEvidenceId) ctx.addIssue({ code: 'custom', message: 'Production promotion requires a separate paper-performance evidence ID.', path: ['paperPerformanceEvidenceId'] });
    if (data.rollbackPlanReviewed !== true) ctx.addIssue({ code: 'custom', message: 'A reviewed rollback plan is required.', path: ['rollbackPlanReviewed'] });
    if (data.securityReviewApproved !== true) ctx.addIssue({ code: 'custom', message: 'Security review approval is required.', path: ['securityReviewApproved'] });
    if (data.humanApproval !== true) ctx.addIssue({ code: 'custom', message: 'Explicit human approval is required.', path: ['humanApproval'] });
  }
});

advancedResearchRouter.post('/research/models/:id/promote', requireAuth, requireRole(['admin']), researchLimit, async (req: AuthRequest, res) => {
  const parsed = promotionSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid model promotion approval.', details: parsed.error.flatten() });
  try {
    const [current] = await db.select().from(researchModels).where(and(eq(researchModels.id, req.params.id), eq(researchModels.tenantId, req.auth!.tenantId))).limit(1);
    if (!current) return res.status(404).json({ error: 'Model version not found in this tenant.' });
    if (parsed.data.stage === 'PRODUCTION') return res.status(409).json({ error: 'Production promotion is disabled until independently authenticated point-in-time data lineage, signed paper-performance evidence, deployment controls and rollback verification are integrated. Registry stage changes cannot authorize live deployment.' });
    if (current.stage !== 'RESEARCH' || current.status !== 'PAPER_ELIGIBLE_PENDING_REVIEW') return res.status(409).json({ error: 'Only a governance-eligible research model can be promoted to paper.' });
    const [evidence] = await db.select().from(researchExperiments).where(and(eq(researchExperiments.id, parsed.data.evidenceId), eq(researchExperiments.tenantId, req.auth!.tenantId), eq(researchExperiments.status, 'COMPLETED'))).limit(1);
    if (!evidence || evidence.datasetId !== current.datasetId) return res.status(422).json({ error: 'Paper promotion evidence must reference a completed experiment in this tenant using the same dataset.' });
    const nextStatus = 'ACTIVE_PAPER';
    const [updated] = await db.transaction(async (tx) => {
      const [model] = await tx.update(researchModels).set({ stage: parsed.data.stage, status: nextStatus, updatedAt: new Date() }).where(and(eq(researchModels.id, current.id), eq(researchModels.tenantId, req.auth!.tenantId), eq(researchModels.stage, current.stage), eq(researchModels.status, current.status))).returning();
      if (!model) return [];
      await tx.insert(auditLogs).values({ tenantId: req.auth!.tenantId, actorUserId: req.auth!.userId, actorEmail: req.auth!.email, actorRole: req.auth!.role, action: 'MODEL_STAGE_PROMOTED', resourceType: 'research_model', resourceId: current.id, metadata: { fromStage: current.stage, toStage: parsed.data.stage, reason: parsed.data.reason, evidenceId: parsed.data.evidenceId, paperPerformanceEvidenceId: parsed.data.paperPerformanceEvidenceId ?? null, rollbackPlanReviewed: parsed.data.rollbackPlanReviewed ?? false, securityReviewApproved: parsed.data.securityReviewApproved ?? false } });
      return [model];
    });
    if (!updated) return res.status(409).json({ error: 'Model stage changed concurrently. Refresh the registry and review the current state.' });
    return res.json({ model: updated, promotion: 'PAPER_STAGE_RECORDED', note: 'This records a human-reviewed paper-stage transition only. It does not deploy model artifacts or route live orders. Production promotion remains disabled.' });
  } catch (error) {
    console.error('Model promotion failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: 'Unable to record model promotion.' });
  }
});

advancedResearchRouter.post('/research/models/:id/rollback', requireAuth, requireRole(['admin']), researchLimit, async (req: AuthRequest, res) => {
  const parsed = z.object({ reason: z.string().min(20).max(1000) }).strict().safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'A rollback reason of at least 20 characters is required.' });
  try {
    const [current] = await db.select().from(researchModels).where(and(eq(researchModels.id, req.params.id), eq(researchModels.tenantId, req.auth!.tenantId))).limit(1);
    if (!current) return res.status(404).json({ error: 'Model version not found in this tenant.' });
    if (current.stage === 'RESEARCH' && current.proposedWeightPct === 0) return res.status(409).json({ error: 'Model is already in the research stage with no proposed ensemble weight.' });
    const [updated] = await db.transaction(async (tx) => {
      const [model] = await tx.update(researchModels).set({ stage: 'RESEARCH', status: 'ROLLED_BACK', proposedWeightPct: 0, updatedAt: new Date() }).where(and(eq(researchModels.id, current.id), eq(researchModels.tenantId, req.auth!.tenantId), eq(researchModels.stage, current.stage), eq(researchModels.status, current.status))).returning();
      if (!model) return [];
      await tx.insert(auditLogs).values({ tenantId: req.auth!.tenantId, actorUserId: req.auth!.userId, actorEmail: req.auth!.email, actorRole: req.auth!.role, action: 'MODEL_STAGE_ROLLED_BACK', resourceType: 'research_model', resourceId: current.id, metadata: { fromStage: current.stage, reason: parsed.data.reason } });
      return [model];
    });
    if (!updated) return res.status(409).json({ error: 'Model stage changed concurrently. Refresh the registry and review the current state.' });
    return res.json({ model: updated, rollback: 'RECORDED', note: 'This revokes the registry stage and proposed weight; any external deployment must be rolled back separately.' });
  } catch (error) {
    console.error('Model rollback failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: 'Unable to record model rollback.' });
  }
});

advancedResearchRouter.get('/research/experiments', requireAuth, async (req: AuthRequest, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
  try {
    const rows = await db.select().from(researchExperiments).where(eq(researchExperiments.tenantId, req.auth!.tenantId)).orderBy(desc(researchExperiments.createdAt)).limit(limit);
    return res.json({ experiments: rows });
  } catch (error) {
    console.error('Experiment ledger read failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: 'Experiment ledger database unavailable.' });
  }
});

advancedResearchRouter.post('/research/experiments', requireAuth, requireRole(['admin', 'analyst']), researchLimit, async (req: AuthRequest, res) => {
  const schema = z.object({
    experimentFamily: z.string().min(1).max(100),
    datasetId: z.string().min(3).max(120),
    codeHash: z.string().min(8).max(128).optional(),
    config: z.record(z.string(), z.unknown()).default({}),
    metrics: z.record(z.string(), z.unknown()).default({}),
    resultSummary: z.record(z.string(), z.unknown()).default({}),
    status: z.enum(['COMPLETED', 'FAILED', 'ABORTED']).default('COMPLETED'),
    failureReason: z.string().max(500).optional(),
  }).strict();
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid experiment record.', details: parsed.error.flatten() });
  if (Buffer.byteLength(JSON.stringify(parsed.data), 'utf8') > 100_000) return res.status(413).json({ error: 'Experiment record exceeds the 100 KB limit.' });
  try {
    const [record] = await db.transaction(async (tx) => {
      const [created] = await tx.insert(researchExperiments).values({ id: randomUUID(), tenantId: req.auth!.tenantId, ...parsed.data, codeHash: parsed.data.codeHash ?? process.env.APP_BUILD_SHA ?? process.env.GITHUB_SHA ?? 'unversioned-development', createdByUserId: req.auth!.userId }).returning();
      await tx.insert(auditLogs).values({ tenantId: req.auth!.tenantId, actorUserId: req.auth!.userId, actorEmail: req.auth!.email, actorRole: req.auth!.role, action: 'RESEARCH_EXPERIMENT_CREATED', resourceType: 'research_experiment', resourceId: created.id, metadata: { experimentFamily: parsed.data.experimentFamily, datasetId: parsed.data.datasetId } });
      return [created];
    });
    return res.status(201).json({ experiment: record });
  } catch (error) {
    console.error('Experiment persistence failed:', error instanceof Error ? error.message : 'unknown');
    return res.status(503).json({ error: 'Unable to persist experiment.' });
  }
});

const trainingSchema = z.object({
  task: z.enum(['binary_classification', 'regression']),
  dataset_id: z.string().min(3).max(120),
  feature_names: z.array(z.string().min(1).max(120)).min(2).max(80),
  rows: z.array(z.array(z.number().finite().nullable()).min(2).max(80)).min(200).max(10000),
  target: z.array(z.number().finite()).min(200).max(10000),
  timestamps: z.array(z.string().min(10).max(40)).min(200).max(10000),
  model_families: z.array(z.enum(['catboost', 'lightgbm', 'xgboost', 'random_forest', 'linear', 'neural', 'ebm'])).min(2).max(7).default(['catboost', 'lightgbm', 'xgboost', 'random_forest', 'linear', 'neural', 'ebm']),
  random_seed: z.number().int().min(0).max(2147483647).default(17),
  purge_gap: z.number().int().min(1).max(30).default(5),
  holdout_fraction: z.number().min(0.11).max(0.34).default(0.2),
}).strict().superRefine((data, ctx) => {
  if (data.rows.length !== data.target.length) ctx.addIssue({ code: 'custom', message: 'rows and target must have equal lengths', path: ['target'] });
  if (data.timestamps.length !== data.rows.length) ctx.addIssue({ code: 'custom', message: 'timestamps and rows must have equal lengths', path: ['timestamps'] });
  if (data.rows.some((row) => row.length !== data.feature_names.length)) ctx.addIssue({ code: 'custom', message: 'Every row must match feature_names length', path: ['rows'] });
  if (data.task === 'binary_classification' && new Set(data.target).size !== 2) ctx.addIssue({ code: 'custom', message: 'Binary classification requires both 0 and 1 labels.', path: ['target'] });
});

async function recordFailedTraining(req: AuthRequest, input: z.infer<typeof trainingSchema>, reason: string, httpStatus?: number) {
  return db.transaction(async (tx) => {
    const [created] = await tx.insert(researchExperiments).values({
      id: randomUUID(), tenantId: req.auth!.tenantId, experimentFamily: 'chronological-tabular-ensemble',
      datasetId: input.dataset_id, codeHash: 'ml-worker-unavailable',
      config: { task: input.task, featureNames: input.feature_names, modelFamilies: input.model_families, randomSeed: input.random_seed, purgeGap: input.purge_gap, holdoutFraction: input.holdout_fraction, timestampsStart: input.timestamps[0], timestampsEnd: input.timestamps[input.timestamps.length - 1], timestampCount: input.timestamps.length },
      metrics: {}, resultSummary: { httpStatus: httpStatus ?? null }, status: 'FAILED', failureReason: reason.slice(0, 500), createdByUserId: req.auth!.userId,
    }).returning();
    await tx.insert(auditLogs).values({ tenantId: req.auth!.tenantId, actorUserId: req.auth!.userId, actorEmail: req.auth!.email, actorRole: req.auth!.role, action: 'ML_ENSEMBLE_FAILED', resourceType: 'research_experiment', resourceId: created.id, metadata: { datasetId: input.dataset_id, httpStatus: httpStatus ?? null, reason: reason.slice(0, 300) } });
    return created;
  });
}

advancedResearchRouter.post('/research-platform/models/train', requireAuth, requireRole(['admin', 'analyst']), researchLimit, async (req: AuthRequest, res) => {
  const parsed = trainingSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid training payload.', details: parsed.error.flatten() });
  const workerUrl = process.env.ML_WORKER_URL?.trim();
  if (!process.env.ML_WORKER_API_TOKEN?.trim()) return res.status(503).json({ error: 'ML_WORKER_API_TOKEN must be configured before training is enabled.' });
  if (!workerUrl) return res.status(503).json({ error: 'ML_WORKER_URL is not configured. The Python model worker is optional and must be deployed on a private network.' });
  let endpoint: URL;
  try {
    const workerBase = new URL(workerUrl);
    const localDevelopmentHost = ['localhost', '127.0.0.1', '[::1]'].includes(workerBase.hostname);
    const explicitlyAllowedLocalHttp = process.env.ML_WORKER_ALLOW_INSECURE_HTTP === 'true' && localDevelopmentHost;
    if (workerBase.protocol !== 'https:' && !explicitlyAllowedLocalHttp) throw new Error('HTTPS is required for the model-worker service URL; insecure HTTP is allowed only for explicitly enabled localhost development.');
    endpoint = new URL('/v1/train', workerBase);
  } catch {
    return res.status(500).json({ error: 'ML_WORKER_URL must use HTTPS. Insecure HTTP is permitted only for localhost development with ML_WORKER_ALLOW_INSECURE_HTTP=true.' });
  }
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(process.env.ML_WORKER_API_TOKEN ? { 'x-worker-token': process.env.ML_WORKER_API_TOKEN } : {}) },
      body: JSON.stringify(parsed.data),
      signal: AbortSignal.timeout(210_000),
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const reason = typeof payload.detail === 'string' ? payload.detail : 'Model worker rejected the training request.';
      let experimentId: string | undefined;
      try { const failed = await recordFailedTraining(req, parsed.data, reason, response.status); experimentId = failed.id; }
      catch (persistError) { console.error('Failed training run could not be recorded:', persistError instanceof Error ? persistError.message : 'unknown'); }
      return res.status(response.status === 422 ? 422 : 502).json({ error: 'Model worker rejected or failed the training request.', experimentId, worker: payload });
    }
    const summary = {
      runId: payload.runId, task: payload.task, split: payload.split, baseModels: payload.baseModels,
      stacking: payload.stacking, equalWeightBlend: payload.equalWeightBlend, modelFamiliesTrained: payload.modelFamiliesTrained,
      unavailableFamilies: payload.unavailableFamilies, trainingFailures: payload.trainingFailures, governance: payload.governance,
      runtimeSeconds: payload.runtimeSeconds,
    };
    const [experiment] = await db.transaction(async (tx) => {
      const [created] = await tx.insert(researchExperiments).values({
      id: randomUUID(), tenantId: req.auth!.tenantId, experimentFamily: 'chronological-tabular-ensemble',
      datasetId: parsed.data.dataset_id, codeHash: (typeof payload.workerBuildId === 'string' ? payload.workerBuildId : process.env.ML_WORKER_BUILD_SHA) ?? 'unversioned-ml-worker',
      config: { task: parsed.data.task, featureNames: parsed.data.feature_names, modelFamilies: parsed.data.model_families, randomSeed: parsed.data.random_seed, purgeGap: parsed.data.purge_gap, holdoutFraction: parsed.data.holdout_fraction, timestampsStart: parsed.data.timestamps[0], timestampsEnd: parsed.data.timestamps[parsed.data.timestamps.length - 1], timestampCount: parsed.data.timestamps.length },
      metrics: { stacking: payload.stacking?.metrics ?? {}, equalWeightBlend: payload.equalWeightBlend?.metrics ?? {}, baseModels: payload.baseModels ?? {} },
      resultSummary: summary, status: 'COMPLETED', createdByUserId: req.auth!.userId,
      }).returning();
      await tx.insert(auditLogs).values({ tenantId: req.auth!.tenantId, actorUserId: req.auth!.userId, actorEmail: req.auth!.email, actorRole: req.auth!.role, action: 'ML_ENSEMBLE_TRAINED', resourceType: 'research_experiment', resourceId: created.id, metadata: { datasetId: parsed.data.dataset_id, modelFamilies: payload.modelFamiliesTrained ?? [] } });
      return [created];
    });
    return res.status(201).json({ ...payload, experimentId: experiment.id, persistence: 'EXPERIMENT_RECORDED' });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'unknown';
    console.error('ML worker request failed:', message);
    let experimentId: string | undefined;
    try { const failed = await recordFailedTraining(req, parsed.data, message); experimentId = failed.id; }
    catch (persistError) { console.error('Worker failure ledger write failed:', persistError instanceof Error ? persistError.message : 'unknown'); }
    return res.status(502).json({ error: message.includes('Timeout') ? 'Model training timed out.' : 'Model worker unavailable or experiment persistence failed.', experimentId });
  }
});
