import assert from 'node:assert/strict';
import { getSecurityUniverse, getMarketRegime, runDataQualityChecks } from '../server/engines/quantEngine.ts';
import { runEventDrivenBacktest } from '../server/engines/backtestEngine.ts';
import { computePortfolioAnalytics } from '../server/engines/portfolioEngine.ts';
import { buildFilingsAndOwnership, buildOptionsChain } from '../server/engines/optionsAndFilingsEngine.ts';
import { buildTechnicalDeepDive } from '../server/engines/technicalLibrary.ts';
import { computePortfolioStress } from '../server/engines/riskStressEngine.ts';
import { buildStructuredResearchReport } from '../server/engines/researchReportEngine.ts';
import { getPublicReferencePortfolio } from '../server/store.ts';

function runTests() {
  console.log('Running Meridian Terminal Quant & Integrity Tests...');

  // 1. Setup scoring bounds & explainability decomposition across expanded universe
  const universe = getSecurityUniverse();
  assert.ok(universe.length >= 35, `Expected expanded universe >= 35 securities, got ${universe.length}`);
  for (const s of universe) {
    assert.ok(s.setup.total >= 0 && s.setup.total <= 100, `Setup score out of range for ${s.ticker}`);
    assert.equal(s.setup.components.length, 7, `Setup score must have 7 explainable components for ${s.ticker}`);
    const sum = s.setup.components.reduce((acc, c) => acc + c.score, 0);
    assert.equal(sum, s.setup.rawSubtotal, `Component sum mismatch for ${s.ticker}`);
    assert.equal(s.signals.length, 13, `Expected 13 modular quant signals for ${s.ticker}`);
    for (const b of s.bars) {
      assert.ok(b.high >= b.low && b.low > 0, `Impossible OHLC bar for ${s.ticker} on ${b.time}`);
    }
  }

  // 2. Anti-chase penalty check: parabolic extended names penalized vs VCP bases
  const crdo = universe.find((s) => s.ticker === 'CRDO')!;
  const ionq = universe.find((s) => s.ticker === 'IONQ')!;
  assert.ok(ionq.setup.penalties.length > 0, 'IONQ should receive parabolic/valuation/dilution penalties');
  assert.ok(crdo.setup.total > ionq.setup.total, 'VCP leader CRDO should outscore extended/high-dilution IONQ');

  // 3. Market Regime Engine check
  const regime = getMarketRegime();
  assert.ok(regime.regimeScore >= 0 && regime.regimeScore <= 100);
  assert.ok(regime.breadth.pctAbove50d > 0 && regime.breadth.pctAbove50d <= 100);

  // 4. Data Quality & Syndication Dedup check
  const checks = runDataQualityChecks();
  assert.ok(checks.length >= 4, 'Expected all major data domains in the quality report');
  assert.ok(checks.every((c) => c.checks.every((x) => x.passed) || c.status === 'Warning'), 'Any failed provenance / coverage check must be surfaced as a Warning');
  assert.ok(checks.some((c) => c.dataset === 'Fundamentals & Quarterly Filings' && c.status === 'Warning'), 'Simulated seed fundamentals must never be labeled Verified');
  assert.ok(checks.some((c) => c.dataset === 'Catalyst & Event Calendar' && c.status === 'Warning'), 'Reference catalysts must never be labeled Verified live data');

  // 5. Backtest integrity & OOS split check
  const bt = runEventDrivenBacktest({
    name: 'Integrity Test',
    minSetupScore: 60,
    minRelVolume: 0.9,
    minRs3m: 0,
    requireBullishTrend: true,
    holdingPeriodDays: 20,
    stopLossPct: 8,
    takeProfitPct: 18,
    transactionCostBps: 5,
    slippageBps: 8,
    trainSplitPct: 65,
    maxPositions: 5,
  });
  assert.ok(bt.equityCurve.some((e) => e.sample === 'In-Sample'), 'Backtest must include In-Sample period');
  assert.ok(bt.equityCurve.some((e) => e.sample === 'Out-of-Sample'), 'Backtest must include Out-of-Sample period');
  assert.ok(bt.integrityChecks.some((c) => c.includes('Look-Ahead Bias')), 'Backtest must record look-ahead guard');

  // 6. Portfolio Hidden Concentration detector check
  const st = getPublicReferencePortfolio();
  const port = computePortfolioAnalytics(st.cash, st.positions, st.journal);
  assert.ok(
    port.hiddenConcentrationAlerts.some((a) => a.theme.includes('AI')),
    'Portfolio engine should detect common AI Infrastructure factor concentration'
  );
  assert.equal(port.correlationMatrix.tickers.length, port.correlationMatrix.values.length);
  assert.ok(port.maxDrawdownPct <= 0, 'Portfolio drawdown must be computed as a non-positive historical NAV drawdown');
  assert.ok(Number.isFinite(port.annualizedVolPct) && Number.isFinite(port.sharpeEstimate), 'Portfolio risk statistics must be finite');
  assert.ok((port.analyticsWarnings ?? []).length > 0, 'Portfolio risk statistics must disclose data-quality limitations');
  assert.ok(port.factorExposure.every((factor) => factor.score >= 0 && factor.score <= 100), 'Portfolio factor exposures must be data-derived and bounded');

  // 7. Black-Scholes Options Surface checks
  const opt = buildOptionsChain('CRDO');
  assert.ok(opt, 'Options chain should exist for CRDO');
  assert.equal(opt.expirations.length, 4, 'Expected 4 expirations');
  assert.equal(opt.termStructure.length, 4, 'Expected 4 term structure points');
  for (const exp of opt.expirations) {
    assert.ok(exp.maxPainStrike > 0, 'Max pain strike must be positive');
    assert.ok(exp.putCallOiRatio > 0, 'Put/Call OI ratio must be positive');
    assert.ok(Number.isFinite(exp.netGexM), 'Net dealer GEX must be finite');
    assert.ok(exp.calls.length > 0 && exp.puts.length === exp.calls.length, 'Calls and puts must align');
  }

  // 8. SEC Filings, Segments, Ownership & Earnings checks
  const filings = buildFilingsAndOwnership('NVDA');
  assert.ok(filings, 'Filings payload should exist for NVDA');
  assert.ok(filings.filings.length >= 4, 'Expected at least 4 SEC filings');
  assert.ok(filings.segments.length >= 3, 'Expected segment revenue breakdown');
  assert.equal(filings.earningsHistory.length, 8, 'Expected 8 quarters of earnings history');

  // 9. Technical Deep Dive (Volume Profile & Volatility Cone monotonicity)
  const tech = buildTechnicalDeepDive('AVGO');
  assert.ok(tech, 'Technical deep dive should exist for AVGO');
  assert.equal(tech.volumeProfile.buckets.length, 22, 'Expected 22 volume profile buckets');
  assert.ok(tech.volumeProfile.valueAreaLow <= tech.volumeProfile.poc, 'VAL must be <= POC');
  assert.ok(tech.volumeProfile.poc <= tech.volumeProfile.valueAreaHigh, 'POC must be <= VAH');
  for (const pt of tech.volatilityCone) {
    assert.ok(pt.p10 <= pt.median && pt.median <= pt.p90, `Volatility cone percentiles must be monotonic for ${pt.window}`);
  }

  // 10. Stress Testing, VaR & Monte Carlo Fan Ordering
  const stress = computePortfolioStress(st.cash, st.positions, st.journal);
  assert.ok(stress.effectiveNumPositions > 0, 'Effective N positions must be positive');
  assert.ok(stress.var99Dollar >= stress.var95Dollar, '99% VaR must be >= 95% VaR');
  assert.ok(stress.scenarios.length >= 5, 'Expected at least 5 macro stress scenarios');
  assert.equal(stress.monteCarlo.pathsCount, 1000, 'Expected 1000 Monte Carlo paths');
  for (const pt of stress.monteCarlo.fan) {
    assert.ok(
      pt.p5 <= pt.p25 && pt.p25 <= pt.p50 && pt.p50 <= pt.p75 && pt.p75 <= pt.p95,
      `Monte Carlo fan percentiles out of order at day ${pt.day}`
    );
  }

  // 11. Structured 11-Section Research Report
  const memo = buildStructuredResearchReport('MRVL');
  assert.ok(memo, 'Research report should generate for expanded universe ticker MRVL');
  assert.equal(memo.sections.length, 11, 'Expected 11 structured sections');
  assert.ok(memo.markdown.includes('# Meridian Terminal'), 'Markdown export must include report header');

  console.log(`✓ All tests passed across ${universe.length} securities, options, filings, technicals, stress/VaR, backtests & memos!`);
}

runTests();
