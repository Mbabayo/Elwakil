import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import express, { type Router } from 'express';
import multer from 'multer';
import { and, desc, eq, ilike, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  academicSessions,
  answers,
  assessmentComponents,
  auditLogs,
  cbtExams,
  cbtResults,
  classQrCodes,
  classSubjects,
  classes,
  curriculumSubtopics,
  curriculumTopics,
  discussionPosts,
  examPapers,
  feeItems,
  gradeBands,
  jambAttempts,
  jambQuestions,
  jambTrials,
  lessonPeriods,
  lessonPlans,
  markingSchemes,
  microscopeSpecimens,
  payments,
  practicalLabLogs,
  questionOptions,
  questions,
  schemesOfWork,
  schoolMemberships,
  schoolMessages,
  schoolTerms,
  schools,
  sciencePracticals,
  smsAttachments,
  spellingAttempts,
  spellingCertificates,
  spellingClassrooms,
  spellingCompetitions,
  spellingCustomWords,
  studentAttendance,
  studentDomains,
  studentResults,
  students,
  subjects,
  teacherAttendanceScans,
  teacherSubjects,
  users,
  type AttachmentMeta,
  type ClassroomMemberMeta,
  type LessonPlanFields,
  type SchoolSmsProfile,
  type SchoolSubscriptionInfo,
} from '../db/schema.ts';
import {
  hashSecret,
  issuePortalToken,
  requireActiveSchool,
  requireSmsPermission,
  verifySecret,
  type AuthRequest,
} from '../middleware/auth.ts';
import { ensureSchoolCoreStructure } from '../services/schoolSeeder.ts';
import {
  DEFAULT_AFFECTIVE_TRAITS,
  DEFAULT_FM_BANDS,
  DEFAULT_LESSON_PERIODS,
  DEFAULT_PSYCHOMOTOR_TRAITS,
  DEFAULT_ROLES_MATRIX,
  WAEC_DEFAULT_GRADES,
  ensureSchoolSmsDefaults,
  expandClassArmOptions,
  expandClassArms,
  normalizeSchoolSubscription,
} from '../services/smsDefaults.ts';
import { JAMB_STARTER_BANK } from '../data/jambStarterBank.ts';
import { DEFAULT_SPELLING_CONFIG, SPELLING_WORD_BANK } from '../data/spellingBank.ts';
import { STARTER_SCIENCE_PRACTICALS } from '../data/sciencePracticalsBank.ts';
import { DEFAULT_GEMINI_MODEL, generateContentWithRetry, getGeminiAudioClient, getGeminiClient } from '../services/geminiClient.ts';
import { logAudit } from '../services/auditLogger.ts';

function randAlphaNum(len = 8): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const bytes = crypto.randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

function todayIso(): string {
  return new Date().toISOString().slice(0, 10);
}

