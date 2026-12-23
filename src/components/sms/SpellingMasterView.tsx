import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Award,
  BookOpen,
  Calendar,
  CheckCircle2,
  Download,
  Loader2,
  Mic,
  MicOff,
  Play,
  Plus,
  Printer,
  RefreshCw,
  Settings,
  ShieldCheck,
  Sparkles,
  Trash2,
  Trophy,
  Users,
  Volume2,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { exportSimpleDocPdf, triggerPrintWithPdfFallback } from '../../lib/pdfExporter';
import { QrCodeSvg, exportAoAToXlsx, requestMicrophonePermission } from '../../lib/smsHelpers';
import {
  DEFAULT_SPELLING_CONFIG,
  SPELLING_LEVELS,
  SPELLING_RULES,
  SPELLING_TIME_LIMITS,
  SPELLING_WORD_BANK,
  bestSpokenLetterMatch,
  parseSpokenLetters,
  type SpellingLevel,
} from '../../data/spellingBank';
import type {
  AuthUserProfile,
  SmsBootstrapPayload,
  SpellingAttemptRecord,
  SpellingCertificateRecord,
  SpellingClassroomRecord,
  SpellingCompetitionRecord,
  SpellingCustomWordRecord,
  StaffMemberRecord,
} from '../../types';

interface SpellingProps {
  schoolId: number;
  boot: SmsBootstrapPayload;
  user: AuthUserProfile;
  onRefreshBoot: () => Promise<void>;
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
}

interface SpeechRecInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
}

function getSpeechRec(): (new () => SpeechRecInstance) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w['SpeechRecognition'] || w['webkitSpeechRecognition'] || null) as (new () => SpeechRecInstance) | null;
}

function makeGapWord(word: string): string {
  return word
    .split('')
    .map((ch, idx) => (idx === 0 || idx === word.length - 1 || idx % 2 === 0 ? ch : '_'))
    .join(' ');
}

