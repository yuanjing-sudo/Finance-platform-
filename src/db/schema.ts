import {
  pgTable,
  text,
  integer,
  doublePrecision,
  boolean,
  timestamp,
  jsonb,
  serial,
  uniqueIndex,
  index,
} from 'drizzle-orm/pg-core';

// ---------- Multi-Tenant Identity & RBAC ----------

export const tenants = pgTable(
  'tenants',
  {
    id: text('id').primaryKey(),
    slug: text('slug').notNull(),
    name: text('name').notNull(),
    plan: text('plan').notNull().default('institutional'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    slugIdx: uniqueIndex('tenants_slug_uq').on(table.slug),
  }),
);

export const users = pgTable(
  'users',
  {
    id: text('id').primaryKey(), // Firebase UID
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    displayName: text('display_name').notNull(),
    role: text('role').notNull().default('trader'), // admin | trader | analyst | viewer
    isActive: boolean('is_active').notNull().default(true),
    lastLoginAt: timestamp('last_login_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    emailIdx: uniqueIndex('users_email_uq').on(table.email),
    tenantIdx: index('users_tenant_idx').on(table.tenantId),
  }),
);

// ---------- Portfolio, Positions, Orders & Trade Journal ----------

export const portfolios = pgTable(
  'portfolios',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull().default('Primary Paper Account'),
    cash: doublePrecision('cash').notNull().default(118420),
    currency: text('currency').notNull().default('USD'),
    version: integer('version').notNull().default(1),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantUq: uniqueIndex('portfolios_tenant_uq').on(table.tenantId),
  }),
);

export const positions = pgTable(
  'positions',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    portfolioId: text('portfolio_id')
      .notNull()
      .references(() => portfolios.id, { onDelete: 'cascade' }),
    ticker: text('ticker').notNull(),
    shares: doublePrecision('shares').notNull(),
    avgEntry: doublePrecision('avg_entry').notNull(),
    stopLevel: doublePrecision('stop_level').notNull(),
    strategyTag: text('strategy_tag').notNull().default('Manual Thesis'),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    portfolioTickerUq: uniqueIndex('positions_portfolio_ticker_uq').on(table.portfolioId, table.ticker),
    tenantIdx: index('positions_tenant_idx').on(table.tenantId),
  }),
);

export const orders = pgTable(
  'orders',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    portfolioId: text('portfolio_id')
      .notNull()
      .references(() => portfolios.id, { onDelete: 'cascade' }),
    submittedByUserId: text('submitted_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    ticker: text('ticker').notNull(),
    side: text('side').notNull(), // BUY | SELL
    orderType: text('order_type').notNull(), // MARKET | LIMIT | STOP
    quantity: doublePrecision('quantity').notNull(),
    limitPrice: doublePrecision('limit_price'),
    stopPrice: doublePrecision('stop_price'),
    filledPrice: doublePrecision('filled_price'),
    status: text('status').notNull().default('OPEN'), // OPEN | FILLED | CANCELLED | REJECTED
    strategyTag: text('strategy_tag').notNull().default('Manual Thesis'),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    filledAt: timestamp('filled_at', { withTimezone: true }),
    cancelledAt: timestamp('cancelled_at', { withTimezone: true }),
  },
  (table) => ({
    tenantCreatedIdx: index('orders_tenant_created_idx').on(table.tenantId, table.createdAt),
    statusIdx: index('orders_status_idx').on(table.status),
  }),
);

export const tradeJournal = pgTable(
  'trade_journal',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    ticker: text('ticker').notNull(),
    side: text('side').notNull().default('LONG'),
    entryPrice: doublePrecision('entry_price').notNull(),
    exitPrice: doublePrecision('exit_price').notNull(),
    quantity: doublePrecision('quantity').notNull(),
    realizedPnl: doublePrecision('realized_pnl').notNull(),
    realizedPnlPct: doublePrecision('realized_pnl_pct').notNull(),
    holdingDays: integer('holding_days').notNull().default(1),
    strategyTag: text('strategy_tag').notNull(),
    catalystTag: text('catalyst_tag').notNull(),
    sector: text('sector').notNull(),
    notes: text('notes').notNull().default(''),
    closedAt: timestamp('closed_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantClosedIdx: index('trade_journal_tenant_closed_idx').on(table.tenantId, table.closedAt),
  }),
);

// ---------- Watchlists, Saved Screens, Alerts & Backtests ----------

export const watchlists = pgTable(
  'watchlists',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    description: text('description').notNull().default(''),
    tickers: jsonb('tickers').$type<string[]>().notNull().default([]),
    notes: jsonb('notes').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantIdx: index('watchlists_tenant_idx').on(table.tenantId),
  }),
);

