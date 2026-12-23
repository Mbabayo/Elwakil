import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import {
  ArrowLeftRight,
  Award,
  Barcode,
  Camera,
  CameraOff,
  CheckCircle2,
  CheckSquare,
  Download,
  Edit3,
  FileSpreadsheet,
  Loader2,
  Mic,
  MicOff,
  Pause,
  Play,
  Plus,
  QrCode,
  RotateCcw,
  Search,
  SkipForward,
  SlidersHorizontal,
  Trash2,
  Upload,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { Html5Qrcode } from 'html5-qrcode';
import { authFetch } from '../../lib/firebase';
import {
  DEFAULT_AFF_TRAITS,
  DEFAULT_PSY_TRAITS,
  GEMINI_VOICE_OPTIONS,
  SILENT_UNLOCK_WAV,
  STREAM_DEPARTMENTS,
  VOICE_CLONE_UPDATED_EVENT,
  analyzeRecordedVoiceSample,
  buildRollCallSpeechScript,
  computeClassRanking,
  computeCumulativeClassStats,
  computeOrdinal,
  computeTermAttendancePct,
  exportAoAToXlsx,
  getGeminiVoiceGender,
  getGeminiVoiceMeta,
  getSubjectsForClass,
  gradeForScore,
  isNativeHausaBrowserVoice,
  isVoiceCloneActive,
  parseSpreadsheetFile,
  parseTraitsList,
  pickVoiceForTeacherClone,
  queryMicrophonePermission,
  requestMicrophonePermission,
  resolveActiveTeacherVoiceClone,
  resolveBrowserSpeechPitch,
  resolvePromotionRules,
  resolveTermSlotNames,
  sanitizeSpeechForBrowserTts,
  saveTeacherVoiceClone,
  suggestFormMasterComment,
  useDataUrlReader,
  type MicPermissionState,
  type TeacherVoiceCloneProfile,
  type VoiceEngineMode,
  type VoiceRollCallLanguageMode,
} from '../../lib/smsHelpers';
import {
  NATURAL_HAUSA_PHRASES,
  deleteStoredAudioClip,
  getStoredAudioClip,
  listStoredClipKeys,
  phraseClipKey,
  setStoredAudioClip,
  studentClipKey,
  ttsPersistKey,
  type NaturalHausaPhraseKey,
} from '../../lib/voiceAudioStore';
import { VoiceCloneReplicationPanel } from './VoiceCloneReplicationPanel';
import type {
  AuthUserProfile,
  MenuId,
  PromotionRuleConfig,
  SmsBootstrapPayload,
  StudentAttendanceRecord,
  StudentDomainRecord,
  StudentRecord,
  StudentResultRecord,
  TeacherScanRecord,
} from '../../types';

interface AcademicOpsProps {
  schoolId: number;
  boot: SmsBootstrapPayload;
  user: AuthUserProfile;
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  showConfirm: (title: string, msg: string, confirmLabel?: string, tone?: 'default' | 'danger') => Promise<boolean>;
  onRefreshBoot?: () => Promise<void>;
  onNavigate?: (menu: MenuId) => void;
  initialTab?: 'manual' | 'voice' | 'barcode';
}

// =========================================================================
// 1. STUDENTS DIRECTORY VIEW
// =========================================================================
export function StudentsView({ schoolId, boot, user, notify, showConfirm }: AcademicOpsProps) {
  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [classFilter, setClassFilter] = useState('ALL');
  const [streamFilter, setStreamFilter] = useState('ALL');
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [modalOpen, setModalOpen] = useState(false);
  const [editing, setEditing] = useState<StudentRecord | null>(null);

  // Student Stream / Class Transfer modal state (Science <-> Arts <-> Commercial)
  const [transferModalOpen, setTransferModalOpen] = useState(false);
  const [transferTargets, setTransferTargets] = useState<StudentRecord[]>([]);
  const [transferStream, setTransferStream] = useState<string>('Science');
  const [transferClassMode, setTransferClassMode] = useState<'keep' | 'change'>('keep');
  const [transferClassName, setTransferClassName] = useState<string>(boot.classArms[0]?.name || '');
  const [transferReason, setTransferReason] = useState('');
  const [transferSaving, setTransferSaving] = useState(false);

  const readDataUrl = useDataUrlReader();
  const [fullName, setFullName] = useState('');
  const [admissionNo, setAdmissionNo] = useState('');
  const [className, setClassName] = useState(boot.classArms[0]?.name || 'JSS 1 A');
  const [stream, setStream] = useState('');
  const [sex, setSex] = useState('Male');
  const [parentPhone, setParentPhone] = useState('');
  const [photoUrl, setPhotoUrl] = useState('');
  const [pin, setPin] = useState('');
  const [enrollmentType, setEnrollmentType] = useState<'regular' | 'jamb_only'>('regular');
  const [saving, setSaving] = useState(false);

  const isFormMaster = user.smsRole === 'Form Master' && Boolean(user.formClassName);
  const classOptions = useMemo(() => {
    const names = boot.classArms.map((c) => c.name);
    if (isFormMaster && user.formClassName) {
      return names.filter((n) => n === user.formClassName);
    }
    return names;
  }, [boot.classArms, isFormMaster, user.formClassName]);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authFetch('/api/sms/students', { headers: { 'x-school-id': String(schoolId) } });
      if (!res.ok) throw new Error('Failed to load students');
      const d = (await res.json()) as { students?: StudentRecord[] };
      setStudents(d.students ?? []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to fetch students', 'error');
    } finally {
      setLoading(false);
    }
  }, [schoolId, notify]);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return students.filter((s) => {
      if (isFormMaster && user.formClassName && s.className !== user.formClassName) return false;
      if (classFilter !== 'ALL' && s.className !== classFilter) return false;
      if (streamFilter !== 'ALL') {
        const stLower = (s.stream || '').trim().toLowerCase();
        if (streamFilter === 'Arts') {
          if (!stLower.includes('art')) return false;
        } else if (!stLower.includes(streamFilter.toLowerCase())) {
          return false;
        }
      }
      if (!q) return true;
      return s.fullName.toLowerCase().includes(q) || s.admissionNo.toLowerCase().includes(q);
    });
  }, [students, search, classFilter, streamFilter, isFormMaster, user.formClassName]);

  const openTransferModal = (targets: StudentRecord[]) => {
    if (targets.length === 0) return;
    setTransferTargets(targets);
    const firstStream = (targets[0].stream || '').toLowerCase();
    const suggestedStream = firstStream.includes('science')
      ? 'Arts'
      : firstStream.includes('art')
        ? 'Commercial'
        : 'Science';
    setTransferStream(suggestedStream);
    const matchingArm = classOptions.find((arm) => arm.toLowerCase().includes(suggestedStream.toLowerCase()));
    if (matchingArm) {
      setTransferClassMode('change');
      setTransferClassName(matchingArm);
    } else {
      setTransferClassMode('keep');
      setTransferClassName(targets[0].className || classOptions[0] || '');
    }
    setTransferReason('');
    setTransferModalOpen(true);
  };

  const handleConfirmTransfer = async (e: FormEvent) => {
    e.preventDefault();
    if (transferTargets.length === 0 || !transferStream.trim()) return;
    setTransferSaving(true);
    try {
      const res = await authFetch('/api/sms/students/transfer', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          studentIds: transferTargets.map((s) => s.id),
          targetStream: transferStream.trim(),
          targetClassName: transferClassMode === 'change' ? transferClassName : undefined,
          reason: transferReason.trim(),
        }),
      });
      const d = (await res.json().catch(() => ({}))) as { updatedCount?: number; error?: string };
      if (!res.ok) throw new Error(d.error || 'Transfer failed');
      notify(
        `Transferred ${d.updatedCount ?? transferTargets.length} student(s) to ${transferStream.trim()}${
          transferClassMode === 'change' && transferClassName ? ` (${transferClassName})` : ''
        }.`,
        'success',
      );
      setTransferModalOpen(false);
      setSelectedIds([]);
      await loadStudents();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to transfer student(s)', 'error');
    } finally {
      setTransferSaving(false);
    }
  };

  const openAdd = () => {
    setEditing(null);
    setFullName('');
    setEnrollmentType('regular');
    const nextSeq = String(students.length + 1).padStart(3, '0');
    setAdmissionNo(`GCDSS/26/${nextSeq}`);
    setPin('password');
    const defCls = classOptions[0] || '';
    setClassName(defCls);
    setStream(boot.classArms.find((c) => c.name === defCls)?.stream || '');
    setSex('Male');
    setParentPhone('');
    setPhotoUrl('');
    setModalOpen(true);
  };

  const openEdit = (st: StudentRecord) => {
    setEditing(st);
    setFullName(st.fullName);
    setAdmissionNo(st.admissionNo);
    const isJamb = st.className?.includes('JAMB');
    setEnrollmentType(isJamb ? 'jamb_only' : 'regular');
    setClassName(st.className);
    setStream(st.stream || '');
    setSex(st.sex || 'Male');
    setParentPhone(st.parentPhone || '');
    setPhotoUrl(st.photoUrl || '');
    setPin('');
    setModalOpen(true);
  };

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const url = editing ? `/api/sms/students/${editing.id}` : '/api/sms/students';
      const method = editing ? 'PATCH' : 'POST';
      const res = await authFetch(url, {
        method,
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ fullName, admissionNo, className, stream, sex, parentPhone, photoUrl, pin: pin || undefined }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error || 'Failed to save student');
      notify(editing ? 'Student updated.' : 'Student registered.', 'success');
      setModalOpen(false);
      await loadStudents();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (st: StudentRecord) => {
    const ok = await showConfirm('Delete Student', `Remove ${st.fullName} (${st.admissionNo})?`, 'Delete', 'danger');
    if (!ok) return;
    try {
      const res = await authFetch(`/api/sms/students/${st.id}`, {
        method: 'DELETE',
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Delete failed');
      notify('Student removed.', 'success');
      await loadStudents();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to delete student', 'error');
    }
  };

  const handleDownloadTemplate = () => {
    exportAoAToXlsx('Student_Upload_Template.xlsx', 'Students', [
      ['Full Name', 'Admission No', 'Class', 'Stream', 'Sex', 'PIN'],
      ['Adebayo Oluwaseun', 'SCH/2026/001', classOptions[0] || 'JSS 1 A', '', 'Male', '1234'],
      ['Chidinma Okafor', 'SCH/2026/002', classOptions[0] || 'JSS 1 A', '', 'Female', '1234'],
    ]);
  };

  const handleExportStudents = () => {
    const rows = filtered.map((s) => [s.fullName, s.admissionNo, s.className, s.stream || '', s.sex]);
    exportAoAToXlsx('Students_Directory.xlsx', 'Students', [
      ['Full Name', 'Admission No', 'Class', 'Stream', 'Sex'],
      ...rows,
    ]);
  };

  const handleImportExcel = async (file: File) => {
    try {
      const rows = await parseSpreadsheetFile(file);
      if (rows.length === 0) {
        notify('Spreadsheet has no rows.', 'error');
        return;
      }
      const res = await authFetch('/api/sms/students/import', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ rows }),
      });
      const d = (await res.json()) as { added?: number; updated?: number; errors?: string[]; error?: string };
      if (!res.ok) throw new Error(d.error || 'Import failed');
      notify(
        `Imported: ${d.added ?? 0} added, ${d.updated ?? 0} updated${d.errors?.length ? ` · Skipped: ${d.errors.join('; ')}` : ''}.`,
        d.errors?.length ? 'info' : 'success',
      );
      await loadStudents();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Excel import failed', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Users className="w-4 h-4 text-[#1b6b44]" /> Students Directory
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {filtered.length} student(s) {isFormMaster ? `· Form Class: ${user.formClassName}` : '· School Roster'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {selectedIds.length > 0 && (
            <button
              type="button"
              onClick={() => openTransferModal(students.filter((s) => selectedIds.includes(s.id)))}
              className="px-3.5 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <ArrowLeftRight className="w-3.5 h-3.5" /> Transfer Selected ({selectedIds.length})
            </button>
          )}
          <button
            type="button"
            onClick={handleDownloadTemplate}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Template
          </button>
          <label className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-neutral-800 cursor-pointer">
            <Upload className="w-3.5 h-3.5" /> Import Excel
            <input
              type="file"
              accept=".xlsx,.xls,.csv"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportExcel(f);
                e.target.value = '';
              }}
            />
          </label>
          <button
            type="button"
            onClick={handleExportStudents}
            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-slate-50 dark:hover:bg-neutral-800 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" /> Export
          </button>
          <button
            type="button"
            onClick={openAdd}
            className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <UserPlus className="w-3.5 h-3.5" /> Add Student
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-2.5" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search by full name or admission no..."
              className="w-full pl-8 pr-3 py-1.5 text-xs border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
          </div>
          {!isFormMaster && (
            <select
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="px-3 py-1.5 text-xs border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              <option value="ALL">All Classes</option>
              {classOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          )}
          <select
            value={streamFilter}
            onChange={(e) => setStreamFilter(e.target.value)}
            className="px-3 py-1.5 text-xs border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          >
            <option value="ALL">All Streams / Departments</option>
            {STREAM_DEPARTMENTS.map((st) => (
              <option key={st} value={st}>
                {st}
              </option>
            ))}
          </select>
        </div>

        {loading ? (
          <div className="py-10 flex justify-center">
            <Loader2 className="w-5 h-5 animate-spin text-[#1b6b44]" />
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-neutral-800 text-left text-slate-500 uppercase tracking-wider">
                  <th className="py-2 px-2 w-8">
                    <input
                      type="checkbox"
                      aria-label="Select all visible students"
                      checked={filtered.length > 0 && filtered.every((s) => selectedIds.includes(s.id))}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setSelectedIds(filtered.map((s) => s.id));
                        } else {
                          setSelectedIds([]);
                        }
                      }}
                      className="rounded accent-[#1b6b44] cursor-pointer"
                    />
                  </th>
                  <th className="py-2 px-3">Photo</th>
                  <th className="py-2 px-3">Admission No</th>
                  <th className="py-2 px-3">Full Name</th>
                  <th className="py-2 px-3">Class</th>
                  <th className="py-2 px-3">Stream</th>
                  <th className="py-2 px-3">Sex</th>
                  <th className="py-2 px-3">Parent Phone</th>
                  <th className="py-2 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((s) => (
                  <tr
                    key={s.id}
                    className="border-b border-slate-100 dark:border-neutral-800/70 hover:bg-slate-50/80 dark:hover:bg-neutral-800/40"
                  >
                    <td className="py-2 px-2">
                      <input
                        type="checkbox"
                        aria-label={`Select ${s.fullName}`}
                        checked={selectedIds.includes(s.id)}
                        onChange={(e) => {
                          setSelectedIds((prev) =>
                            e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                          );
                        }}
                        className="rounded accent-[#1b6b44] cursor-pointer"
                      />
                    </td>
                    <td className="py-2 px-3">
                      {s.photoUrl ? (
                        <img src={s.photoUrl} alt="Passport" referrerPolicy="no-referrer" className="w-8 h-8 rounded-full object-cover border border-slate-300" />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-neutral-800 flex items-center justify-center font-bold text-slate-500 text-[10px]">
                          {s.fullName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                    </td>
                    <td className="py-2 px-3 font-mono font-semibold text-slate-800 dark:text-slate-200">{s.admissionNo}</td>
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">{s.fullName}</td>
                    <td className="py-2 px-3">{s.className}</td>
                    <td className="py-2 px-3 font-medium text-slate-700 dark:text-slate-300">{s.stream || '—'}</td>
                    <td className="py-2 px-3">{s.sex}</td>
                    <td className="py-2 px-3 font-mono text-cyan-700 dark:text-cyan-400">{s.parentPhone || '—'}</td>
                    <td className="py-2 px-3 text-right space-x-2 whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => openTransferModal([s])}
                        className="text-amber-700 dark:text-amber-400 hover:underline font-medium cursor-pointer inline-flex items-center gap-1"
                        title="Transfer Science / Arts / Commercial stream"
                      >
                        <ArrowLeftRight className="w-3.5 h-3.5 inline" /> Transfer
                      </button>
                      <button
                        type="button"
                        onClick={() => openEdit(s)}
                        className="text-slate-600 hover:text-[#1b6b44] cursor-pointer"
                        title="Edit student"
                      >
                        <Edit3 className="w-3.5 h-3.5 inline" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(s)}
                        className="text-slate-400 hover:text-red-600 cursor-pointer"
                        title="Delete student"
                      >
                        <Trash2 className="w-3.5 h-3.5 inline" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={9} className="py-8 text-center text-slate-500">
                      No matching students found. Add a student or upload an Excel roster.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <form
            onSubmit={handleSave}
            className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl max-w-md w-full p-5 space-y-4 text-xs"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                {editing ? 'Edit Student Record' : 'Register Student'}
              </h3>
              <button type="button" onClick={() => setModalOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3">
              <div>
                <label className="block font-semibold mb-1">Enrollment Category *</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setEnrollmentType('regular');
                      const defCls = classOptions[0] || '';
                      setClassName(defCls);
                      setStream(boot.classArms.find((c) => c.name === defCls)?.stream || '');
                      const regSeq = String(students.length + 1).padStart(3, '0');
                      setAdmissionNo(`GCDSS/26/${regSeq}`);
                    }}
                    className={`py-2 px-3 rounded-lg border font-semibold text-center cursor-pointer ${
                      enrollmentType === 'regular'
                        ? 'bg-[#1b6b44] text-white border-[#1b6b44]'
                        : 'border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Whole School / Regular Class
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEnrollmentType('jamb_only');
                      setClassName('JAMB UTME CBT Center');
                      setStream('JAMB UTME Prep');
                      const jambSeq = String(students.filter((s) => s.className?.includes('JAMB')).length + 1).padStart(3, '0');
                      setAdmissionNo(`JAMB/26/${jambSeq}`);
                    }}
                    className={`py-2 px-3 rounded-lg border font-semibold text-center cursor-pointer ${
                      enrollmentType === 'jamb_only'
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    JAMB CBT Class Only
                  </button>
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Full Name *</label>
                <input
                  required
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Admission No *</label>
                <input
                  required
                  value={admissionNo}
                  onChange={(e) => setAdmissionNo(e.target.value)}
                  className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Class *</label>
                  <select
                    value={className}
                    onChange={(e) => {
                      const val = e.target.value;
                      setClassName(val);
                      setStream(boot.classArms.find((c) => c.name === val)?.stream || '');
                    }}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    {classOptions.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Sex</label>
                  <select
                    value={sex}
                    onChange={(e) => setSex(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value="Male">Male</option>
                    <option value="Female">Female</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1">Stream / Department</label>
                  <input
                    value={stream}
                    onChange={(e) => setStream(e.target.value)}
                    placeholder="Science / Arts / Commercial"
                    className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                  <div className="flex flex-wrap gap-1 mt-1.5">
                    {STREAM_DEPARTMENTS.map((dept) => (
                      <button
                        key={dept}
                        type="button"
                        onClick={() => setStream(dept)}
                        className={`px-2 py-0.5 rounded text-[10px] font-semibold border cursor-pointer ${
                          stream.toLowerCase() === dept.toLowerCase()
                            ? 'bg-[#1b6b44] text-white border-[#1b6b44]'
                            : 'border-slate-300 dark:border-neutral-700 text-slate-600 dark:text-slate-300'
                        }`}
                      >
                        {dept}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <label className="block font-semibold mb-1">Parent Phone (for WhatsApp/SMS)</label>
                  <input
                    type="tel"
                    value={parentPhone}
                    onChange={(e) => setParentPhone(e.target.value)}
                    placeholder="e.g. 08031234567"
                    className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Student Passport Photo (Shown on ID Card &amp; Report Card)</label>
                <div className="flex flex-wrap items-center gap-2.5">
                  {photoUrl ? (
                    <img
                      src={photoUrl}
                      alt="Passport preview"
                      referrerPolicy="no-referrer"
                      className="w-12 h-14 rounded-lg object-cover border border-slate-300 dark:border-neutral-700"
                    />
                  ) : (
                    <div className="w-12 h-14 rounded-lg bg-slate-100 dark:bg-neutral-800 border border-dashed border-slate-300 dark:border-neutral-700 flex items-center justify-center text-slate-400 text-[10px] text-center leading-tight px-1">
                      No Photo
                    </div>
                  )}
                  <label className="px-3 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-900 cursor-pointer font-medium inline-flex items-center gap-1.5 hover:bg-slate-100 dark:hover:bg-neutral-800">
                    <Upload className="w-3.5 h-3.5" /> Choose File
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          try {
                            const url = await readDataUrl(f);
                            setPhotoUrl(url);
                          } catch {
                            notify('Failed to read image file', 'error');
                          }
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                  <label className="px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/30 text-[#1b6b44] dark:text-emerald-300 cursor-pointer font-medium inline-flex items-center gap-1.5 hover:bg-emerald-100 dark:hover:bg-emerald-950/50">
                    <Camera className="w-3.5 h-3.5" /> Take Photo
                    <input
                      type="file"
                      accept="image/*"
                      capture="user"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        if (f) {
                          try {
                            const url = await readDataUrl(f);
                            setPhotoUrl(url);
                          } catch {
                            notify('Failed to capture image', 'error');
                          }
                        }
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {photoUrl && (
                    <button
                      type="button"
                      onClick={() => setPhotoUrl('')}
                      className="text-rose-600 hover:underline text-[11px] font-medium cursor-pointer"
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
              <div>
                <label className="block font-semibold mb-1">Portal PIN {editing ? '(leave blank to keep)' : '(optional)'}</label>
                <input
                  type="password"
                  value={pin}
                  onChange={(e) => setPin(e.target.value)}
                  placeholder="Default: Admission No"
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {saving ? 'Saving...' : 'Save Student'}
              </button>
            </div>
          </form>
        </div>
      )}

      {transferModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <form
            onSubmit={handleConfirmTransfer}
            className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl max-w-lg w-full p-5 space-y-4 text-xs shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <ArrowLeftRight className="w-4 h-4 text-[#1b6b44]" /> Transfer Student Stream / Class ({transferTargets.length})
              </h3>
              <button type="button" onClick={() => setTransferModalOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="max-h-32 overflow-y-auto rounded-lg border border-slate-200 dark:border-neutral-800 divide-y divide-slate-100 dark:divide-neutral-800 bg-slate-50/70 dark:bg-neutral-900/50">
              {transferTargets.map((st) => (
                <div key={st.id} className="px-3 py-2 flex items-center justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-900 dark:text-white">{st.fullName}</span>
                    <span className="ml-2 font-mono text-slate-500">{st.admissionNo}</span>
                  </div>
                  <span className="text-slate-600 dark:text-slate-300 font-mono">
                    {st.className} · {st.stream || 'Unassigned'}
                  </span>
                </div>
              ))}
            </div>

            <div>
              <label className="block font-semibold mb-1.5">Target Department / Stream *</label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mb-2">
                {STREAM_DEPARTMENTS.map((dept) => (
                  <button
                    key={dept}
                    type="button"
                    onClick={() => {
                      setTransferStream(dept);
                      const matchedArm = classOptions.find((arm) =>
                        arm.toLowerCase().includes(dept.toLowerCase()),
                      );
                      if (matchedArm) {
                        setTransferClassMode('change');
                        setTransferClassName(matchedArm);
                      }
                    }}
                    className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer transition-colors ${
                      transferStream.toLowerCase() === dept.toLowerCase()
                        ? 'bg-[#1b6b44] text-white border-[#1b6b44]'
                        : 'border-slate-300 dark:border-neutral-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {dept}
                  </button>
                ))}
              </div>
              <input
                required
                value={transferStream}
                onChange={(e) => setTransferStream(e.target.value)}
                placeholder="Or enter custom stream name..."
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>

            <div className="space-y-2">
              <label className="block font-semibold">Target Class Arm Assignment</label>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setTransferClassMode('keep')}
                  className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer ${
                    transferClassMode === 'keep'
                      ? 'bg-[#1b6b44] text-white border-[#1b6b44]'
                      : 'border-slate-300 dark:border-neutral-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Keep Current Class
                </button>
                <button
                  type="button"
                  onClick={() => setTransferClassMode('change')}
                  className={`py-2 px-3 rounded-lg border font-semibold cursor-pointer ${
                    transferClassMode === 'change'
                      ? 'bg-[#1b6b44] text-white border-[#1b6b44]'
                      : 'border-slate-300 dark:border-neutral-700 text-slate-700 dark:text-slate-300'
                  }`}
                >
                  Move to Another Class Arm
                </button>
              </div>
              {transferClassMode === 'change' && (
                <select
                  value={transferClassName}
                  onChange={(e) => setTransferClassName(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                >
                  {classOptions.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              )}
            </div>

            <div>
              <label className="block font-semibold mb-1">Transfer Reason / Remark (Optional)</label>
              <input
                value={transferReason}
                onChange={(e) => setTransferReason(e.target.value)}
                placeholder="e.g. Approved switch from Science to Commercial / Arts"
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setTransferModalOpen(false)}
                className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={transferSaving || !transferStream.trim()}
                className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {transferSaving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Confirm Transfer
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 2. BROADSHEET SCORE ENTRY VIEW
// =========================================================================
export function BroadsheetScoresView({ schoolId, boot, user, notify, onRefreshBoot }: AcademicOpsProps) {
  const isFormMaster = user.smsRole === 'Form Master' && Boolean(user.formClassName);
  const classOptions = useMemo(() => {
    const all = boot.classArms.map((c) => c.name);
    return isFormMaster && user.formClassName ? all.filter((n) => n === user.formClassName) : all;
  }, [boot.classArms, isFormMaster, user.formClassName]);

  const userPerms = useMemo(
    () => user.permissions || boot.rolesMatrix?.[user.smsRole || ''] || [],
    [user.permissions, boot.rolesMatrix, user.smsRole],
  );
  const isAdmin =
    !user.studentId &&
    (user.schoolRole === 'SUPER_ADMIN' ||
      user.schoolRole === 'SCHOOL_ADMIN' ||
      user.smsRole === 'Super Admin' ||
      user.smsRole === 'Admin' ||
      user.smsRole === 'Principal' ||
      userPerms.includes('settings'));

  const [selectedClass, setSelectedClass] = useState(classOptions[0] || '');
  useEffect(() => {
    if (classOptions.length > 0 && (!selectedClass || !classOptions.includes(selectedClass))) {
      setSelectedClass(classOptions[0]);
    }
  }, [classOptions, selectedClass]);
  const [selectedSession, setSelectedSession] = useState(boot.school.currentSession || boot.sessions[0]?.name || '2025/2026');
  const [selectedTerm, setSelectedTerm] = useState(boot.terms[0]?.name || 'First Term');
  const [selectedSubject, setSelectedSubject] = useState('ALL');
  const [entryMode, setEntryMode] = useState<'subject_sequence' | 'grid' | 'cumulative'>('subject_sequence');
  const [seqSubIdx, setSeqSubIdx] = useState(0);

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [results, setResults] = useState<StudentResultRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingCell, setSavingCell] = useState<string | null>(null);
  const [manualModalOpen, setManualModalOpen] = useState(false);
  const [manualStudentId, setManualStudentId] = useState<number>(0);
  const [manualSubject, setManualSubject] = useState<string>('');
  const [manualCa, setManualCa] = useState<string>('');
  const [manualExam, setManualExam] = useState<string>('');
  const [manualSaving, setManualSaving] = useState(false);

  // Cumulative filters & modals
  const [cumStreamFilter, setCumStreamFilter] = useState('ALL');
  const [cumVerdictFilter, setCumVerdictFilter] = useState<'ALL' | 'PROMOTED' | 'PASS' | 'REPEAT' | 'PENDING'>('ALL');
  const [breakdownStudentId, setBreakdownStudentId] = useState<number | null>(null);
  const [promoRulesModalOpen, setPromoRulesModalOpen] = useState(false);
  const [ruleDraft, setRuleDraft] = useState<PromotionRuleConfig>(() => resolvePromotionRules(boot.school.smsProfile));
  const [savingRules, setSavingRules] = useState(false);
  const [promoteClassModalOpen, setPromoteClassModalOpen] = useState(false);
  const [promoteTargetClass, setPromoteTargetClass] = useState('');
  const [includePassInPromotion, setIncludePassInPromotion] = useState(false);
  const [promotingBatch, setPromotingBatch] = useState(false);

  useEffect(() => {
    setRuleDraft(resolvePromotionRules(boot.school.smsProfile));
  }, [boot.school.smsProfile]);

  const caMax = Number(boot.school.smsProfile?.caMax) || 40;
  const exMax = Number(boot.school.smsProfile?.exMax) || 60;
  const promoRules = useMemo(() => resolvePromotionRules(boot.school.smsProfile), [boot.school.smsProfile]);
  const termSlots = useMemo(() => resolveTermSlotNames(boot.terms), [boot.terms]);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const resultsUrl =
        entryMode === 'cumulative'
          ? `/api/sms/results?session=${encodeURIComponent(selectedSession)}`
          : `/api/sms/results?session=${encodeURIComponent(selectedSession)}&term=${encodeURIComponent(selectedTerm)}`;
      const [sRes, rRes] = await Promise.all([
        authFetch('/api/sms/students', { headers: { 'x-school-id': String(schoolId) } }),
        authFetch(resultsUrl, { headers: { 'x-school-id': String(schoolId) } }),
      ]);
      const sData = (await sRes.json()) as { students?: StudentRecord[] };
      const rData = (await rRes.json()) as { results?: StudentResultRecord[] };
      setStudents(sData.students ?? []);
      setResults(rData.results ?? []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load broadsheet', 'error');
    } finally {
      setLoading(false);
    }
  }, [schoolId, selectedSession, selectedTerm, entryMode, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const classSubjects = useMemo(() => getSubjectsForClass(boot, selectedClass), [boot, selectedClass]);

  const classStudents = useMemo(
    () => students.filter((s) => s.className === selectedClass),
    [students, selectedClass],
  );

  const visibleSubjects = useMemo(
    () => (selectedSubject === 'ALL' ? classSubjects : classSubjects.filter((s) => s === selectedSubject)),
    [classSubjects, selectedSubject],
  );

  const rankingMap = useMemo(
    () => computeClassRanking(classStudents, results, classSubjects, selectedSession, selectedTerm),
    [classStudents, results, classSubjects, selectedSession, selectedTerm],
  );

  const cumulativeMap = useMemo(
    () => computeCumulativeClassStats(classStudents, results, classSubjects, selectedSession, boot.terms, promoRules),
    [classStudents, results, classSubjects, selectedSession, boot.terms, promoRules],
  );

  const filteredCumulativeStudents = useMemo(() => {
    return classStudents.filter((st) => {
      if (cumStreamFilter !== 'ALL' && (st.stream || 'General').toLowerCase() !== cumStreamFilter.toLowerCase()) {
        return false;
      }
      if (cumVerdictFilter !== 'ALL') {
        const cum = cumulativeMap.get(st.id);
        if ((cum?.decision.status || 'PENDING') !== cumVerdictFilter) return false;
      }
      return true;
    });
  }, [classStudents, cumStreamFilter, cumVerdictFilter, cumulativeMap]);

  const cumulativeCounts = useMemo(() => {
    let promoted = 0;
    let pass = 0;
    let repeat = 0;
    let pending = 0;
    classStudents.forEach((st) => {
      const stCum = cumulativeMap.get(st.id);
      const status = stCum?.decision.status || 'PENDING';
      if (status === 'PROMOTED') promoted++;
      else if (status === 'PASS') pass++;
      else if (status === 'REPEAT') repeat++;
      else pending++;
    });
    return { total: classStudents.length, promoted, pass, repeat, pending };
  }, [classStudents, cumulativeMap]);

  const saveCell = async (studentId: number, subjectName: string, caVal: number | null, exVal: number | null) => {
    const key = `${studentId}_${subjectName}`;
    setSavingCell(key);

    const optimisticRecord: StudentResultRecord = {
      id: 999999,
      schoolId,
      studentId,
      subjectName,
      sessionName: selectedSession,
      termName: selectedTerm,
      caScore: caVal,
      examScore: exVal,
    };

    setResults((prev) => {
      const rest = prev.filter(
        (r) =>
          !(
            r.studentId === studentId &&
            r.subjectName === subjectName &&
            r.sessionName === selectedSession &&
            r.termName === selectedTerm
          ),
      );
      return [...rest, optimisticRecord];
    });

    try {
      const res = await authFetch('/api/sms/results/cell', {
        method: 'PUT',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          studentId,
          subjectName,
          sessionName: selectedSession,
          termName: selectedTerm,
          caScore: caVal,
          examScore: exVal,
        }),
      });
      const d = (await res.json()) as { result?: StudentResultRecord | null; error?: string };
      if (!res.ok) throw new Error(d.error || 'Failed to save score');

      if (d.result) {
        const confirmed = d.result;
        setResults((prev) => {
          const rest = prev.filter((r) => r.id !== 999999 && !(r.studentId === studentId && r.subjectName === subjectName && r.sessionName === selectedSession && r.termName === selectedTerm));
          return [...rest, confirmed];
        });
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Score save failed', 'error');
    } finally {
      setSavingCell(null);
    }
  };

  const handleSavePromotionRules = async (e: FormEvent) => {
    e.preventDefault();
    setSavingRules(true);
    try {
      const sanitizedPromote = Math.max(0, Math.min(100, Number(ruleDraft.promoteMinAvg) || 0));
      const sanitizedPass = Math.max(0, Math.min(sanitizedPromote, Number(ruleDraft.passMinAvg) || 0));
      const payloadCfg: PromotionRuleConfig = {
        ...ruleDraft,
        promoteMinAvg: sanitizedPromote,
        passMinAvg: sanitizedPass,
        termWeights: {
          first: Math.max(0, Math.min(100, Number(ruleDraft.termWeights.first) || 0)),
          second: Math.max(0, Math.min(100, Number(ruleDraft.termWeights.second) || 0)),
          third: Math.max(0, Math.min(100, Number(ruleDraft.termWeights.third) || 0)),
        },
        promoteLabel: ruleDraft.promoteLabel.trim() || 'PROMOTED',
        passLabel: ruleDraft.passLabel.trim() || 'PASS',
        repeatLabel: ruleDraft.repeatLabel.trim() || 'REPEAT',
      };
      const res = await authFetch('/api/sms/profile', {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ smsProfile: { promotionCfg: payloadCfg } }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Unable to save promotion rules');
      notify('Promotion & cumulative grading rules updated.', 'success');
      setPromoRulesModalOpen(false);
      await onRefreshBoot?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to save promotion rules', 'error');
    } finally {
      setSavingRules(false);
    }
  };

  const handleExecuteClassPromotion = async (e: FormEvent) => {
    e.preventDefault();
    if (!promoteTargetClass.trim()) {
      notify('Select the target next class arm.', 'error');
      return;
    }
    const eligibleIds = classStudents
      .filter((st) => {
        const status = cumulativeMap.get(st.id)?.decision.status;
        return status === 'PROMOTED' || (includePassInPromotion && status === 'PASS');
      })
      .map((st) => st.id);

    if (eligibleIds.length === 0) {
      notify('No eligible students match the selected promotion threshold.', 'error');
      return;
    }

    setPromotingBatch(true);
    try {
      const res = await authFetch('/api/sms/students/promote', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          studentIds: eligibleIds,
          targetClassName: promoteTargetClass.trim(),
          sessionName: selectedSession,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { promotedCount?: number; error?: string };
      if (!res.ok) throw new Error(data.error || 'Promotion failed');
      notify(`Promoted ${data.promotedCount ?? eligibleIds.length} student(s) to ${promoteTargetClass}.`, 'success');
      setPromoteClassModalOpen(false);
      await loadData();
      await onRefreshBoot?.();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Promotion failed', 'error');
    } finally {
      setPromotingBatch(false);
    }
  };

  const handleExportCumulativeExcel = () => {
    const headers: unknown[] = [
      'Admission No',
      'Full Name',
      'Stream',
      `${termSlots.first} Avg`,
      `${termSlots.second} Avg`,
      `${termSlots.third} Avg`,
      'Cumulative Avg',
      'Position',
      'Verdict',
    ];
    const rows = filteredCumulativeStudents.map((st) => {
      const cum = cumulativeMap.get(st.id);
      return [
        st.admissionNo,
        st.fullName,
        st.stream || 'General',
        cum?.firstTermAvg !== null && cum?.firstTermAvg !== undefined ? cum.firstTermAvg.toFixed(1) : '-',
        cum?.secondTermAvg !== null && cum?.secondTermAvg !== undefined ? cum.secondTermAvg.toFixed(1) : '-',
        cum?.thirdTermAvg !== null && cum?.thirdTermAvg !== undefined ? cum.thirdTermAvg.toFixed(1) : '-',
        cum?.cumulativeAvg !== null && cum?.cumulativeAvg !== undefined ? cum.cumulativeAvg.toFixed(1) : '-',
        computeOrdinal(cum?.pos),
        cum?.decision.label || 'PENDING',
      ];
    });
    exportAoAToXlsx(`Cumulative_${selectedClass}_${selectedSession}.xlsx`, 'Cumulative', [headers, ...rows]);
  };

  const handleExportBroadsheet = () => {
    if (entryMode === 'cumulative') {
      handleExportCumulativeExcel();
      return;
    }
    const headers: unknown[] = ['Admission No', 'Full Name'];
    visibleSubjects.forEach((sub) => {
      headers.push(`${sub} CA`, `${sub} Exam`, `${sub} Total`);
    });
    headers.push('Grand Total', 'Average', 'Position');

    const rows = classStudents.map((st) => {
      const row: unknown[] = [st.admissionNo, st.fullName];
      visibleSubjects.forEach((sub) => {
        const r = results.find(
          (x) => x.studentId === st.id && x.subjectName === sub && x.sessionName === selectedSession && x.termName === selectedTerm,
        );
        const tot = r && (r.caScore !== null || r.examScore !== null) ? (r.caScore ?? 0) + (r.examScore ?? 0) : '';
        row.push(r?.caScore ?? '', r?.examScore ?? '', tot);
      });
      const stStat = rankingMap.get(st.id);
      row.push(stStat?.total ?? 0, stStat?.count ? stStat.avg.toFixed(1) : '0.0', computeOrdinal(stStat?.pos));
      return row;
    });

    exportAoAToXlsx(`Broadsheet_${selectedClass}_${selectedTerm}.xlsx`, 'Broadsheet', [headers, ...rows]);
  };

  const handleDownloadScoreTemplate = () => {
    const headers: unknown[] = ['Admission No', 'Full Name'];
    visibleSubjects.forEach((sub) => {
      headers.push(`${sub} CA`, `${sub} Exam`);
    });
    const rows = classStudents.map((st) => {
      const row: unknown[] = [st.admissionNo, st.fullName];
      visibleSubjects.forEach(() => {
        row.push('', '');
      });
      return row;
    });
    exportAoAToXlsx(`ScoreSheet_${selectedClass}.xlsx`, 'Scores', [headers, ...rows]);
  };

  const handleImportScores = async (file: File) => {
    try {
      const rows = await parseSpreadsheetFile(file);
      const res = await authFetch('/api/sms/results/import', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          className: selectedClass,
          sessionName: selectedSession,
          termName: selectedTerm,
          rows,
        }),
      });
      const d = (await res.json()) as { savedScores?: number; matchedStudents?: number; errors?: string[]; error?: string };
      if (!res.ok) throw new Error(d.error || 'Import failed');
      notify(
        `Saved ${d.savedScores ?? 0} scores across ${d.matchedStudents ?? 0} students${d.errors?.length ? ` · Issues: ${d.errors.join('; ')}` : ''}.`,
        d.errors?.length ? 'info' : 'success',
      );
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Score import failed', 'error');
    }
  };

  const currentSeqSubject = classSubjects[seqSubIdx] || classSubjects[0] || '';
  const breakdownStudent = breakdownStudentId ? classStudents.find((s) => s.id === breakdownStudentId) || null : null;
  const breakdownSummary = breakdownStudent ? cumulativeMap.get(breakdownStudent.id) || null : null;

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
              <FileSpreadsheet className="w-4 h-4 text-[#1b6b44]" /> Broadsheet, Cumulative &amp; Score Entry
            </h2>
            <p className="text-xs text-slate-500">
              Enter termly scores Subject-by-Subject or Full Grid, or switch to Cumulative (1st–3rd Term) to view annual promotion verdicts. CA Max: <span className="font-mono font-semibold">{caMax}</span> · Exam Max: <span className="font-mono font-semibold">{exMax}</span>
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div className="inline-flex flex-wrap rounded-lg border border-slate-300 dark:border-neutral-700 p-0.5 bg-slate-50 dark:bg-neutral-900 text-xs">
              <button
                type="button"
                onClick={() => setEntryMode('subject_sequence')}
                className={`px-3 py-1 rounded-md font-medium cursor-pointer transition ${entryMode === 'subject_sequence' ? 'bg-[#1b6b44] text-white shadow' : 'text-slate-600 dark:text-slate-300'}`}
              >
                Subject-by-Subject Mode
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('grid')}
                className={`px-3 py-1 rounded-md font-medium cursor-pointer transition ${entryMode === 'grid' ? 'bg-[#1b6b44] text-white shadow' : 'text-slate-600 dark:text-slate-300'}`}
              >
                Full Grid Mode
              </button>
              <button
                type="button"
                onClick={() => setEntryMode('cumulative')}
                className={`px-3 py-1 rounded-md font-medium cursor-pointer transition ${entryMode === 'cumulative' ? 'bg-[#1b6b44] text-white shadow' : 'text-slate-600 dark:text-slate-300'}`}
              >
                Cumulative (1st–3rd Term)
              </button>
            </div>
            {entryMode !== 'cumulative' && (
              <>
                <button
                  type="button"
                  onClick={handleDownloadScoreTemplate}
                  className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Template
                </button>
                <label className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> Import
                  <input
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (f) void handleImportScores(f);
                      e.target.value = '';
                    }}
                  />
                </label>
              </>
            )}
            <button
              type="button"
              onClick={handleExportBroadsheet}
              className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> {entryMode === 'cumulative' ? 'Export Cumulative' : 'Export'}
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-neutral-800">
          <div>
            <label className="block font-semibold mb-1">Class</label>
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              {classOptions.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label className="block font-semibold mb-1">Session</label>
            <select
              value={selectedSession}
              onChange={(e) => setSelectedSession(e.target.value)}
              className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              {boot.sessions.map((s) => (
                <option key={s.id} value={s.name}>
                  {s.name}
                </option>
              ))}
            </select>
          </div>
          {entryMode !== 'cumulative' ? (
            <div>
              <label className="block font-semibold mb-1">Term</label>
              <select
                value={selectedTerm}
                onChange={(e) => setSelectedTerm(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                {boot.terms.map((t) => (
                  <option key={t.id} value={t.name}>
                    {t.name}
                  </option>
                ))}
              </select>
            </div>
          ) : (
            <div>
              <label className="block font-semibold mb-1">Stream Filter</label>
              <select
                value={cumStreamFilter}
                onChange={(e) => setCumStreamFilter(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                <option value="ALL">All Streams</option>
                {STREAM_DEPARTMENTS.map((dept) => (
                  <option key={dept} value={dept}>
                    {dept}
                  </option>
                ))}
              </select>
            </div>
          )}
          {entryMode === 'grid' && (
            <div>
              <label className="block font-semibold mb-1">Subject Focus</label>
              <select
                value={selectedSubject}
                onChange={(e) => setSelectedSubject(e.target.value)}
                className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                <option value="ALL">All Class Subjects ({classSubjects.length})</option>
                {classSubjects.map((sub) => (
                  <option key={sub} value={sub}>
                    {sub}
                  </option>
                ))}
              </select>
            </div>
          )}
          {entryMode === 'cumulative' && (
            <div>
              <label className="block font-semibold mb-1">Verdict Filter</label>
              <select
                value={cumVerdictFilter}
                onChange={(e) => setCumVerdictFilter(e.target.value as typeof cumVerdictFilter)}
                className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                <option value="ALL">All Verdicts</option>
                <option value="PROMOTED">{promoRules.promoteLabel} (&ge; {promoRules.promoteMinAvg}%)</option>
                <option value="PASS">{promoRules.passLabel} ({promoRules.passMinAvg}%–&lt;{promoRules.promoteMinAvg}%)</option>
                <option value="REPEAT">{promoRules.repeatLabel} (&lt; {promoRules.passMinAvg}%)</option>
                <option value="PENDING">Pending (No Scores)</option>
              </select>
            </div>
          )}
        </div>
      </div>

      {entryMode === 'cumulative' ? (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-1.5">
                  <Award className="w-4 h-4 text-[#1b6b44]" /> 1st–3rd Term Cumulative Summary &amp; Promotion Status
                </h3>
                <p className="text-slate-500 mt-0.5 tabular-nums">
                  Active Rules ({promoRules.weightingMode === 'weighted_terms'
                    ? `Weighted: ${promoRules.termWeights.first}% / ${promoRules.termWeights.second}% / ${promoRules.termWeights.third}%`
                    : 'Equal Mean of Completed Terms'}):{' '}
                  <strong className="text-emerald-700 dark:text-emerald-400">
                    {promoRules.promoteLabel} &ge; {promoRules.promoteMinAvg}%
                  </strong>{' '}
                  ·{' '}
                  <strong className="text-amber-700 dark:text-amber-400">
                    {promoRules.passLabel} {promoRules.passMinAvg}%–&lt;{promoRules.promoteMinAvg}%
                  </strong>{' '}
                  ·{' '}
                  <strong className="text-rose-700 dark:text-rose-400">
                    {promoRules.repeatLabel} &lt; {promoRules.passMinAvg}%
                  </strong>
                </p>
              </div>
              {isAdmin && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRuleDraft(resolvePromotionRules(boot.school.smsProfile));
                      setPromoRulesModalOpen(true);
                    }}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-[#1b6b44]" /> Customize Promotion Averages
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const otherArms = boot.classArms.map((c) => c.name).filter((n) => n !== selectedClass);
                      setPromoteTargetClass(otherArms[0] || selectedClass);
                      setIncludePassInPromotion(false);
                      setPromoteClassModalOpen(true);
                    }}
                    className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeftRight className="w-3.5 h-3.5" /> Promote Class Students
                  </button>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-1">
              <div className="rounded-lg border border-slate-200 dark:border-neutral-800 px-3 py-2.5 bg-slate-50/70 dark:bg-neutral-900/50">
                <span className="text-[11px] text-slate-500 block">Total in Class</span>
                <span className="text-lg font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                  {cumulativeCounts.total}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-neutral-800 px-3 py-2.5 bg-slate-50/70 dark:bg-neutral-900/50">
                <span className="text-[11px] text-slate-500 block">{promoRules.promoteLabel}</span>
                <span className="text-lg font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
                  {cumulativeCounts.promoted}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-neutral-800 px-3 py-2.5 bg-slate-50/70 dark:bg-neutral-900/50">
                <span className="text-[11px] text-slate-500 block">{promoRules.passLabel}</span>
                <span className="text-lg font-bold font-mono tabular-nums text-amber-700 dark:text-amber-400">
                  {cumulativeCounts.pass}
                </span>
              </div>
              <div className="rounded-lg border border-slate-200 dark:border-neutral-800 px-3 py-2.5 bg-slate-50/70 dark:bg-neutral-900/50">
                <span className="text-[11px] text-slate-500 block">{promoRules.repeatLabel}</span>
                <span className="text-lg font-bold font-mono tabular-nums text-rose-700 dark:text-rose-400">
                  {cumulativeCounts.repeat}
                </span>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl overflow-x-auto">
            {loading ? (
              <div className="py-10 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-[#1b6b44]" />
              </div>
            ) : filteredCumulativeStudents.length === 0 ? (
              <p className="py-10 text-center text-xs text-slate-500">
                No students match the selected class or filter criteria.
              </p>
            ) : (
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-slate-50 dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 text-slate-600 dark:text-slate-300">
                    <th className="py-2.5 px-3">Admission No</th>
                    <th className="py-2.5 px-3">Student Name</th>
                    <th className="py-2.5 px-3">Stream</th>
                    <th className="py-2.5 px-3 text-right">{termSlots.first}</th>
                    <th className="py-2.5 px-3 text-right">{termSlots.second}</th>
                    <th className="py-2.5 px-3 text-right">{termSlots.third}</th>
                    <th className="py-2.5 px-3 text-right">Cum Avg</th>
                    <th className="py-2.5 px-3 text-center">Pos</th>
                    <th className="py-2.5 px-3">Verdict</th>
                    <th className="py-2.5 px-3 text-right">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredCumulativeStudents.map((st) => {
                    const cum = cumulativeMap.get(st.id);
                    const verdictTone =
                      cum?.decision.tone === 'emerald'
                        ? 'text-emerald-700 dark:text-emerald-400'
                        : cum?.decision.tone === 'amber'
                          ? 'text-amber-700 dark:text-amber-400'
                          : cum?.decision.tone === 'rose'
                            ? 'text-rose-700 dark:text-rose-400'
                            : 'text-slate-500';
                    return (
                      <tr
                        key={st.id}
                        className="border-b border-slate-100 dark:border-neutral-800/70 hover:bg-slate-50/70 dark:hover:bg-neutral-900/40"
                      >
                        <td className="py-2.5 px-3 font-mono whitespace-nowrap">{st.admissionNo}</td>
                        <td className="py-2.5 px-3 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                          {st.fullName}
                        </td>
                        <td className="py-2.5 px-3 text-slate-600 dark:text-slate-300">{st.stream || 'General'}</td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {cum?.firstTermAvg !== null && cum?.firstTermAvg !== undefined ? `${cum.firstTermAvg.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {cum?.secondTermAvg !== null && cum?.secondTermAvg !== undefined ? `${cum.secondTermAvg.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {cum?.thirdTermAvg !== null && cum?.thirdTermAvg !== undefined ? `${cum.thirdTermAvg.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-slate-900 dark:text-white">
                          {cum?.cumulativeAvg !== null && cum?.cumulativeAvg !== undefined ? `${cum.cumulativeAvg.toFixed(1)}%` : '—'}
                        </td>
                        <td className="py-2.5 px-3 text-center font-mono tabular-nums font-bold text-[#1b6b44] dark:text-emerald-400">
                          {computeOrdinal(cum?.pos)}
                        </td>
                        <td className={`py-2.5 px-3 font-bold whitespace-nowrap ${verdictTone}`}>
                          {cum?.decision.label || 'PENDING'}
                        </td>
                        <td className="py-2.5 px-3 text-right">
                          <button
                            type="button"
                            onClick={() => setBreakdownStudentId(st.id)}
                            className="text-[#1b6b44] dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                          >
                            Subjects
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}
          </div>
        </div>
      ) : entryMode === 'subject_sequence' ? (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100 dark:border-neutral-800">
            <div>
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 bg-[#1b6b44]/10 text-[#1b6b44] dark:text-emerald-400 font-mono text-xs rounded font-bold">
                  Subject {seqSubIdx + 1} of {classSubjects.length || 1}
                </span>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {currentSeqSubject || 'No Subject Available'}
                </h3>
              </div>
              <p className="text-xs text-slate-500 mt-0.5">
                Finish entering scores for all students in <span className="font-semibold">{selectedClass}</span> for this subject, then click Next Subject.
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={seqSubIdx === 0}
                onClick={() => setSeqSubIdx((i) => Math.max(0, i - 1))}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium disabled:opacity-40 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
              >
                ← Previous Subject
              </button>
              <button
                type="button"
                disabled={seqSubIdx >= classSubjects.length - 1}
                onClick={() => setSeqSubIdx((i) => Math.min(classSubjects.length - 1, i + 1))}
                className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] text-white text-xs font-semibold disabled:opacity-40 cursor-pointer hover:bg-[#145335]"
              >
                Next Subject →
              </button>
            </div>
          </div>

          {loading ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-[#1b6b44]" />
            </div>
          ) : classStudents.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">No students enrolled in {selectedClass}.</p>
          ) : !currentSeqSubject ? (
            <p className="py-8 text-center text-xs text-slate-500">No subjects assigned for {selectedClass}.</p>
          ) : (
            <div className="space-y-2">
              <div className="grid grid-cols-12 gap-2 px-3 py-1.5 bg-slate-50 dark:bg-neutral-900 rounded-lg text-xs font-semibold text-slate-600 dark:text-slate-300">
                <div className="col-span-6 sm:col-span-5">Student Name &amp; Admission No</div>
                <div className="col-span-2 text-center">CA Score ({caMax})</div>
                <div className="col-span-2 text-center">Exam Score ({exMax})</div>
                <div className="col-span-2 sm:col-span-3 text-right">Total &amp; Grade</div>
              </div>

              <div className="space-y-1.5 max-h-[500px] overflow-y-auto pr-1">
                {classStudents.map((st) => {
                  const rec = results.find(
                    (r) =>
                      r.studentId === st.id &&
                      r.subjectName === currentSeqSubject &&
                      r.sessionName === selectedSession &&
                      r.termName === selectedTerm,
                  );
                  const hasVal = rec && (rec.caScore !== null || rec.examScore !== null);
                  const tot = hasVal ? (rec.caScore ?? 0) + (rec.examScore ?? 0) : null;
                  const g = gradeForScore(tot, boot.grades);
                  const isSaving = savingCell === `${st.id}_${currentSeqSubject}`;

                  return (
                    <div
                      key={st.id}
                      className="grid grid-cols-12 gap-2 items-center px-3 py-2 border border-slate-100 dark:border-neutral-800 rounded-lg bg-white dark:bg-neutral-900/50 hover:border-slate-300 dark:hover:border-neutral-700 transition"
                    >
                      <div className="col-span-6 sm:col-span-5">
                        <div className="font-semibold text-slate-900 dark:text-white text-xs">{st.fullName}</div>
                        <div className="font-mono text-[10px] text-slate-500">{st.admissionNo}</div>
                      </div>
                      <div className="col-span-2 flex justify-center">
                        <input
                          type="number"
                          min={0}
                          max={caMax}
                          defaultValue={rec?.caScore ?? ''}
                          key={`seq_ca_${st.id}_${currentSeqSubject}_${rec?.caScore ?? 'x'}`}
                          onBlur={(e) => {
                            const raw = e.target.value.trim();
                            const nextCa = raw === '' ? null : Math.min(caMax, Math.max(0, Number(raw)));
                            if (nextCa !== (rec?.caScore ?? null)) {
                              void saveCell(st.id, currentSeqSubject, nextCa, rec?.examScore ?? null);
                            }
                          }}
                          className="w-16 px-2 py-1.5 text-center font-mono text-xs border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                          placeholder="CA"
                        />
                      </div>
                      <div className="col-span-2 flex justify-center">
                        <input
                          type="number"
                          min={0}
                          max={exMax}
                          defaultValue={rec?.examScore ?? ''}
                          key={`seq_ex_${st.id}_${currentSeqSubject}_${rec?.examScore ?? 'x'}`}
                          onBlur={(e) => {
                            const raw = e.target.value.trim();
                            const nextEx = raw === '' ? null : Math.min(exMax, Math.max(0, Number(raw)));
                            if (nextEx !== (rec?.examScore ?? null)) {
                              void saveCell(st.id, currentSeqSubject, rec?.caScore ?? null, nextEx);
                            }
                          }}
                          className="w-16 px-2 py-1.5 text-center font-mono text-xs border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                          placeholder="Exam"
                        />
                      </div>
                      <div className="col-span-2 sm:col-span-3 text-right font-mono text-xs flex items-center justify-end gap-2">
                        {isSaving ? (
                          <Loader2 className="w-4 h-4 animate-spin text-[#1b6b44]" />
                        ) : tot !== null ? (
                          <div>
                            <span className="font-bold text-slate-900 dark:text-white">{tot}</span>
                            <span className="ml-1 text-[10px] font-semibold text-[#1b6b44] dark:text-emerald-400">
                              {g.grade}
                            </span>
                          </div>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="flex justify-between items-center pt-3 border-t border-slate-100 dark:border-neutral-800 text-xs">
                <span className="text-slate-500">
                  Scores save automatically when you click outside input boxes.
                </span>
                {seqSubIdx < classSubjects.length - 1 ? (
                  <button
                    type="button"
                    onClick={() => setSeqSubIdx((i) => i + 1)}
                    className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer"
                  >
                    Finish {currentSeqSubject} &amp; Proceed to Next Subject →
                  </button>
                ) : (
                  <span className="text-[#1b6b44] dark:text-emerald-400 font-bold">
                    All class subjects reviewed for {selectedClass}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      ) : (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 overflow-x-auto">
          {loading ? (
            <div className="py-10 flex justify-center">
              <Loader2 className="w-5 h-5 animate-spin text-[#1b6b44]" />
            </div>
          ) : classStudents.length === 0 ? (
            <p className="py-8 text-center text-xs text-slate-500">No students enrolled in {selectedClass}.</p>
          ) : (
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="bg-slate-50 dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 text-left">
                  <th className="py-2 px-2.5 sticky left-0 bg-slate-50 dark:bg-neutral-900">Student</th>
                  {visibleSubjects.map((sub) => (
                    <th key={sub} className="py-2 px-2.5 text-center border-l border-slate-200 dark:border-neutral-800 min-w-[155px]">
                      <div className="font-semibold text-slate-800 dark:text-slate-100 truncate max-w-[155px]" title={sub}>
                        {sub}
                      </div>
                      <div className="text-[10px] font-normal text-slate-500">CA({caMax}) · Exam({exMax}) · Tot</div>
                    </th>
                  ))}
                  <th className="py-2 px-2.5 text-right border-l border-slate-200 dark:border-neutral-800">Total</th>
                  <th className="py-2 px-2.5 text-right">Avg</th>
                  <th className="py-2 px-2.5 text-center">Pos</th>
                </tr>
              </thead>
              <tbody>
                {classStudents.map((st) => {
                  const stat = rankingMap.get(st.id);
                  return (
                    <tr key={st.id} className="border-b border-slate-100 dark:border-neutral-800/70">
                      <td className="py-2 px-2.5 sticky left-0 bg-white dark:bg-[#16221b]">
                        <div className="font-semibold text-slate-900 dark:text-white whitespace-nowrap">{st.fullName}</div>
                        <div className="text-[11px] font-mono text-slate-500">{st.admissionNo}</div>
                      </td>
                      {visibleSubjects.map((sub) => {
                        const rec = results.find(
                          (r) =>
                            r.studentId === st.id &&
                            r.subjectName === sub &&
                            r.sessionName === selectedSession &&
                            r.termName === selectedTerm,
                        );
                        const hasVal = rec && (rec.caScore !== null || rec.examScore !== null);
                        const tot = hasVal ? (rec.caScore ?? 0) + (rec.examScore ?? 0) : null;
                        const g = gradeForScore(tot, boot.grades);
                        const isSaving = savingCell === `${st.id}_${sub}`;
                        return (
                          <td key={sub} className="py-1.5 px-2 border-l border-slate-100 dark:border-neutral-800">
                            <div className="flex items-center justify-center gap-1">
                              <input
                                type="number"
                                min={0}
                                max={caMax}
                                defaultValue={rec?.caScore ?? ''}
                                key={`ca_${st.id}_${sub}_${rec?.caScore ?? 'x'}`}
                                onBlur={(e) => {
                                  const raw = e.target.value.trim();
                                  const nextCa = raw === '' ? null : Math.min(caMax, Math.max(0, Number(raw)));
                                  if (nextCa !== (rec?.caScore ?? null)) {
                                    void saveCell(st.id, sub, nextCa, rec?.examScore ?? null);
                                  }
                                }}
                                className="w-12 px-1 py-1 text-center font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                                title="CA Score"
                              />
                              <input
                                type="number"
                                min={0}
                                max={exMax}
                                defaultValue={rec?.examScore ?? ''}
                                key={`ex_${st.id}_${sub}_${rec?.examScore ?? 'x'}`}
                                onBlur={(e) => {
                                  const raw = e.target.value.trim();
                                  const nextEx = raw === '' ? null : Math.min(exMax, Math.max(0, Number(raw)));
                                  if (nextEx !== (rec?.examScore ?? null)) {
                                    void saveCell(st.id, sub, rec?.caScore ?? null, nextEx);
                                  }
                                }}
                                className="w-12 px-1 py-1 text-center font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                                title="Exam Score"
                              />
                              <div className="w-10 text-center font-mono">
                                {isSaving ? (
                                  <Loader2 className="w-3 h-3 animate-spin mx-auto text-[#1b6b44]" />
                                ) : tot !== null ? (
                                  <span className="font-bold text-slate-800 dark:text-slate-100">
                                    {tot}
                                    <span className="block text-[10px] font-normal text-slate-500">{g.grade}</span>
                                  </span>
                                ) : (
                                  <span className="text-slate-400">—</span>
                                )}
                              </div>
                            </div>
                          </td>
                        );
                      })}
                      <td className="py-2 px-2.5 text-right font-mono font-bold border-l border-slate-100 dark:border-neutral-800">
                        {stat?.total ?? 0}
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono tabular-nums">
                        {stat?.count ? `${stat.avg.toFixed(1)}%` : '—'}
                      </td>
                      <td className="py-2 px-2.5 text-center font-mono font-bold text-[#1b6b44] dark:text-emerald-400">
                        {computeOrdinal(stat?.pos)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      )}

      {breakdownStudent && breakdownSummary && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl max-w-2xl w-full p-5 space-y-4 text-xs shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-2.5">
              <div>
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  {breakdownStudent.fullName} · 1st–3rd Term Breakdown
                </h3>
                <p className="text-slate-500 font-mono">
                  {breakdownStudent.admissionNo} · {breakdownStudent.className} ({breakdownStudent.stream || 'General'}) · {selectedSession}
                </p>
              </div>
              <button type="button" onClick={() => setBreakdownStudentId(null)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="max-h-80 overflow-y-auto border border-slate-200 dark:border-neutral-800 rounded-lg">
              <table className="w-full text-xs text-left">
                <thead>
                  <tr className="bg-slate-50 dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800">
                    <th className="py-2 px-3">Subject</th>
                    <th className="py-2 px-3 text-right">{termSlots.first}</th>
                    <th className="py-2 px-3 text-right">{termSlots.second}</th>
                    <th className="py-2 px-3 text-right">{termSlots.third}</th>
                    <th className="py-2 px-3 text-right">Cumulative</th>
                    <th className="py-2 px-3 text-center">Grade</th>
                  </tr>
                </thead>
                <tbody>
                  {breakdownSummary.subjects.map((row) => {
                    const g = gradeForScore(row.cumulative, boot.grades);
                    return (
                      <tr key={row.subjectName} className="border-b border-slate-100 dark:border-neutral-800/70">
                        <td className="py-1.5 px-3 font-medium">{row.subjectName}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{row.firstTerm ?? '—'}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{row.secondTerm ?? '—'}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums">{row.thirdTerm ?? '—'}</td>
                        <td className="py-1.5 px-3 text-right font-mono tabular-nums font-bold">
                          {row.cumulative !== null ? row.cumulative.toFixed(1) : '—'}
                        </td>
                        <td className="py-1.5 px-3 text-center font-mono font-bold text-[#1b6b44] dark:text-emerald-400">
                          {g.grade || '—'}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
              <div className="font-mono tabular-nums space-x-4">
                <span>
                  Cum Avg:{' '}
                  <strong>
                    {breakdownSummary.cumulativeAvg !== null ? `${breakdownSummary.cumulativeAvg.toFixed(1)}%` : '—'}
                  </strong>
                </span>
                <span>
                  Position: <strong>{computeOrdinal(breakdownSummary.pos)}</strong>
                </span>
                <span>
                  Verdict: <strong>{breakdownSummary.decision.label}</strong>
                </span>
              </div>
              <button
                type="button"
                onClick={() => setBreakdownStudentId(null)}
                className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {promoRulesModalOpen && isAdmin && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <form
            onSubmit={handleSavePromotionRules}
            className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl max-w-lg w-full p-5 space-y-4 text-xs shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-[#1b6b44]" /> Customize Promotion, Pass &amp; Repeat Averages
              </h3>
              <button type="button" onClick={() => setPromoRulesModalOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>

            <label className="flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={ruleDraft.enableCumulativeDefault}
                onChange={(e) => setRuleDraft((d) => ({ ...d, enableCumulativeDefault: e.target.checked }))}
                className="w-4 h-4 rounded accent-[#1b6b44]"
              />
              Enable 1st–3rd Term Cumulative &amp; Promotion Verdict by default on Report Cards &amp; Broadsheets
            </label>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Promotion Minimum Average (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={ruleDraft.promoteMinAvg}
                  onChange={(e) => setRuleDraft((d) => ({ ...d, promoteMinAvg: Number(e.target.value) }))}
                  className="w-full px-3 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Pass Minimum Average (%)</label>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={ruleDraft.passMinAvg}
                  onChange={(e) => setRuleDraft((d) => ({ ...d, passMinAvg: Number(e.target.value) }))}
                  className="w-full px-3 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
            </div>

            <div>
              <label className="block font-semibold mb-1">Cumulative Formula</label>
              <select
                value={ruleDraft.weightingMode}
                onChange={(e) =>
                  setRuleDraft((d) => ({
                    ...d,
                    weightingMode: e.target.value as PromotionRuleConfig['weightingMode'],
                  }))
                }
                className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                <option value="average_of_terms">Equal Mean of Completed Terms (e.g. (1st + 2nd + 3rd) / 3)</option>
                <option value="weighted_terms">Weighted Term Percentages (Custom 1st / 2nd / 3rd Weights)</option>
              </select>
            </div>

            {ruleDraft.weightingMode === 'weighted_terms' && (
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="block font-semibold mb-1">1st Term %</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={ruleDraft.termWeights.first}
                    onChange={(e) =>
                      setRuleDraft((d) => ({
                        ...d,
                        termWeights: { ...d.termWeights, first: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">2nd Term %</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={ruleDraft.termWeights.second}
                    onChange={(e) =>
                      setRuleDraft((d) => ({
                        ...d,
                        termWeights: { ...d.termWeights, second: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1">3rd Term %</label>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={ruleDraft.termWeights.third}
                    onChange={(e) =>
                      setRuleDraft((d) => ({
                        ...d,
                        termWeights: { ...d.termWeights, third: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
              </div>
            )}

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block font-semibold mb-1">Promoted Label</label>
                <input
                  value={ruleDraft.promoteLabel}
                  onChange={(e) => setRuleDraft((d) => ({ ...d, promoteLabel: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Pass Label</label>
                <input
                  value={ruleDraft.passLabel}
                  onChange={(e) => setRuleDraft((d) => ({ ...d, passLabel: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Repeat Label</label>
                <input
                  value={ruleDraft.repeatLabel}
                  onChange={(e) => setRuleDraft((d) => ({ ...d, repeatLabel: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setPromoRulesModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={savingRules}
                className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {savingRules && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Save Promotion Rules
              </button>
            </div>
          </form>
        </div>
      )}

      {promoteClassModalOpen && isAdmin && (
        <div className="fixed inset-0 z-50 bg-black/55 flex items-center justify-center p-4">
          <form
            onSubmit={handleExecuteClassPromotion}
            className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl max-w-md w-full p-5 space-y-4 text-xs shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-2.5">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Award className="w-4 h-4 text-[#1b6b44]" /> Promote Qualified Students ({selectedClass})
              </h3>
              <button type="button" onClick={() => setPromoteClassModalOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <p className="text-slate-600 dark:text-slate-300">
              Move students who meet the cumulative cutoff from <strong>{selectedClass}</strong> to the next class arm while students marked <strong>{promoRules.repeatLabel}</strong> remain in {selectedClass}.
            </p>
            <div>
              <label className="block font-semibold mb-1">Target Next Class Arm *</label>
              <select
                value={promoteTargetClass}
                onChange={(e) => setPromoteTargetClass(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                {boot.classArms.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <label className="flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={includePassInPromotion}
                onChange={(e) => setIncludePassInPromotion(e.target.checked)}
                className="w-4 h-4 rounded accent-[#1b6b44]"
              />
              Also promote <strong>{promoRules.passLabel}</strong> students ({cumulativeCounts.pass}) alongside <strong>{promoRules.promoteLabel}</strong> students ({cumulativeCounts.promoted})
            </label>
            <div className="rounded-lg bg-slate-50 dark:bg-neutral-900 p-3 font-mono tabular-nums">
              Eligible to move: <strong>{cumulativeCounts.promoted + (includePassInPromotion ? cumulativeCounts.pass : 0)}</strong> student(s)
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setPromoteClassModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={promotingBatch}
                className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
              >
                {promotingBatch && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                Confirm Promotion
              </button>
            </div>
          </form>
        </div>
      )}

      {manualModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4">
          <div className="max-w-md w-full bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-6 space-y-4 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-3">
              <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                <Edit3 className="w-4 h-4 text-[#1b6b44]" /> Manual Student Score Entry
              </h3>
              <button type="button" onClick={() => setManualModalOpen(false)} className="text-slate-400 cursor-pointer">
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-3 text-xs">
              <div>
                <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Student</label>
                <select
                  value={manualStudentId}
                  onChange={(e) => setManualStudentId(Number(e.target.value))}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                >
                  {classStudents.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.fullName} ({st.admissionNo})
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Subject</label>
                <select
                  value={manualSubject}
                  onChange={(e) => setManualSubject(e.target.value)}
                  className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                >
                  {classSubjects.map((sub) => (
                    <option key={sub} value={sub}>
                      {sub}
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">
                    CA Score (Max {caMax})
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={caMax}
                    value={manualCa}
                    onChange={(e) => setManualCa(e.target.value)}
                    placeholder="e.g. 35"
                    className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">
                    Exam Score (Max {exMax})
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={exMax}
                    value={manualExam}
                    onChange={(e) => setManualExam(e.target.value)}
                    placeholder="e.g. 52"
                    className="w-full px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
              <button
                type="button"
                onClick={() => setManualModalOpen(false)}
                className="px-3 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 cursor-pointer text-xs"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={manualSaving || !manualStudentId || !manualSubject}
                onClick={async () => {
                  setManualSaving(true);
                  try {
                    const caNum = manualCa !== '' ? Number(manualCa) : null;
                    const exNum = manualExam !== '' ? Number(manualExam) : null;
                    await saveCell(manualStudentId, manualSubject, caNum, exNum);
                    notify('Score saved successfully.', 'success');
                    setManualModalOpen(false);
                    await loadData();
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Save failed', 'error');
                  } finally {
                    setManualSaving(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer text-xs disabled:opacity-50"
              >
                {manualSaving ? 'Saving...' : 'Save Student Score'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 3. AFFECTIVE / PSYCHOMOTOR DOMAINS & FORM MASTER COMMENTS VIEW
// =========================================================================
export function DomainsAndCommentsView({ schoolId, boot, user, notify }: AcademicOpsProps) {
  const isFormMaster = user.smsRole === 'Form Master' && Boolean(user.formClassName);
  const classOptions = useMemo(() => {
    const all = boot.classArms.map((c) => c.name);
    return isFormMaster && user.formClassName ? all.filter((n) => n === user.formClassName) : all;
  }, [boot.classArms, isFormMaster, user.formClassName]);

  const [selectedClass, setSelectedClass] = useState(classOptions[0] || '');
  useEffect(() => {
    if (classOptions.length > 0 && (!selectedClass || !classOptions.includes(selectedClass))) {
      setSelectedClass(classOptions[0]);
    }
  }, [classOptions, selectedClass]);
  const [selectedSession, setSelectedSession] = useState(boot.school.currentSession || boot.sessions[0]?.name || '2025/2026');
  const [selectedTerm, setSelectedTerm] = useState(boot.terms[0]?.name || 'First Term');

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [domains, setDomains] = useState<StudentDomainRecord[]>([]);
  const [results, setResults] = useState<StudentResultRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [savingId, setSavingId] = useState<number | null>(null);

  const affTraits = useMemo(
    () => parseTraitsList(boot.school.smsProfile?.affTraits, DEFAULT_AFF_TRAITS),
    [boot.school.smsProfile?.affTraits],
  );
  const psyTraits = useMemo(
    () => parseTraitsList(boot.school.smsProfile?.psyTraits, DEFAULT_PSY_TRAITS),
    [boot.school.smsProfile?.psyTraits],
  );

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const [sRes, dRes, rRes] = await Promise.all([
        authFetch('/api/sms/students', { headers: { 'x-school-id': String(schoolId) } }),
        authFetch(
          `/api/sms/domains?session=${encodeURIComponent(selectedSession)}&term=${encodeURIComponent(selectedTerm)}`,
          { headers: { 'x-school-id': String(schoolId) } },
        ),
        authFetch(
          `/api/sms/results?session=${encodeURIComponent(selectedSession)}&term=${encodeURIComponent(selectedTerm)}`,
          { headers: { 'x-school-id': String(schoolId) } },
        ),
      ]);
      setStudents(((await sRes.json()) as { students?: StudentRecord[] }).students ?? []);
      setDomains(((await dRes.json()) as { domains?: StudentDomainRecord[] }).domains ?? []);
      setResults(((await rRes.json()) as { results?: StudentResultRecord[] }).results ?? []);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Failed to load domain ratings', 'error');
    } finally {
      setLoading(false);
    }
  }, [schoolId, selectedSession, selectedTerm, notify]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const classStudents = useMemo(
    () => students.filter((s) => s.className === selectedClass),
    [students, selectedClass],
  );

  const domainClassSubjects = useMemo(() => getSubjectsForClass(boot, selectedClass), [boot, selectedClass]);

  const rankingMap = useMemo(
    () => computeClassRanking(classStudents, results, domainClassSubjects, selectedSession, selectedTerm),
    [classStudents, results, domainClassSubjects, selectedSession, selectedTerm],
  );

  const saveDomain = async (
    studentId: number,
    affective: Record<string, number>,
    psychomotor: Record<string, number>,
    formMasterComment: string,
  ) => {
    setSavingId(studentId);
    try {
      const res = await authFetch('/api/sms/domains', {
        method: 'PUT',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          studentId,
          sessionName: selectedSession,
          termName: selectedTerm,
          affective,
          psychomotor,
          formMasterComment,
        }),
      });
      const d = (await res.json()) as { domain?: StudentDomainRecord; error?: string };
      if (!res.ok) throw new Error(d.error || 'Failed to save ratings');
      if (d.domain) {
        setDomains((prev) => [...prev.filter((x) => x.studentId !== studentId), d.domain!]);
      }
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Save failed', 'error');
    } finally {
      setSavingId(null);
    }
  };

  const handleDownloadTemplate = () => {
    const headers: unknown[] = ['Admission No', 'Full Name', ...affTraits, ...psyTraits, 'Form Master Comment'];
    const rows = classStudents.map((st) => {
      const d = domains.find((x) => x.studentId === st.id);
      return [
        st.admissionNo,
        st.fullName,
        ...affTraits.map((t) => d?.affective?.[t] ?? 4),
        ...psyTraits.map((t) => d?.psychomotor?.[t] ?? 4),
        d?.formMasterComment || suggestFormMasterComment(rankingMap.get(st.id)?.avg ?? null, boot.school.smsProfile),
      ];
    });
    exportAoAToXlsx(`Domains_Comments_${selectedClass}.xlsx`, 'Domains', [headers, ...rows]);
  };

  const handleImportExcel = async (file: File) => {
    try {
      const rows = await parseSpreadsheetFile(file);
      const res = await authFetch('/api/sms/domains/import', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          className: selectedClass,
          sessionName: selectedSession,
          termName: selectedTerm,
          rows,
        }),
      });
      const d = (await res.json()) as { matched?: number; error?: string };
      if (!res.ok) throw new Error(d.error || 'Domain import failed');
      notify(`Updated behavioral domains for ${d.matched ?? 0} students.`, 'success');
      await loadData();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Domain import failed', 'error');
    }
  };

  return (
    <div className="space-y-4">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white">
              Affective & Psychomotor Domains + Form Master Comments
            </h2>
            <p className="text-xs text-slate-500">Rate 1 (Low) to 5 (Excellent) and customize Form Master remarks</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" /> Export / Template
            </button>
            <label className="px-3 py-1.5 rounded-lg bg-[#1b6b44] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer">
              <Upload className="w-3.5 h-3.5" /> Import Excel
              <input
                type="file"
                accept=".xlsx,.xls,.csv"
                className="hidden"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) void handleImportExcel(f);
                  e.target.value = '';
                }}
              />
            </label>
          </div>
        </div>

        <div className="grid sm:grid-cols-3 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-neutral-800">
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          >
            {classOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={selectedSession}
            onChange={(e) => setSelectedSession(e.target.value)}
            className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          >
            {boot.sessions.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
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

      {loading ? (
        <div className="py-10 flex justify-center">
          <Loader2 className="w-5 h-5 animate-spin text-[#1b6b44]" />
        </div>
      ) : (
        <div className="space-y-3">
          {classStudents.map((st) => {
            const dom = domains.find((d) => d.studentId === st.id);
            const aff = dom?.affective || {};
            const psy = dom?.psychomotor || {};
            const stat = rankingMap.get(st.id);
            const autoComment = suggestFormMasterComment(stat?.count ? stat.avg : null, boot.school.smsProfile);
            const comment = dom?.formMasterComment ?? '';
            return (
              <div
                key={st.id}
                className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 text-xs"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-neutral-800 pb-2">
                  <div>
                    <span className="font-bold text-sm text-slate-900 dark:text-white">{st.fullName}</span>
                    <span className="ml-2 font-mono text-slate-500">{st.admissionNo}</span>
                  </div>
                  <div className="flex items-center gap-3 font-mono text-slate-600 dark:text-slate-300">
                    <span>Avg: {stat?.count ? `${stat.avg.toFixed(1)}%` : '—'}</span>
                    <span>Pos: {computeOrdinal(stat?.pos)}</span>
                    {savingId === st.id && <Loader2 className="w-3.5 h-3.5 animate-spin text-[#1b6b44]" />}
                  </div>
                </div>

                <div className="grid lg:grid-cols-2 gap-4">
                  <div>
                    <p className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Affective Domain (1–5)</p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {affTraits.map((t) => (
                        <label key={t} className="flex items-center justify-between gap-1 bg-slate-50 dark:bg-neutral-900 px-2 py-1 rounded border border-slate-200 dark:border-neutral-800">
                          <span className="truncate">{t}</span>
                          <select
                            value={aff[t] ?? 4}
                            onChange={(e) => {
                              const nextAff = { ...aff, [t]: Number(e.target.value) };
                              void saveDomain(st.id, nextAff, psy, comment);
                            }}
                            className="bg-transparent font-mono font-bold"
                          >
                            {[1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
                  <div>
                    <p className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Psychomotor Domain (1–5)</p>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {psyTraits.map((t) => (
                        <label key={t} className="flex items-center justify-between gap-1 bg-slate-50 dark:bg-neutral-900 px-2 py-1 rounded border border-slate-200 dark:border-neutral-800">
                          <span className="truncate">{t}</span>
                          <select
                            value={psy[t] ?? 4}
                            onChange={(e) => {
                              const nextPsy = { ...psy, [t]: Number(e.target.value) };
                              void saveDomain(st.id, aff, nextPsy, comment);
                            }}
                            className="bg-transparent font-mono font-bold"
                          >
                            {[1, 2, 3, 4, 5].map((n) => (
                              <option key={n} value={n}>
                                {n}
                              </option>
                            ))}
                          </select>
                        </label>
                      ))}
                    </div>
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row gap-2 pt-1">
                  <input
                    type="text"
                    defaultValue={comment}
                    key={`fm_${st.id}_${comment}`}
                    placeholder={autoComment || "Form Master's termly remark..."}
                    onBlur={(e) => {
                      if (e.target.value !== comment) {
                        void saveDomain(st.id, aff, psy, e.target.value);
                      }
                    }}
                    className="flex-1 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                  {autoComment && (
                    <button
                      type="button"
                      onClick={() => void saveDomain(st.id, aff, psy, autoComment)}
                      className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-medium hover:bg-slate-50 dark:hover:bg-neutral-800 cursor-pointer whitespace-nowrap"
                    >
                      Use Suggested Remark
                    </button>
                  )}
                </div>
              </div>
            );
          })}
          {classStudents.length === 0 && (
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-8 text-center text-xs text-slate-500">
              No students found in {selectedClass}.
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// =========================================================================
// 4. ATTENDANCE (MANUAL REGISTER & ID CARD BARCODE SCANNER) VIEW
// =========================================================================
interface ScanHistoryEntry {
  key: string;
  student: StudentRecord;
  status: 'P' | 'L';
  alreadyMarked: boolean;
  scannedAt: string;
}

export function AttendanceAndQrView({ schoolId, boot, user, notify, onNavigate, onRefreshBoot, initialTab }: AcademicOpsProps) {
  const isFormMaster = user.smsRole === 'Form Master' && Boolean(user.formClassName);
  const classOptions = useMemo(() => {
    const all = boot.classArms.map((c) => c.name);
    return isFormMaster && user.formClassName ? all.filter((n) => n === user.formClassName) : all;
  }, [boot.classArms, isFormMaster, user.formClassName]);

  const [selectedClass, setSelectedClass] = useState(classOptions[0] || '');
  useEffect(() => {
    if (classOptions.length > 0 && (!selectedClass || !classOptions.includes(selectedClass))) {
      setSelectedClass(classOptions[0]);
    }
  }, [classOptions, selectedClass]);

  const [selectedSession, setSelectedSession] = useState(boot.school.currentSession || boot.sessions[0]?.name || '2025/2026');
  const [selectedTerm, setSelectedTerm] = useState(boot.terms[0]?.name || 'First Term');
  const [dateStr, setDateStr] = useState(new Date().toISOString().slice(0, 10));
  const [activeTab, setActiveTab] = useState<'manual' | 'voice' | 'barcode'>(initialTab || 'manual');

  useEffect(() => {
    if (initialTab) {
      setActiveTab(initialTab);
    }
  }, [initialTab]);

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [attendance, setAttendance] = useState<StudentAttendanceRecord[]>([]);
  const [teacherScans, setTeacherScans] = useState<TeacherScanRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  // Manual register filters + buffered edits
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'UNMARKED' | 'P' | 'A' | 'L'>('ALL');
  const [draftStatuses, setDraftStatuses] = useState<Record<number, 'P' | 'A' | 'L'>>({});

  // Voice Audio Roll Call state (Teacher Voice Clone + Student Speech Recognition)
  const [voiceModeFilter, setVoiceModeFilter] = useState<'unmarked' | 'all'>('unmarked');
  const [voiceAutoAdvance, setVoiceAutoAdvance] = useState(true);
  const [voiceAutoAbsentTimeout, setVoiceAutoAbsentTimeout] = useState(false);
  const [voiceUseIntroSample, setVoiceUseIntroSample] = useState(false);
  const [voiceRunning, setVoiceRunning] = useState(false);
  const [voiceStage, setVoiceStage] = useState<'idle' | 'speaking' | 'listening' | 'saving'>('idle');
  const [voiceQueueIdx, setVoiceQueueIdx] = useState(0);
  const [activeVoiceQueue, setActiveVoiceQueue] = useState<StudentRecord[]>([]);
  const [heardTranscript, setHeardTranscript] = useState('');
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [lastVoiceEngine, setLastVoiceEngine] = useState<'replicated-clone' | 'natural-hausa' | 'gemini-hd' | 'device-hausa' | 'device-fallback' | null>(null);
  const [voiceQuotaBlocked, setVoiceQuotaBlocked] = useState(false);
  const [recordedPhraseKeys, setRecordedPhraseKeys] = useState<Set<NaturalHausaPhraseKey>>(new Set());
  const [recordedStudentIds, setRecordedStudentIds] = useState<Set<number>>(new Set());
  const [recordingClipTarget, setRecordingClipTarget] = useState<string | null>(null);
  const [showNaturalStudio, setShowNaturalStudio] = useState(false);
  const clipRecorderRef = useRef<MediaRecorder | null>(null);
  const clipChunksRef = useRef<Blob[]>([]);
  const [micPermission, setMicPermission] = useState<MicPermissionState>('unknown');
  const [requestingMic, setRequestingMic] = useState(false);
  const [voiceLog, setVoiceLog] = useState<
    Array<{ key: string; student: StudentRecord; status: 'P' | 'A' | 'L'; phrase: string; time: string }>
  >([]);

  const voiceRunningRef = useRef(false);
  const recognitionRef = useRef<{ stop?: () => void; abort?: () => void } | null>(null);
  const voiceTimerRef = useRef<number | null>(null);
  const introAudioRef = useRef<HTMLAudioElement | null>(null);
  const rollCallAudioRef = useRef<HTMLAudioElement | null>(null);
  const audioUnlockedRef = useRef(false);
  const ttsAudioCacheRef = useRef<Map<string, string>>(new Map());
  const inFlightTtsRef = useRef<Map<string, Promise<string | null>>>(new Map());
  const cloudTtsPausedUntilRef = useRef<number>(0);
  const cloudTtsNotifiedRef = useRef<boolean>(false);

  // Barcode / ID Card Scanner state
  const [scanInput, setScanInput] = useState('');
  const [scanStatus, setScanStatus] = useState<'P' | 'L'>('P');
  const [scanScope, setScanScope] = useState<'class' | 'any'>(isFormMaster ? 'class' : 'any');
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [scanningCamera, setScanningCamera] = useState(false);
  const [processingScan, setProcessingScan] = useState(false);
  const [lastScanResult, setLastScanResult] = useState<ScanHistoryEntry | null>(null);
  const [scanLog, setScanLog] = useState<ScanHistoryEntry[]>([]);
  const [scanErrorBanner, setScanErrorBanner] = useState<string | null>(null);

  const barcodeInputRef = useRef<HTMLInputElement | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const recentScanGuardRef = useRef<Map<string, number>>(new Map());

  const totalTermDays = Number(boot.school.smsProfile?.attDays) || 60;

  const loadData = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true);
      try {
        const [sRes, aRes] = await Promise.all([
          authFetch('/api/sms/students', { headers: { 'x-school-id': String(schoolId) } }),
          authFetch(
            `/api/sms/attendance?session=${encodeURIComponent(selectedSession)}&term=${encodeURIComponent(selectedTerm)}`,
            { headers: { 'x-school-id': String(schoolId) } },
          ),
        ]);
        const sData = (await sRes.json()) as { students?: StudentRecord[] };
        const aData = (await aRes.json()) as { attendance?: StudentAttendanceRecord[]; teacherScans?: TeacherScanRecord[] };
        setStudents(sData.students ?? []);
        setAttendance(aData.attendance ?? []);
        setTeacherScans((aData.teacherScans ?? []).filter((t) => t.dateStr === dateStr));
      } catch (err) {
        notify(err instanceof Error ? err.message : 'Failed to load attendance', 'error');
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [schoolId, selectedSession, selectedTerm, dateStr, notify],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Clear local drafts when changing date, class, term, or session
  useEffect(() => {
    setDraftStatuses({});
  }, [selectedClass, selectedSession, selectedTerm, dateStr]);

  const stopCameraScanner = useCallback(async () => {
    if (scannerRef.current) {
      try {
        await scannerRef.current.stop();
      } catch {
        // ignore if already stopped
      }
      scannerRef.current = null;
    }
    setScanningCamera(false);
  }, []);

  const stopVoiceSession = useCallback(() => {
    voiceRunningRef.current = false;
    setVoiceRunning(false);
    setVoiceStage('idle');
    if (voiceTimerRef.current !== null) {
      window.clearTimeout(voiceTimerRef.current);
      voiceTimerRef.current = null;
    }
    if (introAudioRef.current) {
      try {
        introAudioRef.current.pause();
        introAudioRef.current.currentTime = 0;
      } catch {
        // ignore audio stop error
      }
      introAudioRef.current = null;
    }
    if (rollCallAudioRef.current) {
      try {
        rollCallAudioRef.current.onended = null;
        rollCallAudioRef.current.onerror = null;
        rollCallAudioRef.current.pause();
      } catch {
        // ignore audio stop error
      }
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.abort?.();
        recognitionRef.current.stop?.();
      } catch {
        // ignore speech recognition stop error
      }
      recognitionRef.current = null;
    }
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'barcode') {
      void stopCameraScanner();
    }
    if (activeTab !== 'voice') {
      stopVoiceSession();
    } else {
      void queryMicrophonePermission().then((st) => setMicPermission(st));
    }
  }, [activeTab, stopCameraScanner, stopVoiceSession]);

  useEffect(() => {
    stopVoiceSession();
  }, [selectedClass, selectedSession, selectedTerm, dateStr, stopVoiceSession]);

  useEffect(() => {
    return () => {
      if (scannerRef.current) {
        scannerRef.current.stop().catch(() => undefined);
        scannerRef.current = null;
      }
      stopVoiceSession();
    };
  }, [stopVoiceSession]);

  const playBeep = useCallback(
    (ok: boolean) => {
      if (!soundEnabled || typeof window === 'undefined') return;
      try {
        const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!AudioCtx) return;
        const ctx = new AudioCtx();
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = ok ? 'sine' : 'sawtooth';
        osc.frequency.setValueAtTime(ok ? 880 : 260, ctx.currentTime);
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (ok ? 0.14 : 0.24));
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + (ok ? 0.15 : 0.25));
      } catch {
        // audio blocked cleanly ignored
      }
    },
    [soundEnabled],
  );

  const classStudents = useMemo(
    () => students.filter((s) => s.className === selectedClass),
    [students, selectedClass],
  );

  // Day statuses combining server records with pending local drafts
  const dayStatusMap = useMemo(() => {
    const map = new Map<number, 'P' | 'A' | 'L'>();
    for (const rec of attendance) {
      if (rec.dateStr === dateStr && (rec.status === 'P' || rec.status === 'A' || rec.status === 'L')) {
        map.set(rec.studentId, rec.status);
      }
    }
    for (const [idStr, st] of Object.entries(draftStatuses)) {
      map.set(Number(idStr), st);
    }
    return map;
  }, [attendance, dateStr, draftStatuses]);

  const classSummary = useMemo(() => {
    let present = 0;
    let absent = 0;
    let late = 0;
    let unmarked = 0;
    for (const st of classStudents) {
      const s = dayStatusMap.get(st.id);
      if (s === 'P') present += 1;
      else if (s === 'A') absent += 1;
      else if (s === 'L') late += 1;
      else unmarked += 1;
    }
    return { total: classStudents.length, present, absent, late, unmarked };
  }, [classStudents, dayStatusMap]);

  const filteredClassStudents = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return classStudents.filter((st) => {
      if (q && !st.fullName.toLowerCase().includes(q) && !st.admissionNo.toLowerCase().includes(q)) {
        return false;
      }
      if (statusFilter === 'ALL') return true;
      const cur = dayStatusMap.get(st.id);
      if (statusFilter === 'UNMARKED') return !cur;
      return cur === statusFilter;
    });
  }, [classStudents, searchQuery, statusFilter, dayStatusMap]);

  const pendingCount = Object.keys(draftStatuses).length;

  const markBatch = async (items: Array<{ studentId: number; status: 'P' | 'A' | 'L' }>, clearDrafts = false) => {
    if (items.length === 0) return;
    setSaving(true);
    try {
      const res = await authFetch('/api/sms/attendance/mark', {
        method: 'PUT',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ sessionName: selectedSession, termName: selectedTerm, dateStr, items }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error || 'Failed to save attendance');
      if (clearDrafts) setDraftStatuses({});
      notify(`Saved attendance for ${items.length} student${items.length === 1 ? '' : 's'}.`, 'success');
      await loadData(true);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Attendance save failed', 'error');
    } finally {
      setSaving(false);
    }
  };

  const toggleStudentDraft = (studentId: number, status: 'P' | 'A' | 'L') => {
    setDraftStatuses((prev) => ({ ...prev, [studentId]: status }));
  };

  const savePendingDrafts = async () => {
    const items = Object.entries(draftStatuses).map(([id, status]) => ({
      studentId: Number(id),
      status,
    }));
    await markBatch(items, true);
  };

  const exportClassRollCallXlsx = () => {
    const rows: Array<Array<string | number>> = [
      ['Admission No', 'Student Name', 'Class', `Status (${dateStr})`, 'Term Present', 'Term Late', 'Term Absent', 'Term %'],
    ];
    for (const st of classStudents) {
      const daySt = dayStatusMap.get(st.id) || 'Unmarked';
      const termRecs = attendance.filter((a) => a.studentId === st.id);
      const summary = computeTermAttendancePct(termRecs, totalTermDays);
      rows.push([
        st.admissionNo,
        st.fullName,
        st.className,
        daySt,
        summary.present,
        summary.late,
        summary.absent,
        `${summary.pct}%`,
      ]);
    }
    exportAoAToXlsx(`${selectedClass.replace(/\s+/g, '_')}_Attendance_${dateStr}.xlsx`, 'Attendance', rows);
  };

  const submitScannedCode = useCallback(
    async (rawCode: string) => {
      const code = rawCode.trim();
      if (!code) return;

      // Cooldown check so holding an ID card inside camera view doesn't double-fire rapidly
      const now = Date.now();
      const prevTs = recentScanGuardRef.current.get(code.toUpperCase()) || 0;
      if (now - prevTs < 1800) return;
      recentScanGuardRef.current.set(code.toUpperCase(), now);

      setProcessingScan(true);
      setScanErrorBanner(null);
      try {
        const res = await authFetch('/api/sms/attendance/scan', {
          method: 'POST',
          headers: { 'x-school-id': String(schoolId) },
          body: JSON.stringify({
            code,
            status: scanStatus,
            sessionName: selectedSession,
            termName: selectedTerm,
            dateStr,
            expectedClass: scanScope === 'class' ? selectedClass : undefined,
          }),
        });
        const data = (await res.json()) as {
          ok?: boolean;
          alreadyMarked?: boolean;
          student?: StudentRecord;
          scannedAt?: string;
          error?: string;
        };
        if (!res.ok || !data.student) {
          throw new Error(data.error || 'ID card could not be matched to a student');
        }
        const entry: ScanHistoryEntry = {
          key: `${data.student.id}-${now}`,
          student: data.student,
          status: scanStatus,
          alreadyMarked: Boolean(data.alreadyMarked),
          scannedAt: data.scannedAt || new Date().toLocaleTimeString(),
        };
        setLastScanResult(entry);
        setScanLog((prev) => [entry, ...prev].slice(0, 30));
        setScanInput('');
        playBeep(true);
        notify(
          `${data.student.fullName} (${data.student.admissionNo}) marked ${scanStatus === 'L' ? 'Late' : 'Present'}.`,
          'success',
        );
        await loadData(true);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Scan failed';
        setScanErrorBanner(msg);
        playBeep(false);
        notify(msg, 'error');
      } finally {
        setProcessingScan(false);
        barcodeInputRef.current?.focus();
      }
    },
    [schoolId, scanStatus, selectedSession, selectedTerm, dateStr, scanScope, selectedClass, playBeep, notify, loadData],
  );

  const startCameraScanner = async () => {
    setScanErrorBanner(null);
    setScanningCamera(true);
    try {
      const scanner = new Html5Qrcode('student-id-barcode-reader');
      scannerRef.current = scanner;
      await scanner.start(
        { facingMode: 'environment' },
        { fps: 10, qrbox: { width: 250, height: 150 } },
        (decodedText) => {
          void submitScannedCode(decodedText);
        },
        () => undefined,
      );
    } catch (err) {
      setScanningCamera(false);
      setScanErrorBanner(err instanceof Error ? err.message : 'Unable to start camera scanner');
      notify('Unable to start camera. Check browser permissions or use the handheld/manual entry.', 'error');
    }
  };

  const [savedVoiceClone, setSavedVoiceClone] = useState<TeacherVoiceCloneProfile>(() =>
    resolveActiveTeacherVoiceClone(schoolId, user.id, boot.myVoiceClone),
  );

  useEffect(() => {
    const syncVoice = () => {
      setSavedVoiceClone(resolveActiveTeacherVoiceClone(schoolId, user.id, boot.myVoiceClone));
    };
    syncVoice();
    window.addEventListener(VOICE_CLONE_UPDATED_EVENT, syncVoice);
    window.addEventListener('storage', syncVoice);
    return () => {
      window.removeEventListener(VOICE_CLONE_UPDATED_EVENT, syncVoice);
      window.removeEventListener('storage', syncVoice);
    };
  }, [schoolId, user.id, boot.myVoiceClone, activeTab]);

  const voiceCloneActive = isVoiceCloneActive(savedVoiceClone);
  const activeVoiceEngineMode: VoiceEngineMode = savedVoiceClone.voiceEngineMode || 'ai_hausa';
  const [inlineRecording, setInlineRecording] = useState(false);
  const [inlineSavingClone, setInlineSavingClone] = useState(false);
  const inlineRecorderRef = useRef<MediaRecorder | null>(null);
  const inlineAudioChunksRef = useRef<Blob[]>([]);

  useEffect(() => {
    let cancelled = false;
    const loadSavedNaturalKeys = async () => {
      const pPrefix = `natural_phrase:${schoolId}:${user.id}:`;
      const sPrefix = `natural_student:${schoolId}:${user.id}:`;
      const [pKeys, sKeys] = await Promise.all([listStoredClipKeys(pPrefix), listStoredClipKeys(sPrefix)]);
      if (cancelled) return;
      const pSet = new Set<NaturalHausaPhraseKey>();
      for (const k of pKeys) {
        pSet.add(k.slice(pPrefix.length) as NaturalHausaPhraseKey);
      }
      const sSet = new Set<number>();
      for (const k of sKeys) {
        const idNum = Number(k.slice(sPrefix.length));
        if (Number.isFinite(idNum)) sSet.add(idNum);
      }
      setRecordedPhraseKeys(pSet);
      setRecordedStudentIds(sSet);
    };
    void loadSavedNaturalKeys();
    return () => {
      cancelled = true;
    };
  }, [schoolId, user.id]);

  const toggleRecordNaturalClip = useCallback(
    async (targetId: string, storageKey: string, label: string, onSaved?: () => void) => {
      if (recordingClipTarget === targetId && clipRecorderRef.current) {
        clipRecorderRef.current.stop();
        return;
      }
      if (clipRecorderRef.current && clipRecorderRef.current.state === 'recording') {
        clipRecorderRef.current.stop();
      }
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        notify('Microphone recording requires HTTPS and a supported browser.', 'error');
        return;
      }
      try {
        clipChunksRef.current = [];
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const preferredMime = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg'].find(
          (m) => typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported?.(m),
        );
        const recorder = preferredMime
          ? new MediaRecorder(stream, { mimeType: preferredMime, audioBitsPerSecond: 32000 })
          : new MediaRecorder(stream);
        clipRecorderRef.current = recorder;
        setRecordingClipTarget(targetId);
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) clipChunksRef.current.push(ev.data);
        };
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          setRecordingClipTarget(null);
          clipRecorderRef.current = null;
          const blob = new Blob(clipChunksRef.current, { type: recorder.mimeType || preferredMime || 'audio/webm' });
          if (blob.size === 0) {
            notify('No audio captured. Speak clearly near the mic and try again.', 'error');
            return;
          }
          const dataUrl = await new Promise<string | null>((resolve) => {
            const reader = new FileReader();
            reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
            reader.onerror = () => resolve(null);
            reader.readAsDataURL(blob);
          });
          if (!dataUrl || !dataUrl.startsWith('data:audio/')) return;
          await setStoredAudioClip(storageKey, dataUrl);
          setVoiceError(null);
          setSavedVoiceClone((prev) => {
            if (prev.voiceTrained && prev.voiceActive && prev.voiceEngineMode === 'natural_hausa') {
              return prev;
            }
            const next = saveTeacherVoiceClone(
              schoolId,
              user.id,
              {
                ...prev,
                voiceTrained: true,
                voiceActive: true,
                voiceEngineMode: 'natural_hausa',
                updatedAt: new Date().toISOString(),
              },
              true,
            );
            void authFetch('/api/sms/me/voice-clone', {
              method: 'PUT',
              headers: { 'x-school-id': String(schoolId) },
              body: JSON.stringify(next),
            }).catch(() => undefined);
            return next;
          });
          onSaved?.();
          notify(`Saved & activated Natural Hausa Voice clip: "${label}".`, 'success');
        };
        recorder.start(200);
        window.setTimeout(() => {
          if (clipRecorderRef.current === recorder && recorder.state === 'recording') {
            recorder.stop();
          }
        }, 8000);
      } catch {
        setRecordingClipTarget(null);
        notify('Allow microphone access to record your Natural Hausa Voice clip.', 'error');
      }
    },
    [recordingClipTarget, notify],
  );

  const playClipSequence = useCallback((urls: string[], playbackRate: number, onDone: () => void, onFail: () => void) => {
    if (urls.length === 0) {
      onFail();
      return;
    }
    if (!rollCallAudioRef.current) {
      rollCallAudioRef.current = new Audio();
    }
    const player = rollCallAudioRef.current;
    let idx = 0;
    const playNext = () => {
      if (idx >= urls.length) {
        onDone();
        return;
      }
      const url = urls[idx++];
      player.onended = playNext;
      player.onerror = () => {
        if (idx < urls.length) playNext();
        else onFail();
      };
      player.src = url;
      player.playbackRate = playbackRate;
      void player.play().catch(() => onFail());
    };
    playNext();
  }, []);

  const saveAndActivateInlineClone = useCallback(
    async (partial: Partial<TeacherVoiceCloneProfile>, msg: string) => {
      setInlineSavingClone(true);
      const localSaved = saveTeacherVoiceClone(
        schoolId,
        user.id,
        {
          ...savedVoiceClone,
          ...partial,
          updatedAt: new Date().toISOString(),
        },
        true,
      );
      setSavedVoiceClone(localSaved);
      try {
        const res = await authFetch('/api/sms/me/voice-clone', {
          method: 'PUT',
          headers: { 'x-school-id': String(schoolId) },
          body: JSON.stringify(localSaved),
        });
        if (res.ok) {
          const data = (await res.json()) as { voiceClone?: TeacherVoiceCloneProfile };
          if (data.voiceClone) {
            const synced = saveTeacherVoiceClone(schoolId, user.id, data.voiceClone, true);
            setSavedVoiceClone(synced);
          }
          void onRefreshBoot?.();
        }
        notify(msg, 'success');
      } catch {
        notify(msg, 'success');
      } finally {
        setInlineSavingClone(false);
      }
    },
    [schoolId, user.id, savedVoiceClone, notify, onRefreshBoot],
  );

  const toggleInlineCloneRecord = async () => {
    if (inlineRecording && inlineRecorderRef.current) {
      inlineRecorderRef.current.stop();
      setInlineRecording(false);
      return;
    }
    if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
      notify('Microphone recording requires HTTPS and a supported browser.', 'error');
      return;
    }
    try {
      inlineAudioChunksRef.current = [];
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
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
      inlineRecorderRef.current = recorder;
      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) inlineAudioChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(inlineAudioChunksRef.current, { type: recorder.mimeType || preferredMime || 'audio/webm' });
        if (blob.size === 0) {
          notify('No voice audio captured. Please speak near the mic and try again.', 'error');
          return;
        }
        const analysis = await analyzeRecordedVoiceSample(blob);
        const dataUrl = await new Promise<string | null>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : null);
          reader.onerror = () => resolve(null);
          reader.readAsDataURL(blob);
        });
        if (!dataUrl || !dataUrl.startsWith('data:audio/')) return;
        await saveAndActivateInlineClone(
          {
            voiceTrained: true,
            voiceActive: true,
            languageMode: savedVoiceClone.languageMode || 'ha-NG',
            voicePitch: analysis.suggestedPitch,
            detectedPitchHz: analysis.pitchHz,
            recordedDurationSec: analysis.durationSec,
            recordedAudioDataUrl: dataUrl.length <= 1_400_000 ? dataUrl : null,
            voicePersonaStyle: '',
          },
          `Teacher Voice Clone recorded${analysis.pitchHz ? ` (${analysis.pitchHz} Hz)` : ''} & ACTIVATED for Hausa Native Roll Call!`,
        );
      };
      recorder.start(250);
      setInlineRecording(true);
      window.setTimeout(() => {
        if (inlineRecorderRef.current && inlineRecorderRef.current.state === 'recording') {
          inlineRecorderRef.current.stop();
          setInlineRecording(false);
        }
      }, 15000);
    } catch {
      notify('Allow microphone permission to record your Teacher Voice Clone sample.', 'error');
    }
  };

  const speechRecognitionCtor = useMemo(() => {
    if (typeof window === 'undefined') return null;
    const w = window as unknown as {
      SpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        maxAlternatives: number;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
      webkitSpeechRecognition?: new () => {
        lang: string;
        interimResults: boolean;
        continuous: boolean;
        maxAlternatives: number;
        onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
        onerror: ((e: { error?: string }) => void) | null;
        onend: (() => void) | null;
        start: () => void;
        stop: () => void;
        abort: () => void;
      };
    };
    return w.SpeechRecognition || w.webkitSpeechRecognition || null;
  }, []);

  const voicePreviewQueue = useMemo(() => {
    if (voiceModeFilter === 'unmarked') {
      return classStudents.filter((s) => !dayStatusMap.get(s.id));
    }
    return classStudents;
  }, [classStudents, dayStatusMap, voiceModeFilter]);

  const parseVoiceAttendanceCommand = useCallback((rawText: string): 'P' | 'A' | 'L' | 'REPEAT' | 'SKIP' | null => {
    const cleaned = rawText
      .toLowerCase()
      .replace(/['’`]/g, '')
      .replace(/[^a-z\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (!cleaned) return null;
    if (/\b(repeat|again|pardon|maimaita|sake kira)\b/.test(cleaned)) return 'REPEAT';
    if (/\b(skip|next student|wuce|gaba)\b/.test(cleaned)) return 'SKIP';
    if (
      /\b(not present|absent|away|missing|not here|no sir|no ma|nope|ba ya nan|baya nan|ba ta nan|bata nan|babu|bai zo ba|bata zo ba|ba shi nan|a a)\b/.test(
        cleaned,
      ) ||
      cleaned === 'no' ||
      cleaned === 'aa'
    ) {
      return 'A';
    }
    if (/\b(late|tardy|latti|latte|makara)\b/.test(cleaned)) return 'L';
    if (
      /\b(present|here|yes|yeah|im here|i am here|ina nan|inanan|naam|na am|yana nan|tana nan|gashi|gani|akwai|eh|ehh|mun zo)\b/.test(
        cleaned,
      )
    ) {
      return 'P';
    }
    return null;
  }, []);

  const unlockRollCallAudio = useCallback(() => {
    if (typeof window === 'undefined') return null;
    if (!rollCallAudioRef.current) {
      rollCallAudioRef.current = new Audio();
    }
    const audio = rollCallAudioRef.current;
    if (!audioUnlockedRef.current) {
      audioUnlockedRef.current = true;
      try {
        audio.src = SILENT_UNLOCK_WAV;
        void audio.play().catch(() => {
          audioUnlockedRef.current = false;
        });
      } catch {
        audioUnlockedRef.current = false;
      }
    }
    if ('speechSynthesis' in window && window.speechSynthesis.paused) {
      try {
        window.speechSynthesis.resume();
      } catch {
        // ignore resume errors
      }
    }
    return audio;
  }, []);

  const fetchVoiceTtsDataUrl = useCallback(
    async (
      text: string,
      profile: TeacherVoiceCloneProfile,
      options?: { forceRetry?: boolean },
    ): Promise<{ url: string | null; rateLimited?: boolean; usingReplicatedVoice?: boolean }> => {
      const langMode = profile.languageMode || 'ha-NG';
      const useRep = Boolean(profile.replicatedVoiceId && profile.useReplicatedVoice !== false);
      const repTag = useRep ? `rep:${profile.replicatedVoiceId}` : profile.geminiVoice;
      const cacheKey = `${repTag}|${langMode}|${profile.voicePitch.toFixed(2)}|${profile.voicePersonaStyle || ''}|${text}`;
      const hit = ttsAudioCacheRef.current.get(cacheKey);
      if (hit) return { url: hit, usingReplicatedVoice: useRep };

      // Check persistent IndexedDB cache so previously synthesized Hausa audio replays forever with 0 quota calls
      const persisted = await getStoredAudioClip(ttsPersistKey(cacheKey));
      if (persisted) {
        ttsAudioCacheRef.current.set(cacheKey, persisted);
        return { url: persisted, usingReplicatedVoice: useRep };
      }

      if (!options?.forceRetry && Date.now() < cloudTtsPausedUntilRef.current) {
        return { url: null, rateLimited: true };
      }

      const existingPromise = inFlightTtsRef.current.get(cacheKey);
      if (existingPromise) {
        const resUrl = await existingPromise;
        return {
          url: resUrl,
          rateLimited: !resUrl && Date.now() < cloudTtsPausedUntilRef.current,
          usingReplicatedVoice: useRep,
        };
      }

      const reqPromise = (async (): Promise<string | null> => {
        try {
          const res = await authFetch('/api/sms/attendance/voice-tts', {
            method: 'POST',
            headers: { 'x-school-id': String(schoolId) },
            body: JSON.stringify({
              text,
              languageMode: langMode,
              voiceCloneId: profile.voiceCloneId,
              replicatedVoiceId: useRep ? profile.replicatedVoiceId : undefined,
              useReplicatedVoice: useRep,
              geminiVoice: profile.geminiVoice,
              voicePersonaStyle: profile.voicePersonaStyle,
              voicePitch: profile.voicePitch,
              voiceRate: profile.voiceRate,
              forceRetry: Boolean(options?.forceRetry),
            }),
          });
          if (res.status === 429) {
            cloudTtsPausedUntilRef.current = Date.now() + 15 * 60_000;
            setVoiceQuotaBlocked(true);
            if (!cloudTtsNotifiedRef.current) {
              cloudTtsNotifiedRef.current = true;
              notify(
                useRep
                  ? 'Your cloned voice TTS quota is reached for now. Record Natural Hausa Voice clips or switch to AI Device Voice below.'
                  : 'AI Hausa Voice daily quota reached. Record Natural Hausa Voice clips or switch to AI Device Voice below.',
                'info',
              );
            }
            return null;
          }
          if (!res.ok) return null;
          const payload = (await res.json()) as {
            mimeType?: string;
            audioBase64?: string;
            usingReplicatedVoice?: boolean;
          };
          if (!payload.audioBase64) return null;
          cloudTtsPausedUntilRef.current = 0;
          setVoiceQuotaBlocked(false);
          const url = `data:${payload.mimeType || 'audio/wav'};base64,${payload.audioBase64}`;
          if (ttsAudioCacheRef.current.size >= 160) {
            const oldest = ttsAudioCacheRef.current.keys().next().value;
            if (oldest) ttsAudioCacheRef.current.delete(oldest);
          }
          ttsAudioCacheRef.current.set(cacheKey, url);
          void setStoredAudioClip(ttsPersistKey(cacheKey), url);
          return url;
        } catch {
          return null;
        } finally {
          inFlightTtsRef.current.delete(cacheKey);
        }
      })();

      inFlightTtsRef.current.set(cacheKey, reqPromise);
      const out = await reqPromise;
      return {
        url: out,
        rateLimited: !out && Date.now() < cloudTtsPausedUntilRef.current,
        usingReplicatedVoice: useRep,
      };
    },
    [schoolId, notify],
  );

  const speakWithTeacherClone = useCallback(
    (
      text: string,
      onDone?: () => void,
      meta?: {
        kind?: 'call' | 'confirm' | 'sample';
        studentId?: number;
        studentName?: string;
        studentSex?: string | null;
        status?: 'P' | 'A' | 'L';
        forceRetry?: boolean;
      },
    ) => {
      let finished = false;
      const doneOnce = () => {
        if (finished) return;
        finished = true;
        if (voiceTimerRef.current !== null) {
          window.clearTimeout(voiceTimerRef.current);
          voiceTimerRef.current = null;
        }
        onDone?.();
      };

      if (typeof window === 'undefined') {
        doneOnce();
        return;
      }

      const mode: VoiceEngineMode = savedVoiceClone.voiceEngineMode || 'ai_hausa';

      const speakWithDeviceBrowser = (overrideText?: string, afterDone?: () => void, silentEngineTag?: boolean) => {
        const complete = afterDone || doneOnce;
        if (!('speechSynthesis' in window)) {
          complete();
          return;
        }
        try {
          window.speechSynthesis.cancel();
          if (window.speechSynthesis.paused) window.speechSynthesis.resume();
        } catch {
          // ignore
        }
        const spokenText = overrideText ?? text;
        const langMode = savedVoiceClone.languageMode || 'ha-NG';
        const targetGender = savedVoiceClone.detectedGender || getGeminiVoiceGender(savedVoiceClone.geminiVoice);
        const picked = pickVoiceForTeacherClone(savedVoiceClone.voiceName, langMode, targetGender);
        const hasNativeHausa = isNativeHausaBrowserVoice(picked);
        if (!silentEngineTag) {
          setLastVoiceEngine(hasNativeHausa ? 'device-hausa' : 'device-fallback');
        }
        const utt = new SpeechSynthesisUtterance(sanitizeSpeechForBrowserTts(spokenText, hasNativeHausa));
        if (picked) utt.voice = picked;
        utt.lang = picked?.lang || (hasNativeHausa ? 'ha-NG' : 'en-NG');
        const basePitch = voiceCloneActive
          ? savedVoiceClone.voicePitch
          : getGeminiVoiceMeta(savedVoiceClone.geminiVoice).defaultPitch;
        utt.pitch = resolveBrowserSpeechPitch(picked, targetGender, basePitch);
        utt.rate = voiceCloneActive ? savedVoiceClone.voiceRate : 0.95;
        utt.onend = () => {
          if (!finished) complete();
        };
        utt.onerror = () => {
          if (!finished) complete();
        };
        if (voiceTimerRef.current !== null) {
          window.clearTimeout(voiceTimerRef.current);
        }
        voiceTimerRef.current = window.setTimeout(
          () => {
            if (!finished) complete();
          },
          Math.max(3200, Math.min(8500, spokenText.length * 85)),
        );
        window.speechSynthesis.speak(utt);
      };

      // Mode 1: Explicit AI Device Voice (unlimited offline browser voice)
      if (mode === 'ai_device') {
        speakWithDeviceBrowser();
        return;
      }

      const tryAiHausaVoice = () => {
        voiceTimerRef.current = window.setTimeout(doneOnce, 12000);
        void fetchVoiceTtsDataUrl(text, savedVoiceClone, { forceRetry: meta?.forceRetry }).then(
          ({ url, rateLimited, usingReplicatedVoice }) => {
            if (finished) return;
            if (!url) {
              setVoiceError(
                rateLimited
                  ? 'AI Hausa Voice quota is currently reached — no robotic computer voice was played. Record your Natural Hausa Voice clips or tap "Switch to AI Device Voice".'
                  : 'AI Hausa Voice could not reach the voice server. Check connection, record Natural Hausa Voice clips, or switch to AI Device Voice.',
              );
              doneOnce();
              return;
            }
            try {
              if (!rollCallAudioRef.current) {
                rollCallAudioRef.current = new Audio();
              }
              const player = rollCallAudioRef.current;
              player.onended = doneOnce;
              player.onerror = () => doneOnce();
              player.src = url;
              player.playbackRate = savedVoiceClone.voiceRate || 0.95;
              setLastVoiceEngine(usingReplicatedVoice ? 'replicated-clone' : 'gemini-hd');
              setVoiceError(null);
              void player.play().catch(() => doneOnce());
            } catch {
              doneOnce();
            }
          },
        );
      };

      // Mode 2: Natural Hausa Voice (Teacher-recorded real human Hausa clips ONLY — never hit AI TTS quota or robotic computer voice)
      if (mode === 'natural_hausa') {
        const isFemale =
          String(meta?.studentSex || '').trim().toLowerCase().startsWith('f') ||
          String(meta?.studentSex || '').trim().toLowerCase() === 'mace';
        void (async () => {
          const urls: string[] = [];
          let missingNote: string | null = null;
          let autoOpenStudio = false;

          if (meta?.kind === 'confirm' && meta.status) {
            const pKey: NaturalHausaPhraseKey =
              meta.status === 'P'
                ? isFemale
                  ? 'confirm_p_f'
                  : 'confirm_p_m'
                : meta.status === 'A'
                  ? isFemale
                    ? 'confirm_a_f'
                    : 'confirm_a_m'
                  : isFemale
                    ? 'confirm_l_f'
                    : 'confirm_l_m';
            const phraseUrl = await getStoredAudioClip(phraseClipKey(schoolId, user.id, pKey));
            if (phraseUrl) {
              urls.push(phraseUrl);
            }
          } else if (meta?.kind === 'call' && meta.studentId) {
            const nameUrl = await getStoredAudioClip(studentClipKey(schoolId, user.id, meta.studentId));
            const askUrl = await getStoredAudioClip(
              phraseClipKey(schoolId, user.id, isFemale ? 'ask_female' : 'ask_male'),
            );
            if (nameUrl) {
              urls.push(nameUrl);
              if (askUrl) urls.push(askUrl);
            } else {
              // No individual recording for this student yet — check persistent cached HD audio first (0 API quota!)
              const langMode = savedVoiceClone.languageMode || 'ha-NG';
              const useRep = Boolean(savedVoiceClone.replicatedVoiceId && savedVoiceClone.useReplicatedVoice !== false);
              const repTag = useRep ? `rep:${savedVoiceClone.replicatedVoiceId}` : savedVoiceClone.geminiVoice;
              const cachedKey = `${repTag}|${langMode}|${savedVoiceClone.voicePitch.toFixed(2)}|${savedVoiceClone.voicePersonaStyle || ''}|${text}`;
              const cachedHd = ttsAudioCacheRef.current.get(cachedKey) || (await getStoredAudioClip(ttsPersistKey(cachedKey)));
              if (finished) return;
              if (cachedHd) {
                setLastVoiceEngine(useRep ? 'replicated-clone' : 'gemini-hd');
                setVoiceError(null);
                playClipSequence([cachedHd], savedVoiceClone.voiceRate || 0.95, doneOnce, () => {
                  if (!finished) speakWithDeviceBrowser(text, doneOnce);
                });
                return;
              }
              // Speak the student's actual name aloud immediately, then chain the teacher's recorded Hausa phrase if present
              const studentLabel = meta.studentName || text;
              if (askUrl) {
                setLastVoiceEngine('natural-hausa');
                setVoiceError(
                  `Called "${studentLabel}" + your recorded Hausa phrase. Tap the Mic icon beside their name in the Class Queue to record their name in your own voice.`,
                );
                speakWithDeviceBrowser(
                  studentLabel,
                  () => {
                    if (finished) return;
                    playClipSequence([askUrl], savedVoiceClone.voiceRate || 1.0, doneOnce, doneOnce);
                  },
                  true,
                );
                return;
              }
              setVoiceError(
                `Calling "${studentLabel}" aloud (no recorded clip for this student yet). Tap the Mic icon beside their name in the Class Queue to record it in your natural Hausa voice.`,
              );
              speakWithDeviceBrowser(text, doneOnce);
              return;
            }
          } else {
            // sample / intro / fallback preview
            if (savedVoiceClone.recordedAudioDataUrl) {
              urls.push(savedVoiceClone.recordedAudioDataUrl);
            } else {
              const askUrl =
                (await getStoredAudioClip(phraseClipKey(schoolId, user.id, isFemale ? 'ask_female' : 'ask_male'))) ||
                (await getStoredAudioClip(phraseClipKey(schoolId, user.id, 'ask_male'))) ||
                (await getStoredAudioClip(phraseClipKey(schoolId, user.id, 'ask_female')));
              if (askUrl) {
                urls.push(askUrl);
              } else {
                autoOpenStudio = true;
                missingNote = 'No Natural Hausa Voice clip recorded yet. Tap Rec on any Hausa phrase above (or Record Voice Sample in Profile).';
              }
            }
          }

          if (finished) return;
          if (autoOpenStudio) setShowNaturalStudio(true);

          if (urls.length > 0) {
            setLastVoiceEngine('natural-hausa');
            setVoiceError(missingNote);
            playClipSequence(urls, savedVoiceClone.voiceRate || 1.0, doneOnce, () => {
              if (!finished) {
                if (meta?.kind === 'call') {
                  speakWithDeviceBrowser(text, doneOnce);
                } else {
                  setVoiceError('Browser could not play your recorded Natural Hausa clip. Tap Play Sample again or re-record the clip.');
                  doneOnce();
                }
              }
            });
            return;
          }

          if (meta?.kind === 'confirm') {
            // Confirmation clip is optional in Natural Hausa mode; beep already confirmed attendance.
            doneOnce();
            return;
          }

          setLastVoiceEngine('natural-hausa');
          setVoiceError(missingNote);
          doneOnce();
        })();
        return;
      }

      // Mode 3: AI Hausa Voice (Gemini Native ha-NG, cached permanently on device)
      tryAiHausaVoice();
    },
    [savedVoiceClone, voiceCloneActive, fetchVoiceTtsDataUrl, playClipSequence, schoolId, user.id],
  );

  const callAndListenStudentRef = useRef<(idx: number, queue: StudentRecord[]) => void>(() => undefined);

  const markVoiceAttendanceAndAdvance = useCallback(
    async (student: StudentRecord, status: 'P' | 'A' | 'L', phrase: string, idx: number, queue: StudentRecord[]) => {
      if (voiceTimerRef.current !== null) {
        window.clearTimeout(voiceTimerRef.current);
        voiceTimerRef.current = null;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort?.();
          recognitionRef.current.stop?.();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
      setVoiceStage('saving');
      setVoiceError(null);
      try {
        const res = await authFetch('/api/sms/attendance/mark', {
          method: 'PUT',
          headers: { 'x-school-id': String(schoolId) },
          body: JSON.stringify({
            sessionName: selectedSession,
            termName: selectedTerm,
            dateStr,
            items: [{ studentId: student.id, status }],
          }),
        });
        const data = (await res.json()) as { error?: string };
        if (!res.ok) throw new Error(data.error || 'Failed to save attendance');

        playBeep(true);
        setVoiceLog((prev) => [
          {
            key: `${student.id}-${Date.now()}`,
            student,
            status,
            phrase,
            time: new Date().toLocaleTimeString(),
          },
          ...prev.slice(0, 39),
        ]);
        void loadData(true);

        const firstName = student.fullName.split(' ')[0] || student.fullName;
        const langMode = savedVoiceClone.languageMode || 'ha-NG';

        const proceedNext = () => {
          if (!voiceRunningRef.current) {
            setVoiceStage('idle');
            return;
          }
          if (voiceAutoAdvance) {
            if (idx + 1 < queue.length) {
              callAndListenStudentRef.current(idx + 1, queue);
            } else {
              stopVoiceSession();
              notify(`Completed Hausa/Voice audio roll call for ${queue.length} student${queue.length === 1 ? '' : 's'}.`, 'success');
            }
          } else {
            setVoiceStage('idle');
          }
        };

        const teacherGender = savedVoiceClone.detectedGender || getGeminiVoiceGender(savedVoiceClone.geminiVoice);
        speakWithTeacherClone(
          buildRollCallSpeechScript('confirm', langMode, {
            firstName,
            status,
            studentSex: student.sex,
            teacherGender,
          }),
          proceedNext,
          { kind: 'confirm', studentId: student.id, studentSex: student.sex, status },
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to save attendance';
        setVoiceError(msg);
        notify(msg, 'error');
        setVoiceStage('idle');
      }
    },
    [
      schoolId,
      selectedSession,
      selectedTerm,
      dateStr,
      playBeep,
      loadData,
      voiceAutoAdvance,
      stopVoiceSession,
      notify,
      speakWithTeacherClone,
      savedVoiceClone.languageMode,
    ],
  );

  const startListeningForStudent = useCallback(
    (idx: number, queue: StudentRecord[]) => {
      if (!voiceRunningRef.current) return;
      const st = queue[idx];
      if (!st) return;

      if (!speechRecognitionCtor) {
        setVoiceStage('idle');
        setVoiceError('Live browser speech recognition is unavailable on this device. Use the Present / Absent / Late buttons below.');
        return;
      }
      if (micPermission === 'denied') {
        setVoiceStage('idle');
        setVoiceError('Microphone permission is blocked. Tap Present / Absent / Late below, or allow microphone access to listen for voice replies.');
        return;
      }
      setVoiceStage('listening');

      try {
        const rec = new speechRecognitionCtor();
        rec.lang = 'en-NG';
        rec.interimResults = true;
        rec.continuous = false;
        rec.maxAlternatives = 3;
        recognitionRef.current = rec;

        let settled = false;

        const cleanupTimer = () => {
          if (voiceTimerRef.current !== null) {
            window.clearTimeout(voiceTimerRef.current);
            voiceTimerRef.current = null;
          }
        };

        rec.onresult = (event) => {
          if (settled || !voiceRunningRef.current) return;
          let combined = '';
          let isFinal = false;
          for (let i = 0; i < event.results.length; i += 1) {
            const alt = event.results[i]?.[0];
            if (alt?.transcript) combined += `${alt.transcript} `;
            if (event.results[i]?.isFinal) isFinal = true;
          }
          const cleanText = combined.trim();
          setHeardTranscript(cleanText);
          const cmd = parseVoiceAttendanceCommand(cleanText);
          if (cmd === 'P' || cmd === 'A' || cmd === 'L') {
            settled = true;
            cleanupTimer();
            void markVoiceAttendanceAndAdvance(st, cmd, `"${cleanText}"`, idx, queue);
          } else if (cmd === 'REPEAT' && isFinal) {
            settled = true;
            cleanupTimer();
            callAndListenStudentRef.current(idx, queue);
          } else if (cmd === 'SKIP' && isFinal) {
            settled = true;
            cleanupTimer();
            if (idx + 1 < queue.length) {
              callAndListenStudentRef.current(idx + 1, queue);
            } else {
              stopVoiceSession();
              notify('Reached end of roll call queue.', 'info');
            }
          }
        };

        rec.onerror = (ev) => {
          if (settled) return;
          if (ev.error === 'not-allowed' || ev.error === 'service-not-allowed') {
            settled = true;
            cleanupTimer();
            setVoiceError('Microphone access was blocked. Allow microphone permission or mark manually below.');
            setVoiceStage('idle');
          }
        };

        rec.onend = () => {
          if (settled || !voiceRunningRef.current) return;
          // Recognition ended without matching a command; timer handles auto-absent or idle state.
        };

        rec.start();
        voiceTimerRef.current = window.setTimeout(() => {
          if (settled || !voiceRunningRef.current) return;
          settled = true;
          try {
            rec.stop();
          } catch {
            // ignore
          }
          if (voiceAutoAbsentTimeout) {
            void markVoiceAttendanceAndAdvance(st, 'A', 'No voice response (auto-absent)', idx, queue);
          } else {
            setVoiceError(`No "Present" or "Absent" response heard for ${st.fullName}. Tap a button or Repeat Call.`);
            setVoiceStage('idle');
          }
        }, 8000);
      } catch (err) {
        setVoiceError(err instanceof Error ? err.message : 'Unable to start voice listener');
        setVoiceStage('idle');
      }
    },
    [
      speechRecognitionCtor,
      parseVoiceAttendanceCommand,
      markVoiceAttendanceAndAdvance,
      stopVoiceSession,
      notify,
      voiceAutoAbsentTimeout,
      micPermission,
    ],
  );

  const callAndListenStudent = useCallback(
    (idx: number, queue: StudentRecord[]) => {
      if (!voiceRunningRef.current) return;
      const st = queue[idx];
      if (!st) {
        stopVoiceSession();
        return;
      }
      if (recognitionRef.current) {
        try {
          recognitionRef.current.abort?.();
        } catch {
          // ignore
        }
        recognitionRef.current = null;
      }
      setVoiceQueueIdx(idx);
      setHeardTranscript('');
      setVoiceError(null);
      setVoiceStage('speaking');

      const langMode = savedVoiceClone.languageMode || 'ha-NG';
      const teacherGender = savedVoiceClone.detectedGender || getGeminiVoiceGender(savedVoiceClone.geminiVoice);
      const callPhrase = buildRollCallSpeechScript('call', langMode, {
        fullName: st.fullName,
        studentSex: st.sex,
        teacherGender,
      });

      speakWithTeacherClone(
        callPhrase,
        () => {
          if (voiceRunningRef.current) {
            startListeningForStudent(idx, queue);
          }
        },
        { kind: 'call', studentId: st.id, studentName: st.fullName, studentSex: st.sex },
      );
    },
    [
      speakWithTeacherClone,
      startListeningForStudent,
      stopVoiceSession,
      savedVoiceClone.languageMode,
      savedVoiceClone.detectedGender,
      savedVoiceClone.geminiVoice,
    ],
  );

  useEffect(() => {
    callAndListenStudentRef.current = callAndListenStudent;
  }, [callAndListenStudent]);

  const ensureMicPermission = useCallback(async (): Promise<boolean> => {
    setRequestingMic(true);
    const res = await requestMicrophonePermission();
    setMicPermission(res.state);
    setRequestingMic(false);
    if (!res.granted) {
      setVoiceError(res.error || 'Microphone access was blocked. Allow microphone permission or mark manually below.');
      return false;
    }
    setVoiceError(null);
    return true;
  }, []);

  const startVoiceRollCall = async (startIdx = 0, options?: { skipIntro?: boolean }) => {
    const queue = voicePreviewQueue;
    if (queue.length === 0) {
      notify('No students queued for voice roll call under the current filter.', 'info');
      return;
    }
    stopVoiceSession();
    // Unlock audio element synchronously inside click gesture so mobile browsers allow TTS & recorded audio playback
    unlockRollCallAudio();

    // Auto-activate saved/recorded voice clone immediately when roll call starts
    if (!voiceCloneActive) {
      const updated = saveTeacherVoiceClone(
        schoolId,
        user.id,
        {
          ...savedVoiceClone,
          voiceTrained: true,
          voiceActive: true,
          languageMode: savedVoiceClone.languageMode || 'ha-NG',
          updatedAt: new Date().toISOString(),
        },
        true,
      );
      setSavedVoiceClone(updated);
      void authFetch('/api/sms/me/voice-clone', {
        method: 'PUT',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify(updated),
      }).catch(() => undefined);
    }

    const safeIdx = Math.min(Math.max(0, startIdx), queue.length - 1);
    const shouldPlayIntro = Boolean(!options?.skipIntro && voiceUseIntroSample && savedVoiceClone.recordedAudioDataUrl && safeIdx === 0);

    // Prepare intro Audio element synchronously within click gesture so mobile browsers allow playback
    const preparedIntroAudio =
      shouldPlayIntro && savedVoiceClone.recordedAudioDataUrl
        ? new Audio(savedVoiceClone.recordedAudioDataUrl)
        : null;
    if (preparedIntroAudio) {
      try {
        preparedIntroAudio.load();
      } catch {
        // ignore preload error
      }
    }

    // Activate roll call and call the student immediately inside the click gesture (never block on mic permission!)
    setActiveVoiceQueue(queue);
    setVoiceQueueIdx(safeIdx);
    voiceRunningRef.current = true;
    setVoiceRunning(true);
    setVoiceError(null);
    setVoiceStage('speaking');

    if (preparedIntroAudio) {
      try {
        introAudioRef.current = preparedIntroAudio;
        preparedIntroAudio.onended = () => {
          introAudioRef.current = null;
          if (voiceRunningRef.current) callAndListenStudent(safeIdx, queue);
        };
        preparedIntroAudio.onerror = () => {
          introAudioRef.current = null;
          if (voiceRunningRef.current) callAndListenStudent(safeIdx, queue);
        };
        void preparedIntroAudio.play().catch(() => {
          introAudioRef.current = null;
          if (voiceRunningRef.current) callAndListenStudent(safeIdx, queue);
        });
        return;
      } catch {
        introAudioRef.current = null;
      }
    }
    callAndListenStudent(safeIdx, queue);
  };

  return (
    <div className="space-y-5">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <CheckSquare className="w-4 h-4 text-[#1b6b44]" /> Student Attendance &amp; ID Barcode Check-In
            </h2>
            <p className="text-xs text-slate-500">
              Manual Roll Call, Voice Clone Audio Attendance &amp; Student ID Card Barcode / QR · Term Days Open:{' '}
              <span className="font-mono tabular-nums">{totalTermDays}</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('manual')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'manual'
                  ? 'bg-[#1b6b44] text-white'
                  : 'border border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-neutral-800'
              }`}
            >
              <CheckSquare className="w-3.5 h-3.5" /> Manual Class Register
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('voice')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'voice'
                  ? 'bg-[#1b6b44] text-white'
                  : 'border border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-neutral-800'
              }`}
            >
              <Mic className="w-3.5 h-3.5" /> Voice Audio Roll Call
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('barcode')}
              className={`px-3.5 py-2 rounded-lg text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer transition-colors ${
                activeTab === 'barcode'
                  ? 'bg-[#1b6b44] text-white'
                  : 'border border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-neutral-800'
              }`}
            >
              <Barcode className="w-3.5 h-3.5" /> Scan Student ID Card
            </button>
          </div>
        </div>

        <div className="grid sm:grid-cols-4 gap-3 text-xs pt-2 border-t border-slate-100 dark:border-neutral-800">
          <select
            value={selectedClass}
            onChange={(e) => setSelectedClass(e.target.value)}
            className="px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          >
            {classOptions.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </select>
          <select
            value={selectedSession}
            onChange={(e) => setSelectedSession(e.target.value)}
            className="px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          >
            {boot.sessions.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>
          <select
            value={selectedTerm}
            onChange={(e) => setSelectedTerm(e.target.value)}
            className="px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          >
            {boot.terms.map((t) => (
              <option key={t.id} value={t.name}>
                {t.name}
              </option>
            ))}
          </select>
          <input
            type="date"
            value={dateStr}
            onChange={(e) => setDateStr(e.target.value)}
            className="px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
          />
        </div>

        {/* Daily Roll Call KPI Summary Strip */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-2.5 pt-2 text-xs">
          <div className="rounded-lg border border-slate-200 dark:border-neutral-800 px-3 py-2 bg-slate-50/80 dark:bg-neutral-900/50">
            <span className="text-[11px] text-slate-500 block">Class Total ({selectedClass})</span>
            <span className="text-base font-bold font-mono tabular-nums text-slate-900 dark:text-white">{classSummary.total}</span>
          </div>
          <div className="rounded-lg border border-emerald-200 dark:border-emerald-900/60 px-3 py-2 bg-emerald-50/60 dark:bg-emerald-950/20">
            <span className="text-[11px] text-emerald-700 dark:text-emerald-300 block">Present (P)</span>
            <span className="text-base font-bold font-mono tabular-nums text-emerald-800 dark:text-emerald-300">{classSummary.present}</span>
          </div>
          <div className="rounded-lg border border-rose-200 dark:border-rose-900/60 px-3 py-2 bg-rose-50/60 dark:bg-rose-950/20">
            <span className="text-[11px] text-rose-700 dark:text-rose-300 block">Absent (A)</span>
            <span className="text-base font-bold font-mono tabular-nums text-rose-800 dark:text-rose-300">{classSummary.absent}</span>
          </div>
          <div className="rounded-lg border border-amber-200 dark:border-amber-900/60 px-3 py-2 bg-amber-50/60 dark:bg-amber-950/20">
            <span className="text-[11px] text-amber-700 dark:text-amber-300 block">Late (L)</span>
            <span className="text-base font-bold font-mono tabular-nums text-amber-800 dark:text-amber-300">{classSummary.late}</span>
          </div>
          <div className="rounded-lg border border-slate-200 dark:border-neutral-800 px-3 py-2 bg-slate-50/80 dark:bg-neutral-900/50 col-span-2 sm:col-span-1">
            <span className="text-[11px] text-slate-500 block">Unmarked</span>
            <span className="text-base font-bold font-mono tabular-nums text-slate-700 dark:text-slate-300">{classSummary.unmarked}</span>
          </div>
        </div>
      </div>

      {activeTab === 'manual' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
          {/* Manual Register Toolbar */}
          <div className="flex flex-wrap items-center justify-between gap-2.5 text-xs pb-2 border-b border-slate-100 dark:border-neutral-800">
            <div className="flex flex-wrap items-center gap-2">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2.5" />
                <input
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search name or adm no..."
                  className="pl-8 pr-3 py-1.5 w-52 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <select
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value as typeof statusFilter)}
                className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                <option value="ALL">All Students</option>
                <option value="UNMARKED">Unmarked Only</option>
                <option value="P">Present (P)</option>
                <option value="A">Absent (A)</option>
                <option value="L">Late (L)</option>
              </select>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {pendingCount > 0 && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void savePendingDrafts()}
                  className="px-3.5 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
                >
                  {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                  Save Register ({pendingCount})
                </button>
              )}
              {classStudents.length > 0 && (
                <>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void markBatch(classStudents.map((s) => ({ studentId: s.id, status: 'P' })), true)}
                    className="px-3 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 text-emerald-800 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30 font-semibold cursor-pointer hover:bg-emerald-100 disabled:opacity-50"
                  >
                    Mark All Present
                  </button>
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void markBatch(classStudents.map((s) => ({ studentId: s.id, status: 'A' })), true)}
                    className="px-3 py-2 rounded-lg border border-rose-300 dark:border-rose-800 text-rose-800 dark:text-rose-300 bg-rose-50/70 dark:bg-rose-950/30 font-semibold cursor-pointer hover:bg-rose-100 disabled:opacity-50"
                  >
                    Mark All Absent
                  </button>
                  <button
                    type="button"
                    onClick={exportClassRollCallXlsx}
                    className="px-3 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 font-medium inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                  >
                    <Download className="w-3.5 h-3.5" /> Export Excel
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="overflow-x-auto">
            {loading ? (
              <div className="py-10 flex justify-center">
                <Loader2 className="w-5 h-5 animate-spin text-[#1b6b44]" />
              </div>
            ) : (
              <table className="w-full text-xs border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-neutral-800 text-left text-slate-500 uppercase tracking-wider">
                    <th className="py-2 px-3">Student</th>
                    <th className="py-2 px-3">Admission No</th>
                    <th className="py-2 px-3 text-center">Roll Call ({dateStr})</th>
                    <th className="py-2 px-3 text-right">Term Record</th>
                    <th className="py-2 px-3 text-right">Term %</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredClassStudents.map((st) => {
                    const effectiveStatus = dayStatusMap.get(st.id);
                    const isDraft = st.id in draftStatuses;
                    const termRecs = attendance.filter((a) => a.studentId === st.id);
                    const summary = computeTermAttendancePct(termRecs, totalTermDays);
                    return (
                      <tr key={st.id} className="border-b border-slate-100 dark:border-neutral-800/70 hover:bg-slate-50/70 dark:hover:bg-neutral-800/30">
                        <td className="py-2 px-3">
                          <div className="flex items-center gap-2.5">
                            {st.photoUrl ? (
                              <img
                                src={st.photoUrl}
                                alt={st.fullName}
                                referrerPolicy="no-referrer"
                                className="w-8 h-8 rounded-full object-cover border border-slate-300 dark:border-neutral-700 shrink-0"
                              />
                            ) : (
                              <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-neutral-800 flex items-center justify-center font-bold text-slate-600 dark:text-slate-300 text-[10px] shrink-0">
                                {st.fullName.slice(0, 2).toUpperCase()}
                              </div>
                            )}
                            <div className="min-w-0">
                              <button
                                type="button"
                                title={`Call ${st.fullName} aloud`}
                                onClick={() => {
                                  unlockRollCallAudio();
                                  const langMode = savedVoiceClone.languageMode || 'ha-NG';
                                  const teacherGender =
                                    savedVoiceClone.detectedGender || getGeminiVoiceGender(savedVoiceClone.geminiVoice);
                                  const phrase = buildRollCallSpeechScript('call', langMode, {
                                    fullName: st.fullName,
                                    studentSex: st.sex,
                                    teacherGender,
                                  });
                                  speakWithTeacherClone(phrase, undefined, {
                                    kind: 'call',
                                    studentId: st.id,
                                    studentName: st.fullName,
                                    studentSex: st.sex,
                                  });
                                }}
                                className="font-semibold text-slate-900 dark:text-white hover:text-[#1b6b44] dark:hover:text-emerald-300 inline-flex items-center gap-1.5 text-left cursor-pointer"
                              >
                                <span>{st.fullName}</span>
                                <Volume2 className="w-3.5 h-3.5 text-[#1b6b44] shrink-0" />
                              </button>
                              {isDraft && <span className="text-[10px] text-amber-600 dark:text-amber-400 font-medium block">Unsaved change</span>}
                            </div>
                          </div>
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-300">{st.admissionNo}</td>
                        <td className="py-2 px-3 text-center">
                          <div className="inline-flex rounded-lg border border-slate-200 dark:border-neutral-700 overflow-hidden">
                            {(['P', 'A', 'L'] as const).map((status) => {
                              const active = effectiveStatus === status;
                              return (
                                <button
                                  key={status}
                                  type="button"
                                  onClick={() => toggleStudentDraft(st.id, status)}
                                  className={`min-w-[40px] h-9 px-3 font-bold cursor-pointer transition-colors ${
                                    active
                                      ? status === 'P'
                                        ? 'bg-emerald-700 text-white'
                                        : status === 'A'
                                          ? 'bg-red-700 text-white'
                                          : 'bg-amber-600 text-white'
                                      : 'bg-white dark:bg-neutral-900 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-neutral-800'
                                  }`}
                                >
                                  {status}
                                </button>
                              );
                            })}
                          </div>
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {summary.present}P · {summary.late}L · {summary.absent}A
                        </td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums font-bold text-[#1b6b44] dark:text-emerald-400">
                          {summary.pct}%
                        </td>
                      </tr>
                    );
                  })}
                  {filteredClassStudents.length === 0 && (
                    <tr>
                      <td colSpan={5} className="py-8 text-center text-slate-500">
                        {classStudents.length === 0
                          ? `No students enrolled in ${selectedClass}.`
                          : 'No students match the selected search or status filter.'}
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {activeTab === 'voice' && (
        <div className="grid lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-neutral-800">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Mic className="w-4 h-4 text-[#1b6b44]" /> Teacher Voice Clone Audio Roll Call (
                  {savedVoiceClone.languageMode === 'en-NG'
                    ? 'English'
                    : savedVoiceClone.languageMode === 'ha-en'
                      ? 'Hausa & English'
                      : 'Hausa Native'}
                  )
                </h3>
                <p className="text-slate-500">
                  Calls each student using your calibrated Voice Clone ({savedVoiceClone.geminiVoice}, Pitch {savedVoiceClone.voicePitch.toFixed(2)}, Rate{' '}
                  {savedVoiceClone.voiceRate.toFixed(2)}x
                  {savedVoiceClone.detectedPitchHz ? `, ${savedVoiceClone.detectedPitchHz} Hz` : ''}) speaking{' '}
                  <strong className="text-[#123d28] dark:text-emerald-300">
                    {savedVoiceClone.languageMode === 'ha-NG'
                      ? 'Hausa Native Speaker (ha-NG)'
                      : savedVoiceClone.languageMode === 'ha-en'
                        ? 'Hausa + English Bilingual'
                        : 'English (Nigerian Accent)'}
                  </strong>{' '}
                  and listens for Hausa (&ldquo;Ina nan&rdquo; / &ldquo;Ba ya nan&rdquo;) or English (&ldquo;Present&rdquo; / &ldquo;Absent&rdquo;).
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span
                  className={`font-mono text-[11px] px-2.5 py-1 rounded border font-semibold ${
                    activeVoiceEngineMode === 'natural_hausa' &&
                    (savedVoiceClone.recordedAudioDataUrl || recordedPhraseKeys.size > 0 || recordedStudentIds.size > 0)
                      ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200'
                      : voiceCloneActive
                        ? 'border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300'
                        : savedVoiceClone.voiceTrained
                          ? 'border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                          : 'border-emerald-200 dark:border-emerald-800 bg-emerald-50/50 dark:bg-emerald-950/20 text-emerald-800 dark:text-emerald-300'
                  }`}
                >
                  {activeVoiceEngineMode === 'natural_hausa'
                    ? savedVoiceClone.recordedAudioDataUrl || recordedPhraseKeys.size > 0 || recordedStudentIds.size > 0
                      ? `Natural Hausa Active · ${recordedPhraseKeys.size}/8 phrases · ${recordedStudentIds.size} names`
                      : 'Natural Hausa Ready (Record clips)'
                    : voiceCloneActive
                      ? `Voice Clone Active · ${savedVoiceClone.languageMode === 'ha-NG' ? 'Hausa' : savedVoiceClone.languageMode === 'ha-en' ? 'Hausa + EN' : 'English'}`
                      : savedVoiceClone.voiceTrained
                        ? 'Voice Clone Paused'
                        : 'Voice Engine Ready'}
                </span>
                {lastVoiceEngine === 'replicated-clone' && (
                  <span className="font-mono text-[11px] px-2 py-1 rounded border border-emerald-500 bg-[#005B40] text-white font-bold">
                    My Cloned Voice
                  </span>
                )}
                {lastVoiceEngine === 'natural-hausa' && (
                  <span className="font-mono text-[11px] px-2 py-1 rounded border border-emerald-400 dark:border-emerald-700 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-900 dark:text-emerald-200 font-semibold">
                    Natural Hausa Voice
                  </span>
                )}
                {lastVoiceEngine === 'gemini-hd' && (
                  <span className="font-mono text-[11px] px-2 py-1 rounded border border-emerald-300 dark:border-emerald-700 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-800 dark:text-emerald-300 font-semibold">
                    AI Hausa Voice HD
                  </span>
                )}
                {lastVoiceEngine === 'device-hausa' && (
                  <span className="font-mono text-[11px] px-2 py-1 rounded border border-sky-300 dark:border-sky-700 bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 font-semibold">
                    Device Hausa Voice
                  </span>
                )}
                {lastVoiceEngine === 'device-fallback' && (
                  <span
                    title="Browser built-in computer voice is currently active."
                    className="font-mono text-[11px] px-2 py-1 rounded border border-amber-300 dark:border-amber-700 bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 font-semibold"
                  >
                    AI Device Voice
                  </span>
                )}
                {savedVoiceClone.recordedAudioDataUrl && (
                  <button
                    type="button"
                    onClick={() => {
                      if (introAudioRef.current) {
                        introAudioRef.current.pause();
                        introAudioRef.current = null;
                      }
                      const sample = new Audio(savedVoiceClone.recordedAudioDataUrl!);
                      introAudioRef.current = sample;
                      sample.onended = () => {
                        introAudioRef.current = null;
                      };
                      void sample.play().catch(() => {
                        notify('Tap Play Sample again to hear your recorded voice.', 'info');
                      });
                    }}
                    className="text-[11px] px-2.5 py-1 rounded border border-emerald-300 dark:border-emerald-800 font-semibold text-emerald-800 dark:text-emerald-300 inline-flex items-center gap-1 cursor-pointer hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
                  >
                    <Volume2 className="w-3 h-3" /> Play Sample
                  </button>
                )}
                {!voiceCloneActive && (
                  <button
                    type="button"
                    disabled={inlineSavingClone}
                    onClick={() =>
                      void saveAndActivateInlineClone(
                        { voiceTrained: true, voiceActive: true, languageMode: savedVoiceClone.languageMode || 'ha-NG' },
                        'Teacher Voice Clone ACTIVATED for Class Roll Call!',
                      )
                    }
                    className="text-[11px] px-2.5 py-1 rounded bg-[#005B40] text-white font-semibold cursor-pointer hover:bg-[#004530] disabled:opacity-50"
                  >
                    Activate Voice Clone
                  </button>
                )}
                <button
                  type="button"
                  disabled={inlineSavingClone}
                  onClick={() => void toggleInlineCloneRecord()}
                  className={`text-[11px] px-2.5 py-1 rounded border font-semibold inline-flex items-center gap-1 cursor-pointer ${
                    inlineRecording
                      ? 'bg-red-600 text-white border-red-600 animate-pulse'
                      : 'border-slate-300 dark:border-neutral-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-neutral-800'
                  }`}
                >
                  <Mic className="w-3 h-3" />
                  {inlineRecording
                    ? 'Stop & Activate'
                    : savedVoiceClone.recordedAudioDataUrl
                      ? 'Re-Record Voice'
                      : 'Record Voice Clone'}
                </button>
                {onNavigate && (
                  <button
                    type="button"
                    onClick={() => onNavigate('my_profile')}
                    className="text-[11px] px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 font-semibold text-slate-700 dark:text-slate-200 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                  >
                    Profile Voice Studio
                  </button>
                )}
              </div>
            </div>

            <VoiceCloneReplicationPanel
              schoolId={schoolId}
              userId={user.id}
              teacherName={user.displayName}
              profile={savedVoiceClone}
              sampleStudentName={voicePreviewQueue[0]?.fullName}
              sampleStudentSex={voicePreviewQueue[0]?.sex}
              onProfileUpdated={(next) => {
                ttsAudioCacheRef.current.clear();
                setSavedVoiceClone(next);
              }}
              notify={notify}
            />

            {/* Voice Source Selector: Natural Hausa Voice vs AI Hausa Voice vs AI Device Voice */}
            <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200 dark:border-emerald-900/70 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="font-bold text-slate-900 dark:text-white">Voice Source Mode</div>
                  <div className="text-[11px] text-slate-600 dark:text-slate-300">
                    Choose real human <strong>Natural Hausa Voice</strong>, cloud <strong>AI Hausa Voice</strong>, or offline <strong>AI Device Voice</strong>.
                  </div>
                </div>
                {activeVoiceEngineMode === 'natural_hausa' && (
                  <button
                    type="button"
                    onClick={() => setShowNaturalStudio((v) => !v)}
                    className="px-2.5 py-1 rounded-lg border border-emerald-400 dark:border-emerald-700 bg-white dark:bg-neutral-900 text-[11px] font-bold text-[#005B40] dark:text-emerald-300 cursor-pointer"
                  >
                    {showNaturalStudio ? 'Hide Clip Recorder' : `Record Hausa Clips (${recordedPhraseKeys.size}/8)`}
                  </button>
                )}
              </div>

              <div className="grid sm:grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'natural_hausa' as VoiceEngineMode,
                      title: 'Natural Hausa Voice',
                      desc: 'Real recorded human Hausa clips + student names (no computer voice)',
                    },
                    {
                      id: 'ai_hausa' as VoiceEngineMode,
                      title: 'AI Hausa Voice',
                      desc: 'Gemini ha-NG native Hausa voiceover, saved offline after first play',
                    },
                    {
                      id: 'ai_device' as VoiceEngineMode,
                      title: 'AI Device Voice',
                      desc: 'Built-in browser voice (unlimited offline, sounds robotic if no Hausa pack)',
                    },
                  ] as const
                ).map((modeOpt) => {
                  const selected = activeVoiceEngineMode === modeOpt.id;
                  return (
                    <button
                      key={modeOpt.id}
                      type="button"
                      disabled={inlineSavingClone}
                      onClick={() => {
                        setVoiceError(null);
                        if (modeOpt.id === 'natural_hausa') setShowNaturalStudio(true);
                        void saveAndActivateInlineClone(
                          { voiceEngineMode: modeOpt.id, voiceTrained: true, voiceActive: true },
                          `Voice mode switched to ${modeOpt.title}.`,
                        );
                      }}
                      className={`text-left p-2.5 rounded-lg border transition-colors cursor-pointer disabled:opacity-60 ${
                        selected
                          ? 'bg-[#005B40] text-white border-[#005B40] shadow-sm'
                          : 'bg-white dark:bg-neutral-900 text-slate-800 dark:text-slate-200 border-slate-300 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-800'
                      }`}
                    >
                      <div className="font-bold text-xs">{modeOpt.title}</div>
                      <div className={`text-[10px] leading-snug mt-0.5 ${selected ? 'text-emerald-100' : 'text-slate-500'}`}>
                        {modeOpt.desc}
                      </div>
                    </button>
                  );
                })}
              </div>

              {(activeVoiceEngineMode === 'natural_hausa' && showNaturalStudio) && (
                <div className="pt-2.5 border-t border-emerald-200/80 dark:border-emerald-900/60 space-y-2">
                  <div className="text-[11px] font-semibold text-[#005B40] dark:text-emerald-300">
                    Record each short Northern Nigerian Hausa phrase once in your natural voice (tap Record, speak, tap Stop). Also tap the Mic icon on any student row in the Class Queue to record their name.
                  </div>
                  <div className="grid sm:grid-cols-2 gap-1.5">
                    {NATURAL_HAUSA_PHRASES.map((item) => {
                      const clipId = `phrase:${item.key}`;
                      const isRec = recordingClipTarget === clipId;
                      const hasClip = recordedPhraseKeys.has(item.key);
                      const keyStr = phraseClipKey(schoolId, user.id, item.key);
                      return (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800"
                        >
                          <div className="min-w-0">
                            <div className="text-[11px] font-bold text-slate-800 dark:text-white truncate">{item.label}</div>
                            <div className="text-[10px] text-slate-500 truncate">&ldquo;{item.script}&rdquo;</div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            {hasClip && (
                              <>
                                <button
                                  type="button"
                                  title="Play recorded clip"
                                  onClick={async () => {
                                    const url = await getStoredAudioClip(keyStr);
                                    if (!url) return;
                                    unlockRollCallAudio();
                                    playClipSequence([url], savedVoiceClone.voiceRate || 1.0, () => undefined, () => undefined);
                                  }}
                                  className="p-1.5 rounded border border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 cursor-pointer hover:bg-emerald-50"
                                >
                                  <Play className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  title="Delete recorded clip"
                                  onClick={async () => {
                                    await deleteStoredAudioClip(keyStr);
                                    setRecordedPhraseKeys((prev) => {
                                      const next = new Set(prev);
                                      next.delete(item.key);
                                      return next;
                                    });
                                  }}
                                  className="p-1.5 rounded border border-slate-200 dark:border-neutral-700 text-slate-500 cursor-pointer hover:text-red-600"
                                >
                                  <Trash2 className="w-3 h-3" />
                                </button>
                              </>
                            )}
                            <button
                              type="button"
                              onClick={() =>
                                void toggleRecordNaturalClip(clipId, keyStr, item.script, () => {
                                  setRecordedPhraseKeys((prev) => new Set(prev).add(item.key));
                                })
                              }
                              className={`px-2 py-1 rounded text-[10px] font-bold inline-flex items-center gap-1 cursor-pointer ${
                                isRec
                                  ? 'bg-red-600 text-white animate-pulse'
                                  : hasClip
                                    ? 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                    : 'bg-[#005B40] text-white'
                              }`}
                            >
                              <Mic className="w-3 h-3" />
                              {isRec ? 'Stop' : hasClip ? 'Redo' : 'Rec'}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {voiceQuotaBlocked && activeVoiceEngineMode === 'ai_hausa' && (
                <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 dark:text-amber-200">
                  <span>
                    AI Hausa Voice daily quota reached. To avoid robotic computer sound, choose an action:
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        cloudTtsPausedUntilRef.current = 0;
                        setVoiceError(null);
                        unlockRollCallAudio();
                        const st = voicePreviewQueue[0];
                        const langMode = savedVoiceClone.languageMode || 'ha-NG';
                        const teacherGender = savedVoiceClone.detectedGender || getGeminiVoiceGender(savedVoiceClone.geminiVoice);
                        const phrase = buildRollCallSpeechScript('call', langMode, {
                          fullName: st?.fullName || 'Abdullahi Muhammad Sabo',
                          studentSex: st?.sex,
                          teacherGender,
                        });
                        speakWithTeacherClone(phrase, undefined, {
                          kind: 'call',
                          studentId: st?.id,
                          studentSex: st?.sex,
                          forceRetry: true,
                        });
                      }}
                      className="px-2.5 py-1 rounded bg-[#005B40] text-white font-bold cursor-pointer"
                    >
                      Retry AI Hausa
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowNaturalStudio(true);
                        void saveAndActivateInlineClone(
                          { voiceEngineMode: 'natural_hausa', voiceTrained: true, voiceActive: true },
                          'Switched to Natural Hausa Voice.',
                        );
                      }}
                      className="px-2.5 py-1 rounded border border-emerald-500 text-emerald-800 dark:text-emerald-200 font-bold cursor-pointer"
                    >
                      Record Natural Clips
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        void saveAndActivateInlineClone(
                          { voiceEngineMode: 'ai_device', voiceTrained: true, voiceActive: true },
                          'Switched to AI Device Voice (offline unlimited).',
                        )
                      }
                      className="px-2.5 py-1 rounded border border-amber-500 text-amber-900 dark:text-amber-200 font-bold cursor-pointer"
                    >
                      Use AI Device Voice
                    </button>
                  </div>
                </div>
              )}
            </div>

            {/* Quick Voice Language Switcher: Hausa vs English */}
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-neutral-900/70 border border-slate-200 dark:border-neutral-800 flex flex-wrap items-center justify-between gap-2.5">
              <div>
                <div className="font-bold text-slate-900 dark:text-white">Roll Call Voice Language</div>
                <div className="text-[11px] text-slate-500">
                  Choose whether the Voice Clone calls students in Hausa, English, or Bilingual mode.
                </div>
              </div>
              <div className="inline-flex rounded-lg border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-1 gap-1">
                {(
                  [
                    { id: 'ha-NG', label: 'Hausa' },
                    { id: 'en-NG', label: 'English' },
                    { id: 'ha-en', label: 'Hausa + English' },
                  ] as const
                ).map((opt) => {
                  const selected = (savedVoiceClone.languageMode || 'ha-NG') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      disabled={inlineSavingClone}
                      onClick={() => {
                        ttsAudioCacheRef.current.clear();
                        void saveAndActivateInlineClone(
                          { languageMode: opt.id as VoiceRollCallLanguageMode, voiceTrained: true, voiceActive: true },
                          `Class roll call voice switched to ${opt.label}.`,
                        );
                      }}
                      className={`px-3 py-1.5 rounded-md text-xs font-bold transition-colors cursor-pointer disabled:opacity-60 ${
                        selected
                          ? 'bg-[#005B40] text-white shadow-sm'
                          : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-neutral-800'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Roll Call Target</label>
                <select
                  value={voiceModeFilter}
                  disabled={voiceRunning}
                  onChange={(e) => setVoiceModeFilter(e.target.value as 'unmarked' | 'all')}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:opacity-60"
                >
                  <option value="unmarked">Unmarked Students Only ({classStudents.filter((s) => !dayStatusMap.get(s.id)).length})</option>
                  <option value="all">All Students in {selectedClass} ({classStudents.length})</option>
                </select>
              </div>
              <div>
                {(() => {
                  const activeGender =
                    savedVoiceClone.detectedGender || getGeminiVoiceGender(savedVoiceClone.geminiVoice);
                  const applyPersonaVoice = (voiceId: string) => {
                    const meta = getGeminiVoiceMeta(voiceId);
                    const prevGender =
                      savedVoiceClone.detectedGender || getGeminiVoiceGender(savedVoiceClone.geminiVoice);
                    ttsAudioCacheRef.current.clear();
                    void saveAndActivateInlineClone(
                      {
                        geminiVoice: meta.id,
                        detectedGender: meta.gender,
                        voicePitch: prevGender !== meta.gender ? meta.defaultPitch : savedVoiceClone.voicePitch,
                        voicePersonaStyle: meta.personaStyle,
                        voiceName: '',
                        voiceTrained: true,
                        voiceActive: true,
                      },
                      `Calibrated Voice Persona set to ${meta.id} (${meta.gender === 'female' ? 'Female' : 'Male'} Voice).`,
                    );
                  };
                  return (
                    <>
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
                        <label className="font-semibold text-slate-600 dark:text-slate-300">
                          Calibrated Voice Persona ({activeGender === 'female' ? 'Female' : 'Male'})
                        </label>
                        <div className="inline-flex rounded-lg border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-950 p-0.5 gap-0.5">
                          <button
                            type="button"
                            disabled={voiceRunning}
                            onClick={() => {
                              const currentGender = getGeminiVoiceGender(savedVoiceClone.geminiVoice);
                              const targetVoice = currentGender === 'male' ? savedVoiceClone.geminiVoice : 'Orus';
                              applyPersonaVoice(targetVoice);
                            }}
                            className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                              activeGender === 'male'
                                ? 'bg-[#005B40] text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-neutral-800'
                            }`}
                          >
                            Male Sound
                          </button>
                          <button
                            type="button"
                            disabled={voiceRunning}
                            onClick={() => {
                              const currentGender = getGeminiVoiceGender(savedVoiceClone.geminiVoice);
                              const targetVoice = currentGender === 'female' ? savedVoiceClone.geminiVoice : 'Kore';
                              applyPersonaVoice(targetVoice);
                            }}
                            className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                              activeGender === 'female'
                                ? 'bg-[#005B40] text-white shadow-sm'
                                : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-neutral-800'
                            }`}
                          >
                            Female Sound
                          </button>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        <select
                          value={savedVoiceClone.geminiVoice || 'Orus'}
                          disabled={voiceRunning}
                          onChange={(e) => applyPersonaVoice(e.target.value)}
                          className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:opacity-60"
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
                        <button
                          type="button"
                          disabled={voiceRunning}
                          onClick={() => {
                            unlockRollCallAudio();
                            const langMode = savedVoiceClone.languageMode || 'ha-NG';
                            const teacherGender = savedVoiceClone.detectedGender || getGeminiVoiceGender(savedVoiceClone.geminiVoice);
                            const sampleStudent = voicePreviewQueue[0];
                            const samplePhrase = buildRollCallSpeechScript('call', langMode, {
                              fullName: sampleStudent?.fullName || 'Abdullahi Muhammad Sabo',
                              studentSex: sampleStudent?.sex,
                              teacherGender,
                            });
                            speakWithTeacherClone(samplePhrase, undefined, {
                              kind: 'call',
                              studentId: sampleStudent?.id,
                              studentSex: sampleStudent?.sex,
                              forceRetry: true,
                            });
                          }}
                          title="Preview selected Male or Female voice sound"
                          className="px-2.5 py-2 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-800 dark:text-emerald-300 font-semibold inline-flex items-center gap-1 shrink-0 cursor-pointer hover:bg-emerald-100 disabled:opacity-50"
                        >
                          <Volume2 className="w-3.5 h-3.5" /> Test
                        </button>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 pt-1">
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={voiceAutoAdvance}
                  onChange={(e) => setVoiceAutoAdvance(e.target.checked)}
                  className="rounded accent-[#1b6b44]"
                />
                <span>Auto-advance to next student after marking</span>
              </label>
              <label className="flex items-center gap-2 cursor-pointer">
                <input
                  type="checkbox"
                  checked={voiceAutoAbsentTimeout}
                  onChange={(e) => setVoiceAutoAbsentTimeout(e.target.checked)}
                  className="rounded accent-[#1b6b44]"
                />
                <span>Auto-mark Absent if silent after 8 seconds</span>
              </label>
              {savedVoiceClone.recordedAudioDataUrl && (
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={voiceUseIntroSample}
                    onChange={(e) => setVoiceUseIntroSample(e.target.checked)}
                    className="rounded accent-[#1b6b44]"
                  />
                  <span>Play my recorded voice intro before calling</span>
                </label>
              )}
            </div>

            {!speechRecognitionCtor && (
              <div className="p-2.5 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-800 dark:text-amber-200">
                Note: This browser does not expose Web Speech Recognition. The app will still call students aloud with your Voice Clone, and you can tap Present / Absent / Late right below.
              </div>
            )}

            {/* Controls Row */}
            <div className="flex flex-wrap items-center gap-2">
              {!voiceRunning ? (
                <button
                  type="button"
                  onClick={() => void startVoiceRollCall(0, { skipIntro: !voiceUseIntroSample })}
                  disabled={voicePreviewQueue.length === 0}
                  className="px-4 py-2.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <Play className="w-4 h-4" />
                  Start Roll Call ({voicePreviewQueue.length})
                </button>
              ) : (
                <button
                  type="button"
                  onClick={stopVoiceSession}
                  className="px-4 py-2.5 rounded-lg bg-red-700 hover:bg-red-800 text-white font-semibold inline-flex items-center gap-2 cursor-pointer"
                >
                  <Pause className="w-4 h-4" /> Stop Roll Call
                </button>
              )}

              <button
                type="button"
                disabled={requestingMic}
                onClick={async () => {
                  const granted = await ensureMicPermission();
                  if (granted) notify('Microphone access permitted and ready for voice recording.', 'success');
                }}
                className={`px-3.5 py-2.5 rounded-lg border font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50 ${
                  micPermission === 'granted'
                    ? 'border-emerald-300 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 bg-emerald-50/70 dark:bg-emerald-950/30'
                    : 'border-slate-300 dark:border-neutral-700 hover:bg-slate-50 dark:hover:bg-neutral-800'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                {micPermission === 'granted' ? 'Mic Permitted' : 'Allow Microphone'}
              </button>

              {(() => {
                const queue = voiceRunning ? activeVoiceQueue : voicePreviewQueue;
                const activeSt = queue[voiceQueueIdx] || queue[0];
                if (!activeSt) return null;
                return (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        unlockRollCallAudio();
                        if (!voiceRunning) {
                          void startVoiceRollCall(voiceQueueIdx, { skipIntro: true });
                        } else {
                          callAndListenStudent(voiceQueueIdx, queue);
                        }
                      }}
                      className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Repeat Call
                    </button>
                    <button
                      type="button"
                      disabled={voiceQueueIdx + 1 >= queue.length}
                      onClick={() => {
                        const nextIdx = voiceQueueIdx + 1;
                        if (nextIdx < queue.length) {
                          if (voiceRunning) {
                            callAndListenStudent(nextIdx, queue);
                          } else {
                            setVoiceQueueIdx(nextIdx);
                          }
                        }
                      }}
                      className="px-3.5 py-2.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800 disabled:opacity-40"
                    >
                      <SkipForward className="w-3.5 h-3.5" /> Skip Student
                    </button>
                  </>
                );
              })()}
            </div>

            {voiceError && (
              <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-200 font-medium flex flex-wrap items-center justify-between gap-2">
                <span>{voiceError}</span>
                <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                  {/microphone|permission|mic access/i.test(voiceError) ? (
                    <button
                      type="button"
                      disabled={requestingMic}
                      onClick={async () => {
                        const ok = await ensureMicPermission();
                        if (ok) notify('Microphone permitted! Tap Repeat Call or Start Audio Roll Call.', 'success');
                      }}
                      className="px-3 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Mic className="w-3.5 h-3.5" /> Permit Microphone
                    </button>
                  ) : (
                    <>
                      {activeVoiceEngineMode === 'natural_hausa' && (
                        <button
                          type="button"
                          onClick={() => setShowNaturalStudio(true)}
                          className="px-3 py-1.5 rounded-lg bg-[#005B40] hover:bg-[#004530] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                        >
                          <Mic className="w-3.5 h-3.5" /> Open Clip Recorder
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => setVoiceError(null)}
                        className="px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 bg-white dark:bg-neutral-900 text-amber-900 dark:text-amber-200 font-semibold cursor-pointer"
                      >
                        Dismiss
                      </button>
                    </>
                  )}
                </div>
              </div>
            )}

            {/* Active Student Calling Card */}
            {(() => {
              const queue = voiceRunning ? activeVoiceQueue : voicePreviewQueue;
              const safeIdx = Math.min(voiceQueueIdx, Math.max(0, queue.length - 1));
              const currentSt = queue[safeIdx];
              if (!currentSt) {
                return (
                  <div className="p-6 rounded-xl border border-dashed border-slate-300 dark:border-neutral-700 text-center text-slate-500">
                    All students in {selectedClass} are already marked for {dateStr}, or switch target to &ldquo;All Students&rdquo;.
                  </div>
                );
              }
              const currentDayStatus = dayStatusMap.get(currentSt.id);
              return (
                <div className="rounded-xl border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-900/70 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex items-center gap-3">
                      {currentSt.photoUrl ? (
                        <img
                          src={currentSt.photoUrl}
                          alt={currentSt.fullName}
                          referrerPolicy="no-referrer"
                          className="w-14 h-14 rounded-xl object-cover border border-slate-300 dark:border-neutral-700 shrink-0"
                        />
                      ) : (
                        <div className="w-14 h-14 rounded-xl bg-[#1b6b44] text-white flex items-center justify-center font-bold text-base shrink-0">
                          {currentSt.fullName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div>
                        <div className="text-[11px] font-mono text-slate-500">
                          Queue {safeIdx + 1} of {queue.length} · {currentSt.admissionNo}
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <button
                            type="button"
                            onClick={() => {
                              unlockRollCallAudio();
                              if (!voiceRunning) {
                                void startVoiceRollCall(safeIdx, { skipIntro: true });
                              } else {
                                callAndListenStudent(safeIdx, queue);
                              }
                            }}
                            title="Tap to call this student's name directly"
                            className="text-base font-bold text-slate-900 dark:text-white hover:text-[#1b6b44] dark:hover:text-emerald-300 text-left inline-flex items-center gap-1.5 cursor-pointer"
                          >
                            <span>{currentSt.fullName}</span>
                            <Volume2 className="w-4 h-4 text-[#1b6b44] shrink-0" />
                          </button>
                        </div>
                        <div className="text-[11px] text-slate-600 dark:text-slate-300 mt-0.5 flex items-center gap-2">
                          <span>
                            Current Status:{' '}
                            <strong className="font-mono">
                              {currentDayStatus === 'P'
                                ? 'Present (P)'
                                : currentDayStatus === 'A'
                                  ? 'Absent (A)'
                                  : currentDayStatus === 'L'
                                    ? 'Late (L)'
                                    : 'Unmarked'}
                            </strong>
                          </span>
                          {voiceStage === 'speaking' && (
                            <span className="inline-flex items-center gap-1 text-[#1b6b44] font-semibold">
                              <Volume2 className="w-3.5 h-3.5 animate-pulse" /> Calling student...
                            </span>
                          )}
                          {voiceStage === 'listening' && (
                            <span className="inline-flex items-center gap-1 text-emerald-600 font-semibold">
                              <Mic className="w-3.5 h-3.5 animate-pulse" /> Listening for response...
                            </span>
                          )}
                          {voiceStage === 'saving' && (
                            <span className="inline-flex items-center gap-1 text-slate-600 font-semibold">
                              <Loader2 className="w-3.5 h-3.5 animate-spin" /> Saving...
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        unlockRollCallAudio();
                        if (!voiceRunning) {
                          void startVoiceRollCall(safeIdx, { skipIntro: true });
                        } else {
                          callAndListenStudent(safeIdx, queue);
                        }
                      }}
                      className="px-3 py-2 rounded-lg bg-[#005B40] hover:bg-[#004530] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer shrink-0"
                    >
                      <Volume2 className="w-3.5 h-3.5" />{' '}
                      {savedVoiceClone.replicatedVoiceId &&
                      savedVoiceClone.useReplicatedVoice !== false &&
                      activeVoiceEngineMode !== 'ai_device'
                        ? 'Call Name (My Voice Clone)'
                        : 'Call Name'}
                    </button>
                  </div>

                  {/* Live Speech Transcript Box */}
                  <div className="rounded-lg bg-white dark:bg-neutral-950 border border-slate-200 dark:border-neutral-800 px-3 py-2 flex items-center justify-between gap-2">
                    <span className="text-[11px] text-slate-500 flex items-center gap-1.5">
                      {voiceStage === 'listening' ? (
                        <Mic className="w-3.5 h-3.5 text-emerald-600" />
                      ) : (
                        <MicOff className="w-3.5 h-3.5 text-slate-400" />
                      )}
                      Heard Response:
                    </span>
                    <span className="font-mono font-semibold text-slate-900 dark:text-white truncate">
                      {heardTranscript || (voiceStage === 'listening' ? 'Listening...' : '—')}
                    </span>
                  </div>

                  {/* Direct Touch / Manual Override Buttons */}
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      disabled={voiceStage === 'saving'}
                      onClick={() => void markVoiceAttendanceAndAdvance(currentSt, 'P', 'Manual tap (Present)', safeIdx, queue)}
                      className="min-h-[44px] py-2 rounded-lg bg-emerald-700 hover:bg-emerald-800 text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      Present (P)
                    </button>
                    <button
                      type="button"
                      disabled={voiceStage === 'saving'}
                      onClick={() => void markVoiceAttendanceAndAdvance(currentSt, 'A', 'Manual tap (Absent)', safeIdx, queue)}
                      className="min-h-[44px] py-2 rounded-lg bg-red-700 hover:bg-red-800 text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      Absent (A)
                    </button>
                    <button
                      type="button"
                      disabled={voiceStage === 'saving'}
                      onClick={() => void markVoiceAttendanceAndAdvance(currentSt, 'L', 'Manual tap (Late)', safeIdx, queue)}
                      className="min-h-[44px] py-2 rounded-lg bg-amber-600 hover:bg-amber-700 text-white font-bold cursor-pointer disabled:opacity-50"
                    >
                      Late (L)
                    </button>
                  </div>
                </div>
              );
            })()}
          </div>

          {/* Right Column: Roll Call Queue & Voice Confirmation Log */}
          <div className="lg:col-span-5 space-y-4">
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-neutral-800 pb-2">
                <h4 className="font-bold text-slate-900 dark:text-white">Voice Attendance Log ({voiceLog.length})</h4>
                <button
                  type="button"
                  onClick={exportClassRollCallXlsx}
                  className="text-[11px] font-semibold text-[#1b6b44] hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Download className="w-3 h-3" /> Export Excel
                </button>
              </div>
              <div className="max-h-56 overflow-y-auto divide-y divide-slate-100 dark:divide-neutral-800">
                {voiceLog.map((entry) => (
                  <div key={entry.key} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <span className="font-semibold text-slate-900 dark:text-white block truncate">{entry.student.fullName}</span>
                      <span className="text-[10px] font-mono text-slate-500">
                        {entry.student.admissionNo} · {entry.phrase} · {entry.time}
                      </span>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-bold shrink-0 ${
                        entry.status === 'P'
                          ? 'bg-emerald-700 text-white'
                          : entry.status === 'A'
                            ? 'bg-red-700 text-white'
                            : 'bg-amber-600 text-white'
                      }`}
                    >
                      {entry.status}
                    </span>
                  </div>
                ))}
                {voiceLog.length === 0 && (
                  <p className="py-6 text-center text-slate-500">No students marked via voice roll call yet in this session.</p>
                )}
              </div>
            </div>

            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5 text-xs">
              <div className="flex items-center justify-between border-b border-slate-100 dark:border-neutral-800 pb-2">
                <h4 className="font-bold text-slate-900 dark:text-white">
                  Class Queue ({(voiceRunning ? activeVoiceQueue : voicePreviewQueue).length})
                </h4>
                <span className="text-[11px] font-medium text-[#1b6b44] dark:text-emerald-400">
                  Tap student name to call directly
                </span>
              </div>
              <div className="max-h-64 overflow-y-auto divide-y divide-slate-100 dark:divide-neutral-800">
                {(voiceRunning ? activeVoiceQueue : voicePreviewQueue).map((st, idx) => {
                  const stStatus = dayStatusMap.get(st.id);
                  const isActive = idx === voiceQueueIdx;
                  const hasNatClip = recordedStudentIds.has(st.id);
                  const stClipId = `student:${st.id}`;
                  const isRecSt = recordingClipTarget === stClipId;
                  return (
                    <div
                      key={st.id}
                      className={`w-full py-1.5 px-2 rounded-lg flex items-center justify-between gap-2 transition-colors ${
                        isActive ? 'bg-emerald-50 dark:bg-emerald-950/30 font-semibold' : 'hover:bg-slate-50 dark:hover:bg-neutral-900'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          unlockRollCallAudio();
                          const queue = voiceRunning ? activeVoiceQueue : voicePreviewQueue;
                          if (voiceRunning) {
                            callAndListenStudent(idx, queue);
                          } else {
                            void startVoiceRollCall(idx, { skipIntro: true });
                          }
                        }}
                        className="min-w-0 flex-1 flex items-center gap-2 text-left cursor-pointer"
                      >
                        <Volume2 className="w-3.5 h-3.5 text-[#1b6b44] shrink-0" />
                        <div className="min-w-0">
                          <span className="text-slate-900 dark:text-white block truncate">{st.fullName}</span>
                          <span className="text-[10px] font-mono text-slate-500">
                            {st.admissionNo}
                            {hasNatClip ? ' · Natural clip saved' : ''}
                          </span>
                        </div>
                      </button>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          title={isRecSt ? 'Stop recording student name' : hasNatClip ? 'Re-record natural Hausa name' : 'Record student name in your natural voice'}
                          onClick={() =>
                            void toggleRecordNaturalClip(
                              stClipId,
                              studentClipKey(schoolId, user.id, st.id),
                              st.fullName,
                              () => {
                                setRecordedStudentIds((prev) => new Set(prev).add(st.id));
                              },
                            )
                          }
                          className={`p-1.5 rounded border cursor-pointer ${
                            isRecSt
                              ? 'bg-red-600 text-white border-red-600 animate-pulse'
                              : hasNatClip
                                ? 'border-emerald-400 dark:border-emerald-700 bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                                : 'border-slate-200 dark:border-neutral-700 text-slate-500 hover:text-[#005B40]'
                          }`}
                        >
                          <Mic className="w-3 h-3" />
                        </button>
                        <span className="font-mono text-[11px] font-bold w-4 text-center">
                          {stStatus || '—'}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>
      )}

      {activeTab === 'barcode' && (
        <div className="grid lg:grid-cols-12 gap-4">
          <div className="lg:col-span-7 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-neutral-800">
              <div>
                <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                  <Barcode className="w-4 h-4 text-[#1b6b44]" /> Student ID Card Barcode / QR Scanner
                </h3>
                <p className="text-slate-500">
                  Point a webcam/phone camera at any Student ID Card barcode or QR code, or scan with a USB barcode reader.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setSoundEnabled((v) => !v)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 inline-flex items-center gap-1 cursor-pointer"
                title="Toggle audio beep on scan"
              >
                {soundEnabled ? <Volume2 className="w-3.5 h-3.5 text-[#1b6b44]" /> : <VolumeX className="w-3.5 h-3.5 text-slate-400" />}
                {soundEnabled ? 'Beep On' : 'Muted'}
              </button>
            </div>

            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Mark Scanned Student As</label>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setScanStatus('P')}
                    className={`py-2 rounded-lg font-bold border cursor-pointer ${
                      scanStatus === 'P'
                        ? 'bg-emerald-700 border-emerald-700 text-white'
                        : 'border-slate-300 dark:border-neutral-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Present (P)
                  </button>
                  <button
                    type="button"
                    onClick={() => setScanStatus('L')}
                    className={`py-2 rounded-lg font-bold border cursor-pointer ${
                      scanStatus === 'L'
                        ? 'bg-amber-600 border-amber-600 text-white'
                        : 'border-slate-300 dark:border-neutral-700 text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    Late (L)
                  </button>
                </div>
              </div>
              <div>
                <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Class Verification Scope</label>
                <select
                  value={scanScope}
                  onChange={(e) => setScanScope(e.target.value as 'class' | 'any')}
                  disabled={isFormMaster}
                  className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 disabled:opacity-60"
                >
                  <option value="any">Any Class in School (Gate Check-In)</option>
                  <option value="class">Only {selectedClass} (Classroom Roll Call)</option>
                </select>
              </div>
            </div>

            {/* USB Barcode Reader / Manual Admission No Entry */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void submitScannedCode(scanInput);
              }}
              className="flex gap-2"
            >
              <input
                ref={barcodeInputRef}
                value={scanInput}
                onChange={(e) => setScanInput(e.target.value)}
                placeholder="Focus here for USB barcode scanner or type Admission No (e.g. GCDSS/26/001)..."
                className="flex-1 px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <button
                type="submit"
                disabled={processingScan || !scanInput.trim()}
                className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer disabled:opacity-50"
              >
                {processingScan ? 'Marking...' : 'Check In'}
              </button>
            </form>

            {scanErrorBanner && (
              <div className="p-2.5 rounded-lg bg-rose-50 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800 text-rose-800 dark:text-rose-200 font-medium">
                {scanErrorBanner}
              </div>
            )}

            {/* Camera Barcode & QR Scanner Viewport */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-slate-700 dark:text-slate-300">Camera Barcode &amp; QR Reader</span>
                {!scanningCamera ? (
                  <button
                    type="button"
                    onClick={() => void startCameraScanner()}
                    className="px-3.5 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <Camera className="w-3.5 h-3.5" /> Start Camera Scanner
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => void stopCameraScanner()}
                    className="px-3.5 py-2 rounded-lg bg-rose-700 hover:bg-rose-600 text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    <CameraOff className="w-3.5 h-3.5" /> Stop Camera
                  </button>
                )}
              </div>

              <div
                id="student-id-barcode-reader"
                className={`w-full max-w-md mx-auto rounded-lg overflow-hidden border border-slate-200 dark:border-neutral-800 ${
                  scanningCamera ? 'min-h-[240px] bg-black' : 'hidden'
                }`}
              />
              {!scanningCamera && (
                <div className="border border-dashed border-slate-300 dark:border-neutral-700 rounded-lg p-6 text-center text-slate-500">
                  Press <strong>Start Camera Scanner</strong> to scan either the linear Code-128 barcode or verification QR code printed on a Student ID Card.
                </div>
              )}
            </div>
          </div>

          {/* Right Panel: Latest Scan Verification & Live Session Log */}
          <div className="lg:col-span-5 space-y-4 text-xs">
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
              <h3 className="font-bold text-sm text-slate-900 dark:text-white">Last Scanned Student</h3>
              {lastScanResult ? (
                <div className="flex items-center gap-3.5 p-3 rounded-lg bg-emerald-50/70 dark:bg-emerald-950/20 border border-emerald-200 dark:border-emerald-900/60">
                  {lastScanResult.student.photoUrl ? (
                    <img
                      src={lastScanResult.student.photoUrl}
                      alt={lastScanResult.student.fullName}
                      referrerPolicy="no-referrer"
                      className="w-16 h-20 rounded-lg object-cover border border-emerald-300 dark:border-emerald-800 shrink-0"
                    />
                  ) : (
                    <div className="w-16 h-20 rounded-lg bg-emerald-100 dark:bg-emerald-900/40 flex items-center justify-center font-bold text-emerald-800 dark:text-emerald-200 text-base shrink-0">
                      {lastScanResult.student.fullName.slice(0, 2).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0 space-y-1">
                    <p className="font-bold text-sm text-slate-900 dark:text-white truncate">{lastScanResult.student.fullName}</p>
                    <p className="font-mono font-semibold text-[#1b6b44] dark:text-emerald-400">{lastScanResult.student.admissionNo}</p>
                    <p className="text-slate-600 dark:text-slate-300">
                      Class: <strong>{lastScanResult.student.className}</strong>
                    </p>
                    <p className="font-mono text-[11px] text-slate-500">
                      Marked <strong>{lastScanResult.status === 'L' ? 'Late (L)' : 'Present (P)'}</strong> at{' '}
                      {new Date(lastScanResult.scannedAt).toLocaleTimeString()}
                      {lastScanResult.alreadyMarked ? ' (Updated)' : ''}
                    </p>
                  </div>
                </div>
              ) : (
                <p className="text-slate-500 py-6 text-center">No ID card scanned yet in this session.</p>
              )}
            </div>

            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5">
              <div className="flex items-center justify-between">
                <h3 className="font-bold text-sm text-slate-900 dark:text-white">Scan Activity ({scanLog.length})</h3>
                {scanLog.length > 0 && (
                  <button type="button" onClick={() => setScanLog([])} className="text-[11px] text-slate-500 hover:underline cursor-pointer">
                    Clear Feed
                  </button>
                )}
              </div>
              <div className="max-h-72 overflow-y-auto divide-y divide-slate-100 dark:divide-neutral-800">
                {scanLog.map((item) => (
                  <div key={item.key} className="py-2 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5 min-w-0">
                      {item.student.photoUrl ? (
                        <img
                          src={item.student.photoUrl}
                          alt={item.student.fullName}
                          referrerPolicy="no-referrer"
                          className="w-8 h-8 rounded-full object-cover border border-slate-200 dark:border-neutral-700 shrink-0"
                        />
                      ) : (
                        <div className="w-8 h-8 rounded-full bg-slate-200 dark:bg-neutral-800 flex items-center justify-center font-bold text-[10px] shrink-0">
                          {item.student.fullName.slice(0, 2).toUpperCase()}
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="font-semibold truncate text-slate-900 dark:text-white">{item.student.fullName}</p>
                        <p className="text-[11px] text-slate-500 font-mono truncate">
                          {item.student.admissionNo} · {item.student.className}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded font-mono font-bold shrink-0 ${
                        item.status === 'L' ? 'bg-amber-100 text-amber-800' : 'bg-emerald-100 text-emerald-800'
                      }`}
                    >
                      {item.status}
                    </span>
                  </div>
                ))}
                {scanLog.length === 0 && (
                  <p className="text-slate-500 py-4 text-center">Scanned students will appear here immediately.</p>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {teacherScans.length > 0 && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
          <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <QrCode className="w-4 h-4 text-[#1b6b44]" /> Teacher Classroom Period Check-Ins ({dateStr})
          </h3>
          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-neutral-800 text-left text-slate-500">
                  <th className="py-1.5 px-2.5">Teacher</th>
                  <th className="py-1.5 px-2.5">Class</th>
                  <th className="py-1.5 px-2.5">Period</th>
                  <th className="py-1.5 px-2.5 font-mono">Scan Time</th>
                </tr>
              </thead>
              <tbody>
                {teacherScans.map((sc) => (
                  <tr key={sc.id} className="border-b border-slate-100 dark:border-neutral-800/70">
                    <td className="py-1.5 px-2.5 font-medium">{sc.teacherName}</td>
                    <td className="py-1.5 px-2.5">{sc.className}</td>
                    <td className="py-1.5 px-2.5">
                      {sc.periodName} (until {sc.periodEnd})
                    </td>
                    <td className="py-1.5 px-2.5 font-mono">{sc.scanTime}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
