import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { eq } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { patientProfiles, users } from '../db/schema.ts';

export type UserRole =
  | 'patient'
  | 'technician'
  | 'operations_manager'
  | 'lab_admin'
  | 'super_admin';

export interface AuthenticatedDbUser {
  id: number;
  uid: string;
  fullName: string;
  email: string;
  mobileNumber: string;
  mobileVerified: boolean;
  role: UserRole;
  isActive: boolean;
  dpdpConsentAccepted: boolean;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedDbUser;
}

// Ephemeral in-memory signing secret if SESSION_SECRET is not provided in env
const SIGNING_KEY =
  process.env.SESSION_SECRET || crypto.randomBytes(32).toString('hex');

const PRIMARY_ADMIN_EMAIL = 'abhishekyadav898318@gmail.com';

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, storedHash: string | null): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, keyHex] = storedHash.split(':');
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

export function createAppToken(userId: number, uid: string, role: UserRole): string {
  const payload = Buffer.from(
    JSON.stringify({
      userId,
      uid,
      role,
      exp: Date.now() + 1000 * 60 * 60 * 12, // 12h expiry
    })
  ).toString('base64url');
  const sig = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  return `mh.${payload}.${sig}`;
}

export function verifyAppToken(
  token: string
): { userId: number; uid: string; role: UserRole } | null {
  if (!token.startsWith('mh.')) return null;
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [, payload, sig] = parts;
  const expected = crypto
    .createHmac('sha256', SIGNING_KEY)
    .update(payload)
    .digest('base64url');
  const sigBuf = Buffer.from(sig);
  const expBuf = Buffer.from(expected);
  if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    if (!decoded.exp || decoded.exp < Date.now()) return null;
    return { userId: decoded.userId, uid: decoded.uid, role: decoded.role };
  } catch {
    return null;
  }
}

export function createSignedFileToken(reportId: number, userId: number, ttlSeconds = 120): string {
  const exp = Date.now() + ttlSeconds * 1000;
  const payload = `${reportId}:${userId}:${exp}`;
  const sig = crypto.createHmac('sha256', SIGNING_KEY).update(payload).digest('base64url');
  return `${exp}.${sig}`;
}

export function verifySignedFileToken(reportId: number, userId: number, token: string): boolean {
  const parts = token.split('.');
  if (parts.length !== 2) return false;
  const [expStr, sig] = parts;
  const exp = Number(expStr);
  if (!Number.isFinite(exp) || exp < Date.now()) return false;
  const payload = `${reportId}:${userId}:${exp}`;
  const expected = crypto.createHmac('sha256', SIGNING_KEY).update(payload).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export async function syncFirebaseUser(uid: string, email: string, name?: string) {
  const normalizedEmail = email.toLowerCase();
  const isOwnerAdmin = normalizedEmail === PRIMARY_ADMIN_EMAIL;

  const existingByEmail = await db
    .select()
    .from(users)
    .where(eq(users.email, normalizedEmail))
    .limit(1);

  if (existingByEmail.length > 0) {
    const row = existingByEmail[0];
    if (row.uid !== uid) {
      const updated = await db
        .update(users)
        .set({ uid, updatedAt: new Date() })
        .where(eq(users.id, row.id))
        .returning();
      return updated[0];
    }
    return row;
  }

  const inserted = await db
    .insert(users)
    .values({
      uid,
      fullName: name || normalizedEmail.split('@')[0],
      email: normalizedEmail,
      mobileNumber: '+91-9800000000',
      mobileVerified: true,
      role: isOwnerAdmin ? 'super_admin' : 'patient',
      dpdpConsentAccepted: true,
      dpdpConsentAt: new Date(),
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email: normalizedEmail,
        updatedAt: new Date(),
      },
    })
    .returning();

  const user = inserted[0];
  await db
    .insert(patientProfiles)
    .values({ userId: user.id, age: 30, gender: 'prefer_not_to_say' })
    .onConflictDoNothing();

  return user;
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
  }

  const token = authHeader.slice(7).trim();

  try {
    // 1. Check MediHome signed app token
    if (token.startsWith('mh.')) {
      const decoded = verifyAppToken(token);
      if (!decoded) {
        return res.status(401).json({ error: 'Unauthorized: Session expired or invalid' });
      }
      const rows = await db
        .select()
        .from(users)
        .where(eq(users.id, decoded.userId))
        .limit(1);
      if (rows.length === 0 || !rows[0].isActive) {
        return res.status(403).json({ error: 'Account inactive or not found' });
      }
      req.authUser = {
        id: rows[0].id,
        uid: rows[0].uid,
        fullName: rows[0].fullName,
        email: rows[0].email,
        mobileNumber: rows[0].mobileNumber,
        mobileVerified: rows[0].mobileVerified,
        role: rows[0].role as UserRole,
        isActive: rows[0].isActive,
        dpdpConsentAccepted: rows[0].dpdpConsentAccepted,
      };
      return next();
    }

    // 2. Verify Firebase ID Token (Google Sign-In)
    const decodedFirebase = await adminAuth.verifyIdToken(token);
    if (!decodedFirebase.email) {
      return res.status(401).json({ error: 'Unauthorized: Firebase token missing email' });
    }
    const dbUser = await syncFirebaseUser(
      decodedFirebase.uid,
      decodedFirebase.email,
      decodedFirebase.name
    );
    if (!dbUser.isActive) {
      return res.status(403).json({ error: 'Account suspended. Contact administrator.' });
    }
    req.authUser = {
      id: dbUser.id,
      uid: dbUser.uid,
      fullName: dbUser.fullName,
      email: dbUser.email,
      mobileNumber: dbUser.mobileNumber,
      mobileVerified: dbUser.mobileVerified,
      role: dbUser.role as UserRole,
      isActive: dbUser.isActive,
      dpdpConsentAccepted: dbUser.dpdpConsentAccepted,
    };
    return next();
  } catch (err) {
    console.error('Authentication error:', err);
    return res.status(401).json({ error: 'Unauthorized: Invalid authentication token' });
  }
};

export const requireRole = (allowedRoles: UserRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Unauthorized' });
    }
    if (!allowedRoles.includes(req.authUser.role)) {
      return res.status(403).json({
        error: `Forbidden: Requires role ${allowedRoles.join(' or ')}`,
      });
    }
    return next();
  };
};
