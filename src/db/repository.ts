import crypto from 'crypto';
import { and, desc, eq } from 'drizzle-orm';
import { db } from './index.ts';
import {
  alerts,
  auditLogs,
  backtests,
  orders,
  portfolios,
  positions,
  savedScreens,
  tenants,
  tradeJournal,
  users,
  watchlists,
} from './schema.ts';
import {
  DEFAULT_ALERTS,
  DEFAULT_INITIAL_CASH,
  DEFAULT_JOURNAL,
  DEFAULT_ORDERS,
  DEFAULT_POSITIONS,
  DEFAULT_SAVED_SCREENS,
  DEFAULT_WATCHLISTS,
} from './seedDefaults.ts';
import type {
  AlertRule,
  BacktestResult,
  PaperOrder,
  SavedScreen,
  TradeJournalEntry,
  Watchlist,
} from '../types/terminal.ts';
import type { RawPositionState } from '../../server/engines/portfolioEngine.ts';
import { getSecurityByTicker } from '../../server/engines/quantEngine.ts';

export type UserRole = 'admin' | 'trader' | 'analyst' | 'viewer';

const BOOTSTRAP_ADMIN_EMAILS = new Set<string>(
  (process.env.BOOTSTRAP_ADMIN_EMAILS ?? '')
    .split(',')
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean),
);

export interface AuthenticatedUserContext {
  userId: string;
  tenantId: string;
  tenantName: string;
  email: string;
  emailVerified: boolean;
  displayName: string;
  role: UserRole;
  isActive: boolean;
}

export interface TenantPortfolioState {
  portfolioId: string;
  cash: number;
  positions: RawPositionState[];
  orders: PaperOrder[];
  journal: TradeJournalEntry[];
}

export interface AuditLogEntry {
  id: number;
  tenantId: string;
  actorUserId: string | null;
  actorEmail: string | null;
  actorRole: string | null;
  action: string;
  resourceType: string;
  resourceId: string | null;
  ipAddress: string | null;
  metadata: Record<string, unknown>;
  createdAt: string;
}

