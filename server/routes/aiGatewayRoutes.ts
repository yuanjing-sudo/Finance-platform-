import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { createDistributedRateLimit } from '../../src/db/rateLimiter.ts';
import { enqueueAiJob, getAiJob } from '../engines/aiJobQueue.ts';
import { aiProviders } from '../engines/aiProviderRegistry.ts';

export const aiGatewayRouter = Router();

const submitRateLimit = createDistributedRateLimit({
  namespace: 'ai-job-submit', limit: 8, windowSeconds: 60,
  message: 'AI job submission limit reached. Please wait before submitting another request.',
});
const pollRateLimit = createDistributedRateLimit({
  namespace: 'ai-job-poll', limit: 90, windowSeconds: 60,
  message: 'AI job status polling limit reached. Please retry shortly.',
});

aiGatewayRouter.get('/providers', requireAuth, (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ selected: process.env.AI_PROVIDER?.trim() || 'gemini', providers: aiProviders.list() });
});

const submitSchema = z.object({
  message: z.string().trim().min(2).max(6000),
  idempotencyKey: z.string().min(8).max(120).optional(),
}).strict();

aiGatewayRouter.post('/jobs', requireAuth, submitRateLimit, async (req: AuthRequest, res) => {
  const parsed = submitSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(400).json({ error: 'Message must be 2–6000 characters.', details: parsed.error.flatten() });
    return;
  }
  try {
    const job = await enqueueAiJob({
      tenantId: req.auth!.tenantId,
      userId: req.auth!.userId,
      prompt: parsed.data.message,
      idempotencyKey: parsed.data.idempotencyKey,
    });
    res.status(202).json({
      jobId: job.id,
      status: job.status,
      statusUrl: `/api/ai/jobs/${job.id}`,
      createdAt: job.createdAt,
      delivery: 'poll',
    });
  } catch (err) {
    console.error('AI job enqueue failed:', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ error: 'AI research queue is temporarily unavailable.' });
  }
});

aiGatewayRouter.get('/jobs/:id', requireAuth, pollRateLimit, async (req: AuthRequest, res) => {
  if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) {
    res.status(400).json({ error: 'Invalid job identifier.' });
    return;
  }
  try {
    const job = await getAiJob(req.auth!.tenantId, req.auth!.userId, req.params.id);
    if (!job) {
      res.status(404).json({ error: 'AI job not found.' });
      return;
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json(job);
  } catch (err) {
    console.error('AI job lookup failed:', err instanceof Error ? err.message : 'unknown');
    res.status(503).json({ error: 'AI job status is temporarily unavailable.' });
  }
});
