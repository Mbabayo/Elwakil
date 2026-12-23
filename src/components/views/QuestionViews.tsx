import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Eye,
  FileUp,
  Layers,
  Loader2,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import type {
  BulkGenerationJob,
  ClassLevel,
  CurriculumTopic,
  MenuId,
  QuestionItem,
  ScoringPoint,
  Subject,
} from '../../types';

const QUESTION_TYPES = [
  'MCQ',
  'True/False',
  'Fill in the Gaps',
  'Short Answer',
  'Essay',
  'Theory',
  'Practical',
  'Calculation',
] as const;

async function downloadWithAuth(url: string, schoolId: number, filename: string) {
  const res = await authFetch(url, { headers: { 'x-school-id': String(schoolId) } });
  if (!res.ok) throw new Error('Download failed');
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = objectUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}

export function QuestionGeneratorView({
  schoolId,
  classes,
  subjects,
  canAutoApprove,
  onNavigate,
}: {
  schoolId: number;
  classes: ClassLevel[];
  subjects: Subject[];
  canAutoApprove: boolean;
  onNavigate: (menu: MenuId) => void;
}) {
  const [classId, setClassId] = useState<number>(classes[3]?.id ?? classes[0]?.id ?? 0);
  const [subjectId, setSubjectId] = useState<number>(subjects[0]?.id ?? 0);
  const [term, setTerm] = useState('First Term');
  const [approvedTopics, setApprovedTopics] = useState<CurriculumTopic[]>([]);
  const [selectedTopicIds, setSelectedTopicIds] = useState<number[]>([]);
  const [questionType, setQuestionType] = useState<string>('MCQ');
  const [count, setCount] = useState<number>(5);
  const [difficulty, setDifficulty] = useState<string>('Moderate');
  const [examStandard, setExamStandard] = useState<string>('WAEC');
  const [autoApprove, setAutoApprove] = useState<boolean>(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resultMsg, setResultMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!classId && classes.length > 0) setClassId(classes[3]?.id ?? classes[0].id);
  }, [classes, classId]);

  useEffect(() => {
    if (!subjectId && subjects.length > 0) setSubjectId(subjects[0].id);
  }, [subjects, subjectId]);

  useEffect(() => {
    if (!classId || !subjectId) {
      setApprovedTopics([]);
      return;
    }
    async function loadApproved() {
      try {
        const qs = new URLSearchParams({
          classId: String(classId),
          subjectId: String(subjectId),
          term,
          approvalStatus: 'approved',
        });
        const res = await authFetch(`/api/curriculum/topics?${qs.toString()}`, {
          headers: { 'x-school-id': String(schoolId) },
        });
        if (!res.ok) throw new Error('Failed to load approved topics');
        const data = (await res.json()) as { topics?: CurriculumTopic[] };
        setApprovedTopics(data.topics ?? []);
        setSelectedTopicIds([]);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load approved topics');
      }
    }
    void loadApproved();
  }, [schoolId, classId, subjectId, term]);

  const handleGenerate = async (e: FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    setResultMsg(null);
    try {
      const res = await authFetch('/api/ai/generate-questions', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          classId,
          subjectId,
          term,
          topicIds: selectedTopicIds,
          questionType,
          count,
          difficulty,
          examStandard,
          autoApprove,
        }),
      });
      const data = (await res.json()) as { savedIds?: number[]; duplicateSkipped?: number; error?: string };
      if (!res.ok) throw new Error(data.error || 'Generation failed');
      setResultMsg(
        `Generated and saved ${data.savedIds?.length ?? 0} ${questionType} question(s) to the Question Bank${
          data.duplicateSkipped ? ` (${data.duplicateSkipped} duplicate skipped)` : ''
        }.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate questions');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">AI Question Generator</h1>
          <p className="text-xs text-slate-500">
            Generate curriculum-aligned WAEC, NECO, BECE, or School Exam questions strictly from approved topics.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onNavigate('question_bank')}
          className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white text-xs font-semibold cursor-pointer"
        >
          View Question Bank →
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}
      {resultMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-[#15803D] font-medium flex items-center justify-between gap-2">
          <span>{resultMsg}</span>
          <button
            type="button"
            onClick={() => onNavigate('question_bank')}
            className="underline font-bold cursor-pointer"
          >
            Inspect in Bank
          </button>
        </div>
      )}

      <form onSubmit={handleGenerate} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="grid md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Class Level</label>
            <select
              value={classId}
              onChange={(e) => setClassId(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {subjects.length === 0 && <option value={0}>No subjects found</option>}
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Term</label>
            <select
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="First Term">First Term</option>
              <option value="Second Term">Second Term</option>
              <option value="Third Term">Third Term</option>
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <label className="text-xs font-semibold text-slate-700">
              Approved Curriculum Topics ({approvedTopics.length} available)
            </label>
            {approvedTopics.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  setSelectedTopicIds(
                    selectedTopicIds.length === approvedTopics.length ? [] : approvedTopics.map((t) => t.id),
                  )
                }
                className="text-xs text-[#0284C7] font-semibold cursor-pointer"
              >
                {selectedTopicIds.length === approvedTopics.length ? 'Clear Selection' : 'Select All Topics'}
              </button>
            )}
          </div>
          {approvedTopics.length === 0 ? (
            <div className="p-4 border border-dashed border-amber-300 bg-amber-50/50 rounded-lg text-xs text-amber-800 flex flex-wrap items-center justify-between gap-2">
              <span>
                No approved curriculum topics found for this Class, Subject, and Term yet. Only approved topics can be
                used for official question generation.
              </span>
              <button
                type="button"
                onClick={() => onNavigate('curriculum_review')}
                className="px-3 py-1.5 rounded bg-[#0B1F3A] text-white font-semibold cursor-pointer"
              >
                Review &amp; Approve Topics
              </button>
            </div>
          ) : (
            <div className="max-h-44 overflow-y-auto border border-slate-200 rounded-lg p-3 grid md:grid-cols-2 gap-2 text-xs">
              {approvedTopics.map((t) => (
                <label
                  key={t.id}
                  className="flex items-start gap-2 p-2 rounded border border-slate-100 hover:bg-slate-50 cursor-pointer"
                >
                  <input
                    type="checkbox"
                    checked={selectedTopicIds.includes(t.id)}
                    onChange={(e) =>
                      setSelectedTopicIds((prev) =>
                        e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id),
                      )
                    }
                    className="mt-0.5"
                  />
                  <span>
                    <strong className="text-[#0B1F3A]">{t.weekLabel ? `${t.weekLabel}: ` : ''}</strong>
                    {t.topicTitle}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Question Type</label>
            <select
              value={questionType}
              onChange={(e) => setQuestionType(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {QUESTION_TYPES.map((qt) => (
                <option key={qt} value={qt}>
                  {qt}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Number of Questions (1–20)</label>
            <input
              type="number"
              min={1}
              max={20}
              value={count}
              onChange={(e) => setCount(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Difficulty Level</label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="Easy">Easy</option>
              <option value="Moderate">Moderate</option>
              <option value="Difficult">Difficult</option>
              <option value="Mixed">Mixed</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Examination Standard</label>
            <select
              value={examStandard}
              onChange={(e) => setExamStandard(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="WAEC">WAEC</option>
              <option value="NECO">NECO</option>
              <option value="BECE">BECE</option>
              <option value="School Exam">School Exam</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          {canAutoApprove ? (
            <label className="inline-flex items-center gap-2 text-xs text-slate-700">
              <input
                type="checkbox"
                checked={autoApprove}
                onChange={(e) => setAutoApprove(e.target.checked)}
              />
              Auto-approve generated questions immediately
            </label>
          ) : (
            <span className="text-xs text-slate-500">
              Generated questions enter Question Bank as pending approval.
            </span>
          )}

          <button
            type="submit"
            disabled={generating || approvedTopics.length === 0}
            className="px-5 py-2.5 rounded-lg bg-[#0B1F3A] hover:bg-[#132F54] text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {generating ? <Loader2 className="w-4 h-4 animate-spin" /> : <Sparkles className="w-4 h-4 text-sky-300" />}
            {generating ? 'Generating Questions...' : 'Generate Questions with AI'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function BulkQuestionGeneratorView({
  schoolId,
  classes,
  subjects,
  onNavigate,
}: {
  schoolId: number;
  classes: ClassLevel[];
  subjects: Subject[];
  onNavigate: (menu: MenuId) => void;
}) {
  const [classId, setClassId] = useState<number>(classes[3]?.id ?? classes[0]?.id ?? 0);
  const [subjectId, setSubjectId] = useState<number>(subjects[0]?.id ?? 0);
  const [term, setTerm] = useState('First Term');
  const [approvedTopics, setApprovedTopics] = useState<CurriculumTopic[]>([]);
  const [selectedTopicIds, setSelectedTopicIds] = useState<number[]>([]);
  const [requestedCount, setRequestedCount] = useState<number>(30);
  const [difficulty, setDifficulty] = useState<string>('Mixed');
  const [examStandard, setExamStandard] = useState<string>('WAEC');
  const [objectiveRatio, setObjectiveRatio] = useState<number>(75);
  const [objectiveType, setObjectiveType] = useState<string>('MCQ');
  const [essayType, setEssayType] = useState<string>('Essay');
  const [randomize, setRandomize] = useState<boolean>(true);
  const [jobs, setJobs] = useState<BulkGenerationJob[]>([]);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadJobs = async () => {
    try {
      const res = await authFetch('/api/ai/generation-jobs', {
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Failed to load bulk generation jobs');
      const d = (await res.json()) as { jobs?: BulkGenerationJob[] };
      setJobs(d.jobs ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load bulk generation jobs');
    }
  };

  useEffect(() => {
    void loadJobs();
  }, [schoolId]);

  const hasActiveJob = jobs.some((j) => j.status === 'queued' || j.status === 'running');
  useEffect(() => {
    if (!hasActiveJob) return;
    const t = setInterval(() => void loadJobs(), 3000);
    return () => clearInterval(t);
  }, [hasActiveJob]);

  useEffect(() => {
    if (!classId && classes.length > 0) setClassId(classes[3]?.id ?? classes[0].id);
  }, [classes, classId]);

  useEffect(() => {
    if (!subjectId && subjects.length > 0) setSubjectId(subjects[0].id);
  }, [subjects, subjectId]);

  useEffect(() => {
    if (!classId || !subjectId) return;
    async function loadTopics() {
      try {
        const qs = new URLSearchParams({
          classId: String(classId),
          subjectId: String(subjectId),
          term,
          approvalStatus: 'approved',
        });
        const res = await authFetch(`/api/curriculum/topics?${qs.toString()}`, {
          headers: { 'x-school-id': String(schoolId) },
        });
        if (!res.ok) throw new Error('Failed to load approved topics');
        const d = (await res.json()) as { topics?: CurriculumTopic[] };
        setApprovedTopics(d.topics ?? []);
        setSelectedTopicIds([]);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load approved topics');
      }
    }
    void loadTopics();
  }, [schoolId, classId, subjectId, term]);

  const handleStartBulk = async (e: FormEvent) => {
    e.preventDefault();
    setStarting(true);
    setError(null);
    try {
      const res = await authFetch('/api/ai/bulk-generate', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          classId,
          subjectId,
          term,
          topicIds: selectedTopicIds,
          requestedCount,
          difficulty,
          examStandard,
          objectiveRatio,
          objectiveType,
          essayType,
          randomize,
        }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error || 'Bulk generation failed');
      await loadJobs();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to launch bulk generation');
    } finally {
      setStarting(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Bulk Question Generator</h1>
          <p className="text-xs text-slate-500">
            Generate 20–100+ questions distributed evenly across topics in resilient batches with duplicate filtering.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadJobs()}
          className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${hasActiveJob ? 'animate-spin text-[#0284C7]' : ''}`} />
          Refresh Jobs
        </button>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      <form onSubmit={handleStartBulk} className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
        <div className="grid md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Class Level</label>
            <select
              value={classId}
              onChange={(e) => setClassId(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {classes.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
            <select
              value={subjectId}
              onChange={(e) => setSubjectId(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              {subjects.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Term Scope</label>
            <select
              value={term}
              onChange={(e) => setTerm(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="First Term">First Term</option>
              <option value="Second Term">Second Term</option>
              <option value="Third Term">Third Term</option>
            </select>
          </div>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700">
            Topic Distribution ({approvedTopics.length} approved topics — leave unchecked to distribute across entire term)
          </p>
          {approvedTopics.length === 0 ? (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-800 flex items-center justify-between">
              <span>No approved topics in this term yet.</span>
              <button
                type="button"
                onClick={() => onNavigate('curriculum_review')}
                className="underline font-semibold cursor-pointer"
              >
                Approve Topics
              </button>
            </div>
          ) : (
            <div className="max-h-36 overflow-y-auto border border-slate-200 rounded-lg p-2.5 grid md:grid-cols-2 gap-1.5 text-xs">
              {approvedTopics.map((t) => (
                <label key={t.id} className="flex items-start gap-2 p-1.5 rounded hover:bg-slate-50 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedTopicIds.includes(t.id)}
                    onChange={(e) =>
                      setSelectedTopicIds((prev) =>
                        e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id),
                      )
                    }
                    className="mt-0.5"
                  />
                  <span>
                    {t.weekLabel ? `${t.weekLabel}: ` : ''}
                    {t.topicTitle}
                  </span>
                </label>
              ))}
            </div>
          )}
        </div>

        <div className="grid md:grid-cols-2 gap-5">
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-slate-700">Total Question Quantity</label>
            <div className="flex flex-wrap gap-2">
              {[20, 30, 40, 50, 100].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setRequestedCount(preset)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-mono font-semibold border cursor-pointer ${
                    requestedCount === preset
                      ? 'bg-[#0B1F3A] text-white border-[#0B1F3A]'
                      : 'bg-white text-slate-700 border-slate-300'
                  }`}
                >
                  {preset}
                </button>
              ))}
              <input
                type="number"
                min={5}
                max={200}
                value={requestedCount}
                onChange={(e) => setRequestedCount(Number(e.target.value))}
                className="w-24 px-2.5 py-1.5 text-xs font-mono border border-slate-300 rounded-lg"
                placeholder="Custom"
              />
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex justify-between text-xs font-semibold text-slate-700">
              <span>Objective vs Essay Ratio</span>
              <span className="font-mono text-[#0284C7]">
                {objectiveRatio}% Objective · {100 - objectiveRatio}% Essay/Theory
              </span>
            </div>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={objectiveRatio}
              onChange={(e) => setObjectiveRatio(Number(e.target.value))}
              className="w-full accent-[#0B1F3A]"
            />
          </div>
        </div>

        <div className="grid sm:grid-cols-4 gap-3">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Difficulty</label>
            <select
              value={difficulty}
              onChange={(e) => setDifficulty(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="Mixed">Mixed</option>
              <option value="Easy">Easy</option>
              <option value="Moderate">Moderate</option>
              <option value="Difficult">Difficult</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Exam Standard</label>
            <select
              value={examStandard}
              onChange={(e) => setExamStandard(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="WAEC">WAEC</option>
              <option value="NECO">NECO</option>
              <option value="BECE">BECE</option>
              <option value="School Exam">School Exam</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Objective Format</label>
            <select
              value={objectiveType}
              onChange={(e) => setObjectiveType(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="MCQ">Multiple Choice (MCQ)</option>
              <option value="True/False">True / False</option>
              <option value="Fill in the Gaps">Fill in the Gaps</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Essay Format</label>
            <select
              value={essayType}
              onChange={(e) => setEssayType(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
            >
              <option value="Essay">Essay</option>
              <option value="Theory">Theory</option>
              <option value="Short Answer">Short Answer</option>
              <option value="Practical">Practical</option>
              <option value="Calculation">Calculation</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
          <label className="inline-flex items-center gap-2 text-xs text-slate-700">
            <input
              type="checkbox"
              checked={randomize}
              onChange={(e) => setRandomize(e.target.checked)}
            />
            Randomize topic order across generation batches
          </label>
          <button
            type="submit"
            disabled={starting || approvedTopics.length === 0}
            className="px-5 py-2.5 rounded-lg bg-[#0284C7] hover:bg-sky-600 text-white text-sm font-semibold inline-flex items-center gap-2 disabled:opacity-50 cursor-pointer"
          >
            {starting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Layers className="w-4 h-4" />}
            Start Bulk Generation ({requestedCount} Questions)
          </button>
        </div>
      </form>

      {/* Bulk Jobs Monitor */}
      <div className="space-y-3">
        <h2 className="text-sm font-bold text-[#0B1F3A]">Recent Bulk Generation Batches</h2>
        {jobs.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-xs text-slate-500">
            No bulk generation jobs started yet.
          </div>
        ) : (
          jobs.map((job) => {
            const pct = job.requestedCount > 0 ? Math.min(100, Math.round((job.completedCount / job.requestedCount) * 100)) : 0;
            return (
              <div key={job.id} className="bg-white border border-slate-200 rounded-xl p-4 space-y-2.5">
                <div className="flex items-center justify-between text-sm">
                  <span className="font-bold text-[#0B1F3A]">
                    {job.className} · {job.subjectName} · {job.term}
                  </span>
                  <span
                    className={`text-xs font-bold uppercase ${
                      job.status === 'completed'
                        ? 'text-[#15803D]'
                        : job.status === 'failed'
                          ? 'text-red-600'
                          : 'text-[#0284C7]'
                    }`}
                  >
                    {job.status}
                  </span>
                </div>
                <div className="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all ${job.status === 'completed' ? 'bg-[#15803D]' : 'bg-[#0284C7]'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
                <div className="flex flex-wrap gap-4 text-xs font-mono text-slate-600">
                  <span>
                    Progress: {job.completedCount} / {job.requestedCount} ({pct}%)
                  </span>
                  <span className="text-[#15803D]">Saved: {job.savedQuestionIds?.length ?? 0}</span>
                  <span>Duplicates Skipped: {job.duplicateSkippedCount}</span>
                </div>
                {job.errorMessage && <p className="text-xs text-red-600">{job.errorMessage}</p>}
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

export function QuestionBankView({
  schoolId,
  classes,
  subjects,
  canEdit,
  canApprove,
  isViewer,
}: {
  schoolId: number;
  classes: ClassLevel[];
  subjects: Subject[];
  canEdit: boolean;
  canApprove: boolean;
  isViewer: boolean;
}) {
  const [questions, setQuestions] = useState<QuestionItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [filterClassId, setFilterClassId] = useState('');
  const [filterSubjectId, setFilterSubjectId] = useState('');
  const [filterTerm, setFilterTerm] = useState('');
  const [filterType, setFilterType] = useState('');
  const [filterDifficulty, setFilterDifficulty] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [previewItem, setPreviewItem] = useState<QuestionItem | null>(null);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showImportModal, setShowImportModal] = useState(false);
  const [editingItem, setEditingItem] = useState<QuestionItem | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Create/Edit Question State
  const [mClassId, setMClassId] = useState<number>(classes[0]?.id ?? 0);
  const [mSubjectId, setMSubjectId] = useState<number>(subjects[0]?.id ?? 0);
  const [mTerm, setMTerm] = useState('First Term');
  const [mType, setMType] = useState<string>('MCQ');
  const [mDiff, setMDiff] = useState('Moderate');
  const [mStd, setMStd] = useState('WAEC');
  const [mMarks, setMMarks] = useState(1);
  const [mText, setMText] = useState('');
  const [mInstr, setMInstr] = useState('');
  const [mOpts, setMOpts] = useState([
    { label: 'A', optionText: '' },
    { label: 'B', optionText: '' },
    { label: 'C', optionText: '' },
    { label: 'D', optionText: '' },
  ]);
  const [mCorrectLabel, setMCorrectLabel] = useState('A');
  const [mAnswerText, setMAnswerText] = useState('');
  const [mExplanation, setMExplanation] = useState('');
  const [mScoringPoints, setMScoringPoints] = useState<ScoringPoint[]>([
    { criterion: 'Core concept accurately explained', marks: 5 },
  ]);

  // Import state
  const [importJsonText, setImportJsonText] = useState('');
  const [importClassId, setImportClassId] = useState<number>(classes[0]?.id ?? 0);
  const [importSubjectId, setImportSubjectId] = useState<number>(subjects[0]?.id ?? 0);
  const [importTerm, setImportTerm] = useState('First Term');

  const loadQuestions = async () => {
    setLoading(true);
    try {
      const qs = new URLSearchParams();
      if (filterClassId) qs.set('classId', filterClassId);
      if (filterSubjectId) qs.set('subjectId', filterSubjectId);
      if (filterTerm) qs.set('term', filterTerm);
      if (filterType) qs.set('questionType', filterType);
      if (filterDifficulty) qs.set('difficulty', filterDifficulty);
      if (filterStatus) qs.set('approvalStatus', filterStatus);
      if (search.trim()) qs.set('search', search.trim());

      const res = await authFetch(`/api/questions?${qs.toString()}`, {
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Failed to load questions');
      const data = (await res.json()) as { questions?: QuestionItem[] };
      setQuestions(data.questions ?? []);
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to load questions');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadQuestions();
  }, [schoolId, filterClassId, filterSubjectId, filterTerm, filterType, filterDifficulty, filterStatus]);

  useEffect(() => {
    if (!mClassId && classes.length > 0) {
      setMClassId(classes[0].id);
      setImportClassId(classes[0].id);
    }
    if (!mSubjectId && subjects.length > 0) {
      setMSubjectId(subjects[0].id);
      setImportSubjectId(subjects[0].id);
    }
  }, [classes, subjects, mClassId, mSubjectId]);

  const handleBulkStatus = async (action: 'approved' | 'rejected' | 'archived' | 'delete') => {
    if (selectedIds.length === 0) return;
    try {
      const res = await authFetch('/api/questions/bulk-status', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ questionIds: selectedIds, action }),
      });
      if (!res.ok) throw new Error('Bulk update failed');
      setSelectedIds([]);
      await loadQuestions();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Bulk update failed');
    }
  };

  const handleDuplicate = async (id: number) => {
    try {
      const res = await authFetch(`/api/questions/${id}/duplicate`, {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Duplicate failed');
      await loadQuestions();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Duplicate failed');
    }
  };

  const handleSaveNewQuestion = async (e: FormEvent) => {
    e.preventDefault();
    const isMcq = mType === 'MCQ';
    const isTf = mType === 'True/False';
    const optionsPayload = isMcq
      ? mOpts.map((o) => ({ ...o, isCorrect: o.label === mCorrectLabel }))
      : isTf
        ? [
            { label: 'True', optionText: 'True', isCorrect: mCorrectLabel === 'True' },
            { label: 'False', optionText: 'False', isCorrect: mCorrectLabel === 'False' },
          ]
        : [];

    try {
      const res = await authFetch('/api/questions', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          classId: mClassId,
          subjectId: mSubjectId,
          term: mTerm,
          questionType: mType,
          difficulty: mDiff,
          examStandard: mStd,
          marks: mMarks,
          questionText: mText,
          instructions: mInstr,
          options: optionsPayload,
          correctOptionLabel: isMcq || isTf ? mCorrectLabel : null,
          answerText: isMcq ? mOpts.find((o) => o.label === mCorrectLabel)?.optionText ?? mAnswerText : mAnswerText,
          explanation: mExplanation,
          scoringPoints: !isMcq && !isTf ? mScoringPoints : [],
        }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Failed to save question');
      }
      setShowCreateModal(false);
      setMText('');
      setMAnswerText('');
      setMExplanation('');
      await loadQuestions();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to save question');
    }
  };

  const openEditModal = (q: QuestionItem) => {
    setEditingItem(q);
    setMText(q.questionText);
    setMInstr(q.instructions ?? '');
    setMMarks(q.marks);
    setMDiff(q.difficulty);
    setMStd(q.examStandard);
    setMAnswerText(q.answer?.answerText ?? '');
    setMExplanation(q.answer?.explanation ?? '');
    setMCorrectLabel(q.answer?.correctOptionLabel ?? 'A');
    if (q.options.length > 0) {
      setMOpts(q.options.map((o) => ({ label: o.label, optionText: o.optionText })));
    }
    setMScoringPoints(
      q.markingScheme?.scoringPoints?.length
        ? q.markingScheme.scoringPoints
        : [{ criterion: 'Accurate solution', marks: q.marks }],
    );
  };

  const handleSaveEditQuestion = async (e: FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    const isMcq = editingItem.questionType === 'MCQ';
    const isTf = editingItem.questionType === 'True/False';
    try {
      const res = await authFetch(`/api/questions/${editingItem.id}`, {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          questionText: mText,
          instructions: mInstr,
          marks: mMarks,
          difficulty: mDiff,
          examStandard: mStd,
          options: isMcq || isTf ? mOpts.map((o) => ({ ...o, isCorrect: o.label === mCorrectLabel })) : undefined,
          correctOptionLabel: isMcq || isTf ? mCorrectLabel : null,
          answerText: mAnswerText,
          explanation: mExplanation,
          scoringPoints: !isMcq && !isTf ? mScoringPoints : undefined,
        }),
      });
      if (!res.ok) throw new Error('Failed to update question');
      setEditingItem(null);
      await loadQuestions();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Failed to update question');
    }
  };

  const handleImportFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setImportJsonText(reader.result);
      }
    };
    reader.readAsText(file);
  };

  const handleImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      let items: Array<Record<string, unknown>> = [];
      const trimmed = importJsonText.trim();
      if (trimmed.startsWith('[') || trimmed.startsWith('{')) {
        const parsed = JSON.parse(trimmed) as unknown;
        items = Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [parsed as Record<string, unknown>];
      } else {
        // Parse simple CSV: questionText,questionType,difficulty,marks,optionA,optionB,optionC,optionD,correctLabel,answerText
        const lines = trimmed.split(/\r?\n/).filter((l) => l.trim());
        const startIdx = lines[0]?.toLowerCase().includes('question') ? 1 : 0;
        items = lines.slice(startIdx).map((line) => {
          const cols = line.split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
          return {
            questionText: cols[0] ?? '',
            questionType: cols[1] || 'MCQ',
            difficulty: cols[2] || 'Moderate',
            marks: Number(cols[3] || 1),
            options:
              cols[4] && cols[5]
                ? [
                    { label: 'A', optionText: cols[4] },
                    { label: 'B', optionText: cols[5] },
                    { label: 'C', optionText: cols[6] || '' },
                    { label: 'D', optionText: cols[7] || '' },
                  ]
                : [],
            correctOptionLabel: cols[8] || 'A',
            answerText: cols[9] || '',
          };
        });
      }

      const res = await authFetch('/api/questions/import', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          classId: importClassId,
          subjectId: importSubjectId,
          term: importTerm,
          items,
        }),
      });
      const d = (await res.json()) as { importedCount?: number; error?: string };
      if (!res.ok) throw new Error(d.error || 'Import failed');
      setShowImportModal(false);
      setImportJsonText('');
      setFeedback(`Imported ${d.importedCount ?? 0} question(s) into the bank.`);
      await loadQuestions();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Invalid JSON or CSV format');
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Question Bank</h1>
          <p className="text-xs text-slate-500">
            Search, preview, edit marks, import, approve, and export questions across classes and terms.
          </p>
        </div>
        <div className="flex flex-wrap gap-2 text-xs">
          <button
            type="button"
            onClick={() =>
              void downloadWithAuth(
                `/api/questions/export?format=pdf&includeAnswers=${!isViewer}&classId=${filterClassId}&subjectId=${filterSubjectId}&term=${encodeURIComponent(filterTerm)}&approvalStatus=${filterStatus}`,
                schoolId,
                'question-bank.pdf',
              ).catch((err) => setFeedback(err instanceof Error ? err.message : 'PDF export failed'))
            }
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> PDF
          </button>
          <button
            type="button"
            onClick={() =>
              void downloadWithAuth(
                `/api/questions/export?format=docx&includeAnswers=${!isViewer}&classId=${filterClassId}&subjectId=${filterSubjectId}&term=${encodeURIComponent(filterTerm)}&approvalStatus=${filterStatus}`,
                schoolId,
                'question-bank.docx',
              ).catch((err) => setFeedback(err instanceof Error ? err.message : 'Word export failed'))
            }
            className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-medium inline-flex items-center gap-1 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Word
          </button>
          {canEdit && (
            <>
              <button
                type="button"
                onClick={() => setShowImportModal(true)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <FileUp className="w-3.5 h-3.5" /> Import CSV/JSON
              </button>
              <button
                type="button"
                onClick={() => setShowCreateModal(true)}
                className="px-3.5 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" /> Add Manual Question
              </button>
            </>
          )}
        </div>
      </div>

      {feedback && (
        <div className="p-2.5 rounded-lg bg-sky-50 border border-sky-200 text-xs text-[#0B1F3A]">{feedback}</div>
      )}

      {/* Filters */}
      <div className="bg-white border border-slate-200 rounded-xl p-3 grid grid-cols-2 md:grid-cols-7 gap-2 text-xs">
        <select
          value={filterClassId}
          onChange={(e) => setFilterClassId(e.target.value)}
          className="px-2 py-1.5 border border-slate-300 rounded bg-white"
        >
          <option value="">All Classes</option>
          {classes.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
        <select
          value={filterSubjectId}
          onChange={(e) => setFilterSubjectId(e.target.value)}
          className="px-2 py-1.5 border border-slate-300 rounded bg-white"
        >
          <option value="">All Subjects</option>
          {subjects.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </select>
        <select
          value={filterTerm}
          onChange={(e) => setFilterTerm(e.target.value)}
          className="px-2 py-1.5 border border-slate-300 rounded bg-white"
        >
          <option value="">All Terms</option>
          <option value="First Term">First Term</option>
          <option value="Second Term">Second Term</option>
          <option value="Third Term">Third Term</option>
        </select>
        <select
          value={filterType}
          onChange={(e) => setFilterType(e.target.value)}
          className="px-2 py-1.5 border border-slate-300 rounded bg-white"
        >
          <option value="">All Types</option>
          {QUESTION_TYPES.map((qt) => (
            <option key={qt} value={qt}>
              {qt}
            </option>
          ))}
        </select>
        <select
          value={filterDifficulty}
          onChange={(e) => setFilterDifficulty(e.target.value)}
          className="px-2 py-1.5 border border-slate-300 rounded bg-white"
        >
          <option value="">All Difficulties</option>
          <option value="Easy">Easy</option>
          <option value="Moderate">Moderate</option>
          <option value="Difficult">Difficult</option>
        </select>
        {!isViewer && (
          <select
            value={filterStatus}
            onChange={(e) => setFilterStatus(e.target.value)}
            className="px-2 py-1.5 border border-slate-300 rounded bg-white"
          >
            <option value="">All Statuses</option>
            <option value="pending">Pending</option>
            <option value="approved">Approved</option>
            <option value="rejected">Rejected</option>
            <option value="archived">Archived</option>
          </select>
        )}
        <div className="flex gap-1">
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void loadQuestions();
            }}
            placeholder="Search..."
            className="w-full px-2 py-1.5 border border-slate-300 rounded"
          />
          <button
            type="button"
            onClick={() => void loadQuestions()}
            className="px-2.5 py-1.5 rounded bg-[#0B1F3A] text-white font-semibold cursor-pointer"
          >
            Go
          </button>
        </div>
      </div>

      {canApprove && selectedIds.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 bg-slate-100 border border-slate-200 rounded-lg px-3 py-2 text-xs">
          <span className="font-mono font-semibold">{selectedIds.length} selected:</span>
          <button
            type="button"
            onClick={() => void handleBulkStatus('approved')}
            className="px-2.5 py-1 rounded bg-[#15803D] text-white font-semibold cursor-pointer"
          >
            Approve
          </button>
          <button
            type="button"
            onClick={() => void handleBulkStatus('rejected')}
            className="px-2.5 py-1 rounded bg-white border border-red-300 text-red-600 font-semibold cursor-pointer"
          >
            Reject
          </button>
          <button
            type="button"
            onClick={() => void handleBulkStatus('archived')}
            className="px-2.5 py-1 rounded bg-white border border-slate-300 text-slate-700 font-semibold cursor-pointer"
          >
            Archive
          </button>
          <button
            type="button"
            onClick={() => void handleBulkStatus('delete')}
            className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold cursor-pointer"
          >
            Delete
          </button>
        </div>
      )}

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {loading ? (
          <div className="p-10 text-center text-xs text-slate-500">Loading questions...</div>
        ) : questions.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No questions match your current filters. Use the AI Question Generator or Add Manual Question.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {questions.map((q) => (
              <div key={q.id} className="p-4 hover:bg-slate-50/70 space-y-2">
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-start gap-2.5 min-w-0">
                    {canApprove && (
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(q.id)}
                        onChange={(e) =>
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, q.id] : prev.filter((x) => x !== q.id),
                          )
                        }
                        className="mt-1"
                      />
                    )}
                    <div className="min-w-0 space-y-1">
                      <p className="text-xs text-slate-500 font-mono">
                        <span className="font-semibold text-[#0284C7]">{q.className}</span> · {q.subjectName} · {q.term} ·{' '}
                        {q.questionType} · {q.difficulty} · {q.examStandard} · {q.marks} mk{q.marks > 1 ? 's' : ''} ·{' '}
                        <span
                          className={`font-bold uppercase ${
                            q.approvalStatus === 'approved'
                              ? 'text-[#15803D]'
                              : q.approvalStatus === 'rejected'
                                ? 'text-red-600'
                                : 'text-amber-700'
                          }`}
                        >
                          {q.approvalStatus}
                        </span>
                      </p>
                      <p className="text-sm font-medium text-[#0B1F3A]">{q.questionText}</p>
                      {q.options.length > 0 && (
                        <div className="grid sm:grid-cols-2 gap-1 text-xs text-slate-600 pt-1">
                          {q.options.map((o) => (
                            <span key={o.id}>
                              <strong>{o.label}.</strong> {o.optionText}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0 text-xs">
                    <button
                      type="button"
                      onClick={() => setPreviewItem(previewItem?.id === q.id ? null : q)}
                      className="px-2 py-1 rounded border border-slate-300 hover:bg-slate-100 inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Eye className="w-3.5 h-3.5" /> Preview
                    </button>
                    {canEdit && (
                      <>
                        <button
                          type="button"
                          onClick={() => openEditModal(q)}
                          className="p-1.5 rounded border border-slate-300 hover:bg-slate-100 cursor-pointer"
                          title="Edit"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDuplicate(q.id)}
                          className="p-1.5 rounded border border-slate-300 hover:bg-slate-100 cursor-pointer"
                          title="Duplicate"
                        >
                          <Copy className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                    {canApprove && q.approvalStatus !== 'approved' && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await authFetch(`/api/questions/${q.id}`, {
                              method: 'PATCH',
                              headers: { 'x-school-id': String(schoolId) },
                              body: JSON.stringify({ approvalStatus: 'approved' }),
                            });
                            if (!res.ok) throw new Error('Failed to approve question');
                            await loadQuestions();
                          } catch (err) {
                            setFeedback(err instanceof Error ? err.message : 'Failed to approve question');
                          }
                        }}
                        className="p-1.5 rounded bg-[#15803D] text-white cursor-pointer"
                        title="Approve"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                    {canEdit && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await authFetch(`/api/questions/${q.id}`, {
                              method: 'DELETE',
                              headers: { 'x-school-id': String(schoolId) },
                            });
                            if (!res.ok) throw new Error('Failed to delete question');
                            await loadQuestions();
                          } catch (err) {
                            setFeedback(err instanceof Error ? err.message : 'Failed to delete question');
                          }
                        }}
                        className="p-1.5 rounded border border-red-200 text-red-600 hover:bg-red-50 cursor-pointer"
                        title="Delete"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {previewItem?.id === q.id && !isViewer && (
                  <div className="mt-2 p-3 rounded-lg bg-slate-50 border border-slate-200 text-xs space-y-1.5">
                    <p className="font-semibold text-[#15803D]">
                      Answer:{' '}
                      {q.answer?.correctOptionLabel ? `${q.answer.correctOptionLabel} — ` : ''}
                      {q.answer?.answerText || '—'}
                    </p>
                    {q.answer?.explanation && (
                      <p className="text-slate-600">
                        <strong>Explanation:</strong> {q.answer.explanation}
                      </p>
                    )}
                    {q.markingScheme && q.markingScheme.scoringPoints.length > 0 && (
                      <div className="pt-1 border-t border-slate-200">
                        <p className="font-semibold text-[#0B1F3A]">
                          Marking Scheme ({q.markingScheme.totalMarks} Marks):
                        </p>
                        {q.markingScheme.scoringPoints.map((sp, i) => (
                          <p key={i} className="text-slate-600">
                            • {sp.criterion} — <strong>[{sp.marks} mk]</strong>
                          </p>
                        ))}
                      </div>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Manual Question Creation Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveNewQuestion}
            className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#0B1F3A]">Create Manual Question</h2>
              <button type="button" onClick={() => setShowCreateModal(false)} className="text-slate-500 cursor-pointer">
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
              <select
                value={mClassId}
                onChange={(e) => setMClassId(Number(e.target.value))}
                className="px-2.5 py-2 border border-slate-300 rounded bg-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={mSubjectId}
                onChange={(e) => setMSubjectId(Number(e.target.value))}
                className="px-2.5 py-2 border border-slate-300 rounded bg-white"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                value={mTerm}
                onChange={(e) => setMTerm(e.target.value)}
                className="px-2.5 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="First Term">First Term</option>
                <option value="Second Term">Second Term</option>
                <option value="Third Term">Third Term</option>
              </select>
              <select
                value={mType}
                onChange={(e) => setMType(e.target.value)}
                className="px-2.5 py-2 border border-slate-300 rounded bg-white"
              >
                {QUESTION_TYPES.map((qt) => (
                  <option key={qt} value={qt}>
                    {qt}
                  </option>
                ))}
              </select>
              <select
                value={mDiff}
                onChange={(e) => setMDiff(e.target.value)}
                className="px-2.5 py-2 border border-slate-300 rounded bg-white"
              >
                <option value="Easy">Easy</option>
                <option value="Moderate">Moderate</option>
                <option value="Difficult">Difficult</option>
              </select>
              <input
                type="number"
                min={1}
                value={mMarks}
                onChange={(e) => setMMarks(Number(e.target.value))}
                className="px-2.5 py-2 border border-slate-300 rounded font-mono"
                placeholder="Marks"
              />
            </div>

            <textarea
              required
              rows={3}
              value={mText}
              onChange={(e) => setMText(e.target.value)}
              placeholder="Enter question text..."
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />

            {mType === 'MCQ' && (
              <div className="space-y-2 text-xs">
                <p className="font-semibold text-slate-700">Options &amp; Correct Answer</p>
                {mOpts.map((opt, idx) => (
                  <div key={opt.label} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="correctOpt"
                      checked={mCorrectLabel === opt.label}
                      onChange={() => setMCorrectLabel(opt.label)}
                    />
                    <span className="font-bold w-4">{opt.label}.</span>
                    <input
                      type="text"
                      required
                      value={opt.optionText}
                      onChange={(e) => {
                        const copy = [...mOpts];
                        copy[idx].optionText = e.target.value;
                        setMOpts(copy);
                      }}
                      className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>
                ))}
              </div>
            )}

            {mType === 'True/False' && (
              <div className="flex gap-4 text-xs">
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="radio"
                    checked={mCorrectLabel === 'True'}
                    onChange={() => setMCorrectLabel('True')}
                  />{' '}
                  True
                </label>
                <label className="inline-flex items-center gap-1.5">
                  <input
                    type="radio"
                    checked={mCorrectLabel === 'False'}
                    onChange={() => setMCorrectLabel('False')}
                  />{' '}
                  False
                </label>
              </div>
            )}

            {mType !== 'MCQ' && mType !== 'True/False' && (
              <textarea
                rows={2}
                value={mAnswerText}
                onChange={(e) => setMAnswerText(e.target.value)}
                placeholder="Model Answer..."
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            )}

            <textarea
              rows={2}
              value={mExplanation}
              onChange={(e) => setMExplanation(e.target.value)}
              placeholder="Answer explanation (optional)"
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold cursor-pointer"
              >
                Save Question
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Question & Marking Scheme Modal */}
      {editingItem && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSaveEditQuestion}
            className="bg-white rounded-xl max-w-2xl w-full max-h-[90vh] overflow-y-auto p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#0B1F3A]">Edit Question &amp; Marking Scheme</h2>
              <button type="button" onClick={() => setEditingItem(null)} className="text-slate-500 cursor-pointer">
                <XCircle className="w-5 h-5" />
              </button>
            </div>

            <textarea
              required
              rows={3}
              value={mText}
              onChange={(e) => setMText(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />

            <div className="grid grid-cols-3 gap-3 text-xs">
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Marks</label>
                <input
                  type="number"
                  min={1}
                  value={mMarks}
                  onChange={(e) => setMMarks(Number(e.target.value))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded font-mono"
                />
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Difficulty</label>
                <select
                  value={mDiff}
                  onChange={(e) => setMDiff(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="Easy">Easy</option>
                  <option value="Moderate">Moderate</option>
                  <option value="Difficult">Difficult</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 mb-1">Exam Standard</label>
                <select
                  value={mStd}
                  onChange={(e) => setMStd(e.target.value)}
                  className="w-full px-2.5 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value="WAEC">WAEC</option>
                  <option value="NECO">NECO</option>
                  <option value="BECE">BECE</option>
                  <option value="School Exam">School Exam</option>
                </select>
              </div>
            </div>

            {editingItem.questionType === 'MCQ' && (
              <div className="space-y-2 text-xs">
                {mOpts.map((opt, idx) => (
                  <div key={opt.label} className="flex items-center gap-2">
                    <input
                      type="radio"
                      name="editCorrect"
                      checked={mCorrectLabel === opt.label}
                      onChange={() => setMCorrectLabel(opt.label)}
                    />
                    <span className="font-bold w-4">{opt.label}.</span>
                    <input
                      type="text"
                      value={opt.optionText}
                      onChange={(e) => {
                        const copy = [...mOpts];
                        copy[idx].optionText = e.target.value;
                        setMOpts(copy);
                      }}
                      className="flex-1 px-2.5 py-1.5 border border-slate-300 rounded"
                    />
                  </div>
                ))}
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-slate-600 mb-1">Model Answer / Answer Text</label>
              <textarea
                rows={2}
                value={mAnswerText}
                onChange={(e) => setMAnswerText(e.target.value)}
                className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
              />
            </div>

            {editingItem.questionType !== 'MCQ' && editingItem.questionType !== 'True/False' && (
              <div className="space-y-2 text-xs border-t border-slate-200 pt-3">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-[#0B1F3A]">Editable Scoring Points</span>
                  <button
                    type="button"
                    onClick={() => setMScoringPoints([...mScoringPoints, { criterion: '', marks: 2 }])}
                    className="text-[#0284C7] font-semibold cursor-pointer"
                  >
                    + Add Point
                  </button>
                </div>
                {mScoringPoints.map((sp, idx) => (
                  <div key={idx} className="flex gap-2 items-center">
                    <input
                      type="text"
                      value={sp.criterion}
                      onChange={(e) => {
                        const copy = [...mScoringPoints];
                        copy[idx] = { ...copy[idx], criterion: e.target.value };
                        setMScoringPoints(copy);
                      }}
                      placeholder="Scoring criterion..."
                      className="flex-1 px-2 py-1 border border-slate-300 rounded"
                    />
                    <input
                      type="number"
                      min={1}
                      value={sp.marks}
                      onChange={(e) => {
                        const copy = [...mScoringPoints];
                        copy[idx] = { ...copy[idx], marks: Number(e.target.value) };
                        setMScoringPoints(copy);
                      }}
                      className="w-16 px-2 py-1 border border-slate-300 rounded font-mono"
                    />
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold cursor-pointer"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Import CSV / JSON Modal */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleImportSubmit}
            className="bg-white rounded-xl max-w-xl w-full p-6 space-y-4"
          >
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <h2 className="text-base font-bold text-[#0B1F3A]">Import Questions from CSV or JSON</h2>
              <button type="button" onClick={() => setShowImportModal(false)} className="text-slate-500 cursor-pointer">
                <XCircle className="w-5 h-5" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <select
                value={importClassId}
                onChange={(e) => setImportClassId(Number(e.target.value))}
                className="px-2 py-1.5 border border-slate-300 rounded bg-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
              <select
                value={importSubjectId}
                onChange={(e) => setImportSubjectId(Number(e.target.value))}
                className="px-2 py-1.5 border border-slate-300 rounded bg-white"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
              <select
                value={importTerm}
                onChange={(e) => setImportTerm(e.target.value)}
                className="px-2 py-1.5 border border-slate-300 rounded bg-white"
              >
                <option value="First Term">First Term</option>
                <option value="Second Term">Second Term</option>
                <option value="Third Term">Third Term</option>
              </select>
            </div>
            <input type="file" accept=".json,.csv,.txt" onChange={handleImportFile} className="text-xs" />
            <textarea
              required
              rows={6}
              value={importJsonText}
              onChange={(e) => setImportJsonText(e.target.value)}
              placeholder='Paste JSON array or CSV rows (questionText,questionType,difficulty,marks,optA,optB,optC,optD,correctLabel,answerText)'
              className="w-full px-3 py-2 text-xs font-mono border border-slate-300 rounded-lg"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="px-4 py-2 rounded-lg border border-slate-300 text-xs cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg bg-[#0284C7] text-white text-xs font-semibold cursor-pointer"
              >
                Import Questions
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
