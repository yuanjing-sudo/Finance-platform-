import { Router } from 'express';
import { z } from 'zod';
import { calculatePortfolioRiskDiagnostics } from '../quant/portfolioRiskDiagnostics.ts';
import { createDistributedRateLimit } from '../../src/db/rateLimiter.ts';
import { requireAuth, requireRole } from '../../src/middleware/auth.ts';

export const portfolioRiskDiagnosticsRouter = Router();

const rateLimit = createDistributedRateLimit({
  namespace: 'portfolio-risk-diagnostics',
  limit: 12,
  windowSeconds: 60,
  message: 'Portfolio risk diagnostics rate limit reached. Retry shortly.',
});

const schema = z.object({
  returns: z.array(z.number().finite().gt(-1).max(100)).min(30).max(100000),
  periodsPerYear: z.number().int().min(1).max(366),
  annualRiskFreeRate: z.number().finite().gt(-1).max(10).optional(),
  minimumAcceptableAnnualReturn: z.number().finite().gt(-1).max(10).optional(),
  confidence: z.number().min(0.8).lt(0.999).optional(),
  benchmarkReturns: z.array(z.number().finite().gt(-1).max(100)).min(30).max(100000).optional(),
  bootstrapIterations: z.number().int().min(100).max(5000).optional(),
  seed: z.number().int().min(0).max(2147483647).optional(),
}).refine(value => !value.benchmarkReturns || value.benchmarkReturns.length === value.returns.length, {
  message: 'Benchmark returns must align one-for-one with portfolio returns.',
  path: ['benchmarkReturns'],
});

portfolioRiskDiagnosticsRouter.post(
  '/portfolio-risk-diagnostics',
  requireAuth,
  requireRole(['admin', 'analyst']),
  rateLimit,
  (req, res) => {
    const parsed = schema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({
        error: 'Invalid portfolio risk diagnostics request.',
        details: parsed.error.flatten(),
      });
    }
    try {
      return res.json({ result: calculatePortfolioRiskDiagnostics(parsed.data) });
    } catch (error) {
      return res.status(400).json({
        error: error instanceof Error ? error.message : 'Portfolio risk diagnostics failed.',
      });
    }
  },
);
