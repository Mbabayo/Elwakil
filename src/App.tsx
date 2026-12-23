import { useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from 'react';
import { onAuthStateChanged, type User as FirebaseUser } from 'firebase/auth';
import {
  Activity,
  ArrowLeft,
  Award,
  BarChart3,
  Bell,
  BookOpen,
  Building2,
  CalendarCheck,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Database,
  Eye,
  FileCheck2,
  FileSpreadsheet,
  FileText,
  FileUp,
  GraduationCap,
  KeyRound,
  Layers,
  LayoutDashboard,
  Loader2,
  LogOut,
  Menu,
  MessageSquare,
  Microscope,
  Moon,
  NotebookPen,
  QrCode,
  ScanText,
  Send,
  Settings,
  Shield,
  Sliders,
  Sparkles,
  Sun,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import { auth, authFetch, getPortalToken, logOut, subscribePortalAuth } from './lib/firebase';
import { APP_THEME_PRESETS, AppFeedbackHost, darkenBrandHex, useAppFeedback } from './lib/smsHelpers';
import type {
  AcademicSession,
  AppRole,
  AuthUserProfile,
  ClassLevel,
  CurriculumDocument,
  ExtractionJob,
  MenuId,
  ReportOverview,
  School,
  SchoolMember,
  SmsBootstrapPayload,
  Subject,
} from './types';
import { SchoolOnboardingGate, type LoginSchoolPreview } from './components/SchoolOnboardingGate';
import {
  ClassesView,
  DashboardView,
  SchoolsView,
  SubjectsView,
  TeachersAndUsersView,
} from './components/views/DashboardAndDirectoryViews';
import {
  CurriculumReviewView,
  CurriculumUploadView,
  PdfExtractionView,
} from './components/views/CurriculumViews';
import {
  BulkQuestionGeneratorView,
  QuestionBankView,
  QuestionGeneratorView,
} from './components/views/QuestionViews';
import {
  AiSettingsView,
  AnswerKeysAndSchemesView,
  AuditLogsView,
  ExaminationGeneratorView,
  ReportsView,
  SettingsView,
} from './components/views/ExamAndSystemViews';
import {
  PublicTranscriptView,
  PublicVerifyCertificateView,
  SchoolSetupWizardModal,
} from './components/sms/PublicVerificationAndPortalViews';
import {
  AttendanceAndQrView,
  BroadsheetScoresView,
  DomainsAndCommentsView,
  StudentsView,
} from './components/sms/AcademicOperationsViews';
import {
  StudentCbtAndCommsView,
  SupervisionView,
  TeacherProfileAndToolsView,
} from './components/sms/TeachingAndPortalViews';
import { JambCbtView } from './components/sms/JambCbtView';
import { SpellingMasterView } from './components/sms/SpellingMasterView';
import { DocumentsCenterView, SmsSettingsView, type SmsSettingsPanelId } from './components/sms/DocumentsAndSmsSettingsView';
import { SciencePracticalsLabView } from './components/sms/SciencePracticalsLabView';
import { SmsExecutiveDashboardView, type DashboardNavOptions } from './components/sms/SmsExecutiveDashboardView';
import { PostLoginWelcomeScreen } from './components/sms/PostLoginWelcomeScreen';
import { GcdssMisauCrestSvg } from './components/sms/GcdssBrandArtwork';

interface MenuItemConfig {
  id: MenuId;
  label: string;
  section: 'curriculum' | 'sms';
  icon: ComponentType<{ className?: string }>;
  roles: AppRole[];
  smsPerm?: string;
  hideForStudent?: boolean;
  allowStudent?: boolean;
}

interface SidebarNavEntry {
  key: string;
  label: string;
  menu: MenuId;
  icon: ComponentType<{ className?: string }>;
  opts?: DashboardNavOptions;
  isActiveCheck: boolean;
}

const ALL_MENU_ITEMS: MenuItemConfig[] = [
  // Unified School Operations Suite
  { id: 'dashboard', label: 'School Dashboard', section: 'sms', icon: LayoutDashboard, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], hideForStudent: true },
  { id: 'my_profile', label: 'My Profile & Lesson Studio', section: 'sms', icon: UserCheck, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], allowStudent: true },
  { id: 'students', label: 'Students Directory', section: 'sms', icon: Users, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], smsPerm: 'students', hideForStudent: true },
  { id: 'scores', label: 'Broadsheet Scores', section: 'sms', icon: FileSpreadsheet, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], smsPerm: 'scores', hideForStudent: true },
  { id: 'domains', label: 'Domains & Comments', section: 'sms', icon: CheckSquare, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], smsPerm: 'domains', hideForStudent: true },
  { id: 'attendance', label: 'Attendance & QR Scans', section: 'sms', icon: CalendarCheck, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], smsPerm: 'attend', hideForStudent: true },
  { id: 'cbt_portal', label: 'Class CBT Portal', section: 'sms', icon: ClipboardList, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], allowStudent: true },
  { id: 'discussion_board', label: 'Discussion Board', section: 'sms', icon: MessageSquare, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], allowStudent: true },
  { id: 'messages', label: 'Messages', section: 'sms', icon: Send, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], allowStudent: true },
  { id: 'jamb_cbt', label: 'JAMB UTME CBT', section: 'sms', icon: GraduationCap, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], allowStudent: true },
  { id: 'spelling_master', label: 'Spelling Master', section: 'sms', icon: Award, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], allowStudent: true },
  { id: 'science_practicals', label: 'Science Lab & Microscope', section: 'sms', icon: Microscope, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], allowStudent: true },
  { id: 'supervision', label: 'Academic Supervision', section: 'sms', icon: Eye, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], smsPerm: 'supervise', hideForStudent: true },
  { id: 'documents_center', label: 'Documents & Reports', section: 'sms', icon: FileText, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], allowStudent: true },
  { id: 'sms_settings', label: 'School Admin & Billing', section: 'sms', icon: Settings, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN'], smsPerm: 'settings', hideForStudent: true },

  // Curriculum & AI Examination Suite
  { id: 'curriculum_upload', label: 'Curriculum PDF Upload', section: 'curriculum', icon: FileUp, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'pdf_extraction', label: 'PDF Extraction', section: 'curriculum', icon: ScanText, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'curriculum_review', label: 'Curriculum Review', section: 'curriculum', icon: CheckSquare, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'question_generator', label: 'Question Generator', section: 'curriculum', icon: Sparkles, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'bulk_question_generator', label: 'Bulk Question Generator', section: 'curriculum', icon: Layers, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'question_bank', label: 'Question Bank', section: 'curriculum', icon: Database, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], hideForStudent: true },
  { id: 'exam_generator', label: 'Examination Generator', section: 'curriculum', icon: FileCheck2, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'answer_keys', label: 'Answer Keys', section: 'curriculum', icon: KeyRound, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'marking_schemes', label: 'Marking Schemes', section: 'curriculum', icon: ClipboardList, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'reports', label: 'Exam Analytics', section: 'curriculum', icon: BarChart3, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER'], hideForStudent: true },
  { id: 'ai_settings', label: 'AI Settings', section: 'curriculum', icon: Sliders, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN'], hideForStudent: true },
  { id: 'schools', label: 'Schools Directory', section: 'curriculum', icon: Building2, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN'], hideForStudent: true },
  { id: 'teachers', label: 'Teachers', section: 'curriculum', icon: GraduationCap, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN'], hideForStudent: true },
  { id: 'classes', label: 'Classes', section: 'curriculum', icon: Layers, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], hideForStudent: true },
  { id: 'subjects', label: 'Subjects', section: 'curriculum', icon: BookOpen, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], hideForStudent: true },
  { id: 'user_management', label: 'User Management', section: 'curriculum', icon: Users, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN'], hideForStudent: true },
  { id: 'audit_logs', label: 'Audit Logs', section: 'curriculum', icon: Activity, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN'], hideForStudent: true },
  { id: 'settings', label: 'Exam Suite Settings', section: 'curriculum', icon: Settings, roles: ['SUPER_ADMIN', 'SCHOOL_ADMIN', 'TEACHER', 'VIEWER'], hideForStudent: true },
];

export default function App() {
  // Check public routes (?verify=... or ?transcript=...)
  const [publicRoute, setPublicRoute] = useState<{ kind: 'verify' | 'transcript'; param: string } | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const verify = params.get('verify');
    if (verify !== null) return { kind: 'verify', param: verify };
    const transcript = params.get('transcript');
    if (transcript) return { kind: 'transcript', param: transcript };
    return null;
  });

  const [darkMode, setDarkMode] = useState(() => {
    try {
      return localStorage.getItem('scholasticaq_dark_mode') === '1';
    } catch {
      return false;
    }
  });
  const [wizardOpen, setWizardOpen] = useState(false);
  const [profileDropdownOpen, setProfileDropdownOpen] = useState(false);
  const [themeCustomizerOpen, setThemeCustomizerOpen] = useState(false);
  const [activeCustomColor, setActiveCustomColor] = useState('#005B40');

  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null | undefined>(undefined);
  const [portalTokenPresent, setPortalTokenPresent] = useState<boolean>(() => Boolean(getPortalToken()));
  const [userProfile, setUserProfile] = useState<AuthUserProfile | null>(null);
  const [schools, setSchools] = useState<School[]>([]);
  const [activeSchool, setActiveSchool] = useState<School | null>(null);
  const [loadingContext, setLoadingContext] = useState(true);
  const [activeMenu, setActiveMenu] = useState<MenuId>('dashboard');
  const [teacherSubTab, setTeacherSubTab] = useState<'profile' | 'subjects' | 'scheme' | 'plans' | 'ai_qs' | 'cbt' | undefined>(undefined);
  const [smsPanel, setSmsPanel] = useState<SmsSettingsPanelId | undefined>(undefined);
  const [attendanceTab, setAttendanceTab] = useState<'manual' | 'voice' | 'barcode' | undefined>(undefined);
  const [docCenterTab, setDocCenterTab] = useState<
    | 'report'
    | 'class_reports'
    | 'broadsheet'
    | 'receipt'
    | 'admission'
    | 'idcard'
    | 'transcript'
    | 'letter'
    | 'whatsapp_broadcast'
    | undefined
  >(undefined);
  const [scienceLabTab, setScienceLabTab] = useState<'tutorials' | 'microscope' | 'projector' | undefined>(undefined);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const [moreModulesOpen, setMoreModulesOpen] = useState(false);
  const [notifDropdownOpen, setNotifDropdownOpen] = useState(false);
  const [recentNotifications, setRecentNotifications] = useState<
    Array<{ id: number; action: string; entityType: string; createdAt: string }>
  >([]);
  const [contextError, setContextError] = useState<string | null>(null);
  const [showPostLoginWelcome, setShowPostLoginWelcome] = useState(false);
  const [loginSchoolPreview, setLoginSchoolPreview] = useState<LoginSchoolPreview | null>(null);
  const wasUnauthenticatedRef = useRef(false);

  // Active school data stores
  const [classes, setClasses] = useState<ClassLevel[]>([]);
  const [sessions, setSessions] = useState<AcademicSession[]>([]);
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [documents, setDocuments] = useState<CurriculumDocument[]>([]);
  const [nerdcAssetAvailable, setNerdcAssetAvailable] = useState(false);
  const [extractionJobs, setExtractionJobs] = useState<ExtractionJob[]>([]);
  const [members, setMembers] = useState<SchoolMember[]>([]);
  const [overview, setOverview] = useState<ReportOverview | null>(null);
  const [smsBoot, setSmsBoot] = useState<SmsBootstrapPayload | null>(null);

  const { dialog, toasts, notify, showConfirm, closeDialog, setToasts } = useAppFeedback();

  useEffect(() => {
    document.documentElement.classList.toggle('dark', darkMode);
    try {
      localStorage.setItem('scholasticaq_dark_mode', darkMode ? '1' : '0');
    } catch {
      // ignore
    }
  }, [darkMode]);

  useEffect(() => {
    let savedUserTheme = '';
    if (userProfile?.id) {
      try {
        savedUserTheme = localStorage.getItem(`scholasticaq_user_theme_${userProfile.id}`) || '';
      } catch {
        // ignore
      }
    }
    if (savedUserTheme) {
      setActiveCustomColor(savedUserTheme);
    } else if (activeSchool?.smsProfile?.color) {
      setActiveCustomColor(activeSchool.smsProfile.color);
    } else {
      setActiveCustomColor('#005B40');
    }
  }, [userProfile?.id, activeSchool?.smsProfile?.color]);

  useEffect(() => {
    if (!activeSchool || activeSchool.approvalStatus !== 'approved' || userProfile?.studentId) return;
    let active = true;
    authFetch('/api/audit-logs', { headers: { 'x-school-id': String(activeSchool.id) } })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { logs?: Array<{ id: number; action: string; entityType: string; createdAt: string }> } | null) => {
        if (active && data?.logs) {
          setRecentNotifications(data.logs.slice(0, 6));
        }
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [activeSchool, userProfile?.studentId]);

  useEffect(() => {
    const unsubFb = onAuthStateChanged(auth, (fbUser) => {
      setFirebaseUser(fbUser);
      if (!fbUser && !getPortalToken()) {
        wasUnauthenticatedRef.current = true;
        setShowPostLoginWelcome(false);
        setLoginSchoolPreview(null);
        setUserProfile(null);
        setSchools([]);
        setActiveSchool(null);
        setSmsBoot(null);
        setLoadingContext(false);
      } else if (fbUser && wasUnauthenticatedRef.current) {
        wasUnauthenticatedRef.current = false;
        setShowPostLoginWelcome(true);
      }
    });
    const unsubPortal = subscribePortalAuth(() => {
      const hasTok = Boolean(getPortalToken());
      setPortalTokenPresent(hasTok);
      if (!hasTok && !auth.currentUser) {
        wasUnauthenticatedRef.current = true;
        setShowPostLoginWelcome(false);
        setLoginSchoolPreview(null);
        setUserProfile(null);
        setSchools([]);
        setActiveSchool(null);
        setSmsBoot(null);
        setLoadingContext(false);
      } else if (hasTok && wasUnauthenticatedRef.current) {
        wasUnauthenticatedRef.current = false;
        setShowPostLoginWelcome(true);
      }
    });
    return () => {
      unsubFb();
      unsubPortal();
    };
  }, []);

  const loadContext = useCallback(async () => {
    if (!auth.currentUser && !getPortalToken()) return;
    setLoadingContext(true);
    setContextError(null);
    try {
      const res = await authFetch('/api/me');
      if (!res.ok) throw new Error('Failed to load profile');
      const data = (await res.json()) as {
        user: AuthUserProfile;
        schools: School[];
        activeSchool: School | null;
      };
      setUserProfile(data.user);
      setSchools(data.schools);
      setActiveSchool(data.activeSchool);
      if (data.user.studentId) {
        setActiveMenu((curr) => (curr === 'dashboard' ? 'my_profile' : curr));
      }
    } catch (err) {
      setContextError(err instanceof Error ? err.message : 'Unable to connect to server. Please retry.');
    } finally {
      setLoadingContext(false);
    }
  }, []);

  useEffect(() => {
    if (firebaseUser || portalTokenPresent) {
      void loadContext();
    }
  }, [firebaseUser, portalTokenPresent, loadContext]);

  const loadSmsBootstrap = useCallback(async (schoolId: number) => {
    try {
      const res = await authFetch('/api/sms/bootstrap', { headers: { 'x-school-id': String(schoolId) } });
      if (res.ok) {
        const d = (await res.json()) as SmsBootstrapPayload;
        setSmsBoot(d);
        if (d.classes) setClasses(d.classes);
        if (d.subjects) setSubjects(d.subjects);
        if (d.sessions) setSessions(d.sessions);
      }
    } catch {
      // handled alongside context
    }
  }, []);

  const loadSchoolData = useCallback(
    async (schoolId: number, role: AppRole, isStudent: boolean) => {
      try {
        const hdrs = { 'x-school-id': String(schoolId) };
        const bootPromise = loadSmsBootstrap(schoolId);
        if (isStudent) {
          await bootPromise;
          return;
        }
        const results = await Promise.allSettled([
          authFetch('/api/classes', { headers: hdrs }),
          authFetch('/api/sessions', { headers: hdrs }),
          authFetch('/api/subjects', { headers: hdrs }),
          authFetch('/api/curriculum/documents', { headers: hdrs }),
          authFetch('/api/curriculum/extraction-jobs', { headers: hdrs }),
          authFetch('/api/reports/overview', { headers: hdrs }),
          role === 'SUPER_ADMIN' || role === 'SCHOOL_ADMIN'
            ? authFetch('/api/users', { headers: hdrs })
            : Promise.resolve(null),
          bootPromise,
        ]);

        const clsRes = results[0].status === 'fulfilled' ? results[0].value : null;
        const sesRes = results[1].status === 'fulfilled' ? results[1].value : null;
        const subRes = results[2].status === 'fulfilled' ? results[2].value : null;
        const docRes = results[3].status === 'fulfilled' ? results[3].value : null;
        const jobRes = results[4].status === 'fulfilled' ? results[4].value : null;
        const repRes = results[5].status === 'fulfilled' ? results[5].value : null;
        const usrRes = results[6].status === 'fulfilled' ? results[6].value : null;

        if (clsRes && clsRes.ok) setClasses(((await clsRes.json()) as { classes?: ClassLevel[] }).classes ?? []);
        if (sesRes && sesRes.ok) setSessions(((await sesRes.json()) as { sessions?: AcademicSession[] }).sessions ?? []);
        if (subRes && subRes.ok) setSubjects(((await subRes.json()) as { subjects?: Subject[] }).subjects ?? []);
        if (docRes && docRes.ok) {
          const d = (await docRes.json()) as { documents?: CurriculumDocument[]; nerdcAssetAvailable?: boolean };
          setDocuments(d.documents ?? []);
          setNerdcAssetAvailable(Boolean(d.nerdcAssetAvailable));
        }
        if (jobRes && jobRes.ok) setExtractionJobs(((await jobRes.json()) as { jobs?: ExtractionJob[] }).jobs ?? []);
        if (repRes && repRes.ok) setOverview((await repRes.json()) as ReportOverview);
        if (usrRes && usrRes.ok) setMembers(((await usrRes.json()) as { members?: SchoolMember[] }).members ?? []);
      } catch (err) {
        setContextError(err instanceof Error ? err.message : 'Unable to refresh school data.');
      }
    },
    [loadSmsBootstrap],
  );

  useEffect(() => {
    if (activeSchool && activeSchool.approvalStatus === 'approved' && userProfile) {
      void loadSchoolData(activeSchool.id, userProfile.schoolRole, Boolean(userProfile.studentId));
    }
  }, [activeSchool, userProfile, loadSchoolData]);

  const brandColor = activeCustomColor || activeSchool?.smsProfile?.color || '#005B40';
  const brandDarkColor = useMemo(() => {
    const preset = APP_THEME_PRESETS.find((p) => p.primary.toLowerCase() === brandColor.toLowerCase());
    return preset ? preset.dark : darkenBrandHex(brandColor);
  }, [brandColor]);

  useEffect(() => {
    document.documentElement.style.setProperty('--brand-primary', brandColor);
    document.documentElement.style.setProperty('--brand-dark', brandDarkColor);
  }, [brandColor, brandDarkColor]);

  const handleSelectSchool = async (schoolId: number) => {
    try {
      await authFetch('/api/me/active-school', {
        method: 'POST',
        body: JSON.stringify({ schoolId }),
      });
      await loadContext();
    } catch (err) {
      setContextError(err instanceof Error ? err.message : 'Failed to switch school');
    }
  };

  // Compute role & navigation memos unconditionally before any early returns (Rules of Hooks)
  const role: AppRole = userProfile?.schoolRole ?? 'VIEWER';
  const isStudent = Boolean(userProfile?.studentId);
  const isAdmin = role === 'SUPER_ADMIN' || userProfile?.smsRole === 'Administrator';

  const authorizedMenu = useMemo(() => {
    const perms = new Set(userProfile?.permissions ?? []);
    return ALL_MENU_ITEMS.filter((m) => {
      if (isStudent) return Boolean(m.allowStudent);
      if (!m.roles.includes(role) && !isAdmin) return false;
      if (m.smsPerm && !isAdmin && perms.size > 0 && !perms.has(m.smsPerm)) return false;
      return true;
    });
  }, [userProfile?.permissions, isStudent, role, isAdmin]);

  const currentMenuObj = authorizedMenu.find((m) => m.id === activeMenu) ?? authorizedMenu[0];
  const currentMenuId = currentMenuObj?.id ?? (isStudent ? 'my_profile' : 'dashboard');

  const primarySidebarLinks: SidebarNavEntry[] = useMemo(() => {
    const hasMenu = (id: MenuId) => authorizedMenu.some((m) => m.id === id);
    const items: SidebarNavEntry[] = [];

    if (hasMenu('dashboard')) {
      items.push({
        key: 'dash',
        label: 'Dashboard',
        menu: 'dashboard',
        icon: LayoutDashboard,
        isActiveCheck: currentMenuId === 'dashboard',
      });
    }
    if (hasMenu('students')) {
      items.push({
        key: 'students',
        label: 'Students',
        menu: 'students',
        icon: Users,
        isActiveCheck: currentMenuId === 'students',
      });
    }
    if (hasMenu('teachers')) {
      items.push({
        key: 'teachers',
        label: 'Teachers',
        menu: 'teachers',
        icon: UserCheck,
        isActiveCheck: currentMenuId === 'teachers',
      });
    }
    if (hasMenu('classes')) {
      items.push({
        key: 'classes',
        label: 'Classes',
        menu: 'classes',
        icon: Layers,
        isActiveCheck: currentMenuId === 'classes',
      });
    }
    if (hasMenu('subjects')) {
      items.push({
        key: 'subjects',
        label: 'Subjects',
        menu: 'subjects',
        icon: BookOpen,
        isActiveCheck: currentMenuId === 'subjects',
      });
    }
    if (hasMenu('scores')) {
      items.push({
        key: 'scores',
        label: 'Results',
        menu: 'scores',
        icon: FileSpreadsheet,
        isActiveCheck: currentMenuId === 'scores',
      });
    }
    if (hasMenu('attendance')) {
      items.push({
        key: 'attendance',
        label: 'Attendance',
        menu: 'attendance',
        icon: CalendarCheck,
        opts: { attendanceTab: 'manual' },
        isActiveCheck: currentMenuId === 'attendance' && attendanceTab !== 'barcode',
      });
    }
    if (hasMenu('documents_center')) {
      items.push({
        key: 'reports_docs',
        label: 'Reports',
        menu: 'documents_center',
        icon: FileText,
        opts: { docType: 'report' },
        isActiveCheck: currentMenuId === 'documents_center' && docCenterTab !== 'receipt',
      });
    }
    if (hasMenu('exam_generator')) {
      items.push({
        key: 'exam_mgmt',
        label: 'Examination Management',
        menu: 'exam_generator',
        icon: FileCheck2,
        isActiveCheck: currentMenuId === 'exam_generator',
      });
    }
    if (hasMenu('question_bank')) {
      items.push({
        key: 'qbank',
        label: 'Question Bank',
        menu: 'question_bank',
        icon: Database,
        isActiveCheck: currentMenuId === 'question_bank',
      });
    }
    if (hasMenu('my_profile') && !isStudent) {
      items.push({
        key: 'lesson_plans',
        label: 'Lesson Plan & Note',
        menu: 'my_profile',
        icon: NotebookPen,
        opts: { teacherSubTab: 'plans' },
        isActiveCheck: currentMenuId === 'my_profile' && teacherSubTab === 'plans',
      });
    } else if (hasMenu('my_profile') && isStudent) {
      items.push({
        key: 'student_profile',
        label: 'My Student Profile',
        menu: 'my_profile',
        icon: UserCheck,
        isActiveCheck: currentMenuId === 'my_profile',
      });
    }
    if (hasMenu('science_practicals')) {
      items.push({
        key: 'science_lab',
        label: 'Science Laboratory',
        menu: 'science_practicals',
        icon: Sparkles,
        opts: { scienceTab: 'tutorials' },
        isActiveCheck: currentMenuId === 'science_practicals' && scienceLabTab !== 'microscope',
      });
      items.push({
        key: 'microscope',
        label: 'Microscope',
        menu: 'science_practicals',
        icon: Microscope,
        opts: { scienceTab: 'microscope' },
        isActiveCheck: currentMenuId === 'science_practicals' && scienceLabTab === 'microscope',
      });
    }
    if (hasMenu('attendance')) {
      items.push({
        key: 'qr_attendance',
        label: 'QR Attendance',
        menu: 'attendance',
        icon: QrCode,
        opts: { attendanceTab: 'barcode' },
        isActiveCheck: currentMenuId === 'attendance' && attendanceTab === 'barcode',
      });
    }
    if (hasMenu('sms_settings')) {
      items.push({
        key: 'fees',
        label: 'School Fees',
        menu: 'sms_settings',
        icon: CreditCard,
        opts: { smsPanel: 'fees' },
        isActiveCheck: currentMenuId === 'sms_settings' && smsPanel === 'fees',
      });
      items.push({
        key: 'school_info',
        label: 'School Information',
        menu: 'sms_settings',
        icon: Building2,
        opts: { smsPanel: 'profile' },
        isActiveCheck: currentMenuId === 'sms_settings' && smsPanel === 'profile',
      });
      items.push({
        key: 'settings_main',
        label: 'Settings',
        menu: 'sms_settings',
        icon: Settings,
        opts: { smsPanel: 'branding' },
        isActiveCheck: currentMenuId === 'sms_settings' && smsPanel !== 'fees' && smsPanel !== 'profile',
      });
    } else if (hasMenu('documents_center')) {
      items.push({
        key: 'fees_receipt',
        label: 'School Fees',
        menu: 'documents_center',
        icon: CreditCard,
        opts: { docType: 'receipt' },
        isActiveCheck: currentMenuId === 'documents_center' && docCenterTab === 'receipt',
      });
      if (hasMenu('settings')) {
        items.push({
          key: 'settings_basic',
          label: 'Settings',
          menu: 'settings',
          icon: Settings,
          isActiveCheck: currentMenuId === 'settings',
        });
      }
    }
    return items;
  }, [authorizedMenu, currentMenuId, attendanceTab, docCenterTab, teacherSubTab, scienceLabTab, smsPanel, isStudent]);

  const primaryMenuIdsCovered = useMemo(
    () => new Set(primarySidebarLinks.map((p) => p.menu)),
    [primarySidebarLinks],
  );
  const secondarySidebarLinks = useMemo(
    () => authorizedMenu.filter((m) => !primaryMenuIdsCovered.has(m.id) || (m.id === 'my_profile' && !isStudent)),
    [authorizedMenu, primaryMenuIdsCovered, isStudent],
  );

  // Public Certificate / Transcript standalone routes
  if (publicRoute?.kind === 'verify') {
    return (
      <PublicVerifyCertificateView
        initialCertNo={publicRoute.param}
        onExit={() => {
          setPublicRoute(null);
          window.history.replaceState({}, '', window.location.pathname);
        }}
      />
    );
  }
  if (publicRoute?.kind === 'transcript') {
    return (
      <PublicTranscriptView
        token={publicRoute.param}
        onExit={() => {
          setPublicRoute(null);
          window.history.replaceState({}, '', window.location.pathname);
        }}
      />
    );
  }

  const isAuthenticated = Boolean(firebaseUser) || portalTokenPresent;

  if (firebaseUser === undefined && !portalTokenPresent) {
    return (
      <div className="min-h-screen bg-[#f4f7f5] flex flex-col items-center justify-center gap-3 text-slate-600 text-sm">
        <Loader2 className="w-6 h-6 animate-spin text-[#1b6b44]" />
        <span>Loading school workspace...</span>
      </div>
    );
  }

  if (isAuthenticated && loadingContext && !userProfile) {
    return (
      <div className="min-h-screen bg-[#123d28] text-white flex flex-col items-center justify-center gap-4 p-6">
        {loginSchoolPreview?.logoUrl ? (
          <div
            className="w-24 h-24 rounded-2xl bg-white p-2 flex items-center justify-center shadow-lg border-2"
            style={{ borderColor: loginSchoolPreview.color || '#1b6b44' }}
          >
            <img
              src={loginSchoolPreview.logoUrl}
              alt={loginSchoolPreview.name}
              referrerPolicy="no-referrer"
              className="w-full h-full object-contain"
            />
          </div>
        ) : (
          <div className="w-24 h-24 rounded-2xl bg-[#1b6b44] border border-emerald-300/40 flex items-center justify-center shadow-lg">
            <GraduationCap className="w-12 h-12 text-white" />
          </div>
        )}
        {loginSchoolPreview?.name && (
          <p className="text-lg font-bold font-display text-white text-center">{loginSchoolPreview.name}</p>
        )}
        <div className="flex items-center gap-2 text-xs text-emerald-200">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Opening school workspace...</span>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    wasUnauthenticatedRef.current = true;
    return (
      <SchoolOnboardingGate
        mode="unauthenticated"
        onRefreshContext={loadContext}
        onOpenVerify={() => setPublicRoute({ kind: 'verify', param: '' })}
        onSignedIn={(preview) => {
          wasUnauthenticatedRef.current = false;
          if (preview) setLoginSchoolPreview(preview);
          setShowPostLoginWelcome(true);
        }}
      />
    );
  }

  if (!userProfile && contextError) {
    return (
      <div className="min-h-screen bg-[#f4f7f5] flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-white border border-slate-200 rounded-xl p-6 space-y-4 text-center">
          <h2 className="text-lg font-bold text-[#123d28]">Connection Interrupted</h2>
          <p className="text-xs text-red-600 bg-red-50 border border-red-200 rounded-lg p-3">{contextError}</p>
          <div className="flex items-center justify-center gap-3">
            <button
              type="button"
              onClick={() => void loadContext()}
              className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white text-xs font-semibold cursor-pointer"
            >
              Retry Connection
            </button>
            <button
              type="button"
              onClick={() => void logOut()}
              className="px-4 py-2 rounded-lg border border-slate-300 text-slate-700 text-xs font-medium cursor-pointer"
            >
              Sign Out
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeSchool) {
    return <SchoolOnboardingGate mode="needs_school" user={userProfile} onRefreshContext={loadContext} />;
  }

  if (activeSchool.approvalStatus !== 'approved' && userProfile?.globalRole !== 'SUPER_ADMIN') {
    return (
      <SchoolOnboardingGate
        mode="pending_approval"
        user={userProfile}
        pendingSchool={activeSchool}
        onRefreshContext={loadContext}
      />
    );
  }

  if (showPostLoginWelcome && userProfile) {
    return (
      <PostLoginWelcomeScreen
        school={activeSchool}
        user={userProfile}
        onContinue={() => setShowPostLoginWelcome(false)}
        onQuickOpen={(menu) => {
          setTeacherSubTab(undefined);
          setSmsPanel(undefined);
          setActiveMenu(menu);
          setShowPostLoginWelcome(false);
        }}
      />
    );
  }

  const navigateWithOptions = (menu: MenuId, opts?: DashboardNavOptions) => {
    setTeacherSubTab(opts?.teacherSubTab);
    setSmsPanel(opts?.smsPanel);
    setAttendanceTab(opts?.attendanceTab);
    const safeDocType =
      isStudent &&
      (opts?.docType === 'class_reports' ||
        opts?.docType === 'broadsheet' ||
        opts?.docType === 'whatsapp_broadcast')
        ? 'report'
        : opts?.docType;
    setDocCenterTab(safeDocType);
    setScienceLabTab(opts?.scienceTab);
    setActiveMenu(menu);
    setMobileNavOpen(false);
  };

  const canEditCurriculumOrBank = !isStudent && (role === 'SUPER_ADMIN' || role === 'SCHOOL_ADMIN' || role === 'TEACHER');
  const canApprove = !isStudent && (role === 'SUPER_ADMIN' || role === 'SCHOOL_ADMIN' || isAdmin);
  const isViewer = role === 'VIEWER';

  const refreshActiveSchoolData = async () => {
    if (activeSchool && userProfile) {
      await loadSchoolData(activeSchool.id, userProfile.schoolRole, Boolean(userProfile.studentId));
    }
  };

  const applyCustomTheme = async (opts: { primary?: string; darkMode?: boolean; saveSchoolDefault?: boolean }) => {
    if (typeof opts.darkMode === 'boolean') {
      setDarkMode(opts.darkMode);
    }
    if (opts.primary) {
      setActiveCustomColor(opts.primary);
      if (userProfile?.id) {
        try {
          localStorage.setItem(`scholasticaq_user_theme_${userProfile.id}`, opts.primary);
        } catch {
          // ignore
        }
      }
      if (opts.saveSchoolDefault && canApprove && activeSchool) {
        try {
          const res = await authFetch('/api/sms/profile', {
            method: 'PATCH',
            headers: { 'x-school-id': String(activeSchool.id) },
            body: JSON.stringify({ smsProfile: { color: opts.primary } }),
          });
          if (res.ok) {
            notify('Theme saved for your profile and school default.', 'success');
            await Promise.all([refreshActiveSchoolData(), loadContext()]);
            return;
          }
        } catch {
          // fallback notice below
        }
      }
      notify('Custom theme applied and saved to your profile.', 'success');
    }
  };

  const schoolMottoDisplay = activeSchool.smsProfile?.motto || 'IN SEARCH OF KNOWLEDGE';
  const isGcdssMisau =
    activeSchool.name.toUpperCase().includes('GOVERNMENT COMPREHENSIVE') ||
    activeSchool.name.toUpperCase().includes('MISAU');
  const topBarBrandLabel = isGcdssMisau
    ? 'GCDSS Misau School Management System'
    : `${activeSchool.name} School Management System`;
  const welcomeDisplayName =
    role === 'SCHOOL_ADMIN' || userProfile?.smsRole === 'Administrator'
      ? 'Admin'
      : userProfile?.displayName?.split(' ')[0] || 'User';

  return (
    <div
      className="min-h-screen bg-[#F3F7F5] dark:bg-[#0B1410] text-slate-900 dark:text-slate-100 flex overflow-x-hidden"
      style={{ '--brand-primary': brandColor, '--brand-dark': brandDarkColor } as CSSProperties}
    >
      <AppFeedbackHost
        dialog={dialog}
        toasts={toasts}
        onCloseDialog={closeDialog}
        onDismissToast={(id) => setToasts((prev) => prev.filter((t) => t.id !== id))}
      />

      {wizardOpen && (
        <SchoolSetupWizardModal
          onClose={() => setWizardOpen(false)}
          onCreated={async () => {
            await loadContext();
          }}
        />
      )}

      {mobileNavOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/50 lg:hidden"
          onClick={() => setMobileNavOpen(false)}
        />
      )}

      {/* A. LEFT SIDEBAR (Deep Forest Green with Gold Active Item matching Blueprint) */}
      <aside
        className={`no-print fixed lg:static inset-y-0 left-0 z-50 w-64 bg-gradient-to-b from-[#005B40] via-[#004A34] to-[#003525] text-white flex flex-col shrink-0 shadow-xl transition-all duration-200 ${
          mobileNavOpen ? 'translate-x-0' : '-translate-x-full lg:translate-x-0'
        } ${desktopSidebarCollapsed ? 'lg:hidden' : ''}`}
      >
        <div className="px-4 pt-4 pb-3.5 border-b border-white/10 text-center relative">
          <button
            type="button"
            onClick={() => setMobileNavOpen(false)}
            className="lg:hidden absolute right-3 top-3 p-1 text-emerald-200 hover:text-white cursor-pointer"
            aria-label="Close navigation"
          >
            <X className="w-5 h-5" />
          </button>

          <div className="flex justify-center mb-2">
            {activeSchool.logoUrl ? (
              <div className="w-20 h-20 rounded-full bg-white p-1.5 shadow-md border-2 border-[#FFC400] flex items-center justify-center overflow-hidden">
                <img
                  src={activeSchool.logoUrl}
                  alt={activeSchool.name}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <GcdssMisauCrestSvg
                className="w-20 h-20 drop-shadow-md"
                motto={schoolMottoDisplay}
                shortTitle={isGcdssMisau ? 'GCDSS MISAU' : activeSchool.registrationCode}
              />
            )}
          </div>

          <h2 className="text-xs font-extrabold uppercase tracking-wide leading-snug text-white">
            {activeSchool.name}
          </h2>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#FFC400] mt-1">
            {schoolMottoDisplay}
          </p>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-1">
          {primarySidebarLinks.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => navigateWithOptions(item.menu, item.opts)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] transition-all text-left cursor-pointer ${
                  item.isActiveCheck
                    ? 'bg-[#FFC400] text-[#0B261C] font-bold shadow-sm'
                    : 'text-emerald-50/90 hover:bg-white/10 hover:text-white font-medium'
                }`}
              >
                <Icon className={`w-4 h-4 shrink-0 ${item.isActiveCheck ? 'text-[#0B261C]' : 'text-emerald-200'}`} />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}

          {secondarySidebarLinks.length > 0 && (
            <div className="pt-2 mt-2 border-t border-white/10">
              <button
                type="button"
                onClick={() => setMoreModulesOpen((v) => !v)}
                className="w-full flex items-center justify-between px-3 py-2 rounded-lg text-[11px] font-semibold uppercase tracking-wider text-emerald-200/85 hover:text-white hover:bg-white/5 cursor-pointer"
              >
                <span>All Modules &amp; AI Studio</span>
                {moreModulesOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
              </button>
              {moreModulesOpen && (
                <div className="mt-1 space-y-0.5 pl-1">
                  {secondarySidebarLinks.map((item) => {
                    const Icon = item.icon;
                    const active = currentMenuId === item.id && !(item.id === 'my_profile' && teacherSubTab === 'plans');
                    return (
                      <button
                        key={`sec-${item.id}`}
                        type="button"
                        onClick={() => navigateWithOptions(item.id)}
                        className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-xs transition-colors text-left cursor-pointer ${
                          active
                            ? 'bg-[#FFC400] text-[#0B261C] font-bold'
                            : 'text-emerald-100/80 hover:bg-white/10 hover:text-white'
                        }`}
                      >
                        <Icon className="w-3.5 h-3.5 shrink-0" />
                        <span className="truncate">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          <div className="pt-2 mt-2 border-t border-white/10">
            <button
              type="button"
              onClick={() => void logOut()}
              className="w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-[13px] font-medium text-emerald-100/90 hover:bg-red-500/20 hover:text-white transition-colors text-left cursor-pointer"
            >
              <LogOut className="w-4 h-4 shrink-0 text-emerald-200" />
              <span>Logout</span>
            </button>
          </div>
        </nav>

        <div className="px-4 py-3 border-t border-white/10 text-center space-y-1">
          <p className="font-serif italic text-xs text-emerald-100/90">In Search of Knowledge</p>
          <div className="h-0.5 w-28 mx-auto rounded-full bg-gradient-to-r from-transparent via-[#FFC400] to-transparent" />
        </div>
      </aside>

      {/* Main Content Area */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* B. TOP NAVIGATION BAR */}
        <header className="no-print h-14 bg-gradient-to-r from-[#005B40] to-[#00734F] text-white px-3 sm:px-5 flex items-center justify-between gap-3 sticky top-0 z-30 shadow-sm">
          <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                if (window.innerWidth < 1024) {
                  setMobileNavOpen((v) => !v);
                } else {
                  setDesktopSidebarCollapsed((v) => !v);
                }
              }}
              className="p-2 rounded-lg hover:bg-white/15 text-white cursor-pointer shrink-0"
              title="Toggle Sidebar"
              aria-label="Toggle navigation sidebar"
            >
              <Menu className="w-5 h-5" />
            </button>
            {currentMenuId !== 'dashboard' && !isStudent && (
              <button
                type="button"
                onClick={() => navigateWithOptions('dashboard')}
                className="px-2.5 py-1.5 rounded-lg bg-white/10 hover:bg-white/20 text-xs font-semibold inline-flex items-center gap-1 text-white cursor-pointer shrink-0"
                title="Back to Dashboard"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Dashboard</span>
              </button>
            )}
            <span className="font-bold text-sm sm:text-base tracking-tight text-white truncate">
              {topBarBrandLabel}
            </span>
          </div>

          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {schools.length > 1 && !isStudent && (
              <select
                value={activeSchool.id}
                onChange={(e) => void handleSelectSchool(Number(e.target.value))}
                className="hidden md:block text-xs border border-white/25 rounded-lg px-2.5 py-1.5 bg-[#004A34] text-white max-w-[170px]"
              >
                {schools.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}

            <button
              type="button"
              onClick={() => setDarkMode((d) => !d)}
              className="p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
              title="Toggle Dark / Light Mode"
              aria-label="Toggle dark mode"
            >
              {darkMode ? <Sun className="w-4 h-4 text-[#FFC400]" /> : <Moon className="w-4 h-4" />}
            </button>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setProfileDropdownOpen(false);
                  setNotifDropdownOpen((v) => !v);
                }}
                className="relative p-2 rounded-lg bg-white/10 hover:bg-white/20 text-white cursor-pointer"
                title="Campus Notifications & Activities"
                aria-label="Notifications"
              >
                <Bell className="w-4 h-4" />
                {recentNotifications.length > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-red-600 text-[10px] font-bold font-mono tabular-nums text-white flex items-center justify-center">
                    {recentNotifications.length}
                  </span>
                )}
              </button>

              {notifDropdownOpen && (
                <div className="absolute right-0 mt-2 w-72 bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-xl shadow-xl py-2 z-50 text-xs text-slate-800 dark:text-slate-100">
                  <div className="px-4 py-2 border-b border-slate-100 dark:border-emerald-950 flex items-center justify-between">
                    <span className="font-bold">Recent Activity</span>
                    <button
                      type="button"
                      onClick={() => {
                        setNotifDropdownOpen(false);
                        navigateWithOptions('audit_logs');
                      }}
                      className="text-[#005B40] dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                    >
                      View All
                    </button>
                  </div>
                  <div className="max-h-60 overflow-y-auto divide-y divide-slate-100 dark:divide-emerald-950/60">
                    {recentNotifications.map((n) => (
                      <div key={n.id} className="px-4 py-2 space-y-0.5">
                        <p className="font-semibold truncate">{n.action.replace(/_/g, ' ')}</p>
                        <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                          {n.entityType} · {new Date(n.createdAt).toLocaleString()}
                        </p>
                      </div>
                    ))}
                    {recentNotifications.length === 0 && (
                      <p className="px-4 py-4 text-center text-slate-500">No recent notifications.</p>
                    )}
                  </div>
                </div>
              )}
            </div>

            <div className="relative">
              <button
                type="button"
                onClick={() => {
                  setNotifDropdownOpen(false);
                  setProfileDropdownOpen((v) => !v);
                }}
                className="flex items-center gap-2 py-1 px-2 rounded-lg hover:bg-white/15 cursor-pointer text-left"
              >
                <div className="w-8 h-8 rounded-full bg-white text-[#005B40] flex items-center justify-center font-extrabold text-xs uppercase shadow-xs">
                  {(userProfile?.displayName || userProfile?.email || 'AD').slice(0, 2)}
                </div>
                <div className="hidden sm:flex items-center gap-1.5 text-xs font-semibold text-white">
                  <span className="truncate max-w-[140px]">Welcome, {welcomeDisplayName}</span>
                  <ChevronDown className="w-3.5 h-3.5 opacity-80" />
                </div>
              </button>

              {profileDropdownOpen && (
                <div className="absolute right-0 mt-2 w-56 bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-xl shadow-xl py-1.5 z-50 text-xs">
                  <div className="px-4 py-2 border-b border-slate-100 dark:border-emerald-950">
                    <p className="font-bold text-slate-900 dark:text-white truncate">{userProfile?.displayName}</p>
                    <p className="text-[11px] text-slate-500 truncate">{userProfile?.email}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileDropdownOpen(false);
                      navigateWithOptions('my_profile', { teacherSubTab: 'profile' });
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-white/5 flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <UserCheck className="w-3.5 h-3.5 text-[#005B40] dark:text-emerald-400" /> Profile &amp; Voice Clone
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setProfileDropdownOpen(false);
                      setThemeCustomizerOpen(true);
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-slate-50 dark:hover:bg-white/5 flex items-center gap-2 text-slate-700 dark:text-slate-200 cursor-pointer"
                  >
                    <Sliders className="w-3.5 h-3.5 text-[#005B40] dark:text-emerald-400" /> Theme Customization
                  </button>
                  <div className="border-t border-slate-100 dark:border-emerald-950 my-1" />
                  <button
                    type="button"
                    onClick={() => {
                      setProfileDropdownOpen(false);
                      void logOut();
                    }}
                    className="w-full px-4 py-2 text-left hover:bg-red-50 dark:hover:bg-red-950/40 flex items-center gap-2 text-red-600 font-semibold cursor-pointer"
                  >
                    <LogOut className="w-3.5 h-3.5" /> Sign Out
                  </button>
                </div>
              )}
            </div>
          </div>
        </header>

        {themeCustomizerOpen && (
          <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4">
            <div className="bg-white dark:bg-neutral-900 border border-slate-200 dark:border-neutral-700 rounded-2xl max-w-lg w-full p-6 space-y-5 shadow-2xl">
              <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-3">
                <div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">Theme Customization</h3>
                  <p className="text-xs text-slate-500">Customize your portal theme palette, custom accent color, and light/dark appearance</p>
                </div>
                <button
                  type="button"
                  onClick={() => setThemeCustomizerOpen(false)}
                  className="p-1 rounded-lg text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="space-y-4 text-xs">
                <div className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-neutral-800 bg-slate-50 dark:bg-neutral-800/60">
                  <div>
                    <p className="font-semibold text-slate-900 dark:text-white">Display Mode</p>
                    <p className="text-[11px] text-slate-500">Switch between crisp Light and Dark interface modes</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setDarkMode((d) => !d)}
                    className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-neutral-700 bg-white dark:bg-neutral-900 font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                  >
                    {darkMode ? <Sun className="w-3.5 h-3.5 text-amber-500" /> : <Moon className="w-3.5 h-3.5 text-slate-600" />}
                    {darkMode ? 'Light Mode' : 'Dark Mode'}
                  </button>
                </div>

                <div>
                  <p className="font-semibold text-slate-700 dark:text-slate-300 mb-2">Preset Color Themes</p>
                  <div className="grid grid-cols-2 gap-2.5">
                    {APP_THEME_PRESETS.map((t) => {
                      const isSelected = brandColor.toLowerCase() === t.primary.toLowerCase();
                      return (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => void applyCustomTheme({ primary: t.primary })}
                          className={`p-2.5 rounded-xl border text-left space-y-1.5 cursor-pointer transition-all ${
                            isSelected
                              ? 'border-[#1b6b44] ring-2 ring-[#1b6b44]/20 bg-emerald-50/40 dark:bg-emerald-950/20'
                              : 'border-slate-200 dark:border-neutral-700 hover:border-slate-400 bg-slate-50 dark:bg-neutral-800'
                          }`}
                        >
                          <div className="flex gap-1.5 h-5 rounded overflow-hidden">
                            <div className="flex-1" style={{ backgroundColor: t.primary }} />
                            <div className="w-8" style={{ backgroundColor: t.dark }} />
                          </div>
                          <p className="font-bold text-slate-900 dark:text-white">{t.name}</p>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <p className="font-semibold text-slate-700 dark:text-slate-300 mb-1.5">Custom Brand Accent Color</p>
                  <div className="flex items-center gap-2.5">
                    <input
                      type="color"
                      value={activeCustomColor}
                      onChange={(e) => setActiveCustomColor(e.target.value)}
                      className="w-11 h-9 rounded border border-slate-300 dark:border-neutral-700 cursor-pointer bg-transparent"
                    />
                    <input
                      value={activeCustomColor}
                      onChange={(e) => setActiveCustomColor(e.target.value)}
                      className="flex-1 px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                    />
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap justify-end gap-2.5 pt-3 border-t border-slate-200 dark:border-neutral-800">
                <button
                  type="button"
                  onClick={async () => {
                    await applyCustomTheme({ primary: activeCustomColor });
                    setThemeCustomizerOpen(false);
                  }}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 font-semibold cursor-pointer text-xs"
                >
                  Save My Theme
                </button>
                {canApprove && (
                  <button
                    type="button"
                    onClick={async () => {
                      await applyCustomTheme({ primary: activeCustomColor, saveSchoolDefault: true });
                      setThemeCustomizerOpen(false);
                    }}
                    className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white font-semibold cursor-pointer text-xs"
                  >
                    Save as School Default
                  </button>
                )}
              </div>
            </div>
          </div>
        )}

        <main className="flex-1 p-4 lg:p-6 max-w-7xl w-full mx-auto">
          {contextError && (
            <div className="no-print mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700 flex items-center justify-between gap-3">
              <span>{contextError}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => void refreshActiveSchoolData()}
                  className="px-2.5 py-1 rounded bg-red-600 text-white font-semibold cursor-pointer"
                >
                  Retry
                </button>
                <button
                  type="button"
                  onClick={() => setContextError(null)}
                  className="px-2 py-1 rounded border border-red-200 text-red-700 cursor-pointer"
                >
                  Dismiss
                </button>
              </div>
            </div>
          )}

          {/* Unified School Management System Dashboard & AI Assessment Views */}
          {currentMenuId === 'dashboard' &&
            (smsBoot && userProfile ? (
              <SmsExecutiveDashboardView
                schoolId={activeSchool.id}
                boot={smsBoot}
                user={userProfile}
                onNavigate={navigateWithOptions}
                onOpenLessonGenerator={() => navigateWithOptions('my_profile', { teacherSubTab: 'plans' })}
                onOpenSubscription={() => navigateWithOptions('sms_settings', { smsPanel: 'subscription' })}
              />
            ) : (
              <DashboardView school={activeSchool} overview={overview} onNavigate={setActiveMenu} />
            ))}
          {currentMenuId === 'schools' && userProfile && (
            <SchoolsView
              user={userProfile}
              schools={schools}
              activeSchoolId={activeSchool.id}
              onSelectSchool={handleSelectSchool}
              onRefresh={loadContext}
            />
          )}
          {currentMenuId === 'teachers' && (
            <TeachersAndUsersView
              mode="teachers"
              schoolId={activeSchool.id}
              members={members}
              classes={classes}
              subjects={subjects}
              onRefresh={refreshActiveSchoolData}
            />
          )}
          {currentMenuId === 'user_management' && (
            <TeachersAndUsersView
              mode="users"
              schoolId={activeSchool.id}
              members={members}
              classes={classes}
              subjects={subjects}
              onRefresh={refreshActiveSchoolData}
            />
          )}
          {currentMenuId === 'classes' && (
            <ClassesView
              schoolId={activeSchool.id}
              classes={classes}
              sessions={sessions}
              canEdit={canApprove}
              onRefresh={refreshActiveSchoolData}
            />
          )}
          {currentMenuId === 'subjects' && (
            <SubjectsView
              schoolId={activeSchool.id}
              subjects={subjects}
              canEdit={canApprove}
              onRefresh={refreshActiveSchoolData}
            />
          )}
          {currentMenuId === 'curriculum_upload' && (
            <CurriculumUploadView
              schoolId={activeSchool.id}
              documents={documents}
              nerdcAssetAvailable={nerdcAssetAvailable}
              onRefresh={refreshActiveSchoolData}
              onNavigate={setActiveMenu}
            />
          )}
          {currentMenuId === 'pdf_extraction' && (
            <PdfExtractionView
              schoolId={activeSchool.id}
              documents={documents}
              jobs={extractionJobs}
              onRefresh={refreshActiveSchoolData}
              onNavigate={setActiveMenu}
            />
          )}
          {currentMenuId === 'curriculum_review' && (
            <CurriculumReviewView
              schoolId={activeSchool.id}
              classes={classes}
              subjects={subjects}
              canApprove={canApprove}
              onSubjectsRefresh={refreshActiveSchoolData}
            />
          )}
          {currentMenuId === 'question_generator' && (
            <QuestionGeneratorView
              schoolId={activeSchool.id}
              classes={classes}
              subjects={subjects}
              canAutoApprove={canApprove}
              onNavigate={setActiveMenu}
            />
          )}
          {currentMenuId === 'bulk_question_generator' && (
            <BulkQuestionGeneratorView
              schoolId={activeSchool.id}
              classes={classes}
              subjects={subjects}
              onNavigate={setActiveMenu}
            />
          )}
          {currentMenuId === 'question_bank' && (
            <QuestionBankView
              schoolId={activeSchool.id}
              classes={classes}
              subjects={subjects}
              canEdit={canEditCurriculumOrBank}
              canApprove={canApprove}
              isViewer={isViewer}
            />
          )}
          {currentMenuId === 'exam_generator' && (
            <ExaminationGeneratorView
              school={activeSchool}
              classes={classes}
              subjects={subjects}
              canCreate={canEditCurriculumOrBank}
              onNavigate={setActiveMenu}
            />
          )}
          {currentMenuId === 'answer_keys' && (
            <AnswerKeysAndSchemesView schoolId={activeSchool.id} mode="answer_keys" />
          )}
          {currentMenuId === 'marking_schemes' && (
            <AnswerKeysAndSchemesView schoolId={activeSchool.id} mode="marking_schemes" />
          )}
          {currentMenuId === 'reports' && <ReportsView overview={overview} />}
          {currentMenuId === 'ai_settings' && (
            <AiSettingsView school={activeSchool} onSaved={loadContext} />
          )}
          {currentMenuId === 'audit_logs' && <AuditLogsView schoolId={activeSchool.id} />}
          {currentMenuId === 'settings' && (
            <SettingsView school={activeSchool} canEdit={canApprove} onSaved={loadContext} />
          )}

          {/* Integrated School Management System Views */}
          {smsBoot && userProfile && (
            <>
              {currentMenuId === 'students' && (
                <StudentsView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  notify={notify}
                  showConfirm={showConfirm}
                  onRefreshBoot={() => loadSmsBootstrap(activeSchool.id)}
                />
              )}
              {currentMenuId === 'scores' && (
                <BroadsheetScoresView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  notify={notify}
                  showConfirm={showConfirm}
                  onRefreshBoot={() => loadSmsBootstrap(activeSchool.id)}
                />
              )}
              {currentMenuId === 'domains' && (
                <DomainsAndCommentsView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  notify={notify}
                  showConfirm={showConfirm}
                />
              )}
              {currentMenuId === 'attendance' && (
                <AttendanceAndQrView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  notify={notify}
                  showConfirm={showConfirm}
                  initialTab={attendanceTab}
                  onRefreshBoot={() => loadSmsBootstrap(activeSchool.id)}
                  onNavigate={(menu) => navigateWithOptions(menu)}
                />
              )}
              {currentMenuId === 'my_profile' && (
                <TeacherProfileAndToolsView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  notify={notify}
                  showConfirm={showConfirm}
                  initialSubTab={teacherSubTab}
                  activeThemeColor={brandColor}
                  darkMode={darkMode}
                  canEditSchoolTheme={canApprove}
                  onUpdateTheme={applyCustomTheme}
                  onRefreshBoot={() => loadSmsBootstrap(activeSchool.id)}
                  onNavigate={(menu) => navigateWithOptions(menu)}
                />
              )}
              {(currentMenuId === 'cbt_portal' ||
                currentMenuId === 'discussion_board' ||
                currentMenuId === 'messages') && (
                <StudentCbtAndCommsView
                  mode={currentMenuId}
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  notify={notify}
                  showConfirm={showConfirm}
                />
              )}
              {currentMenuId === 'supervision' && (
                <SupervisionView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  notify={notify}
                  showConfirm={showConfirm}
                />
              )}
              {currentMenuId === 'jamb_cbt' && (
                <JambCbtView schoolId={activeSchool.id} user={userProfile} notify={notify} />
              )}
              {currentMenuId === 'spelling_master' && (
                <SpellingMasterView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  onRefreshBoot={() => loadSmsBootstrap(activeSchool.id)}
                  notify={notify}
                />
              )}
              {currentMenuId === 'science_practicals' && (
                <SciencePracticalsLabView
                  schoolId={activeSchool.id}
                  user={userProfile}
                  notify={notify}
                  showConfirm={showConfirm}
                  initialTab={scienceLabTab}
                />
              )}
              {currentMenuId === 'documents_center' && (
                <DocumentsCenterView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  onRefreshBoot={refreshActiveSchoolData}
                  onRefreshContext={loadContext}
                  onOpenWizard={() => setWizardOpen(true)}
                  notify={notify}
                  showConfirm={showConfirm}
                  initialDocType={docCenterTab}
                />
              )}
              {currentMenuId === 'sms_settings' && (
                <SmsSettingsView
                  schoolId={activeSchool.id}
                  boot={smsBoot}
                  user={userProfile}
                  onRefreshBoot={refreshActiveSchoolData}
                  onRefreshContext={loadContext}
                  onOpenWizard={() => setWizardOpen(true)}
                  notify={notify}
                  showConfirm={showConfirm}
                  initialPanel={smsPanel}
                />
              )}
            </>
          )}
        </main>
      </div>
    </div>
  );
}
