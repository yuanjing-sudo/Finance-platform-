import { timingSafeEqual } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { requireAuth, type AuthRequest } from '../../src/middleware/auth.ts';
import { appendAuditLog } from '../../src/db/repository.ts';
import {
  claimWeeklyEmailDelivery,
  listWeeklyEmailSubscribers,
  markWeeklyEmailFailed,
  markWeeklyEmailSent,
  getWeeklyEmailPreference,
  setWeeklyEmailPreference,
} from '../../src/db/emailRepository.ts';
import { ALL_SECURITY_SEEDS, ALL_CATALYSTS, ALL_NEWS, getMarketRegime, getSecurityUniverse, invalidateQuantCache } from '../engines/quantEngine.ts';
import { MARKET_INDICES, SECTOR_ROTATION } from '../data/marketData.ts';
import { getLiveDataSourceLabel, getLiveTimestamp, syncLiveEquitiesAndIndices } from '../data/liveMarketService.ts';
import { buildWeeklyMarketDigest, isoWeekKey } from '../services/weeklyMarketDigest.ts';
import { getUnsubscribeUrl, sendWeeklyEmail, verifyUnsubscribeToken } from '../services/emailDelivery.ts';

export const emailRouter = Router();

emailRouter.get('/email/preferences', requireAuth, async (req: AuthRequest, res) => {
  try {
    const enabled = await getWeeklyEmailPreference(req.auth!.userId);
    res.json({ email: req.auth!.email, emailVerified: req.auth!.emailVerified, weeklyMarketUpdates: enabled && req.auth!.emailVerified });
  } catch {
    res.status(500).json({ error: 'Unable to load email preferences.' });
  }
});

emailRouter.put('/email/preferences', requireAuth, async (req: AuthRequest, res) => {
  const parsed = z.object({ weeklyMarketUpdates: z.boolean() }).safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'weeklyMarketUpdates must be a boolean.' });
  if (parsed.data.weeklyMarketUpdates && !req.auth!.emailVerified) {
    return res.status(403).json({ error: 'Verify your email address with your sign-in provider before subscribing.' });
  }
  try {
    const enabled = await setWeeklyEmailPreference({
      userId: req.auth!.userId,
      tenantId: req.auth!.tenantId,
      enabled: parsed.data.weeklyMarketUpdates,
    });
    try {
      await appendAuditLog({
        tenantId: req.auth!.tenantId,
        actorUserId: req.auth!.userId,
        actorEmail: req.auth!.email,
        actorRole: req.auth!.role,
        action: enabled ? 'EMAIL_WEEKLY_OPT_IN' : 'EMAIL_WEEKLY_OPT_OUT',
        resourceType: 'email_preference',
        resourceId: req.auth!.userId,
        metadata: { channel: 'weekly_market_digest' },
      });
    } catch {
      // Preference persistence is authoritative; audit-log failure must not undo the user's setting.
    }
    res.json({ email: req.auth!.email, emailVerified: req.auth!.emailVerified, weeklyMarketUpdates: enabled });
  } catch {
    res.status(500).json({ error: 'Unable to save email preferences.' });
  }
});

async function unsubscribeFromToken(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const userId = verifyUnsubscribeToken(token);
  if (!userId) return false;
  // The tenant is read from the authenticated user record via the preference row;
  // the user ID is only accepted after its HMAC signature has been verified.
  const { db } = await import('../../src/db/index.ts');
  const { users } = await import('../../src/db/schema.ts');
  const { eq } = await import('drizzle-orm');
  const [user] = await db.select({ tenantId: users.tenantId, email: users.email, role: users.role }).from(users).where(eq(users.id, userId)).limit(1);
  if (!user) return true;
  await setWeeklyEmailPreference({ userId, tenantId: user.tenantId, enabled: false });
  try {
    await appendAuditLog({
      tenantId: user.tenantId,
      actorUserId: userId,
      actorEmail: user.email,
      actorRole: user.role,
      action: 'EMAIL_WEEKLY_UNSUBSCRIBED',
      resourceType: 'email_preference',
      resourceId: userId,
      metadata: { channel: 'weekly_market_digest', source: 'unsubscribe_link' },
    });
  } catch {
    // Unsubscribe persistence is authoritative; audit failure must not block opt-out.
  }
  return true;
}

