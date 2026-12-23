import { eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  assessmentComponents,
  classQrCodes,
  classes,
  feeItems,
  gradeBands,
  lessonPeriods,
  schoolTerms,
  type SchoolSubscriptionInfo,
} from '../db/schema.ts';

export const WAEC_DEFAULT_GRADES = [
  { grade: 'A1', minScore: 75, maxScore: 100, remark: 'Excellent' },
  { grade: 'B2', minScore: 70, maxScore: 74, remark: 'Very Good' },
  { grade: 'B3', minScore: 65, maxScore: 69, remark: 'Good' },
  { grade: 'C4', minScore: 60, maxScore: 64, remark: 'Credit' },
  { grade: 'C5', minScore: 55, maxScore: 59, remark: 'Credit' },
  { grade: 'C6', minScore: 50, maxScore: 54, remark: 'Credit' },
  { grade: 'D7', minScore: 45, maxScore: 49, remark: 'Pass' },
  { grade: 'E8', minScore: 40, maxScore: 44, remark: 'Pass' },
  { grade: 'F9', minScore: 0, maxScore: 39, remark: 'Fail' },
];

export const PERMISSION_LABELS: Record<string, string> = {
  settings: 'Manage settings',
  users: 'Manage users',
  students: 'Add / edit / delete students',
  scores: 'Enter scores (Form Master: own class only)',
  fees: 'Fees & receipts',
  results: 'View all results & documents',
  attend: 'Take attendance (Form Master: own class only)',
  teach: 'Teaching tools: lesson plans, questions, papers, CBT',
  jamb: 'Access JAMB CBT practice',
  supervise: 'Supervise teachers: view lesson plans, papers and class scans',
  spell: 'Use Spelling Master',
  domains: 'Affective and psychomotor domains and Form Master comments',
  own: 'View own result only',
};

export const DEFAULT_ROLES_MATRIX: Record<string, string[]> = {
  Administrator: ['settings', 'users', 'students', 'scores', 'fees', 'results', 'attend', 'teach', 'jamb', 'supervise', 'spell', 'domains'],
  'Admission Officer': ['students', 'spell'],
  'Form Master': ['scores', 'attend', 'teach', 'jamb', 'spell', 'domains'],
  Teacher: ['teach', 'attend', 'jamb', 'spell'],
  Principal: ['students', 'scores', 'fees', 'results', 'attend', 'supervise', 'teach', 'jamb', 'spell', 'domains'],
  'Vice Principal': ['students', 'scores', 'results', 'attend', 'supervise', 'teach', 'jamb', 'spell', 'domains'],
  Student: ['own', 'jamb', 'spell'],
  Viewer: ['results'],
};

export const DEFAULT_AFFECTIVE_TRAITS =
  'Punctuality\nNeatness\nPoliteness\nHonesty\nAttentiveness\nPerseverance\nSelf-control\nRelationship with others\nLeadership';

export const DEFAULT_PSYCHOMOTOR_TRAITS =
  'Handwriting\nVerbal fluency\nGames\nSports\nHandling of tools\nDrawing and painting\nMusical skills\nCrafts';

export const DEFAULT_FM_BANDS =
  '80|{name} has achieved an excellent result this term. Outstanding performance; keep it up.\n' +
  '70|{name} has done very well this term. Keep working hard to reach the top.\n' +
  '60|A good result. {name} can do even better with more effort and regular revision.\n' +
  '50|A fair result. {name} should put in more effort, especially in the weaker subjects.\n' +
  '40|A weak result. {name} must work much harder and seek help from the teachers.\n' +
  '0|A poor result. {name} needs serious improvement and closer attention to studies.';

export const DEFAULT_LESSON_PERIODS = [
  { name: 'Period 1', startTime: '08:00', endTime: '08:40' },
  { name: 'Period 2', startTime: '08:40', endTime: '09:20' },
  { name: 'Period 3', startTime: '09:20', endTime: '10:00' },
  { name: 'Period 4', startTime: '10:00', endTime: '10:40' },
  { name: 'Period 5', startTime: '11:00', endTime: '11:40' },
  { name: 'Period 6', startTime: '11:40', endTime: '12:20' },
  { name: 'Period 7', startTime: '12:20', endTime: '13:00' },
  { name: 'Period 8', startTime: '13:00', endTime: '13:40' },
];

export function expandClassArmNames(clsRows: Array<{ name: string; arms?: string | null }>): string[] {
  return clsRows.flatMap((c) => {
    const raw = (c.arms || '').trim();
    if (!raw) return [c.name];
    const parts = raw.split(',').map((a) => a.trim()).filter(Boolean);
    return parts.length ? parts.map((a) => `${c.name} ${a}`) : [c.name];
  });
}

