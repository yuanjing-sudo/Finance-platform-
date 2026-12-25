import { Router } from 'express';
import { z } from 'zod';
import {
  listAuditLogs,
  listUsersForAdmin,
  updateUserRoleAdmin,
  getTenantPortfolioState,
  type UserRole,
} from '../../src/db/repository.ts';
import { createDistributedRateLimit } from '../../src/db/rateLimiter.ts';
import { requireAuth, requireRole, type AuthRequest } from '../../src/middleware/auth.ts';
import {
  computeCorrelatedMonteCarlo,
  computeSecurityFactorHac,
} from '../engines/factorEconometricsEngine.ts';
import {
  ensurePitReferenceSeeded,
  getPitVendorLicensingStatus,
  queryCorporateActions,
  queryDelistedSecurities,
  queryPitFundamentals,
  syncYahooCorporateActions,
} from '../data/pitDataService.ts';
import { getSecurityUniverse } from '../engines/quantEngine.ts';
import { getPublicReferencePortfolio } from '../store.ts';

export const enterpriseRouter = Router();

const standardRateLimit = createDistributedRateLimit({
  namespace: 'enterprise-api',
  limit: 120,
  windowSeconds: 60,
});

// ---------- Authenticated Identity & RBAC ----------

enterpriseRouter.get('/auth/me', requireAuth, (req: AuthRequest, res) => {
  res.json({
    user: req.auth,
  });
});

enterpriseRouter.get('/audit', requireAuth, standardRateLimit, async (req: AuthRequest, res) => {
  try {
    const auth = req.auth!;
    const includeAll = auth.role === 'admin' && req.query.scope === 'all';
    const limit = Number(req.query.limit) || 50;
    const logs = await listAuditLogs({
      tenantId: auth.tenantId,
      includeAllTenants: includeAll,
      limit,
    });
    res.json({
      tenantId: auth.tenantId,
      scope: includeAll ? 'all' : 'tenant',
      logs,
    });
  } catch (err) {
    console.error('Audit list error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load audit trail.' });
  }
});

enterpriseRouter.get('/admin/users', requireAuth, requireRole(['admin']), standardRateLimit, async (_req, res) => {
  try {
    const users = await listUsersForAdmin();
    res.json({ users });
  } catch (err) {
    console.error('Admin user list error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to list workspace users.' });
  }
});

const roleUpdateSchema = z.object({
  role: z.enum(['admin', 'trader', 'analyst', 'viewer']),
});

enterpriseRouter.patch(
  '/admin/users/:id/role',
  requireAuth,
  requireRole(['admin']),
  standardRateLimit,
  async (req: AuthRequest, res) => {
    const parsed = roleUpdateSchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid role value.' });
      return;
    }
    try {
      const updated = await updateUserRoleAdmin({
        targetUserId: req.params.id,
        newRole: parsed.data.role as UserRole,
        actor: req.auth!,
        ipAddress: req.ip,
      });
      if (!updated) {
        res.status(404).json({ error: 'User not found.' });
        return;
      }
      res.json({ user: updated });
    } catch (err) {
      console.error('Role update error:', err instanceof Error ? err.message : 'unknown');
      res.status(500).json({ error: 'Unable to update user role.' });
    }
  },
);

// ---------- Econometrics: Newey-West HAC & Correlated Multivariate MC ----------

enterpriseRouter.get('/analytics/factors/:ticker', standardRateLimit, (req, res) => {
  try {
    const result = computeSecurityFactorHac(req.params.ticker);
    if (!result) {
      res.status(404).json({ error: 'Security not found.' });
      return;
    }
    res.json(result);
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Factor regression failed.' });
  }
});

enterpriseRouter.get('/portfolio/correlated-mc', requireAuth, standardRateLimit, async (req: AuthRequest, res) => {
  try {
    const state = await getTenantPortfolioState(req.auth!.tenantId);
    const horizonDays = Number(req.query.horizonDays) || 63;
    const paths = Number(req.query.paths) || 1000;
    const mc = computeCorrelatedMonteCarlo(state.cash, state.positions, { horizonDays, paths });
    res.json(mc);
  } catch (err) {
    console.error('Correlated MC error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Failed to run correlated Monte Carlo simulation.' });
  }
});