function makeId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID().slice(0, 12)}`;
}

function sanitizeRole(raw: string): UserRole {
  if (raw === 'admin' || raw === 'trader' || raw === 'analyst' || raw === 'viewer') return raw;
  return 'viewer';
}

function mapOrder(row: typeof orders.$inferSelect): PaperOrder {
  return {
    id: row.id,
    ticker: row.ticker,
    side: row.side as PaperOrder['side'],
    orderType: row.orderType as PaperOrder['orderType'],
    quantity: Number(row.quantity),
    limitPrice: row.limitPrice ?? undefined,
    stopPrice: row.stopPrice ?? undefined,
    filledPrice: row.filledPrice ?? undefined,
    status: row.status as PaperOrder['status'],
    strategyTag: row.strategyTag,
    notes: row.notes,
    createdAt: row.createdAt.toISOString(),
    filledAt: row.filledAt ? row.filledAt.toISOString() : undefined,
  };
}

function mapJournal(row: typeof tradeJournal.$inferSelect): TradeJournalEntry {
  return {
    id: row.id,
    ticker: row.ticker,
    side: row.side as 'LONG' | 'SHORT',
    entryPrice: Number(row.entryPrice),
    exitPrice: Number(row.exitPrice),
    quantity: Number(row.quantity),
    realizedPnl: Number(row.realizedPnl),
    realizedPnlPct: Number(row.realizedPnlPct),
    holdingDays: row.holdingDays,
    strategyTag: row.strategyTag,
    catalystTag: row.catalystTag,
    sector: row.sector,
    notes: row.notes,
    closedAt: row.closedAt.toISOString(),
  };
}

function mapWatchlist(row: typeof watchlists.$inferSelect): Watchlist {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    tickers: Array.isArray(row.tickers) ? row.tickers : [],
    notes: row.notes && typeof row.notes === 'object' ? row.notes : {},
    createdAt: row.createdAt.toISOString(),
  };
}

function mapAlert(row: typeof alerts.$inferSelect): AlertRule {
  return {
    id: row.id,
    ticker: row.ticker,
    type: row.type as AlertRule['type'],
    threshold: Number(row.threshold),
    conditionText: row.conditionText,
    status: row.status as AlertRule['status'],
    triggeredAt: row.triggeredAt ? row.triggeredAt.toISOString() : undefined,
    lastMessage: row.lastMessage ?? undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * Seeds a brand-new tenant workspace atomically inside the caller's transaction.
 */
async function seedTenantWorkspaceTx(
  tx: Parameters<Parameters<typeof db.transaction>[0]>[0],
  tenantId: string,
  portfolioId: string,
  initialCash = DEFAULT_INITIAL_CASH,
): Promise<void> {
  await tx
    .insert(portfolios)
    .values({
      id: portfolioId,
      tenantId,
      name: 'Primary Paper Account',
      cash: initialCash,
      currency: 'USD',
      version: 1,
    })
    .onConflictDoNothing();

  for (const pos of DEFAULT_POSITIONS) {
    await tx
      .insert(positions)
      .values({
        id: `${tenantId}-${pos.id}`,
        tenantId,
        portfolioId,
        ticker: pos.ticker,
        shares: pos.shares,
        avgEntry: pos.avgEntry,
        stopLevel: pos.stopLevel,
        strategyTag: pos.strategyTag,
      })
      .onConflictDoNothing();
  }

  for (const ord of DEFAULT_ORDERS) {
    await tx
      .insert(orders)
      .values({
        id: `${tenantId}-${ord.id}`,
        tenantId,
        portfolioId,
        ticker: ord.ticker,
        side: ord.side,
        orderType: ord.orderType,
        quantity: ord.quantity,
        limitPrice: ord.limitPrice ?? null,
        stopPrice: ord.stopPrice ?? null,
        filledPrice: ord.filledPrice ?? null,
        status: ord.status,
        strategyTag: ord.strategyTag,
        notes: ord.notes,
        createdAt: new Date(ord.createdAt),
        filledAt: ord.filledAt ? new Date(ord.filledAt) : null,
      })
      .onConflictDoNothing();
  }

  for (const j of DEFAULT_JOURNAL) {
    await tx
      .insert(tradeJournal)
      .values({
        id: `${tenantId}-${j.id}`,
        tenantId,
        ticker: j.ticker,
        side: j.side,
        entryPrice: j.entryPrice,
        exitPrice: j.exitPrice,
        quantity: j.quantity,
        realizedPnl: j.realizedPnl,
        realizedPnlPct: j.realizedPnlPct,
        holdingDays: j.holdingDays,
        strategyTag: j.strategyTag,
        catalystTag: j.catalystTag,
        sector: j.sector,
        notes: j.notes,
        closedAt: new Date(j.closedAt),
      })
      .onConflictDoNothing();
  }

  for (const wl of DEFAULT_WATCHLISTS) {
    await tx
      .insert(watchlists)
      .values({
        id: `${tenantId}-${wl.id}`,
        tenantId,
        name: wl.name,
        description: wl.description,
        tickers: wl.tickers,
        notes: wl.notes,
        createdAt: new Date(wl.createdAt),
      })
      .onConflictDoNothing();
  }

  for (const scr of DEFAULT_SAVED_SCREENS) {
    await tx
      .insert(savedScreens)
      .values({
        id: `${tenantId}-${scr.id}`,
        tenantId,
        name: scr.name,
        filters: scr.filters,
        createdAt: new Date(scr.createdAt),
      })
      .onConflictDoNothing();
  }

  for (const alt of DEFAULT_ALERTS) {
    await tx
      .insert(alerts)
      .values({
        id: `${tenantId}-${alt.id}`,
        tenantId,
        ticker: alt.ticker,
        type: alt.type,
        threshold: alt.threshold,
        conditionText: alt.conditionText,
        status: alt.status,
        triggeredAt: alt.triggeredAt ? new Date(alt.triggeredAt) : null,
        lastMessage: alt.lastMessage ?? null,
        createdAt: new Date(alt.createdAt),
      })
      .onConflictDoNothing();
  }
}

/**
 * Synchronizes a verified Firebase identity to PostgreSQL and guarantees
 * an isolated tenant workspace on first login.
 */
export async function syncUserAndTenant(input: {
  uid: string;
  email: string;
  displayName: string;
  emailVerified: boolean;
}): Promise<AuthenticatedUserContext> {
  const email = input.email.toLowerCase().trim();
  const isBootstrapAdmin = BOOTSTRAP_ADMIN_EMAILS.has(email);

  try {
    return await db.transaction(async (tx) => {
      const existingRows = await tx
        .select()
        .from(users)
        .where(eq(users.id, input.uid))
        .limit(1);

      if (existingRows.length > 0) {
        const current = existingRows[0];
        const nextRole: UserRole = isBootstrapAdmin ? 'admin' : sanitizeRole(current.role);

        await tx
          .update(users)
          .set({
            email,
            emailVerified: input.emailVerified,
            displayName: input.displayName,
            role: nextRole,
            lastLoginAt: new Date(),
          })
          .where(eq(users.id, input.uid));

        const [tenantRow] = await tx
          .select()
          .from(tenants)
          .where(eq(tenants.id, current.tenantId))
          .limit(1);

        return {
          userId: current.id,
          tenantId: current.tenantId,
          tenantName: tenantRow?.name ?? 'Workspace',
          email,
          emailVerified: input.emailVerified,
          displayName: input.displayName,
          role: nextRole,
          isActive: current.isActive,
        };
      }

      const tenantId = `ten-${crypto.createHash('sha256').update(input.uid).digest('hex').slice(0, 12)}`;
      const slug = tenantId;
      const tenantName = `${input.displayName}'s Desk`;
      const portfolioId = `pf-${tenantId}`;
      const assignedRole: UserRole = isBootstrapAdmin ? 'admin' : 'trader';

      await tx
        .insert(tenants)
        .values({
          id: tenantId,
          slug,
          name: tenantName,
          plan: isBootstrapAdmin ? 'enterprise' : 'institutional',
        })
        .onConflictDoNothing();

      await tx
        .insert(users)
        .values({
          id: input.uid,
          tenantId,
          email,
          emailVerified: input.emailVerified,
          displayName: input.displayName,
          role: assignedRole,
          isActive: true,
        })
        .onConflictDoNothing();

      await seedTenantWorkspaceTx(tx, tenantId, portfolioId);

      await tx.insert(auditLogs).values({
        tenantId,
        actorUserId: input.uid,
        actorEmail: email,
        actorRole: assignedRole,
        action: 'WORKSPACE_PROVISIONED',
        resourceType: 'tenant',
        resourceId: tenantId,
        metadata: { email, initialRole: assignedRole },
      });

      return {
        userId: input.uid,
        tenantId,
        tenantName,
        email,
        emailVerified: input.emailVerified,
        displayName: input.displayName,
        role: assignedRole,
        isActive: true,
      };
    });
  } catch (error) {
    console.error('Database error during syncUserAndTenant:', error instanceof Error ? error.message : 'unknown');
    throw new Error('Failed to initialize user workspace.', { cause: error });
  }
}

