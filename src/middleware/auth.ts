import type { NextFunction, Request, Response } from 'express';
import { eq, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import { profiles, users, type UserPermissions } from '../db/schema.ts';
import { adminAuth } from '../lib/firebase-admin.ts';
import {
  getDefaultPermissions,
  resolveEffectivePermissions,
  verifySessionToken,
} from '../lib/security.ts';

export interface AuthenticatedUser {
  id: number;
  uid: string;
  username: string;
  email: string;
  role: string;
  isActive: boolean;
  permissions: UserPermissions;
  fullName: string;
  position: string | null;
  phone: string | null;
  avatarUrl: string | null;
  themePreference: string;
}

export interface AuthRequest extends Request {
  authUser?: AuthenticatedUser;
}

async function getUserById(userId: number): Promise<AuthenticatedUser | null> {
  const rows = await db
    .select({
      id: users.id,
      uid: users.uid,
      username: users.username,
      email: users.email,
      role: users.role,
      isActive: users.isActive,
      permissions: users.permissions,
      fullName: profiles.fullName,
      position: profiles.position,
      phone: profiles.phone,
      avatarUrl: profiles.avatarUrl,
      themePreference: profiles.themePreference,
    })
    .from(users)
    .leftJoin(profiles, eq(profiles.userId, users.id))
    .where(eq(users.id, userId))
    .limit(1);

  const row = rows[0];
  if (!row) return null;

  return {
    id: row.id,
    uid: row.uid,
    username: row.username,
    email: row.email,
    role: row.role,
    isActive: row.isActive,
    permissions: resolveEffectivePermissions(row.role, row.permissions),
    fullName: row.fullName || row.username,
    position: row.position ?? null,
    phone: row.phone ?? null,
    avatarUrl: row.avatarUrl ?? null,
    themePreference: row.themePreference || 'light',
  };
}

export async function getOrCreateFirebaseUser(
  uid: string,
  email: string,
  displayName?: string,
): Promise<AuthenticatedUser> {
  const cleanEmail = (email || `${uid}@smpxaveriusmetro.sch.id`).toLowerCase();
  const existingByEmail = await db
    .select()
    .from(users)
    .where(eq(users.email, cleanEmail))
    .limit(1);

  if (existingByEmail[0] && existingByEmail[0].uid !== uid) {
    const updated = await db
      .update(users)
      .set({ uid, lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, existingByEmail[0].id))
      .returning();
    const user = await getUserById(updated[0].id);
    if (user) return user;
  }

  const adminCountRes = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(users)
    .where(eq(users.role, 'ADMINISTRATOR'));
  const hasAdmin = (adminCountRes[0]?.count ?? 0) > 0;

  const baseUsername = cleanEmail.split('@')[0].replace(/[^a-zA-Z0-9_.-]/g, '') || 'user';
  const defaultRole = !hasAdmin ? 'ADMINISTRATOR' : 'PANITIA';

  const existingByUid = await db
    .select()
    .from(users)
    .where(eq(users.uid, uid))
    .limit(1);

  if (existingByUid[0]) {
    await db
      .update(users)
      .set({ email: cleanEmail, lastLoginAt: new Date(), updatedAt: new Date() })
      .where(eq(users.id, existingByUid[0].id));
    const user = await getUserById(existingByUid[0].id);
    if (user) return user;
  }

  const uniqueUsername =
    existingByEmail[0]?.username || `${baseUsername}_${uid.slice(0, 5).toLowerCase()}`;

  const inserted = await db
    .insert(users)
    .values({
      uid,
      username: uniqueUsername,
      email: cleanEmail,
      role: defaultRole,
      isActive: true,
      permissions: getDefaultPermissions(defaultRole),
      lastLoginAt: new Date(),
    })
    .onConflictDoUpdate({
      target: users.uid,
      set: {
        email: cleanEmail,
        lastLoginAt: new Date(),
        updatedAt: new Date(),
      },
    })
    .returning();

  const createdUser = inserted[0];
  await db
    .insert(profiles)
    .values({
      userId: createdUser.id,
      fullName: displayName || baseUsername,
      position: defaultRole === 'ADMINISTRATOR' ? 'Administrator Sistem' : 'Panitia SPMB',
      themePreference: 'light',
    })
    .onConflictDoNothing({ target: profiles.userId });

  const fullUser = await getUserById(createdUser.id);
  if (!fullUser) {
    throw new Error('Gagal memuat profil pengguna.');
  }
  return fullUser;
}

function isLikelyJwtFormat(token: string): boolean {
  if (!token || token === 'null' || token === 'undefined') return false;
  const parts = token.split('.');
  if (parts.length !== 3) return false;
  const base64UrlSegment = /^[A-Za-z0-9_-]+$/;
  return parts.every((part) => part.length > 0 && base64UrlSegment.test(part));
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Sesi tidak valid. Silakan login terlebih dahulu.' });
  }

  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token === 'null' || token === 'undefined') {
    return res.status(401).json({ error: 'Token autentikasi tidak ditemukan.' });
  }

  try {
    // 1. Check signed local session token (never forward spmb.* tokens to Firebase Admin)
    if (token.startsWith('spmb.')) {
      const localPayload = verifySessionToken(token);
      if (!localPayload) {
        return res.status(401).json({
          error: 'Sesi login telah berakhir atau tidak valid. Silakan login kembali.',
        });
      }
      const user = await getUserById(localPayload.userId);
      if (!user) {
        return res.status(401).json({ error: 'Akun pengguna tidak ditemukan.' });
      }
      if (!user.isActive) {
        return res.status(403).json({ error: 'Akun Anda dinonaktifkan. Hubungi Administrator.' });
      }
      req.authUser = user;
      return next();
    }

    // 2. Ensure token is shaped like a 3-segment JWT before verifying with Firebase Admin
    if (!isLikelyJwtFormat(token)) {
      return res.status(401).json({
        error: 'Format token autentikasi tidak valid. Silakan login kembali.',
      });
    }

    // 3. Check Firebase ID token
    const decodedToken = await adminAuth.verifyIdToken(token);
    const user = await getOrCreateFirebaseUser(
      decodedToken.uid,
      decodedToken.email || '',
      decodedToken.name,
    );
    if (!user.isActive) {
      return res.status(403).json({ error: 'Akun Anda dinonaktifkan. Hubungi Administrator.' });
    }
    req.authUser = user;
    return next();
  } catch (error) {
    const firebaseCode =
      typeof error === 'object' && error !== null && 'code' in error
        ? String((error as { code?: unknown }).code || '')
        : '';

    if (firebaseCode.startsWith('auth/')) {
      console.warn(`Firebase ID token rejected (${firebaseCode}).`);
      return res.status(401).json({
        error: 'Sesi login telah berakhir atau tidak valid. Silakan login kembali.',
      });
    }

    console.error('Auth verification error:', error);
    return res.status(401).json({ error: 'Sesi login telah berakhir atau tidak valid.' });
  }
};

export const requirePermission = (permission: keyof UserPermissions) => {
  return (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.authUser) {
      return res.status(401).json({ error: 'Tidak terautentikasi.' });
    }
    if (req.authUser.role === 'ADMINISTRATOR') {
      return next();
    }
    if (!req.authUser.permissions[permission]) {
      return res.status(403).json({
        error: 'Anda tidak memiliki hak akses untuk melakukan tindakan ini.',
      });
    }
    return next();
  };
};

export const requireAdmin = (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
) => {
  if (!req.authUser) {
    return res.status(401).json({ error: 'Tidak terautentikasi.' });
  }
  if (req.authUser.role !== 'ADMINISTRATOR') {
    return res.status(403).json({ error: 'Akses khusus Administrator.' });
  }
  return next();
};
