import type { Request, Response, NextFunction } from 'express';
import { verifyBearerToken } from '../lib/firebase-admin.ts';
import { syncUserAndTenant, type AuthenticatedUserContext, type UserRole } from '../db/repository.ts';

export interface AuthRequest extends Request {
  auth?: AuthenticatedUserContext;
}

function extractBearerToken(req: Request): string | null {
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) return null;
  const token = header.slice('Bearer '.length).trim();
  return token.length > 0 ? token : null;
}

/**
 * Verifies the Firebase ID token server-side and resolves the user's PostgreSQL
 * profile, RBAC role, and isolated tenant ID.
 */
export async function requireAuth(req: AuthRequest, res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    res.status(401).json({ error: 'Authentication required. Please sign in to access this workspace.' });
    return;
  }
  try {
    const decoded = await verifyBearerToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    if (!email) {
      res.status(401).json({ error: 'Verified account email is required.' });
      return;
    }
    const displayName = decoded.name ?? email.split('@')[0];
    const user = await syncUserAndTenant({
      uid: decoded.uid,
      email,
      displayName,
      emailVerified: decoded.email_verified === true,
    });
    if (!user.isActive) {
      res.status(403).json({ error: 'This workspace account is inactive. Contact an administrator.' });
      return;
    }
    req.auth = user;
    next();
  } catch (err) {
    console.warn('Auth verification failed:', err instanceof Error ? err.message : 'Invalid token');
    res.status(401).json({ error: 'Invalid or expired authentication session. Please sign in again.' });
  }
}

/**
 * Populates req.auth when a valid Bearer token is present, otherwise allows
 * unauthenticated access for public read endpoints.
 */
export async function optionalAuth(req: AuthRequest, _res: Response, next: NextFunction): Promise<void> {
  const token = extractBearerToken(req);
  if (!token) {
    next();
    return;
  }
  try {
    const decoded = await verifyBearerToken(token);
    const email = (decoded.email ?? '').toLowerCase();
    if (email) {
      const user = await syncUserAndTenant({
        uid: decoded.uid,
        email,
        displayName: decoded.name ?? email.split('@')[0],
        emailVerified: decoded.email_verified === true,
      });
      if (user.isActive) req.auth = user;
    }
  } catch {
    // Public endpoints gracefully degrade when optional token is invalid/stale
  }
  next();
}

/**
 * Role-based access control gate. Must run after requireAuth.
 */
export function requireRole(allowedRoles: UserRole[]) {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.auth) {
      res.status(401).json({ error: 'Authentication required.' });
      return;
    }
    if (!allowedRoles.includes(req.auth.role)) {
      res.status(403).json({
        error: `Access denied. Required role: ${allowedRoles.join(' or ')}. Your role: ${req.auth.role}.`,
      });
      return;
    }
    next();
  };
}