/**
 * Helper for integration tests and programmatic tenant provisioning.
 */
export async function createIsolatedTestTenant(params: {
  tenantId: string;
  userId: string;
  email: string;
  displayName: string;
  role?: UserRole;
  initialCash?: number;
  positionsOverride?: RawPositionState[];
}): Promise<void> {
  const role: UserRole = params.role ?? 'trader';
  const portfolioId = `pf-${params.tenantId}`;
  await db.transaction(async (tx) => {
    await tx
      .insert(tenants)
      .values({ id: params.tenantId, slug: params.tenantId, name: params.displayName, plan: 'test' })
      .onConflictDoNothing();
    await tx
      .insert(users)
      .values({
        id: params.userId,
        tenantId: params.tenantId,
        email: params.email,
        displayName: params.displayName,
        role,
        isActive: true,
      })
      .onConflictDoNothing();
    await tx
      .insert(portfolios)
      .values({
        id: portfolioId,
        tenantId: params.tenantId,
        name: 'Test Paper Account',
        cash: params.initialCash ?? DEFAULT_INITIAL_CASH,
        currency: 'USD',
        version: 1,
      })
      .onConflictDoNothing();
    const posList = params.positionsOverride ?? DEFAULT_POSITIONS;
    for (const pos of posList) {
      await tx
        .insert(positions)
        .values({
          id: `${params.tenantId}-${pos.id}`,
          tenantId: params.tenantId,
          portfolioId,
          ticker: pos.ticker,
          shares: pos.shares,
          avgEntry: pos.avgEntry,
          stopLevel: pos.stopLevel,
          strategyTag: pos.strategyTag,
        })
        .onConflictDoNothing();
    }
  });
}

