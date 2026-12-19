import crypto from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { users } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import { verifyTelegramSessionToken } from '../lib/telegram-auth.ts';
import { maybeCreditReferralForSignup } from '../services/portfolio.ts';

const INITIAL_ADMIN_EMAIL = 'elliottneowavee@gmail.com';

export interface AuthenticatedDbUser {
  id: number;
  uid: string;
  telegramId: string | null;
  username: string | null;
  fullName: string | null;
  email: string | null;
  role: string;
  accountStatus: string;
  investmentStatus: string;
  language: string;
  referralCode: string;
  referredByUserId: number | null;
  createdAt: Date;
}

export interface AuthRequest extends Request {
  dbUser?: AuthenticatedDbUser;
}

export function isConfiguredAdmin(email?: string | null, telegramId?: string | null): boolean {
  const envEmails = (process.env['ADMIN_EMAILS'] ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const allowedEmails = new Set([INITIAL_ADMIN_EMAIL.toLowerCase(), ...envEmails]);

  if (email && allowedEmails.has(email.toLowerCase())) {
    return true;
  }

  const envTgIds = (process.env['TELEGRAM_ADMIN_IDS'] ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (telegramId && envTgIds.includes(telegramId)) {
    return true;
  }

  return false;
}

export function generateReferralCode(seed: string): string {
  const digest = crypto.createHash('sha256').update(seed + ':' + Date.now()).digest('hex');
  return 'MW-' + digest.slice(0, 8).toUpperCase();
}

export async function syncFirebaseUser(params: {
  uid: string;
  email?: string | null;
  name?: string | null;
  referralCodeHint?: string | null;
}): Promise<AuthenticatedDbUser> {
  const existing = await db.select().from(users).where(eq(users.uid, params.uid)).limit(1);
  const shouldBeAdmin = isConfiguredAdmin(params.email, null);

  if (existing.length > 0) {
    const current = existing[0];
    const nextRole = shouldBeAdmin ? 'admin' : current.role;
    const [updated] = await db
      .update(users)
      .set({
        email: params.email ?? current.email,
        fullName: current.fullName ?? params.name ?? null,
        role: nextRole,
        updatedAt: new Date(),
      })
      .where(eq(users.id, current.id))
      .returning();
    return updated;
  }

  let referredByUserId: number | null = null;
  if (params.referralCodeHint) {
    const refRows = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.referralCode, params.referralCodeHint.trim().toUpperCase()))
      .limit(1);
    if (refRows.length > 0) {
      referredByUserId = refRows[0].id;
    }
  }

  const [inserted] = await db
    .insert(users)
    .values({
      uid: params.uid,
      email: params.email ?? null,
      fullName: params.name ?? null,
      role: shouldBeAdmin ? 'admin' : 'user',
      referralCode: generateReferralCode(params.uid),
      referredByUserId,
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email: params.email ?? null,
        updatedAt: new Date(),
      },
    })
    .returning();

  if (referredByUserId && inserted.referredByUserId === referredByUserId) {
    await maybeCreditReferralForSignup(referredByUserId, inserted.id);
  }

  return inserted;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Unauthorized: Missing bearer token' });
    return;
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Empty token' });
    return;
  }

  try {
    if (token.startsWith('tg.')) {
      const payload = verifyTelegramSessionToken(token);
      if (!payload) {
        res.status(401).json({ error: 'Unauthorized: Invalid or expired Telegram session' });
        return;
      }
      const rows = await db.select().from(users).where(eq(users.uid, payload.uid)).limit(1);
      if (rows.length === 0) {
        res.status(401).json({ error: 'Unauthorized: User account not found' });
        return;
      }
      const user = rows[0];
      if (user.accountStatus === 'restricted') {
        res.status(403).json({ error: 'Account access is restricted' });
        return;
      }
      req.dbUser = user;
      next();
      return;
    }

    const decoded = await adminAuth.verifyIdToken(token);
    const refHint = req.headers['x-referral-code'];
    const dbUser = await syncFirebaseUser({
      uid: decoded.uid,
      email: decoded.email ?? null,
      name: typeof decoded.name === 'string' ? decoded.name : null,
      referralCodeHint: typeof refHint === 'string' ? refHint : null,
    });

    if (dbUser.accountStatus === 'restricted') {
      res.status(403).json({ error: 'Account access is restricted' });
      return;
    }

    req.dbUser = dbUser;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'Unauthorized: Token verification failed' });
  }
};

export const requireAdmin = (req: AuthRequest, res: Response, next: NextFunction): void => {
  if (!req.dbUser || req.dbUser.role !== 'admin') {
    res.status(403).json({ error: 'Forbidden: Administrator role required' });
    return;
  }
  next();
};
