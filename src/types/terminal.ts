export type DataQualityStatus = 'Verified' | 'Warning' | 'Stale' | 'Unavailable';

export type ConfidenceLabel = 'Low' | 'Moderate' | 'High';

export type EarlyMoveState =
  | 'Base Formation'
  | 'Volatility Contraction'
  | 'Early Accumulation'
  | 'Breakout Attempt'
  | 'Confirmed Expansion'
  | 'Extended';

export interface OHLCVBar {
  time: string; // YYYY-MM-DD
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
  vwap?: number;
}

export interface QuantSignalOutput {
  signal: string;
  category: 'Technical' | 'Fundamental' | 'Catalyst' | 'Market Structure' | 'Regime' | 'Risk';
  strength: number; // -100 to +100
  confidence: number; // 0 to 1
  confidenceLabel: ConfidenceLabel;
  time_horizon: 'Days' | 'Weeks' | 'Months';
  evidence: string[];
  timestamp: string;
}

export interface SetupScoreComponent {
  key: string;
  label: string;
  score: number;
  maxScore: number;
  rationale: string;
  evidence: string[];
}

export interface SetupPenalty {
  label: string;
  deduction: number;
  reason: string;
}

export interface SetupScoreBreakdown {
  total: number; // 0-100
  rawSubtotal: number;
  penaltyTotal: number;
  components: SetupScoreComponent[];
  penalties: SetupPenalty[];
  confidenceLabel: ConfidenceLabel;
  timeHorizon: 'Days' | 'Weeks' | 'Months';
  riskRewardRatio: number;
  invalidationLevel: number;
  targetZoneLow: number;
  targetZoneHigh: number;
  thesisSummary: string;
  keyRisks: string[];
  invalidationConditions: string[];
  regimeAdjustment: number;
  timestamp: string;
}

export interface EarlyMoveAssessment {
  score: number; // 0-100
  state: EarlyMoveState;
  deltaFromPrior: number;
  whatChanged: string[];
  whyScoreIncreased: string[];
  confirmationTriggers: string[];
  invalidationConditions: string[];
  metrics: {
    relVolume: number;
    volumeAcceleration: number;
    atrPercent: number;
    atrCompressionRatio: number;
    distFromSma20Pct: number;
    distFromSma50Pct: number;
    distFromSma200Pct: number;
    rsVsSpy20d: number;
    rsVsSector20d: number;
    breakoutProximityPct: number;
  };
  timestamp: string;
}

export interface FundamentalQuarter {
  quarter: string;
  revenue: number; // $M
  revenueYoY: number; // %
  eps: number;
  epsYoY: number; // %
  grossMargin: number; // %
  operatingMargin: number; // %
  fcf: number; // $M
}

export interface FundamentalSnapshot {
  revenueGrowthYoY: number;
  revenueAcceleration: number; // bps/pp delta vs prior quarter YoY
  epsGrowthYoY: number;
  fcfMargin: number;
  fcfYield: number;
  grossMargin: number;
  operatingMargin: number;
  roic: number;
  debtToEquity: number;
  cashAndEquivM: number;
  totalDebtM: number;
  cashBurnM: number; // negative if generating cash
  guidanceTrend: 'Raised' | 'Maintained' | 'Lowered' | 'Mixed';
  earningsRevision30dPct: number;
  analystRatingCount: { buy: number; hold: number; sell: number };
  avgPriceTarget: number;
  evRevenue: number;
  evEbitda: number;
  forwardPE: number;
  peg: number;
  dilutionRisk: 'Low' | 'Moderate' | 'High';
  quarters: FundamentalQuarter[];
}

export interface MarketStructureData {
  shortInterestPct: number;
  shortRatioDays: number;
  shortUtilizationPct: number;
  optionsCallPutRatio: number;
  optionsIvRank: number;
  unusualOptionsFlow: 'Bullish Sweep' | 'Bearish Put' | 'Balanced' | 'Elevated Straddle' | 'Normal';
  unusualOptionsNote: string;
  institutionalOwnershipPct: number;
  institutionalChangeQoQPct: number;
  insiderNet90dM: number;
  insiderTxSummary: string;
  floatM: number;
  avgDollarVolumeM: number;
  bidAskSpreadBps: number;
}