// Public preview simulation using reference portfolio when signed out
enterpriseRouter.get('/analytics/reference-correlated-mc', standardRateLimit, (req, res) => {
  try {
    const ref = getPublicReferencePortfolio();
    const horizonDays = Number(req.query.horizonDays) || 63;
    const paths = Number(req.query.paths) || 800;
    const mc = computeCorrelatedMonteCarlo(ref.cash, ref.positions, { horizonDays, paths });
    res.json(mc);
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Simulation failed.' });
  }
});

// ---------- Point-in-Time Fundamentals, Corporate Actions & Delisted Universe ----------

enterpriseRouter.get('/pit/overview', standardRateLimit, async (req, res) => {
  try {
    const counts = await ensurePitReferenceSeeded();
    const asOfDate = typeof req.query.asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.asOfDate)
      ? req.query.asOfDate
      : new Date().toISOString().slice(0, 10);

    const [pit, actions, delisted] = await Promise.all([
      queryPitFundamentals({ asOfDate }),
      queryCorporateActions(),
      queryDelistedSecurities(),
    ]);

    res.json({
      asOfDate: pit.asOfDate,
      counts,
      vendors: getPitVendorLicensingStatus(),
      fundamentalsSample: pit.rows,
      corporateActions: actions,
      delistedSecurities: delisted,
      survivorshipWarning:
        'Backtests excluding delisted tickers overstate annualized equity returns by 1.2%–2.8%. Toggle includeDelisted=true to include failed/acquired securities.',
    });
  } catch (err) {
    console.error('PIT overview error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load point-in-time dataset.' });
  }
});

enterpriseRouter.get('/pit/universe', standardRateLimit, async (req, res) => {
  try {
    const includeDelisted = req.query.includeDelisted === 'true';
    const active = getSecurityUniverse().map((s) => ({
      ticker: s.ticker,
      company: s.company,
      sector: s.sector,
      status: 'ACTIVE' as const,
      price: s.price,
      marketCapB: s.marketCapB,
      delistDate: null as string | null,
      delistReason: null as string | null,
    }));
    if (!includeDelisted) {
      res.json({ includeDelisted: false, total: active.length, items: active });
      return;
    }
    const delisted = (await queryDelistedSecurities()).map((d) => ({
      ticker: d.ticker,
      company: d.companyName,
      sector: d.sector,
      status: 'DELISTED' as const,
      price: d.finalPrice,
      marketCapB: d.peakMarketCapB,
      delistDate: d.delistDate,
      delistReason: d.delistReason,
    }));
    res.json({
      includeDelisted: true,
      activeCount: active.length,
      delistedCount: delisted.length,
      total: active.length + delisted.length,
      items: [...active, ...delisted],
    });
  } catch (err) {
    console.error('PIT universe error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load universe.' });
  }
});

enterpriseRouter.get('/pit/filings/:ticker', standardRateLimit, async (req, res) => {
  try {
    const asOfDate =
      typeof req.query.asOfDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.asOfDate)
        ? req.query.asOfDate
        : undefined;
    const includeAllRevisions = req.query.allRevisions === 'true';
    const result = await queryPitFundamentals({
      ticker: req.params.ticker,
      asOfDate,
      includeAllRevisions,
    });
    res.json(result);
  } catch (err) {
    console.error('PIT filings error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load point-in-time filings.' });
  }
});

enterpriseRouter.get('/pit/corporate-actions/:ticker', standardRateLimit, async (req, res) => {
  try {
    const shouldSync = req.query.sync === '1';
    if (shouldSync) {
      const synced = await syncYahooCorporateActions(req.params.ticker);
      res.json(synced);
      return;
    }
    const actions = await queryCorporateActions(req.params.ticker);
    res.json({
      ticker: req.params.ticker.toUpperCase(),
      synced: 0,
      source: 'PostgreSQL Corporate Actions Ledger',
      actions,
    });
  } catch (err) {
    console.error('Corporate actions error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load corporate actions.' });
  }
});

enterpriseRouter.get('/pit/delisted', standardRateLimit, async (req, res) => {
  try {
    const sector = typeof req.query.sector === 'string' && req.query.sector ? req.query.sector : undefined;
    const items = await queryDelistedSecurities(sector);
    res.json({ count: items.length, items });
  } catch (err) {
    console.error('Delisted archive error:', err instanceof Error ? err.message : 'unknown');
    res.status(500).json({ error: 'Unable to load delisted securities archive.' });
  }
});
