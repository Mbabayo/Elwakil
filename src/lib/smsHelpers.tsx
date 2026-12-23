import { useCallback, useEffect, useMemo, useState } from 'react';
import * as XLSX from 'xlsx';
import QRCode from 'qrcode';
import { AlertCircle, CheckCircle2, Info, X } from 'lucide-react';
import { getAuthHeader } from './firebase';
import type {
  GradeBandRecord,
  PromotionRuleConfig,
  SchoolSmsProfile,
  SchoolTermRecord,
  SmsBootstrapPayload,
  StudentRecord,
  StudentResultRecord,
} from '../types';

// =========================================================================
// CUSTOM IN-APP DIALOG & NOTIFICATION SYSTEM (No window.alert / window.confirm)
// =========================================================================
export interface DialogState {
  kind: 'alert' | 'confirm';
  title: string;
  message: string;
  confirmLabel?: string;
  tone?: 'default' | 'danger' | 'success';
  resolve?: (ok: boolean) => void;
}

export interface ToastNotice {
  id: number;
  message: string;
  tone: 'info' | 'success' | 'error';
}

export function useAppFeedback() {
  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [toasts, setToasts] = useState<ToastNotice[]>([]);

  const notify = useCallback((message: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.random();
    setToasts((prev) => [...prev.slice(-3), { id, message, tone }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const showAlert = useCallback((title: string, message: string, tone: 'default' | 'danger' | 'success' = 'default') => {
    return new Promise<void>((resolve) => {
      setDialog({
        kind: 'alert',
        title,
        message,
        tone,
        resolve: () => resolve(),
      });
    });
  }, []);

  const showConfirm = useCallback(
    (title: string, message: string, confirmLabel = 'Confirm', tone: 'default' | 'danger' = 'default') => {
      return new Promise<boolean>((resolve) => {
        setDialog({
          kind: 'confirm',
          title,
          message,
          confirmLabel,
          tone,
          resolve,
        });
      });
    },
    [],
  );

  const closeDialog = useCallback(
    (ok: boolean) => {
      if (dialog?.resolve) dialog.resolve(ok);
      setDialog(null);
    },
    [dialog],
  );

  return { dialog, toasts, notify, showAlert, showConfirm, closeDialog, setToasts };
}

export function AppFeedbackHost({
  dialog,
  toasts,
  onCloseDialog,
  onDismissToast,
}: {
  dialog: DialogState | null;
  toasts: ToastNotice[];
  onCloseDialog: (ok: boolean) => void;
  onDismissToast: (id: number) => void;
}) {
  return (
    <>
      {toasts.length > 0 && (
        <div className="no-print fixed top-4 right-4 z-[90] flex flex-col gap-2 max-w-sm w-full pointer-events-none px-4 sm:px-0">
          {toasts.map((t) => (
            <div
              key={t.id}
              className={`pointer-events-auto flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg border text-xs shadow-lg bg-white dark:bg-[#16221b] ${
                t.tone === 'error'
                  ? 'border-red-300 text-red-800 dark:border-red-800 dark:text-red-300'
                  : t.tone === 'success'
                    ? 'border-emerald-300 text-emerald-800 dark:border-emerald-800 dark:text-emerald-300'
                    : 'border-slate-200 text-slate-800 dark:border-neutral-700 dark:text-slate-100'
              }`}
            >
              {t.tone === 'error' ? (
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-600" />
              ) : t.tone === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-600" />
              ) : (
                <Info className="w-4 h-4 shrink-0 mt-0.5 text-[#1b6b44]" />
              )}
              <span className="flex-1 leading-relaxed">{t.message}</span>
              <button
                type="button"
                onClick={() => onDismissToast(t.id)}
                className="text-slate-400 hover:text-slate-600 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {dialog && (
        <div className="no-print fixed inset-0 z-[100] bg-black/50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-[#16221b] border border-slate-200 dark:border-neutral-800 rounded-xl max-w-md w-full p-5 space-y-4 shadow-xl">
            <h3 className="text-base font-bold text-slate-900 dark:text-white">{dialog.title}</h3>
            <p className="text-sm text-slate-600 dark:text-slate-300 whitespace-pre-line">{dialog.message}</p>
            <div className="flex items-center justify-end gap-2 pt-2">
              {dialog.kind === 'confirm' && (
                <button
                  type="button"
                  onClick={() => onCloseDialog(false)}
                  className="px-3.5 py-2 rounded-lg border border-slate-300 dark:border-neutral-700 text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-neutral-800 cursor-pointer"
                >
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={() => onCloseDialog(true)}
                className={`px-4 py-2 rounded-lg text-xs font-semibold text-white cursor-pointer ${
                  dialog.tone === 'danger'
                    ? 'bg-red-700 hover:bg-red-800'
                    : 'bg-[#1b6b44] hover:bg-[#145335]'
                }`}
              >
                {dialog.kind === 'confirm' ? dialog.confirmLabel || 'Confirm' : 'OK'}
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

// =========================================================================
// REACT SVG QR CODE COMPONENT (Zero innerHTML / zero dangerouslySetInnerHTML)
// =========================================================================
export function QrCodeSvg({
  value,
  size = 112,
  className = '',
}: {
  value: string;
  size?: number;
  className?: string;
}) {
  const qrData = useMemo(() => {
    try {
      const qr = QRCode.create(value || 'EMPTY', { errorCorrectionLevel: 'M' });
      const modules = qr.modules;
      const count = modules.size;
      const cells: Array<{ x: number; y: number }> = [];
      for (let y = 0; y < count; y++) {
        for (let x = 0; x < count; x++) {
          if (modules.get(y, x)) {
            cells.push({ x, y });
          }
        }
      }
      return { count, cells };
    } catch {
      return { count: 21, cells: [] };
    }
  }, [value]);

  const pad = 2;
  const vb = qrData.count + pad * 2;

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${vb} ${vb}`}
      className={`bg-white p-1 border border-slate-200 rounded ${className}`}
      role="img"
      aria-label={`QR Code for ${value}`}
    >
      <rect x={0} y={0} width={vb} height={vb} fill="#ffffff" />
      {qrData.cells.map((c) => (
        <rect key={`${c.x}_${c.y}`} x={c.x + pad} y={c.y + pad} width={1} height={1} fill="#111827" />
      ))}
    </svg>
  );
}

// =========================================================================
// CODE-128B BARCODE ENCODER & SVG COMPONENT (ISO/IEC 15417 compliant)
// =========================================================================
const CODE128_PATTERNS: string[] = [
  '212222', '222122', '222221', '121223', '121322', '131222', '122213', '122312', '132212', '221213',
  '221312', '231212', '112232', '122132', '122231', '113222', '123122', '123221', '223211', '221132',
  '221231', '213212', '223112', '312131', '311222', '321122', '321221', '312212', '322112', '322211',
  '212123', '212321', '232121', '111323', '131123', '131321', '112313', '132113', '132311', '211313',
  '231113', '231311', '112133', '112331', '132131', '113123', '113321', '133121', '313121', '211331',
  '231131', '213113', '213311', '213131', '311123', '311321', '331121', '312113', '312311', '332111',
  '314111', '221411', '431111', '111224', '111422', '121124', '121421', '141122', '141221', '112214',
  '112412', '122114', '122411', '142112', '142211', '241211', '221114', '413111', '241112', '134111',
  '111242', '121142', '121241', '114212', '124112', '124211', '411212', '421112', '421211', '212141',
  '214121', '412121', '111143', '111341', '131141', '114113', '114311', '411113', '411311', '113141',
  '114131', '311141', '411131', '211412', '211214', '211232', '2331112',
];

/** Returns an array of alternating bar/space widths starting with bar (index 0, 2, 4...) */
export function encodeCode128B(rawText: string): { widths: number[]; totalModules: number; cleanText: string } {
  const cleanText = String(rawText || 'STUDENT')
    .split('')
    .filter((ch) => {
      const c = ch.charCodeAt(0);
      return c >= 32 && c <= 126;
    })
    .join('') || 'STUDENT';

  const codes: number[] = [104]; // Start Code B
  let checksum = 104;
  for (let i = 0; i < cleanText.length; i++) {
    const val = cleanText.charCodeAt(i) - 32;
    codes.push(val);
    checksum += (i + 1) * val;
  }
  codes.push(checksum % 103);
  codes.push(106); // Stop pattern

  const widths: number[] = [];
  let totalModules = 0;
  for (const code of codes) {
    const pat = CODE128_PATTERNS[code] || CODE128_PATTERNS[0];
    for (let j = 0; j < pat.length; j++) {
      const w = Number(pat[j]);
      widths.push(w);
      totalModules += w;
    }
  }
  return { widths, totalModules, cleanText };
}

export function Barcode128Svg({
  value,
  height = 24,
  showLabel = true,
  className = '',
}: {
  value: string;
  height?: number;
  showLabel?: boolean;
  className?: string;
}) {
  const encoded = useMemo(() => encodeCode128B(value), [value]);
  const quiet = 6;
  const vbWidth = encoded.totalModules + quiet * 2;
  const bars: Array<{ x: number; w: number }> = [];
  let cursor = quiet;
  encoded.widths.forEach((w, idx) => {
    if (idx % 2 === 0) {
      bars.push({ x: cursor, w });
    }
    cursor += w;
  });

  return (
    <div className={`inline-flex flex-col items-center bg-white px-1 py-0.5 rounded ${className}`}>
      <svg
        width="100%"
        height={height}
        viewBox={`0 0 ${vbWidth} 100`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Barcode for ${encoded.cleanText}`}
      >
        <rect x={0} y={0} width={vbWidth} height={100} fill="#ffffff" />
        {bars.map((b, i) => (
          <rect key={i} x={b.x} y={0} width={b.w} height={100} fill="#111827" />
        ))}
      </svg>
      {showLabel && (
        <span className="text-[7px] leading-none font-mono font-bold tracking-wider text-slate-900 mt-0.5">
          {encoded.cleanText}
        </span>
      )}
    </div>
  );
}

// =========================================================================
// SPREADSHEET EXPORT & PARSE HELPERS (xlsx)
// =========================================================================
export function exportAoAToXlsx(filename: string, sheetName: string, aoa: unknown[][]) {
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31) || 'Sheet1');
  XLSX.writeFile(wb, filename);
}

export function exportAoAToCsv(filename: string, aoa: unknown[][]) {
  const esc = (v: unknown) => {
    const s = String(v ?? '');
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const csv = aoa.map((row) => row.map(esc).join(',')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export async function parseSpreadsheetFile(file: File): Promise<Array<Record<string, unknown>>> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const firstSheet = wb.SheetNames[0];
  if (!firstSheet) return [];
  const ws = wb.Sheets[firstSheet];
  return XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
}

// =========================================================================
// GRADING, WAEC CALCULATION, COMMENTS & POSITIONS
// =========================================================================
export function gradeForScore(
  score: number | null | undefined,
  grades: GradeBandRecord[],
): { grade: string; remark: string } {
  if (score === null || score === undefined || Number.isNaN(score)) {
    return { grade: '', remark: '' };
  }
  const r = Math.round(score);
  const sorted = [...grades].sort((a, b) => b.minScore - a.minScore);
  const found = sorted.find((g) => r >= g.minScore && r <= g.maxScore);
  return found ? { grade: found.grade, remark: found.remark } : { grade: '-', remark: '' };
}

export function computeOrdinal(n: number | null | undefined): string {
  if (!n || n <= 0) return '-';
  const mod100 = n % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${n}th`;
  switch (n % 10) {
    case 1:
      return `${n}st`;
    case 2:
      return `${n}nd`;
    case 3:
      return `${n}rd`;
    default:
      return `${n}th`;
  }
}

export function parseTraitsList(raw: string | undefined, fallback: string[]): string[] {
  if (!raw || !raw.trim()) return fallback;
  const list = raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
  return list.length > 0 ? list : fallback;
}

export interface FmCommentBand {
  minAvg: number;
  comment: string;
}

export function parseFmBands(raw: string | undefined): FmCommentBand[] {
  const defaults: FmCommentBand[] = [
    { minAvg: 75, comment: 'An outstanding performance. Keep up the high standard of excellence.' },
    { minAvg: 65, comment: 'A very good result. Consistent effort will take you to the top.' },
    { minAvg: 50, comment: 'A fair performance. More dedication is needed next term.' },
    { minAvg: 40, comment: 'Needs significant improvement across key subjects.' },
    { minAvg: 0, comment: 'Poor performance. Intensive remedial work is strongly advised.' },
  ];
  if (!raw || !raw.trim()) return defaults;
  const parsed = raw
    .split('\n')
    .map((line) => {
      const pipeIdx = line.indexOf('|');
      const colonIdx = line.indexOf(':');
      const idx = pipeIdx >= 0 ? pipeIdx : colonIdx;
      if (idx < 0) return null;
      const minAvg = Number(line.slice(0, idx).trim());
      const comment = line.slice(idx + 1).trim();
      if (Number.isNaN(minAvg) || !comment) return null;
      return { minAvg, comment };
    })
    .filter((x): x is FmCommentBand => Boolean(x))
    .sort((a, b) => b.minAvg - a.minAvg);
  return parsed.length > 0 ? parsed : defaults;
}

export function suggestFormMasterComment(
  avg: number | null,
  smsProfile?: SchoolSmsProfile | null,
  studentName = 'The student',
): string {
  if (avg === null || Number.isNaN(avg)) return '';
  const bands = parseFmBands(smsProfile?.fmBands);
  const hit = bands.find((b) => avg >= b.minAvg);
  return (hit?.comment || '').replace(/\{name\}/g, studentName);
}

export function getSubjectsForClass(
  boot: Pick<SmsBootstrapPayload, 'classes' | 'classArms' | 'classSubjects' | 'subjects'>,
  clsName: string,
): string[] {
  const norm = (s: string) => String(s || '').trim().toLowerCase();
  const targetNorm = norm(clsName);
  const armMatch = boot.classArms.find((c) => norm(c.name) === targetNorm);
  const baseNorm = armMatch ? norm(armMatch.baseClass) : '';
  const clsRow =
    boot.classes.find((c) => norm(c.name) === baseNorm || norm(c.name) === targetNorm) ||
    boot.classes.find((c) => targetNorm.startsWith(norm(c.name) + ' '));
  const mapped = clsRow ? boot.classSubjects.filter((m) => m.classId === clsRow.id).map((m) => m.subjectName) : [];
  const raw = mapped.length > 0 ? mapped : boot.subjects.map((s) => s.name);
  return Array.from(new Set(raw));
}

export function computeClassRanking(
  classStudents: StudentRecord[],
  results: StudentResultRecord[],
  subjectsOffered: string[],
  sessionName: string,
  termName: string,
) {
  const stats = classStudents.map((st) => {
    const rowResults = results.filter(
      (r) =>
        r.studentId === st.id &&
        r.sessionName === sessionName &&
        r.termName === termName &&
        (subjectsOffered.length === 0 || subjectsOffered.includes(r.subjectName)),
    );
    const valid = rowResults.filter((r) => r.caScore !== null || r.examScore !== null);
    const total = valid.reduce((sum, r) => sum + (r.caScore ?? 0) + (r.examScore ?? 0), 0);
    const count = valid.length;
    const offeredCount = subjectsOffered.length > 0 ? subjectsOffered.length : count;
    const avg = count > 0 && offeredCount > 0 ? total / offeredCount : 0;
    return { studentId: st.id, total, count, offeredCount, avg };
  });

  const ranked = [...stats].filter((s) => s.count > 0).sort((a, b) => b.avg - a.avg || b.total - a.total);
  const posMap = new Map<number, number>();
  let currentRank = 0;
  let prevAvg = -1;
  ranked.forEach((s, idx) => {
    const roundedAvg = Math.round(s.avg * 100);
    if (roundedAvg !== prevAvg) {
      currentRank = idx + 1;
      prevAvg = roundedAvg;
    }
    posMap.set(s.studentId, currentRank);
  });

  const statMap = new Map<number, { total: number; count: number; offeredCount: number; avg: number; pos: number | null }>();
  stats.forEach((s) => {
    statMap.set(s.studentId, {
      ...s,
      pos: posMap.get(s.studentId) ?? null,
    });
  });

  return statMap;
}

export function formatMoney(amount: number, symbol = '₦'): string {
  return `${symbol}${Number(amount || 0).toLocaleString('en-NG')}`;
}

export function parseCsvOrNewlineList(raw: string): string[] {
  return raw
    .split(/[\n,]/)
    .map((s) => s.trim())
    .filter(Boolean);
}

export async function downloadAttachmentSecure(attachmentId: number | string, filename: string, schoolId: number) {
  const auth = await getAuthHeader();
  const res = await fetch(`/api/sms/attachments/${encodeURIComponent(String(attachmentId))}/download`, {
    headers: {
      Authorization: auth,
      'x-school-id': String(schoolId),
    },
    credentials: 'same-origin',
  });
  if (!res.ok) throw new Error('Unable to download file');
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename || 'attachment';
  a.click();
  URL.revokeObjectURL(url);
}

export function useDataUrlReader() {
  return useCallback((file: File, maxBytes = 1_500_000): Promise<string> => {
    const readAsDataUrl = (f: Blob) =>
      new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === 'string') resolve(reader.result);
          else reject(new Error('Could not read file.'));
        };
        reader.onerror = () => reject(new Error('Failed to read file.'));
        reader.readAsDataURL(f);
      });

    return (async () => {
      const rawDataUrl = await readAsDataUrl(file);
      if (!file.type.startsWith('image/')) {
        if (file.size > maxBytes) {
          throw new Error(`File exceeds ${(maxBytes / 1_000_000).toFixed(1)} MB limit.`);
        }
        return rawDataUrl;
      }

      // If already compact and not overly large, return directly
      if (rawDataUrl.length <= maxBytes * 1.37 && file.size <= 900_000) {
        return rawDataUrl;
      }

      // Downscale large camera photos / screenshots cleanly while keeping crisp detail
      return new Promise<string>((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
          const maxDim = 1200;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            const ratio = Math.min(maxDim / width, maxDim / height);
            width = Math.max(1, Math.round(width * ratio));
            height = Math.max(1, Math.round(height * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            if (file.size <= maxBytes) resolve(rawDataUrl);
            else reject(new Error('Unable to process image in browser.'));
            return;
          }
          ctx.drawImage(img, 0, 0, width, height);

          const isPng = file.type === 'image/png' || file.type === 'image/webp';
          if (isPng) {
            const pngUrl = canvas.toDataURL('image/png');
            if (pngUrl.length <= maxBytes * 1.37) {
              resolve(pngUrl);
              return;
            }
          }
          // Fallback to progressive JPEG compression for huge images
          ctx.fillStyle = '#ffffff';
          ctx.globalCompositeOperation = 'destination-over';
          ctx.fillRect(0, 0, width, height);
          let quality = 0.86;
          let jpegUrl = canvas.toDataURL('image/jpeg', quality);
          while (jpegUrl.length > maxBytes * 1.37 && quality > 0.45) {
            quality -= 0.12;
            jpegUrl = canvas.toDataURL('image/jpeg', quality);
          }
          if (jpegUrl.length > maxBytes * 1.45) {
            reject(new Error(`Image is too large even after compression (${(maxBytes / 1_000_000).toFixed(1)} MB max).`));
            return;
          }
          resolve(jpegUrl);
        };
        img.onerror = () => reject(new Error('Unsupported or corrupted image file.'));
        img.src = rawDataUrl;
      });
    })();
  }, []);
}

export const DEFAULT_AFF_TRAITS = ['Punctuality', 'Neatness', 'Politeness', 'Honesty', 'Attentiveness'];
export const DEFAULT_PSY_TRAITS = ['Handwriting', 'Sports', 'Drawing', 'Verbal Fluency', 'Practical Skill'];

export const PERMISSION_LABELS: Record<string, string> = {
  settings: 'Manage settings',
  users: 'Manage users',
  students: 'Add / edit / delete students',
  scores: 'Enter scores (Form Master: own class only)',
  fees: 'Fees & receipts',
  results: 'View all results & documents',
  attend: 'Take attendance (Form Master: own class only)',
  teach: 'Teaching tools: lesson plans, questions, papers, CBT',
  jamb: 'Access JAMB CBT practice',
  supervise: 'Supervise teachers: view lesson plans, papers and class scans',
  spell: 'Use Spelling Master',
  domains: 'Affective and psychomotor domains and Form Master comments',
  own: 'View own result only',
};

export function computeTermAttendancePct(
  records: Array<{ status: string }>,
  totalDays: number,
): { present: number; late: number; absent: number; pct: number } {
  let present = 0;
  let late = 0;
  let absent = 0;
  records.forEach((r) => {
    if (r.status === 'P') present++;
    else if (r.status === 'L') late++;
    else absent++;
  });
  const denom = Math.max(1, totalDays || present + late + absent);
  const pct = Math.min(100, Math.round(((present + late * 0.5) * 100) / denom));
  return { present, late, absent, pct };
}

// =========================================================================
// APP THEME CUSTOMIZATION & VOICE CLONE STORAGE HELPERS
// =========================================================================
export interface AppThemePreset {
  id: string;
  name: string;
  primary: string;
  dark: string;
}

export const APP_THEME_PRESETS: AppThemePreset[] = [
  { id: 'forest', name: 'Forest Green', primary: '#1b6b44', dark: '#123d28' },
  { id: 'royal_blue', name: 'Classic Royal Blue', primary: '#1d4ed8', dark: '#1e3a8a' },
  { id: 'navy_teal', name: 'Ocean Teal & Navy', primary: '#0f766e', dark: '#1e293b' },
  { id: 'burgundy', name: 'Crimson & Gold', primary: '#b91c1c', dark: '#7f1d1d' },
  { id: 'indigo', name: 'Scholar Indigo', primary: '#4338ca', dark: '#312e81' },
  { id: 'emerald', name: 'Emerald Jade', primary: '#047857', dark: '#064e3b' },
];

export function darkenBrandHex(hex: string, factor = 0.34): string {
  const clean = (hex || '#1b6b44').trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return '#123d28';
  const r = Math.max(0, Math.round(parseInt(full.slice(0, 2), 16) * (1 - factor)));
  const g = Math.max(0, Math.round(parseInt(full.slice(2, 4), 16) * (1 - factor)));
  const b = Math.max(0, Math.round(parseInt(full.slice(4, 6), 16) * (1 - factor)));
  return `#${r.toString(16).padStart(2, '0')}${g.toString(16).padStart(2, '0')}${b.toString(16).padStart(2, '0')}`;
}

export function formatWhatsAppPhone(rawPhone: string | null | undefined): string {
  const digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('0') && digits.length === 11) {
    return `234${digits.slice(1)}`;
  }
  return digits;
}

export type VoiceRollCallLanguageMode = 'ha-NG' | 'ha-en' | 'en-NG';
export type VoiceEngineMode = 'natural_hausa' | 'ai_hausa' | 'ai_device';

export const GEMINI_VOICE_OPTIONS = [
  {
    id: 'Charon',
    gender: 'male' as const,
    defaultPitch: 0.88,
    label: 'Charon — Malam (Deep Northern Hausa Male)',
    personaStyle:
      'Authentic native Northern Nigerian Hausa male schoolteacher (Malam) from Misau, Bauchi State. Deep resonant baritone, native Kano/Bauchi Hausa tones, clear implosive/ejective consonants (ɓ, ɗ, ƙ, ƴ), crisp rolled r, natural Nigerian pronunciation of student names.',
  },
  {
    id: 'Orus',
    gender: 'male' as const,
    defaultPitch: 0.96,
    label: 'Orus — Malam (Warm Northern Hausa Male)',
    personaStyle:
      'Authentic native Northern Nigerian Hausa male schoolteacher (Malam) from Misau, Bauchi State. Warm, steady cadence, native Hausa high/low/falling tones, hooked consonants (ɓ, ɗ, ƙ, ƴ), crisp tapped r, natural Northern Nigerian name pronunciation.',
  },
  {
    id: 'Fenrir',
    gender: 'male' as const,
    defaultPitch: 0.94,
    label: 'Fenrir — Malam (Clear Energetic Hausa Male)',
    personaStyle:
      'Authentic native Northern Nigerian Hausa male schoolteacher (Malam) from Bauchi State. Energetic, authoritative classroom projection, native Hausa vowel lengths, tones, and natural Nigerian English loanwords.',
  },
  {
    id: 'Puck',
    gender: 'male' as const,
    defaultPitch: 1.0,
    label: 'Puck — Malam (Friendly Northern Hausa Male)',
    personaStyle:
      'Authentic native Northern Nigerian Hausa male schoolteacher (Malam) from Misau. Clear, engaging classroom tone, natural Hausa phonology, exact tonal rhythm, and warm Nigerian name delivery.',
  },
  {
    id: 'Kore',
    gender: 'female' as const,
    defaultPitch: 1.12,
    label: 'Kore — Malama (Clear Northern Hausa Female)',
    personaStyle:
      'Authentic native Northern Nigerian Hausa female schoolteacher (Malama) from Misau, Bauchi State. Clear, articulate classroom voice, native Kano/Bauchi Hausa tones, hooked consonants (ɓ, ɗ, ƙ, ƴ), crisp tapped r, natural Nigerian pronunciation of student names.',
  },
  {
    id: 'Aoede',
    gender: 'female' as const,
    defaultPitch: 1.16,
    label: 'Aoede — Malama (Warm Formal Hausa Female)',
    personaStyle:
      'Authentic native Northern Nigerian Hausa female schoolteacher (Malama) from Misau, Bauchi State. Warm, dignified classroom cadence, exact native Hausa phonology, vowel lengths, and natural Northern Nigerian accent.',
  },
  {
    id: 'Zephyr',
    gender: 'female' as const,
    defaultPitch: 1.2,
    label: 'Zephyr — Malama (Bright Friendly Hausa Female)',
    personaStyle:
      'Authentic native Northern Nigerian Hausa female schoolteacher (Malama) from Bauchi State. Bright, welcoming classroom diction, authentic Hausa tonal melody, and clear Nigerian name pronunciation.',
  },
] as const;

export function getGeminiVoiceMeta(voiceId?: string | null) {
  return GEMINI_VOICE_OPTIONS.find((v) => v.id === voiceId) || GEMINI_VOICE_OPTIONS[1];
}

export function getGeminiVoiceGender(voiceId?: string | null): 'male' | 'female' {
  return getGeminiVoiceMeta(voiceId).gender;
}

export const SILENT_UNLOCK_WAV =
  'data:audio/wav;base64,UklGRigAAABXQVZFZm10IBIAAAABAAEARKwAAIhYAQACABAAAABkYXRhAgAAAAEA';

export interface TeacherVoiceCloneProfile {
  voiceCloneId: string;
  voicePitch: number;
  voiceRate: number;
  voiceName?: string;
  languageMode: VoiceRollCallLanguageMode;
  voiceEngineMode: VoiceEngineMode;
  geminiVoice: string;
  voicePersonaStyle?: string;
  detectedGender?: 'male' | 'female' | null;
  voiceTrained: boolean;
  voiceActive: boolean;
  detectedPitchHz?: number | null;
  recordedDurationSec?: number | null;
  recordedAudioDataUrl?: string | null;
  replicatedVoiceId?: string | null;
  replicatedVoiceCreatedAt?: string | null;
  replicatedVoiceModel?: string | null;
  useReplicatedVoice?: boolean;
  updatedAt?: string;
}

export const VOICE_CLONE_UPDATED_EVENT = 'scholasticaq:voice-clone-updated';

export function getVoiceCloneStorageKey(schoolId: number, userId: number): string {
  return `scholasticaq_voice_clone_${schoolId}_${userId}`;
}

export function inferGeminiVoiceFromPitch(pitchHz?: number | null, voicePitch = 1.0): string {
  if (typeof pitchHz === 'number' && Number.isFinite(pitchHz)) {
    if (pitchHz <= 145) return 'Charon';
    if (pitchHz <= 172) return 'Orus';
    if (pitchHz <= 205) return 'Kore';
    return 'Aoede';
  }
  if (voicePitch < 0.92) return 'Charon';
  if (voicePitch >= 1.1) return 'Kore';
  return 'Orus';
}

export function isVoiceCloneActive(profile: Partial<TeacherVoiceCloneProfile> | null | undefined): boolean {
  if (!profile) return false;
  const hasVoiceTraining = Boolean(
    profile.voiceTrained ||
      profile.replicatedVoiceId ||
      (typeof profile.recordedAudioDataUrl === 'string' && profile.recordedAudioDataUrl.startsWith('data:audio/')),
  );
  return hasVoiceTraining && profile.voiceActive !== false;
}

function normalizeLanguageMode(raw: unknown): VoiceRollCallLanguageMode {
  if (raw === 'ha-en' || raw === 'en-NG' || raw === 'ha-NG') return raw;
  return 'ha-NG';
}

function normalizeVoiceEngineMode(raw: unknown): VoiceEngineMode {
  if (raw === 'natural_hausa' || raw === 'ai_hausa' || raw === 'ai_device') return raw;
  return 'ai_hausa';
}

function normalizeVoiceCloneProfile(raw: Partial<TeacherVoiceCloneProfile> | null | undefined): TeacherVoiceCloneProfile {
  const cleanAudio =
    typeof raw?.recordedAudioDataUrl === 'string' && raw.recordedAudioDataUrl.startsWith('data:audio/')
      ? raw.recordedAudioDataUrl
      : null;
  const cleanReplicatedId =
    typeof raw?.replicatedVoiceId === 'string' && raw.replicatedVoiceId.trim()
      ? raw.replicatedVoiceId.trim()
      : null;
  const pitch = Number.isFinite(Number(raw?.voicePitch)) ? Math.max(0.6, Math.min(1.6, Number(raw?.voicePitch))) : 1.0;
  const rate = Number.isFinite(Number(raw?.voiceRate)) ? Math.max(0.6, Math.min(1.5, Number(raw?.voiceRate))) : 0.95;
  const pitchHz =
    typeof raw?.detectedPitchHz === 'number' && Number.isFinite(raw.detectedPitchHz) ? Math.round(raw.detectedPitchHz) : null;
  const trained = Boolean(raw?.voiceTrained || cleanAudio || cleanReplicatedId);
  const validGeminiVoices = new Set(['Charon', 'Orus', 'Fenrir', 'Puck', 'Kore', 'Aoede', 'Zephyr']);
  const geminiVoice =
    typeof raw?.geminiVoice === 'string' && validGeminiVoices.has(raw.geminiVoice.trim())
      ? raw.geminiVoice.trim()
      : inferGeminiVoiceFromPitch(pitchHz, pitch);

  return {
    voiceCloneId: raw?.voiceCloneId?.trim() || 'teacher-cloned-voice-01',
    voicePitch: pitch,
    voiceRate: rate,
    voiceName: typeof raw?.voiceName === 'string' ? raw.voiceName : '',
    languageMode: normalizeLanguageMode(raw?.languageMode),
    voiceEngineMode: normalizeVoiceEngineMode(raw?.voiceEngineMode),
    geminiVoice,
    voicePersonaStyle: typeof raw?.voicePersonaStyle === 'string' ? raw.voicePersonaStyle.trim() : '',
    detectedGender: raw?.detectedGender === 'male' || raw?.detectedGender === 'female' ? raw.detectedGender : null,
    voiceTrained: trained,
    voiceActive: trained ? raw?.voiceActive !== false : false,
    detectedPitchHz: pitchHz,
    recordedDurationSec:
      typeof raw?.recordedDurationSec === 'number' && Number.isFinite(raw.recordedDurationSec)
        ? Number(raw.recordedDurationSec.toFixed(1))
        : null,
    recordedAudioDataUrl: cleanAudio,
    replicatedVoiceId: cleanReplicatedId,
    replicatedVoiceCreatedAt:
      typeof raw?.replicatedVoiceCreatedAt === 'string' ? raw.replicatedVoiceCreatedAt : null,
    replicatedVoiceModel:
      typeof raw?.replicatedVoiceModel === 'string' ? raw.replicatedVoiceModel : null,
    useReplicatedVoice: cleanReplicatedId ? raw?.useReplicatedVoice !== false : false,
    updatedAt: typeof raw?.updatedAt === 'string' ? raw.updatedAt : undefined,
  };
}

export function loadTeacherVoiceClone(schoolId: number, userId: number): TeacherVoiceCloneProfile {
  try {
    const raw = localStorage.getItem(getVoiceCloneStorageKey(schoolId, userId));
    if (!raw) return normalizeVoiceCloneProfile(null);
    return normalizeVoiceCloneProfile(JSON.parse(raw) as Partial<TeacherVoiceCloneProfile>);
  } catch {
    return normalizeVoiceCloneProfile(null);
  }
}

export function resolveActiveTeacherVoiceClone(
  schoolId: number,
  userId: number,
  serverProfile?: Partial<TeacherVoiceCloneProfile> | null,
): TeacherVoiceCloneProfile {
  const local = loadTeacherVoiceClone(schoolId, userId);
  if (!serverProfile) return local;
  const server = normalizeVoiceCloneProfile(serverProfile);
  const localTs = local.updatedAt ? Date.parse(local.updatedAt) || 0 : 0;
  const serverTs = server.updatedAt ? Date.parse(server.updatedAt) || 0 : 0;

  // Keep newer local profile if the teacher just updated voice/gender/language locally
  if (local.voiceTrained && localTs > serverTs) {
    if ((!local.recordedAudioDataUrl && server.recordedAudioDataUrl) || (!local.replicatedVoiceId && server.replicatedVoiceId)) {
      const merged = {
        ...local,
        recordedAudioDataUrl: local.recordedAudioDataUrl || server.recordedAudioDataUrl,
        replicatedVoiceId: local.replicatedVoiceId || server.replicatedVoiceId,
        replicatedVoiceCreatedAt: local.replicatedVoiceCreatedAt || server.replicatedVoiceCreatedAt,
        replicatedVoiceModel: local.replicatedVoiceModel || server.replicatedVoiceModel,
        useReplicatedVoice: local.replicatedVoiceId ? local.useReplicatedVoice : server.useReplicatedVoice,
      };
      saveTeacherVoiceClone(schoolId, userId, merged, false);
      return merged;
    }
    return local;
  }

  // Prefer server if trained & newer (or local has no trained profile yet)
  if (server.voiceTrained && (!local.voiceTrained || serverTs >= localTs)) {
    const merged: TeacherVoiceCloneProfile = {
      ...server,
      recordedAudioDataUrl: server.recordedAudioDataUrl || local.recordedAudioDataUrl || null,
      replicatedVoiceId: server.replicatedVoiceId || local.replicatedVoiceId || null,
      replicatedVoiceCreatedAt: server.replicatedVoiceCreatedAt || local.replicatedVoiceCreatedAt || null,
      replicatedVoiceModel: server.replicatedVoiceModel || local.replicatedVoiceModel || null,
      useReplicatedVoice: server.replicatedVoiceId
        ? server.useReplicatedVoice
        : local.replicatedVoiceId
          ? local.useReplicatedVoice
          : false,
      voicePersonaStyle: server.voicePersonaStyle || local.voicePersonaStyle || '',
      voiceActive: localTs > serverTs ? local.voiceActive : server.voiceActive,
    };
    saveTeacherVoiceClone(schoolId, userId, merged, false);
    return merged;
  }
  if (!local.voiceTrained && server.voiceTrained) {
    saveTeacherVoiceClone(schoolId, userId, server, false);
    return server;
  }
  if (local.voiceTrained && !local.recordedAudioDataUrl && server.recordedAudioDataUrl) {
    const merged = { ...local, recordedAudioDataUrl: server.recordedAudioDataUrl };
    saveTeacherVoiceClone(schoolId, userId, merged, false);
    return merged;
  }
  return local;
}

export function saveTeacherVoiceClone(
  schoolId: number,
  userId: number,
  profile: Partial<TeacherVoiceCloneProfile>,
  broadcast = true,
): TeacherVoiceCloneProfile {
  const normalized = normalizeVoiceCloneProfile({
    ...profile,
    updatedAt: profile.updatedAt || new Date().toISOString(),
  });
  const key = getVoiceCloneStorageKey(schoolId, userId);
  try {
    localStorage.setItem(key, JSON.stringify(normalized));
  } catch {
    try {
      localStorage.setItem(
        key,
        JSON.stringify({
          ...normalized,
          recordedAudioDataUrl: null,
        }),
      );
    } catch {
      // Ignore storage quota errors cleanly
    }
  }
  if (broadcast && typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent(VOICE_CLONE_UPDATED_EVENT, {
        detail: { schoolId, userId, profile: normalized },
      }),
    );
  }
  return normalized;
}

export function buildRollCallSpeechScript(
  kind: 'call' | 'confirm' | 'intro' | 'sample',
  languageMode: VoiceRollCallLanguageMode,
  data: {
    fullName?: string;
    firstName?: string;
    status?: 'P' | 'A' | 'L';
    className?: string;
    teacherName?: string;
    studentSex?: string | null;
    teacherGender?: 'male' | 'female' | null;
  } = {},
): string {
  const fullName = (data.fullName || 'Ɗalibi').trim();
  const firstName = (data.firstName || fullName.split(' ')[0] || fullName).trim();
  const cls = (data.className || 'aji').trim();
  const isFemaleTeacher = data.teacherGender === 'female';
  const defaultTitle = isFemaleTeacher ? 'Malama' : 'Malam';
  const teacher = (data.teacherName || defaultTitle).trim();
  const st = data.status || 'P';
  const sexStr = String(data.studentSex || '').trim().toLowerCase();
  const isFemaleStudent = sexStr === 'f' || sexStr === 'female' || sexStr === 'mace';
  const askHere = isFemaleStudent ? 'Kina nan?' : 'Kana nan?';
  const pronounIs = isFemaleStudent ? 'tana' : 'yana';
  const pronounNeg = isFemaleStudent ? 'ba ta' : 'ba ya';
  const pronounPast = isFemaleStudent ? 'ta yi' : 'ya yi';
  const teacherCopula = isFemaleTeacher ? 'Ni ce' : 'Ni ne';

  if (languageMode === 'ha-NG') {
    if (kind === 'intro') {
      return `Assalamu alaikum ɗalibai. ${teacherCopula} ${teacher}. Za mu fara kiran sunayen ajin ${cls}. Ku amsa da Ina nan ko A'a.`;
    }
    if (kind === 'sample') {
      return `Assalamu alaikum ɗalibai. ${teacherCopula} ${teacher}. Ina kiran sunan ${fullName}. ${isFemaleStudent ? 'Kina nan ko ba ki nan?' : 'Kana nan ko ba ka nan?'}`;
    }
    if (kind === 'confirm') {
      if (st === 'P') return `Madalla, ${firstName} ${pronounIs} nan.`;
      if (st === 'A') return `An rubuta ${firstName} ${pronounNeg} nan.`;
      return `An rubuta ${firstName} ${pronounPast} latti.`;
    }
    return `Sunan ɗalibi: ${fullName}. ${askHere}`;
  }

  if (languageMode === 'ha-en') {
    if (kind === 'intro') {
      return `Assalamu alaikum class. Rolling call for ${cls}. Ku amsa Present ko Ina nan.`;
    }
    if (kind === 'sample') {
      return `Assalamu alaikum class. Calling ${fullName}. ${askHere} Present or Absent?`;
    }
    if (kind === 'confirm') {
      if (st === 'P') return `Madalla, ${firstName} marked Present.`;
      if (st === 'A') return `An rubuta ${firstName} marked Absent.`;
      return `An rubuta ${firstName} marked Late.`;
    }
    return `Calling ${fullName}. ${askHere}`;
  }

  if (kind === 'intro') {
    return `Good morning class. Rolling attendance for ${cls}. Please respond Present or Absent.`;
  }
  if (kind === 'sample') {
    return `Good morning class. Calling ${fullName}. Please respond Present or Absent.`;
  }
  if (kind === 'confirm') {
    const label = st === 'P' ? 'Present' : st === 'A' ? 'Absent' : 'Late';
    return `${firstName} marked ${label}.`;
  }
  return `Calling ${fullName}.`;
}

export async function analyzeRecordedVoiceSample(blob: Blob): Promise<{
  pitchHz: number | null;
  suggestedPitch: number;
  durationSec: number | null;
}> {
  if (typeof window === 'undefined' || blob.size === 0) {
    return { pitchHz: null, suggestedPitch: 1.0, durationSec: null };
  }
  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!AudioCtx) {
    return { pitchHz: null, suggestedPitch: 1.0, durationSec: null };
  }
  let ctx: AudioContext | null = null;
  try {
    ctx = new AudioCtx();
    const arrayBuf = await blob.arrayBuffer();
    const audioBuf = await ctx.decodeAudioData(arrayBuf.slice(0));
    const durationSec = Number(audioBuf.duration.toFixed(1));
    const samples = audioBuf.getChannelData(0);
    const sampleRate = audioBuf.sampleRate;
    const frameSize = Math.min(2048, samples.length);
    if (frameSize < 512) {
      return { pitchHz: null, suggestedPitch: 1.0, durationSec };
    }

    const minLag = Math.floor(sampleRate / 320); // max ~320 Hz
    const maxLag = Math.min(Math.floor(sampleRate / 70), Math.floor(frameSize / 2)); // min ~70 Hz
    const pitchEstimates: number[] = [];

    for (let offset = 0; offset + frameSize <= samples.length && pitchEstimates.length < 18; offset += frameSize) {
      let rms = 0;
      for (let i = 0; i < frameSize; i += 1) {
        const v = samples[offset + i] || 0;
        rms += v * v;
      }
      rms = Math.sqrt(rms / frameSize);
      if (rms < 0.015) continue;

      let bestLag = -1;
      let bestCorr = 0;
      for (let lag = minLag; lag <= maxLag; lag += 1) {
        let corr = 0;
        let energyA = 0;
        let energyB = 0;
        for (let i = 0; i < frameSize - lag; i += 1) {
          const a = samples[offset + i] || 0;
          const b = samples[offset + i + lag] || 0;
          corr += a * b;
          energyA += a * a;
          energyB += b * b;
        }
        const denom = Math.sqrt(energyA * energyB);
        const normCorr = denom > 0 ? corr / denom : 0;
        if (normCorr > bestCorr) {
          bestCorr = normCorr;
          bestLag = lag;
        }
      }
      if (bestLag > 0 && bestCorr > 0.45) {
        pitchEstimates.push(sampleRate / bestLag);
      }
    }

    if (pitchEstimates.length === 0) {
      return { pitchHz: null, suggestedPitch: 1.0, durationSec };
    }
    pitchEstimates.sort((a, b) => a - b);
    const medianHz = Math.round(pitchEstimates[Math.floor(pitchEstimates.length / 2)]);
    const rawRatio = medianHz / 155;
    const clampedPitch = Math.max(0.75, Math.min(1.35, rawRatio));
    const suggestedPitch = Number((Math.round(clampedPitch * 20) / 20).toFixed(2));
    return { pitchHz: medianHz, suggestedPitch, durationSec };
  } catch {
    return { pitchHz: null, suggestedPitch: 1.0, durationSec: null };
  } finally {
    if (ctx) {
      void ctx.close().catch(() => undefined);
    }
  }
}

const FEMALE_VOICE_NAME_RE =
  /\b(female|woman|girl|ezinne|isha|amina|fatima|zainab|halima|aira|zira|hazel|susan|libby|sonia|mai|clara|natasha|neerja|aditi|raveena|asha|samantha|victoria|karen|moira|tessa|serena|fiona|veena|lekha|ava|emma|olivia|aria|jenny|michelle|ana|kathy|alice|allison|kate|heera|kalpana|swara|leah|chilaka)\b/i;
const MALE_VOICE_NAME_RE =
  /\b(male|man|boy|abeo|femi|musa|ibrahim|sani|bello|david|mark|george|ryan|thomas|arthur|oliver|richard|james|alex|fred|rishi|prabhat|guy|andrew|christopher|eric|roger|steffan|liam|connor|william|hemant|ravi|madhur|daniel|gordon|luke|alfie)\b/i;

export function inferBrowserVoiceGender(voice?: SpeechSynthesisVoice | null): 'male' | 'female' | null {
  if (!voice?.name) return null;
  if (FEMALE_VOICE_NAME_RE.test(voice.name)) return 'female';
  if (MALE_VOICE_NAME_RE.test(voice.name)) return 'male';
  return null;
}

export function isNativeHausaBrowserVoice(voice?: SpeechSynthesisVoice | null): boolean {
  if (!voice) return false;
  const lang = (voice.lang || '').toLowerCase();
  const name = (voice.name || '').toLowerCase();
  return lang.startsWith('ha') || name.includes('hausa');
}

export function pickVoiceForTeacherClone(
  preferredName?: string,
  languageMode: VoiceRollCallLanguageMode = 'ha-NG',
  preferredGender?: 'male' | 'female' | null,
): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0) return null;
  if (preferredName) {
    const exact = voices.find((v) => v.name === preferredName);
    if (exact) {
      const exactGender = inferBrowserVoiceGender(exact);
      if (!preferredGender || !exactGender || exactGender === preferredGender) {
        return exact;
      }
    }
  }

  const scoreVoice = (v: SpeechSynthesisVoice): number => {
    const lang = v.lang.toLowerCase();
    const name = v.name.toLowerCase();
    const vGender = inferBrowserVoiceGender(v);
    let score = 0;

    if ((languageMode === 'ha-NG' || languageMode === 'ha-en') && (lang.startsWith('ha') || name.includes('hausa'))) {
      score += 200;
    } else if (lang.includes('en-ng') || name.includes('nigeria')) {
      score += 110;
    } else if (/^en-(gh|ke|za|tz|ug)/.test(lang) || /(ghana|kenya|africa|south africa)/.test(name)) {
      score += 80;
    } else if (lang.startsWith('en-gb') || name.includes('united kingdom') || name.includes('british')) {
      score += 45;
    } else if (lang.startsWith('en')) {
      score += 25;
    }

    if (preferredGender) {
      if (vGender === preferredGender) score += 120;
      else if (vGender && vGender !== preferredGender) score -= 90;
    }
    if (v.localService) score += 2;
    return score;
  };

  const sorted = [...voices].sort((a, b) => scoreVoice(b) - scoreVoice(a));
  return sorted[0] || null;
}

export function resolveBrowserSpeechPitch(
  chosenVoice: SpeechSynthesisVoice | null,
  targetGender: 'male' | 'female',
  basePitch = 1.0,
): number {
  const voiceGender = inferBrowserVoiceGender(chosenVoice);
  const clamped = Math.max(0.65, Math.min(1.5, basePitch || 1.0));
  if (voiceGender === targetGender) {
    return targetGender === 'female' ? Math.max(1.02, clamped) : Math.min(1.0, clamped);
  }
  // When browser lacks a gender-matched voice (or only offers opposite/neutral voice), shift pitch distinctly
  if (targetGender === 'female') {
    return Math.max(1.18, Math.min(1.42, clamped < 1.1 ? 1.22 : clamped));
  }
  return Math.min(0.86, Math.max(0.7, clamped > 0.92 ? 0.82 : clamped));
}

export function sanitizeSpeechForBrowserTts(text: string, hasNativeHausaVoice = false): string {
  if (hasNativeHausaVoice) {
    return text.trim();
  }
  const normalized = text
    .replace(/[ɗ]/g, 'd')
    .replace(/[Ɗ]/g, 'D')
    .replace(/[ɓ]/g, 'b')
    .replace(/[Ɓ]/g, 'B')
    .replace(/[ƙ]/g, 'k')
    .replace(/[Ƙ]/g, 'K')
    .replace(/[ƴ]/g, 'y')
    .replace(/[Ƴ]/g, 'Y')
    .replace(/['’`]/g, '');

  // Phonetic approximation so non-Hausa device voices read Hausa roll call words naturally
  return normalized
    .replace(/\bAssalamu alaikum\b/gi, 'Ah-sah-lah-moo ah-lay-koom')
    .replace(/\bdalibai\b/gi, 'dah-lee-bye')
    .replace(/\bSunan dalibi\b/gi, 'Soo-nahn dah-lee-bee')
    .replace(/\bZa mu fara kiran sunayen ajin\b/gi, 'Zah moo fah-rah kee-rahn soo-nah-yen ah-jin')
    .replace(/\bKu amsa da Ina nan ko Aa\b/gi, 'Koo ahm-sah dah Ee-nah nahn ko ah-ah')
    .replace(/\bKu amsa Present ko Ina nan\b/gi, 'Koo ahm-sah Present ko Ee-nah nahn')
    .replace(/\bIna kiran sunan\b/gi, 'Ee-nah kee-rahn soo-nahn')
    .replace(/\bKana nan ko ba ka nan\b/gi, 'Kah-nah nahn ko bah kah nahn')
    .replace(/\bKina nan ko ba ki nan\b/gi, 'Kee-nah nahn ko bah kee nahn')
    .replace(/\bKana nan\b/gi, 'Kah-nah nahn')
    .replace(/\bKina nan\b/gi, 'Kee-nah nahn')
    .replace(/\bMadalla\b/gi, 'Mah-dah-lah')
    .replace(/\bAn rubuta\b/gi, 'Ahn roo-boo-tah')
    .replace(/\bba ya nan\b/gi, 'bah yah nahn')
    .replace(/\bba ta nan\b/gi, 'bah tah nahn')
    .replace(/\byana nan\b/gi, 'yah-nah nahn')
    .replace(/\btana nan\b/gi, 'tah-nah nahn')
    .replace(/\bya yi latti\b/gi, 'yah yee lah-tee')
    .replace(/\bta yi latti\b/gi, 'tah yee lah-tee')
    .replace(/\bNi ne\b/gi, 'Nee neh')
    .replace(/\bNi ce\b/gi, 'Nee cheh')
    .replace(/\bMalama\b/gi, 'Mah-lah-mah')
    .replace(/\bMalam\b/gi, 'Mah-lahm');
}

export type MicPermissionState = 'granted' | 'denied' | 'prompt' | 'unknown';

export async function queryMicrophonePermission(): Promise<MicPermissionState> {
  if (typeof navigator === 'undefined') return 'unknown';
  try {
    if (navigator.permissions && typeof navigator.permissions.query === 'function') {
      const status = await navigator.permissions.query({ name: 'microphone' as PermissionName });
      if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
        return status.state;
      }
    }
  } catch {
    // Permissions API not supported or microphone descriptor unavailable in this browser
  }
  return 'unknown';
}

export async function requestMicrophonePermission(): Promise<{
  granted: boolean;
  state: MicPermissionState;
  error?: string;
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices || typeof navigator.mediaDevices.getUserMedia !== 'function') {
    return {
      granted: false,
      state: 'denied',
      error: 'Microphone recording is not supported in this browser or context (requires HTTPS).',
    };
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    stream.getTracks().forEach((track) => {
      try {
        track.stop();
      } catch {
        // ignore stop errors
      }
    });
    return { granted: true, state: 'granted' };
  } catch (err) {
    const errName = err instanceof DOMException ? err.name : err instanceof Error ? err.name : '';
    if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError' || errName === 'SecurityError') {
      return {
        granted: false,
        state: 'denied',
        error:
          'Microphone permission was blocked. Tap the lock/settings icon in your browser address bar, set Microphone to Allow, then tap Allow Microphone again.',
      };
    }
    if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
      return {
        granted: false,
        state: 'denied',
        error: 'No microphone was detected on this device.',
      };
    }
    if (errName === 'NotReadableError' || errName === 'TrackStartError') {
      return {
        granted: false,
        state: 'denied',
        error: 'Your microphone is currently in use by another app or tab.',
      };
    }
    return {
      granted: false,
      state: 'denied',
      error: err instanceof Error ? err.message : 'Unable to access microphone.',
    };
  }
}

// =========================================================================
// STUDENT STREAMS, 1ST–3RD TERM CUMULATIVE RESULTS & ADMIN PROMOTION RULES
// =========================================================================
export const STREAM_DEPARTMENTS = ['Science', 'Arts', 'Commercial', 'General'] as const;

export const DEFAULT_PROMOTION_RULES: PromotionRuleConfig = {
  enableCumulativeDefault: false,
  promoteMinAvg: 50,
  passMinAvg: 40,
  weightingMode: 'average_of_terms',
  termWeights: { first: 30, second: 30, third: 40 },
  promoteLabel: 'PROMOTED',
  passLabel: 'PASS',
  repeatLabel: 'REPEAT',
};

export function resolvePromotionRules(smsProfile?: SchoolSmsProfile | null): PromotionRuleConfig {
  const raw = smsProfile?.promotionCfg;
  const promoteMinAvg =
    typeof raw?.promoteMinAvg === 'number' && Number.isFinite(raw.promoteMinAvg)
      ? Math.max(0, Math.min(100, raw.promoteMinAvg))
      : DEFAULT_PROMOTION_RULES.promoteMinAvg;
  const passMinAvg =
    typeof raw?.passMinAvg === 'number' && Number.isFinite(raw.passMinAvg)
      ? Math.max(0, Math.min(promoteMinAvg, raw.passMinAvg))
      : Math.min(promoteMinAvg, DEFAULT_PROMOTION_RULES.passMinAvg);

  return {
    enableCumulativeDefault: Boolean(raw?.enableCumulativeDefault),
    promoteMinAvg,
    passMinAvg,
    weightingMode: raw?.weightingMode === 'weighted_terms' ? 'weighted_terms' : 'average_of_terms',
    termWeights: {
      first: Number(raw?.termWeights?.first ?? 30) || 0,
      second: Number(raw?.termWeights?.second ?? 30) || 0,
      third: Number(raw?.termWeights?.third ?? 40) || 0,
    },
    promoteLabel: String(raw?.promoteLabel || DEFAULT_PROMOTION_RULES.promoteLabel).trim() || 'PROMOTED',
    passLabel: String(raw?.passLabel || DEFAULT_PROMOTION_RULES.passLabel).trim() || 'PASS',
    repeatLabel: String(raw?.repeatLabel || DEFAULT_PROMOTION_RULES.repeatLabel).trim() || 'REPEAT',
  };
}

export function resolveTermSlotNames(terms: SchoolTermRecord[]): {
  first: string;
  second: string;
  third: string;
} {
  const ordered = [...terms].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0));
  const findTerm = (regex: RegExp, fallbackIdx: number, def: string) =>
    ordered.find((t) => regex.test(t.name))?.name || ordered[fallbackIdx]?.name || def;
  return {
    first: findTerm(/first|1st|\bterm\s*1\b/i, 0, 'First Term'),
    second: findTerm(/second|2nd|\bterm\s*2\b/i, 1, 'Second Term'),
    third: findTerm(/third|3rd|\bterm\s*3\b/i, 2, 'Third Term'),
  };
}

export function computeTermCombinedScore(
  t1: number | null,
  t2: number | null,
  t3: number | null,
  rules: PromotionRuleConfig,
): number | null {
  const entries: Array<{ val: number; w: number }> = [];
  if (t1 !== null && !Number.isNaN(t1)) entries.push({ val: t1, w: Math.max(0, rules.termWeights.first) });
  if (t2 !== null && !Number.isNaN(t2)) entries.push({ val: t2, w: Math.max(0, rules.termWeights.second) });
  if (t3 !== null && !Number.isNaN(t3)) entries.push({ val: t3, w: Math.max(0, rules.termWeights.third) });
  if (entries.length === 0) return null;

  if (rules.weightingMode === 'weighted_terms') {
    const wSum = entries.reduce((acc, e) => acc + e.w, 0);
    if (wSum > 0) {
      return entries.reduce((acc, e) => acc + e.val * (e.w / wSum), 0);
    }
  }
  return entries.reduce((acc, e) => acc + e.val, 0) / entries.length;
}

export interface PromotionDecisionResult {
  status: 'PROMOTED' | 'PASS' | 'REPEAT' | 'PENDING';
  label: string;
  tone: 'emerald' | 'amber' | 'rose' | 'slate';
}

export function evaluatePromotionDecision(
  cumulativeAvg: number | null,
  rules: PromotionRuleConfig,
): PromotionDecisionResult {
  if (cumulativeAvg === null || Number.isNaN(cumulativeAvg)) {
    return { status: 'PENDING', label: 'PENDING', tone: 'slate' };
  }
  if (cumulativeAvg >= rules.promoteMinAvg) {
    return { status: 'PROMOTED', label: rules.promoteLabel || 'PROMOTED', tone: 'emerald' };
  }
  if (cumulativeAvg >= rules.passMinAvg) {
    return { status: 'PASS', label: rules.passLabel || 'PASS', tone: 'amber' };
  }
  return { status: 'REPEAT', label: rules.repeatLabel || 'REPEAT', tone: 'rose' };
}

export interface StudentCumulativeSubjectRow {
  subjectName: string;
  firstTerm: number | null;
  secondTerm: number | null;
  thirdTerm: number | null;
  cumulative: number | null;
}

export interface StudentCumulativeSummary {
  studentId: number;
  firstTermAvg: number | null;
  secondTermAvg: number | null;
  thirdTermAvg: number | null;
  cumulativeTotal: number;
  cumulativeAvg: number | null;
  subjectCount: number;
  pos: number | null;
  decision: PromotionDecisionResult;
  subjects: StudentCumulativeSubjectRow[];
}

export function computeCumulativeClassStats(
  classStudents: StudentRecord[],
  results: StudentResultRecord[],
  subjectsOffered: string[],
  sessionName: string,
  terms: SchoolTermRecord[],
  rules: PromotionRuleConfig,
): Map<number, StudentCumulativeSummary> {
  const slots = resolveTermSlotNames(terms);
  const norm = (s: string) => s.trim().toLowerCase();

  const matchesTerm = (termName: string, target: string, regex: RegExp) =>
    norm(termName) === norm(target) || regex.test(termName);

  const rawStats = classStudents.map((st) => {
    const stRows = results.filter((r) => r.studentId === st.id && r.sessionName === sessionName);
    const subjSet = new Set(subjectsOffered);
    if (subjSet.size === 0) {
      stRows.forEach((r) => subjSet.add(r.subjectName));
    }
    const subList = Array.from(subjSet);

    const subjectRows: StudentCumulativeSubjectRow[] = subList.map((sub) => {
      const subRows = stRows.filter((r) => r.subjectName === sub);
      const pickTotal = (target: string, regex: RegExp) => {
        const hit = subRows.find((r) => matchesTerm(r.termName, target, regex));
        if (!hit || (hit.caScore === null && hit.examScore === null)) return null;
        return (hit.caScore ?? 0) + (hit.examScore ?? 0);
      };
      const firstTerm = pickTotal(slots.first, /first|1st|\bterm\s*1\b/i);
      const secondTerm = pickTotal(slots.second, /second|2nd|\bterm\s*2\b/i);
      const thirdTerm = pickTotal(slots.third, /third|3rd|\bterm\s*3\b/i);
      const cumulative = computeTermCombinedScore(firstTerm, secondTerm, thirdTerm, rules);
      return { subjectName: sub, firstTerm, secondTerm, thirdTerm, cumulative };
    });

    const termAvg = (vals: Array<number | null>) => {
      const valid = vals.filter((v): v is number => v !== null);
      if (valid.length === 0) return null;
      const divisor = subjectsOffered.length > 0 ? subjectsOffered.length : valid.length;
      return valid.reduce((a, b) => a + b, 0) / divisor;
    };

    const validCumSubjects = subjectRows.filter((r) => r.cumulative !== null);
    const cumulativeTotal = validCumSubjects.reduce((sum, r) => sum + (r.cumulative ?? 0), 0);
    const cumDivisor = subjectsOffered.length > 0 ? subjectsOffered.length : validCumSubjects.length;
    const cumulativeAvg = validCumSubjects.length > 0 && cumDivisor > 0 ? cumulativeTotal / cumDivisor : null;

    return {
      studentId: st.id,
      firstTermAvg: termAvg(subjectRows.map((r) => r.firstTerm)),
      secondTermAvg: termAvg(subjectRows.map((r) => r.secondTerm)),
      thirdTermAvg: termAvg(subjectRows.map((r) => r.thirdTerm)),
      cumulativeTotal,
      cumulativeAvg,
      subjectCount: validCumSubjects.length,
      subjects: subjectRows,
      decision: evaluatePromotionDecision(cumulativeAvg, rules),
    };
  });

  const ranked = [...rawStats]
    .filter((s) => s.cumulativeAvg !== null)
    .sort((a, b) => (b.cumulativeAvg ?? 0) - (a.cumulativeAvg ?? 0) || b.cumulativeTotal - a.cumulativeTotal);
  const posMap = new Map<number, number>();
  let currentRank = 0;
  let prevScore = -1;
  ranked.forEach((s, idx) => {
    const rounded = Math.round((s.cumulativeAvg ?? 0) * 100);
    if (rounded !== prevScore) {
      currentRank = idx + 1;
      prevScore = rounded;
    }
    posMap.set(s.studentId, currentRank);
  });

  const out = new Map<number, StudentCumulativeSummary>();
  rawStats.forEach((s) => {
    out.set(s.studentId, {
      ...s,
      pos: posMap.get(s.studentId) ?? null,
    });
  });
  return out;
}


