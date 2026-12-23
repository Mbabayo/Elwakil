import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  BarChart3,
  BookOpen,
  Building2,
  Calendar,
  CalendarCheck,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  CreditCard,
  Database,
  FileCheck2,
  FileSpreadsheet,
  GraduationCap,
  HardDriveDownload,
  Layers,
  Lock,
  Mail,
  MapPin,
  Megaphone,
  Microscope,
  NotebookPen,
  Printer,
  QrCode,
  RefreshCw,
  Settings,
  Shield,
  Sparkles,
  Star,
  Trophy,
  UserCheck,
  UserPlus,
  Users,
  Zap,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { formatMoney } from '../../lib/smsHelpers';
import type {
  AuthUserProfile,
  DashboardActivityItem,
  MenuId,
  SmsBootstrapPayload,
  SmsDashboardSummary,
} from '../../types';
import type { SmsSettingsPanelId } from './DocumentsAndSmsSettingsView';
import { GcdssCampusIllustration } from './GcdssBrandArtwork';

export interface DashboardNavOptions {
  docType?:
    | 'report'
    | 'class_reports'
    | 'broadsheet'
    | 'receipt'
    | 'admission'
    | 'idcard'
    | 'transcript'
    | 'letter'
    | 'whatsapp_broadcast';
  attendanceTab?: 'manual' | 'voice' | 'barcode';
  scienceTab?: 'tutorials' | 'microscope' | 'projector';
  smsPanel?: SmsSettingsPanelId;
  teacherSubTab?: 'profile' | 'subjects' | 'scheme' | 'plans' | 'ai_qs' | 'cbt';
}

interface SmsExecutiveDashboardProps {
  schoolId: number;
  boot: SmsBootstrapPayload;
  user: AuthUserProfile;
  onNavigate: (menu: MenuId, opts?: DashboardNavOptions) => void;
  onOpenLessonGenerator: () => void;
  onOpenSubscription: () => void;
}

const PLAN_LABELS: Record<string, string> = {
  trial: 'School Trial',
  starter: 'Starter Campus',
  professional: 'Professional Suite',
  enterprise: 'Enterprise Multi-Campus',
};

function formatActivityTimestamp(iso: string): string {
  const dt = new Date(iso);
  if (Number.isNaN(dt.getTime())) return 'Recent';
  const now = new Date();
  const timeStr = dt.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  const sameDay =
    dt.getFullYear() === now.getFullYear() &&
    dt.getMonth() === now.getMonth() &&
    dt.getDate() === now.getDate();
  if (sameDay) return `Today, ${timeStr}`;
  const yest = new Date(now);
  yest.setDate(now.getDate() - 1);
  const isYesterday =
    dt.getFullYear() === yest.getFullYear() &&
    dt.getMonth() === yest.getMonth() &&
    dt.getDate() === yest.getDate();
  if (isYesterday) return `Yesterday, ${timeStr}`;
  return `${dt.toLocaleDateString([], { month: 'short', day: 'numeric' })}, ${timeStr}`;
}