export function expandClassArmOptions(
  clsRows: Array<{ id?: number; name: string; arms?: string | null; stream?: string | null }>,
): Array<{ classId?: number; name: string; stream: string; baseClass: string }> {
  return clsRows.flatMap((c) => {
    const raw = (c.arms || '').trim();
    const stream = (c.stream || '').trim();
    if (!raw) {
      return [{ classId: c.id, name: c.name, stream, baseClass: c.name }];
    }
    const parts = raw.split(',').map((a) => a.trim()).filter(Boolean);
    if (!parts.length) {
      return [{ classId: c.id, name: c.name, stream, baseClass: c.name }];
    }
    return parts.map((a) => ({
      classId: c.id,
      name: `${c.name} ${a}`,
      stream,
      baseClass: c.name,
    }));
  });
}

export const expandClassArms = expandClassArmNames;

export function normalizeSchoolSubscription(
  sub: Partial<SchoolSubscriptionInfo> | undefined,
  regCode = 'SCH',
): SchoolSubscriptionInfo {
  const defaultExpiry = new Date(Date.now() + 90 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
  const plan = sub?.plan || 'professional';
  const defaultMax =
    plan === 'enterprise' ? 2500 : plan === 'professional' ? 600 : plan === 'starter' ? 200 : 120;
  return {
    plan,
    status: sub?.status || 'active',
    billingCycle: sub?.billingCycle || 'termly',
    maxStudents: Number(sub?.maxStudents) || defaultMax,
    expiresAt: sub?.expiresAt || defaultExpiry,
    licenseKey: sub?.licenseKey || `SCHQ-${regCode.replace(/[^A-Z0-9]/gi, '').slice(0, 8).toUpperCase()}-2026`,
    amountNaira:
      sub?.amountNaira ??
      (plan === 'enterprise' ? 180000 : plan === 'professional' ? 75000 : plan === 'starter' ? 35000 : 0),
    updatedAt: sub?.updatedAt || new Date().toISOString().slice(0, 10),
  };
}

function randomCode(len = 6): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let out = '';
  for (let i = 0; i < len; i++) {
    out += chars[Math.floor(Math.random() * chars.length)];
  }
  return out;
}

const inFlightSmsSeeds = new Map<number, Promise<void>>();

export async function ensureSchoolSmsDefaults(schoolId: number): Promise<void> {
  const existing = inFlightSmsSeeds.get(schoolId);
  if (existing) {
    await existing;
    return;
  }

  const p = (async () => {
    const terms = await db.select().from(schoolTerms).where(eq(schoolTerms.schoolId, schoolId));
    if (terms.length === 0) {
      await db.insert(schoolTerms).values([
        { schoolId, name: 'First Term', nextTermBegins: '', sortOrder: 1 },
        { schoolId, name: 'Second Term', nextTermBegins: '', sortOrder: 2 },
        { schoolId, name: 'Third Term', nextTermBegins: '', sortOrder: 3 },
      ]);
    }

    const grades = await db.select().from(gradeBands).where(eq(gradeBands.schoolId, schoolId));
    if (grades.length === 0) {
      await db.insert(gradeBands).values(
        WAEC_DEFAULT_GRADES.map((g) => ({
          schoolId,
          grade: g.grade,
          minScore: g.minScore,
          maxScore: g.maxScore,
          remark: g.remark,
        })),
      );
    }

    const assess = await db.select().from(assessmentComponents).where(eq(assessmentComponents.schoolId, schoolId));
    if (assess.length === 0) {
      await db.insert(assessmentComponents).values([
        { schoolId, name: 'CA 1', maxScore: 20, sortOrder: 1 },
        { schoolId, name: 'CA 2', maxScore: 20, sortOrder: 2 },
        { schoolId, name: 'Exam', maxScore: 60, sortOrder: 3 },
      ]);
    }

    const fees = await db.select().from(feeItems).where(eq(feeItems.schoolId, schoolId));
    if (fees.length === 0) {
      await db.insert(feeItems).values([{ schoolId, name: 'Tuition', amount: 0 }]);
    }

    const periods = await db.select().from(lessonPeriods).where(eq(lessonPeriods.schoolId, schoolId));
    if (periods.length === 0) {
      await db.insert(lessonPeriods).values(
        DEFAULT_LESSON_PERIODS.map((lp) => ({
          schoolId,
          name: lp.name,
          startTime: lp.startTime,
          endTime: lp.endTime,
        })),
      );
    }

    // Ensure class QR codes exist for each class arm
    const clsList = await db.select().from(classes).where(eq(classes.schoolId, schoolId));
    const armNames = expandClassArms(clsList);
    if (armNames.length > 0) {
      const existingCodes = await db.select().from(classQrCodes).where(eq(classQrCodes.schoolId, schoolId));
      const existingSet = new Set(existingCodes.map((c) => c.className));
      const missing = armNames.filter((n) => !existingSet.has(n));
      for (const className of missing) {
        await db.insert(classQrCodes).values({
          schoolId,
          className,
          code: randomCode(6),
        });
      }
    }
  })().finally(() => {
    inFlightSmsSeeds.delete(schoolId);
  });

  inFlightSmsSeeds.set(schoolId, p);
  await p;
}
