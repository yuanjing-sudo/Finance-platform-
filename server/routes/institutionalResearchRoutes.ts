import { Router } from "express";
import { z } from "zod";
import { requireAuth, requireRole, type AuthRequest } from "../../src/middleware/auth.ts";
import { createDistributedRateLimit } from "../../src/db/rateLimiter.ts";
import {
  auditPointInTimeBars, discoverAlphaSignals, optimizeHierarchicalRiskParity,
  calculateBlackLitterman, evaluateProbabilityCalibration,
  type PITBar, type AlphaObservation,
} from "../quant/institutionalResearch.ts";
import { runFrontierModelSuite, fitGaussianHiddenMarkovModelMultiStart, fitGarch11, fitPeaksOverThresholdEVT } from "../quant/frontierModels.ts";
import { runEndToEndNestedResearch, type EndToEndNestedInput } from "../quant/nestedResearchEngine.ts";
import { normalizeMultiAssetReturnsToBaseCurrency } from "../quant/multiAssetResearch.ts";
import { runInstitutionalResearch, type AssetClass } from "../quant/researchOrchestrator.ts";

export const institutionalResearchRouter = Router();
const expensiveResearchLimit = createDistributedRateLimit({
  namespace: "institutional-research",
  limit: 8,
  windowSeconds: 600,
  scope: "tenant",
  failClosed: true,
});
institutionalResearchRouter.use(requireAuth, requireRole(["admin", "analyst"]), expensiveResearchLimit);

const timestamp = z.string().datetime({ offset: true });
const returnObservation = z.object({ time: timestamp, return: z.number().finite().gt(-1).max(10) });
const assetReturns = z.object({
  symbol: z.string().min(1).max(30),
  returns: z.array(z.number().finite().gt(-1)).min(60).max(20000),
});

