import { and, eq, lt, or, sql } from 'drizzle-orm';
import { db } from './index.ts';
import { emailDeliveryLogs, emailPreferences, users } from './schema.ts';

export interface WeeklyEmailSubscriber {
  userId: string;
  tenantId: string;
  email: string;
  displayName: string;
}

export async function getWeeklyEmailPreference(userId: string): Promise<boolean> {
  const [row] = await db.select({ enabled: emailPreferences.weeklyMarketUpdates })
    .from(emailPreferences).where(eq(emailPreferences.userId, userId)).limit(1);
  return row?.enabled ?? false;
}

export async function setWeeklyEmailPreference(input: {
  userId: string; tenantId: string; enabled: boolean;
}): Promise<boolean> {
  const now = new Date();
  const [row] = await db.insert(emailPreferences).values({
    userId: input.userId,
    tenantId: input.tenantId,
    weeklyMarketUpdates: input.enabled,
    consentedAt: input.enabled ? now : null,
    updatedAt: now,
  }).onConflictDoUpdate({
    target: emailPreferences.userId,
    set: {
      tenantId: input.tenantId,
      weeklyMarketUpdates: input.enabled,
      consentedAt: input.enabled ? now : null,
      updatedAt: now,
    },
  }).returning({ enabled: emailPreferences.weeklyMarketUpdates });
  return row.enabled;
}

export async function listWeeklyEmailSubscribers(): Promise<WeeklyEmailSubscriber[]> {
  const rows = await db.select({
    userId: users.id,
    tenantId: users.tenantId,
    email: users.email,
    displayName: users.displayName,
  }).from(emailPreferences)
    .innerJoin(users, eq(emailPreferences.userId, users.id))
    .where(and(eq(emailPreferences.weeklyMarketUpdates, true), eq(users.isActive, true), eq(users.emailVerified, true)));
  return rows.filter((row) => row.email.includes('@'));
}

/**
 * Claims one user/week delivery. A unique user+week constraint plus a short
 * processing lease prevents duplicate sends across horizontally scaled jobs.
 * Failed or abandoned attempts can be retried at most three times.
 */
export async function claimWeeklyEmailDelivery(input: {
  userId: string; tenantId: string; reportWeek: string;
}): Promise<boolean> {
  const now = new Date();
  const idempotencyKey = `weekly-market:${input.userId}:${input.reportWeek}`;
  const [created] = await db.insert(emailDeliveryLogs).values({
    idempotencyKey,
    userId: input.userId,
    tenantId: input.tenantId,
    reportWeek: input.reportWeek,
    status: 'PROCESSING',
    attemptCount: 1,
    lastAttemptAt: now,
  }).onConflictDoNothing().returning({ idempotencyKey: emailDeliveryLogs.idempotencyKey });
  if (created) return true;

  const staleBefore = new Date(now.getTime() - 15 * 60 * 1000);
  const [claimed] = await db.update(emailDeliveryLogs).set({
    status: 'PROCESSING',
    attemptCount: sql`${emailDeliveryLogs.attemptCount} + 1`,
    lastAttemptAt: now,
    lastError: null,
  }).where(and(
    eq(emailDeliveryLogs.idempotencyKey, idempotencyKey),
    lt(emailDeliveryLogs.attemptCount, 3),
    or(
      eq(emailDeliveryLogs.status, 'FAILED'),
      and(eq(emailDeliveryLogs.status, 'PROCESSING'), lt(emailDeliveryLogs.lastAttemptAt, staleBefore)),
    ),
  )).returning({ idempotencyKey: emailDeliveryLogs.idempotencyKey });
  return Boolean(claimed);
}

export async function markWeeklyEmailSent(input: {
  userId: string; reportWeek: string; providerMessageId: string | null;
}): Promise<void> {
  const idempotencyKey = `weekly-market:${input.userId}:${input.reportWeek}`;
  await db.update(emailDeliveryLogs).set({
    status: 'SENT',
    providerMessageId: input.providerMessageId,
    lastError: null,
    sentAt: new Date(),
  }).where(eq(emailDeliveryLogs.idempotencyKey, idempotencyKey));
}

export async function markWeeklyEmailFailed(input: {
  userId: string; reportWeek: string; error: string;
}): Promise<void> {
  const idempotencyKey = `weekly-market:${input.userId}:${input.reportWeek}`;
  await db.update(emailDeliveryLogs).set({
    status: 'FAILED',
    lastError: input.error.slice(0, 500),
  }).where(eq(emailDeliveryLogs.idempotencyKey, idempotencyKey));
}