emailRouter.get('/email/unsubscribe', async (req, res) => {
  const token = typeof req.query.token === 'string' ? req.query.token : '';
  if (!token || !verifyUnsubscribeToken(token)) return res.status(400).send('This unsubscribe link is invalid or expired.');
  // GET only displays confirmation so link scanners do not silently unsubscribe users.
  const action = `/api/email/unsubscribe?token=${encodeURIComponent(token)}`;
  res.status(200).type('html').send(`<!doctype html><html><body style="font-family:Arial,sans-serif;max-width:560px;margin:60px auto;padding:20px;color:#172033"><h1>Unsubscribe from weekly updates?</h1><p>Confirm below to stop Meridian weekly market emails.</p><form method="POST" action="${action}"><button type="submit" style="background:#0e7490;color:white;border:0;padding:12px 18px;cursor:pointer">Confirm unsubscribe</button></form></body></html>`);
});

emailRouter.post('/email/unsubscribe', async (req, res) => {
  try {
    const token = typeof req.query.token === 'string' ? req.query.token : undefined;
    const ok = await unsubscribeFromToken(token);
    if (!ok) return res.status(400).json({ error: 'Invalid or expired unsubscribe token.' });
    res.status(200).json({ ok: true });
  } catch {
    res.status(500).json({ error: 'Unable to process unsubscribe request.' });
  }
});

function constantTimeSecretMatch(expected: string, supplied: string): boolean {
  const a = Buffer.from(expected);
  const b = Buffer.from(supplied);
  return a.length === b.length && timingSafeEqual(a, b);
}