institutionalResearchRouter.post("/data-audit", (req: AuthRequest, res) => {
  const schema = z.object({
    decisionAsOf: timestamp,
    observations: z.array(z.object({
      permanentId: z.string().min(1).max(100), symbol: z.string().min(1).max(30),
      sessionAt: timestamp, availableAt: timestamp, ingestedAt: timestamp,
      close: z.number().positive().finite(), volume: z.number().nonnegative().finite(),
      currency: z.string().regex(/^[A-Z]{3}$/), source: z.string().min(1).max(120),
      sourceRecordId: z.string().min(1).max(200),
    })).min(1).max(100000),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid point-in-time audit request.", details: parsed.error.flatten() });
  try {
    const result = auditPointInTimeBars(parsed.data.observations as PITBar[], parsed.data.decisionAsOf);
    return res.json({ result, persistence: "NOT_PERSISTED_BY_THIS_ENDPOINT" });
  } catch (error) {
    return res.status(422).json({ error: error instanceof Error ? error.message : "Point-in-time audit failed." });
  }
});

institutionalResearchRouter.post("/alpha-discovery", (req, res) => {
  const observation = z.object({
    decisionAt: timestamp, scoreAvailableAt: timestamp, labelAvailableAt: timestamp,
    symbol: z.string().min(1).max(30), score: z.number().finite(),
    forwardReturn: z.number().finite().gt(-1).max(10),
  });
  const schema = z.object({
    signals: z.record(z.string().min(1).max(100), z.array(observation).min(30).max(100000)),
    minimumCrossSection: z.number().int().min(5).max(500).optional(),
    quantileBuckets: z.number().int().min(2).max(10).optional(),
    hacLag: z.number().int().min(0).max(50).optional(),
    evaluationAsOf: timestamp.optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid alpha discovery request.", details: parsed.error.flatten() });
  try { return res.json({ result: discoverAlphaSignals(parsed.data.signals as Record<string, AlphaObservation[]>, parsed.data) }); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "Alpha discovery failed." }); }
});

institutionalResearchRouter.post("/portfolio/hrp", (req, res) => {
  const schema = z.object({
    assets: z.array(assetReturns).min(2).max(40),
    periodsPerYear: z.number().int().min(1).max(366).optional(),
    maxWeight: z.number().positive().max(1).optional(),
    shrinkage: z.number().min(0).max(1).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid HRP request.", details: parsed.error.flatten() });
  try { return res.json({ result: optimizeHierarchicalRiskParity(parsed.data.assets, parsed.data) }); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "HRP optimisation failed." }); }
});

institutionalResearchRouter.post("/portfolio/black-litterman", (req, res) => {
  const schema = z.object({
    assets: z.array(z.object({
      symbol: z.string().min(1).max(30), marketCapWeight: z.number().positive().max(1),
      returns: z.array(z.number().finite().gt(-1)).min(60).max(20000),
    })).min(2).max(30),
    views: z.array(z.object({
      name: z.string().min(1).max(100), weights: z.array(z.number().finite()).min(2).max(30),
      expectedReturn: z.number().finite().gt(-1).max(10), confidenceVariance: z.number().positive().max(100).finite(),
    })).min(1).max(30),
    tau: z.number().positive().max(1).optional(),
    riskAversion: z.number().positive().max(100).optional(),
    periodsPerYear: z.number().int().min(1).max(366).optional(),
    shrinkage: z.number().min(0).max(1).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid Black–Litterman request.", details: parsed.error.flatten() });
  try { return res.json({ result: calculateBlackLitterman(parsed.data.assets, parsed.data.views, parsed.data) }); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "Black–Litterman calculation failed." }); }
});

institutionalResearchRouter.post("/regime/hmm", (req, res) => {
  const schema = z.object({
    observations: z.array(returnObservation).min(120).max(20000),
    states: z.number().int().min(2).max(4).optional(),
    starts: z.number().int().min(2).max(12).optional(),
    maxIterations: z.number().int().min(10).max(1000).optional(),
    tolerance: z.number().positive().max(.01).optional(),
    annualization: z.number().int().min(1).max(366).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid HMM regime request.", details: parsed.error.flatten() });
  try { return res.json({ result: fitGaussianHiddenMarkovModelMultiStart(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "HMM regime estimation failed." }); }
});

institutionalResearchRouter.post("/volatility/garch", (req, res) => {
  const schema = z.object({ observations: z.array(returnObservation).min(120).max(20000), annualization: z.number().int().min(1).max(366).optional() });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid GARCH request.", details: parsed.error.flatten() });
  try { return res.json({ result: fitGarch11(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "GARCH estimation failed." }); }
});

institutionalResearchRouter.post("/risk/evt", (req, res) => {
  const schema = z.object({
    observations: z.array(returnObservation).min(120).max(20000),
    confidence: z.number().gt(.9).lt(.9999).optional(),
    thresholdQuantile: z.number().min(.8).max(.97).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid EVT request.", details: parsed.error.flatten() });
  try { return res.json({ result: fitPeaksOverThresholdEVT(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "EVT estimation failed." }); }
});

institutionalResearchRouter.post("/regime/frontier-suite", (req, res) => {
  const schema = z.object({
    observations: z.array(returnObservation).min(120).max(20000),
    hmmStates: z.number().int().min(2).max(4).optional(),
    garchAnnualization: z.number().int().min(1).max(366).optional(),
    evtConfidence: z.number().gt(.9).lt(.9999).optional(),
    evtThresholdQuantile: z.number().min(.8).max(.97).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid frontier model suite request.", details: parsed.error.flatten() });
  try { return res.json({ result: runFrontierModelSuite(parsed.data.observations, parsed.data) }); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "Frontier model suite failed." }); }
});

institutionalResearchRouter.post("/model/calibration", (req, res) => {
  const schema = z.object({
    predictions: z.array(z.object({ probability: z.number().min(0).max(1), outcome: z.union([z.literal(0), z.literal(1)]) })).min(100).max(100000),
    bins: z.number().int().min(5).max(30).optional(),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid model calibration request.", details: parsed.error.flatten() });
  try { return res.json({ result: evaluateProbabilityCalibration(parsed.data.predictions, parsed.data.bins) }); }
  catch (error) { return res.status(422).json({ error: error instanceof Error ? error.message : "Model calibration evaluation failed." }); }
});

/**
 * This endpoint intentionally delegates the full payload to the independently
 * validated nested simulator. The engine validates sessions, PIT bars,
 * membership vintages, candidate parameters, folds, compute budget and fills.
 */
institutionalResearchRouter.post("/backtest/nested-portfolio", (req, res) => {
  if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) return res.status(400).json({ error: "A nested research input object is required." });
  try {
    const input = req.body as EndToEndNestedInput;
    const result = runEndToEndNestedResearch(input);
    return res.json({ result, researchOnly: true, execution: "SIMULATED_OPEN_PROXY_NOT_BROKER_EXECUTION" });
  } catch (error) {
    return res.status(422).json({ error: error instanceof Error ? error.message : "Nested portfolio research failed." });
  }
});

/** Convert local-currency returns using explicit, matured FX fixings and exact timestamp intersection. */
institutionalResearchRouter.post("/multiasset/fx-normalize", (req, res) => {
  const timedReturn = z.object({ time: timestamp, return: z.number().finite().gt(-1).max(10), availableAt: timestamp, ingestedAt: timestamp });
  const fxLevel = z.object({ time: timestamp, basePerLocal: z.number().positive().finite(), availableAt: timestamp, ingestedAt: timestamp });
  const schema = z.object({
    baseCurrency: z.string().regex(/^[A-Z]{3}$/),
    evaluationAsOf: timestamp,
    periodsPerYear: z.number().int().min(1).max(366).optional(),
    minimumCommonObservations: z.number().int().min(30).max(10000).optional(),
    assets: z.array(z.object({ symbol: z.string().min(1).max(30), currency: z.string().regex(/^[A-Z]{3}$/), observations: z.array(timedReturn).min(2).max(20000) })).min(2).max(40),
    fxRates: z.array(z.object({ currency: z.string().regex(/^[A-Z]{3}$/), observations: z.array(fxLevel).min(2).max(20000) })).max(39),
  });
  const parsed = schema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid multi-asset FX normalization request.", details: parsed.error.flatten() });
  try {
    const result = normalizeMultiAssetReturnsToBaseCurrency(parsed.data);
    return res.json({ result, researchOnly: true, persistence: "NOT_PERSISTED_BY_THIS_ENDPOINT" });
  } catch (error) {
    return res.status(422).json({ error: error instanceof Error ? error.message : "Multi-asset FX normalization failed." });
  }
});

const orchestratorAssetClass = z.enum(["equity","fixed_income","fx","commodity","digital_asset","option","index","other"]);
const orchestratorSchema = z.object({
  datasetId: z.string().min(1).max(160),
  sourceFingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/i),
  asOf: timestamp,
  observations: z.array(z.object({
    id: z.string().min(1).max(160), symbol: z.string().min(1).max(20), assetClass: orchestratorAssetClass,
    time: timestamp, featureAvailableAt: timestamp, labelAvailableAt: timestamp,
    score: z.number().finite().min(0).max(100), forwardReturnPct: z.number().finite().gt(-100),
    volumeUsd: z.number().finite().nonnegative().optional(), marketCapUsd: z.number().finite().positive().optional(),
    factors: z.record(z.string(), z.number().finite()).optional(),
  }).strict()).min(100).max(100000),
  assets: z.array(z.object({
    symbol: z.string().min(1).max(20), assetClass: orchestratorAssetClass, currency: z.string().min(3).max(8),
    observations: z.array(z.object({ time: timestamp, return: z.number().finite().gt(-1) }).strict()).min(60).max(20000),
  }).strict()).min(2).max(50),
  scoreThreshold: z.number().min(0).max(100), trainFraction: z.number().min(0.5).max(0.85),
  transactionCostBps: z.number().min(0).max(500), slippageBps: z.number().min(0).max(500),
  periodsPerYear: z.number().int().min(1).max(366), riskFreeRateAnnual: z.number().gt(-1).lt(2).optional(),
  maxAssetWeight: z.number().gt(0).lte(1).optional(),
  stressShocks: z.record(z.string(), z.number().finite().gt(-1).lt(10)).optional(),
}).strict();

institutionalResearchRouter.post("/run", (req: AuthRequest, res) => {
  const parsed = orchestratorSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: "Invalid institutional research request.", details: parsed.error.flatten() });
  try {
    const input = {
      ...parsed.data,
      observations: parsed.data.observations.map(row => ({ ...row, assetClass: row.assetClass as AssetClass })),
      assets: parsed.data.assets.map(asset => ({ ...asset, assetClass: asset.assetClass as AssetClass })),
    };
    return res.json({ result: runInstitutionalResearch(input) });
  } catch (error) {
    return res.status(422).json({ error: error instanceof Error ? error.message : "Institutional research orchestration failed." });
  }
});