export async function getTenantPortfolioState(tenantId: string): Promise<TenantPortfolioState> {
  try {
    const [pfRow] = await db
      .select()
      .from(portfolios)
      .where(eq(portfolios.tenantId, tenantId))
      .limit(1);

    if (!pfRow) {
      throw new Error('Portfolio not found for tenant.');
    }

    const [posRows, ordRows, journalRows] = await Promise.all([
      db.select().from(positions).where(eq(positions.tenantId, tenantId)),
      db
        .select()
        .from(orders)
        .where(eq(orders.tenantId, tenantId))
        .orderBy(desc(orders.createdAt)),
      db
        .select()
        .from(tradeJournal)
        .where(eq(tradeJournal.tenantId, tenantId))
        .orderBy(desc(tradeJournal.closedAt)),
    ]);

    return {
      portfolioId: pfRow.id,
      cash: Number(pfRow.cash),
      positions: posRows.map((p) => ({
        id: p.id,
        ticker: p.ticker,
        shares: Number(p.shares),
        avgEntry: Number(p.avgEntry),
        stopLevel: Number(p.stopLevel),
        strategyTag: p.strategyTag,
      })),
      orders: ordRows.map(mapOrder),
      journal: journalRows.map(mapJournal),
    };
  } catch (error) {
    console.error('Database error during getTenantPortfolioState:', error instanceof Error ? error.message : 'unknown');
    throw new Error('Failed to load portfolio state.', { cause: error });
  }
}

/**
 * Concurrency-safe paper order execution using SELECT ... FOR UPDATE row locking
 * on the tenant's portfolio row inside a PostgreSQL transaction.
 * Guarantees concurrent BUY orders can never double-spend cash and concurrent
 * SELL orders can never oversell shares.
 */