function seededShuffle(items: string[], seedStr: string): string[] {
  let seed = 0;
  for (let i = 0; i < seedStr.length; i++) {
    seed = (seed * 31 + seedStr.charCodeAt(i)) >>> 0;
  }
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    const j = seed % (i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function SpellingMasterView({ schoolId, boot, user, onRefreshBoot, notify }: SpellingProps) {
  const isAdmin = user.schoolRole === 'SUPER_ADMIN' || user.schoolRole === 'SCHOOL_ADMIN' || user.smsRole === 'Administrator';
  const canTeach = isAdmin || user.schoolRole === 'TEACHER';

  const [tab, setTab] = useState<'play' | 'daily' | 'learn' | 'classrooms' | 'certs' | 'admin'>('play');
  const [loading, setLoading] = useState(true);

  const [customWords, setCustomWords] = useState<SpellingCustomWordRecord[]>([]);
  const [classrooms, setClassrooms] = useState<SpellingClassroomRecord[]>([]);
  const [competitions, setCompetitions] = useState<SpellingCompetitionRecord[]>([]);
  const [attempts, setAttempts] = useState<SpellingAttemptRecord[]>([]);
  const [certificates, setCertificates] = useState<SpellingCertificateRecord[]>([]);
  const [staff, setStaff] = useState<Array<{ membershipId: number; userId: number; name: string | null; smsRole: string; spApproval: string }>>([]);

  // Game setup & runner state
  const [playMode, setPlayMode] = useState<'game' | 'voice' | 'gap'>('game');
  const [level, setLevel] = useState<string>('Beginner');
  const [wordCount, setWordCount] = useState(10);
  const [sessionWords, setSessionWords] = useState<string[]>([]);
  const [sessionHints, setSessionHints] = useState<Record<string, string>>({});
  const [activeCompId, setActiveCompId] = useState<number | null>(null);
  const [activeModeRun, setActiveModeRun] = useState<string>('game');
  const [wordIdx, setWordIdx] = useState(0);
  const [typedAnswer, setTypedAnswer] = useState('');
  const [roundResults, setRoundResults] = useState<Array<{ word: string; given: string; ok: boolean; pts: number }>>([]);
  const [feedbackMsg, setFeedbackMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [finishedSummary, setFinishedSummary] = useState<{
    score: number;
    ok: number;
    total: number;
    pct: number;
    earnedCerts: SpellingCertificateRecord[];
  } | null>(null);

  // Voice challenge recognition
  const [listening, setListening] = useState(false);
  const [spokenRaw, setSpokenRaw] = useState('');
  const recRef = useRef<SpeechRecInstance | null>(null);

  // Classroom & Competition forms
  const [joinCode, setJoinCode] = useState('');
  const [roomName, setRoomName] = useState('');
  const [roomLevel, setRoomLevel] = useState('Beginner');
  const [roomClass, setRoomClass] = useState('');
  const [newWord, setNewWord] = useState('');
  const [newWordLevel, setNewWordLevel] = useState('Beginner');
  const [newWordHint, setNewWordHint] = useState('');

  const [compRoomId, setCompRoomId] = useState<number>(0);
  const [compTitle, setCompTitle] = useState('');
  const [compLevel, setCompLevel] = useState('Intermediate');
  const [compCount, setCompCount] = useState(15);
  const [compMins, setCompMins] = useState(15);
  const [compCustomWords, setCompCustomWords] = useState('');

  // Certificate modal
  const [previewCert, setPreviewCert] = useState<SpellingCertificateRecord | null>(null);

  // Admin config state
  const spCfg = useMemo(
    () => ({
      ...DEFAULT_SPELLING_CONFIG,
      ...(boot.school.smsProfile?.spCfg || {}),
      thr: { ...DEFAULT_SPELLING_CONFIG.thr, ...(boot.school.smsProfile?.spCfg?.thr || {}) },
      title: { ...DEFAULT_SPELLING_CONFIG.title, ...(boot.school.smsProfile?.spCfg?.title || {}) },
    }),
    [boot.school.smsProfile?.spCfg],
  );
  const [cfgTpl, setCfgTpl] = useState<'classic' | 'modern' | 'royal'>(spCfg.tpl);
  const [cfgMinQ, setCfgMinQ] = useState(spCfg.minQ);
  const [cfgSigner, setCfgSigner] = useState(spCfg.signer);
  const [cfgSignTitle, setCfgSignTitle] = useState(spCfg.signTitle);
  const [cfgThr, setCfgThr] = useState<Record<string, number>>(spCfg.thr);

  const loadSpelling = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/sms/spelling', { headers: { 'x-school-id': String(schoolId) } });
      if (!res.ok) throw new Error('Failed to load Spelling Master');
      const d = (await res.json()) as {
        words?: SpellingCustomWordRecord[];
        classrooms?: SpellingClassroomRecord[];
        competitions?: SpellingCompetitionRecord[];
        attempts?: SpellingAttemptRecord[];
        certificates?: SpellingCertificateRecord[];
        staff?: Array<{ membershipId: number; userId: number; name: string | null; smsRole: string; spApproval: string }>;
      };
      setCustomWords(d.words ?? []);
      const rms = d.classrooms ?? [];
      setClassrooms(rms);
      if (rms.length > 0 && !compRoomId) setCompRoomId(rms[0].id);
      setCompetitions(d.competitions ?? []);
      setAttempts(d.attempts ?? []);
      setCertificates(d.certificates ?? []);
      setStaff(d.staff ?? []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load Spelling Master', 'error');
    } finally {
      setLoading(false);
    }
  }, [schoolId, compRoomId, notify]);

  useEffect(() => {
    void loadSpelling();
  }, [loadSpelling]);

  const speakWord = (word: string, rate = 0.88) => {
    if (!('speechSynthesis' in window)) {
      notify('Speech synthesis is unavailable in this browser.', 'error');
      return;
    }
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(word);
    u.lang = 'en-GB';
    u.rate = rate;
    window.speechSynthesis.speak(u);
  };

  const buildPoolForLevel = (lvl: string): string[] => {
    const base = Object.values(SPELLING_WORD_BANK[lvl as keyof typeof SPELLING_WORD_BANK] || {}).flat();
    const extras = customWords.filter((w) => w.level === lvl).map((w) => w.word);
    return Array.from(new Set([...base, ...extras]));
  };

  const startSession = (
    words: string[],
    runMode: string,
    lvl: string,
    compId: number | null = null,
    hints: Record<string, string> = {},
  ) => {
    if (words.length === 0) {
      notify('No words available for this selection.', 'error');
      return;
    }
    setFinishedSummary(null);
    setRoundResults([]);
    setWordIdx(0);
    setTypedAnswer('');
    setFeedbackMsg(null);
    setSessionWords(words);
    setSessionHints(hints);
    setActiveModeRun(runMode);
    setActiveCompId(compId);
    setLevel(lvl);
    if (runMode !== 'gap') {
      setTimeout(() => speakWord(words[0]), 200);
    }
  };

  const startStandardGame = () => {
    const pool = buildPoolForLevel(level).sort(() => Math.random() - 0.5);
    const chosen = pool.slice(0, Math.min(wordCount, pool.length));
    const hints: Record<string, string> = {};
    customWords.forEach((w) => {
      if (w.hint) hints[w.word] = w.hint;
    });
    startSession(chosen, playMode, level, null, hints);
  };

  const startDailyChallenge = () => {
    const today = new Date().toISOString().slice(0, 10);
    const pool = [...buildPoolForLevel('Intermediate'), ...buildPoolForLevel('Advanced')];
    const picked = seededShuffle(pool, today).slice(0, 10);
    startSession(picked, 'daily', 'Intermediate');
    setTab('play');
  };

  const submitCurrentWord = async (overrideAnswer?: string) => {
    const target = sessionWords[wordIdx];
    if (!target) return;
    const rawGiven = (overrideAnswer ?? typedAnswer).trim().toLowerCase();
    const ok =
      activeModeRun === 'voice'
        ? bestSpokenLetterMatch([rawGiven], target) === target
        : rawGiven === target.toLowerCase();
    const modeBucket = activeModeRun === 'voice' ? 'voice' : 'typed';
    const timeLimit = SPELLING_TIME_LIMITS[modeBucket][(level as SpellingLevel) || 'Beginner'] ?? 25;
    const pts = ok ? (timeLimit <= 20 ? 15 : 10) : 0;
    const nextResults = [...roundResults, { word: target, given: rawGiven || '(blank)', ok, pts }];
    setRoundResults(nextResults);
    setFeedbackMsg({
      ok,
      text: ok ? `Correct! "${target}"` : `Correct spelling is "${target}"`,
    });

    if (wordIdx + 1 >= sessionWords.length) {
      const okCount = nextResults.filter((r) => r.ok).length;
      const total = nextResults.length;
      const score = nextResults.reduce((s, r) => s + r.pts, 0);
      const pct = Math.round((okCount * 100) / Math.max(1, total));
      let earnedCerts: SpellingCertificateRecord[] = [];
      try {
        const res = await authFetch('/api/sms/spelling/attempts', {
          method: 'POST',
          headers: { 'x-school-id': String(schoolId) },
          body: JSON.stringify({
            mode: activeModeRun,
            level,
            competitionId: activeCompId,
            score,
            correctCount: okCount,
            totalWords: total,
            answers: nextResults,
          }),
        });
        const d = (await res.json()) as { earnedCertificates?: SpellingCertificateRecord[] };
        earnedCerts = d.earnedCertificates ?? [];
        await loadSpelling();
      } catch {
        // continue to summary
      }
      setSessionWords([]);
      setFinishedSummary({ score, ok: okCount, total, pct, earnedCerts });
    } else {
      setTimeout(() => {
        const nextIdx = wordIdx + 1;
        setWordIdx(nextIdx);
        setTypedAnswer('');
        setSpokenRaw('');
        setFeedbackMsg(null);
        if (activeModeRun !== 'gap') speakWord(sessionWords[nextIdx]);
      }, 950);
    }
  };

  const toggleVoiceListen = async () => {
    const Rec = getSpeechRec();
    if (!Rec) {
      notify('Browser Voice Recognition unavailable. Type the letters below instead.', 'error');
      return;
    }
    if (listening && recRef.current) {
      recRef.current.stop();
      setListening(false);
      return;
    }
    const perm = await requestMicrophonePermission();
    if (!perm.granted) {
      notify(perm.error || 'Microphone permission is required for voice spelling.', 'error');
      return;
    }
    const rec = new Rec();
    rec.continuous = false;
    rec.interimResults = true;
    rec.lang = 'en-GB';
    rec.onresult = (ev) => {
      const last = ev.results[ev.results.length - 1];
      const text = last?.[0]?.transcript || '';
      setSpokenRaw(text);
      const parsed = parseSpokenLetters(text);
      if (parsed) setTypedAnswer(parsed);
    };
    rec.onerror = () => setListening(false);
    rec.onend = () => setListening(false);
    recRef.current = rec;
    setListening(true);
    rec.start();
  };

  const myAttempts = useMemo(
    () => attempts.filter((a) => a.actorKey === user.actorKey),
    [attempts, user.actorKey],
  );
  const myStreakDays = useMemo(() => {
    const dates = new Set(myAttempts.filter((a) => a.mode === 'daily').map((a) => a.attemptDate));
    let streak = 0;
    const d = new Date();
    while (dates.has(d.toISOString().slice(0, 10))) {
      streak++;
      d.setDate(d.getDate() - 1);
    }
    return streak;
  }, [myAttempts]);

  const missedWords = useMemo(() => {
    const set = new Set<string>();
    myAttempts.forEach((a) => {
      (a.answers || []).forEach((ans) => {
        if (!ans.ok && ans.word) set.add(ans.word);
      });
    });
    return Array.from(set);
  }, [myAttempts]);

  const leaderboard = useMemo(() => {
    const map = new Map<string, { name: string; role: string; pts: number; attempts: number }>();
    attempts.forEach((a) => {
      const prev = map.get(a.actorKey) || { name: a.actorName, role: a.actorRole, pts: 0, attempts: 0 };
      prev.pts += a.score;
      prev.attempts += 1;
      map.set(a.actorKey, prev);
    });
    return Array.from(map.values()).sort((a, b) => b.pts - a.pts).slice(0, 12);
  }, [attempts]);

  const myCertificates = useMemo(
    () => (isAdmin ? certificates : certificates.filter((c) => c.actorKey === user.actorKey)),
    [certificates, isAdmin, user.actorKey],
  );

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#1b6b44]" />
      </div>
    );
  }

  return (
    <div className="space-y-4 text-xs">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Award className="w-4 h-4 text-[#1b6b44]" /> Spelling Master & Phonics Studio
          </h2>
          <p className="text-slate-500">
            Audio Dictation · Voice Letter Recognition · Daily Streak: <strong className="font-mono">{myStreakDays}d</strong> · Certificates:{' '}
            <strong className="font-mono">{myCertificates.filter((c) => c.status === 'valid').length}</strong>
          </p>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {[
            { id: 'play', label: 'Practice & Voice' },
            { id: 'daily', label: 'Daily Challenge' },
            { id: 'learn', label: 'Learning Centre' },
            { id: 'classrooms', label: 'Classrooms' },
            { id: 'certs', label: `Certificates (${myCertificates.length})` },
            ...(isAdmin ? [{ id: 'admin', label: 'Admin Config' }] : []),
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setTab(t.id as typeof tab)}
              className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                tab === t.id
                  ? 'bg-[#1b6b44] text-white'
                  : 'border border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {tab === 'play' && (
        <>
          {sessionWords.length > 0 ? (
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-6 max-w-xl mx-auto space-y-5">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-3">
                <span className="font-bold text-slate-900 dark:text-white">
                  {level} · Word {wordIdx + 1} of {sessionWords.length}
                </span>
                <button
                  type="button"
                  onClick={() => setSessionWords([])}
                  className="text-slate-500 hover:text-red-600 cursor-pointer"
                >
                  End Session
                </button>
              </div>

              {activeModeRun === 'gap' ? (
                <div className="text-center py-4 space-y-2">
                  <p className="text-slate-500 uppercase tracking-wider font-semibold">Complete the Missing Letters</p>
                  <p className="text-2xl font-mono font-bold tracking-[0.25em] text-[#123d28] dark:text-emerald-300">
                    {makeGapWord(sessionWords[wordIdx])}
                  </p>
                </div>
              ) : (
                <div className="text-center space-y-3 py-2">
                  <div className="flex items-center justify-center gap-3">
                    <button
                      type="button"
                      onClick={() => speakWord(sessionWords[wordIdx], 0.88)}
                      className="px-5 py-2.5 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
                    >
                      <Volume2 className="w-4 h-4" /> Pronounce Word
                    </button>
                    <button
                      type="button"
                      onClick={() => speakWord(sessionWords[wordIdx], 0.55)}
                      className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-medium cursor-pointer"
                    >
                      Slow (0.55x)
                    </button>
                  </div>
                  {sessionHints[sessionWords[wordIdx]] && (
                    <p className="text-slate-500">Hint: {sessionHints[sessionWords[wordIdx]]}</p>
                  )}
                </div>
              )}

              {activeModeRun === 'voice' && (
                <div className="p-3 rounded-lg bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 space-y-2 text-center">
                  <button
                    type="button"
                    onClick={toggleVoiceListen}
                    className={`px-4 py-2 rounded-lg font-semibold inline-flex items-center gap-2 cursor-pointer ${
                      listening ? 'bg-red-700 text-white' : 'bg-[#123d28] text-white'
                    }`}
                  >
                    {listening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
                    {listening ? 'Stop Listening' : 'Speak Letters (e.g. A-P-P-L-E or "double P")'}
                  </button>
                  {spokenRaw && <p className="text-slate-500 font-mono">Heard: &ldquo;{spokenRaw}&rdquo;</p>}
                </div>
              )}

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submitCurrentWord();
                }}
                className="flex gap-2"
              >
                <input
                  autoFocus
                  value={typedAnswer}
                  onChange={(e) => setTypedAnswer(e.target.value)}
                  placeholder="Type your spelling..."
                  className="flex-1 px-3.5 py-2.5 text-sm font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
                >
                  Check
                </button>
              </form>

              {feedbackMsg && (
                <div
                  className={`p-3 rounded-lg border font-semibold text-center ${
                    feedbackMsg.ok
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                      : 'bg-red-50 border-red-200 text-red-800'
                  }`}
                >
                  {feedbackMsg.text}
                </div>
              )}
            </div>
          ) : finishedSummary ? (
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-6 max-w-xl mx-auto space-y-4 text-center">
              <Trophy className="w-10 h-10 text-amber-500 mx-auto" />
              <h3 className="text-lg font-bold text-slate-900 dark:text-white">Session Complete</h3>
              <p className="font-mono text-base font-bold text-[#1b6b44]">
                {finishedSummary.ok}/{finishedSummary.total} Correct ({finishedSummary.pct}%) · {finishedSummary.score} pts
              </p>
              {finishedSummary.earnedCerts.length > 0 && (
                <div className="p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
                  <p className="font-bold">New Certificate Awarded!</p>
                  {finishedSummary.earnedCerts.map((c) => (
                    <button
                      key={c.certNo}
                      type="button"
                      onClick={() => setPreviewCert(c)}
                      className="underline font-semibold block mx-auto cursor-pointer"
                    >
                      View {c.title} ({c.certNo})
                    </button>
                  ))}
                </div>
              )}
              <button
                type="button"
                onClick={() => setFinishedSummary(null)}
                className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
              >
                Play Another Round
              </button>
            </div>
          ) : (
            <div className="grid lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Configure Practice Mode</h3>
                <div className="grid sm:grid-cols-3 gap-2">
                  {[
                    { id: 'game', label: 'Listen & Spell', desc: 'Audio dictation' },
                    { id: 'voice', label: 'Voice Challenge', desc: 'Speak each letter' },
                    { id: 'gap', label: 'Fill in the Gap', desc: 'Missing letter puzzle' },
                  ].map((m) => (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setPlayMode(m.id as typeof playMode)}
                      className={`p-3 rounded-lg border text-left cursor-pointer ${
                        playMode === m.id
                          ? 'border-[#1b6b44] bg-emerald-50/60 dark:bg-emerald-950/30'
                          : 'border-slate-200 dark:border-neutral-700'
                      }`}
                    >
                      <p className="font-bold text-slate-900 dark:text-white">{m.label}</p>
                      <p className="text-slate-500">{m.desc}</p>
                    </button>
                  ))}
                </div>

                <div className="grid sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold mb-1">Difficulty Tier</label>
                    <select
                      value={level}
                      onChange={(e) => setLevel(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                    >
                      {SPELLING_LEVELS.map((lvl) => (
                        <option key={lvl} value={lvl}>
                          {lvl}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block font-semibold mb-1">Word Count</label>
                    <select
                      value={wordCount}
                      onChange={(e) => setWordCount(Number(e.target.value))}
                      className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                    >
                      {[10, 15, 20, 30].map((n) => (
                        <option key={n} value={n}>
                          {n} Words
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={startStandardGame}
                    className="px-5 py-2.5 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
                  >
                    <Play className="w-4 h-4" /> Start Spelling Session
                  </button>
                  {missedWords.length > 0 && (
                    <button
                      type="button"
                      onClick={() => startSession(missedWords.slice(0, 15), 'game', level)}
                      className="px-4 py-2.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold cursor-pointer"
                    >
                      Drill Missed Words ({missedWords.length})
                    </button>
                  )}
                </div>
              </div>

              <div className="lg:col-span-5 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Trophy className="w-4 h-4 text-amber-500" /> School Leaderboard
                </h3>
                <div className="space-y-1.5 max-h-64 overflow-y-auto">
                  {leaderboard.map((row, idx) => (
                    <div
                      key={idx}
                      className="flex items-center justify-between px-3 py-1.5 rounded bg-slate-50 dark:bg-neutral-900 border border-slate-200/70 dark:border-neutral-800"
                    >
                      <span>
                        <strong className="font-mono mr-2">#{idx + 1}</strong>
                        {row.name}
                      </span>
                      <span className="font-mono font-bold text-[#1b6b44]">{row.pts} pts</span>
                    </div>
                  ))}
                  {leaderboard.length === 0 && <p className="text-slate-500">Complete a session to appear on the leaderboard.</p>}
                </div>
              </div>
            </div>
          )}
        </>
      )}

      {tab === 'daily' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-6 max-w-lg space-y-4">
          <div className="flex items-center gap-2.5">
            <Calendar className="w-5 h-5 text-[#1b6b44]" />
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Daily 10-Word Challenge</h3>
              <p className="text-slate-500">Current Streak: {myStreakDays} consecutive day(s)</p>
            </div>
          </div>
          <p className="text-slate-600 dark:text-slate-300">
            Everyone in the school receives the exact same 10-word challenge each day. Complete today&apos;s set to build your streak.
          </p>
          <button
            type="button"
            onClick={startDailyChallenge}
            className="px-5 py-2.5 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
          >
            <Sparkles className="w-4 h-4" /> Play Today&apos;s Challenge
          </button>
        </div>
      )}

      {tab === 'learn' && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <BookOpen className="w-4 h-4 text-[#1b6b44]" /> English Spelling Rules & Examples
            </h3>
            <div className="space-y-3">
              {SPELLING_RULES.map((r) => (
                <div key={r.title} className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 space-y-1.5">
                  <p className="font-bold text-slate-900 dark:text-white">{r.title}</p>
                  <p className="text-slate-600 dark:text-slate-300">{r.detail}</p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {r.examples.map((ex) => (
                      <button
                        key={ex}
                        type="button"
                        onClick={() => speakWord(ex)}
                        className="px-2.5 py-1 rounded border border-slate-200 dark:border-neutral-700 font-mono hover:bg-slate-50 cursor-pointer"
                      >
                        <Volume2 className="w-3 h-3 inline mr-1 text-[#1b6b44]" />
                        {ex}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Custom Vocabulary Bank ({customWords.length})</h3>
            {canTeach && (
              <div className="grid sm:grid-cols-4 gap-2">
                <input
                  value={newWord}
                  onChange={(e) => setNewWord(e.target.value)}
                  placeholder="Word"
                  className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <select
                  value={newWordLevel}
                  onChange={(e) => setNewWordLevel(e.target.value)}
                  className="px-2 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                >
                  {SPELLING_LEVELS.map((l) => (
                    <option key={l} value={l}>
                      {l}
                    </option>
                  ))}
                </select>
                <input
                  value={newWordHint}
                  onChange={(e) => setNewWordHint(e.target.value)}
                  placeholder="Hint / Definition"
                  className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await authFetch('/api/sms/spelling/words', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                      body: JSON.stringify({ word: newWord, level: newWordLevel, hint: newWordHint }),
                    });
                    const d = (await res.json()) as { error?: string };
                    if (!res.ok) {
                      notify(d.error || 'Unable to add word', 'error');
                      return;
                    }
                    setNewWord('');
                    setNewWordHint('');
                    await loadSpelling();
                  }}
                  className="px-3 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
                >
                  Add Word
                </button>
              </div>
            )}
            <div className="space-y-1.5 max-h-80 overflow-y-auto">
              {customWords.map((w) => (
                <div key={w.id} className="p-2 rounded border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
                  <div>
                    <button type="button" onClick={() => speakWord(w.word)} className="font-mono font-bold hover:underline cursor-pointer">
                      {w.word}
                    </button>
                    <span className="ml-2 text-slate-500">
                      {w.level} {w.hint ? `· ${w.hint}` : ''}
                    </span>
                  </div>
                  {canTeach && (
                    <button
                      type="button"
                      onClick={async () => {
                        await authFetch(`/api/sms/spelling/words/${w.id}`, {
                          method: 'DELETE',
                          headers: { 'x-school-id': String(schoolId) },
                        });
                        await loadSpelling();
                      }}
                      className="text-slate-400 hover:text-red-600 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              ))}
              {customWords.length === 0 && <p className="text-slate-500">No custom words added yet.</p>}
            </div>
          </div>
        </div>
      )}

      {tab === 'classrooms' && (
        <div className="space-y-4">
          {user.studentId && (
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center gap-2">
              <span className="font-bold">Join Teacher Classroom:</span>
              <input
                value={joinCode}
                onChange={(e) => setJoinCode(e.target.value.toUpperCase())}
                placeholder="6-Char Code (e.g. AB12CD)"
                className="px-3 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await authFetch('/api/sms/spelling/join', {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                    body: JSON.stringify({ joinCode }),
                  });
                  const d = (await res.json()) as { error?: string };
                  if (!res.ok) {
                    notify(d.error || 'Join failed', 'error');
                    return;
                  }
                  setJoinCode('');
                  notify('Joined spelling classroom.', 'success');
                  await loadSpelling();
                }}
                className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
              >
                Join Room
              </button>
            </div>
          )}

          {canTeach && (
            <div className="grid lg:grid-cols-2 gap-4">
              <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Users className="w-4 h-4 text-[#1b6b44]" /> Create Spelling Classroom
                </h3>
                <div className="grid sm:grid-cols-3 gap-2">
                  <input
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="Classroom Name"
                    className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                  <select
                    value={roomLevel}
                    onChange={(e) => setRoomLevel(e.target.value)}
                    className="px-2 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    {SPELLING_LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <select
                    value={roomClass}
                    onChange={(e) => setRoomClass(e.target.value)}
                    className="px-2 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value="">Open / Join Code</option>
                    {boot.classArms.map((c) => (
                      <option key={c.name} value={c.name}>
                        Enroll {c.name}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    if (!roomName.trim()) return;
                    await authFetch('/api/sms/spelling/classrooms', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                      body: JSON.stringify({ name: roomName, level: roomLevel, schoolClassName: roomClass }),
                    });
                    setRoomName('');
                    await loadSpelling();
                  }}
                  className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Create Room
                </button>
              </div>

              <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">Create Competition</h3>
                <div className="grid sm:grid-cols-2 gap-2">
                  <select
                    value={compRoomId}
                    onChange={(e) => setCompRoomId(Number(e.target.value))}
                    className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    {classrooms.map((rm) => (
                      <option key={rm.id} value={rm.id}>
                        {rm.name} ({rm.joinCode})
                      </option>
                    ))}
                  </select>
                  <input
                    value={compTitle}
                    onChange={(e) => setCompTitle(e.target.value)}
                    placeholder="Competition Title"
                    className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                  <select
                    value={compLevel}
                    onChange={(e) => setCompLevel(e.target.value)}
                    className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    {SPELLING_LEVELS.map((l) => (
                      <option key={l} value={l}>
                        {l}
                      </option>
                    ))}
                  </select>
                  <div className="flex gap-2">
                    <input
                      type="number"
                      min={5}
                      max={50}
                      value={compCount}
                      onChange={(e) => setCompCount(Number(e.target.value))}
                      className="w-1/2 px-2 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                      title="Word count"
                    />
                    <input
                      type="number"
                      min={5}
                      max={60}
                      value={compMins}
                      onChange={(e) => setCompMins(Number(e.target.value))}
                      className="w-1/2 px-2 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                      title="Duration minutes"
                    />
                  </div>
                </div>
                <textarea
                  rows={2}
                  value={compCustomWords}
                  onChange={(e) => setCompCustomWords(e.target.value)}
                  placeholder="Optional custom words (one per line: word|hint)"
                  className="w-full p-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <button
                  type="button"
                  onClick={async () => {
                    const res = await authFetch('/api/sms/spelling/competitions', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                      body: JSON.stringify({
                        roomId: compRoomId,
                        title: compTitle,
                        level: compLevel,
                        wordCount: compCount,
                        durationMinutes: compMins,
                        customWords: compCustomWords,
                      }),
                    });
                    const d = (await res.json()) as { error?: string };
                    if (!res.ok) {
                      notify(d.error || 'Failed to launch competition', 'error');
                      return;
                    }
                    setCompTitle('');
                    setCompCustomWords('');
                    notify('Competition published.', 'success');
                    await loadSpelling();
                  }}
                  className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
                >
                  Publish Competition
                </button>
              </div>
            </div>
          )}

          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Active Classrooms</h3>
              {classrooms.map((rm) => (
                <div key={rm.id} className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
                  <div>
                    <p className="font-bold text-slate-900 dark:text-white">{rm.name}</p>
                    <p className="text-slate-500">
                      {rm.level} · {rm.members?.length || 0} student(s) · Code:{' '}
                      <strong className="font-mono text-[#1b6b44]">{rm.joinCode}</strong>
                    </p>
                  </div>
                  {canTeach && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/sms/spelling/classrooms/${rm.id}`, {
                            method: 'PATCH',
                            headers: { 'x-school-id': String(schoolId) },
                            body: JSON.stringify({ regenerateCode: true }),
                          });
                          await loadSpelling();
                        }}
                        className="text-slate-500 hover:text-[#1b6b44] cursor-pointer"
                        title="Rotate join code"
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/sms/spelling/classrooms/${rm.id}`, {
                            method: 'DELETE',
                            headers: { 'x-school-id': String(schoolId) },
                          });
                          await loadSpelling();
                        }}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}
                </div>
              ))}
              {classrooms.length === 0 && <p className="text-slate-500">No spelling classrooms yet.</p>}
            </div>

            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Timed Competitions</h3>
              {competitions.map((cp) => {
                const cpAttempts = attempts.filter((a) => a.competitionId === cp.id);
                return (
                  <div key={cp.id} className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <div>
                        <p className="font-bold text-slate-900 dark:text-white">{cp.title}</p>
                        <p className="text-slate-500">
                          {cp.level} · {cp.wordCount} words · {cp.durationMinutes} mins · {cpAttempts.length} entries
                        </p>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            startSession(
                              (cp.wordPool || []).slice(0, cp.wordCount),
                              'competition',
                              cp.level,
                              cp.id,
                              cp.hints || {},
                            );
                            setTab('play');
                          }}
                          className="px-3 py-1 rounded bg-[#1b6b44] text-white font-semibold cursor-pointer"
                        >
                          Enter
                        </button>
                        {cpAttempts.length > 0 && (
                          <button
                            type="button"
                            onClick={() =>
                              exportAoAToXlsx(`${cp.title}_Results.xlsx`, 'Results', [
                                ['Participant', 'Role', 'Score', 'Correct', 'Total', 'Percent', 'Date'],
                                ...cpAttempts.map((a) => [
                                  a.actorName,
                                  a.actorRole,
                                  a.score,
                                  a.correctCount,
                                  a.totalWords,
                                  `${a.pct}%`,
                                  a.attemptDate,
                                ]),
                              ])
                            }
                            className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                            title="Export Excel"
                          >
                            <Download className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
              {competitions.length === 0 && <p className="text-slate-500">No competitions created yet.</p>}
            </div>
          </div>
        </div>
      )}

      {tab === 'certs' && (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {myCertificates.map((c) => (
            <div
              key={c.id}
              className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2"
            >
              <div className="flex items-start justify-between">
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">{c.title}</p>
                  <p className="text-slate-500 font-mono">{c.certNo}</p>
                </div>
                <span className={`font-semibold ${c.status === 'revoked' ? 'text-red-600' : 'text-emerald-700'}`}>
                  {c.status.toUpperCase()}
                </span>
              </div>
              <p>
                <strong>Recipient:</strong> {c.recipientName}
              </p>
              <p className="font-mono text-slate-500">
                {c.level} · {c.pct}% · {c.issuedDate}
              </p>
              <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={() => setPreviewCert(c)}
                  className="text-[#1b6b44] font-semibold hover:underline cursor-pointer"
                >
                  Open Printable Certificate
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    onClick={async () => {
                      await authFetch(`/api/sms/spelling/certificates/${encodeURIComponent(c.certNo)}/status`, {
                        method: 'PATCH',
                        headers: { 'x-school-id': String(schoolId) },
                        body: JSON.stringify({ status: c.status === 'revoked' ? 'valid' : 'revoked' }),
                      });
                      await loadSpelling();
                    }}
                    className="text-red-600 hover:underline cursor-pointer"
                  >
                    {c.status === 'revoked' ? 'Reinstate' : 'Revoke'}
                  </button>
                )}
              </div>
            </div>
          ))}
          {myCertificates.length === 0 && (
            <div className="sm:col-span-3 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-8 text-center text-slate-500">
              Score at least {spCfg.thr.Beginner ?? 70}% across {spCfg.minQ}+ words in Practice Mode to earn your first verified certificate!
            </div>
          )}
        </div>
      )}

      {tab === 'admin' && isAdmin && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <Settings className="w-4 h-4 text-[#1b6b44]" /> Certificate Template & Award Rules
            </h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Frame Template</label>
                <select
                  value={cfgTpl}
                  onChange={(e) => setCfgTpl(e.target.value as typeof cfgTpl)}
                  className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                >
                  <option value="classic">Classic Forest</option>
                  <option value="modern">Modern Minimal</option>
                  <option value="royal">Royal Navy & Gold</option>
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1">Minimum Words Required</label>
                <input
                  type="number"
                  min={5}
                  max={50}
                  value={cfgMinQ}
                  onChange={(e) => setCfgMinQ(Number(e.target.value))}
                  className="w-full px-3 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Signatory Name</label>
                <input
                  value={cfgSigner}
                  onChange={(e) => setCfgSigner(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Signatory Title</label>
                <input
                  value={cfgSignTitle}
                  onChange={(e) => setCfgSignTitle(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
            </div>
            <div className="grid grid-cols-3 gap-2">
              {Object.entries(cfgThr).map(([k, val]) => (
                <label key={k} className="block">
                  <span className="text-slate-500">{k} %</span>
                  <input
                    type="number"
                    min={50}
                    max={100}
                    value={val}
                    onChange={(e) => setCfgThr((prev) => ({ ...prev, [k]: Number(e.target.value) }))}
                    className="w-full px-2 py-1 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                  />
                </label>
              ))}
            </div>
            <button
              type="button"
              onClick={async () => {
                await authFetch('/api/sms/profile', {
                  method: 'PATCH',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({
                    smsProfile: {
                      spCfg: { ...spCfg, tpl: cfgTpl, minQ: cfgMinQ, signer: cfgSigner, signTitle: cfgSignTitle, thr: cfgThr },
                    },
                  }),
                });
                notify('Spelling Master certificate settings saved.', 'success');
                await onRefreshBoot();
              }}
              className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
            >
              Save Certificate Config
            </button>
          </div>

          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <ShieldCheck className="w-4 h-4 text-[#1b6b44]" /> Teacher Spelling Authorizations
            </h3>
            <div className="space-y-2 max-h-72 overflow-y-auto">
              {staff.map((st) => (
                <div key={st.membershipId} className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{st.name || 'Staff'}</p>
                    <p className="text-slate-500">
                      {st.smsRole} · Status: {st.spApproval}
                    </p>
                  </div>
                  <div className="flex gap-1.5">
                    {st.spApproval !== 'approved' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/sms/staff/${st.membershipId}`, {
                            method: 'PATCH',
                            headers: { 'x-school-id': String(schoolId) },
                            body: JSON.stringify({ spApproval: 'approved' }),
                          });
                          await loadSpelling();
                        }}
                        className="px-2.5 py-1 rounded bg-emerald-700 text-white font-semibold cursor-pointer"
                      >
                        Approve
                      </button>
                    )}
                    {st.spApproval === 'approved' && (
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/sms/staff/${st.membershipId}`, {
                            method: 'PATCH',
                            headers: { 'x-school-id': String(schoolId) },
                            body: JSON.stringify({ spApproval: 'pending' }),
                          });
                          await loadSpelling();
                        }}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                      >
                        Revoke
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {previewCert && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white text-slate-900 rounded-xl max-w-2xl w-full p-6 space-y-4 my-8">
            <div className="no-print flex justify-between items-center">
              <span className="font-mono text-xs text-slate-500">{previewCert.certNo}</span>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => {
                    const verifyUrl = `${window.location.origin}${window.location.pathname}?verify=${encodeURIComponent(previewCert.certNo)}`;
                    void exportSimpleDocPdf({
                      filename: `Spelling_Certificate_${previewCert.certNo}.pdf`,
                      schoolName: previewCert.schoolName,
                      title: previewCert.title,
                      subtitle: `Certificate No: ${previewCert.certNo} | Issued: ${previewCert.issuedDate}`,
                      logoUrl: boot.school.logoUrl,
                      signDataUrl: boot.school.smsProfile?.signDataUrl,
                      stampDataUrl: boot.school.smsProfile?.stampDataUrl,
                      qrValue: verifyUrl,
                      signerName: spCfg.signer,
                      signerTitle: spCfg.signTitle,
                      sections: [
                        {
                          heading: `Awarded To: ${previewCert.recipientName}`,
                          lines: [
                            `This certifies that ${previewCert.recipientName} has demonstrated outstanding proficiency in the ${previewCert.level} Spelling Master Assessment with an accuracy of ${previewCert.pct}%.`,
                          ],
                        },
                      ],
                    })
                      .then(() => notify('Saved Spelling Master Certificate PDF.', 'success'))
                      .catch(() => notify('Unable to export certificate PDF', 'error'));
                  }}
                  className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Save PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerPrintWithPdfFallback(
                      () =>
                        exportSimpleDocPdf({
                          filename: `Spelling_Certificate_${previewCert.certNo}.pdf`,
                          schoolName: previewCert.schoolName,
                          title: previewCert.title,
                          subtitle: `Certificate No: ${previewCert.certNo} | Issued: ${previewCert.issuedDate}`,
                          logoUrl: boot.school.logoUrl,
                          signDataUrl: boot.school.smsProfile?.signDataUrl,
                          stampDataUrl: boot.school.smsProfile?.stampDataUrl,
                          qrValue: `${window.location.origin}${window.location.pathname}?verify=${encodeURIComponent(previewCert.certNo)}`,
                          signerName: spCfg.signer,
                          signerTitle: spCfg.signTitle,
                          sections: [
                            {
                              heading: `Awarded To: ${previewCert.recipientName}`,
                              lines: [
                                `This certifies that ${previewCert.recipientName} has demonstrated outstanding proficiency in the ${previewCert.level} Spelling Master Assessment with an accuracy of ${previewCert.pct}%.`,
                              ],
                            },
                          ],
                        }),
                      (msg) => notify(msg, 'info'),
                    )
                  }
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Print
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewCert(null)}
                  className="px-3.5 py-1.5 rounded-lg border border-slate-300 text-xs cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>

            <div className={`cert-frame cert-tpl-${spCfg.tpl}`}>
              <div className="flex items-start justify-between">
                {boot.school.logoUrl && <img src={boot.school.logoUrl} alt={boot.school.name} className="w-14 h-14 object-contain" />}
                <div className="text-center flex-1">
                  <p className="text-xs uppercase tracking-widest text-slate-500">{previewCert.schoolName}</p>
                  <h2 className="text-2xl font-bold text-[#123d28] mt-1 font-display">{previewCert.title}</h2>
                </div>
                <QrCodeSvg
                  value={`${window.location.origin}${window.location.pathname}?verify=${encodeURIComponent(previewCert.certNo)}`}
                  size={74}
                />
              </div>

              <div className="text-center py-6 space-y-2">
                <p className="text-xs uppercase tracking-wider text-slate-500">This certifies that</p>
                <p className="text-2xl font-bold text-slate-900 underline decoration-emerald-700/40">{previewCert.recipientName}</p>
                <p className="text-xs text-slate-600 max-w-md mx-auto">
                  has demonstrated outstanding proficiency in the <strong>{previewCert.level}</strong> Spelling Master Assessment with an accuracy of{' '}
                  <strong className="font-mono">{previewCert.pct}%</strong>.
                </p>
              </div>

              <div className="flex items-end justify-between pt-4 border-t border-slate-200 text-xs">
                <div>
                  <p className="font-mono font-bold">{previewCert.issuedDate}</p>
                  <p className="text-slate-500">Date Issued · {previewCert.certNo}</p>
                </div>
                <div className="text-right">
                  {boot.school.smsProfile?.signDataUrl && (
                    <img src={boot.school.smsProfile.signDataUrl} alt="Signature" className="h-9 ml-auto object-contain mb-1" />
                  )}
                  <p className="font-bold">{spCfg.signer}</p>
                  <p className="text-slate-500">{spCfg.signTitle}</p>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
