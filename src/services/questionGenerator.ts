import { Type } from '@google/genai';
import { and, eq, inArray } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  aiGenerationJobs,
  answers,
  classes,
  curriculumSubtopics,
  curriculumTopics,
  markingSchemes,
  questionOptions,
  questions,
  schools,
  subjects,
  type ScoringPoint,
} from '../db/schema.ts';
import { DEFAULT_GEMINI_MODEL, generateContentWithRetry, sleep } from './geminiClient.ts';

export type QuestionType =
  | 'MCQ'
  | 'True/False'
  | 'Fill in the Gaps'
  | 'Short Answer'
  | 'Essay'
  | 'Theory'
  | 'Practical'
  | 'Calculation';

export type DifficultyLevel = 'Easy' | 'Moderate' | 'Difficult' | 'Mixed';
export type ExamStandard = 'WAEC' | 'NECO' | 'BECE' | 'School Exam';

function normalizeTextForCompare(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function jaccardSimilarity(a: string, b: string): number {
  const wordsA = new Set(normalizeTextForCompare(a).split(' ').filter((w) => w.length > 2));
  const wordsB = new Set(normalizeTextForCompare(b).split(' ').filter((w) => w.length > 2));
  if (wordsA.size === 0 || wordsB.size === 0) return 0;
  let intersection = 0;
  for (const w of wordsA) {
    if (wordsB.has(w)) intersection++;
  }
  const union = wordsA.size + wordsB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

function shuffleArray<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

interface GeneratedQuestionPayload {
  topicId: number;
  questionType: QuestionType;
  difficulty: 'Easy' | 'Moderate' | 'Difficult';
  questionText: string;
  instructions?: string;
  marks: number;
  options?: Array<{ text: string; isCorrect: boolean }>;
  answerText: string;
  explanation: string;
  scoringPoints?: ScoringPoint[];
  markingNotes?: string;
}

async function generateQuestionBatchWithGemini(params: {
  model: string;
  temperature: number;
  className: string;
  subjectName: string;
  term: string;
  examStandard: ExamStandard;
  topics: Array<{
    id: number;
    topicTitle: string;
    contentBreakdown: string | null;
    subtopics: string[];
  }>;
  batchAssignments: Array<{
    topicId: number;
    questionType: QuestionType;
    difficulty: 'Easy' | 'Moderate' | 'Difficult';
  }>;
  existingSnippets: string[];
}): Promise<GeneratedQuestionPayload[]> {
  const topicLookup = new Map(params.topics.map((t) => [t.id, t]));
  const assignmentText = params.batchAssignments
    .map((a, idx) => {
      const t = topicLookup.get(a.topicId);
      return `${idx + 1}. TopicID=${a.topicId} | Topic="${t?.topicTitle ?? 'General'}" | Content="${(t?.contentBreakdown ?? '').slice(0, 350)}" | Subtopics=[${(t?.subtopics ?? []).slice(0, 6).join('; ')}] | Type=${a.questionType} | Difficulty=${a.difficulty}`;
    })
    .join('\n');

  const avoidText =
    params.existingSnippets.length > 0
      ? `\nDO NOT repeat or paraphrase any of these existing questions:\n${params.existingSnippets
          .slice(-25)
          .map((s) => `- ${s.slice(0, 140)}`)
          .join('\n')}`
      : '';

  const prompt = `You are a Chief Examiner for Nigerian Secondary Schools (${params.examStandard} standard).
Generate exactly ${params.batchAssignments.length} authentic, curriculum-aligned examination questions for:
- Class: ${params.className}
- Subject: ${params.subjectName}
- Term: ${params.term}
- Standard: ${params.examStandard}

Generate one question per slot below, staying strictly faithful to Nigerian NERDC curriculum content for each TopicID:
${assignmentText}
${avoidText}

FORMAT RULES:
- For MCQ: Provide exactly 4 distinct options (1 correct, 3 plausible distractors reflecting common student misconceptions). Do NOT include option letters ("A.", "B.") inside option text, and do NOT put the answer inside questionText.
- For True/False: Provide 2 options ("True" and "False") with isCorrect properly set.
- For Fill in the Gaps: Use "______" in questionText for the missing word/phrase, and put the exact expected answer in answerText.
- For Short Answer, Essay, Theory, Practical, Calculation:
  - Set clear exam instructions (e.g. "Show all steps clearly." or "Answer concisely in 2–3 points.").
  - Provide a thorough model answer in answerText.
  - Provide a granular marking scheme in scoringPoints where each item has { criterion, marks } summing EXACTLY to the question's marks (e.g. 2 marks for Short Answer, 5-10 marks for Essay/Theory/Calculation/Practical).
- Always provide a clear educational explanation in explanation.`;

  const response = await generateContentWithRetry({
    model: params.model || DEFAULT_GEMINI_MODEL,
    contents: prompt,
    config: {
      temperature: params.temperature,
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                topicId: { type: Type.INTEGER },
                questionType: { type: Type.STRING },
                difficulty: { type: Type.STRING },
                questionText: { type: Type.STRING },
                instructions: { type: Type.STRING, nullable: true },
                marks: { type: Type.INTEGER },
                options: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      text: { type: Type.STRING },
                      isCorrect: { type: Type.BOOLEAN },
                    },
                    required: ['text', 'isCorrect'],
                  },
                },
                answerText: { type: Type.STRING },
                explanation: { type: Type.STRING },
                markingNotes: { type: Type.STRING, nullable: true },
                scoringPoints: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      criterion: { type: Type.STRING },
                      marks: { type: Type.INTEGER },
                      notes: { type: Type.STRING, nullable: true },
                    },
                    required: ['criterion', 'marks'],
                  },
                },
              },
              required: ['topicId', 'questionType', 'difficulty', 'questionText', 'marks', 'answerText', 'explanation'],
            },
          },
        },
        required: ['items'],
      },
    },
  });

  const parsed = JSON.parse(response.text || '{}') as {
    items?: GeneratedQuestionPayload[];
  };
  return parsed.items ?? [];
}