export interface CatalystEvent {
  id: string;
  ticker: string;
  companyName: string;
  eventType:
    | 'Earnings'
    | 'FDA'
    | 'Clinical Trial'
    | 'Product Launch'
    | 'Contract'
    | 'Government Award'
    | 'Investor Day'
    | 'Conference'
    | 'M&A'
    | 'Regulatory'
    | 'Financing'
    | 'Buyback'
    | 'Macro';
  title: string;
  date: string; // YYYY-MM-DD
  daysAway: number;
  importance: 'High' | 'Medium' | 'Low';
  historicalAvgMovePct: number;
  consensusExpectation: string;
  upsideScenario: string;
  downsideScenario: string;
  confidence: ConfidenceLabel;
  source: string;
  timestamp: string;
}

export interface NewsArticle {
  id: string;
  ticker: string;
  tickers: string[];
  headline: string;
  summary: string;
  source: string;
  publishedAt: string;
  sentiment: 'Positive' | 'Negative' | 'Neutral';
  category: 'Catalyst' | 'Routine';
  noveltyScore: number; // 0-1
  financialImpact: 'High' | 'Moderate' | 'Low';
  clusterId: string;
  duplicateCount: number;
}

export interface HistoricalAnalogue {
  id: string;
  ticker: string;
  period: string;
  setupDescription: string;
  similarityScore: number; // 0-100
  forwardReturn20d: number;
  forwardReturn60d: number;
  maxDrawdown60d: number;
  outcome: 'Follow-Through' | 'Choppy' | 'Failed';
  keyDriver: string;
}

export interface SecurityProfile {
  ticker: string;
  company: string;
  sector: string;
  industry: string;
  marketCapB: number;
  marketCapTier: 'Mega' | 'Large' | 'Mid' | 'Small';
  themeTags: string[];
  price: number;
  priorClose: number;
  change: number;
  changePct: number;
  week52High: number;
  week52Low: number;
  beta: number;
  description: string;
  competitors: string[];
  dataSource: string;
  dataQuality: DataQualityStatus;
  lastUpdated: string;
  fundamentals: FundamentalSnapshot;
  structure: MarketStructureData;
  bars: OHLCVBar[];
  news: NewsArticle[];
  catalysts: CatalystEvent[];
  analogues: HistoricalAnalogue[];
  riskScore: number; // 0-100 (higher = riskier)
  setup: SetupScoreBreakdown;
  earlyMove: EarlyMoveAssessment;
  signals: QuantSignalOutput[];
  whatChangedToday: string[];
  // Summary technicals derived from bars
  technicals: {
    sma20: number;
    sma50: number;
    sma200: number;
    ema21: number;
    rsi14: number;
    macd: number;
    macdSignal: number;
    macdHist: number;
    atr14: number;
    atrPct: number;
    bbUpper: number;
    bbLower: number;
    bbWidthPct: number;
    relVolume: number;
    rs1m: number;
    rs3m: number;
    drawdownFromHighPct: number;
    trend: 'Uptrend' | 'Sideways' | 'Downtrend' | 'Base Building';
    pattern: 'Volatility Contraction' | 'Higher-Low Base' | 'Breakout Pivot' | 'Mean Reversion' | 'Extended Rally' | 'Pullback to Support';
  };
}

export interface MarketIndex {
  symbol: string;
  name: string;
  price: number;
  changePct: number;
  rs20d: number;
  trend: 'Bullish' | 'Neutral' | 'Bearish';
}

export interface SectorPerformance {
  sector: string;
  etf: string;
  change1d: number;
  change1w: number;
  change1m: number;
  rsRank: number;
  breadthPctAbove50d: number;
  flowRegime: 'Accumulation' | 'Neutral' | 'Distribution';
}