export async function placePaperOrderPg(params: {
  tenantId: string;
  userId: string;
  userEmail: string;
  userRole: UserRole;
  ipAddress?: string;
  ticker: string;
  side: 'BUY' | 'SELL';
  orderType: 'MARKET' | 'LIMIT' | 'STOP';
  quantity: number;
  limitPrice?: number;
  stopPrice?: number;
  strategyTag?: string;
  notes?: string;
}): Promise<{ order: PaperOrder; state: TenantPortfolioState }> {
  const sec = getSecurityByTicker(params.ticker);
  if (!sec) {
    throw new Error(`Unknown ticker: ${params.ticker}`);
  }
  const roundedQty = Math.round(params.quantity);
  if (!Number.isFinite(roundedQty) || roundedQty <= 0) {
    throw new Error('Quantity must be a positive integer.');
  }

  const execPrice = sec.price;
  const now = new Date();
  const shouldFill =
    params.orderType === 'MARKET' ||
    (params.orderType === 'LIMIT' &&
      params.limitPrice !== undefined &&
      ((params.side === 'BUY' && execPrice <= params.limitPrice) ||
        (params.side === 'SELL' && execPrice >= params.limitPrice)));

  const orderId = makeId('ord');

  const insertedOrder = await db.transaction(async (tx) => {
    // Pessimistic row-level lock prevents concurrent race conditions on cash & shares
    const lockedRows = await tx
      .select()
      .from(portfolios)
      .where(eq(portfolios.tenantId, params.tenantId))
      .for('update');

    const pf = lockedRows[0];
    if (!pf) {
      throw new Error('Portfolio not found for this tenant.');
    }

    let nextCash = Number(pf.cash);

    if (shouldFill) {
      const notional = Number((execPrice * roundedQty).toFixed(2));
      if (params.side === 'BUY') {
        if (nextCash < notional) {
          throw new Error(
            `Insufficient paper buying power ($${nextCash.toFixed(0)} available vs $${notional.toFixed(0)} required).`,
          );
        }
        nextCash = Number((nextCash - notional).toFixed(2));

        const existingRows = await tx
          .select()
          .from(positions)
          .where(and(eq(positions.portfolioId, pf.id), eq(positions.ticker, sec.ticker)))
          .for('update');

        if (existingRows.length > 0) {
          const ex = existingRows[0];
          const totalShares = Number(ex.shares) + roundedQty;
          const nextAvg = Number(((Number(ex.avgEntry) * Number(ex.shares) + notional) / totalShares).toFixed(2));
          await tx
            .update(positions)
            .set({ shares: totalShares, avgEntry: nextAvg, updatedAt: now })
            .where(eq(positions.id, ex.id));
        } else {
          await tx.insert(positions).values({
            id: makeId('pos'),
            tenantId: params.tenantId,
            portfolioId: pf.id,
            ticker: sec.ticker,
            shares: roundedQty,
            avgEntry: execPrice,
            stopLevel: sec.setup.invalidationLevel,
            strategyTag: params.strategyTag?.trim() || 'Manual Thesis',
            updatedAt: now,
          });
        }
      } else {
        const existingRows = await tx
          .select()
          .from(positions)
          .where(and(eq(positions.portfolioId, pf.id), eq(positions.ticker, sec.ticker)))
          .for('update');

        const ex = existingRows[0];
        if (!ex || Number(ex.shares) < roundedQty) {
          const available = ex ? Number(ex.shares) : 0;
          throw new Error(`Insufficient shares of ${sec.ticker} to sell (${available} available vs ${roundedQty} requested).`);
        }

        nextCash = Number((nextCash + notional).toFixed(2));
        const remaining = Number(ex.shares) - roundedQty;
        const realized = Number(((execPrice - Number(ex.avgEntry)) * roundedQty).toFixed(2));
        const realizedPct = Number((((execPrice - Number(ex.avgEntry)) / Number(ex.avgEntry)) * 100).toFixed(2));

        if (remaining <= 0) {
          await tx.delete(positions).where(eq(positions.id, ex.id));
        } else {
          await tx
            .update(positions)
            .set({ shares: remaining, updatedAt: now })
            .where(eq(positions.id, ex.id));
        }

        await tx.insert(tradeJournal).values({
          id: makeId('j'),
          tenantId: params.tenantId,
          ticker: sec.ticker,
          side: 'LONG',
          entryPrice: Number(ex.avgEntry),
          exitPrice: execPrice,
          quantity: roundedQty,
          realizedPnl: realized,
          realizedPnlPct: realizedPct,
          holdingDays: 1,
          strategyTag: ex.strategyTag,
          catalystTag: sec.catalysts[0]?.eventType ?? 'Routine',
          sector: sec.sector,
          notes: params.notes?.trim() || 'Closed via paper trading ticket.',
          closedAt: now,
        });
      }

      await tx
        .update(portfolios)
        .set({ cash: nextCash, version: pf.version + 1, updatedAt: now })
        .where(eq(portfolios.id, pf.id));
    }

    const [createdOrder] = await tx
      .insert(orders)
      .values({
        id: orderId,
        tenantId: params.tenantId,
        portfolioId: pf.id,
        submittedByUserId: params.userId,
        ticker: sec.ticker,
        side: params.side,
        orderType: params.orderType,
        quantity: roundedQty,
        limitPrice: params.limitPrice ?? null,
        stopPrice: params.stopPrice ?? null,
        filledPrice: shouldFill ? execPrice : null,
        status: shouldFill ? 'FILLED' : 'OPEN',
        strategyTag: params.strategyTag?.trim() || 'Manual Thesis',
        notes: params.notes?.trim() || '',
        createdAt: now,
        filledAt: shouldFill ? now : null,
      })
      .returning();

    await tx.insert(auditLogs).values({
      tenantId: params.tenantId,
      actorUserId: params.userId,
      actorEmail: params.userEmail,
      actorRole: params.userRole,
      action: shouldFill ? 'ORDER_FILLED' : 'ORDER_OPENED',
      resourceType: 'order',
      resourceId: orderId,
      ipAddress: params.ipAddress ?? null,
      metadata: {
        ticker: sec.ticker,
        side: params.side,
        orderType: params.orderType,
        quantity: roundedQty,
        execPrice: shouldFill ? execPrice : null,
        cashAfter: shouldFill ? nextCash : Number(pf.cash),
      },
    });

    return mapOrder(createdOrder);
  });

  const state = await getTenantPortfolioState(params.tenantId);
  return { order: insertedOrder, state };
}

