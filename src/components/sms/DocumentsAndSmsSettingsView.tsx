import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Building2,
  Check,
  ChevronLeft,
  ChevronRight,
  Copy,
  CreditCard,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  Loader2,
  MessageSquare,
  Phone,
  Plus,
  Printer,
  RefreshCw,
  Search,
  Send,
  Settings,
  Share2,
  SkipForward,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import {
  exportQrPostersPdf,
  exportSchoolDocumentPdf,
  exportSimpleDocPdf,
  triggerPrintWithPdfFallback,
} from '../../lib/pdfExporter';
import {
  Barcode128Svg,
  DEFAULT_AFF_TRAITS,
  DEFAULT_PSY_TRAITS,
  PERMISSION_LABELS,
  QrCodeSvg,
  computeClassRanking,
  computeCumulativeClassStats,
  computeOrdinal,
  computeTermAttendancePct,
  exportAoAToXlsx,
  formatMoney,
  formatWhatsAppPhone,
  getSubjectsForClass,
  gradeForScore,
  parseTraitsList,
  resolvePromotionRules,
  resolveTermSlotNames,
  suggestFormMasterComment,
  useDataUrlReader,
} from '../../lib/smsHelpers';
import type {
  AuthUserProfile,
  IdCardTemplateConfig,
  PaymentRecord,
  PromotionRuleConfig,
  SmsBootstrapPayload,
  StaffMemberRecord,
  StudentAttendanceRecord,
  StudentDomainRecord,
  StudentRecord,
  StudentResultRecord,
} from '../../types';

export type SmsSettingsPanelId =
  | 'profile'
  | 'branding'
  | 'classes'
  | 'subjects'
  | 'sessions'
  | 'terms'
  | 'grading'
  | 'domains'
  | 'staff'
  | 'roles'
  | 'form_masters'
  | 'schools'
  | 'periods'
  | 'qrcodes'
  | 'backup'
  | 'fees'
  | 'subscription';

interface DocsAndSettingsProps {
  schoolId: number;
  boot: SmsBootstrapPayload;
  user: AuthUserProfile;
  onRefreshBoot: () => Promise<void>;
  onRefreshContext: () => Promise<void>;
  onOpenWizard: () => void;
  notify: (msg: string, tone?: 'info' | 'success' | 'error') => void;
  showConfirm: (title: string, msg: string, confirmLabel?: string, tone?: 'default' | 'danger') => Promise<boolean>;
  initialPanel?: SmsSettingsPanelId;
  initialDocType?:
    | 'report'
    | 'class_reports'
    | 'broadsheet'
    | 'receipt'
    | 'admission'
    | 'idcard'
    | 'transcript'
    | 'letter'
    | 'whatsapp_broadcast';
}