export interface MarketRegimeSnapshot {
  primaryRegime: string;
  secondaryTags: string[];
  regimeScore: number; // 0-100 risk-on index
  confidence: ConfidenceLabel;
  summary: string;
  factors: Array<{
    name: string;
    value: string;
    signal: 'Risk-On' | 'Neutral' | 'Risk-Off';
    detail: string;
  }>;
  scoreWeights: {
    catalyst: number;
    technical: number;
    fundamental: number;
    momentum: number;
    valuation: number;
    regime: number;
    riskReward: number;
  };
  breadth: {
    advancers: number;
    decliners: number;
    adRatio: number;
    newHighs52w: number;
    newLows52w: number;
    pctAbove20d: number;
    pctAbove50d: number;
    pctAbove200d: number;
    upVolumePct: number;
    momentumBreadthPct: number;
  };
  macro: Array<{
    name: string;
    value: string;
    change: string;
    impact: string;
  }>;
  timestamp: string;
}

export interface PortfolioPosition {
  id: string;
  ticker: string;
  company: string;
  sector: string;
  theme: string;
  shares: number;
  avgEntry: number;
  currentPrice: number;
  stopLevel: number;
  targetBase: number;
  targetBull: number;
  targetBear: number;
  marketValue: number;
  costBasis: number;
  unrealizedPnl: number;
  unrealizedPnlPct: number;
  weightPct: number;
  riskContributionPct: number;
  maxLossToStop: number;
  riskReward: number;
  beta: number;
  nextCatalyst?: { title: string; date: string; daysAway: number };
  strategyTag: string;
}

export interface PaperOrder {
  id: string;
  ticker: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT' | 'STOP';
  quantity: number;
  limitPrice?: number;
  stopPrice?: number;
  filledPrice?: number;
  status: 'FILLED' | 'OPEN' | 'CANCELLED';
  strategyTag: string;
  notes: string;
  createdAt: string;
  filledAt?: string;
}

export interface TradeJournalEntry {
  id: string;
  ticker: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  exitPrice: number;
  quantity: number;
  realizedPnl: number;
  realizedPnlPct: number;
  holdingDays: number;
  strategyTag: string;
  catalystTag: string;
  sector: string;
  notes: string;
  closedAt: string;
}

export interface PortfolioAnalytics {
  cash: number;
  equityValue: number;
  totalAccountValue: number;
  realizedPnl: number;
  unrealizedPnl: number;
  totalPnl: number;
  totalPnlPct: number;
  portfolioBeta: number;
  annualizedVolPct: number;
  maxDrawdownPct: number;
  sharpeEstimate: number;
  analyticsWarnings?: string[];
  concentrationHHI: number;
  hiddenConcentrationAlerts: Array<{
    theme: string;
    tickers: string[];
    combinedWeightPct: number;
    severity: 'High' | 'Moderate';
    explanation: string;
  }>;
  sectorExposure: Array<{ name: string; weightPct: number; pnl: number }>;
  marketCapExposure: Array<{ name: string; weightPct: number }>;
  factorExposure: Array<{ factor: string; score: number; description: string }>;
  catalystConcentration: Array<{ window: string; count: number; weightPct: number; tickers: string[] }>;
  correlationMatrix: { tickers: string[]; values: number[][] };
  positions: PortfolioPosition[];
  tradeStats: {
    totalTrades: number;
    winRatePct: number;
    avgWinner: number;
    avgLoser: number;
    profitFactor: number;
    expectancy: number;
    avgHoldingDays: number;
    bestStrategy: string;
    worstStrategy: string;
    byStrategy: Array<{ name: string; trades: number; pnl: number; winRate: number }>;
    bySector: Array<{ name: string; trades: number; pnl: number; winRate: number }>;
  };
}

export interface Watchlist {
  id: string;
  name: string;
  description: string;
  tickers: string[];
  notes: Record<string, string>;
  createdAt: string;
}

export interface SavedScreen {
  id: string;
  name: string;
  filters: Record<string, unknown>;
  createdAt: string;
}

export interface AlertRule {
  id: string;
  ticker: string;
  type: 'Setup Score' | 'Relative Volume' | 'Price Above' | 'Price Below' | 'Early Move' | 'Catalyst Window' | 'Thesis Change' | 'Portfolio Risk';
  threshold: number;
  conditionText: string;
  status: 'Active' | 'Triggered' | 'Paused';
  triggeredAt?: string;
  lastMessage?: string;
  createdAt: string;
}

