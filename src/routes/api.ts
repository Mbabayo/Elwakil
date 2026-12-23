import fs from 'fs/promises';
import path from 'path';
import express, { type Router } from 'express';
import multer from 'multer';
import { and, desc, eq, ilike, inArray, or, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  academicSessions,
  aiGenerationJobs,
  answers,
  auditLogs,
  classQrCodes,
  classes,
  curriculumDocuments,
  curriculumSubtopics,
  curriculumTopics,
  examPapers,
  examQuestions,
  extractionJobs,
  markingSchemes,
  questionOptions,
  questions,
  schoolMemberships,
  schools,
  subjects,
  users,
} from '../db/schema.ts';
import { requireActiveSchool, requireAuth, requireRole, type AuthRequest } from '../middleware/auth.ts';
import { ensureSchoolCoreStructure } from '../services/schoolSeeder.ts';
import { expandClassArms } from '../services/smsDefaults.ts';
import {
  getPdfPageCount,
  resolveSafePdfPath,
  runExtractionPipeline,
  runSinglePageOcr,
} from '../services/pdfExtractor.ts';
import {
  generateSingleOrSmallBatchQuestions,
  runBulkQuestionGenerationJob,
  type DifficultyLevel,
  type ExamStandard,
  type QuestionType,
} from '../services/questionGenerator.ts';
import { ExamValidationError, generateExaminationPaper, getExamReadiness } from '../services/examGenerator.ts';
import {
  generateCurriculumDocx,
  generateCurriculumPdf,
  generateExamDocx,
  generateExamPdf,
  generateQuestionBankDocx,
  generateQuestionBankPdf,
  type ExportExamPayload,
} from '../services/exportService.ts';
import { logAudit } from '../services/auditLogger.ts';
import { createProtectedSmsRouter, createPublicSmsRouter } from './smsApi.ts';

const NERDC_ASSET_REL_PATH = 'public/assets/aistudio/JSS___SSS_-_NERDC_Scheme__2025__61b748e9.pdf';

