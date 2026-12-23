import { and, eq, inArray, sql } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  classes,
  curriculumTopics,
  examPapers,
  examQuestions,
  questionOptions,
  questions,
  subjects,
} from '../db/schema.ts';

export class ExamValidationError extends Error {
  statusCode = 400;
  constructor(message: string) {
    super(message);
    this.name = 'ExamValidationError';
  }
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const OBJECTIVE_TYPES = new Set(['MCQ', 'True/False', 'Fill in the Gaps']);

export async function getExamReadiness(params: {
  schoolId: number;
  classId: number;
  subjectId: number;
  term: string;
  topicIds?: number[];
}) {
  const topicFilter = params.topicIds && params.topicIds.length > 0 ? inArray(questions.topicId, params.topicIds) : undefined;

  const matchingQuestions =
    params.classId > 0 && params.subjectId > 0
      ? await db
          .select({
            questionType: questions.questionType,
            approvalStatus: questions.approvalStatus,
          })
          .from(questions)
          .where(
            and(
              eq(questions.schoolId, params.schoolId),
              eq(questions.classId, params.classId),
              eq(questions.subjectId, params.subjectId),
              eq(questions.term, params.term),
              topicFilter,
            ),
          )
      : [];

  let approvedObjective = 0;
  let approvedEssay = 0;
  let pendingObjective = 0;
  let pendingEssay = 0;

  for (const q of matchingQuestions) {
    const isObj = OBJECTIVE_TYPES.has(q.questionType);
    if (q.approvalStatus === 'approved') {
      if (isObj) approvedObjective++;
      else approvedEssay++;
    } else if (q.approvalStatus === 'pending') {
      if (isObj) pendingObjective++;
      else pendingEssay++;
    }
  }

  const topicRows =
    params.classId > 0 && params.subjectId > 0
      ? await db
          .select({
            approvalStatus: curriculumTopics.approvalStatus,
          })
          .from(curriculumTopics)
          .where(
            and(
              eq(curriculumTopics.schoolId, params.schoolId),
              eq(curriculumTopics.classId, params.classId),
              eq(curriculumTopics.subjectId, params.subjectId),
              eq(curriculumTopics.term, params.term),
            ),
          )
      : [];

  let approvedTopics = 0;
  let pendingTopics = 0;
  for (const t of topicRows) {
    if (t.approvalStatus === 'approved') approvedTopics++;
    else if (t.approvalStatus === 'pending') pendingTopics++;
  }

  const bucketRows = await db
    .select({
      classId: questions.classId,
      className: classes.name,
      subjectId: questions.subjectId,
      subjectName: subjects.name,
      term: questions.term,
      approvedCount: sql<number>`count(*) filter (where ${questions.approvalStatus} = 'approved')::int`,
      pendingCount: sql<number>`count(*) filter (where ${questions.approvalStatus} = 'pending')::int`,
    })
    .from(questions)
    .innerJoin(classes, eq(questions.classId, classes.id))
    .innerJoin(subjects, eq(questions.subjectId, subjects.id))
    .where(and(eq(questions.schoolId, params.schoolId), inArray(questions.approvalStatus, ['approved', 'pending'])))
    .groupBy(questions.classId, classes.name, questions.subjectId, subjects.name, questions.term)
    .limit(12);

  return {
    approvedObjective,
    approvedEssay,
    pendingObjective,
    pendingEssay,
    approvedTopics,
    pendingTopics,
    readyBuckets: bucketRows.filter((b) => b.approvedCount + b.pendingCount > 0),
  };
}

function pickByDifficulty<T extends { difficulty: string }>(
  pool: T[],
  targetCount: number,
  distribution: { easy: number; moderate: number; difficult: number },
): T[] {
  if (targetCount <= 0 || pool.length === 0) return [];
  const easyPool = shuffleArray(pool.filter((q) => q.difficulty === 'Easy'));
  const modPool = shuffleArray(pool.filter((q) => q.difficulty === 'Moderate'));
  const diffPool = shuffleArray(pool.filter((q) => q.difficulty === 'Difficult'));

  const totalPct = distribution.easy + distribution.moderate + distribution.difficult || 100;
  const wantEasy = Math.round((targetCount * distribution.easy) / totalPct);
  const wantDiff = Math.round((targetCount * distribution.difficult) / totalPct);
  const wantMod = Math.max(0, targetCount - wantEasy - wantDiff);

  const selected: T[] = [];
  selected.push(...easyPool.slice(0, wantEasy));
  selected.push(...modPool.slice(0, wantMod));
  selected.push(...diffPool.slice(0, wantDiff));

  const pickedSet = new Set(selected);
  if (selected.length < targetCount) {
    for (const item of shuffleArray(pool)) {
      if (!pickedSet.has(item)) {
        selected.push(item);
        pickedSet.add(item);
        if (selected.length >= targetCount) break;
      }
    }
  }

  return selected.slice(0, targetCount);
}

export async function generateExaminationPaper(params: {
  schoolId: number;
  sessionId: number | null;
  classId: number;
  subjectId: number;
  term: string;
  title: string;
  examType: string;
  durationMinutes: number;
  objectiveCount: number;
  essayCount: number;
  topicIds: number[];
  difficultyDistribution: { easy: number; moderate: number; difficult: number };
  instructions: string;
  versionsCount: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  includePending?: boolean;
  userId: number | null;
}) {
  if (!Number.isFinite(params.classId) || params.classId <= 0 || !Number.isFinite(params.subjectId) || params.subjectId <= 0) {
    throw new ExamValidationError('Please select a valid Class Level and Subject first.');
  }

  if (params.objectiveCount <= 0 && params.essayCount <= 0) {
    throw new ExamValidationError('Specify at least 1 Objective or Essay/Theory question for the examination paper.');
  }

  const statusList = params.includePending ? ['approved', 'pending'] : ['approved'];

  const candidateQuestions = await db
    .select()
    .from(questions)
    .where(
      and(
        eq(questions.schoolId, params.schoolId),
        eq(questions.classId, params.classId),
        eq(questions.subjectId, params.subjectId),
        eq(questions.term, params.term),
        inArray(questions.approvalStatus, statusList),
        params.topicIds.length > 0 ? inArray(questions.topicId, params.topicIds) : undefined,
      ),
    );

  const objPool = candidateQuestions.filter((q) => OBJECTIVE_TYPES.has(q.questionType));
  const essayPool = candidateQuestions.filter((q) => !OBJECTIVE_TYPES.has(q.questionType));

  const selectedObj = pickByDifficulty(objPool, params.objectiveCount, params.difficultyDistribution);
  const selectedEssay = pickByDifficulty(essayPool, params.essayCount, params.difficultyDistribution);

  if (selectedObj.length === 0 && selectedEssay.length === 0) {
    if (!params.includePending) {
      const pendingCountRows = await db
        .select({ id: questions.id })
        .from(questions)
        .where(
          and(
            eq(questions.schoolId, params.schoolId),
            eq(questions.classId, params.classId),
            eq(questions.subjectId, params.subjectId),
            eq(questions.term, params.term),
            eq(questions.approvalStatus, 'pending'),
            params.topicIds.length > 0 ? inArray(questions.topicId, params.topicIds) : undefined,
          ),
        );
      if (pendingCountRows.length > 0) {
        throw new ExamValidationError(
          `Found ${pendingCountRows.length} pending question(s) for this class, subject, and term, but none are approved yet. Enable "Include Pending Qs" or approve them in the Question Bank.`,
        );
      }
    }
    throw new ExamValidationError(
      'No matching questions found in the Question Bank for this class, subject, and term. Generate questions from approved curriculum topics first.',
    );
  }

  const totalMarks =
    selectedObj.reduce((s, q) => s + q.marks, 0) + selectedEssay.reduce((s, q) => s + q.marks, 0);

  const [paper] = await db
    .insert(examPapers)
    .values({
      schoolId: params.schoolId,
      sessionId: params.sessionId,
      classId: params.classId,
      subjectId: params.subjectId,
      term: params.term,
      title: params.title.trim(),
      examType: params.examType,
      durationMinutes: params.durationMinutes,
      totalMarks,
      objectiveCount: selectedObj.length,
      essayCount: selectedEssay.length,
      instructions: params.instructions.trim(),
      versionsCount: Math.min(3, Math.max(1, params.versionsCount)),
      shuffleQuestions: params.shuffleQuestions,
      shuffleOptions: params.shuffleOptions,
      status: 'published',
      createdByUserId: params.userId,
    })
    .returning();

  // Load options for selected objective questions so we can persist shuffled optionOrder per version
  const objIds = selectedObj.map((q) => q.id);
  const allOptions =
    objIds.length > 0
      ? await db.select().from(questionOptions).where(inArray(questionOptions.questionId, objIds))
      : [];
  const optionsByQ = new Map<number, string[]>();
  for (const o of allOptions) {
    const arr = optionsByQ.get(o.questionId) ?? [];
    arr.push(o.label);
    optionsByQ.set(o.questionId, arr);
  }

  const versionLetters = ['A', 'B', 'C'].slice(0, paper.versionsCount);
  const examQuestionRows: Array<typeof examQuestions.$inferInsert> = [];

  for (let vIdx = 0; vIdx < versionLetters.length; vIdx++) {
    const versionCode = versionLetters[vIdx];
    const objOrder =
      vIdx === 0 && !params.shuffleQuestions ? selectedObj : params.shuffleQuestions ? shuffleArray(selectedObj) : selectedObj;
    const essayOrder =
      vIdx === 0 && !params.shuffleQuestions ? selectedEssay : params.shuffleQuestions ? shuffleArray(selectedEssay) : selectedEssay;

    objOrder.forEach((q, idx) => {
      const baseLabels = optionsByQ.get(q.id) ?? [];
      const optionOrder =
        baseLabels.length > 1 && params.shuffleOptions && (vIdx > 0 || params.shuffleQuestions)
          ? shuffleArray(baseLabels)
          : baseLabels;
      examQuestionRows.push({
        examPaperId: paper.id,
        questionId: q.id,
        section: 'Section A: Objective',
        versionCode,
        questionNumber: idx + 1,
        marksOverride: q.marks,
        optionOrder: optionOrder.length > 0 ? optionOrder : null,
      });
    });

    essayOrder.forEach((q, idx) => {
      examQuestionRows.push({
        examPaperId: paper.id,
        questionId: q.id,
        section: 'Section B: Essay & Theory',
        versionCode,
        questionNumber: idx + 1,
        marksOverride: q.marks,
        optionOrder: null,
      });
    });
  }

  if (examQuestionRows.length > 0) {
    await db.insert(examQuestions).values(examQuestionRows);
  }

  return paper;
}
