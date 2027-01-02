import 'dotenv/config';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { eq, lt } from 'drizzle-orm';
import { db, pool } from '../src/db/index.ts';
import { rateLimits, researchExperiments, researchModels } from '../src/db/schema.ts';
import {
  cancelPaperOrderPg,
  cleanupTestTenant,
  createIsolatedTestTenant,
  getTenantPortfolioState,
  listAuditLogs,
  placePaperOrderPg,
} from '../src/db/repository.ts';
import { checkDbRateLimit } from '../src/db/rateLimiter.ts';
import {
  choleskyDecompose,
  computeCorrelatedMonteCarlo,
  computeSecurityFactorHac,
  runHacFactorRegression,
} from '../server/engines/factorEconometricsEngine.ts';
import {
  ensurePitReferenceSeeded,
  queryCorporateActions,
  queryDelistedSecurities,
  queryPitFundamentals,
} from '../server/data/pitDataService.ts';
import { getSecurityByTicker } from '../server/engines/quantEngine.ts';
import { enqueueAiJob, heartbeatAiJobAttempt, completeAiJobAttempt, failAiJobAttempt } from '../server/engines/aiJobQueue.ts';
import { ExperimentRecorderError, recordExperimentRun } from '../server/quant/experimentRecorder.ts';

async function main() {
  const runTag = crypto.randomBytes(4).toString('hex');
  const tenantA = `ten-test-a-${runTag}`;
  const tenantB = `ten-test-b-${runTag}`;
  const userA = `usr-test-a-${runTag}`;
  const userB = `usr-test-b-${runTag}`;

  console.log(`\n[DB Integration Tests] Run tag: ${runTag}`);

  try {
    // 1. Verify migrated schema against real Cloud SQL PostgreSQL
    const tableRes = await pool.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.tables WHERE table_schema = 'public' ORDER BY table_name;`,
    );
    const tables = new Set(tableRes.rows.map((r) => r.table_name));
    const expected = [
      'alerts',
      'audit_logs',
      'backtests',
      'market_bars',
      'fundamental_observations',
      'corporate_actions',
      'delisted_securities',
      'orders',
      'pit_fundamentals',
      'portfolios',
      'positions',
      'rate_limits',
      'research_experiments',
      'quant_research_experiments',
      'quant_research_experiment_runs',
      'quantitative_research_experiments',
      'research_models',
      'saved_screens',
      'tenants',
      'trade_journal',
      'users',
      'watchlists',
    ];
    for (const t of expected) {
      assert.ok(tables.has(t), `Missing migrated table: ${t}`);
    }
    console.log(`✓ Migration check passed (${expected.length} tables verified on real PostgreSQL).`);

    // 2. Provision two isolated tenants with known cash & shares
    const nvda = getSecurityByTicker('NVDA');
    assert.ok(nvda && nvda.price > 0, 'NVDA seed must exist');
    const unitPrice = nvda.price;

    // Give Tenant A enough cash for strictly 2 orders of 10 shares (cash = 2.4 * 10 * price)
    const buyQty = 10;
    const initialCashA = Number((buyQty * unitPrice * 2.4).toFixed(2));
    await createIsolatedTestTenant({
      tenantId: tenantA,
      userId: userA,
      email: `a-${runTag}@example.test`,
      displayName: 'Test Desk A',
      initialCash: initialCashA,
      positionsOverride: [
        { id: 'pos-nvda', ticker: 'NVDA', shares: 100, avgEntry: unitPrice * 0.9, stopLevel: unitPrice * 0.8, strategyTag: 'Test' },
      ],
    });
    await createIsolatedTestTenant({
      tenantId: tenantB,
      userId: userB,
      email: `b-${runTag}@example.test`,
      displayName: 'Test Desk B',
      initialCash: 50000,
      positionsOverride: [
        { id: 'pos-msft', ticker: 'MSFT', shares: 10, avgEntry: 400, stopLevel: 380, strategyTag: 'Test' },
      ],
    });

    // 2a. Verify immutable experiment runs, idempotency, integrity hashes and tenant isolation.
    const experimentInsert = await pool.query(
      `INSERT INTO quant_research_experiments (tenant_id, name, description, tags_json, created_by)
       VALUES ($1, $2, $3, $4::jsonb, $5) RETURNING id`,
      [tenantA, `run-ledger-${runTag}`, 'Database integration fixture', JSON.stringify(['integration']), userA],
    );
    const experimentId = String(experimentInsert.rows[0].id);
    const runInput = {
      tenantId: tenantA,
      experimentId,
      userId: userA,
      runKey: `run-${runTag}-001`,
      status: 'COMPLETED' as const,
      startedAt: '2027-01-02T00:00:00.000Z',
      finishedAt: '2027-01-02T00:01:00.000Z',
      codeRevision: 'abcdef1234567',
      dataFingerprints: [{ datasetId: 'ci-fixture', source: 'synthetic', sha256: 'a'.repeat(64), asOf: '2027-01-01T00:00:00.000Z', recordCount: 30 }],
      parameters: { lookback: 20 },
      metrics: { sharpe: 0.5, returnPct: 0.12 },
      artifacts: [],
      warnings: [],
      tags: ['integration'],
      summary: 'Immutable recorder database fixture',
    };
    const recorded = await recordExperimentRun(runInput);
    assert.equal(recorded.integrityStatus, 'VERIFIED');
    assert.equal(recorded.idempotentReplay, false);
    const replay = await recordExperimentRun(runInput);
    assert.equal(replay.idempotentReplay, true, 'Identical run keys and payloads must replay idempotently.');
    await assert.rejects(
      () => recordExperimentRun({ ...runInput, metrics: { sharpe: 0.51, returnPct: 0.12 } }),
      (error) => error instanceof ExperimentRecorderError && error.statusCode === 409,
      'Reusing a run key with changed metrics must be rejected.',
    );
    const runId = String(recorded.run.id);
    await assert.rejects(
      () => pool.query('UPDATE quant_research_experiment_runs SET summary = $1 WHERE id = $2', ['tampered', runId]),
      /append-only/,
      'Terminal run rows must reject direct mutation.',
    );
    const crossTenant = await pool.query(
      'SELECT id FROM quant_research_experiments WHERE tenant_id = $1 AND id = $2',
      [tenantB, experimentId],
    );
    assert.equal(crossTenant.rowCount, 0, 'Experiment definitions must remain tenant-isolated.');
    console.log('✓ Immutable experiment recorder passed (verified hashes, idempotent replay, tamper rejection and tenant isolation).');

    const archiveInsert = await pool.query(
      `INSERT INTO quantitative_research_experiments
        (tenant_id,created_by,experiment_type,engine_version,input_sha256,candidate_family_sha256,source_dataset_ids,input_json,result_json,compute_budget_json)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8::jsonb,$9::jsonb,$10::jsonb) RETURNING id`,
      [tenantA,userA,'nested_portfolio_research','integration-v1','c'.repeat(64),'d'.repeat(64),
       JSON.stringify(['dataset-fixture']),JSON.stringify({datasetId:'dataset-fixture'}),
       JSON.stringify({status:'COMPLETED'}),JSON.stringify({fits:3})],
    );
    assert.equal(archiveInsert.rowCount, 1, 'Nested research archive must persist a fingerprinted result.');
    const archiveId = String(archiveInsert.rows[0].id);
    await assert.rejects(
      () => pool.query('UPDATE quantitative_research_experiments SET result_json = $1::jsonb WHERE id = $2', [JSON.stringify({tampered:true}),archiveId]),
      /append-only/,
      'Immutable nested research archives must reject mutation.',
    );
    const archiveCrossTenant = await pool.query(
      'SELECT id FROM quantitative_research_experiments WHERE tenant_id = $1 AND id = $2',
      [tenantB,archiveId],
    );
    assert.equal(archiveCrossTenant.rowCount, 0, 'Nested research archives must remain tenant-isolated.');
    console.log('✓ Nested research archive passed (fingerprint persistence, append-only protection and tenant isolation).');

    // 2a. Verify stale AI workers cannot mutate a job reclaimed by a later attempt.
    const fencedJob = await enqueueAiJob({
      tenantId: tenantA,
      userId: userA,
      prompt: 'integration-only lease fencing fixture',
      idempotencyKey: `lease-fencing-${runTag}`,
    });
    await pool.query(
      "UPDATE ai_jobs SET status='running',attempts=1,locked_until=now()-interval '1 second' WHERE id=$1",
      [fencedJob.id],
    );
    const reclaimed = await pool.query(
      "UPDATE ai_jobs SET attempts=2,locked_until=now()+interval '3 minutes',updated_at=now() WHERE id=$1 AND status='running' AND locked_until < now()",
      [fencedJob.id],
    );
    assert.equal(reclaimed.rowCount, 1, 'A second worker should reclaim the expired lease as attempt 2.');
    assert.equal(await heartbeatAiJobAttempt(fencedJob.id, 1), false, 'Stale attempt 1 must not extend attempt 2 lease.');
    assert.equal(await completeAiJobAttempt(fencedJob.id, 1, { stale: true } as any), false, 'Stale attempt 1 must not complete attempt 2.');
    assert.equal(await failAiJobAttempt(fencedJob.id, 1, 'stale failure', true, 0), false, 'Stale attempt 1 must not fail attempt 2.');
    const stillOwned = await pool.query(
      'SELECT status,attempts,result FROM ai_jobs WHERE id=$1',
      [fencedJob.id],
    );
    assert.equal(stillOwned.rows[0]?.status, 'running');
    assert.equal(Number(stillOwned.rows[0]?.attempts), 2);
    assert.equal(stillOwned.rows[0]?.result, null, 'Stale completion must not write a result.');
    assert.equal(await completeAiJobAttempt(fencedJob.id, 2, { current: true } as any), true, 'Current attempt 2 should complete successfully.');
    const completedFence = await pool.query(
      'SELECT status,attempts,result FROM ai_jobs WHERE id=$1',
      [fencedJob.id],
    );
    assert.equal(completedFence.rows[0]?.status, 'succeeded');
    assert.equal(Number(completedFence.rows[0]?.attempts), 2);
    assert.deepEqual(completedFence.rows[0]?.result, { current: true });
    console.log('✓ AI job lease fencing passed (stale heartbeat/completion/failure rejected; current attempt accepted).');

    // 2b. Verify new research registries are durable and tenant-isolated.
    const modelTemplate = {
      modelKey: 'integration-fixture-model',
      version: '1.0.0',
      family: 'linear',
      task: 'binary_classification',
      datasetId: 'integration-fixture-dataset',
      codeHash: 'a'.repeat(40),
      featureSchemaHash: 'b'.repeat(40),
      randomSeed: 17,
      parameters: {},
      metrics: { oosSharpe: 0.8 },
      governance: { eligibleForPaper: false },
      governanceScore: 0.2,
      proposedWeightPct: 0,
      stage: 'RESEARCH',
      status: 'CANDIDATE',
    };
    await db.insert(researchModels).values([
      { id: crypto.randomUUID(), tenantId: tenantA, createdByUserId: userA, ...modelTemplate },
      { id: crypto.randomUUID(), tenantId: tenantB, createdByUserId: userB, ...modelTemplate },
    ]);
    await db.insert(researchExperiments).values([
      { id: crypto.randomUUID(), tenantId: tenantA, experimentFamily: 'integration-fixture', datasetId: 'dataset-a', codeHash: 'c'.repeat(40), createdByUserId: userA },
      { id: crypto.randomUUID(), tenantId: tenantB, experimentFamily: 'integration-fixture', datasetId: 'dataset-b', codeHash: 'd'.repeat(40), createdByUserId: userB },
    ]);
    const registryA = await db.select().from(researchModels).where(eq(researchModels.tenantId, tenantA));
    const registryB = await db.select().from(researchModels).where(eq(researchModels.tenantId, tenantB));
    const experimentsA = await db.select().from(researchExperiments).where(eq(researchExperiments.tenantId, tenantA));
    const experimentsB = await db.select().from(researchExperiments).where(eq(researchExperiments.tenantId, tenantB));
    assert.equal(registryA.length, 1, 'Tenant A should only see its model registry entry');
    assert.equal(registryB.length, 1, 'Tenant B should only see its model registry entry');
    assert.equal(experimentsA[0]?.datasetId, 'dataset-a', 'Tenant A experiment lineage must remain isolated');
    assert.equal(experimentsB[0]?.datasetId, 'dataset-b', 'Tenant B experiment lineage must remain isolated');
    console.log('✓ Model registry and experiment ledger tenant isolation passed.');

    // 3. Concurrent BUY race condition test (5 simultaneous buys, cash only covers 2!)
    const buyAttempts = Array.from({ length: 5 }, (_, idx) =>
      placePaperOrderPg({
        tenantId: tenantA,
        userId: userA,
        userEmail: `a-${runTag}@example.test`,
        userRole: 'trader',
        ticker: 'NVDA',
        side: 'BUY',
        orderType: 'MARKET',
        quantity: buyQty,
        notes: `Concurrent buy #${idx}`,
      }),
    );
    const buyResults = await Promise.allSettled(buyAttempts);
    const buyOk = buyResults.filter((r) => r.status === 'fulfilled');
    const buyFail = buyResults.filter((r) => r.status === 'rejected');
    assert.equal(buyOk.length, 2, `Expected strictly 2 concurrent buys to fill, got ${buyOk.length}`);
    assert.equal(buyFail.length, 3, `Expected 3 concurrent buys to be rejected for cash, got ${buyFail.length}`);

    const afterBuys = await getTenantPortfolioState(tenantA);
    assert.ok(afterBuys.cash >= 0, `Cash must NEVER go negative (got ${afterBuys.cash})`);
    const nvdaPosAfterBuy = afterBuys.positions.find((p) => p.ticker === 'NVDA');
    assert.equal(nvdaPosAfterBuy?.shares, 120, 'Expected 100 + 20 = 120 NVDA shares after 2 concurrent fills');
    console.log('✓ Concurrent BUY row-lock protection passed (2/5 filled, 3 rejected, cash >= 0).');

    // 4. Concurrent SELL race condition test (5 simultaneous sells of 65 shares, only 120 available -> strictly 1 succeeds!)
    const sellAttempts = Array.from({ length: 5 }, (_, idx) =>
      placePaperOrderPg({
        tenantId: tenantA,
        userId: userA,
        userEmail: `a-${runTag}@example.test`,
        userRole: 'trader',
        ticker: 'NVDA',
        side: 'SELL',
        orderType: 'MARKET',
        quantity: 65,
        notes: `Concurrent sell #${idx}`,
      }),
    );
    const sellResults = await Promise.allSettled(sellAttempts);
    const sellOk = sellResults.filter((r) => r.status === 'fulfilled');
    assert.equal(sellOk.length, 1, `Expected strictly 1 concurrent sell of 65 out of 120 shares to fill, got ${sellOk.length}`);

    const afterSells = await getTenantPortfolioState(tenantA);
    const nvdaPosAfterSell = afterSells.positions.find((p) => p.ticker === 'NVDA');
    assert.equal(nvdaPosAfterSell?.shares, 55, 'Expected 120 - 65 = 55 shares remaining');
    console.log('✓ Concurrent SELL row-lock protection passed (1/5 filled, 4 rejected, shares = 55).');

    // 5. Strict tenant isolation test
    const openOrdA = await placePaperOrderPg({
      tenantId: tenantA,
      userId: userA,
      userEmail: `a-${runTag}@example.test`,
      userRole: 'trader',
      ticker: 'NVDA',
      side: 'BUY',
      orderType: 'LIMIT',
      limitPrice: 1.0, // stays OPEN
      quantity: 1,
    });
    assert.equal(openOrdA.order.status, 'OPEN');

    const stateB = await getTenantPortfolioState(tenantB);
    assert.ok(!stateB.orders.some((o) => o.id === openOrdA.order.id), 'Tenant B must NOT see Tenant A orders');

    let crossCancelRejected = false;
    try {
      await cancelPaperOrderPg({
        tenantId: tenantB,
        orderId: openOrdA.order.id,
        userId: userB,
        userEmail: `b-${runTag}@example.test`,
        userRole: 'trader',
      });
    } catch {
      crossCancelRejected = true;
    }
    assert.ok(crossCancelRejected, 'Tenant B must NOT be able to cancel Tenant A open order');
    console.log('✓ Tenant isolation verified (cross-tenant read & cancel blocked).');

    // 6. Audit trail verification
    const auditA = await listAuditLogs({ tenantId: tenantA, includeAllTenants: false, limit: 20 });
    assert.ok(auditA.length >= 4, `Expected >= 4 audit entries for Tenant A, got ${auditA.length}`);
    assert.ok(auditA.every((a) => a.tenantId === tenantA), 'Audit query leaked another tenant');
    console.log(`✓ Transactional audit trail verified (${auditA.length} isolated events for Tenant A).`);

    // 7. Distributed PostgreSQL rate limiter concurrency burst test
    const bucket = `test-rl-${runTag}`;
    const rlHits = await Promise.all(
      Array.from({ length: 8 }, () => checkDbRateLimit(bucket, 5, 60)),
    );
    const allowedCount = rlHits.filter((h) => h.allowed).length;
    const blockedCount = rlHits.filter((h) => !h.allowed).length;
    assert.equal(allowedCount, 5, `Expected strictly 5 allowed under concurrent burst, got ${allowedCount}`);
    assert.equal(blockedCount, 3, `Expected strictly 3 blocked under concurrent burst, got ${blockedCount}`);
    await db.delete(rateLimits).where(lt(rateLimits.expiresAt, new Date(Date.now() + 120_000)));
    console.log('✓ Distributed PostgreSQL rate limiter passed concurrent burst (5 allowed / 3 blocked).');

    // 8. Newey-West HAC econometrics check
    const hacNvda = computeSecurityFactorHac('NVDA');
    assert.ok(hacNvda && hacNvda.observations > 50, 'HAC regression needs > 50 observations');
    assert.ok(hacNvda.coefficients.every((c) => Number.isFinite(c.seHac) && c.seHac > 0), 'HAC SE must be positive finite');

    // Synthetic autocorrelated residual series: HAC SE should strictly exceed OLS SE
    const n = 240;
    const xSeries: number[] = [];
    const eSeries: number[] = [];
    let ePrev = 0;
    for (let i = 0; i < n; i++) {
      xSeries.push(Math.sin(i * 0.17) + Math.cos(i * 0.05));
      ePrev = 0.78 * ePrev + Math.sin(i * 0.43) * 0.4;
      eSeries.push(ePrev);
    }
    const synRes = runHacFactorRegression(
      xSeries.map((x, i) => 0.01 + 1.2 * x + eSeries[i]),
      xSeries.map((x) => [1, x]),
      [
        { factor: 'ALPHA', label: 'Alpha' },
        { factor: 'X', label: 'X' },
      ],
      6,
    );
    assert.ok(
      synRes.coefficients[1].seHac > synRes.coefficients[1].seOls,
      `Expected HAC SE (${synRes.coefficients[1].seHac}) > OLS SE (${synRes.coefficients[1].seOls}) under positive autocorrelation`,
    );
    console.log(
      `✓ Newey-West HAC verified (NVDA DW=${hacNvda.durbinWatson}, synthetic HAC/OLS SE ratio=${synRes.coefficients[1].seInflationRatio}x).`,
    );

    // 9. Cholesky decomposition & multivariate correlated Monte Carlo verification
    const testCov = [
      [0.04, 0.025],
      [0.025, 0.09],
    ];
    const { L } = choleskyDecompose(testCov);
    const recon01 = L[0][0] * L[1][0] + L[0][1] * L[1][1];
    assert.ok(Math.abs(recon01 - 0.025) < 1e-8, `Cholesky L*L^T mismatch: ${recon01}`);

    const mc = computeCorrelatedMonteCarlo(afterSells.cash, afterSells.positions, { horizonDays: 42, paths: 800 });
    assert.ok(mc.fanSeries.length >= 10, 'Correlated MC must produce fan checkpoints');
    assert.ok(mc.correlated.var95Pct >= 0 && Number.isFinite(mc.correlated.cvar95Pct), 'VaR/CVaR must be valid');
    console.log(
      `✓ Cholesky multivariate MC verified (Correlated VaR95=${mc.correlated.var95Pct}%, Independent VaR95=${mc.independentBaseline.var95Pct}%, tail penalty=${mc.correlationTailPenaltyPct} pts).`,
    );

    // 10. PIT fundamentals look-ahead guard, corporate actions & delisted archive
    await ensurePitReferenceSeeded(true);
    const preRestate = await queryPitFundamentals({ ticker: 'NVDA', asOfDate: '2025-07-01' });
    const postRestate = await queryPitFundamentals({ ticker: 'NVDA', asOfDate: '2025-10-01' });
    const q1Pre = preRestate.rows.find((r) => r.fiscalPeriod === 'FY2026 Q1');
    const q1Post = postRestate.rows.find((r) => r.fiscalPeriod === 'FY2026 Q1');
    assert.equal(q1Pre?.revisionNumber, 1, 'As-of 2025-07-01 must return initial rev 1 (no look-ahead)');
    assert.equal(q1Post?.revisionNumber, 2, 'As-of 2025-10-01 must return restated rev 2');

    const delisted = await queryDelistedSecurities();
    assert.ok(delisted.some((d) => d.ticker === 'SIVB'), 'Delisted archive must include SIVB');
    const actions = await queryCorporateActions('NVDA');
    assert.ok(actions.length > 0, 'Corporate actions ledger must return NVDA split history');
    console.log(
      `✓ PIT look-ahead guard, corporate actions (${actions.length} NVDA rows) & delisted archive (${delisted.length} tickers) verified.`,
    );

    console.log('\nALL REAL POSTGRESQL INTEGRATION & CONCURRENCY TESTS PASSED.\n');
  } finally {
    await cleanupTestTenant(tenantA).catch(() => {});
    await cleanupTestTenant(tenantB).catch(() => {});
    await pool.end();
  }
}

main().catch((err) => {
  console.error('Integration test failed:', err);
  process.exit(1);
});