const uploadStorage = multer.diskStorage({
  destination: async (req, _file, cb) => {
    try {
      const authReq = req as AuthRequest;
      const schoolId = authReq.authUser?.activeSchoolId ?? 0;
      const dir = path.resolve(process.cwd(), 'uploads', `school_${schoolId}`);
      await fs.mkdir(dir, { recursive: true });
      cb(null, dir);
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}_${safeName}`);
  },
});

const pdfUpload = multer({
  storage: uploadStorage,
  limits: { fileSize: 30 * 1024 * 1024 }, // 30MB per PDF (under Cloud Run 32MiB HTTP body cap)
  fileFilter: (_req, file, cb) => {
    if (file.mimetype === 'application/pdf' || file.originalname.toLowerCase().endsWith('.pdf')) {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are permitted.'));
    }
  },
});

function generateSchoolRegCode(): string {
  const yr = new Date().getFullYear();
  const suffix = Math.random().toString(36).substring(2, 6).toUpperCase();
  return `SCH-NG-${yr}-${suffix}`;
}

async function getCurrentSessionId(schoolId: number): Promise<number | null> {
  const [curr] = await db
    .select({ id: academicSessions.id })
    .from(academicSessions)
    .where(and(eq(academicSessions.schoolId, schoolId), eq(academicSessions.isCurrent, true)))
    .limit(1);
  return curr?.id ?? null;
}

export function createApiRouter(): Router {
  const router = express.Router();

  // Public health endpoint (no DB probe)
  router.get('/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Public SMS routes (school picker, portal login, certificate verify, transcript lookup)
  router.use(createPublicSmsRouter());

  // All routes below require Firebase Auth or Portal Bearer Token
  router.use(requireAuth);

  // Protected School Management System routes
  router.use(createProtectedSmsRouter());

  // 1. Current User & School Context
  router.get('/me', async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      let accessibleSchools: Array<typeof schools.$inferSelect> = [];

      if (authUser.globalRole === 'STUDENT' && authUser.activeSchoolId) {
        accessibleSchools = await db.select().from(schools).where(eq(schools.id, authUser.activeSchoolId));
      } else if (authUser.globalRole === 'SUPER_ADMIN') {
        accessibleSchools = await db.select().from(schools).orderBy(desc(schools.createdAt));
      } else {
        const memberships = await db
          .select({ schoolId: schoolMemberships.schoolId })
          .from(schoolMemberships)
          .where(and(eq(schoolMemberships.userId, authUser.id), eq(schoolMemberships.status, 'active')));
        const ids = memberships.map((m) => m.schoolId);
        if (ids.length > 0) {
          accessibleSchools = await db
            .select()
            .from(schools)
            .where(inArray(schools.id, ids))
            .orderBy(desc(schools.createdAt));
        }
      }

      const activeSchool = accessibleSchools.find((s) => s.id === authUser.activeSchoolId) ?? accessibleSchools[0] ?? null;

      res.json({
        user: {
          id: authUser.id,
          uid: authUser.uid,
          email: authUser.email,
          displayName: authUser.displayName,
          globalRole: authUser.globalRole,
          schoolRole: authUser.schoolRole,
          smsRole: authUser.smsRole,
          permissions: authUser.permissions,
          formClassName: authUser.formClassName,
          studentId: authUser.studentId,
          admissionNo: authUser.admissionNo,
          actorKey: authUser.actorKey,
          activeSchoolId: activeSchool?.id ?? null,
        },
        schools: accessibleSchools,
        activeSchool,
      });
    } catch (error) {
      console.error('GET /api/me error:', error);
      res.status(500).json({ error: 'Failed to load user profile' });
    }
  });

  router.post('/me/active-school', async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = Number(req.body?.schoolId);
      if (!Number.isInteger(schoolId) || schoolId <= 0) {
        res.status(400).json({ error: 'Valid schoolId is required' });
        return;
      }

      if (authUser.globalRole !== 'SUPER_ADMIN') {
        const [mem] = await db
          .select()
          .from(schoolMemberships)
          .where(
            and(
              eq(schoolMemberships.userId, authUser.id),
              eq(schoolMemberships.schoolId, schoolId),
              eq(schoolMemberships.status, 'active'),
            ),
          )
          .limit(1);
        if (!mem) {
          res.status(403).json({ error: 'You do not belong to this school' });
          return;
        }
      }

      await db
        .update(users)
        .set({ activeSchoolId: schoolId, updatedAt: new Date() })
        .where(eq(users.id, authUser.id));

      res.json({ activeSchoolId: schoolId });
    } catch (error) {
      console.error('Switch active school error:', error);
      res.status(500).json({ error: 'Failed to switch active school' });
    }
  });

  // 2. Multi-School Registration & Management
  router.get('/schools', async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (authUser.globalRole === 'SUPER_ADMIN') {
        const all = await db.select().from(schools).orderBy(desc(schools.createdAt));
        res.json({ schools: all });
        return;
      }
      const mems = await db
        .select({ schoolId: schoolMemberships.schoolId, role: schoolMemberships.role })
        .from(schoolMemberships)
        .where(eq(schoolMemberships.userId, authUser.id));
      const ids = mems.map((m) => m.schoolId);
      if (ids.length === 0) {
        res.json({ schools: [] });
        return;
      }
      const rows = await db.select().from(schools).where(inArray(schools.id, ids)).orderBy(desc(schools.createdAt));
      res.json({ schools: rows });
    } catch (error) {
      console.error('GET /api/schools error:', error);
      res.status(500).json({ error: 'Failed to fetch schools' });
    }
  });

  router.post('/schools', async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const { name, address, phone, email, principalName, adminName, adminEmail, currentSession, logoUrl } =
        req.body ?? {};
      if (!name || typeof name !== 'string' || name.trim().length < 3) {
        res.status(400).json({ error: 'School name is required (min 3 characters).' });
        return;
      }

      const isSuperAdmin = authUser.globalRole === 'SUPER_ADMIN';
      const approvalStatus = isSuperAdmin ? 'approved' : 'pending';
      const registrationCode = generateSchoolRegCode();
      const sessionName = (typeof currentSession === 'string' && currentSession.trim()) || '2025/2026';

      const [created] = await db
        .insert(schools)
        .values({
          registrationCode,
          name: name.trim(),
          logoUrl: typeof logoUrl === 'string' && logoUrl.startsWith('data:image/') ? logoUrl : null,
          address: address?.trim() || null,
          phone: phone?.trim() || null,
          email: email?.trim() || authUser.email,
          principalName: principalName?.trim() || null,
          adminName: adminName?.trim() || authUser.displayName || authUser.email,
          adminEmail: adminEmail?.trim() || authUser.email,
          currentSession: sessionName,
          approvalStatus,
          createdByUid: authUser.uid,
        })
        .returning();

      await ensureSchoolCoreStructure(created.id, sessionName);

      if (!isSuperAdmin) {
        await db.insert(schoolMemberships).values({
          schoolId: created.id,
          userId: authUser.id,
          role: 'SCHOOL_ADMIN',
          status: 'active',
        });
      }

      await db
        .update(users)
        .set({ activeSchoolId: created.id, updatedAt: new Date() })
        .where(eq(users.id, authUser.id));

      await logAudit({
        schoolId: created.id,
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'SCHOOL_REGISTERED',
        entityType: 'school',
        entityId: created.id,
        details: { registrationCode, approvalStatus },
      });

      res.status(201).json({ school: created });
    } catch (error) {
      console.error('POST /api/schools error:', error);
      res.status(500).json({ error: 'Failed to register school' });
    }
  });

  router.patch('/schools/:id', requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = Number(req.params['id']);
      if (authUser.globalRole !== 'SUPER_ADMIN' && authUser.activeSchoolId !== schoolId) {
        res.status(403).json({ error: 'Forbidden: Cannot edit another school' });
        return;
      }

      const { name, address, phone, email, principalName, adminName, adminEmail, currentSession, logoUrl, aiSettings, smsProfile } =
        req.body ?? {};
      const [existingSchool] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      if (!existingSchool) {
        res.status(404).json({ error: 'School not found' });
        return;
      }
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (typeof name === 'string' && name.trim()) updates['name'] = name.trim();
      if (typeof address === 'string') updates['address'] = address.trim();
      if (typeof phone === 'string') updates['phone'] = phone.trim();
      if (typeof email === 'string') updates['email'] = email.trim();
      if (typeof principalName === 'string') updates['principalName'] = principalName.trim();
      if (typeof adminName === 'string') updates['adminName'] = adminName.trim();
      if (typeof adminEmail === 'string') updates['adminEmail'] = adminEmail.trim();
      if (typeof currentSession === 'string' && currentSession.trim()) updates['currentSession'] = currentSession.trim();
      if (typeof logoUrl === 'string' && (logoUrl === '' || logoUrl.startsWith('data:image/'))) {
        updates['logoUrl'] = logoUrl || null;
      }
      if (aiSettings && typeof aiSettings === 'object') {
        updates['aiSettings'] = aiSettings;
      }
      if (smsProfile && typeof smsProfile === 'object') {
        updates['smsProfile'] = {
          ...(existingSchool.smsProfile || {}),
          ...(smsProfile as Record<string, unknown>),
        };
      }

      const [updated] = await db.update(schools).set(updates).where(eq(schools.id, schoolId)).returning();
      await logAudit({
        schoolId,
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'SCHOOL_UPDATED',
        entityType: 'school',
        entityId: schoolId,
      });

      res.json({ school: updated });
    } catch (error) {
      console.error('PATCH /api/schools/:id error:', error);
      res.status(500).json({ error: 'Failed to update school' });
    }
  });

  router.post('/schools/:id/approve', requireRole(['SUPER_ADMIN']), async (req: AuthRequest, res) => {
    try {
      const schoolId = Number(req.params['id']);
      const status = req.body?.status;
      if (!['approved', 'rejected', 'suspended', 'pending'].includes(status)) {
        res.status(400).json({ error: 'Invalid approval status' });
        return;
      }
      const [updated] = await db
        .update(schools)
        .set({ approvalStatus: status, updatedAt: new Date() })
        .where(eq(schools.id, schoolId))
        .returning();

      if (status === 'approved') {
        await ensureSchoolCoreStructure(schoolId, updated?.currentSession ?? '2025/2026');
      }

      await logAudit({
        schoolId,
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: `SCHOOL_${status.toUpperCase()}`,
        entityType: 'school',
        entityId: schoolId,
      });

      res.json({ school: updated });
    } catch (error) {
      console.error('Approve school error:', error);
      res.status(500).json({ error: 'Failed to update school status' });
    }
  });

  // 3. Users, Teachers & Memberships (Active School Scoped)
  router.get('/users', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const rows = await db
        .select({
          membershipId: schoolMemberships.id,
          userId: users.id,
          email: users.email,
          displayName: users.displayName,
          globalRole: users.globalRole,
          role: schoolMemberships.role,
          assignedClasses: schoolMemberships.assignedClasses,
          assignedSubjectIds: schoolMemberships.assignedSubjectIds,
          status: schoolMemberships.status,
          createdAt: schoolMemberships.createdAt,
        })
        .from(schoolMemberships)
        .innerJoin(users, eq(schoolMemberships.userId, users.id))
        .where(eq(schoolMemberships.schoolId, schoolId))
        .orderBy(desc(schoolMemberships.createdAt));

      res.json({ members: rows });
    } catch (error) {
      console.error('GET /api/users error:', error);
      res.status(500).json({ error: 'Failed to fetch school staff & users' });
    }
  });

  router.post(
    '/users/invite',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const { email, displayName, role, assignedClasses, assignedSubjectIds } = req.body ?? {};
        if (!email || typeof email !== 'string' || !email.includes('@')) {
          res.status(400).json({ error: 'Valid staff email address is required' });
          return;
        }
        const allowedRoles = ['SCHOOL_ADMIN', 'TEACHER', 'VIEWER'];
        const finalRole = allowedRoles.includes(role) ? role : 'TEACHER';
        const normalizedEmail = email.trim().toLowerCase();

        let [existingUser] = await db
          .select()
          .from(users)
          .where(eq(users.email, normalizedEmail))
          .limit(1);

        if (!existingUser) {
          const [created] = await db
            .insert(users)
            .values({
              uid: `invited:${normalizedEmail}`,
              email: normalizedEmail,
              displayName: displayName?.trim() || normalizedEmail.split('@')[0],
              globalRole: 'USER',
              activeSchoolId: schoolId,
            })
            .returning();
          existingUser = created;
        }

        const [existingMem] = await db
          .select()
          .from(schoolMemberships)
          .where(and(eq(schoolMemberships.schoolId, schoolId), eq(schoolMemberships.userId, existingUser.id)))
          .limit(1);

        if (existingMem) {
          const [updated] = await db
            .update(schoolMemberships)
            .set({
              role: finalRole,
              assignedClasses: Array.isArray(assignedClasses) ? assignedClasses : [],
              assignedSubjectIds: Array.isArray(assignedSubjectIds) ? assignedSubjectIds : [],
              status: 'active',
            })
            .where(eq(schoolMemberships.id, existingMem.id))
            .returning();
          res.json({ membership: updated });
          return;
        }

        const [membership] = await db
          .insert(schoolMemberships)
          .values({
            schoolId,
            userId: existingUser.id,
            role: finalRole,
            assignedClasses: Array.isArray(assignedClasses) ? assignedClasses : [],
            assignedSubjectIds: Array.isArray(assignedSubjectIds) ? assignedSubjectIds : [],
            status: 'active',
          })
          .returning();

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'USER_INVITED',
          entityType: 'membership',
          entityId: membership.id,
          details: { email: normalizedEmail, role: finalRole },
        });

        res.status(201).json({ membership });
      } catch (error) {
        console.error('POST /api/users/invite error:', error);
        res.status(500).json({ error: 'Failed to add user to school' });
      }
    },
  );

  router.patch(
    '/users/memberships/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        const { role, assignedClasses, assignedSubjectIds, status } = req.body ?? {};
        const updates: Record<string, unknown> = {};
        if (['SCHOOL_ADMIN', 'TEACHER', 'VIEWER'].includes(role)) updates['role'] = role;
        if (Array.isArray(assignedClasses)) updates['assignedClasses'] = assignedClasses;
        if (Array.isArray(assignedSubjectIds)) updates['assignedSubjectIds'] = assignedSubjectIds;
        if (['active', 'suspended'].includes(status)) updates['status'] = status;

        const [updated] = await db
          .update(schoolMemberships)
          .set(updates)
          .where(and(eq(schoolMemberships.id, id), eq(schoolMemberships.schoolId, schoolId)))
          .returning();

        if (!updated) {
          res.status(404).json({ error: 'Membership not found in this school' });
          return;
        }

        res.json({ membership: updated });
      } catch (error) {
        console.error('PATCH membership error:', error);
        res.status(500).json({ error: 'Failed to update staff membership' });
      }
    },
  );

  router.delete(
    '/users/memberships/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        await db
          .delete(schoolMemberships)
          .where(and(eq(schoolMemberships.id, id), eq(schoolMemberships.schoolId, schoolId)));
        res.json({ deleted: true });
      } catch (error) {
        console.error('DELETE membership error:', error);
        res.status(500).json({ error: 'Failed to remove member' });
      }
    },
  );

  // 4. Academic Sessions, Classes & Subjects
  router.get('/sessions', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await ensureSchoolCoreStructure(schoolId);
      const rows = await db
        .select()
        .from(academicSessions)
        .where(eq(academicSessions.schoolId, schoolId))
        .orderBy(desc(academicSessions.isCurrent), desc(academicSessions.createdAt));
      res.json({ sessions: rows });
    } catch (error) {
      console.error('GET /api/sessions error:', error);
      res.status(500).json({ error: 'Failed to fetch academic sessions' });
    }
  });

  router.post(
    '/sessions',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        if (!name) {
          res.status(400).json({ error: 'Session name is required (e.g. 2025/2026)' });
          return;
        }
        const makeCurrent = Boolean(req.body?.isCurrent);
        if (makeCurrent) {
          await db
            .update(academicSessions)
            .set({ isCurrent: false })
            .where(eq(academicSessions.schoolId, schoolId));
          await db.update(schools).set({ currentSession: name }).where(eq(schools.id, schoolId));
        }
        const [created] = await db
          .insert(academicSessions)
          .values({ schoolId, name, isCurrent: makeCurrent })
          .returning();
        res.status(201).json({ session: created });
      } catch (error) {
        console.error('POST /api/sessions error:', error);
        res.status(500).json({ error: 'Failed to create academic session' });
      }
    },
  );

  router.patch(
    '/sessions/:id/activate',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        await db.update(academicSessions).set({ isCurrent: false }).where(eq(academicSessions.schoolId, schoolId));
        const [activated] = await db
          .update(academicSessions)
          .set({ isCurrent: true })
          .where(and(eq(academicSessions.id, id), eq(academicSessions.schoolId, schoolId)))
          .returning();
        if (activated) {
          await db.update(schools).set({ currentSession: activated.name }).where(eq(schools.id, schoolId));
        }
        res.json({ session: activated });
      } catch (error) {
        console.error('Activate session error:', error);
        res.status(500).json({ error: 'Failed to activate academic session' });
      }
    },
  );

  router.get('/classes', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await ensureSchoolCoreStructure(schoolId);
      const rows = await db
        .select()
        .from(classes)
        .where(eq(classes.schoolId, schoolId))
        .orderBy(classes.sortOrder, classes.id);
      res.json({ classes: rows });
    } catch (error) {
      console.error('GET /api/classes error:', error);
      res.status(500).json({ error: 'Failed to fetch classes' });
    }
  });

  router.post(
    '/classes',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const rawName = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
        const stream = typeof req.body?.stream === 'string' ? req.body.stream.trim() : '';
        const armsInput = typeof req.body?.arms === 'string' ? req.body.arms.trim() : 'A';
        if (!rawName) {
          res.status(400).json({ error: 'Class name is required' });
          return;
        }
        const finalName =
          stream && !rawName.toLowerCase().includes(stream.toLowerCase()) ? `${rawName} ${stream}` : rawName;
        const existing = await db.select().from(classes).where(eq(classes.schoolId, schoolId));
        if (existing.some((c) => c.name.trim().toLowerCase() === finalName.toLowerCase())) {
          res.status(409).json({ error: `Class "${finalName}" already exists.` });
          return;
        }
        const armList = armsInput.split(',').map((a: string) => a.trim()).filter(Boolean);
        const [created] = await db
          .insert(classes)
          .values({
            schoolId,
            name: finalName,
            levelGroup: /^J/i.test(finalName) ? 'JSS' : 'SSS',
            sortOrder: existing.length + 1,
            armCount: armList.length || 1,
            arms: armList.length ? armList.join(', ') : 'A',
            stream,
            description: typeof req.body?.description === 'string' ? req.body.description.trim() : null,
          })
          .returning();
        res.status(201).json({ classLevel: created });
      } catch (error) {
        console.error('POST /api/classes error:', error);
        res.status(500).json({ error: 'Failed to create class' });
      }
    },
  );

  router.patch(
    '/classes/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        const armCount = Number(req.body?.armCount);
        const armsText = typeof req.body?.arms === 'string' ? req.body.arms.trim() : undefined;
        const description = typeof req.body?.description === 'string' ? req.body.description.trim() : undefined;
        const updates: Record<string, unknown> = {};
        if (armsText !== undefined) {
          const parsed = armsText.split(',').map((a: string) => a.trim()).filter(Boolean);
          updates['arms'] = parsed.join(', ') || 'A';
          updates['armCount'] = parsed.length || 1;
        } else if (Number.isInteger(armCount) && armCount >= 1 && armCount <= 20) {
          updates['armCount'] = armCount;
          const letters = Array.from({ length: armCount }, (_, idx) => String.fromCharCode(65 + idx));
          updates['arms'] = letters.join(', ');
        }
        if (description !== undefined) updates['description'] = description;

        const [updated] = await db
          .update(classes)
          .set(updates)
          .where(and(eq(classes.id, id), eq(classes.schoolId, schoolId)))
          .returning();
        res.json({ classLevel: updated });
      } catch (error) {
        console.error('PATCH /api/classes/:id error:', error);
        res.status(500).json({ error: 'Failed to update class' });
      }
    },
  );

  router.delete(
    '/classes/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        const [target] = await db
          .select()
          .from(classes)
          .where(and(eq(classes.id, id), eq(classes.schoolId, schoolId)))
          .limit(1);
        if (!target) {
          res.status(404).json({ error: 'Class not found' });
          return;
        }
        const armNames = expandClassArms([target]);
        if (armNames.length > 0) {
          await db
            .delete(classQrCodes)
            .where(and(eq(classQrCodes.schoolId, schoolId), inArray(classQrCodes.className, armNames)));
        }
        await db.delete(classes).where(and(eq(classes.id, id), eq(classes.schoolId, schoolId)));
        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'CLASS_DELETED',
          entityType: 'class',
          entityId: id,
          details: { name: target.name },
        });
        res.json({ deleted: true });
      } catch (error) {
        console.error('DELETE /api/classes/:id error:', error);
        res.status(500).json({ error: 'Failed to delete class' });
      }
    },
  );

  router.get('/subjects', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const rows = await db
        .select()
        .from(subjects)
        .where(eq(subjects.schoolId, schoolId))
        .orderBy(subjects.name);
      res.json({ subjects: rows });
    } catch (error) {
      console.error('GET /api/subjects error:', error);
      res.status(500).json({ error: 'Failed to fetch subjects' });
    }
  });

  router.post(
    '/subjects',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const { name, code, category } = req.body ?? {};
        if (!name || typeof name !== 'string' || !name.trim()) {
          res.status(400).json({ error: 'Subject name is required' });
          return;
        }
        const [created] = await db
          .insert(subjects)
          .values({
            schoolId,
            name: name.trim(),
            code: code?.trim() || null,
            category: category?.trim() || 'General Academic',
            isFromCurriculum: false,
          })
          .returning();
        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'SUBJECT_CREATED',
          entityType: 'subject',
          entityId: created.id,
          details: { name: created.name },
        });
        res.status(201).json({ subject: created });
      } catch (error) {
        console.error('POST /api/subjects error:', error);
        res.status(500).json({ error: 'Failed to create subject' });
      }
    },
  );

  router.patch(
    '/subjects/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        const { name, code, category } = req.body ?? {};
        const updates: Record<string, unknown> = {};
        if (typeof name === 'string' && name.trim()) updates['name'] = name.trim();
        if (typeof code === 'string') updates['code'] = code.trim() || null;
        if (typeof category === 'string' && category.trim()) updates['category'] = category.trim();
        const [updated] = await db
          .update(subjects)
          .set(updates)
          .where(and(eq(subjects.id, id), eq(subjects.schoolId, schoolId)))
          .returning();
        res.json({ subject: updated });
      } catch (error) {
        console.error('PATCH /api/subjects/:id error:', error);
        res.status(500).json({ error: 'Failed to update subject' });
      }
    },
  );

  router.delete(
    '/subjects/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        await db.delete(subjects).where(and(eq(subjects.id, id), eq(subjects.schoolId, schoolId)));
        res.json({ deleted: true });
      } catch (error) {
        console.error('DELETE /api/subjects/:id error:', error);
        res.status(500).json({ error: 'Failed to delete subject' });
      }
    },
  );

  // 5. Curriculum PDF Upload, Preview & Extraction
  router.get('/curriculum/documents', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const docs = await db
        .select()
        .from(curriculumDocuments)
        .where(eq(curriculumDocuments.schoolId, schoolId))
        .orderBy(desc(curriculumDocuments.createdAt));

      let nerdcAssetAvailable = false;
      try {
        await fs.access(path.resolve(process.cwd(), NERDC_ASSET_REL_PATH));
        nerdcAssetAvailable = true;
      } catch {
        nerdcAssetAvailable = false;
      }

      res.json({ documents: docs, nerdcAssetAvailable });
    } catch (error) {
      console.error('GET /api/curriculum/documents error:', error);
      res.status(500).json({ error: 'Failed to load curriculum documents' });
    }
  });

  router.post(
    '/curriculum/documents/upload',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    pdfUpload.array('files', 10),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const files = (req.files as Express.Multer.File[]) ?? [];
        if (files.length === 0) {
          res.status(400).json({ error: 'Please select at least one PDF file to upload.' });
          return;
        }

        const docType =
          typeof req.body?.docType === 'string' && req.body.docType.trim()
            ? req.body.docType.trim()
            : 'School Scheme';
        const autoExtract = req.body?.autoExtract !== 'false';
        const sessionId = await getCurrentSessionId(schoolId);

        const createdDocs: Array<typeof curriculumDocuments.$inferSelect> = [];
        const createdJobs: Array<typeof extractionJobs.$inferSelect> = [];

        for (const file of files) {
          const relPath = path.relative(process.cwd(), file.path);
          let pageCount = 0;
          try {
            pageCount = await getPdfPageCount(relPath);
          } catch {
            pageCount = 0;
          }

          const title =
            files.length === 1 && typeof req.body?.title === 'string' && req.body.title.trim()
              ? req.body.title.trim()
              : file.originalname.replace(/\.pdf$/i, '');

          const [doc] = await db
            .insert(curriculumDocuments)
            .values({
              schoolId,
              sessionId,
              title,
              docType,
              fileName: file.originalname,
              filePath: relPath,
              fileSize: file.size,
              pageCount,
              status: autoExtract ? 'processing' : 'uploaded',
              isSystemAsset: false,
              uploadedByUserId: req.authUser!.id,
            })
            .returning();

          createdDocs.push(doc);

          if (autoExtract) {
            const [job] = await db
              .insert(extractionJobs)
              .values({
                schoolId,
                documentId: doc.id,
                status: 'queued',
                totalPages: pageCount,
              })
              .returning();
            createdJobs.push(job);
            void runExtractionPipeline({
              jobId: job.id,
              documentId: doc.id,
              schoolId,
              sessionId,
            });
          }
        }

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'CURRICULUM_PDF_UPLOADED',
          entityType: 'curriculum_document',
          entityId: createdDocs.map((d) => d.id).join(','),
          details: { count: createdDocs.length, docType },
        });

        res.status(201).json({ documents: createdDocs, jobs: createdJobs });
      } catch (error) {
        console.error('Upload curriculum PDF error:', error);
        res.status(500).json({ error: 'Failed to upload curriculum PDF' });
      }
    },
  );

  router.post(
    '/curriculum/documents/import-nerdc',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const fullPath = resolveSafePdfPath(NERDC_ASSET_REL_PATH);
        const stat = await fs.stat(fullPath);
        const pageCount = await getPdfPageCount(NERDC_ASSET_REL_PATH);
        const sessionId = await getCurrentSessionId(schoolId);

        const [doc] = await db
          .insert(curriculumDocuments)
          .values({
            schoolId,
            sessionId,
            title: 'JSS & SSS — New FG/NERDC Scheme of Work (2025)',
            docType: 'NERDC Scheme',
            fileName: 'JSS & SSS - NERDC Scheme (2025).pdf',
            filePath: NERDC_ASSET_REL_PATH,
            fileSize: stat.size,
            pageCount,
            status: 'processing',
            isSystemAsset: true,
            uploadedByUserId: req.authUser!.id,
          })
          .returning();

        const [job] = await db
          .insert(extractionJobs)
          .values({
            schoolId,
            documentId: doc.id,
            status: 'queued',
            totalPages: pageCount,
          })
          .returning();

        void runExtractionPipeline({
          jobId: job.id,
          documentId: doc.id,
          schoolId,
          sessionId,
        });

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'NERDC_SCHEME_IMPORTED',
          entityType: 'curriculum_document',
          entityId: doc.id,
          details: { pageCount },
        });

        res.status(201).json({ document: doc, job });
      } catch (error) {
        console.error('Import NERDC PDF error:', error);
        res.status(500).json({ error: 'Failed to import NERDC 2025 curriculum PDF' });
      }
    },
  );

  router.get('/curriculum/documents/:id/file', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const docId = Number(req.params['id']);
      const [doc] = await db
        .select()
        .from(curriculumDocuments)
        .where(and(eq(curriculumDocuments.id, docId), eq(curriculumDocuments.schoolId, schoolId)))
        .limit(1);

      if (!doc) {
        res.status(404).json({ error: 'Document not found' });
        return;
      }

      const safePath = resolveSafePdfPath(doc.filePath);
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${doc.fileName.replace(/"/g, '')}"`);
      res.sendFile(safePath);
    } catch (error) {
      console.error('Stream PDF error:', error);
      res.status(500).json({ error: 'Failed to load PDF document' });
    }
  });

  router.post(
    '/curriculum/documents/:id/extract',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const docId = Number(req.params['id']);
        const [doc] = await db
          .select()
          .from(curriculumDocuments)
          .where(and(eq(curriculumDocuments.id, docId), eq(curriculumDocuments.schoolId, schoolId)))
          .limit(1);

        if (!doc) {
          res.status(404).json({ error: 'Document not found' });
          return;
        }

        const forceOcr = Boolean(req.body?.forceOcr);
        const startPage = Number(req.body?.startPage);
        const endPage = Number(req.body?.endPage);
        const pageRange =
          Number.isInteger(startPage) && Number.isInteger(endPage) && startPage >= 1 && endPage >= startPage
            ? { start: startPage, end: endPage }
            : undefined;

        const [job] = await db
          .insert(extractionJobs)
          .values({
            schoolId,
            documentId: doc.id,
            status: 'queued',
            totalPages: pageRange ? pageRange.end - pageRange.start + 1 : doc.pageCount,
          })
          .returning();

        void runExtractionPipeline({
          jobId: job.id,
          documentId: doc.id,
          schoolId,
          sessionId: doc.sessionId,
          forceOcr,
          pageRange,
        });

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'EXTRACTION_STARTED',
          entityType: 'extraction_job',
          entityId: job.id,
          details: { documentId: doc.id, forceOcr, pageRange },
        });

        res.json({ job });
      } catch (error) {
        console.error('Trigger extraction error:', error);
        res.status(500).json({ error: 'Failed to start extraction job' });
      }
    },
  );

  router.post(
    '/curriculum/documents/:id/ocr-page',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const docId = Number(req.params['id']);
        const pageNumber = Number(req.body?.pageNumber);
        if (!Number.isInteger(pageNumber) || pageNumber < 1) {
          res.status(400).json({ error: 'Valid pageNumber is required' });
          return;
        }
        const rows = await runSinglePageOcr({ documentId: docId, schoolId, pageNumber });
        res.json({ rows });
      } catch (error) {
        console.error('Single page OCR error:', error);
        const msg = error instanceof Error ? error.message : 'Failed to run OCR on page';
        const status = msg.toLowerCase().includes('rate limit') || msg.includes('429') ? 429 : 500;
        res.status(status).json({ error: msg });
      }
    },
  );

  router.delete(
    '/curriculum/documents/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const docId = Number(req.params['id']);
        const [doc] = await db
          .select()
          .from(curriculumDocuments)
          .where(and(eq(curriculumDocuments.id, docId), eq(curriculumDocuments.schoolId, schoolId)))
          .limit(1);

        if (!doc) {
          res.status(404).json({ error: 'Document not found' });
          return;
        }

        if (!doc.isSystemAsset) {
          try {
            const safePath = resolveSafePdfPath(doc.filePath);
            await fs.unlink(safePath);
          } catch {
            // ignore missing file
          }
        }

        await db
          .delete(curriculumDocuments)
          .where(and(eq(curriculumDocuments.id, docId), eq(curriculumDocuments.schoolId, schoolId)));

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'DOCUMENT_DELETED',
          entityType: 'curriculum_document',
          entityId: docId,
        });

        res.json({ deleted: true });
      } catch (error) {
        console.error('DELETE document error:', error);
        res.status(500).json({ error: 'Failed to delete curriculum document' });
      }
    },
  );

  router.get('/curriculum/extraction-jobs', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const rows = await db
        .select({
          job: extractionJobs,
          documentTitle: curriculumDocuments.title,
          fileName: curriculumDocuments.fileName,
        })
        .from(extractionJobs)
        .innerJoin(curriculumDocuments, eq(extractionJobs.documentId, curriculumDocuments.id))
        .where(eq(extractionJobs.schoolId, schoolId))
        .orderBy(desc(extractionJobs.createdAt))
        .limit(40);

      res.json({
        jobs: rows.map((r) => ({
          ...r.job,
          documentTitle: r.documentTitle,
          fileName: r.fileName,
        })),
      });
    } catch (error) {
      console.error('GET extraction jobs error:', error);
      res.status(500).json({ error: 'Failed to load extraction jobs' });
    }
  });

  // 6. Curriculum Topics & Review
  router.get('/curriculum/topics', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const conditions = [eq(curriculumTopics.schoolId, schoolId)];

      if (req.query['classId']) conditions.push(eq(curriculumTopics.classId, Number(req.query['classId'])));
      if (req.query['subjectId']) conditions.push(eq(curriculumTopics.subjectId, Number(req.query['subjectId'])));
      if (req.query['documentId']) conditions.push(eq(curriculumTopics.documentId, Number(req.query['documentId'])));
      if (req.query['term']) conditions.push(eq(curriculumTopics.term, String(req.query['term'])));
      if (req.query['approvalStatus']) conditions.push(eq(curriculumTopics.approvalStatus, String(req.query['approvalStatus'])));
      if (req.query['needsReview'] === 'true') conditions.push(eq(curriculumTopics.needsReview, true));
      if (req.query['search']) {
        const q = `%${String(req.query['search']).trim()}%`;
        conditions.push(or(ilike(curriculumTopics.topicTitle, q), ilike(curriculumTopics.contentBreakdown, q))!);
      }

      const topicRows = await db
        .select({
          topic: curriculumTopics,
          className: classes.name,
          subjectName: subjects.name,
          subjectCategory: subjects.category,
        })
        .from(curriculumTopics)
        .innerJoin(classes, eq(curriculumTopics.classId, classes.id))
        .innerJoin(subjects, eq(curriculumTopics.subjectId, subjects.id))
        .where(and(...conditions))
        .orderBy(classes.sortOrder, subjects.name, curriculumTopics.term, curriculumTopics.weekNumber, curriculumTopics.id)
        .limit(500);

      const topicIds = topicRows.map((r) => r.topic.id);
      const subRows =
        topicIds.length > 0
          ? await db
              .select()
              .from(curriculumSubtopics)
              .where(inArray(curriculumSubtopics.topicId, topicIds))
              .orderBy(curriculumSubtopics.sortOrder)
          : [];

      const subMap = new Map<number, typeof subRows>();
      for (const s of subRows) {
        const arr = subMap.get(s.topicId) ?? [];
        arr.push(s);
        subMap.set(s.topicId, arr);
      }

      res.json({
        topics: topicRows.map((r) => ({
          ...r.topic,
          className: r.className,
          subjectName: r.subjectName,
          subjectCategory: r.subjectCategory,
          subtopics: subMap.get(r.topic.id) ?? [],
        })),
      });
    } catch (error) {
      console.error('GET curriculum topics error:', error);
      res.status(500).json({ error: 'Failed to load curriculum topics' });
    }
  });

  router.post(
    '/curriculum/topics',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const { classId, subjectId, term, weekNumber, weekLabel, topicTitle, contentBreakdown, learningObjectives, subtopics } =
          req.body ?? {};

        if (!classId || !subjectId || !term || !topicTitle?.trim()) {
          res.status(400).json({ error: 'Class, subject, term, and topic title are required' });
          return;
        }

        const sessionId = await getCurrentSessionId(schoolId);
        const canAutoApprove = ['SUPER_ADMIN', 'SCHOOL_ADMIN'].includes(req.authUser!.schoolRole);

        const [created] = await db
          .insert(curriculumTopics)
          .values({
            schoolId,
            sessionId,
            classId: Number(classId),
            subjectId: Number(subjectId),
            term,
            weekNumber: weekNumber ? Number(weekNumber) : null,
            weekLabel: weekLabel?.trim() || (weekNumber ? `Week ${weekNumber}` : null),
            topicTitle: topicTitle.trim(),
            contentBreakdown: contentBreakdown?.trim() || null,
            learningObjectives: learningObjectives?.trim() || null,
            extractionMethod: 'manual',
            needsReview: false,
            approvalStatus: canAutoApprove ? 'approved' : 'pending',
            approvedByUserId: canAutoApprove ? req.authUser!.id : null,
            approvedAt: canAutoApprove ? new Date() : null,
          })
          .returning();

        if (Array.isArray(subtopics) && subtopics.length > 0) {
          await db.insert(curriculumSubtopics).values(
            subtopics.map((st: { title: string; contentBreakdown?: string; strand?: string }, idx: number) => ({
              schoolId,
              topicId: created.id,
              title: st.title.trim(),
              contentBreakdown: st.contentBreakdown?.trim() || null,
              strand: st.strand?.trim() || null,
              sortOrder: idx + 1,
            })),
          );
        }

        res.status(201).json({ topic: created });
      } catch (error) {
        console.error('POST curriculum topic error:', error);
        res.status(500).json({ error: 'Failed to create topic' });
      }
    },
  );

  router.patch(
    '/curriculum/topics/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        const {
          classId,
          subjectId,
          term,
          weekNumber,
          weekLabel,
          topicTitle,
          contentBreakdown,
          learningObjectives,
          approvalStatus,
          needsReview,
          subtopics,
        } = req.body ?? {};

        const updates: Record<string, unknown> = { updatedAt: new Date() };
        if (classId) updates['classId'] = Number(classId);
        if (subjectId) updates['subjectId'] = Number(subjectId);
        if (term) updates['term'] = term;
        if (weekNumber !== undefined) updates['weekNumber'] = weekNumber ? Number(weekNumber) : null;
        if (weekLabel !== undefined) updates['weekLabel'] = weekLabel?.trim() || null;
        if (typeof topicTitle === 'string' && topicTitle.trim()) updates['topicTitle'] = topicTitle.trim();
        if (contentBreakdown !== undefined) updates['contentBreakdown'] = contentBreakdown?.trim() || null;
        if (learningObjectives !== undefined) updates['learningObjectives'] = learningObjectives?.trim() || null;
        if (typeof needsReview === 'boolean') updates['needsReview'] = needsReview;

        if (approvalStatus && ['pending', 'approved', 'rejected'].includes(approvalStatus)) {
          if (approvalStatus !== 'pending' && !['SUPER_ADMIN', 'SCHOOL_ADMIN'].includes(req.authUser!.schoolRole)) {
            res.status(403).json({ error: 'Only School Admins can approve or reject curriculum records' });
            return;
          }
          updates['approvalStatus'] = approvalStatus;
          if (approvalStatus === 'approved') {
            updates['needsReview'] = false;
            updates['approvedByUserId'] = req.authUser!.id;
            updates['approvedAt'] = new Date();
          }
        }

        const [updated] = await db
          .update(curriculumTopics)
          .set(updates)
          .where(and(eq(curriculumTopics.id, id), eq(curriculumTopics.schoolId, schoolId)))
          .returning();

        if (!updated) {
          res.status(404).json({ error: 'Topic not found' });
          return;
        }

        if (Array.isArray(subtopics)) {
          await db.delete(curriculumSubtopics).where(eq(curriculumSubtopics.topicId, id));
          if (subtopics.length > 0) {
            await db.insert(curriculumSubtopics).values(
              subtopics.map((st: { title: string; contentBreakdown?: string; strand?: string }, idx: number) => ({
                schoolId,
                topicId: id,
                title: (st.title || '').trim(),
                contentBreakdown: st.contentBreakdown?.trim() || null,
                strand: st.strand?.trim() || null,
                sortOrder: idx + 1,
              })),
            );
          }
        }

        res.json({ topic: updated });
      } catch (error) {
        console.error('PATCH curriculum topic error:', error);
        res.status(500).json({ error: 'Failed to update topic' });
      }
    },
  );

  router.post(
    '/curriculum/topics/bulk-action',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const { action, topicIds, classId, subjectId, term } = req.body ?? {};
        if (!['approve', 'reject', 'delete'].includes(action)) {
          res.status(400).json({ error: 'Invalid bulk action' });
          return;
        }

        const conditions = [eq(curriculumTopics.schoolId, schoolId)];
        if (Array.isArray(topicIds) && topicIds.length > 0) {
          conditions.push(inArray(curriculumTopics.id, topicIds.map(Number)));
        } else {
          if (classId) conditions.push(eq(curriculumTopics.classId, Number(classId)));
          if (subjectId) conditions.push(eq(curriculumTopics.subjectId, Number(subjectId)));
          if (term) conditions.push(eq(curriculumTopics.term, String(term)));
        }

        if (conditions.length === 1) {
          res.status(400).json({ error: 'Specify topicIds or subject/class/term scope' });
          return;
        }

        if (action === 'delete') {
          await db.delete(curriculumTopics).where(and(...conditions));
        } else {
          const newStatus = action === 'approve' ? 'approved' : 'rejected';
          await db
            .update(curriculumTopics)
            .set({
              approvalStatus: newStatus,
              needsReview: false,
              approvedByUserId: action === 'approve' ? req.authUser!.id : null,
              approvedAt: action === 'approve' ? new Date() : null,
              updatedAt: new Date(),
            })
            .where(and(...conditions));
        }

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: `CURRICULUM_BULK_${action.toUpperCase()}`,
          entityType: 'curriculum_topic',
          details: { count: Array.isArray(topicIds) ? topicIds.length : 'scope', classId, subjectId, term },
        });

        res.json({ ok: true });
      } catch (error) {
        console.error('Bulk curriculum action error:', error);
        res.status(500).json({ error: 'Failed to process bulk curriculum action' });
      }
    },
  );

  router.delete(
    '/curriculum/topics/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        await db
          .delete(curriculumTopics)
          .where(and(eq(curriculumTopics.id, id), eq(curriculumTopics.schoolId, schoolId)));
        res.json({ deleted: true });
      } catch (error) {
        console.error('DELETE curriculum topic error:', error);
        res.status(500).json({ error: 'Failed to delete topic' });
      }
    },
  );

  // 7. AI Question Generator & Bulk Question Generator
  router.post(
    '/ai/generate-questions',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const { classId, subjectId, term, topicIds, questionType, count, difficulty, examStandard, autoApprove } =
          req.body ?? {};
        const sessionId = await getCurrentSessionId(schoolId);

        const result = await generateSingleOrSmallBatchQuestions({
          schoolId,
          sessionId,
          classId: Number(classId),
          subjectId: Number(subjectId),
          term: String(term || 'First Term'),
          topicIds: Array.isArray(topicIds) ? topicIds.map(Number) : [],
          questionType: (questionType || 'MCQ') as QuestionType,
          count: Number(count || 5),
          difficulty: (difficulty || 'Moderate') as DifficultyLevel,
          examStandard: (examStandard || 'WAEC') as ExamStandard,
          userId: req.authUser!.id,
          autoApprove: Boolean(autoApprove && ['SUPER_ADMIN', 'SCHOOL_ADMIN'].includes(req.authUser!.schoolRole)),
        });

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'AI_QUESTIONS_GENERATED',
          entityType: 'question',
          details: { savedCount: result.savedIds.length, duplicateSkipped: result.duplicateSkipped, questionType },
        });

        res.json(result);
      } catch (error) {
        console.error('AI generate questions error:', error);
        res.status(400).json({ error: error instanceof Error ? error.message : 'AI question generation failed' });
      }
    },
  );

  router.post(
    '/ai/bulk-generate',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const {
          classId,
          subjectId,
          term,
          topicIds,
          requestedCount,
          difficulty,
          examStandard,
          objectiveRatio,
          objectiveType,
          essayType,
          randomize,
        } = req.body ?? {};

        const count = Math.min(200, Math.max(5, Number(requestedCount || 20)));
        const parsedTopicIds = Array.isArray(topicIds) ? topicIds.map(Number) : [];

        // Validate approved topics exist before queuing job
        const approvedCheck = await db
          .select({ id: curriculumTopics.id })
          .from(curriculumTopics)
          .where(
            and(
              eq(curriculumTopics.schoolId, schoolId),
              eq(curriculumTopics.classId, Number(classId)),
              eq(curriculumTopics.subjectId, Number(subjectId)),
              eq(curriculumTopics.approvalStatus, 'approved'),
              parsedTopicIds.length > 0
                ? inArray(curriculumTopics.id, parsedTopicIds)
                : eq(curriculumTopics.term, String(term || 'First Term')),
            ),
          )
          .limit(1);

        if (approvedCheck.length === 0) {
          res.status(400).json({
            error: 'No approved curriculum topics found for this selection. Approve curriculum topics first.',
          });
          return;
        }

        const sessionId = await getCurrentSessionId(schoolId);
        const [job] = await db
          .insert(aiGenerationJobs)
          .values({
            schoolId,
            userId: req.authUser!.id,
            classId: Number(classId),
            subjectId: Number(subjectId),
            term: String(term || 'First Term'),
            topicIds: parsedTopicIds,
            requestedCount: count,
            completedCount: 0,
            status: 'queued',
            config: {
              difficulty: difficulty || 'Mixed',
              examStandard: examStandard || 'WAEC',
              objectiveRatio: Number(objectiveRatio ?? 70),
              objectiveType: objectiveType || 'MCQ',
              essayType: essayType || 'Essay',
              randomize: randomize !== false,
            },
          })
          .returning();

        void runBulkQuestionGenerationJob({
          jobId: job.id,
          schoolId,
          sessionId,
          classId: Number(classId),
          subjectId: Number(subjectId),
          term: String(term || 'First Term'),
          topicIds: parsedTopicIds,
          requestedCount: count,
          difficulty: (difficulty || 'Mixed') as DifficultyLevel,
          examStandard: (examStandard || 'WAEC') as ExamStandard,
          objectiveRatio: Number(objectiveRatio ?? 70),
          objectiveType: objectiveType || 'MCQ',
          essayType: essayType || 'Essay',
          randomize: randomize !== false,
          userId: req.authUser!.id,
        });

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'AI_BULK_GENERATION_STARTED',
          entityType: 'ai_generation_job',
          entityId: job.id,
          details: { requestedCount: count },
        });

        res.status(201).json({ job });
      } catch (error) {
        console.error('Bulk generation start error:', error);
        res.status(500).json({ error: 'Failed to start bulk generation job' });
      }
    },
  );

  router.get('/ai/generation-jobs', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const rows = await db
        .select({
          job: aiGenerationJobs,
          className: classes.name,
          subjectName: subjects.name,
        })
        .from(aiGenerationJobs)
        .innerJoin(classes, eq(aiGenerationJobs.classId, classes.id))
        .innerJoin(subjects, eq(aiGenerationJobs.subjectId, subjects.id))
        .where(eq(aiGenerationJobs.schoolId, schoolId))
        .orderBy(desc(aiGenerationJobs.createdAt))
        .limit(30);

      res.json({
        jobs: rows.map((r) => ({
          ...r.job,
          className: r.className,
          subjectName: r.subjectName,
        })),
      });
    } catch (error) {
      console.error('GET ai generation jobs error:', error);
      res.status(500).json({ error: 'Failed to load AI generation jobs' });
    }
  });

  // 8. Question Bank CRUD, Import, Export
  router.get('/questions/export', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const format = req.query['format'] === 'docx' ? 'docx' : 'pdf';
      const includeAnswers =
        req.query['includeAnswers'] === 'true' && req.authUser!.schoolRole !== 'VIEWER';

      const [school] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      if (!school) {
        res.status(404).json({ error: 'School not found' });
        return;
      }

      const conditions = [eq(questions.schoolId, schoolId)];
      if (req.query['classId']) conditions.push(eq(questions.classId, Number(req.query['classId'])));
      if (req.query['subjectId']) conditions.push(eq(questions.subjectId, Number(req.query['subjectId'])));
      if (req.query['term']) conditions.push(eq(questions.term, String(req.query['term'])));
      if (req.query['approvalStatus']) conditions.push(eq(questions.approvalStatus, String(req.query['approvalStatus'])));

      const qRows = await db
        .select({
          q: questions,
          className: classes.name,
          subjectName: subjects.name,
        })
        .from(questions)
        .innerJoin(classes, eq(questions.classId, classes.id))
        .innerJoin(subjects, eq(questions.subjectId, subjects.id))
        .where(and(...conditions))
        .orderBy(classes.sortOrder, subjects.name, questions.id)
        .limit(400);

      const qIds = qRows.map((r) => r.q.id);
      const opts = qIds.length > 0 ? await db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds)) : [];
      const ansRows =
        includeAnswers && qIds.length > 0
          ? await db.select().from(answers).where(inArray(answers.questionId, qIds))
          : [];

      const optMap = new Map<number, typeof opts>();
      for (const o of opts) {
        const arr = optMap.get(o.questionId) ?? [];
        arr.push(o);
        optMap.set(o.questionId, arr);
      }
      const ansMap = new Map(ansRows.map((a) => [a.questionId, a]));

      const exportItems = qRows.map((r) => {
        const ans = ansMap.get(r.q.id);
        return {
          className: r.className,
          subjectName: r.subjectName,
          term: r.q.term,
          questionType: r.q.questionType,
          difficulty: r.q.difficulty,
          marks: r.q.marks,
          questionText: r.q.questionText,
          options: (optMap.get(r.q.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder),
          answerText: ans?.answerText ?? null,
          correctOptionLabel: ans?.correctOptionLabel ?? null,
        };
      });

      const schoolHeader = {
        name: school.name,
        address: school.address,
        phone: school.phone,
        email: school.email,
        registrationCode: school.registrationCode,
        currentSession: school.currentSession,
      };

      if (format === 'docx') {
        const buffer = await generateQuestionBankDocx({
          school: schoolHeader,
          title: 'QUESTION BANK EXPORT',
          includeAnswers,
          items: exportItems,
        });
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        );
        res.setHeader('Content-Disposition', 'attachment; filename="question-bank.docx"');
        res.send(buffer);
      } else {
        const buffer = await generateQuestionBankPdf({
          school: schoolHeader,
          title: 'QUESTION BANK EXPORT',
          includeAnswers,
          items: exportItems,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="question-bank.pdf"');
        res.send(buffer);
      }
    } catch (error) {
      console.error('Export question bank error:', error);
      res.status(500).json({ error: 'Failed to export question bank' });
    }
  });

  router.get('/curriculum/export', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const format = req.query['format'] === 'docx' ? 'docx' : 'pdf';
      const [school] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      if (!school) {
        res.status(404).json({ error: 'School not found' });
        return;
      }

      const conditions = [eq(curriculumTopics.schoolId, schoolId)];
      if (req.query['classId']) conditions.push(eq(curriculumTopics.classId, Number(req.query['classId'])));
      if (req.query['subjectId']) conditions.push(eq(curriculumTopics.subjectId, Number(req.query['subjectId'])));
      if (req.query['term']) conditions.push(eq(curriculumTopics.term, String(req.query['term'])));
      if (req.query['approvalStatus']) conditions.push(eq(curriculumTopics.approvalStatus, String(req.query['approvalStatus'])));

      const rows = await db
        .select({
          topic: curriculumTopics,
          className: classes.name,
          subjectName: subjects.name,
        })
        .from(curriculumTopics)
        .innerJoin(classes, eq(curriculumTopics.classId, classes.id))
        .innerJoin(subjects, eq(curriculumTopics.subjectId, subjects.id))
        .where(and(...conditions))
        .orderBy(classes.sortOrder, subjects.name, curriculumTopics.term, curriculumTopics.weekNumber)
        .limit(800);

      const topics = rows.map((r) => ({
        className: r.className,
        subjectName: r.subjectName,
        term: r.topic.term,
        weekLabel: r.topic.weekLabel,
        topicTitle: r.topic.topicTitle,
        contentBreakdown: r.topic.contentBreakdown,
        approvalStatus: r.topic.approvalStatus,
        sourcePageNumber: r.topic.sourcePageNumber,
      }));

      const schoolHeader = {
        name: school.name,
        address: school.address,
        phone: school.phone,
        email: school.email,
        registrationCode: school.registrationCode,
        currentSession: school.currentSession,
      };

      if (format === 'docx') {
        const buffer = await generateCurriculumDocx({
          school: schoolHeader,
          title: 'CURRICULUM & SCHEME OF WORK EXPORT',
          topics,
        });
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        );
        res.setHeader('Content-Disposition', 'attachment; filename="curriculum-scheme.docx"');
        res.send(buffer);
      } else {
        const buffer = await generateCurriculumPdf({
          school: schoolHeader,
          title: 'CURRICULUM & SCHEME OF WORK EXPORT',
          topics,
        });
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', 'attachment; filename="curriculum-scheme.pdf"');
        res.send(buffer);
      }
    } catch (error) {
      console.error('Export curriculum error:', error);
      res.status(500).json({ error: 'Failed to export curriculum' });
    }
  });

  router.get('/questions', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const isViewer = req.authUser!.schoolRole === 'VIEWER';
      const conditions = [eq(questions.schoolId, schoolId)];

      if (isViewer) {
        conditions.push(eq(questions.approvalStatus, 'approved'));
      } else if (req.query['approvalStatus']) {
        conditions.push(eq(questions.approvalStatus, String(req.query['approvalStatus'])));
      }
      if (req.query['classId']) conditions.push(eq(questions.classId, Number(req.query['classId'])));
      if (req.query['subjectId']) conditions.push(eq(questions.subjectId, Number(req.query['subjectId'])));
      if (req.query['topicId']) conditions.push(eq(questions.topicId, Number(req.query['topicId'])));
      if (req.query['term']) conditions.push(eq(questions.term, String(req.query['term'])));
      if (req.query['questionType']) conditions.push(eq(questions.questionType, String(req.query['questionType'])));
      if (req.query['difficulty']) conditions.push(eq(questions.difficulty, String(req.query['difficulty'])));
      if (req.query['examStandard']) conditions.push(eq(questions.examStandard, String(req.query['examStandard'])));
      if (req.query['search']) {
        conditions.push(ilike(questions.questionText, `%${String(req.query['search']).trim()}%`));
      }

      const rows = await db
        .select({
          question: questions,
          className: classes.name,
          subjectName: subjects.name,
          topicTitle: curriculumTopics.topicTitle,
        })
        .from(questions)
        .innerJoin(classes, eq(questions.classId, classes.id))
        .innerJoin(subjects, eq(questions.subjectId, subjects.id))
        .leftJoin(curriculumTopics, eq(questions.topicId, curriculumTopics.id))
        .where(and(...conditions))
        .orderBy(desc(questions.createdAt))
        .limit(400);

      const qIds = rows.map((r) => r.question.id);
      const opts = qIds.length > 0 ? await db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds)) : [];
      const ansRows =
        !isViewer && qIds.length > 0 ? await db.select().from(answers).where(inArray(answers.questionId, qIds)) : [];
      const msRows =
        !isViewer && qIds.length > 0
          ? await db.select().from(markingSchemes).where(inArray(markingSchemes.questionId, qIds))
          : [];

      const optMap = new Map<number, typeof opts>();
      for (const o of opts) {
        const arr = optMap.get(o.questionId) ?? [];
        arr.push({
          ...o,
          isCorrect: isViewer ? false : o.isCorrect,
        });
        optMap.set(o.questionId, arr);
      }
      const ansMap = new Map(ansRows.map((a) => [a.questionId, a]));
      const msMap = new Map(msRows.map((m) => [m.questionId, m]));

      res.json({
        questions: rows.map((r) => ({
          ...r.question,
          className: r.className,
          subjectName: r.subjectName,
          topicTitle: r.topicTitle,
          options: (optMap.get(r.question.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder),
          answer: isViewer ? null : ansMap.get(r.question.id) ?? null,
          markingScheme: isViewer ? null : msMap.get(r.question.id) ?? null,
        })),
      });
    } catch (error) {
      console.error('GET /api/questions error:', error);
      res.status(500).json({ error: 'Failed to load questions' });
    }
  });

  router.post(
    '/questions',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const {
          classId,
          subjectId,
          topicId,
          term,
          questionType,
          difficulty,
          examStandard,
          questionText,
          instructions,
          marks,
          options,
          correctOptionLabel,
          answerText,
          explanation,
          scoringPoints,
          markingNotes,
        } = req.body ?? {};

        if (!classId || !subjectId || !term || !questionType || !questionText?.trim()) {
          res.status(400).json({ error: 'Class, subject, term, question type, and question text are required' });
          return;
        }

        const sessionId = await getCurrentSessionId(schoolId);
        const canAutoApprove = ['SUPER_ADMIN', 'SCHOOL_ADMIN'].includes(req.authUser!.schoolRole);

        const [created] = await db
          .insert(questions)
          .values({
            schoolId,
            sessionId,
            classId: Number(classId),
            subjectId: Number(subjectId),
            topicId: topicId ? Number(topicId) : null,
            term,
            questionType,
            difficulty: difficulty || 'Moderate',
            examStandard: examStandard || 'School Exam',
            questionText: questionText.trim(),
            instructions: instructions?.trim() || null,
            marks: Math.max(1, Number(marks || 1)),
            approvalStatus: canAutoApprove ? 'approved' : 'pending',
            aiGenerated: false,
            createdByUserId: req.authUser!.id,
            approvedByUserId: canAutoApprove ? req.authUser!.id : null,
          })
          .returning();

        if (Array.isArray(options) && options.length > 0) {
          await db.insert(questionOptions).values(
            options.map((opt: { label: string; optionText: string; isCorrect?: boolean }, idx: number) => ({
              questionId: created.id,
              label: opt.label,
              optionText: opt.optionText.trim(),
              isCorrect: Boolean(opt.isCorrect || opt.label === correctOptionLabel),
              sortOrder: idx + 1,
            })),
          );
        }

        await db.insert(answers).values({
          questionId: created.id,
          schoolId,
          correctOptionLabel: correctOptionLabel || null,
          answerText: (answerText || '').trim() || 'See options',
          explanation: explanation?.trim() || null,
        });

        if (Array.isArray(scoringPoints) && scoringPoints.length > 0) {
          const totalSchemeMarks = scoringPoints.reduce((s: number, p: { marks: number }) => s + Number(p.marks || 0), 0);
          await db.insert(markingSchemes).values({
            questionId: created.id,
            schoolId,
            totalMarks: totalSchemeMarks || created.marks,
            scoringPoints,
            markingNotes: markingNotes?.trim() || null,
          });
        }

        res.status(201).json({ question: created });
      } catch (error) {
        console.error('POST /api/questions error:', error);
        res.status(500).json({ error: 'Failed to create question' });
      }
    },
  );

  router.post(
    '/questions/import',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const { classId, subjectId, term, items } = req.body ?? {};
        if (!classId || !subjectId || !term || !Array.isArray(items) || items.length === 0) {
          res.status(400).json({ error: 'Class, subject, term, and non-empty items array are required' });
          return;
        }
        const sessionId = await getCurrentSessionId(schoolId);
        let importedCount = 0;

        for (const item of items.slice(0, 200)) {
          if (!item.questionText?.trim()) continue;
          const [q] = await db
            .insert(questions)
            .values({
              schoolId,
              sessionId,
              classId: Number(classId),
              subjectId: Number(subjectId),
              term,
              questionType: item.questionType || 'MCQ',
              difficulty: item.difficulty || 'Moderate',
              examStandard: item.examStandard || 'School Exam',
              questionText: item.questionText.trim(),
              marks: Math.max(1, Number(item.marks || 1)),
              approvalStatus: 'pending',
              aiGenerated: false,
              createdByUserId: req.authUser!.id,
            })
            .returning();

          if (Array.isArray(item.options) && item.options.length > 0) {
            await db.insert(questionOptions).values(
              item.options.map((opt: { label: string; optionText: string; isCorrect?: boolean }, idx: number) => ({
                questionId: q.id,
                label: opt.label,
                optionText: String(opt.optionText || '').trim(),
                isCorrect: Boolean(opt.isCorrect || opt.label === item.correctOptionLabel),
                sortOrder: idx + 1,
              })),
            );
          }

          await db.insert(answers).values({
            questionId: q.id,
            schoolId,
            correctOptionLabel: item.correctOptionLabel || null,
            answerText: String(item.answerText || 'Imported answer').trim(),
            explanation: item.explanation || null,
          });
          importedCount++;
        }

        res.status(201).json({ importedCount });
      } catch (error) {
        console.error('Import questions error:', error);
        res.status(500).json({ error: 'Failed to import questions' });
      }
    },
  );

  router.patch(
    '/questions/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        const {
          questionText,
          instructions,
          difficulty,
          examStandard,
          marks,
          approvalStatus,
          options,
          correctOptionLabel,
          answerText,
          explanation,
          scoringPoints,
          markingNotes,
        } = req.body ?? {};

        const updates: Record<string, unknown> = { updatedAt: new Date() };
        if (typeof questionText === 'string' && questionText.trim()) updates['questionText'] = questionText.trim();
        if (instructions !== undefined) updates['instructions'] = instructions?.trim() || null;
        if (difficulty) updates['difficulty'] = difficulty;
        if (examStandard) updates['examStandard'] = examStandard;
        if (marks !== undefined) updates['marks'] = Math.max(1, Number(marks));

        if (approvalStatus && ['pending', 'approved', 'rejected', 'archived'].includes(approvalStatus)) {
          if (approvalStatus !== 'pending' && !['SUPER_ADMIN', 'SCHOOL_ADMIN'].includes(req.authUser!.schoolRole)) {
            res.status(403).json({ error: 'Only School Admins can approve, reject, or archive questions' });
            return;
          }
          updates['approvalStatus'] = approvalStatus;
          if (approvalStatus === 'approved') updates['approvedByUserId'] = req.authUser!.id;
        }

        const [updated] = await db
          .update(questions)
          .set(updates)
          .where(and(eq(questions.id, id), eq(questions.schoolId, schoolId)))
          .returning();

        if (!updated) {
          res.status(404).json({ error: 'Question not found' });
          return;
        }

        if (Array.isArray(options)) {
          await db.delete(questionOptions).where(eq(questionOptions.questionId, id));
          if (options.length > 0) {
            await db.insert(questionOptions).values(
              options.map((opt: { label: string; optionText: string; isCorrect?: boolean }, idx: number) => ({
                questionId: id,
                label: opt.label,
                optionText: opt.optionText.trim(),
                isCorrect: Boolean(opt.isCorrect || opt.label === correctOptionLabel),
                sortOrder: idx + 1,
              })),
            );
          }
        }

        if (answerText !== undefined || explanation !== undefined || correctOptionLabel !== undefined) {
          const [existingAns] = await db.select().from(answers).where(eq(answers.questionId, id)).limit(1);
          if (existingAns) {
            await db
              .update(answers)
              .set({
                correctOptionLabel: correctOptionLabel !== undefined ? correctOptionLabel : existingAns.correctOptionLabel,
                answerText: answerText !== undefined ? String(answerText).trim() : existingAns.answerText,
                explanation: explanation !== undefined ? explanation?.trim() || null : existingAns.explanation,
                updatedAt: new Date(),
              })
              .where(eq(answers.questionId, id));
          } else {
            await db.insert(answers).values({
              questionId: id,
              schoolId,
              correctOptionLabel: correctOptionLabel || null,
              answerText: String(answerText || ''),
              explanation: explanation || null,
            });
          }
        }

        if (Array.isArray(scoringPoints)) {
          const totalSchemeMarks = scoringPoints.reduce((s: number, p: { marks: number }) => s + Number(p.marks || 0), 0);
          if (totalSchemeMarks > 0) {
            await db.update(questions).set({ marks: totalSchemeMarks }).where(eq(questions.id, id));
          }
          await db
            .insert(markingSchemes)
            .values({
              questionId: id,
              schoolId,
              totalMarks: totalSchemeMarks || updated.marks,
              scoringPoints,
              markingNotes: markingNotes ?? null,
            })
            .onConflictDoUpdate({
              target: markingSchemes.questionId,
              set: {
                totalMarks: totalSchemeMarks || updated.marks,
                scoringPoints,
                markingNotes: markingNotes ?? null,
                updatedAt: new Date(),
              },
            });
        }

        res.json({ question: updated });
      } catch (error) {
        console.error('PATCH /api/questions/:id error:', error);
        res.status(500).json({ error: 'Failed to update question' });
      }
    },
  );

  router.post(
    '/questions/:id/duplicate',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        const [orig] = await db
          .select()
          .from(questions)
          .where(and(eq(questions.id, id), eq(questions.schoolId, schoolId)))
          .limit(1);
        if (!orig) {
          res.status(404).json({ error: 'Question not found' });
          return;
        }

        const [copy] = await db
          .insert(questions)
          .values({
            schoolId,
            sessionId: orig.sessionId,
            classId: orig.classId,
            subjectId: orig.subjectId,
            topicId: orig.topicId,
            term: orig.term,
            questionType: orig.questionType,
            difficulty: orig.difficulty,
            examStandard: orig.examStandard,
            questionText: `${orig.questionText} (Copy)`,
            instructions: orig.instructions,
            marks: orig.marks,
            approvalStatus: 'pending',
            aiGenerated: orig.aiGenerated,
            createdByUserId: req.authUser!.id,
          })
          .returning();

        const origOpts = await db.select().from(questionOptions).where(eq(questionOptions.questionId, id));
        if (origOpts.length > 0) {
          await db.insert(questionOptions).values(
            origOpts.map((o) => ({
              questionId: copy.id,
              label: o.label,
              optionText: o.optionText,
              isCorrect: o.isCorrect,
              sortOrder: o.sortOrder,
            })),
          );
        }

        const [origAns] = await db.select().from(answers).where(eq(answers.questionId, id)).limit(1);
        if (origAns) {
          await db.insert(answers).values({
            questionId: copy.id,
            schoolId,
            correctOptionLabel: origAns.correctOptionLabel,
            answerText: origAns.answerText,
            explanation: origAns.explanation,
          });
        }

        const [origMs] = await db.select().from(markingSchemes).where(eq(markingSchemes.questionId, id)).limit(1);
        if (origMs) {
          await db.insert(markingSchemes).values({
            questionId: copy.id,
            schoolId,
            totalMarks: origMs.totalMarks,
            scoringPoints: origMs.scoringPoints,
            markingNotes: origMs.markingNotes,
          });
        }

        res.status(201).json({ question: copy });
      } catch (error) {
        console.error('Duplicate question error:', error);
        res.status(500).json({ error: 'Failed to duplicate question' });
      }
    },
  );

  router.post(
    '/questions/bulk-status',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const { questionIds, action } = req.body ?? {};
        if (!Array.isArray(questionIds) || questionIds.length === 0) {
          res.status(400).json({ error: 'questionIds array required' });
          return;
        }
        const ids = questionIds.map(Number);
        if (action === 'delete') {
          await db.delete(questions).where(and(eq(questions.schoolId, schoolId), inArray(questions.id, ids)));
        } else if (['approved', 'rejected', 'archived', 'pending'].includes(action)) {
          await db
            .update(questions)
            .set({
              approvalStatus: action,
              approvedByUserId: action === 'approved' ? req.authUser!.id : null,
              updatedAt: new Date(),
            })
            .where(and(eq(questions.schoolId, schoolId), inArray(questions.id, ids)));
        }
        res.json({ ok: true });
      } catch (error) {
        console.error('Bulk question status error:', error);
        res.status(500).json({ error: 'Failed to update questions' });
      }
    },
  );

  router.delete(
    '/questions/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        await db.delete(questions).where(and(eq(questions.id, id), eq(questions.schoolId, schoolId)));
        res.json({ deleted: true });
      } catch (error) {
        console.error('DELETE question error:', error);
        res.status(500).json({ error: 'Failed to delete question' });
      }
    },
  );

  // 9. Examination Papers, Answer Keys, Marking Schemes & Exports
  async function loadExamPayload(
    schoolId: number,
    paperId: number,
    versionCode: string,
    includeConfidential: boolean,
  ): Promise<ExportExamPayload | null> {
    const [school] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
    const [paperRow] = await db
      .select({
        paper: examPapers,
        className: classes.name,
        subjectName: subjects.name,
        sessionName: academicSessions.name,
      })
      .from(examPapers)
      .innerJoin(classes, eq(examPapers.classId, classes.id))
      .innerJoin(subjects, eq(examPapers.subjectId, subjects.id))
      .leftJoin(academicSessions, eq(examPapers.sessionId, academicSessions.id))
      .where(and(eq(examPapers.id, paperId), eq(examPapers.schoolId, schoolId)))
      .limit(1);

    if (!school || !paperRow) return null;

    const eqRows = await db
      .select({
        eqRow: examQuestions,
        q: questions,
      })
      .from(examQuestions)
      .innerJoin(questions, eq(examQuestions.questionId, questions.id))
      .where(and(eq(examQuestions.examPaperId, paperId), eq(examQuestions.versionCode, versionCode)))
      .orderBy(examQuestions.section, examQuestions.questionNumber);

    const qIds = eqRows.map((r) => r.q.id);
    const opts = qIds.length > 0 ? await db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds)) : [];
    const ansRows =
      includeConfidential && qIds.length > 0
        ? await db.select().from(answers).where(inArray(answers.questionId, qIds))
        : [];
    const msRows =
      includeConfidential && qIds.length > 0
        ? await db.select().from(markingSchemes).where(inArray(markingSchemes.questionId, qIds))
        : [];

    const optMap = new Map<number, typeof opts>();
    for (const o of opts) {
      const arr = optMap.get(o.questionId) ?? [];
      arr.push(o);
      optMap.set(o.questionId, arr);
    }
    const ansMap = new Map(ansRows.map((a) => [a.questionId, a]));
    const msMap = new Map(msRows.map((m) => [m.questionId, m]));

    const labels = ['A', 'B', 'C', 'D'];
    const items = eqRows.map((r) => {
      const rawOpts = (optMap.get(r.q.id) ?? []).sort((a, b) => a.sortOrder - b.sortOrder);
      let orderedOpts = rawOpts;
      if (r.eqRow.optionOrder && r.eqRow.optionOrder.length > 0 && rawOpts.length > 0) {
        const byLabel = new Map(rawOpts.map((o) => [o.label, o]));
        const reordered = r.eqRow.optionOrder.map((lbl) => byLabel.get(lbl)).filter(Boolean) as typeof rawOpts;
        if (reordered.length === rawOpts.length) {
          orderedOpts = reordered.map((o, idx) => ({
            ...o,
            label: r.q.questionType === 'MCQ' ? labels[idx] ?? o.label : o.label,
          }));
        }
      }

      const correctOpt = orderedOpts.find((o) => o.isCorrect);
      const ans = ansMap.get(r.q.id);
      const ms = msMap.get(r.q.id);

      return {
        questionNumber: r.eqRow.questionNumber,
        section: r.eqRow.section,
        questionType: r.q.questionType,
        questionText: r.q.questionText,
        instructions: r.q.instructions,
        marks: r.eqRow.marksOverride,
        options: orderedOpts.map((o) => ({
          label: o.label,
          optionText: o.optionText,
          isCorrect: includeConfidential ? o.isCorrect : false,
        })),
        correctOptionLabel: includeConfidential ? correctOpt?.label ?? ans?.correctOptionLabel ?? null : null,
        answerText: includeConfidential ? (correctOpt?.optionText ?? ans?.answerText ?? null) : null,
        explanation: includeConfidential ? ans?.explanation ?? null : null,
        scoringPoints: includeConfidential ? ms?.scoringPoints ?? [] : [],
        markingNotes: includeConfidential ? ms?.markingNotes ?? null : null,
      };
    });

    return {
      school: {
        name: school.name,
        address: school.address,
        phone: school.phone,
        email: school.email,
        registrationCode: school.registrationCode,
        currentSession: school.currentSession,
      },
      paper: {
        title: paperRow.paper.title,
        examType: paperRow.paper.examType,
        className: paperRow.className,
        subjectName: paperRow.subjectName,
        term: paperRow.paper.term,
        sessionName: paperRow.sessionName ?? school.currentSession,
        durationMinutes: paperRow.paper.durationMinutes,
        totalMarks: paperRow.paper.totalMarks,
        instructions: paperRow.paper.instructions,
        versionCode,
      },
      questions: items,
    };
  }

  router.get('/exams', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const rows = await db
        .select({
          paper: examPapers,
          className: classes.name,
          subjectName: subjects.name,
        })
        .from(examPapers)
        .innerJoin(classes, eq(examPapers.classId, classes.id))
        .innerJoin(subjects, eq(examPapers.subjectId, subjects.id))
        .where(eq(examPapers.schoolId, schoolId))
        .orderBy(desc(examPapers.createdAt));

      res.json({
        exams: rows.map((r) => ({
          ...r.paper,
          className: r.className,
          subjectName: r.subjectName,
        })),
      });
    } catch (error) {
      console.error('GET /api/exams error:', error);
      res.status(500).json({ error: 'Failed to load examination papers' });
    }
  });

  router.get('/exams/readiness', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const classId = Number(req.query['classId'] || 0);
      const subjectId = Number(req.query['subjectId'] || 0);
      const term = String(req.query['term'] || 'First Term');
      const topicIdsRaw = String(req.query['topicIds'] || '').trim();
      const topicIds = topicIdsRaw
        ? topicIdsRaw
            .split(',')
            .map(Number)
            .filter((n) => Number.isFinite(n) && n > 0)
        : [];

      const readiness = await getExamReadiness({
        schoolId,
        classId,
        subjectId,
        term,
        topicIds,
      });
      res.json(readiness);
    } catch (error) {
      console.error('GET /api/exams/readiness error:', error);
      res.status(500).json({ error: 'Failed to check Question Bank readiness' });
    }
  });

  router.get('/exams/:id', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const paperId = Number(req.params['id']);
      const version = String(req.query['version'] || 'A');
      const includeConfidential = req.authUser!.schoolRole !== 'VIEWER';

      const payload = await loadExamPayload(schoolId, paperId, version, includeConfidential);
      if (!payload) {
        res.status(404).json({ error: 'Examination paper not found' });
        return;
      }
      res.json(payload);
    } catch (error) {
      console.error('GET /api/exams/:id error:', error);
      res.status(500).json({ error: 'Failed to load examination details' });
    }
  });

  router.post(
    '/exams/generate',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const {
          classId,
          subjectId,
          term,
          title,
          examType,
          durationMinutes,
          objectiveCount,
          essayCount,
          topicIds,
          difficultyDistribution,
          instructions,
          versionsCount,
          shuffleQuestions,
          shuffleOptions,
          includePending,
        } = req.body ?? {};

        const sessionId = await getCurrentSessionId(schoolId);
        const paper = await generateExaminationPaper({
          schoolId,
          sessionId,
          classId: Number(classId),
          subjectId: Number(subjectId),
          term: String(term || 'First Term'),
          title: String(title || 'Term Examination'),
          examType: String(examType || 'First Term Examination'),
          durationMinutes: Math.max(15, Number(durationMinutes || 90)),
          objectiveCount: Math.max(0, Number(objectiveCount || 0)),
          essayCount: Math.max(0, Number(essayCount || 0)),
          topicIds: Array.isArray(topicIds) ? topicIds.map(Number) : [],
          difficultyDistribution: difficultyDistribution || { easy: 30, moderate: 50, difficult: 20 },
          instructions:
            String(instructions || '').trim() ||
            'Answer ALL questions in Section A and follow section instructions in Section B. Write clearly and legibly.',
          versionsCount: Number(versionsCount || 1),
          shuffleQuestions: shuffleQuestions !== false,
          shuffleOptions: shuffleOptions !== false,
          includePending: Boolean(includePending),
          userId: req.authUser!.id,
        });

        await logAudit({
          schoolId,
          userId: req.authUser!.id,
          userEmail: req.authUser!.email,
          action: 'EXAM_GENERATED',
          entityType: 'exam_paper',
          entityId: paper.id,
          details: { title: paper.title, totalMarks: paper.totalMarks, versionsCount: paper.versionsCount },
        });

        res.status(201).json({ exam: paper });
      } catch (error) {
        if (error instanceof ExamValidationError) {
          res.status(400).json({ error: error.message });
          return;
        }
        console.error('POST /api/exams/generate error:', error);
        res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to generate examination paper' });
      }
    },
  );

  router.get('/exams/:id/export', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const paperId = Number(req.params['id']);
      const format = req.query['format'] === 'docx' ? 'docx' : 'pdf';
      const docKind =
        req.query['doc'] === 'answer_key'
          ? 'answer_key'
          : req.query['doc'] === 'marking_scheme'
            ? 'marking_scheme'
            : 'paper';
      const version = String(req.query['version'] || 'A');

      if (docKind !== 'paper' && req.authUser!.schoolRole === 'VIEWER') {
        res.status(403).json({ error: 'Forbidden: Confidential answer keys and marking schemes are restricted' });
        return;
      }

      const payload = await loadExamPayload(schoolId, paperId, version, docKind !== 'paper');
      if (!payload) {
        res.status(404).json({ error: 'Examination paper not found' });
        return;
      }

      const baseFilename = `${payload.paper.className}_${payload.paper.subjectName}_${docKind}_V${version}`
        .replace(/[^a-zA-Z0-9_-]/g, '_');

      if (format === 'docx') {
        const buffer = await generateExamDocx(payload, docKind);
        res.setHeader(
          'Content-Type',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        );
        res.setHeader('Content-Disposition', `attachment; filename="${baseFilename}.docx"`);
        res.send(buffer);
      } else {
        const buffer = await generateExamPdf(payload, docKind);
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename="${baseFilename}.pdf"`);
        res.send(buffer);
      }
    } catch (error) {
      console.error('Export exam error:', error);
      res.status(500).json({ error: 'Failed to export examination document' });
    }
  });

  router.delete(
    '/exams/:id',
    requireActiveSchool,
    requireRole(['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER']),
    async (req: AuthRequest, res) => {
      try {
        const schoolId = req.authUser!.activeSchoolId!;
        const id = Number(req.params['id']);
        await db.delete(examPapers).where(and(eq(examPapers.id, id), eq(examPapers.schoolId, schoolId)));
        res.json({ deleted: true });
      } catch (error) {
        console.error('DELETE /api/exams/:id error:', error);
        res.status(500).json({ error: 'Failed to delete exam paper' });
      }
    },
  );

  // 10. Reports & Analytics + Audit Logs
  router.get('/reports/overview', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;

      const [
        docsCountRes,
        topicsByStatus,
        topicsByClass,
        questionsByStatus,
        questionsByType,
        questionsBySubject,
        examsCountRes,
        subjectsCountRes,
      ] = await Promise.all([
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(curriculumDocuments)
          .where(eq(curriculumDocuments.schoolId, schoolId)),
        db
          .select({ status: curriculumTopics.approvalStatus, count: sql<number>`count(*)::int` })
          .from(curriculumTopics)
          .where(eq(curriculumTopics.schoolId, schoolId))
          .groupBy(curriculumTopics.approvalStatus),
        db
          .select({
            className: classes.name,
            totalTopics: sql<number>`count(*)::int`,
            approvedTopics: sql<number>`sum(case when ${curriculumTopics.approvalStatus} = 'approved' then 1 else 0 end)::int`,
          })
          .from(curriculumTopics)
          .innerJoin(classes, eq(curriculumTopics.classId, classes.id))
          .where(eq(curriculumTopics.schoolId, schoolId))
          .groupBy(classes.name, classes.sortOrder)
          .orderBy(classes.sortOrder),
        db
          .select({ status: questions.approvalStatus, count: sql<number>`count(*)::int` })
          .from(questions)
          .where(eq(questions.schoolId, schoolId))
          .groupBy(questions.approvalStatus),
        db
          .select({ questionType: questions.questionType, count: sql<number>`count(*)::int` })
          .from(questions)
          .where(eq(questions.schoolId, schoolId))
          .groupBy(questions.questionType),
        db
          .select({
            subjectName: subjects.name,
            count: sql<number>`count(*)::int`,
          })
          .from(questions)
          .innerJoin(subjects, eq(questions.subjectId, subjects.id))
          .where(eq(questions.schoolId, schoolId))
          .groupBy(subjects.name)
          .orderBy(desc(sql`count(*)`))
          .limit(15),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(examPapers)
          .where(eq(examPapers.schoolId, schoolId)),
        db
          .select({ count: sql<number>`count(*)::int` })
          .from(subjects)
          .where(eq(subjects.schoolId, schoolId)),
      ]);

      res.json({
        summary: {
          documentsCount: docsCountRes[0]?.count ?? 0,
          subjectsCount: subjectsCountRes[0]?.count ?? 0,
          examsCount: examsCountRes[0]?.count ?? 0,
          topicsByStatus,
          questionsByStatus,
        },
        topicsByClass,
        questionsByType,
        questionsBySubject,
      });
    } catch (error) {
      console.error('GET /api/reports/overview error:', error);
      res.status(500).json({ error: 'Failed to load reports overview' });
    }
  });

  router.get('/audit-logs', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const logs = await db
        .select()
        .from(auditLogs)
        .where(eq(auditLogs.schoolId, schoolId))
        .orderBy(desc(auditLogs.createdAt))
        .limit(120);
      res.json({ logs });
    } catch (error) {
      console.error('GET /api/audit-logs error:', error);
      res.status(500).json({ error: 'Failed to load audit logs' });
    }
  });

  return router;
}