export const savedScreens = pgTable(
  'saved_screens',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    filters: jsonb('filters').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantIdx: index('saved_screens_tenant_idx').on(table.tenantId),
  }),
);

export const alerts = pgTable(
  'alerts',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    ticker: text('ticker').notNull(),
    type: text('type').notNull(),
    threshold: doublePrecision('threshold').notNull(),
    conditionText: text('condition_text').notNull(),
    status: text('status').notNull().default('Active'),
    triggeredAt: timestamp('triggered_at', { withTimezone: true }),
    lastMessage: text('last_message'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantIdx: index('alerts_tenant_idx').on(table.tenantId),
  }),
);

export const backtests = pgTable(
  'backtests',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id')
      .notNull()
      .references(() => tenants.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    payload: jsonb('payload').$type<Record<string, unknown>>().notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantCreatedIdx: index('backtests_tenant_created_idx').on(table.tenantId, table.createdAt),
  }),
);

// ---------- Immutable Audit Trail & Distributed Rate Limiter ----------

export const auditLogs = pgTable(
  'audit_logs',
  {
    id: serial('id').primaryKey(),
    tenantId: text('tenant_id').notNull(),
    actorUserId: text('actor_user_id'),
    actorEmail: text('actor_email'),
    actorRole: text('actor_role'),
    action: text('action').notNull(), // e.g., ORDER_PLACED, ORDER_CANCELLED, ROLE_CHANGED
    resourceType: text('resource_type').notNull(),
    resourceId: text('resource_id'),
    ipAddress: text('ip_address'),
    metadata: jsonb('metadata').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantCreatedIdx: index('audit_logs_tenant_created_idx').on(table.tenantId, table.createdAt),
    actionIdx: index('audit_logs_action_idx').on(table.action),
  }),
);

export const rateLimits = pgTable(
  'rate_limits',
  {
    bucketKey: text('bucket_key').notNull(),
    windowStart: timestamp('window_start', { withTimezone: true }).notNull(),
    requestCount: integer('request_count').notNull().default(1),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  },
  (table) => ({
    bucketWindowUq: uniqueIndex('rate_limits_bucket_window_uq').on(table.bucketKey, table.windowStart),
    expiresIdx: index('rate_limits_expires_idx').on(table.expiresAt),
  }),
);

// ---------- Asynchronous AI Gateway Jobs ----------
export const aiJobs = pgTable(
  'ai_jobs',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
    userId: text('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
    prompt: text('prompt').notNull(),
    status: text('status').notNull().default('queued'),
    result: jsonb('result').$type<Record<string, unknown>>(),
    errorMessage: text('error_message'),
    attempts: integer('attempts').notNull().default(0),
    maxAttempts: integer('max_attempts').notNull().default(3),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).defaultNow().notNull(),
    lockedUntil: timestamp('locked_until', { withTimezone: true }),
    idempotencyKey: text('idempotency_key'),
    webhookDeliveredAt: timestamp('webhook_delivered_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
    completedAt: timestamp('completed_at', { withTimezone: true }),
  },
  (table) => ({
    tenantIdempotencyUq: uniqueIndex('ai_jobs_idempotency_uq').on(table.tenantId, table.userId, table.idempotencyKey),
    claimIdx: index('ai_jobs_claim_idx').on(table.status, table.nextAttemptAt, table.createdAt),
    tenantCreatedIdx: index('ai_jobs_tenant_created_idx').on(table.tenantId, table.createdAt),
  }),
);

// ---------- Point-in-Time Fundamentals, Corporate Actions & Delisted Securities ----------

export const pitFundamentals = pgTable(
  'pit_fundamentals',
  {
    id: text('id').primaryKey(),
    ticker: text('ticker').notNull(),
    fiscalPeriod: text('fiscal_period').notNull(), // e.g., FY2025 Q4
    reportDate: text('report_date').notNull(), // Period end YYYY-MM-DD
    filingDate: text('filing_date').notNull(), // SEC 10-Q/10-K filing date
    knowledgeDate: text('knowledge_date').notNull(), // As-known-on date for look-ahead-free PIT queries
    revisionNumber: integer('revision_number').notNull().default(1), // 1 = initial, 2+ = restatement
    revenueM: doublePrecision('revenue_m').notNull(),
    epsDiluted: doublePrecision('eps_diluted').notNull(),
    grossMarginPct: doublePrecision('gross_margin_pct').notNull(),
    operatingMarginPct: doublePrecision('operating_margin_pct').notNull(),
    freeCashFlowM: doublePrecision('free_cash_flow_m').notNull(),
    sharesDilutedM: doublePrecision('shares_diluted_m').notNull(),
    sourceVendor: text('source_vendor').notNull().default('SEC EDGAR / Reference PIT'),
    isRestated: boolean('is_restated').notNull().default(false),
    restatementNote: text('restatement_note'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tickerKnowledgeIdx: index('pit_fundamentals_ticker_kd_idx').on(table.ticker, table.knowledgeDate),
    periodRevisionUq: uniqueIndex('pit_fundamentals_period_rev_uq').on(
      table.ticker,
      table.fiscalPeriod,
      table.revisionNumber,
    ),
  }),
);