export async function cancelPaperOrderPg(params: {
  tenantId: string;
  orderId: string;
  userId: string;
  userEmail: string;
  userRole: UserRole;
  ipAddress?: string;
}): Promise<PaperOrder> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(orders)
      .where(and(eq(orders.id, params.orderId), eq(orders.tenantId, params.tenantId)))
      .for('update');

    if (!existing) {
      const notFound = new Error('Order not found');
      (notFound as Error & { statusCode?: number }).statusCode = 404;
      throw notFound;
    }
    if (existing.status !== 'OPEN') {
      throw new Error('Only open orders can be cancelled.');
    }

    const [updated] = await tx
      .update(orders)
      .set({ status: 'CANCELLED', cancelledAt: new Date() })
      .where(and(eq(orders.id, params.orderId), eq(orders.tenantId, params.tenantId)))
      .returning();

    await tx.insert(auditLogs).values({
      tenantId: params.tenantId,
      actorUserId: params.userId,
      actorEmail: params.userEmail,
      actorRole: params.userRole,
      action: 'ORDER_CANCELLED',
      resourceType: 'order',
      resourceId: params.orderId,
      ipAddress: params.ipAddress ?? null,
      metadata: { ticker: existing.ticker, side: existing.side, quantity: existing.quantity },
    });

    return mapOrder(updated);
  });
}

// ---------- Watchlists, Screens, Alerts & Backtests ----------

export async function getTenantWorkflows(tenantId: string): Promise<{
  watchlists: Watchlist[];
  savedScreens: SavedScreen[];
  alerts: AlertRule[];
}> {
  const [wlRows, scrRows, altRows] = await Promise.all([
    db.select().from(watchlists).where(eq(watchlists.tenantId, tenantId)).orderBy(desc(watchlists.createdAt)),
    db.select().from(savedScreens).where(eq(savedScreens.tenantId, tenantId)).orderBy(desc(savedScreens.createdAt)),
    db.select().from(alerts).where(eq(alerts.tenantId, tenantId)).orderBy(desc(alerts.createdAt)),
  ]);

  return {
    watchlists: wlRows.map(mapWatchlist),
    savedScreens: scrRows.map((s) => ({
      id: s.id,
      name: s.name,
      filters: s.filters,
      createdAt: s.createdAt.toISOString(),
    })),
    alerts: altRows.map(mapAlert),
  };
}

