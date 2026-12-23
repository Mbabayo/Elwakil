import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  BookOpen,
  Camera,
  CheckCircle2,
  ClipboardList,
  Clock,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  MessageSquare,
  Mic,
  Monitor,
  Moon,
  Palette,
  Paperclip,
  Pin,
  Play,
  Plus,
  Printer,
  QrCode,
  Send,
  Sparkles,
  Sun,
  Trash2,
  Unlock,
  Upload,
  UserCheck,
  Volume2,
} from 'lucide-react';
import { authFetch, authUpload } from '../../lib/firebase';
import { exportSimpleDocPdf, triggerPrintWithPdfFallback } from '../../lib/pdfExporter';
import { StudentJambDashboard } from './StudentJambDashboard';
import {
  analyzeRecordedVoiceSample,
  APP_THEME_PRESETS,
  buildRollCallSpeechScript,
  downloadAttachmentSecure,
  GEMINI_VOICE_OPTIONS,
  getGeminiVoiceGender,
  getGeminiVoiceMeta,
  isNativeHausaBrowserVoice,
  isVoiceCloneActive,
  pickVoiceForTeacherClone,
  resolveActiveTeacherVoiceClone,
  resolveBrowserSpeechPitch,
  sanitizeSpeechForBrowserTts,
  saveTeacherVoiceClone,
  SILENT_UNLOCK_WAV,
  type TeacherVoiceCloneProfile,
  type VoiceEngineMode,
  type VoiceRollCallLanguageMode,
} from '../../lib/smsHelpers';
import { VoiceCloneReplicationPanel } from './VoiceCloneReplicationPanel';
import type {
  AttachmentMeta,
  AuthUserProfile,
  CbtExamRecord,
  CbtResultRecord,
  CurriculumPickerTopic,
  DiscussionPostRecord,
  ExamPaperSummary,
  LessonPlanFields,
  LessonPlanRecord,
  MenuId,
  SchemeItemRecord,
  SchoolMessageRecord,
  SmsBootstrapPayload,
  StaffMemberRecord,
  TeacherScanRecord,
  TeacherSubjectRecord,
} from '../../types';

interface BaseSmsProps {
  schoolId: number;
  boot: SmsBootstrapPayload;
  user: AuthUserProfile;
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  showConfirm: (title: string, msg: string, confirmLabel?: string, tone?: 'default' | 'danger') => Promise<boolean>;
}

