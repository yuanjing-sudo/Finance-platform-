# Meridian AI Gateway

## What this adds

The gateway separates user-facing chat requests from inference execution:

1. The authenticated client submits a prompt to `POST /api/ai/jobs`.
2. The API validates the payload and persists a tenant/user-scoped job in PostgreSQL.
3. A worker claims jobs with `FOR UPDATE SKIP LOCKED`, allowing multiple server replicas without double-claiming a job.
4. The worker calls the existing tool-grounded Copilot engine (`runCopilotQuery`).
5. The client polls `GET /api/ai/jobs/:id` until the job succeeds or fails.
6. Optionally, the worker sends a signed completion webhook to a deployment-configured destination.

## Important provider and billing facts

This gateway is an orchestration layer, not a source of free model inference. The provider registry currently registers Gemini as the only production Copilot adapter. It selects the provider through `AI_PROVIDER` (default `gemini`) and checks configuration before claiming a job. The current Copilot engine therefore still requires an eligible Gemini credential/quota. The registry is an extension point, not a claim that ChatGPT or DeepSeek web sessions are already supported. ChatGPT or DeepSeek browser sessions and Temporary Chats are not supported programmatic providers. Do not automate extraction from consumer chat websites.

Provider implementations should conform to a server-side adapter contract and be selected by server configuration. Never place provider credentials in browser code, commit them, or accept provider URLs/credentials from user requests. Free hosted inference can be added only where the provider publishes an official API and a current free allowance.

## Environment

- `AI_JOB_WEBHOOK_URL` (optional): deployment-controlled HTTPS endpoint to receive completion events.
- `AI_JOB_WEBHOOK_SECRET` (optional): shared secret used to HMAC-SHA256 sign the raw JSON body. Receiver verifies the `x-meridian-signature: sha256=<hex>` header.
- `AI_PROVIDER`: registered provider identifier; currently `gemini` only.
- `GEMINI_API_KEY`: existing credential required by the current Copilot engine.

Webhook delivery is best-effort and does not affect job completion. It is attempted once; consumers should be idempotent. Do not configure a webhook URL supplied by an end user.

## API

### Submit

`POST /api/ai/jobs`

Requires a Firebase bearer token.

```json
{
  "message": "Explain the largest portfolio concentration risks.",
  "idempotencyKey": "client-generated-unique-key"
}
```

Returns HTTP 202 with `jobId`, `status`, and `statusUrl`.

### Poll

`GET /api/ai/jobs/:id`

Requires the same authenticated user and tenant. A job ID cannot be used to read another user's or tenant's job.

Statuses: `queued`, `running`, `succeeded`, `failed`. Successful results contain the Copilot `answer`, `toolTrace`, and `generatedAt`.

## Operational notes

- Jobs are persisted in PostgreSQL; the table and indexes are created idempotently on first queue use.
- The worker uses row-level locking and stale-lease recovery.
- Failed jobs retry up to three times with bounded exponential backoff.
- Prompts are bounded to 6,000 characters; avoid sending credentials or unnecessary personal financial information.
- The existing synchronous `POST /api/ai/copilot` endpoint remains available for backwards compatibility.
- This worker currently processes one job at a time per application instance. Scale horizontally by deploying multiple instances; PostgreSQL row locking coordinates claims.
