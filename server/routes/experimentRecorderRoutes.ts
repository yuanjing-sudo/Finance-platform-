import { Router } from 'express';
import { z } from 'zod';
import { pool } from '../../src/db/index.ts';
import { requireAuth, requireRole, type AuthRequest } from '../../src/middleware/auth.ts';
import { createDistributedRateLimit } from '../../src/db/rateLimiter.ts';
import { ExperimentRecorderError, recordExperimentRun } from '../quant/experimentRecorder.ts';
import { verifyExperimentRunIntegrity } from '../quant/experimentRunLedger.ts';

export const experimentRecorderRouter = Router();
const rateLimit = createDistributedRateLimit({
  namespace: 'experiment-run-ledger',
  limit: 20,
  windowSeconds: 60,
  message: 'Experiment recorder rate limit reached. Retry shortly.',
});

const createExperimentSchema = z.object({
  name: z.string().trim().min(1).max(160),
  description: z.string().max(4000).optional(),
  tags: z.array(z.string().trim().min(1).max(80)).max(100).optional(),
}).strict();

const recordRunSchema = z.object({
  runKey: z.string().regex(/^[A-Za-z0-9._:-]{8,120}$/),
  status: z.enum(['COMPLETED', 'FAILED', 'CANCELLED']),
  startedAt: z.string().datetime({ offset: true }),
  finishedAt: z.string().datetime({ offset: true }),
  codeRevision: z.string().regex(/^[0-9a-f]{7,64}$/),
  dataFingerprints: z.array(z.object({
    datasetId: z.string().trim().min(1).max(160),
    source: z.string().trim().min(1).max(160),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
    asOf: z.string().datetime({ offset: true }),
    recordCount: z.number().int().nonnegative().optional(),
  }).strict()).min(1).max(100),
  parameters: z.record(z.string(), z.unknown()),
  metrics: z.record(z.string(), z.number().finite()),
  artifacts: z.array(z.object({
    name: z.string().trim().min(1).max(200),
    mediaType: z.string().trim().min(1).max(120),
    bytes: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    sha256: z.string().regex(/^[0-9a-f]{64}$/),
  }).strict()).max(100),
  warnings: z.array(z.string().max(1000)).max(100),
  tags: z.array(z.string().trim().min(1).max(80)).max(100),
  summary: z.string().max(4000),
}).strict();

experimentRecorderRouter.post('/experiments', requireAuth, requireRole(['admin', 'analyst']), rateLimit, async (req: AuthRequest, res) => {
  const parsed = createExperimentSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid experiment definition.', details: parsed.error.flatten() });
  const actor = req.auth!;
  try {
    const result = await pool.query(
      `INSERT INTO quant_research_experiments (tenant_id, name, description, tags_json, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5)
       RETURNING id, name, description, tags_json, created_at`,
      [actor.tenantId, parsed.data.name, parsed.data.description ?? '', JSON.stringify(parsed.data.tags ?? []), actor.userId],
    );
    return res.status(201).json({ experiment: result.rows[0] });
  } catch (error) {
    if ((error as { code?: string })?.code === '23505') return res.status(409).json({ error: 'An experiment with this name already exists in this workspace.' });
    return res.status(503).json({ error: 'Experiment storage is unavailable.' });
  }
});

experimentRecorderRouter.get('/experiments', requireAuth, requireRole(['admin', 'analyst']), rateLimit, async (req: AuthRequest, res) => {
  const actor = req.auth!;
  const requestedLimit = Number(req.query.limit ?? 50);
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(100, requestedLimit)) : 50;
  try {
    const result = await pool.query(
      `SELECT id, name, description, tags_json, created_at
         FROM quant_research_experiments
        WHERE tenant_id = $1
        ORDER BY created_at DESC
        LIMIT $2`,
      [actor.tenantId, limit],
    );
    return res.json({ experiments: result.rows });
  } catch {
    return res.status(503).json({ error: 'Experiment storage is unavailable.' });
  }
});

experimentRecorderRouter.post('/experiments/:experimentId/runs', requireAuth, requireRole(['admin', 'analyst']), rateLimit, async (req: AuthRequest, res) => {
  const parsed = recordRunSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid experiment run.', details: parsed.error.flatten() });
  const actor = req.auth!;
  try {
    const result = await recordExperimentRun({
      tenantId: actor.tenantId,
      experimentId: req.params.experimentId,
      userId: actor.userId,
      ...parsed.data,
    });
    return res.status(result.idempotentReplay ? 200 : 201).json(result);
  } catch (error) {
    if (error instanceof ExperimentRecorderError) return res.status(error.statusCode).json({ error: error.message });
    return res.status(503).json({ error: 'Experiment run could not be recorded.' });
  }
});

experimentRecorderRouter.get('/experiments/:experimentId/runs', requireAuth, requireRole(['admin', 'analyst']), rateLimit, async (req: AuthRequest, res) => {
  const actor = req.auth!;
  const requestedLimit = Number(req.query.limit ?? 50);
  const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(100, requestedLimit)) : 50;
  try {
    const experiment = await pool.query(
      'SELECT id FROM quant_research_experiments WHERE tenant_id = $1 AND id = $2',
      [actor.tenantId, req.params.experimentId],
    );
    if (!experiment.rowCount) return res.status(404).json({ error: 'Research experiment not found.' });
    const result = await pool.query(
      `SELECT id, run_number, run_key, status, started_at, finished_at, recorded_at,
              code_revision, data_manifest_sha256, config_sha256, result_sha256, hash_version,
              data_fingerprints_json, parameters_json, metrics_json, artifacts_json,
              warnings_json, tags_json, summary, created_by
         FROM quant_research_experiment_runs
        WHERE tenant_id = $1 AND experiment_id = $2
        ORDER BY run_number DESC
        LIMIT $3`,
      [actor.tenantId, req.params.experimentId, limit],
    );
    const runs = result.rows.map((run) => ({
      ...run,
      integrityStatus: Number(run.hash_version) === 2
        ? verifyExperimentRunIntegrity(run) ? 'VERIFIED' : 'CORRUPT'
        : 'LEGACY_UNVERIFIED',
    }));
    return res.json({ runs });
  } catch {
    return res.status(503).json({ error: 'Experiment run storage is unavailable.' });
  }
});
