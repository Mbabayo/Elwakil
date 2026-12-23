import { useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Loader2,
  Mic,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Upload,
  Volume2,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import {
  SILENT_UNLOCK_WAV,
  buildRollCallSpeechScript,
  getGeminiVoiceGender,
  saveTeacherVoiceClone,
  type TeacherVoiceCloneProfile,
} from '../../lib/smsHelpers';
import {
  VOICE_CLONE_CONSENT_STATEMENT,
  encodeBlobToWav24kMonoBase64,
} from '../../lib/voiceAudioStore';

interface VoiceCloneReplicationPanelProps {
  schoolId: number;
  userId: number;
  teacherName?: string | null;
  profile: TeacherVoiceCloneProfile;
  sampleStudentName?: string;
  sampleStudentSex?: string | null;
  onProfileUpdated: (next: TeacherVoiceCloneProfile) => void;
  notify: (message: string, type?: 'success' | 'error' | 'info') => void;
  compact?: boolean;
}

type RecordingSlot = 'source' | 'consent' | null;

export function VoiceCloneReplicationPanel({
  schoolId,
  userId,
  teacherName,
  profile,
  sampleStudentName,
  sampleStudentSex,
  onProfileUpdated,
  notify,
  compact = false,
}: VoiceCloneReplicationPanelProps) {
  const hasClone = Boolean(profile.replicatedVoiceId);
  const [showSetup, setShowSetup] = useState(!hasClone);
  const [recordingSlot, setRecordingSlot] = useState<RecordingSlot>(null);
  const [recordingSecs, setRecordingSecs] = useState(0);

  const [sourceBlob, setSourceBlob] = useState<Blob | null>(null);
  const [sourcePreviewUrl, setSourcePreviewUrl] = useState<string | null>(null);
  const [sourceDurationSec, setSourceDurationSec] = useState<number>(0);

  const [consentBlob, setConsentBlob] = useState<Blob | null>(null);
  const [consentPreviewUrl, setConsentPreviewUrl] = useState<string | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [testingClone, setTestingClone] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [forbiddenError, setForbiddenError] = useState(false);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);
  const slotRef = useRef<RecordingSlot>(null);

  useEffect(() => {
    return () => {
      if (timerRef.current !== null) window.clearInterval(timerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        try {
          mediaRecorderRef.current.stop();
        } catch {
          // ignore
        }
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      if (previewAudioRef.current) {
        previewAudioRef.current.pause();
        previewAudioRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    return () => {
      if (sourcePreviewUrl && sourcePreviewUrl.startsWith('blob:')) URL.revokeObjectURL(sourcePreviewUrl);
    };
  }, [sourcePreviewUrl]);

  useEffect(() => {
    return () => {
      if (consentPreviewUrl && consentPreviewUrl.startsWith('blob:')) URL.revokeObjectURL(consentPreviewUrl);
    };
  }, [consentPreviewUrl]);

  const stopRecording = () => {
    if (timerRef.current !== null) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // ignore
      }
    }
  };

  const startRecording = async (slot: 'source' | 'consent') => {
    setErrorMsg(null);
    if (recordingSlot === slot) {
      stopRecording();
      return;
    }
    if (recordingSlot) {
      stopRecording();
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      const msg = 'Microphone access is not available in this browser.';
      setErrorMsg(msg);
      notify(msg, 'error');
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      });
      streamRef.current = stream;
      chunksRef.current = [];
      slotRef.current = slot;

      const mimeCandidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
      const chosenMime = mimeCandidates.find((m) =>
        typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported(m),
      );
      const recorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      mediaRecorderRef.current = recorder;

      const startedAt = Date.now();
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunksRef.current.push(ev.data);
      };
      recorder.onstop = () => {
        const finalSlot = slotRef.current;
        slotRef.current = null;
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        if (timerRef.current !== null) {
          window.clearInterval(timerRef.current);
          timerRef.current = null;
        }
        setRecordingSlot(null);
        setRecordingSecs(0);

        const elapsed = Math.max(0.5, Number(((Date.now() - startedAt) / 1000).toFixed(1)));
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) {
          setErrorMsg('No audio was captured. Speak closer to the microphone and try again.');
          return;
        }
        const url = URL.createObjectURL(blob);
        if (finalSlot === 'source') {
          setSourceBlob(blob);
          setSourceDurationSec(elapsed);
          setSourcePreviewUrl(url);
        } else if (finalSlot === 'consent') {
          setConsentBlob(blob);
          setConsentPreviewUrl(url);
        }
      };

      recorder.start(250);
      setRecordingSlot(slot);
      setRecordingSecs(0);
      const maxSec = slot === 'source' ? 25 : 15;
      timerRef.current = window.setInterval(() => {
        setRecordingSecs((prev) => {
          const next = prev + 1;
          if (next >= maxSec) stopRecording();
          return next;
        });
      }, 1000);
    } catch {
      const msg = 'Microphone permission denied. Allow microphone access to record your voice clone.';
      setErrorMsg(msg);
      notify(msg, 'error');
    }
  };

  const handleUploadSource = (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    if (!file.type.startsWith('audio/')) {
      setErrorMsg('Please select a valid audio file (WAV, MP3, M4A, WebM, or OGG).');
      return;
    }
    setSourceBlob(file);
    setSourceDurationSec(0);
    setSourcePreviewUrl(URL.createObjectURL(file));
  };

  const handleCreateClone = async () => {
    setErrorMsg(null);
    setForbiddenError(false);
    if (!sourceBlob) {
      setErrorMsg('Step 1 is missing: record or upload your 10–25 second voice sample first.');
      return;
    }
    if (!consentBlob) {
      setErrorMsg('Step 2 is missing: record yourself reading the consent sentence first.');
      return;
    }

    setSubmitting(true);
    try {
      const [sourceWav, consentWav] = await Promise.all([
        encodeBlobToWav24kMonoBase64(sourceBlob, { maxDurationSec: 25 }),
        encodeBlobToWav24kMonoBase64(consentBlob, { maxDurationSec: 15 }),
      ]);

      if (sourceWav.durationSec < 3) {
        throw new Error('Voice sample is too short. Record at least 5–10 seconds of clear natural speech.');
      }

      const gender = profile.detectedGender || getGeminiVoiceGender(profile.geminiVoice);
      const res = await authFetch('/api/sms/me/voice-clone/replicate', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          sourceWavBase64: sourceWav.base64,
          consentWavBase64: consentWav.base64,
          sourceDurationSec: sourceWav.durationSec || sourceDurationSec,
          gender,
          languageCode: profile.languageMode === 'en-NG' ? 'en-NG' : 'ha-NG',
          displayName: `${(teacherName || 'Teacher').trim()} Roll Call Clone`,
          previewAudioDataUrl: sourceWav.dataUrl.length <= 1_350_000 ? sourceWav.dataUrl : undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        code?: string;
        error?: string;
        replicatedVoiceId?: string;
        voiceClone?: TeacherVoiceCloneProfile;
      };
      if (!res.ok || !data.voiceClone) {
        if (res.status === 403 || data.code === 'VOICE_REPLICATION_FORBIDDEN') {
          setForbiddenError(true);
          setErrorMsg(
            data.error ||
              'Cloud Voice Cloning is not enabled on this API key. Enable billing or complete account verification in Google AI Studio, or use Natural Hausa Voice below.',
          );
          notify('Cloud Voice Cloning requires API key billing/verification. You can use Natural Hausa Voice right away.', 'info');
          return;
        }
        throw new Error(data.error || 'Could not create your replicated voice clone.');
      }

      const saved = saveTeacherVoiceClone(schoolId, userId, data.voiceClone, true);
      onProfileUpdated(saved);
      setShowSetup(false);
      setSourceBlob(null);
      setConsentBlob(null);
      notify('Your personal voice clone is now active for calling every student name!', 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Voice cloning failed.';
      setErrorMsg(msg);
      notify(msg, 'error');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleUseClone = async (enabled: boolean) => {
    setToggling(true);
    try {
      const optimistic = saveTeacherVoiceClone(
        schoolId,
        userId,
        {
          ...profile,
          useReplicatedVoice: enabled,
          voiceEngineMode: enabled ? 'ai_hausa' : profile.voiceEngineMode,
          voiceActive: true,
          voiceTrained: true,
        },
        true,
      );
      onProfileUpdated(optimistic);
      const res = await authFetch('/api/sms/me/voice-clone', {
        method: 'PUT',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify(optimistic),
      });
      if (res.ok) {
        const data = (await res.json()) as { voiceClone?: TeacherVoiceCloneProfile };
        if (data.voiceClone) {
          const synced = saveTeacherVoiceClone(schoolId, userId, data.voiceClone, true);
          onProfileUpdated(synced);
        }
      }
      notify(
        enabled
          ? 'Roll call will now speak student names in YOUR cloned voice.'
          : 'Switched back to preset voice personas. Your cloned voice stays saved.',
        'success',
      );
    } finally {
      setToggling(false);
    }
  };

  const handleTestClonedVoice = async () => {
    if (!profile.replicatedVoiceId) return;
    setErrorMsg(null);
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    const player = new Audio(SILENT_UNLOCK_WAV);
    previewAudioRef.current = player;
    try {
      await player.play();
    } catch {
      // ignore unlock errors
    }

    const teacherGender = profile.detectedGender || getGeminiVoiceGender(profile.geminiVoice);
    const phrase = buildRollCallSpeechScript('call', profile.languageMode || 'ha-NG', {
      fullName: sampleStudentName || 'Abdullahi Muhammad Sabo',
      studentSex: sampleStudentSex || 'Male',
      teacherGender,
    });

    setTestingClone(true);
    try {
      const res = await authFetch('/api/sms/attendance/voice-tts', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          text: phrase,
          languageMode: profile.languageMode || 'ha-NG',
          replicatedVoiceId: profile.replicatedVoiceId,
          useReplicatedVoice: true,
          voiceRate: profile.voiceRate || 0.95,
          forceRetry: true,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as {
        mimeType?: string;
        audioBase64?: string;
        error?: string;
      };
      if (!res.ok || !payload.audioBase64) {
        throw new Error(payload.error || 'Could not play cloned voice test.');
      }
      player.src = `data:${payload.mimeType || 'audio/wav'};base64,${payload.audioBase64}`;
      player.playbackRate = profile.voiceRate || 0.95;
      await player.play();
      notify(`Calling "${sampleStudentName || 'Abdullahi Muhammad Sabo'}" in your cloned voice.`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to test cloned voice right now.';
      setErrorMsg(msg);
      notify(msg, 'error');
    } finally {
      setTestingClone(false);
    }
  };

  return (
    <div className="p-3 rounded-xl bg-emerald-50/80 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-0.5 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-bold text-slate-900 dark:text-white inline-flex items-center gap-1.5 text-xs sm:text-sm">
              <ShieldCheck className="w-4 h-4 text-[#005B40] dark:text-emerald-400" />
              My Cloned Voice (Calls Every Student Name)
            </span>
            {hasClone && profile.useReplicatedVoice !== false && (
              <span className="px-2 py-0.5 rounded bg-[#005B40] text-white text-[10px] font-bold">
                ACTIVE
              </span>
            )}
          </div>
          <p className="text-[11px] text-slate-600 dark:text-slate-300">
            Clone your real voice once so roll call speaks <strong>every student&apos;s name</strong> in your own voice (Hausa or English).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0">
          {hasClone && (
            <>
              <button
                type="button"
                disabled={testingClone}
                onClick={() => void handleTestClonedVoice()}
                className="px-2.5 py-1.5 rounded-lg bg-[#005B40] hover:bg-[#004530] text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer disabled:opacity-60"
              >
                {testingClone ? <Loader2 className="w-3 h-3 animate-spin" /> : <Volume2 className="w-3 h-3" />}
                Test My Cloned Voice
              </button>
              <button
                type="button"
                disabled={toggling}
                onClick={() => void handleToggleUseClone(profile.useReplicatedVoice === false)}
                className={`px-2.5 py-1.5 rounded-lg border text-[11px] font-bold cursor-pointer disabled:opacity-60 ${
                  profile.useReplicatedVoice !== false
                    ? 'border-emerald-500 bg-white dark:bg-neutral-900 text-[#005B40] dark:text-emerald-300'
                    : 'border-amber-400 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                }`}
              >
                {profile.useReplicatedVoice !== false ? 'Pause Clone' : 'Activate Clone'}
              </button>
            </>
          )}
          <button
            type="button"
            onClick={() => setShowSetup((v) => !v)}
            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-slate-700 dark:text-slate-200 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
          >
            <RefreshCw className="w-3 h-3" />
            {hasClone ? (showSetup ? 'Hide Re-Clone' : 'Re-Clone Voice') : showSetup ? 'Hide Setup' : 'Create Voice Clone'}
          </button>
        </div>
      </div>

      {hasClone && !showSetup && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-emerald-900 dark:text-emerald-200 pt-1 border-t border-emerald-200/70 dark:border-emerald-900/60">
          <span className="inline-flex items-center gap-1 font-semibold">
            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
            Voice ID: <span className="font-mono">{profile.replicatedVoiceId}</span>
          </span>
          {profile.replicatedVoiceCreatedAt && (
            <span className="text-slate-600 dark:text-slate-400">
              Cloned {new Date(profile.replicatedVoiceCreatedAt).toLocaleDateString()}
            </span>
          )}
        </div>
      )}

      {showSetup && (
        <div className={`grid ${compact ? 'grid-cols-1' : 'sm:grid-cols-2'} gap-2.5 pt-2 border-t border-emerald-200/80 dark:border-emerald-900/60`}>
          {/* Step 1: Natural Voice Sample */}
          <div className="p-2.5 rounded-lg bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                Step 1 · Your Voice Sample (10–25s)
              </div>
              {sourceBlob && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              Speak naturally in a quiet room (Hausa or English). For example: &ldquo;Assalamu alaikum ɗalibai, za mu fara kiran sunayen rajista. Abdullahi Muhammad, kana nan? Amina Yusuf, kina nan?&rdquo;
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void startRecording('source')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer ${
                  recordingSlot === 'source' ? 'bg-red-600 animate-pulse' : 'bg-[#005B40] hover:bg-[#004530]'
                }`}
              >
                {recordingSlot === 'source' ? <Square className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
                {recordingSlot === 'source' ? `Stop (${recordingSecs}s / 25s)` : sourceBlob ? 'Re-record Sample' : 'Record Sample'}
              </button>
              <input
                ref={uploadInputRef}
                type="file"
                accept="audio/*"
                className="hidden"
                onChange={(e) => {
                  handleUploadSource(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <button
                type="button"
                onClick={() => uploadInputRef.current?.click()}
                className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-[11px] font-semibold text-slate-700 dark:text-slate-200 inline-flex items-center gap-1 cursor-pointer"
              >
                <Upload className="w-3 h-3" /> Upload Audio
              </button>
            </div>
            {sourcePreviewUrl && (
              <div className="flex items-center gap-2 pt-1">
                <audio controls src={sourcePreviewUrl} className="h-8 w-full max-w-[260px]" />
                {sourceDurationSec > 0 && (
                  <span className="text-[10px] font-mono text-slate-500 shrink-0">{sourceDurationSec}s</span>
                )}
              </div>
            )}
          </div>

          {/* Step 2: Mandatory Consent Recording */}
          <div className="p-2.5 rounded-lg bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-bold text-slate-900 dark:text-white">
                Step 2 · Consent Verification
              </div>
              {consentBlob && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
            </div>
            <p className="text-[11px] text-slate-500 leading-snug">
              Record the <strong>same voice</strong> reading this exact sentence verbatim:
            </p>
            <div className="p-2 rounded bg-slate-50 dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 text-[11px] font-semibold text-slate-800 dark:text-slate-100 leading-snug">
              &ldquo;{VOICE_CLONE_CONSENT_STATEMENT}&rdquo;
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => void startRecording('consent')}
                className={`px-3 py-1.5 rounded-lg text-[11px] font-bold text-white inline-flex items-center gap-1.5 cursor-pointer ${
                  recordingSlot === 'consent' ? 'bg-red-600 animate-pulse' : 'bg-[#005B40] hover:bg-[#004530]'
                }`}
              >
                {recordingSlot === 'consent' ? <Square className="w-3 h-3" /> : <Mic className="w-3 h-3" />}
                {recordingSlot === 'consent' ? `Stop (${recordingSecs}s / 15s)` : consentBlob ? 'Re-record Consent' : 'Record Consent'}
              </button>
              {consentPreviewUrl && (
                <button
                  type="button"
                  onClick={() => {
                    const a = new Audio(consentPreviewUrl);
                    void a.play().catch(() => undefined);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-emerald-300 dark:border-emerald-800 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 inline-flex items-center gap-1 cursor-pointer"
                >
                  <Play className="w-3 h-3" /> Play
                </button>
              )}
            </div>
            {consentPreviewUrl && (
              <audio controls src={consentPreviewUrl} className="h-8 w-full max-w-[260px]" />
            )}
          </div>

          <div className={`${compact ? '' : 'sm:col-span-2'} flex flex-wrap items-center justify-between gap-2 pt-1`}>
            <span className="text-[11px] text-slate-600 dark:text-slate-300">
              Both recordings are automatically converted to 24 kHz mono 16-bit WAV before creating your personal voice model.
            </span>
            <button
              type="button"
              disabled={submitting || !sourceBlob || !consentBlob || recordingSlot !== null}
              onClick={() => void handleCreateClone()}
              className="px-4 py-2 rounded-lg bg-[#005B40] hover:bg-[#004530] disabled:opacity-50 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <ShieldCheck className="w-3.5 h-3.5" />}
              {submitting ? 'Creating Voice Clone...' : 'Create My Voice Clone'}
            </button>
          </div>
        </div>
      )}

      {errorMsg && (
        <div
          className={`p-2.5 rounded-lg border text-[11px] flex flex-wrap items-center justify-between gap-2 ${
            forbiddenError
              ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-300 dark:border-amber-800 text-amber-900 dark:text-amber-200'
              : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900 text-red-700 dark:text-red-300'
          }`}
        >
          <span className="min-w-0 flex-1 leading-snug">{errorMsg}</span>
          {forbiddenError && (
            <button
              type="button"
              onClick={() => {
                const next = saveTeacherVoiceClone(
                  schoolId,
                  userId,
                  {
                    ...profile,
                    voiceEngineMode: 'natural_hausa',
                    useReplicatedVoice: false,
                    voiceTrained: true,
                    voiceActive: true,
                  },
                  true,
                );
                onProfileUpdated(next);
                setShowSetup(false);
                setErrorMsg(null);
                setForbiddenError(false);
                notify('Switched to Natural Hausa Voice — zero API key limits!', 'success');
                void authFetch('/api/sms/me/voice-clone', {
                  method: 'PUT',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify(next),
                }).catch(() => undefined);
              }}
              className="px-3 py-1.5 rounded-lg bg-[#005B40] hover:bg-[#004530] text-white font-bold shrink-0 cursor-pointer"
            >
              Use Natural Hausa Voice
            </button>
          )}
        </div>
      )}
    </div>
  );
}
