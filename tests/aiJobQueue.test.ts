import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { verifyWebhookSignature } from '../server/engines/aiJobQueue.ts';

const priorSecret = process.env.AI_JOB_WEBHOOK_SECRET;
const secret = 'test-only-webhook-secret-with-sufficient-entropy';
const body = JSON.stringify({ event: 'ai.job.completed', jobId: 'job-123', tenantId: 'tenant-456' });

try {
  process.env.AI_JOB_WEBHOOK_SECRET = secret;
  const digest = createHmac('sha256', secret).update(body).digest('hex');
  assert.equal(verifyWebhookSignature(body, `sha256=${digest}`), true, 'accepts an authentic signature');
  assert.equal(verifyWebhookSignature(body + ' ', `sha256=${digest}`), false, 'rejects a modified body');
  assert.equal(verifyWebhookSignature(body, 'sha256=not-a-valid-digest'), false, 'rejects a forged signature');
  assert.equal(verifyWebhookSignature(body, undefined), false, 'rejects a missing signature');
  console.log('AI webhook signature tests passed.');
} finally {
  if (priorSecret === undefined) delete process.env.AI_JOB_WEBHOOK_SECRET;
  else process.env.AI_JOB_WEBHOOK_SECRET = priorSecret;
}