export interface BacktestRequest {
  name: string;
  minSetupScore: number;
  minRelVolume: number;
  minRs3m: number;
  requireBullishTrend: boolean;
  holdingPeriodDays: number;
  stopLossPct: number;
  takeProfitPct: number;
  transactionCostBps: number;
  slippageBps: number;
  trainSplitPct: number; // In-sample vs Out-of-sample split
  maxPositions: number;
}

export interface BacktestTrade {
  ticker: string;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  netReturnPct: number;
  holdingDays: number;
  exitReason: 'Target' | 'Stop' | 'Time Exit';
  sample: 'In-Sample' | 'Out-of-Sample';
  setupScoreAtEntry: number;
}

export interface BacktestResult {
  id: string;
  name: string;
  params: BacktestRequest;
  cagrPct: number;
  totalReturnPct: number;
  benchmarkReturnPct: number;
  maxDrawdownPct: number;
  sharpe: number;
  sortino: number;
  winRatePct: number;
  profitFactor: number;
  expectancyPct: number;
  numTrades: number;
  avgHoldingDays: number;
  exposurePct: number;
  turnoverPct: number;
  inSampleSharpe: number;
  outOfSampleSharpe: number;
  inSampleReturnPct: number;
  outOfSampleReturnPct: number;
  overfitRisk: 'Low' | 'Moderate' | 'High';
  overfitNotes: string[];
  integrityChecks: string[];
  equityCurve: Array<{ date: string; strategy: number; benchmark: number; drawdown: number; sample: 'In-Sample' | 'Out-of-Sample' }>;
  trades: BacktestTrade[];
  createdAt: string;
}

export interface DataQualityCheck {
  dataset: string;
  source: string;
  updateFrequency: string;
  lastUpdated: string;
  recordCount: number;
  status: DataQualityStatus;
  missingDataPct: number;
  duplicatesRemoved: number;
  splitAdjusted: boolean;
  checks: Array<{ name: string; passed: boolean; detail: string }>;
}

export interface SemanticSearchResult {
  ticker: string;
  company: string;
  sector: string;
  similarity: number; // 0 to 1
  setupScore: number;
  earlyMoveScore: number;
  price: number;
  changePct: number;
  matchReason: string;
}

export interface AIResearchAnalysis {
  ticker: string;
  question: string;
  investmentCase: string;
  bearCase: string;
  catalysts: string[];
  invalidation: string[];
  timeHorizon: string;
  riskRewardSummary: string;
  confidence: ConfidenceLabel;
  confidenceExplanation: string;
  disagreementsReconciled: string[];
  agentPerspectives: Array<{
    agent: string;
    conclusion: string;
    evidence: string[];
    confidence: number;
    risks: string[];
  }>;
  sources: Array<{ title: string; url: string }>;
  generatedAt: string;
  modelUsed: string;
}

export interface DeepWebResearchResult {
  query: string;
  reportMarkdown: string;
  thoughts: string[];
  sources: Array<{ title: string; url: string }>;
  generatedAt: string;
  modelUsed: string;
}

export interface OptionContract {
  strike: number;
  expiration: string;
  dte: number;
  bid: number;
  ask: number;
  last: number;
  volume: number;
  openInterest: number;
  iv: number; // %
  delta: number;
  gamma: number;
  theta: number;
  vega: number;
  inTheMoney: boolean;
}

export interface OptionsExpirationChain {
  expiration: string;
  dte: number;
  atmIv: number;
  expectedMovePct: number;
  putCallOiRatio: number;
  maxPainStrike: number;
  netGexM: number; // Net Dealer Gamma Exposure $M per 1% move
  calls: OptionContract[];
  puts: OptionContract[];
}

export interface OptionsChainResponse {
  ticker: string;
  spotPrice: number;
  ivRank: number;
  ivPercentile: number;
  skew25d: number; // Put IV - Call IV
  termStructure: Array<{ expiration: string; dte: number; atmIv: number }>;
  expirations: OptionsExpirationChain[];
  dataSource: string;
  timestamp: string;
}

