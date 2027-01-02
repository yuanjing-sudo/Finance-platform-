import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import { pool } from '../../src/db/index.ts';
import { runAiCopilot } from './aiProviderRegistry.ts';

export type AiJobStatus = 'queued' | 'running' | 'succeeded' | 'failed';
export interface AiJob {
  id: string;
  status: AiJobStatus;
  result: Awaited<ReturnType<typeof runAiCopilot>> | null;
  error: string | null;
  attempts: number;
  createdAt: string;
  updatedAt: string;
}

let schemaReady: Promise<void> | null = null;
let workerStarted = false;
let stopping = false;

async function ensureSchema(): Promise<void> {
  if (!schemaReady) {
    schemaReady = pool.query(`
      CREATE TABLE IF NOT EXISTS ai_jobs (
        id text PRIMARY KEY,
        tenant_id text NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
        user_id text NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        prompt text NOT NULL,
        status text NOT NULL DEFAULT 'queued'
          CHECK (status IN ('queued','running','succeeded','failed')),
        result jsonb,
        error_message text,
        attempts integer NOT NULL DEFAULT 0,
        max_attempts integer NOT NULL DEFAULT 3,
        next_attempt_at timestamptz NOT NULL DEFAULT now(),
        locked_until timestamptz,
        idempotency_key text,
        webhook_delivered_at timestamptz,
        created_at timestamptz NOT NULL DEFAULT now(),
        updated_at timestamptz NOT NULL DEFAULT now(),
        completed_at timestamptz,
        CONSTRAINT ai_jobs_idempotency_uq UNIQUE (tenant_id, user_id, idempotency_key)
      );
      CREATE INDEX IF NOT EXISTS ai_jobs_claim_idx
        ON ai_jobs (status, next_attempt_at, created_at);
      CREATE INDEX IF NOT EXISTS ai_jobs_tenant_created_idx
        ON ai_jobs (tenant_id, created_at DESC);
    `).then(() => undefined).catch((err) => {
      schemaReady = null;
      throw err;
    });
  }
  await schemaReady;
}

function mapJob(row: any): AiJob {
  return {
    id: row.id,
    status: row.status,
    result: row.result ?? null,
    error: row.error_message ?? null,
    attempts: Number(row.attempts),
    createdAt: new Date(row.created_at).toISOString(),
    updatedAt: new Date(row.updated_at).toISOString(),
  };
}

export async function enqueueAiJob(input: {
  tenantId: string;
  userId: string;
  prompt: string;
  idempotencyKey?: string;
}): Promise<AiJob> {
  await ensureSchema();
  const id = randomUUID();
  const result = await pool.query(
    `INSERT INTO ai_jobs (id, tenant_id, user_id, prompt, idempotency_key)
     VALUES ($1,$2,$3,$4,$5)
     ON CONFLICT (tenant_id, user_id, idempotency_key)
     DO UPDATE SET idempotency_key = EXCLUDED.idempotency_key
     RETURNING id,status,result,error_message,attempts,created_at,updated_at`,
    [id, input.tenantId, input.userId, input.prompt, input.idempotencyKey ?? null],
  );
  return mapJob(result.rows[0]);
}

export async function getAiJob(tenantId: string, userId: string, jobId: string): Promise<AiJob | null> {
  await ensureSchema();
  const result = await pool.query(
    `SELECT id,status,result,error_message,attempts,created_at,updated_at
     FROM ai_jobs WHERE id=$1 AND tenant_id=$2 AND user_id=$3`,
    [jobId, tenantId, userId],
  );
  return result.rowCount ? mapJob(result.rows[0]) : null;
}

async function claimJob(): Promise<any | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const claimed = await client.query(
      `SELECT id,tenant_id,user_id,prompt,attempts,max_attempts
       FROM ai_jobs
       WHERE ((status='queued' AND next_attempt_at <= now())
          OR (status='running' AND locked_until < now()))
       ORDER BY created_at
       FOR UPDATE SKIP LOCKED LIMIT 1`,
    );
    if (!claimed.rowCount) {
      await client.query('COMMIT');
      return null;
    }
    const row = claimed.rows[0];
    await client.query(
      `UPDATE ai_jobs SET status='running', attempts=attempts+1,
       locked_until=now()+interval '3 minutes', updated_at=now() WHERE id=$1`,
      [row.id],
    );
    await client.query('COMMIT');
    // The monotonically increasing attempt number is also a fencing token.
    // A worker whose lease expired cannot mutate a later worker's attempt.
    return { ...row, attempts: Number(row.attempts) + 1 };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}


/**
 * Attempt-number fencing is shared by every worker mutation. The attempt is
 * incremented atomically when a lease is claimed; stale workers must affect
 * zero rows after a later worker has reclaimed the job.
 */
