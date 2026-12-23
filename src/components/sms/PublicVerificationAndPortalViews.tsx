import { useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  ArrowLeft,
  Award,
  Building2,
  Camera,
  CheckCircle2,
  Download,
  FileCheck2,
  Loader2,
  Printer,
  Search,
  ShieldAlert,
  Sparkles,
  Upload,
  X,
} from 'lucide-react';
import { authFetch } from '../../lib/firebase';
import { exportSimpleDocPdf, triggerPrintWithPdfFallback } from '../../lib/pdfExporter';
import { QrCodeSvg, useDataUrlReader } from '../../lib/smsHelpers';

interface CertVerifyResult {
  found: boolean;
  certNo?: string;
  recipientName?: string;
  schoolName?: string;
  title?: string;
  level?: string;
  pct?: number;
  issuedDate?: string;
  status?: 'valid' | 'revoked';
}

export function PublicVerifyCertificateView({
  initialCertNo,
  onExit,
}: {
  initialCertNo: string;
  onExit: () => void;
}) {
  const [query, setQuery] = useState(initialCertNo);
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<CertVerifyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const scannerRef = useRef<Html5Qrcode | null>(null);

  const runVerify = async (code: string) => {
    const clean = code.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/verify-certificate/${encodeURIComponent(clean)}`);
      if (!res.ok) throw new Error('Unable to verify certificate.');
      const data = (await res.json()) as CertVerifyResult;
      setResult(data);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification request failed');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (initialCertNo.trim()) {
      void runVerify(initialCertNo);
    }
  }, [initialCertNo]);

  useEffect(() => {
    return () => {
      if (scannerRef.current) {
        scannerRef.current.stop().catch(() => {});
      }
    };
  }, []);

  const toggleScanner = async () => {
    if (scanning) {
      await scannerRef.current?.stop().catch(() => {});
      scannerRef.current = null;
      setScanning(false);
      return;
    }
    setScanning(true);
    setError(null);
    setTimeout(async () => {
      try {
        const html5Qr = new Html5Qrcode('public-cert-qr-reader');
        scannerRef.current = html5Qr;
        await html5Qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 220, height: 220 } },
          (decoded) => {
            let certNo = decoded.trim();
            try {
              const url = new URL(decoded);
              const q = url.searchParams.get('verify');
              if (q) certNo = q;
            } catch {
              // raw code string
            }
            setQuery(certNo);
            void runVerify(certNo);
            html5Qr.stop().catch(() => {});
            scannerRef.current = null;
            setScanning(false);
          },
          () => {},
        );
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Camera unavailable');
        setScanning(false);
      }
    }, 100);
  };

  return (
    <div className="min-h-screen bg-[#f4f7f5] dark:bg-[#0e1511] py-10 px-4">
      <div className="max-w-xl mx-auto space-y-5">
        <div className="flex items-center justify-between">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1b6b44] dark:text-emerald-400 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to School Portal
          </button>
          <span className="text-xs text-slate-500 font-mono">PUBLIC CREDENTIAL REGISTRY</span>
        </div>

        <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl p-6 space-y-5">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-lg bg-[#1b6b44] text-white flex items-center justify-center">
              <Award className="w-5 h-5" />
            </div>
            <div>
              <h1 className="text-lg font-bold text-slate-900 dark:text-white">Certificate Verification</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Enter or scan a Spelling Master certificate ID to confirm authenticity.
              </p>
            </div>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void runVerify(query);
            }}
            className="flex flex-col sm:flex-row gap-2"
          >
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="e.g. SPL-2026-ABCD1234"
              className="flex-1 px-3 py-2 text-sm font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900 text-slate-900 dark:text-white"
            />
            <button
              type="submit"
              disabled={loading}
              className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {loading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Search className="w-3.5 h-3.5" />}
              Verify
            </button>
            <button
              type="button"
              onClick={() => void toggleScanner()}
              className="px-3 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium text-slate-700 dark:text-slate-200 inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Camera className="w-3.5 h-3.5" />
              {scanning ? 'Stop Scan' : 'Scan QR'}
            </button>
          </form>

          {scanning && (
            <div className="border border-slate-200 dark:border-neutral-700 rounded-lg p-3 bg-slate-50 dark:bg-neutral-900">
              <div id="public-cert-qr-reader" className="w-full max-w-xs mx-auto" />
            </div>
          )}

          {error && (
            <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
          )}

          {result && !result.found && (
            <div className="p-4 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-3">
              <ShieldAlert className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-900 space-y-1">
                <p className="font-semibold">Certificate Record Not Found</p>
                <p>No issued certificate matches &ldquo;{query}&rdquo;. Verify the certificate ID and try again.</p>
              </div>
            </div>
          )}

          {result?.found && (
            <div
              className={`p-5 rounded-xl border space-y-4 ${
                result.status === 'revoked'
                  ? 'bg-red-50/70 border-red-200 dark:bg-red-950/30 dark:border-red-900'
                  : 'bg-emerald-50/60 border-emerald-200 dark:bg-emerald-950/20 dark:border-emerald-900'
              }`}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  {result.status === 'revoked' ? (
                    <ShieldAlert className="w-5 h-5 text-red-600 shrink-0" />
                  ) : (
                    <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0" />
                  )}
                  <div>
                    <p className="text-sm font-bold text-slate-900 dark:text-white">
                      {result.status === 'revoked' ? 'Certificate Revoked' : 'Authentic School Certificate'}
                    </p>
                    <p className="text-xs font-mono text-slate-600 dark:text-slate-300">{result.certNo}</p>
                  </div>
                </div>
                <span className="text-xs font-mono font-semibold text-slate-700 dark:text-slate-200">
                  {result.issuedDate}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-3 text-xs border-t border-slate-200/80 dark:border-neutral-800 pt-3">
                <div>
                  <span className="text-slate-500 block">Recipient</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{result.recipientName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Issuing School</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{result.schoolName}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Credential Title</span>
                  <span className="font-semibold text-slate-900 dark:text-white">{result.title}</span>
                </div>
                <div>
                  <span className="text-slate-500 block">Tier · Score</span>
                  <span className="font-semibold text-slate-900 dark:text-white font-mono">
                    {result.level} · {result.pct}%
                  </span>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

interface PublicTranscriptPayload {
  student: {
    fullName: string;
    admissionNo: string;
    className: string;
    stream: string;
  };
  school: {
    name: string;
    address: string;
    logoUrl: string | null;
    color: string;
  };
  updatedAt: string;
  terms: Array<{
    sessionName: string;
    termName: string;
    rows: Array<{ subject: string; ca: number | null; exam: number | null; total: number; grade: string; remark: string }>;
    totalScore: number;
    average: number;
    grade: string;
    remark: string;
  }>;
}

export function PublicTranscriptView({ token, onExit }: { token: string; onExit: () => void }) {
  const [data, setData] = useState<PublicTranscriptPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch(`/api/public/transcript/${encodeURIComponent(token)}`);
        const payload = (await res.json()) as PublicTranscriptPayload & { error?: string };
        if (!res.ok) throw new Error(payload.error || 'Transcript unavailable');
        if (active) setData(payload);
      } catch (err) {
        if (active) setError(err instanceof Error ? err.message : 'Unable to verify transcript');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [token]);

  const verifyUrl = `${window.location.origin}${window.location.pathname}?transcript=${encodeURIComponent(token)}`;

  return (
    <div className="min-h-screen bg-[#f4f7f5] dark:bg-[#0e1511] py-8 px-4">
      <div className="max-w-3xl mx-auto space-y-4">
        <div className="no-print flex items-center justify-between">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1b6b44] dark:text-emerald-400 hover:underline cursor-pointer"
          >
            <ArrowLeft className="w-3.5 h-3.5" /> Back to School Portal
          </button>
          {data && (
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => {
                  void exportSimpleDocPdf({
                    filename: `${data.student.fullName.replace(/\s+/g, '_')}_Verified_Transcript.pdf`,
                    schoolName: data.school.name,
                    schoolMeta: data.school.address,
                    title: 'OFFICIAL VERIFIED ACADEMIC TRANSCRIPT',
                    subtitle: `${data.student.fullName} (${data.student.admissionNo}) | ${data.student.className} ${data.student.stream}`,
                    logoUrl: data.school.logoUrl,
                    qrValue: verifyUrl,
                    sections: data.terms.map((t) => ({
                      heading: `${t.sessionName} - ${t.termName} (Total: ${t.totalScore} | Avg: ${t.average}% | Grade: ${t.grade})`,
                      lines: t.rows.map(
                        (r) => `${r.subject}: CA ${r.ca ?? '-'} | Exam ${r.exam ?? '-'} | Total ${r.total} | ${r.grade} (${r.remark})`,
                      ),
                    })),
                  });
                }}
                className="px-3.5 py-1.5 rounded-lg bg-[#1b6b44] text-white text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" /> Save PDF
              </button>
              <button
                type="button"
                onClick={() =>
                  triggerPrintWithPdfFallback(() =>
                    exportSimpleDocPdf({
                      filename: `${data.student.fullName.replace(/\s+/g, '_')}_Verified_Transcript.pdf`,
                      schoolName: data.school.name,
                      schoolMeta: data.school.address,
                      title: 'OFFICIAL VERIFIED ACADEMIC TRANSCRIPT',
                      subtitle: `${data.student.fullName} (${data.student.admissionNo}) | ${data.student.className} ${data.student.stream}`,
                      logoUrl: data.school.logoUrl,
                      qrValue: verifyUrl,
                      sections: data.terms.map((t) => ({
                        heading: `${t.sessionName} - ${t.termName} (Total: ${t.totalScore} | Avg: ${t.average}% | Grade: ${t.grade})`,
                        lines: t.rows.map(
                          (r) => `${r.subject}: CA ${r.ca ?? '-'} | Exam ${r.exam ?? '-'} | Total ${r.total} | ${r.grade} (${r.remark})`,
                        ),
                      })),
                    }),
                  )
                }
                className="px-3.5 py-1.5 rounded-lg border border-slate-300 bg-white text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Printer className="w-3.5 h-3.5" /> Print Transcript
              </button>
            </div>
          )}
        </div>

        {loading && (
          <div className="bg-white rounded-xl border border-slate-200 p-10 flex items-center justify-center gap-2 text-xs text-slate-600">
            <Loader2 className="w-4 h-4 animate-spin text-[#1b6b44]" /> Verifying academic transcript...
          </div>
        )}

        {error && (
          <div className="bg-white rounded-xl border border-red-200 p-6 text-center space-y-2">
            <ShieldAlert className="w-7 h-7 text-red-600 mx-auto" />
            <p className="text-sm font-bold text-slate-900">Transcript Verification Failed</p>
            <p className="text-xs text-red-700">{error}</p>
          </div>
        )}

        {data && (
          <div className="doc-sheet bg-white border border-slate-200 rounded-xl p-8 space-y-6 text-slate-900">
            <div className="flex items-start justify-between gap-4 border-b-2 border-[#123d28] pb-4">
              <div className="flex items-center gap-3">
                {data.school.logoUrl && (
                  <img src={data.school.logoUrl} alt={data.school.name} className="w-14 h-14 object-contain" />
                )}
                <div>
                  <h1 className="text-xl font-bold text-[#123d28]">{data.school.name}</h1>
                  {data.school.address && <p className="text-xs text-slate-600">{data.school.address}</p>}
                  <p className="text-xs font-semibold uppercase tracking-wider text-emerald-700 mt-1">
                    Official Verified Academic Transcript
                  </p>
                </div>
              </div>
              <QrCodeSvg value={verifyUrl} size={76} />
            </div>

            <div className="grid sm:grid-cols-4 gap-3 text-xs bg-slate-50 border border-slate-200 rounded-lg p-3.5">
              <div>
                <span className="text-slate-500 block">Student Name</span>
                <span className="font-bold">{data.student.fullName}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Admission No</span>
                <span className="font-mono font-bold">{data.student.admissionNo}</span>
              </div>
              <div>
                <span className="text-slate-500 block">Class / Stream</span>
                <span className="font-semibold">
                  {data.student.className} {data.student.stream}
                </span>
              </div>
              <div>
                <span className="text-slate-500 block">Verification Status</span>
                <span className="font-semibold text-emerald-700">Verified Live Record</span>
              </div>
            </div>

            {data.terms.length === 0 ? (
              <p className="text-xs text-slate-500 text-center py-6">No term results recorded yet.</p>
            ) : (
              <div className="space-y-5">
                {data.terms.map((t, idx) => (
                  <div key={idx} className="space-y-2">
                    <div className="flex items-center justify-between text-xs font-bold text-[#123d28] border-b border-slate-200 pb-1">
                      <span>
                        {t.sessionName} · {t.termName}
                      </span>
                      <span className="font-mono">
                        Total: {t.totalScore} · Average: {t.average}% · Grade: {t.grade}
                      </span>
                    </div>
                    <table className="w-full text-xs border-collapse">
                      <thead>
                        <tr className="bg-slate-100 text-slate-700 text-left">
                          <th className="p-2 border border-slate-200">Subject</th>
                          <th className="p-2 border border-slate-200 text-right">CA</th>
                          <th className="p-2 border border-slate-200 text-right">Exam</th>
                          <th className="p-2 border border-slate-200 text-right">Total</th>
                          <th className="p-2 border border-slate-200 text-center">Grade</th>
                          <th className="p-2 border border-slate-200">Remark</th>
                        </tr>
                      </thead>
                      <tbody>
                        {t.rows.map((r, ri) => (
                          <tr key={ri}>
                            <td className="p-2 border border-slate-200 font-medium">{r.subject}</td>
                            <td className="p-2 border border-slate-200 text-right font-mono">{r.ca ?? '-'}</td>
                            <td className="p-2 border border-slate-200 text-right font-mono">{r.exam ?? '-'}</td>
                            <td className="p-2 border border-slate-200 text-right font-mono font-semibold">{r.total}</td>
                            <td className="p-2 border border-slate-200 text-center font-mono font-bold">{r.grade}</td>
                            <td className="p-2 border border-slate-200">{r.remark}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

const NIGERIAN_TEMPLATE_CLASSES = `JSS 1 : A, B
JSS 2 : A, B
JSS 3 : A, B
SS 1 [Science] : A
SS 1 [Commercial] : A
SS 1 [Arts] : A
SS 2 [Science] : A
SS 2 [Commercial] : A
SS 2 [Arts] : A
SS 3 [Science] : A
SS 3 [Commercial] : A
SS 3 [Arts] : A`;

const NIGERIAN_TEMPLATE_SUBJECTS =
  'English Language, Mathematics, Civic Education, Digital Technologies, Basic Science:JSS, Basic Technology:JSS, Business Studies:JSS, Social Studies:JSS, Biology:Science, Chemistry:Science, Physics:Science, Further Mathematics:Science, Economics:Commercial/Arts, Financial Accounting:Commercial, Commerce:Commercial, Literature-in-English:Arts, Government:Arts, Christian Religious Studies:Arts';

const NIGERIAN_TEMPLATE_GRADES = `A1, 75, 100, Distinction
B2, 70, 74, Very Good
B3, 65, 69, Good
C4, 60, 64, Credit
C5, 55, 59, Credit
C6, 50, 54, Credit
D7, 45, 49, Pass
E8, 40, 44, Pass
F9, 0, 39, Fail`;

export function SchoolSetupWizardModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => Promise<void>;
}) {
  const [step, setStep] = useState(1);
  const [name, setName] = useState('');
  const [motto, setMotto] = useState('');
  const [address, setAddress] = useState('');
  const [stateName, setStateName] = useState('');
  const [lga, setLga] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [principalName, setPrincipalName] = useState('');
  const [currentSession, setCurrentSession] = useState('2025/2026');
  const [color, setColor] = useState('#1b6b44');
  const [logoUrl, setLogoUrl] = useState('');
  const [signDataUrl, setSignDataUrl] = useState('');
  const [classesText, setClassesText] = useState(NIGERIAN_TEMPLATE_CLASSES);
  const [subjectsText, setSubjectsText] = useState(NIGERIAN_TEMPLATE_SUBJECTS);
  const [termsText, setTermsText] = useState('First Term, Second Term, Third Term');
  const [gradesText, setGradesText] = useState(NIGERIAN_TEMPLATE_GRADES);
  const [assessText, setAssessText] = useState('1st CA, 20\n2nd CA, 20\nExamination, 60');
  const [feesText, setFeesText] = useState('Tuition Fee, 45000\nDevelopment Levy, 10000\nPTA Levy, 5000');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const readDataUrl = useDataUrlReader();

  const handleSubmit = async () => {
    if (!name.trim() || name.trim().length < 3) {
      setError('School name must be at least 3 characters.');
      setStep(1);
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      const res = await authFetch('/api/sms/wizard', {
        method: 'POST',
        body: JSON.stringify({
          name,
          address,
          phone,
          email,
          principalName,
          currentSession,
          logoUrl,
          smsProfile: {
            motto,
            state: stateName,
            lga,
            color,
            signDataUrl,
            caMax: 40,
            exMax: 60,
          },
          classesText,
          subjectsText,
          termsText,
          gradesText,
          assessText,
          feesText,
        }),
      });
      const data = (await res.json()) as { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to launch school');
      await onCreated();
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to create school');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/60 flex items-center justify-center p-4 overflow-y-auto">
      <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl max-w-3xl w-full p-6 space-y-5 my-8">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-neutral-800 pb-3">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-[#1b6b44] text-white flex items-center justify-center">
              <Building2 className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base font-bold text-slate-900 dark:text-white">New School Setup Wizard</h2>
              <p className="text-xs text-slate-500">Step {step} of 4 · Complete Nigerian Secondary Structure</p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="text-slate-400 hover:text-slate-600 cursor-pointer">
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="grid grid-cols-4 gap-2 text-xs">
          {['1. School Identity', '2. Branding & Crest', '3. Academic Setup', '4. Review & Launch'].map((lbl, idx) => (
            <button
              key={lbl}
              type="button"
              onClick={() => setStep(idx + 1)}
              className={`py-2 px-2.5 rounded-lg border text-left font-medium cursor-pointer ${
                step === idx + 1
                  ? 'bg-[#1b6b44] text-white border-[#1b6b44]'
                  : 'border-slate-200 dark:border-neutral-800 text-slate-600 dark:text-slate-300'
              }`}
            >
              {lbl}
            </button>
          ))}
        </div>

        {error && (
          <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-700">{error}</div>
        )}

        {step === 1 && (
          <div className="grid sm:grid-cols-2 gap-3 text-xs">
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">School Name *</label>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Crescent Model Secondary School"
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Motto</label>
              <input
                type="text"
                value={motto}
                onChange={(e) => setMotto(e.target.value)}
                placeholder="Knowledge and Integrity"
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Current Session</label>
              <input
                type="text"
                value={currentSession}
                onChange={(e) => setCurrentSession(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Street Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">State</label>
              <input
                type="text"
                value={stateName}
                onChange={(e) => setStateName(e.target.value)}
                placeholder="Lagos State"
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">LGA</label>
              <input
                type="text"
                value={lga}
                onChange={(e) => setLga(e.target.value)}
                placeholder="Eti-Osa"
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Official Phone</label>
              <input
                type="text"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Official Email</label>
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">Principal / Proprietor Name</label>
              <input
                type="text"
                value={principalName}
                onChange={(e) => setPrincipalName(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
              />
            </div>
          </div>
        )}

        {step === 2 && (
          <div className="grid sm:grid-cols-2 gap-4 text-xs">
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">School Theme Color</label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-10 h-9 rounded border border-slate-300 cursor-pointer"
                />
                <input
                  type="text"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="flex-1 px-3 py-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
            </div>
            <div>
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">School Crest / Logo</label>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg cursor-pointer hover:bg-slate-50">
                  <Upload className="w-3.5 h-3.5" /> Upload Logo
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      try {
                        setLogoUrl(await readDataUrl(f));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Logo upload failed');
                      }
                    }}
                  />
                </label>
                {logoUrl && <img src={logoUrl} alt="Crest" className="w-10 h-10 object-contain border rounded" />}
              </div>
            </div>
            <div className="sm:col-span-2">
              <label className="block font-semibold mb-1 text-slate-700 dark:text-slate-200">
                Principal Digital Signature (for Report Cards & Letters)
              </label>
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 px-3 py-2 border border-slate-300 dark:border-neutral-700 rounded-lg cursor-pointer hover:bg-slate-50">
                  <Upload className="w-3.5 h-3.5" /> Upload Signature
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      try {
                        setSignDataUrl(await readDataUrl(f));
                      } catch (err) {
                        setError(err instanceof Error ? err.message : 'Signature upload failed');
                      }
                    }}
                  />
                </label>
                {signDataUrl && <img src={signDataUrl} alt="Signature" className="h-10 object-contain border rounded px-2" />}
              </div>
            </div>
          </div>
        )}

        {step === 3 && (
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between">
              <p className="font-semibold text-slate-700 dark:text-slate-200">
                Customize Classes, Arms, Subjects, Terms, WAEC Grading & Fees
              </p>
              <button
                type="button"
                onClick={() => {
                  setClassesText(NIGERIAN_TEMPLATE_CLASSES);
                  setSubjectsText(NIGERIAN_TEMPLATE_SUBJECTS);
                  setGradesText(NIGERIAN_TEMPLATE_GRADES);
                }}
                className="inline-flex items-center gap-1 text-[#1b6b44] font-semibold hover:underline cursor-pointer"
              >
                <Sparkles className="w-3.5 h-3.5" /> Load Nigerian JSS/SSS Template
              </button>
            </div>
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="block font-semibold mb-1">Classes & Arms (Class [Stream] : Arms)</label>
                <textarea
                  rows={5}
                  value={classesText}
                  onChange={(e) => setClassesText(e.target.value)}
                  className="w-full p-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">WAEC Grading Bands (Grade, Min, Max, Remark)</label>
                <textarea
                  rows={5}
                  value={gradesText}
                  onChange={(e) => setGradesText(e.target.value)}
                  className="w-full p-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Subjects (comma-separated, optional :Stream)</label>
                <textarea
                  rows={2}
                  value={subjectsText}
                  onChange={(e) => setSubjectsText(e.target.value)}
                  className="w-full p-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Terms</label>
                <input
                  type="text"
                  value={termsText}
                  onChange={(e) => setTermsText(e.target.value)}
                  className="w-full p-2 border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div>
                <label className="block font-semibold mb-1">Assessments (Name, Max)</label>
                <textarea
                  rows={2}
                  value={assessText}
                  onChange={(e) => setAssessText(e.target.value)}
                  className="w-full p-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
              <div className="sm:col-span-2">
                <label className="block font-semibold mb-1">Fee Items (Item, Amount)</label>
                <textarea
                  rows={2}
                  value={feesText}
                  onChange={(e) => setFeesText(e.target.value)}
                  className="w-full p-2 font-mono border border-slate-300 dark:border-neutral-700 rounded-lg bg-white dark:bg-neutral-900"
                />
              </div>
            </div>
          </div>
        )}

        {step === 4 && (
          <div className="bg-slate-50 dark:bg-neutral-900 border border-slate-200 dark:border-neutral-800 rounded-xl p-4 space-y-2 text-xs">
            <div className="flex items-center gap-2 font-bold text-slate-900 dark:text-white text-sm">
              <FileCheck2 className="w-4 h-4 text-[#1b6b44]" /> Ready to Provision School Workspace
            </div>
            <p>
              <strong>School Name:</strong> {name || '(Not set)'} · <strong>Session:</strong> {currentSession}
            </p>
            <p>
              <strong>Location:</strong> {[address, lga, stateName].filter(Boolean).join(', ') || 'Not specified'}
            </p>
            <p>
              <strong>Configured Classes:</strong> {classesText.split('\n').filter(Boolean).length} levels/streams ·{' '}
              <strong>Subjects:</strong> {subjectsText.split(',').filter(Boolean).length}
            </p>
          </div>
        )}

        <div className="flex items-center justify-between pt-2 border-t border-slate-200 dark:border-neutral-800">
          <button
            type="button"
            disabled={step === 1}
            onClick={() => setStep((s) => Math.max(1, s - 1))}
            className="px-4 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium disabled:opacity-40 cursor-pointer"
          >
            Previous
          </button>
          {step < 4 ? (
            <button
              type="button"
              onClick={() => setStep((s) => Math.min(4, s + 1))}
              className="px-4 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white text-xs font-semibold cursor-pointer"
            >
              Next Step
            </button>
          ) : (
            <button
              type="button"
              disabled={submitting}
              onClick={() => void handleSubmit()}
              className="px-5 py-2 rounded-lg bg-[#1b6b44] hover:bg-[#145335] text-white text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 cursor-pointer"
            >
              {submitting && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
              Create & Launch School
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