export interface SecFilingEntry {
  form: '10-K' | '10-Q' | '8-K' | 'DEF 14A' | 'S-3';
  filedDate: string;
  period: string;
  headline: string;
  keyTakeaways: string[];
  riskChangeFlag: 'Unchanged' | 'Expanded' | 'Resolved' | 'Material Event';
}

export interface SegmentRevenue {
  segment: string;
  revenueM: number;
  sharePct: number;
  yoyGrowthPct: number;
  marginPct: number;
}

export interface InstitutionalHolder {
  institution: string;
  style: 'Index / Passive' | 'Long-Only Growth' | 'Hedge Fund' | 'Sovereign / Pension';
  sharesM: number;
  ownershipPct: number;
  qoqChangePct: number;
  marketValueM: number;
  filingDate: string;
}

export interface InsiderTransaction {
  date: string;
  executive: string;
  role: string;
  type: 'Open Market Buy' | 'Open Market Sale' | '10b5-1 Sale' | 'Option Exercise Hold';
  shares: number;
  price: number;
  valueUsd: number;
  conviction: 'High' | 'Routine';
}

export interface EarningsHistoryPoint {
  quarter: string;
  reportDate: string;
  epsEstimate: number;
  epsActual: number;
  epsSurprisePct: number;
  revEstimateM: number;
  revActualM: number;
  revSurprisePct: number;
  postEarningsMove1dPct: number;
}

export interface FilingsAndOwnershipResponse {
  ticker: string;
  company: string;
  filings: SecFilingEntry[];
  segments: SegmentRevenue[];
  institutionalHolders: InstitutionalHolder[];
  insiderTransactions: InsiderTransaction[];
  earningsHistory: EarningsHistoryPoint[];
  dataSource: string;
  timestamp: string;
}

export interface VolumeProfileBucket {
  priceLevel: number;
  totalVolume: number;
  buyVolume: number;
  sellVolume: number;
  isValueArea: boolean;
  isPoc: boolean;
}

export interface TechnicalDeepDive {
  ticker: string;
  spotPrice: number;
  volumeProfile: {
    poc: number;
    valueAreaHigh: number;
    valueAreaLow: number;
    buckets: VolumeProfileBucket[];
  };
  volatilityCone: Array<{
    window: string;
    currentHv: number;
    p10: number;
    median: number;
    p90: number;
  }>;
  pivots: {
    r3: number;
    r2: number;
    r1: number;
    pivot: number;
    s1: number;
    s2: number;
    s3: number;
    fibR1: number;
    fibR2: number;
    fibS1: number;
    fibS2: number;
  };
  oscillators: {
    adx14: number;
    diPlus14: number;
    diMinus14: number;
    stochRsiK: number;
    stochRsiD: number;
    cmf20: number;
    obvTrend: 'Accumulation' | 'Neutral' | 'Distribution';
    keltnerUpper: number;
    keltnerMid: number;
    keltnerLower: number;
    squeezeActive: boolean;
    ichimokuSignal: 'Above Cloud' | 'Inside Cloud' | 'Below Cloud';
    gapCount60d: number;
    gapFillRatePct: number;
  };
  indicatorSeries: Array<{
    date: string;
    close: number;
    obv: number;
    cmf: number;
    macd: number;
    macdSignal: number;
    macdHist: number;
    adx: number;
  }>;
  drawdownStats: {
    currentDrawdownPct: number;
    maxDrawdown210dPct: number;
    avgRecoveryDays: number;
    longestUnderWaterDays: number;
    downsideBeta: number;
    upsideBeta: number;
  };
  timestamp: string;
}

export interface StressScenarioResult {
  id: string;
  name: string;
  description: string;
  shockSummary: string;
  portfolioPnlDollar: number;
  portfolioPnlPct: number;
  worstPosition: { ticker: string; pnlDollar: number; pnlPct: number };
  bestPosition: { ticker: string; pnlDollar: number; pnlPct: number };
  positionImpacts: Array<{ ticker: string; sector: string; pnlDollar: number; pnlPct: number }>;
}

export interface MonteCarloPoint {
  day: number;
  p5: number;
  p25: number;
  p50: number;
  p75: number;
  p95: number;
}