export async function createWatchlistPg(params: {
  tenantId: string;
  userId: string;
  userEmail: string;
  userRole: UserRole;
  name: string;
  description?: string;
}): Promise<Watchlist> {
  const id = makeId('wl');
  const [created] = await db
    .insert(watchlists)
    .values({
      id,
      tenantId: params.tenantId,
      name: params.name,
      description: params.description ?? '',
      tickers: [],
      notes: {},
    })
    .returning();

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    actorRole: params.userRole,
    action: 'WATCHLIST_CREATED',
    resourceType: 'watchlist',
    resourceId: id,
    metadata: { name: params.name },
  });

  return mapWatchlist(created);
}

export async function toggleWatchlistTickerPg(params: {
  tenantId: string;
  watchlistId: string;
  ticker: string;
  note?: string;
}): Promise<Watchlist | null> {
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(watchlists)
      .where(and(eq(watchlists.id, params.watchlistId), eq(watchlists.tenantId, params.tenantId)))
      .for('update');

    if (!existing) return null;
    const tk = params.ticker.toUpperCase();
    const nextTickers = [...(Array.isArray(existing.tickers) ? existing.tickers : [])];
    const nextNotes = { ...(existing.notes && typeof existing.notes === 'object' ? existing.notes : {}) };

    if (params.note !== undefined) {
      nextNotes[tk] = params.note;
    } else if (nextTickers.includes(tk)) {
      const idx = nextTickers.indexOf(tk);
      if (idx >= 0) nextTickers.splice(idx, 1);
    } else {
      nextTickers.push(tk);
    }

    const [updated] = await tx
      .update(watchlists)
      .set({ tickers: nextTickers, notes: nextNotes })
      .where(and(eq(watchlists.id, params.watchlistId), eq(watchlists.tenantId, params.tenantId)))
      .returning();

    return mapWatchlist(updated);
  });
}

export async function createSavedScreenPg(params: {
  tenantId: string;
  name: string;
  filters: Record<string, unknown>;
}): Promise<SavedScreen> {
  const [created] = await db
    .insert(savedScreens)
    .values({
      id: makeId('scr'),
      tenantId: params.tenantId,
      name: params.name,
      filters: params.filters,
    })
    .returning();
  return {
    id: created.id,
    name: created.name,
    filters: created.filters,
    createdAt: created.createdAt.toISOString(),
  };
}

export async function createAlertPg(params: {
  tenantId: string;
  userId: string;
  userEmail: string;
  userRole: UserRole;
  ticker: string;
  type: AlertRule['type'];
  threshold: number;
  conditionText: string;
}): Promise<AlertRule> {
  const id = makeId('alt');
  const [created] = await db
    .insert(alerts)
    .values({
      id,
      tenantId: params.tenantId,
      ticker: params.ticker.toUpperCase(),
      type: params.type,
      threshold: params.threshold,
      conditionText: params.conditionText,
      status: 'Active',
    })
    .returning();

  await appendAuditLog({
    tenantId: params.tenantId,
    actorUserId: params.userId,
    actorEmail: params.userEmail,
    actorRole: params.userRole,
    action: 'ALERT_CREATED',
    resourceType: 'alert',
    resourceId: id,
    metadata: { ticker: params.ticker.toUpperCase(), type: params.type, threshold: params.threshold },
  });

  return mapAlert(created);
}

export async function deleteAlertPg(tenantId: string, alertId: string): Promise<boolean> {
  const deleted = await db
    .delete(alerts)
    .where(and(eq(alerts.id, alertId), eq(alerts.tenantId, tenantId)))
    .returning({ id: alerts.id });
  return deleted.length > 0;
}

export async function saveBacktestPg(tenantId: string, result: BacktestResult): Promise<BacktestResult> {
  await db
    .insert(backtests)
    .values({
      id: result.id,
      tenantId,
      name: result.name,
      payload: result as unknown as Record<string, unknown>,
    })
    .onConflictDoNothing();
  return result;
}

export async function listBacktestsPg(tenantId: string): Promise<BacktestResult[]> {
  const rows = await db
    .select()
    .from(backtests)
    .where(eq(backtests.tenantId, tenantId))
    .orderBy(desc(backtests.createdAt))
    .limit(20);
  return rows.map((r) => r.payload as unknown as BacktestResult);
}

