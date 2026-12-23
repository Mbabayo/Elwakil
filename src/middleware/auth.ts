import crypto from 'crypto';
import type { Request, Response, NextFunction } from 'express';
import type { DecodedIdToken } from 'firebase-admin/auth';
import { eq, and } from 'drizzle-orm';
import { adminAuth } from '../lib/firebase-admin.ts';
import { db } from '../db/index.ts';
import { users, schoolMemberships, schools, students } from '../db/schema.ts';
import { DEFAULT_ROLES_MATRIX } from '../services/smsDefaults.ts';

export type AppRole = 'SUPER_ADMIN' | 'SCHOOL_ADMIN' | 'TEACHER' | 'VIEWER';

export interface AuthUserContext {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  globalRole: string;
  activeSchoolId: number | null;
  schoolRole: AppRole;
  smsRole: string;
  permissions: string[];
  formClassName: string | null;
  studentId: number | null;
  admissionNo: string | null;
  actorKey: string;
  isActive: boolean;
}

export interface AuthRequest extends Request {
  firebaseUser?: DecodedIdToken;
  authUser?: AuthUserContext;
}

const BOOTSTRAP_SUPER_ADMIN_EMAIL = 'mbabayos@gmail.com';
const EPHEMERAL_FALLBACK = crypto.randomBytes(32).toString('hex');

function getPortalSigningKey(): Buffer {
  const baseSecret =
    process.env['PORTAL_TOKEN_SECRET'] ||
    process.env['SQL_ADMIN_PASSWORD'] ||
    process.env['SQL_PASSWORD'] ||
    EPHEMERAL_FALLBACK;
  return crypto.createHash('sha256').update(`scholasticaq-portal-v1:${baseSecret}`).digest();
}

export function hashSecret(plain: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(plain, salt, 32).toString('hex');
  return `${salt}:${derived}`;
}

export function verifySecret(plain: string, storedHash: string | null | undefined): boolean {
  if (!storedHash || !storedHash.includes(':')) return false;
  const [salt, hex] = storedHash.split(':');
  if (!salt || !hex) return false;
  try {
    const derived = crypto.scryptSync(plain, salt, 32);
    const expected = Buffer.from(hex, 'hex');
    if (derived.length !== expected.length) return false;
    return crypto.timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export interface PortalTokenPayload {
  kind: 'staff' | 'student';
  subId: number;
  schoolId: number;
  exp: number;
}

export function issuePortalToken(payload: Omit<PortalTokenPayload, 'exp'>, ttlHours = 12): string {
  const full: PortalTokenPayload = {
    ...payload,
    exp: Date.now() + ttlHours * 3600 * 1000,
  };
  const encoded = Buffer.from(JSON.stringify(full), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', getPortalSigningKey()).update(encoded).digest('base64url');
  return `sqp_${encoded}.${sig}`;
}

export function verifyPortalToken(token: string): PortalTokenPayload | null {
  if (!token.startsWith('sqp_')) return null;
  const body = token.slice(4);
  const parts = body.split('.');
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  const expectedSig = crypto.createHmac('sha256', getPortalSigningKey()).update(encoded).digest('base64url');
  const a = Buffer.from(sig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as PortalTokenPayload;
    if (!parsed || typeof parsed.subId !== 'number' || typeof parsed.schoolId !== 'number') return null;
    if (typeof parsed.exp !== 'number' || parsed.exp < Date.now()) return null;
    return parsed;
  } catch {
    return null;
  }
}

function mapAppRoleToSmsRole(appRole: AppRole, membershipSmsRole?: string | null): string {
  if (appRole === 'SUPER_ADMIN' || appRole === 'SCHOOL_ADMIN') return 'Administrator';
  if (membershipSmsRole && DEFAULT_ROLES_MATRIX[membershipSmsRole]) return membershipSmsRole;
  if (appRole === 'TEACHER') return 'Teacher';
  return 'Viewer';
}

async function resolvePermissionsForRole(schoolId: number | null, smsRole: string): Promise<string[]> {
  if (!schoolId) return DEFAULT_ROLES_MATRIX[smsRole] ?? [];
  const [sch] = await db
    .select({ smsProfile: schools.smsProfile })
    .from(schools)
    .where(eq(schools.id, schoolId))
    .limit(1);
  const matrix = sch?.smsProfile?.rolesMatrix;
  if (matrix && Array.isArray(matrix[smsRole])) {
    return matrix[smsRole];
  }
  return DEFAULT_ROLES_MATRIX[smsRole] ?? [];
}

async function resolvePortalTokenContext(payload: PortalTokenPayload): Promise<AuthUserContext | null> {
  if (payload.kind === 'student') {
    const [st] = await db
      .select()
      .from(students)
      .where(and(eq(students.id, payload.subId), eq(students.schoolId, payload.schoolId)))
      .limit(1);
    if (!st) return null;
    const permissions = await resolvePermissionsForRole(st.schoolId, 'Student');
    return {
      id: 0,
      uid: `student:${st.id}`,
      email: `${st.admissionNo.toLowerCase()}@student.local`,
      displayName: st.fullName,
      globalRole: 'STUDENT',
      activeSchoolId: st.schoolId,
      schoolRole: 'VIEWER',
      smsRole: 'Student',
      permissions,
      formClassName: st.className,
      studentId: st.id,
      admissionNo: st.admissionNo,
      actorKey: `student:${st.id}`,
      isActive: true,
    };
  }

  const [u] = await db.select().from(users).where(eq(users.id, payload.subId)).limit(1);
  if (!u || !u.isActive) return null;

  let activeSchoolId = payload.schoolId || u.activeSchoolId || null;
  let schoolRole: AppRole = u.globalRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'VIEWER';
  let smsRole = u.globalRole === 'SUPER_ADMIN' ? 'Administrator' : 'Viewer';
  let formClassName: string | null = null;

  if (u.globalRole !== 'SUPER_ADMIN' && activeSchoolId) {
    const [mem] = await db
      .select()
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, u.id), eq(schoolMemberships.schoolId, activeSchoolId), eq(schoolMemberships.status, 'active')))
      .limit(1);
    if (!mem) return null;
    schoolRole = mem.role as AppRole;
    smsRole = mapAppRoleToSmsRole(schoolRole, mem.smsRole);
    formClassName = mem.formClassName ?? null;
  }

  const permissions = await resolvePermissionsForRole(activeSchoolId, smsRole);
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    displayName: u.displayName,
    globalRole: u.globalRole,
    activeSchoolId,
    schoolRole,
    smsRole,
    permissions,
    formClassName,
    studentId: null,
    admissionNo: null,
    actorKey: `user:${u.id}`,
    isActive: u.isActive,
  };
}

