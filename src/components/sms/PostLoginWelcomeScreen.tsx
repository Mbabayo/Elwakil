import {
  ArrowRight,
  BookOpen,
  ClipboardList,
  CreditCard,
  GraduationCap,
  Microscope,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import type { AuthUserProfile, MenuId, School } from '../../types';

interface PostLoginWelcomeScreenProps {
  school: School;
  user: AuthUserProfile;
  onContinue: () => void;
  onQuickOpen: (menu: MenuId) => void;
}

export function PostLoginWelcomeScreen({
  school,
  user,
  onContinue,
  onQuickOpen,
}: PostLoginWelcomeScreenProps) {
  const isStudent = Boolean(user.studentId);
  const isAdmin = user.schoolRole === 'SUPER_ADMIN' || user.schoolRole === 'SCHOOL_ADMIN' || user.smsRole === 'Administrator';
  const brandColor = school.smsProfile?.color || '#1b6b44';

  const welcomeModules = isStudent
    ? [
        {
          icon: ClipboardList,
          title: 'Class CBT & JAMB UTME Practice',
          desc: 'Take timed classroom CBT quizzes, practice 15 JAMB UTME subjects, and compete in Spelling Master challenges.',
          menu: 'cbt_portal' as MenuId,
        },
        {
          icon: Microscope,
          title: 'Science Practicals & Camera Microscope',
          desc: 'Watch Chemistry, Physics, Biology, Agriculture, and Computer practicals and inspect specimens using your device camera.',
          menu: 'science_practicals' as MenuId,
        },
        {
          icon: BookOpen,
          title: 'Report Cards, Transcripts & Messages',
          desc: 'View your terminal report cards, verified transcripts, class discussion board, and school announcements.',
          menu: 'documents_center' as MenuId,
        },
      ]
    : [
        {
          icon: ClipboardList,
          title: 'School Management & Broadsheets',
          desc: 'Operate student admissions, QR classroom check-ins, daily attendance, CA & exam broadsheets, affective domains, and report cards.',
          menu: 'students' as MenuId,
        },
        {
          icon: Sparkles,
          title: 'AI Question Bank & Lesson Studio',
          desc: 'Extract NERDC curriculum schemes, build approved Question Banks, auto-generate Teacher Lesson Plans & Student Notes, and print WAEC/BECE exams.',
          menu: 'question_bank' as MenuId,
        },
        {
          icon: Microscope,
          title: 'Science Lab, Microscope & CBT Portals',
          desc: 'Conduct video-guided science practicals with the live camera microscope alongside Class CBT, JAMB UTME CBT, and Spelling Master.',
          menu: 'science_practicals' as MenuId,
        },
        {
          icon: isAdmin ? CreditCard : ShieldCheck,
          title: isAdmin ? 'Campus Admin, Roles & Subscription' : 'Academic Supervision & Documents',
          desc: isAdmin
            ? 'Configure classes, fast bulk subject mappings, staff role permissions, fee schedules, and your school subscription plan.'
            : 'Review class broadsheets, issue official reports, and collaborate securely within your isolated school campus.',
          menu: (isAdmin ? 'sms_settings' : 'documents_center') as MenuId,
        },
      ];

  return (
    <div className="min-h-screen bg-[#123d28] text-white flex flex-col items-center justify-center p-6 md:p-10">
      <div className="max-w-4xl w-full space-y-7">
        {/* Immediate Centered School Logo & Welcome Message */}
        <div className="flex flex-col items-center text-center space-y-4">
          {school.logoUrl ? (
            <div
              className="w-24 h-24 rounded-2xl bg-white p-2 flex items-center justify-center shadow-lg border-2"
              style={{ borderColor: brandColor }}
            >
              <img
                src={school.logoUrl}
                alt={school.name}
                referrerPolicy="no-referrer"
                className="w-full h-full object-contain"
              />
            </div>
          ) : (
            <div
              className="w-24 h-24 rounded-2xl flex items-center justify-center shadow-lg border border-emerald-300/40"
              style={{ backgroundColor: brandColor }}
            >
              <GraduationCap className="w-12 h-12 text-white" />
            </div>
          )}

          <div className="space-y-1.5 max-w-2xl">
            <p className="text-xs font-mono text-emerald-300">
              {school.name} · {school.registrationCode} · Session {school.currentSession}
            </p>
            <h1 className="text-2xl sm:text-4xl font-bold font-display text-white">
              Welcome, {user.displayName || user.email}
            </h1>
            <p className="text-sm text-emerald-100/85">
              Signed in as <span className="font-semibold text-white">{user.smsRole || user.schoolRole}</span>
              {school.smsProfile?.motto ? ` · "${school.smsProfile.motto}"` : ''}
            </p>
          </div>
        </div>

        {/* Welcome Platform Messages Card Grid */}
        <div className="bg-white text-slate-900 rounded-xl border border-slate-200 p-6 md:p-7 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 pb-3">
            <div>
              <h2 className="text-base font-bold text-[#123d28]">School Workspace Overview</h2>
              <p className="text-xs text-slate-600">
                All connected academic, assessment, laboratory, and administration tools are ready for your session.
              </p>
            </div>
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              JSS1–SS3 · Multi-Tenant Campus
            </span>
          </div>

          <div className={`grid gap-4 ${welcomeModules.length === 3 ? 'md:grid-cols-3' : 'md:grid-cols-2'}`}>
            {welcomeModules.map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.title}
                  type="button"
                  onClick={() => onQuickOpen(item.menu)}
                  className="p-4 rounded-xl border border-slate-200 hover:border-[#1b6b44] hover:bg-emerald-50/40 text-left space-y-2 transition-colors cursor-pointer group"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="w-8 h-8 rounded-lg bg-emerald-50 text-[#1b6b44] flex items-center justify-center shrink-0">
                      <Icon className="w-4 h-4" />
                    </div>
                    <ArrowRight className="w-3.5 h-3.5 text-slate-400 group-hover:text-[#1b6b44] transition-colors" />
                  </div>
                  <h3 className="text-sm font-bold text-slate-900">{item.title}</h3>
                  <p className="text-xs text-slate-600 leading-relaxed">{item.desc}</p>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-slate-200 flex flex-wrap items-center justify-between gap-3">
            <p className="text-xs text-slate-500">
              Strict school isolation active · Role-based permissions verified for {school.name}.
            </p>
            <button
              type="button"
              autoFocus
              onClick={onContinue}
              className="px-6 py-2.5 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isStudent ? 'Open Student Portal' : 'Open School Dashboard'}
              <ArrowRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