emailRouter.post('/jobs/weekly-market-digest', async (req, res) => {
  const secret = process.env.CRON_SECRET;
  if (!secret || secret.length < 32) return res.status(503).json({ error: 'Weekly email scheduler is not configured.' });
  const bearer = req.header('authorization')?.replace(/^Bearer\s+/i, '') ?? '';
  const supplied = req.header('x-cron-secret') ?? bearer;
  if (!constantTimeSecretMatch(secret, supplied)) return res.status(401).json({ error: 'Unauthorized scheduler request.' });

  const required = ['RESEND_API_KEY', 'EMAIL_FROM', 'EMAIL_UNSUBSCRIBE_SECRET', 'APP_URL'];
  const missing = required.filter((name) => !process.env[name]?.trim());
  if (missing.length) return res.status(503).json({ error: 'Email delivery is not configured.', missing });

  const now = new Date();
  const reportWeek = isoWeekKey(now);
  const warnings: string[] = [];
  try {
    const subscribers = await listWeeklyEmailSubscribers();
    if (subscribers.length === 0) {
      return res.json({ ok: true, reportWeek, subscribers: 0, sent: 0, skipped: 0, failed: 0, message: 'No verified users have opted in.' });
    }
    try {
      const syncResult = await syncLiveEquitiesAndIndices(ALL_SECURITY_SEEDS.map((security) => security.ticker));
      invalidateQuantCache();
      if (syncResult.equitiesSynced < Math.ceil(ALL_SECURITY_SEEDS.length * 0.6)) {
        warnings.push(`Only ${syncResult.equitiesSynced}/${ALL_SECURITY_SEEDS.length} tracked equities refreshed successfully; some values may be stale or simulated.`);
      }
    } catch {
      warnings.push('Live market refresh failed; the report uses the most recent available snapshot.');
    }

    const universe = getSecurityUniverse();
    const regime = getMarketRegime();
    const dataSource = getLiveDataSourceLabel();
    if (/simulat|reference|fallback|stale|unavailable/i.test(dataSource)) {
      warnings.push('Market data is not fully live. Reference or simulated values may appear; verify all figures before relying on them.');
    }
    if (!/Live Yahoo Finance/i.test(dataSource)) {
      warnings.push('A successful refresh from the primary equity quote provider was not confirmed for this report.');
    }

    const today = now.toISOString().slice(0, 10);
    const weekAhead = new Date(now.getTime() + 14 * 86400_000).toISOString().slice(0, 10);
    const digestInput = {
      reportWeek,
      generatedAt: getLiveTimestamp() || now.toISOString(),
      dataSource,
      regime: {
        label: regime.primaryRegime,
        score: regime.regimeScore,
        confidence: regime.confidence,
        summary: regime.summary,
      },
      indices: MARKET_INDICES.map(x => ({ symbol: x.symbol, name: x.name, price: x.price, changePct: x.changePct, trend: x.trend })),
      sectors: [...SECTOR_ROTATION].sort((a, b) => a.rsRank - b.rsRank).slice(0, 8).map(x => ({
        sector: x.sector, etf: x.etf, change1w: x.change1w, change1m: x.change1m, rank: x.rsRank,
      })),
      researchWatchlist: [...universe].sort((a, b) => b.setup.total - a.setup.total).slice(0, 8).map(x => ({
        ticker: x.ticker, company: x.company, sector: x.sector, price: x.price,
        changePct: x.changePct, setupScore: x.setup.total, confidence: x.setup.confidenceLabel,
      })),
      catalysts: [...ALL_CATALYSTS].filter(x => x.date >= today && x.date <= weekAhead)
        .sort((a, b) => a.date.localeCompare(b.date)).slice(0, 10).map(x => ({
          date: x.date, ticker: x.ticker, title: x.title, importance: x.importance, source: x.source,
        })),
      news: [...ALL_NEWS].filter(x => {
        const t = Date.parse(x.publishedAt);
        return Number.isFinite(t) && t >= now.getTime() - 7 * 86400_000 && t <= now.getTime() + 5 * 60_000;
      }).sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt)).slice(0, 10).map(x => ({
        publishedAt: x.publishedAt, ticker: x.ticker, headline: x.headline, source: x.source, sentiment: x.sentiment,
      })),
      warnings,
    };

    let sent = 0, skipped = 0, failed = 0;
    for (const subscriber of subscribers) {
      const claimed = await claimWeeklyEmailDelivery({
        userId: subscriber.userId, tenantId: subscriber.tenantId, reportWeek,
      });
      if (!claimed) { skipped++; continue; }
      try {
        const unsubscribeUrl = getUnsubscribeUrl(subscriber.userId);
        const digest = buildWeeklyMarketDigest(digestInput, unsubscribeUrl);
        const message = await sendWeeklyEmail({
          to: subscriber.email,
          subject: digest.subject,
          html: digest.html,
          text: digest.text,
          unsubscribeUrl,
          idempotencyKey: `weekly-market-${subscriber.userId}-${reportWeek}`,
        });
        await markWeeklyEmailSent({ userId: subscriber.userId, reportWeek, providerMessageId: message });
        sent++;
      } catch (error) {
        await markWeeklyEmailFailed({
          userId: subscriber.userId, reportWeek,
          error: error instanceof Error ? error.message : 'Unknown email delivery failure.',
        });
        failed++;
      }
    }
    res.status(failed > 0 ? 500 : 200).json({
      ok: failed === 0, reportWeek, subscribers: subscribers.length, sent, skipped, failed,
      dataSource, warnings,
    });
  } catch (error) {
    console.error('Weekly market digest job failed:', error instanceof Error ? error.message : 'unknown');
    res.status(500).json({ error: 'Weekly market digest job failed.' });
  }
});