export async function getBacktestByIdPg(tenantId: string, id: string): Promise<BacktestResult | null> {
  const [row] = await db
    .select()
    .from(backtests)
    .where(and(eq(backtests.id, id), eq(backtests.tenantId, tenantId)))
    .limit(1);
  return row ? (row.payload as unknown as BacktestResult) : null;
}

// ---------- Audit Trail & Admin RBAC ----------

export async function appendAuditLog(entry: {
  tenantId: string;
  actorUserId?: string;
  actorEmail?: string;
  actorRole?: string;
  action: string;
  resourceType: string;
  resourceId?: string;
  ipAddress?: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  await db.insert(auditLogs).values({
    tenantId: entry.tenantId,
    actorUserId: entry.actorUserId ?? null,
    actorEmail: entry.actorEmail ?? null,
    actorRole: entry.actorRole ?? null,
    action: entry.action,
    resourceType: entry.resourceType,
    resourceId: entry.resourceId ?? null,
    ipAddress: entry.ipAddress ?? null,
    metadata: entry.metadata ?? {},
  });
}

export async function listAuditLogs(params: {
  tenantId: string;
  includeAllTenants?: boolean;
  limit?: number;
}): Promise<AuditLogEntry[]> {
  const cap = Math.min(Math.max(params.limit ?? 50, 1), 200);
  const rows = params.includeAllTenants
    ? await db.select().from(auditLogs).orderBy(desc(auditLogs.createdAt)).limit(cap)
    : await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.tenantId, params.tenantId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(cap);

  return rows.map((r) => ({
    id: r.id,
    tenantId: r.tenantId,
    actorUserId: r.actorUserId,
    actorEmail: r.actorEmail,
    actorRole: r.actorRole,
    action: r.action,
    resourceType: r.resourceType,
    resourceId: r.resourceId,
    ipAddress: r.ipAddress,
    metadata: r.metadata,
    createdAt: r.createdAt.toISOString(),
  }));
}

export async function listUsersForAdmin() {
  const rows = await db.select().from(users).orderBy(desc(users.lastLoginAt)).limit(100);
  return rows.map((u) => ({
    id: u.id,
    tenantId: u.tenantId,
    email: u.email,
    displayName: u.displayName,
    role: sanitizeRole(u.role),
    isActive: u.isActive,
    lastLoginAt: u.lastLoginAt.toISOString(),
    createdAt: u.createdAt.toISOString(),
  }));
}

export async function updateUserRoleAdmin(params: {
  targetUserId: string;
  newRole: UserRole;
  actor: AuthenticatedUserContext;
  ipAddress?: string;
}): Promise<{ id: string; email: string; role: UserRole } | null> {
  return db.transaction(async (tx) => {
    const [existing] = await tx.select().from(users).where(eq(users.id, params.targetUserId)).limit(1);
    if (!existing) return null;

    const [updated] = await tx
      .update(users)
      .set({ role: params.newRole })
      .where(eq(users.id, params.targetUserId))
      .returning();

    await tx.insert(auditLogs).values({
      tenantId: existing.tenantId,
      actorUserId: params.actor.userId,
      actorEmail: params.actor.email,
      actorRole: params.actor.role,
      action: 'ROLE_UPDATED',
      resourceType: 'user',
      resourceId: existing.id,
      ipAddress: params.ipAddress ?? null,
      metadata: { targetEmail: existing.email, previousRole: existing.role, newRole: params.newRole },
    });

    return {
      id: updated.id,
      email: updated.email,
      role: sanitizeRole(updated.role),
    };
  });
}

/**
 * Deletes all test rows for a given test tenant prefix. Used only by integration tests.
 */
export async function cleanupTestTenant(tenantId: string): Promise<void> {
  await db.delete(auditLogs).where(eq(auditLogs.tenantId, tenantId));
  await db.delete(tenants).where(eq(tenants.id, tenantId));
}
