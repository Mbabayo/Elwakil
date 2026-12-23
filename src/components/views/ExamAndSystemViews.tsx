import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardList,
  Download,
  FileCheck2,
  KeyRound,
  Loader2,
  Printer,
  Settings,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { triggerPrintWithPdfFallback } from '../../lib/pdfExporter';
import { useDataUrlReader } from '../../lib/smsHelpers';
import type {
  AuditLogItem,
  ClassLevel,
  CurriculumTopic,
  ExamDetailPayload,
  ExamPaperSummary,
  MenuId,
  ReportOverview,
  School,
  SchoolAiSettings,
  Subject,
} from '../../types';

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

interface ExamReadiness {
  approvedObjective: number;
  approvedEssay: number;
  pendingObjective: number;
  pendingEssay: number;
  approvedTopics: number;
  pendingTopics: number;
  readyBuckets: Array<{
    classId: number;
    className: string;
    subjectId: number;
    subjectName: string;
    term: string;
    approvedCount: number;
    pendingCount: number;
  }>;
}

export function ExaminationGeneratorView({
  school,
  classes,
  subjects,
  canCreate,
  onNavigate,
}: {
  school: School;
  classes: ClassLevel[];
  subjects: Subject[];
  canCreate: boolean;
  onNavigate?: (menu: MenuId) => void;
}) {
  const [exams, setExams] = useState<ExamPaperSummary[]>([]);
  const [selectedExam, setSelectedExam] = useState<ExamPaperSummary | null>(null);
  const [examDetail, setExamDetail] = useState<ExamDetailPayload | null>(null);
  const [activeVersion, setActiveVersion] = useState('A');

  const [classId, setClassId] = useState<number>(classes[3]?.id ?? classes[0]?.id ?? 0);
  const [subjectId, setSubjectId] = useState<number>(subjects[0]?.id ?? 0);
  const [term, setTerm] = useState('First Term');
  const [examType, setExamType] = useState('First Term Examination');
  const [title, setTitle] = useState('First Term Examination');
  const [durationMinutes, setDurationMinutes] = useState(90);
  const [objectiveCount, setObjectiveCount] = useState(20);
  const [essayCount, setEssayCount] = useState(3);
  const [easyPct, setEasyPct] = useState(30);
  const [moderatePct, setModeratePct] = useState(50);
  const [difficultPct, setDifficultPct] = useState(20);
  const [versionsCount, setVersionsCount] = useState(2);
  const [shuffleQuestions, setShuffleQuestions] = useState(true);
  const [shuffleOptions, setShuffleOptions] = useState(true);
  const [includePending, setIncludePending] = useState(false);
  const [instructions, setInstructions] = useState(
    'Answer ALL questions in Section A and ANY THREE questions in Section B. Show all clear working where applicable.',
  );
  const [topics, setTopics] = useState<CurriculumTopic[]>([]);
  const [selectedTopicIds, setSelectedTopicIds] = useState<number[]>([]);
  const [readiness, setReadiness] = useState<ExamReadiness | null>(null);
  const [loadingReadiness, setLoadingReadiness] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadExams = async () => {
    try {
      const res = await authFetch('/api/exams', { headers: { 'x-school-id': String(school.id) } });
      if (!res.ok) throw new Error('Failed to load examination papers');
      const d = (await res.json()) as { exams?: ExamPaperSummary[] };
      const list = d.exams ?? [];
      setExams(list);
      if (list.length > 0 && !selectedExam) {
        setSelectedExam(list[0]);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load examination papers');
    }
  };

  useEffect(() => {
    void loadExams();
  }, [school.id]);

  useEffect(() => {
    if (!classId && classes.length > 0) setClassId(classes[3]?.id ?? classes[0].id);
    if (!subjectId && subjects.length > 0) setSubjectId(subjects[0].id);
  }, [classes, subjects, classId, subjectId]);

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
        const topicRes = await authFetch(`/api/curriculum/topics?${qs.toString()}`, {
          headers: { 'x-school-id': String(school.id) },
        });
        if (topicRes.ok) {
          const d = (await topicRes.json()) as { topics?: CurriculumTopic[] };
          setTopics(d.topics ?? []);
        }
        setSelectedTopicIds([]);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load approved topics');
      }
    }
    void loadTopics();
  }, [school.id, classId, subjectId, term]);

  useEffect(() => {
    if (!classId || !subjectId) return;
    let cancelled = false;
    async function loadReadiness() {
      setLoadingReadiness(true);
      try {
        const topicQuery = selectedTopicIds.length > 0 ? `&topicIds=${selectedTopicIds.join(',')}` : '';
        const readyRes = await authFetch(
          `/api/exams/readiness?classId=${classId}&subjectId=${subjectId}&term=${encodeURIComponent(term)}${topicQuery}`,
          { headers: { 'x-school-id': String(school.id) } },
        );
        if (!cancelled && readyRes.ok) {
          const r = (await readyRes.json()) as ExamReadiness;
          setReadiness(r);
        }
      } catch {
        // Ignore transient readiness fetch error
      } finally {
        if (!cancelled) setLoadingReadiness(false);
      }
    }
    void loadReadiness();
    return () => {
      cancelled = true;
    };
  }, [school.id, classId, subjectId, term, selectedTopicIds]);

  useEffect(() => {
    if (!selectedExam) {
      setExamDetail(null);
      return;
    }
    async function loadDetail() {
      try {
        const res = await authFetch(`/api/exams/${selectedExam!.id}?version=${activeVersion}`, {
          headers: { 'x-school-id': String(school.id) },
        });
        if (res.ok) {
          const d = (await res.json()) as ExamDetailPayload;
          setExamDetail(d);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load exam preview');
      }
    }
    void loadDetail();
  }, [school.id, selectedExam, activeVersion]);

  const handleGenerateExam = async (e: FormEvent) => {
    e.preventDefault();
    setGenerating(true);
    setError(null);
    try {
      const res = await authFetch('/api/exams/generate', {
        method: 'POST',
        headers: { 'x-school-id': String(school.id) },
        body: JSON.stringify({
          classId,
          subjectId,
          term,
          title,
          examType,
          durationMinutes,
          objectiveCount,
          essayCount,
          topicIds: selectedTopicIds,
          difficultyDistribution: { easy: easyPct, moderate: moderatePct, difficult: difficultPct },
          instructions,
          versionsCount,
          shuffleQuestions,
          shuffleOptions,
          includePending,
        }),
      });
      const d = (await res.json()) as { exam?: ExamPaperSummary; error?: string };
      if (!res.ok) throw new Error(d.error || 'Exam generation failed');
      await loadExams();
      if (d.exam) {
        setSelectedExam(d.exam);
        setActiveVersion('A');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate exam paper');
    } finally {
      setGenerating(false);
    }
  };

  const handleDeleteExam = async (id: number) => {
    setError(null);
    try {
      const res = await authFetch(`/api/exams/${id}`, {
        method: 'DELETE',
        headers: { 'x-school-id': String(school.id) },
      });
      if (!res.ok) throw new Error('Failed to delete examination paper');
      if (selectedExam?.id === id) setSelectedExam(null);
      await loadExams();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete examination paper');
    }
  };

  return (
    <div className="space-y-6">
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Examination Paper Generator</h1>
          <p className="text-xs text-slate-500">
            Assemble formatted Nigerian secondary school examination papers with multi-version shuffling &amp; PDF/Word export.
          </p>
        </div>
      </div>

      {error && (
        <div className="no-print p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {canCreate && (
        <form onSubmit={handleGenerateExam} className="no-print bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-bold text-[#0B1F3A]">Configure Examination Paper</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Class Level</label>
              <select
                value={classId}
                onChange={(e) => setClassId(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {classes.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Subject</label>
              <select
                value={subjectId}
                onChange={(e) => setSubjectId(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                {subjects.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Term</label>
              <select
                value={term}
                onChange={(e) => setTerm(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="First Term">First Term</option>
                <option value="Second Term">Second Term</option>
                <option value="Third Term">Third Term</option>
              </select>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Examination Type</label>
              <select
                value={examType}
                onChange={(e) => {
                  setExamType(e.target.value);
                  setTitle(e.target.value);
                }}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg bg-white"
              >
                <option value="First Term Examination">First Term Examination</option>
                <option value="Second Term Examination">Second Term Examination</option>
                <option value="Third Term Examination">Third Term Examination</option>
                <option value="Mid-Term Test">Mid-Term Test</option>
                <option value="Mock WAEC">Mock WAEC</option>
                <option value="Mock NECO">Mock NECO</option>
                <option value="Mock BECE">Mock BECE</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
            <div className="lg:col-span-2">
              <label className="block font-semibold text-slate-600 mb-1">Paper Title</label>
              <input
                type="text"
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Objective Qs</label>
              <input
                type="number"
                min={0}
                max={100}
                value={objectiveCount}
                onChange={(e) => setObjectiveCount(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Essay/Theory Qs</label>
              <input
                type="number"
                min={0}
                max={20}
                value={essayCount}
                onChange={(e) => setEssayCount(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Duration (Mins)</label>
              <input
                type="number"
                min={15}
                max={240}
                value={durationMinutes}
                onChange={(e) => setDurationMinutes(Number(e.target.value))}
                className="w-full px-2.5 py-2 border border-slate-300 rounded-lg font-mono"
              />
            </div>
          </div>

          <div className="grid md:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold text-slate-600 mb-1">
                Difficulty Distribution (Easy {easyPct}% · Moderate {moderatePct}% · Difficult {difficultPct}%)
              </label>
              <div className="grid grid-cols-3 gap-2">
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={easyPct}
                  onChange={(e) => setEasyPct(Number(e.target.value))}
                  className="px-2 py-1.5 border border-slate-300 rounded font-mono"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={moderatePct}
                  onChange={(e) => setModeratePct(Number(e.target.value))}
                  className="px-2 py-1.5 border border-slate-300 rounded font-mono"
                />
                <input
                  type="number"
                  min={0}
                  max={100}
                  value={difficultPct}
                  onChange={(e) => setDifficultPct(Number(e.target.value))}
                  className="px-2 py-1.5 border border-slate-300 rounded font-mono"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold text-slate-600 mb-1">Paper Versions &amp; Shuffling</label>
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <select
                  value={versionsCount}
                  onChange={(e) => setVersionsCount(Number(e.target.value))}
                  className="px-2 py-1.5 border border-slate-300 rounded bg-white"
                >
                  <option value={1}>1 Version (A)</option>
                  <option value={2}>2 Versions (A &amp; B)</option>
                  <option value={3}>3 Versions (A, B &amp; C)</option>
                </select>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={shuffleQuestions}
                    onChange={(e) => setShuffleQuestions(e.target.checked)}
                  />
                  Shuffle Qs
                </label>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={shuffleOptions}
                    onChange={(e) => setShuffleOptions(e.target.checked)}
                  />
                  Shuffle Options
                </label>
                <label className="inline-flex items-center gap-1">
                  <input
                    type="checkbox"
                    checked={includePending}
                    onChange={(e) => setIncludePending(e.target.checked)}
                  />
                  Include Pending Qs
                </label>
              </div>
            </div>
          </div>

          {topics.length > 0 && (
            <div className="text-xs space-y-1">
              <p className="font-semibold text-slate-600">Optional Topic Filter (leave blank for all term topics)</p>
              <div className="max-h-24 overflow-y-auto flex flex-wrap gap-2 border border-slate-200 rounded p-2">
                {topics.map((t) => (
                  <label key={t.id} className="inline-flex items-center gap-1.5 bg-slate-50 px-2 py-1 rounded cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedTopicIds.includes(t.id)}
                      onChange={(e) =>
                        setSelectedTopicIds((prev) =>
                          e.target.checked ? [...prev, t.id] : prev.filter((x) => x !== t.id),
                        )
                      }
                    />
                    <span>{t.topicTitle}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Candidate Instructions</label>
            <textarea
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              className="w-full px-3 py-2 text-xs border border-slate-300 rounded-lg"
            />
          </div>

          {(() => {
            const approvedObj = readiness?.approvedObjective ?? 0;
            const approvedEss = readiness?.approvedEssay ?? 0;
            const pendingObj = readiness?.pendingObjective ?? 0;
            const pendingEss = readiness?.pendingEssay ?? 0;
            const usableObj = includePending ? approvedObj + pendingObj : approvedObj;
            const usableEss = includePending ? approvedEss + pendingEss : approvedEss;
            const usableTotal = usableObj + usableEss;
            const pendingTotal = pendingObj + pendingEss;
            const approvedTopicsCount = readiness?.approvedTopics ?? 0;
            const pendingTopicsCount = readiness?.pendingTopics ?? 0;
            const readyBuckets = readiness?.readyBuckets ?? [];

            return (
              <div className="space-y-3">
                {readiness && (
                  <div
                    className={`rounded-lg border p-3.5 text-xs ${
                      usableTotal > 0
                        ? 'bg-emerald-50/70 border-emerald-200 text-emerald-900'
                        : 'bg-amber-50 border-amber-200 text-amber-900'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-start gap-2">
                        {usableTotal > 0 ? (
                          <CheckCircle2 className="w-4 h-4 text-[#15803D] shrink-0 mt-0.5" />
                        ) : (
                          <AlertCircle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                        )}
                        <div className="space-y-1">
                          <p className="font-semibold">
                            {usableTotal > 0
                              ? `Question Bank Ready: ${usableObj} Objective & ${usableEss} Essay/Theory question(s) available`
                              : 'No matching questions in the Question Bank for this Class, Subject, and Term yet'}
                          </p>
                          <p className="text-[11px] opacity-90">
                            Question Bank: {approvedObj + approvedEss} approved ({pendingTotal} pending) · Curriculum
                            Topics: {approvedTopicsCount} approved ({pendingTopicsCount} pending review)
                          </p>
                        </div>
                      </div>

                      {usableTotal === 0 && (
                        <div className="flex flex-wrap items-center gap-2">
                          {pendingTotal > 0 && !includePending ? (
                            <button
                              type="button"
                              onClick={() => setIncludePending(true)}
                              className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold cursor-pointer"
                            >
                              Include {pendingTotal} Pending Qs
                            </button>
                          ) : approvedTopicsCount > 0 && onNavigate ? (
                            <button
                              type="button"
                              onClick={() => onNavigate('question_generator')}
                              className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                            >
                              <Sparkles className="w-3.5 h-3.5 text-sky-300" />
                              Generate Questions with AI
                            </button>
                          ) : pendingTopicsCount > 0 && onNavigate ? (
                            <button
                              type="button"
                              onClick={() => onNavigate('curriculum_review')}
                              className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold cursor-pointer"
                            >
                              Review &amp; Approve Topics First →
                            </button>
                          ) : onNavigate ? (
                            <button
                              type="button"
                              onClick={() => onNavigate('curriculum_upload')}
                              className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold cursor-pointer"
                            >
                              Upload Curriculum PDF →
                            </button>
                          ) : null}
                        </div>
                      )}
                    </div>

                    {usableTotal === 0 && readyBuckets.length > 0 && (
                      <div className="mt-2.5 pt-2.5 border-t border-amber-200/80 flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-[11px] mr-1">Available in Question Bank:</span>
                        {readyBuckets.slice(0, 5).map((b) => (
                          <button
                            key={`${b.classId}-${b.subjectId}-${b.term}`}
                            type="button"
                            onClick={() => {
                              setClassId(b.classId);
                              setSubjectId(b.subjectId);
                              setTerm(b.term);
                              if (b.approvedCount === 0 && b.pendingCount > 0) setIncludePending(true);
                            }}
                            className="px-2 py-1 rounded bg-white border border-amber-300 text-[11px] font-medium hover:bg-amber-100 cursor-pointer"
                          >
                            {b.className} · {b.subjectName} · {b.term} ({b.approvedCount + b.pendingCount})
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                <div className="flex justify-end">
                  <button
                    type="submit"
                    disabled={generating || loadingReadiness || usableTotal === 0 || (objectiveCount <= 0 && essayCount <= 0)}
                    className="px-5 py-2.5 rounded-lg bg-[#0B1F3A] hover:bg-[#132F54] text-white text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
                  >
                    {generating ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <FileCheck2 className="w-4 h-4 text-sky-300" />
                    )}
                    Generate Examination Paper
                  </button>
                </div>
              </div>
            );
          })()}
        </form>
      )}

      {/* Generated Exams List & Print-Ready Paper Preview */}
      <div className="grid lg:grid-cols-12 gap-5">
        <div className="no-print lg:col-span-4 bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 font-bold text-xs text-[#0B1F3A]">
            Generated Papers ({exams.length})
          </div>
          {exams.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate-500">No examination papers generated yet.</div>
          ) : (
            <div className="divide-y divide-slate-100">
              {exams.map((ex) => (
                <div
                  key={ex.id}
                  onClick={() => {
                    setSelectedExam(ex);
                    setActiveVersion('A');
                  }}
                  className={`p-3.5 cursor-pointer flex items-start justify-between gap-2 ${
                    selectedExam?.id === ex.id ? 'bg-sky-50' : 'hover:bg-slate-50'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="font-semibold text-sm text-[#0B1F3A] truncate">{ex.title}</p>
                    <p className="text-xs text-slate-500 font-mono">
                      {ex.className} · {ex.subjectName} · {ex.totalMarks} mks · {ex.versionsCount}v
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void handleDeleteExam(ex.id);
                    }}
                    className="text-red-500 hover:text-red-700 p-1 cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="lg:col-span-8">
          {!examDetail || !selectedExam ? (
            <div className="bg-white border border-slate-200 rounded-xl p-12 text-center text-sm text-slate-500">
              Select an examination paper to preview, print, or export PDF and Word (.docx).
            </div>
          ) : (
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="no-print px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs">
                  <span className="font-semibold text-slate-600">Version:</span>
                  {['A', 'B', 'C'].slice(0, selectedExam.versionsCount).map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => setActiveVersion(v)}
                      className={`px-2.5 py-1 rounded font-mono font-bold cursor-pointer ${
                        activeVersion === v ? 'bg-[#0B1F3A] text-white' : 'bg-white border border-slate-300'
                      }`}
                    >
                      {v}
                    </button>
                  ))}
                </div>
                <div className="flex flex-wrap gap-2 text-xs">
                  <button
                    type="button"
                    onClick={() =>
                      triggerPrintWithPdfFallback(
                        () =>
                          downloadWithAuth(
                            `/api/exams/${selectedExam.id}/export?format=pdf&doc=paper&version=${activeVersion}`,
                            school.id,
                            `${examDetail.paper.className}_${examDetail.paper.subjectName}_V${activeVersion}.pdf`,
                          ),
                        (msg) => setError(msg),
                      )
                    }
                    className="px-3 py-1.5 rounded border border-slate-300 bg-white font-medium inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Printer className="w-3.5 h-3.5" /> Print
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadWithAuth(
                        `/api/exams/${selectedExam.id}/export?format=pdf&doc=paper&version=${activeVersion}`,
                        school.id,
                        `${examDetail.paper.className}_${examDetail.paper.subjectName}_V${activeVersion}.pdf`,
                      ).catch((err) => setError(err instanceof Error ? err.message : 'PDF export failed'))
                    }
                    className="px-3 py-1.5 rounded bg-[#0B1F3A] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Export PDF
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      void downloadWithAuth(
                        `/api/exams/${selectedExam.id}/export?format=docx&doc=paper&version=${activeVersion}`,
                        school.id,
                        `${examDetail.paper.className}_${examDetail.paper.subjectName}_V${activeVersion}.docx`,
                      ).catch((err) => setError(err instanceof Error ? err.message : 'Word export failed'))
                    }
                    className="px-3 py-1.5 rounded bg-[#0284C7] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                  >
                    <Download className="w-3.5 h-3.5" /> Export Word
                  </button>
                </div>
              </div>

              {/* Official Examination Sheet */}
              <div className="p-6 md:p-8 space-y-6 text-slate-900">
                <div className="text-center border-b-2 border-[#0B1F3A] pb-4 space-y-1">
                  {school.logoUrl && (
                    <img src={school.logoUrl} alt={school.name} className="w-14 h-14 object-contain mx-auto mb-2" />
                  )}
                  <h2 className="text-lg font-extrabold uppercase tracking-wide text-[#0B1F3A]">
                    {examDetail.school.name}
                  </h2>
                  <p className="text-xs text-slate-500">
                    {[examDetail.school.address, examDetail.school.phone, examDetail.school.email]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="text-sm font-bold text-[#0284C7] uppercase pt-1">
                    {examDetail.paper.examType} — {examDetail.paper.term} ({examDetail.paper.sessionName})
                  </p>
                  <p className="text-xs font-mono font-semibold text-slate-700">
                    Class: {examDetail.paper.className} · Subject: {examDetail.paper.subjectName} · Version{' '}
                    {examDetail.paper.versionCode} · Time: {examDetail.paper.durationMinutes} mins · Total Marks:{' '}
                    {examDetail.paper.totalMarks}
                  </p>
                </div>

                <div className="grid sm:grid-cols-2 gap-3 p-3 border border-slate-300 rounded text-xs">
                  <p>Candidate Name: ___________________________________</p>
                  <p>Admission No.: _______________________</p>
                  <p>Class / Arm: _______________________</p>
                  <p>Date: _______________________</p>
                </div>

                <div className="text-xs bg-slate-50 p-3 rounded border border-slate-200">
                  <strong>INSTRUCTIONS:</strong> {examDetail.paper.instructions}
                </div>

                {examDetail.questions.some((q) => q.section.startsWith('Section A')) && (
                  <div className="space-y-3">
                    <h3 className="text-sm font-bold text-[#0B1F3A] border-b border-slate-200 pb-1">
                      SECTION A: OBJECTIVE QUESTIONS
                    </h3>
                    {examDetail.questions
                      .filter((q) => q.section.startsWith('Section A'))
                      .map((q) => (
                        <div key={`A-${q.questionNumber}`} className="text-sm space-y-1">
                          <p>
                            <strong className="font-mono">{q.questionNumber}.</strong> {q.questionText}{' '}
                            <span className="text-xs text-slate-500 font-mono">[{q.marks} mk]</span>
                          </p>
                          {q.options.length > 0 && (
                            <div className="grid sm:grid-cols-2 gap-1 pl-5 text-xs text-slate-700">
                              {q.options.map((o) => (
                                <p key={o.label}>
                                  <strong>{o.label}.</strong> {o.optionText}
                                </p>
                              ))}
                            </div>
                          )}
                        </div>
                      ))}
                  </div>
                )}

                {examDetail.questions.some((q) => q.section.startsWith('Section B')) && (
                  <div className="space-y-4 pt-2">
                    <h3 className="text-sm font-bold text-[#0B1F3A] border-b border-slate-200 pb-1">
                      SECTION B: ESSAY &amp; THEORY QUESTIONS
                    </h3>
                    {examDetail.questions
                      .filter((q) => q.section.startsWith('Section B'))
                      .map((q) => (
                        <div key={`B-${q.questionNumber}`} className="text-sm space-y-1">
                          <p>
                            <strong className="font-mono">{q.questionNumber}.</strong> {q.questionText}{' '}
                            <span className="text-xs text-slate-500 font-mono">[{q.marks} Marks]</span>
                          </p>
                          {q.instructions && <p className="text-xs italic text-slate-500 pl-5">{q.instructions}</p>}
                        </div>
                      ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

export function AnswerKeysAndSchemesView({
  schoolId,
  mode,
}: {
  schoolId: number;
  mode: 'answer_keys' | 'marking_schemes';
}) {
  const [exams, setExams] = useState<ExamPaperSummary[]>([]);
  const [selectedId, setSelectedId] = useState<number>(0);
  const [version, setVersion] = useState('A');
  const [detail, setDetail] = useState<ExamDetailPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadList() {
      try {
        const res = await authFetch('/api/exams', { headers: { 'x-school-id': String(schoolId) } });
        if (!res.ok) throw new Error('Failed to load examinations');
        const d = (await res.json()) as { exams?: ExamPaperSummary[] };
        const list = d.exams ?? [];
        setExams(list);
        if (list.length > 0) setSelectedId(list[0].id);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load examinations');
      }
    }
    void loadList();
  }, [schoolId]);

  useEffect(() => {
    if (!selectedId) {
      setDetail(null);
      return;
    }
    async function loadDetail() {
      try {
        const res = await authFetch(`/api/exams/${selectedId}?version=${version}`, {
          headers: { 'x-school-id': String(schoolId) },
        });
        if (res.ok) setDetail((await res.json()) as ExamDetailPayload);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load exam details');
      }
    }
    void loadDetail();
  }, [schoolId, selectedId, version]);

  const docParam = mode === 'answer_keys' ? 'answer_key' : 'marking_scheme';

  return (
    <div className="space-y-5">
      {error && (
        <div className="no-print p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">
            {mode === 'answer_keys' ? 'Confidential Answer Keys' : 'Confidential Marking Schemes'}
          </h1>
          <p className="text-xs text-slate-500">
            Synchronized per shuffled exam version (A, B, C). Restricted to Teachers and Administrators.
          </p>
        </div>

        {detail && selectedId > 0 && (
          <div className="flex flex-wrap gap-2 text-xs">
            <button
              type="button"
              onClick={() =>
                triggerPrintWithPdfFallback(
                  () =>
                    downloadWithAuth(
                      `/api/exams/${selectedId}/export?format=pdf&doc=${docParam}&version=${version}`,
                      schoolId,
                      `${docParam}_V${version}.pdf`,
                    ),
                  (msg) => setError(msg),
                )
              }
              className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white font-medium inline-flex items-center gap-1 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadWithAuth(
                  `/api/exams/${selectedId}/export?format=pdf&doc=${docParam}&version=${version}`,
                  schoolId,
                  `${docParam}_V${version}.pdf`,
                ).catch((err) => setError(err instanceof Error ? err.message : 'Export failed'))
              }
              className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export PDF
            </button>
            <button
              type="button"
              onClick={() =>
                void downloadWithAuth(
                  `/api/exams/${selectedId}/export?format=docx&doc=${docParam}&version=${version}`,
                  schoolId,
                  `${docParam}_V${version}.docx`,
                ).catch((err) => setError(err instanceof Error ? err.message : 'Export failed'))
              }
              className="px-3 py-1.5 rounded-lg bg-[#0284C7] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export Word
            </button>
          </div>
        )}
      </div>

      <div className="no-print bg-white border border-slate-200 rounded-xl p-4 flex flex-wrap gap-3 items-center text-xs">
        <select
          value={selectedId}
          onChange={(e) => {
            setSelectedId(Number(e.target.value));
            setVersion('A');
          }}
          className="px-3 py-2 border border-slate-300 rounded-lg bg-white min-w-[260px]"
        >
          {exams.length === 0 && <option value={0}>No exam papers generated yet</option>}
          {exams.map((ex) => (
            <option key={ex.id} value={ex.id}>
              {ex.title} — {ex.className} {ex.subjectName}
            </option>
          ))}
        </select>

        {['A', 'B', 'C'].map((v) => (
          <button
            key={v}
            type="button"
            onClick={() => setVersion(v)}
            className={`px-3 py-1.5 rounded font-mono font-bold cursor-pointer ${
              version === v ? 'bg-[#0B1F3A] text-white' : 'bg-white border border-slate-300'
            }`}
          >
            Version {v}
          </button>
        ))}
      </div>

      {!detail ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
          {mode === 'answer_keys' ? <KeyRound className="w-8 h-8 mx-auto mb-2 text-slate-400" /> : <ClipboardList className="w-8 h-8 mx-auto mb-2 text-slate-400" />}
          Generate an examination paper first to access its synchronized {mode === 'answer_keys' ? 'Answer Key' : 'Marking Scheme'}.
        </div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <div className="border-b border-slate-200 pb-3">
            <p className="text-xs font-bold uppercase text-red-600 flex items-center gap-1">
              <ShieldAlert className="w-3.5 h-3.5" /> Confidential — Staff Only
            </p>
            <h2 className="text-lg font-bold text-[#0B1F3A]">
              {detail.paper.title} · {detail.paper.className} {detail.paper.subjectName} (Version {detail.paper.versionCode})
            </h2>
          </div>

          <div className="divide-y divide-slate-100">
            {detail.questions.map((q, idx) => (
              <div key={idx} className="py-3 space-y-1 text-sm">
                <p className="font-semibold text-[#0B1F3A]">
                  {q.section} · Q{q.questionNumber} ({q.marks} mk{q.marks > 1 ? 's' : ''})
                </p>
                {mode === 'answer_keys' ? (
                  <>
                    <p className="text-[#15803D] font-medium">
                      {q.correctOptionLabel ? `Option ${q.correctOptionLabel} — ` : ''}
                      {q.answerText || '—'}
                    </p>
                    {q.explanation && <p className="text-xs text-slate-600">Explanation: {q.explanation}</p>}
                  </>
                ) : (
                  <div className="space-y-1">
                    <p className="text-xs text-slate-600">{q.questionText}</p>
                    {q.scoringPoints && q.scoringPoints.length > 0 ? (
                      <ul className="pl-4 text-xs text-slate-800 space-y-0.5">
                        {q.scoringPoints.map((sp, i) => (
                          <li key={i}>
                            • {sp.criterion} — <strong className="font-mono">[{sp.marks} marks]</strong>
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[#15803D] font-medium">
                        • Correct Answer: {q.correctOptionLabel ? `${q.correctOptionLabel}: ` : ''}
                        {q.answerText} [{q.marks} mk]
                      </p>
                    )}
                  </div>
                )}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export function ReportsView({ overview }: { overview: ReportOverview | null }) {
  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">Curriculum &amp; Assessment Reports</h1>
        <p className="text-xs text-slate-500">Live analytics across curriculum approvals, question distribution, and exam readiness.</p>
      </div>

      {!overview ? (
        <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">Loading reports...</div>
      ) : (
        <div className="grid md:grid-cols-2 gap-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#0B1F3A]">Questions by Format Type</h2>
            {overview.questionsByType.length === 0 ? (
              <p className="text-xs text-slate-500">No questions generated yet.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {overview.questionsByType.map((row) => (
                  <div key={row.questionType} className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="font-medium text-slate-700">{row.questionType}</span>
                    <span className="font-mono font-bold text-[#0B1F3A]">{row.count}</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h2 className="text-sm font-bold text-[#0B1F3A]">Top Subjects in Question Bank</h2>
            {overview.questionsBySubject.length === 0 ? (
              <p className="text-xs text-slate-500">No subject questions yet.</p>
            ) : (
              <div className="space-y-2 text-xs">
                {overview.questionsBySubject.map((row) => (
                  <div key={row.subjectName} className="flex items-center justify-between py-1 border-b border-slate-100">
                    <span className="font-medium text-slate-700">{row.subjectName}</span>
                    <span className="font-mono font-bold text-[#0284C7]">{row.count}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

export function AiSettingsView({
  school,
  onSaved,
}: {
  school: School;
  onSaved: () => Promise<void>;
}) {
  const initial: SchoolAiSettings = school.aiSettings ?? {
    defaultModel: 'gemini-4-hydrogen',
    defaultStandard: 'WAEC',
    defaultDifficulty: 'Moderate',
    temperature: 0.4,
    maxBatchSize: 10,
    requireApprovalForOfficialExams: true,
  };

  const [settings, setSettings] = useState<SchoolAiSettings>(initial);
  const [saving, setSaving] = useState(false);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setSavedMsg(null);
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/schools/${school.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ aiSettings: settings }),
      });
      if (!res.ok) throw new Error('Failed to save AI preferences');
      await onSaved();
      setSavedMsg('AI generation preferences updated.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save AI preferences');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-2xl space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">AI Generation Settings</h1>
        <p className="text-xs text-slate-500">
          Configure school-level question generation standards, batch limits, and approval policies. AI credentials are managed securely server-side.
        </p>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{errorMsg}</div>
      )}
      {savedMsg && (
        <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-[#15803D] font-medium flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4" /> {savedMsg}
        </div>
      )}

      <form onSubmit={handleSave} className="bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-sm">
        <div className="grid sm:grid-cols-2 gap-4">
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Default Exam Standard</label>
            <select
              value={settings.defaultStandard}
              onChange={(e) =>
                setSettings({ ...settings, defaultStandard: e.target.value as SchoolAiSettings['defaultStandard'] })
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="WAEC">WAEC</option>
              <option value="NECO">NECO</option>
              <option value="BECE">BECE</option>
              <option value="School Exam">School Exam</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Default Difficulty</label>
            <select
              value={settings.defaultDifficulty}
              onChange={(e) =>
                setSettings({ ...settings, defaultDifficulty: e.target.value as SchoolAiSettings['defaultDifficulty'] })
              }
              className="w-full px-3 py-2 border border-slate-300 rounded-lg bg-white"
            >
              <option value="Easy">Easy</option>
              <option value="Moderate">Moderate</option>
              <option value="Difficult">Difficult</option>
              <option value="Mixed">Mixed</option>
            </select>
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">
              Creativity / Temperature ({settings.temperature})
            </label>
            <input
              type="range"
              min={0.1}
              max={0.9}
              step={0.1}
              value={settings.temperature}
              onChange={(e) => setSettings({ ...settings, temperature: Number(e.target.value) })}
              className="w-full accent-[#0B1F3A]"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 mb-1">Bulk Batch Size (5–10)</label>
            <input
              type="number"
              min={5}
              max={10}
              value={settings.maxBatchSize}
              onChange={(e) => setSettings({ ...settings, maxBatchSize: Number(e.target.value) })}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg font-mono"
            />
          </div>
        </div>

        <label className="inline-flex items-center gap-2 text-xs text-slate-700">
          <input
            type="checkbox"
            checked={settings.requireApprovalForOfficialExams}
            onChange={(e) => setSettings({ ...settings, requireApprovalForOfficialExams: e.target.checked })}
          />
          Require administrator approval before curriculum topics or questions appear in official examinations
        </label>

        <div className="flex justify-end pt-2">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold cursor-pointer"
          >
            {saving ? 'Saving...' : 'Save AI Preferences'}
          </button>
        </div>
      </form>
    </div>
  );
}

export function AuditLogsView({ schoolId }: { schoolId: number }) {
  const [logs, setLogs] = useState<AuditLogItem[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    async function loadLogs() {
      try {
        const res = await authFetch('/api/audit-logs', { headers: { 'x-school-id': String(schoolId) } });
        if (!res.ok) throw new Error('Failed to load audit logs');
        const d = (await res.json()) as { logs?: AuditLogItem[] };
        setLogs(d.logs ?? []);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Failed to load audit logs');
      }
    }
    void loadLogs();
  }, [schoolId]);

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">School Audit Logs</h1>
        <p className="text-xs text-slate-500">Immutable record of curriculum uploads, approvals, AI generation, and exam exports.</p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {logs.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">No activity recorded yet.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-slate-600">
                  <th className="px-4 py-2.5 font-semibold">Timestamp</th>
                  <th className="px-4 py-2.5 font-semibold">User</th>
                  <th className="px-4 py-2.5 font-semibold">Action</th>
                  <th className="px-4 py-2.5 font-semibold">Entity</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2 font-mono text-slate-500 whitespace-nowrap">
                      {new Date(l.createdAt).toLocaleString()}
                    </td>
                    <td className="px-4 py-2 text-slate-700">{l.userEmail || 'System'}</td>
                    <td className="px-4 py-2 font-semibold text-[#0B1F3A]">{l.action}</td>
                    <td className="px-4 py-2 font-mono text-slate-500">
                      {l.entityType} {l.entityId ? `#${l.entityId}` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function SettingsView({
  school,
  canEdit,
  onSaved,
}: {
  school: School;
  canEdit: boolean;
  onSaved: () => Promise<void>;
}) {
  const readDataUrl = useDataUrlReader();
  const [name, setName] = useState(school.name);
  const [motto, setMotto] = useState(school.smsProfile?.motto ?? '');
  const [address, setAddress] = useState(school.address ?? '');
  const [phone, setPhone] = useState(school.phone ?? '');
  const [email, setEmail] = useState(school.email ?? '');
  const [principalName, setPrincipalName] = useState(school.principalName ?? '');
  const [logoUrl, setLogoUrl] = useState(school.logoUrl ?? '');
  const [signDataUrl, setSignDataUrl] = useState(school.smsProfile?.signDataUrl ?? '');
  const [stampDataUrl, setStampDataUrl] = useState(school.smsProfile?.stampDataUrl ?? '');
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setName(school.name);
    setMotto(school.smsProfile?.motto ?? '');
    setAddress(school.address ?? '');
    setPhone(school.phone ?? '');
    setEmail(school.email ?? '');
    setPrincipalName(school.principalName ?? '');
    setLogoUrl(school.logoUrl ?? '');
    setSignDataUrl(school.smsProfile?.signDataUrl ?? '');
    setStampDataUrl(school.smsProfile?.stampDataUrl ?? '');
  }, [school]);

  const handleImagePick = async (e: ChangeEvent<HTMLInputElement>, setter: (val: string) => void) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setErrorMsg(null);
    try {
      const dataUrl = await readDataUrl(file);
      setter(dataUrl);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to read image file');
    }
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setMsg(null);
    setErrorMsg(null);
    try {
      const res = await authFetch(`/api/schools/${school.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          name,
          address,
          phone,
          email,
          principalName,
          logoUrl,
          smsProfile: { motto, signDataUrl, stampDataUrl },
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'Failed to save school settings');
      setMsg('School settings, signature, and stamp saved.');
      await onSaved();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to save school settings');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="max-w-3xl space-y-5">
      <div className="flex items-center gap-2">
        <Settings className="w-5 h-5 text-[#123d28] dark:text-emerald-400" />
        <div>
          <h1 className="text-xl font-bold text-[#123d28] dark:text-white">School Profile &amp; Branding Settings</h1>
          <p className="text-xs text-slate-500">
            Registration ID: <span className="font-mono font-semibold">{school.registrationCode}</span>
          </p>
        </div>
      </div>

      {errorMsg && <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{errorMsg}</div>}
      {msg && <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-[#15803D]">{msg}</div>}

      <form onSubmit={handleSave} className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-6 space-y-4 text-sm">
        <div className="grid sm:grid-cols-2 gap-4">
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">School Name</label>
            <input
              type="text"
              disabled={!canEdit}
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:bg-slate-50 dark:disabled:bg-neutral-800"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">School Motto</label>
            <input
              type="text"
              disabled={!canEdit}
              value={motto}
              onChange={(e) => setMotto(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:bg-slate-50 dark:disabled:bg-neutral-800"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Address</label>
            <input
              type="text"
              disabled={!canEdit}
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:bg-slate-50 dark:disabled:bg-neutral-800"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Phone</label>
            <input
              type="text"
              disabled={!canEdit}
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:bg-slate-50 dark:disabled:bg-neutral-800"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Email</label>
            <input
              type="email"
              disabled={!canEdit}
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:bg-slate-50 dark:disabled:bg-neutral-800"
            />
          </div>
          <div className="sm:col-span-2">
            <label className="block text-xs font-semibold text-slate-700 dark:text-slate-300 mb-1">Principal / Head of School</label>
            <input
              type="text"
              disabled={!canEdit}
              value={principalName}
              onChange={(e) => setPrincipalName(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:bg-slate-50 dark:disabled:bg-neutral-800"
            />
          </div>

          <div className="sm:col-span-2 grid sm:grid-cols-3 gap-3 pt-1">
            {[
              { label: 'School Crest / Logo', val: logoUrl, setter: setLogoUrl },
              { label: 'Principal Signature', val: signDataUrl, setter: setSignDataUrl },
              { label: 'Official Stamp', val: stampDataUrl, setter: setStampDataUrl },
            ].map((item) => (
              <div key={item.label} className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 space-y-2">
                <p className="text-xs font-semibold text-slate-700 dark:text-slate-300">{item.label}</p>
                {canEdit && (
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded text-xs cursor-pointer inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-neutral-800">
                      <Upload className="w-3.5 h-3.5" /> {item.val ? 'Replace' : 'Upload'}
                      <input
                        type="file"
                        accept="image/*"
                        onChange={(e) => void handleImagePick(e, item.setter)}
                        className="hidden"
                      />
                    </label>
                    {item.val && (
                      <button
                        type="button"
                        onClick={() => item.setter('')}
                        className="px-2 py-1.5 rounded text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                      >
                        Remove
                      </button>
                    )}
                  </div>
                )}
                {item.val && (
                  <img
                    src={item.val}
                    alt={item.label}
                    className="h-12 object-contain rounded border border-slate-200 bg-white p-1"
                  />
                )}
              </div>
            ))}
          </div>
        </div>

        {canEdit && (
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white text-xs font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {saving ? 'Saving...' : 'Save School Settings'}
            </button>
          </div>
        )}
      </form>
    </div>
  );
}
