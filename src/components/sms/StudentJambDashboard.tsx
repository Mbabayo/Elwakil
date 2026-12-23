import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BarChart3,
  BookOpen,
  Calendar,
  CheckCircle2,
  Clock,
  GraduationCap,
  Loader2,
  Play,
  Printer,
  Target,
  TrendingUp,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { exportSimpleDocPdf } from '../../lib/pdfExporter';
import type {
  AuthUserProfile,
  JambAttemptRecord,
  JambTrialRecord,
} from '../../types';

interface StudentJambDashboardProps {
  schoolId: number;
  user: AuthUserProfile;
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  onOpenJambPortal: () => void;
}

interface SubjectStat {
  subject: string;
  attempts: number;
  totalCorrect: number;
  totalQuestions: number;
  accuracyPct: number;
  avgScaled100: number | null;
}

export function StudentJambDashboard({
  schoolId,
  user,
  notify,
  onOpenJambPortal,
}: StudentJambDashboardProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [trials, setTrials] = useState<JambTrialRecord[]>([]);
  const [attempts, setAttempts] = useState<JambAttemptRecord[]>([]);
  const [questionCount, setQuestionCount] = useState(0);
  const [crestFailed, setCrestFailed] = useState(false);
  const [gateFailed, setGateFailed] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/sms/jamb', {
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Unable to load your JAMB UTME statistics');
      const d = (await res.json()) as {
        questions?: unknown[];
        trials?: JambTrialRecord[];
        attempts?: JambAttemptRecord[];
      };
      setQuestionCount((d.questions ?? []).length);
      setTrials(d.trials ?? []);
      setAttempts(d.attempts ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load JAMB progress');
    } finally {
      setLoading(false);
    }
  }, [schoolId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const openTrials = useMemo(() => trials.filter((t) => t.isOpen), [trials]);
  const fullMocks = useMemo(() => attempts.filter((a) => a.maxScore === 400), [attempts]);

  const best400 = useMemo(() => {
    if (fullMocks.length === 0) return null;
    return fullMocks.reduce((best, cur) => (cur.totalScore > best.totalScore ? cur : best), fullMocks[0]);
  }, [fullMocks]);

  const avgScoreSummary = useMemo(() => {
    if (fullMocks.length > 0) {
      const sum = fullMocks.reduce((acc, a) => acc + a.totalScore, 0);
      return { value: `${Math.round(sum / fullMocks.length)}`, unit: '/ 400', label: 'Avg UTME Mock' };
    }
    if (attempts.length > 0) {
      const avgPct =
        attempts.reduce((acc, a) => acc + (a.maxScore > 0 ? (a.totalScore / a.maxScore) * 100 : 0), 0) /
        attempts.length;
      return { value: `${Math.round(avgPct)}%`, unit: 'accuracy', label: 'Avg Practice Score' };
    }
    return { value: '—', unit: '', label: 'Avg UTME Mock' };
  }, [attempts, fullMocks]);

  const subjectStats = useMemo<SubjectStat[]>(() => {
    const map = new Map<
      string,
      { attempts: number; correct: number; total: number; scaledSum: number; scaledCount: number }
    >();
    for (const att of attempts) {
      const entries = Object.entries(att.scores || {});
      for (const [sub, sc] of entries) {
        const cur = map.get(sub) ?? { attempts: 0, correct: 0, total: 0, scaledSum: 0, scaledCount: 0 };
        cur.attempts += 1;
        cur.correct += sc.correct || 0;
        cur.total += sc.total || 0;
        if (typeof sc.jamb400 === 'number') {
          cur.scaledSum += sc.jamb400;
          cur.scaledCount += 1;
        }
        map.set(sub, cur);
      }
    }
    return Array.from(map.entries())
      .map(([subject, s]) => ({
        subject,
        attempts: s.attempts,
        totalCorrect: s.correct,
        totalQuestions: s.total,
        accuracyPct: s.total > 0 ? Math.round((s.correct / s.total) * 100) : 0,
        avgScaled100: s.scaledCount > 0 ? Math.round(s.scaledSum / s.scaledCount) : null,
      }))
      .sort((a, b) => b.accuracyPct - a.accuracyPct);
  }, [attempts]);

  const readinessPct = best400 ? Math.min(100, Math.round((best400.totalScore / 400) * 100)) : 0;
  const excellenceTarget = 200;
  const excellenceAchieved = best400 ? best400.totalScore >= excellenceTarget : false;
  const pointsToTarget = best400 ? Math.max(0, excellenceTarget - best400.totalScore) : excellenceTarget;

  const exportResultSlip = useCallback(
    async (attempt: JambAttemptRecord) => {
      const subjectLines = Object.entries(attempt.scores || {}).map(
        ([sub, sc]) =>
          `${sub}: ${sc.correct}/${sc.total}${
            attempt.maxScore === 400 && sc.jamb400 !== undefined ? ` (Scaled: ${sc.jamb400}/100)` : ''
          }`,
      );
      try {
        await exportSimpleDocPdf({
          filename: `JAMB-Result-Slip-${attempt.id}.pdf`,
          schoolName: 'Joint Admissions and Matriculation Board — Mock Portal',
          title: 'UTME CBT RESULT SLIP',
          subtitle: `Attempt #${attempt.id} · Date: ${attempt.attemptDate}`,
          signerName: 'Director of UTME Examinations',
          signerTitle: 'ScholasticaQ CBT Board',
          sections: [
            {
              heading: 'Candidate Details',
              lines: [
                `Candidate Name: ${attempt.actorName || user.displayName || user.email}`,
                `Admission / Reg ID: ${user.admissionNo || user.id}`,
                `Examination: ${attempt.title}`,
                `Aggregate Score: ${attempt.totalScore} / ${attempt.maxScore}`,
              ],
            },
            {
              heading: 'Subject Breakdown',
              lines: subjectLines.length > 0 ? subjectLines : ['No subject breakdown recorded.'],
            },
          ],
        });
        notify(`Saved JAMB Result Slip for ${attempt.title}.`, 'success');
      } catch {
        notify('Unable to export Result Slip PDF.', 'error');
      }
    },
    [notify, user.admissionNo, user.displayName, user.email, user.id],
  );

  return (
    <section
      aria-label="JAMB UTME Candidate Dashboard"
      className="bg-white dark:bg-[#101914] border border-slate-200 dark:border-neutral-800 rounded-xl overflow-hidden shadow-sm text-xs"
    >
      {/* Institutional JAMB Header Banner */}
      <div className="relative bg-white dark:bg-[#132018] border-b border-slate-200 dark:border-neutral-800 px-5 py-4 overflow-hidden">
        {!gateFailed && (
          <div className="hidden md:block absolute inset-y-0 right-0 w-[48%] pointer-events-none select-none overflow-hidden">
            <img
              src="/assets/jamb/jamb_gate_hq.png"
              alt="JAMB Headquarters entrance gate"
              referrerPolicy="no-referrer"
              onError={() => setGateFailed(true)}
              className="w-full h-full object-cover object-center opacity-85"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-white via-white/85 to-white/15 dark:from-[#132018] dark:via-[#132018]/90 dark:to-[#132018]/30" />
          </div>
        )}

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            {!crestFailed ? (
              <img
                src="/assets/jamb/jamb_crest.png"
                alt="JAMB crest"
                referrerPolicy="no-referrer"
                onError={() => setCrestFailed(true)}
                className="h-12 w-auto object-contain shrink-0"
              />
            ) : (
              <div className="w-12 h-12 rounded-full bg-[#006B34] text-white flex items-center justify-center font-bold shrink-0">
                UTME
              </div>
            )}
            <div className="min-w-0">
              <h3 className="text-base font-extrabold text-[#005E2D] dark:text-emerald-400 leading-tight">
                JAMB UTME Candidate Dashboard
              </h3>
              <p className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 tabular-nums">
                {user.displayName || user.email} · {user.admissionNo || `ID #${user.id}`} · {questionCount}{' '}
                verified UTME questions
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onOpenJambPortal}
            className="px-4 py-2 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-bold inline-flex items-center gap-1.5 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" /> Open JAMB Portal <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Body Content */}
      <div className="p-5 bg-[#F4F7F5] dark:bg-[#0B1410] space-y-4">
        {loading ? (
          <div className="py-12 flex flex-col items-center justify-center gap-2 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-[#006B34]" />
            <span>Loading your JAMB UTME performance...</span>
          </div>
        ) : error ? (
          <div className="bg-white dark:bg-[#132018] border border-red-200 dark:border-red-900/60 rounded-xl p-5 flex flex-wrap items-center justify-between gap-3">
            <p className="text-red-700 dark:text-red-300 font-medium">{error}</p>
            <button
              type="button"
              onClick={() => void loadData()}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : (
          <>
            {/* 4-Column KPI Metrics Strip */}
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-1">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="font-medium">Best UTME Score</span>
                  <Award className="w-4 h-4 text-[#006B34] dark:text-emerald-400" />
                </div>
                <p className="text-xl font-extrabold font-mono tabular-nums text-[#006B34] dark:text-emerald-400">
                  {best400 ? `${best400.totalScore}` : '—'}
                  {best400 && <span className="text-xs font-semibold text-slate-500 ml-1">/ 400</span>}
                </p>
                <p className="text-[11px] text-slate-500">
                  {excellenceAchieved
                    ? 'Above 200+ Excellence Cutoff'
                    : best400
                      ? `${pointsToTarget} pts to 200+ cutoff`
                      : 'Take a 4-subject mock'}
                </p>
              </div>

              <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-1">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="font-medium">{avgScoreSummary.label}</span>
                  <TrendingUp className="w-4 h-4 text-[#0284C7]" />
                </div>
                <p className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                  {avgScoreSummary.value}
                  {avgScoreSummary.unit && (
                    <span className="text-xs font-semibold text-slate-500 ml-1">{avgScoreSummary.unit}</span>
                  )}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {fullMocks.length} full mock{fullMocks.length === 1 ? '' : 's'} completed
                </p>
              </div>

              <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-1">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="font-medium">Total CBT Attempts</span>
                  <BarChart3 className="w-4 h-4 text-[#6D28D9]" />
                </div>
                <p className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                  {attempts.length}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {attempts[0] ? `Last: ${attempts[0].attemptDate}` : 'No sessions yet'}
                </p>
              </div>

              <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-1">
                <div className="flex items-center justify-between text-slate-500">
                  <span className="font-medium">Open Trial Exams</span>
                  <Calendar className="w-4 h-4 text-[#EA580C]" />
                </div>
                <p className="text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white">
                  {openTrials.length}
                </p>
                <p className="text-[11px] text-slate-500 tabular-nums">
                  {questionCount} questions ready
                </p>
              </div>
            </div>

            {/* Subject Performance & Readiness Panel */}
            <div className="grid lg:grid-cols-12 gap-4 items-stretch">
              {/* Left: Subject Accuracy Breakdown */}
              <div className="lg:col-span-7 bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-col">
                <div className="flex items-center justify-between border-b border-slate-100 dark:border-neutral-800 pb-2.5 mb-3">
                  <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <BookOpen className="w-4 h-4 text-[#006B34] dark:text-emerald-400" />
                    Subject Performance Breakdown
                  </h4>
                  <span className="text-[11px] text-slate-500 tabular-nums">
                    {subjectStats.length} practiced
                  </span>
                </div>

                {subjectStats.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4 space-y-2.5">
                    <GraduationCap className="w-9 h-9 text-[#006B34]/60 dark:text-emerald-400/60" />
                    <p className="font-bold text-slate-800 dark:text-slate-100">
                      No subject scores recorded yet
                    </p>
                    <p className="text-slate-500 max-w-sm">
                      Complete a 4-subject UTME mock exam or single-subject drill to track your mastery
                      across every subject here.
                    </p>
                    <button
                      type="button"
                      onClick={onOpenJambPortal}
                      className="mt-1 px-4 py-2 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      Take First UTME Mock <ArrowRight className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {subjectStats.slice(0, 6).map((stat) => {
                      const barColor =
                        stat.accuracyPct >= 70
                          ? 'bg-[#006B34] dark:bg-emerald-500'
                          : stat.accuracyPct >= 50
                            ? 'bg-[#0284C7]'
                            : 'bg-[#D97706]';
                      const label =
                        stat.accuracyPct >= 70
                          ? 'Strong'
                          : stat.accuracyPct >= 50
                            ? 'Developing'
                            : 'Needs Review';
                      return (
                        <div key={stat.subject} className="space-y-1">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                              {stat.subject}
                            </span>
                            <span className="text-[11px] font-mono tabular-nums text-slate-600 dark:text-slate-300 whitespace-nowrap shrink-0">
                              {stat.avgScaled100 !== null ? `${stat.avgScaled100}/100 · ` : ''}
                              {stat.accuracyPct}% · {label}
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-slate-100 dark:bg-neutral-800 overflow-hidden">
                            <div
                              className={`h-full rounded-full ${barColor} transition-all duration-300`}
                              style={{ width: `${Math.max(4, stat.accuracyPct)}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Right: Readiness Meter & Open Trial Exams */}
              <div className="lg:col-span-5 flex flex-col gap-4">
                <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                      <Target className="w-4 h-4 text-[#006B34] dark:text-emerald-400" />
                      UTME Readiness Goal
                    </h4>
                    <span className="font-mono tabular-nums font-bold text-[#006B34] dark:text-emerald-400">
                      {readinessPct}%
                    </span>
                  </div>

                  <div className="relative h-3 rounded-full bg-slate-100 dark:bg-neutral-800 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-[#006B34] to-[#16A34A] transition-all duration-300"
                      style={{ width: `${readinessPct}%` }}
                    />
                    <div
                      aria-hidden="true"
                      title="200/400 Excellence Benchmark"
                      className="absolute inset-y-0 left-1/2 w-0.5 bg-amber-500"
                    />
                  </div>

                  <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums">
                    <span>0</span>
                    <span className="font-semibold text-amber-700 dark:text-amber-400">
                      200+ Excellence
                    </span>
                    <span>400</span>
                  </div>

                  <div className="rounded-lg bg-[#E8F5EC] dark:bg-emerald-950/40 border border-[#C3E6CE] dark:border-emerald-800/60 px-3 py-2 flex items-center gap-2 text-[11px] text-slate-800 dark:text-slate-200">
                    <CheckCircle2 className="w-4 h-4 text-[#006B34] dark:text-emerald-400 shrink-0" />
                    <span>
                      {excellenceAchieved
                        ? `Eligible for Certificate of Excellence with ${best400!.totalScore}/400.`
                        : 'Score 200+ on any 4-subject mock to unlock your Certificate of Excellence.'}
                    </span>
                  </div>
                </div>

                <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5 flex-1">
                  <h4 className="font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                    <Clock className="w-4 h-4 text-[#006B34] dark:text-emerald-400" />
                    Active Mock Exams
                  </h4>
                  {openTrials.length === 0 ? (
                    <p className="text-slate-500 text-[11px]">
                      No open trial exams right now. You can still run single-subject drills or the Daily
                      Challenge.
                    </p>
                  ) : (
                    <div className="space-y-2">
                      {openTrials.slice(0, 3).map((trial) => (
                        <button
                          key={trial.id}
                          type="button"
                          onClick={onOpenJambPortal}
                          className="w-full text-left p-2.5 rounded-lg border border-slate-200 dark:border-neutral-800 hover:border-[#006B34] dark:hover:border-emerald-600 flex items-center justify-between gap-2 transition-colors cursor-pointer"
                        >
                          <div className="min-w-0">
                            <p className="font-semibold text-slate-900 dark:text-white truncate">
                              {trial.title}
                            </p>
                            <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                              {trial.durationMinutes} mins · Eng {trial.englishCount} · Elec{' '}
                              {trial.otherCount}
                            </p>
                          </div>
                          <ArrowRight className="w-4 h-4 text-[#006B34] dark:text-emerald-400 shrink-0" />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* Recent Attempts & Result Slip Downloads */}
            <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl overflow-hidden">
              <div className="px-4 py-3 border-b border-slate-100 dark:border-neutral-800 flex items-center justify-between gap-2">
                <h4 className="font-bold text-slate-900 dark:text-white">
                  Recent UTME Results &amp; Slips
                </h4>
                <button
                  type="button"
                  onClick={onOpenJambPortal}
                  className="text-[11px] font-semibold text-[#006B34] dark:text-emerald-400 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  Practice More <ArrowRight className="w-3 h-3" />
                </button>
              </div>

              <div className="overflow-x-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-neutral-900/60 border-b border-slate-200 dark:border-neutral-800 text-left text-slate-500">
                      <th className="py-2.5 px-4">Date</th>
                      <th className="py-2.5 px-4">Examination</th>
                      <th className="py-2.5 px-4 text-right">Score</th>
                      <th className="py-2.5 px-4">Standing</th>
                      <th className="py-2.5 px-4 text-right">Result Slip</th>
                    </tr>
                  </thead>
                  <tbody>
                    {attempts.slice(0, 5).map((a) => {
                      const pct = a.maxScore > 0 ? Math.round((a.totalScore / a.maxScore) * 100) : 0;
                      const standing =
                        a.maxScore === 400
                          ? a.totalScore >= 200
                            ? 'Excellence (200+)'
                            : 'Below 200'
                          : `${pct}% Accuracy`;
                      return (
                        <tr
                          key={a.id}
                          className="border-b last:border-b-0 border-slate-100 dark:border-neutral-800/70"
                        >
                          <td className="py-2.5 px-4 font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {a.attemptDate}
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-slate-900 dark:text-slate-100">
                            {a.title}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums font-bold text-[#006B34] dark:text-emerald-400 whitespace-nowrap">
                            {a.totalScore} / {a.maxScore}
                          </td>
                          <td className="py-2.5 px-4 text-slate-600 dark:text-slate-300 whitespace-nowrap">
                            {standing}
                          </td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => void exportResultSlip(a)}
                              className="px-2.5 py-1 rounded border border-slate-200 dark:border-neutral-700 hover:border-[#006B34] hover:text-[#006B34] inline-flex items-center gap-1 font-medium cursor-pointer"
                            >
                              <Printer className="w-3 h-3" /> PDF Slip
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                    {attempts.length === 0 && (
                      <tr>
                        <td colSpan={5} className="py-7 px-4 text-center text-slate-500">
                          No UTME attempts yet. Click <strong>Open JAMB Portal</strong> above to start
                          your first mock exam and generate printable result slips.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
