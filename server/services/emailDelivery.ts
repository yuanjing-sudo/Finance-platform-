import { createHmac, timingSafeEqual } from 'node:crypto';

function requiredEnv(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Email delivery is not configured: missing ${name}.`);
  return value;
}
function unsubscribeSecret(): string {
  const secret = requiredEnv('EMAIL_UNSUBSCRIBE_SECRET');
  if (secret.length < 32) throw new Error('EMAIL_UNSUBSCRIBE_SECRET must contain at least 32 characters.');
  return secret;
}
export function createUnsubscribeToken(userId: string, now = Date.now()): string {
  const payload = Buffer.from(`${userId}:${now}`).toString('base64url');
  const signature = createHmac('sha256', unsubscribeSecret()).update(payload).digest('base64url');
  return `${payload}.${signature}`;
}
export function verifyUnsubscribeToken(token: string, now = Date.now()): string | null {
  try {
    const [payload, signature, extra] = token.split('.');
    if (!payload || !signature || extra) return null;
    const expected = createHmac('sha256', unsubscribeSecret()).update(payload).digest();
    const supplied = Buffer.from(signature, 'base64url');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) return null;
    const decoded = Buffer.from(payload, 'base64url').toString('utf8');
    const separator = decoded.lastIndexOf(':');
    if (separator <= 0) return null;
    const userId = decoded.slice(0, separator);
    const issuedAt = Number(decoded.slice(separator + 1));
    if (!userId || !Number.isFinite(issuedAt) || issuedAt > now + 5 * 60_000 || now - issuedAt > 400 * 86400_000) return null;
    return userId;
  } catch {
    return null;
  }
}
export function getUnsubscribeUrl(userId: string): string {
  const base = requiredEnv('APP_URL').replace(/\/$/, '');
  const url = new URL('/api/email/unsubscribe', base);
  url.searchParams.set('token', createUnsubscribeToken(userId));
  return url.toString();
}

export async function sendWeeklyEmail(input: {
  to: string; subject: string; html: string; text: string;
  unsubscribeUrl: string; idempotencyKey: string;
}): Promise<string | null> {
  const apiKey = requiredEnv('RESEND_API_KEY');
  const from = requiredEnv('EMAIL_FROM');
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': input.idempotencyKey,
    },
    body: JSON.stringify({
      from,
      to: [input.to],
      subject: input.subject,
      html: input.html,
      text: input.text,
      headers: {
        'List-Unsubscribe': `<${input.unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    }),
    signal: AbortSignal.timeout(15_000),
  });
  const payload = await response.json().catch(() => ({})) as { id?: string; message?: string; name?: string };
  if (!response.ok) {
    const reason = typeof payload.message === 'string' ? payload.message : `Resend returned HTTP ${response.status}`;
    throw new Error(reason.slice(0, 400));
  }
  return typeof payload.id === 'string' ? payload.id : null;
}
