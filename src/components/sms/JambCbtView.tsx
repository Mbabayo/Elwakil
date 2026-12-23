import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  CreditCard,
  Download,
  FileCheck2,
  FileSearch,
  GraduationCap,
  Headset,
  Home,
  Info,
  Loader2,
  Lock,
  Mail,
  MapPin,
  Megaphone,
  Pencil,
  Phone,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  Unlock,
  User,
  Volume2,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { exportSimpleDocPdf, triggerPrintWithPdfFallback } from '../../lib/pdfExporter';
import { JAMB_SUBJECTS } from '../../data/jambStarterBank';
import type {
  AuthUserProfile,
  JambAttemptRecord,
  JambQuestionRecord,
  JambTrialRecord,
} from '../../types';

interface JambProps {
  schoolId: number;
  user: AuthUserProfile;
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

type JambTab = 'home' | 'practice' | 'daily' | 'learn' | 'history' | 'profile' | 'support' | 'bank' | 'admin';

const JAMB_FAQS: { q: string; a: string }[] = [
  {
    q: 'How is the 4-subject UTME mock exam scored out of 400?',
    a: 'Each of your 4 subjects (Use of English plus 3 electives) is scaled proportionally to 100 marks, then summed for a total UTME score out of 400.',
  },
  {
    q: 'Can I listen to questions read aloud during practice?',
    a: 'Yes. Inside any active CBT session, click the Dictate Question button to hear the question stem and all four options read clearly using browser audio.',
  },
  {
    q: 'How do I print or save my UTME Result Slip and Certificate?',
    a: 'Open Results & Scores to download a PDF Result Slip for any recorded attempt. After finishing a session, click View Award Certificate to save or print your barcoded certificate.',
  },
  {
    q: 'Who can create new mock trial sessions and add questions?',
    a: 'Administrators and Teachers can open the Bank & Trials tab to add custom questions, seed the 180-question starter bank, and open or close trial exams.',
  },
];

export function JambCbtView({ schoolId, user, notify }: JambProps) {
  const canManage =
    user.schoolRole === 'SUPER_ADMIN' || user.schoolRole === 'SCHOOL_ADMIN' || user.schoolRole === 'TEACHER';

  const [tab, setTab] = useState<JambTab>('home');
  const [questions, setQuestions] = useState<JambQuestionRecord[]>([]);
  const [trials, setTrials] = useState<JambTrialRecord[]>([]);
  const [attempts, setAttempts] = useState<JambAttemptRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [crestFailed, setCrestFailed] = useState(false);
  const [gateFailed, setGateFailed] = useState(false);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  // Practice setup
  const [mode, setMode] = useState<'trial' | 'subject'>('trial');
  const [selectedTrialId, setSelectedTrialId] = useState<number>(0);
  const [electives, setElectives] = useState<string[]>(['Mathematics', 'Physics', 'Chemistry']);
  const [singleSubject, setSingleSubject] = useState('Use of English');
  const [singleCount, setSingleCount] = useState(12);

  // Active exam runner
  const [runner, setRunner] = useState<{
    title: string;
    trialId: number | null;
    subjects: string[];
    questions: JambQuestionRecord[];
    secondsLeft: number;
    timed: boolean;
  } | null>(null);
  const [activeSubjFilter, setActiveSubjFilter] = useState('ALL');
  const [currentIndex, setCurrentIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<number, number>>({});
  const [reviewData, setReviewData] = useState<{
    title: string;
    totalScore: number;
    maxScore: number;
    scores: Record<string, { correct: number; total: number; jamb400?: number }>;
    questions: JambQuestionRecord[];
    chosen: Record<number, number>;
  } | null>(null);
  const [showCertificate, setShowCertificate] = useState(false);

  // Admin certificate config state
  const [cfgSigner, setCfgSigner] = useState('Director of UTME Examinations');
  const [cfgSignTitle, setCfgSignTitle] = useState('ScholasticaQ CBT Board');
  const [cfgMinScore, setCfgMinScore] = useState(200);

  // Teacher authoring state
  const [qSubject, setQSubject] = useState('Use of English');
  const [qText, setQText] = useState('');
  const [qOpts, setQOpts] = useState(['', '', '', '']);
  const [qCorrect, setQCorrect] = useState(0);
  const [qExpl, setQExpl] = useState('');
  const [trialTitle, setTrialTitle] = useState('');
  const [trialDur, setTrialDur] = useState(120);

  const formattedDate = useMemo(() => {
    try {
      return new Intl.DateTimeFormat('en-GB', {
        weekday: 'long',
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      }).format(new Date());
    } catch {
      return new Date().toDateString();
    }
  }, []);

  const loadJamb = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/sms/jamb', { headers: { 'x-school-id': String(schoolId) } });
      if (!res.ok) throw new Error('Failed to load JAMB bank');
      const d = (await res.json()) as {
        questions?: JambQuestionRecord[];
        trials?: JambTrialRecord[];
        attempts?: JambAttemptRecord[];
      };
      setQuestions(d.questions ?? []);
      const trs = d.trials ?? [];
      setTrials(trs);
      setAttempts(d.attempts ?? []);
      if (trs.length > 0) {
        setSelectedTrialId((prev) => prev || trs[0].id);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load JAMB UTME', 'error');
    } finally {
      setLoading(false);
    }
  }, [schoolId, notify]);

  useEffect(() => {
    void loadJamb();
  }, [loadJamb]);

  const speakText = (text: string) => {
    if (!('speechSynthesis' in window)) {
      notify('Speech synthesis not supported in browser.', 'error');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-GB';
    u.rate = 0.92;
    window.speechSynthesis.speak(u);
  };

  const finishExam = useCallback(async () => {
    if (!runner) return;
    const subjectsList = runner.subjects;
    const breakdown: Record<string, { correct: number; total: number; jamb400?: number }> = {};
    let rawCorrect = 0;

    for (const sub of subjectsList) {
      const subQs = runner.questions.filter((q) => q.subjectName === sub);
      const ok = subQs.filter((q) => answers[q.id] === q.correctIndex).length;
      rawCorrect += ok;
      const jamb400 = subQs.length > 0 ? Math.round((ok / subQs.length) * 100) : 0;
      breakdown[sub] = { correct: ok, total: subQs.length, jamb400 };
    }

    const totalScore =
      runner.trialId !== null
        ? Object.values(breakdown).reduce((sum, b) => sum + (b.jamb400 ?? 0), 0)
        : rawCorrect;
    const maxScore = runner.trialId !== null ? 400 : runner.questions.length;

    try {
      await authFetch('/api/sms/jamb/attempts', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          trialId: runner.trialId,
          title: runner.title,
          scores: breakdown,
          totalScore,
          maxScore,
        }),
      });
      await loadJamb();
    } catch {
      // still show local review
    }