export function SmsExecutiveDashboardView({
  schoolId,
  boot,
  user,
  onNavigate,
  onOpenLessonGenerator,
  onOpenSubscription,
}: SmsExecutiveDashboardProps) {
  const [summary, setSummary] = useState<SmsDashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadSummary = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await authFetch('/api/sms/dashboard-summary', {
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Unable to load school dashboard summary');
      const data = (await res.json()) as SmsDashboardSummary;
      setSummary(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load dashboard metrics');
    } finally {
      setLoading(false);
    }
  }, [schoolId]);

  useEffect(() => {
    void loadSummary();
  }, [loadSummary]);

  const currency = boot.school.smsProfile?.currencySymbol || '₦';
  const sub = summary?.subscription || boot.subscription;
  const studentUsagePct =
    sub && sub.maxStudents > 0 && summary
      ? Math.min(100, Math.round((summary.studentsCount / sub.maxStudents) * 100))
      : 0;
  const activeTerm = boot.terms[0]?.name || 'First Term';
  const isStudent = Boolean(user.studentId);
  const canManageSettings =
    !isStudent &&
    (user.schoolRole === 'SUPER_ADMIN' ||
      user.schoolRole === 'SCHOOL_ADMIN' ||
      user.smsRole === 'Administrator');
  const perms = new Set(user.permissions ?? []);
  const canOpenTeachers = canManageSettings;
  const canOpenSettings = !isStudent && (canManageSettings || perms.has('settings'));

  // Split display title cleanly so the city/campus suffix ("MISAU") is highlighted in gold like the reference
  const schoolUpper = (boot.school.name || 'GOVERNMENT COMPREHENSIVE DAY SECONDARY SCHOOL MISAU').toUpperCase();
  const hasMisauSuffix = schoolUpper.endsWith(' MISAU');
  const titleMain = hasMisauSuffix ? schoolUpper.slice(0, -6) : schoolUpper;
  const titleHighlight = hasMisauSuffix ? 'MISAU' : '';

  const schoolMotto = boot.school.smsProfile?.motto || 'In Search of Knowledge';
  const schoolAddress = boot.school.address || 'Beti Road, Misau, Bauchi State, Nigeria';

  const quickActions: Array<{
    title: string;
    icon: typeof Users;
    gradient: string;
    onClick: () => void;
  }> = [
    {
      title: 'Manage Students',
      icon: Users,
      gradient: 'from-[#00A859] to-[#00743D]',
      onClick: () => onNavigate('students'),
    },
    {
      title: 'Manage Teachers',
      icon: UserCheck,
      gradient: 'from-[#1684FF] to-[#0055C4]',
      onClick: () => onNavigate(canOpenTeachers ? 'teachers' : 'my_profile'),
    },
    {
      title: 'Manage Classes',
      icon: GraduationCap,
      gradient: 'from-[#7B42F6] to-[#5220BA]',
      onClick: () => onNavigate('classes'),
    },
    {
      title: 'Add Subjects',
      icon: BookOpen,
      gradient: 'from-[#FFA000] to-[#DF7600]',
      onClick: () => onNavigate('subjects'),
    },
    {
      title: 'Generate Results',
      icon: ClipboardCheck,
      gradient: 'from-[#0EA5B7] to-[#057382]',
      onClick: () => onNavigate('scores'),
    },
    ...(!isStudent
      ? [
          {
            title: 'Print Broadsheet',
            icon: Printer,
            gradient: 'from-[#1D5EEB] to-[#0F3C9E]',
            onClick: () => onNavigate('documents_center', { docType: 'broadsheet' }),
          },
        ]
      : []),
  ];

  const primaryStats = [
    {
      label: 'Total Students',
      value: summary?.studentsCount ?? 0,
      icon: Users,
      bg: 'bg-[#E5F6EC] dark:bg-[#112A1E]',
      border: 'border-[#BDE8CE] dark:border-emerald-900/70',
      iconColor: 'text-[#005B40] dark:text-emerald-400',
      barColor: 'bg-[#00994D]',
      onClick: () => onNavigate('students'),
    },
    {
      label: 'Total Teachers',
      value: summary?.staffCount ?? 0,
      icon: UserCheck,
      bg: 'bg-[#EAF3FF] dark:bg-[#122236]',
      border: 'border-[#C6DEFE] dark:border-blue-900/70',
      iconColor: 'text-[#0D62CC] dark:text-blue-400',
      barColor: 'bg-[#0D6EE8]',
      onClick: () => onNavigate(canOpenTeachers ? 'teachers' : 'my_profile'),
    },
    {
      label: 'Total Classes',
      value: summary?.classesCount ?? boot.classes.length,
      icon: Building2,
      bg: 'bg-[#FFF5E2] dark:bg-[#2B200F]',
      border: 'border-[#FDE1AF] dark:border-amber-900/70',
      iconColor: 'text-[#D98200] dark:text-amber-400',
      barColor: 'bg-[#FFA000]',
      onClick: () => onNavigate('classes'),
    },
    {
      label: 'Total Subjects',
      value: summary?.subjectsCount ?? boot.subjects.length,
      icon: BookOpen,
      bg: 'bg-[#F2ECFE] dark:bg-[#211535]',
      border: 'border-[#DDD0FB] dark:border-purple-900/70',
      iconColor: 'text-[#5A2AC9] dark:text-purple-400',
      barColor: 'bg-[#6D38D6]',
      onClick: () => onNavigate('subjects'),
    },
  ];

  const secondaryStats = [
    {
      label: 'Registered Schools',
      value: summary?.registeredSchoolsCount ?? 1,
      sub: 'Platform registry',
      menu: (canManageSettings ? 'schools' : 'dashboard') as MenuId,
    },
    {
      label: 'Present Today',
      value: summary?.todayPresent ?? 0,
      sub: `${summary?.todayMarked ?? 0} total marked`,
      menu: 'attendance' as MenuId,
    },
    {
      label: 'Absent Today',
      value: summary?.todayAbsent ?? 0,
      sub: 'Attendance register',
      menu: 'attendance' as MenuId,
    },
    {
      label: 'Pending Results',
      value: summary?.pendingResults ?? 0,
      sub: 'Scores awaiting completion',
      menu: 'scores' as MenuId,
    },
  ];

  const systemFeatureTiles: Array<{
    label: string;
    icon: typeof Settings;
    bg: string;
    onClick: () => void;
  }> = [
    {
      label: 'Exam Management',
      icon: CheckCircle2,
      bg: 'from-[#16B857] to-[#0E8F41]',
      onClick: () => onNavigate('exam_generator'),
    },
    {
      label: 'Reports & Analytics',
      icon: BarChart3,
      bg: 'from-[#1E82F5] to-[#0C5AC0]',
      onClick: () => onNavigate('documents_center', { docType: 'report' }),
    },
    {
      label: 'QR Attendance',
      icon: QrCode,
      bg: 'from-[#7A42F4] to-[#5624BD]',
      onClick: () => onNavigate('attendance', { attendanceTab: 'barcode' }),
    },
    ...(!isStudent
      ? [
          {
            label: 'SMS Notifications',
            icon: Mail,
            bg: 'from-[#17A755] to-[#0D7D3D]',
            onClick: () => onNavigate('documents_center', { docType: 'whatsapp_broadcast' }),
          },
        ]
      : []),
    {
      label: 'Question Bank',
      icon: FileSpreadsheet,
      bg: 'from-[#FF9F1A] to-[#DC7300]',
      onClick: () => onNavigate('question_bank'),
    },
    {
      label: 'Settings',
      icon: Settings,
      bg: 'from-[#2277EC] to-[#1150B5]',
      onClick: () => onNavigate(canOpenSettings ? 'sms_settings' : 'settings', { smsPanel: 'profile' }),
    },
    {
      label: 'Security',
      icon: Shield,
      bg: 'from-[#129BA8] to-[#086D77]',
      onClick: () => onNavigate(canOpenSettings ? 'sms_settings' : 'audit_logs', { smsPanel: 'roles' }),
    },
    {
      label: 'Data Backup',
      icon: HardDriveDownload,
      bg: 'from-[#0D8A6B] to-[#075B46]',
      onClick: () => onNavigate(canOpenSettings ? 'sms_settings' : 'settings', { smsPanel: 'backup' }),
    },
  ];

  const getActivityIcon = (cat: DashboardActivityItem['category']) => {
    switch (cat) {
      case 'student':
        return { Icon: UserPlus, color: 'text-[#008F5A] bg-emerald-50 dark:bg-emerald-950/60' };
      case 'teacher':
        return { Icon: UserCheck, color: 'text-blue-600 bg-blue-50 dark:bg-blue-950/60' };
      case 'result':
        return { Icon: FileCheck2, color: 'text-indigo-600 bg-indigo-50 dark:bg-indigo-950/60' };
      case 'attendance':
        return { Icon: CalendarCheck, color: 'text-amber-600 bg-amber-50 dark:bg-amber-950/60' };
      case 'broadsheet':
        return { Icon: Printer, color: 'text-purple-600 bg-purple-50 dark:bg-purple-950/60' };
      case 'exam':
        return { Icon: ClipboardCheck, color: 'text-teal-600 bg-teal-50 dark:bg-teal-950/60' };
      default:
        return { Icon: Shield, color: 'text-slate-600 bg-slate-100 dark:bg-neutral-800' };
    }
  };

  return (
    <div className="space-y-5">
      {/* C. SCHOOL HERO BANNER */}
      <section className="relative rounded-2xl overflow-hidden bg-gradient-to-r from-[#005B40] via-[#006A4B] to-[#008F5A] text-white shadow-md grid lg:grid-cols-12 items-stretch">
        <div className="lg:col-span-7 p-5 sm:p-7 flex flex-col justify-center gap-3 relative z-10">
          <div className="flex items-stretch gap-3">
            <div className="w-1.5 rounded-full bg-[#FFC400] shrink-0" />
            <h1 className="text-xl sm:text-2xl xl:text-[28px] font-bold tracking-tight leading-snug font-display text-balance">
              {titleMain}
              {titleHighlight && (
                <>
                  {' '}
                  <span className="text-[#FFC400]">{titleHighlight}</span>
                </>
              )}
            </h1>
          </div>
          <p className="text-xs sm:text-sm text-emerald-50/90 leading-relaxed max-w-xl pl-4">
            Unified campus command center connecting student enrolment, broadsheet assessments, QR classroom
            attendance, Science Lab &amp; Microscope, and the AI-Powered Question Bank &amp; Examination System.
          </p>
          <div className="pl-4 pt-1 flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={onOpenLessonGenerator}
              className="px-3.5 py-2 rounded-lg bg-[#FFC400] hover:bg-[#eab308] text-[#0B291E] text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-transform hover:-translate-y-0.5 shadow-sm"
            >
              <NotebookPen className="w-3.5 h-3.5" /> Lesson Plan &amp; Note
            </button>
            <button
              type="button"
              onClick={() => onNavigate('science_practicals', { scienceTab: 'microscope' })}
              className="px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <Microscope className="w-3.5 h-3.5" /> Science Lab &amp; Microscope
            </button>
            <button
              type="button"
              onClick={() => onNavigate('attendance', { attendanceTab: 'voice' })}
              className="px-3.5 py-2 rounded-lg bg-white/15 hover:bg-white/25 border border-white/25 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap cursor-pointer transition-colors"
            >
              <CalendarCheck className="w-3.5 h-3.5" /> Audio Roll Call
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 min-h-[165px] sm:min-h-[195px] lg:min-h-full relative">
          <GcdssCampusIllustration
            campusImageUrl={boot.school.smsProfile?.campusImageUrl}
            schoolName={boot.school.name}
          />
        </div>
      </section>

      {error && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300 flex items-center justify-between gap-3">
          <span>{error}</span>
          <button
            type="button"
            onClick={() => void loadSummary()}
            className="px-3 py-1.5 rounded-lg bg-red-600 text-white font-semibold cursor-pointer shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* D. COLORFUL QUICK ACTION CARDS */}
      <section className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
        {quickActions.map((act) => {
          const Icon = act.icon;
          return (
            <button
              key={act.title}
              type="button"
              onClick={act.onClick}
              className={`bg-gradient-to-br ${act.gradient} text-white rounded-xl py-4 px-3 shadow-sm hover:shadow-md transition-all duration-150 hover:-translate-y-0.5 flex flex-col items-center justify-center gap-2 text-center cursor-pointer min-h-[104px]`}
            >
              <Icon className="w-7 h-7 opacity-95" />
              <span className="text-xs sm:text-[13px] font-bold leading-tight">{act.title}</span>
            </button>
          );
        })}
      </section>

      {/* E. PRIMARY + ADDITIONAL REAL-TIME STATISTICS CARDS */}
      <section className="space-y-3">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
          {primaryStats.map((st) => {
            const Icon = st.icon;
            return (
              <button
                key={st.label}
                type="button"
                onClick={st.onClick}
                className={`text-left ${st.bg} border ${st.border} rounded-xl p-4 pb-3 shadow-xs hover:shadow-md transition-all duration-150 hover:-translate-y-0.5 cursor-pointer flex flex-col justify-between gap-3`}
              >
                <div className="flex items-center gap-3.5">
                  <div className="w-12 h-12 rounded-xl bg-white/80 dark:bg-black/20 flex items-center justify-center shrink-0">
                    <Icon className={`w-7 h-7 ${st.iconColor}`} />
                  </div>
                  <div className="min-w-0">
                    <p className="text-2xl sm:text-3xl font-extrabold font-mono tabular-nums text-slate-900 dark:text-white leading-none">
                      {loading ? '...' : st.value.toLocaleString()}
                    </p>
                    <p className="text-xs sm:text-[13px] font-semibold text-slate-700 dark:text-slate-300 mt-1 truncate">
                      {st.label}
                    </p>
                  </div>
                </div>
                <div className="h-1.5 rounded-full bg-black/5 dark:bg-white/10 overflow-hidden">
                  <div className={`h-full rounded-full ${st.barColor}`} style={{ width: '78%' }} />
                </div>
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          {secondaryStats.map((item) => (
            <button
              key={item.label}
              type="button"
              onClick={() => onNavigate(item.menu)}
              className="text-left bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-xl px-4 py-3 hover:border-[#008F5A] transition-colors cursor-pointer flex items-center justify-between gap-3"
            >
              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500 dark:text-slate-400 truncate">{item.label}</p>
                <p className="text-xs text-slate-400 dark:text-slate-500 truncate">{item.sub}</p>
              </div>
              <span className="text-xl font-extrabold font-mono tabular-nums text-[#005B40] dark:text-emerald-400 shrink-0">
                {loading ? '...' : item.value.toLocaleString()}
              </span>
            </button>
          ))}
        </div>
      </section>

      {/* F, G, H, I: BLUEPRINT 3-COLUMN SECTION (RECENT ACTIVITIES · SYSTEM FEATURES · SCHOOL INFO & QUICK ACCESS) */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* F. RECENT ACTIVITIES */}
        <div className="lg:col-span-5 bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-2xl overflow-hidden shadow-xs">
          <div className="bg-[#005B40] text-white px-4 py-3 flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
              <Megaphone className="w-4 h-4 text-[#FFC400]" /> Recent Activities
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('audit_logs')}
              className="text-xs font-semibold text-emerald-100 hover:text-[#FFC400] inline-flex items-center gap-1 cursor-pointer whitespace-nowrap"
            >
              View All <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          <div className="divide-y divide-slate-100 dark:divide-emerald-950/70">
            {(summary?.recentActivities || []).map((act) => {
              const { Icon, color } = getActivityIcon(act.category);
              return (
                <button
                  key={act.id}
                  type="button"
                  onClick={() => onNavigate(act.menu)}
                  className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 hover:bg-slate-50 dark:hover:bg-white/5 transition-colors cursor-pointer"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <div className={`w-7 h-7 rounded-full flex items-center justify-center shrink-0 ${color}`}>
                      <Icon className="w-3.5 h-3.5" />
                    </div>
                    <div className="min-w-0">
                      <p className="text-xs sm:text-[13px] font-semibold text-slate-800 dark:text-slate-100 truncate">
                        {act.title}
                      </p>
                      {act.detail && (
                        <p className="text-[11px] text-slate-500 dark:text-slate-400 truncate">{act.detail}</p>
                      )}
                    </div>
                  </div>
                  <span className="text-[11px] font-mono tabular-nums text-slate-400 dark:text-slate-500 whitespace-nowrap shrink-0">
                    {formatActivityTimestamp(act.timestamp)}
                  </span>
                </button>
              );
            })}
            {!loading && (summary?.recentActivities?.length ?? 0) === 0 && (
              <div className="p-6 text-center text-xs text-slate-500 dark:text-slate-400 space-y-2">
                <p>No campus activity recorded yet for this session.</p>
                <button
                  type="button"
                  onClick={() => onNavigate('students')}
                  className="px-3 py-1.5 rounded-lg bg-[#005B40] text-white font-semibold cursor-pointer"
                >
                  Enroll First Student
                </button>
              </div>
            )}
          </div>
        </div>

        {/* G. SYSTEM FEATURES GRID */}
        <div className="lg:col-span-4 bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-2xl overflow-hidden shadow-xs">
          <div className="bg-[#005B40] text-white px-4 py-3 flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-bold flex items-center gap-2">
              <Star className="w-4 h-4 text-[#FFC400] fill-[#FFC400]" /> System Features
            </h2>
            <button
              type="button"
              onClick={() => void loadSummary()}
              className="p-1 rounded hover:bg-white/15 text-emerald-100 cursor-pointer"
              title="Refresh live counts"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>

          <div className="p-3.5 grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-2 xl:grid-cols-4 gap-2.5">
            {systemFeatureTiles.map((feat) => {
              const Icon = feat.icon;
              return (
                <button
                  key={feat.label}
                  type="button"
                  onClick={feat.onClick}
                  className="p-2.5 rounded-xl bg-[#F3F7F5] dark:bg-[#1A2B23] border border-slate-200/80 dark:border-emerald-900/50 hover:border-[#008F5A] transition-all hover:-translate-y-0.5 flex flex-col items-center text-center gap-2 cursor-pointer"
                >
                  <div
                    className={`w-11 h-11 rounded-xl bg-gradient-to-br ${feat.bg} text-white flex items-center justify-center shadow-xs`}
                  >
                    <Icon className="w-5 h-5" />
                  </div>
                  <span className="text-[11px] font-bold text-slate-800 dark:text-slate-100 leading-tight">
                    {feat.label}
                  </span>
                </button>
              );
            })}
          </div>

          <div className="px-4 pb-3.5 pt-1 flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 border-t border-slate-100 dark:border-emerald-950/60">
            <span className="font-mono tabular-nums">
              Fees Collected: <strong className="text-[#005B40] dark:text-emerald-400">{formatMoney(summary?.feesCollected ?? 0, currency)}</strong>
            </span>
            <button
              type="button"
              onClick={onOpenSubscription}
              className="font-semibold text-[#005B40] dark:text-emerald-400 hover:underline cursor-pointer"
            >
              {PLAN_LABELS[sub.plan] || sub.plan} ({studentUsagePct}%)
            </button>
          </div>
        </div>

        {/* H + I. SCHOOL INFORMATION PANEL + QUICK ACCESS + EXCELLENCE BANNER */}
        <div className="lg:col-span-3 space-y-4">
          <div className="bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-2xl overflow-hidden shadow-xs">
            <div className="bg-[#005B40] text-white px-4 py-3 flex items-center justify-between gap-2">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Building2 className="w-4 h-4 text-[#FFC400]" /> School Information
              </h2>
              {canOpenSettings && (
                <button
                  type="button"
                  onClick={() => onNavigate('sms_settings', { smsPanel: 'profile' })}
                  className="text-[11px] font-semibold text-emerald-100 hover:text-[#FFC400] underline cursor-pointer"
                >
                  Edit
                </button>
              )}
            </div>

            <div className="p-4 space-y-2.5 text-xs">
              <div className="flex items-start gap-2.5">
                <Building2 className="w-4 h-4 text-[#008F5A] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">School Name:</p>
                  <p className="font-bold text-[#005B40] dark:text-emerald-300 leading-snug">{boot.school.name}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <MapPin className="w-4 h-4 text-[#008F5A] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Address:</p>
                  <p className="font-semibold text-slate-800 dark:text-slate-200 leading-snug">{schoolAddress}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Trophy className="w-4 h-4 text-[#FFC400] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Motto:</p>
                  <p className="font-semibold text-slate-800 dark:text-slate-200">{schoolMotto}</p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Calendar className="w-4 h-4 text-[#008F5A] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Session:</p>
                  <p className="font-bold font-mono tabular-nums text-slate-900 dark:text-white">
                    {boot.school.currentSession}
                  </p>
                </div>
              </div>
              <div className="flex items-start gap-2.5">
                <Clock className="w-4 h-4 text-[#008F5A] shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <p className="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">Term:</p>
                  <p className="font-bold text-slate-900 dark:text-white">{activeTerm}</p>
                </div>
              </div>
            </div>
          </div>

          <div className="bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-2xl overflow-hidden shadow-xs">
            <div className="bg-[#005B40] text-white px-4 py-2.5">
              <h2 className="text-sm font-bold flex items-center gap-2">
                <Zap className="w-4 h-4 text-[#FFC400]" /> Quick Access
              </h2>
            </div>
            <div className="p-2.5 space-y-1 text-xs">
              <button
                type="button"
                onClick={() => onNavigate('cbt_portal')}
                className="w-full px-3 py-2 rounded-lg hover:bg-[#F3F7F5] dark:hover:bg-white/5 flex items-center justify-between text-left font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Users className="w-3.5 h-3.5 text-[#008F5A]" /> Student Portal
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('my_profile')}
                className="w-full px-3 py-2 rounded-lg hover:bg-[#F3F7F5] dark:hover:bg-white/5 flex items-center justify-between text-left font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <GraduationCap className="w-3.5 h-3.5 text-[#008F5A]" /> Teacher Portal
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate(canOpenSettings ? 'sms_settings' : 'documents_center')}
                className="w-full px-3 py-2 rounded-lg hover:bg-[#F3F7F5] dark:hover:bg-white/5 flex items-center justify-between text-left font-semibold text-slate-800 dark:text-slate-100 cursor-pointer"
              >
                <span className="flex items-center gap-2">
                  <Lock className="w-3.5 h-3.5 text-[#008F5A]" />
                  {canOpenSettings ? 'Admin Panel' : 'Report Cards & Docs'}
                </span>
                <ArrowRight className="w-3.5 h-3.5 text-slate-400" />
              </button>
            </div>
          </div>

          <div className="rounded-2xl bg-gradient-to-r from-[#004A34] to-[#00734F] text-white px-4 py-3.5 flex items-center gap-3 shadow-sm">
            <div className="w-10 h-10 rounded-xl bg-[#FFC400]/15 border border-[#FFC400]/40 flex items-center justify-center shrink-0">
              <Trophy className="w-5 h-5 text-[#FFC400]" />
            </div>
            <div className="min-w-0 leading-tight">
              <p className="text-xs font-extrabold tracking-wide text-[#FFC400]">ACADEMIC EXCELLENCE</p>
              <p className="text-xs font-bold text-white">IS OUR PRIORITY</p>
            </div>
          </div>
        </div>
      </section>

      {/* PRESERVED INTEGRATED AI WORKFLOWS & LIVE CLASS READINESS MATRIX */}
      <section className="grid lg:grid-cols-12 gap-5">
        <div className="lg:col-span-5 bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-2xl p-5 space-y-3 shadow-xs">
          <div className="flex items-center justify-between border-b border-slate-100 dark:border-emerald-950/70 pb-2.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">AI Exam, Science Lab &amp; CBT Suite</h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Direct shortcuts to AI Question Bank, Labs, Spelling Master &amp; JAMB CBT
              </p>
            </div>
            <CreditCard className="w-4 h-4 text-[#008F5A]" />
          </div>

          <div className="grid grid-cols-2 gap-2.5 text-xs">
            {[
              { label: 'AI Question Generator', sub: `${summary?.questionBankApproved ?? 0} approved Qs`, icon: Sparkles, onClick: () => onNavigate('question_generator') },
              { label: 'Curriculum PDF Upload', sub: `${summary?.curriculumTopicsApproved ?? 0} topics`, icon: Layers, onClick: () => onNavigate('curriculum_upload') },
              { label: 'Science Lab Tutorials', sub: `${summary?.practicalsCount ?? 5} practicals`, icon: Microscope, onClick: () => onNavigate('science_practicals', { scienceTab: 'tutorials' }) },
              { label: 'Digital Microscope', sub: `${summary?.specimensCount ?? 0} specimens`, icon: Microscope, onClick: () => onNavigate('science_practicals', { scienceTab: 'microscope' }) },
              { label: 'JAMB UTME CBT', sub: '400-score mock', icon: GraduationCap, onClick: () => onNavigate('jamb_cbt') },
              { label: 'Spelling Master', sub: 'Audio practice', icon: Database, onClick: () => onNavigate('spelling_master') },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.label}
                  type="button"
                  onClick={item.onClick}
                  className="p-3 rounded-xl border border-slate-200 dark:border-emerald-900/60 hover:border-[#008F5A] text-left space-y-0.5 cursor-pointer transition-colors"
                >
                  <div className="flex items-center gap-1.5 font-semibold text-slate-900 dark:text-white">
                    <Icon className="w-3.5 h-3.5 text-[#008F5A] shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </div>
                  <p className="text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400 truncate">
                    {item.sub}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        <div className="lg:col-span-7 bg-white dark:bg-[#14201A] border border-slate-200 dark:border-emerald-950 rounded-2xl p-5 space-y-3 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 dark:border-emerald-950/70 pb-2.5">
            <div>
              <h2 className="text-sm font-bold text-slate-900 dark:text-white">
                Class Structure, Enrolment &amp; Question Bank Readiness
              </h2>
              <p className="text-[11px] text-slate-500 dark:text-slate-400">
                Synchronized across Student Records, Broadsheets, Lesson Plans, and Exam Papers
              </p>
            </div>
            <button
              type="button"
              onClick={() => onNavigate('classes')}
              className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-emerald-900 text-xs font-semibold hover:bg-slate-50 dark:hover:bg-white/5 cursor-pointer whitespace-nowrap"
            >
              Manage Classes
            </button>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-emerald-950 text-left text-slate-500 dark:text-slate-400">
                  <th className="py-2 px-2.5 font-semibold">Class Level</th>
                  <th className="py-2 px-2.5 font-semibold">Arms</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Students</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Topics</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Questions</th>
                  <th className="py-2 px-2.5 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-emerald-950/60">
                {(summary?.classBreakdown || []).map((row) => (
                  <tr key={row.classId} className="hover:bg-slate-50/70 dark:hover:bg-white/5">
                    <td className="py-2 px-2.5 font-bold text-slate-900 dark:text-white">{row.className}</td>
                    <td className="py-2 px-2.5 font-mono text-slate-600 dark:text-slate-300">{row.arms}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums">{row.studentCount}</td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums text-[#008F5A] dark:text-emerald-400">
                      {row.approvedTopics}
                    </td>
                    <td className="py-2 px-2.5 text-right font-mono tabular-nums font-semibold">
                      {row.questionCount}
                    </td>
                    <td className="py-2 px-2.5 text-right">
                      <button
                        type="button"
                        onClick={() => onNavigate('question_generator')}
                        className="text-[#005B40] dark:text-emerald-400 font-semibold hover:underline cursor-pointer"
                      >
                        Generate Qs →
                      </button>
                    </td>
                  </tr>
                ))}
                {!loading && (summary?.classBreakdown?.length ?? 0) === 0 && (
                  <tr>
                    <td colSpan={6} className="py-6 text-center text-slate-500">
                      No classes configured yet. Open Manage Classes to add your first class.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      </section>
    </div>
  );
}