// =========================================================================
// 1. OFFICIAL DOCUMENTS CENTER
// =========================================================================
export function DocumentsCenterView({ schoolId, boot, user, onRefreshBoot, notify, initialDocType }: DocsAndSettingsProps) {
  const isStudent = Boolean(user.studentId);
  const sanitizeStudentDocType = (
    t:
      | 'report'
      | 'class_reports'
      | 'broadsheet'
      | 'receipt'
      | 'admission'
      | 'idcard'
      | 'transcript'
      | 'letter'
      | 'whatsapp_broadcast'
      | undefined,
  ) => {
    const resolved = t || 'report';
    if (isStudent && (resolved === 'class_reports' || resolved === 'broadsheet' || resolved === 'whatsapp_broadcast')) {
      return 'report';
    }
    return resolved;
  };
  const [docType, setDocType] = useState<
    | 'report'
    | 'class_reports'
    | 'broadsheet'
    | 'receipt'
    | 'admission'
    | 'idcard'
    | 'transcript'
    | 'letter'
    | 'whatsapp_broadcast'
  >(() => sanitizeStudentDocType(initialDocType));
  useEffect(() => {
    if (initialDocType) {
      setDocType(sanitizeStudentDocType(initialDocType));
    } else if (isStudent && (docType === 'class_reports' || docType === 'broadsheet' || docType === 'whatsapp_broadcast')) {
      setDocType('report');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialDocType, isStudent]);
  const [layout, setLayout] = useState<'classic' | 'compact'>(boot.school.smsProfile?.reportLayout || 'classic');

  const [students, setStudents] = useState<StudentRecord[]>([]);
  const [results, setResults] = useState<StudentResultRecord[]>([]);
  const [domains, setDomains] = useState<StudentDomainRecord[]>([]);
  const [attendance, setAttendance] = useState<StudentAttendanceRecord[]>([]);
  const [payments, setPayments] = useState<PaymentRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [selectedClass, setSelectedClass] = useState(boot.classArms[0]?.name || '');
  const [selectedSession, setSelectedSession] = useState(boot.school.currentSession || '2025/2026');
  const [selectedTerm, setSelectedTerm] = useState(boot.terms[0]?.name || 'First Term');
  const [selectedStudentId, setSelectedStudentId] = useState<number>(user.studentId || 0);
  const [includeCumulative, setIncludeCumulative] = useState<boolean>(
    () => resolvePromotionRules(boot.school.smsProfile).enableCumulativeDefault,
  );

  // Payment recorder
  const [payItem, setPayItem] = useState(boot.fees[0]?.name || 'Tuition Fee');
  const [payAmount, setPayAmount] = useState(boot.fees[0]?.amount || 45000);
  const [selectedReceiptId, setSelectedReceiptId] = useState<number>(0);

  // Official letter fields
  const [letterRecipient, setLetterRecipient] = useState('The Parent / Guardian');
  const [letterSubject, setLetterSubject] = useState('Academic Progress & Termly Notice');
  const [letterBody, setLetterBody] = useState(
    'We write to formally appreciate your continued partnership in supporting academic excellence during this term.',
  );
  const [bulkModalOpen, setBulkModalOpen] = useState(false);
  const [exportingPdf, setExportingPdf] = useState(false);

  // WhatsApp Summary Result Message Builder & Batch Queue state
  const [waIncludeSubjects, setWaIncludeSubjects] = useState(true);
  const [waIncludeVerifyLink, setWaIncludeVerifyLink] = useState(true);
  const [waHeaderTitle, setWaHeaderTitle] = useState('OFFICIAL TERMINAL RESULT SUMMARY');
  const [waFooterNote, setWaFooterNote] = useState('Thank you for partnering with us in building academic excellence.');
  const [waSearch, setWaSearch] = useState('');
  const [waPhoneFilter, setWaPhoneFilter] = useState<'all' | 'has_phone' | 'no_phone'>('all');
  const [waCustomMessages, setWaCustomMessages] = useState<Record<number, string>>({});
  const [waEditingId, setWaEditingId] = useState<number | null>(null);
  const [waSentStatus, setWaSentStatus] = useState<Record<number, 'sent' | 'skipped'>>({});
  const [waQueueIdx, setWaQueueIdx] = useState(0);
  const [editingPhoneStudentId, setEditingPhoneStudentId] = useState<number | null>(null);
  const [phoneDraft, setPhoneDraft] = useState('');
  const [savingPhone, setSavingPhone] = useState(false);

  // CR80 Standard Student ID Card Studio state
  const [idCardCfg, setIdCardCfg] = useState<IdCardTemplateConfig>(() => ({
    orientation: boot.school.smsProfile?.idCardCfg?.orientation || 'landscape',
    printFormat: boot.school.smsProfile?.idCardCfg?.printFormat || 'a4_sheet',
    includeBack: boot.school.smsProfile?.idCardCfg?.includeBack ?? true,
    accentColor: boot.school.smsProfile?.idCardCfg?.accentColor || boot.school.smsProfile?.color || '#123d28',
    cardTitle: boot.school.smsProfile?.idCardCfg?.cardTitle || 'STUDENT IDENTITY CARD',
    validText:
      boot.school.smsProfile?.idCardCfg?.validText || `Valid: ${boot.school.currentSession || '2025/2026'}`,
    showBarcode: boot.school.smsProfile?.idCardCfg?.showBarcode !== false,
    showQr: boot.school.smsProfile?.idCardCfg?.showQr !== false,
    showParentPhone: Boolean(boot.school.smsProfile?.idCardCfg?.showParentPhone),
  }));
  const [idSelectionMode, setIdSelectionMode] = useState<'single' | 'class' | 'custom'>('single');
  const [selectedIdCardStudentIds, setSelectedIdCardStudentIds] = useState<number[]>([]);
  const [idCardCustomSearch, setIdCardCustomSearch] = useState('');
  const [savingIdTemplate, setSavingIdTemplate] = useState(false);

  useEffect(() => {
    const saved = boot.school.smsProfile?.idCardCfg;
    if (saved) {
      setIdCardCfg({
        orientation: saved.orientation || 'landscape',
        printFormat: saved.printFormat || 'a4_sheet',
        includeBack: saved.includeBack ?? true,
        accentColor: saved.accentColor || boot.school.smsProfile?.color || '#123d28',
        cardTitle: saved.cardTitle || 'STUDENT IDENTITY CARD',
        validText: saved.validText || `Valid: ${boot.school.currentSession || '2025/2026'}`,
        showBarcode: saved.showBarcode !== false,
        showQr: saved.showQr !== false,
        showParentPhone: Boolean(saved.showParentPhone),
      });
    }
    setIncludeCumulative(resolvePromotionRules(boot.school.smsProfile).enableCumulativeDefault);
  }, [boot.school]);

  const promoRules = useMemo(() => resolvePromotionRules(boot.school.smsProfile), [boot.school.smsProfile]);
  const termSlots = useMemo(() => resolveTermSlotNames(boot.terms), [boot.terms]);

  const loadDocsData = useCallback(async () => {
    setLoading(true);
    try {
      const hdrs = { 'x-school-id': String(schoolId) };
      const [sR, rR, dR, aR, pR] = await Promise.all([
        authFetch('/api/sms/students', { headers: hdrs }),
        authFetch('/api/sms/results', { headers: hdrs }),
        authFetch('/api/sms/domains', { headers: hdrs }),
        authFetch('/api/sms/attendance', { headers: hdrs }),
        authFetch('/api/sms/payments', { headers: hdrs }),
      ]);
      const stList = ((await sR.json()) as { students?: StudentRecord[] }).students ?? [];
      setStudents(stList);
      if (stList.length > 0 && !selectedStudentId) setSelectedStudentId(stList[0].id);
      setResults(((await rR.json()) as { results?: StudentResultRecord[] }).results ?? []);
      setDomains(((await dR.json()) as { domains?: StudentDomainRecord[] }).domains ?? []);
      setAttendance(((await aR.json()) as { attendance?: StudentAttendanceRecord[] }).attendance ?? []);
      const pays = ((await pR.json()) as { payments?: PaymentRecord[] }).payments ?? [];
      setPayments(pays);
      if (pays.length > 0 && !selectedReceiptId) setSelectedReceiptId(pays[0].id);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to load records', 'error');
    } finally {
      setLoading(false);
    }
  }, [schoolId, selectedStudentId, selectedReceiptId, notify]);

  useEffect(() => {
    void loadDocsData();
  }, [loadDocsData]);

  useEffect(() => {
    if (boot.classArms.length > 0 && (!selectedClass || !boot.classArms.some((c) => c.name === selectedClass))) {
      setSelectedClass(boot.classArms[0].name);
    }
  }, [boot.classArms, selectedClass]);

  const currency = boot.school.smsProfile?.currencySymbol || '₦';
  const totalTermDays = Number(boot.school.smsProfile?.attDays) || 60;
  const affTraits = parseTraitsList(boot.school.smsProfile?.affTraits, DEFAULT_AFF_TRAITS);
  const psyTraits = parseTraitsList(boot.school.smsProfile?.psyTraits, DEFAULT_PSY_TRAITS);
  const currentStudent = students.find((s) => s.id === selectedStudentId) || students[0] || null;
  const classStudents = students.filter((s) => s.className === selectedClass);
  const userPerms = useMemo(
    () => user.permissions || boot.rolesMatrix?.[user.smsRole || ''] || [],
    [user.permissions, boot.rolesMatrix, user.smsRole],
  );
  const canManageIdCards =
    !user.studentId &&
    (user.smsRole === 'Super Admin' ||
      user.smsRole === 'Admin' ||
      user.smsRole === 'Principal' ||
      userPerms.includes('settings') ||
      userPerms.includes('students') ||
      userPerms.includes('results'));
  const canSaveIdTemplate = !user.studentId && (user.smsRole === 'Super Admin' || user.smsRole === 'Admin' || userPerms.includes('settings'));

  const idCardTargetStudents = useMemo(() => {
    if (user.studentId || !canManageIdCards || idSelectionMode === 'single') {
      return currentStudent ? [currentStudent] : [];
    }
    if (idSelectionMode === 'class') {
      return classStudents;
    }
    return students.filter((s) => selectedIdCardStudentIds.includes(s.id));
  }, [user.studentId, canManageIdCards, idSelectionMode, currentStudent, classStudents, students, selectedIdCardStudentIds]);

  const saveIdCardDefault = async () => {
    setSavingIdTemplate(true);
    try {
      const res = await authFetch('/api/sms/profile', {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ smsProfile: { idCardCfg } }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to save ID card template');
      notify('ID Card design saved as school default.', 'success');
      await onRefreshBoot();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save ID card design', 'error');
    } finally {
      setSavingIdTemplate(false);
    }
  };

  const canEditStudents =
    !user.studentId &&
    (user.smsRole === 'Super Admin' || user.smsRole === 'Admin' || userPerms.includes('students'));

  const getClassSubjects = (clsName: string) => getSubjectsForClass(boot, clsName);

  const buildDefaultWaSummaryText = (st: StudentRecord) => {
    const peers = students.filter((s) => s.className === st.className);
    const subjList = getClassSubjects(st.className);
    const ranking = computeClassRanking(peers, results, subjList, selectedSession, selectedTerm);
    const stStat = ranking.get(st.id);
    const stDom = domains.find(
      (d) => d.studentId === st.id && d.sessionName === selectedSession && d.termName === selectedTerm,
    );
    const termInfo = boot.terms.find((t) => t.name === selectedTerm);
    const comment =
      stDom?.formMasterComment ||
      suggestFormMasterComment(stStat?.count ? stStat.avg : null, boot.school.smsProfile);

    const subjectLines: string[] = [];
    if (waIncludeSubjects) {
      for (const sub of subjList) {
        const r = results.find(
          (x) =>
            x.studentId === st.id &&
            x.subjectName === sub &&
            x.sessionName === selectedSession &&
            x.termName === selectedTerm,
        );
        if (r && (r.caScore !== null || r.examScore !== null)) {
          const total = (r.caScore ?? 0) + (r.examScore ?? 0);
          const g = gradeForScore(total, boot.grades)?.grade || '';
          subjectLines.push(`• ${sub}: ${total}${g ? ` (${g})` : ''}`);
        }
      }
    }

    const verifyUrl = `${window.location.origin}${window.location.pathname}?transcript=${encodeURIComponent(st.transcriptToken)}`;
    const lines = [
      `*${waHeaderTitle.trim() || 'OFFICIAL TERMINAL RESULT SUMMARY'}*`,
      `*School:* ${boot.school.name}`,
      `*Student:* ${st.fullName} (${st.admissionNo})`,
      `*Class:* ${st.className} · *Term:* ${selectedTerm} (${selectedSession})`,
      '-----------------------------------',
    ];
    if (waIncludeSubjects && subjectLines.length > 0) {
      lines.push('*Subject Scores:*');
      lines.push(...subjectLines);
      lines.push('-----------------------------------');
    }
    lines.push(
      `*Total Score:* ${stStat?.total ?? 0}`,
      `*Average:* ${stStat?.count ? `${stStat.avg.toFixed(1)}%` : '0.0%'}`,
      `*Position:* ${computeOrdinal(stStat?.pos)} out of ${peers.length}`,
      `*Teacher Remark:* ${comment || 'Good academic progress'}`,
      `*Next Term Begins:* ${termInfo?.nextTermBegins || 'TBA'}`,
    );
    if (waIncludeVerifyLink && st.transcriptToken) {
      lines.push(`*Verify Result:* ${verifyUrl}`);
    }
    if (waFooterNote.trim()) {
      lines.push('-----------------------------------', waFooterNote.trim());
    }
    return lines.join('\n');
  };

  const getEffectiveWaMessage = (st: StudentRecord) => waCustomMessages[st.id] ?? buildDefaultWaSummaryText(st);

  const saveInlineParentPhone = async (st: StudentRecord) => {
    setSavingPhone(true);
    try {
      const res = await authFetch(`/api/sms/students/${st.id}`, {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ parentPhone: phoneDraft.trim() }),
      });
      const data = (await res.json().catch(() => ({}))) as { student?: StudentRecord; error?: string };
      if (!res.ok || !data.student) {
        throw new Error(data.error || 'Failed to save parent phone');
      }
      setStudents((prev) => prev.map((item) => (item.id === st.id ? { ...item, parentPhone: data.student!.parentPhone } : item)));
      setEditingPhoneStudentId(null);
      notify(`Updated parent phone for ${st.fullName}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save parent phone', 'error');
    } finally {
      setSavingPhone(false);
    }
  };

  const renderReportCard = (st: StudentRecord) => {
    const peers = students.filter((s) => s.className === st.className);
    const subjList = getClassSubjects(st.className);
    const ranking = computeClassRanking(peers, results, subjList, selectedSession, selectedTerm);
    const stStat = ranking.get(st.id);
    const cumMap = includeCumulative
      ? computeCumulativeClassStats(peers, results, subjList, selectedSession, boot.terms, promoRules)
      : null;
    const stCum = cumMap?.get(st.id);
    const stResults = results.filter(
      (r) => r.studentId === st.id && r.sessionName === selectedSession && r.termName === selectedTerm,
    );
    const stDom = domains.find(
      (d) => d.studentId === st.id && d.sessionName === selectedSession && d.termName === selectedTerm,
    );
    const stAtt = attendance.filter(
      (a) => a.studentId === st.id && a.sessionName === selectedSession && a.termName === selectedTerm,
    );
    const attSummary = computeTermAttendancePct(stAtt, totalTermDays);
    const termInfo = boot.terms.find((t) => t.name === selectedTerm);
    const comment =
      stDom?.formMasterComment ||
      suggestFormMasterComment(stStat?.count ? stStat.avg : null, boot.school.smsProfile);
    const verifyUrl = `${window.location.origin}${window.location.pathname}?transcript=${encodeURIComponent(st.transcriptToken)}`;

    return (
      <div
        key={st.id}
        className={`doc-sheet a4-report-sheet bg-white text-slate-900 border border-slate-300 rounded-xl flex flex-col justify-between ${
          layout === 'compact' ? 'p-5 space-y-3' : 'p-6 sm:p-8 space-y-4 md:min-h-[285mm]'
        } print-page-break`}
      >
        <div className="space-y-4">
          <div className="flex items-start justify-between gap-4 border-b-[3px] border-[#123d28] pb-3.5">
            <div className="flex items-center gap-3.5 min-w-0">
              {boot.school.logoUrl && (
                <img src={boot.school.logoUrl} alt={boot.school.name} referrerPolicy="no-referrer" className="w-16 h-16 sm:w-20 sm:h-20 object-contain shrink-0" />
              )}
              <div className="min-w-0 space-y-0.5">
                <h2 className="text-xl sm:text-2xl font-extrabold text-[#123d28] tracking-tight leading-tight uppercase">
                  {boot.school.name}
                </h2>
                {boot.school.smsProfile?.motto && (
                  <p className="text-xs sm:text-sm italic font-semibold text-slate-700">{boot.school.smsProfile.motto}</p>
                )}
                <p className="text-xs sm:text-[13px] font-medium text-slate-700">
                  {[boot.school.address, boot.school.phone, boot.school.email].filter(Boolean).join(' · ')}
                </p>
                <p className="text-sm sm:text-base font-extrabold uppercase tracking-wider text-[#1b6b44] pt-1">
                  Student Terminal Report Sheet · {selectedTerm} ({selectedSession})
                </p>
              </div>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              {st.photoUrl ? (
                <img
                  src={st.photoUrl}
                  alt={st.fullName}
                  referrerPolicy="no-referrer"
                  className="w-20 h-[92px] rounded-md object-cover border-2 border-slate-400 bg-slate-50"
                />
              ) : (
                <div className="w-20 h-[92px] rounded-md border-2 border-slate-400 bg-slate-100 flex items-center justify-center font-extrabold text-slate-600 text-base">
                  {st.fullName.slice(0, 2).toUpperCase()}
                </div>
              )}
              <QrCodeSvg value={verifyUrl} size={82} />
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-5 gap-3 text-sm bg-slate-50 border-2 border-slate-300 rounded-lg p-3.5">
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Name</span>
              <span className="text-sm sm:text-[15px] font-extrabold text-slate-950">{st.fullName}</span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Admission No</span>
              <span className="text-sm sm:text-[15px] font-mono font-extrabold text-slate-950">{st.admissionNo}</span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Class</span>
              <span className="text-sm sm:text-[15px] font-extrabold text-slate-950">
                {st.className} {st.stream || ''}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Gender</span>
              <span className="text-sm sm:text-[15px] font-extrabold text-slate-950">{st.sex || 'Male'}</span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Class Position</span>
              <span className="text-sm sm:text-[15px] font-mono font-extrabold text-[#123d28]">
                {boot.school.smsProfile?.showPos === 'no' ? '—' : `${computeOrdinal(stStat?.pos)} of ${peers.length}`}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Grand Total</span>
              <span className="text-sm sm:text-[15px] font-mono font-extrabold text-slate-950">{stStat?.total ?? 0}</span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">
                Average ({subjList.length} Subj.)
              </span>
              <span className="text-sm sm:text-[15px] font-mono font-extrabold text-[#123d28]">
                {stStat?.count ? `${stStat.avg.toFixed(1)}%` : '0.0%'}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Attendance</span>
              <span className="text-sm sm:text-[15px] font-mono font-extrabold text-slate-950">
                {boot.school.smsProfile?.showAtt === 'no' ? '—' : `${attSummary.present}/${totalTermDays} (${attSummary.pct}%)`}
              </span>
            </div>
            <div>
              <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Next Term Begins</span>
              <span className="text-sm sm:text-[15px] font-mono font-extrabold text-slate-950">{termInfo?.nextTermBegins || 'TBA'}</span>
            </div>
            {includeCumulative && (
              <>
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">1st / 2nd / 3rd Term Avg</span>
                  <span className="text-sm font-mono tabular-nums font-extrabold text-slate-950">
                    {stCum?.firstTermAvg !== null && stCum?.firstTermAvg !== undefined ? stCum.firstTermAvg.toFixed(0) : '—'}% /{' '}
                    {stCum?.secondTermAvg !== null && stCum?.secondTermAvg !== undefined ? stCum.secondTermAvg.toFixed(0) : '—'}% /{' '}
                    {stCum?.thirdTermAvg !== null && stCum?.thirdTermAvg !== undefined ? stCum.thirdTermAvg.toFixed(0) : '—'}%
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Cumulative Avg (Annual Pos)</span>
                  <span className="text-sm sm:text-[15px] font-mono tabular-nums font-extrabold text-slate-950">
                    {stCum?.cumulativeAvg !== null && stCum?.cumulativeAvg !== undefined
                      ? `${stCum.cumulativeAvg.toFixed(1)}% (${computeOrdinal(stCum.pos)})`
                      : '—'}
                  </span>
                </div>
                <div>
                  <span className="text-[11px] font-bold uppercase tracking-wide text-slate-600 block">Promotion Status</span>
                  <span
                    className={`text-sm sm:text-[15px] font-extrabold ${
                      stCum?.decision.tone === 'emerald'
                        ? 'text-emerald-700'
                        : stCum?.decision.tone === 'amber'
                          ? 'text-amber-700'
                          : stCum?.decision.tone === 'rose'
                            ? 'text-rose-700'
                            : 'text-slate-600'
                    }`}
                  >
                    {stCum?.decision.label || 'PENDING'}
                  </span>
                </div>
              </>
            )}
          </div>

          <table className={`w-full border-collapse ${includeCumulative ? 'text-xs sm:text-[13.5px]' : 'text-sm sm:text-[15px]'}`}>
            <thead>
              <tr className="bg-[#123d28] text-white text-left uppercase tracking-wide">
                <th className={`${layout === 'compact' ? 'py-2 px-2.5' : 'py-2.5 px-3'} border border-slate-400 font-extrabold`}>Subject</th>
                <th className={`${layout === 'compact' ? 'py-2 px-2' : 'py-2.5 px-2.5'} border border-slate-400 text-right font-extrabold`}>CA</th>
                <th className={`${layout === 'compact' ? 'py-2 px-2' : 'py-2.5 px-2.5'} border border-slate-400 text-right font-extrabold`}>Exam</th>
                <th className={`${layout === 'compact' ? 'py-2 px-2' : 'py-2.5 px-2.5'} border border-slate-400 text-right font-extrabold`}>Total</th>
                {includeCumulative && (
                  <>
                    <th className="py-2 px-2 border border-slate-400 text-right font-extrabold">1st</th>
                    <th className="py-2 px-2 border border-slate-400 text-right font-extrabold">2nd</th>
                    <th className="py-2 px-2 border border-slate-400 text-right font-extrabold">3rd</th>
                    <th className="py-2 px-2 border border-slate-400 text-right font-extrabold">Cum</th>
                  </>
                )}
                <th className={`${layout === 'compact' ? 'py-2 px-2' : 'py-2.5 px-2.5'} border border-slate-400 text-center font-extrabold`}>Grade</th>
                <th className={`${layout === 'compact' ? 'py-2 px-2.5' : 'py-2.5 px-3'} border border-slate-400 font-extrabold`}>Remark</th>
              </tr>
            </thead>
            <tbody>
              {subjList.map((sub, idx) => {
                const r = stResults.find((x) => x.subjectName === sub);
                const hasVal = r && (r.caScore !== null || r.examScore !== null);
                const total = hasVal ? (r.caScore ?? 0) + (r.examScore ?? 0) : null;
                const cumSub = stCum?.subjects.find((x) => x.subjectName === sub);
                const gradeScore =
                  includeCumulative && cumSub?.cumulative !== null && cumSub?.cumulative !== undefined
                    ? cumSub.cumulative
                    : total;
                const g = gradeForScore(gradeScore, boot.grades);
                const cellPad = layout === 'compact' ? 'py-1.5 px-2.5' : 'py-2.5 px-3';
                return (
                  <tr key={sub} className={idx % 2 === 1 ? 'bg-slate-50/70' : ''}>
                    <td className={`${cellPad} border border-slate-300 font-extrabold text-slate-950`}>{sub}</td>
                    <td className={`${cellPad} border border-slate-300 text-right font-mono font-bold tabular-nums`}>{r?.caScore ?? '—'}</td>
                    <td className={`${cellPad} border border-slate-300 text-right font-mono font-bold tabular-nums`}>{r?.examScore ?? '—'}</td>
                    <td className={`${cellPad} border border-slate-300 text-right font-mono font-extrabold tabular-nums text-slate-950`}>{total ?? '—'}</td>
                    {includeCumulative && (
                      <>
                        <td className={`${cellPad} border border-slate-300 text-right font-mono font-bold tabular-nums`}>
                          {cumSub?.firstTerm ?? '—'}
                        </td>
                        <td className={`${cellPad} border border-slate-300 text-right font-mono font-bold tabular-nums`}>
                          {cumSub?.secondTerm ?? '—'}
                        </td>
                        <td className={`${cellPad} border border-slate-300 text-right font-mono font-bold tabular-nums`}>
                          {cumSub?.thirdTerm ?? '—'}
                        </td>
                        <td className={`${cellPad} border border-slate-300 text-right font-mono tabular-nums font-extrabold text-slate-950`}>
                          {cumSub?.cumulative !== null && cumSub?.cumulative !== undefined ? cumSub.cumulative.toFixed(1) : '—'}
                        </td>
                      </>
                    )}
                    <td className={`${cellPad} border border-slate-300 text-center font-mono font-extrabold text-[#123d28]`}>{g.grade || '—'}</td>
                    <td className={`${cellPad} border border-slate-300 font-bold text-slate-900`}>{g.remark || '—'}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          {layout === 'classic' && (
            <div className="grid sm:grid-cols-2 gap-3.5 text-xs sm:text-sm">
              <div className="border-2 border-slate-300 rounded-lg p-3">
                <p className="font-extrabold text-[#123d28] uppercase tracking-wide mb-1.5">Affective Domain (1–5)</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {affTraits.map((t) => (
                    <div key={t} className="flex justify-between font-semibold">
                      <span>{t}</span>
                      <span className="font-mono font-extrabold text-slate-950">{stDom?.affective?.[t] ?? '—'}</span>
                    </div>
                  ))}
                </div>
              </div>
              <div className="border-2 border-slate-300 rounded-lg p-3">
                <p className="font-extrabold text-[#123d28] uppercase tracking-wide mb-1.5">Psychomotor Domain (1–5)</p>
                <div className="grid grid-cols-2 gap-1.5">
                  {psyTraits.map((t) => (
                    <div key={t} className="flex justify-between font-semibold">
                      <span>{t}</span>
                      <span className="font-mono font-extrabold text-slate-950">{stDom?.psychomotor?.[t] ?? '—'}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="border-2 border-slate-300 rounded-lg p-3.5 text-sm space-y-3 mt-auto">
          <p className="font-semibold text-slate-900">
            <strong className="font-extrabold">Form Master&apos;s Remark:</strong> {comment || 'Keep striving for excellence.'}
          </p>
          <div className="pt-2.5 border-t border-slate-300 space-y-1.5">
            <div>
              <p className="text-base font-extrabold text-slate-950">{boot.school.principalName || 'Principal'}</p>
              <p className="text-xs font-semibold text-slate-600">Principal / Head of School</p>
            </div>
            <div className="flex flex-wrap items-center gap-5 pt-1">
              {boot.school.smsProfile?.signDataUrl && (
                <img
                  src={boot.school.smsProfile.signDataUrl}
                  alt="Signature"
                  referrerPolicy="no-referrer"
                  className="h-11 object-contain"
                />
              )}
              <span className="font-mono text-sm font-extrabold text-slate-900">
                Date: {new Date().toLocaleDateString('en-GB')}
              </span>
              {boot.school.smsProfile?.stampDataUrl && (
                <img
                  src={boot.school.smsProfile.stampDataUrl}
                  alt="Stamp"
                  referrerPolicy="no-referrer"
                  className="h-14 object-contain"
                />
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  const handleDownloadPdf = async () => {
    setExportingPdf(true);
    try {
      if (isStudent && (docType === 'class_reports' || docType === 'broadsheet' || docType === 'whatsapp_broadcast')) {
        notify('This document is only available to school staff.', 'error');
        setExportingPdf(false);
        return;
      }
      if (docType === 'whatsapp_broadcast') {
        const subList = getClassSubjects(selectedClass);
        const ranking = computeClassRanking(classStudents, results, subList, selectedSession, selectedTerm);
        await exportSimpleDocPdf({
          filename: `${selectedClass.replace(/\s+/g, '_')}_Result_Summary.pdf`,
          schoolName: boot.school.name,
          schoolMeta: [boot.school.address, boot.school.phone, boot.school.email].filter(Boolean).join(' | '),
          title: `CLASS RESULT SUMMARY SHEET - ${selectedClass}`,
          subtitle: `${selectedTerm} (${selectedSession})`,
          logoUrl: boot.school.logoUrl,
          signDataUrl: boot.school.smsProfile?.signDataUrl,
          stampDataUrl: boot.school.smsProfile?.stampDataUrl,
          signerName: boot.school.principalName || 'Principal',
          signerTitle: 'Principal / Head of School',
          sections: classStudents.map((st) => {
            const stStat = ranking.get(st.id);
            return {
              heading: `${st.fullName} (${st.admissionNo})`,
              lines: [
                `Total: ${stStat?.total ?? 0} | Average: ${stStat?.count ? `${stStat.avg.toFixed(1)}%` : '0.0%'} | Position: ${computeOrdinal(stStat?.pos)} of ${classStudents.length} | Parent Phone: ${st.parentPhone || 'Not Assigned'}`,
              ],
            };
          }),
        });
        notify(`Saved ${selectedClass} Result Summary PDF.`, 'success');
        return;
      }

      const activePay = payments.find((p) => p.id === selectedReceiptId) || payments[0];
      const payer = students.find((s) => s.id === activePay?.studentId) || currentStudent;
      if (docType === 'idcard' && idCardTargetStudents.length === 0) {
        notify('Select at least one student to export ID cards.', 'error');
        setExportingPdf(false);
        return;
      }
      const savedFile = await exportSchoolDocumentPdf({
        docType,
        layout,
        boot,
        students,
        currentStudent,
        classStudents,
        idCardStudents: idCardTargetStudents,
        idCardConfig: idCardCfg,
        results,
        domains,
        attendance,
        selectedClass,
        selectedSession,
        selectedTerm,
        subjectsForClass: getClassSubjects,
        includeCumulative,
        receipt: {
          receiptNo: activePay?.receiptNo || 'RC-DRAFT',
          studentName: payer?.fullName || 'Student',
          admissionNo: payer?.admissionNo || '-',
          className: payer?.className || selectedClass,
          paidDate: activePay?.paidDate || new Date().toISOString().slice(0, 10),
          itemName: activePay?.itemName || payItem,
          amount: activePay?.amount ?? payAmount,
        },
        letter: {
          recipient: letterRecipient,
          subject: letterSubject,
          body: letterBody,
        },
      });
      notify(`Saved ${savedFile}.`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to generate PDF file', 'error');
    } finally {
      setExportingPdf(false);
    }
  };

  if (loading) {
    return (
      <div className="py-16 flex justify-center">
        <Loader2 className="w-6 h-6 animate-spin text-[#1b6b44]" />
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="no-print bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <FileText className="w-4 h-4 text-[#1b6b44]" /> Official Documents & Reports Center
            </h2>
            <p className="text-slate-500">Print-ready A4 Report Cards, Broadsheets, Receipts, ID Cards, Transcripts & Letters</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={layout}
              onChange={(e) => setLayout(e.target.value as typeof layout)}
              className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              <option value="classic">Classic Layout</option>
              <option value="compact">Compact Layout</option>
            </select>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => void handleDownloadPdf()}
              className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
            >
              {exportingPdf ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Download className="w-3.5 h-3.5" />}
              {exportingPdf ? 'Generating PDF...' : 'Save PDF'}
            </button>
            <button
              type="button"
              disabled={exportingPdf}
              onClick={() => triggerPrintWithPdfFallback(handleDownloadPdf, (msg) => notify(msg, 'info'))}
              className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800 disabled:opacity-60"
            >
              <Printer className="w-3.5 h-3.5" /> Print
            </button>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-2 border-t border-slate-100 dark:border-neutral-800">
          {[
            { id: 'report', label: 'Report Card' },
            { id: 'class_reports', label: 'Class Report Cards (Batch)', staffOnly: true },
            { id: 'broadsheet', label: 'Class Broadsheet', staffOnly: true },
            { id: 'receipt', label: 'Fee Receipt' },
            { id: 'admission', label: 'Admission Form' },
            { id: 'idcard', label: 'Student ID Card' },
            { id: 'transcript', label: 'Official Transcript' },
            { id: 'letter', label: 'Official Letter' },
            { id: 'whatsapp_broadcast', label: 'WhatsApp / SMS Broadcast', staffOnly: true },
          ]
            .filter((d) => !(isStudent && d.staffOnly))
            .map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => setDocType(d.id as typeof docType)}
                className={`px-3 py-1.5 rounded-lg font-medium cursor-pointer ${
                  docType === d.id
                    ? 'bg-[#1b6b44] text-white'
                    : 'border border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-slate-300'
                }`}
              >
                {d.label}
              </button>
            ))}
        </div>

        <div className={`grid ${isStudent ? 'sm:grid-cols-2' : 'sm:grid-cols-4'} gap-2 pt-1`}>
          {!isStudent && (
            <select
              value={selectedClass}
              onChange={(e) => setSelectedClass(e.target.value)}
              className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              {boot.classArms.map((c) => (
                <option key={c.name} value={c.name}>
                  {c.name}
                </option>
              ))}
            </select>
          )}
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
          {!isStudent && (
            <select
              value={selectedStudentId}
              onChange={(e) => setSelectedStudentId(Number(e.target.value))}
              className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            >
              {students.map((st) => (
                <option key={st.id} value={st.id}>
                  {st.fullName} ({st.admissionNo})
                </option>
              ))}
            </select>
          )}
        </div>

        {!isStudent && (docType === 'report' || docType === 'class_reports' || docType === 'broadsheet' || docType === 'transcript') && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
            <label className="inline-flex items-center gap-2 cursor-pointer font-semibold text-slate-700 dark:text-slate-200">
              <input
                type="checkbox"
                checked={includeCumulative}
                onChange={(e) => setIncludeCumulative(e.target.checked)}
                className="w-4 h-4 rounded accent-[#1b6b44]"
              />
              Include Optional 1st–3rd Term Cumulative &amp; Promotion Verdict
            </label>
            {includeCumulative && (
              <span className="text-[11px] text-slate-500 tabular-nums">
                Cutoffs: {promoRules.promoteLabel} &ge; {promoRules.promoteMinAvg}% · {promoRules.passLabel} &ge; {promoRules.passMinAvg}% · {promoRules.repeatLabel} &lt; {promoRules.passMinAvg}%
              </span>
            )}
          </div>
        )}
      </div>

      {docType === 'report' && currentStudent && renderReportCard(currentStudent)}

      {!isStudent && docType === 'class_reports' && (
        <div className="space-y-6">
          {classStudents.map((st) => renderReportCard(st))}
          {classStudents.length === 0 && (
            <div className="bg-white rounded-xl border border-slate-200 p-8 text-center text-xs text-slate-500">
              No students found in {selectedClass}.
            </div>
          )}
        </div>
      )}

      {!isStudent && docType === 'broadsheet' && (
        <div className="doc-sheet a4-broadsheet-sheet bg-white text-slate-900 border border-slate-300 rounded-xl p-6 space-y-4 overflow-x-auto text-sm">
          <div className="text-center border-b-[3px] border-[#123d28] pb-3 space-y-1">
            <h2 className="text-xl sm:text-2xl font-extrabold text-[#123d28] uppercase tracking-tight">{boot.school.name}</h2>
            <p className="text-sm sm:text-base font-extrabold text-slate-900">
              Master Class Broadsheet · {selectedClass} · {selectedTerm} ({selectedSession})
              {includeCumulative ? ' · 1st–3rd Term Cumulative & Promotion' : ''}
            </p>
            <p className="text-xs font-bold text-slate-600 uppercase tracking-wide">
              Students: {classStudents.length} · Subjects Offered: {getClassSubjects(selectedClass).length}
            </p>
          </div>
          <table className={`w-full border-collapse ${includeCumulative ? 'text-xs sm:text-[13px]' : 'text-[13px] sm:text-sm'}`}>
            <thead>
              <tr className="bg-[#123d28] text-white text-left uppercase">
                <th className="py-2.5 px-2 border border-slate-400 font-extrabold whitespace-nowrap">Adm No</th>
                <th className="py-2.5 px-2.5 border border-slate-400 font-extrabold whitespace-nowrap">Student</th>
                {getClassSubjects(selectedClass).map((sub) => (
                  <th key={sub} className="py-2.5 px-1.5 border border-slate-400 text-center font-extrabold">
                    {sub}
                  </th>
                ))}
                <th className="py-2.5 px-2 border border-slate-400 text-right font-extrabold">Total</th>
                <th className="py-2.5 px-2 border border-slate-400 text-right font-extrabold">Avg</th>
                <th className="py-2.5 px-2 border border-slate-400 text-center font-extrabold">Pos</th>
                {includeCumulative && (
                  <>
                    <th className="py-2.5 px-2 border border-slate-400 text-right font-extrabold">{termSlots.first} Avg</th>
                    <th className="py-2.5 px-2 border border-slate-400 text-right font-extrabold">{termSlots.second} Avg</th>
                    <th className="py-2.5 px-2 border border-slate-400 text-right font-extrabold">{termSlots.third} Avg</th>
                    <th className="py-2.5 px-2 border border-slate-400 text-right font-extrabold">Cum Avg</th>
                    <th className="py-2.5 px-2 border border-slate-400 text-center font-extrabold">Cum Pos</th>
                    <th className="py-2.5 px-2 border border-slate-400 font-extrabold">Verdict</th>
                  </>
                )}
              </tr>
            </thead>
            <tbody>
              {(() => {
                const subList = getClassSubjects(selectedClass);
                const rank = computeClassRanking(classStudents, results, subList, selectedSession, selectedTerm);
                const cumMap = includeCumulative
                  ? computeCumulativeClassStats(classStudents, results, subList, selectedSession, boot.terms, promoRules)
                  : null;
                return classStudents.map((st, idx) => {
                  const stStat = rank.get(st.id);
                  const stCum = cumMap?.get(st.id);
                  const verdictTone =
                    stCum?.decision.tone === 'emerald'
                      ? 'text-emerald-700'
                      : stCum?.decision.tone === 'amber'
                        ? 'text-amber-700'
                        : stCum?.decision.tone === 'rose'
                          ? 'text-rose-700'
                          : 'text-slate-600';
                  return (
                    <tr key={st.id} className={idx % 2 === 1 ? 'bg-slate-50/75' : ''}>
                      <td className="py-2 px-2 border border-slate-300 font-mono font-bold whitespace-nowrap">{st.admissionNo}</td>
                      <td className="py-2 px-2.5 border border-slate-300 font-extrabold whitespace-nowrap text-slate-950">{st.fullName}</td>
                      {subList.map((sub) => {
                        const r = results.find(
                          (x) =>
                            x.studentId === st.id &&
                            x.subjectName === sub &&
                            x.sessionName === selectedSession &&
                            x.termName === selectedTerm,
                        );
                        const tot = r && (r.caScore !== null || r.examScore !== null) ? (r.caScore ?? 0) + (r.examScore ?? 0) : null;
                        return (
                          <td key={sub} className="py-2 px-1.5 border border-slate-300 text-center font-mono font-bold tabular-nums">
                            {tot ?? '—'}
                          </td>
                        );
                      })}
                      <td className="py-2 px-2 border border-slate-300 text-right font-mono font-extrabold tabular-nums text-slate-950">{stStat?.total ?? 0}</td>
                      <td className="py-2 px-2 border border-slate-300 text-right font-mono font-extrabold tabular-nums text-[#123d28]">
                        {stStat?.count ? stStat.avg.toFixed(1) : '0.0'}
                      </td>
                      <td className="py-2 px-2 border border-slate-300 text-center font-mono font-extrabold">
                        {computeOrdinal(stStat?.pos)}
                      </td>
                      {includeCumulative && (
                        <>
                          <td className="py-2 px-2 border border-slate-300 text-right font-mono font-bold tabular-nums">
                            {stCum?.firstTermAvg !== null && stCum?.firstTermAvg !== undefined ? stCum.firstTermAvg.toFixed(1) : '—'}
                          </td>
                          <td className="py-2 px-2 border border-slate-300 text-right font-mono font-bold tabular-nums">
                            {stCum?.secondTermAvg !== null && stCum?.secondTermAvg !== undefined ? stCum.secondTermAvg.toFixed(1) : '—'}
                          </td>
                          <td className="py-2 px-2 border border-slate-300 text-right font-mono font-bold tabular-nums">
                            {stCum?.thirdTermAvg !== null && stCum?.thirdTermAvg !== undefined ? stCum.thirdTermAvg.toFixed(1) : '—'}
                          </td>
                          <td className="py-2 px-2 border border-slate-300 text-right font-mono tabular-nums font-extrabold text-slate-950">
                            {stCum?.cumulativeAvg !== null && stCum?.cumulativeAvg !== undefined ? stCum.cumulativeAvg.toFixed(1) : '—'}
                          </td>
                          <td className="py-2 px-2 border border-slate-300 text-center font-mono font-extrabold">
                            {computeOrdinal(stCum?.pos)}
                          </td>
                          <td className={`py-2 px-2 border border-slate-300 font-extrabold whitespace-nowrap ${verdictTone}`}>
                            {stCum?.decision.label || 'PENDING'}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                });
              })()}
            </tbody>
          </table>
          <div className="pt-3 border-t border-slate-300 flex flex-wrap items-center justify-between gap-4 text-sm">
            <div>
              <p className="font-extrabold text-slate-950">{boot.school.principalName || 'Principal'}</p>
              <p className="text-xs font-semibold text-slate-600">Principal / Head of School</p>
            </div>
            <div className="flex flex-wrap items-center gap-5">
              {boot.school.smsProfile?.signDataUrl && (
                <img
                  src={boot.school.smsProfile.signDataUrl}
                  alt="Signature"
                  referrerPolicy="no-referrer"
                  className="h-10 object-contain"
                />
              )}
              <span className="font-mono font-extrabold text-slate-900">Date: {new Date().toLocaleDateString('en-GB')}</span>
              {boot.school.smsProfile?.stampDataUrl && (
                <img
                  src={boot.school.smsProfile.stampDataUrl}
                  alt="Stamp"
                  referrerPolicy="no-referrer"
                  className="h-12 object-contain"
                />
              )}
            </div>
          </div>
        </div>
      )}

      {docType === 'receipt' && (
        <div className="space-y-4">
          {!user.studentId && currentStudent && (
            <div className="no-print bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-center gap-2 text-xs">
              <span className="font-bold">Record Fee Payment for {currentStudent.fullName}:</span>
              <input
                value={payItem}
                onChange={(e) => setPayItem(e.target.value)}
                placeholder="Fee Item"
                className="px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <input
                type="number"
                value={payAmount}
                onChange={(e) => setPayAmount(Number(e.target.value))}
                className="w-28 px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await authFetch('/api/sms/payments', {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                    body: JSON.stringify({ studentId: currentStudent.id, itemName: payItem, amount: payAmount }),
                  });
                  const d = (await res.json()) as { payment?: PaymentRecord; error?: string };
                  if (!res.ok) {
                    notify(d.error || 'Payment failed', 'error');
                    return;
                  }
                  if (d.payment) setSelectedReceiptId(d.payment.id);
                  notify('Payment recorded.', 'success');
                  await loadDocsData();
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
              >
                Issue Receipt
              </button>
              <select
                value={selectedReceiptId}
                onChange={(e) => setSelectedReceiptId(Number(e.target.value))}
                className="ml-auto px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              >
                {payments.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.receiptNo} · {p.itemName} ({formatMoney(p.amount, currency)})
                  </option>
                ))}
              </select>
            </div>
          )}

          {(() => {
            const pay = payments.find((p) => p.id === selectedReceiptId) || payments[0];
            const payer = students.find((s) => s.id === pay?.studentId) || currentStudent;
            return (
              <div className="doc-sheet bg-white text-slate-900 border border-slate-200 rounded-xl p-7 max-w-xl mx-auto space-y-4 text-xs">
                <div className="flex items-center justify-between border-b-2 border-[#123d28] pb-3">
                  <div>
                    <h2 className="text-lg font-bold text-[#123d28]">{boot.school.name}</h2>
                    <p className="text-slate-500">OFFICIAL FEE PAYMENT RECEIPT</p>
                  </div>
                  <span className="font-mono font-bold text-sm">{pay?.receiptNo || 'RC-DRAFT'}</span>
                </div>
                <div className="space-y-2">
                  <p>
                    <strong>Received From:</strong> {payer?.fullName || 'Student'} ({payer?.admissionNo || '—'})
                  </p>
                  <p>
                    <strong>Class:</strong> {payer?.className || selectedClass} · <strong>Date:</strong>{' '}
                    <span className="font-mono">{pay?.paidDate || new Date().toISOString().slice(0, 10)}</span>
                  </p>
                  <p>
                    <strong>Payment For:</strong> {pay?.itemName || payItem}
                  </p>
                  <p className="text-base font-bold font-mono text-[#123d28] pt-2">
                    Amount Paid: {formatMoney(pay?.amount ?? payAmount, currency)}
                  </p>
                </div>
              </div>
            );
          })()}
        </div>
      )}

      {docType === 'admission' && currentStudent && (
        <div className="doc-sheet bg-white text-slate-900 border border-slate-200 rounded-xl p-7 max-w-2xl mx-auto space-y-5 text-xs">
          <div className="flex items-center justify-between gap-3 border-b-2 border-[#123d28] pb-3">
            <div className="flex items-center gap-3">
              {boot.school.logoUrl && <img src={boot.school.logoUrl} alt="Logo" referrerPolicy="no-referrer" className="w-12 h-12 object-contain" />}
              <div>
                <h2 className="text-lg font-bold text-[#123d28]">{boot.school.name}</h2>
                <p className="font-semibold uppercase text-emerald-800">Official Student Admission Form</p>
              </div>
            </div>
            {currentStudent.photoUrl && (
              <img
                src={currentStudent.photoUrl}
                alt={currentStudent.fullName}
                referrerPolicy="no-referrer"
                className="w-16 h-20 rounded-md object-cover border border-slate-300"
              />
            )}
          </div>
          <div className="grid grid-cols-2 gap-4">
            <p>
              <strong>Candidate Full Name:</strong> {currentStudent.fullName}
            </p>
            <p>
              <strong>Admission Number:</strong> <span className="font-mono">{currentStudent.admissionNo}</span>
            </p>
            <p>
              <strong>Admitted Class:</strong> {currentStudent.className}
            </p>
            <p>
              <strong>Academic Stream:</strong> {currentStudent.stream || 'General'}
            </p>
            <p>
              <strong>Gender:</strong> {currentStudent.sex}
            </p>
            <p>
              <strong>Session:</strong> {selectedSession}
            </p>
          </div>
        </div>
      )}

      {docType === 'idcard' && (
        <div className="space-y-4">
          {canManageIdCards && (
            <div className="no-print bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-slate-100 dark:border-neutral-800">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <CreditCard className="w-4 h-4 text-[#1b6b44]" /> CR80 Standard Student ID Card Builder (85.6 × 53.98 mm)
                  </h3>
                  <p className="text-slate-500">
                    Exact ISO/IEC 7810 ID-1 credit-card sizing · Supports A4 batch sheets with cut marks or direct PVC CR80 card printing
                  </p>
                </div>
                {canSaveIdTemplate && (
                  <button
                    type="button"
                    disabled={savingIdTemplate}
                    onClick={() => void saveIdCardDefault()}
                    className="px-3.5 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer inline-flex items-center gap-1.5 disabled:opacity-50"
                  >
                    {savingIdTemplate ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Check className="w-3.5 h-3.5" />}
                    Save Design as School Default
                  </button>
                )}
              </div>

              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Batch Target</label>
                  <select
                    value={idSelectionMode}
                    onChange={(e) => setIdSelectionMode(e.target.value as typeof idSelectionMode)}
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value="single">Current Student (1 Card)</option>
                    <option value="class">Entire {selectedClass} ({classStudents.length})</option>
                    <option value="custom">Custom Student Selection ({selectedIdCardStudentIds.length})</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Card Orientation</label>
                  <select
                    value={idCardCfg.orientation}
                    onChange={(e) =>
                      setIdCardCfg((c) => ({ ...c, orientation: e.target.value as IdCardTemplateConfig['orientation'] }))
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value="landscape">Landscape (85.6 × 53.98 mm)</option>
                    <option value="portrait">Portrait (53.98 × 85.6 mm)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">PDF Page Output Format</label>
                  <select
                    value={idCardCfg.printFormat}
                    onChange={(e) =>
                      setIdCardCfg((c) => ({ ...c, printFormat: e.target.value as IdCardTemplateConfig['printFormat'] }))
                    }
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value="a4_sheet">A4 Sheet (CR80 + Cut Marks)</option>
                    <option value="cr80_single">Direct CR80 PVC Printer (85.6 × 54 mm)</option>
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Header Accent Color</label>
                  <div className="flex items-center gap-2">
                    <input
                      type="color"
                      value={idCardCfg.accentColor}
                      onChange={(e) => setIdCardCfg((c) => ({ ...c, accentColor: e.target.value }))}
                      className="w-10 h-9 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer bg-transparent"
                    />
                    <input
                      value={idCardCfg.accentColor}
                      onChange={(e) => setIdCardCfg((c) => ({ ...c, accentColor: e.target.value }))}
                      className="flex-1 px-2.5 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                    />
                  </div>
                </div>
              </div>

              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Card Header Title</label>
                  <input
                    value={idCardCfg.cardTitle}
                    onChange={(e) => setIdCardCfg((c) => ({ ...c, cardTitle: e.target.value }))}
                    placeholder="STUDENT IDENTITY CARD"
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Validity / Expiry Label</label>
                  <input
                    value={idCardCfg.validText}
                    onChange={(e) => setIdCardCfg((c) => ({ ...c, validText: e.target.value }))}
                    placeholder={`Valid: ${selectedSession}`}
                    className="w-full px-2.5 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-4 pt-1">
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={idCardCfg.includeBack}
                    onChange={(e) => setIdCardCfg((c) => ({ ...c, includeBack: e.target.checked }))}
                  />
                  Include Back Side (Stamp &amp; Terms)
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={idCardCfg.showBarcode}
                    onChange={(e) => setIdCardCfg((c) => ({ ...c, showBarcode: e.target.checked }))}
                  />
                  Code-128 Attendance Barcode
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={idCardCfg.showQr}
                    onChange={(e) => setIdCardCfg((c) => ({ ...c, showQr: e.target.checked }))}
                  />
                  Verification QR Code
                </label>
                <label className="inline-flex items-center gap-1.5 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={idCardCfg.showParentPhone}
                    onChange={(e) => setIdCardCfg((c) => ({ ...c, showParentPhone: e.target.checked }))}
                  />
                  Guardian Phone on Front
                </label>
              </div>

              {idSelectionMode === 'custom' && (
                <div className="border border-slate-200 dark:border-neutral-800 rounded-lg p-3 space-y-2 bg-slate-50/70 dark:bg-neutral-900/40">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                      <input
                        value={idCardCustomSearch}
                        onChange={(e) => setIdCardCustomSearch(e.target.value)}
                        placeholder="Filter students..."
                        className="pl-8 pr-2.5 py-1.5 w-56 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                      />
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setSelectedIdCardStudentIds(classStudents.map((s) => s.id))}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                      >
                        Select {selectedClass}
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedIdCardStudentIds(students.map((s) => s.id))}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                      >
                        Select All ({students.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setSelectedIdCardStudentIds([])}
                        className="px-2.5 py-1 rounded border border-slate-300 dark:border-neutral-700 text-rose-600 cursor-pointer"
                      >
                        Clear
                      </button>
                    </div>
                  </div>
                  <div className="max-h-40 overflow-y-auto grid sm:grid-cols-2 md:grid-cols-3 gap-1.5">
                    {students
                      .filter((s) => {
                        const q = idCardCustomSearch.trim().toLowerCase();
                        return (
                          !q ||
                          s.fullName.toLowerCase().includes(q) ||
                          s.admissionNo.toLowerCase().includes(q) ||
                          s.className.toLowerCase().includes(q)
                        );
                      })
                      .map((s) => {
                        const checked = selectedIdCardStudentIds.includes(s.id);
                        return (
                          <label
                            key={s.id}
                            className={`flex items-center gap-2 px-2 py-1.5 rounded border cursor-pointer ${
                              checked
                                ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-300 dark:border-emerald-800'
                                : 'bg-white dark:bg-neutral-900 border-slate-200 dark:border-neutral-800'
                            }`}
                          >
                            <input
                              type="checkbox"
                              checked={checked}
                              onChange={(e) => {
                                setSelectedIdCardStudentIds((prev) =>
                                  e.target.checked ? [...prev, s.id] : prev.filter((id) => id !== s.id),
                                );
                              }}
                            />
                            <span className="truncate font-medium">{s.fullName}</span>
                            <span className="text-[10px] font-mono text-slate-500 ml-auto">{s.className}</span>
                          </label>
                        );
                      })}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Standard ISO/IEC 7810 ID-1 (CR80) Cards Sheet */}
          <div className="cr80-sheet flex flex-wrap justify-center gap-5 py-2">
            {idCardTargetStudents.map((st) => {
              const verifyUrl = `${window.location.origin}${window.location.pathname}?transcript=${encodeURIComponent(st.transcriptToken)}`;
              const isLandscape = idCardCfg.orientation === 'landscape';
              const cardDimensionsClass = isLandscape ? 'w-[85.6mm] h-[53.98mm]' : 'w-[53.98mm] h-[85.6mm]';
              return (
                <div key={st.id} className="contents">
                  {/* Card Front */}
                  <div
                    className={`cr80-card ${cardDimensionsClass} bg-white text-slate-900 rounded-[3mm] overflow-hidden shadow-sm border flex flex-col justify-between shrink-0`}
                    style={{ borderColor: idCardCfg.accentColor }}
                  >
                    <div
                      className="text-white px-2.5 py-1.5 flex items-center gap-2 shrink-0"
                      style={{ backgroundColor: idCardCfg.accentColor }}
                    >
                      {boot.school.logoUrl && (
                        <img
                          src={boot.school.logoUrl}
                          alt={boot.school.name}
                          referrerPolicy="no-referrer"
                          className="w-6 h-6 object-contain bg-white rounded p-0.5 shrink-0"
                        />
                      )}
                      <div className="min-w-0 leading-tight">
                        <p className="font-bold text-[8.5px] uppercase truncate">{boot.school.name}</p>
                        <p className="text-[7px] text-white/90 truncate uppercase tracking-wider">{idCardCfg.cardTitle}</p>
                      </div>
                    </div>

                    {isLandscape ? (
                      <>
                        <div className="flex items-center gap-2 px-2.5 py-1 flex-1 min-h-0">
                          {st.photoUrl ? (
                            <img
                              src={st.photoUrl}
                              alt={st.fullName}
                              referrerPolicy="no-referrer"
                              className="w-[16mm] h-[20mm] rounded object-cover border border-slate-300 bg-slate-50 shrink-0"
                            />
                          ) : (
                            <div className="w-[16mm] h-[20mm] rounded border border-slate-300 bg-slate-100 flex items-center justify-center font-bold text-slate-500 text-xs shrink-0">
                              {st.fullName.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="min-w-0 flex-1 space-y-0.5 leading-tight">
                            <p className="font-bold text-[9.5px] text-slate-900 line-clamp-2">{st.fullName}</p>
                            <p className="font-mono font-bold text-[8.5px]" style={{ color: idCardCfg.accentColor }}>
                              {st.admissionNo}
                            </p>
                            <p className="text-[8px] text-slate-700">
                              Class: <strong>{st.className}</strong>
                            </p>
                            <p className="text-[7.5px] text-slate-500">
                              {st.sex || 'Male'}
                              {st.stream ? ` · ${st.stream}` : ''}
                            </p>
                            {idCardCfg.showParentPhone && st.parentPhone && (
                              <p className="text-[7px] font-mono text-slate-600">Tel: {st.parentPhone}</p>
                            )}
                          </div>
                          {idCardCfg.showQr && <QrCodeSvg value={verifyUrl} size={40} />}
                        </div>
                        <div className="border-t border-slate-200 px-2.5 py-1 flex items-center justify-between gap-2 bg-slate-50/70 shrink-0">
                          <span className="text-[6.8px] font-bold text-slate-500 truncate max-w-[26mm]">{idCardCfg.validText}</span>
                          {idCardCfg.showBarcode && <Barcode128Svg value={st.admissionNo} height={18} className="max-w-[52mm]" />}
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="flex flex-col items-center text-center px-2.5 pt-2 pb-1 flex-1 min-h-0 justify-between">
                          {st.photoUrl ? (
                            <img
                              src={st.photoUrl}
                              alt={st.fullName}
                              referrerPolicy="no-referrer"
                              className="w-[18mm] h-[22mm] rounded object-cover border border-slate-300 bg-slate-50"
                            />
                          ) : (
                            <div className="w-[18mm] h-[22mm] rounded border border-slate-300 bg-slate-100 flex items-center justify-center font-bold text-slate-500 text-xs">
                              {st.fullName.slice(0, 2).toUpperCase()}
                            </div>
                          )}
                          <div className="w-full space-y-0.5 leading-tight">
                            <p className="font-bold text-[9.5px] text-slate-900 line-clamp-2">{st.fullName}</p>
                            <p className="font-mono font-bold text-[8.5px]" style={{ color: idCardCfg.accentColor }}>
                              {st.admissionNo}
                            </p>
                            <p className="text-[7.5px] text-slate-600">
                              {st.className} · {st.sex || 'Male'}
                            </p>
                            <p className="text-[6.5px] font-semibold text-slate-500">{idCardCfg.validText}</p>
                          </div>
                        </div>
                        <div className="border-t border-slate-200 px-2 py-1 flex items-center justify-between gap-1.5 bg-slate-50/70 shrink-0">
                          {idCardCfg.showBarcode && <Barcode128Svg value={st.admissionNo} height={16} className="flex-1 min-w-0" />}
                          {idCardCfg.showQr && <QrCodeSvg value={verifyUrl} size={32} />}
                        </div>
                      </>
                    )}
                  </div>

                  {/* Optional Card Back */}
                  {idCardCfg.includeBack && (
                    <div
                      className={`cr80-card ${cardDimensionsClass} bg-slate-50 text-slate-900 rounded-[3mm] overflow-hidden shadow-sm border flex flex-col justify-between shrink-0`}
                      style={{ borderColor: idCardCfg.accentColor }}
                    >
                      <div className="text-white px-2.5 py-1 text-[7px] font-bold tracking-wider uppercase" style={{ backgroundColor: idCardCfg.accentColor }}>
                        Terms &amp; Emergency Information
                      </div>
                      <div className="p-2.5 text-[7px] leading-snug space-y-1 flex-1">
                        <p>
                          This card remains the property of <strong>{boot.school.name}</strong>. If found, please return to the school administration or call{' '}
                          <span className="font-mono">{boot.school.phone || 'the school office'}</span>.
                        </p>
                        {boot.school.address && <p className="text-slate-600 truncate">Address: {boot.school.address}</p>}
                        {st.parentPhone && (
                          <p className="font-mono font-bold" style={{ color: idCardCfg.accentColor }}>
                            Guardian Tel: {st.parentPhone}
                          </p>
                        )}
                      </div>
                      <div className="px-2.5 pb-2 flex items-end justify-between gap-2">
                        <div className="min-w-0 space-y-0.5">
                          <p className="text-[6.8px] font-bold text-slate-800 border-b border-slate-300 pb-0.5 truncate">
                            {boot.school.principalName || 'Authorized Signatory'}
                          </p>
                          <div className="flex items-center gap-1.5 pt-0.5">
                            {boot.school.smsProfile?.signDataUrl && (
                              <img src={boot.school.smsProfile.signDataUrl} alt="Signature" referrerPolicy="no-referrer" className="h-4 object-contain" />
                            )}
                            {boot.school.smsProfile?.stampDataUrl && (
                              <img src={boot.school.smsProfile.stampDataUrl} alt="Stamp" referrerPolicy="no-referrer" className="h-5 object-contain" />
                            )}
                          </div>
                          <p className="text-[6px] font-mono text-slate-600">
                            Date: {new Date().toLocaleDateString('en-GB')}
                          </p>
                        </div>
                        {idCardCfg.showQr && <QrCodeSvg value={verifyUrl} size={34} />}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
            {idCardTargetStudents.length === 0 && (
              <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-8 text-center text-xs text-slate-500 w-full">
                Select at least one student above to preview and print standard CR80 Student ID Cards.
              </div>
            )}
          </div>
        </div>
      )}

      {docType === 'transcript' && currentStudent && (
        <div className="space-y-3">
          {!user.studentId && (
            <div className="no-print flex justify-end">
              <button
                type="button"
                onClick={async () => {
                  await authFetch(`/api/sms/students/${currentStudent.id}/reset-transcript-token`, {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                  });
                  notify('Transcript QR barcode rotated.', 'success');
                  await loadDocsData();
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs inline-flex items-center gap-1.5 cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" /> Rotate Transcript Verification QR
              </button>
            </div>
          )}
          {renderReportCard(currentStudent)}
        </div>
      )}

      {docType === 'letter' && (
        <div className="space-y-3">
          <div className="no-print bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 grid sm:grid-cols-2 gap-3 text-xs">
            <input
              value={letterRecipient}
              onChange={(e) => setLetterRecipient(e.target.value)}
              placeholder="Recipient"
              className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
            <input
              value={letterSubject}
              onChange={(e) => setLetterSubject(e.target.value)}
              placeholder="Subject Heading"
              className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
            <textarea
              rows={3}
              value={letterBody}
              onChange={(e) => setLetterBody(e.target.value)}
              className="sm:col-span-2 p-2.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
          </div>

          <div className="doc-sheet bg-white text-slate-900 border border-slate-200 rounded-xl p-8 max-w-2xl mx-auto space-y-5 text-xs">
            <div className="flex items-center gap-3 border-b-2 border-[#123d28] pb-3">
              {boot.school.logoUrl && <img src={boot.school.logoUrl} alt="Logo" className="w-12 h-12 object-contain" />}
              <div>
                <h2 className="text-lg font-bold text-[#123d28]">{boot.school.name}</h2>
                <p className="text-slate-600">{[boot.school.address, boot.school.phone, boot.school.email].filter(Boolean).join(' · ')}</p>
              </div>
            </div>
            <p className="font-mono text-slate-500">Date: {new Date().toLocaleDateString('en-NG')}</p>
            <p className="font-semibold">{letterRecipient},</p>
            <p className="font-bold underline uppercase">{letterSubject}</p>
            <p className="leading-relaxed whitespace-pre-line">{letterBody}</p>
            <div className="pt-6">
              {boot.school.smsProfile?.signDataUrl && (
                <img src={boot.school.smsProfile.signDataUrl} alt="Signature" className="h-9 object-contain mb-1" />
              )}
              <p className="font-bold">{boot.school.principalName || 'Principal'}</p>
              <p className="text-slate-500">Principal · {boot.school.name}</p>
            </div>
          </div>
        </div>
      )}

      {!isStudent && docType === 'whatsapp_broadcast' && (() => {
        const q = waSearch.trim().toLowerCase();
        const filteredWaStudents = classStudents.filter((st) => {
          if (q && !st.fullName.toLowerCase().includes(q) && !st.admissionNo.toLowerCase().includes(q)) return false;
          if (waPhoneFilter === 'has_phone' && !formatWhatsAppPhone(st.parentPhone)) return false;
          if (waPhoneFilter === 'no_phone' && formatWhatsAppPhone(st.parentPhone)) return false;
          return true;
        });
        const readyPhonesCount = classStudents.filter((s) => Boolean(formatWhatsAppPhone(s.parentPhone))).length;
        const sentCount = classStudents.filter((s) => waSentStatus[s.id] === 'sent').length;

        return (
          <div className="space-y-4">
            {/* Summary Builder Header & Template Composer */}
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-4 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-neutral-800 pb-3">
                <div>
                  <h3 className="font-bold text-sm text-slate-900 dark:text-white flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-[#1b6b44]" /> WhatsApp Summary Student Result Builder &amp; Sender
                  </h3>
                  <p className="text-slate-500 mt-0.5">
                    Customize the summary template, review or edit each student&apos;s result message, attach missing parent phones, and dispatch via WhatsApp or SMS.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-[11px] px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-neutral-700 text-slate-700 dark:text-slate-300 tabular-nums">
                    Phones Ready: {readyPhonesCount}/{classStudents.length} · Dispatched: {sentCount}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setWaQueueIdx(0);
                      setBulkModalOpen(true);
                    }}
                    disabled={classStudents.length === 0}
                    className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                  >
                    <Send className="w-3.5 h-3.5" /> Open Sequential Batch Sender ({classStudents.length})
                  </button>
                </div>
              </div>

              {/* Template Controls */}
              <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Message Heading</label>
                  <input
                    value={waHeaderTitle}
                    onChange={(e) => setWaHeaderTitle(e.target.value)}
                    placeholder="OFFICIAL TERMINAL RESULT SUMMARY"
                    className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-600 dark:text-slate-300 mb-1">Closing Footer Note</label>
                  <input
                    value={waFooterNote}
                    onChange={(e) => setWaFooterNote(e.target.value)}
                    placeholder="Thank you for partnering with us..."
                    className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  />
                </div>
                <div className="space-y-1.5 pt-1">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={waIncludeSubjects}
                      onChange={(e) => setWaIncludeSubjects(e.target.checked)}
                      className="rounded accent-[#1b6b44]"
                    />
                    <span>Include subject scores breakdown</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={waIncludeVerifyLink}
                      onChange={(e) => setWaIncludeVerifyLink(e.target.checked)}
                      className="rounded accent-[#1b6b44]"
                    />
                    <span>Include transcript verification link</span>
                  </label>
                </div>
                <div className="flex flex-col gap-1.5">
                  <div className="relative">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                    <input
                      value={waSearch}
                      onChange={(e) => setWaSearch(e.target.value)}
                      placeholder="Filter name or adm no..."
                      className="w-full pl-8 pr-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                    />
                  </div>
                  <select
                    value={waPhoneFilter}
                    onChange={(e) => setWaPhoneFilter(e.target.value as typeof waPhoneFilter)}
                    className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                  >
                    <option value="all">All Class Students ({classStudents.length})</option>
                    <option value="has_phone">With Parent Phone ({readyPhonesCount})</option>
                    <option value="no_phone">Missing Parent Phone ({classStudents.length - readyPhonesCount})</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Individual Student Summary Cards */}
            <div className="space-y-3">
              {filteredWaStudents.map((st) => {
                const broadcastText = getEffectiveWaMessage(st);
                const cleanWaPhone = formatWhatsAppPhone(st.parentPhone);
                const waUrl = cleanWaPhone ? `https://wa.me/${cleanWaPhone}?text=${encodeURIComponent(broadcastText)}` : '';
                const smsUrl = cleanWaPhone ? `sms:+${cleanWaPhone}?body=${encodeURIComponent(broadcastText)}` : '';
                const isCustom = st.id in waCustomMessages;
                const isEditingMsg = waEditingId === st.id;
                const statusTag = waSentStatus[st.id];

                return (
                  <div
                    key={st.id}
                    className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 sm:p-5 space-y-3 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 dark:border-neutral-800 pb-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900 dark:text-white">{st.fullName}</span>
                        <span className="font-mono text-slate-500">{st.admissionNo}</span>
                        {editingPhoneStudentId === st.id ? (
                          <span className="inline-flex items-center gap-1">
                            <input
                              value={phoneDraft}
                              onChange={(e) => setPhoneDraft(e.target.value)}
                              placeholder="08012345678"
                              className="px-2 py-1 w-32 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                            />
                            <button
                              type="button"
                              disabled={savingPhone}
                              onClick={() => void saveInlineParentPhone(st)}
                              className="px-2 py-1 rounded bg-[#1b6b44] text-white font-semibold cursor-pointer disabled:opacity-50"
                            >
                              Save
                            </button>
                            <button
                              type="button"
                              onClick={() => setEditingPhoneStudentId(null)}
                              className="px-2 py-1 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer"
                            >
                              Cancel
                            </button>
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded bg-slate-100 dark:bg-neutral-900 font-mono text-slate-700 dark:text-slate-300">
                            <Phone className="w-3 h-3 text-[#1b6b44]" />
                            {st.parentPhone || 'No Parent Phone'}
                            {canEditStudents && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingPhoneStudentId(st.id);
                                  setPhoneDraft(st.parentPhone || '');
                                }}
                                className="text-[#1b6b44] underline ml-1 cursor-pointer"
                              >
                                {st.parentPhone ? 'Edit' : 'Add'}
                              </button>
                            )}
                          </span>
                        )}
                        {statusTag === 'sent' && (
                          <span className="px-2 py-0.5 rounded bg-emerald-700 text-white font-semibold">Dispatched</span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setWaEditingId(isEditingMsg ? null : st.id)}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                        >
                          <Edit3 className="w-3.5 h-3.5" /> {isEditingMsg ? 'Done Editing' : 'Edit Message'}
                        </button>
                        {isCustom && (
                          <button
                            type="button"
                            onClick={() =>
                              setWaCustomMessages((prev) => {
                                const next = { ...prev };
                                delete next[st.id];
                                return next;
                              })
                            }
                            className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                          >
                            Reset Template
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={async () => {
                            await navigator.clipboard.writeText(broadcastText);
                            notify(`Copied result summary for ${st.fullName}`, 'success');
                          }}
                          className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                        >
                          <Copy className="w-3.5 h-3.5" /> Copy
                        </button>
                        {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                await navigator.share({
                                  title: `${st.fullName} Terminal Result`,
                                  text: broadcastText,
                                });
                                setWaSentStatus((prev) => ({ ...prev, [st.id]: 'sent' }));
                              } catch {
                                // user cancelled share sheet
                              }
                            }}
                            className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-medium inline-flex items-center gap-1 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                          >
                            <Share2 className="w-3.5 h-3.5" /> Share
                          </button>
                        )}
                        {cleanWaPhone ? (
                          <>
                            <a
                              href={smsUrl}
                              onClick={() => setWaSentStatus((prev) => ({ ...prev, [st.id]: 'sent' }))}
                              className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1 hover:bg-slate-50 dark:hover:bg-neutral-800"
                            >
                              SMS
                            </a>
                            <a
                              href={waUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              onClick={() => setWaSentStatus((prev) => ({ ...prev, [st.id]: 'sent' }))}
                              className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center gap-1.5"
                            >
                              <ExternalLink className="w-3.5 h-3.5" /> Send WhatsApp
                            </a>
                          </>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              if (canEditStudents) {
                                setEditingPhoneStudentId(st.id);
                                setPhoneDraft('');
                              } else {
                                notify('Attach a parent phone number in Student Directory first.', 'error');
                              }
                            }}
                            className="px-3.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-800 text-amber-800 dark:text-amber-300 font-semibold cursor-pointer"
                          >
                            Add Phone to Send
                          </button>
                        )}
                      </div>
                    </div>

                    {isEditingMsg ? (
                      <textarea
                        rows={9}
                        value={broadcastText}
                        onChange={(e) => setWaCustomMessages((prev) => ({ ...prev, [st.id]: e.target.value }))}
                        className="w-full p-3 rounded-lg bg-slate-50 dark:bg-neutral-900 border border-slate-300 dark:border-neutral-700 font-mono text-slate-800 dark:text-slate-200 leading-relaxed"
                      />
                    ) : (
                      <div className="p-3 rounded-lg bg-slate-50 dark:bg-neutral-900 font-mono text-slate-700 dark:text-slate-300 whitespace-pre-line leading-relaxed">
                        {broadcastText}
                      </div>
                    )}
                  </div>
                );
              })}
              {filteredWaStudents.length === 0 && (
                <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-8 text-center text-xs text-slate-500">
                  No students match the current filter in {selectedClass}.
                </div>
              )}
            </div>
          </div>
        );
      })()}

      {bulkModalOpen && (() => {
        const safeQueueIdx = Math.min(waQueueIdx, Math.max(0, classStudents.length - 1));
        const activeBatchSt = classStudents[safeQueueIdx] || null;
        const activeBatchText = activeBatchSt ? getEffectiveWaMessage(activeBatchSt) : '';
        const activeCleanPhone = activeBatchSt ? formatWhatsAppPhone(activeBatchSt.parentPhone) : '';
        const activeWaUrl = activeCleanPhone
          ? `https://wa.me/${activeCleanPhone}?text=${encodeURIComponent(activeBatchText)}`
          : '';
        const activeSmsUrl = activeCleanPhone
          ? `sms:+${activeCleanPhone}?body=${encodeURIComponent(activeBatchText)}`
          : '';
        const readyPhonesCount = classStudents.filter((s) => Boolean(formatWhatsAppPhone(s.parentPhone))).length;
        const sentCount = classStudents.filter((s) => waSentStatus[s.id] === 'sent').length;

        const advanceQueue = () => {
          if (safeQueueIdx + 1 < classStudents.length) {
            setWaQueueIdx(safeQueueIdx + 1);
          }
        };

        return (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-2xl max-w-3xl w-full p-5 sm:p-6 space-y-4 text-xs max-h-[90vh] overflow-y-auto shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    Sequential WhatsApp &amp; SMS Result Sender · {selectedClass}
                  </h3>
                  <p className="text-slate-500 font-mono tabular-nums">
                    {readyPhonesCount} of {classStudents.length} parent numbers ready · Dispatched: {sentCount}
                  </p>
                </div>
                <button type="button" onClick={() => setBulkModalOpen(false)} className="text-slate-400 hover:text-slate-700 cursor-pointer">
                  <X className="w-5 h-5" />
                </button>
              </div>

              {/* Active Sequential Sender Card */}
              {activeBatchSt && (
                <div className="rounded-xl border border-slate-200 dark:border-neutral-700 bg-slate-50 dark:bg-neutral-900/70 p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <span className="font-mono text-[11px] text-slate-500">
                        Student {safeQueueIdx + 1} of {classStudents.length} · {activeBatchSt.admissionNo}
                      </span>
                      <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                        {activeBatchSt.fullName}{' '}
                        <span className="font-mono font-normal text-slate-600 dark:text-slate-300">
                          ({activeBatchSt.parentPhone || 'No Parent Phone'})
                        </span>
                      </h4>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={safeQueueIdx === 0}
                        onClick={() => setWaQueueIdx(Math.max(0, safeQueueIdx - 1))}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        <ChevronLeft className="w-3.5 h-3.5" /> Prev
                      </button>
                      <button
                        type="button"
                        disabled={safeQueueIdx + 1 >= classStudents.length}
                        onClick={advanceQueue}
                        className="px-2.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 inline-flex items-center gap-1 cursor-pointer disabled:opacity-40"
                      >
                        Next <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  <textarea
                    rows={7}
                    value={activeBatchText}
                    onChange={(e) =>
                      setWaCustomMessages((prev) => ({ ...prev, [activeBatchSt.id]: e.target.value }))
                    }
                    className="w-full p-2.5 rounded-lg bg-white dark:bg-neutral-950 border border-slate-300 dark:border-neutral-700 font-mono text-slate-800 dark:text-slate-200 leading-relaxed"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      {activeCleanPhone ? (
                        <>
                          <a
                            href={activeWaUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={() => {
                              setWaSentStatus((prev) => ({ ...prev, [activeBatchSt.id]: 'sent' }));
                              advanceQueue();
                            }}
                            className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center gap-1.5"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Send WhatsApp &amp; Next
                          </a>
                          <a
                            href={activeSmsUrl}
                            onClick={() => {
                              setWaSentStatus((prev) => ({ ...prev, [activeBatchSt.id]: 'sent' }));
                              advanceQueue();
                            }}
                            className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1.5 hover:bg-white dark:hover:bg-neutral-800"
                          >
                            Send SMS &amp; Next
                          </a>
                        </>
                      ) : (
                        <span className="text-amber-700 dark:text-amber-300 font-medium">
                          No valid parent phone assigned for this student.
                        </span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setWaSentStatus((prev) => ({ ...prev, [activeBatchSt.id]: 'skipped' }));
                        advanceQueue();
                      }}
                      className="px-3 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 font-medium inline-flex items-center gap-1 cursor-pointer"
                    >
                      <SkipForward className="w-3.5 h-3.5" /> Skip Student
                    </button>
                  </div>
                </div>
              )}

              {/* Batch Tools */}
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    const allText = classStudents
                      .map((st) => getEffectiveWaMessage(st))
                      .join('\n\n===================================\n\n');
                    await navigator.clipboard.writeText(allText);
                    notify('Copied all customized class result summaries!', 'success');
                  }}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800"
                >
                  <Copy className="w-3.5 h-3.5" /> Copy All Class Summaries
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const headers = ['Student Name', 'Admission No', 'Class', 'Parent Phone', 'WhatsApp Link', 'Message Summary'];
                    const rows = classStudents.map((st) => {
                      const msg = getEffectiveWaMessage(st);
                      const clean = formatWhatsAppPhone(st.parentPhone);
                      return [
                        st.fullName,
                        st.admissionNo,
                        st.className,
                        st.parentPhone || 'Not Assigned',
                        clean ? `https://wa.me/${clean}?text=${encodeURIComponent(msg)}` : '—',
                        msg,
                      ];
                    });
                    exportAoAToXlsx(`WhatsApp_Result_Summaries_${selectedClass}.xlsx`, 'WhatsAppSummaries', [headers, ...rows]);
                    notify('Exported WhatsApp summary spreadsheet successfully.', 'success');
                  }}
                  className="px-3.5 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Download className="w-3.5 h-3.5" /> Export Summaries &amp; Links (Excel)
                </button>
              </div>

              {/* Quick Class Queue Table */}
              <div className="border border-slate-200 dark:border-neutral-800 rounded-xl overflow-hidden max-h-64 overflow-y-auto">
                <table className="w-full text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-50 dark:bg-neutral-900 border-b border-slate-200 dark:border-neutral-800 text-left text-slate-500 uppercase">
                      <th className="py-2 px-3">Adm No</th>
                      <th className="py-2 px-3">Student</th>
                      <th className="py-2 px-3">Parent Phone</th>
                      <th className="py-2 px-3">Status</th>
                      <th className="py-2 px-3 text-right">Action</th>
                    </tr>
                  </thead>
                  <tbody>
                    {classStudents.map((st, idx) => {
                      const clean = formatWhatsAppPhone(st.parentPhone);
                      const msg = getEffectiveWaMessage(st);
                      const stDispatch = waSentStatus[st.id];
                      return (
                        <tr
                          key={st.id}
                          onClick={() => setWaQueueIdx(idx)}
                          className={`border-b border-slate-100 dark:border-neutral-800/60 cursor-pointer ${
                            idx === safeQueueIdx ? 'bg-emerald-50/70 dark:bg-emerald-950/30' : 'hover:bg-slate-50/50 dark:hover:bg-neutral-900/40'
                          }`}
                        >
                          <td className="py-2 px-3 font-mono">{st.admissionNo}</td>
                          <td className="py-2 px-3 font-medium text-slate-900 dark:text-white">{st.fullName}</td>
                          <td className="py-2 px-3 font-mono text-slate-600 dark:text-slate-300">{st.parentPhone || '—'}</td>
                          <td className="py-2 px-3 font-mono">
                            {stDispatch === 'sent' ? 'Sent' : stDispatch === 'skipped' ? 'Skipped' : 'Pending'}
                          </td>
                          <td className="py-2 px-3 text-right">
                            {clean ? (
                              <a
                                href={`https://wa.me/${clean}?text=${encodeURIComponent(msg)}`}
                                target="_blank"
                                rel="noopener noreferrer"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setWaSentStatus((prev) => ({ ...prev, [st.id]: 'sent' }));
                                }}
                                className="px-2.5 py-1 rounded bg-[#1b6b44] text-white font-semibold inline-block"
                              >
                                WhatsApp
                              </a>
                            ) : (
                              <span className="text-slate-400">No Phone</span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>

              <div className="flex justify-end pt-1">
                <button
                  type="button"
                  onClick={() => setBulkModalOpen(false)}
                  className="px-4 py-2 rounded-lg bg-slate-200 dark:bg-neutral-800 font-semibold cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}

// =========================================================================
// 2. COMPLETE 16-PANEL SCHOOL SETTINGS CONSOLE
// =========================================================================
export function SmsSettingsView({
  schoolId,
  boot,
  onRefreshBoot,
  onRefreshContext,
  onOpenWizard,
  notify,
  showConfirm,
  initialPanel,
}: DocsAndSettingsProps) {
  const [panel, setPanel] = useState<SmsSettingsPanelId>(initialPanel || 'profile');

  useEffect(() => {
    if (initialPanel) {
      setPanel(initialPanel);
    }
  }, [initialPanel]);

  const readDataUrl = useDataUrlReader();

  // Profile & Branding
  const [name, setName] = useState(boot.school.name);
  const [motto, setMotto] = useState(boot.school.smsProfile?.motto || '');
  const [address, setAddress] = useState(boot.school.address || '');
  const [stateName, setStateName] = useState(boot.school.smsProfile?.state || '');
  const [lga, setLga] = useState(boot.school.smsProfile?.lga || '');
  const [country, setCountry] = useState(boot.school.smsProfile?.country || 'Nigeria');
  const [phone, setPhone] = useState(boot.school.phone || '');
  const [phone2, setPhone2] = useState(boot.school.smsProfile?.phone2 || '');
  const [email, setEmail] = useState(boot.school.email || '');
  const [website, setWebsite] = useState(boot.school.smsProfile?.website || '');
  const [regno, setRegno] = useState(boot.school.smsProfile?.regno || '');
  const [schoolType, setSchoolType] = useState(boot.school.smsProfile?.schoolType || 'Secondary');
  const [ownership, setOwnership] = useState(boot.school.smsProfile?.ownership || 'Private');
  const [principalName, setPrincipalName] = useState(boot.school.principalName || '');
  const [color, setColor] = useState(boot.school.smsProfile?.color || '#1b6b44');
  const [logoUrl, setLogoUrl] = useState(boot.school.logoUrl || '');
  const [signDataUrl, setSignDataUrl] = useState(boot.school.smsProfile?.signDataUrl || '');
  const [stampDataUrl, setStampDataUrl] = useState(boot.school.smsProfile?.stampDataUrl || '');
  const [campusImageUrl, setCampusImageUrl] = useState(boot.school.smsProfile?.campusImageUrl || '');

  // Domains & Fees / Report config
  const [affTraits, setAffTraits] = useState(boot.school.smsProfile?.affTraits || DEFAULT_AFF_TRAITS.join(', '));
  const [psyTraits, setPsyTraits] = useState(boot.school.smsProfile?.psyTraits || DEFAULT_PSY_TRAITS.join(', '));
  const [fmBands, setFmBands] = useState(
    boot.school.smsProfile?.fmBands ||
      '75: An outstanding performance. Keep up the high standard of excellence.\n65: A very good result. Consistent effort will take you to the top.\n50: A fair performance. More dedication is needed next term.\n0: Poor performance. Intensive remedial work is strongly advised.',
  );
  const [currencySymbol, setCurrencySymbol] = useState(boot.school.smsProfile?.currencySymbol || '₦');
  const [attDays, setAttDays] = useState(boot.school.smsProfile?.attDays || '60');
  const [attMin, setAttMin] = useState(boot.school.smsProfile?.attMin || '75');
  const [reportLayout, setReportLayout] = useState<'classic' | 'compact'>(boot.school.smsProfile?.reportLayout || 'classic');
  const [showAtt, setShowAtt] = useState<'yes' | 'no'>(boot.school.smsProfile?.showAtt || 'yes');
  const [showPos, setShowPos] = useState<'yes' | 'no'>(boot.school.smsProfile?.showPos || 'yes');
  const [caMax, setCaMax] = useState(Number(boot.school.smsProfile?.caMax) || 40);
  const [exMax, setExMax] = useState(Number(boot.school.smsProfile?.exMax) || 60);
  const [promoCfg, setPromoCfg] = useState<PromotionRuleConfig>(() => resolvePromotionRules(boot.school.smsProfile));
  const [savingProfile, setSavingProfile] = useState(false);

  // Sync local states when school record refreshes or active school switches
  useEffect(() => {
    const p = boot.school.smsProfile;
    setName(boot.school.name);
    setMotto(p?.motto || '');
    setAddress(boot.school.address || '');
    setStateName(p?.state || '');
    setLga(p?.lga || '');
    setCountry(p?.country || 'Nigeria');
    setPhone(boot.school.phone || '');
    setPhone2(p?.phone2 || '');
    setEmail(boot.school.email || '');
    setWebsite(p?.website || '');
    setRegno(p?.regno || '');
    setSchoolType(p?.schoolType || 'Secondary');
    setOwnership(p?.ownership || 'Private');
    setPrincipalName(boot.school.principalName || '');
    setColor(p?.color || '#1b6b44');
    setLogoUrl(boot.school.logoUrl || '');
    setSignDataUrl(p?.signDataUrl || '');
    setStampDataUrl(p?.stampDataUrl || '');
    setCampusImageUrl(p?.campusImageUrl || '');
    setAffTraits(p?.affTraits || DEFAULT_AFF_TRAITS.join(', '));
    setPsyTraits(p?.psyTraits || DEFAULT_PSY_TRAITS.join(', '));
    setFmBands(
      p?.fmBands ||
        '75: An outstanding performance. Keep up the high standard of excellence.\n65: A very good result. Consistent effort will take you to the top.\n50: A fair performance. More dedication is needed next term.\n0: Poor performance. Intensive remedial work is strongly advised.',
    );
    setCurrencySymbol(p?.currencySymbol || '₦');
    setAttDays(p?.attDays || '60');
    setAttMin(p?.attMin || '75');
    setReportLayout(p?.reportLayout || 'classic');
    setShowAtt(p?.showAtt || 'yes');
    setShowPos(p?.showPos || 'yes');
    setCaMax(Number(p?.caMax) || 40);
    setExMax(Number(p?.exMax) || 60);
    setPromoCfg(resolvePromotionRules(p));
  }, [boot.school]);

  // Entity creation inputs
  const [clsName, setClsName] = useState('');
  const [clsStream, setClsStream] = useState('');
  const [clsArms, setClsArms] = useState('A, B');
  const [creatingClass, setCreatingClass] = useState(false);
  const [deletingClassId, setDeletingClassId] = useState<number | null>(null);
  const [editingArms, setEditingArms] = useState<Record<number, string>>({});
  const [classSubjectFilter, setClassSubjectFilter] = useState<Record<number, string>>({});
  const [bulkSavingClassId, setBulkSavingClassId] = useState<number | null>(null);
  const [optimisticMap, setOptimisticMap] = useState<Record<number, string[]>>(() => {
    const map: Record<number, string[]> = {};
    for (const m of boot.classSubjects) {
      if (!map[m.classId]) map[m.classId] = [];
      map[m.classId].push(m.subjectName);
    }
    return map;
  });

  useEffect(() => {
    const map: Record<number, string[]> = {};
    for (const m of boot.classSubjects) {
      if (!map[m.classId]) map[m.classId] = [];
      map[m.classId].push(m.subjectName);
    }
    setOptimisticMap(map);
  }, [boot.classSubjects]);

  const [subName, setSubName] = useState('');
  const [subStreams, setSubStreams] = useState('All');
  const [sessName, setSessName] = useState('');
  const [termName, setTermName] = useState('');
  const [termNext, setTermNext] = useState('');
  const [termEdits, setTermEdits] = useState<Record<number, { name: string; nextTermBegins: string }>>(() =>
    Object.fromEntries(boot.terms.map((t) => [t.id, { name: t.name, nextTermBegins: t.nextTermBegins || '' }])),
  );
  const [savingTermId, setSavingTermId] = useState<number | null>(null);

  useEffect(() => {
    setTermEdits(
      Object.fromEntries(boot.terms.map((t) => [t.id, { name: t.name, nextTermBegins: t.nextTermBegins || '' }])),
    );
  }, [boot.terms]);
  const [gGrade, setGGrade] = useState('');
  const [gMin, setGMin] = useState(70);
  const [gMax, setGMax] = useState(74);
  const [gRemark, setGRemark] = useState('');
  const [asName, setAsName] = useState('');
  const [asMax, setAsMax] = useState(20);
  const [feeName, setFeeName] = useState('');
  const [feeAmt, setFeeAmt] = useState(10000);
  const [perName, setPerName] = useState('');
  const [perStart, setPerStart] = useState('08:00');
  const [perEnd, setPerEnd] = useState('08:40');

  // Staff & Roles Matrix
  const [staff, setStaff] = useState<StaffMemberRecord[]>([]);
  const [stName, setStName] = useState('');
  const [stUsername, setStUsername] = useState('');
  const [stEmail, setStEmail] = useState('');
  const [stPassword, setStPassword] = useState('');
  const [stRole, setStRole] = useState('Teacher');
  const [stFormClass, setStFormClass] = useState(boot.classArms[0]?.name || '');
  const [rolesMatrix, setRolesMatrix] = useState<Record<string, string[]>>(boot.rolesMatrix);
  const [resetConfirmName, setResetConfirmName] = useState('');

  // Subscription state
  const [subPlan, setSubPlan] = useState<'trial' | 'starter' | 'professional' | 'enterprise'>(
    boot.subscription?.plan || 'professional',
  );
  const [subStatus, setSubStatus] = useState<'active' | 'grace' | 'expired'>(
    boot.subscription?.status || 'active',
  );
  const [subCycle, setSubCycle] = useState<'termly' | 'annual'>(boot.subscription?.billingCycle || 'termly');
  const [subMaxStudents, setSubMaxStudents] = useState<number>(boot.subscription?.maxStudents || 650);
  const [subAmountNaira, setSubAmountNaira] = useState<number>(boot.subscription?.amountNaira ?? 75000);
  const [subExpiresAt, setSubExpiresAt] = useState<string>(boot.subscription?.expiresAt || '');
  const [subLicenseKey, setSubLicenseKey] = useState<string>(boot.subscription?.licenseKey || '');
  const [subSaving, setSubSaving] = useState(false);

  useEffect(() => {
    if (boot.subscription) {
      setSubPlan(boot.subscription.plan);
      setSubStatus(boot.subscription.status);
      setSubCycle(boot.subscription.billingCycle);
      setSubMaxStudents(boot.subscription.maxStudents);
      setSubAmountNaira(boot.subscription.amountNaira ?? 0);
      setSubExpiresAt(boot.subscription.expiresAt);
      setSubLicenseKey(boot.subscription.licenseKey);
    }
  }, [boot.subscription]);

  useEffect(() => {
    if (boot.classArms.length > 0 && (!stFormClass || !boot.classArms.some((c) => c.name === stFormClass))) {
      setStFormClass(boot.classArms[0].name);
    }
  }, [boot.classArms, stFormClass]);

  const loadStaff = useCallback(async () => {
    try {
      const res = await authFetch('/api/sms/staff', { headers: { 'x-school-id': String(schoolId) } });
      if (res.ok) {
        const d = (await res.json()) as { staff?: StaffMemberRecord[] };
        setStaff(d.staff ?? []);
      }
    } catch {
      // ignore
    }
  }, [schoolId]);

  useEffect(() => {
    void loadStaff();
  }, [loadStaff]);

  const saveProfilePatch = async (extra: Record<string, unknown> = {}, smsExtra: Record<string, unknown> = {}) => {
    setSavingProfile(true);
    try {
      const res = await authFetch('/api/sms/profile', {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          ...extra,
          smsProfile: smsExtra,
        }),
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'Save failed');
      notify('Settings saved successfully.', 'success');
      await onRefreshBoot();
      await onRefreshContext();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Unable to save settings', 'error');
    } finally {
      setSavingProfile(false);
    }
  };

  const toggleClassSubjectFast = async (classId: number, subjectName: string) => {
    const prev = optimisticMap[classId] || [];
    const exists = prev.includes(subjectName);
    const next = exists ? prev.filter((s) => s !== subjectName) : [...prev, subjectName];
    setOptimisticMap((cur) => ({ ...cur, [classId]: next }));
    try {
      const res = await authFetch('/api/sms/class-subjects/toggle', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ classId, subjectName }),
      });
      if (!res.ok) throw new Error('Failed to update mapping');
      void onRefreshBoot();
    } catch (err) {
      setOptimisticMap((cur) => ({ ...cur, [classId]: prev }));
      notify(err instanceof Error ? err.message : 'Could not update subject mapping', 'error');
    }
  };

  const applyBulkSubjectPreset = async (
    classId: number,
    preset: 'core' | 'jss' | 'science' | 'arts' | 'commercial' | 'all' | 'none',
  ) => {
    const allNames = boot.subjects.map((s) => s.name);
    let targetNames: string[] = [];
    if (preset === 'none') {
      targetNames = [];
    } else if (preset === 'all') {
      targetNames = allNames;
    } else if (preset === 'core') {
      targetNames = allNames.filter((n) =>
        ['mathematics', 'english', 'civic', 'digital', 'computer'].some((k) => n.toLowerCase().includes(k)),
      );
    } else if (preset === 'jss') {
      targetNames = boot.subjects
        .filter((s) => {
          const st = (s.streams || 'All').toLowerCase();
          return st.includes('all') || st.includes('jss') || st.includes('general');
        })
        .map((s) => s.name);
    } else {
      targetNames = boot.subjects
        .filter((s) => {
          const st = (s.streams || 'All').toLowerCase();
          return st.includes('all') || st.includes(preset);
        })
        .map((s) => s.name);
    }

    const prev = optimisticMap[classId] || [];
    setOptimisticMap((cur) => ({ ...cur, [classId]: targetNames }));
    setBulkSavingClassId(classId);
    try {
      const res = await authFetch('/api/sms/class-subjects/bulk', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ classId, subjectNames: targetNames }),
      });
      if (!res.ok) throw new Error('Bulk assignment failed');
      notify(`Assigned ${targetNames.length} subject${targetNames.length === 1 ? '' : 's'} to class.`, 'success');
      await onRefreshBoot();
    } catch (err) {
      setOptimisticMap((cur) => ({ ...cur, [classId]: prev }));
      notify(err instanceof Error ? err.message : 'Bulk assignment failed', 'error');
    } finally {
      setBulkSavingClassId(null);
    }
  };

  const PANELS: Array<{ id: SmsSettingsPanelId; label: string }> = [
    { id: 'profile', label: '1. School Profile' },
    { id: 'branding', label: '2. Logo & Signatures' },
    { id: 'classes', label: '3. Classes & Mapping' },
    { id: 'subjects', label: '4. Subjects' },
    { id: 'sessions', label: '5. Sessions' },
    { id: 'terms', label: '6. Terms' },
    { id: 'grading', label: '7. Grading & Assessments' },
    { id: 'domains', label: '8. Domains & Comments' },
    { id: 'staff', label: '9. Staff Accounts' },
    { id: 'roles', label: '10. Roles Matrix' },
    { id: 'form_masters', label: '11. Form Masters' },
    { id: 'schools', label: '12. Multi-School' },
    { id: 'periods', label: '13. Lesson Periods' },
    { id: 'qrcodes', label: '14. Class QR Codes' },
    { id: 'backup', label: '15. Backup & Reset' },
    { id: 'fees', label: '16. Fees & System' },
    { id: 'subscription', label: '17. App Subscription' },
  ];

  return (
    <div className="space-y-4 text-xs">
      <div className="no-print bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
            <Settings className="w-4 h-4 text-[#1b6b44]" /> School Administration Console
          </h2>
          <span className="font-mono text-slate-500">{boot.school.registrationCode}</span>
        </div>
        <div className="flex flex-wrap gap-1.5">
          {PANELS.map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPanel(p.id)}
              className={`px-2.5 py-1.5 rounded-lg font-medium cursor-pointer ${
                panel === p.id
                  ? 'bg-[#1b6b44] text-white'
                  : 'border border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-slate-300'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      {panel === 'profile' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void saveProfilePatch(
              { name, address, phone, email, principalName },
              { motto, state: stateName, lga, country, phone2, website, regno, schoolType, ownership },
            );
          }}
          className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 grid sm:grid-cols-2 gap-3 max-w-3xl"
        >
          <label className="sm:col-span-2 space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">School Name</span>
            <input value={name} onChange={(e) => setName(e.target.value)} placeholder="School Name" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">School Motto</span>
            <input value={motto} onChange={(e) => setMotto(e.target.value)} placeholder="Knowledge & Character" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Principal / Head of School</span>
            <input value={principalName} onChange={(e) => setPrincipalName(e.target.value)} placeholder="Principal Name" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="sm:col-span-2 space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">School Address</span>
            <input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="Full School Address" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">State</span>
            <input value={stateName} onChange={(e) => setStateName(e.target.value)} placeholder="State" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">LGA</span>
            <input value={lga} onChange={(e) => setLga(e.target.value)} placeholder="LGA" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Primary Phone</span>
            <input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Secondary Phone</span>
            <input value={phone2} onChange={(e) => setPhone2(e.target.value)} placeholder="Alternative Phone" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Email Address</span>
            <input value={email} onChange={(e) => setEmail(e.target.value)} placeholder="Email" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Website</span>
            <input value={website} onChange={(e) => setWebsite(e.target.value)} placeholder="https://school.edu.ng" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Ministry / Reg. No.</span>
            <input value={regno} onChange={(e) => setRegno(e.target.value)} placeholder="MOE Registration No." className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Country</span>
            <input value={country} onChange={(e) => setCountry(e.target.value)} placeholder="Nigeria" className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">School Type</span>
            <select value={schoolType} onChange={(e) => setSchoolType(e.target.value)} className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900">
              <option value="Secondary">Secondary</option>
              <option value="Primary & Secondary">Primary &amp; Secondary</option>
              <option value="Primary">Primary</option>
              <option value="Technical / Vocational">Technical / Vocational</option>
            </select>
          </label>
          <label className="space-y-1">
            <span className="font-semibold text-slate-700 dark:text-slate-300">Ownership</span>
            <select value={ownership} onChange={(e) => setOwnership(e.target.value)} className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900">
              <option value="Private">Private</option>
              <option value="Public / Government">Public / Government</option>
              <option value="Mission / Faith-Based">Mission / Faith-Based</option>
            </select>
          </label>
          <div className="sm:col-span-2 pt-1">
            <button
              type="submit"
              disabled={savingProfile}
              className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              {savingProfile ? 'Saving Profile...' : 'Save School Profile'}
            </button>
          </div>
        </form>
      )}

      {panel === 'branding' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4 max-w-3xl">
          <div className="flex items-center gap-3">
            <span className="font-semibold">Brand Color:</span>
            <input type="color" value={color} onChange={(e) => setColor(e.target.value)} className="w-10 h-9 rounded cursor-pointer" />
            <span className="font-mono">{color}</span>
          </div>
          <p className="text-[11px] text-slate-500">
            Upload your school crest, principal signature, official stamp, and optional campus building photo for the Hero Banner, report cards, admission letters, and transcripts.
          </p>
          <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {[
              { label: 'School Crest', val: logoUrl, setter: setLogoUrl },
              { label: 'Principal Signature', val: signDataUrl, setter: setSignDataUrl },
              { label: 'Official Stamp', val: stampDataUrl, setter: setStampDataUrl },
              { label: 'Campus Building Photo', val: campusImageUrl, setter: setCampusImageUrl },
            ].map((item) => (
              <div key={item.label} className="p-3 rounded-lg border border-slate-200 dark:border-neutral-800 space-y-2">
                <p className="font-semibold text-slate-900 dark:text-white">{item.label}</p>
                <div className="flex flex-wrap items-center gap-2">
                  <label className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded cursor-pointer hover:bg-slate-50 dark:hover:bg-neutral-800">
                    <Upload className="w-3.5 h-3.5" /> {item.val ? 'Replace' : 'Choose Image'}
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={async (e) => {
                        const f = e.target.files?.[0];
                        e.target.value = '';
                        if (!f) return;
                        try {
                          const dataUrl = await readDataUrl(f);
                          item.setter(dataUrl);
                          notify(`${item.label} ready — click Save Branding & Signatures to persist.`, 'info');
                        } catch (err) {
                          notify(err instanceof Error ? err.message : `Failed to read ${item.label}`, 'error');
                        }
                      }}
                    />
                  </label>
                  {item.val && (
                    <button
                      type="button"
                      onClick={() => item.setter('')}
                      className="px-2 py-1 rounded text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30 cursor-pointer"
                    >
                      Clear
                    </button>
                  )}
                </div>
                {item.val ? (
                  <img src={item.val} alt={item.label} className="h-14 max-w-full object-contain border rounded p-1 bg-white" />
                ) : (
                  <p className="text-[11px] text-slate-400">No image uploaded</p>
                )}
              </div>
            ))}
          </div>
          <button
            type="button"
            disabled={savingProfile}
            onClick={() => void saveProfilePatch({ logoUrl }, { color, signDataUrl, stampDataUrl, campusImageUrl })}
            className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            {savingProfile ? 'Saving Branding...' : 'Save Branding & Signatures'}
          </button>
        </div>
      )}

      {panel === 'classes' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-bold text-slate-900 dark:text-white">Create Class &amp; Arms</p>
              <span className="text-[11px] text-slate-500">
                Classes sync immediately across Students, Attendance, Broadsheets, Lesson Plans, and Question Bank.
              </span>
            </div>
            <div className="flex flex-wrap gap-2">
              <input
                value={clsName}
                onChange={(e) => setClsName(e.target.value)}
                placeholder="Class (e.g. JSS 1 or SS 2)"
                className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <input
                value={clsStream}
                onChange={(e) => setClsStream(e.target.value)}
                placeholder="Stream (e.g. Science, Arts, General)"
                className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <input
                value={clsArms}
                onChange={(e) => setClsArms(e.target.value)}
                placeholder="Arms (e.g. A, B, C)"
                className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
              <button
                type="button"
                disabled={creatingClass || !clsName.trim()}
                onClick={async () => {
                  if (!clsName.trim()) return;
                  setCreatingClass(true);
                  try {
                    const res = await authFetch('/api/sms/classes', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                      body: JSON.stringify({ name: clsName.trim(), stream: clsStream.trim(), arms: clsArms.trim() || 'A' }),
                    });
                    const payload = (await res.json().catch(() => ({}))) as { error?: string };
                    if (!res.ok) {
                      notify(payload.error || 'Could not create class', 'error');
                      return;
                    }
                    setClsName('');
                    setClsStream('');
                    notify('Class created and synchronized across SMS & Exam Bank.', 'success');
                    await Promise.all([onRefreshBoot(), onRefreshContext()]);
                  } finally {
                    setCreatingClass(false);
                  }
                }}
                className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold whitespace-nowrap cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {creatingClass ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Plus className="w-3.5 h-3.5" />}
                Add Class
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
            {boot.classes.length === 0 ? (
              <p className="text-slate-500 py-4 text-center">No classes defined yet. Add JSS 1–SS 3 above.</p>
            ) : (
              boot.classes.map((c) => {
                const mappedList = optimisticMap[c.id] || [];
                const mapped = new Set(mappedList);
                const filterQ = (classSubjectFilter[c.id] || '').trim().toLowerCase();
                const visibleSubjects = filterQ
                  ? boot.subjects.filter((s) => s.name.toLowerCase().includes(filterQ))
                  : boot.subjects;
                const armsInput = editingArms[c.id] ?? (c.arms || 'A');
                const isSavingBulk = bulkSavingClassId === c.id;

                return (
                  <div key={c.id} className="p-3.5 rounded-lg border border-slate-200 dark:border-neutral-800 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-bold text-sm text-slate-900 dark:text-white">{c.name}</span>
                        {c.stream && <span className="text-slate-500">· {c.stream}</span>}
                        <span className="text-slate-500 font-mono tabular-nums">
                          · {mapped.size} subject{mapped.size === 1 ? '' : 's'} assigned
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-2">
                        <label className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                          Arms:
                          <input
                            value={armsInput}
                            onChange={(e) => setEditingArms((cur) => ({ ...cur, [c.id]: e.target.value }))}
                            className="w-24 px-2 py-1 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900 text-slate-900 dark:text-white font-mono"
                          />
                        </label>
                        {editingArms[c.id] !== undefined && editingArms[c.id] !== (c.arms || 'A') && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await authFetch(`/api/sms/classes/${c.id}`, {
                                method: 'PATCH',
                                headers: { 'x-school-id': String(schoolId) },
                                body: JSON.stringify({ arms: armsInput }),
                              });
                              if (res.ok) {
                                notify(`Updated arms for ${c.name}.`, 'success');
                                await onRefreshBoot();
                              } else {
                                notify('Could not update class arms.', 'error');
                              }
                            }}
                            className="px-2.5 py-1 rounded bg-[#1b6b44] text-white font-semibold cursor-pointer whitespace-nowrap"
                          >
                            Save Arms
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={deletingClassId === c.id}
                          onClick={async () => {
                            const ok = await showConfirm(
                              'Delete Class',
                              `Remove ${c.name} and its subject mappings? Existing student rows remain safe.`,
                              'Delete',
                              'danger',
                            );
                            if (!ok) return;
                            setDeletingClassId(c.id);
                            try {
                              const res = await authFetch(`/api/sms/classes/${c.id}`, {
                                method: 'DELETE',
                                headers: { 'x-school-id': String(schoolId) },
                              });
                              const payload = (await res.json().catch(() => ({}))) as { error?: string };
                              if (!res.ok) {
                                notify(payload.error || 'Could not delete class.', 'error');
                                return;
                              }
                              notify(`Deleted ${c.name}.`, 'success');
                              await Promise.all([onRefreshBoot(), onRefreshContext()]);
                            } finally {
                              setDeletingClassId(null);
                            }
                          }}
                          className="text-red-600 hover:underline cursor-pointer whitespace-nowrap disabled:opacity-50"
                        >
                          {deletingClassId === c.id ? 'Deleting...' : 'Delete Class'}
                        </button>
                      </div>
                    </div>

                    {/* Fast Subject Search & 1-Click Presets */}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <div className="relative flex-1 min-w-[180px] max-w-xs">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-2" />
                        <input
                          value={classSubjectFilter[c.id] || ''}
                          onChange={(e) =>
                            setClassSubjectFilter((cur) => ({ ...cur, [c.id]: e.target.value }))
                          }
                          placeholder={`Filter subjects for ${c.name}...`}
                          className="w-full pl-8 pr-2.5 py-1 border border-slate-200 dark:border-neutral-700 rounded bg-slate-50 dark:bg-neutral-900"
                        />
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-[11px] text-slate-500 mr-1">Quick Assign:</span>
                        {(
                          [
                            ['core', 'Core'],
                            ['jss', 'JSS Bundle'],
                            ['science', 'Science'],
                            ['arts', 'Arts'],
                            ['commercial', 'Commercial'],
                            ['all', 'All'],
                            ['none', 'Clear'],
                          ] as const
                        ).map(([presetKey, label]) => (
                          <button
                            key={presetKey}
                            type="button"
                            disabled={isSavingBulk}
                            onClick={() => void applyBulkSubjectPreset(c.id, presetKey)}
                            className="px-2 py-1 rounded border border-slate-200 dark:border-neutral-700 hover:bg-emerald-50 dark:hover:bg-neutral-800 text-slate-700 dark:text-slate-200 font-medium whitespace-nowrap cursor-pointer disabled:opacity-50"
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {visibleSubjects.map((sub) => {
                        const active = mapped.has(sub.name);
                        return (
                          <button
                            key={sub.id}
                            type="button"
                            onClick={() => void toggleClassSubjectFast(c.id, sub.name)}
                            className={`px-2.5 py-1 rounded border cursor-pointer transition-colors inline-flex items-center gap-1 whitespace-nowrap ${
                              active
                                ? 'bg-[#1b6b44] text-white border-[#1b6b44] font-semibold'
                                : 'border-slate-200 dark:border-neutral-700 text-slate-600 dark:text-slate-300 hover:border-[#1b6b44]/50'
                            }`}
                          >
                            {active && <Check className="w-3 h-3" />}
                            {sub.name}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {panel === 'subjects' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
          <div className="flex flex-wrap gap-2">
            <input value={subName} onChange={(e) => setSubName(e.target.value)} placeholder="Subject Name" className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
            <input value={subStreams} onChange={(e) => setSubStreams(e.target.value)} placeholder="Streams (All, Science, Arts)" className="px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
            <button
              type="button"
              onClick={async () => {
                if (!subName.trim()) return;
                const res = await authFetch('/api/sms/subjects', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({ name: subName, streams: subStreams }),
                });
                const payload = (await res.json().catch(() => ({}))) as { error?: string };
                if (!res.ok) {
                  notify(payload.error || 'Could not add subject', 'error');
                  return;
                }
                setSubName('');
                notify('Subject added.', 'success');
                await onRefreshBoot();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
            >
              Add Subject
            </button>
          </div>
          <div className="grid sm:grid-cols-3 gap-2">
            {boot.subjects.map((s) => (
              <div key={s.id} className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
                <span>
                  <strong>{s.name}</strong> <span className="text-slate-500">({s.streams || 'All'})</span>
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await authFetch(`/api/sms/subjects/${s.id}`, {
                      method: 'DELETE',
                      headers: { 'x-school-id': String(schoolId) },
                    });
                    if (!res.ok) {
                      notify('Failed to delete subject', 'error');
                      return;
                    }
                    notify(`Deleted ${s.name}.`, 'success');
                    await onRefreshBoot();
                  }}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {panel === 'sessions' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 max-w-xl">
          <div className="flex gap-2">
            <input value={sessName} onChange={(e) => setSessName(e.target.value)} placeholder="2026/2027" className="flex-1 px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
            <button
              type="button"
              onClick={async () => {
                if (!sessName.trim()) return;
                const res = await authFetch('/api/sms/sessions', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({ name: sessName }),
                });
                if (!res.ok) {
                  notify('Failed to add session', 'error');
                  return;
                }
                setSessName('');
                notify('Academic session added.', 'success');
                await onRefreshBoot();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
            >
              Add Session
            </button>
          </div>
          {boot.sessions.map((s) => (
            <div key={s.id} className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
              <span className="font-mono font-bold">
                {s.name} {s.isCurrent && <span className="text-emerald-700 ml-2">· CURRENT</span>}
              </span>
              <div className="flex gap-2">
                {!s.isCurrent && (
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await authFetch(`/api/sms/sessions/${s.id}/current`, {
                        method: 'POST',
                        headers: { 'x-school-id': String(schoolId) },
                      });
                      if (!res.ok) {
                        notify('Could not switch active session', 'error');
                        return;
                      }
                      notify(`Current session set to ${s.name}.`, 'success');
                      await onRefreshBoot();
                      await onRefreshContext();
                    }}
                    className="text-[#1b6b44] font-semibold cursor-pointer"
                  >
                    Set Current
                  </button>
                )}
                <button
                  type="button"
                  onClick={async () => {
                    const res = await authFetch(`/api/sms/sessions/${s.id}`, {
                      method: 'DELETE',
                      headers: { 'x-school-id': String(schoolId) },
                    });
                    if (!res.ok) {
                      notify('Failed to delete session', 'error');
                      return;
                    }
                    notify('Session deleted.', 'success');
                    await onRefreshBoot();
                  }}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {panel === 'terms' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 max-w-2xl">
          <div>
            <h3 className="font-bold text-sm text-slate-900 dark:text-white">Terms &amp; Next Term Resumption Dates</h3>
            <p className="text-[11px] text-slate-500">
              Update each term&apos;s &ldquo;Next Term Begins&rdquo; date below — it prints automatically on student report cards.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <input value={termName} onChange={(e) => setTermName(e.target.value)} placeholder="New Term Name" className="flex-1 min-w-[140px] px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
            <input value={termNext} onChange={(e) => setTermNext(e.target.value)} placeholder="Next Term Begins (e.g. 12th Jan, 2026)" className="flex-1 min-w-[180px] px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900" />
            <button
              type="button"
              onClick={async () => {
                if (!termName.trim()) return;
                const res = await authFetch('/api/sms/terms', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({ name: termName, nextTermBegins: termNext }),
                });
                const payload = (await res.json().catch(() => ({}))) as { error?: string };
                if (!res.ok) {
                  notify(payload.error || 'Could not add term', 'error');
                  return;
                }
                setTermName('');
                setTermNext('');
                notify('Term added.', 'success');
                await onRefreshBoot();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
            >
              Add Term
            </button>
          </div>
          <div className="space-y-2">
            {boot.terms.map((t) => {
              const edit = termEdits[t.id] || { name: t.name, nextTermBegins: t.nextTermBegins || '' };
              const isDirty = edit.name.trim() !== t.name || edit.nextTermBegins.trim() !== (t.nextTermBegins || '');
              return (
                <div key={t.id} className="p-2.5 rounded-lg border border-slate-200 dark:border-neutral-800 flex flex-wrap items-center gap-2">
                  <input
                    value={edit.name}
                    onChange={(e) =>
                      setTermEdits((cur) => ({ ...cur, [t.id]: { ...edit, name: e.target.value } }))
                    }
                    placeholder="Term Name"
                    className="w-40 px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900 font-semibold"
                  />
                  <input
                    value={edit.nextTermBegins}
                    onChange={(e) =>
                      setTermEdits((cur) => ({ ...cur, [t.id]: { ...edit, nextTermBegins: e.target.value } }))
                    }
                    placeholder="Next Term Begins (e.g. Mon, 12 Jan 2026)"
                    className="flex-1 min-w-[180px] px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                  />
                  <button
                    type="button"
                    disabled={savingTermId === t.id || !edit.name.trim()}
                    onClick={async () => {
                      setSavingTermId(t.id);
                      try {
                        const res = await authFetch(`/api/sms/terms/${t.id}`, {
                          method: 'PATCH',
                          headers: { 'x-school-id': String(schoolId) },
                          body: JSON.stringify({
                            name: edit.name.trim(),
                            nextTermBegins: edit.nextTermBegins.trim(),
                          }),
                        });
                        const payload = (await res.json().catch(() => ({}))) as { error?: string };
                        if (!res.ok) {
                          notify(payload.error || 'Could not update term', 'error');
                          return;
                        }
                        notify(`Saved ${edit.name.trim()} settings.`, 'success');
                        await onRefreshBoot();
                      } finally {
                        setSavingTermId(null);
                      }
                    }}
                    className={`px-3 py-1.5 rounded font-semibold cursor-pointer inline-flex items-center gap-1 disabled:opacity-50 ${
                      isDirty
                        ? 'bg-[#1b6b44] text-white'
                        : 'border border-slate-300 dark:border-neutral-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-neutral-800'
                    }`}
                  >
                    {savingTermId === t.id && <Loader2 className="w-3 h-3 animate-spin" />}
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      const res = await authFetch(`/api/sms/terms/${t.id}`, {
                        method: 'DELETE',
                        headers: { 'x-school-id': String(schoolId) },
                      });
                      if (!res.ok) {
                        notify('Failed to delete term', 'error');
                        return;
                      }
                      notify(`Deleted ${t.name}.`, 'success');
                      await onRefreshBoot();
                    }}
                    className="p-1.5 text-slate-400 hover:text-red-600 cursor-pointer"
                    title="Delete term"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {panel === 'grading' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-sm">WAEC Grading Scale</h3>
              <button
                type="button"
                onClick={async () => {
                  await authFetch('/api/sms/grades/reset-waec', {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                  });
                  await onRefreshBoot();
                }}
                className="text-[#1b6b44] font-semibold hover:underline cursor-pointer"
              >
                Reset A1–F9 Default
              </button>
            </div>
            <div className="grid grid-cols-5 gap-1.5">
              <input value={gGrade} onChange={(e) => setGGrade(e.target.value)} placeholder="A1" className="px-2 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
              <input type="number" value={gMin} onChange={(e) => setGMin(Number(e.target.value))} placeholder="Min" className="px-2 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
              <input type="number" value={gMax} onChange={(e) => setGMax(Number(e.target.value))} placeholder="Max" className="px-2 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
              <input value={gRemark} onChange={(e) => setGRemark(e.target.value)} placeholder="Remark" className="px-2 py-1.5 border rounded bg-white dark:bg-neutral-900" />
              <button
                type="button"
                onClick={async () => {
                  await authFetch('/api/sms/grades', {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                    body: JSON.stringify({ grade: gGrade, minScore: gMin, maxScore: gMax, remark: gRemark }),
                  });
                  setGGrade('');
                  await onRefreshBoot();
                }}
                className="px-2 py-1.5 rounded bg-[#1b6b44] text-white font-semibold cursor-pointer"
              >
                Add
              </button>
            </div>
            {boot.grades.map((g) => (
              <div key={g.id} className="flex items-center justify-between px-2.5 py-1.5 rounded border border-slate-200 dark:border-neutral-800">
                <span className="font-mono">
                  <strong>{g.grade}</strong> ({g.minScore}–{g.maxScore}) · <span className="font-sans">{g.remark}</span>
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await authFetch(`/api/sms/grades/${g.id}`, {
                      method: 'DELETE',
                      headers: { 'x-school-id': String(schoolId) },
                    });
                    await onRefreshBoot();
                  }}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
            <h3 className="font-bold text-sm">CA & Exam Score Structure</h3>
            <div className="grid grid-cols-2 gap-2">
              <label className="block">
                <span className="text-slate-500">CA Max Score</span>
                <input type="number" value={caMax} onChange={(e) => setCaMax(Number(e.target.value))} className="w-full px-2.5 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
              </label>
              <label className="block">
                <span className="text-slate-500">Exam Max Score</span>
                <input type="number" value={exMax} onChange={(e) => setExMax(Number(e.target.value))} className="w-full px-2.5 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
              </label>
            </div>
            <button
              type="button"
              onClick={() => void saveProfilePatch({}, { caMax, exMax })}
              className="px-3.5 py-1.5 rounded bg-[#1b6b44] text-white font-semibold cursor-pointer"
            >
              Update Max Weights
            </button>
            <div className="flex gap-2 pt-2 border-t border-slate-100 dark:border-neutral-800">
              <input value={asName} onChange={(e) => setAsName(e.target.value)} placeholder="Component (e.g. 1st CA)" className="flex-1 px-2.5 py-1.5 border rounded bg-white dark:bg-neutral-900" />
              <input type="number" value={asMax} onChange={(e) => setAsMax(Number(e.target.value))} className="w-20 px-2.5 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
              <button
                type="button"
                onClick={async () => {
                  await authFetch('/api/sms/assessments', {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                    body: JSON.stringify({ name: asName, maxScore: asMax }),
                  });
                  setAsName('');
                  await onRefreshBoot();
                }}
                className="px-3 py-1.5 rounded bg-[#1b6b44] text-white font-semibold cursor-pointer"
              >
                Add
              </button>
            </div>
            {boot.assessments.map((a) => (
              <div key={a.id} className="flex justify-between px-2.5 py-1.5 rounded border border-slate-200 dark:border-neutral-800">
                <span>
                  {a.name} ({a.maxScore})
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    await authFetch(`/api/sms/assessments/${a.id}`, {
                      method: 'DELETE',
                      headers: { 'x-school-id': String(schoolId) },
                    });
                    await onRefreshBoot();
                  }}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="lg:col-span-2 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="font-bold text-sm">Admin Cumulative Results (1st–3rd Term) &amp; Promotion Cutoffs</h3>
                <p className="text-[11px] text-slate-500">
                  Control whether 1st–3rd Term cumulative results appear by default and set custom average cutoffs for Promoted, Pass, and Repeat.
                </p>
              </div>
              <span className="font-mono text-[11px] text-slate-600 dark:text-slate-300 tabular-nums">
                {promoCfg.promoteLabel} &ge; {promoCfg.promoteMinAvg}% · {promoCfg.passLabel} {promoCfg.passMinAvg}%–&lt;{promoCfg.promoteMinAvg}% · {promoCfg.repeatLabel} &lt; {promoCfg.passMinAvg}%
              </span>
            </div>

            <label className="flex items-center gap-2 cursor-pointer font-medium">
              <input
                type="checkbox"
                checked={promoCfg.enableCumulativeDefault}
                onChange={(e) => setPromoCfg((cur) => ({ ...cur, enableCumulativeDefault: e.target.checked }))}
                className="w-4 h-4 rounded accent-[#1b6b44]"
              />
              Enable 1st–3rd Term Cumulative &amp; Promotion Verdict by default on Report Cards &amp; Broadsheets
            </label>

            <div className="grid sm:grid-cols-3 gap-3">
              <label className="block">
                <span className="text-slate-500 block mb-1">Promotion Minimum Average (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={promoCfg.promoteMinAvg}
                  onChange={(e) => setPromoCfg((cur) => ({ ...cur, promoteMinAvg: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="block">
                <span className="text-slate-500 block mb-1">Pass Minimum Average (%)</span>
                <input
                  type="number"
                  min={0}
                  max={100}
                  step={0.5}
                  value={promoCfg.passMinAvg}
                  onChange={(e) => setPromoCfg((cur) => ({ ...cur, passMinAvg: Number(e.target.value) }))}
                  className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="block">
                <span className="text-slate-500 block mb-1">Cumulative Weighting Mode</span>
                <select
                  value={promoCfg.weightingMode}
                  onChange={(e) =>
                    setPromoCfg((cur) => ({
                      ...cur,
                      weightingMode: e.target.value as PromotionRuleConfig['weightingMode'],
                    }))
                  }
                  className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                >
                  <option value="average_of_terms">Equal Mean of Terms</option>
                  <option value="weighted_terms">Weighted Term Percentages</option>
                </select>
              </label>
            </div>

            {promoCfg.weightingMode === 'weighted_terms' && (
              <div className="grid grid-cols-3 gap-3">
                <label className="block">
                  <span className="text-slate-500 block mb-1">1st Term Weight (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={promoCfg.termWeights.first}
                    onChange={(e) =>
                      setPromoCfg((cur) => ({
                        ...cur,
                        termWeights: { ...cur.termWeights, first: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500 block mb-1">2nd Term Weight (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={promoCfg.termWeights.second}
                    onChange={(e) =>
                      setPromoCfg((cur) => ({
                        ...cur,
                        termWeights: { ...cur.termWeights, second: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                  />
                </label>
                <label className="block">
                  <span className="text-slate-500 block mb-1">3rd Term Weight (%)</span>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={promoCfg.termWeights.third}
                    onChange={(e) =>
                      setPromoCfg((cur) => ({
                        ...cur,
                        termWeights: { ...cur.termWeights, third: Number(e.target.value) },
                      }))
                    }
                    className="w-full px-2.5 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                  />
                </label>
              </div>
            )}

            <div className="grid sm:grid-cols-3 gap-3">
              <label className="block">
                <span className="text-slate-500 block mb-1">Promoted Verdict Label</span>
                <input
                  value={promoCfg.promoteLabel}
                  onChange={(e) => setPromoCfg((cur) => ({ ...cur, promoteLabel: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="block">
                <span className="text-slate-500 block mb-1">Pass Verdict Label</span>
                <input
                  value={promoCfg.passLabel}
                  onChange={(e) => setPromoCfg((cur) => ({ ...cur, passLabel: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                />
              </label>
              <label className="block">
                <span className="text-slate-500 block mb-1">Repeat Verdict Label</span>
                <input
                  value={promoCfg.repeatLabel}
                  onChange={(e) => setPromoCfg((cur) => ({ ...cur, repeatLabel: e.target.value }))}
                  className="w-full px-2.5 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900"
                />
              </label>
            </div>

            <button
              type="button"
              disabled={savingProfile}
              onClick={() => {
                const promoteMin = Math.max(0, Math.min(100, Number(promoCfg.promoteMinAvg) || 0));
                const passMin = Math.max(0, Math.min(promoteMin, Number(promoCfg.passMinAvg) || 0));
                void saveProfilePatch(
                  {},
                  {
                    promotionCfg: {
                      ...promoCfg,
                      promoteMinAvg: promoteMin,
                      passMinAvg: passMin,
                      termWeights: {
                        first: Math.max(0, Math.min(100, Number(promoCfg.termWeights.first) || 0)),
                        second: Math.max(0, Math.min(100, Number(promoCfg.termWeights.second) || 0)),
                        third: Math.max(0, Math.min(100, Number(promoCfg.termWeights.third) || 0)),
                      },
                      promoteLabel: promoCfg.promoteLabel.trim() || 'PROMOTED',
                      passLabel: promoCfg.passLabel.trim() || 'PASS',
                      repeatLabel: promoCfg.repeatLabel.trim() || 'REPEAT',
                    },
                  },
                );
              }}
              className="px-4 py-1.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save Promotion &amp; Cumulative Rules
            </button>
          </div>
        </div>
      )}

      {panel === 'domains' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3 max-w-2xl">
          <div>
            <label className="block font-semibold mb-1">Affective Traits (comma-separated)</label>
            <input value={affTraits} onChange={(e) => setAffTraits(e.target.value)} className="w-full px-3 py-2 border rounded-lg bg-white dark:bg-neutral-900" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Psychomotor Traits (comma-separated)</label>
            <input value={psyTraits} onChange={(e) => setPsyTraits(e.target.value)} className="w-full px-3 py-2 border rounded-lg bg-white dark:bg-neutral-900" />
          </div>
          <div>
            <label className="block font-semibold mb-1">Form Master Comment Bands (MinAvg: Comment)</label>
            <textarea rows={5} value={fmBands} onChange={(e) => setFmBands(e.target.value)} className="w-full p-2.5 font-mono border rounded-lg bg-white dark:bg-neutral-900" />
          </div>
          <button
            type="button"
            disabled={savingProfile}
            onClick={() => void saveProfilePatch({}, { affTraits, psyTraits, fmBands })}
            className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
          >
            {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
            Save Domains &amp; Comments Config
          </button>
        </div>
      )}

      {panel === 'staff' && (
        <div className="grid lg:grid-cols-2 gap-4">
          <form
            onSubmit={async (e: FormEvent) => {
              e.preventDefault();
              try {
                const res = await authFetch('/api/sms/staff', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({
                    displayName: stName,
                    username: stUsername,
                    email: stEmail,
                    password: stPassword,
                    smsRole: stRole,
                    formClassName: stRole === 'Form Master' ? stFormClass : null,
                  }),
                });
                const d = (await res.json()) as { error?: string };
                if (!res.ok) throw new Error(d.error || 'Failed to save staff');
                setStName('');
                setStUsername('');
                setStEmail('');
                setStPassword('');
                notify('Staff portal account created.', 'success');
                await loadStaff();
              } catch (err) {
                notify(err instanceof Error ? err.message : 'Unable to create staff account', 'error');
              }
            }}
            className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2.5"
          >
            <h3 className="font-bold text-sm">Add Staff Account (Portal & Google)</h3>
            <input required value={stName} onChange={(e) => setStName(e.target.value)} placeholder="Full Name" className="w-full px-3 py-1.5 border rounded-lg bg-white dark:bg-neutral-900" />
            <div className="grid grid-cols-2 gap-2">
              <input value={stUsername} onChange={(e) => setStUsername(e.target.value)} placeholder="Username" className="px-3 py-1.5 border rounded-lg bg-white dark:bg-neutral-900" />
              <input type="email" value={stEmail} onChange={(e) => setStEmail(e.target.value)} placeholder="Email" className="px-3 py-1.5 border rounded-lg bg-white dark:bg-neutral-900" />
            </div>
            <div className="grid grid-cols-2 gap-2">
              <input required minLength={4} type="password" value={stPassword} onChange={(e) => setStPassword(e.target.value)} placeholder="Portal Password" className="px-3 py-1.5 border rounded-lg bg-white dark:bg-neutral-900" />
              <select value={stRole} onChange={(e) => setStRole(e.target.value)} className="px-3 py-1.5 border rounded-lg bg-white dark:bg-neutral-900">
                {Object.keys(rolesMatrix)
                  .filter((r) => r !== 'Student')
                  .map((r) => (
                    <option key={r} value={r}>
                      {r}
                    </option>
                  ))}
              </select>
            </div>
            {stRole === 'Form Master' && (
              <select value={stFormClass} onChange={(e) => setStFormClass(e.target.value)} className="w-full px-3 py-1.5 border rounded-lg bg-white dark:bg-neutral-900">
                {boot.classArms.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <button type="submit" className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer">
              Save Staff Account
            </button>
          </form>

          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2 max-h-96 overflow-y-auto">
            <h3 className="font-bold text-sm">Active Staff Roster ({staff.length})</h3>
            {staff.map((st) => (
              <div key={st.membershipId} className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 flex items-center justify-between">
                <div>
                  <p className="font-semibold">{st.displayName || st.email}</p>
                  <p className="text-slate-500">
                    {st.smsRole} {st.formClassName ? `(${st.formClassName})` : ''} · {st.username || st.email}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await authFetch(`/api/sms/staff/${st.membershipId}`, {
                      method: 'DELETE',
                      headers: { 'x-school-id': String(schoolId) },
                    });
                    await loadStaff();
                  }}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {panel === 'roles' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 overflow-x-auto">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm">Role Permissions Matrix</h3>
            <button
              type="button"
              onClick={async () => {
                await authFetch('/api/sms/roles-matrix', {
                  method: 'PATCH',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({ rolesMatrix }),
                });
                notify('Permissions matrix updated.', 'success');
                await onRefreshBoot();
              }}
              className="px-4 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
            >
              Save Matrix
            </button>
          </div>
          <table className="w-full border-collapse">
            <thead>
              <tr className="border-b border-slate-200 dark:border-neutral-800 text-left">
                <th className="py-2 px-2">Role</th>
                {Object.entries(PERMISSION_LABELS).map(([k, lbl]) => (
                  <th key={k} className="py-2 px-2 text-center">
                    {lbl}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {Object.entries(rolesMatrix).map(([roleName, perms]) => (
                <tr key={roleName} className="border-b border-slate-100 dark:border-neutral-800/70">
                  <td className="py-2 px-2 font-bold">{roleName}</td>
                  {Object.keys(PERMISSION_LABELS).map((permKey) => {
                    const checked = perms.includes(permKey);
                    return (
                      <td key={permKey} className="py-2 px-2 text-center">
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={roleName === 'Administrator'}
                          onChange={(e) => {
                            const nextPerms = e.target.checked
                              ? Array.from(new Set([...perms, permKey]))
                              : perms.filter((p) => p !== permKey);
                            setRolesMatrix((m) => ({ ...m, [roleName]: nextPerms }));
                          }}
                        />
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {panel === 'form_masters' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2 max-w-2xl">
          <h3 className="font-bold text-sm">Assign Form Masters to Classes</h3>
          {staff.map((st) => (
            <div key={st.membershipId} className="p-2.5 rounded border border-slate-200 dark:border-neutral-800 flex items-center justify-between gap-2">
              <span>
                <strong>{st.displayName || st.email}</strong> ({st.smsRole})
              </span>
              <select
                value={st.formClassName || ''}
                onChange={async (e) => {
                  const val = e.target.value;
                  await authFetch(`/api/sms/staff/${st.membershipId}`, {
                    method: 'PATCH',
                    headers: { 'x-school-id': String(schoolId) },
                    body: JSON.stringify({
                      smsRole: val ? 'Form Master' : 'Teacher',
                      formClassName: val || null,
                    }),
                  });
                  await loadStaff();
                }}
                className="px-2.5 py-1 border rounded bg-white dark:bg-neutral-900"
              >
                <option value="">Not Assigned</option>
                {boot.classArms.map((c) => (
                  <option key={c.name} value={c.name}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </div>
      )}

      {panel === 'schools' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3 max-w-lg">
          <Building2 className="w-6 h-6 text-[#1b6b44]" />
          <h3 className="font-bold text-sm">Create Another Secondary School Workspace</h3>
          <p className="text-slate-500">
            Launch a completely isolated school campus with its own roster, grading bands, subjects, and certificates.
          </p>
          <button
            type="button"
            onClick={onOpenWizard}
            className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer"
          >
            Launch School Setup Wizard
          </button>
        </div>
      )}

      {panel === 'periods' && (
        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3 max-w-2xl">
          <div className="flex items-center justify-between">
            <h3 className="font-bold text-sm">Lesson Timetable Periods</h3>
            <button
              type="button"
              onClick={async () => {
                await authFetch('/api/sms/periods/seed-default', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                });
                await onRefreshBoot();
              }}
              className="text-[#1b6b44] font-semibold hover:underline cursor-pointer"
            >
              Seed 8-Period Nigerian Timetable
            </button>
          </div>
          <div className="grid sm:grid-cols-4 gap-2">
            <input value={perName} onChange={(e) => setPerName(e.target.value)} placeholder="Period 1" className="px-2.5 py-1.5 border rounded bg-white dark:bg-neutral-900" />
            <input type="time" value={perStart} onChange={(e) => setPerStart(e.target.value)} className="px-2.5 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
            <input type="time" value={perEnd} onChange={(e) => setPerEnd(e.target.value)} className="px-2.5 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
            <button
              type="button"
              onClick={async () => {
                const res = await authFetch('/api/sms/periods', {
                  method: 'POST',
                  headers: { 'x-school-id': String(schoolId) },
                  body: JSON.stringify({ name: perName, startTime: perStart, endTime: perEnd }),
                });
                const d = (await res.json()) as { error?: string };
                if (!res.ok) notify(d.error || 'Period add failed', 'error');
                else {
                  setPerName('');
                  await onRefreshBoot();
                }
              }}
              className="px-3 py-1.5 rounded bg-[#1b6b44] text-white font-semibold cursor-pointer"
            >
              Add Period
            </button>
          </div>
          {boot.periods.map((p) => (
            <div key={p.id} className="flex justify-between px-3 py-1.5 rounded border border-slate-200 dark:border-neutral-800">
              <span>
                <strong>{p.name}</strong> · <span className="font-mono">{p.startTime} – {p.endTime}</span>
              </span>
              <button
                type="button"
                onClick={async () => {
                  await authFetch(`/api/sms/periods/${p.id}`, {
                    method: 'DELETE',
                    headers: { 'x-school-id': String(schoolId) },
                  });
                  await onRefreshBoot();
                }}
                className="text-slate-400 hover:text-red-600 cursor-pointer"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {panel === 'qrcodes' && (
        <div className="space-y-4">
          <div className="no-print flex flex-wrap justify-between items-center gap-2 bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4">
            <span className="font-bold">Printable Classroom Door QR Posters ({boot.qrCodes.length})</span>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  await authFetch('/api/sms/qr-codes/ensure', {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                  });
                  await onRefreshBoot();
                }}
                className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 cursor-pointer"
              >
                Generate Missing Barcodes
              </button>
              <button
                type="button"
                onClick={() => {
                  void exportQrPostersPdf(boot.school.name, boot.qrCodes)
                    .then(() => notify('Saved Classroom QR Posters PDF.', 'success'))
                    .catch(() => notify('Unable to export QR posters PDF', 'error'));
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Save Posters PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerPrintWithPdfFallback(
                    () => exportQrPostersPdf(boot.school.name, boot.qrCodes),
                    (msg) => notify(msg, 'info'),
                  )
                }
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print All Door Cards
              </button>
            </div>
          </div>
          <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {boot.qrCodes.map((qr) => (
              <div key={qr.id} className="doc-sheet bg-white text-slate-900 border-2 border-[#123d28] rounded-xl p-4 text-center space-y-2">
                <p className="text-[11px] font-semibold text-slate-500">{boot.school.name}</p>
                <h4 className="text-base font-bold text-[#123d28]">{qr.className}</h4>
                <div className="flex justify-center">
                  <QrCodeSvg value={`SMS:${qr.code}`} size={120} />
                </div>
                <p className="font-mono font-bold text-xs">{qr.code}</p>
              </div>
            ))}
          </div>
        </div>
      )}

      {panel === 'backup' && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-3">
            <h3 className="font-bold text-sm">Export & Restore JSON Snapshot</h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={async () => {
                  const res = await authFetch('/api/sms/backup', { headers: { 'x-school-id': String(schoolId) } });
                  const json = await res.text();
                  const blob = new Blob([json], { type: 'application/json' });
                  const url = URL.createObjectURL(blob);
                  const a = document.createElement('a');
                  a.href = url;
                  a.download = `${boot.school.registrationCode}_Backup.json`;
                  a.click();
                  URL.revokeObjectURL(url);
                }}
                className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Export Backup JSON
              </button>
              <label className="px-4 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold inline-flex items-center gap-1.5 cursor-pointer">
                <Upload className="w-3.5 h-3.5" /> Restore JSON
                <input
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={async (e) => {
                    const f = e.target.files?.[0];
                    if (!f) return;
                    const ok = await showConfirm('Restore Backup', 'Overwrite matching school tables with backup data?', 'Restore');
                    if (!ok) return;
                    const text = await f.text();
                    const res = await authFetch('/api/sms/restore', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                      body: text,
                    });
                    if (res.ok) {
                      notify('Backup restored.', 'success');
                      await onRefreshBoot();
                    } else {
                      notify('Restore failed.', 'error');
                    }
                  }}
                />
              </label>
            </div>
          </div>

          <div className="bg-red-50/70 dark:bg-red-950/20 border border-red-200 dark:border-red-900 rounded-xl p-5 space-y-3">
            <h3 className="font-bold text-sm text-red-800 dark:text-red-300">Danger Zone · Reset School Roster & Scores</h3>
            <p className="text-red-700 dark:text-red-400">
              Type <strong>{boot.school.name}</strong> to permanently clear students, results, attendance, payments, and CBT attempts.
            </p>
            <div className="flex gap-2">
              <input
                value={resetConfirmName}
                onChange={(e) => setResetConfirmName(e.target.value)}
                placeholder="Type exact school name..."
                className="flex-1 px-3 py-1.5 border border-red-300 rounded-lg bg-white dark:bg-neutral-900"
              />
              <button
                type="button"
                onClick={async () => {
                  const res = await authFetch('/api/sms/school-reset', {
                    method: 'DELETE',
                    headers: { 'x-school-id': String(schoolId) },
                    body: JSON.stringify({ confirmSchoolName: resetConfirmName }),
                  });
                  const d = (await res.json()) as { error?: string };
                  if (!res.ok) notify(d.error || 'Reset failed', 'error');
                  else {
                    setResetConfirmName('');
                    notify('School operational data reset.', 'success');
                    await onRefreshBoot();
                  }
                }}
                className="px-4 py-1.5 rounded-lg bg-red-700 text-white font-semibold cursor-pointer"
              >
                Confirm Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {panel === 'fees' && (
        <div className="grid md:grid-cols-2 gap-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
            <h3 className="font-bold text-sm">System Currency, Attendance &amp; Report Card Options</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Currency Symbol</span>
                <input value={currencySymbol} onChange={(e) => setCurrencySymbol(e.target.value)} placeholder="₦" className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900" />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Total Term Days</span>
                <input value={attDays} onChange={(e) => setAttDays(e.target.value)} placeholder="60" className="w-full px-3 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900" />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Min Attendance %</span>
                <input value={attMin} onChange={(e) => setAttMin(e.target.value)} placeholder="75" className="w-full px-3 py-1.5 font-mono border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900" />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Report Card Layout</span>
                <select value={reportLayout} onChange={(e) => setReportLayout(e.target.value as 'classic' | 'compact')} className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900">
                  <option value="classic">Classic (Full Domains)</option>
                  <option value="compact">Compact</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Show Attendance on Report</span>
                <select value={showAtt} onChange={(e) => setShowAtt(e.target.value as 'yes' | 'no')} className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900">
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Show Position on Report</span>
                <select value={showPos} onChange={(e) => setShowPos(e.target.value as 'yes' | 'no')} className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded bg-white dark:bg-neutral-900">
                  <option value="yes">Yes</option>
                  <option value="no">No</option>
                </select>
              </label>
            </div>
            <button
              type="button"
              disabled={savingProfile}
              onClick={() => void saveProfilePatch({}, { currencySymbol, attDays, attMin, reportLayout, showAtt, showPos })}
              className="px-4 py-1.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold cursor-pointer disabled:opacity-50 inline-flex items-center gap-1.5"
            >
              {savingProfile && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Save System Parameters
            </button>
          </div>

          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
            <h3 className="font-bold text-sm">Fee Items Schedule</h3>
            <div className="flex gap-2">
              <input value={feeName} onChange={(e) => setFeeName(e.target.value)} placeholder="Fee Name" className="flex-1 px-2.5 py-1.5 border rounded bg-white dark:bg-neutral-900" />
              <input type="number" value={feeAmt} onChange={(e) => setFeeAmt(Number(e.target.value))} className="w-28 px-2.5 py-1.5 font-mono border rounded bg-white dark:bg-neutral-900" />
              <button
                type="button"
                onClick={async () => {
                  if (!feeName.trim()) return;
                  const res = await authFetch('/api/sms/fees', {
                    method: 'POST',
                    headers: { 'x-school-id': String(schoolId) },
                    body: JSON.stringify({ name: feeName, amount: feeAmt }),
                  });
                  if (!res.ok) {
                    notify('Could not add fee item', 'error');
                    return;
                  }
                  setFeeName('');
                  notify('Fee item added.', 'success');
                  await onRefreshBoot();
                }}
                className="px-3 py-1.5 rounded bg-[#1b6b44] text-white font-semibold cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
              </button>
            </div>
            {boot.fees.map((f) => (
              <div key={f.id} className="flex justify-between px-2.5 py-1.5 rounded border border-slate-200 dark:border-neutral-800">
                <span>
                  {f.name} · <strong className="font-mono">{formatMoney(f.amount, currencySymbol)}</strong>
                </span>
                <button
                  type="button"
                  onClick={async () => {
                    const res = await authFetch(`/api/sms/fees/${f.id}`, {
                      method: 'DELETE',
                      headers: { 'x-school-id': String(schoolId) },
                    });
                    if (!res.ok) {
                      notify('Could not delete fee item', 'error');
                      return;
                    }
                    notify('Fee item deleted.', 'success');
                    await onRefreshBoot();
                  }}
                  className="text-slate-400 hover:text-red-600 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}
      {panel === 'subscription' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 dark:border-neutral-800 pb-4">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <CreditCard className="w-4 h-4 text-[#1b6b44]" />
                  School Operating Plan &amp; Subscription Console
                </h3>
                <p className="text-slate-600 dark:text-slate-300 mt-1">
                  Manage student enrollment capacity, AI Question Bank &amp; Lesson Note access, Science Lab, and billing cycles.
                </p>
              </div>
              <div className="text-right font-mono text-xs tabular-nums space-y-0.5">
                <p className="font-bold text-slate-900 dark:text-white">
                  Current: <span className="uppercase text-[#1b6b44] dark:text-emerald-400">{subPlan}</span> ·{' '}
                  <span className="uppercase">{subStatus}</span>
                </p>
                <p className="text-slate-500">
                  License: {subLicenseKey || 'PENDING'} · Expires: {subExpiresAt || '—'}
                </p>
              </div>
            </div>

            <div className="flex items-center justify-between flex-wrap gap-2">
              <span className="font-semibold text-slate-700 dark:text-slate-200">Select Subscription Tier:</span>
              <div className="inline-flex rounded-lg border border-slate-200 dark:border-neutral-700 p-0.5 bg-slate-50 dark:bg-neutral-900">
                {(['termly', 'annual'] as const).map((cycle) => (
                  <button
                    key={cycle}
                    type="button"
                    onClick={() => {
                      setSubCycle(cycle);
                      const baseAmounts: Record<typeof subPlan, number> = {
                        trial: 0,
                        starter: 35000,
                        professional: 75000,
                        enterprise: 180000,
                      };
                      setSubAmountNaira(cycle === 'annual' ? baseAmounts[subPlan] * 3 : baseAmounts[subPlan]);
                    }}
                    className={`px-3 py-1 rounded font-semibold capitalize cursor-pointer whitespace-nowrap ${
                      subCycle === cycle
                        ? 'bg-[#1b6b44] text-white'
                        : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    {cycle} Billing
                  </button>
                ))}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                {
                  id: 'trial' as const,
                  title: 'School Trial',
                  termFee: 0,
                  maxStudents: 120,
                  summary: 'Up to 120 students · Starter Question Bank & attendance',
                },
                {
                  id: 'starter' as const,
                  title: 'Starter Campus',
                  termFee: 35000,
                  maxStudents: 250,
                  summary: 'Up to 250 students · SMS Broadsheets, Report Cards & QR',
                },
                {
                  id: 'professional' as const,
                  title: 'Professional Suite',
                  termFee: 75000,
                  maxStudents: 650,
                  summary: 'Up to 650 students · Full AI Question Bank, Lesson Notes & Lab',
                },
                {
                  id: 'enterprise' as const,
                  title: 'Enterprise Campus',
                  termFee: 180000,
                  maxStudents: 3000,
                  summary: 'Up to 3,000 students · Multi-Campus, CBT & Priority OCR',
                },
              ].map((tier) => {
                const selected = subPlan === tier.id;
                const price = subCycle === 'annual' ? tier.termFee * 3 : tier.termFee;
                return (
                  <button
                    key={tier.id}
                    type="button"
                    onClick={() => {
                      setSubPlan(tier.id);
                      setSubMaxStudents(tier.maxStudents);
                      setSubAmountNaira(price);
                      setSubStatus('active');
                    }}
                    className={`p-4 rounded-xl border text-left space-y-2 transition-colors cursor-pointer ${
                      selected
                        ? 'border-[#1b6b44] bg-emerald-50/70 dark:bg-emerald-950/30'
                        : 'border-slate-200 dark:border-neutral-800 hover:border-[#1b6b44]/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-sm text-slate-900 dark:text-white">{tier.title}</span>
                      {selected && <Check className="w-4 h-4 text-[#1b6b44]" />}
                    </div>
                    <p className="text-lg font-bold font-mono tabular-nums text-[#123d28] dark:text-emerald-400">
                      {price === 0 ? 'FREE' : formatMoney(price, currencySymbol)}
                      <span className="text-[11px] font-normal text-slate-500 ml-1">
                        /{subCycle === 'annual' ? 'yr' : 'term'}
                      </span>
                    </p>
                    <p className="text-[11px] text-slate-600 dark:text-slate-300 leading-relaxed">{tier.summary}</p>
                  </button>
                );
              })}
            </div>

            <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-2">
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Status</span>
                <select
                  value={subStatus}
                  onChange={(e) => setSubStatus(e.target.value as typeof subStatus)}
                  className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                >
                  <option value="active">Active</option>
                  <option value="grace">Grace Period</option>
                  <option value="expired">Expired</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Max Student Capacity</span>
                <input
                  type="number"
                  min={20}
                  value={subMaxStudents}
                  onChange={(e) => setSubMaxStudents(Number(e.target.value))}
                  className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 font-mono tabular-nums"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">Expiry Date</span>
                <input
                  type="date"
                  value={subExpiresAt}
                  onChange={(e) => setSubExpiresAt(e.target.value)}
                  className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 font-mono"
                />
              </label>
              <label className="space-y-1">
                <span className="text-[11px] font-semibold text-slate-600 dark:text-slate-300">License Key</span>
                <input
                  value={subLicenseKey}
                  onChange={(e) => setSubLicenseKey(e.target.value)}
                  placeholder="SCH-XXXX-XXXX"
                  className="w-full px-3 py-1.5 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 font-mono"
                />
              </label>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
              <p className="text-[11px] text-slate-500">
                Includes: Unlimited AI Question Bank Sync · Automatic AI Lesson Plans &amp; Notes · Science Lab Microscope · JAMB UTME CBT
              </p>
              <button
                type="button"
                disabled={subSaving}
                onClick={async () => {
                  setSubSaving(true);
                  try {
                    const res = await authFetch('/api/sms/subscription', {
                      method: 'POST',
                      headers: { 'x-school-id': String(schoolId) },
                      body: JSON.stringify({
                        plan: subPlan,
                        status: subStatus,
                        billingCycle: subCycle,
                        maxStudents: subMaxStudents,
                        amountNaira: subAmountNaira,
                        expiresAt: subExpiresAt || undefined,
                        licenseKey: subLicenseKey || undefined,
                      }),
                    });
                    const payload = (await res.json().catch(() => ({}))) as { error?: string };
                    if (!res.ok) throw new Error(payload.error || 'Could not update subscription');
                    notify(`Subscription updated to ${subPlan.toUpperCase()} (${subCycle}).`, 'success');
                    await Promise.all([onRefreshBoot(), onRefreshContext()]);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : 'Subscription update failed', 'error');
                  } finally {
                    setSubSaving(false);
                  }
                }}
                className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer whitespace-nowrap disabled:opacity-50 inline-flex items-center gap-1.5"
              >
                {subSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CreditCard className="w-3.5 h-3.5" />}
                Activate / Update Subscription
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