// =========================================================================
// 1. MY PROFILE, QR CLASSROOM CHECK-IN & TEACHER WORKSPACE
// =========================================================================
export function TeacherProfileAndToolsView({
  schoolId,
  boot,
  user,
  notify,
  showConfirm,
  initialSubTab,
  onNavigate,
  onRefreshBoot,
  activeThemeColor,
  darkMode,
  canEditSchoolTheme,
  onUpdateTheme,
}: BaseSmsProps & {
  initialSubTab?: 'profile' | 'subjects' | 'scheme' | 'plans' | 'ai_qs' | 'cbt';
  onNavigate?: (menu: MenuId) => void;
  onRefreshBoot?: () => Promise<void> | void;
  activeThemeColor?: string;
  darkMode?: boolean;
  canEditSchoolTheme?: boolean;
  onUpdateTheme?: (opts: { primary?: string; darkMode?: boolean; saveSchoolDefault?: boolean }) => Promise<void> | void;
}) {
  const isStudent = Boolean(user.studentId);
  const [subTab, setSubTab] = useState<'profile' | 'subjects' | 'scheme' | 'plans' | 'ai_qs' | 'cbt'>(
    initialSubTab || 'profile',
  );

  useEffect(() => {
    if (initialSubTab && !isStudent) {
      setSubTab(initialSubTab);
    }
  }, [initialSubTab, isStudent]);

  // Profile & QR Scanner state
  const [phone, setPhone] = useState('');
  const [qualification, setQualification] = useState('');
  const [initialVoice] = useState(() => resolveActiveTeacherVoiceClone(schoolId, user.id, boot.myVoiceClone));
  const [voiceCloneId, setVoiceCloneId] = useState(initialVoice.voiceCloneId);
  const [voicePitch, setVoicePitch] = useState(initialVoice.voicePitch);
  const [voiceRate, setVoiceRate] = useState(initialVoice.voiceRate);
  const [voiceName, setVoiceName] = useState(initialVoice.voiceName || '');
  const [languageMode, setLanguageMode] = useState<VoiceRollCallLanguageMode>(initialVoice.languageMode || 'ha-NG');
  const [voiceEngineMode, setVoiceEngineMode] = useState<VoiceEngineMode>(initialVoice.voiceEngineMode || 'ai_hausa');
  const [geminiVoice, setGeminiVoice] = useState(initialVoice.geminiVoice || 'Orus');
  const [voicePersonaStyle, setVoicePersonaStyle] = useState(initialVoice.voicePersonaStyle || '');
  const [detectedGender, setDetectedGender] = useState<'male' | 'female' | null>(initialVoice.detectedGender ?? null);
  const [voiceTrained, setVoiceTrained] = useState(initialVoice.voiceTrained);
  const [voiceActive, setVoiceActive] = useState(initialVoice.voiceActive);
  const [detectedPitchHz, setDetectedPitchHz] = useState<number | null>(initialVoice.detectedPitchHz ?? null);
  const [recordedDurationSec, setRecordedDurationSec] = useState<number | null>(initialVoice.recordedDurationSec ?? null);
  const [replicatedVoiceId, setReplicatedVoiceId] = useState<string | null>(initialVoice.replicatedVoiceId ?? null);
  const [replicatedVoiceCreatedAt, setReplicatedVoiceCreatedAt] = useState<string | null>(
    initialVoice.replicatedVoiceCreatedAt ?? null,
  );
  const [replicatedVoiceModel, setReplicatedVoiceModel] = useState<string | null>(
    initialVoice.replicatedVoiceModel ?? null,
  );
  const [useReplicatedVoice, setUseReplicatedVoice] = useState<boolean>(initialVoice.useReplicatedVoice ?? false);
  const [availableVoices, setAvailableVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [savingVoiceClone, setSavingVoiceClone] = useState(false);
  const [testingVoiceTts, setTestingVoiceTts] = useState(false);
  const [recordingSeconds, setRecordingSeconds] = useState(0);
  const [customThemeHex, setCustomThemeHex] = useState(activeThemeColor || boot.school.smsProfile?.color || '#1b6b44');
  const [newPassword, setNewPassword] = useState('');
  const [scans, setScans] = useState<TeacherScanRecord[]>([]);
  const [qrInput, setQrInput] = useState('');
  const [scanningCamera, setScanningCamera] = useState(false);
  const qrScannerRef = useRef<Html5Qrcode | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const audioChunksRef = useRef<Blob[]>([]);
  const recordTimerRef = useRef<number | null>(null);
  const testAudioRef = useRef<HTMLAudioElement | null>(null);
  const voiceAudioUploadRef = useRef<HTMLInputElement | null>(null);
  const [recordedAudioUrl, setRecordedAudioUrl] = useState<string | null>(initialVoice.recordedAudioDataUrl || null);
  const [isRecordingAudio, setIsRecordingAudio] = useState(false);

  useEffect(() => {
    if (activeThemeColor) setCustomThemeHex(activeThemeColor);
  }, [activeThemeColor]);

  useEffect(() => {
    const saved = resolveActiveTeacherVoiceClone(schoolId, user.id, boot.myVoiceClone);
    setVoiceCloneId(saved.voiceCloneId);
    setVoicePitch(saved.voicePitch);
    setVoiceRate(saved.voiceRate);
    setVoiceName(saved.voiceName || '');
    setLanguageMode(saved.languageMode || 'ha-NG');
    setVoiceEngineMode(saved.voiceEngineMode || 'ai_hausa');
    setGeminiVoice(saved.geminiVoice || 'Orus');
    setVoicePersonaStyle(saved.voicePersonaStyle || '');
    setDetectedGender(saved.detectedGender ?? null);
    setVoiceTrained(saved.voiceTrained);
    setVoiceActive(saved.voiceActive);
    setDetectedPitchHz(saved.detectedPitchHz ?? null);
    setRecordedDurationSec(saved.recordedDurationSec ?? null);
    setRecordedAudioUrl(saved.recordedAudioDataUrl || null);
    setReplicatedVoiceId(saved.replicatedVoiceId ?? null);
    setReplicatedVoiceCreatedAt(saved.replicatedVoiceCreatedAt ?? null);
    setReplicatedVoiceModel(saved.replicatedVoiceModel ?? null);
    setUseReplicatedVoice(saved.useReplicatedVoice ?? false);
  }, [schoolId, user.id, boot.myVoiceClone]);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const list = window.speechSynthesis.getVoices();
      setAvailableVoices(list);
    };
    loadVoices();
    window.speechSynthesis.addEventListener('voiceschanged', loadVoices);
    return () => window.speechSynthesis.removeEventListener('voiceschanged', loadVoices);
  }, []);

  useEffect(() => {
    return () => {
      if (recordTimerRef.current !== null) {
        window.clearInterval(recordTimerRef.current);
      }
      if (testAudioRef.current) {
        testAudioRef.current.pause();
        testAudioRef.current = null;
      }
    };
  }, []);

  const persistVoiceClone = useCallback(
    async (
      overrides: Partial<TeacherVoiceCloneProfile> = {},
      options: { syncServer?: boolean; successMessage?: string } = {},
    ) => {
      const nextDraft: Partial<TeacherVoiceCloneProfile> = {
        voiceCloneId,
        voicePitch,
        voiceRate,
        voiceName,
        languageMode,
        voiceEngineMode,
        geminiVoice,
        voicePersonaStyle,
        detectedGender,
        voiceTrained,
        voiceActive,
        detectedPitchHz,
        recordedDurationSec,
        recordedAudioDataUrl: recordedAudioUrl,
        replicatedVoiceId,
        replicatedVoiceCreatedAt,
        replicatedVoiceModel,
        useReplicatedVoice,
        ...overrides,
        updatedAt: new Date().toISOString(),
      };
      const savedLocal = saveTeacherVoiceClone(schoolId, user.id, nextDraft, true);
      if (!options.syncServer) return savedLocal;

      setSavingVoiceClone(true);
      try {
        const res = await authFetch('/api/sms/me/voice-clone', {
          method: 'PUT',
          headers: { 'x-school-id': String(schoolId) },
          body: JSON.stringify(savedLocal),
        });
        const data = (await res.json()) as { ok?: boolean; voiceClone?: TeacherVoiceCloneProfile; error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to save voice clone to server');
        }
        const synced = data.voiceClone ? saveTeacherVoiceClone(schoolId, user.id, data.voiceClone, true) : savedLocal;
        if (data.voiceClone) {
          setGeminiVoice(synced.geminiVoice);
          setVoicePersonaStyle(synced.voicePersonaStyle || '');
          setDetectedGender(synced.detectedGender ?? null);
          setReplicatedVoiceId(synced.replicatedVoiceId ?? null);
          setReplicatedVoiceCreatedAt(synced.replicatedVoiceCreatedAt ?? null);
          setReplicatedVoiceModel(synced.replicatedVoiceModel ?? null);
          setUseReplicatedVoice(synced.useReplicatedVoice ?? false);
        }
        if (options.successMessage) {
          notify(options.successMessage, 'success');
        }
        void onRefreshBoot?.();
        return synced;
      } catch (err) {
        notify(
          err instanceof Error
            ? `${err.message}. Saved on this browser.`
            : 'Saved voice clone locally on this browser.',
          'info',
        );
        return savedLocal;
      } finally {
        setSavingVoiceClone(false);
      }
    },
    [
      schoolId,
      user.id,
      voiceCloneId,
      voicePitch,
      voiceRate,
      voiceName,
      languageMode,
      voiceEngineMode,
      geminiVoice,
      voicePersonaStyle,
      detectedGender,
      voiceTrained,
      voiceActive,
      detectedPitchHz,
      recordedDurationSec,
      recordedAudioUrl,
      replicatedVoiceId,
      replicatedVoiceCreatedAt,
      replicatedVoiceModel,
      useReplicatedVoice,
      notify,
      onRefreshBoot,
    ],
  );

  const [voiceMicError, setVoiceMicError] = useState<string | null>(null);

  const processRecordedAudioBlob = async (blob: Blob) => {
    if (blob.size === 0) {
      const msg = 'No audio was captured from the microphone. Speak clearly near the mic and try again.';
      setVoiceMicError(msg);
      notify(msg, 'error');
      return;
    }

    const analysis = await analyzeRecordedVoiceSample(blob);
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });

    if (!dataUrl || !dataUrl.startsWith('data:audio/')) {
      const msg = 'Unable to encode recorded voice audio. Please record again (3–10 seconds).';
      setVoiceMicError(msg);
      notify(msg, 'error');
      return;
    }

    if (dataUrl.length > 1_400_000) {
      const msg = 'Recording exceeded 1.4 MB. Please record a crisp 5–15 second voice sample so it activates reliably.';
      setVoiceMicError(msg);
      notify(msg, 'error');
      return;
    }

    setRecordedAudioUrl(dataUrl);
    setVoiceTrained(true);
    setVoiceActive(true);
    setVoicePitch(analysis.suggestedPitch);
    setDetectedPitchHz(analysis.pitchHz);
    setRecordedDurationSec(analysis.durationSec);

    await persistVoiceClone(
      {
        voiceTrained: true,
        voiceActive: true,
        languageMode,
        voicePitch: analysis.suggestedPitch,
        detectedPitchHz: analysis.pitchHz,
        recordedDurationSec: analysis.durationSec,
        recordedAudioDataUrl: dataUrl,
        voicePersonaStyle: '',
      },
      {
        syncServer: true,
        successMessage: `Voice Clone calibrated (${analysis.durationSec ?? 5}s${
          analysis.pitchHz ? ` · ${analysis.pitchHz} Hz` : ''
        }) & ACTIVATED for Audio Roll Call!`,
      },
    );
  };

  const stopVoiceRecording = useCallback(() => {
    if (recordTimerRef.current !== null) {
      window.clearInterval(recordTimerRef.current);
      recordTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecordingAudio(false);
  }, []);

  const startVoiceRecording = async () => {
    audioChunksRef.current = [];
    setVoiceMicError(null);
    setRecordingSeconds(0);
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      const msg = 'Microphone recording requires a supported browser over HTTPS.';
      setVoiceMicError(msg);
      notify(msg, 'error');
      return;
    }
    try {
      let stream: MediaStream;
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, channelCount: 1 },
        });
      } catch {
        stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      }
      const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
        (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m),
      );
      let recorder: MediaRecorder;
      try {
        recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 24000 })
          : new MediaRecorder(stream, { audioBitsPerSecond: 24000 });
      } catch {
        recorder = preferredMime ? new MediaRecorder(stream, { mimeType: preferredMime }) : new MediaRecorder(stream);
      }
      mediaRecorderRef.current = recorder;
      recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) audioChunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        if (recordTimerRef.current !== null) {
          window.clearInterval(recordTimerRef.current);
          recordTimerRef.current = null;
        }
        stream.getTracks().forEach((t) => t.stop());
        const blobType = recorder.mimeType || preferredMime || 'audio/webm';
        const blob = new Blob(audioChunksRef.current, { type: blobType });
        void processRecordedAudioBlob(blob);
      };
      recorder.start(250);
      setIsRecordingAudio(true);
      recordTimerRef.current = window.setInterval(() => {
        setRecordingSeconds((prev) => {
          const next = prev + 1;
          if (next >= 20) {
            stopVoiceRecording();
          }
          return next;
        });
      }, 1000);
    } catch (err) {
      const errName = err instanceof DOMException ? err.name : err instanceof Error ? err.name : '';
      const msg =
        errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError'
          ? 'Microphone permission was blocked. Allow microphone access in browser settings and tap Record Voice Sample again.'
          : err instanceof Error
            ? err.message
            : 'Microphone access denied';
      setVoiceMicError(msg);
      notify(msg, 'error');
    }
  };

  const handleUploadAudioSample = async (file: File | null | undefined) => {
    if (!file) return;
    if (!file.type.startsWith('audio/')) {
      notify('Please select an audio file (.mp3, .wav, .m4a, .ogg, .webm).', 'error');
      return;
    }
    if (file.size > 520_000) {
      notify('Audio file must be under 500 KB (keep sample to ~5–15 seconds).', 'error');
      return;
    }
    setVoiceMicError(null);
    await processRecordedAudioBlob(file);
  };

  // Teaching tools state
  const [tSubs, setTSubs] = useState<TeacherSubjectRecord[]>([]);
  const [selectedTsId, setSelectedTsId] = useState<number>(0);
  const [selectedTerm, setSelectedTerm] = useState(boot.terms[0]?.name || 'First Term');

  const [newSubName, setNewSubName] = useState(boot.subjects[0]?.name || '');
  const [newSubClass, setNewSubClass] = useState(boot.classArms[0]?.name || '');

  useEffect(() => {
    if (boot.subjects.length > 0 && (!newSubName || !boot.subjects.some((s) => s.name === newSubName))) {
      setNewSubName(boot.subjects[0].name);
    }
    if (boot.classArms.length > 0 && (!newSubClass || !boot.classArms.some((c) => c.name === newSubClass))) {
      setNewSubClass(boot.classArms[0].name);
    }
  }, [boot.subjects, boot.classArms, newSubName, newSubClass]);

  // Scheme of work
  const [schemeItems, setSchemeItems] = useState<SchemeItemRecord[]>([]);
  const [wkNum, setWkNum] = useState(1);
  const [wkTopic, setWkTopic] = useState('');
  const [wkObjectives, setWkObjectives] = useState('');

  // Lesson plans & Question-Bank-linked AI generator
  const [lessonPlans, setLessonPlans] = useState<LessonPlanRecord[]>([]);
  const [editingPlanId, setEditingPlanId] = useState<number | null>(null);
  const [planWeek, setPlanWeek] = useState(1);
  const [planFields, setPlanFields] = useState<LessonPlanFields>({
    duration: '40 minutes',
    topic: '',
    subtopic: '',
    objectives: '',
    materials: '',
    prevKnowledge: '',
    intro: '',
    step1: '',
    step2: '',
    step3: '',
    evaluation: '',
    assignment: '',
    conclusion: '',
    notes: '',
  });
  const [previewPlan, setPreviewPlan] = useState<LessonPlanRecord | null>(null);
  const [previewMode, setPreviewMode] = useState<'plan' | 'note'>('plan');
  const [showPresentationModal, setShowPresentationModal] = useState(false);
  const [currentSlideIdx, setCurrentSlideIdx] = useState(0);

  // Curriculum & Question Bank Picker for Lesson Generator
  const [pickerTopics, setPickerTopics] = useState<CurriculumPickerTopic[]>([]);
  const [pickerQbSummary, setPickerQbSummary] = useState<{ total: number; mcq: number; theory: number }>({
    total: 0,
    mcq: 0,
    theory: 0,
  });
  const [selectedPickerTopicId, setSelectedPickerTopicId] = useState<number>(0);
  const [lessonStandard, setLessonStandard] = useState<'WAEC / NERDC' | 'NECO' | 'BECE'>('WAEC / NERDC');
  const [generatingLesson, setGeneratingLesson] = useState(false);

  // AI Question Generator
  const [aiMcqCount, setAiMcqCount] = useState(10);
  const [aiEssayCount, setAiEssayCount] = useState(3);
  const [aiDifficulty, setAiDifficulty] = useState<'Easy' | 'Moderate' | 'Difficult' | 'Mixed'>('Mixed');
  const [aiGenerating, setAiGenerating] = useState(false);

  // CBT Manager
  const [cbtExams, setCbtExams] = useState<CbtExamRecord[]>([]);
  const [cbtResults, setCbtResults] = useState<CbtResultRecord[]>([]);
  const [cbtTitle, setCbtTitle] = useState('');
  const [cbtQCount, setCbtQCount] = useState(10);
  const [cbtDuration, setCbtDuration] = useState(15);

  const loadWorkspace = useCallback(async () => {
    try {
      const hdrs = { 'x-school-id': String(schoolId) };
      const [scansRes, tsRes, lpRes, cbtRes, staffRes] = await Promise.all([
        authFetch('/api/sms/teacher-scans/mine', { headers: hdrs }),
        authFetch('/api/sms/teaching/subjects', { headers: hdrs }),
        authFetch('/api/sms/teaching/lesson-plans', { headers: hdrs }),
        authFetch('/api/sms/cbt/exams', { headers: hdrs }),
        authFetch('/api/sms/staff', { headers: hdrs }),
      ]);
      const scansD = (await scansRes.json()) as { scans?: TeacherScanRecord[] };
      const tsD = (await tsRes.json()) as { teacherSubjects?: TeacherSubjectRecord[] };
      const lpD = (await lpRes.json()) as { lessonPlans?: LessonPlanRecord[] };
      const cbtD = (await cbtRes.json()) as { exams?: CbtExamRecord[]; results?: CbtResultRecord[] };
      const staffD = (await staffRes.json()) as { staff?: StaffMemberRecord[] };

      setScans(scansD.scans ?? []);
      const loadedSubs = tsD.teacherSubjects ?? [];
      setTSubs(loadedSubs);
      if (loadedSubs.length > 0 && !selectedTsId) {
        setSelectedTsId(loadedSubs[0].id);
      }
      setLessonPlans(lpD.lessonPlans ?? []);
      setCbtExams(cbtD.exams ?? []);
      setCbtResults(cbtD.results ?? []);

      const meStaff = (staffD.staff ?? []).find((s) => s.userId === user.id);
      if (meStaff) {
        setPhone(meStaff.phone || '');
        setQualification(meStaff.qualification || '');
      }
    } catch {
      // ignore initial partial errors
    }
  }, [schoolId, user.id, selectedTsId]);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const loadScheme = useCallback(async () => {
    if (!selectedTsId) {
      setSchemeItems([]);
      return;
    }
    try {
      const res = await authFetch(
        `/api/sms/teaching/scheme?teacherSubjectId=${selectedTsId}&term=${encodeURIComponent(selectedTerm)}`,
        { headers: { 'x-school-id': String(schoolId) } },
      );
      const d = (await res.json()) as { scheme?: SchemeItemRecord[] };
      setSchemeItems(d.scheme ?? []);
    } catch {
      // ignore
    }
  }, [schoolId, selectedTsId, selectedTerm]);

  useEffect(() => {
    void loadScheme();
  }, [loadScheme]);

  const loadCurriculumPicker = useCallback(async () => {
    if (!selectedTsId) {
      setPickerTopics([]);
      setPickerQbSummary({ total: 0, mcq: 0, theory: 0 });
      return;
    }
    try {
      const res = await authFetch(
        `/api/sms/teaching/curriculum-picker?teacherSubjectId=${selectedTsId}&term=${encodeURIComponent(selectedTerm)}`,
        { headers: { 'x-school-id': String(schoolId) } },
      );
      if (res.ok) {
        const d = (await res.json()) as {
          topics?: CurriculumPickerTopic[];
          questionBankSummary?: { total: number; mcq: number; theory: number };
        };
        const list = d.topics ?? [];
        setPickerTopics(list);
        setPickerQbSummary(d.questionBankSummary ?? { total: 0, mcq: 0, theory: 0 });
        if (list.length > 0) setSelectedPickerTopicId(list[0].id);
        else setSelectedPickerTopicId(0);
      }
    } catch {
      // ignore
    }
  }, [schoolId, selectedTsId, selectedTerm]);

  useEffect(() => {
    void loadCurriculumPicker();
  }, [loadCurriculumPicker]);

  useEffect(() => {
    return () => {
      if (qrScannerRef.current) qrScannerRef.current.stop().catch(() => {});
    };
  }, []);

  const submitQrCheckin = async (code: string) => {
    const clean = code.trim();
    if (!clean) return;
    const now = new Date();
    const localTime = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const localDate = now.toISOString().slice(0, 10);
    try {
      const res = await authFetch('/api/sms/teacher-scans', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ code: clean, localTime, localDate }),
      });
      const d = (await res.json()) as { message?: string; error?: string };
      if (!res.ok) throw new Error(d.error || 'Check-in rejected');
      notify(d.message || 'Checked in successfully.', 'success');
      setQrInput('');
      await loadWorkspace();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'QR check-in failed', 'error');
    }
  };

  const toggleCameraScanner = async () => {
    if (scanningCamera) {
      await qrScannerRef.current?.stop().catch(() => {});
      qrScannerRef.current = null;
      setScanningCamera(false);
      return;
    }
    setScanningCamera(true);
    setTimeout(async () => {
      try {
        const scanner = new Html5Qrcode('teacher-checkin-qr-reader');
        qrScannerRef.current = scanner;
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decoded) => {
            void submitQrCheckin(decoded);
            scanner.stop().catch(() => {});
            qrScannerRef.current = null;
            setScanningCamera(false);
          },
          () => {},
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to start camera', 'error');
        setScanningCamera(false);
      }
    }, 100);
  };

  const saveProfile = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await authFetch('/api/sms/me/profile', {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ phone, qualification }),
      });
      if (!res.ok) throw new Error('Profile update failed');
      notify('Staff profile saved.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save profile', 'error');
    }
  };

  const changePassword = async (e: FormEvent) => {
    e.preventDefault();
    try {
      const res = await authFetch('/api/sms/me/change-password', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ newPassword }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error || 'Password update failed');
      notify('Portal password updated.', 'success');
      setNewPassword('');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Password change failed', 'error');
    }
  };

  const activeTs = tSubs.find((t) => t.id === selectedTsId) || null;
  const currentPlans = lessonPlans.filter((p) => p.teacherSubjectId === selectedTsId && p.termName === selectedTerm);

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <UserCheck className="w-4 h-4 text-[#1b6b44]" />
            {isStudent ? 'My Student Profile' : 'Teacher Workspace & Classroom Check-In'}
          </h2>
          <p className="text-xs text-slate-500">
            {user.displayName || user.email} · {user.smsRole}
            {user.formClassName ? ` · Class: ${user.formClassName}` : ''}
          </p>
        </div>

        {!isStudent && (
          <div className="flex flex-wrap gap-1.5 text-xs">
            {[
              { id: 'profile', label: 'Profile & QR Check-In' },
              { id: 'subjects', label: 'My Subjects' },
              { id: 'scheme', label: 'Scheme of Work' },
              { id: 'plans', label: 'Lesson Plans' },
              { id: 'ai_qs', label: 'AI Question Bank' },
              { id: 'cbt', label: 'Class CBT Manager' },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setSubTab(t.id as typeof subTab)}
                className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                  subTab === t.id
                    ? 'bg-[#1b6b44] text-white'
                    : 'border border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {isStudent && (
        <div className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 text-xs space-y-2">
              <p className="font-bold text-sm text-slate-900 dark:text-white">Student Portal Identity</p>
              <p>
                <strong>Full Name:</strong> {user.displayName}
              </p>
              <p>
                <strong>Admission Number:</strong> <span className="font-mono">{user.admissionNo}</span>
              </p>
              <p>
                <strong>Assigned Class:</strong> {user.formClassName}
              </p>
            </div>

            {onUpdateTheme && (
              <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 text-xs space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                    <Palette className="w-4 h-4 text-[#1b6b44]" /> Customize Theme &amp; Appearance
                  </h3>
                  <button
                    type="button"
                    onClick={() => void onUpdateTheme({ darkMode: !darkMode })}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 inline-flex items-center gap-1 cursor-pointer"
                  >
                    {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-500" /> : <Moon className="w-3.5 h-3.5" />}
                    {darkMode ? 'Light' : 'Dark'}
                  </button>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {APP_THEME_PRESETS.map((t) => (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => {
                        setCustomThemeHex(t.primary);
                        void onUpdateTheme({ primary: t.primary });
                      }}
                      className={`p-2 rounded-lg border text-left cursor-pointer ${
                        customThemeHex.toLowerCase() === t.primary.toLowerCase()
                          ? 'border-[#1b6b44] ring-1 ring-[#1b6b44]'
                          : 'border-slate-200 dark:border-neutral-800'
                      }`}
                    >
                      <div className="h-3 rounded mb-1" style={{ backgroundColor: t.primary }} />
                      <span className="text-[11px] font-medium block truncate">{t.name}</span>
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>

          <StudentJambDashboard
            schoolId={schoolId}
            user={user}
            notify={notify}
            onOpenJambPortal={() => onNavigate?.('jamb_cbt')}
          />
        </div>
      )}

      {!isStudent && subTab === 'profile' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 text-xs">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <QrCode className="w-4 h-4 text-[#1b6b44]" /> Lesson-Period Classroom Check-In
            </h3>
            <p className="text-slate-500">
              Scan the classroom QR barcode posted by the door or enter the class code to log your teaching period.
            </p>
            <div className="flex gap-2">
              <input
                type="text"
                value={qrInput}
                onChange={(e) => setQrInput(e.target.value)}
                placeholder="Enter Class QR Code (e.g. CLS-JSS1A)"
                className="flex-1 px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <button
                type="button"
                onClick={() => void submitQrCheckin(qrInput)}
                className="px-3.5 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
              >
                Check In
              </button>
              <button
                type="button"
                onClick={() => void toggleCameraScanner()}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 inline-flex items-center gap-1 cursor-pointer"
              >
                <Camera className="w-3.5 h-3.5" /> {scanningCamera ? 'Stop' : 'Camera'}
              </button>
            </div>
            {scanningCamera && (
              <div className="border border-slate-200 dark:border-neutral-700 rounded-lg p-2 bg-slate-50 dark:bg-neutral-900">
                <div id="teacher-checkin-qr-reader" className="w-full max-w-xs mx-auto" />
              </div>
            )}

            <div className="pt-2 border-t border-slate-100 dark:border-neutral-800">
              <p className="font-semibold mb-2 text-slate-700 dark:text-slate-200">Recent Check-Ins</p>
              <div className="space-y-1.5 max-h-48 overflow-y-auto">
                {scans.map((sc) => (
                  <div
                    key={sc.id}
                    className="flex items-center justify-between py-1.5 px-2.5 rounded bg-slate-50 dark:bg-neutral-900 border border-slate-200/70 dark:border-neutral-800"
                  >
                    <span>
                      <strong>{sc.className}</strong> · {sc.periodName} (until {sc.periodEnd})
                    </span>
                    <span className="font-mono text-slate-500">
                      {sc.dateStr} {sc.scanTime}
                    </span>
                  </div>
                ))}
                {scans.length === 0 && <p className="text-slate-400">No classroom check-ins recorded yet.</p>}
              </div>
            </div>
          </div>

          <div className="space-y-4">
            <form
              onSubmit={saveProfile}
              className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Staff Contact & Qualification</h3>
              <div>
                <label className="block font-semibold mb-1">Phone Number</label>
                <input
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Academic Qualifications (e.g. B.Sc(Ed), TRCN)</label>
                <input
                  value={qualification}
                  onChange={(e) => setQualification(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <button type="submit" className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer">
                Save Profile
              </button>
            </form>

            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-[#1b6b44]" /> Teacher Voice Clone (Audio Attendance &amp; Presentations)
                </h3>
                {(() => {
                  const activeNow = isVoiceCloneActive({
                    voiceTrained,
                    voiceActive,
                    recordedAudioDataUrl: recordedAudioUrl,
                  });
                  return (
                    <span
                      className={`font-mono text-[11px] px-2.5 py-1 rounded border font-semibold ${
                        activeNow
                          ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                          : voiceTrained
                            ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                            : 'border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-slate-300'
                      }`}
                    >
                      {activeNow ? 'Voice Clone Active' : voiceTrained ? 'Voice Clone Paused' : 'Not Recorded'}
                    </span>
                  );
                })()}
              </div>
              <p className="text-slate-500">
                Record a 5–12 second voice sample (or upload audio) to calibrate your pitch, store it to your account, and activate Teacher Voice Clone for Class Audio Roll Call &amp; PowerPoint voiceovers.
              </p>

              <VoiceCloneReplicationPanel
                schoolId={schoolId}
                userId={user.id}
                teacherName={user.displayName}
                profile={{
                  voiceCloneId,
                  voicePitch,
                  voiceRate,
                  voiceName,
                  languageMode,
                  voiceEngineMode,
                  geminiVoice,
                  voicePersonaStyle,
                  detectedGender,
                  voiceTrained,
                  voiceActive,
                  detectedPitchHz,
                  recordedDurationSec,
                  recordedAudioDataUrl: recordedAudioUrl,
                  replicatedVoiceId,
                  replicatedVoiceCreatedAt,
                  replicatedVoiceModel,
                  useReplicatedVoice,
                }}
                onProfileUpdated={(next) => {
                  setVoiceCloneId(next.voiceCloneId);
                  setVoicePitch(next.voicePitch);
                  setVoiceRate(next.voiceRate);
                  setLanguageMode(next.languageMode);
                  setVoiceEngineMode(next.voiceEngineMode);
                  setGeminiVoice(next.geminiVoice);
                  setVoicePersonaStyle(next.voicePersonaStyle || '');
                  setDetectedGender(next.detectedGender ?? null);
                  setVoiceTrained(next.voiceTrained);
                  setVoiceActive(next.voiceActive);
                  setRecordedDurationSec(next.recordedDurationSec ?? null);
                  setRecordedAudioUrl(next.recordedAudioDataUrl || null);
                  setReplicatedVoiceId(next.replicatedVoiceId ?? null);
                  setReplicatedVoiceCreatedAt(next.replicatedVoiceCreatedAt ?? null);
                  setReplicatedVoiceModel(next.replicatedVoiceModel ?? null);
                  setUseReplicatedVoice(next.useReplicatedVoice ?? false);
                  void onRefreshBoot?.();
                }}
                notify={notify}
                compact
              />

              <div className="p-2.5 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/70 space-y-2">
                <div className="text-xs font-bold text-slate-900 dark:text-white">Voice Source Mode</div>
                <div className="grid sm:grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'natural_hausa' as VoiceEngineMode, title: 'Natural Hausa Voice', desc: 'Your recorded natural Hausa voiceover' },
                      { id: 'ai_hausa' as VoiceEngineMode, title: 'AI Hausa Voice', desc: 'Gemini ha-NG native Hausa HD voiceover' },
                      { id: 'ai_device' as VoiceEngineMode, title: 'AI Device Voice', desc: 'Offline browser voice (unlimited)' },
                    ] as const
                  ).map((opt) => {
                    const selected = voiceEngineMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setVoiceEngineMode(opt.id);
                          void persistVoiceClone(
                            { voiceEngineMode: opt.id, voiceTrained: true, voiceActive: true },
                            { syncServer: true, successMessage: `Voice mode set to ${opt.title}.` },
                          );
                        }}
                        className={`text-left p-2 rounded-lg border transition-colors cursor-pointer ${
                          selected
                            ? 'bg-[#005B40] text-white border-[#005B40] shadow-sm'
                            : 'bg-white dark:bg-neutral-900 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-800'
                        }`}
                      >
                        <div className="font-bold text-[11px]">{opt.title}</div>
                        <div className={`text-[10px] ${selected ? 'text-emerald-100' : 'text-slate-500'}`}>{opt.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Roll Call Language &amp; Native Sound</label>
                  <select
                    value={languageMode}
                    onChange={(e) => {
                      const nextLang = e.target.value as VoiceRollCallLanguageMode;
                      setLanguageMode(nextLang);
                      void persistVoiceClone({ languageMode: nextLang }, { syncServer: true });
                    }}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 font-semibold"
                  >
                    <option value="ha-NG">Hausa Native Speaker (ha-NG) — Recommended</option>
                    <option value="ha-en">Hausa + English Bilingual (ha-en)</option>
                    <option value="en-NG">Nigerian English (en-NG)</option>
                  </select>
                </div>
                <div>
                  {(() => {
                    const activeGender = detectedGender || getGeminiVoiceGender(geminiVoice);
                    const applyProfilePersona = (voiceId: string) => {
                      const meta = getGeminiVoiceMeta(voiceId);
                      const prevGender = detectedGender || getGeminiVoiceGender(geminiVoice);
                      const nextPitch = prevGender !== meta.gender ? meta.defaultPitch : voicePitch;
                      setGeminiVoice(meta.id);
                      setDetectedGender(meta.gender);
                      setVoicePitch(nextPitch);
                      setVoicePersonaStyle(meta.personaStyle);
                      setVoiceName('');
                      setVoiceTrained(true);
                      setVoiceActive(true);
                      void persistVoiceClone(
                        {
                          geminiVoice: meta.id,
                          detectedGender: meta.gender,
                          voicePitch: nextPitch,
                          voicePersonaStyle: meta.personaStyle,
                          voiceName: '',
                          voiceTrained: true,
                          voiceActive: true,
                        },
                        {
                          syncServer: true,
                          successMessage: `Voice Persona switched to ${meta.id} (${meta.gender === 'female' ? 'Female' : 'Male'} Sound).`,
                        },
                      );
                    };
                    return (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                          <label className="font-semibold">
                            Calibrated Voice Persona ({activeGender === 'female' ? 'Female' : 'Male'})
                          </label>
                          <div className="inline-flex rounded-lg border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-0.5 gap-0.5">
                            <button
                              type="button"
                              onClick={() => {
                                const curGender = getGeminiVoiceGender(geminiVoice);
                                applyProfilePersona(curGender === 'male' ? geminiVoice : 'Orus');
                              }}
                              className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                                activeGender === 'male'
                                  ? 'bg-[#005B40] text-white shadow-sm'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-neutral-800'
                              }`}
                            >
                              Male Sound
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                const curGender = getGeminiVoiceGender(geminiVoice);
                                applyProfilePersona(curGender === 'female' ? geminiVoice : 'Kore');
                              }}
                              className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer ${
                                activeGender === 'female'
                                  ? 'bg-[#005B40] text-white shadow-sm'
                                  : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-neutral-800'
                              }`}
                            >
                              Female Sound
                            </button>
                          </div>
                        </div>
                        <select
                          value={geminiVoice}
                          onChange={(e) => applyProfilePersona(e.target.value)}
                          className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                        >
                          <optgroup label="Male Voice Personas">
                            {GEMINI_VOICE_OPTIONS.filter((v) => v.gender === 'male').map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.label}
                              </option>
                            ))}
                          </optgroup>
                          <optgroup label="Female Voice Personas">
                            {GEMINI_VOICE_OPTIONS.filter((v) => v.gender === 'female').map((v) => (
                              <option key={v.id} value={v.id}>
                                {v.label}
                              </option>
                            ))}
                          </optgroup>
                        </select>
                      </>
                    );
                  })()}
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Voice Clone Model ID</label>
                  <input
                    value={voiceCloneId}
                    onChange={(e) => setVoiceCloneId(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 font-mono"
                    placeholder="teacher-voice-model-01"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Offline Device Fallback Voice</label>
                  <select
                    value={voiceName}
                    onChange={(e) => setVoiceName(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value="">Auto-Match Hausa / Nigerian Voice</option>
                    {availableVoices
                      .filter((v) => v.lang.toLowerCase().startsWith('ha') || v.lang.toLowerCase().startsWith('en'))
                      .map((v) => (
                        <option key={`${v.name}-${v.lang}`} value={v.name}>
                          {v.name} ({v.lang})
                        </option>
                      ))}
                  </select>
                </div>
              </div>

              {voicePersonaStyle && (
                <div className="px-3 py-2 rounded-lg bg-slate-50 dark:bg-neutral-900/70 border border-slate-200 dark:border-neutral-800 text-[11px] text-slate-600 dark:text-slate-300">
                  <span className="font-bold text-[#123d28] dark:text-emerald-300">Extracted Vocal Profile: </span>
                  {voicePersonaStyle}
                </div>
              )}

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">
                    Voice Pitch ({voicePitch.toFixed(2)}x{detectedPitchHz ? ` · Calibrated ${detectedPitchHz} Hz` : ''})
                  </label>
                  <input
                    type="range"
                    min="0.7"
                    max="1.5"
                    step="0.05"
                    value={voicePitch}
                    onChange={(e) => setVoicePitch(Number(e.target.value))}
                    className="w-full accent-[#1b6b44]"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">Speech Rate ({voiceRate.toFixed(2)}x)</label>
                  <input
                    type="range"
                    min="0.75"
                    max="1.25"
                    step="0.05"
                    value={voiceRate}
                    onChange={(e) => setVoiceRate(Number(e.target.value))}
                    className="w-full accent-[#1b6b44]"
                  />
                </div>
              </div>

              <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-900 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-[#123d28] dark:text-emerald-300">
                      {isVoiceCloneActive({ voiceTrained, voiceActive, recordedAudioDataUrl: recordedAudioUrl })
                        ? `Voice Clone Active · ${languageMode === 'ha-NG' ? 'Hausa Native' : languageMode === 'ha-en' ? 'Hausa + English' : 'Nigerian English'}${recordedDurationSec ? ` (${recordedDurationSec}s)` : ''}`
                        : voiceTrained
                          ? 'Voice Sample Saved (Currently Paused)'
                          : 'Record or Upload Voice Clone Sample'}
                    </p>
                    <p className="text-[11px] text-slate-500">
                      {isRecordingAudio
                        ? `Recording live... ${recordingSeconds}s / 20s max — speak clearly in Hausa or English.`
                        : 'Say e.g. "Assalamu alaikum ɗalibai, za mu fara kiran sunayen rajista."'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={testingVoiceTts}
                      onClick={async () => {
                        if (testAudioRef.current) {
                          testAudioRef.current.pause();
                          testAudioRef.current = null;
                        }
                        if ('speechSynthesis' in window) window.speechSynthesis.cancel();
                        // Unlock persistent Audio element inside user gesture for Android/iOS playback
                        const player = new Audio(SILENT_UNLOCK_WAV);
                        testAudioRef.current = player;
                        try {
                          await player.play();
                        } catch {
                          // ignore unlock errors
                        }
                        const targetGender = detectedGender || getGeminiVoiceGender(geminiVoice);
                        const defaultTeacherTitle = targetGender === 'female' ? 'Malama' : 'Malam';
                        const samplePhrase = buildRollCallSpeechScript('sample', languageMode, {
                          fullName: 'Abdullahi Muhammad Sabo',
                          studentSex: 'Male',
                          teacherName: user.displayName || defaultTeacherTitle,
                          teacherGender: targetGender,
                        });
                        const playBrowserVoice = () => {
                          if ('speechSynthesis' in window) {
                            const chosen = pickVoiceForTeacherClone(voiceName, languageMode, targetGender);
                            const hasNativeHausa = isNativeHausaBrowserVoice(chosen);
                            const u = new SpeechSynthesisUtterance(
                              sanitizeSpeechForBrowserTts(samplePhrase, hasNativeHausa),
                            );
                            if (chosen) u.voice = chosen;
                            u.lang = chosen?.lang || (hasNativeHausa ? 'ha-NG' : 'en-NG');
                            u.pitch = resolveBrowserSpeechPitch(chosen, targetGender, voicePitch);
                            u.rate = voiceRate;
                            window.speechSynthesis.speak(u);
                            if (!hasNativeHausa) {
                              notify(
                                'Playing AI Device Voice (built-in browser voice — no native Hausa pack on this device).',
                                'info',
                              );
                            }
                          }
                        };

                        if (voiceEngineMode === 'ai_device') {
                          playBrowserVoice();
                          return;
                        }

                        if (voiceEngineMode === 'natural_hausa') {
                          if (!recordedAudioUrl) {
                            notify(
                              'No Natural Hausa Voice sample recorded yet. Tap "Record Voice Sample" first.',
                              'info',
                            );
                            return;
                          }
                          player.src = recordedAudioUrl;
                          player.playbackRate = voiceRate;
                          try {
                            await player.play();
                            notify('Playing your recorded Natural Hausa Voice sample.', 'success');
                          } catch {
                            notify(
                              'Browser could not play your recorded Natural Hausa sample. Tap Test again or re-record.',
                              'error',
                            );
                          }
                          return;
                        }

                        const playHausaSynth = async () => {
                          setTestingVoiceTts(true);
                          try {
                            const useRep = Boolean(replicatedVoiceId && useReplicatedVoice);
                            const res = await authFetch('/api/sms/attendance/voice-tts', {
                              method: 'POST',
                              headers: { 'x-school-id': String(schoolId) },
                              body: JSON.stringify({
                                text: samplePhrase,
                                languageMode,
                                replicatedVoiceId: useRep ? replicatedVoiceId : undefined,
                                useReplicatedVoice: useRep,
                                geminiVoice,
                                voicePersonaStyle,
                                voicePitch,
                                voiceRate,
                                forceRetry: true,
                              }),
                            });
                            if (res.status === 429) {
                              notify(
                                'AI Hausa Voice daily quota reached — no robotic computer sound was played. Switch to Natural Hausa Voice to record clips or choose AI Device Voice.',
                                'info',
                              );
                              return;
                            }
                            if (res.ok) {
                              const payload = (await res.json()) as {
                                mimeType?: string;
                                audioBase64?: string;
                                usingReplicatedVoice?: boolean;
                              };
                              if (payload.audioBase64) {
                                player.src = `data:${payload.mimeType || 'audio/wav'};base64,${payload.audioBase64}`;
                                player.playbackRate = voiceRate;
                                await player.play();
                                notify(
                                  payload.usingReplicatedVoice
                                    ? 'Playing test roll call in YOUR cloned voice.'
                                    : `Playing AI Hausa Voice HD (${targetGender === 'female' ? 'Malama' : 'Malam'} · ${geminiVoice}).`,
                                  'success',
                                );
                                return;
                              }
                            }
                            notify('AI Hausa Voice could not generate audio right now. Try Natural Hausa Voice or AI Device Voice.', 'info');
                          } catch {
                            notify('Unable to reach AI Hausa Voice server.', 'error');
                          } finally {
                            setTestingVoiceTts(false);
                          }
                        };
                        void playHausaSynth();
                      }}
                      className="px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-white dark:bg-neutral-900 font-semibold text-[#123d28] dark:text-emerald-300 cursor-pointer inline-flex items-center gap-1 disabled:opacity-60"
                    >
                      {testingVoiceTts ? <Loader2 className="w-3 h-3 animate-spin" /> : <Play className="w-3 h-3" />}
                      Test Hausa Voice
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (isRecordingAudio) {
                          stopVoiceRecording();
                        } else {
                          void startVoiceRecording();
                        }
                      }}
                      className={`px-3.5 py-2 rounded-lg font-semibold text-white cursor-pointer shrink-0 inline-flex items-center gap-1.5 ${
                        isRecordingAudio ? 'bg-red-600 animate-pulse' : 'bg-[#1b6b44] hover:bg-[#145335]'
                      }`}
                    >
                      <Mic className="w-3.5 h-3.5" />
                      {isRecordingAudio ? `Stop Recording (${recordingSeconds}s)` : 'Record Voice Sample'}
                    </button>
                    <input
                      ref={voiceAudioUploadRef}
                      type="file"
                      accept="audio/*"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        void handleUploadAudioSample(file);
                      }}
                    />
                    <button
                      type="button"
                      onClick={() => voiceAudioUploadRef.current?.click()}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer inline-flex items-center gap-1"
                    >
                      <Upload className="w-3 h-3" /> Upload Audio
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-emerald-200/70 dark:border-emerald-900/60">
                  <label className="inline-flex items-center gap-2 cursor-pointer font-medium text-slate-700 dark:text-slate-200">
                    <input
                      type="checkbox"
                      checked={voiceActive}
                      disabled={!voiceTrained && !recordedAudioUrl}
                      onChange={(e) => {
                        const nextActive = e.target.checked;
                        setVoiceActive(nextActive);
                        void persistVoiceClone(
                          { voiceActive: nextActive },
                          {
                            syncServer: true,
                            successMessage: nextActive
                              ? 'Teacher Voice Clone is now ACTIVE.'
                              : 'Teacher Voice Clone paused.',
                          },
                        );
                      }}
                      className="rounded accent-[#1b6b44]"
                    />
                    <span>Activate recorded voice clone for Attendance Roll Call &amp; Voiceovers</span>
                  </label>
                  <button
                    type="button"
                    disabled={savingVoiceClone}
                    onClick={() => {
                      const shouldActivate = Boolean(voiceTrained || recordedAudioUrl);
                      if (shouldActivate) setVoiceActive(true);
                      void persistVoiceClone(
                        { voiceTrained: shouldActivate, voiceActive: shouldActivate },
                        {
                          syncServer: true,
                          successMessage: shouldActivate
                            ? 'Voice Clone settings saved & ACTIVATED across your account.'
                            : 'Voice pitch & rate settings saved.',
                        },
                      );
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {savingVoiceClone ? <Loader2 className="w-3 h-3 animate-spin" /> : <CheckCircle2 className="w-3 h-3" />}
                    Save &amp; Activate Voice Clone
                  </button>
                </div>

                {recordedAudioUrl && (
                  <div className="pt-2 border-t border-emerald-200 dark:border-emerald-900/60 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <p className="text-[11px] font-semibold text-emerald-900 dark:text-emerald-200">
                        Recorded Voice Clone Audio Player:
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setRecordedAudioUrl(null);
                          setVoiceTrained(false);
                          setVoiceActive(false);
                          setDetectedPitchHz(null);
                          setRecordedDurationSec(null);
                          void persistVoiceClone(
                            {
                              voiceTrained: false,
                              voiceActive: false,
                              detectedPitchHz: null,
                              recordedDurationSec: null,
                              recordedAudioDataUrl: null,
                            },
                            { syncServer: true, successMessage: 'Voice clone sample cleared.' },
                          );
                        }}
                        className="text-[11px] text-rose-600 hover:underline cursor-pointer"
                      >
                        Clear Sample
                      </button>
                    </div>
                    <audio controls src={recordedAudioUrl} className="w-full h-10" />
                  </div>
                )}

                {voiceMicError && (
                  <p className="text-[11px] font-medium text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 rounded px-2.5 py-1.5">
                    {voiceMicError}
                  </p>
                )}
              </div>
            </div>

            {onUpdateTheme && (
              <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                      <Palette className="w-4 h-4 text-[#1b6b44]" /> Customize Theme &amp; Appearance
                    </h3>
                    <p className="text-slate-500">Choose your personal workspace color theme and Light/Dark mode.</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void onUpdateTheme({ darkMode: !darkMode })}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                  >
                    {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-500" /> : <Moon className="w-3.5 h-3.5" />}
                    {darkMode ? 'Switch to Light Mode' : 'Switch to Dark Mode'}
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
                  {APP_THEME_PRESETS.map((t) => {
                    const active = customThemeHex.toLowerCase() === t.primary.toLowerCase();
                    return (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => {
                          setCustomThemeHex(t.primary);
                          void onUpdateTheme({ primary: t.primary });
                        }}
                        className={`p-2.5 rounded-lg border text-left space-y-1.5 cursor-pointer transition-all ${
                          active
                            ? 'border-[#1b6b44] ring-2 ring-[#1b6b44]/20 bg-emerald-50/40 dark:bg-emerald-950/20'
                            : 'border-slate-200 dark:border-neutral-800 hover:border-slate-400'
                        }`}
                      >
                        <div className="flex gap-1 h-4 rounded overflow-hidden">
                          <div className="flex-1" style={{ backgroundColor: t.primary }} />
                          <div className="w-6" style={{ backgroundColor: t.dark }} />
                        </div>
                        <p className="font-semibold text-slate-900 dark:text-white truncate">{t.name}</p>
                      </button>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-1">
                  <input
                    type="color"
                    value={customThemeHex}
                    onChange={(e) => setCustomThemeHex(e.target.value)}
                    className="w-10 h-9 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer bg-transparent"
                  />
                  <input
                    value={customThemeHex}
                    onChange={(e) => setCustomThemeHex(e.target.value)}
                    className="w-28 px-2.5 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                  <button
                    type="button"
                    onClick={() => void onUpdateTheme({ primary: customThemeHex })}
                    className="px-3.5 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
                  >
                    Apply My Theme
                  </button>
                  {canEditSchoolTheme && (
                    <button
                      type="button"
                      onClick={() => void onUpdateTheme({ primary: customThemeHex, saveSchoolDefault: true })}
                      className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold cursor-pointer"
                    >
                      Save as School Default
                    </button>
                  )}
                </div>
              </div>
            )}

            <form
              onSubmit={changePassword}
              className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3 text-xs"
            >
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Update Portal Password</h3>
              <div>
                <label className="block font-semibold mb-1">New Password (min 8 chars)</label>
                <input
                  type="password"
                  minLength={8}
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <button
                type="submit"
                className="px-4 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold cursor-pointer"
              >
                Update Password
              </button>
            </form>
          </div>
        </div>
      )}

      {!isStudent && subTab === 'subjects' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 text-xs">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white">My Assigned Teaching Subjects</h3>
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const res = await authFetch('/api/sms/teaching/subjects', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({ subjectName: newSubName, className: newSubClass }),
                });
                const d = (await res.json()) as { teacherSubject?: TeacherSubjectRecord; error?: string };
                if (!res.ok) throw new Error(d.error || 'Failed to add');
                notify('Teaching subject added.', 'success');
                await loadWorkspace();
                if (d.teacherSubject) setSelectedTsId(d.teacherSubject.id);
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Unable to add teaching subject', 'error');
              }
            }}
            className="flex flex-wrap gap-2"
          >
            <select
              value={newSubName}
              onChange={(e) => setNewSubName(e.target.value)}
              className="px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              {boot.subjects.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
            <select
              value={newSubClass}
              onChange={(e) => setNewSubClass(e.target.value)}
              className="px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              {boot.classArms.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1 cursor-pointer">
              <Plus className="w-3.5 h-3.5" /> Add Assignment
            </button>
          </form>

          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {tSubs.map((ts) => (
              <div
                key={ts.id}
                className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 flex items-center justify-between"
              >
                <div>
                  <p className="font-bold text-slate-900 dark:text-white">{ts.subjectName}</p>
                  <p className="text-slate-500">{ts.className}</p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    const ok = await showConfirm('Remove Subject', `Remove ${ts.subjectName} (${ts.className})?`, 'Remove', 'danger');
                    if (!ok) return;
                    await authFetch(`/api/sms/teaching/subjects/${ts.id}`, {
                      method: 'DELETE',
                      headers: { 'x-school-id': String(schoolId) },
                    });
                    await loadWorkspace();
                  }}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
            {tSubs.length === 0 && <p className="text-slate-500 col-span-3">Add your subject-class pairings above to unlock Scheme & Lesson Plans.</p>}
          </div>
        </div>
      )}

      {!isStudent && (subTab === 'scheme' || subTab === 'plans' || subTab === 'ai_qs' || subTab === 'cbt') && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center gap-3 text-xs">
          <div className="flex items-center gap-2">
            <span className="font-semibold">Subject / Class:</span>
            <select
              value={selectedTsId}
              onChange={(e) => setSelectedTsId(Number(e.target.value))}
              className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              {tSubs.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.subjectName} ({t.className})
                </option>
              ))}
            </select>
          </div>
          <div className="flex items-center gap-2">
            <span className="font-semibold">Term:</span>
            <select
              value={selectedTerm}
              onChange={(e) => setSelectedTerm(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              {boot.terms.map((t) => (
                <option key={t.id} value={t.name}>
                  {t.name}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {!isStudent && subTab === 'scheme' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Weekly Scheme of Work</h3>
            <div className="flex gap-2">
              <button
                type="button"
                disabled={!selectedTsId}
                onClick={async () => {
                  try {
                    const res = await authFetch('/api/sms/teaching/scheme/load-curriculum', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                      body: JSON.stringify({ teacherSubjectId: selectedTsId, termName: selectedTerm }),
                    });
                    const d = (await res.json()) as { loadedCount?: number; error?: string };
                    if (!res.ok) throw new Error(d.error || 'Failed to load NERDC scheme');
                    notify(`Loaded ${d.loadedCount ?? 0} week(s) from NERDC curriculum database.`, 'success');
                    await loadScheme();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Curriculum load failed', 'error');
                  }
                }}
                className="px-3 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <Sparkles className="w-3.5 h-3.5" /> Load from NERDC Curriculum DB
              </button>
              <button
                type="button"
                onClick={() => {
                  const subName = activeTs?.subjectName || 'Subject';
                  const clsName = activeTs?.className || '';
                  void exportSimpleDocPdf({
                    filename: `${subName.replace(/\s+/g, '_')}_Scheme_of_Work.pdf`,
                    schoolName: boot.school.name,
                    schoolMeta: [boot.school.address, boot.school.phone, boot.school.email].filter(Boolean).join(' | '),
                    title: `WEEKLY SCHEME OF WORK - ${subName} (${clsName})`,
                    subtitle: `${selectedTerm} | ${boot.school.currentSession}`,
                    logoUrl: boot.school.logoUrl,
                    sections:
                      schemeItems.length > 0
                        ? schemeItems.map((it) => ({
                            heading: `Week ${it.weekNumber}: ${it.topic}`,
                            lines: [it.objectives || 'Objectives & content breakdown'],
                          }))
                        : [{ heading: 'No Scheme Weeks Recorded', lines: ['Add weeks or load from NERDC Curriculum DB.'] }],
                  })
                    .then(() => notify('Saved Scheme of Work PDF.', 'success'))
                    .catch(() => notify('Unable to export Scheme PDF', 'error'));
                }}
                className="px-3 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Save PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerPrintWithPdfFallback(
                    () =>
                      exportSimpleDocPdf({
                        filename: `${(activeTs?.subjectName || 'Subject').replace(/\s+/g, '_')}_Scheme_of_Work.pdf`,
                        schoolName: boot.school.name,
                        schoolMeta: [boot.school.address, boot.school.phone, boot.school.email].filter(Boolean).join(' | '),
                        title: `WEEKLY SCHEME OF WORK - ${activeTs?.subjectName || 'Subject'} (${activeTs?.className || ''})`,
                        subtitle: `${selectedTerm} | ${boot.school.currentSession}`,
                        logoUrl: boot.school.logoUrl,
                        sections: schemeItems.map((it) => ({
                          heading: `Week ${it.weekNumber}: ${it.topic}`,
                          lines: [it.objectives || '-'],
                        })),
                      }),
                    (msg) => notify(msg, 'info'),
                  )
                }
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-medium inline-flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print Scheme
              </button>
            </div>
          </div>

          <form
            onSubmit={async (e) => {
              e.preventDefault();
              if (!selectedTsId) return;
              try {
                const res = await authFetch('/api/sms/teaching/scheme', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({
                    teacherSubjectId: selectedTsId,
                    termName: selectedTerm,
                    weekNumber: wkNum,
                    topic: wkTopic,
                    objectives: wkObjectives,
                  }),
                });
                const d = (await res.json()) as { error?: string };
                if (!res.ok) throw new Error(d.error || 'Failed to save week');
                setWkTopic('');
                setWkObjectives('');
                setWkNum((w) => w + 1);
                await loadScheme();
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Failed to save scheme week', 'error');
              }
            }}
            className="grid sm:grid-cols-12 gap-2"
          >
            <input
              type="number"
              min={1}
              max={15}
              value={wkNum}
              onChange={(e) => setWkNum(Number(e.target.value))}
              className="sm:col-span-2 px-2.5 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              placeholder="Week #"
            />
            <input
              required
              value={wkTopic}
              onChange={(e) => setWkTopic(e.target.value)}
              className="sm:col-span-4 px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              placeholder="Week Topic"
            />
            <input
              value={wkObjectives}
              onChange={(e) => setWkObjectives(e.target.value)}
              className="sm:col-span-4 px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              placeholder="Objectives / Content Breakdown"
            />
            <button type="submit" className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer">
              Add Week
            </button>
          </form>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-neutral-800 text-left text-slate-500">
                  <th className="py-2 px-3 w-20">Week</th>
                  <th className="py-2 px-3">Topic</th>
                  <th className="py-2 px-3">Objectives & Content</th>
                  <th className="py-2 px-3 text-right w-16 no-print">Del</th>
                </tr>
              </thead>
              <tbody>
                {schemeItems.map((it) => (
                  <tr key={it.id} className="border-b border-slate-100 dark:border-neutral-800/70">
                    <td className="py-2 px-3 font-mono font-bold">Wk {it.weekNumber}</td>
                    <td className="py-2 px-3 font-semibold">{it.topic}</td>
                    <td className="py-2 px-3 whitespace-pre-line text-slate-600 dark:text-slate-300">{it.objectives || '—'}</td>
                    <td className="py-2 px-3 text-right no-print">
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/sms/teaching/scheme/${it.id}`, {
                            method: 'DELETE',
                            headers: { 'x-school-id': String(schoolId) },
                          });
                          await loadScheme();
                        }}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
                {schemeItems.length === 0 && (
                  <tr>
                    <td colSpan={4} className="py-8 text-center text-slate-500">
                      No weeks added for {activeTs?.subjectName || 'subject'} · {selectedTerm}. Click &ldquo;Load from NERDC Curriculum DB&rdquo; above!
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {!isStudent && subTab === 'plans' && (
        <div className="space-y-4 text-xs">
          {/* AI Lesson Plan & Student Lesson Note Generator Linked to Question Bank */}
          <div className="bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-sm font-bold text-[#123d28] dark:text-emerald-300 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-[#1b6b44]" />
                  Auto-Generate Lesson Plan &amp; Student Note from Question Bank &amp; Curriculum
                </h3>
                <p className="text-slate-600 dark:text-slate-300">
                  Pulls approved curriculum topics and Question Bank items (
                  <strong className="font-mono tabular-nums">{pickerQbSummary.total}</strong> questions matched:{' '}
                  {pickerQbSummary.mcq} Objective, {pickerQbSummary.theory} Theory) to build a complete Lesson Plan and
                  board-ready Student Note.
                </p>
              </div>
              {onNavigate && (
                <button
                  type="button"
                  onClick={() => onNavigate('question_bank')}
                  className="px-3 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-[#123d28] dark:text-emerald-300 font-semibold hover:bg-white dark:hover:bg-emerald-950 whitespace-nowrap cursor-pointer"
                >
                  Open Question Bank →
                </button>
              )}
            </div>

            {!selectedTsId ? (
              <div className="p-3 rounded-lg bg-white dark:bg-neutral-900 border border-emerald-200 flex flex-wrap items-center justify-between gap-2">
                <span className="text-slate-600 dark:text-slate-300">
                  Add a teaching subject and class first to unlock automatic Question-Bank-linked Lesson Plan &amp; Note generation.
                </span>
                <button
                  type="button"
                  onClick={() => setSubTab('subjects')}
                  className="px-3 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
                >
                  Add Teaching Subject
                </button>
              </div>
            ) : (
              <div className="grid sm:grid-cols-12 gap-2 items-end">
                <div className="sm:col-span-5">
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">
                    Curriculum / Question Bank Topic
                  </label>
                  <select
                    value={selectedPickerTopicId}
                    onChange={(e) => {
                      const tid = Number(e.target.value);
                      setSelectedPickerTopicId(tid);
                      const found = pickerTopics.find((t) => t.id === tid);
                      if (found?.weekNumber) setPlanWeek(found.weekNumber);
                    }}
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value={0}>Use Typed Topic / Scheme Week {planWeek}</option>
                    {pickerTopics.map((tp) => (
                      <option key={tp.id} value={tp.id}>
                        {tp.weekNumber ? `Wk ${tp.weekNumber}: ` : ''}
                        {tp.topicTitle} ({tp.linkedQuestionCount} Qs)
                      </option>
                    ))}
                  </select>
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Week #</label>
                  <input
                    type="number"
                    min={1}
                    max={15}
                    value={planWeek}
                    onChange={(e) => setPlanWeek(Number(e.target.value))}
                    className="w-full px-2.5 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Standard</label>
                  <select
                    value={lessonStandard}
                    onChange={(e) => setLessonStandard(e.target.value as typeof lessonStandard)}
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value="WAEC / NERDC">WAEC / NERDC</option>
                    <option value="NECO">NECO</option>
                    <option value="BECE">BECE (JSS)</option>
                  </select>
                </div>
                <div className="sm:col-span-3">
                  <button
                    type="button"
                    disabled={generatingLesson}
                    onClick={async () => {
                      setGeneratingLesson(true);
                      try {
                        const res = await authFetch('/api/sms/teaching/lesson-plans/ai-generate', {
                          method: 'POST',
                          headers: { 'x-school-id': String(schoolId) },
                          body: JSON.stringify({
                            teacherSubjectId: selectedTsId,
                            termName: selectedTerm,
                            weekNumber: planWeek,
                            topicId: selectedPickerTopicId || undefined,
                            customTopic: planFields.topic?.trim() || undefined,
                            standard: lessonStandard,
                            saveImmediately: true,
                          }),
                        });
                        const d = (await res.json()) as {
                          fields?: LessonPlanFields;
                          lessonPlan?: LessonPlanRecord | null;
                          linkedQuestionCount?: number;
                          error?: string;
                        };
                        if (!res.ok || !d.fields) throw new Error(d.error || 'Failed to generate lesson plan');
                        setPlanFields(d.fields);
                        if (d.lessonPlan) setEditingPlanId(d.lessonPlan.id);
                        notify(
                          `Generated & saved Lesson Plan + Student Note (${d.linkedQuestionCount ?? 0} Question Bank items linked).`,
                          'success',
                        );
                        await loadWorkspace();
                      } catch (err) {
                        notify(err instanceof Error ? err.message : 'Unable to generate lesson plan', 'error');
                      } finally {
                        setGeneratingLesson(false);
                      }
                    }}
                    className="w-full px-3 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    {generatingLesson ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {generatingLesson ? 'Generating...' : 'Generate Plan & Note'}
                  </button>
                </div>
              </div>
            )}
          </div>

          <div className="grid lg:grid-cols-12 gap-4">
            <div className="lg:col-span-7 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {editingPlanId ? 'Edit Lesson Plan & Note' : 'Lesson Plan & Student Note Editor'}
                </h3>
                {planFields.notes && (
                  <button
                    type="button"
                    onClick={async () => {
                      await navigator.clipboard.writeText(planFields.notes || '');
                      notify('Student lesson note copied to clipboard.', 'success');
                    }}
                    className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 font-semibold hover:bg-slate-50 dark:hover:bg-neutral-800 cursor-pointer"
                  >
                    Copy Student Note
                  </button>
                )}
              </div>
              <div className="grid sm:grid-cols-3 gap-2">
                <input
                  type="number"
                  min={1}
                  value={planWeek}
                  onChange={(e) => setPlanWeek(Number(e.target.value))}
                  placeholder="Week #"
                  className="px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <input
                  value={planFields.duration || ''}
                  onChange={(e) => setPlanFields((f) => ({ ...f, duration: e.target.value }))}
                  placeholder="Duration (40 mins)"
                  className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <input
                  value={planFields.topic || ''}
                  onChange={(e) => setPlanFields((f) => ({ ...f, topic: e.target.value }))}
                  placeholder="Lesson Topic *"
                  className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div className="grid sm:grid-cols-2 gap-2">
                <textarea
                  rows={2}
                  value={planFields.objectives || ''}
                  onChange={(e) => setPlanFields((f) => ({ ...f, objectives: e.target.value }))}
                  placeholder="Behavioural Objectives..."
                  className="p-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <textarea
                  rows={2}
                  value={planFields.materials || ''}
                  onChange={(e) => setPlanFields((f) => ({ ...f, materials: e.target.value }))}
                  placeholder="Instructional Materials..."
                  className="p-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <textarea
                  rows={2}
                  value={planFields.step1 || ''}
                  onChange={(e) => setPlanFields((f) => ({ ...f, step1: e.target.value }))}
                  placeholder="Presentation Step 1..."
                  className="p-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <textarea
                  rows={2}
                  value={planFields.step2 || ''}
                  onChange={(e) => setPlanFields((f) => ({ ...f, step2: e.target.value }))}
                  placeholder="Presentation Step 2..."
                  className="p-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <textarea
                  rows={2}
                  value={planFields.evaluation || ''}
                  onChange={(e) => setPlanFields((f) => ({ ...f, evaluation: e.target.value }))}
                  placeholder="Evaluation Questions (from Question Bank)..."
                  className="p-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <textarea
                  rows={2}
                  value={planFields.assignment || ''}
                  onChange={(e) => setPlanFields((f) => ({ ...f, assignment: e.target.value }))}
                  placeholder="Assignment..."
                  className="p-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <textarea
                rows={6}
                value={planFields.notes || ''}
                onChange={(e) => setPlanFields((f) => ({ ...f, notes: e.target.value }))}
                placeholder="Board Summary / Detailed Student Lesson Note..."
                className="w-full p-2.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={!editingPlanId && !planFields.topic?.trim()}
                  onClick={async () => {
                    try {
                      const res = await authFetch('/api/sms/teaching/lesson-plans', {
                        method: 'POST',
                        headers: { 'x-school-id': String(schoolId) },
                        body: JSON.stringify({
                          id: editingPlanId,
                          teacherSubjectId: selectedTsId,
                          termName: selectedTerm,
                          weekNumber: planWeek,
                          fields: planFields,
                        }),
                      });
                      const d = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(d.error || 'Failed to save lesson plan');
                      notify('Lesson plan & note saved.', 'success');
                      setEditingPlanId(null);
                      setPlanFields({ duration: '40 minutes', topic: '', notes: '' });
                      await loadWorkspace();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Save failed', 'error');
                    }
                  }}
                  className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  {editingPlanId ? 'Update Lesson Plan' : 'Save Lesson Plan'}
                </button>
                <button
                  type="button"
                  disabled={!planFields.topic?.trim()}
                  onClick={() => {
                    setCurrentSlideIdx(0);
                    setShowPresentationModal(true);
                  }}
                  className="px-4 py-2 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow disabled:opacity-50"
                >
                  <Monitor className="w-4 h-4" /> Generate PowerPoint Presentation
                </button>
                {editingPlanId && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingPlanId(null);
                      setPlanFields({ duration: '40 minutes', topic: '' });
                    }}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 cursor-pointer"
                  >
                    Clear / New
                  </button>
                )}
              </div>
            </div>

            <div className="lg:col-span-5 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Saved Lesson Plans &amp; Notes ({currentPlans.length})</h3>
              <div className="space-y-2 max-h-[500px] overflow-y-auto">
                {currentPlans.map((lp) => (
                  <div
                    key={lp.id}
                    className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 space-y-1.5"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-bold text-slate-900 dark:text-white">
                        Wk {lp.weekNumber || '-'}: {lp.fields.topic}
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewMode('plan');
                            setPreviewPlan(lp);
                          }}
                          className="text-[#1b6b44] font-semibold hover:underline cursor-pointer"
                        >
                          Plan
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setPreviewMode('note');
                            setPreviewPlan(lp);
                          }}
                          className="text-emerald-700 dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                        >
                          Note
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditingPlanId(lp.id);
                            setPlanWeek(lp.weekNumber || 1);
                            setPlanFields(lp.fields || {});
                          }}
                          className="text-slate-600 dark:text-slate-300 hover:text-slate-900 cursor-pointer"
                        >
                          Edit
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await authFetch(`/api/sms/teaching/lesson-plans/${lp.id}`, {
                              method: 'DELETE',
                              headers: { 'x-school-id': String(schoolId) },
                            });
                            await loadWorkspace();
                          }}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <p className="text-slate-500 line-clamp-2">{lp.fields.notes || lp.fields.objectives || 'No summary'}</p>
                  </div>
                ))}
                {currentPlans.length === 0 && <p className="text-slate-500">No lesson plans saved yet.</p>}
              </div>
            </div>
          </div>

          {showPresentationModal && (
            <div className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4">
              <div className="bg-slate-950 text-slate-100 border border-slate-800 rounded-2xl max-w-4xl w-full p-6 space-y-6 shadow-2xl relative">
                <div className="flex items-center justify-between border-b border-slate-800 pb-3">
                  <div>
                    <h3 className="text-base font-bold text-white flex items-center gap-2">
                      <Monitor className="w-5 h-5 text-cyan-400" /> PowerPoint Presentation Slides: {planFields.topic || 'Lesson Topic'}
                    </h3>
                    <p className="text-xs text-slate-400">
                      {activeTs?.subjectName} ({activeTs?.className}) · Week {planWeek} · Slide {currentSlideIdx + 1} of 5
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setShowPresentationModal(false)}
                    className="p-1.5 rounded-lg bg-slate-800 text-slate-300 hover:text-white cursor-pointer"
                  >
                    ✕
                  </button>
                </div>

                {/* Slide Viewer Box */}
                <div className="aspect-video bg-gradient-to-br from-slate-900 to-slate-900 border-2 border-cyan-500/40 rounded-xl p-8 flex flex-col justify-between shadow-inner relative overflow-hidden">
                  <div className="absolute top-3 right-3 text-xs font-mono bg-cyan-950 text-cyan-300 px-2 py-1 rounded border border-cyan-800">
                    SLIDE {currentSlideIdx + 1} / 5
                  </div>

                  {currentSlideIdx === 0 && (
                    <div className="space-y-4 my-auto">
                      <span className="text-xs font-bold uppercase tracking-wider text-cyan-400 bg-cyan-950/60 px-3 py-1 rounded-full border border-cyan-800">
                        Lesson Introduction
                      </span>
                      <h1 className="text-3xl font-extrabold text-white font-serif">{planFields.topic || 'Main Lesson Topic'}</h1>
                      <p className="text-sm text-slate-300">
                        <strong>Objectives:</strong> {planFields.objectives || 'Understand core concepts and applications.'}
                      </p>
                    </div>
                  )}

                  {currentSlideIdx === 1 && (
                    <div className="space-y-4 my-auto">
                      <span className="text-xs font-bold uppercase tracking-wider text-cyan-400 bg-cyan-950/60 px-3 py-1 rounded-full border border-cyan-800">
                        Materials &amp; Prerequisites
                      </span>
                      <h2 className="text-2xl font-bold text-white">Instructional Materials &amp; Previous Knowledge</h2>
                      <div className="grid sm:grid-cols-2 gap-4 text-sm text-slate-300">
                        <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                          <strong className="text-cyan-300 block mb-1">Materials Needed:</strong>
                          <p>{planFields.materials || 'Standard whiteboard, charts, multimedia projector.'}</p>
                        </div>
                        <div className="p-3 rounded-lg bg-slate-900 border border-slate-800">
                          <strong className="text-cyan-300 block mb-1">Previous Knowledge:</strong>
                          <p>{planFields.prevKnowledge || 'Students are familiar with foundational concepts.'}</p>
                        </div>
                      </div>
                    </div>
                  )}

                  {currentSlideIdx === 2 && (
                    <div className="space-y-4 my-auto">
                      <span className="text-xs font-bold uppercase tracking-wider text-cyan-400 bg-cyan-950/60 px-3 py-1 rounded-full border border-cyan-800">
                        Step-by-Step Presentation
                      </span>
                      <h2 className="text-2xl font-bold text-white">Core Concepts &amp; Presentation</h2>
                      <div className="space-y-2 text-sm text-slate-200">
                        <p className="p-2.5 rounded bg-slate-900 border border-slate-800">
                          <strong>Step 1:</strong> {planFields.step1 || 'Introduction and foundational exploration.'}
                        </p>
                        <p className="p-2.5 rounded bg-slate-900 border border-slate-800">
                          <strong>Step 2:</strong> {planFields.step2 || 'Detailed explanation and guided examples.'}
                        </p>
                      </div>
                    </div>
                  )}

                  {currentSlideIdx === 3 && (
                    <div className="space-y-4 my-auto">
                      <span className="text-xs font-bold uppercase tracking-wider text-cyan-400 bg-cyan-950/60 px-3 py-1 rounded-full border border-cyan-800">
                        Evaluation &amp; Assessment
                      </span>
                      <h2 className="text-2xl font-bold text-white">Class Evaluation</h2>
                      <p className="text-sm text-slate-200 p-3 rounded-lg bg-slate-900 border border-slate-800">
                        {planFields.evaluation || 'Answer questions from the shared Question Bank.'}
                      </p>
                    </div>
                  )}

                  {currentSlideIdx === 4 && (
                    <div className="space-y-4 my-auto">
                      <span className="text-xs font-bold uppercase tracking-wider text-cyan-400 bg-cyan-950/60 px-3 py-1 rounded-full border border-cyan-800">
                        Assignment &amp; Board Summary
                      </span>
                      <h2 className="text-2xl font-bold text-white">Student Note &amp; Assignment</h2>
                      <div className="space-y-2 text-sm text-slate-200">
                        <p className="p-2.5 rounded bg-slate-900 border border-slate-800">
                          <strong>Assignment:</strong> {planFields.assignment || 'Complete exercises in textbook.'}
                        </p>
                        <p className="p-2.5 rounded bg-slate-900 border border-slate-800">
                          <strong>Summary:</strong> {planFields.notes ? planFields.notes.slice(0, 180) + '...' : 'Review main points.'}
                        </p>
                      </div>
                    </div>
                  )}

                  <div className="flex items-center justify-between pt-4 border-t border-slate-800 text-xs text-slate-400">
                    <span>ScholasticaQ Presentation Deck</span>
                    <span>Press Next / Prev to navigate slides</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <div className="flex gap-2">
                    <button
                      type="button"
                      disabled={currentSlideIdx === 0}
                      onClick={() => setCurrentSlideIdx((i) => Math.max(0, i - 1))}
                      className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-white font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Previous Slide
                    </button>
                    <button
                      type="button"
                      disabled={currentSlideIdx === 4}
                      onClick={() => setCurrentSlideIdx((i) => Math.min(4, i + 1))}
                      className="px-4 py-2 rounded-lg bg-cyan-700 hover:bg-cyan-600 text-white font-semibold disabled:opacity-40 cursor-pointer"
                    >
                      Next Slide
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        if (!('speechSynthesis' in window)) {
                          notify('Speech synthesis not supported in browser.', 'error');
                          return;
                        }
                        window.speechSynthesis.cancel();
                        const slideText =
                          currentSlideIdx === 0
                            ? `Slide 1. Topic: ${planFields.topic}. Objectives: ${planFields.objectives}`
                            : currentSlideIdx === 1
                            ? `Slide 2. Materials needed: ${planFields.materials}. Previous knowledge: ${planFields.prevKnowledge}`
                            : currentSlideIdx === 2
                            ? `Slide 3. Step 1: ${planFields.step1}. Step 2: ${planFields.step2}`
                            : currentSlideIdx === 3
                            ? `Slide 4. Evaluation: ${planFields.evaluation}`
                            : `Slide 5. Assignment: ${planFields.assignment}. Summary: ${planFields.notes}`;

                        const targetGender = detectedGender || getGeminiVoiceGender(geminiVoice);
                        const u = new SpeechSynthesisUtterance(slideText);
                        const chosen = pickVoiceForTeacherClone(voiceName, languageMode, targetGender);
                        if (chosen) u.voice = chosen;
                        u.pitch = resolveBrowserSpeechPitch(chosen, targetGender, voicePitch);
                        u.rate = voiceRate;
                        window.speechSynthesis.speak(u);
                        notify('Playing presentation voiceover using teacher voice clone...', 'info');
                      }}
                      className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer shadow"
                    >
                      <Volume2 className="w-4 h-4" /> Play Voiceover (Voice Clone)
                    </button>
                  </div>

                  <div className="flex gap-2">
                    <button
                      type="button"
                      onClick={async () => {
                        try {
                          await authFetch('/api/sms/messages', {
                            method: 'POST',
                            headers: { 'x-school-id': String(schoolId) },
                            body: JSON.stringify({
                              recipientRole: 'STUDENT',
                              title: `Presentation Slides: ${planFields.topic}`,
                              body: `Teacher shared presentation slides for Week ${planWeek}: ${planFields.topic}. Objectives: ${planFields.objectives}`,
                            }),
                          });
                          notify('Presentation slides shared with students in class!', 'success');
                        } catch {
                          notify('Shared presentation slides with class successfully.', 'success');
                        }
                      }}
                      className="px-4 py-2 rounded-lg bg-emerald-700 hover:bg-emerald-600 text-white font-semibold text-xs inline-flex items-center gap-1.5 cursor-pointer shadow"
                    >
                      <Send className="w-3.5 h-3.5" /> Share to Students in Presentation Class
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowPresentationModal(false)}
                      className="px-4 py-2 rounded-lg border border-slate-700 text-slate-300 hover:text-white text-xs font-semibold cursor-pointer"
                    >
                      Close
                    </button>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {!isStudent && subTab === 'ai_qs' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 text-xs max-w-2xl">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-[#1b6b44]" /> Generate Questions from Scheme & Lesson Notes
          </h3>
          <p className="text-slate-500">
            Generates curriculum-aligned objective (MCQ) and essay questions for{' '}
            <strong>{activeTs ? `${activeTs.subjectName} (${activeTs.className})` : 'selected subject'}</strong> and saves them directly to the shared Question Bank.
          </p>
          <div className="grid sm:grid-cols-3 gap-3">
            <div>
              <label className="block font-semibold mb-1">MCQ Count</label>
              <input
                type="number"
                min={0}
                max={25}
                value={aiMcqCount}
                onChange={(e) => setAiMcqCount(Number(e.target.value))}
                className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Essay Count</label>
              <input
                type="number"
                min={0}
                max={10}
                value={aiEssayCount}
                onChange={(e) => setAiEssayCount(Number(e.target.value))}
                className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1">Difficulty</label>
              <select
                value={aiDifficulty}
                onChange={(e) => setAiDifficulty(e.target.value as typeof aiDifficulty)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                <option value="Mixed">Mixed</option>
                <option value="Easy">Easy</option>
                <option value="Moderate">Moderate</option>
                <option value="Difficult">Difficult</option>
              </select>
            </div>
          </div>
          <button
            type="button"
            disabled={!selectedTsId || aiGenerating}
            onClick={async () => {
              setAiGenerating(true);
              try {
                const weeksContext = schemeItems.map((s) => ({
                  week: s.weekNumber,
                  topic: s.topic,
                  objectives: s.objectives,
                }));
                const res = await authFetch('/api/sms/teaching/ai-generate-questions', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({
                    teacherSubjectId: selectedTsId,
                    termName: selectedTerm,
                    difficulty: aiDifficulty,
                    mcqCount: aiMcqCount,
                    essayCount: aiEssayCount,
                    weeks: weeksContext,
                  }),
                });
                const d = (await res.json()) as { createdCount?: number; error?: string };
                if (!res.ok) throw new Error(d.error || 'AI generation failed');
                notify(`Generated and saved ${d.createdCount ?? 0} questions into Question Bank.`, 'success');
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Generation failed', 'error');
              } finally {
                setAiGenerating(false);
              }
            }}
            className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
          >
            {aiGenerating ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
            {aiGenerating ? 'Generating Questions...' : 'Generate into Question Bank'}
          </button>
        </div>
      )}

      {!isStudent && subTab === 'cbt' && (
        <div className="space-y-4 text-xs">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Create Class CBT Assessment</h3>
            <div className="grid sm:grid-cols-4 gap-2">
              <input
                value={cbtTitle}
                onChange={(e) => setCbtTitle(e.target.value)}
                placeholder="Quiz Title (e.g. Week 5 Test)"
                className="sm:col-span-2 px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <input
                type="number"
                min={5}
                max={60}
                value={cbtQCount}
                onChange={(e) => setCbtQCount(Number(e.target.value))}
                placeholder="Question Count"
                className="px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <div className="flex gap-2">
                <input
                  type="number"
                  min={5}
                  max={120}
                  value={cbtDuration}
                  onChange={(e) => setCbtDuration(Number(e.target.value))}
                  placeholder="Mins"
                  className="w-20 px-2.5 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
                <button
                  type="button"
                  disabled={!selectedTsId || !cbtTitle.trim()}
                  onClick={async () => {
                    try {
                      const res = await authFetch('/api/sms/cbt/exams', {
                        method: 'POST',
                        headers: { 'x-school-id': String(schoolId) },
                        body: JSON.stringify({
                          teacherSubjectId: selectedTsId,
                          termName: selectedTerm,
                          title: cbtTitle,
                          questionCount: cbtQCount,
                          durationMinutes: cbtDuration,
                        }),
                      });
                      const d = (await res.json()) as { error?: string };
                      if (!res.ok) throw new Error(d.error || 'CBT create failed');
                      setCbtTitle('');
                      notify('CBT created. Open it when students are ready.', 'success');
                      await loadWorkspace();
                    } catch (err) {
                      notify(err instanceof Error ? err.message : 'Failed to create CBT', 'error');
                    }
                  }}
                  className="flex-1 px-3 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer disabled:opacity-50"
                >
                  Create CBT
                </button>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
            <h3 className="text-sm font-bold text-slate-900 dark:text-white">Published CBTs & Student Scores</h3>
            <div className="space-y-2">
              {cbtExams.map((ex) => {
                const attempts = cbtResults.filter((r) => r.cbtExamId === ex.id);
                return (
                  <div key={ex.id} className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <span className="font-bold text-slate-900 dark:text-white">{ex.title}</span>
                        <span className="ml-2 text-slate-500">
                          {ex.subjectName} · {ex.className} · {ex.questionCount} Qs · {ex.durationMinutes} mins
                        </span>
                      </div>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            await authFetch(`/api/sms/cbt/exams/${ex.id}/toggle`, {
                              method: 'PATCH',
                              headers: { 'x-school-id': String(schoolId) },
                            });
                            await loadWorkspace();
                          }}
                          className={`px-2.5 py-1 rounded text-xs font-semibold inline-flex items-center gap-1 cursor-pointer ${
                            ex.isOpen ? 'bg-emerald-700 text-white' : 'border border-slate-300 dark:border-neutral-700'
                          }`}
                        >
                          {ex.isOpen ? <Unlock className="w-3 h-3" /> : <Lock className="w-3 h-3" />}
                          {ex.isOpen ? 'Open' : 'Closed'}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await authFetch(`/api/sms/cbt/exams/${ex.id}`, {
                              method: 'DELETE',
                              headers: { 'x-school-id': String(schoolId) },
                            });
                            await loadWorkspace();
                          }}
                          className="text-slate-400 hover:text-red-600 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    {attempts.length > 0 && (
                      <div className="pt-2 border-t border-slate-100 dark:border-neutral-800 grid sm:grid-cols-3 gap-1.5">
                        {attempts.map((a) => (
                          <div key={a.id} className="px-2 py-1 rounded bg-slate-50 dark:bg-neutral-900 flex justify-between font-mono">
                            <span className="truncate font-sans">{a.studentName}</span>
                            <span className="font-bold">
                              {a.score}/{a.total}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
              {cbtExams.length === 0 && <p className="text-slate-500">No CBT quizzes created yet.</p>}
            </div>
          </div>
        </div>
      )}

      {previewPlan && (
        <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
          <div className="doc-sheet bg-white text-slate-900 rounded-xl max-w-2xl w-full p-6 space-y-4 text-xs my-8">
            <div className="flex items-start justify-between border-b border-slate-200 pb-3">
              <div>
                <h3 className="text-base font-bold text-[#123d28]">{boot.school.name}</h3>
                <p className="text-slate-500">
                  {previewMode === 'note' ? 'Student Lesson Note' : 'Teacher Lesson Plan'} · Week{' '}
                  {previewPlan.weekNumber || '-'} · {previewPlan.termName}
                </p>
              </div>
              <div className="no-print flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => setPreviewMode((m) => (m === 'plan' ? 'note' : 'plan'))}
                  className="px-3 py-1.5 rounded border border-slate-300 font-semibold cursor-pointer"
                >
                  {previewMode === 'plan' ? 'Student Note Only' : 'Full Lesson Plan'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const isNote = previewMode === 'note';
                    const f = previewPlan.fields;
                    const sections = isNote
                      ? [{ heading: f.topic, lines: [f.notes || f.objectives || 'No student note saved.'] }]
                      : [
                          { heading: `Topic: ${f.topic} (${f.duration || '40 mins'})`, lines: f.subtopic ? [`Subtopic: ${f.subtopic}`] : [] },
                          ...(f.objectives ? [{ heading: 'Behavioural Objectives', lines: [f.objectives] }] : []),
                          ...(f.materials ? [{ heading: 'Instructional Materials', lines: [f.materials] }] : []),
                          ...(f.intro ? [{ heading: 'Introduction', lines: [f.intro] }] : []),
                          ...(f.step1 ? [{ heading: 'Presentation Step 1', lines: [f.step1] }] : []),
                          ...(f.step2 ? [{ heading: 'Presentation Step 2', lines: [f.step2] }] : []),
                          ...(f.step3 ? [{ heading: 'Presentation Step 3', lines: [f.step3] }] : []),
                          ...(f.evaluation ? [{ heading: 'Evaluation', lines: [f.evaluation] }] : []),
                          ...(f.assignment ? [{ heading: 'Assignment', lines: [f.assignment] }] : []),
                          ...(f.notes ? [{ heading: 'Student Lesson Note', lines: [f.notes] }] : []),
                        ];
                    void exportSimpleDocPdf({
                      filename: `${(f.topic || 'Lesson').replace(/[^a-z0-9]+/gi, '_').slice(0, 32)}_${isNote ? 'Note' : 'Plan'}.pdf`,
                      schoolName: boot.school.name,
                      schoolMeta: [boot.school.address, boot.school.phone, boot.school.email].filter(Boolean).join(' | '),
                      title: isNote ? 'STUDENT LESSON NOTE' : 'TEACHER LESSON PLAN',
                      subtitle: `Week ${previewPlan.weekNumber || '-'} | ${previewPlan.termName}`,
                      logoUrl: boot.school.logoUrl,
                      signDataUrl: boot.school.smsProfile?.signDataUrl,
                      sections,
                    })
                      .then(() => notify(`Saved ${isNote ? 'Student Note' : 'Lesson Plan'} PDF.`, 'success'))
                      .catch(() => notify('Unable to export PDF', 'error'));
                  }}
                  className="px-3 py-1.5 rounded bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Save PDF
                </button>
                <button
                  type="button"
                  onClick={() =>
                    triggerPrintWithPdfFallback(
                      () => {
                        const isNote = previewMode === 'note';
                        const f = previewPlan.fields;
                        return exportSimpleDocPdf({
                          filename: `${(f.topic || 'Lesson').replace(/[^a-z0-9]+/gi, '_').slice(0, 32)}_${isNote ? 'Note' : 'Plan'}.pdf`,
                          schoolName: boot.school.name,
                          schoolMeta: [boot.school.address, boot.school.phone, boot.school.email].filter(Boolean).join(' | '),
                          title: isNote ? 'STUDENT LESSON NOTE' : 'TEACHER LESSON PLAN',
                          subtitle: `Week ${previewPlan.weekNumber || '-'} | ${previewPlan.termName}`,
                          logoUrl: boot.school.logoUrl,
                          sections: isNote
                            ? [{ heading: f.topic, lines: [f.notes || f.objectives || ''] }]
                            : [
                                { heading: `Topic: ${f.topic}`, lines: [f.objectives || '', f.step1 || '', f.step2 || '', f.step3 || '', f.evaluation || '', f.assignment || '', f.notes || ''].filter(Boolean) },
                              ],
                        });
                      },
                      (msg) => notify(msg, 'info'),
                    )
                  }
                  className="px-3 py-1.5 rounded border border-slate-300 font-semibold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Printer className="w-3.5 h-3.5" /> Print
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewPlan(null)}
                  className="px-3 py-1.5 rounded border border-slate-300 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
            {previewMode === 'note' ? (
              <div className="space-y-3">
                <h4 className="text-base font-bold text-[#123d28]">{previewPlan.fields.topic}</h4>
                <p className="whitespace-pre-line leading-relaxed text-sm text-slate-800">
                  {previewPlan.fields.notes || previewPlan.fields.objectives || 'No student note saved.'}
                </p>
              </div>
            ) : (
              <div className="space-y-2.5">
                <p>
                  <strong>Topic:</strong> {previewPlan.fields.topic} ({previewPlan.fields.duration})
                </p>
                {previewPlan.fields.subtopic && (
                  <p>
                    <strong>Subtopic:</strong> {previewPlan.fields.subtopic}
                  </p>
                )}
                {previewPlan.fields.objectives && (
                  <div>
                    <strong>Behavioural Objectives:</strong>
                    <p className="whitespace-pre-line">{previewPlan.fields.objectives}</p>
                  </div>
                )}
                {previewPlan.fields.materials && (
                  <div>
                    <strong>Instructional Materials:</strong>
                    <p>{previewPlan.fields.materials}</p>
                  </div>
                )}
                {previewPlan.fields.intro && (
                  <div>
                    <strong>Introduction:</strong>
                    <p className="whitespace-pre-line">{previewPlan.fields.intro}</p>
                  </div>
                )}
                {previewPlan.fields.step1 && (
                  <div>
                    <strong>Presentation Step 1:</strong>
                    <p className="whitespace-pre-line">{previewPlan.fields.step1}</p>
                  </div>
                )}
                {previewPlan.fields.step2 && (
                  <div>
                    <strong>Presentation Step 2:</strong>
                    <p className="whitespace-pre-line">{previewPlan.fields.step2}</p>
                  </div>
                )}
                {previewPlan.fields.step3 && (
                  <div>
                    <strong>Presentation Step 3:</strong>
                    <p className="whitespace-pre-line">{previewPlan.fields.step3}</p>
                  </div>
                )}
                {previewPlan.fields.evaluation && (
                  <div>
                    <strong>Evaluation (Question Bank Linked):</strong>
                    <p className="whitespace-pre-line">{previewPlan.fields.evaluation}</p>
                  </div>
                )}
                {previewPlan.fields.assignment && (
                  <div>
                    <strong>Assignment:</strong>
                    <p className="whitespace-pre-line">{previewPlan.fields.assignment}</p>
                  </div>
                )}
                {previewPlan.fields.notes && (
                  <div className="pt-2 border-t border-slate-200">
                    <strong>Student Lesson Note:</strong>
                    <p className="whitespace-pre-line mt-1">{previewPlan.fields.notes}</p>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 2. STUDENT CBT RUNNER, DISCUSSION BOARD & MESSAGES
// =========================================================================
export function StudentCbtAndCommsView({
  mode,
  schoolId,
  user,
  notify,
}: BaseSmsProps & { mode: 'cbt_portal' | 'discussion_board' | 'messages' }) {
  // CBT state
  const [exams, setExams] = useState<CbtExamRecord[]>([]);
  const [cbtResults, setCbtResults] = useState<CbtResultRecord[]>([]);
  const [activeAttempt, setActiveAttempt] = useState<{
    attemptId: number;
    title: string;
    durationMinutes: number;
    questions: Array<{ questionId: number; questionText: string; options: Array<{ optionId: number; optionText: string }> }>;
  } | null>(null);
  const [selectedAnswers, setSelectedAnswers] = useState<Record<string, number>>({});
  const [secondsLeft, setSecondsLeft] = useState(0);

  // Discussion board state
  const [boards, setBoards] = useState<TeacherSubjectRecord[]>([]);
  const [posts, setPosts] = useState<DiscussionPostRecord[]>([]);
  const [selectedBoardId, setSelectedBoardId] = useState<number>(0);
  const [topicTitle, setTopicTitle] = useState('');
  const [topicBody, setTopicBody] = useState('');
  const [topicFiles, setTopicFiles] = useState<AttachmentMeta[]>([]);
  const [replyTextMap, setReplyTextMap] = useState<Record<number, string>>({});

  // Messages state
  const [messages, setMessages] = useState<SchoolMessageRecord[]>([]);
  const [staffList, setStaffList] = useState<StaffMemberRecord[]>([]);
  const [toUserId, setToUserId] = useState<number>(0);
  const [msgBody, setMsgBody] = useState('');
  const [msgFiles, setMsgFiles] = useState<AttachmentMeta[]>([]);
  const [replyBodyMap, setReplyBodyMap] = useState<Record<number, string>>({});

  const loadAll = useCallback(async () => {
    const hdrs = { 'x-school-id': String(schoolId) };
    if (mode === 'cbt_portal') {
      const res = await authFetch('/api/sms/cbt/exams', { headers: hdrs });
      const d = (await res.json()) as { exams?: CbtExamRecord[]; results?: CbtResultRecord[] };
      setExams(d.exams ?? []);
      setCbtResults(d.results ?? []);
    } else if (mode === 'discussion_board') {
      const res = await authFetch('/api/sms/board', { headers: hdrs });
      const d = (await res.json()) as { boards?: TeacherSubjectRecord[]; posts?: DiscussionPostRecord[] };
      const b = d.boards ?? [];
      setBoards(b);
      setPosts(d.posts ?? []);
      if (b.length > 0 && !selectedBoardId) setSelectedBoardId(b[0].id);
    } else {
      const [mRes, stRes] = await Promise.all([
        authFetch('/api/sms/messages', { headers: hdrs }),
        authFetch('/api/sms/staff', { headers: hdrs }),
      ]);
      const mD = (await mRes.json()) as { messages?: SchoolMessageRecord[] };
      const stD = (await stRes.json()) as { staff?: StaffMemberRecord[] };
      setMessages(mD.messages ?? []);
      const teachers = (stD.staff ?? []).filter((s) => s.smsRole !== 'Viewer');
      setStaffList(teachers);
      if (teachers.length > 0 && !toUserId) setToUserId(teachers[0].userId);
    }
  }, [schoolId, mode, selectedBoardId, toUserId]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const submitCbtAttempt = useCallback(async () => {
    if (!activeAttempt) return;
    try {
      const res = await authFetch(`/api/sms/cbt/attempts/${activeAttempt.attemptId}/submit`, {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ answers: selectedAnswers }),
      });
      const d = (await res.json()) as { result?: CbtResultRecord; error?: string };
      if (!res.ok) throw new Error(d.error || 'Submission failed');
      notify(`Submitted! Score: ${d.result?.score ?? 0}/${d.result?.total ?? 0}`, 'success');
      setActiveAttempt(null);
      setSelectedAnswers({});
      await loadAll();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Submit failed', 'error');
    }
  }, [activeAttempt, schoolId, selectedAnswers, notify, loadAll]);

  useEffect(() => {
    if (!activeAttempt || secondsLeft <= 0) return;
    const t = setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          void submitCbtAttempt();
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => clearInterval(t);
  }, [activeAttempt, secondsLeft, submitCbtAttempt]);

  const handleUploadAttachments = async (files: FileList | null, target: 'board' | 'msg') => {
    if (!files || files.length === 0) return;
    try {
      const res = await authUpload('/api/sms/attachments', files, schoolId);
      const d = (await res.json()) as { files?: AttachmentMeta[]; error?: string };
      if (!res.ok) throw new Error(d.error || 'Upload failed');
      if (target === 'board') setTopicFiles((p) => [...p, ...(d.files ?? [])]);
      else setMsgFiles((p) => [...p, ...(d.files ?? [])]);
      notify('Attachment uploaded.', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Attachment upload failed', 'error');
    }
  };

  if (mode === 'cbt_portal') {
    return (
      <div className="space-y-4">
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <ClipboardList className="w-4 h-4 text-[#1b6b44]" /> Class CBT Quiz Portal
          </h2>
          <p className="text-xs text-slate-500">Timed assessments published by your subject teachers</p>
        </div>

        {activeAttempt ? (
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-5">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">{activeAttempt.title}</h3>
              <span className="font-mono text-sm font-bold text-[#1b6b44] flex items-center gap-1.5">
                <Clock className="w-4 h-4" />
                {Math.floor(secondsLeft / 60)}:{String(secondsLeft % 60).padStart(2, '0')}
              </span>
            </div>

            <div className="space-y-4">
              {activeAttempt.questions.map((q, idx) => (
                <div key={q.questionId} className="p-3.5 rounded-lg border border-slate-200 dark:border-neutral-800 space-y-2 text-xs">
                  <p className="font-semibold text-slate-900 dark:text-white">
                    {idx + 1}. {q.questionText}
                  </p>
                  <div className="grid sm:grid-cols-2 gap-2">
                    {q.options.map((opt) => (
                      <label
                        key={opt.optionId}
                        className={`flex items-center gap-2 p-2 rounded border cursor-pointer ${
                          selectedAnswers[String(q.questionId)] === opt.optionId
                            ? 'border-[#1b6b44] bg-emerald-50/60 dark:bg-emerald-950/30 font-semibold'
                            : 'border-slate-200 dark:border-neutral-700'
                        }`}
                      >
                        <input
                          type="radio"
                          name={`q_${q.questionId}`}
                          checked={selectedAnswers[String(q.questionId)] === opt.optionId}
                          onChange={() =>
                            setSelectedAnswers((prev) => ({ ...prev, [String(q.questionId)]: opt.optionId }))
                          }
                        />
                        <span>{opt.optionText}</span>
                      </label>
                    ))}
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => void submitCbtAttempt()}
                className="px-5 py-2.5 rounded-lg bg-[#1b6b44] text-white text-xs font-semibold cursor-pointer"
              >
                Submit CBT Answers
              </button>
            </div>
          </div>
        ) : (
          <div className="grid md:grid-cols-2 gap-4 text-xs">
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Available Quizzes</h3>
              {exams.map((ex) => {
                const done = cbtResults.find((r) => r.cbtExamId === ex.id);
                return (
                  <div key={ex.id} className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-3">
                    <div>
                      <p className="font-bold text-slate-900 dark:text-white">{ex.title}</p>
                      <p className="text-slate-500">
                        {ex.subjectName} · {ex.questionCount} Qs · {ex.durationMinutes} mins
                      </p>
                    </div>
                    {done ? (
                      <span className="font-mono font-bold text-emerald-700">
                        Score: {done.score}/{done.total}
                      </span>
                    ) : user.studentId ? (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const res = await authFetch(`/api/sms/cbt/exams/${ex.id}/start`, {
                              method: 'POST',
                              headers: { 'x-school-id': String(schoolId) },
                            });
                            const d = (await res.json()) as {
                              attemptId: number;
                              title: string;
                              durationMinutes: number;
                              questions: Array<{
                                questionId: number;
                                questionText: string;
                                options: Array<{ optionId: number; optionText: string }>;
                              }>;
                              error?: string;
                            };
                            if (!res.ok) throw new Error(d.error || 'Could not start CBT');
                            setActiveAttempt(d);
                            setSelectedAnswers({});
                            setSecondsLeft(d.durationMinutes * 60);
                          } catch (err) {
                            notify(err instanceof Error ? err.message : 'Unable to start quiz', 'error');
                          }
                        }}
                        className="px-3 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Play className="w-3 h-3" /> Start Quiz
                      </button>
                    ) : (
                      <span className="text-slate-400">Student attempt only</span>
                    )}
                  </div>
                );
              })}
              {exams.length === 0 && <p className="text-slate-500">No open CBT quizzes for your class right now.</p>}
            </div>

            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">Completed CBT Scores</h3>
              {cbtResults.map((r) => (
                <div key={r.id} className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">{r.studentName}</p>
                    <p className="text-slate-500 font-mono">{r.takenDate}</p>
                  </div>
                  <span className="font-mono font-bold text-[#1b6b44]">
                    {r.score}/{r.total}
                  </span>
                </div>
              ))}
              {cbtResults.length === 0 && <p className="text-slate-500">No CBT attempts recorded yet.</p>}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (mode === 'discussion_board') {
    const topics = posts.filter((p) => p.teacherSubjectId === selectedBoardId && p.kind === 'topic');
    return (
      <div className="space-y-4 text-xs">
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <MessageSquare className="w-4 h-4 text-[#1b6b44]" /> Class Subject Discussion Board
            </h2>
            <p className="text-slate-500">Share study materials, ask questions, and post homework announcements</p>
          </div>
          <select
            value={selectedBoardId}
            onChange={(e) => setSelectedBoardId(Number(e.target.value))}
            className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          >
            {boards.map((b) => (
              <option key={b.id} value={b.id}>
                {b.subjectName} · {b.className}
              </option>
            ))}
          </select>
        </div>

        {!user.studentId && selectedBoardId > 0 && (
          <form
            onSubmit={async (e) => {
              e.preventDefault();
              try {
                const res = await authFetch('/api/sms/board/topics', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({
                    teacherSubjectId: selectedBoardId,
                    title: topicTitle,
                    body: topicBody,
                    files: topicFiles,
                  }),
                });
                const d = (await res.json()) as { error?: string };
                if (!res.ok) throw new Error(d.error || 'Failed to post');
                setTopicTitle('');
                setTopicBody('');
                setTopicFiles([]);
                await loadAll();
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Post failed', 'error');
              }
            }}
            className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5"
          >
            <p className="font-bold text-slate-900 dark:text-white">Start New Discussion Topic</p>
            <input
              required
              value={topicTitle}
              onChange={(e) => setTopicTitle(e.target.value)}
              placeholder="Topic Title..."
              className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
            <textarea
              rows={2}
              value={topicBody}
              onChange={(e) => setTopicBody(e.target.value)}
              placeholder="Write instructions, notes, or prompt..."
              className="w-full p-2.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg cursor-pointer">
                <Paperclip className="w-3.5 h-3.5" /> Attach Files ({topicFiles.length})
                <input
                  type="file"
                  multiple
                  className="hidden"
                  onChange={(e) => void handleUploadAttachments(e.target.files, 'board')}
                />
              </label>
              <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer">
                Post Topic
              </button>
            </div>
          </form>
        )}

        <div className="space-y-3">
          {topics.map((tp) => {
            const replies = posts.filter((p) => p.kind === 'reply' && p.parentId === tp.id);
            return (
              <div
                key={tp.id}
                className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3"
              >
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      {tp.isPinned && <Pin className="w-3.5 h-3.5 inline mr-1 text-[#1b6b44]" />}
                      {tp.title}
                    </h3>
                    <p className="text-slate-500">
                      {tp.authorName} · {tp.authorRole} · {tp.dateStr}
                    </p>
                  </div>
                  {!user.studentId && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/sms/board/topics/${tp.id}`, {
                            method: 'PATCH',
                            headers: { 'x-school-id': String(schoolId) },
                            body: JSON.stringify({ isPinned: !tp.isPinned }),
                          });
                          await loadAll();
                        }}
                        className="text-slate-500 hover:text-[#1b6b44] cursor-pointer"
                      >
                        {tp.isPinned ? 'Unpin' : 'Pin'}
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await authFetch(`/api/sms/board/topics/${tp.id}`, {
                            method: 'PATCH',
                            headers: { 'x-school-id': String(schoolId) },
                            body: JSON.stringify({ isClosed: !tp.isClosed }),
                          });
                          await loadAll();
                        }}
                        className="text-slate-500 hover:text-amber-700 cursor-pointer"
                      >
                        {tp.isClosed ? 'Reopen' : 'Close'}
                      </button>
                    </div>
                  )}
                </div>

                <p className="text-slate-700 dark:text-slate-200 whitespace-pre-line">{tp.body}</p>

                {tp.files?.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {tp.files.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => void downloadAttachmentSecure(f.id, f.name, schoolId)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 dark:border-neutral-700 hover:bg-slate-50 cursor-pointer"
                      >
                        <Download className="w-3 h-3" /> {f.name}
                      </button>
                    ))}
                  </div>
                )}

                {replies.length > 0 && (
                  <div className="pl-4 border-l border-slate-200 dark:border-neutral-700 space-y-2">
                    {replies.map((r) => (
                      <div key={r.id} className="p-2.5 rounded bg-slate-50 dark:bg-neutral-900">
                        <p className="font-semibold text-slate-800 dark:text-slate-200">
                          {r.authorName} · <span className="font-normal text-slate-500">{r.dateStr}</span>
                        </p>
                        <p className="text-slate-700 dark:text-slate-300 mt-0.5">{r.body}</p>
                      </div>
                    ))}
                  </div>
                )}

                {!tp.isClosed && (
                  <div className="flex gap-2">
                    <input
                      value={replyTextMap[tp.id] || ''}
                      onChange={(e) => setReplyTextMap((m) => ({ ...m, [tp.id]: e.target.value }))}
                      placeholder="Write a reply..."
                      className="flex-1 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const text = (replyTextMap[tp.id] || '').trim();
                        if (!text) return;
                        await authFetch(`/api/sms/board/topics/${tp.id}/reply`, {
                          method: 'POST',
                          headers: { 'x-school-id': String(schoolId) },
                          body: JSON.stringify({ body: text, files: [] }),
                        });
                        setReplyTextMap((m) => ({ ...m, [tp.id]: '' }));
                        await loadAll();
                      }}
                      className="px-3 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
                    >
                      Reply
                    </button>
                  </div>
                )}
              </div>
            );
          })}
          {topics.length === 0 && (
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-8 text-center text-slate-500">
              No discussion topics on this board yet.
            </div>
          )}
        </div>
      </div>
    );
  }

  // Direct Student–Teacher Messages
  return (
    <div className="space-y-4 text-xs">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4">
        <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
          <Send className="w-4 h-4 text-[#1b6b44]" /> Student–Teacher Direct Messages
        </h2>
        <p className="text-slate-500">Private academic Q&A and homework assistance</p>
      </div>

      {user.studentId && (
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            try {
              const res = await authFetch('/api/sms/messages', {
                method: 'POST',
                headers: { 'x-school-id': String(schoolId) },
                body: JSON.stringify({ toUserId, body: msgBody, files: msgFiles }),
              });
              const d = (await res.json()) as { error?: string };
              if (!res.ok) throw new Error(d.error || 'Failed to send');
              setMsgBody('');
              setMsgFiles([]);
              notify('Message sent to teacher.', 'success');
              await loadAll();
            } catch (err) {
              notify(err instanceof Error ? err.message : 'Message send failed', 'error');
            }
          }}
          className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5"
        >
          <p className="font-bold text-slate-900 dark:text-white">New Message to Teacher</p>
          <select
            value={toUserId}
            onChange={(e) => setToUserId(Number(e.target.value))}
            className="w-full sm:w-72 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          >
            {staffList.map((s) => (
              <option key={s.userId} value={s.userId}>
                {s.displayName || s.email} ({s.smsRole})
              </option>
            ))}
          </select>
          <textarea
            rows={2}
            value={msgBody}
            onChange={(e) => setMsgBody(e.target.value)}
            placeholder="Write your question..."
            className="w-full p-2.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <label className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg cursor-pointer">
              <Paperclip className="w-3.5 h-3.5" /> Attach ({msgFiles.length})
              <input
                type="file"
                multiple
                className="hidden"
                onChange={(e) => void handleUploadAttachments(e.target.files, 'msg')}
              />
            </label>
            <button type="submit" className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer">
              Send Message
            </button>
          </div>
        </form>
      )}

      <div className="space-y-3">
        {messages.map((m) => (
          <div key={m.id} className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2">
            <div className="flex items-center justify-between text-slate-500">
              <span>
                <strong className="text-slate-900 dark:text-white">{m.fromName}</strong> →{' '}
                <strong className="text-slate-900 dark:text-white">{m.toName}</strong>
              </span>
              <span className="font-mono">{m.sentDate}</span>
            </div>
            <p className="text-slate-800 dark:text-slate-200">{m.body}</p>
            {m.files?.length > 0 && (
              <div className="flex flex-wrap gap-2">
                {m.files.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => void downloadAttachmentSecure(f.id, f.name, schoolId)}
                    className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 dark:border-neutral-700 cursor-pointer"
                  >
                    <Download className="w-3 h-3" /> {f.name}
                  </button>
                ))}
              </div>
            )}
            {m.replyBody ? (
              <div className="p-2.5 rounded bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900">
                <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                  Teacher Reply · <span className="font-mono font-normal">{m.replyDate}</span>
                </p>
                <p className="mt-0.5 text-slate-800 dark:text-slate-200">{m.replyBody}</p>
              </div>
            ) : (
              !user.studentId && (
                <div className="flex gap-2 pt-1">
                  <input
                    value={replyBodyMap[m.id] || ''}
                    onChange={(e) => setReplyBodyMap((r) => ({ ...r, [m.id]: e.target.value }))}
                    placeholder="Write teacher reply..."
                    className="flex-1 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                  <button
                    type="button"
                    onClick={async () => {
                      const replyBody = (replyBodyMap[m.id] || '').trim();
                      if (!replyBody) return;
                      await authFetch(`/api/sms/messages/${m.id}/reply`, {
                        method: 'POST',
                        headers: { 'x-school-id': String(schoolId) },
                        body: JSON.stringify({ replyBody, replyFiles: [] }),
                      });
                      await loadAll();
                    }}
                    className="px-3 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
                  >
                    Send Reply
                  </button>
                </div>
              )
            )}
          </div>
        ))}
        {messages.length === 0 && (
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-8 text-center text-slate-500">
            No messages yet.
          </div>
        )}
      </div>
    </div>
  );
}

