import { Router } from 'express';
import { z } from 'zod';
import type { ApiEndpointDoc } from '../../src/types/terminal.ts';
import { buildFilingsAndOwnership, buildOptionsChain } from '../engines/optionsAndFilingsEngine.ts';
import { buildStructuredResearchReport } from '../engines/researchReportEngine.ts';
import { computePortfolioStress } from '../engines/riskStressEngine.ts';
import { buildTechnicalDeepDive } from '../engines/technicalLibrary.ts';
import { getTenantPortfolioState } from '../../src/db/repository.ts';
import { optionalAuth, requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { getPublicReferencePortfolio } from '../store.ts';

export const analyticsRouter = Router();

const API_DOCS: ApiEndpointDoc[] = [
  { method: 'GET', path: '/api/market/overview', category: 'Market', description: 'Market regime, indices, breadth, sector rotation, top setups, catalysts, news, and alerts.', responseSummary: 'Regime + dashboard command payload' },
  { method: 'GET', path: '/api/setups', category: 'Quant & Discovery', description: 'Full equity universe (41 names) with 7-component Setup Scores, Early Move states, fundamentals, and structure.', responseSummary: '{ items[], regime, dataSource }' },
  { method: 'GET', path: '/api/setups/:ticker', category: 'Quant & Discovery', description: 'Detailed Setup Score breakdown, Early Move triggers, 13 quant signals, and historical analogues.', params: 'ticker', responseSummary: '{ setup, earlyMove, signals, analogues }' },
  { method: 'GET', path: '/api/securities/:ticker', category: 'Securities', description: 'Complete SecurityProfile including 210-day OHLCV bars, fundamentals, structure, news, and catalysts.', params: 'ticker', responseSummary: 'SecurityProfile' },
  { method: 'GET', path: '/api/securities/:ticker/chart', category: 'Securities', description: 'OHLCV bars paired with SPY benchmark series and structural invalidation/target zones.', params: 'ticker', responseSummary: '{ bars[], benchmark[], levels }' },
  { method: 'GET', path: '/api/securities/:ticker/options', category: 'Derivatives & Filings', description: 'Black-Scholes options surface across 4 expirations with Greeks, IV smile, skew, Max Pain, and net dealer GEX.', params: 'ticker', responseSummary: 'OptionsChainResponse' },
  { method: 'GET', path: '/api/securities/:ticker/filings', category: 'Derivatives & Filings', description: 'SEC filings digest (10-Q/10-K/8-K/DEF 14A), segment mix, 13F institutional holders, Form 4 insiders, and 8Q earnings.', params: 'ticker', responseSummary: 'FilingsAndOwnershipResponse' },
  { method: 'GET', path: '/api/securities/:ticker/technicals', category: 'Quant & Discovery', description: '22-bin Volume Profile (POC/VAH/VAL), Volatility Cone, Classic/Fib pivots, ADX, CMF, OBV, Ichimoku, Keltner squeeze, and upside/downside beta.', params: 'ticker', responseSummary: 'TechnicalDeepDive' },
  { method: 'GET', path: '/api/analytics/factors/:ticker', category: 'Econometrics & PIT', description: 'Multi-factor OLS regression with Newey-West HAC (Bartlett kernel) and White HC0 robust standard errors, Durbin-Watson, and residual diagnostics.', params: 'ticker', responseSummary: 'HacFactorRegressionResult' },
  { method: 'POST', path: '/api/research/performance', category: 'Quantitative Research', description: 'Periodic NAV performance, Newey-West HAC Sharpe, drawdown and historical tail-risk diagnostics.', responseSummary: 'PerformanceAnalytics' },
  { method: 'POST', path: '/api/research/portfolio-risk', category: 'Quantitative Research', description: 'Multi-asset covariance, EWMA volatility, VaR/CVaR, risk contribution and stress analysis.', responseSummary: 'PortfolioRiskResult' },
  { method: 'POST', path: '/api/research/factor-model', category: 'Quantitative Research', description: 'OLS factor attribution with rolling exposures and seeded bootstrap coefficient intervals.', responseSummary: 'FactorModelResult' },
  { method: 'POST', path: '/api/research/walk-forward', category: 'Quantitative Research', description: 'Purged chronological holdout evaluation with explicit transaction costs and slippage.', responseSummary: 'WalkForwardResult' },
  { method: 'POST', path: '/api/research/rolling-walk-forward', category: 'Quantitative Research', description: 'Expanding-window out-of-sample folds with purged label boundaries.', responseSummary: 'RollingWalkForwardResult' },
  { method: 'POST', path: '/api/research/monte-carlo', category: 'Quantitative Research', description: 'Seeded circular moving-block bootstrap scenario distribution.', responseSummary: 'MonteCarloResult' },
  { method: 'POST', path: '/api/research/validation', category: 'Quantitative Research', description: 'Bootstrap uncertainty, regime stability, Holm and Benjamini–Hochberg corrections.', responseSummary: 'ResearchValidationResult' },
  { method: 'POST', path: '/api/research/cointegration', category: 'Quantitative Research', description: 'Engle–Granger residual ADF with AIC lag selection and approximate critical references.', responseSummary: 'CointegrationResult' },
  { method: 'POST', path: '/api/research/kalman-beta', category: 'Quantitative Research', description: 'Two-state Kalman time-varying regression coefficient estimates and uncertainty path.', responseSummary: 'KalmanBetaResult' },
  { method: 'POST', path: '/api/research/bayesian-regression', category: 'Quantitative Research', description: 'Conjugate Bayesian linear regression with posterior coefficient uncertainty and prior sensitivity caveats.', responseSummary: 'BayesianRegressionResult' },
  { method: 'POST', path: '/api/research/pair-spread', category: 'Quantitative Research', description: 'Log-price pair spread, rolling z-score and AR(1) half-life diagnostics.', responseSummary: 'PairSpreadResult' },
  { method: 'GET', path: '/api/portfolio/correlated-mc', category: 'Econometrics & PIT', description: 'Authenticated multivariate correlated-asset GBM Monte Carlo (Cholesky decomposition) vs independent baseline.', params: 'horizonDays?, paths?', responseSummary: 'CorrelatedMonteCarloResult' },
  { method: 'GET', path: '/api/pit/overview', category: 'Econometrics & PIT', description: 'Point-in-time restated fundamentals, corporate actions, delisted survivorship archive, and licensed vendor status.', params: 'asOfDate?', responseSummary: 'PitOverview' },
  { method: 'GET', path: '/api/pit/universe', category: 'Econometrics & PIT', description: 'Equity universe toggle with optional inclusion of delisted/bankrupt/acquired securities.', params: 'includeDelisted=true|false', responseSummary: '{ total, items[] }' },
  { method: 'GET', path: '/api/pit/corporate-actions/:ticker', category: 'Econometrics & PIT', description: 'Splits, dividends, spinoffs, mergers, and delistings with live Yahoo Finance event sync (?sync=1).', params: 'ticker, sync=1?', responseSummary: '{ actions[], source }' },
  { method: 'GET', path: '/api/email/preferences', category: 'Notifications', description: 'Read the authenticated user’s opt-in status for weekly market email briefings.', responseSummary: '{ email, emailVerified, weeklyMarketUpdates }' },
  { method: 'PUT', path: '/api/email/preferences', category: 'Notifications', description: 'Enable or disable weekly market briefings for the authenticated, verified email address.', params: 'weeklyMarketUpdates: boolean', responseSummary: '{ email, weeklyMarketUpdates }' },
  { method: 'GET', path: '/api/email/unsubscribe', category: 'Notifications', description: 'Display a confirmation page for a signed, expiring one-click unsubscribe token.', params: 'token', responseSummary: 'HTML confirmation page' },
  { method: 'POST', path: '/api/email/unsubscribe', category: 'Notifications', description: 'Process the signed one-click unsubscribe action without requiring an authenticated session.', params: 'token query parameter', responseSummary: '{ ok: true }' },
  { method: 'GET', path: '/api/auth/me', category: 'Auth & Governance', description: 'Verified Firebase session mapped to PostgreSQL tenant ID and RBAC role.', responseSummary: '{ user }' },
  { method: 'GET', path: '/api/audit', category: 'Auth & Governance', description: 'Append-only PostgreSQL audit trail scoped strictly to tenant (or global for admin with ?scope=all).', params: 'scope?, limit?', responseSummary: '{ logs[] }' },
  { method: 'GET', path: '/api/admin/users', category: 'Auth & Governance', description: 'Admin-only roster of provisioned users and RBAC roles.', responseSummary: '{ users[] }' },
  { method: 'GET', path: '/api/catalysts', category: 'Catalysts & News', description: 'Chronological catalyst calendar and deduplicated multi-source news clusters across the full universe.', responseSummary: '{ catalysts[], news[] }' },
  { method: 'GET', path: '/api/portfolio', category: 'Portfolio & Risk', description: 'Authenticated tenant-isolated PostgreSQL portfolio analytics, orders, and trade journal.', responseSummary: '{ analytics, orders[], journal[] }' },
  { method: 'GET', path: '/api/portfolio/risk', category: 'Portfolio & Risk', description: 'Beta, volatility, HHI, hidden concentration alerts, correlation matrix, and catalyst window exposure.', responseSummary: 'Risk snapshot' },
  { method: 'GET', path: '/api/portfolio/stress', category: 'Portfolio & Risk', description: 'Parametric VaR/CVaR (95/99), ADV liquidity schedule, 5 macro stress tests, and 1,000-path GBM Monte Carlo fan.', responseSummary: 'PortfolioStressResponse' },
  { method: 'POST', path: '/api/orders', category: 'Portfolio & Risk', description: 'Concurrency-safe PostgreSQL row-locked paper order execution (admin/trader role required).', params: 'ticker, side, orderType, quantity', responseSummary: '{ order, analytics }' },
  { method: 'DELETE', path: '/api/orders/:id', category: 'Portfolio & Risk', description: 'Cancel an OPEN simulated paper order (admin/trader role required).', params: 'id', responseSummary: '{ order }' },
  { method: 'GET', path: '/api/watchlists', category: 'Workflows', description: 'Retrieve tenant watchlists, saved screens, and alert rules from PostgreSQL.', responseSummary: '{ watchlists[], savedScreens[], alerts[] }' },
  { method: 'POST', path: '/api/watchlists', category: 'Workflows', description: 'Create a custom watchlist.', params: 'name, description?', responseSummary: 'Watchlist' },
  { method: 'POST', path: '/api/watchlists/:id/toggle', category: 'Workflows', description: 'Toggle ticker membership or update thesis note inside a watchlist.', params: 'id, ticker, note?', responseSummary: 'Watchlist' },
  { method: 'POST', path: '/api/screens', category: 'Workflows', description: 'Persist a custom multi-category Discover filter preset.', params: 'name, filters', responseSummary: 'SavedScreen' },
  { method: 'POST', path: '/api/alerts', category: 'Workflows', description: 'Create a Setup, Volume, Price, Catalyst, or Risk alert rule.', params: 'ticker, type, threshold, conditionText', responseSummary: 'AlertRule' },
  { method: 'DELETE', path: '/api/alerts/:id', category: 'Workflows', description: 'Delete an alert rule.', params: 'id', responseSummary: '{ ok: true }' },
  { method: 'GET', path: '/api/backtests', category: 'Backtesting', description: 'List stored tenant event-driven backtest runs with in-sample / out-of-sample stats.', responseSummary: '{ backtests[] }' },
  { method: 'POST', path: '/api/backtests', category: 'Backtesting', description: 'Execute look-ahead-free backtest with transaction costs, slippage, stop-before-target ordering, and overfit diagnostics.', params: 'BacktestRequest', responseSummary: 'BacktestResult' },
  { method: 'GET', path: '/api/backtests/:id', category: 'Backtesting', description: 'Retrieve single backtest run and trade ledger.', params: 'id', responseSummary: 'BacktestResult' },
  { method: 'GET', path: '/api/data-quality', category: 'Governance', description: 'Dataset integrity checks, deduplication stats, and active model registry metadata.', responseSummary: '{ checks[], modelRegistry[] }' },
  { method: 'POST', path: '/api/research/report', category: 'AI & Research', description: 'Generate deterministic 11-section institutional research memo with full Markdown export.', params: 'ticker', responseSummary: 'StructuredResearchReport' },
  { method: 'POST', path: '/api/search/semantic', category: 'AI & Research', description: 'Vector cosine similarity search powered by gemini-embedding-2.', params: 'query, limit?', responseSummary: '{ results[] }' },
  { method: 'POST', path: '/api/ai/research', category: 'AI & Research', description: 'Coordinated multi-agent analyst committee synthesis via gemini-helium.', params: 'ticker, question?', responseSummary: 'AIResearchAnalysis' },
  { method: 'POST', path: '/api/ai/deep-research', category: 'AI & Research', description: 'Live web-grounded research report with cited sources via Google Search grounding.', params: 'query', responseSummary: 'DeepWebResearchResult' },
  { method: 'POST', path: '/api/ai/copilot', category: 'AI & Research', description: 'Function-calling Research Copilot with access to live backend quant tools.', params: 'message', responseSummary: 'Copilot response + tool traces' },
  { method: 'POST', path: '/api/ai/daily-brief', category: 'AI & Research', description: 'Generate regime-aware executive market brief grounded in snapshot data.', responseSummary: 'Daily brief payload' },
  { method: 'GET', path: '/api/docs', category: 'Governance', description: 'API contract catalog and normalized institutional relational schema blueprint.', responseSummary: '{ endpoints[], schemaTables[] }' },
  { method: 'GET', path: '/api/live/status', category: 'Live Feeds', description: 'Real-time health, latency, sync timestamps, and honest licensing status for Yahoo Finance, CoinGecko, Coinbase, Binance, SEC EDGAR, CoinMarketCap, and Bloomberg.', responseSummary: 'LiveStatusSummary' },
  { method: 'POST', path: '/api/live/sync', category: 'Live Feeds', description: 'Force refresh of live Yahoo Finance equities/indices/sector ETFs and CoinGecko/Coinbase/Binance crypto markets.', responseSummary: '{ ok, equitiesSynced, indicesSynced, status }' },
  { method: 'GET', path: '/api/live/crypto', category: 'Live Feeds', description: 'Live global crypto dominance, top 25 CoinGecko assets, and Coinbase vs Binance cross-venue spread table.', params: 'refresh=1?', responseSummary: 'LiveCryptoResponse' },
  { method: 'GET', path: '/api/live/crypto/:id/chart', category: 'Live Feeds', description: 'Live historical CoinGecko price and volume chart series.', params: 'id, days=7|30|90|180|365', responseSummary: '{ id, days, points[] }' },
  { method: 'GET', path: '/api/live/sec/:ticker', category: 'Live Feeds', description: 'Official live SEC EDGAR filings (10-K, 10-Q, 8-K, DEF 14A, Form 4) with direct sec.gov links.', params: 'ticker', responseSummary: 'SecEdgarResponse' },
  { method: 'GET', path: '/api/live/quote/:ticker', category: 'Live Feeds', description: 'On-demand live Yahoo Finance quote and 1Y OHLCV refresh for a single ticker.', params: 'ticker', responseSummary: '{ ticker, price, changePct, source }' },
  { method: 'GET', path: '/api/live/twelvedata/quote/:symbol', category: 'Live Feeds', description: 'Cross-verified live quote from Twelve Data with exchange MIC code and spread vs Yahoo Finance.', params: 'symbol', responseSummary: '{ quote, yahooPrice, spreadBps }' },
  { method: 'GET', path: '/api/live/twelvedata/series/:symbol', category: 'Live Feeds', description: 'Live intraday or daily OHLCV bars from Twelve Data (cached to conserve plan credits).', params: 'symbol, interval, outputsize', responseSummary: '{ symbol, interval, bars[] }' },
  { method: 'GET', path: '/api/live/twelvedata/usage', category: 'Live Feeds', description: 'Live Twelve Data API credit usage and plan limits.', responseSummary: 'TwelveDataUsage' },
  { method: 'POST', path: '/api/live/twelvedata/verify', category: 'Live Feeds', description: 'Batch verify up to 6 core equity/ETF quotes via Twelve Data.', params: 'symbols[]', responseSummary: '{ quotes, usage }' },
];

const SCHEMA_TABLES = [
  { table: 'tenants', domain: 'Multi-Tenant Identity', primaryKey: 'id', notes: 'Isolated workspaces / desks (live PostgreSQL)' },
  { table: 'users', domain: 'Multi-Tenant Identity', primaryKey: 'id (Firebase UID)', notes: 'RBAC roles: admin, trader, analyst, viewer (live PostgreSQL)' },
  { table: 'audit_logs', domain: 'Governance', primaryKey: 'id (serial)', notes: 'Immutable transactional audit trail (live PostgreSQL)' },
  { table: 'rate_limits', domain: 'Governance', primaryKey: '(bucket_key, window_start)', notes: 'Distributed sliding/fixed-window rate limiter (live PostgreSQL)' },
  { table: 'pit_fundamentals', domain: 'Point-in-Time Data', primaryKey: 'id', notes: 'Filing/knowledge-dated statements & restatements (live PostgreSQL)' },
  { table: 'corporate_actions', domain: 'Point-in-Time Data', primaryKey: 'id', notes: 'Splits, dividends, spinoffs, mergers & delistings (live PostgreSQL)' },
  { table: 'delisted_securities', domain: 'Survivorship Control', primaryKey: 'ticker', notes: 'Bankrupt, acquired & merged tickers (live PostgreSQL)' },
  { table: 'portfolios', domain: 'Execution', primaryKey: 'id', notes: 'Cash, version lock, tenant-isolated NAV (live PostgreSQL)' },
  { table: 'positions', domain: 'Execution', primaryKey: 'id', notes: 'Open lots, stops & strategy tags (live PostgreSQL)' },
  { table: 'orders', domain: 'Execution', primaryKey: 'id', notes: 'Row-locked MARKET/LIMIT/STOP order state machine (live PostgreSQL)' },
  { table: 'trade_journal', domain: 'Execution', primaryKey: 'id', notes: 'Closed trade attribution & realized P&L (live PostgreSQL)' },
  { table: 'watchlists', domain: 'Workflow', primaryKey: 'id', notes: 'Tenant watchlists with thesis annotations (live PostgreSQL)' },
  { table: 'saved_screens', domain: 'Workflow', primaryKey: 'id', notes: 'Persisted Discover filter presets (live PostgreSQL)' },
  { table: 'alerts', domain: 'Workflow', primaryKey: 'id', notes: 'Rule definitions & trigger status history (live PostgreSQL)' },
  { table: 'backtests', domain: 'Research', primaryKey: 'id', notes: 'IS/OOS equity curves & trade ledgers (live PostgreSQL)' },
];

analyticsRouter.get('/securities/:ticker/options', (req, res) => {
  const data = buildOptionsChain(req.params.ticker);
  if (!data) return res.status(404).json({ error: 'Security not found' });
  res.json(data);
});

analyticsRouter.get('/securities/:ticker/filings', (req, res) => {
  const data = buildFilingsAndOwnership(req.params.ticker);
  if (!data) return res.status(404).json({ error: 'Security not found' });
  res.json(data);
});

analyticsRouter.get('/securities/:ticker/technicals', (req, res) => {
  const data = buildTechnicalDeepDive(req.params.ticker);
  if (!data) return res.status(404).json({ error: 'Security not found' });
  res.json(data);
});

analyticsRouter.get('/portfolio/stress', requireAuth, async (req: AuthRequest, res) => {
  try {
    const s = await getTenantPortfolioState(req.auth!.tenantId);
    res.json(computePortfolioStress(s.cash, s.positions, s.journal));
  } catch (err) {
    console.error('Portfolio stress error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to compute portfolio stress tests.' });
  }
});

analyticsRouter.get('/analytics/reference-stress', optionalAuth, (_req, res) => {
  const ref = getPublicReferencePortfolio();
  res.json(computePortfolioStress(ref.cash, ref.positions, ref.journal));
});

const reportSchema = z.object({
  ticker: z.string().min(1).max(10),
});

analyticsRouter.post('/research/report', (req, res) => {
  const parsed = reportSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Valid ticker symbol is required.' });
  const report = buildStructuredResearchReport(parsed.data.ticker);
  if (!report) return res.status(404).json({ error: 'Security not found' });
  res.json(report);
});

analyticsRouter.get('/docs', (_req, res) => {
  res.json({
    version: '2.0.0',
    endpoints: API_DOCS,
    schemaTables: SCHEMA_TABLES,
  });
});
