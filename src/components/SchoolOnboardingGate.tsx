import { useEffect, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  Building2,
  Clock,
  GraduationCap,
  KeyRound,
  LogOut,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import { authFetch, logOut, setPortalToken, signInWithGoogle } from '../lib/firebase';
import { SchoolSetupWizardModal } from './sms/PublicVerificationAndPortalViews';
import type { AuthUserProfile, PublicSchoolEntry, School } from '../types';

export interface LoginSchoolPreview {
  name: string;
  logoUrl: string | null;
  color?: string;
}

interface SchoolOnboardingGateProps {
  mode: 'unauthenticated' | 'needs_school' | 'pending_approval';
  user?: AuthUserProfile | null;
  pendingSchool?: School | null;
  onRefreshContext: () => Promise<void>;
  onOpenVerify?: () => void;
  onSignedIn?: (preview?: LoginSchoolPreview) => void;
}

export function SchoolOnboardingGate({
  mode,
  user,
  pendingSchool,
  onRefreshContext,
  onOpenVerify,
  onSignedIn,
}: SchoolOnboardingGateProps) {
  const [loginTab, setLoginTab] = useState<'portal' | 'google'>('portal');
  const [publicSchools, setPublicSchools] = useState<PublicSchoolEntry[]>([]);
  const [portalSchoolId, setPortalSchoolId] = useState<number>(0);
  const [identifier, setIdentifier] = useState('');
  const [secret, setSecret] = useState('');

  // Quick registration fields
  const [wizardOpen, setWizardOpen] = useState(false);
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState(user?.email ?? '');
  const [principalName, setPrincipalName] = useState('');
  const [adminName, setAdminName] = useState(user?.displayName ?? '');
  const [adminEmail, setAdminEmail] = useState(user?.email ?? '');
  const [currentSession, setCurrentSession] = useState('2025/2026');
  const [logoUrl, setLogoUrl] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (mode !== 'unauthenticated') return;
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/public/schools');
        if (!res.ok) return;
        const d = (await res.json()) as { schools?: PublicSchoolEntry[] };
        if (active && d.schools) {
          setPublicSchools(d.schools);
          if (d.schools.length > 0) setPortalSchoolId(d.schools[0].id);
        }
      } catch {
        // ignore network hiccup on login screen
      }
    })();
    return () => {
      active = false;
    };
  }, [mode]);

  const selectedPublicSchool = publicSchools.find((s) => s.id === portalSchoolId) || publicSchools[0] || null;

  const handlePortalLogin = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await fetch('/api/portal-auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ schoolId: portalSchoolId, identifier, secret }),
      });
      const d = (await res.json()) as { token?: string; error?: string };
      if (!res.ok || !d.token) {
        throw new Error(d.error || 'Invalid credentials');
      }
      onSignedIn?.(
        selectedPublicSchool
          ? {
              name: selectedPublicSchool.name,
              logoUrl: selectedPublicSchool.logoUrl,
              color: selectedPublicSchool.color,
            }
          : undefined,
      );
      setPortalToken(d.token);
      await onRefreshContext();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Portal sign-in failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogoFile = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_200_000) {
      setError('School logo must be under 1.2 MB');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        setLogoUrl(reader.result);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleRegisterSchool = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await authFetch('/api/schools', {
        method: 'POST',
        body: JSON.stringify({
          name,
          address,
          phone,
          email,
          principalName,
          adminName,
          adminEmail,
          currentSession,
          logoUrl,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'School registration failed');
      await onRefreshContext();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to register school');
    } finally {
      setSubmitting(false);
    }
  };

  if (mode === 'unauthenticated') {
    const schoolLogo = selectedPublicSchool?.logoUrl || null;
    const schoolTitle = selectedPublicSchool?.name || 'ScholasticaQ';
    const schoolColor = selectedPublicSchool?.color || '#1b6b44';

    return (
      <div className="min-h-screen bg-[#123d28] flex flex-col items-center justify-center p-6 text-white">
        <div className="w-full max-w-md space-y-6">
          {/* School Logo at Top Center */}
          <div className="flex flex-col items-center text-center space-y-3">
            {schoolLogo ? (
              <div
                className="w-20 h-20 rounded-2xl bg-white p-2 flex items-center justify-center shadow-md border-2"
                style={{ borderColor: schoolColor }}
              >
                <img
                  src={schoolLogo}
                  alt={schoolTitle}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-contain"
                />
              </div>
            ) : (
              <div
                className="w-20 h-20 rounded-2xl flex items-center justify-center shadow-md border border-emerald-300/30"
                style={{ backgroundColor: schoolColor }}
              >
                <GraduationCap className="w-10 h-10 text-white" />
              </div>
            )}
            <h1 className="text-xl font-bold font-display text-white tracking-tight">
              {schoolTitle}
            </h1>
          </div>

          {/* Focused Login Card — Only Required Credentials */}
          <div className="bg-white text-slate-900 rounded-xl border border-slate-200 p-6 space-y-4 shadow-lg">
            <div className="grid grid-cols-2 gap-1.5 bg-slate-100 p-1 rounded-lg text-xs">
              <button
                type="button"
                onClick={() => {
                  setLoginTab('portal');
                  setError(null);
                }}
                className={`py-2 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                  loginTab === 'portal' ? 'bg-white text-[#123d28] shadow-sm' : 'text-slate-600'
                }`}
              >
                Staff / Student Login
              </button>
              <button
                type="button"
                onClick={() => {
                  setLoginTab('google');
                  setError(null);
                }}
                className={`py-2 rounded-md font-semibold cursor-pointer whitespace-nowrap ${
                  loginTab === 'google' ? 'bg-white text-[#123d28] shadow-sm' : 'text-slate-600'
                }`}
              >
                Google Sign-In
              </button>
            </div>

            {error && (
              <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
            )}

            {loginTab === 'portal' ? (
              <form onSubmit={handlePortalLogin} className="space-y-3.5 text-xs">
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">School</label>
                  <select
                    required
                    value={portalSchoolId}
                    onChange={(e) => setPortalSchoolId(Number(e.target.value))}
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg bg-white"
                  >
                    {publicSchools.length === 0 && <option value={0}>No approved schools available</option>}
                    {publicSchools.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} ({s.registrationCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Username / Admission No</label>
                  <input
                    required
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="Enter username or admission number"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <div>
                  <label className="block font-semibold text-slate-700 mb-1">Password / Student PIN</label>
                  <input
                    required
                    type="password"
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    placeholder="Enter password or PIN"
                    className="w-full px-3 py-2.5 border border-slate-300 rounded-lg"
                  />
                </div>
                <button
                  type="submit"
                  disabled={submitting || portalSchoolId === 0}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white font-semibold flex items-center justify-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  <KeyRound className="w-4 h-4" />
                  {submitting ? 'Signing In...' : 'Sign In'}
                </button>
              </form>
            ) : (
              <div className="space-y-3 pt-1">
                <button
                  type="button"
                  onClick={async () => {
                    setError(null);
                    try {
                      onSignedIn?.(
                        selectedPublicSchool
                          ? {
                              name: selectedPublicSchool.name,
                              logoUrl: selectedPublicSchool.logoUrl,
                              color: selectedPublicSchool.color,
                            }
                          : undefined,
                      );
                      await signInWithGoogle();
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Google sign-in failed. Please try again.');
                    }
                  }}
                  className="w-full py-3 px-4 rounded-lg bg-[#123d28] hover:bg-[#1b6b44] text-white font-semibold text-sm flex items-center justify-center gap-2.5 transition-colors cursor-pointer"
                >
                  <ShieldCheck className="w-4 h-4 text-emerald-300" />
                  Continue with Google
                </button>
              </div>
            )}
          </div>

          {onOpenVerify && (
            <div className="text-center">
              <button
                type="button"
                onClick={onOpenVerify}
                className="text-xs text-emerald-200 hover:text-white underline underline-offset-4 cursor-pointer"
              >
                Verify Official Certificate
              </button>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (mode === 'pending_approval' && pendingSchool) {
    return (
      <div className="min-h-screen bg-[#f4f7f5] flex items-center justify-center p-6">
        <div className="max-w-lg w-full bg-white border border-slate-200 rounded-xl p-7 space-y-5">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-700">
                <Clock className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-lg font-bold text-[#123d28]">School Registration Pending Approval</h2>
                <p className="text-xs text-slate-500 font-mono">{pendingSchool.registrationCode}</p>
              </div>
            </div>
            <button
              type="button"
              onClick={() => void logOut()}
              className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" /> Sign Out
            </button>
          </div>

          <div className="bg-slate-50 border border-slate-200 rounded-lg p-4 space-y-2 text-sm">
            <p className="font-semibold text-[#123d28]">{pendingSchool.name}</p>
            <p className="text-slate-600 text-xs">
              {pendingSchool.address || 'No address provided'} · {pendingSchool.currentSession}
            </p>
            <p className="text-xs text-amber-700 font-medium">
              Status: {pendingSchool.approvalStatus.toUpperCase()} — A Super Administrator must approve this school
              before operations are enabled.
            </p>
          </div>

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
          )}

          <button
            type="button"
            onClick={async () => {
              setError(null);
              try {
                await onRefreshContext();
              } catch (err) {
                setError(err instanceof Error ? err.message : 'Unable to check approval status.');
              }
            }}
            className="w-full py-2.5 px-4 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white text-sm font-medium cursor-pointer"
          >
            Check Approval Status
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#f4f7f5] py-10 px-4">
      {wizardOpen && (
        <SchoolSetupWizardModal onClose={() => setWizardOpen(false)} onCreated={onRefreshContext} />
      )}
      <div className="max-w-2xl mx-auto bg-white border border-slate-200 rounded-xl p-6 md:p-8 space-y-6">
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 pb-4">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#123d28] text-white flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-[#123d28]">Register Your Secondary School</h1>
              <p className="text-xs text-slate-600">
                Signed in as {user?.email}. Launch with the guided Nigerian school wizard or quick-register below.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => void logOut()}
            className="text-xs text-slate-500 hover:text-slate-800 flex items-center gap-1 shrink-0 cursor-pointer"
          >
            <LogOut className="w-3.5 h-3.5" /> Sign Out
          </button>
        </div>

        <div className="p-4 rounded-xl bg-emerald-50/70 border border-emerald-200 flex flex-wrap items-center justify-between gap-3">
          <div className="text-xs">
            <p className="font-bold text-[#123d28]">Recommended: 4-Step School Setup Wizard</p>
            <p className="text-slate-600">Pre-loads JSS1–SS3 arms, streams, WAEC A1–F9 bands, fees &amp; branding.</p>
          </div>
          <button
            type="button"
            onClick={() => setWizardOpen(true)}
            className="px-4 py-2 rounded-lg bg-[#1b6b44] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Sparkles className="w-3.5 h-3.5" /> Open Setup Wizard
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
        )}

        <form onSubmit={handleRegisterSchool} className="space-y-4">
          <div className="grid md:grid-cols-2 gap-4">
            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">School Name *</label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Kingsway Model Secondary School, Lagos"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1b6b44]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">School Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Plot 14, Admiralty Way, Lekki Phase 1, Lagos"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1b6b44]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Phone Number</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+234 803 000 0000"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1b6b44]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Official School Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="info@school.edu.ng"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1b6b44]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Principal&apos;s Name</label>
              <input
                type="text"
                value={principalName}
                onChange={(e) => setPrincipalName(e.target.value)}
                placeholder="Dr. Adebayo Ogunleye"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1b6b44]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Current Academic Session *</label>
              <input
                type="text"
                required
                value={currentSession}
                onChange={(e) => setCurrentSession(e.target.value)}
                placeholder="2025/2026"
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1b6b44]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">School Administrator Name</label>
              <input
                type="text"
                value={adminName}
                onChange={(e) => setAdminName(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1b6b44]"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Administrator Email</label>
              <input
                type="email"
                value={adminEmail}
                onChange={(e) => setAdminEmail(e.target.value)}
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:border-[#1b6b44]"
              />
            </div>

            <div className="md:col-span-2">
              <label className="block text-xs font-semibold text-slate-700 mb-1">School Crest / Logo (Optional)</label>
              <div className="flex items-center gap-4">
                <label className="inline-flex items-center gap-2 px-3 py-2 border border-slate-300 rounded-lg text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer">
                  <Upload className="w-3.5 h-3.5" /> Upload Logo Image
                  <input type="file" accept="image/*" onChange={handleLogoFile} className="hidden" />
                </label>
                {logoUrl && (
                  <img src={logoUrl} alt="School Crest Preview" className="w-10 h-10 object-contain rounded border border-slate-200" />
                )}
              </div>
            </div>
          </div>

          <div className="pt-2 flex justify-end">
            <button
              type="submit"
              disabled={submitting}
              className="px-5 py-2.5 rounded-lg bg-[#123d28] hover:bg-[#1b6b44] text-white text-sm font-semibold disabled:opacity-60 cursor-pointer"
            >
              {submitting ? 'Registering School...' : 'Register School & Generate ID'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