async function resolveUserContext(decoded: DecodedIdToken, requestedSchoolIdHeader?: string): Promise<AuthUserContext> {
  const email = (decoded.email ?? '').toLowerCase();
  const displayName = typeof decoded.name === 'string' ? decoded.name : null;
  const photoUrl = typeof decoded.picture === 'string' ? decoded.picture : null;

  const existingUsers = await db.select({ id: users.id, globalRole: users.globalRole }).from(users).limit(5);
  const hasSuperAdmin = existingUsers.some((u) => u.globalRole === 'SUPER_ADMIN');
  const shouldBeSuperAdmin =
    email === BOOTSTRAP_SUPER_ADMIN_EMAIL || (!hasSuperAdmin && existingUsers.length === 0);

  const normalizedEmail = email || `${decoded.uid}@user.local`;
  const [existingByUid] = await db.select().from(users).where(eq(users.uid, decoded.uid)).limit(1);

  let upserted = existingByUid;

  if (!upserted) {
    const [invitedUser] = await db.select().from(users).where(eq(users.email, normalizedEmail)).limit(1);

    if (invitedUser && invitedUser.uid.startsWith('invited:')) {
      const [merged] = await db
        .update(users)
        .set({
          uid: decoded.uid,
          displayName: displayName || invitedUser.displayName,
          photoUrl: photoUrl || invitedUser.photoUrl,
          globalRole: shouldBeSuperAdmin ? 'SUPER_ADMIN' : invitedUser.globalRole,
          updatedAt: new Date(),
        })
        .where(eq(users.id, invitedUser.id))
        .returning();
      upserted = merged;
    } else {
      const [inserted] = await db
        .insert(users)
        .values({
          uid: decoded.uid,
          email: normalizedEmail,
          displayName,
          photoUrl,
          globalRole: shouldBeSuperAdmin ? 'SUPER_ADMIN' : 'USER',
        })
        .onConflictDoUpdate({
          target: users.uid,
          set: {
            email: normalizedEmail,
            displayName,
            photoUrl,
            updatedAt: new Date(),
          },
        })
        .returning();
      upserted = inserted;
    }
  } else if (
    upserted.email !== normalizedEmail ||
    (displayName && upserted.displayName !== displayName) ||
    (shouldBeSuperAdmin && upserted.globalRole !== 'SUPER_ADMIN')
  ) {
    const [updated] = await db
      .update(users)
      .set({
        email: normalizedEmail,
        displayName: displayName ?? upserted.displayName,
        photoUrl: photoUrl ?? upserted.photoUrl,
        globalRole: shouldBeSuperAdmin ? 'SUPER_ADMIN' : upserted.globalRole,
        updatedAt: new Date(),
      })
      .where(eq(users.id, upserted.id))
      .returning();
    upserted = updated;
  }

  let activeSchoolId = upserted.activeSchoolId ?? null;
  if (requestedSchoolIdHeader) {
    const parsedId = Number(requestedSchoolIdHeader);
    if (Number.isInteger(parsedId) && parsedId > 0) {
      activeSchoolId = parsedId;
    }
  }

  let schoolRole: AppRole = upserted.globalRole === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'VIEWER';
  let smsRole = upserted.globalRole === 'SUPER_ADMIN' ? 'Administrator' : 'Viewer';
  let formClassName: string | null = null;

  if (upserted.globalRole === 'SUPER_ADMIN') {
    if (!activeSchoolId) {
      const [firstSchool] = await db.select({ id: schools.id }).from(schools).limit(1);
      activeSchoolId = firstSchool?.id ?? null;
    }
    schoolRole = 'SUPER_ADMIN';
    smsRole = 'Administrator';
  } else {
    const memberships = await db
      .select()
      .from(schoolMemberships)
      .where(and(eq(schoolMemberships.userId, upserted.id), eq(schoolMemberships.status, 'active')));

    const matched = activeSchoolId
      ? memberships.find((m) => m.schoolId === activeSchoolId)
      : memberships[0];

    if (matched) {
      activeSchoolId = matched.schoolId;
      schoolRole = matched.role as AppRole;
      smsRole = mapAppRoleToSmsRole(schoolRole, matched.smsRole);
      formClassName = matched.formClassName ?? null;
    } else if (memberships.length > 0) {
      activeSchoolId = memberships[0].schoolId;
      schoolRole = memberships[0].role as AppRole;
      smsRole = mapAppRoleToSmsRole(schoolRole, memberships[0].smsRole);
      formClassName = memberships[0].formClassName ?? null;
    } else {
      activeSchoolId = null;
      schoolRole = 'VIEWER';
      smsRole = 'Viewer';
    }
  }

  const permissions = await resolvePermissionsForRole(activeSchoolId, smsRole);

  return {
    id: upserted.id,
    uid: upserted.uid,
    email: upserted.email,
    displayName: upserted.displayName,
    globalRole: upserted.globalRole,
    activeSchoolId,
    schoolRole,
    smsRole,
    permissions,
    formClassName,
    studentId: null,
    admissionNo: null,
    actorKey: `user:${upserted.id}`,
    isActive: upserted.isActive,
  };
}

