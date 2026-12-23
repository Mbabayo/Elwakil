import { useState, type FormEvent } from 'react';
import {
  BookOpen,
  Building2,
  CheckCircle2,
  Edit3,
  FileText,
  GraduationCap,
  Layers,
  Plus,
  Shield,
  Trash2,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import type {
  AcademicSession,
  AuthUserProfile,
  ClassLevel,
  MenuId,
  ReportOverview,
  School,
  SchoolMember,
  Subject,
} from '../../types';

interface DashboardViewProps {
  school: School;
  overview: ReportOverview | null;
  onNavigate: (menu: MenuId) => void;
}

export function DashboardView({ school, overview, onNavigate }: DashboardViewProps) {
  const topicApproved =
    overview?.summary.topicsByStatus.find((t) => t.status === 'approved')?.count ?? 0;
  const topicPending =
    overview?.summary.topicsByStatus.find((t) => t.status === 'pending')?.count ?? 0;
  const qApproved =
    overview?.summary.questionsByStatus.find((q) => q.status === 'approved')?.count ?? 0;
  const qPending =
    overview?.summary.questionsByStatus.find((q) => q.status === 'pending')?.count ?? 0;

  return (
    <div className="space-y-6">
      <div className="bg-[#0B1F3A] text-white rounded-xl p-6 flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="space-y-1">
          <p className="text-xs uppercase tracking-wider text-sky-300 font-semibold">
            Active School Workspace · {school.registrationCode}
          </p>
          <h1 className="text-2xl font-bold">{school.name}</h1>
          <p className="text-sm text-slate-300">
            Session {school.currentSession} · JSS1–JSS3 &amp; SS1–SS3 Curriculum &amp; Examination Operations
          </p>
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => onNavigate('curriculum_upload')}
            className="px-4 py-2 rounded-lg bg-[#0284C7] hover:bg-sky-500 text-white text-sm font-semibold whitespace-nowrap cursor-pointer"
          >
            Upload Curriculum PDF
          </button>
          <button
            type="button"
            onClick={() => onNavigate('exam_generator')}
            className="px-4 py-2 rounded-lg bg-white text-[#0B1F3A] hover:bg-slate-100 text-sm font-semibold whitespace-nowrap cursor-pointer"
          >
            Build Examination Paper
          </button>
        </div>
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Curriculum PDFs</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#0B1F3A]">
            {overview?.summary.documentsCount ?? 0}
          </p>
          <p className="text-xs text-slate-500">
            {overview?.summary.subjectsCount ?? 0} subjects discovered
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Approved Topics</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#15803D]">
            {topicApproved}
          </p>
          <p className="text-xs text-amber-700 font-mono tabular-nums">
            {topicPending} pending review
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Question Bank</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#0B1F3A]">
            {qApproved + qPending}
          </p>
          <p className="text-xs text-slate-500 font-mono tabular-nums">
            {qApproved} approved · {qPending} pending
          </p>
        </div>
        <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-1">
          <p className="text-xs font-medium text-slate-500">Examination Papers</p>
          <p className="text-2xl font-bold font-mono tabular-nums text-[#0284C7]">
            {overview?.summary.examsCount ?? 0}
          </p>
          <p className="text-xs text-slate-500">PDF &amp; Word ready</p>
        </div>
      </div>

      <div className="grid lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#0B1F3A]">Curriculum Coverage (JSS1–SS3)</h2>
            <button
              type="button"
              onClick={() => onNavigate('curriculum_review')}
              className="text-xs font-semibold text-[#0284C7] hover:underline cursor-pointer"
            >
              Open Review Queue
            </button>
          </div>
          {!overview || overview.topicsByClass.length === 0 ? (
            <div className="py-10 text-center space-y-3 border border-dashed border-slate-200 rounded-lg">
              <FileText className="w-8 h-8 text-slate-400 mx-auto" />
              <div className="space-y-1">
                <p className="text-sm font-semibold text-slate-700">No curriculum topics extracted yet</p>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Upload a school scheme of work or import the 477-page NERDC 2025 Curriculum PDF to populate JSS1–SS3.
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('curriculum_upload')}
                className="px-3.5 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold cursor-pointer"
              >
                Go to Curriculum Upload
              </button>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-200 text-xs text-slate-500 text-left">
                    <th className="py-2 font-semibold">Class Level</th>
                    <th className="py-2 font-semibold text-right">Approved</th>
                    <th className="py-2 font-semibold text-right">Total Extracted</th>
                    <th className="py-2 font-semibold text-right">Approval Rate</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {overview.topicsByClass.map((row) => {
                    const pct = row.totalTopics > 0 ? Math.round((row.approvedTopics / row.totalTopics) * 100) : 0;
                    return (
                      <tr key={row.className} className="hover:bg-slate-50">
                        <td className="py-2.5 font-semibold text-[#0B1F3A]">{row.className}</td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-[#15803D]">
                          {row.approvedTopics}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-slate-700">
                          {row.totalTopics}
                        </td>
                        <td className="py-2.5 text-right font-mono tabular-nums text-slate-600">{pct}%</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <div className="flex items-center justify-between">
            <h2 className="text-base font-bold text-[#0B1F3A]">Workflow Quick Actions</h2>
          </div>
          <div className="divide-y divide-slate-100 text-sm">
            {[
              {
                title: '1. Import or Upload Curriculum PDFs',
                desc: 'Extract NERDC or custom schemes with OCR & page numbers',
                menu: 'curriculum_upload' as MenuId,
              },
              {
                title: '2. Review & Approve Topics Side-by-Side',
                desc: 'Verify original PDF pages, edit OCR text, and approve subjects',
                menu: 'curriculum_review' as MenuId,
              },
              {
                title: '3. Generate Questions & Bulk Question Sets',
                desc: 'Create 20–100+ WAEC/NECO/BECE questions across topics',
                menu: 'bulk_question_generator' as MenuId,
              },
              {
                title: '4. Assemble & Export Exam Papers',
                desc: 'Shuffle versions A/B/C and download PDF or Word (.docx)',
                menu: 'exam_generator' as MenuId,
              },
            ].map((item) => (
              <button
                key={item.menu}
                type="button"
                onClick={() => onNavigate(item.menu)}
                className="w-full text-left py-3 hover:bg-slate-50 px-2 rounded-lg transition-colors flex items-center justify-between gap-3 cursor-pointer"
              >
                <div>
                  <p className="font-semibold text-[#0B1F3A]">{item.title}</p>
                  <p className="text-xs text-slate-500">{item.desc}</p>
                </div>
                <span className="text-xs font-semibold text-[#0284C7] shrink-0">Open →</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function SchoolsView({
  user,
  schools,
  activeSchoolId,
  onSelectSchool,
  onRefresh,
}: {
  user: AuthUserProfile;
  schools: School[];
  activeSchoolId: number | null;
  onSelectSchool: (id: number) => Promise<void>;
  onRefresh: () => Promise<void>;
}) {
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [principalName, setPrincipalName] = useState('');
  const [currentSession, setCurrentSession] = useState('2025/2026');
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const res = await authFetch('/api/schools', {
        method: 'POST',
        body: JSON.stringify({ name, address, phone, email, principalName, currentSession }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to register school');
      setShowCreate(false);
      setName('');
      setAddress('');
      setPhone('');
      setEmail('');
      setPrincipalName('');
      await onRefresh();
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Error creating school');
    } finally {
      setSaving(false);
    }
  };

  const handleApproval = async (schoolId: number, status: 'approved' | 'rejected' | 'suspended') => {
    setFeedback(null);
    try {
      const res = await authFetch(`/api/schools/${schoolId}/approve`, {
        method: 'POST',
        body: JSON.stringify({ status }),
      });
      if (res.ok) {
        await onRefresh();
      } else {
        const d = (await res.json()) as { error?: string };
        setFeedback(d.error || 'Action failed');
      }
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Action failed');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Schools Directory &amp; Approvals</h1>
          <p className="text-xs text-slate-500">
            Multi-school tenant isolation. Each school operates independently with its own registration ID.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setShowCreate((s) => !s)}
          className="px-3.5 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
        >
          <Plus className="w-4 h-4" /> Register New School
        </button>
      </div>

      {feedback && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{feedback}</div>
      )}

      {showCreate && (
        <form onSubmit={handleCreate} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
          <h2 className="text-sm font-bold text-[#0B1F3A]">New School Registration</h2>
          <div className="grid md:grid-cols-3 gap-3">
            <input
              type="text"
              required
              placeholder="School Name *"
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Address"
              value={address}
              onChange={(e) => setAddress(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Principal Name"
              value={principalName}
              onChange={(e) => setPrincipalName(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Phone"
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="email"
              placeholder="School Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <input
              type="text"
              placeholder="Session (e.g. 2025/2026)"
              value={currentSession}
              onChange={(e) => setCurrentSession(e.target.value)}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowCreate(false)}
              className="px-3 py-2 rounded-lg border border-slate-300 text-xs font-medium cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="px-4 py-2 rounded-lg bg-[#0284C7] text-white text-xs font-semibold cursor-pointer"
            >
              {saving ? 'Saving...' : 'Create School'}
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-600">
                <th className="px-4 py-3 font-semibold">School &amp; Registration ID</th>
                <th className="px-4 py-3 font-semibold">Principal / Contact</th>
                <th className="px-4 py-3 font-semibold">Session</th>
                <th className="px-4 py-3 font-semibold">Status</th>
                <th className="px-4 py-3 font-semibold text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {schools.map((s) => (
                <tr key={s.id} className={s.id === activeSchoolId ? 'bg-sky-50/40' : 'hover:bg-slate-50'}>
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      {s.logoUrl ? (
                        <img src={s.logoUrl} alt={s.name} className="w-8 h-8 object-contain rounded border border-slate-200" />
                      ) : (
                        <div className="w-8 h-8 rounded bg-[#0B1F3A] text-white flex items-center justify-center shrink-0">
                          <Building2 className="w-4 h-4" />
                        </div>
                      )}
                      <div>
                        <p className="font-semibold text-[#0B1F3A]">{s.name}</p>
                        <p className="text-xs font-mono text-slate-500">{s.registrationCode}</p>
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-3 text-xs text-slate-600">
                    <p className="font-medium text-slate-800">{s.principalName || s.adminName || '—'}</p>
                    <p>{s.email || s.phone || s.address || '—'}</p>
                  </td>
                  <td className="px-4 py-3 font-mono text-xs text-slate-700">{s.currentSession}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`text-xs font-semibold uppercase ${
                        s.approvalStatus === 'approved'
                          ? 'text-[#15803D]'
                          : s.approvalStatus === 'pending'
                            ? 'text-amber-700'
                            : 'text-red-600'
                      }`}
                    >
                      {s.approvalStatus}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-right">
                    <div className="inline-flex items-center gap-2">
                      {s.id !== activeSchoolId && s.approvalStatus === 'approved' && (
                        <button
                          type="button"
                          onClick={() => void onSelectSchool(s.id)}
                          className="px-2.5 py-1 rounded border border-slate-300 text-xs font-medium hover:bg-slate-100 cursor-pointer"
                        >
                          Switch Workspace
                        </button>
                      )}
                      {s.id === activeSchoolId && (
                        <span className="text-xs font-semibold text-[#0284C7]">Active</span>
                      )}
                      {user.globalRole === 'SUPER_ADMIN' && s.approvalStatus !== 'approved' && (
                        <button
                          type="button"
                          onClick={() => void handleApproval(s.id, 'approved')}
                          className="px-2.5 py-1 rounded bg-[#15803D] text-white text-xs font-semibold inline-flex items-center gap-1 cursor-pointer"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" /> Approve
                        </button>
                      )}
                      {user.globalRole === 'SUPER_ADMIN' && s.approvalStatus === 'approved' && (
                        <button
                          type="button"
                          onClick={() => void handleApproval(s.id, 'suspended')}
                          className="px-2.5 py-1 rounded border border-red-200 text-red-600 text-xs font-medium inline-flex items-center gap-1 cursor-pointer"
                        >
                          <XCircle className="w-3.5 h-3.5" /> Suspend
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

export function TeachersAndUsersView({
  mode,
  schoolId,
  members,
  classes,
  subjects,
  onRefresh,
}: {
  mode: 'teachers' | 'users';
  schoolId: number;
  members: SchoolMember[];
  classes: ClassLevel[];
  subjects: Subject[];
  onRefresh: () => Promise<void>;
}) {
  const [email, setEmail] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [role, setRole] = useState<'SCHOOL_ADMIN' | 'TEACHER' | 'VIEWER'>('TEACHER');
  const [selectedClasses, setSelectedClasses] = useState<string[]>([]);
  const [selectedSubjectIds, setSelectedSubjectIds] = useState<number[]>([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const displayed = mode === 'teachers' ? members.filter((m) => m.role === 'TEACHER') : members;

  const handleInvite = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);
    try {
      const res = await authFetch('/api/users/invite', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          email,
          displayName,
          role: mode === 'teachers' ? 'TEACHER' : role,
          assignedClasses: selectedClasses,
          assignedSubjectIds: selectedSubjectIds,
        }),
      });
      const d = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(d.error || 'Invite failed');
      setEmail('');
      setDisplayName('');
      setSelectedClasses([]);
      setSelectedSubjectIds([]);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to invite staff');
    } finally {
      setSaving(false);
    }
  };

  const updateMemberRole = async (membershipId: number, nextRole: string) => {
    setError(null);
    try {
      const res = await authFetch(`/api/users/memberships/${membershipId}`, {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ role: nextRole }),
      });
      if (!res.ok) throw new Error('Failed to update member role');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update member role');
    }
  };

  const removeMember = async (membershipId: number) => {
    setError(null);
    try {
      const res = await authFetch(`/api/users/memberships/${membershipId}`, {
        method: 'DELETE',
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Failed to remove member');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to remove member');
    }
  };

  const subjectMap = new Map(subjects.map((s) => [s.id, s.name]));

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-[#0B1F3A]">
          {mode === 'teachers' ? 'Teachers & Subject Assignments' : 'User Management & Access Roles'}
        </h1>
        <p className="text-xs text-slate-500">
          Assign School Admins, Teachers, and Viewers using their Google account email.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      <form onSubmit={handleInvite} className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-[#0B1F3A]">
          <UserPlus className="w-4 h-4 text-[#0284C7]" />
          <span>{mode === 'teachers' ? 'Add / Assign Teacher' : 'Invite Staff Member'}</span>
        </div>
        <div className="grid md:grid-cols-3 gap-3">
          <input
            type="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="Staff Google Email *"
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          <input
            type="text"
            value={displayName}
            onChange={(e) => setDisplayName(e.target.value)}
            placeholder="Full Name (e.g. Mrs. Chioma Eze)"
            className="px-3 py-2 text-sm border border-slate-300 rounded-lg"
          />
          {mode === 'users' && (
            <select
              value={role}
              onChange={(e) => setRole(e.target.value as 'SCHOOL_ADMIN' | 'TEACHER' | 'VIEWER')}
              className="px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="TEACHER">Teacher</option>
              <option value="SCHOOL_ADMIN">School Admin</option>
              <option value="VIEWER">Viewer (Read-only)</option>
            </select>
          )}
        </div>

        <div className="grid md:grid-cols-2 gap-4 text-xs">
          <div>
            <p className="font-semibold text-slate-700 mb-1.5">Assign Classes (Optional)</p>
            <div className="flex flex-wrap gap-2">
              {classes.map((c) => (
                <label key={c.id} className="inline-flex items-center gap-1.5 px-2 py-1 border border-slate-200 rounded cursor-pointer">
                  <input
                    type="checkbox"
                    checked={selectedClasses.includes(c.name)}
                    onChange={(e) =>
                      setSelectedClasses((prev) =>
                        e.target.checked ? [...prev, c.name] : prev.filter((x) => x !== c.name),
                      )
                    }
                  />
                  <span>{c.name}</span>
                </label>
              ))}
            </div>
          </div>
          <div>
            <p className="font-semibold text-slate-700 mb-1.5">Assign Subjects (Optional)</p>
            <div className="max-h-24 overflow-y-auto flex flex-wrap gap-1.5 border border-slate-200 rounded p-2">
              {subjects.length === 0 ? (
                <span className="text-slate-400">Import curriculum or add subjects first</span>
              ) : (
                subjects.map((s) => (
                  <label key={s.id} className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-slate-50 rounded cursor-pointer">
                    <input
                      type="checkbox"
                      checked={selectedSubjectIds.includes(s.id)}
                      onChange={(e) =>
                        setSelectedSubjectIds((prev) =>
                          e.target.checked ? [...prev, s.id] : prev.filter((x) => x !== s.id),
                        )
                      }
                    />
                    <span>{s.name}</span>
                  </label>
                ))
              )}
            </div>
          </div>
        </div>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="px-4 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold cursor-pointer"
          >
            {saving ? 'Adding...' : 'Save Staff Member'}
          </button>
        </div>
      </form>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {displayed.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            <Users className="w-7 h-7 mx-auto mb-2 text-slate-400" />
            No {mode === 'teachers' ? 'teachers' : 'staff members'} added to this school yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-600">
                  <th className="px-4 py-3 font-semibold">Name &amp; Email</th>
                  <th className="px-4 py-3 font-semibold">Role</th>
                  <th className="px-4 py-3 font-semibold">Assigned Classes</th>
                  <th className="px-4 py-3 font-semibold">Assigned Subjects</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayed.map((m) => (
                  <tr key={m.membershipId} className="hover:bg-slate-50">
                    <td className="px-4 py-3">
                      <p className="font-semibold text-[#0B1F3A]">{m.displayName || m.email}</p>
                      <p className="text-xs text-slate-500">{m.email}</p>
                    </td>
                    <td className="px-4 py-3">
                      <select
                        value={m.role}
                        onChange={(e) => void updateMemberRole(m.membershipId, e.target.value)}
                        className="text-xs border border-slate-300 rounded px-2 py-1 bg-white"
                      >
                        <option value="SCHOOL_ADMIN">School Admin</option>
                        <option value="TEACHER">Teacher</option>
                        <option value="VIEWER">Viewer</option>
                      </select>
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {m.assignedClasses?.length ? m.assignedClasses.join(' · ') : 'All classes'}
                    </td>
                    <td className="px-4 py-3 text-xs text-slate-600">
                      {m.assignedSubjectIds?.length
                        ? m.assignedSubjectIds.map((id) => subjectMap.get(id) ?? `#${id}`).join(' · ')
                        : 'All subjects'}
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button
                        type="button"
                        onClick={() => void removeMember(m.membershipId)}
                        className="text-xs text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" /> Remove
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export function ClassesView({
  schoolId,
  classes,
  sessions,
  canEdit,
  onRefresh,
}: {
  schoolId: number;
  classes: ClassLevel[];
  sessions: AcademicSession[];
  canEdit: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [newSession, setNewSession] = useState('');
  const [makeCurrent, setMakeCurrent] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [newClassName, setNewClassName] = useState('');
  const [newClassStream, setNewClassStream] = useState('');
  const [newClassArms, setNewClassArms] = useState('A, B');
  const [creatingClass, setCreatingClass] = useState(false);

  const handleAddClass = async (e: FormEvent) => {
    e.preventDefault();
    if (!newClassName.trim()) return;
    setError(null);
    setCreatingClass(true);
    try {
      const res = await authFetch('/api/classes', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({
          name: newClassName.trim(),
          stream: newClassStream.trim(),
          arms: newClassArms.trim() || 'A',
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to add class');
      setNewClassName('');
      setNewClassStream('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create class');
    } finally {
      setCreatingClass(false);
    }
  };

  const [confirmDeleteId, setConfirmDeleteId] = useState<number | null>(null);
  const [deletingClassId, setDeletingClassId] = useState<number | null>(null);

  const handleDeleteClass = async (classId: number) => {
    setError(null);
    setDeletingClassId(classId);
    try {
      const res = await authFetch(`/api/classes/${classId}`, {
        method: 'DELETE',
        headers: { 'x-school-id': String(schoolId) },
      });
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) throw new Error(payload.error || 'Failed to delete class');
      setConfirmDeleteId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete class');
    } finally {
      setDeletingClassId(null);
    }
  };

  const handleAddSession = async (e: FormEvent) => {
    e.preventDefault();
    if (!newSession.trim()) return;
    setError(null);
    try {
      const res = await authFetch('/api/sessions', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ name: newSession.trim(), isCurrent: makeCurrent }),
      });
      if (!res.ok) throw new Error('Failed to add academic session');
      setNewSession('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add academic session');
    }
  };

  const handleActivateSession = async (sessionId: number) => {
    setError(null);
    try {
      const res = await authFetch(`/api/sessions/${sessionId}/activate`, {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Failed to activate session');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to activate session');
    }
  };

  const handleUpdateArms = async (classId: number, armCount: number) => {
    setError(null);
    try {
      const res = await authFetch(`/api/classes/${classId}`, {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ armCount }),
      });
      if (!res.ok) throw new Error('Failed to update class arms');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update class arms');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-[#123d28] dark:text-white">Classes &amp; Academic Sessions</h1>
        <p className="text-xs text-slate-500">
          Nigerian Secondary School structure covering Junior (JSS1–JSS3) and Senior (SS1–SS3) levels, arms, and streams.
        </p>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {canEdit && (
        <form onSubmit={handleAddClass} className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 flex flex-wrap items-end gap-3">
          <div className="flex-1 min-w-[160px]">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Class Name</label>
            <input
              required
              value={newClassName}
              onChange={(e) => setNewClassName(e.target.value)}
              placeholder="e.g. SS1 Science or JSS1"
              className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
          </div>
          <div className="w-40">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Stream (Optional)</label>
            <input
              value={newClassStream}
              onChange={(e) => setNewClassStream(e.target.value)}
              placeholder="Science / Arts"
              className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
          </div>
          <div className="w-44">
            <label className="block text-[11px] font-semibold text-slate-600 dark:text-slate-300 mb-1">Arms (Comma-separated)</label>
            <input
              value={newClassArms}
              onChange={(e) => setNewClassArms(e.target.value)}
              placeholder="A, B, C"
              className="w-full px-3 py-2 text-xs border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
            />
          </div>
          <button
            type="submit"
            disabled={creatingClass}
            className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" /> {creatingClass ? 'Adding...' : 'Create Class'}
          </button>
        </form>
      )}

      <div className="grid md:grid-cols-2 lg:grid-cols-3 gap-4">
        {classes.map((cls) => (
          <div key={cls.id} className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div
                  className={`px-2.5 h-9 rounded-lg flex items-center justify-center text-white font-bold text-xs ${
                    cls.levelGroup === 'SSS' ? 'bg-[#123d28]' : 'bg-[#1b6b44]'
                  }`}
                >
                  {cls.name}
                </div>
                <div>
                  <h3 className="font-bold text-slate-900 dark:text-white text-sm">{cls.name}</h3>
                  <p className="text-xs text-slate-500">
                    {cls.description || cls.stream || cls.levelGroup} · Arms: {cls.arms || 'A'}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-slate-500">{cls.levelGroup}</span>
                {canEdit &&
                  (confirmDeleteId === cls.id ? (
                    <div className="inline-flex items-center gap-1 text-[11px]">
                      <button
                        type="button"
                        disabled={deletingClassId === cls.id}
                        onClick={() => void handleDeleteClass(cls.id)}
                        className="px-2 py-0.5 rounded bg-red-600 text-white font-semibold hover:bg-red-700 cursor-pointer disabled:opacity-50"
                      >
                        {deletingClassId === cls.id ? 'Deleting...' : 'Confirm'}
                      </button>
                      <button
                        type="button"
                        disabled={deletingClassId === cls.id}
                        onClick={() => setConfirmDeleteId(null)}
                        className="px-1.5 py-0.5 rounded border border-slate-300 dark:border-neutral-700 text-slate-600 dark:text-slate-300 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteId(cls.id)}
                      className="text-slate-400 hover:text-red-600 cursor-pointer p-1 rounded"
                      title="Delete class"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  ))}
              </div>
            </div>
            <div className="flex items-center justify-between pt-2 border-t border-slate-100 dark:border-neutral-800 text-xs">
              <span className="text-slate-600 dark:text-slate-300">Class Arms (A, B, C...)</span>
              {canEdit ? (
                <select
                  value={cls.armCount}
                  onChange={(e) => void handleUpdateArms(cls.id, Number(e.target.value))}
                  className="border border-slate-300 dark:border-neutral-700 rounded px-2 py-1 font-mono bg-white dark:bg-neutral-900"
                >
                  {[1, 2, 3, 4, 5, 6, 8, 10].map((n) => (
                    <option key={n} value={n}>
                      {n} arm{n > 1 ? 's' : ''}
                    </option>
                  ))}
                </select>
              ) : (
                <span className="font-mono font-semibold">{cls.armCount}</span>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-bold text-[#0B1F3A]">Academic Sessions</h2>
          {canEdit && (
            <form onSubmit={handleAddSession} className="flex items-center gap-2">
              <input
                type="text"
                value={newSession}
                onChange={(e) => setNewSession(e.target.value)}
                placeholder="e.g. 2026/2027"
                className="px-3 py-1.5 text-xs border border-slate-300 rounded-lg"
              />
              <label className="inline-flex items-center gap-1 text-xs text-slate-600">
                <input
                  type="checkbox"
                  checked={makeCurrent}
                  onChange={(e) => setMakeCurrent(e.target.checked)}
                />
                Set Active
              </label>
              <button
                type="submit"
                className="px-3 py-1.5 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold cursor-pointer"
              >
                Add Session
              </button>
            </form>
          )}
        </div>

        <div className="divide-y divide-slate-100">
          {sessions.map((s) => (
            <div key={s.id} className="py-2.5 flex items-center justify-between text-sm">
              <span className="font-mono font-semibold text-[#0B1F3A]">{s.name}</span>
              {s.isCurrent ? (
                <span className="text-xs font-semibold text-[#15803D]">Current Active Session</span>
              ) : (
                canEdit && (
                  <button
                    type="button"
                    onClick={() => void handleActivateSession(s.id)}
                    className="text-xs font-medium text-[#0284C7] hover:underline cursor-pointer"
                  >
                    Set as Active
                  </button>
                )
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

export function SubjectsView({
  schoolId,
  subjects,
  canEdit,
  onRefresh,
}: {
  schoolId: number;
  subjects: Subject[];
  canEdit: boolean;
  onRefresh: () => Promise<void>;
}) {
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [category, setCategory] = useState('General Academic');
  const [filterCat, setFilterCat] = useState('ALL');
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState('General Academic');
  const [error, setError] = useState<string | null>(null);

  const handleAdd = async (e: FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    setError(null);
    try {
      const res = await authFetch('/api/subjects', {
        method: 'POST',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ name, code, category }),
      });
      if (!res.ok) throw new Error('Failed to add subject');
      setName('');
      setCode('');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add subject');
    }
  };

  const handleSaveEdit = async (id: number) => {
    setError(null);
    try {
      const res = await authFetch(`/api/subjects/${id}`, {
        method: 'PATCH',
        headers: { 'x-school-id': String(schoolId) },
        body: JSON.stringify({ name: editName, category: editCategory }),
      });
      if (!res.ok) throw new Error('Failed to update subject');
      setEditingId(null);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update subject');
    }
  };

  const handleDelete = async (id: number) => {
    setError(null);
    try {
      const res = await authFetch(`/api/subjects/${id}`, {
        method: 'DELETE',
        headers: { 'x-school-id': String(schoolId) },
      });
      if (!res.ok) throw new Error('Failed to delete subject');
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to delete subject');
    }
  };

  const filtered = filterCat === 'ALL' ? subjects : subjects.filter((s) => s.category === filterCat);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-[#0B1F3A]">Subjects &amp; Trade Curriculum Registry</h1>
          <p className="text-xs text-slate-500">
            Subjects are automatically created from uploaded curriculum PDFs and support both Academic &amp; Trade/Vocational tracks.
          </p>
        </div>
        <select
          value={filterCat}
          onChange={(e) => setFilterCat(e.target.value)}
          className="px-3 py-2 text-xs border border-slate-300 rounded-lg bg-white"
        >
          <option value="ALL">All Categories ({subjects.length})</option>
          <option value="General Academic">General Academic</option>
          <option value="Science">Science</option>
          <option value="Arts">Arts</option>
          <option value="Commercial">Commercial</option>
          <option value="Trade / Vocational">Trade / Vocational</option>
        </select>
      </div>

      {error && (
        <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
      )}

      {canEdit && (
        <form onSubmit={handleAdd} className="bg-white border border-slate-200 rounded-xl p-4 grid md:grid-cols-4 gap-3 items-end">
          <div className="md:col-span-2">
            <label className="block text-xs font-semibold text-slate-600 mb-1">Subject Name</label>
            <input
              type="text"
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Chemistry, Solar PV Installation and Maintenance"
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-slate-600 mb-1">Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg bg-white"
            >
              <option value="General Academic">General Academic</option>
              <option value="Science">Science</option>
              <option value="Arts">Arts</option>
              <option value="Commercial">Commercial</option>
              <option value="Trade / Vocational">Trade / Vocational</option>
            </select>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Code"
              className="w-24 px-3 py-2 text-sm border border-slate-300 rounded-lg"
            />
            <button
              type="submit"
              className="flex-1 px-3 py-2 rounded-lg bg-[#0B1F3A] text-white text-xs font-semibold cursor-pointer"
            >
              Add Subject
            </button>
          </div>
        </form>
      )}

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        {filtered.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            <BookOpen className="w-8 h-8 text-slate-400 mx-auto mb-2" />
            No subjects found yet. Upload or import a curriculum PDF to automatically create subjects.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-left text-xs text-slate-600">
                  <th className="px-4 py-3 font-semibold">Subject Name</th>
                  <th className="px-4 py-3 font-semibold">Category</th>
                  <th className="px-4 py-3 font-semibold">Source</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((s) => (
                  <tr key={s.id} className="hover:bg-slate-50">
                    <td className="px-4 py-2.5 font-semibold text-[#0B1F3A]">
                      {editingId === s.id ? (
                        <input
                          type="text"
                          value={editName}
                          onChange={(e) => setEditName(e.target.value)}
                          className="px-2 py-1 text-sm border border-slate-300 rounded w-full"
                        />
                      ) : (
                        <>
                          {s.name} {s.code ? <span className="font-mono text-xs text-slate-400">· {s.code}</span> : null}
                        </>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-600">
                      {editingId === s.id ? (
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                          className="px-2 py-1 text-xs border border-slate-300 rounded bg-white"
                        >
                          <option value="General Academic">General Academic</option>
                          <option value="Science">Science</option>
                          <option value="Arts">Arts</option>
                          <option value="Commercial">Commercial</option>
                          <option value="Trade / Vocational">Trade / Vocational</option>
                        </select>
                      ) : (
                        s.category
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-slate-500">
                      {s.isFromCurriculum ? 'Extracted from Curriculum' : 'Added Manually'}
                    </td>
                    <td className="px-4 py-2.5 text-right">
                      {canEdit && (
                        <div className="inline-flex items-center gap-2 text-xs">
                          {editingId === s.id ? (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleSaveEdit(s.id)}
                                className="text-[#15803D] font-semibold cursor-pointer"
                              >
                                Save
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingId(null)}
                                className="text-slate-500 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingId(s.id);
                                  setEditName(s.name);
                                  setEditCategory(s.category);
                                }}
                                className="text-[#0284C7] hover:underline inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Edit3 className="w-3.5 h-3.5" /> Rename
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleDelete(s.id)}
                                className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