async function persistGeneratedQuestion(params: {
  schoolId: number;
  sessionId: number | null;
  classId: number;
  subjectId: number;
  term: string;
  examStandard: ExamStandard;
  userId: number | null;
  generationJobId: number | null;
  autoApprove: boolean;
  payload: GeneratedQuestionPayload;
  fallbackTopicId: number;
}): Promise<number> {
  const { payload } = params;
  const qType = payload.questionType;
  const difficulty =
    payload.difficulty === 'Easy' || payload.difficulty === 'Difficult' ? payload.difficulty : 'Moderate';

  const isObjective = qType === 'MCQ' || qType === 'True/False' || qType === 'Fill in the Gaps';
  const totalMarks = Math.max(1, Number(payload.marks) || (isObjective ? 1 : 10));

  const [insertedQ] = await db
    .insert(questions)
    .values({
      schoolId: params.schoolId,
      sessionId: params.sessionId,
      classId: params.classId,
      subjectId: params.subjectId,
      topicId: payload.topicId || params.fallbackTopicId,
      term: params.term,
      questionType: qType,
      difficulty,
      examStandard: params.examStandard,
      questionText: payload.questionText.trim(),
      instructions: payload.instructions?.trim() || null,
      marks: totalMarks,
      approvalStatus: params.autoApprove ? 'approved' : 'pending',
      aiGenerated: true,
      generationJobId: params.generationJobId,
      createdByUserId: params.userId,
      approvedByUserId: params.autoApprove ? params.userId : null,
    })
    .returning();

  let correctLabel: string | null = null;
  let answerText = payload.answerText.trim();

  if (qType === 'MCQ') {
    const rawOpts = (payload.options ?? []).slice(0, 4);
    while (rawOpts.length < 4) {
      rawOpts.push({ text: `Option ${rawOpts.length + 1}`, isCorrect: false });
    }
    // Ensure exactly one correct option
    const correctCount = rawOpts.filter((o) => o.isCorrect).length;
    if (correctCount === 0) {
      rawOpts[0].isCorrect = true;
    } else if (correctCount > 1) {
      let seen = false;
      for (const o of rawOpts) {
        if (o.isCorrect) {
          if (seen) o.isCorrect = false;
          else seen = true;
        }
      }
    }
    // Randomize correct answer position across A, B, C, D
    const shuffled = shuffleArray(rawOpts);
    const labels = ['A', 'B', 'C', 'D'];
    await db.insert(questionOptions).values(
      shuffled.map((opt, idx) => {
        if (opt.isCorrect) {
          correctLabel = labels[idx];
          answerText = opt.text;
        }
        return {
          questionId: insertedQ.id,
          label: labels[idx],
          optionText: opt.text.replace(/^[A-D][.)]\s*/i, '').trim(),
          isCorrect: opt.isCorrect,
          sortOrder: idx + 1,
        };
      }),
    );
  } else if (qType === 'True/False') {
    const tfOpts = payload.options && payload.options.length >= 2
      ? payload.options.slice(0, 2)
      : [
          { text: 'True', isCorrect: answerText.toLowerCase().includes('true') },
          { text: 'False', isCorrect: !answerText.toLowerCase().includes('true') },
        ];
    await db.insert(questionOptions).values(
      tfOpts.map((opt, idx) => {
        if (opt.isCorrect) {
          correctLabel = opt.text;
          answerText = opt.text;
        }
        return {
          questionId: insertedQ.id,
          label: opt.text,
          optionText: opt.text,
          isCorrect: opt.isCorrect,
          sortOrder: idx + 1,
        };
      }),
    );
  }

  await db.insert(answers).values({
    questionId: insertedQ.id,
    schoolId: params.schoolId,
    correctOptionLabel: correctLabel,
    answerText,
    explanation: payload.explanation?.trim() || null,
  });

  if (!isObjective || (payload.scoringPoints && payload.scoringPoints.length > 0)) {
    const points =
      payload.scoringPoints && payload.scoringPoints.length > 0
        ? payload.scoringPoints
        : [{ criterion: 'Accurate and complete response matching curriculum concepts', marks: totalMarks }];
    const pointsSum = points.reduce((sum, p) => sum + (Number(p.marks) || 0), 0);
    await db.insert(markingSchemes).values({
      questionId: insertedQ.id,
      schoolId: params.schoolId,
      totalMarks: pointsSum > 0 ? pointsSum : totalMarks,
      scoringPoints: points,
      markingNotes: payload.markingNotes ?? null,
    });
  }

  return insertedQ.id;
}