export const requireAuth = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  const authHeader = req.headers.authorization;
  let token = '';
  if (authHeader && authHeader.startsWith('Bearer ')) {
    token = authHeader.slice('Bearer '.length).trim();
  } else if (typeof req.query['token'] === 'string') {
    token = req.query['token'].trim();
  }

  if (!token) {
    res.status(401).json({ error: 'Unauthorized: Missing authentication token' });
    return;
  }

  // Check Portal Token (Student Admission+PIN or Staff Credentials)
  if (token.startsWith('sqp_')) {
    const payload = verifyPortalToken(token);
    if (!payload) {
      res.status(401).json({ error: 'Unauthorized: Invalid or expired portal session' });
      return;
    }
    try {
      const ctx = await resolvePortalTokenContext(payload);
      if (!ctx || !ctx.isActive) {
        res.status(403).json({ error: 'Account is inactive or not found.' });
        return;
      }
      req.authUser = ctx;
      next();
      return;
    } catch (error) {
      console.error('Portal auth error:', error);
      res.status(401).json({ error: 'Unauthorized: Portal verification failed' });
      return;
    }
  }

  try {
    const decoded = await adminAuth.verifyIdToken(token);
    req.firebaseUser = decoded;
    const requestedSchoolId =
      typeof req.headers['x-school-id'] === 'string' ? req.headers['x-school-id'] : undefined;
    const authUser = await resolveUserContext(decoded, requestedSchoolId);
    if (!authUser.isActive) {
      res.status(403).json({ error: 'Account is suspended. Contact your administrator.' });
      return;
    }
    req.authUser = authUser;
    next();
  } catch (error) {
    console.error('Auth verification error:', error);
    res.status(401).json({ error: 'Unauthorized: Invalid or expired session' });
  }
};

export const requireRole = (allowedRoles: AppRole[]) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (!allowedRoles.includes(req.authUser.schoolRole)) {
      res.status(403).json({ error: 'Forbidden: Insufficient permissions for this action' });
      return;
    }
    next();
  };
};

export const requireSmsPermission = (perm: string) => {
  return (req: AuthRequest, res: Response, next: NextFunction): void => {
    if (!req.authUser) {
      res.status(401).json({ error: 'Unauthorized' });
      return;
    }
    if (req.authUser.schoolRole === 'SUPER_ADMIN' || req.authUser.smsRole === 'Administrator') {
      next();
      return;
    }
    if (!req.authUser.permissions.includes(perm)) {
      res.status(403).json({ error: `Forbidden: "${perm}" permission is required.` });
      return;
    }
    next();
  };
};

export const requireActiveSchool = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction,
): Promise<void> => {
  if (!req.authUser) {
    res.status(401).json({ error: 'Unauthorized' });
    return;
  }
  if (!req.authUser.activeSchoolId) {
    res.status(400).json({ error: 'No active school selected or approved yet.' });
    return;
  }
  if (req.authUser.schoolRole !== 'SUPER_ADMIN') {
    const [school] = await db
      .select({ approvalStatus: schools.approvalStatus })
      .from(schools)
      .where(eq(schools.id, req.authUser.activeSchoolId))
      .limit(1);
    if (!school || school.approvalStatus !== 'approved') {
      res.status(403).json({ error: 'School registration is pending Super Admin approval.' });
      return;
    }
  }
  next();
};
