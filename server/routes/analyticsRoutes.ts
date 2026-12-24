import { Router } from 'express';
import { z } from 'zod';
import type { ApiEndpointDoc } from '../../src/types/terminal.ts';
import { buildFilingsAndOwnership, buildOptionsChain } from '../engines/optionsAndFilingsEngine.ts';
import { buildStructuredResearchReport } from '../engines/researchReportEngine.ts';
import { computePortfolioStress } from '../engines/riskStressEngine.ts';
import { buildTechnicalDeepDive } from '../engines/technicalLibrary.ts';
import { loadState } from '../store.ts';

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
  { method: 'GET', path: '/api/catalysts', category: 'Catalysts & News', description: 'Chronological catalyst calendar and deduplicated multi-source news clusters across the full universe.', responseSummary: '{ catalysts[], news[] }' },
  { method: 'GET', path: '/api/portfolio', category: 'Portfolio & Risk', description: 'Live simulated portfolio analytics, open/filled paper orders, and trade journal stats.', responseSummary: '{ analytics, orders[], journal[] }' },
  { method: 'GET', path: '/api/portfolio/risk', category: 'Portfolio & Risk', description: 'Beta, volatility, HHI, hidden concentration alerts, correlation matrix, and catalyst window exposure.', responseSummary: 'Risk snapshot' },
  { method: 'GET', path: '/api/portfolio/stress', category: 'Portfolio & Risk', description: 'Parametric VaR/CVaR (95/99), ADV liquidity schedule, 5 macro stress tests, and 1,000-path GBM Monte Carlo fan.', responseSummary: 'PortfolioStressResponse' },
  { method: 'POST', path: '/api/orders', category: 'Portfolio & Risk', description: 'Submit validated simulated paper MARKET, LIMIT, or STOP order.', params: 'ticker, side, orderType, quantity', responseSummary: '{ order, analytics }' },
  { method: 'DELETE', path: '/api/orders/:id', category: 'Portfolio & Risk', description: 'Cancel an OPEN simulated paper order.', params: 'id', responseSummary: '{ order }' },
  { method: 'GET', path: '/api/watchlists', category: 'Workflows', description: 'Retrieve watchlists, saved screens, and alert rules.', responseSummary: '{ watchlists[], savedScreens[], alerts[] }' },
  { method: 'POST', path: '/api/watchlists', category: 'Workflows', description: 'Create a custom watchlist.', params: 'name, description?', responseSummary: 'Watchlist' },
  { method: 'POST', path: '/api/watchlists/:id/toggle', category: 'Workflows', description: 'Toggle ticker membership or update thesis note inside a watchlist.', params: 'id, ticker, note?', responseSummary: 'Watchlist' },
  { method: 'POST', path: '/api/screens', category: 'Workflows', description: 'Persist a custom multi-category Discover filter preset.', params: 'name, filters', responseSummary: 'SavedScreen' },
  { method: 'POST', path: '/api/alerts', category: 'Workflows', description: 'Create a Setup, Volume, Price, Catalyst, or Risk alert rule.', params: 'ticker, type, threshold, conditionText', responseSummary: 'AlertRule' },
  { method: 'DELETE', path: '/api/alerts/:id', category: 'Workflows', description: 'Delete an alert rule.', params: 'id', responseSummary: '{ ok: true }' },
  { method: 'GET', path: '/api/backtests', category: 'Backtesting', description: 'List stored event-driven backtest runs with in-sample / out-of-sample stats.', responseSummary: '{ backtests[] }' },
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
  { table: 'users', domain: 'Identity', primaryKey: 'user_id', notes: 'Accounts, preferences, risk profile' },
  { table: 'accounts', domain: 'Identity', primaryKey: 'account_id', notes: 'Paper & brokerage account bindings' },
  { table: 'securities', domain: 'Reference', primaryKey: 'ticker', notes: 'Symbol master, sector, industry, cap tier, peers' },
  { table: 'prices', domain: 'Market Data', primaryKey: '(ticker, ts)', notes: 'Real-time / snapshot quotes & spreads' },
  { table: 'bars', domain: 'Market Data', primaryKey: '(ticker, time)', notes: 'Split-adjusted OHLCV + VWAP series (210d)' },
  { table: 'fundamentals', domain: 'Fundamentals', primaryKey: '(ticker, period)', notes: 'Growth, margins, ROIC, valuation ratios' },
  { table: 'financial_statements', domain: 'Fundamentals', primaryKey: '(ticker, form, period)', notes: 'Normalized income, balance sheet, cash flow' },
  { table: 'earnings', domain: 'Fundamentals', primaryKey: '(ticker, quarter)', notes: '8Q EPS/Revenue estimates, actuals, surprises' },
  { table: 'analyst_estimates', domain: 'Fundamentals', primaryKey: '(ticker, horizon)', notes: 'Consensus targets and B/H/S distribution' },
  { table: 'analyst_revisions', domain: 'Fundamentals', primaryKey: 'revision_id', notes: '30d/90d EPS and revenue estimate momentum' },
  { table: 'news', domain: 'Events', primaryKey: 'cluster_id', notes: 'Deduplicated headlines, novelty, sentiment' },
  { table: 'news_entities', domain: 'Events', primaryKey: '(cluster_id, ticker)', notes: 'Many-to-many ticker entity links' },
  { table: 'catalysts', domain: 'Events', primaryKey: 'catalyst_id', notes: 'Dated corporate, clinical, regulatory & macro events' },
  { table: 'insider_transactions', domain: 'Structure', primaryKey: 'tx_id', notes: 'Form 4 buys, sales, 10b5-1, conviction tags' },
  { table: 'institutional_holdings', domain: 'Structure', primaryKey: '(ticker, holder_id)', notes: '13F holdings, style cohort, QoQ deltas' },
  { table: 'short_interest', domain: 'Structure', primaryKey: '(ticker, settlement_date)', notes: 'Short % float, DTC, borrow utilization' },
  { table: 'options', domain: 'Derivatives', primaryKey: '(ticker, exp, strike, type)', notes: 'IV surface, Greeks, OI, Max Pain, dealer GEX' },
  { table: 'technical_features', domain: 'Quant', primaryKey: '(ticker, date)', notes: 'Volume profile, volatility cone, pivots, ADX, CMF' },
  { table: 'quant_signals', domain: 'Quant', primaryKey: '(ticker, signal_name)', notes: '13 bounded modular signals (-100 to +100)' },
  { table: 'model_predictions', domain: 'Quant', primaryKey: '(ticker, model_ver)', notes: 'Setup Score, Early Move, confidence & penalties' },
  { table: 'portfolios', domain: 'Execution', primaryKey: 'portfolio_id', notes: 'Cash, NAV, beta, HHI, VaR/CVaR, stress metrics' },
  { table: 'positions', domain: 'Execution', primaryKey: 'position_id', notes: 'Open lots, stops, risk share, strategy tags' },
  { table: 'orders', domain: 'Execution', primaryKey: 'order_id', notes: 'MARKET/LIMIT/STOP paper order state machine' },
  { table: 'trades', domain: 'Execution', primaryKey: 'trade_id', notes: 'Closed journal entries & realized attribution' },
  { table: 'watchlists', domain: 'Workflow', primaryKey: 'watchlist_id', notes: 'Named lists with per-ticker thesis annotations' },
  { table: 'alerts', domain: 'Workflow', primaryKey: 'alert_id', notes: 'Rule definitions & trigger status history' },
  { table: 'backtests', domain: 'Research', primaryKey: 'backtest_id', notes: 'IS/OOS equity curves, trades & integrity audits' },
  { table: 'strategies', domain: 'Research', primaryKey: 'strategy_id', notes: 'Saved Discover filter presets & factor weights' },
  { table: 'research_reports', domain: 'AI Layer', primaryKey: 'report_id', notes: '11-section memos & multi-agent JSON outputs' },
  { table: 'ai_conversations', domain: 'AI Layer', primaryKey: 'session_id', notes: 'Copilot turns and backend tool execution traces' },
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

analyticsRouter.get('/portfolio/stress', (_req, res) => {
  const s = loadState();
  res.json(computePortfolioStress(s.cash, s.positions, s.journal));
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