export async function heartbeatAiJobAttempt(jobId: string, attempt: number): Promise<boolean> {
  const result = await pool.query(
    "UPDATE ai_jobs SET locked_until=now()+interval '3 minutes',updated_at=now() WHERE id=$1 AND status='running' AND attempts=$2",
    [jobId, attempt],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function completeAiJobAttempt(
  jobId: string,
  attempt: number,
  value: Awaited<ReturnType<typeof runAiCopilot>>,
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE ai_jobs SET status='succeeded',result=$3::jsonb,error_message=NULL,
     locked_until=NULL,completed_at=now(),updated_at=now()
     WHERE id=$1 AND status='running' AND attempts=$2`,
    [jobId, attempt, JSON.stringify(value)],
  );
  return (result.rowCount ?? 0) > 0;
}

export async function failAiJobAttempt(
  jobId: string,
  attempt: number,
  message: string,
  terminal: boolean,
  delaySeconds: number,
): Promise<boolean> {
  const result = await pool.query(
    `UPDATE ai_jobs SET status=$3,error_message=$4,locked_until=NULL,
     next_attempt_at=now()+($5::text || ' seconds')::interval,
     completed_at=CASE WHEN $3='failed' THEN now() ELSE NULL END,updated_at=now()
     WHERE id=$1 AND status='running' AND attempts=$2`,
    [jobId, attempt, terminal ? 'failed' : 'queued', message, delaySeconds],
  );
  return (result.rowCount ?? 0) > 0;
}

function safeError(err: unknown): string {
  const message = err instanceof Error ? err.message : 'AI provider request failed.';
  return message.replace(/(key|token|authorization|secret)[=: ]+[^\\s,;]+/gi, '$1=[redacted]').slice(0, 500);
}

async function deliverWebhook(job: any, payload: unknown): Promise<void> {
  const url = process.env.AI_JOB_WEBHOOK_URL?.trim();
  const secret = process.env.AI_JOB_WEBHOOK_SECRET?.trim();
  if (!url || !secret) return;
  // The destination is deployment-controlled, never supplied by an end user.
  const destination = new URL(url);
  if (destination.protocol !== 'https:') throw new Error('AI_JOB_WEBHOOK_URL must use HTTPS.');
  const body = JSON.stringify({ event: 'ai.job.completed', jobId: job.id, tenantId: job.tenant_id, payload });
  const signature = createHmac('sha256', secret).update(body).digest('hex');
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);
  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-meridian-signature': `sha256=${signature}` },
      body,
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Webhook returned HTTP ${response.status}`);
    await pool.query('UPDATE ai_jobs SET webhook_delivered_at=now() WHERE id=$1 AND status=\'succeeded\'', [job.id]);
  } finally {
    clearTimeout(timer);
  }
}

async function processOne(): Promise<boolean> {
  const job = await claimJob();
  if (!job) return false;
  const heartbeat = setInterval(() => {
    void heartbeatAiJobAttempt(job.id, job.attempts)
      .catch((err) => console.warn('AI job lease heartbeat failed:', safeError(err)));
  }, 30_000);
  try {
    const result = await runAiCopilot(job.prompt, job.tenant_id);
    const completed = await completeAiJobAttempt(job.id, job.attempts, result);
    // A newer worker may have reclaimed this job after our lease expired.
    // Do not overwrite its state or emit a stale completion webhook.
    if (completed) {
      try { await deliverWebhook(job, result); }
      catch (err) { console.warn('AI job webhook delivery failed:', safeError(err)); }
    }
  } catch (err) {
    const message = safeError(err);
    const terminal = job.attempts >= Number(job.max_attempts);
    const delaySeconds = Math.min(300, 5 * (2 ** Math.max(0, job.attempts - 1)));
    await failAiJobAttempt(job.id, job.attempts, message, terminal, delaySeconds);
  } finally {
    clearInterval(heartbeat);
  }
  return true;
}

async function workerLoop(): Promise<void> {
  while (!stopping) {
    try {
      const didWork = await processOne();
      if (!didWork) await new Promise((resolve) => setTimeout(resolve, 1_000));
    } catch (err) {
      console.error('AI job worker iteration failed:', safeError(err));
      await new Promise((resolve) => setTimeout(resolve, 3_000));
    }
  }
}

export async function startAiJobWorker(): Promise<void> {
  if (workerStarted) return;
  workerStarted = true;
  stopping = false;
  try {
    await ensureSchema();
    void workerLoop();
    console.info('AI job worker started (PostgreSQL-backed, SKIP LOCKED).');
  } catch (err) {
    workerStarted = false;
    console.warn('AI job worker not started; database unavailable:', safeError(err));
  }
}

export async function stopAiJobWorker(): Promise<void> {
  stopping = true;
  workerStarted = false;
}

export function verifyWebhookSignature(rawBody: string, header: string | undefined): boolean {
  const secret = process.env.AI_JOB_WEBHOOK_SECRET?.trim();
  if (!secret || !header?.startsWith('sha256=')) return false;
  const expected = Buffer.from(createHmac('sha256', secret).update(rawBody).digest('hex'));
  const supplied = Buffer.from(header.slice(7));
  return expected.length === supplied.length && timingSafeEqual(expected, supplied);
}