export async function generateSingleOrSmallBatchQuestions(params: {
  schoolId: number;
  sessionId: number | null;
  classId: number;
  subjectId: number;
  term: string;
  topicIds: number[];
  questionType: QuestionType;
  count: number;
  difficulty: DifficultyLevel;
  examStandard: ExamStandard;
  userId: number | null;
  autoApprove?: boolean;
}) {
  const [school] = await db.select().from(schools).where(eq(schools.id, params.schoolId)).limit(1);
  const [classRow] = await db
    .select()
    .from(classes)
    .where(and(eq(classes.id, params.classId), eq(classes.schoolId, params.schoolId)))
    .limit(1);
  const [subjectRow] = await db
    .select()
    .from(subjects)
    .where(and(eq(subjects.id, params.subjectId), eq(subjects.schoolId, params.schoolId)))
    .limit(1);

  if (!classRow || !subjectRow) {
    throw new Error('Selected class or subject not found for this school.');
  }

  const approvedTopics = await db
    .select()
    .from(curriculumTopics)
    .where(
      and(
        eq(curriculumTopics.schoolId, params.schoolId),
        eq(curriculumTopics.classId, params.classId),
        eq(curriculumTopics.subjectId, params.subjectId),
        eq(curriculumTopics.approvalStatus, 'approved'),
        params.topicIds.length > 0 ? inArray(curriculumTopics.id, params.topicIds) : eq(curriculumTopics.term, params.term),
      ),
    );

  if (approvedTopics.length === 0) {
    throw new Error(
      'No approved curriculum topics found for this selection. Only approved curriculum records can be used for official question generation.',
    );
  }

  const topicIds = approvedTopics.map((t) => t.id);
  const subtopicRows = await db
    .select()
    .from(curriculumSubtopics)
    .where(inArray(curriculumSubtopics.topicId, topicIds));

  const subtopicsByTopic = new Map<number, string[]>();
  for (const st of subtopicRows) {
    const arr = subtopicsByTopic.get(st.topicId) ?? [];
    arr.push(st.strand ? `${st.strand}: ${st.title}` : st.title);
    subtopicsByTopic.set(st.topicId, arr);
  }

  const existingQuestions = await db
    .select({ questionText: questions.questionText })
    .from(questions)
    .where(
      and(
        eq(questions.schoolId, params.schoolId),
        eq(questions.classId, params.classId),
        eq(questions.subjectId, params.subjectId),
      ),
    );
  const existingTexts = existingQuestions.map((q) => q.questionText);

  const count = Math.min(20, Math.max(1, params.count));
  const difficulties: Array<'Easy' | 'Moderate' | 'Difficult'> = ['Easy', 'Moderate', 'Difficult'];
  const assignments = Array.from({ length: count }, (_, idx) => {
    const topic = approvedTopics[idx % approvedTopics.length];
    const diff =
      params.difficulty === 'Mixed' ? difficulties[idx % difficulties.length] : params.difficulty;
    return {
      topicId: topic.id,
      questionType: params.questionType,
      difficulty: diff,
    };
  });

  const aiSettings = school?.aiSettings;
  const generated = await generateQuestionBatchWithGemini({
    model: aiSettings?.defaultModel || DEFAULT_GEMINI_MODEL,
    temperature: aiSettings?.temperature ?? 0.4,
    className: classRow.name,
    subjectName: subjectRow.name,
    term: params.term,
    examStandard: params.examStandard,
    topics: approvedTopics.map((t) => ({
      id: t.id,
      topicTitle: t.topicTitle,
      contentBreakdown: t.contentBreakdown,
      subtopics: subtopicsByTopic.get(t.id) ?? [],
    })),
    batchAssignments: assignments,
    existingSnippets: existingTexts,
  });

  const savedIds: number[] = [];
  let duplicateSkipped = 0;

  for (const item of generated) {
    const isDup = existingTexts.some((t) => jaccardSimilarity(t, item.questionText) > 0.72);
    if (isDup) {
      duplicateSkipped++;
      continue;
    }
    existingTexts.push(item.questionText);
    const id = await persistGeneratedQuestion({
      schoolId: params.schoolId,
      sessionId: params.sessionId,
      classId: params.classId,
      subjectId: params.subjectId,
      term: params.term,
      examStandard: params.examStandard,
      userId: params.userId,
      generationJobId: null,
      autoApprove: Boolean(params.autoApprove),
      payload: item,
      fallbackTopicId: approvedTopics[0].id,
    });
    savedIds.push(id);
  }

  return { savedIds, duplicateSkipped };
}