function nowTimeStr(): string {
  const d = new Date();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

function normalizeHeaderKey(k: string): string {
  return String(k ?? '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function hasPerm(req: AuthRequest, perm: string): boolean {
  const u = req.authUser;
  if (!u) return false;
  if (u.schoolRole === 'SUPER_ADMIN' || u.smsRole === 'Administrator') return true;
  return u.permissions.includes(perm);
}

function resolveSafeAttachmentPath(storedPath: string): string {
  const baseDir = path.resolve(process.cwd(), 'uploads');
  const resolved = path.resolve(process.cwd(), storedPath);
  if (!resolved.startsWith(baseDir + path.sep)) {
    throw new Error('Forbidden attachment path.');
  }
  return resolved;
}

const attachmentStorage = multer.diskStorage({
  destination: async (req, _file, cb) => {
    try {
      const schoolId = (req as AuthRequest).authUser?.activeSchoolId ?? 0;
      const dir = path.resolve(process.cwd(), 'uploads', `school_${schoolId}`, 'attachments');
      await fs.mkdir(dir, { recursive: true });
      cb(null, dir);
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}_${randAlphaNum(5)}_${safeName}`);
  },
});

const attachmentUpload = multer({
  storage: attachmentStorage,
  limits: { fileSize: 10 * 1024 * 1024, files: 5 },
});

const ALLOWED_VIDEO_MIMES = new Set(['video/mp4', 'video/webm', 'video/ogg']);

const practicalVideoStorage = multer.diskStorage({
  destination: async (req, _file, cb) => {
    try {
      const schoolId = (req as AuthRequest).authUser?.activeSchoolId ?? 0;
      const dir = path.resolve(process.cwd(), 'uploads', `school_${schoolId}`, 'practicals');
      await fs.mkdir(dir, { recursive: true });
      cb(null, dir);
    } catch (err) {
      cb(err as Error, '');
    }
  },
  filename: (_req, file, cb) => {
    const safeName = file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_');
    cb(null, `${Date.now()}_${randAlphaNum(5)}_${safeName}`);
  },
});

const practicalVideoUpload = multer({
  storage: practicalVideoStorage,
  limits: { fileSize: 60 * 1024 * 1024, files: 1 },
  fileFilter: (_req, file, cb) => {
    if (ALLOWED_VIDEO_MIMES.has(file.mimetype)) {
      cb(null, true);
    } else {
      cb(new Error('Only MP4, WebM, or Ogg video files are supported.'));
    }
  },
});

function sanitizePracticalVideoUrl(rawUrl: string): { safeUrl: string; mode: 'embed' | 'direct' } {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) throw new Error('Video URL is required.');
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error('Enter a valid HTTPS video URL.');
  }
  if (parsed.protocol !== 'https:') {
    throw new Error('Video URL must use https://');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host.startsWith('10.') ||
    host.startsWith('192.168.') ||
    host.startsWith('169.254.')
  ) {
    throw new Error('Private network URLs are not permitted.');
  }
  if (host === 'youtu.be' || host.endsWith('youtube.com')) {
    let vidId = '';
    if (host === 'youtu.be') {
      vidId = parsed.pathname.replace(/^\//, '').split('/')[0] || '';
    } else if (parsed.pathname.startsWith('/embed/')) {
      vidId = parsed.pathname.split('/')[2] || '';
    } else if (parsed.pathname.startsWith('/shorts/')) {
      vidId = parsed.pathname.split('/')[2] || '';
    } else {
      vidId = parsed.searchParams.get('v') || '';
    }
    if (!/^[a-zA-Z0-9_-]{6,20}$/.test(vidId)) {
      throw new Error('Could not recognize YouTube video ID.');
    }
    return { safeUrl: `https://www.youtube-nocookie.com/embed/${vidId}`, mode: 'embed' };
  }
  if (host.endsWith('vimeo.com')) {
    const parts = parsed.pathname.split('/').filter(Boolean);
    const id = parts[parts.length - 1] || '';
    if (!/^\d{5,15}$/.test(id)) {
      throw new Error('Could not recognize Vimeo video ID.');
    }
    return { safeUrl: `https://player.vimeo.com/video/${id}`, mode: 'embed' };
  }
  return { safeUrl: parsed.toString(), mode: 'direct' };
}

const inFlightPracticalSeeds = new Map<number, Promise<void>>();

async function ensureStarterSciencePracticals(schoolId: number): Promise<void> {
  const existingPromise = inFlightPracticalSeeds.get(schoolId);
  if (existingPromise) {
    await existingPromise;
    return;
  }
  const run = (async () => {
    const existing = await db
      .select({ id: sciencePracticals.id })
      .from(sciencePracticals)
      .where(eq(sciencePracticals.schoolId, schoolId))
      .limit(1);
    if (existing.length > 0) return;

    await db.insert(sciencePracticals).values(
      STARTER_SCIENCE_PRACTICALS.map((sp) => ({
        schoolId,
        subjectName: sp.subjectName,
        classLevel: sp.classLevel,
        title: sp.title,
        summary: sp.summary,
        durationMinutes: sp.durationMinutes,
        videoType: 'interactive',
        videoUrl: '',
        simulationKey: sp.simulationKey,
        apparatus: sp.apparatus,
        steps: sp.steps,
        expectedObservation: sp.expectedObservation,
        safetyNotes: sp.safetyNotes,
        createdByName: 'WAEC / NECO Lab Library',
      })),
    );
  })().finally(() => {
    inFlightPracticalSeeds.delete(schoolId);
  });
  inFlightPracticalSeeds.set(schoolId, run);
  await run;
}

// =====================================================================
// 1. PUBLIC SMS ROUTER (Before requireAuth)
// =====================================================================
export function createPublicSmsRouter(): Router {
  const router = express.Router();

  // List approved schools for student/staff portal login dropdown (minimal non-sensitive fields)
  router.get('/public/schools', async (_req, res) => {
    try {
      const rows = await db
        .select({
          id: schools.id,
          name: schools.name,
          registrationCode: schools.registrationCode,
          logoUrl: schools.logoUrl,
          smsProfile: schools.smsProfile,
        })
        .from(schools)
        .where(eq(schools.approvalStatus, 'approved'))
        .orderBy(desc(schools.createdAt));

      res.json({
        schools: rows.map((s) => ({
          id: s.id,
          name: s.name,
          registrationCode: s.registrationCode,
          logoUrl: s.logoUrl,
          color: s.smsProfile?.color || '#1b6b44',
        })),
      });
    } catch (error) {
      console.error('GET /api/public/schools error:', error);
      res.status(500).json({ error: 'Failed to load school directory' });
    }
  });

  // Portal login for Staff (username/email + password) and Students (admissionNo + PIN)
  router.post('/portal-auth/login', async (req, res) => {
    try {
      const { schoolId, identifier, secret } = req.body ?? {};
      const parsedSchoolId = Number(schoolId);
      const idStr = typeof identifier === 'string' ? identifier.trim() : '';
      const secStr = typeof secret === 'string' ? secret : '';

      if (!Number.isInteger(parsedSchoolId) || parsedSchoolId <= 0 || !idStr || !secStr) {
        res.status(400).json({ error: 'School, username/admission number, and password/PIN are required.' });
        return;
      }

      const [school] = await db.select().from(schools).where(eq(schools.id, parsedSchoolId)).limit(1);
      if (!school) {
        res.status(404).json({ error: 'Selected school was not found.' });
        return;
      }

      const lowerId = idStr.toLowerCase();

      // 1) Try Staff User by email or username
      const staffCandidates = await db
        .select()
        .from(users)
        .where(and(eq(users.isActive, true)))
        .limit(500);

      const matchedStaff = staffCandidates.find(
        (u) => u.email.toLowerCase() === lowerId || (u.username && u.username.toLowerCase() === lowerId),
      );

      if (matchedStaff && matchedStaff.passwordHash && verifySecret(secStr, matchedStaff.passwordHash)) {
        if (matchedStaff.globalRole !== 'SUPER_ADMIN') {
          if (school.approvalStatus !== 'approved') {
            res.status(403).json({ error: 'School is pending approval.' });
            return;
          }
          const [mem] = await db
            .select()
            .from(schoolMemberships)
            .where(
              and(
                eq(schoolMemberships.userId, matchedStaff.id),
                eq(schoolMemberships.schoolId, parsedSchoolId),
                eq(schoolMemberships.status, 'active'),
              ),
            )
            .limit(1);
          if (!mem) {
            res.status(401).json({ error: 'Invalid credentials for this school.' });
            return;
          }
        }

        const token = issuePortalToken({ kind: 'staff', subId: matchedStaff.id, schoolId: parsedSchoolId });
        res.json({ token, kind: 'staff', schoolId: parsedSchoolId });
        return;
      }

      // 2) Try Student by Admission No
      if (school.approvalStatus !== 'approved') {
        res.status(403).json({ error: 'School is pending approval.' });
        return;
      }

      const studentRows = await db
        .select()
        .from(students)
        .where(eq(students.schoolId, parsedSchoolId));

      const matchedStudent = studentRows.find((s) => s.admissionNo.trim().toLowerCase() === lowerId);
      if (matchedStudent) {
        const pinValid = matchedStudent.pinHash
          ? verifySecret(secStr, matchedStudent.pinHash)
          : secStr === matchedStudent.admissionNo;

        if (pinValid) {
          const token = issuePortalToken({ kind: 'student', subId: matchedStudent.id, schoolId: parsedSchoolId });
          res.json({ token, kind: 'student', schoolId: parsedSchoolId });
          return;
        }
      }

      res.status(401).json({ error: 'Invalid username/admission number or password/PIN.' });
    } catch (error) {
      console.error('POST /api/portal-auth/login error:', error);
      res.status(500).json({ error: 'Portal login failed' });
    }
  });

  // Public Certificate Verification
  router.get('/public/verify-certificate/:certNo', async (req, res) => {
    try {
      const certNo = decodeURIComponent(String(req.params['certNo'] ?? '')).trim().toUpperCase();
      if (!certNo) {
        res.status(400).json({ error: 'Certificate number is required' });
        return;
      }
      const [cert] = await db
        .select()
        .from(spellingCertificates)
        .where(ilike(spellingCertificates.certNo, certNo))
        .limit(1);

      if (!cert) {
        res.json({ found: false });
        return;
      }

      res.json({
        found: true,
        certNo: cert.certNo,
        recipientName: cert.recipientName,
        schoolName: cert.schoolName,
        title: cert.title,
        level: cert.level,
        pct: cert.pct,
        issuedDate: cert.issuedDate,
        status: cert.status,
      });
    } catch (error) {
      console.error('GET /api/public/verify-certificate error:', error);
      res.status(500).json({ error: 'Verification lookup failed' });
    }
  });

  // Public Transcript Lookup via QR Token
  router.get('/public/transcript/:token', async (req, res) => {
    try {
      const token = String(req.params['token'] ?? '').trim();
      if (!token) {
        res.status(400).json({ error: 'Transcript token is required' });
        return;
      }

      const [st] = await db
        .select()
        .from(students)
        .where(eq(students.transcriptToken, token))
        .limit(1);

      if (!st) {
        res.status(404).json({ error: 'Transcript not found or barcode has been replaced.' });
        return;
      }

      const [school] = await db.select().from(schools).where(eq(schools.id, st.schoolId)).limit(1);
      const [grades, results, clsRows, clsSubRows] = await Promise.all([
        db.select().from(gradeBands).where(eq(gradeBands.schoolId, st.schoolId)),
        db.select().from(studentResults).where(and(eq(studentResults.schoolId, st.schoolId), eq(studentResults.studentId, st.id))),
        db.select().from(classes).where(eq(classes.schoolId, st.schoolId)),
        db.select().from(classSubjects).where(eq(classSubjects.schoolId, st.schoolId)),
      ]);

      const stClsNorm = st.className.trim().toLowerCase();
      const matchedCls =
        clsRows.find((c) => c.name.trim().toLowerCase() === stClsNorm) ||
        [...clsRows]
          .sort((a, b) => b.name.length - a.name.length)
          .find((c) => stClsNorm.startsWith(c.name.trim().toLowerCase() + ' '));
      const offeredSet = matchedCls
        ? Array.from(new Set(clsSubRows.filter((m) => m.classId === matchedCls.id).map((m) => m.subjectName)))
        : [];

      const activeBands = grades.length ? grades : WAEC_DEFAULT_GRADES;
      const gradeFor = (score: number | null) => {
        if (score === null || Number.isNaN(score)) return { grade: '', remark: '' };
        const rounded = Math.round(score);
        const found = activeBands.find((g) => rounded >= g.minScore && rounded <= g.maxScore);
        return found ? { grade: found.grade, remark: found.remark } : { grade: '-', remark: '' };
      };

      const termMap = new Map<string, { sessionName: string; termName: string; rows: Array<{ subject: string; ca: number | null; exam: number | null; total: number; grade: string; remark: string }> }>();
      for (const r of results) {
        const key = `${r.sessionName}|${r.termName}`;
        if (!termMap.has(key)) {
          termMap.set(key, { sessionName: r.sessionName, termName: r.termName, rows: [] });
        }
        const total = (r.caScore ?? 0) + (r.examScore ?? 0);
        const g = gradeFor(total);
        termMap.get(key)!.rows.push({
          subject: r.subjectName,
          ca: r.caScore,
          exam: r.examScore,
          total,
          grade: g.grade,
          remark: g.remark,
        });
      }

      const terms = Array.from(termMap.values()).map((t) => {
        const offeredRows = offeredSet.length > 0 ? t.rows.filter((x) => offeredSet.includes(x.subject)) : t.rows;
        const tot = offeredRows.reduce((acc, x) => acc + x.total, 0);
        const divisor = offeredSet.length > 0 ? offeredSet.length : offeredRows.length;
        const avg = divisor > 0 && offeredRows.length > 0 ? tot / divisor : 0;
        const ag = gradeFor(offeredRows.length > 0 ? avg : null);
        return {
          sessionName: t.sessionName,
          termName: t.termName,
          rows: t.rows,
          totalScore: tot,
          average: Number(avg.toFixed(1)),
          grade: ag.grade,
          remark: ag.remark,
        };
      });

      res.json({
        student: {
          fullName: st.fullName,
          admissionNo: st.admissionNo,
          className: st.className,
          stream: st.stream || '',
        },
        school: {
          name: school?.name || 'School',
          address: [school?.address, school?.smsProfile?.state].filter(Boolean).join(', '),
          logoUrl: school?.logoUrl || null,
          color: school?.smsProfile?.color || '#1b6b44',
        },
        updatedAt: st.updatedAt,
        terms,
      });
    } catch (error) {
      console.error('GET /api/public/transcript error:', error);
      res.status(500).json({ error: 'Failed to load transcript' });
    }
  });

  return router;
}

// =====================================================================
// 2. PROTECTED SMS ROUTER (Mounted AFTER requireAuth)
// =====================================================================
export function createProtectedSmsRouter(): Router {
  const router = express.Router();

  // School Setup Wizard (create or configure active school)
  router.post('/sms/wizard', async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (authUser.globalRole === 'STUDENT') {
        res.status(403).json({ error: 'Students cannot run school setup.' });
        return;
      }

      const body = req.body ?? {};
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (name.length < 3) {
        res.status(400).json({ error: 'School name must be at least 3 characters.' });
        return;
      }

      const smsProfile: SchoolSmsProfile = {
        motto: typeof body.motto === 'string' ? body.motto.trim() : '',
        state: typeof body.state === 'string' ? body.state.trim() : '',
        lga: typeof body.lga === 'string' ? body.lga.trim() : '',
        country: typeof body.country === 'string' ? body.country.trim() : 'Nigeria',
        phone2: typeof body.phone2 === 'string' ? body.phone2.trim() : '',
        website: typeof body.website === 'string' ? body.website.trim() : '',
        regno: typeof body.regno === 'string' ? body.regno.trim() : '',
        schoolType: typeof body.schoolType === 'string' ? body.schoolType.trim() : 'Secondary',
        ownership: typeof body.ownership === 'string' ? body.ownership.trim() : 'Private',
        color: typeof body.color === 'string' ? body.color : '#1b6b44',
        signDataUrl: typeof body.signDataUrl === 'string' && body.signDataUrl.startsWith('data:image/') ? body.signDataUrl : '',
        stampDataUrl: typeof body.stampDataUrl === 'string' && body.stampDataUrl.startsWith('data:image/') ? body.stampDataUrl : '',
        currencySymbol: typeof body.currencySymbol === 'string' ? body.currencySymbol.trim() : '₦',
        caMax: Number(body.caMax) || 40,
        exMax: Number(body.exMax) || 60,
        reportLayout: 'classic',
        showAtt: 'yes',
        showPos: 'yes',
        rolesMatrix: DEFAULT_ROLES_MATRIX,
      };

      const sessionName = (typeof body.currentSession === 'string' && body.currentSession.trim()) || '2025/2026';
      const registrationCode = `SCH-NG-${new Date().getFullYear()}-${randAlphaNum(4)}`;
      const isSuperAdmin = authUser.globalRole === 'SUPER_ADMIN';

      const [created] = await db
        .insert(schools)
        .values({
          registrationCode,
          name,
          logoUrl: typeof body.logoUrl === 'string' && body.logoUrl.startsWith('data:image/') ? body.logoUrl : null,
          address: typeof body.address === 'string' ? body.address.trim() : null,
          phone: typeof body.phone === 'string' ? body.phone.trim() : null,
          email: typeof body.email === 'string' ? body.email.trim() : authUser.email,
          principalName: typeof body.principalName === 'string' ? body.principalName.trim() : null,
          adminName: authUser.displayName || authUser.email,
          adminEmail: authUser.email,
          currentSession: sessionName,
          approvalStatus: isSuperAdmin ? 'approved' : 'pending',
          smsProfile,
          createdByUid: authUser.uid,
        })
        .returning();

      await ensureSchoolCoreStructure(created.id, sessionName);
      await ensureSchoolSmsDefaults(created.id);

      // Parse custom classes if provided (e.g. "JSS 1: A,B\nSS 2 [Science]: A")
      if (typeof body.classesText === 'string' && body.classesText.trim()) {
        const lines = body.classesText.split('\n').map((l: string) => l.trim()).filter(Boolean);
        let order = 10;
        for (const line of lines) {
          const [left, right] = line.split(':');
          const m = (left || '').match(/\[(.*?)\]/);
          const stream = m ? m[1].trim() : '';
          const clsName = (left || '').replace(/\[(.*?)\]/, '$1').trim();
          const arms = (right || 'A').trim();
          if (!clsName) continue;
          const existing = await db
            .select()
            .from(classes)
            .where(and(eq(classes.schoolId, created.id), eq(classes.name, clsName)))
            .limit(1);
          if (existing.length > 0) {
            await db.update(classes).set({ arms, stream }).where(eq(classes.id, existing[0].id));
          } else {
            await db.insert(classes).values({
              schoolId: created.id,
              name: clsName,
              levelGroup: /^J/i.test(clsName) ? 'JSS' : 'SSS',
              sortOrder: order++,
              armCount: arms.split(',').filter(Boolean).length || 1,
              arms,
              stream,
            });
          }
        }
      }

      // Parse custom subjects if provided (e.g. "English, Mathematics, Physics:Science")
      if (typeof body.subjectsText === 'string' && body.subjectsText.trim()) {
        const items = body.subjectsText.split(',').map((s: string) => s.trim()).filter(Boolean);
        for (const item of items) {
          const [subName, streamList] = item.split(':');
          if (!subName?.trim()) continue;
          await db.insert(subjects).values({
            schoolId: created.id,
            name: subName.trim(),
            streams: streamList ? streamList.split('/').map((x: string) => x.trim()).join(',') : 'All',
            category: 'General Academic',
          });
        }
      }

      // Parse custom terms
      if (typeof body.termsText === 'string' && body.termsText.trim()) {
        await db.delete(schoolTerms).where(eq(schoolTerms.schoolId, created.id));
        const termNames = body.termsText.split(',').map((t: string) => t.trim()).filter(Boolean);
        if (termNames.length > 0) {
          await db.insert(schoolTerms).values(
            termNames.map((t: string, idx: number) => ({ schoolId: created.id, name: t, sortOrder: idx + 1 })),
          );
        }
      }

      // Parse grading bands
      if (typeof body.gradesText === 'string' && body.gradesText.trim()) {
        const rows = body.gradesText
          .split('\n')
          .map((l: string) => l.split(',').map((x: string) => x.trim()))
          .filter((p: string[]) => p[0] && !Number.isNaN(Number(p[1])) && !Number.isNaN(Number(p[2])));
        if (rows.length > 0) {
          await db.delete(gradeBands).where(eq(gradeBands.schoolId, created.id));
          await db.insert(gradeBands).values(
            rows.map((p: string[]) => ({
              schoolId: created.id,
              grade: p[0],
              minScore: Number(p[1]),
              maxScore: Number(p[2]),
              remark: p[3] || '',
            })),
          );
        }
      }

      // Parse assessment components
      if (typeof body.assessText === 'string' && body.assessText.trim()) {
        const rows = body.assessText
          .split('\n')
          .map((l: string) => l.split(',').map((x: string) => x.trim()))
          .filter((p: string[]) => p[0] && !Number.isNaN(Number(p[1])));
        if (rows.length > 0) {
          await db.delete(assessmentComponents).where(eq(assessmentComponents.schoolId, created.id));
          await db.insert(assessmentComponents).values(
            rows.map((p: string[], i: number) => ({
              schoolId: created.id,
              name: p[0],
              maxScore: Number(p[1]),
              sortOrder: i + 1,
            })),
          );
        }
      }

      // Parse fee items
      if (typeof body.feesText === 'string' && body.feesText.trim()) {
        const rows = body.feesText
          .split('\n')
          .map((l: string) => l.split(',').map((x: string) => x.trim()))
          .filter((p: string[]) => p[0]);
        if (rows.length > 0) {
          await db.delete(feeItems).where(eq(feeItems.schoolId, created.id));
          await db.insert(feeItems).values(
            rows.map((p: string[]) => ({
              schoolId: created.id,
              name: p[0],
              amount: Number(p[1]) || 0,
            })),
          );
        }
      }

      await ensureSchoolSmsDefaults(created.id);

      if (!isSuperAdmin) {
        await db.insert(schoolMemberships).values({
          schoolId: created.id,
          userId: authUser.id,
          role: 'SCHOOL_ADMIN',
          smsRole: 'Administrator',
          status: 'active',
        });
      }

      await db.update(users).set({ activeSchoolId: created.id, updatedAt: new Date() }).where(eq(users.id, authUser.id));

      res.status(201).json({ school: created });
    } catch (error) {
      console.error('POST /api/sms/wizard error:', error);
      res.status(500).json({ error: 'Failed to create school' });
    }
  });

  // Bootstrap all core SMS configuration & tables for active school
  router.get('/sms/bootstrap', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await ensureSchoolCoreStructure(schoolId);
      await ensureSchoolSmsDefaults(schoolId);

      const [
        [school],
        terms,
        grades,
        assessments,
        fees,
        clsRows,
        subRows,
        classSubRows,
        periods,
        qrCodes,
        sessionRows,
      ] = await Promise.all([
        db.select().from(schools).where(eq(schools.id, schoolId)).limit(1),
        db.select().from(schoolTerms).where(eq(schoolTerms.schoolId, schoolId)).orderBy(schoolTerms.sortOrder, schoolTerms.id),
        db.select().from(gradeBands).where(eq(gradeBands.schoolId, schoolId)).orderBy(desc(gradeBands.minScore)),
        db.select().from(assessmentComponents).where(eq(assessmentComponents.schoolId, schoolId)).orderBy(assessmentComponents.sortOrder, assessmentComponents.id),
        db.select().from(feeItems).where(eq(feeItems.schoolId, schoolId)).orderBy(feeItems.id),
        db.select().from(classes).where(eq(classes.schoolId, schoolId)).orderBy(classes.sortOrder, classes.id),
        db.select().from(subjects).where(eq(subjects.schoolId, schoolId)).orderBy(subjects.name),
        db.select().from(classSubjects).where(eq(classSubjects.schoolId, schoolId)),
        db.select().from(lessonPeriods).where(eq(lessonPeriods.schoolId, schoolId)).orderBy(lessonPeriods.startTime),
        db.select().from(classQrCodes).where(eq(classQrCodes.schoolId, schoolId)).orderBy(classQrCodes.className),
        db.select().from(academicSessions).where(eq(academicSessions.schoolId, schoolId)).orderBy(desc(academicSessions.isCurrent), academicSessions.id),
      ]);

      const normalizedSub = normalizeSchoolSubscription(school?.smsProfile?.subscription, school?.registrationCode);
      const authUser = req.authUser!;
      const myVoiceClone =
        authUser.id && !authUser.studentId ? (school?.smsProfile?.voiceClones?.[String(authUser.id)] ?? null) : null;
      const safeSchool =
        school && school.smsProfile
          ? {
              ...school,
              smsProfile: {
                ...school.smsProfile,
                voiceClones: undefined,
              },
            }
          : school;

      res.json({
        school: safeSchool,
        terms,
        grades,
        assessments,
        fees,
        classes: clsRows,
        classArms: expandClassArmOptions(clsRows),
        subjects: subRows,
        classSubjects: classSubRows,
        periods,
        qrCodes,
        sessions: sessionRows,
        rolesMatrix: school?.smsProfile?.rolesMatrix || DEFAULT_ROLES_MATRIX,
        subscription: normalizedSub,
        myVoiceClone,
      });
    } catch (error) {
      console.error('GET /api/sms/bootstrap error:', error);
      res.status(500).json({ error: 'Failed to load school management configuration' });
    }
  });

  // Unified School Management + Question Bank Executive Dashboard Summary
  router.get('/sms/dashboard-summary', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const today = todayIso();

      const [
        [school],
        clsRows,
        subRows,
        stuRows,
        staffRows,
        attToday,
        payRows,
        topicRows,
        qRows,
        examRows,
        lpRows,
        pracRows,
        specRows,
        allSchoolsCountRows,
        resultRows,
        recentAuditRows,
        recentStudentRows,
        recentStaffRows,
        recentExamRows,
      ] = await Promise.all([
        db.select().from(schools).where(eq(schools.id, schoolId)).limit(1),
        db.select().from(classes).where(eq(classes.schoolId, schoolId)).orderBy(classes.sortOrder, classes.id),
        db.select({ id: subjects.id }).from(subjects).where(eq(subjects.schoolId, schoolId)),
        db.select({ id: students.id, className: students.className }).from(students).where(eq(students.schoolId, schoolId)),
        db.select({ id: schoolMemberships.id }).from(schoolMemberships).where(and(eq(schoolMemberships.schoolId, schoolId), eq(schoolMemberships.status, 'active'))),
        db.select({ status: studentAttendance.status }).from(studentAttendance).where(and(eq(studentAttendance.schoolId, schoolId), eq(studentAttendance.dateStr, today))),
        db.select({ amount: payments.amount }).from(payments).where(eq(payments.schoolId, schoolId)),
        db.select({ classId: curriculumTopics.classId, approvalStatus: curriculumTopics.approvalStatus }).from(curriculumTopics).where(eq(curriculumTopics.schoolId, schoolId)),
        db.select({ classId: questions.classId, approvalStatus: questions.approvalStatus }).from(questions).where(eq(questions.schoolId, schoolId)),
        db.select({ id: examPapers.id }).from(examPapers).where(eq(examPapers.schoolId, schoolId)),
        db.select({ id: lessonPlans.id }).from(lessonPlans).where(eq(lessonPlans.schoolId, schoolId)),
        db.select({ id: sciencePracticals.id }).from(sciencePracticals).where(eq(sciencePracticals.schoolId, schoolId)),
        db.select({ id: microscopeSpecimens.id }).from(microscopeSpecimens).where(eq(microscopeSpecimens.schoolId, schoolId)),
        db.select({ id: schools.id }).from(schools),
        db
          .select({
            studentId: studentResults.studentId,
            caScore: studentResults.caScore,
            examScore: studentResults.examScore,
            sessionName: studentResults.sessionName,
            termName: studentResults.termName,
            updatedAt: studentResults.updatedAt,
          })
          .from(studentResults)
          .where(eq(studentResults.schoolId, schoolId))
          .orderBy(desc(studentResults.updatedAt)),
        db
          .select({
            id: auditLogs.id,
            action: auditLogs.action,
            entityType: auditLogs.entityType,
            details: auditLogs.details,
            userEmail: auditLogs.userEmail,
            createdAt: auditLogs.createdAt,
          })
          .from(auditLogs)
          .where(eq(auditLogs.schoolId, schoolId))
          .orderBy(desc(auditLogs.createdAt))
          .limit(10),
        db
          .select({
            id: students.id,
            fullName: students.fullName,
            className: students.className,
            createdAt: students.createdAt,
          })
          .from(students)
          .where(eq(students.schoolId, schoolId))
          .orderBy(desc(students.createdAt))
          .limit(4),
        db
          .select({
            id: schoolMemberships.id,
            smsRole: schoolMemberships.smsRole,
            displayName: users.displayName,
            createdAt: schoolMemberships.createdAt,
          })
          .from(schoolMemberships)
          .leftJoin(users, eq(schoolMemberships.userId, users.id))
          .where(eq(schoolMemberships.schoolId, schoolId))
          .orderBy(desc(schoolMemberships.createdAt))
          .limit(3),
        db
          .select({
            id: examPapers.id,
            title: examPapers.title,
            createdAt: examPapers.createdAt,
          })
          .from(examPapers)
          .where(eq(examPapers.schoolId, schoolId))
          .orderBy(desc(examPapers.createdAt))
          .limit(3),
      ]);

      const feesCollected = payRows.reduce((acc, p) => acc + (Number(p.amount) || 0), 0);
      const todayPresent = attToday.filter((a) => a.status === 'P' || a.status === 'L').length;
      const todayAbsent = attToday.filter((a) => a.status === 'A').length;
      const curriculumTopicsApproved = topicRows.filter((t) => t.approvalStatus === 'approved').length;
      const curriculumTopicsPending = topicRows.filter((t) => t.approvalStatus === 'pending').length;
      const questionBankApproved = qRows.filter((q) => q.approvalStatus === 'approved').length;
      const questionBankPending = qRows.filter((q) => q.approvalStatus === 'pending').length;

      // Compute pending results dynamically: incomplete score entries (missing CA or Exam) plus students with no scores in current session
      const currentSess = school?.currentSession || '';
      const activeSessResults = currentSess ? resultRows.filter((r) => r.sessionName === currentSess) : resultRows;
      const studentsWithAnyResult = new Set(activeSessResults.map((r) => r.studentId));
      const incompleteResultEntries = activeSessResults.filter((r) => r.caScore === null || r.examScore === null).length;
      const ungradedStudents = stuRows.filter((st) => !studentsWithAnyResult.has(st.id)).length;
      const pendingResults = incompleteResultEntries + ungradedStudents;

      const classBreakdown = clsRows.map((c) => {
        const baseUpper = c.name.toUpperCase().replace(/\s+/g, '');
        const studentCount = stuRows.filter((st) => {
          const stNorm = st.className.toUpperCase().replace(/\s+/g, '');
          return stNorm === baseUpper || stNorm.startsWith(baseUpper);
        }).length;
        const approvedTopics = topicRows.filter((t) => t.classId === c.id && t.approvalStatus === 'approved').length;
        const questionCount = qRows.filter((q) => q.classId === c.id).length;
        return {
          classId: c.id,
          className: c.name,
          arms: c.arms || 'A',
          studentCount,
          approvedTopics,
          questionCount,
        };
      });

      const recentActivities: Array<{
        id: string;
        category: 'student' | 'teacher' | 'result' | 'attendance' | 'broadsheet' | 'exam' | 'admin';
        title: string;
        detail?: string;
        timestamp: string;
        menu: string;
      }> = [];

      for (const st of recentStudentRows) {
        recentActivities.push({
          id: `stu-${st.id}`,
          category: 'student',
          title: `Student enrolled: ${st.fullName}`,
          detail: st.className,
          timestamp: st.createdAt.toISOString(),
          menu: 'students',
        });
      }
      for (const sf of recentStaffRows) {
        recentActivities.push({
          id: `staff-${sf.id}`,
          category: 'teacher',
          title: `Staff registered: ${sf.displayName || 'Staff Member'}`,
          detail: sf.smsRole,
          timestamp: sf.createdAt.toISOString(),
          menu: 'teachers',
        });
      }
      if (resultRows.length > 0) {
        const latestRes = resultRows[0];
        recentActivities.push({
          id: `res-${latestRes.studentId}-${latestRes.termName}`,
          category: 'result',
          title: `Results updated (${latestRes.termName})`,
          detail: latestRes.sessionName,
          timestamp: latestRes.updatedAt.toISOString(),
          menu: 'scores',
        });
      }
      for (const ex of recentExamRows) {
        recentActivities.push({
          id: `exam-${ex.id}`,
          category: 'exam',
          title: `Exam created: ${ex.title}`,
          timestamp: ex.createdAt.toISOString(),
          menu: 'exam_generator',
        });
      }
      for (const log of recentAuditRows) {
        const act = log.action.toLowerCase();
        const ent = log.entityType.toLowerCase();
        const category =
          ent.includes('student')
            ? 'student'
            : ent.includes('attend')
              ? 'attendance'
              : ent.includes('result') || ent.includes('score')
                ? 'result'
                : ent.includes('broadsheet') || act.includes('print')
                  ? 'broadsheet'
                  : ent.includes('exam') || ent.includes('question')
                    ? 'exam'
                    : ent.includes('staff') || ent.includes('user')
                      ? 'teacher'
                      : 'admin';
        const menu =
          category === 'student'
            ? 'students'
            : category === 'attendance'
              ? 'attendance'
              : category === 'result'
                ? 'scores'
                : category === 'broadsheet'
                  ? 'documents_center'
                  : category === 'exam'
                    ? 'exam_generator'
                    : category === 'teacher'
                      ? 'teachers'
                      : 'audit_logs';
        recentActivities.push({
          id: `audit-${log.id}`,
          category,
          title: log.action.replace(/_/g, ' '),
          detail: log.userEmail || log.entityType,
          timestamp: log.createdAt.toISOString(),
          menu,
        });
      }

      recentActivities.sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp));

      res.json({
        studentsCount: stuRows.length,
        staffCount: staffRows.length,
        classesCount: clsRows.length,
        subjectsCount: subRows.length,
        registeredSchoolsCount: allSchoolsCountRows.length,
        todayPresent,
        todayAbsent,
        todayMarked: attToday.length,
        pendingResults,
        feesCollected,
        curriculumTopicsApproved,
        curriculumTopicsPending,
        questionBankApproved,
        questionBankPending,
        examPapersCount: examRows.length,
        lessonPlansCount: lpRows.length,
        practicalsCount: pracRows.length,
        specimensCount: specRows.length,
        subscription: normalizeSchoolSubscription(school?.smsProfile?.subscription, school?.registrationCode),
        recentActivities: recentActivities.slice(0, 8),
        classBreakdown,
      });
    } catch (error) {
      console.error('GET /api/sms/dashboard-summary error:', error);
      res.status(500).json({ error: 'Failed to load dashboard summary' });
    }
  });

  // School Subscription & Licensing Management
  router.post('/sms/subscription', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const [existing] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'School not found' });
        return;
      }

      const b = req.body ?? {};
      const allowedPlans = new Set(['trial', 'starter', 'professional', 'enterprise']);
      const allowedStatuses = new Set(['active', 'grace', 'expired']);
      const allowedCycles = new Set(['termly', 'annual']);

      const currentSub = normalizeSchoolSubscription(existing.smsProfile?.subscription, existing.registrationCode);
      const nextPlan = allowedPlans.has(String(b.plan)) ? (String(b.plan) as SchoolSubscriptionInfo['plan']) : currentSub.plan;
      const nextCycle = allowedCycles.has(String(b.billingCycle)) ? (String(b.billingCycle) as SchoolSubscriptionInfo['billingCycle']) : currentSub.billingCycle;
      const nextStatus = allowedStatuses.has(String(b.status)) ? (String(b.status) as SchoolSubscriptionInfo['status']) : currentSub.status;

      const planDefaults: Record<SchoolSubscriptionInfo['plan'], { maxStudents: number; termly: number; annual: number }> = {
        trial: { maxStudents: 120, termly: 0, annual: 0 },
        starter: { maxStudents: 250, termly: 35000, annual: 95000 },
        professional: { maxStudents: 650, termly: 75000, annual: 210000 },
        enterprise: { maxStudents: 3000, termly: 180000, annual: 480000 },
      };

      const defaults = planDefaults[nextPlan];
      const renewDays = Number(b.extendDays) > 0 ? Number(b.extendDays) : nextCycle === 'annual' ? 365 : 90;
      const computedExpiry =
        typeof b.expiresAt === 'string' && b.expiresAt.trim()
          ? b.expiresAt.trim()
          : new Date(Date.now() + renewDays * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);

      const nextSub: SchoolSubscriptionInfo = {
        plan: nextPlan,
        status: nextStatus,
        billingCycle: nextCycle,
        maxStudents: Number(b.maxStudents) > 0 ? Number(b.maxStudents) : defaults.maxStudents,
        expiresAt: computedExpiry,
        licenseKey:
          typeof b.licenseKey === 'string' && b.licenseKey.trim()
            ? b.licenseKey.trim().toUpperCase()
            : `SCHQ-${existing.registrationCode.replace(/[^A-Z0-9]/gi, '').slice(0, 6)}-${randAlphaNum(4)}`,
        amountNaira: nextCycle === 'annual' ? defaults.annual : defaults.termly,
        updatedAt: todayIso(),
      };

      const nextProfile: SchoolSmsProfile = {
        ...(existing.smsProfile || {}),
        subscription: nextSub,
      };

      const [updated] = await db
        .update(schools)
        .set({ smsProfile: nextProfile, updatedAt: new Date() })
        .where(eq(schools.id, schoolId))
        .returning();

      await logAudit({
        schoolId,
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'SUBSCRIPTION_UPDATED',
        entityType: 'school',
        entityId: schoolId,
        details: { plan: nextSub.plan, billingCycle: nextSub.billingCycle, status: nextSub.status, expiresAt: nextSub.expiresAt },
      });

      res.json({ school: updated, subscription: nextSub });
    } catch (error) {
      console.error('POST /api/sms/subscription error:', error);
      res.status(500).json({ error: 'Failed to update subscription' });
    }
  });

  // Update School Profile & SMS Settings
  router.patch('/sms/profile', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const [existing] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'School not found' });
        return;
      }

      const b = req.body ?? {};
      const incomingSms = (b.smsProfile && typeof b.smsProfile === 'object' ? b.smsProfile : {}) as Record<string, unknown>;
      const sanitizedSms: Record<string, unknown> = { ...incomingSms };
      delete sanitizedSms['voiceClones'];

      for (const imgKey of ['signDataUrl', 'stampDataUrl', 'campusImageUrl'] as const) {
        if (imgKey in incomingSms) {
          const val = incomingSms[imgKey];
          if (typeof val === 'string' && (val === '' || val.startsWith('data:image/'))) {
            sanitizedSms[imgKey] = val;
          } else {
            delete sanitizedSms[imgKey];
          }
        }
      }
      if ('caMax' in incomingSms) sanitizedSms['caMax'] = Number(incomingSms['caMax']) || 40;
      if ('exMax' in incomingSms) sanitizedSms['exMax'] = Number(incomingSms['exMax']) || 60;
      if ('promotionCfg' in incomingSms && incomingSms['promotionCfg'] && typeof incomingSms['promotionCfg'] === 'object') {
        const rawPromo = incomingSms['promotionCfg'] as Record<string, unknown>;
        const rawPromoteMin = Number(rawPromo['promoteMinAvg']);
        const rawPassMin = Number(rawPromo['passMinAvg']);
        const promoteMinAvg = Number.isFinite(rawPromoteMin) ? Math.max(0, Math.min(100, rawPromoteMin)) : 50;
        const passMinAvg = Number.isFinite(rawPassMin)
          ? Math.max(0, Math.min(promoteMinAvg, rawPassMin))
          : Math.min(promoteMinAvg, 40);
        const rawWeights =
          rawPromo['termWeights'] && typeof rawPromo['termWeights'] === 'object'
            ? (rawPromo['termWeights'] as Record<string, unknown>)
            : {};
        const clampW = (v: unknown, def: number) => {
          const n = Number(v);
          return Number.isFinite(n) ? Math.max(0, Math.min(100, n)) : def;
        };
        sanitizedSms['promotionCfg'] = {
          enableCumulativeDefault: Boolean(rawPromo['enableCumulativeDefault']),
          promoteMinAvg,
          passMinAvg,
          weightingMode: rawPromo['weightingMode'] === 'weighted_terms' ? 'weighted_terms' : 'average_of_terms',
          termWeights: {
            first: clampW(rawWeights['first'], 30),
            second: clampW(rawWeights['second'], 30),
            third: clampW(rawWeights['third'], 40),
          },
          promoteLabel: String(rawPromo['promoteLabel'] ?? 'PROMOTED').trim().slice(0, 40) || 'PROMOTED',
          passLabel: String(rawPromo['passLabel'] ?? 'PASS').trim().slice(0, 40) || 'PASS',
          repeatLabel: String(rawPromo['repeatLabel'] ?? 'REPEAT').trim().slice(0, 40) || 'REPEAT',
        };
      }

      const nextSmsProfile: SchoolSmsProfile = {
        ...(existing.smsProfile || {}),
        ...(sanitizedSms as Partial<SchoolSmsProfile>),
      };

      const updates: Record<string, unknown> = {
        smsProfile: nextSmsProfile,
        updatedAt: new Date(),
      };
      if (typeof b.name === 'string' && b.name.trim()) updates['name'] = b.name.trim();
      if (typeof b.address === 'string') updates['address'] = b.address.trim();
      if (typeof b.phone === 'string') updates['phone'] = b.phone.trim();
      if (typeof b.email === 'string') updates['email'] = b.email.trim();
      if (typeof b.principalName === 'string') updates['principalName'] = b.principalName.trim();
      if (typeof b.currentSession === 'string' && b.currentSession.trim()) updates['currentSession'] = b.currentSession.trim();
      if (typeof b.logoUrl === 'string' && (b.logoUrl === '' || b.logoUrl.startsWith('data:image/'))) {
        updates['logoUrl'] = b.logoUrl || null;
      }

      const [updated] = await db.update(schools).set(updates).where(eq(schools.id, schoolId)).returning();
      await logAudit({
        schoolId,
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'SCHOOL_SETTINGS_UPDATED',
        entityType: 'school',
        entityId: schoolId,
      });
      res.json({ school: updated });
    } catch (error) {
      console.error('PATCH /api/sms/profile error:', error);
      res.status(500).json({ error: 'Failed to update school profile' });
    }
  });

  // Terms CRUD
  router.post('/sms/terms', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
      const nextTermBegins = typeof req.body?.nextTermBegins === 'string' ? req.body.nextTermBegins.trim() : '';
      if (!name) {
        res.status(400).json({ error: 'Term name is required' });
        return;
      }
      const [created] = await db.insert(schoolTerms).values({ schoolId, name, nextTermBegins }).returning();
      res.status(201).json({ term: created });
    } catch (error) {
      console.error('POST /api/sms/terms error:', error);
      res.status(500).json({ error: 'Failed to add term' });
    }
  });

  router.patch('/sms/terms/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const id = Number(req.params['id']);
      const updates: Record<string, unknown> = {};
      if (typeof req.body?.name === 'string' && req.body.name.trim()) {
        updates['name'] = req.body.name.trim();
      }
      if (typeof req.body?.nextTermBegins === 'string') {
        updates['nextTermBegins'] = req.body.nextTermBegins.trim();
      }
      if (Number.isInteger(Number(req.body?.sortOrder))) {
        updates['sortOrder'] = Number(req.body.sortOrder);
      }
      if (Object.keys(updates).length === 0) {
        res.status(400).json({ error: 'No term changes provided' });
        return;
      }
      const [updated] = await db
        .update(schoolTerms)
        .set(updates)
        .where(and(eq(schoolTerms.id, id), eq(schoolTerms.schoolId, schoolId)))
        .returning();
      if (!updated) {
        res.status(404).json({ error: 'Term not found' });
        return;
      }
      res.json({ term: updated });
    } catch (error) {
      console.error('PATCH /api/sms/terms/:id error:', error);
      res.status(500).json({ error: 'Failed to update term' });
    }
  });

  router.delete('/sms/terms/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(schoolTerms).where(and(eq(schoolTerms.id, Number(req.params['id'])), eq(schoolTerms.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete term' });
    }
  });

  // Grades CRUD & Reset WAEC
  router.post('/sms/grades', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const { grade, minScore, maxScore, remark } = req.body ?? {};
      if (!grade || minScore === undefined || maxScore === undefined) {
        res.status(400).json({ error: 'Grade, minScore and maxScore are required' });
        return;
      }
      const [created] = await db
        .insert(gradeBands)
        .values({
          schoolId,
          grade: String(grade).trim(),
          minScore: Number(minScore),
          maxScore: Number(maxScore),
          remark: String(remark ?? '').trim(),
        })
        .returning();
      res.status(201).json({ grade: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add grade band' });
    }
  });

  router.post('/sms/grades/reset-waec', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(gradeBands).where(eq(gradeBands.schoolId, schoolId));
      const inserted = await db
        .insert(gradeBands)
        .values(WAEC_DEFAULT_GRADES.map((g) => ({ schoolId, ...g })))
        .returning();
      res.json({ grades: inserted });
    } catch (error) {
      res.status(500).json({ error: 'Failed to reset WAEC grading' });
    }
  });

  router.delete('/sms/grades/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(gradeBands).where(and(eq(gradeBands.id, Number(req.params['id'])), eq(gradeBands.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete grade band' });
    }
  });

  // Assessment Components
  router.post('/sms/assessments', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const { name, maxScore } = req.body ?? {};
      if (!name) {
        res.status(400).json({ error: 'Component name is required' });
        return;
      }
      const [created] = await db
        .insert(assessmentComponents)
        .values({ schoolId, name: String(name).trim(), maxScore: Number(maxScore) || 20 })
        .returning();
      res.status(201).json({ assessment: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add assessment component' });
    }
  });

  router.delete('/sms/assessments/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db
        .delete(assessmentComponents)
        .where(and(eq(assessmentComponents.id, Number(req.params['id'])), eq(assessmentComponents.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete assessment component' });
    }
  });

  // Fee Items
  router.post('/sms/fees', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const { name, amount } = req.body ?? {};
      if (!name) {
        res.status(400).json({ error: 'Fee item name is required' });
        return;
      }
      const [created] = await db
        .insert(feeItems)
        .values({ schoolId, name: String(name).trim(), amount: Number(amount) || 0 })
        .returning();
      res.status(201).json({ fee: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add fee item' });
    }
  });

  router.delete('/sms/fees/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(feeItems).where(and(eq(feeItems.id, Number(req.params['id'])), eq(feeItems.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete fee item' });
    }
  });

  // Classes with arms/stream + Fast Class-Subject mapping
  router.post('/sms/classes', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const rawName = String(req.body?.name ?? '').trim();
      const stream = String(req.body?.stream ?? '').trim();
      const armsRaw = String(req.body?.arms ?? 'A').trim();
      if (!rawName) {
        res.status(400).json({ error: 'Class name is required' });
        return;
      }
      const armList = armsRaw.split(',').map((a) => a.trim()).filter(Boolean);
      const arms = armList.length ? armList.join(', ') : 'A';
      const finalName = stream && !rawName.toLowerCase().includes(stream.toLowerCase()) ? `${rawName} ${stream}` : rawName;

      const existing = await db.select().from(classes).where(eq(classes.schoolId, schoolId)).orderBy(classes.sortOrder, classes.id);
      if (existing.some((c) => c.name.trim().toLowerCase() === finalName.toLowerCase())) {
        res.status(409).json({ error: `Class "${finalName}" already exists in this school.` });
        return;
      }

      const [created] = await db
        .insert(classes)
        .values({
          schoolId,
          name: finalName,
          levelGroup: /^J/i.test(finalName) ? 'JSS' : 'SSS',
          sortOrder: existing.length + 1,
          armCount: armList.length || 1,
          arms,
          stream,
        })
        .returning();
      await ensureSchoolSmsDefaults(schoolId);
      const allCls = await db.select().from(classes).where(eq(classes.schoolId, schoolId)).orderBy(classes.sortOrder, classes.id);
      res.status(201).json({ classLevel: created, classes: allCls, classArms: expandClassArmOptions(allCls) });
    } catch (error) {
      console.error('POST /api/sms/classes error:', error);
      res.status(500).json({ error: 'Failed to add class' });
    }
  });

  router.patch('/sms/classes/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const id = Number(req.params['id']);
      const armsRaw = typeof req.body?.arms === 'string' ? req.body.arms.trim() : undefined;
      const stream = typeof req.body?.stream === 'string' ? req.body.stream.trim() : undefined;
      const updates: Record<string, unknown> = {};
      if (armsRaw !== undefined) {
        const armList = armsRaw.split(',').map((a: string) => a.trim()).filter(Boolean);
        updates['arms'] = armList.length ? armList.join(', ') : 'A';
        updates['armCount'] = armList.length || 1;
      }
      if (stream !== undefined) updates['stream'] = stream;
      const [updated] = await db
        .update(classes)
        .set(updates)
        .where(and(eq(classes.id, id), eq(classes.schoolId, schoolId)))
        .returning();
      await ensureSchoolSmsDefaults(schoolId);
      const allCls = await db.select().from(classes).where(eq(classes.schoolId, schoolId)).orderBy(classes.sortOrder, classes.id);
      res.json({ classLevel: updated, classes: allCls, classArms: expandClassArmOptions(allCls) });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update class' });
    }
  });

  router.delete('/sms/classes/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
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
      const allCls = await db.select().from(classes).where(eq(classes.schoolId, schoolId)).orderBy(classes.sortOrder, classes.id);
      res.json({ deleted: true, classes: allCls, classArms: expandClassArmOptions(allCls) });
    } catch (error) {
      console.error('DELETE /api/sms/classes/:id error:', error);
      res.status(500).json({ error: 'Failed to delete class' });
    }
  });

  router.post('/sms/class-subjects/toggle', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const classId = Number(req.body?.classId);
      const subjectName = String(req.body?.subjectName ?? '').trim();
      if (!classId || !subjectName) {
        res.status(400).json({ error: 'classId and subjectName are required' });
        return;
      }
      const existing = await db
        .select()
        .from(classSubjects)
        .where(and(eq(classSubjects.schoolId, schoolId), eq(classSubjects.classId, classId), eq(classSubjects.subjectName, subjectName)));

      if (existing.length > 0) {
        await db
          .delete(classSubjects)
          .where(and(eq(classSubjects.schoolId, schoolId), eq(classSubjects.classId, classId), eq(classSubjects.subjectName, subjectName)));
        res.json({ mapped: false });
      } else {
        await db.insert(classSubjects).values({ schoolId, classId, subjectName });
        res.json({ mapped: true });
      }
    } catch (error) {
      res.status(500).json({ error: 'Failed to update class subject mapping' });
    }
  });

  router.post('/sms/class-subjects/bulk', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const classId = Number(req.body?.classId);
      const rawNames = Array.isArray(req.body?.subjectNames) ? req.body.subjectNames : null;
      if (!classId || !rawNames) {
        res.status(400).json({ error: 'classId and subjectNames array are required' });
        return;
      }
      const cleanNames: string[] = Array.from(
        new Set(rawNames.map((n: unknown) => String(n ?? '').trim()).filter(Boolean)),
      );

      await db.delete(classSubjects).where(and(eq(classSubjects.schoolId, schoolId), eq(classSubjects.classId, classId)));
      let inserted: Array<{ id: number; schoolId: number; classId: number; subjectName: string }> = [];
      if (cleanNames.length > 0) {
        inserted = await db
          .insert(classSubjects)
          .values(cleanNames.map((subjectName) => ({ schoolId, classId, subjectName })))
          .returning();
      }
      res.json({ mappedCount: inserted.length, classSubjects: inserted });
    } catch (error) {
      console.error('POST /api/sms/class-subjects/bulk error:', error);
      res.status(500).json({ error: 'Failed to bulk update class subjects' });
    }
  });

  // Subjects with streams
  router.post('/sms/subjects', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const name = String(req.body?.name ?? '').trim();
      const streams = String(req.body?.streams ?? 'All').trim() || 'All';
      const category = String(req.body?.category ?? 'General Academic').trim();
      if (!name) {
        res.status(400).json({ error: 'Subject name is required' });
        return;
      }
      const [created] = await db
        .insert(subjects)
        .values({ schoolId, name, streams, category, isFromCurriculum: false })
        .returning();
      res.status(201).json({ subject: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add subject' });
    }
  });

  router.delete('/sms/subjects/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(subjects).where(and(eq(subjects.id, Number(req.params['id'])), eq(subjects.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete subject' });
    }
  });

  // Sessions management
  router.post('/sms/sessions', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const name = String(req.body?.name ?? '').trim();
      if (!name) {
        res.status(400).json({ error: 'Session name is required' });
        return;
      }
      const [created] = await db.insert(academicSessions).values({ schoolId, name, isCurrent: false }).returning();
      res.status(201).json({ session: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add session' });
    }
  });

  router.post('/sms/sessions/:id/current', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const sessionId = Number(req.params['id']);
      await db.update(academicSessions).set({ isCurrent: false }).where(eq(academicSessions.schoolId, schoolId));
      const [updated] = await db
        .update(academicSessions)
        .set({ isCurrent: true })
        .where(and(eq(academicSessions.id, sessionId), eq(academicSessions.schoolId, schoolId)))
        .returning();
      if (updated) {
        await db.update(schools).set({ currentSession: updated.name, updatedAt: new Date() }).where(eq(schools.id, schoolId));
      }
      res.json({ session: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to set current session' });
    }
  });

  router.delete('/sms/sessions/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(academicSessions).where(and(eq(academicSessions.id, Number(req.params['id'])), eq(academicSessions.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete session' });
    }
  });

  // Roles matrix
  router.patch('/sms/roles-matrix', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const matrix = req.body?.rolesMatrix;
      if (!matrix || typeof matrix !== 'object') {
        res.status(400).json({ error: 'Invalid roles matrix' });
        return;
      }
      const [existing] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      const nextProfile: SchoolSmsProfile = { ...(existing?.smsProfile || {}), rolesMatrix: matrix };
      await db.update(schools).set({ smsProfile: nextProfile, updatedAt: new Date() }).where(eq(schools.id, schoolId));
      res.json({ rolesMatrix: matrix });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update roles matrix' });
    }
  });

  // Lesson Periods & QR Class Codes
  router.post('/sms/periods', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const name = String(req.body?.name ?? '').trim();
      const startTime = String(req.body?.startTime ?? '').trim();
      const endTime = String(req.body?.endTime ?? '').trim();
      if (!name || !startTime || !endTime || endTime <= startTime) {
        res.status(400).json({ error: 'Valid period name, start time, and end time (after start) are required.' });
        return;
      }
      const existing = await db.select().from(lessonPeriods).where(eq(lessonPeriods.schoolId, schoolId));
      if (existing.some((p) => startTime < p.endTime && p.startTime < endTime)) {
        res.status(400).json({ error: 'This period overlaps with an existing period.' });
        return;
      }
      const [created] = await db.insert(lessonPeriods).values({ schoolId, name, startTime, endTime }).returning();
      res.status(201).json({ period: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add period' });
    }
  });

  router.post('/sms/periods/seed-default', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const existing = await db.select().from(lessonPeriods).where(eq(lessonPeriods.schoolId, schoolId));
      const toInsert = DEFAULT_LESSON_PERIODS.filter(
        (d) => !existing.some((p) => d.startTime < p.endTime && p.startTime < d.endTime),
      );
      if (toInsert.length > 0) {
        await db.insert(lessonPeriods).values(toInsert.map((d) => ({ schoolId, ...d })));
      }
      const periods = await db.select().from(lessonPeriods).where(eq(lessonPeriods.schoolId, schoolId)).orderBy(lessonPeriods.startTime);
      res.json({ periods });
    } catch (error) {
      res.status(500).json({ error: 'Failed to seed default periods' });
    }
  });

  router.delete('/sms/periods/:id', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(lessonPeriods).where(and(eq(lessonPeriods.id, Number(req.params['id'])), eq(lessonPeriods.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete period' });
    }
  });

  router.post('/sms/qr-codes/ensure', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await ensureSchoolSmsDefaults(schoolId);
      const qrCodes = await db.select().from(classQrCodes).where(eq(classQrCodes.schoolId, schoolId)).orderBy(classQrCodes.className);
      res.json({ qrCodes });
    } catch (error) {
      res.status(500).json({ error: 'Failed to ensure class QR codes' });
    }
  });

  // Staff Directory & User Management
  router.get('/sms/staff', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const rows = await db
        .select({
          membershipId: schoolMemberships.id,
          userId: users.id,
          email: users.email,
          username: users.username,
          displayName: users.displayName,
          role: schoolMemberships.role,
          smsRole: schoolMemberships.smsRole,
          formClassName: schoolMemberships.formClassName,
          phone: schoolMemberships.phone,
          qualification: schoolMemberships.qualification,
          spApproval: schoolMemberships.spApproval,
          status: schoolMemberships.status,
        })
        .from(schoolMemberships)
        .innerJoin(users, eq(schoolMemberships.userId, users.id))
        .where(eq(schoolMemberships.schoolId, schoolId))
        .orderBy(users.displayName);

      res.json({ staff: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load staff directory' });
    }
  });

  router.post('/sms/staff', requireActiveSchool, requireSmsPermission('users'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const displayName = String(req.body?.displayName ?? '').trim();
      const username = String(req.body?.username ?? '').trim();
      const email = String(req.body?.email ?? '').trim().toLowerCase() || `${username.toLowerCase()}@staff.local`;
      const password = String(req.body?.password ?? '');
      const smsRole = String(req.body?.smsRole ?? 'Teacher').trim();
      const formClassName = String(req.body?.formClassName ?? '').trim() || null;

      if (!displayName || (!username && !email) || !password || password.length < 4) {
        res.status(400).json({ error: 'Full name, username/email, and password (min 4 characters) are required.' });
        return;
      }
      if (smsRole === 'Form Master' && !formClassName) {
        res.status(400).json({ error: 'Select the Form Master class.' });
        return;
      }

      const appRole = smsRole === 'Administrator' ? 'SCHOOL_ADMIN' : smsRole === 'Viewer' ? 'VIEWER' : 'TEACHER';
      const pwHash = hashSecret(password);

      let u: (typeof users.$inferSelect) | undefined = (
        await db.select().from(users).where(eq(users.email, email)).limit(1)
      )[0];

      if (!u && username) {
        const allUsers = await db.select().from(users);
        u = allUsers.find((x) => x.username?.toLowerCase() === username.toLowerCase());
      }

      if (!u) {
        const [created] = await db
          .insert(users)
          .values({
            uid: `portal:${email}:${randAlphaNum(4)}`,
            email,
            username: username || email,
            passwordHash: pwHash,
            displayName,
            globalRole: 'USER',
            activeSchoolId: schoolId,
          })
          .returning();
        u = created;
      } else {
        const [updated] = await db
          .update(users)
          .set({
            displayName,
            username: username || u.username,
            passwordHash: pwHash,
            updatedAt: new Date(),
          })
          .where(eq(users.id, u.id))
          .returning();
        u = updated;
      }

      const [existingMem] = await db
        .select()
        .from(schoolMemberships)
        .where(and(eq(schoolMemberships.schoolId, schoolId), eq(schoolMemberships.userId, u.id)))
        .limit(1);

      if (existingMem) {
        await db
          .update(schoolMemberships)
          .set({ role: appRole, smsRole, formClassName, status: 'active' })
          .where(eq(schoolMemberships.id, existingMem.id));
      } else {
        await db.insert(schoolMemberships).values({
          schoolId,
          userId: u.id,
          role: appRole,
          smsRole,
          formClassName,
          status: 'active',
        });
      }

      res.status(201).json({ ok: true });
    } catch (error) {
      console.error('POST /api/sms/staff error:', error);
      res.status(500).json({ error: 'Failed to create staff account' });
    }
  });

  router.patch('/sms/staff/:membershipId', requireActiveSchool, requireSmsPermission('users'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const membershipId = Number(req.params['membershipId']);
      const updates: Record<string, unknown> = {};
      if (typeof req.body?.smsRole === 'string') {
        updates['smsRole'] = req.body.smsRole;
        updates['role'] = req.body.smsRole === 'Administrator' ? 'SCHOOL_ADMIN' : req.body.smsRole === 'Viewer' ? 'VIEWER' : 'TEACHER';
      }
      if (req.body?.formClassName !== undefined) updates['formClassName'] = req.body.formClassName || null;
      if (typeof req.body?.spApproval === 'string') updates['spApproval'] = req.body.spApproval;
      const [updated] = await db
        .update(schoolMemberships)
        .set(updates)
        .where(and(eq(schoolMemberships.id, membershipId), eq(schoolMemberships.schoolId, schoolId)))
        .returning();
      res.json({ membership: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update staff member' });
    }
  });

  router.delete('/sms/staff/:membershipId', requireActiveSchool, requireSmsPermission('users'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const membershipId = Number(req.params['membershipId']);
      await db
        .delete(schoolMemberships)
        .where(and(eq(schoolMemberships.id, membershipId), eq(schoolMemberships.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to remove staff member' });
    }
  });

  router.patch('/sms/me/profile', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.id || authUser.studentId) {
        res.status(403).json({ error: 'Staff profile only.' });
        return;
      }
      const phone = typeof req.body?.phone === 'string' ? req.body.phone.trim() : '';
      const qualification = typeof req.body?.qualification === 'string' ? req.body.qualification.trim() : '';
      await db
        .update(schoolMemberships)
        .set({ phone, qualification })
        .where(and(eq(schoolMemberships.schoolId, authUser.activeSchoolId!), eq(schoolMemberships.userId, authUser.id)));
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update profile' });
    }
  });

  const VALID_GEMINI_TTS_VOICES = new Set(['Charon', 'Orus', 'Fenrir', 'Puck', 'Kore', 'Aoede', 'Zephyr']);
  const voiceTtsCache = new Map<string, { mimeType: string; audioBase64: string }>();
  let flashTtsCooldownUntil = 0;
  let liteTtsCooldownUntil = 0;

  function isTtsRateLimitErr(err: unknown): boolean {
    const msg = err instanceof Error ? err.message : String(err ?? '');
    return (
      msg.includes('429') ||
      msg.includes('too_many_requests') ||
      msg.includes('RESOURCE_EXHAUSTED') ||
      msg.toLowerCase().includes('rate limit')
    );
  }

  function inferFallbackGeminiVoice(pitchHz: number | null, voicePitch: number): string {
    if (typeof pitchHz === 'number' && Number.isFinite(pitchHz)) {
      if (pitchHz <= 145) return 'Charon';
      if (pitchHz <= 172) return 'Orus';
      if (pitchHz <= 205) return 'Kore';
      return 'Aoede';
    }
    if (voicePitch < 0.92) return 'Charon';
    if (voicePitch >= 1.1) return 'Kore';
    return 'Orus';
  }

  async function analyzeTeacherVoiceSampleWithGemini(
    dataUrl: string,
    pitchHz: number | null,
    voicePitch: number,
  ): Promise<{
    detectedGender: 'male' | 'female' | null;
    geminiVoice: string;
    voicePersonaStyle: string;
  }> {
    const fallbackVoice = inferFallbackGeminiVoice(pitchHz, voicePitch);
    const fallbackGender: 'male' | 'female' =
      fallbackVoice === 'Kore' || fallbackVoice === 'Aoede' || fallbackVoice === 'Zephyr' ? 'female' : 'male';
    const fallbackStyle =
      fallbackGender === 'female'
        ? 'Authentic native Northern Nigerian Hausa female schoolteacher (Malama) from Misau, Bauchi State. Articulate classroom voice with native Kano/Bauchi Hausa tones, implosive/ejective consonants (ɓ, ɗ, ƙ, ƴ), crisp rolled r, and natural Nigerian pronunciation of student names.'
        : 'Authentic native Northern Nigerian Hausa male schoolteacher (Malam) from Misau, Bauchi State. Warm steady baritone with native Kano/Bauchi Hausa tones, implosive/ejective consonants (ɓ, ɗ, ƙ, ƴ), crisp rolled r, and natural Nigerian pronunciation of student names.';

    if (!process.env['GEMINI_API_KEY']) {
      return { detectedGender: fallbackGender, geminiVoice: fallbackVoice, voicePersonaStyle: fallbackStyle };
    }
    const match = dataUrl.match(/^data:(audio\/[a-z0-9.+-]+)(?:;[^,]*)?;base64,([A-Za-z0-9+/=]+)$/i);
    if (!match) {
      return { detectedGender: fallbackGender, geminiVoice: fallbackVoice, voicePersonaStyle: fallbackStyle };
    }
    try {
      const mimeType = match[1].toLowerCase();
      const base64Data = match[2];
      const ai = getGeminiClient();
      const interaction = await ai.interactions.create({
        model: DEFAULT_GEMINI_MODEL,
        input: [
          {
            type: 'audio',
            mime_type: mimeType,
            data: base64Data,
          },
          {
            type: 'text',
            text:
              'Listen to this schoolteacher voice recording. Identify speaker gender ("male" or "female"), choose the best matching Gemini voice ("Charon", "Orus", "Fenrir", "Puck", "Kore", "Aoede", or "Zephyr"), and write a concise 1-sentence vocal persona description covering tone, pitch depth, cadence, and Northern Nigerian Hausa classroom accent for attendance roll call.',
          },
        ],
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              detectedGender: { type: 'string', enum: ['male', 'female'] },
              suggestedGeminiVoice: {
                type: 'string',
                enum: ['Charon', 'Orus', 'Fenrir', 'Puck', 'Kore', 'Aoede', 'Zephyr'],
              },
              voicePersonaStyle: { type: 'string' },
            },
            required: ['detectedGender', 'suggestedGeminiVoice', 'voicePersonaStyle'],
          },
        },
        store: false,
      });
      const rawJson = interaction.output_text?.trim();
      if (rawJson) {
        const parsed = JSON.parse(rawJson) as {
          detectedGender?: 'male' | 'female';
          suggestedGeminiVoice?: string;
          voicePersonaStyle?: string;
        };
        const voice =
          parsed.suggestedGeminiVoice && VALID_GEMINI_TTS_VOICES.has(parsed.suggestedGeminiVoice)
            ? parsed.suggestedGeminiVoice
            : fallbackVoice;
        const gender =
          parsed.detectedGender === 'male' || parsed.detectedGender === 'female' ? parsed.detectedGender : fallbackGender;
        const style = parsed.voicePersonaStyle?.trim() || fallbackStyle;
        return { detectedGender: gender, geminiVoice: voice, voicePersonaStyle: style };
      }
    } catch (err) {
      console.warn('Voice sample Gemini profiling fallback:', err instanceof Error ? err.message : err);
    }
    return { detectedGender: fallbackGender, geminiVoice: fallbackVoice, voicePersonaStyle: fallbackStyle };
  }

  router.put('/sms/me/voice-clone', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.id || authUser.studentId) {
        res.status(403).json({ error: 'Voice clone profiles are available for staff accounts only.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const [existing] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'School not found' });
        return;
      }

      const b = req.body ?? {};
      const existingProfile = existing.smsProfile || {};
      const priorClone = existingProfile.voiceClones?.[String(authUser.id)];

      const rawAudio = b.recordedAudioDataUrl;
      let cleanAudio: string | null = null;
      if (typeof rawAudio === 'string' && rawAudio.length > 0) {
        if (!/^data:audio\/[a-z0-9.+-]+(?:;\s*[a-z0-9.+-]+=[a-z0-9.,+-]+)*;base64,[A-Za-z0-9+/=]+$/i.test(rawAudio)) {
          res.status(400).json({ error: 'Invalid audio sample format.' });
          return;
        }
        if (rawAudio.length > 1_400_000) {
          res.status(400).json({ error: 'Recorded audio sample is too large. Please keep recordings under 20 seconds.' });
          return;
        }
        cleanAudio = rawAudio;
      } else if (rawAudio === undefined && priorClone?.recordedAudioDataUrl) {
        cleanAudio = priorClone.recordedAudioDataUrl;
      }

      const rawPitch = Number(b.voicePitch);
      const rawRate = Number(b.voiceRate);
      const rawHz = Number(b.detectedPitchHz);
      const rawDur = Number(b.recordedDurationSec);
      const pitch = Number.isFinite(rawPitch) ? Math.max(0.6, Math.min(1.6, rawPitch)) : priorClone?.voicePitch ?? 1.0;
      const rate = Number.isFinite(rawRate) ? Math.max(0.6, Math.min(1.5, rawRate)) : priorClone?.voiceRate ?? 0.95;
      const pitchHz =
        Number.isFinite(rawHz) && rawHz >= 50 && rawHz <= 500
          ? Math.round(rawHz)
          : priorClone?.detectedPitchHz ?? null;

      const requestedLang =
        b.languageMode === 'ha-en' || b.languageMode === 'en-NG' || b.languageMode === 'ha-NG'
          ? b.languageMode
          : priorClone?.languageMode || 'ha-NG';

      const requestedEngineMode: 'natural_hausa' | 'ai_hausa' | 'ai_device' =
        b.voiceEngineMode === 'natural_hausa' || b.voiceEngineMode === 'ai_hausa' || b.voiceEngineMode === 'ai_device'
          ? b.voiceEngineMode
          : priorClone?.voiceEngineMode || 'ai_hausa';

      const FEMALE_GEMINI_VOICES = new Set(['Kore', 'Aoede', 'Zephyr']);
      let geminiVoice =
        typeof b.geminiVoice === 'string' && VALID_GEMINI_TTS_VOICES.has(b.geminiVoice.trim())
          ? b.geminiVoice.trim()
          : priorClone?.geminiVoice || inferFallbackGeminiVoice(pitchHz, pitch);
      const voiceChanged = Boolean(priorClone?.geminiVoice && geminiVoice !== priorClone.geminiVoice);
      let detectedGender: 'male' | 'female' | null =
        b.detectedGender === 'male' || b.detectedGender === 'female'
          ? b.detectedGender
          : typeof b.geminiVoice === 'string' && VALID_GEMINI_TTS_VOICES.has(b.geminiVoice.trim())
            ? FEMALE_GEMINI_VOICES.has(geminiVoice)
              ? 'female'
              : 'male'
            : priorClone?.detectedGender ?? (FEMALE_GEMINI_VOICES.has(geminiVoice) ? 'female' : 'male');
      let voicePersonaStyle =
        typeof b.voicePersonaStyle === 'string' && b.voicePersonaStyle.trim()
          ? b.voicePersonaStyle.trim().slice(0, 400)
          : voiceChanged
            ? ''
            : priorClone?.voicePersonaStyle || '';

      const audioChanged = Boolean(cleanAudio && (cleanAudio !== priorClone?.recordedAudioDataUrl || (!voicePersonaStyle && !voiceChanged)));
      if (cleanAudio && audioChanged && typeof b.geminiVoice !== 'string') {
        const profiled = await analyzeTeacherVoiceSampleWithGemini(cleanAudio, pitchHz, pitch);
        detectedGender = profiled.detectedGender;
        geminiVoice = profiled.geminiVoice;
        voicePersonaStyle = profiled.voicePersonaStyle;
      } else if (cleanAudio && audioChanged && !b.detectedGender) {
        const profiled = await analyzeTeacherVoiceSampleWithGemini(cleanAudio, pitchHz, pitch);
        detectedGender = FEMALE_GEMINI_VOICES.has(geminiVoice) ? 'female' : 'male';
        if (!voicePersonaStyle) {
          voicePersonaStyle = profiled.voicePersonaStyle;
        }
      } else if (!voicePersonaStyle) {
        voicePersonaStyle =
          detectedGender === 'female'
            ? 'Warm, articulate Northern Nigerian Hausa female schoolteacher taking attendance roll call.'
            : 'Warm, authoritative Northern Nigerian Hausa male schoolteacher taking attendance roll call.';
      }

      const replicatedVoiceId =
        typeof b.replicatedVoiceId === 'string'
          ? b.replicatedVoiceId.trim().slice(0, 120) || null
          : b.replicatedVoiceId === null
            ? null
            : priorClone?.replicatedVoiceId ?? null;
      const replicatedVoiceCreatedAt =
        typeof b.replicatedVoiceCreatedAt === 'string'
          ? b.replicatedVoiceCreatedAt
          : replicatedVoiceId
            ? priorClone?.replicatedVoiceCreatedAt ?? null
            : null;
      const replicatedVoiceModel =
        typeof b.replicatedVoiceModel === 'string'
          ? b.replicatedVoiceModel.trim().slice(0, 80)
          : replicatedVoiceId
            ? priorClone?.replicatedVoiceModel ?? 'gemini-3.8-flash-tts'
            : null;
      const useReplicatedVoice = replicatedVoiceId
        ? typeof b.useReplicatedVoice === 'boolean'
          ? b.useReplicatedVoice
          : priorClone?.useReplicatedVoice !== false
        : false;

      const voiceTrained = Boolean(b.voiceTrained || cleanAudio || replicatedVoiceId || b.voiceActive === true);
      const voiceClone = {
        voiceCloneId: String(b.voiceCloneId || priorClone?.voiceCloneId || 'teacher-cloned-voice-01').trim().slice(0, 60) || 'teacher-cloned-voice-01',
        voicePitch: pitch,
        voiceRate: rate,
        voiceName: typeof b.voiceName === 'string' ? b.voiceName.trim().slice(0, 120) : priorClone?.voiceName || '',
        languageMode: requestedLang as 'ha-NG' | 'ha-en' | 'en-NG',
        voiceEngineMode: requestedEngineMode,
        geminiVoice,
        voicePersonaStyle,
        detectedGender,
        voiceTrained,
        voiceActive: voiceTrained ? b.voiceActive !== false : false,
        detectedPitchHz: pitchHz,
        recordedDurationSec:
          Number.isFinite(rawDur) && rawDur > 0 ? Math.min(60, Number(rawDur.toFixed(1))) : priorClone?.recordedDurationSec ?? null,
        recordedAudioDataUrl: cleanAudio,
        replicatedVoiceId,
        replicatedVoiceCreatedAt,
        replicatedVoiceModel,
        useReplicatedVoice,
        updatedAt: new Date().toISOString(),
      };

      const nextVoiceClones = {
        ...(existingProfile.voiceClones || {}),
        [String(authUser.id)]: voiceClone,
      };
      await db
        .update(schools)
        .set({
          smsProfile: {
            ...existingProfile,
            voiceClones: nextVoiceClones,
          },
          updatedAt: new Date(),
        })
        .where(eq(schools.id, schoolId));

      res.json({ ok: true, voiceClone });
    } catch (error) {
      console.error('PUT /api/sms/me/voice-clone error:', error);
      res.status(500).json({ error: 'Failed to save voice clone profile' });
    }
  });

  router.post('/sms/me/voice-clone/replicate', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.id || authUser.studentId) {
        res.status(403).json({ error: 'Voice cloning is available for staff accounts only.' });
        return;
      }
      if (!process.env['GEMINI_API_KEY']) {
        res.status(503).json({ error: 'Server voice cloning key (GEMINI_API_KEY) is not configured.' });
        return;
      }

      const schoolId = authUser.activeSchoolId!;
      const [existing] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      if (!existing) {
        res.status(404).json({ error: 'School not found' });
        return;
      }

      const stripDataUrl = (raw: unknown): string => {
        const s = typeof raw === 'string' ? raw.trim() : '';
        if (!s) return '';
        const commaIdx = s.indexOf(',');
        return commaIdx >= 0 && s.slice(0, commaIdx).includes('base64') ? s.slice(commaIdx + 1).trim() : s;
      };

      const sourceWavBase64 = stripDataUrl(req.body?.sourceWavBase64);
      const consentWavBase64 = stripDataUrl(req.body?.consentWavBase64);
      const base64Re = /^[A-Za-z0-9+/=]+$/;
      if (!sourceWavBase64 || !base64Re.test(sourceWavBase64)) {
        res.status(400).json({ error: 'A valid 24kHz mono 16-bit WAV teacher voice sample is required.' });
        return;
      }
      if (!consentWavBase64 || !base64Re.test(consentWavBase64)) {
        res.status(400).json({ error: 'A valid 24kHz mono 16-bit WAV consent recording is required.' });
        return;
      }
      if (sourceWavBase64.length > 4_000_000 || consentWavBase64.length > 2_500_000) {
        res.status(400).json({ error: 'Audio recordings are too large. Keep the voice sample under 25 seconds and consent under 15 seconds.' });
        return;
      }

      const existingProfile = existing.smsProfile || {};
      const priorClone = existingProfile.voiceClones?.[String(authUser.id)];
      const rawGender =
        req.body?.gender === 'female' || req.body?.gender === 'male'
          ? (req.body.gender as 'male' | 'female')
          : priorClone?.detectedGender === 'female' || priorClone?.detectedGender === 'male'
            ? priorClone.detectedGender
            : 'male';
      const displayName = String(
        req.body?.displayName || authUser.displayName || `Teacher ${authUser.id} Voice Clone`,
      )
        .trim()
        .slice(0, 80);
      const langCode =
        req.body?.languageCode === 'en-NG' || req.body?.languageCode === 'ha-NG'
          ? (req.body.languageCode as 'en-NG' | 'ha-NG')
          : priorClone?.languageMode === 'en-NG'
            ? 'en-NG'
            : 'ha-NG';

      const extractUpstreamError = (err: unknown): { status: number | null; message: string } => {
        const anyErr = err as {
          statusCode?: number;
          status?: number;
          data$?: { error?: { message?: string; code?: number; status?: string } };
          body?: string;
          message?: string;
        } | null;
        let status: number | null =
          typeof anyErr?.statusCode === 'number'
            ? anyErr.statusCode
            : typeof anyErr?.status === 'number'
              ? anyErr.status
              : null;
        let cleanMsg =
          typeof anyErr?.data$?.error?.message === 'string' && anyErr.data$.error.message.trim()
            ? anyErr.data$.error.message.trim()
            : '';
        if (!cleanMsg && typeof anyErr?.body === 'string' && anyErr.body.trim()) {
          try {
            const parsed = JSON.parse(anyErr.body) as { error?: { message?: string; code?: number } };
            if (parsed?.error?.message) cleanMsg = String(parsed.error.message).trim();
            if (!status && typeof parsed?.error?.code === 'number') status = parsed.error.code;
          } catch {
            // ignore non-JSON body
          }
        }
        const rawMsg = err instanceof Error ? err.message : String(err ?? 'Voice replication failed.');
        if (!cleanMsg) {
          const jsonMatch = rawMsg.match(/\{[\s\S]*\}/);
          if (jsonMatch) {
            try {
              const parsed = JSON.parse(jsonMatch[0]) as { error?: { message?: string; code?: number } };
              if (parsed?.error?.message) cleanMsg = String(parsed.error.message).trim();
              if (!status && typeof parsed?.error?.code === 'number') status = parsed.error.code;
            } catch {
              // fallback below
            }
          }
        }
        if (!status && /\b403\b/.test(rawMsg)) status = 403;
        if (!status && /\b429\b/.test(rawMsg)) status = 429;
        if (!status && /\b400\b/.test(rawMsg)) status = 400;
        const singleLine = (cleanMsg || rawMsg).replace(/\s+/g, ' ').trim().slice(0, 260);
        return { status, message: singleLine };
      };

      const audioAi = getGeminiAudioClient();
      const createVoicePayload = (storeFlag: boolean) => ({
        api_version: 'v1beta',
        store: storeFlag,
        voice: {
          model: 'gemini-3.8-flash-tts',
          type: 'replicated' as const,
          display_name: displayName,
          language_code: langCode,
          accent: 'Northern Nigerian Hausa (Misau, Bauchi State)',
          gender: rawGender,
          replicated: {
            source_audio: {
              mime_type: 'audio/wav',
              data: sourceWavBase64,
            },
            consent_audio: {
              mime_type: 'audio/wav',
              data: consentWavBase64,
            },
          },
        },
      });

      let created: Awaited<ReturnType<typeof audioAi.voices.create>>;
      try {
        created = await audioAi.voices.create(createVoicePayload(true));
      } catch (firstErr) {
        const firstInfo = extractUpstreamError(firstErr);
        if (firstInfo.status === 403 || firstInfo.message.toLowerCase().includes('permission')) {
          // Retry with client-managed key (store: false) in case stored server voices are restricted
          created = await audioAi.voices.create(createVoicePayload(false));
        } else {
          throw firstErr;
        }
      }

      const replicatedVoiceId = String(created?.id || created?.key || '').trim();
      if (!replicatedVoiceId) {
        res.status(502).json({ error: 'Voice replication did not return a voice ID.' });
        return;
      }

      const nowIso = new Date().toISOString();
      const durationSec = Number(req.body?.sourceDurationSec);
      const voiceClone = {
        voiceCloneId: priorClone?.voiceCloneId || 'teacher-cloned-voice-01',
        voicePitch: priorClone?.voicePitch ?? 1.0,
        voiceRate: priorClone?.voiceRate ?? 0.95,
        voiceName: priorClone?.voiceName || '',
        languageMode: (priorClone?.languageMode || langCode) as 'ha-NG' | 'ha-en' | 'en-NG',
        voiceEngineMode: 'ai_hausa' as const,
        geminiVoice: priorClone?.geminiVoice || (rawGender === 'female' ? 'Kore' : 'Orus'),
        voicePersonaStyle:
          priorClone?.voicePersonaStyle ||
          (rawGender === 'female'
            ? 'Replicated voice of Northern Nigerian Hausa female teacher (Malama).'
            : 'Replicated voice of Northern Nigerian Hausa male teacher (Malam).'),
        detectedGender: rawGender,
        voiceTrained: true,
        voiceActive: true,
        detectedPitchHz: priorClone?.detectedPitchHz ?? null,
        recordedDurationSec:
          Number.isFinite(durationSec) && durationSec > 0
            ? Number(Math.min(60, durationSec).toFixed(1))
            : priorClone?.recordedDurationSec ?? null,
        recordedAudioDataUrl:
          typeof req.body?.previewAudioDataUrl === 'string' &&
          req.body.previewAudioDataUrl.startsWith('data:audio/') &&
          req.body.previewAudioDataUrl.length <= 1_400_000
            ? req.body.previewAudioDataUrl
            : priorClone?.recordedAudioDataUrl ?? null,
        replicatedVoiceId,
        replicatedVoiceCreatedAt: nowIso,
        replicatedVoiceModel: 'gemini-3.8-flash-tts',
        useReplicatedVoice: true,
        updatedAt: nowIso,
      };

      const nextVoiceClones = {
        ...(existingProfile.voiceClones || {}),
        [String(authUser.id)]: voiceClone,
      };
      await db
        .update(schools)
        .set({
          smsProfile: {
            ...existingProfile,
            voiceClones: nextVoiceClones,
          },
          updatedAt: new Date(),
        })
        .where(eq(schools.id, schoolId));

      res.json({ ok: true, replicatedVoiceId, voiceClone });
    } catch (error) {
      const anyErr = error as {
        statusCode?: number;
        status?: number;
        data$?: { error?: { message?: string; code?: number } };
        body?: string;
      } | null;
      let statusCode: number | null =
        typeof anyErr?.statusCode === 'number'
          ? anyErr.statusCode
          : typeof anyErr?.status === 'number'
            ? anyErr.status
            : null;
      let cleanMsg =
        typeof anyErr?.data$?.error?.message === 'string' && anyErr.data$.error.message.trim()
          ? anyErr.data$.error.message.trim()
          : '';
      if (!cleanMsg && typeof anyErr?.body === 'string' && anyErr.body.trim()) {
        try {
          const parsed = JSON.parse(anyErr.body) as { error?: { message?: string; code?: number } };
          if (parsed?.error?.message) cleanMsg = String(parsed.error.message).trim();
          if (!statusCode && typeof parsed?.error?.code === 'number') statusCode = parsed.error.code;
        } catch {
          // ignore
        }
      }
      const rawMsg = error instanceof Error ? error.message : String(error ?? 'Voice replication failed.');
      if (!cleanMsg) {
        const jsonMatch = rawMsg.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          try {
            const parsed = JSON.parse(jsonMatch[0]) as { error?: { message?: string; code?: number } };
            if (parsed?.error?.message) cleanMsg = String(parsed.error.message).trim();
            if (!statusCode && typeof parsed?.error?.code === 'number') statusCode = parsed.error.code;
          } catch {
            // ignore
          }
        }
      }
      if (!statusCode && /\b403\b/.test(rawMsg)) statusCode = 403;
      const msg = (cleanMsg || rawMsg).replace(/\s+/g, ' ').trim().slice(0, 260);
      const lower = msg.toLowerCase();

      console.warn(`POST /api/sms/me/voice-clone/replicate blocked (${statusCode ?? 'upstream'}): ${msg}`);

      if (isTtsRateLimitErr(error) || statusCode === 429) {
        res.status(429).json({
          code: 'VOICE_REPLICATION_QUOTA',
          error: 'Voice cloning quota exceeded. Wait for quota reset, enable billing in Settings > Secrets, or use Natural Hausa Voice.',
        });
        return;
      }
      if (lower.includes('consent') || lower.includes('verification') || lower.includes('mismatch') || lower.includes('speaker')) {
        res.status(400).json({
          code: 'VOICE_REPLICATION_CONSENT',
          error: 'Consent verification failed. Record the exact sentence clearly with the same speaker and quiet background: "I am the owner of this voice and I consent to Google using this voice to create a synthetic voice model."',
        });
        return;
      }
      if (
        statusCode === 403 ||
        lower.includes('permission') ||
        lower.includes('not allowed') ||
        lower.includes('billing') ||
        lower.includes('tier') ||
        lower.includes('forbidden')
      ) {
        res.status(403).json({
          code: 'VOICE_REPLICATION_FORBIDDEN',
          error: `Cloud Voice Cloning is not enabled on this API key (${msg}). Enable billing or complete account verification in Google AI Studio for Gemini Voice Replication, or use Natural Hausa Voice right away with zero limits.`,
        });
        return;
      }
      res.status(502).json({ error: `Unable to create replicated voice clone: ${msg}` });
    }
  });

  router.post('/sms/attendance/voice-tts', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const text = String(req.body?.text || '').trim().slice(0, 500);
      if (!text) {
        res.status(400).json({ error: 'Speech text is required.' });
        return;
      }

      if (!process.env['GEMINI_API_KEY']) {
        res.status(503).json({ error: 'Server voice synthesis key is not configured.' });
        return;
      }

      const [school] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      const savedClone = authUser.id ? school?.smsProfile?.voiceClones?.[String(authUser.id)] : undefined;

      const languageMode: 'ha-NG' | 'ha-en' | 'en-NG' =
        req.body?.languageMode === 'ha-en' || req.body?.languageMode === 'en-NG' || req.body?.languageMode === 'ha-NG'
          ? req.body.languageMode
          : savedClone?.languageMode || 'ha-NG';

      const requestedReplicatedId =
        typeof req.body?.replicatedVoiceId === 'string' && req.body.replicatedVoiceId.trim()
          ? req.body.replicatedVoiceId.trim()
          : '';
      const activeReplicatedVoiceId =
        req.body?.useReplicatedVoice !== false
          ? requestedReplicatedId ||
            (savedClone?.useReplicatedVoice !== false ? savedClone?.replicatedVoiceId || '' : '')
          : '';
      const usingReplicatedVoice = Boolean(activeReplicatedVoiceId);

      const requestedVoice = typeof req.body?.geminiVoice === 'string' ? req.body.geminiVoice.trim() : '';
      const selectedPresetVoice = VALID_GEMINI_TTS_VOICES.has(requestedVoice)
        ? requestedVoice
        : savedClone?.geminiVoice && VALID_GEMINI_TTS_VOICES.has(savedClone.geminiVoice)
          ? savedClone.geminiVoice
          : inferFallbackGeminiVoice(savedClone?.detectedPitchHz ?? null, savedClone?.voicePitch ?? 1.0);
      const selectedVoice = usingReplicatedVoice ? activeReplicatedVoiceId : selectedPresetVoice;
      const selectedGender: 'male' | 'female' =
        savedClone?.detectedGender === 'female' || savedClone?.detectedGender === 'male'
          ? savedClone.detectedGender
          : selectedPresetVoice === 'Kore' || selectedPresetVoice === 'Aoede' || selectedPresetVoice === 'Zephyr'
            ? 'female'
            : 'male';

      const personaStyle =
        (typeof req.body?.voicePersonaStyle === 'string' && req.body.voicePersonaStyle.trim()) ||
        savedClone?.voicePersonaStyle ||
        (selectedGender === 'female'
          ? 'Warm, articulate Northern Nigerian Hausa female schoolteacher (Malama) from Misau, Bauchi State.'
          : 'Warm, authoritative Northern Nigerian Hausa male schoolteacher (Malam) from Misau, Bauchi State.');

      const pitchVal = Number.isFinite(Number(req.body?.voicePitch))
        ? Number(req.body.voicePitch)
        : savedClone?.voicePitch ?? 1.0;
      const pitchCue =
        pitchVal <= 0.9 ? 'deep low pitch' : pitchVal >= 1.12 ? 'higher bright pitch' : 'natural medium pitch';

      const roleTitle = selectedGender === 'female' ? 'female teacher (Malama)' : 'male teacher (Malam)';
      const languageTag = languageMode === 'en-NG' ? 'en-NG' : 'ha-NG';

      const languageDirective =
        languageMode === 'ha-NG'
          ? `Speak strictly as an authentic native Hausa ${roleTitle} born and raised in Northern Nigeria (Misau, Bauchi State; standard Kano/Bauchi Hausa). Do NOT use an American, British, or foreign accent. Use true Hausa high/low/falling tonal contours, crisp short vs long vowels, native hooked consonants (ɓ, ɗ, ƙ, ƴ), tapped/rolled r, and authentic Northern Nigerian pronunciation for Islamic, Hausa, and Nigerian student names.`
          : languageMode === 'ha-en'
            ? `Speak as an authentic Northern Nigerian Hausa bilingual ${roleTitle} from Misau, Bauchi State. Pronounce Hausa words with true native Kano/Bauchi Hausa tones and consonants (ɓ, ɗ, ƙ, ƴ), and speak English words with a natural educated Northern Nigerian English accent—never American or British.`
            : `Speak with an authentic educated Northern Nigerian (Hausa-Nigerian) ${roleTitle} accent from Misau, Bauchi State. Pronounce student names and Nigerian words naturally with Northern Nigerian cadence—never American or British.`;

      const genderDirective =
        selectedGender === 'female'
          ? 'Voice identity: Native Northern Nigerian Hausa woman (Malama), warm and respectful classroom authority.'
          : 'Voice identity: Native Northern Nigerian Hausa man (Malam), steady and respectful classroom authority.';
      const combinedStyle = usingReplicatedVoice
        ? `${languageDirective} Speak naturally in the teacher's exact replicated voice, clearly pronouncing the student's full name for classroom roll call.`
        : `${languageDirective} ${genderDirective} Tone (${pitchCue}): ${personaStyle}`.slice(0, 750);
      const cacheKey = `${usingReplicatedVoice ? `rep:${activeReplicatedVoiceId}` : selectedVoice}|${selectedGender}|${languageMode}|${languageTag}|${pitchCue}|${personaStyle.slice(0, 120)}|${text}`;
      const cached = voiceTtsCache.get(cacheKey);
      if (cached) {
        res.json({
          ok: true,
          mimeType: cached.mimeType,
          audioBase64: cached.audioBase64,
          voiceUsed: selectedVoice,
          usingReplicatedVoice,
          gender: selectedGender,
          languageMode,
          languageTag,
          engine: usingReplicatedVoice ? 'replicated-clone' : 'gemini-hd',
          cached: true,
        });
        return;
      }

      const forceRetry = Boolean(req.body?.forceRetry);
      const now = Date.now();
      if (
        !forceRetry &&
        (usingReplicatedVoice ? now < flashTtsCooldownUntil : now < flashTtsCooldownUntil && now < liteTtsCooldownUntil)
      ) {
        res.status(429).json({
          error: usingReplicatedVoice
            ? 'Your cloned voice TTS quota is reached for now. Wait for reset or enable billing in Settings > Secrets.'
            : 'Cloud AI Hausa TTS quota reached for now. Use Natural Hausa Voice recordings or wait for quota reset.',
          code: 'RATE_LIMIT',
          retryAfterSeconds: Math.max(
            30,
            Math.round((Math.min(flashTtsCooldownUntil, liteTtsCooldownUntil) - now) / 1000),
          ),
        });
        return;
      }

      const audioAi = getGeminiAudioClient();
      const synthesizeWithModel = async (
        model: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts',
        langHint?: string,
      ) => {
        const speechCfg: { voice: string; language?: string } = langHint
          ? { language: langHint, voice: selectedVoice }
          : { voice: selectedVoice };
        return audioAi.interactions.create({
          model,
          input: [
            {
              type: 'text',
              text,
              annotations: [
                {
                  type: 'speech_metadata',
                  style: combinedStyle,
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [speechCfg],
          },
          store: false,
        });
      };

      const isUnsupportedLangErr = (err: unknown): boolean => {
        const msg = (err instanceof Error ? err.message : String(err ?? '')).toLowerCase();
        return (msg.includes('400') || msg.includes('invalid')) && msg.includes('language');
      };

      const tryModelWithLangFallback = async (model: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts') => {
        try {
          return await synthesizeWithModel(model, languageTag);
        } catch (err) {
          if (isUnsupportedLangErr(err)) {
            if (languageTag === 'ha-NG') {
              try {
                return await synthesizeWithModel(model, 'ha');
              } catch (err2) {
                if (isUnsupportedLangErr(err2)) {
                  return synthesizeWithModel(model, undefined);
                }
                throw err2;
              }
            }
            return synthesizeWithModel(model, undefined);
          }
          throw err;
        }
      };

      let interaction: Awaited<ReturnType<typeof synthesizeWithModel>> | null = null;
      let modelUsed: 'gemini-3.8-flash-tts' | 'gemini-3.8-flash-lite-tts' | null = null;
      let lastErr: unknown = null;

      if (forceRetry || now >= flashTtsCooldownUntil) {
        try {
          interaction = await tryModelWithLangFallback('gemini-3.8-flash-tts');
          modelUsed = 'gemini-3.8-flash-tts';
          flashTtsCooldownUntil = 0;
        } catch (err) {
          lastErr = err;
          if (isTtsRateLimitErr(err)) {
            flashTtsCooldownUntil = Date.now() + 15 * 60_000;
            console.warn('gemini-3.8-flash-tts rate limit reached; pausing Flash TTS for 15m.');
          } else {
            console.warn('gemini-3.8-flash-tts fallback:', err instanceof Error ? err.message : err);
          }
        }
      }

      if (!interaction && !usingReplicatedVoice && (forceRetry || Date.now() >= liteTtsCooldownUntil)) {
        try {
          interaction = await tryModelWithLangFallback('gemini-3.8-flash-lite-tts');
          modelUsed = 'gemini-3.8-flash-lite-tts';
          liteTtsCooldownUntil = 0;
        } catch (err) {
          lastErr = err;
          if (isTtsRateLimitErr(err)) {
            liteTtsCooldownUntil = Date.now() + 15 * 60_000;
            console.warn('gemini-3.8-flash-lite-tts rate limit reached; pausing Lite TTS for 15m.');
          } else {
            console.warn('gemini-3.8-flash-lite-tts error:', err instanceof Error ? err.message : err);
          }
        }
      }

      if (!interaction) {
        if (
          isTtsRateLimitErr(lastErr) ||
          (usingReplicatedVoice
            ? Date.now() < flashTtsCooldownUntil
            : Date.now() < flashTtsCooldownUntil && Date.now() < liteTtsCooldownUntil)
        ) {
          res.status(429).json({
            error: usingReplicatedVoice
              ? 'Your cloned voice TTS quota is reached for now. Wait for reset or enable billing in Settings > Secrets.'
              : 'Cloud AI Hausa TTS quota reached for now. Use Natural Hausa Voice recordings or wait for quota reset.',
            code: 'RATE_LIMIT',
            retryAfterSeconds: Math.max(
              30,
              Math.round((Math.min(flashTtsCooldownUntil, liteTtsCooldownUntil) - Date.now()) / 1000),
            ),
          });
          return;
        }
        res.status(502).json({
          error: lastErr instanceof Error ? lastErr.message : 'Unable to synthesize Hausa voice roll call audio.',
        });
        return;
      }

      const audio = interaction.output_audio;
      if (!audio?.data) {
        res.status(502).json({ error: 'Voice synthesis returned no audio.' });
        return;
      }

      const resultPayload = {
        mimeType: audio.mime_type || 'audio/wav',
        audioBase64: audio.data,
      };
      if (voiceTtsCache.size >= 1000) {
        const firstKey = voiceTtsCache.keys().next().value;
        if (firstKey) voiceTtsCache.delete(firstKey);
      }
      voiceTtsCache.set(cacheKey, resultPayload);

      res.json({
        ok: true,
        mimeType: resultPayload.mimeType,
        audioBase64: resultPayload.audioBase64,
        voiceUsed: selectedVoice,
        usingReplicatedVoice,
        gender: selectedGender,
        languageMode,
        languageTag,
        modelUsed,
        engine: usingReplicatedVoice ? 'replicated-clone' : 'gemini-hd',
      });
    } catch (error) {
      if (isTtsRateLimitErr(error)) {
        res.status(429).json({
          error: 'Cloud TTS daily rate limit reached. Switched to calibrated device voice.',
          code: 'RATE_LIMIT',
        });
        return;
      }
      console.error('POST /api/sms/attendance/voice-tts error:', error);
      res.status(502).json({
        error: error instanceof Error ? error.message : 'Unable to synthesize Hausa voice roll call audio.',
      });
    }
  });

  router.post('/sms/me/change-password', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.id || authUser.studentId) {
        res.status(403).json({ error: 'Only staff portal accounts can change password here.' });
        return;
      }
      const newPassword = String(req.body?.newPassword ?? '');
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }
      await db
        .update(users)
        .set({ passwordHash: hashSecret(newPassword), updatedAt: new Date() })
        .where(eq(users.id, authUser.id));
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update password' });
    }
  });

  // =====================================================================
  // STUDENTS DIRECTORY & EXCEL IMPORT
  // =====================================================================
  router.get('/sms/students', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      if (authUser.studentId) {
        const rows = await db
          .select({
            id: students.id,
            fullName: students.fullName,
            admissionNo: students.admissionNo,
            className: students.className,
            stream: students.stream,
            sex: students.sex,
            parentPhone: students.parentPhone,
            photoUrl: students.photoUrl,
            transcriptToken: students.transcriptToken,
          })
          .from(students)
          .where(and(eq(students.schoolId, schoolId), eq(students.id, authUser.studentId)));
        res.json({ students: rows });
        return;
      }

      const rows = await db
        .select({
          id: students.id,
          fullName: students.fullName,
          admissionNo: students.admissionNo,
          className: students.className,
          stream: students.stream,
          sex: students.sex,
          parentPhone: students.parentPhone,
          photoUrl: students.photoUrl,
          transcriptToken: students.transcriptToken,
        })
        .from(students)
        .where(eq(students.schoolId, schoolId))
        .orderBy(students.className, students.fullName);

      res.json({ students: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch students' });
    }
  });

  router.post('/sms/students', requireActiveSchool, requireSmsPermission('students'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const fullName = String(req.body?.fullName ?? '').trim();
      const admissionNo = String(req.body?.admissionNo ?? '').trim();
      const className = String(req.body?.className ?? '').trim();
      const stream = String(req.body?.stream ?? '').trim();
      const sex = String(req.body?.sex ?? 'Male').trim();
      const parentPhone = String(req.body?.parentPhone ?? '').trim();
      const photoUrl = String(req.body?.photoUrl ?? '').trim();
      const pin = String(req.body?.pin ?? '').trim();

      if (!fullName || !admissionNo || !className) {
        res.status(400).json({ error: 'Full name, admission number, and class are required.' });
        return;
      }

      const [created] = await db
        .insert(students)
        .values({
          schoolId,
          fullName,
          admissionNo,
          className,
          stream,
          sex,
          parentPhone,
          photoUrl,
          pinHash: pin ? hashSecret(pin) : null,
          transcriptToken: randAlphaNum(12),
        })
        .returning({
          id: students.id,
          fullName: students.fullName,
          admissionNo: students.admissionNo,
          className: students.className,
          stream: students.stream,
          sex: students.sex,
          parentPhone: students.parentPhone,
          photoUrl: students.photoUrl,
          transcriptToken: students.transcriptToken,
        });

      res.status(201).json({ student: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add student' });
    }
  });

  router.patch('/sms/students/:id', requireActiveSchool, requireSmsPermission('students'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const studentId = Number(req.params['id']);
      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (typeof req.body?.fullName === 'string' && req.body.fullName.trim()) updates['fullName'] = req.body.fullName.trim();
      if (typeof req.body?.admissionNo === 'string' && req.body.admissionNo.trim()) updates['admissionNo'] = req.body.admissionNo.trim();
      if (typeof req.body?.className === 'string' && req.body.className.trim()) updates['className'] = req.body.className.trim();
      if (typeof req.body?.stream === 'string') updates['stream'] = req.body.stream.trim();
      if (typeof req.body?.sex === 'string') updates['sex'] = req.body.sex.trim();
      if (typeof req.body?.parentPhone === 'string') updates['parentPhone'] = req.body.parentPhone.trim();
      if (typeof req.body?.photoUrl === 'string') updates['photoUrl'] = req.body.photoUrl.trim();
      if (typeof req.body?.pin === 'string' && req.body.pin.trim()) updates['pinHash'] = hashSecret(req.body.pin.trim());

      const [updated] = await db
        .update(students)
        .set(updates)
        .where(and(eq(students.id, studentId), eq(students.schoolId, schoolId)))
        .returning({
          id: students.id,
          fullName: students.fullName,
          admissionNo: students.admissionNo,
          className: students.className,
          stream: students.stream,
          sex: students.sex,
          parentPhone: students.parentPhone,
          photoUrl: students.photoUrl,
          transcriptToken: students.transcriptToken,
        });

      res.json({ student: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update student' });
    }
  });

  router.delete('/sms/students/:id', requireActiveSchool, requireSmsPermission('students'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(students).where(and(eq(students.id, Number(req.params['id'])), eq(students.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete student' });
    }
  });

  router.post('/sms/students/import', requireActiveSchool, requireSmsPermission('students'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const rows = Array.isArray(req.body?.rows) ? (req.body.rows as Array<Record<string, string>>) : [];
      const clsRows = await db.select().from(classes).where(eq(classes.schoolId, schoolId));
      const classArmMap = new Map<string, { className: string; stream: string }>();
      for (const c of clsRows) {
        const arms = (c.arms || '').split(',').map((a) => a.trim()).filter(Boolean);
        if (arms.length === 0) {
          classArmMap.set(normalizeHeaderKey(c.name), { className: c.name, stream: c.stream || '' });
        } else {
          for (const arm of arms) {
            const full = `${c.name} ${arm}`;
            classArmMap.set(normalizeHeaderKey(full), { className: full, stream: c.stream || '' });
          }
        }
      }

      const existing = await db.select().from(students).where(eq(students.schoolId, schoolId));
      let added = 0;
      let updated = 0;
      const errors: string[] = [];

      for (let i = 0; i < rows.length; i++) {
        const raw = rows[i];
        const norm: Record<string, string> = {};
        Object.keys(raw).forEach((k) => {
          norm[normalizeHeaderKey(k)] = String(raw[k] ?? '').trim();
        });
        const fullName = norm['name'] || norm['fullname'] || norm['studentname'] || '';
        const adm = norm['admissionno'] || norm['admno'] || norm['admission'] || norm['regno'] || '';
        const clsKey = normalizeHeaderKey(norm['class'] || norm['classarm'] || '');
        let matchedClass = classArmMap.get(clsKey);
        if (!matchedClass && clsKey) {
          for (const [k, v] of classArmMap.entries()) {
            if (k.includes(clsKey) || clsKey.includes(k)) {
              matchedClass = v;
              break;
            }
          }
        }
        if (!matchedClass && clsRows.length > 0) {
          const first = clsRows[0];
          const firstArm = (first.arms || 'A').split(',')[0].trim();
          matchedClass = { className: `${first.name} ${firstArm}`, stream: first.stream || '' };
        }
        const line = `Row ${i + 2}: `;
        if (!fullName && !adm) continue;
        if (!fullName) {
          errors.push(`${line}name is missing`);
          continue;
        }
        if (!adm) {
          errors.push(`${line}admission number is missing`);
          continue;
        }
        if (!matchedClass) {
          errors.push(`${line}class "${norm['class'] || ''}" was not found`);
          continue;
        }

        const sexRaw = norm['sex'] || norm['gender'] || '';
        const sex = /^f/i.test(sexRaw) ? 'Female' : 'Male';
        const stream = norm['stream'] || matchedClass.stream || '';
        const parentPhone = norm['parentphone'] || norm['parentnumber'] || norm['phone'] || norm['parent'] || '';
        const pin = norm['pin'] || '';
        const found = existing.find((x) => x.admissionNo.toLowerCase() === adm.toLowerCase());

        if (found) {
          await db
            .update(students)
            .set({
              fullName,
              className: matchedClass.className,
              stream,
              sex,
              parentPhone: parentPhone || found.parentPhone || '',
              ...(pin ? { pinHash: hashSecret(pin) } : {}),
              updatedAt: new Date(),
            })
            .where(eq(students.id, found.id));
          updated++;
        } else {
          await db.insert(students).values({
            schoolId,
            fullName,
            admissionNo: adm,
            className: matchedClass.className,
            stream,
            sex,
            parentPhone,
            pinHash: pin ? hashSecret(pin) : null,
            transcriptToken: randAlphaNum(12),
          });
          added++;
        }
      }

      res.json({ added, updated, errors });
    } catch (error) {
      console.error('POST /api/sms/students/import error:', error);
      res.status(500).json({ error: 'Student import failed' });
    }
  });

  router.post('/sms/students/:id/reset-transcript-token', requireActiveSchool, requireSmsPermission('results'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const studentId = Number(req.params['id']);
      const nextToken = randAlphaNum(12);
      const [updated] = await db
        .update(students)
        .set({ transcriptToken: nextToken, updatedAt: new Date() })
        .where(and(eq(students.id, studentId), eq(students.schoolId, schoolId)))
        .returning({ id: students.id, transcriptToken: students.transcriptToken });
      res.json({ student: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to rotate transcript barcode' });
    }
  });

  // Transfer Students Between Streams / Classes (e.g. Science <-> Arts <-> Commercial)
  router.post('/sms/students/transfer', requireActiveSchool, requireSmsPermission('students'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const rawIds = Array.isArray(req.body?.studentIds) ? req.body.studentIds : [];
      const studentIds: number[] = Array.from(
        new Set(rawIds.map((id: unknown) => Number(id)).filter((id: number) => Number.isInteger(id) && id > 0)),
      );
      const targetStream = String(req.body?.targetStream ?? '').trim().slice(0, 40);
      const targetClassName =
        typeof req.body?.targetClassName === 'string' ? req.body.targetClassName.trim().slice(0, 80) : '';
      const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : '';

      if (studentIds.length === 0) {
        res.status(400).json({ error: 'Select at least one student to transfer.' });
        return;
      }
      if (!targetStream && !targetClassName) {
        res.status(400).json({ error: 'Specify a target stream or class arm.' });
        return;
      }

      const existingRows = await db
        .select()
        .from(students)
        .where(and(eq(students.schoolId, schoolId), inArray(students.id, studentIds)));

      if (existingRows.length === 0) {
        res.status(404).json({ error: 'No matching students found in this school.' });
        return;
      }

      if (authUser.smsRole === 'Form Master' && authUser.formClassName) {
        const outOfScope = existingRows.some((s) => s.className !== authUser.formClassName);
        if (outOfScope) {
          res.status(403).json({ error: 'Form Masters can only transfer students within their assigned class.' });
          return;
        }
      }

      const updates: Record<string, unknown> = { updatedAt: new Date() };
      if (targetStream) updates['stream'] = targetStream;
      if (targetClassName) updates['className'] = targetClassName;

      const updatedRows = await db
        .update(students)
        .set(updates)
        .where(and(eq(students.schoolId, schoolId), inArray(students.id, studentIds)))
        .returning({
          id: students.id,
          fullName: students.fullName,
          admissionNo: students.admissionNo,
          className: students.className,
          stream: students.stream,
          sex: students.sex,
          parentPhone: students.parentPhone,
          photoUrl: students.photoUrl,
          transcriptToken: students.transcriptToken,
        });

      await logAudit({
        schoolId,
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'STUDENT_STREAM_TRANSFER',
        entityType: 'student',
        entityId: studentIds.join(','),
        details: {
          count: updatedRows.length,
          targetStream: targetStream || '(unchanged)',
          targetClassName: targetClassName || '(unchanged)',
          reason: reason || null,
          transfers: existingRows.map((s) => ({
            id: s.id,
            admissionNo: s.admissionNo,
            fromClass: s.className,
            fromStream: s.stream || '',
          })),
        },
      });

      res.json({ updatedCount: updatedRows.length, students: updatedRows });
    } catch (error) {
      console.error('POST /api/sms/students/transfer error:', error);
      res.status(500).json({ error: 'Failed to transfer student(s)' });
    }
  });

  // Admin Batch Annual Class Promotion (Cumulative Results -> Next Class)
  router.post('/sms/students/promote', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const rawMoves = Array.isArray(req.body?.moves) ? req.body.moves : [];
      const sessionName = typeof req.body?.sessionName === 'string' ? req.body.sessionName.trim().slice(0, 40) : '';

      const cleanMoves: Array<{ studentId: number; targetClassName: string }> = [];
      for (const m of rawMoves) {
        if (!m || typeof m !== 'object') continue;
        const sid = Number((m as Record<string, unknown>)['studentId']);
        const cls = String((m as Record<string, unknown>)['targetClassName'] ?? '').trim().slice(0, 80);
        if (Number.isInteger(sid) && sid > 0 && cls) {
          cleanMoves.push({ studentId: sid, targetClassName: cls });
        }
      }

      if (cleanMoves.length === 0) {
        res.status(400).json({ error: 'No valid student promotion moves supplied.' });
        return;
      }

      let promotedCount = 0;
      for (const move of cleanMoves) {
        const updated = await db
          .update(students)
          .set({ className: move.targetClassName, updatedAt: new Date() })
          .where(and(eq(students.id, move.studentId), eq(students.schoolId, schoolId)))
          .returning({ id: students.id });
        if (updated.length > 0) promotedCount += 1;
      }

      await logAudit({
        schoolId,
        userId: authUser.id,
        userEmail: authUser.email,
        action: 'STUDENT_ANNUAL_PROMOTION',
        entityType: 'student',
        entityId: String(promotedCount),
        details: { sessionName, promotedCount, sample: cleanMoves.slice(0, 15) },
      });

      res.json({ promotedCount });
    } catch (error) {
      console.error('POST /api/sms/students/promote error:', error);
      res.status(500).json({ error: 'Failed to promote students' });
    }
  });

  // =====================================================================
  // BROADSHEET RESULTS & DOMAINS
  // =====================================================================
  router.get('/sms/results', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const sessionName = typeof req.query['session'] === 'string' ? req.query['session'] : '';
      const termName = typeof req.query['term'] === 'string' ? req.query['term'] : '';

      const conditions = [eq(studentResults.schoolId, schoolId)];
      if (authUser.studentId) {
        conditions.push(eq(studentResults.studentId, authUser.studentId));
      }
      if (sessionName) conditions.push(eq(studentResults.sessionName, sessionName));
      if (termName) conditions.push(eq(studentResults.termName, termName));

      const rows = await db.select().from(studentResults).where(and(...conditions));
      res.json({ results: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to fetch results' });
    }
  });

  router.put('/sms/results/cell', requireActiveSchool, requireSmsPermission('scores'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const studentId = Number(req.body?.studentId);
      const subjectName = String(req.body?.subjectName ?? '').trim();
      const sessionName = String(req.body?.sessionName ?? '').trim();
      const termName = String(req.body?.termName ?? '').trim();
      const caScore = req.body?.caScore === null || req.body?.caScore === '' ? null : Number(req.body?.caScore);
      const examScore = req.body?.examScore === null || req.body?.examScore === '' ? null : Number(req.body?.examScore);

      const [st] = await db
        .select()
        .from(students)
        .where(and(eq(students.id, studentId), eq(students.schoolId, schoolId)))
        .limit(1);

      if (!st) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }
      if (authUser.smsRole === 'Form Master' && authUser.formClassName && st.className !== authUser.formClassName) {
        res.status(403).json({ error: 'Form Masters can only enter scores for their assigned class.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(studentResults)
        .where(
          and(
            eq(studentResults.schoolId, schoolId),
            eq(studentResults.studentId, studentId),
            eq(studentResults.subjectName, subjectName),
            eq(studentResults.sessionName, sessionName),
            eq(studentResults.termName, termName),
          ),
        )
        .limit(1);

      if (caScore === null && examScore === null) {
        if (existing) await db.delete(studentResults).where(eq(studentResults.id, existing.id));
        res.json({ result: null });
        return;
      }

      if (existing) {
        const [updated] = await db
          .update(studentResults)
          .set({ caScore, examScore, updatedByUserId: authUser.id || null, updatedAt: new Date() })
          .where(eq(studentResults.id, existing.id))
          .returning();
        res.json({ result: updated });
      } else {
        const [inserted] = await db
          .insert(studentResults)
          .values({
            schoolId,
            studentId,
            subjectName,
            sessionName,
            termName,
            caScore,
            examScore,
            updatedByUserId: authUser.id || null,
          })
          .returning();
        res.json({ result: inserted });
      }
    } catch (error) {
      res.status(500).json({ error: 'Failed to save score' });
    }
  });

  router.post('/sms/results/import', requireActiveSchool, requireSmsPermission('scores'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { className, sessionName, termName, rows } = req.body ?? {};
      if (authUser.smsRole === 'Form Master' && authUser.formClassName && className !== authUser.formClassName) {
        res.status(403).json({ error: 'Form Masters can only import scores for their assigned class.' });
        return;
      }

      const [school] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      const caMax = Number(school?.smsProfile?.caMax) || 40;
      const exMax = Number(school?.smsProfile?.exMax) || 60;

      const classStudents = await db
        .select()
        .from(students)
        .where(and(eq(students.schoolId, schoolId), eq(students.className, String(className))));
      const schoolSubjects = await db.select().from(subjects).where(eq(subjects.schoolId, schoolId));

      let savedScores = 0;
      let matchedStudents = 0;
      const errors: string[] = [];

      for (let i = 0; i < (Array.isArray(rows) ? rows.length : 0); i++) {
        const raw = rows[i] as Record<string, string>;
        const norm: Record<string, string> = {};
        Object.keys(raw).forEach((k) => {
          norm[normalizeHeaderKey(k)] = String(raw[k] ?? '').trim();
        });
        const adm = norm['admissionno'] || norm['admno'] || norm['admission'] || norm['regno'] || '';
        const admTrim = adm.trim().toLowerCase();
        let st = classStudents.find((s) => s.admissionNo.trim().toLowerCase() === admTrim);
        if (!st && norm['name']) {
          const nameNorm = norm['name'].trim().toLowerCase();
          st = classStudents.find((s) => s.fullName.trim().toLowerCase() === nameNorm);
        }
        const line = `Row ${i + 2}: `;
        if (!adm && !norm['name']) continue;
        if (!st) {
          errors.push(`${line}student "${adm || norm['name']}" not found in ${className}`);
          continue;
        }

        let any = false;
        for (const sj of schoolSubjects) {
          const sjKey = normalizeHeaderKey(sj.name);
          const caVal =
            norm[normalizeHeaderKey(`${sj.name} CA`)] ??
            norm[normalizeHeaderKey(`${sj.name}CA`)] ??
            norm[normalizeHeaderKey(`${sjKey}ca`)] ??
            norm[normalizeHeaderKey('ca')];
          const exVal =
            norm[normalizeHeaderKey(`${sj.name} Exam`)] ??
            norm[normalizeHeaderKey(`${sj.name}Exam`)] ??
            norm[normalizeHeaderKey(`${sjKey}exam`)] ??
            norm[normalizeHeaderKey('exam')] ??
            norm[normalizeHeaderKey('test')];
          if ((caVal === undefined || caVal === '') && (exVal === undefined || exVal === '')) continue;

          const caNum = caVal !== undefined && caVal !== '' ? Number(caVal) : null;
          const exNum = exVal !== undefined && exVal !== '' ? Number(exVal) : null;
          if ((caNum !== null && (Number.isNaN(caNum) || caNum < 0)) || (exNum !== null && (Number.isNaN(exNum) || exNum < 0))) {
            errors.push(`${line}${sj.name} has invalid score`);
            continue;
          }

          const finalCa = caNum !== null ? Math.min(caNum, caMax) : null;
          const finalEx = exNum !== null ? Math.min(exNum, exMax) : null;

          const [existing] = await db
            .select()
            .from(studentResults)
            .where(
              and(
                eq(studentResults.schoolId, schoolId),
                eq(studentResults.studentId, st.id),
                eq(studentResults.subjectName, sj.name),
                eq(studentResults.sessionName, String(sessionName)),
                eq(studentResults.termName, String(termName)),
              ),
            )
            .limit(1);

          if (existing) {
            await db
              .update(studentResults)
              .set({
                caScore: finalCa ?? existing.caScore,
                examScore: finalEx ?? existing.examScore,
                updatedByUserId: authUser.id || null,
                updatedAt: new Date(),
              })
              .where(eq(studentResults.id, existing.id));
          } else {
            await db.insert(studentResults).values({
              schoolId,
              studentId: st.id,
              subjectName: sj.name,
              sessionName: String(sessionName),
              termName: String(termName),
              caScore: finalCa,
              examScore: finalEx,
              updatedByUserId: authUser.id || null,
            });
          }
          savedScores++;
          any = true;
        }
        if (any) matchedStudents++;
      }

      res.json({ savedScores, matchedStudents, errors });
    } catch (error) {
      res.status(500).json({ error: 'Score import failed' });
    }
  });

  // Domains
  router.get('/sms/domains', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const sessionName = typeof req.query['session'] === 'string' ? req.query['session'] : '';
      const termName = typeof req.query['term'] === 'string' ? req.query['term'] : '';
      const cond = [eq(studentDomains.schoolId, schoolId)];
      if (authUser.studentId) cond.push(eq(studentDomains.studentId, authUser.studentId));
      if (sessionName) cond.push(eq(studentDomains.sessionName, sessionName));
      if (termName) cond.push(eq(studentDomains.termName, termName));
      const rows = await db.select().from(studentDomains).where(and(...cond));
      res.json({ domains: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load domain ratings' });
    }
  });

  router.put('/sms/domains', requireActiveSchool, requireSmsPermission('domains'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const studentId = Number(req.body?.studentId);
      const sessionName = String(req.body?.sessionName ?? '');
      const termName = String(req.body?.termName ?? '');

      const [st] = await db
        .select()
        .from(students)
        .where(and(eq(students.id, studentId), eq(students.schoolId, schoolId)))
        .limit(1);
      if (!st) {
        res.status(404).json({ error: 'Student not found' });
        return;
      }
      if (authUser.smsRole === 'Form Master' && authUser.formClassName && st.className !== authUser.formClassName) {
        res.status(403).json({ error: 'Form Masters can only rate students in their assigned class.' });
        return;
      }

      const [existing] = await db
        .select()
        .from(studentDomains)
        .where(
          and(
            eq(studentDomains.schoolId, schoolId),
            eq(studentDomains.studentId, studentId),
            eq(studentDomains.sessionName, sessionName),
            eq(studentDomains.termName, termName),
          ),
        )
        .limit(1);

      const affective = (req.body?.affective ?? existing?.affective ?? {}) as Record<string, number>;
      const psychomotor = (req.body?.psychomotor ?? existing?.psychomotor ?? {}) as Record<string, number>;
      const formMasterComment =
        req.body?.formMasterComment !== undefined
          ? String(req.body.formMasterComment)
          : existing?.formMasterComment ?? '';

      if (existing) {
        const [updated] = await db
          .update(studentDomains)
          .set({ affective, psychomotor, formMasterComment, updatedAt: new Date() })
          .where(eq(studentDomains.id, existing.id))
          .returning();
        res.json({ domain: updated });
      } else {
        const [inserted] = await db
          .insert(studentDomains)
          .values({ schoolId, studentId, sessionName, termName, affective, psychomotor, formMasterComment })
          .returning();
        res.json({ domain: inserted });
      }
    } catch (error) {
      res.status(500).json({ error: 'Failed to save domain ratings' });
    }
  });

  router.post('/sms/domains/import', requireActiveSchool, requireSmsPermission('domains'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { className, sessionName, termName, rows } = req.body ?? {};
      if (authUser.smsRole === 'Form Master' && authUser.formClassName && className !== authUser.formClassName) {
        res.status(403).json({ error: 'Form Masters can only import domain ratings for their assigned class.' });
        return;
      }

      const [school] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      const parsedAff = (school?.smsProfile?.affTraits || '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
      const parsedPsy = (school?.smsProfile?.psyTraits || '').split(/[,\n]/).map((x) => x.trim()).filter(Boolean);
      const affTraits = parsedAff.length ? parsedAff : DEFAULT_AFFECTIVE_TRAITS;
      const psyTraits = parsedPsy.length ? parsedPsy : DEFAULT_PSYCHOMOTOR_TRAITS;

      const classStudents = await db
        .select()
        .from(students)
        .where(and(eq(students.schoolId, schoolId), eq(students.className, String(className))));

      const list = Array.isArray(rows) ? (rows as Array<Record<string, unknown>>) : [];
      let matched = 0;
      const errors: string[] = [];

      for (let i = 0; i < list.length; i++) {
        const raw = list[i];
        const norm: Record<string, string> = {};
        Object.keys(raw).forEach((k) => {
          norm[normalizeHeaderKey(k)] = String(raw[k] ?? '').trim();
        });
        const adm = norm['admissionno'] || norm['admno'] || norm['admission'] || norm['regno'] || '';
        const name = norm['name'] || norm['fullname'] || norm['studentname'] || '';
        if (!adm && !name) continue;
        const st =
          (adm ? classStudents.find((s) => s.admissionNo.toLowerCase() === adm.toLowerCase()) : undefined) ||
          (name ? classStudents.find((s) => s.fullName.toLowerCase() === name.toLowerCase()) : undefined);
        if (!st) {
          errors.push(`Row ${i + 2}: Student "${adm || name}" not found in ${className}`);
          continue;
        }

        const [existing] = await db
          .select()
          .from(studentDomains)
          .where(
            and(
              eq(studentDomains.schoolId, schoolId),
              eq(studentDomains.studentId, st.id),
              eq(studentDomains.sessionName, String(sessionName)),
              eq(studentDomains.termName, String(termName)),
            ),
          )
          .limit(1);

        const affective: Record<string, number> = { ...(existing?.affective || {}) };
        const psychomotor: Record<string, number> = { ...(existing?.psychomotor || {}) };

        for (const t of affTraits) {
          const v = norm[normalizeHeaderKey(t)];
          if (v !== undefined && v !== '') {
            const n = Number(v);
            if (!Number.isNaN(n) && n >= 1 && n <= 5) affective[t] = Math.round(n);
          }
        }
        for (const t of psyTraits) {
          const v = norm[normalizeHeaderKey(t)];
          if (v !== undefined && v !== '') {
            const n = Number(v);
            if (!Number.isNaN(n) && n >= 1 && n <= 5) psychomotor[t] = Math.round(n);
          }
        }

        const commentRaw = norm['formmastercomment'] || norm['comment'] || norm['remark'] || '';
        const formMasterComment = commentRaw || existing?.formMasterComment || '';

        if (existing) {
          await db
            .update(studentDomains)
            .set({ affective, psychomotor, formMasterComment, updatedAt: new Date() })
            .where(eq(studentDomains.id, existing.id));
        } else {
          await db.insert(studentDomains).values({
            schoolId,
            studentId: st.id,
            sessionName: String(sessionName),
            termName: String(termName),
            affective,
            psychomotor,
            formMasterComment,
          });
        }
        matched++;
      }

      res.json({ matched, errors });
    } catch (error) {
      res.status(500).json({ error: 'Failed to import domain ratings' });
    }
  });

  // =====================================================================
  // ATTENDANCE & TEACHER QR SCANS
  // =====================================================================
  router.get('/sms/attendance', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const sessionName = typeof req.query['session'] === 'string' ? req.query['session'] : '';
      const termName = typeof req.query['term'] === 'string' ? req.query['term'] : '';
      const dateStr = typeof req.query['date'] === 'string' ? req.query['date'] : todayIso();

      const cond = [eq(studentAttendance.schoolId, schoolId)];
      if (authUser.studentId) cond.push(eq(studentAttendance.studentId, authUser.studentId));
      if (sessionName) cond.push(eq(studentAttendance.sessionName, sessionName));
      if (termName) cond.push(eq(studentAttendance.termName, termName));

      const [records, teacherScans] = await Promise.all([
        db.select().from(studentAttendance).where(and(...cond)),
        authUser.studentId
          ? Promise.resolve([])
          : db
              .select()
              .from(teacherAttendanceScans)
              .where(and(eq(teacherAttendanceScans.schoolId, schoolId), eq(teacherAttendanceScans.dateStr, dateStr)))
              .orderBy(desc(teacherAttendanceScans.createdAt)),
      ]);

      res.json({ attendance: records, teacherScans });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load attendance' });
    }
  });

  router.put('/sms/attendance/mark', requireActiveSchool, requireSmsPermission('attend'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { sessionName, termName, dateStr, items } = req.body ?? {};
      const list = Array.isArray(items) ? (items as Array<{ studentId: number; status: string }>) : [];
      for (const item of list) {
        if (!['P', 'A', 'L'].includes(item.status)) continue;
        const [existing] = await db
          .select()
          .from(studentAttendance)
          .where(
            and(
              eq(studentAttendance.schoolId, schoolId),
              eq(studentAttendance.studentId, Number(item.studentId)),
              eq(studentAttendance.dateStr, String(dateStr)),
            ),
          )
          .limit(1);
        if (existing) {
          await db
            .update(studentAttendance)
            .set({ status: item.status, sessionName: String(sessionName), termName: String(termName), updatedAt: new Date() })
            .where(eq(studentAttendance.id, existing.id));
        } else {
          await db.insert(studentAttendance).values({
            schoolId,
            studentId: Number(item.studentId),
            sessionName: String(sessionName),
            termName: String(termName),
            dateStr: String(dateStr),
            status: item.status,
            markedByUserId: authUser.id || null,
          });
        }
      }
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to mark attendance' });
    }
  });

  router.post('/sms/attendance/scan', requireActiveSchool, requireSmsPermission('attend'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const rawCode = String(req.body?.code ?? '').trim();
      const requestedStatus = req.body?.status === 'L' ? 'L' : 'P';
      const dateStr = String(req.body?.dateStr ?? todayIso()).trim() || todayIso();
      const expectedClass = typeof req.body?.expectedClass === 'string' ? req.body.expectedClass.trim() : '';

      if (!rawCode) {
        res.status(400).json({ error: 'Please scan or enter a Student ID barcode or Admission No.' });
        return;
      }

      // Extract transcript token if URL scanned, or admission number if prefixed
      let extractedToken = '';
      let extractedAdm = rawCode;

      if (/transcript=/i.test(rawCode)) {
        try {
          const parsedUrl = new URL(rawCode.startsWith('http') ? rawCode : `https://local.invalid/${rawCode}`);
          extractedToken = (parsedUrl.searchParams.get('transcript') || '').trim();
          const admParam = (parsedUrl.searchParams.get('adm') || '').trim();
          if (admParam) extractedAdm = admParam;
        } catch {
          const m = rawCode.match(/transcript=([^&\s]+)/i);
          if (m?.[1]) extractedToken = decodeURIComponent(m[1]).trim();
        }
      }

      if (/^(STU|SMS-STU|ATT|ID):/i.test(extractedAdm)) {
        extractedAdm = extractedAdm.replace(/^(STU|SMS-STU|ATT|ID):/i, '').trim();
      }
      if (extractedAdm.includes('|')) {
        const parts = extractedAdm.split('|').map((x) => x.trim());
        extractedAdm = parts[0] || extractedAdm;
        if (!extractedToken && parts[1]) extractedToken = parts[1];
      }

      const schoolStudents = await db
        .select({
          id: students.id,
          fullName: students.fullName,
          admissionNo: students.admissionNo,
          className: students.className,
          stream: students.stream,
          sex: students.sex,
          photoUrl: students.photoUrl,
          transcriptToken: students.transcriptToken,
        })
        .from(students)
        .where(eq(students.schoolId, schoolId));

      const matched = schoolStudents.find((s) => {
        if (extractedToken && s.transcriptToken && s.transcriptToken.toLowerCase() === extractedToken.toLowerCase()) {
          return true;
        }
        if (s.transcriptToken && s.transcriptToken.toLowerCase() === rawCode.toLowerCase()) {
          return true;
        }
        return s.admissionNo.toLowerCase() === extractedAdm.toLowerCase();
      });

      if (!matched) {
        res.status(404).json({ error: `No enrolled student matched "${rawCode}".` });
        return;
      }

      if (authUser.smsRole === 'Form Master' && authUser.formClassName && matched.className !== authUser.formClassName) {
        res.status(403).json({
          error: `Form Masters can only scan students in ${authUser.formClassName}. ${matched.fullName} is in ${matched.className}.`,
        });
        return;
      }

      if (expectedClass && matched.className !== expectedClass) {
        res.status(400).json({
          error: `${matched.fullName} (${matched.admissionNo}) belongs to ${matched.className}, not ${expectedClass}. Switch to Any Class or select ${matched.className}.`,
        });
        return;
      }

      let sessionName = typeof req.body?.sessionName === 'string' ? req.body.sessionName.trim() : '';
      let termName = typeof req.body?.termName === 'string' ? req.body.termName.trim() : '';
      if (!sessionName) {
        const [sch] = await db.select({ currentSession: schools.currentSession }).from(schools).where(eq(schools.id, schoolId)).limit(1);
        sessionName = sch?.currentSession || '2025/2026';
      }
      if (!termName) {
        const [tm] = await db.select({ name: schoolTerms.name }).from(schoolTerms).where(eq(schoolTerms.schoolId, schoolId)).limit(1);
        termName = tm?.name || 'First Term';
      }

      const [existing] = await db
        .select()
        .from(studentAttendance)
        .where(
          and(
            eq(studentAttendance.schoolId, schoolId),
            eq(studentAttendance.studentId, matched.id),
            eq(studentAttendance.dateStr, dateStr),
          ),
        )
        .limit(1);

      let savedRecord;
      let alreadyMarked = false;
      if (existing) {
        alreadyMarked = existing.status === requestedStatus;
        const [updated] = await db
          .update(studentAttendance)
          .set({
            status: requestedStatus,
            sessionName,
            termName,
            markedByUserId: authUser.id || null,
            updatedAt: new Date(),
          })
          .where(eq(studentAttendance.id, existing.id))
          .returning();
        savedRecord = updated;
      } else {
        const [inserted] = await db
          .insert(studentAttendance)
          .values({
            schoolId,
            studentId: matched.id,
            sessionName,
            termName,
            dateStr,
            status: requestedStatus,
            markedByUserId: authUser.id || null,
          })
          .returning();
        savedRecord = inserted;
      }

      res.json({
        ok: true,
        alreadyMarked,
        attendance: savedRecord,
        student: matched,
        scannedAt: nowTimeStr(),
      });
    } catch (error) {
      res.status(500).json({ error: 'Failed to record ID barcode attendance scan' });
    }
  });

  router.get('/sms/teacher-scans/mine', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.id || authUser.studentId) {
        res.json({ scans: [] });
        return;
      }
      const rows = await db
        .select()
        .from(teacherAttendanceScans)
        .where(and(eq(teacherAttendanceScans.schoolId, authUser.activeSchoolId!), eq(teacherAttendanceScans.userId, authUser.id)))
        .orderBy(desc(teacherAttendanceScans.createdAt))
        .limit(20);
      res.json({ scans: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load scans' });
    }
  });

  router.post('/sms/teacher-scans', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.id || authUser.studentId) {
        res.status(403).json({ error: 'Only staff can scan classroom barcodes.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const rawCode = String(req.body?.code ?? '').trim().toUpperCase().replace(/^SMS:/, '');
      const localTime = String(req.body?.localTime ?? nowTimeStr());
      const localDate = String(req.body?.localDate ?? todayIso());

      const [qrRow] = await db
        .select()
        .from(classQrCodes)
        .where(and(eq(classQrCodes.schoolId, schoolId), eq(classQrCodes.code, rawCode)))
        .limit(1);
      if (!qrRow) {
        res.status(404).json({ error: 'Unknown class code. Please scan a class barcode printed from this school.' });
        return;
      }

      const periods = await db.select().from(lessonPeriods).where(eq(lessonPeriods.schoolId, schoolId));
      if (periods.length === 0) {
        res.status(400).json({ error: 'No lesson periods have been set up yet.' });
        return;
      }
      const activePeriod = periods.find((p) => p.startTime <= localTime && localTime < p.endTime);
      if (!activePeriod) {
        res.status(400).json({ error: `No lesson period is running now (${localTime}). Scan during a scheduled period.` });
        return;
      }

      const periodScans = await db
        .select()
        .from(teacherAttendanceScans)
        .where(
          and(
            eq(teacherAttendanceScans.schoolId, schoolId),
            eq(teacherAttendanceScans.dateStr, localDate),
            eq(teacherAttendanceScans.periodId, activePeriod.id),
          ),
        );

      const ownSameClass = periodScans.find((s) => s.userId === authUser.id && s.className === qrRow.className);
      if (ownSameClass) {
        res.json({
          scan: ownSameClass,
          message: `You are already checked in to ${qrRow.className} for ${activePeriod.name} until ${activePeriod.endTime}.`,
        });
        return;
      }

      const otherTeacher = periodScans.find((s) => s.className === qrRow.className && s.userId !== authUser.id);
      if (otherTeacher) {
        res.status(409).json({
          error: `${qrRow.className} is already taken by ${otherTeacher.teacherName} for ${activePeriod.name} (until ${activePeriod.endTime}).`,
        });
        return;
      }

      const ownOtherClass = periodScans.find((s) => s.userId === authUser.id);
      if (ownOtherClass) {
        res.status(409).json({
          error: `You are already checked in to ${ownOtherClass.className} for ${activePeriod.name} until ${activePeriod.endTime}.`,
        });
        return;
      }

      const [school] = await db.select({ currentSession: schools.currentSession }).from(schools).where(eq(schools.id, schoolId)).limit(1);
      const [created] = await db
        .insert(teacherAttendanceScans)
        .values({
          schoolId,
          userId: authUser.id,
          teacherName: authUser.displayName || authUser.email,
          className: qrRow.className,
          periodId: activePeriod.id,
          periodName: activePeriod.name,
          periodEnd: activePeriod.endTime,
          dateStr: localDate,
          scanTime: localTime,
          sessionName: school?.currentSession || '2025/2026',
        })
        .returning();

      res.status(201).json({
        scan: created,
        message: `Checked in to ${qrRow.className} for ${activePeriod.name} until ${activePeriod.endTime}.`,
      });
    } catch (error) {
      res.status(500).json({ error: 'Failed to process barcode scan' });
    }
  });

  // =====================================================================
  // PAYMENTS / RECEIPTS
  // =====================================================================
  router.get('/sms/payments', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const cond = [eq(payments.schoolId, schoolId)];
      if (authUser.studentId) cond.push(eq(payments.studentId, authUser.studentId));
      const rows = await db.select().from(payments).where(and(...cond)).orderBy(desc(payments.id));
      res.json({ payments: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load payments' });
    }
  });

  router.post('/sms/payments', requireActiveSchool, requireSmsPermission('fees'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const studentId = Number(req.body?.studentId);
      const itemName = String(req.body?.itemName ?? '').trim();
      const amount = Number(req.body?.amount) || 0;
      if (!studentId || !itemName) {
        res.status(400).json({ error: 'Student and fee item are required' });
        return;
      }
      const [created] = await db
        .insert(payments)
        .values({
          schoolId,
          studentId,
          receiptNo: `RC${Date.now().toString().slice(-6)}`,
          itemName,
          amount,
          paidDate: todayIso(),
          recordedByUserId: authUser.id || null,
        })
        .returning();
      res.status(201).json({ payment: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to record payment' });
    }
  });

  // =====================================================================
  // TEACHING TOOLS (Subjects, Scheme, Lesson Plans, AI Qs, CBT, Supervision)
  // =====================================================================
  router.get('/sms/teaching/subjects', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const scopeAll = req.query['all'] === '1';
      const rows =
        scopeAll || !authUser.id || authUser.studentId
          ? await db.select().from(teacherSubjects).where(eq(teacherSubjects.schoolId, schoolId))
          : await db
              .select()
              .from(teacherSubjects)
              .where(and(eq(teacherSubjects.schoolId, schoolId), eq(teacherSubjects.userId, authUser.id)));
      res.json({ teacherSubjects: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load teaching subjects' });
    }
  });

  router.post('/sms/teaching/subjects', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const subjectName = String(req.body?.subjectName ?? '').trim();
      const className = String(req.body?.className ?? '').trim();
      if (!subjectName || !className) {
        res.status(400).json({ error: 'Subject and class are required.' });
        return;
      }
      const [dup] = await db
        .select()
        .from(teacherSubjects)
        .where(
          and(
            eq(teacherSubjects.schoolId, schoolId),
            eq(teacherSubjects.userId, authUser.id),
            ilike(teacherSubjects.subjectName, subjectName),
            eq(teacherSubjects.className, className),
          ),
        )
        .limit(1);
      if (dup) {
        res.status(409).json({ error: 'This teaching subject and class is already added.' });
        return;
      }
      const [created] = await db
        .insert(teacherSubjects)
        .values({ schoolId, userId: authUser.id, subjectName, className })
        .returning();
      res.status(201).json({ teacherSubject: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add teaching subject' });
    }
  });

  router.delete('/sms/teaching/subjects/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      await db
        .delete(teacherSubjects)
        .where(
          and(
            eq(teacherSubjects.id, Number(req.params['id'])),
            eq(teacherSubjects.schoolId, authUser.activeSchoolId!),
            eq(teacherSubjects.userId, authUser.id),
          ),
        );
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to remove teaching subject' });
    }
  });

  // Scheme of Work + Load from Curriculum DB
  router.get('/sms/teaching/scheme', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const tsId = Number(req.query['teacherSubjectId']);
      const termName = typeof req.query['term'] === 'string' ? req.query['term'] : '';
      const cond = [eq(schemesOfWork.schoolId, schoolId)];
      if (tsId) cond.push(eq(schemesOfWork.teacherSubjectId, tsId));
      if (termName) cond.push(eq(schemesOfWork.termName, termName));
      const rows = await db.select().from(schemesOfWork).where(and(...cond)).orderBy(schemesOfWork.weekNumber);
      res.json({ scheme: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load scheme of work' });
    }
  });

  router.post('/sms/teaching/scheme', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const teacherSubjectId = Number(req.body?.teacherSubjectId);
      const termName = String(req.body?.termName ?? '').trim();
      const weekNumber = Number(req.body?.weekNumber);
      const topic = String(req.body?.topic ?? '').trim();
      const objectives = String(req.body?.objectives ?? '').trim();
      if (!teacherSubjectId || !termName || !weekNumber || !topic) {
        res.status(400).json({ error: 'Subject, term, week number, and topic are required.' });
        return;
      }
      const [created] = await db
        .insert(schemesOfWork)
        .values({ schoolId, userId: authUser.id, teacherSubjectId, termName, weekNumber, topic, objectives })
        .returning();
      res.status(201).json({ item: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add week to scheme' });
    }
  });

  router.post('/sms/teaching/scheme/load-curriculum', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const teacherSubjectId = Number(req.body?.teacherSubjectId);
      const termName = String(req.body?.termName ?? 'First Term').trim();

      const [ts] = await db
        .select()
        .from(teacherSubjects)
        .where(and(eq(teacherSubjects.id, teacherSubjectId), eq(teacherSubjects.schoolId, schoolId)))
        .limit(1);
      if (!ts) {
        res.status(404).json({ error: 'Teaching subject not found' });
        return;
      }

      // Match class base name (e.g. "JSS1 A" -> "JSS1", "SS 2 Science" -> "SS2")
      const normalizedClass = ts.className.toUpperCase().replace(/\s+/g, '');
      const levelMatch = normalizedClass.match(/(JSS[1-3]|SS[1-3])/);
      const targetLevel = levelMatch ? levelMatch[1] : ts.className;

      const schoolClasses = await db.select().from(classes).where(eq(classes.schoolId, schoolId));
      const matchedClass = schoolClasses.find((c) => c.name.toUpperCase().replace(/\s+/g, '') === targetLevel);
      const schoolSubs = await db.select().from(subjects).where(eq(subjects.schoolId, schoolId));
      const matchedSub = schoolSubs.find((s) => s.name.toLowerCase() === ts.subjectName.toLowerCase());

      let loadedCount = 0;
      if (matchedClass && matchedSub) {
        const topics = await db
          .select()
          .from(curriculumTopics)
          .where(
            and(
              eq(curriculumTopics.schoolId, schoolId),
              eq(curriculumTopics.classId, matchedClass.id),
              eq(curriculumTopics.subjectId, matchedSub.id),
              eq(curriculumTopics.term, termName),
            ),
          )
          .orderBy(curriculumTopics.weekNumber);

        const existingWeeks = await db
          .select()
          .from(schemesOfWork)
          .where(
            and(
              eq(schemesOfWork.schoolId, schoolId),
              eq(schemesOfWork.teacherSubjectId, teacherSubjectId),
              eq(schemesOfWork.termName, termName),
            ),
          );
        const haveWeeks = new Set(existingWeeks.map((w) => w.weekNumber));

        for (const tp of topics) {
          const wk = tp.weekNumber || 1;
          if (haveWeeks.has(wk)) continue;
          haveWeeks.add(wk);
          await db.insert(schemesOfWork).values({
            schoolId,
            userId: authUser.id,
            teacherSubjectId,
            termName,
            weekNumber: wk,
            topic: tp.topicTitle,
            objectives: [tp.learningObjectives, tp.contentBreakdown].filter(Boolean).join('\n'),
          });
          loadedCount++;
        }
      }

      res.json({ loadedCount });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load curriculum weeks' });
    }
  });

  router.delete('/sms/teaching/scheme/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(schemesOfWork).where(and(eq(schemesOfWork.id, Number(req.params['id'])), eq(schemesOfWork.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete scheme item' });
    }
  });

  // Lesson Plans & Notes
  router.get('/sms/teaching/lesson-plans', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const scopeUserId = req.query['userId'] ? Number(req.query['userId']) : authUser.id;
      if (scopeUserId !== authUser.id && !hasPerm(req, 'supervise')) {
        res.status(403).json({ error: 'Supervision permission required.' });
        return;
      }
      const rows = await db
        .select()
        .from(lessonPlans)
        .where(and(eq(lessonPlans.schoolId, schoolId), eq(lessonPlans.userId, scopeUserId)))
        .orderBy(desc(lessonPlans.updatedAt));
      res.json({ lessonPlans: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load lesson plans' });
    }
  });

  router.post('/sms/teaching/lesson-plans', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { id, teacherSubjectId, termName, weekNumber, fields } = req.body ?? {};
      if (!teacherSubjectId || !fields || !fields.topic) {
        res.status(400).json({ error: 'Teaching subject and lesson topic are required.' });
        return;
      }
      if (id) {
        const [updated] = await db
          .update(lessonPlans)
          .set({
            teacherSubjectId: Number(teacherSubjectId),
            termName: String(termName ?? ''),
            weekNumber: weekNumber ? Number(weekNumber) : null,
            fields: fields as LessonPlanFields,
            updatedAt: new Date(),
          })
          .where(and(eq(lessonPlans.id, Number(id)), eq(lessonPlans.schoolId, schoolId), eq(lessonPlans.userId, authUser.id)))
          .returning();
        res.json({ lessonPlan: updated });
      } else {
        const [created] = await db
          .insert(lessonPlans)
          .values({
            schoolId,
            userId: authUser.id,
            teacherSubjectId: Number(teacherSubjectId),
            termName: String(termName ?? ''),
            weekNumber: weekNumber ? Number(weekNumber) : null,
            fields: fields as LessonPlanFields,
          })
          .returning();
        res.status(201).json({ lessonPlan: created });
      }
    } catch (error) {
      res.status(500).json({ error: 'Failed to save lesson plan' });
    }
  });

  router.delete('/sms/teaching/lesson-plans/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      await db
        .delete(lessonPlans)
        .where(and(eq(lessonPlans.id, Number(req.params['id'])), eq(lessonPlans.schoolId, authUser.activeSchoolId!), eq(lessonPlans.userId, authUser.id)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete lesson plan' });
    }
  });

  // Curriculum & Question Bank Picker for Lesson Plan + Note Generation
  router.get('/sms/teaching/curriculum-picker', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const tsId = Number(req.query['teacherSubjectId']);
      const termName = typeof req.query['term'] === 'string' ? req.query['term'].trim() : '';

      const [ts] = await db
        .select()
        .from(teacherSubjects)
        .where(and(eq(teacherSubjects.id, tsId), eq(teacherSubjects.schoolId, schoolId)))
        .limit(1);
      if (!ts) {
        res.json({ topics: [], questionBankSummary: { total: 0, mcq: 0, theory: 0 } });
        return;
      }

      const normalizedClass = ts.className.toUpperCase().replace(/\s+/g, '');
      const levelMatch = normalizedClass.match(/(JSS[1-3]|SS[1-3])/);
      const targetLevel = levelMatch ? levelMatch[1] : normalizedClass;

      const [schoolClasses, schoolSubs] = await Promise.all([
        db.select().from(classes).where(eq(classes.schoolId, schoolId)),
        db.select().from(subjects).where(eq(subjects.schoolId, schoolId)),
      ]);
      const matchedClass =
        schoolClasses.find((c) => c.name.toUpperCase().replace(/\s+/g, '') === normalizedClass) ||
        schoolClasses.find((c) => c.name.toUpperCase().replace(/\s+/g, '') === targetLevel) ||
        schoolClasses[0];
      const matchedSub =
        schoolSubs.find((s) => s.name.toLowerCase() === ts.subjectName.toLowerCase()) ||
        schoolSubs.find((s) => s.name.toLowerCase().includes(ts.subjectName.toLowerCase()));

      if (!matchedClass || !matchedSub) {
        res.json({ topics: [], questionBankSummary: { total: 0, mcq: 0, theory: 0 } });
        return;
      }

      const [allTopics, qRows] = await Promise.all([
        db
          .select()
          .from(curriculumTopics)
          .where(
            and(
              eq(curriculumTopics.schoolId, schoolId),
              eq(curriculumTopics.classId, matchedClass.id),
              eq(curriculumTopics.subjectId, matchedSub.id),
            ),
          )
          .orderBy(curriculumTopics.weekNumber, curriculumTopics.id),
        db
          .select({ id: questions.id, topicId: questions.topicId, questionType: questions.questionType })
          .from(questions)
          .where(
            and(
              eq(questions.schoolId, schoolId),
              eq(questions.classId, matchedClass.id),
              eq(questions.subjectId, matchedSub.id),
            ),
          ),
      ]);

      const termFiltered = termName
        ? allTopics.filter((t) => t.term.toLowerCase() === termName.toLowerCase())
        : allTopics;
      const topicsToUse = termFiltered.length > 0 ? termFiltered : allTopics;

      const topicIds = topicsToUse.map((t) => t.id);
      const subRows =
        topicIds.length > 0
          ? await db.select().from(curriculumSubtopics).where(inArray(curriculumSubtopics.topicId, topicIds))
          : [];

      const topics = topicsToUse.map((t) => ({
        id: t.id,
        term: t.term,
        weekNumber: t.weekNumber,
        topicTitle: t.topicTitle,
        contentBreakdown: t.contentBreakdown,
        learningObjectives: t.learningObjectives,
        approvalStatus: t.approvalStatus,
        subtopics: subRows
          .filter((s) => s.topicId === t.id)
          .map((s) => ({ title: s.title, contentBreakdown: s.contentBreakdown })),
        linkedQuestionCount: qRows.filter((q) => q.topicId === t.id).length,
      }));

      res.json({
        topics,
        questionBankSummary: {
          total: qRows.length,
          mcq: qRows.filter((q) => q.questionType === 'MCQ' || q.questionType === 'True/False').length,
          theory: qRows.filter((q) => q.questionType !== 'MCQ' && q.questionType !== 'True/False').length,
        },
      });
    } catch (error) {
      console.error('GET /api/sms/teaching/curriculum-picker error:', error);
      res.status(500).json({ error: 'Failed to load curriculum & question bank topics' });
    }
  });

  // Auto-Generate Nigerian Teacher Lesson Plan + Complete Student Lesson Note directly from Question Bank & Curriculum
  router.post('/sms/teaching/lesson-plans/ai-generate', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const {
        teacherSubjectId,
        termName = 'First Term',
        weekNumber = 1,
        topicId,
        customTopic,
        standard = 'WAEC / NERDC',
        saveImmediately = true,
      } = req.body ?? {};

      const [ts] = await db
        .select()
        .from(teacherSubjects)
        .where(and(eq(teacherSubjects.id, Number(teacherSubjectId)), eq(teacherSubjects.schoolId, schoolId)))
        .limit(1);
      if (!ts) {
        res.status(404).json({ error: 'Select a teaching subject first.' });
        return;
      }

      const normalizedClass = ts.className.toUpperCase().replace(/\s+/g, '');
      const levelMatch = normalizedClass.match(/(JSS[1-3]|SS[1-3])/);
      const targetLevel = levelMatch ? levelMatch[1] : normalizedClass;

      const [schoolClasses, schoolSubs] = await Promise.all([
        db.select().from(classes).where(eq(classes.schoolId, schoolId)),
        db.select().from(subjects).where(eq(subjects.schoolId, schoolId)),
      ]);
      const matchedClass =
        schoolClasses.find((c) => c.name.toUpperCase().replace(/\s+/g, '') === normalizedClass) ||
        schoolClasses.find((c) => c.name.toUpperCase().replace(/\s+/g, '') === targetLevel);
      const matchedSub =
        schoolSubs.find((s) => s.name.toLowerCase() === ts.subjectName.toLowerCase()) ||
        schoolSubs.find((s) => s.name.toLowerCase().includes(ts.subjectName.toLowerCase()));

      let topicRow: typeof curriculumTopics.$inferSelect | null = null;
      let subtopicList: Array<{ title: string; contentBreakdown: string | null }> = [];
      let bankQuestions: Array<{
        id: number;
        questionType: string;
        questionText: string;
        options: string[];
        answerText: string;
      }> = [];

      if (topicId) {
        const [foundTopic] = await db
          .select()
          .from(curriculumTopics)
          .where(and(eq(curriculumTopics.id, Number(topicId)), eq(curriculumTopics.schoolId, schoolId)))
          .limit(1);
        topicRow = foundTopic ?? null;
      } else if (matchedClass && matchedSub) {
        const candidateTopics = await db
          .select()
          .from(curriculumTopics)
          .where(
            and(
              eq(curriculumTopics.schoolId, schoolId),
              eq(curriculumTopics.classId, matchedClass.id),
              eq(curriculumTopics.subjectId, matchedSub.id),
            ),
          )
          .orderBy(curriculumTopics.weekNumber);
        topicRow =
          candidateTopics.find((t) => t.weekNumber === Number(weekNumber) && t.term === termName) ||
          candidateTopics.find((t) => t.weekNumber === Number(weekNumber)) ||
          candidateTopics[0] ||
          null;
      }

      if (topicRow) {
        const sRows = await db.select().from(curriculumSubtopics).where(eq(curriculumSubtopics.topicId, topicRow.id));
        subtopicList = sRows.map((s) => ({ title: s.title, contentBreakdown: s.contentBreakdown }));
      }

      // Fetch linked questions from School Question Bank (topic-specific first, then class+subject fallback)
      if (matchedClass && matchedSub) {
        const qList = await db
          .select()
          .from(questions)
          .where(
            topicRow
              ? and(eq(questions.schoolId, schoolId), eq(questions.topicId, topicRow.id))
              : and(eq(questions.schoolId, schoolId), eq(questions.classId, matchedClass.id), eq(questions.subjectId, matchedSub.id)),
          )
          .orderBy(desc(questions.id))
          .limit(6);

        const qFallback =
          qList.length > 0
            ? qList
            : await db
                .select()
                .from(questions)
                .where(
                  and(
                    eq(questions.schoolId, schoolId),
                    eq(questions.classId, matchedClass.id),
                    eq(questions.subjectId, matchedSub.id),
                  ),
                )
                .orderBy(desc(questions.id))
                .limit(6);

        if (qFallback.length > 0) {
          const ids = qFallback.map((q) => q.id);
          const [opts, ansRows] = await Promise.all([
            db.select().from(questionOptions).where(inArray(questionOptions.questionId, ids)),
            db.select().from(answers).where(inArray(answers.questionId, ids)),
          ]);
          bankQuestions = qFallback.map((q) => ({
            id: q.id,
            questionType: q.questionType,
            questionText: q.questionText,
            options: opts
              .filter((o) => o.questionId === q.id)
              .sort((a, b) => a.sortOrder - b.sortOrder)
              .map((o) => `${o.label}. ${o.optionText}`),
            answerText: ansRows.find((a) => a.questionId === q.id)?.answerText || '',
          }));
        }
      }

      const [schemeMatch] = await db
        .select()
        .from(schemesOfWork)
        .where(
          and(
            eq(schemesOfWork.schoolId, schoolId),
            eq(schemesOfWork.teacherSubjectId, ts.id),
            eq(schemesOfWork.termName, String(termName)),
            eq(schemesOfWork.weekNumber, Number(weekNumber) || 1),
          ),
        )
        .limit(1);

      const resolvedTopic =
        (typeof customTopic === 'string' && customTopic.trim()) ||
        topicRow?.topicTitle ||
        schemeMatch?.topic ||
        `${ts.subjectName} — Week ${weekNumber}`;

      const subtopicSummary = subtopicList.map((s) => s.title).join(', ');
      const qbSummaryText =
        bankQuestions.length > 0
          ? bankQuestions
              .map(
                (q, idx) =>
                  `Q${idx + 1} (${q.questionType}): ${q.questionText}${q.options.length ? ` [${q.options.join(' | ')}]` : ''} | Ans: ${q.answerText}`,
              )
              .join('\n')
          : 'No pre-existing Question Bank questions matched yet — generate fresh exam-standard evaluation questions.';

      const prompt = `You are a Senior Nigerian Secondary School Educator & WAEC/NECO Examiner.
Generate BOTH a complete Teacher Lesson Plan AND a comprehensive Student Lesson Note (Board Summary) directly aligned to the school's curriculum and Question Bank.

Context:
- Subject: ${ts.subjectName}
- Class: ${ts.className}
- Term: ${termName}, Week: ${weekNumber}
- Target Examination Standard: ${standard}
- Main Topic: ${resolvedTopic}
- Curriculum Breakdown & Objectives: ${topicRow?.contentBreakdown || schemeMatch?.objectives || 'Cover core principles, worked examples, and exam applications'}
- Subtopics: ${subtopicSummary || 'Core subtopics under ' + resolvedTopic}

Linked School Question Bank Items to weave into Evaluation & Student Note checkpoints:
${qbSummaryText}

Return STRICT JSON matching this exact object:
{
  "duration": "40 minutes (or 80 minutes double period)",
  "topic": "${resolvedTopic}",
  "subtopic": "...",
  "prevKnowledge": "Students have previously been introduced to...",
  "objectives": "By the end of the lesson, students should be able to:\n1. ...\n2. ...\n3. ...",
  "materials": "Textbooks, whiteboard, charts, laboratory/practical apparatus...",
  "intro": "5-minute engaging starter question or real-world Nigerian example...",
  "step1": "Teacher activity & Student activity introducing foundational concepts...",
  "step2": "Guided explanation, derivations, or worked examples...",
  "step3": "Class interaction, practical demonstration, and misconception check...",
  "evaluation": "4-5 structured classroom/exam evaluation questions (incorporating any Question Bank items provided above with quick answers)...",
  "assignment": "Take-home practice assignment...",
  "conclusion": "Teacher summarizes key points and previews next topic...",
  "notes": "COMPLETE STUDENT LESSON NOTE (Board Summary) with clear headings, definitions, formulas/laws, worked examples, exam tips for ${standard}, and 3 practice questions with answers."
}`;

      let generatedFields: LessonPlanFields;
      let usedFallback = false;

      try {
        const aiRes = await generateContentWithRetry({
          model: DEFAULT_GEMINI_MODEL,
          contents: prompt,
          config: { responseMimeType: 'application/json' },
        });
        const parsed = JSON.parse(aiRes.text || '{}') as LessonPlanFields;
        if (!parsed.topic || !parsed.notes) throw new Error('Incomplete AI lesson payload');
        generatedFields = {
          date: todayIso(),
          duration: parsed.duration || '40 minutes',
          topic: parsed.topic || resolvedTopic,
          subtopic: parsed.subtopic || subtopicSummary,
          prevKnowledge: parsed.prevKnowledge || '',
          objectives: parsed.objectives || topicRow?.learningObjectives || '',
          materials: parsed.materials || 'NERDC Approved Textbook, Whiteboard, Question Bank Workbook',
          intro: parsed.intro || '',
          step1: parsed.step1 || '',
          step2: parsed.step2 || '',
          step3: parsed.step3 || '',
          evaluation: parsed.evaluation || '',
          assignment: parsed.assignment || '',
          conclusion: parsed.conclusion || '',
          notes: parsed.notes || '',
        };
      } catch (aiErr) {
        console.warn('Lesson plan AI generation fallback used:', aiErr);
        usedFallback = true;
        const evalLines =
          bankQuestions.length > 0
            ? bankQuestions.map((q, i) => `${i + 1}. ${q.questionText}\n   Ans: ${q.answerText || 'Verify from class note.'}`).join('\n')
            : `1. Define ${resolvedTopic} clearly.\n2. State two real-world or ${standard} exam applications of ${resolvedTopic}.`;
        generatedFields = {
          date: todayIso(),
          duration: '40 minutes',
          topic: resolvedTopic,
          subtopic: subtopicSummary || resolvedTopic,
          prevKnowledge: `Students are familiar with foundational concepts leading into ${resolvedTopic}.`,
          objectives:
            topicRow?.learningObjectives ||
            `By the end of the lesson, students should be able to:\n1. Explain ${resolvedTopic}.\n2. Apply core principles to ${standard} problems.`,
          materials: `NERDC Curriculum Textbook (${ts.subjectName}), Whiteboard, Question Bank Sheet.`,
          intro: `Teacher reviews previous week's work and asks diagnostic starter questions on ${resolvedTopic}.`,
          step1: `Teacher introduces ${resolvedTopic} and defines core terminology (${subtopicSummary || 'key concepts'}). Students take structured notes.`,
          step2: `Teacher demonstrates worked examples based on:\n${topicRow?.contentBreakdown || schemeMatch?.objectives || resolvedTopic}`,
          step3: `Students solve guided exercises in groups while the teacher checks understanding and addresses common ${standard} errors.`,
          evaluation: evalLines,
          assignment: `Study today's lesson note on ${resolvedTopic} and answer all evaluation questions in your exercise book.`,
          conclusion: `Teacher recaps main learning points and assigns take-home review.`,
          notes: `${resolvedTopic.toUpperCase()} — STUDENT LESSON NOTE (${ts.className} · ${ts.subjectName})\n\n1. OVERVIEW & OBJECTIVES\n${topicRow?.learningObjectives || `Understand and apply ${resolvedTopic}.`}\n\n2. CONTENT BREAKDOWN\n${subtopicList.map((s, i) => `${i + 1}. ${s.title}${s.contentBreakdown ? `\n   ${s.contentBreakdown}` : ''}`).join('\n') || topicRow?.contentBreakdown || schemeMatch?.objectives || resolvedTopic}\n\n3. QUESTION BANK PRACTICE CHECKPOINTS\n${evalLines}`,
        };
      }

      let savedRecord: typeof lessonPlans.$inferSelect | null = null;
      if (saveImmediately) {
        const [created] = await db
          .insert(lessonPlans)
          .values({
            schoolId,
            userId: authUser.id,
            teacherSubjectId: ts.id,
            termName: String(termName),
            weekNumber: Number(weekNumber) || 1,
            fields: generatedFields,
          })
          .returning();
        savedRecord = created;
      }

      res.json({
        fields: generatedFields,
        lessonPlan: savedRecord,
        linkedQuestionCount: bankQuestions.length,
        curriculumTopicUsed: topicRow ? topicRow.topicTitle : null,
        usedFallback,
      });
    } catch (error) {
      console.error('POST /api/sms/teaching/lesson-plans/ai-generate error:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'Failed to generate lesson plan & note' });
    }
  });

  // Teacher AI Question Generator from Scheme + Lesson Plans
  router.post('/sms/teaching/ai-generate-questions', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { teacherSubjectId, termName, difficulty, mcqCount, essayCount, weeks } = req.body ?? {};
      const [ts] = await db
        .select()
        .from(teacherSubjects)
        .where(and(eq(teacherSubjects.id, Number(teacherSubjectId)), eq(teacherSubjects.schoolId, schoolId)))
        .limit(1);
      if (!ts) {
        res.status(404).json({ error: 'Teaching subject not found' });
        return;
      }

      const nm = Math.min(25, Math.max(0, Number(mcqCount) || 0));
      const ne = Math.min(10, Math.max(0, Number(essayCount) || 0));
      if (!nm && !ne) {
        res.status(400).json({ error: 'Specify at least 1 objective or essay question.' });
        return;
      }

      // Match school class & subject IDs in Cloud SQL so questions save directly into the shared Question Bank!
      const normalizedClass = ts.className.toUpperCase().replace(/\s+/g, '');
      const levelMatch = normalizedClass.match(/(JSS[1-3]|SS[1-3])/);
      const targetLevel = levelMatch ? levelMatch[1] : ts.className;

      const schoolClasses = await db.select().from(classes).where(eq(classes.schoolId, schoolId));
      let matchedClass = schoolClasses.find((c) => c.name.toUpperCase().replace(/\s+/g, '') === targetLevel);
      if (!matchedClass) matchedClass = schoolClasses[0];

      const schoolSubs = await db.select().from(subjects).where(eq(subjects.schoolId, schoolId));
      let matchedSub = schoolSubs.find((s) => s.name.toLowerCase() === ts.subjectName.toLowerCase());
      if (!matchedSub) {
        const [createdSub] = await db
          .insert(subjects)
          .values({ schoolId, name: ts.subjectName, category: 'General Academic', streams: 'All', isFromCurriculum: false })
          .returning();
        matchedSub = createdSub;
      }

      if (!matchedClass || !matchedSub) {
        res.status(400).json({ error: 'Class or subject mapping could not be resolved.' });
        return;
      }

      const prompt = `You are a Nigerian secondary school examination author (NERDC / WAEC / NECO / BECE standard).
Generate ${nm} Multiple-Choice (MCQ) questions and ${ne} Essay/Theory questions for:
Subject: ${ts.subjectName}
Class: ${ts.className}
Term: ${termName}
Difficulty: ${difficulty || 'Mixed'}

Weekly Scheme & Lesson Notes context:
${JSON.stringify(weeks ?? [], null, 2)}

Return STRICT JSON matching this schema:
{
  "mcq": [
    { "questionText": "...", "options": ["...", "...", "...", "..."], "correctIndex": 0, "explanation": "...", "marks": 1 }
  ],
  "essay": [
    { "questionText": "...", "marks": 10, "guide": "..." }
  ]
}`;

      const response = await generateContentWithRetry({
        model: DEFAULT_GEMINI_MODEL,
        contents: prompt,
        config: { responseMimeType: 'application/json' },
      });

      const rawText = response.text || '{}';
      const parsed = JSON.parse(rawText) as {
        mcq?: Array<{ questionText: string; options: string[]; correctIndex: number; explanation?: string; marks?: number }>;
        essay?: Array<{ questionText: string; marks?: number; guide?: string }>;
      };

      const savedIds: number[] = [];

      for (const m of parsed.mcq ?? []) {
        if (!m.questionText || !Array.isArray(m.options) || m.options.length < 2) continue;
        const [qRow] = await db
          .insert(questions)
          .values({
            schoolId,
            classId: matchedClass.id,
            subjectId: matchedSub.id,
            term: String(termName || 'First Term'),
            questionType: 'MCQ',
            difficulty: String(difficulty || 'Moderate'),
            examStandard: /^JSS/i.test(matchedClass.name) ? 'BECE' : 'WAEC',
            questionText: m.questionText.trim(),
            marks: Number(m.marks) || 1,
            approvalStatus: hasPerm(req, 'settings') ? 'approved' : 'pending',
            aiGenerated: true,
            createdByUserId: authUser.id || null,
          })
          .returning();

        const labels = ['A', 'B', 'C', 'D'];
        const correctIdx = Number.isInteger(m.correctIndex) && m.correctIndex >= 0 && m.correctIndex < m.options.length ? m.correctIndex : 0;
        await db.insert(questionOptions).values(
          m.options.slice(0, 4).map((optText, idx) => ({
            questionId: qRow.id,
            label: labels[idx],
            optionText: String(optText).trim(),
            isCorrect: idx === correctIdx,
            sortOrder: idx + 1,
          })),
        );
        await db.insert(answers).values({
          questionId: qRow.id,
          schoolId,
          correctOptionLabel: labels[correctIdx],
          answerText: String(m.options[correctIdx] ?? ''),
          explanation: m.explanation || null,
        });
        savedIds.push(qRow.id);
      }

      for (const e of parsed.essay ?? []) {
        if (!e.questionText) continue;
        const marks = Math.min(30, Math.max(1, Number(e.marks) || 10));
        const [qRow] = await db
          .insert(questions)
          .values({
            schoolId,
            classId: matchedClass.id,
            subjectId: matchedSub.id,
            term: String(termName || 'First Term'),
            questionType: 'Essay',
            difficulty: String(difficulty || 'Moderate'),
            examStandard: /^JSS/i.test(matchedClass.name) ? 'BECE' : 'WAEC',
            questionText: e.questionText.trim(),
            marks,
            approvalStatus: hasPerm(req, 'settings') ? 'approved' : 'pending',
            aiGenerated: true,
            createdByUserId: authUser.id || null,
          })
          .returning();

        await db.insert(answers).values({
          questionId: qRow.id,
          schoolId,
          answerText: e.guide || 'See marking guide.',
        });
        await db.insert(markingSchemes).values({
          questionId: qRow.id,
          schoolId,
          totalMarks: marks,
          scoringPoints: [{ criterion: e.guide || 'Key points and clear explanation', marks }],
          markingNotes: e.guide || null,
        });
        savedIds.push(qRow.id);
      }

      res.json({ addedCount: savedIds.length, savedIds });
    } catch (error) {
      console.error('POST /api/sms/teaching/ai-generate-questions error:', error);
      res.status(500).json({ error: error instanceof Error ? error.message : 'AI question generation failed' });
    }
  });

  // =====================================================================
  // CLASS CBT EXAMS (Teacher manager + Student timed CBT runner)
  // =====================================================================
  router.get('/sms/cbt/exams', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const [exams, results, tSubs] = await Promise.all([
        db.select().from(cbtExams).where(eq(cbtExams.schoolId, schoolId)).orderBy(desc(cbtExams.id)),
        authUser.studentId
          ? db.select().from(cbtResults).where(and(eq(cbtResults.schoolId, schoolId), eq(cbtResults.studentId, authUser.studentId)))
          : db.select().from(cbtResults).where(eq(cbtResults.schoolId, schoolId)),
        db.select().from(teacherSubjects).where(eq(teacherSubjects.schoolId, schoolId)),
      ]);

      const tsMap = new Map(tSubs.map((t) => [t.id, t]));
      let filteredExams = exams.map((ex) => ({
        ...ex,
        subjectName: tsMap.get(ex.teacherSubjectId)?.subjectName || '',
        className: tsMap.get(ex.teacherSubjectId)?.className || '',
      }));

      if (authUser.studentId) {
        filteredExams = filteredExams.filter((ex) => ex.isOpen && ex.className === authUser.formClassName);
      } else if (!hasPerm(req, 'settings')) {
        filteredExams = filteredExams.filter((ex) => ex.userId === authUser.id);
      }

      res.json({ exams: filteredExams, results });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load CBT exams' });
    }
  });

  router.post('/sms/cbt/exams', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { teacherSubjectId, termName, title, questionCount, durationMinutes } = req.body ?? {};
      if (!teacherSubjectId || !title || !questionCount || !durationMinutes) {
        res.status(400).json({ error: 'Subject, title, question count, and duration are required.' });
        return;
      }
      const [created] = await db
        .insert(cbtExams)
        .values({
          schoolId,
          userId: authUser.id,
          teacherSubjectId: Number(teacherSubjectId),
          termName: String(termName ?? ''),
          title: String(title).trim(),
          questionCount: Number(questionCount),
          durationMinutes: Number(durationMinutes),
          isOpen: false,
        })
        .returning();
      res.status(201).json({ exam: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to create CBT' });
    }
  });

  router.patch('/sms/cbt/exams/:id/toggle', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const examId = Number(req.params['id']);
      const [ex] = await db.select().from(cbtExams).where(and(eq(cbtExams.id, examId), eq(cbtExams.schoolId, schoolId))).limit(1);
      if (!ex) {
        res.status(404).json({ error: 'CBT not found' });
        return;
      }
      const [updated] = await db.update(cbtExams).set({ isOpen: !ex.isOpen }).where(eq(cbtExams.id, examId)).returning();
      res.json({ exam: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to toggle CBT status' });
    }
  });

  router.delete('/sms/cbt/exams/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(cbtExams).where(and(eq(cbtExams.id, Number(req.params['id'])), eq(cbtExams.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete CBT' });
    }
  });

  // Student starts a CBT exam (returns shuffled questions WITHOUT isCorrect flags)
  router.post('/sms/cbt/exams/:id/start', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.studentId) {
        res.status(403).json({ error: 'Only students can take class CBT exams.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const examId = Number(req.params['id']);

      const [ex] = await db.select().from(cbtExams).where(and(eq(cbtExams.id, examId), eq(cbtExams.schoolId, schoolId))).limit(1);
      if (!ex || !ex.isOpen) {
        res.status(400).json({ error: 'This CBT is closed or unavailable.' });
        return;
      }

      const [existingAttempt] = await db
        .select()
        .from(cbtResults)
        .where(and(eq(cbtResults.schoolId, schoolId), eq(cbtResults.cbtExamId, examId), eq(cbtResults.studentId, authUser.studentId)))
        .limit(1);
      if (existingAttempt) {
        res.status(409).json({ error: 'You have already attempted this CBT.' });
        return;
      }

      const [ts] = await db.select().from(teacherSubjects).where(eq(teacherSubjects.id, ex.teacherSubjectId)).limit(1);
      if (!ts) {
        res.status(404).json({ error: 'CBT subject mapping missing' });
        return;
      }

      // Load objective questions from Question Bank matching subject/class
      const [subRow] = await db
        .select()
        .from(subjects)
        .where(and(eq(subjects.schoolId, schoolId), ilike(subjects.name, ts.subjectName)))
        .limit(1);

      const qConditions = [
        eq(questions.schoolId, schoolId),
        inArray(questions.questionType, ['MCQ', 'True/False']),
      ];
      if (subRow) qConditions.push(eq(questions.subjectId, subRow.id));
      if (ex.termName) qConditions.push(eq(questions.term, ex.termName));

      const poolRows = await db.select().from(questions).where(and(...qConditions)).limit(100);
      if (poolRows.length === 0) {
        res.status(400).json({ error: 'No objective questions found in the Question Bank for this CBT yet.' });
        return;
      }

      // Shuffle and pick N questions
      const shuffledQs = poolRows.sort(() => Math.random() - 0.5).slice(0, Math.min(ex.questionCount, poolRows.length));
      const qIds = shuffledQs.map((q) => q.id);
      const allOpts = await db.select().from(questionOptions).where(inArray(questionOptions.questionId, qIds));

      const payloadQuestions = shuffledQs.map((q) => {
        const opts = allOpts.filter((o) => o.questionId === q.id).sort(() => Math.random() - 0.5);
        return {
          questionId: q.id,
          questionText: q.questionText,
          options: opts.map((o) => ({ optionId: o.id, optionText: o.optionText })),
        };
      });

      const [attempt] = await db
        .insert(cbtResults)
        .values({
          schoolId,
          cbtExamId: ex.id,
          studentId: authUser.studentId,
          studentName: authUser.displayName || 'Student',
          className: authUser.formClassName || '',
          score: 0,
          total: payloadQuestions.length,
          takenDate: todayIso(),
          isDone: false,
        })
        .returning();

      res.json({
        attemptId: attempt.id,
        title: ex.title,
        durationMinutes: ex.durationMinutes,
        questions: payloadQuestions,
      });
    } catch (error) {
      res.status(500).json({ error: 'Failed to start CBT' });
    }
  });

  // Grade CBT answers strictly on server
  router.post('/sms/cbt/attempts/:attemptId/submit', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.studentId) {
        res.status(403).json({ error: 'Students only.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const attemptId = Number(req.params['attemptId']);
      const [attempt] = await db
        .select()
        .from(cbtResults)
        .where(and(eq(cbtResults.id, attemptId), eq(cbtResults.schoolId, schoolId), eq(cbtResults.studentId, authUser.studentId)))
        .limit(1);

      if (!attempt) {
        res.status(404).json({ error: 'Attempt not found' });
        return;
      }

      const selectedMap = (req.body?.answers ?? {}) as Record<string, number>; // { questionId: optionId }
      const selectedOptionIds = Object.values(selectedMap).map(Number).filter((n) => Number.isInteger(n) && n > 0);
      let score = 0;

      if (selectedOptionIds.length > 0) {
        const chosenOpts = await db.select().from(questionOptions).where(inArray(questionOptions.id, selectedOptionIds));
        score = chosenOpts.filter((o) => o.isCorrect && Number(selectedMap[String(o.questionId)]) === o.id).length;
      }

      const [updated] = await db
        .update(cbtResults)
        .set({ score, isDone: true })
        .where(eq(cbtResults.id, attempt.id))
        .returning();

      res.json({ result: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to submit CBT answers' });
    }
  });

  // Supervision View (Principal, VP, Admin)
  router.get('/sms/supervision', requireActiveSchool, requireSmsPermission('supervise'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const today = todayIso();
      const [staffRows, tSubs, plans, papers, scans] = await Promise.all([
        db
          .select({
            userId: users.id,
            name: users.displayName,
            email: users.email,
            smsRole: schoolMemberships.smsRole,
            phone: schoolMemberships.phone,
            qualification: schoolMemberships.qualification,
          })
          .from(schoolMemberships)
          .innerJoin(users, eq(schoolMemberships.userId, users.id))
          .where(eq(schoolMemberships.schoolId, schoolId)),
        db.select().from(teacherSubjects).where(eq(teacherSubjects.schoolId, schoolId)),
        db.select().from(lessonPlans).where(eq(lessonPlans.schoolId, schoolId)).orderBy(desc(lessonPlans.updatedAt)),
        db.select().from(examPapers).where(eq(examPapers.schoolId, schoolId)).orderBy(desc(examPapers.createdAt)),
        db.select().from(teacherAttendanceScans).where(eq(teacherAttendanceScans.schoolId, schoolId)).orderBy(desc(teacherAttendanceScans.createdAt)),
      ]);

      res.json({ staff: staffRows, teacherSubjects: tSubs, lessonPlans: plans, examPapers: papers, scans, today });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load supervision overview' });
    }
  });

  // =====================================================================
  // ATTACHMENTS (Discussion Board & Messages)
  // =====================================================================
  router.post('/sms/attachments', requireActiveSchool, attachmentUpload.array('files', 5), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const uploaded = (req.files as Express.Multer.File[]) || [];
      const saved: AttachmentMeta[] = [];

      for (const file of uploaded) {
        const relPath = path.relative(process.cwd(), file.path);
        const [row] = await db
          .insert(smsAttachments)
          .values({
            schoolId,
            fileName: file.originalname,
            storedPath: relPath,
            mimeType: file.mimetype || 'application/octet-stream',
            fileSize: file.size,
            uploadedByKey: authUser.actorKey,
          })
          .returning();
        saved.push({ id: row.id, name: row.fileName, size: row.fileSize, mimeType: row.mimeType });
      }

      res.status(201).json({ files: saved });
    } catch (error) {
      res.status(500).json({ error: 'Attachment upload failed' });
    }
  });

  router.get('/sms/attachments/:id/download', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const id = Number(req.params['id']);
      const [row] = await db
        .select()
        .from(smsAttachments)
        .where(and(eq(smsAttachments.id, id), eq(smsAttachments.schoolId, schoolId)))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Attachment not found' });
        return;
      }
      const absPath = resolveSafeAttachmentPath(row.storedPath);
      res.download(absPath, row.fileName);
    } catch (error) {
      res.status(404).json({ error: 'File unavailable' });
    }
  });

  // =====================================================================
  // DISCUSSION BOARD & MESSAGES
  // =====================================================================
  router.get('/sms/board', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const [allSubs, posts] = await Promise.all([
        db.select().from(teacherSubjects).where(eq(teacherSubjects.schoolId, schoolId)),
        db.select().from(discussionPosts).where(eq(discussionPosts.schoolId, schoolId)).orderBy(desc(discussionPosts.id)),
      ]);

      const boards = authUser.studentId
        ? allSubs.filter((s) => s.className === authUser.formClassName)
        : hasPerm(req, 'settings')
          ? allSubs
          : allSubs.filter((s) => s.userId === authUser.id);

      const boardIds = new Set(boards.map((b) => b.id));
      res.json({ boards, posts: posts.filter((p) => boardIds.has(p.teacherSubjectId)) });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load discussion board' });
    }
  });

  router.post('/sms/board/topics', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (authUser.studentId) {
        res.status(403).json({ error: 'Only teachers can create new discussion topics.' });
        return;
      }
      const { teacherSubjectId, title, body, files } = req.body ?? {};
      if (!teacherSubjectId || !title) {
        res.status(400).json({ error: 'Board and topic title are required' });
        return;
      }
      const [created] = await db
        .insert(discussionPosts)
        .values({
          schoolId: authUser.activeSchoolId!,
          teacherSubjectId: Number(teacherSubjectId),
          kind: 'topic',
          authorKey: authUser.actorKey,
          authorName: authUser.displayName || authUser.email,
          authorRole: authUser.smsRole,
          title: String(title).trim(),
          body: String(body ?? '').trim(),
          files: Array.isArray(files) ? files : [],
          dateStr: `${todayIso()} ${nowTimeStr()}`,
        })
        .returning();
      res.status(201).json({ post: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to post topic' });
    }
  });

  router.post('/sms/board/topics/:id/reply', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const topicId = Number(req.params['id']);
      const [topic] = await db
        .select()
        .from(discussionPosts)
        .where(and(eq(discussionPosts.id, topicId), eq(discussionPosts.schoolId, schoolId)))
        .limit(1);
      if (!topic || topic.isClosed) {
        res.status(400).json({ error: 'Topic not found or closed.' });
        return;
      }
      const { body, files } = req.body ?? {};
      const [created] = await db
        .insert(discussionPosts)
        .values({
          schoolId,
          teacherSubjectId: topic.teacherSubjectId,
          kind: 'reply',
          parentId: topic.id,
          authorKey: authUser.actorKey,
          authorName: authUser.displayName || authUser.email,
          authorRole: authUser.smsRole,
          body: String(body ?? '').trim(),
          files: Array.isArray(files) ? files : [],
          dateStr: `${todayIso()} ${nowTimeStr()}`,
        })
        .returning();
      res.status(201).json({ post: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to post reply' });
    }
  });

  router.patch('/sms/board/topics/:id', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (authUser.studentId) {
        res.status(403).json({ error: 'Only staff can moderate topics.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const topicId = Number(req.params['id']);
      const updates: Record<string, unknown> = {};
      if (typeof req.body?.isPinned === 'boolean') updates['isPinned'] = req.body.isPinned;
      if (typeof req.body?.isClosed === 'boolean') updates['isClosed'] = req.body.isClosed;
      const [updated] = await db
        .update(discussionPosts)
        .set(updates)
        .where(and(eq(discussionPosts.id, topicId), eq(discussionPosts.schoolId, schoolId)))
        .returning();
      res.json({ post: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update topic' });
    }
  });

  router.delete('/sms/board/posts/:id', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const id = Number(req.params['id']);
      const [post] = await db
        .select()
        .from(discussionPosts)
        .where(and(eq(discussionPosts.id, id), eq(discussionPosts.schoolId, schoolId)))
        .limit(1);
      if (!post) {
        res.status(404).json({ error: 'Post not found' });
        return;
      }
      if (authUser.studentId && post.authorKey !== authUser.actorKey) {
        res.status(403).json({ error: 'You can only delete your own posts.' });
        return;
      }
      await db.delete(discussionPosts).where(and(eq(discussionPosts.schoolId, schoolId), eq(discussionPosts.parentId, id)));
      await db.delete(discussionPosts).where(and(eq(discussionPosts.schoolId, schoolId), eq(discussionPosts.id, id)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete post' });
    }
  });

  router.get('/sms/messages', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const rows = authUser.studentId
        ? await db
            .select()
            .from(schoolMessages)
            .where(and(eq(schoolMessages.schoolId, schoolId), eq(schoolMessages.fromStudentId, authUser.studentId)))
            .orderBy(desc(schoolMessages.id))
        : await db
            .select()
            .from(schoolMessages)
            .where(and(eq(schoolMessages.schoolId, schoolId), eq(schoolMessages.toUserId, authUser.id)))
            .orderBy(desc(schoolMessages.id));

      res.json({ messages: rows });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load messages' });
    }
  });

  router.post('/sms/messages', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.studentId) {
        res.status(403).json({ error: 'Students initiate messages to teachers.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const toUserId = Number(req.body?.toUserId);
      const body = String(req.body?.body ?? '').trim();
      const files = Array.isArray(req.body?.files) ? req.body.files : [];
      const [teacher] = await db.select().from(users).where(eq(users.id, toUserId)).limit(1);
      if (!teacher || (!body && files.length === 0)) {
        res.status(400).json({ error: 'Recipient teacher and message or file are required.' });
        return;
      }
      const [created] = await db
        .insert(schoolMessages)
        .values({
          schoolId,
          fromStudentId: authUser.studentId,
          fromName: authUser.displayName || 'Student',
          toUserId: teacher.id,
          toName: teacher.displayName || teacher.email,
          body: body || '(file attached)',
          files,
          sentDate: `${todayIso()} ${nowTimeStr()}`,
        })
        .returning();
      res.status(201).json({ message: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to send message' });
    }
  });

  router.post('/sms/messages/:id/reply', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const id = Number(req.params['id']);
      const replyBody = String(req.body?.replyBody ?? '').trim();
      const replyFiles = Array.isArray(req.body?.replyFiles) ? req.body.replyFiles : [];
      const [updated] = await db
        .update(schoolMessages)
        .set({
          replyBody: replyBody || '(file attached)',
          replyFiles,
          replyDate: `${todayIso()} ${nowTimeStr()}`,
        })
        .where(and(eq(schoolMessages.id, id), eq(schoolMessages.schoolId, schoolId), eq(schoolMessages.toUserId, authUser.id)))
        .returning();
      res.json({ message: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to reply to message' });
    }
  });

  // =====================================================================
  // JAMB UTME CBT PRACTICE
  // =====================================================================
  router.get('/sms/jamb', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;

      // Auto-seed starter bank if school has 0 JAMB questions
      const countRes = await db
        .select({ c: sql<number>`count(*)::int` })
        .from(jambQuestions)
        .where(eq(jambQuestions.schoolId, schoolId));

      if ((countRes[0]?.c ?? 0) === 0) {
        await db.insert(jambQuestions).values(
          JAMB_STARTER_BANK.map((q) => ({
            schoolId,
            subjectName: q.subject,
            questionText: q.questionText,
            options: q.options,
            correctIndex: q.correctIndex,
            topic: q.topic,
          })),
        );
        await db.insert(jambTrials).values({
          schoolId,
          title: 'JAMB UTME Trial Exam 1',
          durationMinutes: 120,
          englishCount: 60,
          otherCount: 40,
          isOpen: true,
        });
      }

      const [qs, trials, attempts] = await Promise.all([
        db.select().from(jambQuestions).where(eq(jambQuestions.schoolId, schoolId)),
        db.select().from(jambTrials).where(eq(jambTrials.schoolId, schoolId)).orderBy(desc(jambTrials.id)),
        authUser.studentId
          ? db.select().from(jambAttempts).where(and(eq(jambAttempts.schoolId, schoolId), eq(jambAttempts.actorKey, authUser.actorKey))).orderBy(desc(jambAttempts.id))
          : db.select().from(jambAttempts).where(eq(jambAttempts.schoolId, schoolId)).orderBy(desc(jambAttempts.id)),
      ]);

      res.json({ questions: qs, trials, attempts });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load JAMB CBT data' });
    }
  });

  router.post('/sms/jamb/seed', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const existing = await db.select({ q: jambQuestions.questionText }).from(jambQuestions).where(eq(jambQuestions.schoolId, schoolId));
      const have = new Set(existing.map((x) => x.q));
      const missing = JAMB_STARTER_BANK.filter((q) => !have.has(q.questionText));
      if (missing.length > 0) {
        await db.insert(jambQuestions).values(
          missing.map((q) => ({
            schoolId,
            userId: req.authUser!.id || null,
            subjectName: q.subject,
            questionText: q.questionText,
            options: q.options,
            correctIndex: q.correctIndex,
            topic: q.topic,
          })),
        );
      }
      res.json({ addedCount: missing.length });
    } catch (error) {
      res.status(500).json({ error: 'Failed to seed JAMB starter bank' });
    }
  });

  router.post('/sms/jamb/questions', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const { subjectName, questionText, options, correctIndex, explanation, topic } = req.body ?? {};
      if (!subjectName || !questionText || !Array.isArray(options) || options.length < 2) {
        res.status(400).json({ error: 'Subject, question, and at least 2 options are required.' });
        return;
      }
      const [created] = await db
        .insert(jambQuestions)
        .values({
          schoolId,
          userId: req.authUser!.id || null,
          subjectName: String(subjectName).trim(),
          questionText: String(questionText).trim(),
          options: options.map((x: unknown) => String(x ?? '').trim()),
          correctIndex: Number(correctIndex) || 0,
          explanation: String(explanation ?? '').trim(),
          topic: String(topic ?? '').trim(),
        })
        .returning();
      res.status(201).json({ question: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add JAMB question' });
    }
  });

  router.delete('/sms/jamb/questions/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      await db
        .delete(jambQuestions)
        .where(and(eq(jambQuestions.id, Number(req.params['id'])), eq(jambQuestions.schoolId, req.authUser!.activeSchoolId!)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete JAMB question' });
    }
  });

  router.post('/sms/jamb/trials', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const { title, durationMinutes, englishCount, otherCount } = req.body ?? {};
      if (!title) {
        res.status(400).json({ error: 'Trial title is required' });
        return;
      }
      const [created] = await db
        .insert(jambTrials)
        .values({
          schoolId,
          userId: req.authUser!.id || null,
          title: String(title).trim(),
          durationMinutes: Number(durationMinutes) || 120,
          englishCount: Number(englishCount) || 60,
          otherCount: Number(otherCount) || 40,
          isOpen: false,
        })
        .returning();
      res.status(201).json({ trial: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to create JAMB trial' });
    }
  });

  router.patch('/sms/jamb/trials/:id/toggle', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const id = Number(req.params['id']);
      const [t] = await db.select().from(jambTrials).where(and(eq(jambTrials.id, id), eq(jambTrials.schoolId, schoolId))).limit(1);
      if (!t) {
        res.status(404).json({ error: 'Trial not found' });
        return;
      }
      const [updated] = await db.update(jambTrials).set({ isOpen: !t.isOpen }).where(eq(jambTrials.id, id)).returning();
      res.json({ trial: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to toggle JAMB trial' });
    }
  });

  router.delete('/sms/jamb/trials/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      await db.delete(jambTrials).where(and(eq(jambTrials.id, Number(req.params['id'])), eq(jambTrials.schoolId, req.authUser!.activeSchoolId!)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete JAMB trial' });
    }
  });

  router.post('/sms/jamb/attempts', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { trialId, title, scores, totalScore, maxScore } = req.body ?? {};
      const [created] = await db
        .insert(jambAttempts)
        .values({
          schoolId,
          trialId: trialId ? Number(trialId) : null,
          title: String(title || 'JAMB Practice'),
          actorKey: authUser.actorKey,
          actorName: authUser.displayName || authUser.email,
          actorRole: authUser.smsRole,
          scores: scores || {},
          totalScore: Number(totalScore) || 0,
          maxScore: Number(maxScore) || 100,
          attemptDate: `${todayIso()} ${nowTimeStr()}`,
        })
        .returning();
      res.status(201).json({ attempt: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to record JAMB attempt' });
    }
  });

  // =====================================================================
  // SPELLING MASTER (Words, Classrooms, Competitions, Attempts, Certificates)
  // =====================================================================
  router.get('/sms/spelling', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const [words, classrooms, competitions, attempts, certificates, staff] = await Promise.all([
        db.select().from(spellingCustomWords).where(eq(spellingCustomWords.schoolId, schoolId)),
        db.select().from(spellingClassrooms).where(eq(spellingClassrooms.schoolId, schoolId)).orderBy(desc(spellingClassrooms.id)),
        db.select().from(spellingCompetitions).where(eq(spellingCompetitions.schoolId, schoolId)).orderBy(desc(spellingCompetitions.id)),
        db.select().from(spellingAttempts).where(eq(spellingAttempts.schoolId, schoolId)).orderBy(desc(spellingAttempts.id)),
        db.select().from(spellingCertificates).where(eq(spellingCertificates.schoolId, schoolId)).orderBy(desc(spellingCertificates.id)),
        db
          .select({
            membershipId: schoolMemberships.id,
            userId: users.id,
            name: users.displayName,
            smsRole: schoolMemberships.smsRole,
            spApproval: schoolMemberships.spApproval,
          })
          .from(schoolMemberships)
          .innerJoin(users, eq(schoolMemberships.userId, users.id))
          .where(eq(schoolMemberships.schoolId, schoolId)),
      ]);

      res.json({ words, classrooms, competitions, attempts, certificates, staff });
    } catch (error) {
      res.status(500).json({ error: 'Failed to load Spelling Master data' });
    }
  });

  router.post('/sms/spelling/request-approval', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.id || authUser.studentId) {
        res.status(403).json({ error: 'Staff only.' });
        return;
      }
      await db
        .update(schoolMemberships)
        .set({ spApproval: 'pending' })
        .where(and(eq(schoolMemberships.schoolId, authUser.activeSchoolId!), eq(schoolMemberships.userId, authUser.id)));
      res.json({ ok: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to request approval' });
    }
  });

  router.post('/sms/spelling/words', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const word = String(req.body?.word ?? '').trim().toLowerCase();
      if (!/^[a-z'’-]+$/.test(word)) {
        res.status(400).json({ error: 'Enter a single word using letters only.' });
        return;
      }
      const [created] = await db
        .insert(spellingCustomWords)
        .values({
          schoolId: authUser.activeSchoolId!,
          userId: authUser.id || null,
          word,
          level: String(req.body?.level || 'Beginner'),
          category: String(req.body?.category || 'Custom'),
          hint: String(req.body?.hint || '').trim(),
        })
        .returning();
      res.status(201).json({ word: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to add custom word' });
    }
  });

  router.delete('/sms/spelling/words/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      await db
        .delete(spellingCustomWords)
        .where(and(eq(spellingCustomWords.id, Number(req.params['id'])), eq(spellingCustomWords.schoolId, req.authUser!.activeSchoolId!)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete word' });
    }
  });

  router.post('/sms/spelling/classrooms', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const name = String(req.body?.name ?? '').trim();
      const level = String(req.body?.level || 'Beginner');
      const schoolClassName = String(req.body?.schoolClassName ?? '').trim();
      if (!name) {
        res.status(400).json({ error: 'Classroom name is required' });
        return;
      }
      let members: ClassroomMemberMeta[] = [];
      if (schoolClassName) {
        const clsStudents = await db
          .select({ id: students.id })
          .from(students)
          .where(and(eq(students.schoolId, schoolId), eq(students.className, schoolClassName)));
        members = clsStudents.map((s) => ({ studentId: s.id, level: '', note: '' }));
      }
      const [created] = await db
        .insert(spellingClassrooms)
        .values({
          schoolId,
          userId: authUser.id,
          name,
          level,
          joinCode: randAlphaNum(6),
          schoolClassName,
          members,
        })
        .returning();
      res.status(201).json({ classroom: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to create classroom' });
    }
  });

  router.patch('/sms/spelling/classrooms/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const id = Number(req.params['id']);
      const updates: Record<string, unknown> = {};
      if (req.body?.regenerateCode) updates['joinCode'] = randAlphaNum(6);
      if (Array.isArray(req.body?.members)) updates['members'] = req.body.members;
      const [updated] = await db
        .update(spellingClassrooms)
        .set(updates)
        .where(and(eq(spellingClassrooms.id, id), eq(spellingClassrooms.schoolId, schoolId)))
        .returning();
      res.json({ classroom: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update classroom' });
    }
  });

  router.delete('/sms/spelling/classrooms/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      await db.delete(spellingClassrooms).where(and(eq(spellingClassrooms.id, Number(req.params['id'])), eq(spellingClassrooms.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete classroom' });
    }
  });

  router.post('/sms/spelling/join', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (!authUser.studentId) {
        res.status(403).json({ error: 'Only students join classrooms with a code.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const joinCode = String(req.body?.joinCode ?? '').trim().toUpperCase();
      const [room] = await db
        .select()
        .from(spellingClassrooms)
        .where(and(eq(spellingClassrooms.schoolId, schoolId), eq(spellingClassrooms.joinCode, joinCode)))
        .limit(1);
      if (!room) {
        res.status(404).json({ error: 'Classroom code not found. Check it with your teacher.' });
        return;
      }
      const members = Array.isArray(room.members) ? room.members : [];
      if (!members.some((m) => m.studentId === authUser.studentId)) {
        const nextMembers = [...members, { studentId: authUser.studentId, level: '', note: '' }];
        await db.update(spellingClassrooms).set({ members: nextMembers }).where(eq(spellingClassrooms.id, room.id));
      }
      res.json({ classroom: room });
    } catch (error) {
      res.status(500).json({ error: 'Failed to join classroom' });
    }
  });

  router.post('/sms/spelling/competitions', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { roomId, title, level, wordCount, durationMinutes, opensAt, closesAt, maxAttempts, categories, pickedWords, customWords } = req.body ?? {};
      if (!roomId || !title || !wordCount || !durationMinutes) {
        res.status(400).json({ error: 'Classroom, title, word count, and duration are required.' });
        return;
      }
      const poolSet = new Set<string>();
      const hints: Record<string, string> = {};
      if (Array.isArray(pickedWords)) {
        pickedWords.forEach((w: unknown) => {
          const clean = String(w ?? '').trim().toLowerCase();
          if (clean) poolSet.add(clean);
        });
      }
      if (typeof customWords === 'string' && customWords.trim()) {
        for (const line of customWords.split('\n')) {
          const [wPart, hPart] = line.split('|');
          const clean = (wPart || '').trim().toLowerCase();
          if (clean && /^[a-z'’-]+$/.test(clean)) {
            poolSet.add(clean);
            if (hPart?.trim()) hints[clean] = hPart.trim();
          }
        }
      }
      if (poolSet.size === 0) {
        const lvl = (level || 'Beginner') as keyof typeof SPELLING_WORD_BANK;
        const cats = Array.isArray(categories) && categories.length ? (categories as string[]) : null;
        Object.entries(SPELLING_WORD_BANK[lvl] || {}).forEach(([cat, words]) => {
          if (!cats || cats.includes(cat)) {
            words.forEach((w) => poolSet.add(w));
          }
        });
      }
      const wordPool = Array.from(poolSet).slice(0, 80);
      if (wordPool.length === 0) {
        res.status(400).json({ error: 'No matching words available for this competition.' });
        return;
      }

      const [created] = await db
        .insert(spellingCompetitions)
        .values({
          schoolId,
          userId: authUser.id,
          roomId: Number(roomId),
          title: String(title).trim(),
          level: String(level || 'Beginner'),
          wordCount: Math.min(Number(wordCount), wordPool.length),
          durationMinutes: Number(durationMinutes),
          opensAt: String(opensAt || ''),
          closesAt: String(closesAt || ''),
          maxAttempts: Math.max(1, Number(maxAttempts) || 1),
          categories: Array.isArray(categories) ? categories : [],
          wordPool,
          hints,
        })
        .returning();
      res.status(201).json({ competition: created });
    } catch (error) {
      res.status(500).json({ error: 'Failed to create competition' });
    }
  });

  router.patch('/sms/spelling/competitions/:id/close', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const nowLocal = new Date(Date.now() - new Date().getTimezoneOffset() * 60000).toISOString().slice(0, 16);
      const [updated] = await db
        .update(spellingCompetitions)
        .set({ closesAt: nowLocal })
        .where(and(eq(spellingCompetitions.id, Number(req.params['id'])), eq(spellingCompetitions.schoolId, schoolId)))
        .returning();
      res.json({ competition: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to close competition' });
    }
  });

  router.delete('/sms/spelling/competitions/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      await db
        .delete(spellingCompetitions)
        .where(and(eq(spellingCompetitions.id, Number(req.params['id'])), eq(spellingCompetitions.schoolId, req.authUser!.activeSchoolId!)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete competition' });
    }
  });

  router.post('/sms/spelling/attempts', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const { mode, level, competitionId, score, correctCount, totalWords, answers: attemptAns } = req.body ?? {};
      const total = Math.max(1, Number(totalWords) || 1);
      const ok = Math.max(0, Number(correctCount) || 0);
      const pct = Math.round((ok * 100) / total);

      const [attempt] = await db
        .insert(spellingAttempts)
        .values({
          schoolId,
          actorKey: authUser.actorKey,
          actorName: authUser.displayName || authUser.email,
          actorRole: authUser.smsRole,
          mode: String(mode || 'game'),
          level: String(level || 'Beginner'),
          competitionId: competitionId ? Number(competitionId) : null,
          score: Number(score) || 0,
          correctCount: ok,
          totalWords: total,
          pct,
          attemptDate: todayIso(),
          answers: Array.isArray(attemptAns) ? attemptAns : [],
        })
        .returning();

      // Evaluate Certificate Award Eligibility
      const earnedCerts: Array<typeof spellingCertificates.$inferSelect> = [];
      if (mode !== 'gap') {
        const [school] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
        const cfg = {
          ...DEFAULT_SPELLING_CONFIG,
          ...(school?.smsProfile?.spCfg || {}),
          thr: { ...DEFAULT_SPELLING_CONFIG.thr, ...(school?.smsProfile?.spCfg?.thr || {}) },
          title: { ...DEFAULT_SPELLING_CONFIG.title, ...(school?.smsProfile?.spCfg?.title || {}) },
        };

        if (total >= (cfg.minQ || 10)) {
          const existingCerts = await db
            .select()
            .from(spellingCertificates)
            .where(and(eq(spellingCertificates.schoolId, schoolId), eq(spellingCertificates.actorKey, authUser.actorKey)));

          const hasValidType = (t: string) => existingCerts.some((c) => c.certType === t && c.status !== 'revoked');
          const awardTypes: string[] = [];

          const thrMap = cfg.thr as Record<string, number>;
          if (pct >= (thrMap[String(level)] ?? 70) && !hasValidType(String(level))) awardTypes.push(String(level));
          if (level === 'Expert' && pct >= (cfg.thr.Champion ?? 95) && !hasValidType('Champion')) awardTypes.push('Champion');
          if (pct >= (cfg.thr.Outstanding ?? 100) && !hasValidType('Outstanding')) awardTypes.push('Outstanding');

          for (const certType of awardTypes) {
            const title = cfg.title[certType as keyof typeof cfg.title] || `${certType} Spelling Certificate`;
            const certNo = `SPL-${new Date().getFullYear()}-${randAlphaNum(8)}`;
            const [issued] = await db
              .insert(spellingCertificates)
              .values({
                schoolId,
                certNo,
                actorKey: authUser.actorKey,
                recipientName: authUser.displayName || authUser.email,
                schoolName: school?.name || 'School',
                certType,
                level: String(level),
                pct,
                title,
                issuedDate: todayIso(),
                status: 'valid',
              })
              .returning();
            earnedCerts.push(issued);
          }
        }
      }

      res.status(201).json({ attempt, earnedCertificates: earnedCerts });
    } catch (error) {
      console.error('POST /api/sms/spelling/attempts error:', error);
      res.status(500).json({ error: 'Failed to save spelling attempt' });
    }
  });

  router.patch('/sms/spelling/certificates/:certNo/status', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const certNo = String(req.params['certNo'] ?? '');
      const status = req.body?.status === 'revoked' ? 'revoked' : 'valid';
      const [updated] = await db
        .update(spellingCertificates)
        .set({ status })
        .where(and(eq(spellingCertificates.certNo, certNo), eq(spellingCertificates.schoolId, schoolId)))
        .returning();
      res.json({ certificate: updated });
    } catch (error) {
      res.status(500).json({ error: 'Failed to update certificate status' });
    }
  });

  // =====================================================================
  // SCHOOL JSON BACKUP & RESTORE
  // =====================================================================
  router.get('/sms/backup', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const [
        [school],
        terms,
        grades,
        assessments,
        fees,
        clsRows,
        subRows,
        stRows,
        resRows,
        domRows,
        attRows,
        payRows,
      ] = await Promise.all([
        db.select().from(schools).where(eq(schools.id, schoolId)).limit(1),
        db.select().from(schoolTerms).where(eq(schoolTerms.schoolId, schoolId)),
        db.select().from(gradeBands).where(eq(gradeBands.schoolId, schoolId)),
        db.select().from(assessmentComponents).where(eq(assessmentComponents.schoolId, schoolId)),
        db.select().from(feeItems).where(eq(feeItems.schoolId, schoolId)),
        db.select().from(classes).where(eq(classes.schoolId, schoolId)),
        db.select().from(subjects).where(eq(subjects.schoolId, schoolId)),
        db.select({
          id: students.id,
          fullName: students.fullName,
          admissionNo: students.admissionNo,
          className: students.className,
          stream: students.stream,
          sex: students.sex,
          transcriptToken: students.transcriptToken,
        }).from(students).where(eq(students.schoolId, schoolId)),
        db.select().from(studentResults).where(eq(studentResults.schoolId, schoolId)),
        db.select().from(studentDomains).where(eq(studentDomains.schoolId, schoolId)),
        db.select().from(studentAttendance).where(eq(studentAttendance.schoolId, schoolId)),
        db.select().from(payments).where(eq(payments.schoolId, schoolId)),
      ]);

      await logAudit({
        schoolId,
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'SCHOOL_BACKUP_EXPORTED',
        entityType: 'school',
        entityId: schoolId,
      });

      res.json({
        exportedAt: new Date().toISOString(),
        school,
        tables: {
          terms,
          grades,
          assessments,
          fees,
          classes: clsRows,
          subjects: subRows,
          students: stRows,
          results: resRows,
          domains: domRows,
          attendance: attRows,
          payments: payRows,
        },
      });
    } catch (error) {
      res.status(500).json({ error: 'Failed to export backup' });
    }
  });

  router.post('/sms/restore', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const payload = req.body ?? {};
      const tables = payload.tables ?? {};

      if (payload.school && typeof payload.school === 'object') {
        const s = payload.school as Record<string, unknown>;
        const updates: Record<string, unknown> = { updatedAt: new Date() };
        if (typeof s['name'] === 'string' && s['name'].trim()) updates['name'] = s['name'].trim();
        if (typeof s['address'] === 'string') updates['address'] = s['address'];
        if (typeof s['phone'] === 'string') updates['phone'] = s['phone'];
        if (typeof s['email'] === 'string') updates['email'] = s['email'];
        if (typeof s['principalName'] === 'string') updates['principalName'] = s['principalName'];
        if (s['smsProfile'] && typeof s['smsProfile'] === 'object') updates['smsProfile'] = s['smsProfile'];
        await db.update(schools).set(updates).where(eq(schools.id, schoolId));
      }

      if (Array.isArray(tables.terms) && tables.terms.length > 0) {
        await db.delete(schoolTerms).where(eq(schoolTerms.schoolId, schoolId));
        await db.insert(schoolTerms).values(
          tables.terms.map((t: Record<string, unknown>, idx: number) => ({
            schoolId,
            name: String(t['name'] || `Term ${idx + 1}`),
            nextTermBegins: String(t['nextTermBegins'] || ''),
            sortOrder: Number(t['sortOrder'] ?? idx + 1),
          })),
        );
      }

      if (Array.isArray(tables.grades) && tables.grades.length > 0) {
        await db.delete(gradeBands).where(eq(gradeBands.schoolId, schoolId));
        await db.insert(gradeBands).values(
          tables.grades.map((g: Record<string, unknown>) => ({
            schoolId,
            grade: String(g['grade'] || 'C6'),
            minScore: Number(g['minScore'] ?? 0),
            maxScore: Number(g['maxScore'] ?? 100),
            remark: String(g['remark'] || ''),
          })),
        );
      }

      if (Array.isArray(tables.assessments) && tables.assessments.length > 0) {
        await db.delete(assessmentComponents).where(eq(assessmentComponents.schoolId, schoolId));
        await db.insert(assessmentComponents).values(
          tables.assessments.map((a: Record<string, unknown>, idx: number) => ({
            schoolId,
            name: String(a['name'] || 'CA'),
            maxScore: Number(a['maxScore'] ?? 40),
            sortOrder: Number(a['sortOrder'] ?? idx + 1),
          })),
        );
      }

      if (Array.isArray(tables.fees) && tables.fees.length > 0) {
        await db.delete(feeItems).where(eq(feeItems.schoolId, schoolId));
        await db.insert(feeItems).values(
          tables.fees.map((f: Record<string, unknown>) => ({
            schoolId,
            name: String(f['name'] || 'Tuition'),
            amount: Number(f['amount'] ?? 0),
          })),
        );
      }

      const oldToNewStudent = new Map<number, number>();
      if (Array.isArray(tables.students)) {
        const existingStudents = await db.select().from(students).where(eq(students.schoolId, schoolId));
        for (const st of tables.students as Array<Record<string, unknown>>) {
          const adm = String(st['admissionNo'] || '').trim();
          const fullName = String(st['fullName'] || '').trim();
          const className = String(st['className'] || '').trim();
          if (!adm || !fullName) continue;
          const oldId = Number(st['id'] || 0);
          const match = existingStudents.find((e) => e.admissionNo.toLowerCase() === adm.toLowerCase());
          if (match) {
            await db
              .update(students)
              .set({
                fullName,
                className,
                stream: String(st['stream'] || ''),
                sex: String(st['sex'] || 'Male'),
              })
              .where(eq(students.id, match.id));
            if (oldId) oldToNewStudent.set(oldId, match.id);
          } else {
            const [ins] = await db
              .insert(students)
              .values({
                schoolId,
                fullName,
                admissionNo: adm,
                className,
                stream: String(st['stream'] || ''),
                sex: String(st['sex'] || 'Male'),
                transcriptToken: String(st['transcriptToken'] || randAlphaNum(12)),
              })
              .returning();
            if (oldId) oldToNewStudent.set(oldId, ins.id);
          }
        }
      }

      if (Array.isArray(tables.results)) {
        for (const r of tables.results as Array<Record<string, unknown>>) {
          const mappedId = oldToNewStudent.get(Number(r['studentId']));
          if (!mappedId) continue;
          const subjectName = String(r['subjectName'] || '');
          const sessionName = String(r['sessionName'] || '');
          const termName = String(r['termName'] || '');
          const [ex] = await db
            .select()
            .from(studentResults)
            .where(
              and(
                eq(studentResults.schoolId, schoolId),
                eq(studentResults.studentId, mappedId),
                eq(studentResults.subjectName, subjectName),
                eq(studentResults.sessionName, sessionName),
                eq(studentResults.termName, termName),
              ),
            )
            .limit(1);
          if (ex) {
            await db
              .update(studentResults)
              .set({
                caScore: r['caScore'] !== null ? Number(r['caScore']) : null,
                examScore: r['examScore'] !== null ? Number(r['examScore']) : null,
              })
              .where(eq(studentResults.id, ex.id));
          } else {
            await db.insert(studentResults).values({
              schoolId,
              studentId: mappedId,
              subjectName,
              sessionName,
              termName,
              caScore: r['caScore'] !== null ? Number(r['caScore']) : null,
              examScore: r['examScore'] !== null ? Number(r['examScore']) : null,
            });
          }
        }
      }

      await logAudit({
        schoolId,
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'SCHOOL_BACKUP_RESTORED',
        entityType: 'school',
        entityId: schoolId,
      });

      res.json({ restored: true });
    } catch (error) {
      console.error('POST /api/sms/restore error:', error);
      res.status(500).json({ error: 'Failed to restore backup' });
    }
  });

  router.delete('/sms/school-reset', requireActiveSchool, requireSmsPermission('settings'), async (req: AuthRequest, res) => {
    try {
      const schoolId = req.authUser!.activeSchoolId!;
      const confirmName = String(req.body?.confirmSchoolName ?? '').trim();
      const [school] = await db.select().from(schools).where(eq(schools.id, schoolId)).limit(1);
      if (!school || confirmName.toLowerCase() !== school.name.trim().toLowerCase()) {
        res.status(400).json({ error: 'School name confirmation does not match.' });
        return;
      }

      await db.delete(studentResults).where(eq(studentResults.schoolId, schoolId));
      await db.delete(studentDomains).where(eq(studentDomains.schoolId, schoolId));
      await db.delete(studentAttendance).where(eq(studentAttendance.schoolId, schoolId));
      await db.delete(payments).where(eq(payments.schoolId, schoolId));
      await db.delete(teacherAttendanceScans).where(eq(teacherAttendanceScans.schoolId, schoolId));
      await db.delete(cbtResults).where(eq(cbtResults.schoolId, schoolId));
      await db.delete(cbtExams).where(eq(cbtExams.schoolId, schoolId));
      await db.delete(students).where(eq(students.schoolId, schoolId));

      await logAudit({
        schoolId,
        userId: req.authUser!.id,
        userEmail: req.authUser!.email,
        action: 'SCHOOL_DATA_RESET',
        entityType: 'school',
        entityId: schoolId,
      });

      res.json({ reset: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to reset school operational data' });
    }
  });

  // =====================================================================
  // SCIENCE PRACTICALS LAB & PHONE-CAMERA DIGITAL MICROSCOPE
  // =====================================================================
  router.get('/sms/practicals', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      await ensureStarterSciencePracticals(schoolId);

      const [practicals, allLogs, specimens] = await Promise.all([
        db.select().from(sciencePracticals).where(eq(sciencePracticals.schoolId, schoolId)).orderBy(desc(sciencePracticals.id)),
        db.select().from(practicalLabLogs).where(eq(practicalLabLogs.schoolId, schoolId)).orderBy(desc(practicalLabLogs.id)),
        db.select().from(microscopeSpecimens).where(eq(microscopeSpecimens.schoolId, schoolId)).orderBy(desc(microscopeSpecimens.id)),
      ]);

      const visibleLogs =
        authUser.studentId && !hasPerm(req, 'teach')
          ? allLogs.filter((l) => l.actorKey === authUser.actorKey)
          : allLogs;

      res.json({
        practicals,
        logs: visibleLogs.slice(0, 120),
        specimens: specimens.slice(0, 80),
      });
    } catch (error) {
      console.error('GET /api/sms/practicals error:', error);
      res.status(500).json({ error: 'Failed to load science practicals' });
    }
  });

  router.post(
    '/sms/practicals/upload-video',
    requireActiveSchool,
    requireSmsPermission('teach'),
    (req, res, next) => {
      practicalVideoUpload.single('video')(req, res, (err) => {
        if (err) {
          res.status(400).json({ error: err instanceof Error ? err.message : 'Video upload rejected' });
          return;
        }
        next();
      });
    },
    async (req: AuthRequest, res) => {
      try {
        const authUser = req.authUser!;
        if (authUser.studentId) {
          res.status(403).json({ error: 'Only teaching staff can upload practical tutorial videos.' });
          return;
        }
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: 'No video file was uploaded.' });
          return;
        }
        const relPath = path.relative(process.cwd(), file.path);
        const [saved] = await db
          .insert(smsAttachments)
          .values({
            schoolId: authUser.activeSchoolId!,
            fileName: file.originalname,
            storedPath: relPath,
            mimeType: file.mimetype || 'video/mp4',
            fileSize: file.size,
            uploadedByKey: authUser.actorKey,
          })
          .returning();

        res.status(201).json({
          attachmentId: saved.id,
          fileName: saved.fileName,
          fileSize: saved.fileSize,
          mimeType: saved.mimeType,
        });
      } catch (error) {
        console.error('POST /api/sms/practicals/upload-video error:', error);
        res.status(500).json({ error: 'Failed to save uploaded video' });
      }
    },
  );

  router.post('/sms/practicals', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (authUser.studentId) {
        res.status(403).json({ error: 'Only teachers or administrators can publish practical tutorials.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const body = req.body ?? {};
      const subjectName = String(body.subjectName ?? '').trim();
      const classLevel = String(body.classLevel ?? 'SS1–SS3').trim();
      const title = String(body.title ?? '').trim();
      const summary = String(body.summary ?? '').trim();
      const durationMinutes = Math.max(1, Math.min(180, Number(body.durationMinutes) || 12));
      const requestedType = String(body.videoType ?? 'interactive');
      const simulationKey = String(body.simulationKey ?? '').trim();
      const attachmentId = body.attachmentId ? Number(body.attachmentId) : null;
      const apparatus = Array.isArray(body.apparatus)
        ? body.apparatus.map((a: unknown) => String(a).trim()).filter(Boolean)
        : [];
      const steps = Array.isArray(body.steps)
        ? body.steps
            .map((s: Record<string, unknown>, idx: number) => ({
              timestampSec: Math.max(0, Number(s?.timestampSec) || idx * 25),
              heading: String(s?.heading ?? `Step ${idx + 1}`).trim(),
              detail: String(s?.detail ?? '').trim(),
              caution: s?.caution ? String(s.caution).trim() : undefined,
            }))
            .filter((s: { detail: string }) => s.detail.length > 0)
        : [];

      if (!subjectName || !title) {
        res.status(400).json({ error: 'Subject and practical title are required.' });
        return;
      }

      let videoType: 'interactive' | 'upload' | 'embed' = 'interactive';
      let safeVideoUrl = '';

      if (requestedType === 'upload') {
        if (!attachmentId || !Number.isInteger(attachmentId)) {
          res.status(400).json({ error: 'Upload a video file first.' });
          return;
        }
        const [att] = await db
          .select()
          .from(smsAttachments)
          .where(and(eq(smsAttachments.id, attachmentId), eq(smsAttachments.schoolId, schoolId)))
          .limit(1);
        if (!att) {
          res.status(404).json({ error: 'Uploaded video attachment not found for this school.' });
          return;
        }
        videoType = 'upload';
      } else if (requestedType === 'embed') {
        const sanitized = sanitizePracticalVideoUrl(String(body.videoUrl ?? ''));
        safeVideoUrl = sanitized.safeUrl;
        videoType = 'embed';
      }

      const [created] = await db
        .insert(sciencePracticals)
        .values({
          schoolId,
          userId: authUser.id || null,
          subjectName,
          classLevel,
          title,
          summary,
          durationMinutes,
          videoType,
          videoUrl: safeVideoUrl,
          attachmentId: videoType === 'upload' ? attachmentId : null,
          simulationKey: videoType === 'interactive' ? simulationKey || 'generic_lab' : '',
          apparatus,
          steps,
          expectedObservation: String(body.expectedObservation ?? '').trim(),
          safetyNotes: String(body.safetyNotes ?? '').trim(),
          createdByName: authUser.displayName || authUser.email,
        })
        .returning();

      res.status(201).json({ practical: created });
    } catch (error) {
      res.status(400).json({ error: error instanceof Error ? error.message : 'Failed to create practical tutorial' });
    }
  });

  router.delete('/sms/practicals/:id', requireActiveSchool, requireSmsPermission('teach'), async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      if (authUser.studentId) {
        res.status(403).json({ error: 'Only teaching staff can remove practical tutorials.' });
        return;
      }
      const schoolId = authUser.activeSchoolId!;
      const id = Number(req.params['id']);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid practical ID' });
        return;
      }
      await db
        .delete(sciencePracticals)
        .where(and(eq(sciencePracticals.id, id), eq(sciencePracticals.schoolId, schoolId)));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete practical tutorial' });
    }
  });

  router.post('/sms/practicals/:id/logs', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const practicalId = Number(req.params['id']);
      if (!Number.isInteger(practicalId)) {
        res.status(400).json({ error: 'Invalid practical ID' });
        return;
      }
      const [prac] = await db
        .select({ id: sciencePracticals.id })
        .from(sciencePracticals)
        .where(and(eq(sciencePracticals.id, practicalId), eq(sciencePracticals.schoolId, schoolId)))
        .limit(1);
      if (!prac) {
        res.status(404).json({ error: 'Practical tutorial not found' });
        return;
      }
      const readings = Array.isArray(req.body?.readings)
        ? req.body.readings.map((r: Record<string, unknown>) => ({
            label: String(r?.label ?? '').trim(),
            value: String(r?.value ?? '').trim(),
          }))
        : [];
      const observations = String(req.body?.observations ?? '').trim();
      const conclusion = String(req.body?.conclusion ?? '').trim();
      if (!observations && !conclusion && readings.length === 0) {
        res.status(400).json({ error: 'Enter your observations, readings, or conclusion before saving.' });
        return;
      }

      const [saved] = await db
        .insert(practicalLabLogs)
        .values({
          schoolId,
          practicalId,
          actorKey: authUser.actorKey,
          actorName: authUser.displayName || authUser.email,
          actorRole: authUser.smsRole,
          readings,
          observations,
          conclusion,
        })
        .returning();

      res.status(201).json({ log: saved });
    } catch (error) {
      res.status(500).json({ error: 'Failed to save lab notebook log' });
    }
  });

  router.post('/sms/microscope/specimens', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const body = req.body ?? {};
      const specimenName = String(body.specimenName ?? '').trim();
      const imageDataUrl = String(body.imageDataUrl ?? '').trim();
      if (!specimenName || !imageDataUrl) {
        res.status(400).json({ error: 'Specimen name and captured image are required.' });
        return;
      }
      if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(imageDataUrl)) {
        res.status(400).json({ error: 'Invalid image format. Capture PNG, JPEG, or WebP.' });
        return;
      }
      if (imageDataUrl.length > 2_800_000) {
        res.status(400).json({ error: 'Captured snapshot is too large (max ~2 MB).' });
        return;
      }

      const annotations = Array.isArray(body.annotations)
        ? body.annotations.slice(0, 20).map((a: Record<string, unknown>) => ({
            x: Math.max(0, Math.min(100, Number(a?.x) || 50)),
            y: Math.max(0, Math.min(100, Number(a?.y) || 50)),
            label: String(a?.label ?? '').trim().slice(0, 60),
          }))
        : [];

      const [saved] = await db
        .insert(microscopeSpecimens)
        .values({
          schoolId,
          actorKey: authUser.actorKey,
          actorName: authUser.displayName || authUser.email,
          actorRole: authUser.smsRole,
          specimenName,
          sampleType: String(body.sampleType ?? 'Biology').trim(),
          magnification: String(body.magnification ?? '400x').trim(),
          digitalZoom: String(body.digitalZoom ?? '2.0x').trim(),
          filterPreset: String(body.filterPreset ?? 'brightfield').trim(),
          focusLevel: Math.max(0, Math.min(100, Number(body.focusLevel) || 85)),
          brightness: Math.max(20, Math.min(250, Number(body.brightness) || 100)),
          contrast: Math.max(20, Math.min(250, Number(body.contrast) || 110)),
          imageDataUrl,
          annotations,
          observations: String(body.observations ?? '').trim(),
        })
        .returning();

      res.status(201).json({ specimen: saved });
    } catch (error) {
      res.status(500).json({ error: 'Failed to save microscope specimen' });
    }
  });

  router.delete('/sms/microscope/specimens/:id', requireActiveSchool, async (req: AuthRequest, res) => {
    try {
      const authUser = req.authUser!;
      const schoolId = authUser.activeSchoolId!;
      const id = Number(req.params['id']);
      if (!Number.isInteger(id)) {
        res.status(400).json({ error: 'Invalid specimen ID' });
        return;
      }
      const [row] = await db
        .select()
        .from(microscopeSpecimens)
        .where(and(eq(microscopeSpecimens.id, id), eq(microscopeSpecimens.schoolId, schoolId)))
        .limit(1);
      if (!row) {
        res.status(404).json({ error: 'Specimen not found' });
        return;
      }
      if (row.actorKey !== authUser.actorKey && !hasPerm(req, 'teach')) {
        res.status(403).json({ error: 'You can only delete your own specimen captures.' });
        return;
      }
      await db.delete(microscopeSpecimens).where(eq(microscopeSpecimens.id, id));
      res.json({ deleted: true });
    } catch (error) {
      res.status(500).json({ error: 'Failed to delete specimen capture' });
    }
  });

  return router;
}

export { DEFAULT_AFFECTIVE_TRAITS, DEFAULT_PSYCHOMOTOR_TRAITS, DEFAULT_FM_BANDS };