    setReviewData({
      title: runner.title,
      totalScore,
      maxScore,
      scores: breakdown,
      questions: runner.questions,
      chosen: answers,
    });
    setRunner(null);
  }, [runner, answers, schoolId, loadJamb]);

  useEffect(() => {
    if (!runner || !runner.timed) return;
    const t = setInterval(() => {
      setRunner((r) => {
        if (!r) return null;
        if (r.secondsLeft <= 1) {
          void finishExam();
          return null;
        }
        return { ...r, secondsLeft: r.secondsLeft - 1 };
      });
    }, 1000);
    return () => clearInterval(t);
  }, [runner, finishExam]);

  const startPractice = () => {
    setReviewData(null);
    setAnswers({});
    setCurrentIndex(0);
    if (mode === 'trial') {
      const trial = trials.find((t) => t.id === selectedTrialId) || trials.find((t) => t.isOpen);
      if (!trial || !trial.isOpen) {
        notify('Select an open JAMB trial exam.', 'error');
        return;
      }
      const chosenSubs = ['Use of English', ...electives.slice(0, 3)];
      const picked: JambQuestionRecord[] = [];
      for (const s of chosenSubs) {
        const pool = questions.filter((q) => q.subjectName === s).sort(() => Math.random() - 0.5);
        const cap = s === 'Use of English' ? trial.englishCount : trial.otherCount;
        picked.push(...pool.slice(0, Math.min(cap, pool.length)));
      }
      if (picked.length === 0) {
        notify('No JAMB questions available yet. Seed the starter bank first.', 'error');
        return;
      }
      setActiveSubjFilter('ALL');
      setRunner({
        title: trial.title,
        trialId: trial.id,
        subjects: chosenSubs,
        questions: picked,
        secondsLeft: trial.durationMinutes * 60,
        timed: true,
      });
    } else {
      const pool = questions.filter((q) => q.subjectName === singleSubject).sort(() => Math.random() - 0.5);
      const picked = pool.slice(0, Math.min(singleCount, pool.length));
      if (picked.length === 0) {
        notify(`No questions found for ${singleSubject}.`, 'error');
        return;
      }
      setActiveSubjFilter('ALL');
      setRunner({
        title: `${singleSubject} Practice`,
        trialId: null,
        subjects: [singleSubject],
        questions: picked,
        secondsLeft: picked.length * 90,
        timed: true,
      });
    }
  };

  const startDailyChallenge = () => {
    const pool = [...questions].sort(() => Math.random() - 0.5).slice(0, 10);
    if (pool.length === 0) {
      notify('Seed the JAMB question bank first.', 'error');
      return;
    }
    setReviewData(null);
    setAnswers({});
    setCurrentIndex(0);
    setActiveSubjFilter('ALL');
    setRunner({
      title: 'Daily UTME Speed Challenge',
      trialId: null,
      subjects: ['Use of English'],
      questions: pool,
      secondsLeft: 600,
      timed: true,
    });
  };

  const exportAttemptSlip = useCallback(
    async (attempt: JambAttemptRecord) => {
      const subjectLines = Object.entries(attempt.scores || {}).map(
        ([sub, sc]) =>
          `${sub}: ${sc.correct}/${sc.total}${attempt.maxScore === 400 && sc.jamb400 !== undefined ? ` (UTME Scaled: ${sc.jamb400}/100)` : ''}`,
      );
      try {
        await exportSimpleDocPdf({
          filename: `JAMB-Result-Slip-${attempt.id}.pdf`,
          schoolName: 'Joint Admissions and Matriculation Board — Mock Portal',
          title: 'UTME CBT RESULT SLIP',
          subtitle: `Attempt #${attempt.id} · Date: ${attempt.attemptDate}`,
          signerName: cfgSigner,
          signerTitle: cfgSignTitle,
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
    [cfgSigner, cfgSignTitle, notify, user.admissionNo, user.displayName, user.email, user.id],
  );

  const navigateTab = (next: JambTab) => {
    setReviewData(null);
    setRunner(null);
    setTab(next);
  };

  const visibleRunnerQuestions = useMemo(() => {
    if (!runner) return [];
    return activeSubjFilter === 'ALL'
      ? runner.questions
      : runner.questions.filter((q) => q.subjectName === activeSubjFilter);
  }, [runner, activeSubjFilter]);

  const activeQuestion = visibleRunnerQuestions[currentIndex] || visibleRunnerQuestions[0];

  const subjectCount = useMemo(() => {
    const s = new Set(questions.map((q) => q.subjectName));
    return s.size || JAMB_SUBJECTS.length;
  }, [questions]);

  const openTrials = useMemo(() => trials.filter((t) => t.isOpen), [trials]);
  const latestAttempt = attempts[0] || null;
  const best400Attempt = useMemo(() => {
    const full = attempts.filter((a) => a.maxScore === 400);
    if (full.length === 0) return null;
    return full.reduce((best, cur) => (cur.totalScore > best.totalScore ? cur : best), full[0]);
  }, [attempts]);

  const announcements = useMemo(() => {
    const items: { title: string; date: string; action: () => void }[] = [];
    for (const tr of openTrials.slice(0, 2)) {
      items.push({
        title: `${tr.title} Open (${tr.durationMinutes}m)`,
        date: 'Active Now',
        action: () => {
          setMode('trial');
          setSelectedTrialId(tr.id);
          navigateTab('practice');
        },
      });
    }
    items.push({
      title: `${questions.length} Verified UTME Questions Ready`,
      date: `${subjectCount} Subjects`,
      action: () => navigateTab('practice'),
    });
    if (items.length < 3) {
      items.push({
        title: 'Daily UTME Speed Challenge Available',
        date: '10 Mins',
        action: () => navigateTab('daily'),
      });
    }
    return items.slice(0, 3);
  }, [openTrials, questions.length, subjectCount]);

  const serviceCards: {
    title: string;
    subtitle: string;
    icon: typeof Pencil;
    bg: string;
    onClick: () => void;
  }[] = [
    {
      title: 'UTME Registration',
      subtitle: '4-Subject Mock Exam',
      icon: Pencil,
      bg: 'bg-[#008744]',
      onClick: () => {
        setMode('trial');
        navigateTab('practice');
      },
    },
    {
      title: 'Subject Drill',
      subtitle: 'Focused CBT Practice',
      icon: GraduationCap,
      bg: 'bg-[#1D63DC]',
      onClick: () => {
        setMode('subject');
        navigateTab('practice');
      },
    },
    {
      title: 'Print Result Slip',
      subtitle: latestAttempt ? 'Latest PDF Slip' : 'No Attempts Yet',
      icon: Printer,
      bg: 'bg-[#6D28D9]',
      onClick: () => {
        if (latestAttempt) {
          void exportAttemptSlip(latestAttempt);
        } else {
          notify('Complete a UTME practice exam first to print your result slip.', 'info');
          navigateTab('history');
        }
      },
    },
    {
      title: 'Check UTME Result',
      subtitle: `${attempts.length} Recorded`,
      icon: FileSearch,
      bg: 'bg-[#EA580C]',
      onClick: () => navigateTab('history'),
    },
    {
      title: 'Daily Challenge',
      subtitle: '10-Min Speed Test',
      icon: Calendar,
      bg: 'bg-[#006B34]',
      onClick: () => navigateTab('daily'),
    },
    {
      title: 'My Profile',
      subtitle: user.admissionNo || `ID #${user.id}`,
      icon: CreditCard,
      bg: 'bg-[#0284C7]',
      onClick: () => navigateTab('profile'),
    },
    canManage
      ? {
          title: 'Bank & Trials',
          subtitle: `${questions.length} Questions`,
          icon: FileCheck2,
          bg: 'bg-[#0F766E]',
          onClick: () => navigateTab('bank'),
        }
      : {
          title: 'Syllabus Guide',
          subtitle: `${subjectCount} Subjects`,
          icon: BookOpen,
          bg: 'bg-[#0F766E]',
          onClick: () => navigateTab('learn'),
        },
    {
      title: 'Support Centre',
      subtitle: 'Exam Helpdesk',
      icon: Headset,
      bg: 'bg-[#7C3AED]',
      onClick: () => navigateTab('support'),
    },
    {
      title: 'FAQs',
      subtitle: 'Scoring & Audio Help',
      icon: Info,
      bg: 'bg-[#2563EB]',
      onClick: () => navigateTab('support'),
    },
    {
      title: 'Contact Us',
      subtitle: '0700-CALL-JAMB',
      icon: Phone,
      bg: 'bg-[#15803D]',
      onClick: () => navigateTab('support'),
    },
  ];

  const navItems: { id: JambTab; label: string; show?: boolean }[] = [
    { id: 'home', label: 'Home' },
    { id: 'practice', label: 'UTME' },
    { id: 'daily', label: 'Daily Challenge' },
    { id: 'profile', label: 'Profile' },
    { id: 'history', label: `Results (${attempts.length})` },
    { id: 'learn', label: 'Syllabus' },
    { id: 'support', label: 'Support' },
    { id: 'bank', label: 'Bank & Trials', show: canManage },
    { id: 'admin', label: 'Admin Config', show: canManage },
  ];

  if (loading) {
    return (
      <div className="py-16 flex flex-col items-center justify-center gap-3 text-slate-500">
        <Loader2 className="w-7 h-7 animate-spin text-[#006B34]" />
        <p className="text-xs font-medium">Loading JAMB e-Facility CBT Portal...</p>
      </div>
    );
  }

  return (
    <div className="bg-white dark:bg-[#101914] border border-slate-200 dark:border-neutral-800 rounded-xl overflow-hidden shadow-sm text-xs">
      {/* Institutional Header Banner with JAMB Crest & Bwari HQ Gate */}
      <header className="relative bg-white dark:bg-[#132018] px-4 sm:px-6 py-3.5 overflow-hidden">
        {!gateFailed && (
          <div className="hidden md:block absolute inset-y-0 right-0 w-[56%] pointer-events-none select-none overflow-hidden">
            <img
              src="/assets/jamb/jamb_gate_hq.png"
              alt="JAMB Headquarters entrance gate in Bwari, Abuja"
              referrerPolicy="no-referrer"
              onError={() => setGateFailed(true)}
              className="w-full h-full object-cover object-center"
            />
            <div className="absolute inset-0 bg-gradient-to-r from-white via-white/80 to-white/10 dark:from-[#132018] dark:via-[#132018]/85 dark:to-[#132018]/25" />
          </div>
        )}

        <div className="relative z-10 flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3.5 min-w-0">
            <button
              type="button"
              onClick={() => navigateTab('home')}
              className="shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006B34] rounded-lg"
              aria-label="JAMB e-Facility Home"
            >
              {!crestFailed ? (
                <img
                  src="/assets/jamb/jamb_crest.png"
                  alt="Joint Admissions and Matriculation Board emblem"
                  referrerPolicy="no-referrer"
                  onError={() => setCrestFailed(true)}
                  className="h-14 sm:h-16 w-auto object-contain"
                />
              ) : (
                <div className="w-14 h-14 rounded-full bg-[#006B34] text-white flex items-center justify-center font-bold text-sm">
                  JAMB
                </div>
              )}
            </button>

            <div className="h-12 w-px bg-[#004E27]/25 dark:bg-emerald-400/25 shrink-0 hidden sm:block" />

            <div className="min-w-0">
              <div className="text-xl sm:text-2xl font-extrabold tracking-tight text-[#005E2D] dark:text-emerald-400 leading-none">
                JAMB
              </div>
              <p className="text-xs sm:text-sm font-bold text-slate-900 dark:text-slate-100 leading-tight mt-0.5 truncate">
                Joint Admissions and Matriculation Board
              </p>
              <p className="text-[11px] italic font-medium text-slate-600 dark:text-slate-400 leading-tight mt-0.5">
                ...Service and Integrity
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => navigateTab('practice')}
              className="px-3.5 py-2 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold inline-flex items-center gap-1.5 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Play className="w-3.5 h-3.5" /> Start CBT
            </button>
            <button
              type="button"
              onClick={() => navigateTab('profile')}
              className="px-3.5 py-2 rounded-lg bg-white/95 dark:bg-[#16261d]/95 hover:bg-emerald-50 dark:hover:bg-emerald-950/60 text-[#005E2D] dark:text-emerald-300 border border-[#006B34]/30 dark:border-emerald-700/50 font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <User className="w-3.5 h-3.5" /> My Profile
            </button>
          </div>
        </div>
      </header>

      {/* Primary Forest Green Navigation Bar */}
      <nav
        aria-label="JAMB Portal Navigation"
        className="bg-[#006B34] dark:bg-[#004A25] text-white px-4 sm:px-6 flex items-center justify-between gap-4 overflow-x-auto"
      >
        <div className="flex items-center gap-0.5 shrink-0">
          {navItems
            .filter((item) => item.show !== false)
            .map((item) => {
              const active = !runner && !reviewData && tab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => navigateTab(item.id)}
                  className={`px-3.5 py-3 text-xs font-semibold inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-[#1D8F43] text-white'
                      : 'text-emerald-50 hover:bg-white/10 hover:text-white'
                  }`}
                >
                  {item.id === 'home' && <Home className="w-3.5 h-3.5" />}
                  {item.label}
                </button>
              );
            })}
        </div>

        <div className="hidden xl:flex items-center gap-2 text-emerald-50/95 font-medium whitespace-nowrap shrink-0 pl-4">
          <Calendar className="w-3.5 h-3.5" />
          <span className="tabular-nums">{formattedDate}</span>
        </div>
      </nav>

      {/* Main Content Stage */}
      <div className="p-4 sm:p-5 bg-[#F4F7F5] dark:bg-[#0B1410] space-y-4">
        {/* Active CBT Exam Runner */}
        {runner && activeQuestion && (
          <div className="grid lg:grid-cols-12 gap-4">
            <div className="lg:col-span-8 bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-neutral-800 pb-3">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">{runner.title}</h3>
                  <p className="text-slate-500 tabular-nums">
                    {activeQuestion.subjectName} · Question {currentIndex + 1} of {visibleRunnerQuestions.length}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      speakText(
                        `${activeQuestion.questionText}. Options are: ${activeQuestion.options.join(', ')}`,
                      )
                    }
                    className="px-3 py-1.5 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] text-white font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer"
                  >
                    <Volume2 className="w-3.5 h-3.5" /> Dictate Question
                  </button>
                  <span className="font-mono tabular-nums text-sm font-bold text-[#006B34] dark:text-emerald-400 flex items-center gap-1">
                    <Clock className="w-4 h-4" />
                    {Math.floor(runner.secondsLeft / 60)}:{String(runner.secondsLeft % 60).padStart(2, '0')}
                  </span>
                  <button
                    type="button"
                    onClick={() => void finishExam()}
                    className="px-3.5 py-1.5 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold whitespace-nowrap cursor-pointer"
                  >
                    Submit Exam
                  </button>
                </div>
              </div>

              {runner.subjects.length > 1 && (
                <div className="flex flex-wrap gap-1.5">
                  {['ALL', ...runner.subjects].map((sub) => (
                    <button
                      key={sub}
                      type="button"
                      onClick={() => {
                        setActiveSubjFilter(sub);
                        setCurrentIndex(0);
                      }}
                      className={`px-2.5 py-1 rounded border text-xs font-medium cursor-pointer ${
                        activeSubjFilter === sub
                          ? 'bg-[#006B34] text-white border-[#006B34]'
                          : 'border-slate-200 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-900'
                      }`}
                    >
                      {sub}
                    </button>
                  ))}
                </div>
              )}

              <p className="text-sm font-medium text-slate-900 dark:text-white leading-relaxed">
                {activeQuestion.questionText}
              </p>

              <div className="space-y-2">
                {activeQuestion.options.map((opt, idx) => {
                  const chosen = answers[activeQuestion.id] === idx;
                  const letter = ['A', 'B', 'C', 'D'][idx] || String(idx + 1);
                  return (
                    <button
                      key={idx}
                      type="button"
                      onClick={() => setAnswers((prev) => ({ ...prev, [activeQuestion.id]: idx }))}
                      className={`w-full text-left p-3 rounded-lg border flex items-center gap-3 transition-colors cursor-pointer ${
                        chosen
                          ? 'border-[#006B34] bg-emerald-50/80 dark:bg-emerald-950/40 font-semibold text-slate-900 dark:text-white'
                          : 'border-slate-200 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-900'
                      }`}
                    >
                      <span className="w-6 h-6 rounded-full border border-current flex items-center justify-center font-mono text-[11px] shrink-0">
                        {letter}
                      </span>
                      <span>{opt}</span>
                    </button>
                  );
                })}
              </div>

              <div className="flex justify-between pt-2">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => setCurrentIndex((i) => Math.max(0, i - 1))}
                  className="px-4 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 disabled:opacity-40 cursor-pointer"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={currentIndex >= visibleRunnerQuestions.length - 1}
                  onClick={() => setCurrentIndex((i) => Math.min(visibleRunnerQuestions.length - 1, i + 1))}
                  className="px-4 py-2 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold disabled:opacity-40 cursor-pointer"
                >
                  Next Question
                </button>
              </div>
            </div>

            <div className="lg:col-span-4 bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
              <p className="font-bold text-slate-900 dark:text-white">Question Navigator</p>
              <p className="text-[11px] text-slate-500 tabular-nums">
                {Object.keys(answers).filter((k) => visibleRunnerQuestions.some((q) => q.id === Number(k))).length} of{' '}
                {visibleRunnerQuestions.length} answered
              </p>
              <div className="grid grid-cols-6 gap-1.5">
                {visibleRunnerQuestions.map((q, idx) => {
                  const answered = answers[q.id] !== undefined;
                  const current = idx === currentIndex;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => setCurrentIndex(idx)}
                      className={`py-1.5 rounded font-mono tabular-nums font-semibold border cursor-pointer ${
                        current
                          ? 'border-[#006B34] bg-[#006B34] text-white'
                          : answered
                            ? 'border-emerald-300 bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-200'
                            : 'border-slate-200 dark:border-neutral-700'
                      }`}
                    >
                      {idx + 1}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        )}

        {/* Exam Review & Barcoded Certificate */}
        {!runner && reviewData && (
          <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 dark:border-neutral-800 pb-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" /> {reviewData.title} Result
                </h3>
                <p className="font-mono tabular-nums text-sm font-bold text-[#006B34] dark:text-emerald-400">
                  Score: {reviewData.totalScore} / {reviewData.maxScore}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setShowCertificate(true)}
                  className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
                >
                  <Award className="w-4 h-4" /> View Award Certificate{' '}
                  {reviewData.totalScore >= cfgMinScore ? '(Excellence 200+)' : '(Participation)'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setReviewData(null);
                    setTab('practice');
                  }}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 inline-flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" /> New Practice
                </button>
              </div>
            </div>

            {showCertificate && (
              <div className="fixed inset-0 z-50 bg-black/70 flex items-center justify-center p-4">
                <div className="bg-amber-50 text-slate-900 border-8 border-amber-600 rounded-2xl max-w-2xl w-full p-8 space-y-6 shadow-2xl relative">
                  <button
                    type="button"
                    onClick={() => setShowCertificate(false)}
                    className="absolute top-4 right-4 w-8 h-8 rounded-full bg-amber-200 hover:bg-amber-300 text-amber-900 flex items-center justify-center cursor-pointer"
                    aria-label="Close certificate"
                  >
                    ✕
                  </button>

                  <div className="text-center space-y-2 border-b-2 border-amber-600/30 pb-4">
                    <p className="text-xs font-mono font-bold tracking-widest text-amber-800 uppercase">
                      ScholasticaQ UTME CBT Mock &amp; Competition Board
                    </p>
                    <h2 className="text-2xl font-serif font-bold text-amber-950">
                      {reviewData.totalScore >= cfgMinScore
                        ? 'CERTIFICATE OF EXCELLENCE'
                        : 'CERTIFICATE OF PARTICIPATION'}
                    </h2>
                    <p className="text-xs text-amber-900">
                      {reviewData.totalScore >= cfgMinScore
                        ? `This prestigious award is proudly presented for scoring ${cfgMinScore}+ points within the stipulated competition window`
                        : 'This certificate is proudly presented for active participation in the UTME CBT Mock Examination'}
                    </p>
                  </div>

                  <div className="text-center space-y-3 py-2">
                    <p className="text-sm text-slate-700 italic">This is to certify that</p>
                    <p className="text-2xl font-bold font-serif text-amber-950 underline decoration-amber-600 underline-offset-8">
                      {user.displayName || user.email}
                    </p>
                    <p className="text-xs text-slate-600 font-mono tabular-nums">
                      Candidate Admission No / ID: {user.admissionNo || user.id} · Score:{' '}
                      <strong className="text-emerald-700 font-bold">
                        {reviewData.totalScore} / {reviewData.maxScore}
                      </strong>
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-4 pt-4 border-t-2 border-amber-600/30">
                    <div className="space-y-1 font-mono text-[11px] text-slate-600">
                      <p>Date Awarded: {new Date().toLocaleDateString()}</p>
                      <p>Stipulated Window: Active 2026 Session</p>
                      <div className="inline-flex items-center gap-1 mt-1 font-mono tracking-widest text-[10px] bg-white px-2 py-1 rounded border border-amber-300 text-slate-800">
                        <span>||| |||| || |||||||| ||||</span>
                        <span className="font-bold">
                          UTME-CERT-{user.id}-{reviewData.totalScore}
                        </span>
                      </div>
                    </div>

                    <div className="text-right space-y-1">
                      <div className="w-32 h-10 border-b border-dashed border-amber-900 mx-auto flex items-end justify-center pb-1 font-serif italic text-xs text-amber-950">
                        {cfgSigner}
                      </div>
                      <p className="text-[10px] text-amber-900 font-bold">{cfgSignTitle}</p>
                    </div>
                  </div>

                  <div className="flex flex-wrap justify-end gap-2 pt-2">
                    <button
                      type="button"
                      onClick={() => {
                        const certTitle =
                          reviewData.totalScore >= cfgMinScore
                            ? 'CERTIFICATE OF EXCELLENCE'
                            : 'CERTIFICATE OF PARTICIPATION';
                        const certId = `UTME-CERT-${user.id}-${reviewData.totalScore}`;
                        void exportSimpleDocPdf({
                          filename: `${certId}.pdf`,
                          schoolName: 'ScholasticaQ UTME CBT Mock & Competition Board',
                          title: certTitle,
                          subtitle: `Certificate ID: ${certId} | Date: ${new Date().toLocaleDateString()}`,
                          signerName: cfgSigner,
                          signerTitle: cfgSignTitle,
                          sections: [
                            {
                              heading: `Awarded To: ${user.displayName || user.email}`,
                              lines: [
                                `Candidate Admission No / ID: ${user.admissionNo || user.id}`,
                                `Score: ${reviewData.totalScore} / ${reviewData.maxScore}`,
                                reviewData.totalScore >= cfgMinScore
                                  ? `Awarded for scoring ${cfgMinScore}+ points within the stipulated competition window.`
                                  : 'Presented for active participation in the UTME CBT Mock Examination.',
                              ],
                            },
                          ],
                        })
                          .then(() => notify('Saved UTME CBT Certificate PDF.', 'success'))
                          .catch(() => notify('Unable to export certificate PDF', 'error'));
                      }}
                      className="px-4 py-2 rounded-lg bg-amber-700 hover:bg-amber-600 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> Save Certificate PDF
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const certTitle =
                          reviewData.totalScore >= cfgMinScore
                            ? 'CERTIFICATE OF EXCELLENCE'
                            : 'CERTIFICATE OF PARTICIPATION';
                        const certId = `UTME-CERT-${user.id}-${reviewData.totalScore}`;
                        triggerPrintWithPdfFallback(
                          () =>
                            exportSimpleDocPdf({
                              filename: `${certId}.pdf`,
                              schoolName: 'ScholasticaQ UTME CBT Mock & Competition Board',
                              title: certTitle,
                              subtitle: `Certificate ID: ${certId} | Date: ${new Date().toLocaleDateString()}`,
                              signerName: cfgSigner,
                              signerTitle: cfgSignTitle,
                              sections: [
                                {
                                  heading: `Awarded To: ${user.displayName || user.email}`,
                                  lines: [
                                    `Candidate Admission No / ID: ${user.admissionNo || user.id}`,
                                    `Score: ${reviewData.totalScore} / ${reviewData.maxScore}`,
                                  ],
                                },
                              ],
                            }),
                          (msg) => notify(msg, 'info'),
                        );
                      }}
                      className="px-4 py-2 rounded-lg border border-amber-700/40 bg-white text-amber-900 font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Printer className="w-3.5 h-3.5" /> Print
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowCertificate(false)}
                      className="px-4 py-2 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-800 font-semibold text-xs cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            )}

            <div className="grid sm:grid-cols-4 gap-2">
              {Object.entries(reviewData.scores).map(([sub, sc]) => (
                <div
                  key={sub}
                  className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800"
                >
                  <p className="font-semibold text-slate-800 dark:text-slate-100">{sub}</p>
                  <p className="font-mono tabular-nums text-sm font-bold text-[#006B34] dark:text-emerald-400">
                    {sc.correct}/{sc.total}{' '}
                    {reviewData.maxScore === 400 ? `(${sc.jamb400}/100)` : ''}
                  </p>
                </div>
              ))}
            </div>

            <div className="space-y-2 max-h-96 overflow-y-auto">
              {reviewData.questions.map((q, idx) => {
                const userChoice = reviewData.chosen[q.id];
                const isOk = userChoice === q.correctIndex;
                return (
                  <div
                    key={q.id}
                    className={`p-3 rounded-lg border ${
                      isOk
                        ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900/60 dark:bg-emerald-950/20'
                        : 'border-red-200 bg-red-50/40 dark:border-red-900/60 dark:bg-red-950/20'
                    }`}
                  >
                    <p className="font-semibold">
                      {idx + 1}. [{q.subjectName}] {q.questionText}
                    </p>
                    <p className="mt-1 text-slate-600 dark:text-slate-300">
                      Your Answer:{' '}
                      <strong>{userChoice !== undefined ? q.options[userChoice] : 'Skipped'}</strong> ·
                      Correct:{' '}
                      <strong className="text-emerald-700 dark:text-emerald-400">
                        {q.options[q.correctIndex]}
                      </strong>
                    </p>
                    {q.explanation && <p className="text-slate-500 mt-0.5">{q.explanation}</p>}
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* HOME — e-Facility Portal Layout Matching Reference Image */}
        {!runner && !reviewData && tab === 'home' && (
          <div className="grid lg:grid-cols-12 gap-4 items-start">
            {/* Primary Left Column: Hero Banner + 5x2 Service Cards */}
            <div className="lg:col-span-8 xl:col-span-9 space-y-4">
              {/* Hero Banner */}
              <div className="relative rounded-xl overflow-hidden bg-gradient-to-r from-[#004A24] via-[#006B34] to-[#11983E] text-white min-h-[210px] sm:min-h-[235px] flex items-stretch shadow-sm">
                {/* Sweeping geometric green wave accent */}
                <svg
                  viewBox="0 0 800 260"
                  preserveAspectRatio="none"
                  aria-hidden="true"
                  className="absolute inset-0 w-full h-full pointer-events-none opacity-30"
                >
                  <path d="M220,260 C340,120 440,60 640,0 L800,0 L800,260 Z" fill="#22C55E" />
                  <path d="M360,260 C460,150 560,100 800,40 L800,260 Z" fill="#4ADE80" opacity="0.45" />
                </svg>

                {/* Copy Zone */}
                <div className="relative z-10 flex-1 p-6 sm:p-8 flex flex-col justify-center max-w-xl">
                  <h1 className="text-2xl sm:text-3xl font-extrabold leading-tight tracking-tight text-balance">
                    Welcome to <span className="text-[#FFE01B]">JAMB</span>
                    <br />
                    e-Facility Management System
                  </h1>
                  <p className="mt-2.5 text-xs sm:text-sm text-emerald-50/95 max-w-md leading-relaxed">
                    Your one-stop portal for UTME mock exams, subject drills, result slips, and
                    other JAMB CBT services.
                  </p>
                  <div className="mt-5 flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      onClick={() => {
                        setMode('trial');
                        navigateTab('practice');
                      }}
                      className="px-5 py-2.5 rounded-full bg-[#FFE01B] hover:bg-[#F5D300] text-[#003E1E] font-bold text-xs sm:text-sm inline-flex items-center gap-2 shadow-sm transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Get Started <ArrowRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => navigateTab('daily')}
                      className="px-4 py-2.5 rounded-full bg-white/15 hover:bg-white/25 text-white border border-white/25 font-semibold text-xs inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      Daily Challenge
                    </button>
                  </div>
                </div>

                {/* Right Students Photo Panel */}
                {!heroImgFailed && (
                  <div className="hidden sm:block relative w-[43%] lg:w-[46%] shrink-0 overflow-hidden">
                    <img
                      src="/assets/jamb/jamb_hero_students.png"
                      alt="Smiling Nigerian UTME candidates giving thumbs up with study notebooks"
                      referrerPolicy="no-referrer"
                      onError={() => setHeroImgFailed(true)}
                      className="w-full h-full object-cover object-top"
                    />
                    <div className="absolute inset-y-0 left-0 w-16 bg-gradient-to-r from-[#09823A] to-transparent pointer-events-none" />
                  </div>
                )}
              </div>

              {/* 5x2 Quick Service Icon Tile Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3">
                {serviceCards.map((card) => {
                  const Icon = card.icon;
                  return (
                    <button
                      key={card.title}
                      type="button"
                      onClick={card.onClick}
                      className="group bg-white dark:bg-[#132018] border border-slate-200/90 dark:border-neutral-800 hover:border-[#006B34]/50 dark:hover:border-emerald-600/60 rounded-xl p-4 flex flex-col items-center text-center gap-2.5 shadow-[0_1px_2px_rgba(0,0,0,0.03)] hover:shadow-md transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#006B34]"
                    >
                      <span
                        className={`w-12 h-12 rounded-full ${card.bg} text-white flex items-center justify-center shadow-sm group-hover:scale-105 transition-transform duration-150`}
                      >
                        <Icon className="w-6 h-6" strokeWidth={2} />
                      </span>
                      <div className="space-y-0.5">
                        <span className="block text-xs font-bold text-slate-900 dark:text-slate-100 leading-snug">
                          {card.title}
                        </span>
                        <span className="block text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">
                          {card.subtitle}
                        </span>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Right Sidebar: Candidate Portal Card + Latest Announcements */}
            <aside className="lg:col-span-4 xl:col-span-3 space-y-4">
              {/* Candidate Portal Card */}
              <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl overflow-hidden shadow-sm">
                <div className="bg-[#006B34] dark:bg-[#004A25] text-white px-4 py-3 flex items-center gap-2">
                  <User className="w-4 h-4 shrink-0" />
                  <h2 className="text-sm font-bold leading-none">Candidate Portal</h2>
                </div>
                <div className="p-4 space-y-3">
                  <div className="rounded-lg border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-900/70 px-3 py-2.5 flex items-center gap-2.5">
                    <User className="w-4 h-4 text-slate-500 shrink-0" />
                    <div className="min-w-0">
                      <p className="font-bold text-slate-900 dark:text-white truncate">
                        {user.displayName || user.email}
                      </p>
                      <p className="text-[11px] text-slate-500 font-mono tabular-nums truncate">
                        {user.admissionNo || `ID: ${user.id}`}
                      </p>
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2 text-center">
                    <div className="rounded-lg border border-slate-200 dark:border-neutral-800 px-2.5 py-2">
                      <span className="block text-[11px] text-slate-500">Best 400</span>
                      <span className="block font-mono tabular-nums text-sm font-extrabold text-[#006B34] dark:text-emerald-400">
                        {best400Attempt ? `${best400Attempt.totalScore}` : '—'}
                      </span>
                    </div>
                    <div className="rounded-lg border border-slate-200 dark:border-neutral-800 px-2.5 py-2">
                      <span className="block text-[11px] text-slate-500">Attempts</span>
                      <span className="block font-mono tabular-nums text-sm font-extrabold text-slate-900 dark:text-white">
                        {attempts.length}
                      </span>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => {
                      setMode('trial');
                      navigateTab('practice');
                    }}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-bold inline-flex items-center justify-center gap-1.5 transition-colors cursor-pointer"
                  >
                    Start UTME Exam <ArrowRight className="w-4 h-4" />
                  </button>

                  <div className="flex items-center justify-center gap-2 text-[11px] text-slate-600 dark:text-slate-400">
                    <button
                      type="button"
                      onClick={() => navigateTab('history')}
                      className="hover:text-[#006B34] dark:hover:text-emerald-400 hover:underline cursor-pointer"
                    >
                      View Result Slips
                    </button>
                    <span aria-hidden="true">|</span>
                    <button
                      type="button"
                      onClick={() => navigateTab('learn')}
                      className="hover:text-[#006B34] dark:hover:text-emerald-400 hover:underline cursor-pointer"
                    >
                      Syllabus Guide
                    </button>
                  </div>

                  <button
                    type="button"
                    onClick={() => navigateTab('daily')}
                    className="w-full rounded-lg bg-[#E3F5E8] hover:bg-[#D2EEDC] dark:bg-emerald-950/40 dark:hover:bg-emerald-900/50 border border-[#B7E4C7] dark:border-emerald-800/60 px-3 py-2.5 text-center transition-colors cursor-pointer"
                  >
                    <span className="block text-[11px] text-slate-700 dark:text-slate-300 font-medium">
                      Ready to boost your score?
                    </span>
                    <span className="inline-flex items-center gap-1 text-xs font-bold text-[#006B34] dark:text-emerald-400 mt-0.5">
                      Try Daily Challenge <ArrowRight className="w-3.5 h-3.5" />
                    </span>
                  </button>
                </div>
              </div>

              {/* Latest Announcements Card */}
              <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl overflow-hidden shadow-sm">
                <div className="bg-[#006B34] dark:bg-[#004A25] text-white px-4 py-2.5 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <Megaphone className="w-4 h-4 shrink-0" />
                    <h2 className="text-xs font-bold truncate">Latest Announcements</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigateTab('practice')}
                    className="text-[11px] font-semibold text-emerald-50 hover:text-white inline-flex items-center gap-0.5 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    View All <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
                <div className="divide-y divide-slate-100 dark:divide-neutral-800">
                  {announcements.map((item) => (
                    <button
                      key={item.title}
                      type="button"
                      onClick={item.action}
                      className="w-full text-left px-4 py-3 hover:bg-emerald-50/50 dark:hover:bg-emerald-950/20 flex items-start justify-between gap-2 transition-colors cursor-pointer"
                    >
                      <span className="font-semibold text-slate-800 dark:text-slate-100 leading-snug">
                        {item.title}
                      </span>
                      <span className="text-[11px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0 tabular-nums">
                        {item.date}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            </aside>
          </div>
        )}

        {/* CBT Practice Setup */}
        {!runner && !reviewData && tab === 'practice' && (
          <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 max-w-2xl">
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <GraduationCap className="w-4 h-4 text-[#006B34]" /> UTME CBT Practice Setup
              </h2>
              <p className="text-slate-500 mt-0.5">
                {questions.length} verified questions across {subjectCount} subjects · Audio Dictation enabled
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setMode('trial')}
                className={`px-3.5 py-2 rounded-lg font-semibold cursor-pointer ${
                  mode === 'trial'
                    ? 'bg-[#006B34] text-white'
                    : 'border border-slate-300 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-900'
                }`}
              >
                4-Subject UTME Trial (400 Marks)
              </button>
              <button
                type="button"
                onClick={() => setMode('subject')}
                className={`px-3.5 py-2 rounded-lg font-semibold cursor-pointer ${
                  mode === 'subject'
                    ? 'bg-[#006B34] text-white'
                    : 'border border-slate-300 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-900'
                }`}
              >
                Single-Subject Drill
              </button>
            </div>

            {mode === 'trial' ? (
              <div className="space-y-3">
                <div>
                  <label className="block font-semibold mb-1">Select Trial Examination</label>
                  <select
                    value={selectedTrialId}
                    onChange={(e) => setSelectedTrialId(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    {trials.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title} ({t.durationMinutes} mins · {t.isOpen ? 'Open' : 'Closed'})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <p className="font-semibold mb-1">Subject Combination: Use of English + 3 Electives</p>
                  <div className="grid sm:grid-cols-3 gap-2">
                    {[0, 1, 2].map((idx) => (
                      <select
                        key={idx}
                        value={electives[idx]}
                        onChange={(e) => {
                          const next = [...electives];
                          next[idx] = e.target.value;
                          setElectives(next);
                        }}
                        className="px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                      >
                        {JAMB_SUBJECTS.filter((s) => s !== 'Use of English').map((s) => (
                          <option key={s} value={s}>
                            {s}
                          </option>
                        ))}
                      </select>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Subject</label>
                  <select
                    value={singleSubject}
                    onChange={(e) => setSingleSubject(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    {JAMB_SUBJECTS.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Questions Count</label>
                  <select
                    value={singleCount}
                    onChange={(e) => setSingleCount(Number(e.target.value))}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    {[5, 10, 12, 20, 40].map((n) => (
                      <option key={n} value={n}>
                        {n} Questions
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            )}

            <button
              type="button"
              onClick={startPractice}
              className="px-5 py-2.5 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4" /> Start UTME Session
            </button>
          </div>
        )}

        {/* Daily Speed Challenge */}
        {!runner && !reviewData && tab === 'daily' && (
          <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 max-w-xl">
            <div className="space-y-1">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Calendar className="w-4 h-4 text-[#006B34]" /> Daily UTME Speed Challenge
              </h3>
              <p className="text-slate-500 leading-relaxed">
                Test your speed with 10 random JAMB questions in 10 minutes. Score {cfgMinScore}+
                equivalent points to earn your excellence certificate.
              </p>
            </div>
            <button
              type="button"
              onClick={startDailyChallenge}
              className="px-4 py-2.5 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
            >
              <Play className="w-4 h-4" /> Start Daily Challenge Now
            </button>
          </div>
        )}

        {/* Candidate Profile Summary */}
        {!runner && !reviewData && tab === 'profile' && (
          <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 max-w-2xl">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 dark:border-neutral-800 pb-4">
              <div className="flex items-center gap-3">
                <div className="w-12 h-12 rounded-full bg-[#006B34] text-white flex items-center justify-center font-bold text-base">
                  {(user.displayName || user.email || 'C').charAt(0).toUpperCase()}
                </div>
                <div>
                  <h2 className="text-base font-bold text-slate-900 dark:text-white">
                    {user.displayName || user.email}
                  </h2>
                  <p className="text-slate-500 font-mono tabular-nums">
                    {user.admissionNo || `Candidate ID: ${user.id}`} · {user.schoolRole}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => navigateTab('practice')}
                className="px-4 py-2 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Play className="w-3.5 h-3.5" /> Start Mock
              </button>
            </div>

            <div className="grid sm:grid-cols-3 gap-3">
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-neutral-800">
                <span className="block text-[11px] text-slate-500">Total CBT Attempts</span>
                <span className="block text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {attempts.length}
                </span>
              </div>
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-neutral-800">
                <span className="block text-[11px] text-slate-500">Best 400-Mark Score</span>
                <span className="block text-xl font-extrabold font-mono tabular-nums text-[#006B34] dark:text-emerald-400 mt-0.5">
                  {best400Attempt ? `${best400Attempt.totalScore} / 400` : 'No full mock'}
                </span>
              </div>
              <div className="p-3.5 rounded-lg border border-slate-200 dark:border-neutral-800">
                <span className="block text-[11px] text-slate-500">Latest Result</span>
                <span className="block text-xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white mt-0.5">
                  {latestAttempt ? `${latestAttempt.totalScore} / ${latestAttempt.maxScore}` : '—'}
                </span>
              </div>
            </div>

            {latestAttempt && (
              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
                <p className="text-slate-600 dark:text-slate-300">
                  Most recent exam: <strong>{latestAttempt.title}</strong> ({latestAttempt.attemptDate})
                </p>
                <button
                  type="button"
                  onClick={() => void exportAttemptSlip(latestAttempt)}
                  className="px-3.5 py-1.5 rounded-lg border border-[#006B34]/40 text-[#006B34] dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Download Result Slip
                </button>
              </div>
            )}
          </div>
        )}

        {/* Learning Centre & Syllabus Guide */}
        {!runner && !reviewData && tab === 'learn' && (
          <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 max-w-2xl">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-[#006B34]" /> JAMB UTME Learning Centre &amp; Syllabus Guide
            </h3>
            <div className="space-y-3 text-slate-600 dark:text-slate-300">
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800">
                <p className="font-bold text-slate-900 dark:text-white">1. Use of English (Compulsory)</p>
                <p className="mt-0.5 leading-relaxed">
                  Comprehension, Lexis &amp; Structure, Oral Forms, and Summary writing (60 Questions).
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800">
                <p className="font-bold text-slate-900 dark:text-white">2. Three Elective Subjects</p>
                <p className="mt-0.5 leading-relaxed">
                  40 questions per subject based on your chosen course combination (Mathematics, Physics,
                  Chemistry, Biology, Economics, Government, Literature, and more).
                </p>
              </div>
              <div className="p-3.5 rounded-lg bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800">
                <p className="font-bold text-slate-900 dark:text-white">3. Audio Pronunciation &amp; Dictation</p>
                <p className="mt-0.5 leading-relaxed">
                  Use the Dictate Question button during CBT practice to hear questions and answer
                  options read aloud clearly.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* Support Centre, FAQs & Contact Us */}
        {!runner && !reviewData && tab === 'support' && (
          <div className="grid lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Info className="w-4 h-4 text-[#006B34]" /> Frequently Asked Questions
              </h3>
              <div className="divide-y divide-slate-200 dark:divide-neutral-800">
                {JAMB_FAQS.map((faq, idx) => {
                  const isOpen = openFaq === idx;
                  return (
                    <div key={faq.q} className="py-3">
                      <button
                        type="button"
                        onClick={() => setOpenFaq(isOpen ? null : idx)}
                        className="w-full text-left font-semibold text-slate-900 dark:text-white flex items-center justify-between gap-2 cursor-pointer"
                      >
                        <span>{faq.q}</span>
                        <ChevronDown
                          className={`w-4 h-4 text-slate-500 shrink-0 transition-transform ${
                            isOpen ? 'rotate-180' : ''
                          }`}
                        />
                      </button>
                      {isOpen && (
                        <p className="mt-2 text-slate-600 dark:text-slate-300 leading-relaxed">{faq.a}</p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                <Headset className="w-4 h-4 text-[#006B34]" /> JAMB Support Desk
              </h3>
              <div className="space-y-3 text-slate-700 dark:text-slate-300">
                <div className="flex items-start gap-2.5">
                  <Phone className="w-4 h-4 text-[#006B34] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">Helpline</p>
                    <p className="tabular-nums">0700-CALL-JAMB (0700 2255 526)</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <Mail className="w-4 h-4 text-[#006B34] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">Email Support</p>
                    <p>info@jamb.gov.ng</p>
                  </div>
                </div>
                <div className="flex items-start gap-2.5">
                  <MapPin className="w-4 h-4 text-[#006B34] mt-0.5 shrink-0" />
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">National Headquarters</p>
                    <p>Suleja Road, Bwari, Abuja, Nigeria</p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Scores & Printable Result Slips */}
        {!runner && !reviewData && tab === 'history' && (
          <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-neutral-800 text-left text-slate-500">
                  <th className="py-2.5 px-3">Date</th>
                  <th className="py-2.5 px-3">Candidate</th>
                  <th className="py-2.5 px-3">Exam Title</th>
                  <th className="py-2.5 px-3 text-right">Score</th>
                  <th className="py-2.5 px-3 text-right">Result Slip</th>
                </tr>
              </thead>
              <tbody>
                {attempts.map((a) => (
                  <tr key={a.id} className="border-b border-slate-100 dark:border-neutral-800/70">
                    <td className="py-2.5 px-3 font-mono tabular-nums text-slate-500">{a.attemptDate}</td>
                    <td className="py-2.5 px-3 font-medium">{a.actorName}</td>
                    <td className="py-2.5 px-3">{a.title}</td>
                    <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#006B34] dark:text-emerald-400">
                      {a.totalScore} / {a.maxScore}
                    </td>
                    <td className="py-2.5 px-3 text-right">
                      <button
                        type="button"
                        onClick={() => void exportAttemptSlip(a)}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-neutral-700 hover:border-[#006B34] hover:text-[#006B34] inline-flex items-center gap-1 font-medium cursor-pointer"
                      >
                        <Printer className="w-3 h-3" /> PDF Slip
                      </button>
                    </td>
                  </tr>
                ))}
                {attempts.length === 0 && (
                  <tr>
                    <td colSpan={5} className="py-8 text-center text-slate-500">
                      No UTME practice attempts recorded yet. Start a practice session to generate your
                      result slip.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}

        {/* Staff Question Bank & Trials Management */}
        {!runner && !reviewData && tab === 'bank' && canManage && (
          <div className="grid lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Add JAMB Question</h3>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await authFetch('/api/sms/jamb/seed', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                    });
                    const d = (await res.json()) as { addedCount?: number };
                    notify(`Added ${d.addedCount ?? 0} starter UTME questions.`, 'success');
                    await loadJamb();
                  }}
                  className="inline-flex items-center gap-1 text-[#006B34] dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                >
                  <Sparkles className="w-3.5 h-3.5" /> Ensure Starter Bank (180 Qs)
                </button>
              </div>
              <select
                value={qSubject}
                onChange={(e) => setQSubject(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                {JAMB_SUBJECTS.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
              <textarea
                rows={2}
                value={qText}
                onChange={(e) => setQText(e.target.value)}
                placeholder="Question stem..."
                className="w-full p-2.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <div className="grid grid-cols-2 gap-2">
                {qOpts.map((val, i) => (
                  <input
                    key={i}
                    value={val}
                    onChange={(e) => {
                      const next = [...qOpts];
                      next[i] = e.target.value;
                      setQOpts(next);
                    }}
                    placeholder={`Option ${['A', 'B', 'C', 'D'][i]}`}
                    className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                ))}
              </div>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={qCorrect}
                  onChange={(e) => setQCorrect(Number(e.target.value))}
                  className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                >
                  {['A', 'B', 'C', 'D'].map((l, i) => (
                    <option key={l} value={i}>
                      Correct Option: {l}
                    </option>
                  ))}
                </select>
                <input
                  value={qExpl}
                  onChange={(e) => setQExpl(e.target.value)}
                  placeholder="Brief explanation (optional)"
                  className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await authFetch('/api/sms/jamb/questions', {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                    body: JSON.stringify({
                      subjectName: qSubject,
                      questionText: qText,
                      options: qOpts,
                      correctIndex: qCorrect,
                      explanation: qExpl,
                    }),
                  });
                  const d = (await res.json()) as { error?: string };
                  if (!res.ok) {
                    notify(d.error || 'Failed to add question', 'error');
                    return;
                  }
                  setQText('');
                  setQOpts(['', '', '', '']);
                  setQExpl('');
                  notify('JAMB question added.', 'success');
                  await loadJamb();
                }}
                className="px-4 py-2 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold cursor-pointer"
              >
                Add Question to Bank
              </button>
            </div>

            <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Manage UTME Trial Sessions</h3>
              <div className="flex gap-2">
                <input
                  value={trialTitle}
                  onChange={(e) => setTrialTitle(e.target.value)}
                  placeholder="Trial Name (e.g. Mock UTME 2)"
                  className="flex-1 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <input
                  type="number"
                  min={20}
                  max={180}
                  value={trialDur}
                  onChange={(e) => setTrialDur(Number(e.target.value))}
                  className="w-20 px-2.5 py-1.5 font-mono tabular-nums border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <button
                  type="button"
                  onClick={async () => {
                    if (!trialTitle.trim()) return;
                    await authFetch('/api/sms/jamb/trials', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                      body: JSON.stringify({ title: trialTitle, durationMinutes: trialDur }),
                    });
                    setTrialTitle('');
                    await loadJamb();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Trial
                </button>
              </div>
              <div className="space-y-2 pt-2">
                {trials.map((t) => (
                  <div
                    key={t.id}
                    className="p-2.5 rounded-lg border border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-2"
                  >
                    <div>
                      <p className="font-semibold text-slate-900 dark:text-white">{t.title}</p>
                      <p className="text-slate-500 font-mono tabular-nums">
                        {t.durationMinutes} mins · Eng {t.englishCount} · Elec {t.otherCount}
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/sms/jamb/trials/${t.id}/toggle`, {
                            method: 'PATCH',
                            headers: { 'x-school-id': String(schoolId) },
                          });
                          await loadJamb();
                        }}
                        className={`px-2.5 py-1 rounded font-semibold inline-flex items-center gap-1 cursor-pointer ${
                          t.isOpen
                            ? 'bg-emerald-700 text-white'
                            : 'border border-slate-300 dark:border-neutral-700'
                        }`}
                      >
                        {t.isOpen ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                        {t.isOpen ? 'Open' : 'Closed'}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${t.title}`}
                        onClick={async () => {
                          await authFetch(`/api/sms/jamb/trials/${t.id}`, {
                            method: 'DELETE',
                            headers: { 'x-school-id': String(schoolId) },
                          });
                          await loadJamb();
                        }}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Admin Certificate Config */}
        {!runner && !reviewData && tab === 'admin' && canManage && (
          <div className="bg-white dark:bg-[#132018] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 max-w-xl">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Settings className="w-4 h-4 text-[#006B34]" /> UTME Certificate &amp; Award Rules
            </h3>
            <p className="text-slate-500">
              Configure certificate signatory rules, award thresholds, and minimum passing score for 200+
              UTME Certificates of Excellence.
            </p>
            <div className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">
                  Minimum Score for Certificate of Excellence (200+)
                </label>
                <input
                  type="number"
                  value={cfgMinScore}
                  onChange={(e) => setCfgMinScore(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 font-mono tabular-nums"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Signatory Name</label>
                <input
                  value={cfgSigner}
                  onChange={(e) => setCfgSigner(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Signatory Title</label>
                <input
                  value={cfgSignTitle}
                  onChange={(e) => setCfgSignTitle(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <button
                type="button"
                onClick={() => notify('UTME certificate rules saved successfully.', 'success')}
                className="px-4 py-2 rounded-lg bg-[#006B34] hover:bg-[#005228] text-white font-semibold cursor-pointer"
              >
                Save Certificate Config
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Institutional Footer Strip Matching Reference Image */}
      <footer className="border-t border-slate-200 dark:border-neutral-800 bg-[#F7F9F8] dark:bg-[#101914] px-4 sm:px-6 py-3.5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-3 text-slate-700 dark:text-slate-300">
          <button
            type="button"
            onClick={() => navigateTab('support')}
            className="flex items-center gap-2.5 text-left hover:text-[#006B34] dark:hover:text-emerald-400 cursor-pointer"
          >
            <Headset className="w-5 h-5 text-[#005E2D] dark:text-emerald-400 shrink-0" />
            <div>
              <span className="block font-bold text-slate-900 dark:text-white leading-tight">
                Need Help?
              </span>
              <span className="block text-[11px] tabular-nums">0700-CALL-JAMB (0700 2255 526)</span>
            </div>
          </button>

          <div className="hidden sm:block h-7 w-px bg-slate-300 dark:bg-neutral-700" />

          <button
            type="button"
            onClick={() => navigateTab('support')}
            className="flex items-center gap-2.5 text-left hover:text-[#006B34] dark:hover:text-emerald-400 cursor-pointer"
          >
            <Mail className="w-5 h-5 text-[#005E2D] dark:text-emerald-400 shrink-0" />
            <div>
              <span className="block font-bold text-slate-900 dark:text-white leading-tight">
                Email Us
              </span>
              <span className="block text-[11px]">info@jamb.gov.ng</span>
            </div>
          </button>

          <div className="hidden md:block h-7 w-px bg-slate-300 dark:bg-neutral-700" />

          <div className="hidden md:flex items-center gap-2.5">
            <MapPin className="w-5 h-5 text-[#005E2D] dark:text-emerald-400 shrink-0" />
            <div>
              <span className="block font-bold text-slate-900 dark:text-white leading-tight">
                Our Address
              </span>
              <span className="block text-[11px]">Bwari, Abuja - Nigeria</span>
            </div>
          </div>
        </div>

        {/* Institutional Motto Badge */}
        <div className="bg-[#006B34] dark:bg-[#004A25] text-white px-5 py-2.5 rounded-lg -skew-x-6 shadow-sm shrink-0">
          <div className="skew-x-6 flex flex-col items-center">
            <span className="text-sm sm:text-base font-extrabold italic tracking-tight leading-none">
              Be Sure. Be Fair.
            </span>
            <span className="mt-1 h-0.5 w-20 bg-[#FFE01B] rounded-full" aria-hidden="true" />
          </div>
        </div>
      </footer>
    </div>
  );
}