export async function runBulkQuestionGenerationJob(params: {
  jobId: number;
  schoolId: number;
  sessionId: number | null;
  classId: number;
  subjectId: number;
  term: string;
  topicIds: number[];
  requestedCount: number;
  difficulty: DifficultyLevel;
  examStandard: ExamStandard;
  objectiveRatio: number; // 0..100
  objectiveType: 'MCQ' | 'True/False' | 'Fill in the Gaps';
  essayType: 'Essay' | 'Theory' | 'Short Answer' | 'Practical' | 'Calculation';
  randomize: boolean;
  userId: number | null;
}) {
  try {
    await db
      .update(aiGenerationJobs)
      .set({ status: 'running' })
      .where(eq(aiGenerationJobs.id, params.jobId));

    const [school] = await db.select().from(schools).where(eq(schools.id, params.schoolId)).limit(1);
    const [classRow] = await db.select().from(classes).where(eq(classes.id, params.classId)).limit(1);
    const [subjectRow] = await db.select().from(subjects).where(eq(subjects.id, params.subjectId)).limit(1);

    if (!classRow || !subjectRow) {
      throw new Error('Class or subject not found.');
    }

    const approvedTopics = await db
      .select()
      .from(curriculumTopics)
      .where(
        and(
          eq(curriculumTopics.schoolId, params.schoolId),
          eq(curriculumTopics.classId, params.classId),
          eq(curriculumTopics.subjectId, params.subjectId),
          eq(curriculumTopics.approvalStatus, 'approved'),
          params.topicIds.length > 0 ? inArray(curriculumTopics.id, params.topicIds) : eq(curriculumTopics.term, params.term),
        ),
      );

    if (approvedTopics.length === 0) {
      throw new Error('No approved curriculum topics found for this bulk generation scope.');
    }

    const topicIds = approvedTopics.map((t) => t.id);
    const subtopicRows = await db
      .select()
      .from(curriculumSubtopics)
      .where(inArray(curriculumSubtopics.topicId, topicIds));

    const subtopicsByTopic = new Map<number, string[]>();
    for (const st of subtopicRows) {
      const arr = subtopicsByTopic.get(st.topicId) ?? [];
      arr.push(st.strand ? `${st.strand}: ${st.title}` : st.title);
      subtopicsByTopic.set(st.topicId, arr);
    }

    const existingQuestions = await db
      .select({ questionText: questions.questionText })
      .from(questions)
      .where(
        and(
          eq(questions.schoolId, params.schoolId),
          eq(questions.classId, params.classId),
          eq(questions.subjectId, params.subjectId),
        ),
      );
    const existingTexts = existingQuestions.map((q) => q.questionText);

    const objCount = Math.round((params.requestedCount * params.objectiveRatio) / 100);
    const difficulties: Array<'Easy' | 'Moderate' | 'Difficult'> = ['Easy', 'Moderate', 'Difficult'];

    // Distribute across all selected topics evenly
    const slots = Array.from({ length: params.requestedCount }, (_, idx) => {
      const topic = approvedTopics[idx % approvedTopics.length];
      const questionType: QuestionType = idx < objCount ? params.objectiveType : params.essayType;
      const difficulty =
        params.difficulty === 'Mixed' ? difficulties[idx % difficulties.length] : params.difficulty;
      return { topicId: topic.id, questionType, difficulty };
    });

    const orderedSlots = params.randomize ? shuffleArray(slots) : slots;
    const batchSize = Math.min(10, Math.max(5, school?.aiSettings?.maxBatchSize ?? 8));
    const savedQuestionIds: number[] = [];
    let duplicateSkippedCount = 0;

    for (let i = 0; i < orderedSlots.length; i += batchSize) {
      if (i > 0) {
        await sleep(1500);
      }
      const batch = orderedSlots.slice(i, i + batchSize);
      const generated = await generateQuestionBatchWithGemini({
        model: school?.aiSettings?.defaultModel || DEFAULT_GEMINI_MODEL,
        temperature: school?.aiSettings?.temperature ?? 0.4,
        className: classRow.name,
        subjectName: subjectRow.name,
        term: params.term,
        examStandard: params.examStandard,
        topics: approvedTopics.map((t) => ({
          id: t.id,
          topicTitle: t.topicTitle,
          contentBreakdown: t.contentBreakdown,
          subtopics: subtopicsByTopic.get(t.id) ?? [],
        })),
        batchAssignments: batch,
        existingSnippets: existingTexts,
      });

      for (const item of generated) {
        const isDup = existingTexts.some((t) => jaccardSimilarity(t, item.questionText) > 0.72);
        if (isDup) {
          duplicateSkippedCount++;
          continue;
        }
        existingTexts.push(item.questionText);
        const qId = await persistGeneratedQuestion({
          schoolId: params.schoolId,
          sessionId: params.sessionId,
          classId: params.classId,
          subjectId: params.subjectId,
          term: params.term,
          examStandard: params.examStandard,
          userId: params.userId,
          generationJobId: params.jobId,
          autoApprove: false,
          payload: item,
          fallbackTopicId: approvedTopics[0].id,
        });
        savedQuestionIds.push(qId);
      }

      await db
        .update(aiGenerationJobs)
        .set({
          completedCount: Math.min(params.requestedCount, i + batch.length),
          savedQuestionIds,
          duplicateSkippedCount,
        })
        .where(eq(aiGenerationJobs.id, params.jobId));
    }

    await db
      .update(aiGenerationJobs)
      .set({
        status: 'completed',
        completedCount: params.requestedCount,
        savedQuestionIds,
        duplicateSkippedCount,
        completedAt: new Date(),
      })
      .where(eq(aiGenerationJobs.id, params.jobId));
  } catch (error) {
    console.error('Bulk generation error:', error);
    await db
      .update(aiGenerationJobs)
      .set({
        status: 'failed',
        errorMessage: error instanceof Error ? error.message : 'Bulk generation failed',
        completedAt: new Date(),
      })
      .where(eq(aiGenerationJobs.id, params.jobId));
  }
}