export const corporateActions = pgTable(
  'corporate_actions',
  {
    id: text('id').primaryKey(),
    ticker: text('ticker').notNull(),
    actionType: text('action_type').notNull(), // SPLIT | DIVIDEND | SPINOFF | MERGER | DELISTING | TICKER_CHANGE
    exDate: text('ex_date').notNull(), // YYYY-MM-DD
    recordDate: text('record_date'),
    ratio: doublePrecision('ratio'), // e.g., 10.0 for 10-for-1 split
    cashAmount: doublePrecision('cash_amount'), // Dividend per share or cash buyout price
    adjustmentFactor: doublePrecision('adjustment_factor').notNull().default(1.0),
    description: text('description').notNull(),
    sourceVendor: text('source_vendor').notNull().default('Yahoo Finance Events'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tickerExDateIdx: index('corp_actions_ticker_ex_idx').on(table.ticker, table.exDate),
    typeIdx: index('corp_actions_type_idx').on(table.actionType),
  }),
);

export const delistedSecurities = pgTable(
  'delisted_securities',
  {
    ticker: text('ticker').primaryKey(),
    companyName: text('company_name').notNull(),
    sector: text('sector').notNull(),
    exchange: text('exchange').notNull(),
    ipoDate: text('ipo_date').notNull(),
    delistDate: text('delist_date').notNull(),
    delistReason: text('delist_reason').notNull(), // Acquisition | Bankruptcy | Take-Private | Regulatory | Merger
    finalPrice: doublePrecision('final_price').notNull(),
    peakMarketCapB: doublePrecision('peak_market_cap_b').notNull(),
    cumulativeReturnPct: doublePrecision('cumulative_return_pct').notNull(),
    successorTicker: text('successor_ticker'),
    sourceVendor: text('source_vendor').notNull().default('Reference Survivorship Archive'),
    notes: text('notes').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    delistDateIdx: index('delisted_date_idx').on(table.delistDate),
    sectorIdx: index('delisted_sector_idx').on(table.sector),
  }),
);


// ---------- Quant Research Model Registry & Experiment Ledger ----------

export const researchModels = pgTable(
  'research_models',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
    modelKey: text('model_key').notNull(),
    version: text('version').notNull(),
    family: text('family').notNull(),
    task: text('task').notNull(),
    datasetId: text('dataset_id').notNull(),
    codeHash: text('code_hash').notNull(),
    featureSchemaHash: text('feature_schema_hash').notNull(),
    randomSeed: integer('random_seed').notNull(),
    parameters: jsonb('parameters').$type<Record<string, unknown>>().notNull().default({}),
    metrics: jsonb('metrics').$type<Record<string, unknown>>().notNull().default({}),
    governance: jsonb('governance').$type<Record<string, unknown>>().notNull().default({}),
    governanceScore: doublePrecision('governance_score').notNull().default(0),
    proposedWeightPct: doublePrecision('proposed_weight_pct').notNull().default(0),
    stage: text('stage').notNull().default('RESEARCH'),
    status: text('status').notNull().default('CANDIDATE'),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantModelVersionUq: uniqueIndex('research_models_tenant_key_version_uq').on(table.tenantId, table.modelKey, table.version),
    tenantCreatedIdx: index('research_models_tenant_created_idx').on(table.tenantId, table.createdAt),
    stageIdx: index('research_models_stage_idx').on(table.tenantId, table.stage, table.status),
  }),
);

export const researchExperiments = pgTable(
  'research_experiments',
  {
    id: text('id').primaryKey(),
    tenantId: text('tenant_id').notNull().references(() => tenants.id, { onDelete: 'cascade' }),
    experimentFamily: text('experiment_family').notNull(),
    datasetId: text('dataset_id').notNull(),
    codeHash: text('code_hash').notNull(),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    metrics: jsonb('metrics').$type<Record<string, unknown>>().notNull().default({}),
    resultSummary: jsonb('result_summary').$type<Record<string, unknown>>().notNull().default({}),
    status: text('status').notNull().default('COMPLETED'),
    failureReason: text('failure_reason'),
    createdByUserId: text('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => ({
    tenantCreatedIdx: index('research_experiments_tenant_created_idx').on(table.tenantId, table.createdAt),
    datasetIdx: index('research_experiments_dataset_idx').on(table.tenantId, table.datasetId),
  }),
);