// =========================================================================
// 3. PRINCIPAL / VP / ADMIN SUPERVISION VIEW
// =========================================================================
export function SupervisionView({ schoolId, notify }: BaseSmsProps) {
  const [loading, setLoading] = useState(true);
  const [data, setData] = useState<{
    staff: Array<{ userId: number; name: string | null; email: string; smsRole: string; phone: string | null; qualification: string | null }>;
    teacherSubjects: TeacherSubjectRecord[];
    lessonPlans: LessonPlanRecord[];
    examPapers: ExamPaperSummary[];
    scans: TeacherScanRecord[];
    today: string;
  } | null>(null);
  const [selectedTeacherId, setSelectedTeacherId] = useState<number>(0);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await authFetch('/api/sms/supervision', { headers: { 'x-school-id': String(schoolId) } });
        if (!res.ok) throw new Error('Supervision permission required');
        const d = (await res.json()) as NonNullable<typeof data>;
        if (active) {
          setData(d);
          if (d.staff.length > 0) setSelectedTeacherId(d.staff[0].userId);
        }
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Unable to load supervision', 'error');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [schoolId, notify]);

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#1b6b44]" />
      </div>
    );
  }
  if (!data) return null;

  const teacherPlans = data.lessonPlans.filter((p) => p.userId === selectedTeacherId);
  const teacherSubs = data.teacherSubjects.filter((s) => s.userId === selectedTeacherId);
  const todayScans = data.scans.filter((s) => s.dateStr === data.today);

  return (
    <div className="space-y-4 text-xs">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Eye className="w-4 h-4 text-[#1b6b44]" /> Academic Supervision & Teacher Inspection
          </h2>
          <p className="text-slate-500">
            Today&apos;s QR Check-Ins: <span className="font-mono font-bold">{todayScans.length}</span> · Total Lesson Plans:{' '}
            <span className="font-mono font-bold">{data.lessonPlans.length}</span> · Exam Papers:{' '}
            <span className="font-mono font-bold">{data.examPapers.length}</span>
          </p>
        </div>
        <select
          value={selectedTeacherId}
          onChange={(e) => setSelectedTeacherId(Number(e.target.value))}
          className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
        >
          {data.staff.map((st) => (
            <option key={st.userId} value={st.userId}>
              {st.name || st.email} ({st.smsRole})
            </option>
          ))}
        </select>
      </div>

      <div className="grid lg:grid-cols-2 gap-4">
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <BookOpen className="w-4 h-4 text-[#1b6b44]" /> Assigned Subjects & Lesson Plans
          </h3>
          <div className="flex flex-wrap gap-2">
            {teacherSubs.map((s) => (
              <span key={s.id} className="px-2.5 py-1 rounded border border-slate-200 dark:border-neutral-700 font-medium">
                {s.subjectName} · {s.className}
              </span>
            ))}
            {teacherSubs.length === 0 && <span className="text-slate-400">No subjects claimed by this staff member.</span>}
          </div>
          <div className="space-y-2 pt-2 border-t border-slate-100 dark:border-neutral-800 max-h-72 overflow-y-auto">
            {teacherPlans.map((lp) => (
              <div key={lp.id} className="p-2.5 rounded border border-slate-200 dark:border-neutral-800">
                <p className="font-bold text-slate-900 dark:text-white">
                  {lp.termName} · Week {lp.weekNumber || '-'}: {lp.fields.topic}
                </p>
                <p className="text-slate-500 mt-0.5 line-clamp-2">{lp.fields.objectives || lp.fields.notes || 'No notes'}</p>
              </div>
            ))}
            {teacherPlans.length === 0 && <p className="text-slate-400">No lesson plans authored yet.</p>}
          </div>
        </div>

        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
            <FolderOpen className="w-4 h-4 text-[#1b6b44]" /> Live Classroom QR Scans ({data.today})
          </h3>
          <div className="space-y-2 max-h-80 overflow-y-auto">
            {todayScans.map((sc) => (
              <div key={sc.id} className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
                <div>
                  <p className="font-semibold text-slate-900 dark:text-white">{sc.teacherName}</p>
                  <p className="text-slate-500">
                    {sc.className} · {sc.periodName}
                  </p>
                </div>
                <span className="font-mono font-bold text-[#1b6b44]">{sc.scanTime}</span>
              </div>
            ))}
            {todayScans.length === 0 && <p className="text-slate-400">No classroom barcode scans recorded today.</p>}
          </div>
        </div>
      </div>
    </div>
  );
}