export interface PortfolioStressResponse {
  totalAccountValue: number;
  var95Dollar: number;
  var95Pct: number;
  var99Dollar: number;
  var99Pct: number;
  cvar95Dollar: number;
  cvar95Pct: number;
  dailyVolPct: number;
  annualizedVolPct: number;
  effectiveNumPositions: number;
  avgDaysToLiquidate: number;
  liquiditySchedule: Array<{
    ticker: string;
    marketValue: number;
    avgDollarVolM: number;
    pctOfAdv: number;
    daysToExit10PctAdv: number;
    liquidityTier: 'Instant' | 'High' | 'Moderate';
  }>;
  scenarios: StressScenarioResult[];
  monteCarlo: {
    pathsCount: number;
    horizonDays: number;
    expectedMedianValue: number;
    probPositivePct: number;
    probDrawdown10Pct: number;
    fan: MonteCarloPoint[];
  };
  tailRiskNotes: string[];
  timestamp: string;
}

export interface StructuredResearchReport {
  ticker: string;
  company: string;
  generatedAt: string;
  dataSource: string;
  confidence: ConfidenceLabel;
  sections: Array<{ number: string; title: string; content: string; bullets?: string[] }>;
  markdown: string;
}

export interface ApiEndpointDoc {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  category: string;
  description: string;
  params?: string;
  responseSummary: string;
}

export type ProviderState = 'Live' | 'Degraded' | 'Key Required' | 'Commercial License' | 'Unreachable' | 'Syncing' | 'Not Integrated';

export interface LiveProviderStatus {
  id: string;
  name: string;
  coverage: string;
  status: ProviderState;
  latencyMs: number | null;
  lastSync: string | null;
  recordsLoaded: number;
  note: string;
}

export interface LiveStatusSummary {
  mode: 'Live' | 'Hybrid' | 'Reference Fallback';
  activeDataSource: string;
  lastEquitySync: string | null;
  lastCryptoSync: string | null;
  liveEquitiesCount: number;
  totalEquitiesCount: number;
  liveIndicesCount: number;
  isSyncing: boolean;
  providers: LiveProviderStatus[];
}

export interface LiveCryptoAsset {
  id: string;
  symbol: string;
  name: string;
  image: string;
  price: number;
  marketCap: number;
  marketCapRank: number;
  volume24h: number;
  change24hPct: number;
  change7dPct: number;
  high24h: number;
  low24h: number;
  ath: number;
  athChangePct: number;
  circulatingSupply: number;
  sparkline7d: number[];
  source: 'CoinGecko';
}

export interface CrossVenueCryptoQuote {
  symbol: string;
  coinGeckoPrice: number | null;
  coinbasePrice: number | null;
  coinbaseBid: number | null;
  coinbaseAsk: number | null;
  binancePrice: number | null;
  binanceChange24hPct: number | null;
  coinMarketCapPrice: number | null;
  maxSpreadBps: number | null;
  consensusPrice?: number | null;
  acceptedSources?: string[];
  outlierSources?: string[];
  maxDeviationBps?: number | null;
  qualityStatus?: 'VERIFIED' | 'WARNING' | 'LIMITED' | 'UNAVAILABLE';
  updatedAt: string;
}

export interface LiveCryptoResponse {
  global: {
    totalMarketCapUsd: number;
    totalVolume24hUsd: number;
    btcDominancePct: number;
    ethDominancePct: number;
    marketCapChange24hPct: number;
    activeCryptos: number;
  } | null;
  assets: LiveCryptoAsset[];
  crossVenue: CrossVenueCryptoQuote[];
  sourcesActive: string[];
  updatedAt: string;
}

export interface SecEdgarFiling {
  form: string;
  filingDate: string;
  reportDate: string;
  accessionNumber: string;
  primaryDocument: string;
  description: string;
  url: string;
  isXBRL: boolean;
}

export interface SecEdgarResponse {
  ticker: string;
  cik: string | null;
  entityName: string | null;
  sicDescription: string | null;
  filings: SecEdgarFiling[];
  source: 'SEC EDGAR (data.sec.gov)';
  updatedAt: string;
  error?: string;
}

