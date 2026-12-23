import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFImage, type PDFPage } from 'pdf-lib';
import QRCode from 'qrcode';
import {
  DEFAULT_AFF_TRAITS,
  DEFAULT_PSY_TRAITS,
  computeClassRanking,
  computeCumulativeClassStats,
  computeOrdinal,
  computeTermAttendancePct,
  encodeCode128B,
  gradeForScore,
  parseTraitsList,
  resolvePromotionRules,
  resolveTermSlotNames,
  suggestFormMasterComment,
} from './smsHelpers';
import type {
  IdCardTemplateConfig,
  SmsBootstrapPayload,
  StudentAttendanceRecord,
  StudentDomainRecord,
  StudentRecord,
  StudentResultRecord,
} from '../types';

/** Sanitize strings for pdf-lib StandardFonts (WinAnsi encoding) so Naira/em-dash/emoji never crash export */
function safeText(input: unknown): string {
  const s = String(input ?? '')
    .replace(/\u20A6/g, 'NGN ')
    .replace(/[\u2014\u2013]/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\u2022/g, '*')
    .replace(/\u00B7/g, ' | ')
    .replace(/\r\n/g, '\n');

  let out = '';
  for (let i = 0; i < s.length; i++) {
    const code = s.charCodeAt(i);
    if (code === 10 || (code >= 32 && code <= 255)) {
      out += s[i];
    } else if (code > 255) {
      out += ' ';
    }
  }
  return out;
}

function wrapLines(text: string, font: PDFFont, fontSize: number, maxWidth: number): string[] {
  const paragraphs = safeText(text).split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const trimmed = para.trim();
    if (!trimmed) {
      lines.push('');
      continue;
    }
    const words = trimmed.split(/\s+/);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
        current = candidate;
      } else {
        if (current) lines.push(current);
        if (font.widthOfTextAtSize(word, fontSize) <= maxWidth) {
          current = word;
        } else {
          // Break overly long token
          let chunk = '';
          for (const ch of word) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) <= maxWidth) {
              chunk += ch;
            } else {
              if (chunk) lines.push(chunk);
              chunk = ch;
            }
          }
          current = chunk;
        }
      }
    }
    if (current) lines.push(current);
  }
  return lines;
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.split(',')[1] || '';
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

async function embedImageSafely(pdfDoc: PDFDocument, src: string | null | undefined): Promise<PDFImage | null> {
  if (!src || typeof src !== 'string') return null;
  try {
    const pngDataUrl = await new Promise<string>((resolve, reject) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, img.naturalWidth || img.width || 200);
        canvas.height = Math.max(1, img.naturalHeight || img.height || 200);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No canvas context'));
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      };
      img.onerror = () => reject(new Error('Image load failed'));
      img.src = src;
    });
    return await pdfDoc.embedPng(dataUrlToUint8Array(pngDataUrl));
  } catch {
    return null;
  }
}

async function embedQrSafely(pdfDoc: PDFDocument, value: string, pxSize = 180): Promise<PDFImage | null> {
  try {
    const qrUrl = await QRCode.toDataURL(value || 'EMPTY', {
      width: pxSize,
      margin: 1,
      errorCorrectionLevel: 'M',
    });
    return await pdfDoc.embedPng(dataUrlToUint8Array(qrUrl));
  } catch {
    return null;
  }
}

export function downloadPdfBytes(bytes: Uint8Array, filename: string) {
  const safeBytes = new Uint8Array(bytes);
  const blob = new Blob([safeBytes], { type: 'application/pdf' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.pdf') ? filename : `${filename}.pdf`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

/**
 * Attempts native print dialog; in mobile browsers or preview iframes where window.print()
 * is silently blocked/no-op (returns immediately without firing beforeprint), automatically
 * downloads the printable PDF file instead.
 */
export function triggerPrintWithPdfFallback(
  downloadPdfFn: () => Promise<void>,
  onFallbackNotice?: (msg: string) => void,
) {
  let printTriggered = false;
  const onBeforePrint = () => {
    printTriggered = true;
  };
  window.addEventListener('beforeprint', onBeforePrint, { once: true });
  const startedAt = performance.now();
  try {
    window.print();
  } catch {
    // Blocked by sandboxed iframe or browser
  }
  window.setTimeout(() => {
    window.removeEventListener('beforeprint', onBeforePrint);
    const elapsed = performance.now() - startedAt;
    if (!printTriggered && elapsed < 140) {
      void downloadPdfFn()
        .then(() => {
          onFallbackNotice?.('Print dialog is blocked in this browser preview — PDF downloaded so you can open & print it.');
        })
        .catch(() => {
          onFallbackNotice?.('Unable to open print dialog here. Use Save PDF instead.');
        });
    }
  }, 260);
}

const FOREST_DARK = rgb(18 / 255, 61 / 255, 40 / 255);
const FOREST_ACCENT = rgb(27 / 255, 107 / 255, 68 / 255);
const SLATE_TEXT = rgb(30 / 255, 41 / 255, 59 / 255);
const MUTED_TEXT = rgb(100 / 255, 116 / 255, 139 / 255);
const BORDER_COLOR = rgb(203 / 255, 213 / 255, 225 / 255);
const SOFT_BG = rgb(248 / 255, 250 / 255, 252 / 255);

function drawFittedImage(
  page: PDFPage,
  img: PDFImage | null,
  x: number,
  yTop: number,
  maxW: number,
  maxH: number,
) {
  if (!img) return;
  const scale = Math.min(maxW / img.width, maxH / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  page.drawImage(img, { x, y: yTop - h, width: w, height: h });
}

function hexToRgbColor(hex: string | undefined, fallback = FOREST_DARK) {
  if (!hex) return fallback;
  const clean = hex.trim().replace(/^#/, '');
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return fallback;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  return rgb(r, g, b);
}

function drawCode128Barcode(
  page: PDFPage,
  value: string,
  x: number,
  y: number,
  width: number,
  height: number,
  font: PDFFont,
  showLabel = true,
) {
  const { widths, totalModules, cleanText } = encodeCode128B(value);
  const quiet = 4;
  const modW = width / (totalModules + quiet * 2);
  const barH = showLabel ? Math.max(8, height - 8) : height;
  const barY = showLabel ? y + 8 : y;

  // White quiet-zone background
  page.drawRectangle({ x, y, width, height, color: rgb(1, 1, 1) });

  let cursor = x + quiet * modW;
  widths.forEach((w, idx) => {
    const bw = w * modW;
    if (idx % 2 === 0) {
      page.drawRectangle({ x: cursor, y: barY, width: bw, height: barH, color: rgb(0.06, 0.09, 0.14) });
    }
    cursor += bw;
  });

  if (showLabel) {
    const label = safeText(cleanText).slice(0, 24);
    const labelW = font.widthOfTextAtSize(label, 5.5);
    page.drawText(label, {
      x: x + Math.max(2, (width - labelW) / 2),
      y: y + 1.5,
      size: 5.5,
      font,
      color: rgb(0.08, 0.12, 0.18),
    });
  }
}

function drawStudentPhotoBox(
  page: PDFPage,
  photoImg: PDFImage | null,
  fullName: string,
  fontBold: PDFFont,
  x: number,
  yTop: number,
  boxW: number,
  boxH: number,
) {
  const y = yTop - boxH;
  page.drawRectangle({
    x,
    y,
    width: boxW,
    height: boxH,
    color: SOFT_BG,
    borderColor: BORDER_COLOR,
    borderWidth: 0.9,
  });
  if (photoImg) {
    const pad = 2;
    const innerW = boxW - pad * 2;
    const innerH = boxH - pad * 2;
    const scale = Math.min(innerW / photoImg.width, innerH / photoImg.height);
    const w = photoImg.width * scale;
    const h = photoImg.height * scale;
    page.drawImage(photoImg, {
      x: x + (boxW - w) / 2,
      y: y + (boxH - h) / 2,
      width: w,
      height: h,
    });
  } else {
    const initials = safeText(
      fullName
        .split(/\s+/)
        .filter(Boolean)
        .slice(0, 2)
        .map((p) => p[0]?.toUpperCase() || '')
        .join('') || 'ST',
    );
    const tw = fontBold.widthOfTextAtSize(initials, 11);
    page.drawText(initials, {
      x: x + (boxW - tw) / 2,
      y: y + boxH / 2 - 4,
      size: 11,
      font: fontBold,
      color: MUTED_TEXT,
    });
  }
}

// ISO/IEC 7810 ID-1 (CR80) standard size: 85.60mm x 53.98mm = 242.65pt x 153.01pt
export const CR80_WIDTH_PT = 242.65;
export const CR80_HEIGHT_PT = 153.01;

export interface SchoolDocPdfParams {
  docType: 'report' | 'class_reports' | 'broadsheet' | 'receipt' | 'admission' | 'idcard' | 'transcript' | 'letter';
  layout: 'classic' | 'compact';
  boot: SmsBootstrapPayload;
  students: StudentRecord[];
  currentStudent: StudentRecord | null;
  classStudents: StudentRecord[];
  results: StudentResultRecord[];
  domains: StudentDomainRecord[];
  attendance: StudentAttendanceRecord[];
  selectedClass: string;
  selectedSession: string;
  selectedTerm: string;
  subjectsForClass: (clsName: string) => string[];
  includeCumulative?: boolean;
  idCardStudents?: StudentRecord[];
  idCardConfig?: Partial<IdCardTemplateConfig>;
  receipt?: {
    receiptNo: string;
    studentName: string;
    admissionNo: string;
    className: string;
    paidDate: string;
    itemName: string;
    amount: number;
  };
  letter?: {
    recipient: string;
    subject: string;
    body: string;
  };
}

export async function exportSchoolDocumentPdf(params: SchoolDocPdfParams): Promise<string> {
  const {
    docType,
    layout,
    boot,
    students,
    currentStudent,
    classStudents,
    results,
    domains,
    attendance,
    selectedClass,
    selectedSession,
    selectedTerm,
    subjectsForClass,
    includeCumulative = false,
    receipt,
    letter,
  } = params;

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontItalic = await pdfDoc.embedFont(StandardFonts.HelveticaOblique);

  const logoImg = await embedImageSafely(pdfDoc, boot.school.logoUrl);
  const signImg = await embedImageSafely(pdfDoc, boot.school.smsProfile?.signDataUrl);
  const stampImg = await embedImageSafely(pdfDoc, boot.school.smsProfile?.stampDataUrl);

  const currency = boot.school.smsProfile?.currencySymbol || 'NGN ';
  const totalTermDays = Number(boot.school.smsProfile?.attDays) || 60;
  const affTraits = parseTraitsList(boot.school.smsProfile?.affTraits, DEFAULT_AFF_TRAITS);
  const psyTraits = parseTraitsList(boot.school.smsProfile?.psyTraits, DEFAULT_PSY_TRAITS);
  const termInfo = boot.terms.find((t) => t.name === selectedTerm);
  const promoRules = resolvePromotionRules(boot.school.smsProfile);
  const termSlots = resolveTermSlotNames(boot.terms);

  const contactLine = safeText(
    [boot.school.address, boot.school.phone, boot.school.email].filter(Boolean).join(' | '),
  );

  const drawHeader = (
    page: PDFPage,
    subtitle: string,
    qrImg?: PDFImage | null,
    studentPhoto?: PDFImage | null,
    studentNameForFallback = '',
    largeA4 = false,
  ): number => {
    const { width, height } = page.getSize();
    const margin = largeA4 ? 26 : 40;
    const topStart = largeA4 ? height - 26 : height - 40;
    let y = topStart;

    const logoBox = largeA4 ? 54 : 48;
    const qrBox = largeA4 ? 56 : 48;
    const photoW = largeA4 ? 50 : 42;
    const photoH = largeA4 ? 56 : 48;

    if (logoImg) {
      drawFittedImage(page, logoImg, margin, y, logoBox, logoBox);
    }
    if (qrImg) {
      drawFittedImage(page, qrImg, width - margin - qrBox, y, qrBox, qrBox);
    }
    const rightReserve = (qrImg ? qrBox + 8 : 0) + (studentPhoto !== undefined ? photoW + 8 : 0);
    if (studentPhoto !== undefined) {
      const photoX = width - margin - (qrImg ? qrBox + 8 : 0) - photoW;
      drawStudentPhotoBox(page, studentPhoto, studentNameForFallback, fontBold, photoX, y, photoW, photoH);
    }

    const textX = logoImg ? margin + logoBox + 10 : margin;
    const maxTitleW = width - textX - margin - rightReserve;
    const titleSize = largeA4 ? 16.5 : 14;
    const titleStep = largeA4 ? 18.5 : 16;

    const schoolLines = wrapLines(boot.school.name.toUpperCase(), fontBold, titleSize, maxTitleW);
    for (const ln of schoolLines) {
      page.drawText(ln, { x: textX, y: y - titleSize + 2, size: titleSize, font: fontBold, color: FOREST_DARK });
      y -= titleStep;
    }
    if (boot.school.smsProfile?.motto) {
      page.drawText(safeText(boot.school.smsProfile.motto), {
        x: textX,
        y: y - 10,
        size: largeA4 ? 9.5 : 8.5,
        font: fontItalic,
        color: MUTED_TEXT,
      });
      y -= largeA4 ? 13 : 12;
    }
    if (contactLine) {
      const contactSize = largeA4 ? 9 : 8.5;
      for (const ln of wrapLines(contactLine, fontRegular, contactSize, maxTitleW)) {
        page.drawText(ln, { x: textX, y: y - contactSize - 1, size: contactSize, font: fontRegular, color: MUTED_TEXT });
        y -= largeA4 ? 12 : 11;
      }
    }
    const subSize = largeA4 ? 11 : 9.5;
    page.drawText(safeText(subtitle), {
      x: textX,
      y: y - subSize - 1,
      size: subSize,
      font: fontBold,
      color: FOREST_ACCENT,
    });

    const minHeaderDepth = largeA4 ? topStart - 64 : height - 96;
    const lineY = Math.min(y - (largeA4 ? 20 : 18), minHeaderDepth);
    page.drawLine({
      start: { x: margin, y: lineY },
      end: { x: width - margin, y: lineY },
      thickness: largeA4 ? 2 : 1.5,
      color: FOREST_DARK,
    });
    return lineY - (largeA4 ? 14 : 14);
  };

  const renderReportPage = async (st: StudentRecord) => {
    const page = pdfDoc.addPage([595.28, 841.89]); // A4 Portrait
    const { width } = page.getSize();
    const margin = 26;
    const contentW = width - margin * 2;
    const verifyUrl = `${window.location.origin}${window.location.pathname}?transcript=${encodeURIComponent(st.transcriptToken)}`;
    const [qrImg, studentPhoto] = await Promise.all([
      embedQrSafely(pdfDoc, verifyUrl, 180),
      embedImageSafely(pdfDoc, st.photoUrl),
    ]);

    let y = drawHeader(
      page,
      `STUDENT TERMINAL REPORT SHEET - ${selectedTerm.toUpperCase()} (${selectedSession})`,
      qrImg,
      studentPhoto,
      st.fullName,
      true,
    );

    const peers = students.filter((s) => s.className === st.className);
    const subjList = subjectsForClass(st.className);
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
    const comment =
      stDom?.formMasterComment ||
      suggestFormMasterComment(stStat?.count ? stStat.avg : null, boot.school.smsProfile);

    // Bold Student Summary Box scaled cleanly for A4 portrait width
    const boxH = includeCumulative ? 102 : 80;
    page.drawRectangle({
      x: margin,
      y: y - boxH,
      width: contentW,
      height: boxH,
      color: SOFT_BG,
      borderColor: FOREST_DARK,
      borderWidth: 1,
    });
    const infoRows: Array<[string, string, string, string, string, string]> = [
      ['Name:', st.fullName, 'Adm No:', st.admissionNo, 'Class:', `${st.className} ${st.stream || ''}`.trim()],
      [
        'Gender:',
        st.sex || 'Male',
        'Position:',
        boot.school.smsProfile?.showPos === 'no' ? '-' : `${computeOrdinal(stStat?.pos)} of ${peers.length}`,
        'Grand Total:',
        String(stStat?.total ?? 0),
      ],
      [
        `Avg (${subjList.length}):`,
        stStat?.count ? `${stStat.avg.toFixed(1)}%` : '0.0%',
        'Attendance:',
        boot.school.smsProfile?.showAtt === 'no' ? '-' : `${attSummary.present}/${totalTermDays} (${attSummary.pct}%)`,
        'Next Term:',
        termInfo?.nextTermBegins || 'TBA',
      ],
    ];
    if (includeCumulative) {
      infoRows.push([
        '1st/2nd/3rd:',
        `${stCum?.firstTermAvg !== null && stCum?.firstTermAvg !== undefined ? stCum.firstTermAvg.toFixed(0) : '-'} / ${stCum?.secondTermAvg !== null && stCum?.secondTermAvg !== undefined ? stCum.secondTermAvg.toFixed(0) : '-'} / ${stCum?.thirdTermAvg !== null && stCum?.thirdTermAvg !== undefined ? stCum.thirdTermAvg.toFixed(0) : '-'}`,
        'Cum Avg:',
        stCum?.cumulativeAvg !== null && stCum?.cumulativeAvg !== undefined
          ? `${stCum.cumulativeAvg.toFixed(1)}% (${computeOrdinal(stCum.pos)})`
          : '-',
        'Verdict:',
        stCum?.decision.label || 'PENDING',
      ]);
    }
    let infoY = y - 20;
    const colW = contentW / 3;
    const infoLblSize = 9;
    const infoValSize = 10;
    for (const [l1, v1, l2, v2, l3, v3] of infoRows) {
      const cols = [
        [l1, v1, margin + 8],
        [l2, v2, margin + colW + 4],
        [l3, v3, margin + colW * 2 + 4],
      ] as const;
      for (const [lbl, val, cx] of cols) {
        page.drawText(safeText(lbl), { x: cx, y: infoY, size: infoLblSize, font: fontBold, color: MUTED_TEXT });
        const lblW = fontBold.widthOfTextAtSize(safeText(lbl) + ' ', infoLblSize);
        const maxValW = colW - lblW - 10;
        let displayVal = safeText(val);
        while (displayVal.length > 3 && fontBold.widthOfTextAtSize(displayVal, infoValSize) > maxValW) {
          displayVal = displayVal.slice(0, -1);
        }
        page.drawText(displayVal, { x: cx + lblW, y: infoY, size: infoValSize, font: fontBold, color: SLATE_TEXT });
      }
      infoY -= 22;
    }
    y -= boxH + 12;

    // Dynamically stretch Subject Table height so report card boldly fills the full A4 portrait page
    const domainReserve = layout === 'classic' ? 132 : 0;
    const footerReserve = 122;
    const tableHeadH = 26;
    const availForRows = y - margin - domainReserve - footerReserve - tableHeadH;
    const dynamicRowH =
      subjList.length > 0 ? Math.max(18, Math.min(31, Math.floor(availForRows / subjList.length))) : 26;
    const rowH = layout === 'compact' ? Math.max(17, Math.min(23, dynamicRowH)) : dynamicRowH;

    const cols = includeCumulative
      ? [
          { label: 'SUBJECT', w: 158, align: 'left' as const },
          { label: 'CA', w: 34, align: 'right' as const },
          { label: 'EXM', w: 36, align: 'right' as const },
          { label: 'TOT', w: 38, align: 'right' as const },
          { label: '1ST', w: 35, align: 'right' as const },
          { label: '2ND', w: 35, align: 'right' as const },
          { label: '3RD', w: 35, align: 'right' as const },
          { label: 'CUM', w: 39, align: 'right' as const },
          { label: 'GRD', w: 36, align: 'center' as const },
          { label: 'REMARK', w: contentW - 446, align: 'left' as const },
        ]
      : [
          { label: 'SUBJECT', w: 226, align: 'left' as const },
          { label: 'CA', w: 52, align: 'right' as const },
          { label: 'EXAM', w: 54, align: 'right' as const },
          { label: 'TOTAL', w: 56, align: 'right' as const },
          { label: 'GRADE', w: 52, align: 'center' as const },
          { label: 'REMARK', w: contentW - 440, align: 'left' as const },
        ];

    const headerFontSize = includeCumulative ? 9 : 10.2;
    const drawTableHeader = (currPage: PDFPage, startY: number) => {
      currPage.drawRectangle({ x: margin, y: startY - tableHeadH, width: contentW, height: tableHeadH, color: FOREST_DARK });
      let cx = margin;
      for (const c of cols) {
        const tw = fontBold.widthOfTextAtSize(c.label, headerFontSize);
        const tx =
          c.align === 'right'
            ? cx + c.w - tw - 5
            : c.align === 'center'
              ? cx + (c.w - tw) / 2
              : cx + 5;
        currPage.drawText(c.label, {
          x: tx,
          y: startY - tableHeadH / 2 - headerFontSize * 0.34,
          size: headerFontSize,
          font: fontBold,
          color: rgb(1, 1, 1),
        });
        cx += c.w;
      }
      return startY - tableHeadH;
    };

    let activePage = page;
    y = drawTableHeader(activePage, y);

    const cellFontSize = includeCumulative
      ? Math.min(9.8, Math.max(8.5, rowH * 0.42))
      : Math.min(11.4, Math.max(9.6, rowH * 0.44));

    for (let idx = 0; idx < subjList.length; idx++) {
      if (y < 140) {
        activePage = pdfDoc.addPage([595.28, 841.89]);
        y = drawTableHeader(activePage, activePage.getSize().height - 36);
      }
      const sub = subjList[idx];
      const r = stResults.find((x) => x.subjectName === sub);
      const hasVal = r && (r.caScore !== null || r.examScore !== null);
      const total = hasVal ? (r.caScore ?? 0) + (r.examScore ?? 0) : null;
      const cumSub = stCum?.subjects.find((x) => x.subjectName === sub);
      const gradeTarget = includeCumulative && cumSub?.cumulative !== null && cumSub?.cumulative !== undefined ? cumSub.cumulative : total;
      const g = gradeForScore(gradeTarget, boot.grades);

      if (idx % 2 === 1) {
        activePage.drawRectangle({ x: margin, y: y - rowH, width: contentW, height: rowH, color: SOFT_BG });
      }
      activePage.drawRectangle({
        x: margin,
        y: y - rowH,
        width: contentW,
        height: rowH,
        borderColor: BORDER_COLOR,
        borderWidth: 0.6,
      });

      const vals = includeCumulative
        ? [
            safeText(sub),
            r?.caScore !== null && r?.caScore !== undefined ? String(r.caScore) : '-',
            r?.examScore !== null && r?.examScore !== undefined ? String(r.examScore) : '-',
            total !== null ? String(total) : '-',
            cumSub?.firstTerm !== null && cumSub?.firstTerm !== undefined ? String(cumSub.firstTerm) : '-',
            cumSub?.secondTerm !== null && cumSub?.secondTerm !== undefined ? String(cumSub.secondTerm) : '-',
            cumSub?.thirdTerm !== null && cumSub?.thirdTerm !== undefined ? String(cumSub.thirdTerm) : '-',
            cumSub?.cumulative !== null && cumSub?.cumulative !== undefined ? cumSub.cumulative.toFixed(0) : '-',
            g.grade || '-',
            safeText(g.remark || '-'),
          ]
        : [
            safeText(sub),
            r?.caScore !== null && r?.caScore !== undefined ? String(r.caScore) : '-',
            r?.examScore !== null && r?.examScore !== undefined ? String(r.examScore) : '-',
            total !== null ? String(total) : '-',
            g.grade || '-',
            safeText(g.remark || '-'),
          ];

      let cx = margin;
      cols.forEach((c, ci) => {
        let text = vals[ci];
        const f = fontBold;
        const maxCellW = c.w - 8;
        while (text.length > 2 && f.widthOfTextAtSize(text, cellFontSize) > maxCellW) {
          text = text.slice(0, -1);
        }
        const tw = f.widthOfTextAtSize(text, cellFontSize);
        const tx =
          c.align === 'right'
            ? cx + c.w - tw - 5
            : c.align === 'center'
              ? cx + (c.w - tw) / 2
              : cx + 5;
        activePage.drawText(text, {
          x: tx,
          y: y - rowH / 2 - cellFontSize * 0.34,
          size: cellFontSize,
          font: f,
          color: (includeCumulative ? ci === 8 : ci === 4) ? FOREST_DARK : SLATE_TEXT,
        });
        cx += c.w;
      });
      y -= rowH;
    }

    y -= 12;

    // Domains in classic layout with enlarged bold fonts
    if (layout === 'classic' && y > 170) {
      const boxW = (contentW - 12) / 2;
      const maxRows = Math.max(affTraits.length, psyTraits.length, 4);
      const domH = Math.min(122, 26 + Math.ceil(maxRows / 2) * 16);
      activePage.drawRectangle({
        x: margin,
        y: y - domH,
        width: boxW,
        height: domH,
        borderColor: FOREST_DARK,
        borderWidth: 0.8,
      });
      activePage.drawRectangle({
        x: margin + boxW + 12,
        y: y - domH,
        width: boxW,
        height: domH,
        borderColor: FOREST_DARK,
        borderWidth: 0.8,
      });
      activePage.drawText('AFFECTIVE DOMAIN (1-5)', { x: margin + 8, y: y - 16, size: 9.5, font: fontBold, color: FOREST_DARK });
      activePage.drawText('PSYCHOMOTOR DOMAIN (1-5)', {
        x: margin + boxW + 20,
        y: y - 16,
        size: 9.5,
        font: fontBold,
        color: FOREST_DARK,
      });

      const drawTraits = (traits: string[], map: Record<string, number> | undefined, baseX: number) => {
        let ty = y - 34;
        traits.slice(0, 10).forEach((t, i) => {
          const colOffset = i % 2 === 1 ? boxW / 2 : 0;
          if (i > 0 && i % 2 === 0) ty -= 16;
          if (ty < y - domH + 6) return;
          activePage.drawText(safeText(t).slice(0, 15), { x: baseX + 8 + colOffset, y: ty, size: 9, font: fontBold, color: SLATE_TEXT });
          activePage.drawText(String(map?.[t] ?? '-'), {
            x: baseX + colOffset + boxW / 2 - 16,
            y: ty,
            size: 9.5,
            font: fontBold,
            color: FOREST_DARK,
          });
        });
      };
      drawTraits(affTraits, stDom?.affective, margin);
      drawTraits(psyTraits, stDom?.psychomotor, margin + boxW + 12);
      y -= domH + 12;
    }

    // Remark & Principal Signature / Date / Stamp footer anchored neatly at the bottom of A4 sheet
    const footerH = 110;
    if (y < footerH + margin) {
      activePage = pdfDoc.addPage([595.28, 841.89]);
      y = activePage.getSize().height - 36;
    } else if (y > footerH + margin + 16) {
      y = footerH + margin + 8;
    }
    activePage.drawRectangle({
      x: margin,
      y: y - footerH,
      width: contentW,
      height: footerH,
      borderColor: FOREST_DARK,
      borderWidth: 0.9,
    });
    const remarkLines = wrapLines(`Form Master's Remark: ${comment || 'Keep striving for excellence.'}`, fontBold, 10, contentW - 18);
    activePage.drawText(remarkLines[0] || '', { x: margin + 10, y: y - 16, size: 10, font: fontBold, color: SLATE_TEXT });
    if (remarkLines[1]) {
      activePage.drawText(remarkLines[1], { x: margin + 10, y: y - 28, size: 9.5, font: fontRegular, color: SLATE_TEXT });
    }
    const divY = remarkLines[1] ? y - 36 : y - 28;
    activePage.drawLine({
      start: { x: margin + 10, y: divY },
      end: { x: margin + contentW - 10, y: divY },
      thickness: 0.6,
      color: BORDER_COLOR,
    });

    const principalLabel = safeText(boot.school.principalName || 'Principal');
    const nameY = divY - 15;
    activePage.drawText(principalLabel, {
      x: margin + 10,
      y: nameY,
      size: 10.5,
      font: fontBold,
      color: SLATE_TEXT,
    });
    const nameW = fontBold.widthOfTextAtSize(principalLabel, 10.5);
    activePage.drawText('(Principal / Head of School)', {
      x: margin + 16 + nameW,
      y: nameY,
      size: 8.5,
      font: fontBold,
      color: MUTED_TEXT,
    });

    const rowTopY = nameY - 6;
    const currentDateStr = new Date().toLocaleDateString('en-GB');
    if (signImg) {
      drawFittedImage(activePage, signImg, margin + 10, rowTopY, 84, 32);
    }
    const dateX = signImg ? margin + 110 : margin + 10;
    activePage.drawText(`Date: ${safeText(currentDateStr)}`, {
      x: dateX,
      y: nameY - 27,
      size: 9.5,
      font: fontBold,
      color: SLATE_TEXT,
    });
    if (stampImg) {
      const stampX = dateX + 104;
      drawFittedImage(activePage, stampImg, stampX, rowTopY + 4, 50, 44);
    }
  };

  let filename = `${boot.school.registrationCode}_Document.pdf`;

  if (docType === 'report' || docType === 'transcript') {
    if (currentStudent) {
      await renderReportPage(currentStudent);
      filename = `${currentStudent.fullName.replace(/\s+/g, '_')}_${docType === 'transcript' ? 'Transcript' : 'Report_Card'}.pdf`;
    }
  } else if (docType === 'class_reports') {
    for (const st of classStudents) {
      await renderReportPage(st);
    }
    filename = `${selectedClass.replace(/\s+/g, '_')}_Report_Cards.pdf`;
  } else if (docType === 'broadsheet') {
    const pageW = 841.89;
    const pageH = 595.28; // A4 Landscape
    let page = pdfDoc.addPage([pageW, pageH]);
    const margin = 20;
    const contentW = pageW - margin * 2;
    const subList = subjectsForClass(selectedClass);
    const rank = computeClassRanking(classStudents, results, subList, selectedSession, selectedTerm);
    const cumMap = includeCumulative
      ? computeCumulativeClassStats(classStudents, results, subList, selectedSession, boot.terms, promoRules)
      : null;

    let y = drawHeader(
      page,
      `MASTER CLASS BROADSHEET - ${selectedClass.toUpperCase()} - ${selectedTerm.toUpperCase()} (${selectedSession})${includeCumulative ? ' | 1ST-3RD TERM CUMULATIVE' : ''} | ${subList.length} SUBJECTS`,
      undefined,
      undefined,
      '',
      true,
    );

    const admW = includeCumulative ? 74 : 84;
    const nameW = includeCumulative ? 124 : 148;
    const statW = includeCumulative ? 36 : 44;
    const cumTermW = 36;
    const verdictW = 58;
    const cumReserve = includeCumulative ? cumTermW * 4 + verdictW : 0;
    const subCount = Math.max(1, subList.length);
    const subW = Math.max(20, (contentW - admW - nameW - statW * 3 - cumReserve) / subCount);

    const headFontSize = includeCumulative ? (subCount > 12 ? 7.4 : 8.2) : (subCount > 14 ? 7.8 : 9);
    const subHeadFontSize = Math.max(6.8, headFontSize - 0.6);
    const bsHeaderH = 30;

    const splitSubjectHeader = (name: string, maxW: number): [string, string] => {
      const clean = safeText(name).toUpperCase();
      if (fontBold.widthOfTextAtSize(clean, subHeadFontSize) <= maxW) {
        return [clean, ''];
      }
      const words = clean.split(/\s+/).filter(Boolean);
      if (words.length >= 2) {
        let l1 = words[0];
        let l2 = words.slice(1).join(' ');
        while (l1.length > 2 && fontBold.widthOfTextAtSize(l1, subHeadFontSize) > maxW) l1 = l1.slice(0, -1);
        while (l2.length > 2 && fontBold.widthOfTextAtSize(l2, subHeadFontSize) > maxW) l2 = l2.slice(0, -1);
        return [l1, l2];
      }
      let l1 = clean;
      while (l1.length > 2 && fontBold.widthOfTextAtSize(l1, subHeadFontSize) > maxW) l1 = l1.slice(0, -1);
      return [l1, ''];
    };

    const drawBsHeader = (p: PDFPage, startY: number) => {
      p.drawRectangle({ x: margin, y: startY - bsHeaderH, width: contentW, height: bsHeaderH, color: FOREST_DARK });
      const midY = startY - bsHeaderH / 2 - headFontSize * 0.34;
      p.drawText('ADM NO', { x: margin + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
      p.drawText('STUDENT NAME', { x: margin + admW + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
      let cx = margin + admW + nameW;
      for (const s of subList) {
        const [l1, l2] = splitSubjectHeader(s, subW - 4);
        if (l2) {
          const w1 = fontBold.widthOfTextAtSize(l1, subHeadFontSize);
          const w2 = fontBold.widthOfTextAtSize(l2, subHeadFontSize);
          p.drawText(l1, { x: cx + Math.max(2, (subW - w1) / 2), y: startY - 12, size: subHeadFontSize, font: fontBold, color: rgb(1, 1, 1) });
          p.drawText(l2, { x: cx + Math.max(2, (subW - w2) / 2), y: startY - 22, size: subHeadFontSize, font: fontBold, color: rgb(1, 1, 1) });
        } else {
          const w1 = fontBold.widthOfTextAtSize(l1, subHeadFontSize);
          p.drawText(l1, { x: cx + Math.max(2, (subW - w1) / 2), y: startY - bsHeaderH / 2 - subHeadFontSize * 0.34, size: subHeadFontSize, font: fontBold, color: rgb(1, 1, 1) });
        }
        cx += subW;
      }
      p.drawText('TOT', { x: cx + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
      p.drawText('AVG', { x: cx + statW + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
      p.drawText('POS', { x: cx + statW * 2 + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
      if (includeCumulative) {
        let kx = cx + statW * 3;
        p.drawText(safeText(termSlots.first).slice(0, 3).toUpperCase(), { x: kx + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
        kx += cumTermW;
        p.drawText(safeText(termSlots.second).slice(0, 3).toUpperCase(), { x: kx + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
        kx += cumTermW;
        p.drawText(safeText(termSlots.third).slice(0, 3).toUpperCase(), { x: kx + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
        kx += cumTermW;
        p.drawText('CUM', { x: kx + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
        kx += cumTermW;
        p.drawText('VERDICT', { x: kx + 4, y: midY, size: headFontSize, font: fontBold, color: rgb(1, 1, 1) });
      }
      return startY - bsHeaderH;
    };

    y = drawBsHeader(page, y);
    const availBsHeight = y - 54;
    const rh =
      classStudents.length > 0 && classStudents.length <= 20
        ? Math.max(20, Math.min(27, Math.floor(availBsHeight / classStudents.length)))
        : 20;
    const cellFont = includeCumulative ? (subCount > 12 ? 8.2 : 9) : (subCount > 14 ? 8.6 : 9.8);
    const admFont = Math.max(7.8, cellFont - 0.5);

    const drawTrimmedText = (
      p: PDFPage,
      raw: string,
      x: number,
      yBase: number,
      maxW: number,
      size: number,
      font: PDFFont,
      color: ReturnType<typeof rgb>,
      align: 'left' | 'center' | 'right' = 'left',
    ) => {
      let t = safeText(raw);
      while (t.length > 1 && font.widthOfTextAtSize(t, size) > maxW) {
        t = t.slice(0, -1);
      }
      const tw = font.widthOfTextAtSize(t, size);
      const tx = align === 'center' ? x + Math.max(2, (maxW - tw) / 2) : align === 'right' ? x + Math.max(2, maxW - tw) : x;
      p.drawText(t, { x: tx, y: yBase, size, font, color });
    };

    for (let i = 0; i < classStudents.length; i++) {
      if (y < 52) {
        page = pdfDoc.addPage([pageW, pageH]);
        y = drawBsHeader(page, pageH - 28);
      }
      const st = classStudents[i];
      const stStat = rank.get(st.id);
      const stCum = cumMap?.get(st.id);
      const textY = y - rh / 2 - cellFont * 0.34;
      if (i % 2 === 1) page.drawRectangle({ x: margin, y: y - rh, width: contentW, height: rh, color: SOFT_BG });
      page.drawRectangle({ x: margin, y: y - rh, width: contentW, height: rh, borderColor: BORDER_COLOR, borderWidth: 0.6 });
      drawTrimmedText(page, st.admissionNo, margin + 4, textY, admW - 8, admFont, fontBold, MUTED_TEXT, 'left');
      drawTrimmedText(page, st.fullName, margin + admW + 4, textY, nameW - 8, cellFont, fontBold, SLATE_TEXT, 'left');

      let cx = margin + admW + nameW;
      for (const sub of subList) {
        const r = results.find(
          (x) =>
            x.studentId === st.id &&
            x.subjectName === sub &&
            x.sessionName === selectedSession &&
            x.termName === selectedTerm,
        );
        const tot = r && (r.caScore !== null || r.examScore !== null) ? (r.caScore ?? 0) + (r.examScore ?? 0) : null;
        drawTrimmedText(page, tot !== null ? String(tot) : '-', cx + 2, textY, subW - 4, cellFont, fontBold, SLATE_TEXT, 'center');
        cx += subW;
      }
      drawTrimmedText(page, String(stStat?.total ?? 0), cx + 2, textY, statW - 6, cellFont, fontBold, SLATE_TEXT, 'right');
      drawTrimmedText(page, stStat?.count ? stStat.avg.toFixed(1) : '0.0', cx + statW + 2, textY, statW - 6, cellFont, fontBold, FOREST_DARK, 'right');
      drawTrimmedText(page, computeOrdinal(stStat?.pos), cx + statW * 2 + 2, textY, statW - 4, cellFont, fontBold, FOREST_DARK, 'center');
      if (includeCumulative) {
        let kx = cx + statW * 3;
        const fmtAvg = (v: number | null | undefined) => (v !== null && v !== undefined ? v.toFixed(1) : '-');
        drawTrimmedText(page, fmtAvg(stCum?.firstTermAvg), kx + 2, textY, cumTermW - 4, cellFont - 0.3, fontBold, SLATE_TEXT, 'right');
        kx += cumTermW;
        drawTrimmedText(page, fmtAvg(stCum?.secondTermAvg), kx + 2, textY, cumTermW - 4, cellFont - 0.3, fontBold, SLATE_TEXT, 'right');
        kx += cumTermW;
        drawTrimmedText(page, fmtAvg(stCum?.thirdTermAvg), kx + 2, textY, cumTermW - 4, cellFont - 0.3, fontBold, SLATE_TEXT, 'right');
        kx += cumTermW;
        drawTrimmedText(page, fmtAvg(stCum?.cumulativeAvg), kx + 2, textY, cumTermW - 4, cellFont, fontBold, SLATE_TEXT, 'right');
        kx += cumTermW;
        drawTrimmedText(page, stCum?.decision.label || 'PENDING', kx + 4, textY, verdictW - 6, cellFont - 0.4, fontBold, FOREST_DARK, 'left');
      }
      y -= rh;
    }

    // Principal signoff footer on bottom of broadsheet page
    if (y >= 60) {
      const signY = Math.max(18, Math.min(y - 30, 32));
      page.drawText(
        `Principal: ${safeText(boot.school.principalName || 'Principal')}   |   Date: ${safeText(new Date().toLocaleDateString('en-GB'))}   |   Students: ${classStudents.length}   |   Subjects Offered: ${subList.length}`,
        { x: margin, y: signY, size: 9, font: fontBold, color: SLATE_TEXT },
      );
      if (signImg) drawFittedImage(page, signImg, pageW - margin - 140, signY + 20, 68, 22);
      if (stampImg) drawFittedImage(page, stampImg, pageW - margin - 58, signY + 24, 42, 30);
    }

    filename = `${selectedClass.replace(/\s+/g, '_')}_Broadsheet.pdf`;
  } else if (docType === 'receipt') {
    const page = pdfDoc.addPage([595.28, 841.89]);
    let y = drawHeader(page, `OFFICIAL FEE PAYMENT RECEIPT (${receipt?.receiptNo || 'RC-DRAFT'})`);
    const lines = [
      `Receipt Number: ${receipt?.receiptNo || 'RC-DRAFT'}`,
      `Received From: ${receipt?.studentName || currentStudent?.fullName || 'Student'} (${receipt?.admissionNo || currentStudent?.admissionNo || '-'})`,
      `Class: ${receipt?.className || currentStudent?.className || selectedClass}`,
      `Date: ${receipt?.paidDate || new Date().toISOString().slice(0, 10)}`,
      `Payment For: ${receipt?.itemName || 'School Fees'}`,
      `Amount Paid: ${safeText(currency)}${Number(receipt?.amount || 0).toLocaleString('en-NG')}`,
    ];
    for (const ln of lines) {
      page.drawText(safeText(ln), { x: 48, y, size: 11, font: ln.startsWith('Amount') ? fontBold : fontRegular, color: SLATE_TEXT });
      y -= 22;
    }
    y -= 16;
    if (signImg) drawFittedImage(page, signImg, 48, y, 80, 42);
    if (stampImg) drawFittedImage(page, stampImg, 150, y, 56, 50);
    filename = `Receipt_${receipt?.receiptNo || 'Draft'}.pdf`;
  } else if (docType === 'admission' && currentStudent) {
    const page = pdfDoc.addPage([595.28, 841.89]);
    let y = drawHeader(page, `Official Student Admission Form - ${selectedSession}`);
    const fields = [
      ['Candidate Full Name:', currentStudent.fullName],
      ['Admission Number:', currentStudent.admissionNo],
      ['Admitted Class:', currentStudent.className],
      ['Academic Stream:', currentStudent.stream || 'General'],
      ['Gender:', currentStudent.sex || 'Male'],
      ['Academic Session:', selectedSession],
    ];
    for (const [k, v] of fields) {
      page.drawText(safeText(k), { x: 48, y, size: 10, font: fontBold, color: MUTED_TEXT });
      page.drawText(safeText(v), { x: 185, y, size: 10.5, font: fontBold, color: SLATE_TEXT });
      y -= 24;
    }
    y -= 20;
    if (signImg) drawFittedImage(page, signImg, 48, y, 85, 42);
    if (stampImg) drawFittedImage(page, stampImg, 160, y, 56, 50);
    page.drawText(safeText(boot.school.principalName || 'Principal'), { x: 48, y: y - 54, size: 10, font: fontBold, color: SLATE_TEXT });
    filename = `${currentStudent.fullName.replace(/\s+/g, '_')}_Admission_Form.pdf`;
  } else if (docType === 'idcard') {
    const targetStudents =
      params.idCardStudents && params.idCardStudents.length > 0
        ? params.idCardStudents
        : currentStudent
          ? [currentStudent]
          : [];
    const savedFile = await exportIdCardsPdf({
      boot,
      students: targetStudents,
      sessionName: selectedSession,
      config: params.idCardConfig,
    });
    return savedFile;
  } else {
    // Official Letter
    const page = pdfDoc.addPage([595.28, 841.89]);
    const margin = 48;
    const contentW = page.getSize().width - margin * 2;
    let y = drawHeader(page, 'OFFICIAL SCHOOL CORRESPONDENCE');
    y -= 6;
    page.drawText(`Date: ${new Date().toLocaleDateString('en-NG')}`, { x: margin, y, size: 9.5, font: fontRegular, color: MUTED_TEXT });
    y -= 24;
    page.drawText(safeText(`${letter?.recipient || 'The Parent / Guardian'},`), { x: margin, y, size: 10.5, font: fontBold, color: SLATE_TEXT });
    y -= 22;
    const subjText = safeText(letter?.subject || 'Official Notice').toUpperCase();
    page.drawText(subjText, { x: margin, y, size: 10.5, font: fontBold, color: FOREST_DARK });
    page.drawLine({
      start: { x: margin, y: y - 3 },
      end: { x: margin + Math.min(contentW, fontBold.widthOfTextAtSize(subjText, 10.5)), y: y - 3 },
      thickness: 0.9,
      color: FOREST_DARK,
    });
    y -= 24;

    const bodyLines = wrapLines(letter?.body || '', fontRegular, 10.5, contentW);
    for (const ln of bodyLines) {
      if (y < 120) {
        const nextP = pdfDoc.addPage([595.28, 841.89]);
        y = nextP.getSize().height - 56;
        nextP.drawText(ln, { x: margin, y, size: 10.5, font: fontRegular, color: SLATE_TEXT });
      } else {
        page.drawText(ln, { x: margin, y, size: 10.5, font: fontRegular, color: SLATE_TEXT });
      }
      y -= 16;
    }

    y -= 24;
    const lastPage = pdfDoc.getPages()[pdfDoc.getPageCount() - 1];
    if (signImg) {
      drawFittedImage(lastPage, signImg, margin, y, 90, 42);
      y -= 48;
    }
    if (stampImg) {
      drawFittedImage(lastPage, stampImg, margin + 120, y + 48, 56, 52);
    }
    lastPage.drawText(safeText(boot.school.principalName || 'Principal'), { x: margin, y, size: 10.5, font: fontBold, color: SLATE_TEXT });
    y -= 14;
    lastPage.drawText(safeText(`Principal - ${boot.school.name}`), { x: margin, y, size: 9, font: fontRegular, color: MUTED_TEXT });
    filename = `Official_Letter_${(letter?.subject || 'Notice').replace(/[^a-z0-9]+/gi, '_').slice(0, 32)}.pdf`;
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([595.28, 841.89]).drawText('No content available to export.', { x: 48, y: 780, size: 11, font: fontRegular });
  }
  const bytes = await pdfDoc.save();
  downloadPdfBytes(bytes, filename);
  return filename;
}

export async function exportSimpleDocPdf(opts: {
  filename: string;
  schoolName: string;
  schoolMeta?: string;
  title: string;
  subtitle?: string;
  sections: Array<{ heading?: string; lines: string[] }>;
  logoUrl?: string | null;
  signDataUrl?: string | null;
  stampDataUrl?: string | null;
  qrValue?: string;
  signerName?: string;
  signerTitle?: string;
}): Promise<void> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const logoImg = await embedImageSafely(pdfDoc, opts.logoUrl);
  const signImg = await embedImageSafely(pdfDoc, opts.signDataUrl);
  const stampImg = await embedImageSafely(pdfDoc, opts.stampDataUrl);
  const qrImg = opts.qrValue ? await embedQrSafely(pdfDoc, opts.qrValue, 160) : null;

  let page = pdfDoc.addPage([595.28, 841.89]);
  const margin = 44;
  const contentW = page.getSize().width - margin * 2;
  let y = page.getSize().height - 44;

  if (logoImg) drawFittedImage(page, logoImg, margin, y, 44, 44);
  if (qrImg) drawFittedImage(page, qrImg, page.getSize().width - margin - 46, y, 46, 46);
  const tx = logoImg ? margin + 54 : margin;
  const maxW = contentW - (logoImg ? 54 : 0) - (qrImg ? 54 : 0);

  page.drawText(safeText(opts.schoolName.toUpperCase()).slice(0, 56), { x: tx, y: y - 12, size: 13, font: fontBold, color: FOREST_DARK });
  y -= 18;
  if (opts.schoolMeta) {
    for (const ln of wrapLines(opts.schoolMeta, fontRegular, 8.5, maxW)) {
      page.drawText(ln, { x: tx, y: y - 10, size: 8.5, font: fontRegular, color: MUTED_TEXT });
      y -= 11;
    }
  }
  page.drawText(safeText(opts.title), { x: tx, y: y - 12, size: 11, font: fontBold, color: FOREST_ACCENT });
  y -= 16;
  if (opts.subtitle) {
    page.drawText(safeText(opts.subtitle), { x: tx, y: y - 10, size: 9, font: fontRegular, color: SLATE_TEXT });
    y -= 14;
  }
  y = Math.min(y - 8, page.getSize().height - 96);
  page.drawLine({ start: { x: margin, y }, end: { x: margin + contentW, y }, thickness: 1.4, color: FOREST_DARK });
  y -= 18;

  for (const sec of opts.sections) {
    if (sec.heading) {
      if (y < 70) {
        page = pdfDoc.addPage([595.28, 841.89]);
        y = page.getSize().height - 48;
      }
      page.drawText(safeText(sec.heading), { x: margin, y, size: 10.5, font: fontBold, color: FOREST_DARK });
      y -= 15;
    }
    for (const rawLine of sec.lines) {
      for (const ln of wrapLines(rawLine, fontRegular, 9.5, contentW)) {
        if (y < 60) {
          page = pdfDoc.addPage([595.28, 841.89]);
          y = page.getSize().height - 48;
        }
        page.drawText(ln, { x: margin, y, size: 9.5, font: fontRegular, color: SLATE_TEXT });
        y -= 13.5;
      }
    }
    y -= 8;
  }

  if (signImg || stampImg || opts.signerName) {
    if (y < 95) {
      page = pdfDoc.addPage([595.28, 841.89]);
      y = page.getSize().height - 60;
    }
    y -= 10;
    if (signImg) {
      drawFittedImage(page, signImg, margin, y, 80, 38);
    }
    if (stampImg) {
      drawFittedImage(page, stampImg, margin + 100, y, 52, 46);
    }
    y -= 44;
    if (opts.signerName) {
      page.drawText(safeText(opts.signerName), { x: margin, y, size: 9.5, font: fontBold, color: SLATE_TEXT });
      y -= 12;
    }
    if (opts.signerTitle) {
      page.drawText(safeText(opts.signerTitle), { x: margin, y, size: 8.5, font: fontRegular, color: MUTED_TEXT });
    }
  }

  const bytes = await pdfDoc.save();
  downloadPdfBytes(bytes, opts.filename);
}

export async function exportQrPostersPdf(
  schoolName: string,
  qrCodes: Array<{ className: string; code: string }>,
): Promise<void> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const perPage = 6; // 2 columns x 3 rows on A4
  const cardW = 240;
  const cardH = 225;
  const marginX = 46;
  const marginTop = 44;

  for (let i = 0; i < qrCodes.length; i += perPage) {
    const page = pdfDoc.addPage([595.28, 841.89]);
    const slice = qrCodes.slice(i, i + perPage);
    for (let j = 0; j < slice.length; j++) {
      const col = j % 2;
      const row = Math.floor(j / 2);
      const x = marginX + col * (cardW + 22);
      const yTop = page.getSize().height - marginTop - row * (cardH + 18);
      const y = yTop - cardH;
      const item = slice[j];
      const qrImg = await embedQrSafely(pdfDoc, `SMS:${item.code}`, 200);

      page.drawRectangle({ x, y, width: cardW, height: cardH, borderColor: FOREST_DARK, borderWidth: 1.8, color: rgb(1, 1, 1) });
      page.drawText(safeText(schoolName).slice(0, 34), { x: x + 16, y: yTop - 22, size: 8.5, font: fontRegular, color: MUTED_TEXT });
      page.drawText(safeText(item.className), { x: x + 16, y: yTop - 42, size: 14, font: fontBold, color: FOREST_DARK });
      if (qrImg) {
        drawFittedImage(page, qrImg, x + (cardW - 125) / 2, yTop - 54, 125, 125);
      }
      page.drawText(safeText(item.code), { x: x + cardW / 2 - 28, y: y + 18, size: 10.5, font: fontBold, color: SLATE_TEXT });
    }
  }

  if (pdfDoc.getPageCount() === 0) {
    pdfDoc.addPage([595.28, 841.89]).drawText('No classroom QR codes available.', { x: 48, y: 780, size: 11, font: fontRegular });
  }
  const bytes = await pdfDoc.save();
  downloadPdfBytes(bytes, `${schoolName.replace(/\s+/g, '_')}_Classroom_QR_Posters.pdf`);
}

export async function exportIdCardsPdf(opts: {
  boot: SmsBootstrapPayload;
  students: StudentRecord[];
  sessionName: string;
  config?: Partial<IdCardTemplateConfig>;
}): Promise<string> {
  const { boot, students: targetStudents, sessionName, config } = opts;
  const orientation = config?.orientation === 'portrait' ? 'portrait' : 'landscape';
  const printFormat = config?.printFormat === 'cr80_single' ? 'cr80_single' : 'a4_sheet';
  const includeBack = config?.includeBack ?? true;
  const accentColor = hexToRgbColor(config?.accentColor || boot.school.smsProfile?.color, FOREST_DARK);
  const cardTitle = safeText(config?.cardTitle || 'STUDENT IDENTITY CARD');
  const validText = safeText(config?.validText || `Valid: ${sessionName}`);
  const showBarcode = config?.showBarcode !== false;
  const showQr = config?.showQr !== false;
  const showParentPhone = Boolean(config?.showParentPhone);

  const cardW = orientation === 'landscape' ? CR80_WIDTH_PT : CR80_HEIGHT_PT;
  const cardH = orientation === 'landscape' ? CR80_HEIGHT_PT : CR80_WIDTH_PT;

  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const logoImg = await embedImageSafely(pdfDoc, boot.school.logoUrl);
  const signImg = await embedImageSafely(pdfDoc, boot.school.smsProfile?.signDataUrl);
  const stampImg = await embedImageSafely(pdfDoc, boot.school.smsProfile?.stampDataUrl);

  const drawCropMarks = (page: PDFPage, x: number, y: number, w: number, h: number) => {
    const mk = 6;
    const col = rgb(0.65, 0.72, 0.78);
    // Top-left
    page.drawLine({ start: { x: x - mk, y: y + h }, end: { x: x - 1, y: y + h }, thickness: 0.4, color: col });
    page.drawLine({ start: { x, y: y + h + 1 }, end: { x, y: y + h + mk }, thickness: 0.4, color: col });
    // Top-right
    page.drawLine({ start: { x: x + w + 1, y: y + h }, end: { x: x + w + mk, y: y + h }, thickness: 0.4, color: col });
    page.drawLine({ start: { x: x + w, y: y + h + 1 }, end: { x: x + w, y: y + h + mk }, thickness: 0.4, color: col });
    // Bottom-left
    page.drawLine({ start: { x: x - mk, y }, end: { x: x - 1, y }, thickness: 0.4, color: col });
    page.drawLine({ start: { x, y: y - mk }, end: { x, y: y - 1 }, thickness: 0.4, color: col });
    // Bottom-right
    page.drawLine({ start: { x: x + w + 1, y }, end: { x: x + w + mk, y }, thickness: 0.4, color: col });
    page.drawLine({ start: { x: x + w, y: y - mk }, end: { x: x + w, y: y - 1 }, thickness: 0.4, color: col });
  };

  const drawCardFront = async (page: PDFPage, st: StudentRecord, cardX: number, cardY: number, drawCrops: boolean) => {
    const verifyUrl = `${window.location.origin}${window.location.pathname}?transcript=${encodeURIComponent(st.transcriptToken)}`;
    const [photoImg, qrImg] = await Promise.all([
      embedImageSafely(pdfDoc, st.photoUrl),
      showQr ? embedQrSafely(pdfDoc, verifyUrl, 160) : Promise.resolve(null),
    ]);

    page.drawRectangle({
      x: cardX,
      y: cardY,
      width: cardW,
      height: cardH,
      color: rgb(1, 1, 1),
      borderColor: accentColor,
      borderWidth: 1.2,
    });
    if (drawCrops) drawCropMarks(page, cardX, cardY, cardW, cardH);

    if (orientation === 'landscape') {
      const hdrH = 32;
      page.drawRectangle({ x: cardX, y: cardY + cardH - hdrH, width: cardW, height: hdrH, color: accentColor });
      if (logoImg) drawFittedImage(page, logoImg, cardX + 7, cardY + cardH - 5, 22, 22);
      const tx = cardX + (logoImg ? 33 : 8);
      const hdrMaxW = cardW - (logoImg ? 38 : 16);
      const schName = safeText(boot.school.name).toUpperCase().slice(0, 34);
      page.drawText(schName, { x: tx, y: cardY + cardH - 13, size: 7.2, font: fontBold, color: rgb(1, 1, 1) });
      page.drawText(cardTitle.slice(0, 42), {
        x: tx,
        y: cardY + cardH - 24,
        size: 5.8,
        font: fontRegular,
        color: rgb(0.86, 0.96, 0.9),
      });
      void hdrMaxW;

      // Photo frame on left
      drawStudentPhotoBox(page, photoImg, st.fullName, fontBold, cardX + 8, cardY + cardH - 38, 48, 58);

      // QR on top-right
      if (qrImg) {
        drawFittedImage(page, qrImg, cardX + cardW - 46, cardY + cardH - 38, 38, 38);
      }

      // Student Details in middle
      const bioX = cardX + 62;
      const bioMaxW = cardW - 68 - (qrImg ? 44 : 4);
      const nameLines = wrapLines(st.fullName, fontBold, 7.6, bioMaxW).slice(0, 2);
      let by = cardY + cardH - 46;
      for (const ln of nameLines) {
        page.drawText(ln, { x: bioX, y: by, size: 7.6, font: fontBold, color: SLATE_TEXT });
        by -= 9.5;
      }
      page.drawText(safeText(st.admissionNo), { x: bioX, y: by - 1, size: 6.8, font: fontBold, color: accentColor });
      by -= 11;
      page.drawText(`Class: ${safeText(st.className)}`, { x: bioX, y: by, size: 6.3, font: fontRegular, color: SLATE_TEXT });
      by -= 9.5;
      page.drawText(`Sex: ${safeText(st.sex || 'Male')}${st.stream ? ` | ${safeText(st.stream)}` : ''}`.slice(0, 28), {
        x: bioX,
        y: by,
        size: 5.8,
        font: fontRegular,
        color: MUTED_TEXT,
      });
      if (showParentPhone && st.parentPhone) {
        by -= 9;
        page.drawText(`Tel: ${safeText(st.parentPhone)}`.slice(0, 24), { x: bioX, y: by, size: 5.5, font: fontRegular, color: MUTED_TEXT });
      }

      // Bottom strip: Valid text + Code-128 Barcode
      page.drawLine({
        start: { x: cardX + 6, y: cardY + 32 },
        end: { x: cardX + cardW - 6, y: cardY + 32 },
        thickness: 0.4,
        color: BORDER_COLOR,
      });
      page.drawText(validText.slice(0, 24), { x: cardX + 8, y: cardY + 12, size: 5.4, font: fontBold, color: MUTED_TEXT });
      if (showBarcode) {
        drawCode128Barcode(page, st.admissionNo, cardX + 84, cardY + 4, cardW - 92, 24, fontBold, true);
      }
    } else {
      // Portrait CR80 (153.01 x 242.65 pt)
      const hdrH = 38;
      page.drawRectangle({ x: cardX, y: cardY + cardH - hdrH, width: cardW, height: hdrH, color: accentColor });
      if (logoImg) drawFittedImage(page, logoImg, cardX + 6, cardY + cardH - 8, 22, 22);
      const tx = cardX + (logoImg ? 32 : 8);
      const schLines = wrapLines(boot.school.name.toUpperCase(), fontBold, 6.6, cardW - (logoImg ? 38 : 14)).slice(0, 2);
      let hy = cardY + cardH - 13;
      for (const ln of schLines) {
        page.drawText(ln, { x: tx, y: hy, size: 6.6, font: fontBold, color: rgb(1, 1, 1) });
        hy -= 8.5;
      }
      page.drawText(cardTitle.slice(0, 28), { x: tx, y: cardY + cardH - 33, size: 5.2, font: fontRegular, color: rgb(0.86, 0.96, 0.9) });

      // Centered Passport Photo
      const pW = 54;
      const pH = 62;
      drawStudentPhotoBox(page, photoImg, st.fullName, fontBold, cardX + (cardW - pW) / 2, cardY + cardH - 44, pW, pH);

      // Bio centered
      let by = cardY + cardH - 120;
      const nameLines = wrapLines(st.fullName, fontBold, 7.6, cardW - 14).slice(0, 2);
      for (const ln of nameLines) {
        const nw = fontBold.widthOfTextAtSize(ln, 7.6);
        page.drawText(ln, { x: cardX + (cardW - nw) / 2, y: by, size: 7.6, font: fontBold, color: SLATE_TEXT });
        by -= 9.5;
      }
      const admTxt = safeText(st.admissionNo);
      const aw = fontBold.widthOfTextAtSize(admTxt, 6.8);
      page.drawText(admTxt, { x: cardX + (cardW - aw) / 2, y: by - 1, size: 6.8, font: fontBold, color: accentColor });
      by -= 11;
      const clsTxt = `${safeText(st.className)} (${safeText(st.sex || 'Male')})`;
      const cw = fontRegular.widthOfTextAtSize(clsTxt, 6);
      page.drawText(clsTxt, { x: cardX + (cardW - cw) / 2, y: by, size: 6, font: fontRegular, color: MUTED_TEXT });
      by -= 9.5;
      const vt = validText.slice(0, 26);
      const vw = fontBold.widthOfTextAtSize(vt, 5.4);
      page.drawText(vt, { x: cardX + (cardW - vw) / 2, y: by, size: 5.4, font: fontBold, color: MUTED_TEXT });

      // Bottom QR + Barcode row
      if (showQr && qrImg) {
        drawFittedImage(page, qrImg, cardX + cardW - 42, cardY + 42, 34, 34);
      }
      if (showBarcode) {
        const bw = showQr && qrImg ? cardW - 52 : cardW - 16;
        drawCode128Barcode(page, st.admissionNo, cardX + 8, cardY + 8, bw, 24, fontBold, true);
      }
    }
  };

  const drawCardBack = async (page: PDFPage, st: StudentRecord, cardX: number, cardY: number, drawCrops: boolean) => {
    const verifyUrl = `${window.location.origin}${window.location.pathname}?transcript=${encodeURIComponent(st.transcriptToken)}`;
    const qrImg = showQr ? await embedQrSafely(pdfDoc, verifyUrl, 160) : null;
    const currentDateStr = new Date().toLocaleDateString('en-GB');

    page.drawRectangle({
      x: cardX,
      y: cardY,
      width: cardW,
      height: cardH,
      color: SOFT_BG,
      borderColor: accentColor,
      borderWidth: 1,
    });
    if (drawCrops) drawCropMarks(page, cardX, cardY, cardW, cardH);

    page.drawRectangle({ x: cardX, y: cardY + cardH - 18, width: cardW, height: 18, color: accentColor });
    page.drawText('TERMS & EMERGENCY INFORMATION', { x: cardX + 8, y: cardY + cardH - 12, size: 5.8, font: fontBold, color: rgb(1, 1, 1) });

    let y = cardY + cardH - 28;
    const noticeLines = wrapLines(
      `This card remains the property of ${boot.school.name}. If found, please return to the school administration or call ${boot.school.phone || 'the school office'}.`,
      fontRegular,
      5.5,
      cardW - 16,
    ).slice(0, orientation === 'landscape' ? 3 : 4);
    for (const ln of noticeLines) {
      page.drawText(ln, { x: cardX + 8, y, size: 5.5, font: fontRegular, color: SLATE_TEXT });
      y -= 8;
    }
    if (boot.school.address) {
      for (const ln of wrapLines(`Address: ${boot.school.address}`, fontRegular, 5.2, cardW - 16).slice(0, 1)) {
        page.drawText(ln, { x: cardX + 8, y, size: 5.2, font: fontRegular, color: MUTED_TEXT });
        y -= 7.5;
      }
    }
    if (st.parentPhone) {
      page.drawText(`Guardian Tel: ${safeText(st.parentPhone)}`, { x: cardX + 8, y: y - 1, size: 5.8, font: fontBold, color: accentColor });
    }

    // Principal Name on top, followed below by Signature, Stamp, and Current Date
    const principalLabel = safeText(boot.school.principalName || 'Authorized Signatory').slice(0, 34);
    page.drawText(principalLabel, { x: cardX + 8, y: cardY + 46, size: 5.8, font: fontBold, color: SLATE_TEXT });
    page.drawLine({
      start: { x: cardX + 8, y: cardY + 43.5 },
      end: { x: cardX + Math.min(cardW - 50, 118), y: cardY + 43.5 },
      thickness: 0.4,
      color: BORDER_COLOR,
    });
    if (signImg) drawFittedImage(page, signImg, cardX + 8, cardY + 41, 44, 18);
    if (stampImg) drawFittedImage(page, stampImg, cardX + (signImg ? 58 : 8), cardY + 42, 24, 24);
    page.drawText(`Date: ${safeText(currentDateStr)}`, { x: cardX + 8, y: cardY + 8, size: 5.4, font: fontBold, color: MUTED_TEXT });
    if (qrImg) drawFittedImage(page, qrImg, cardX + cardW - 42, cardY + 42, 34, 34);
  };

  if (targetStudents.length === 0) {
    pdfDoc.addPage([595.28, 841.89]).drawText('No students selected for ID Card printing.', { x: 48, y: 780, size: 11, font: fontRegular });
  } else if (printFormat === 'cr80_single') {
    for (const st of targetStudents) {
      const frontPage = pdfDoc.addPage([cardW, cardH]);
      await drawCardFront(frontPage, st, 0, 0, false);
      if (includeBack) {
        const backPage = pdfDoc.addPage([cardW, cardH]);
        await drawCardBack(backPage, st, 0, 0, false);
      }
    }
  } else {
    // A4 Sheet tiled at exact ISO CR80 standard dimensions
    const pageW = 595.28;
    const pageH = 841.89;
    const cols = orientation === 'landscape' ? 2 : 3;
    const rows = orientation === 'landscape' ? 4 : 3;
    const perPage = cols * rows;
    const gapX = orientation === 'landscape' ? 24 : 20;
    const gapY = orientation === 'landscape' ? 26 : 22;
    const totalGridW = cols * cardW + (cols - 1) * gapX;
    const totalGridH = rows * cardH + (rows - 1) * gapY;
    const startX = (pageW - totalGridW) / 2;
    const startYTop = pageH - (pageH - totalGridH) / 2;

    const slots: Array<{ student: StudentRecord; side: 'front' | 'back' }> = [];
    for (const st of targetStudents) {
      slots.push({ student: st, side: 'front' });
      if (includeBack) slots.push({ student: st, side: 'back' });
    }

    for (let i = 0; i < slots.length; i += perPage) {
      const page = pdfDoc.addPage([pageW, pageH]);
      page.drawText(
        safeText(`${boot.school.name} - Standard CR80 Student ID Cards (85.6mm x 54mm)`),
        { x: startX, y: pageH - 24, size: 7.5, font: fontBold, color: MUTED_TEXT },
      );
      const slice = slots.slice(i, i + perPage);
      for (let j = 0; j < slice.length; j++) {
        const c = j % cols;
        const r = Math.floor(j / cols);
        const cx = startX + c * (cardW + gapX);
        const cy = startYTop - (r + 1) * cardH - r * gapY;
        const item = slice[j];
        if (item.side === 'front') {
          await drawCardFront(page, item.student, cx, cy, true);
        } else {
          await drawCardBack(page, item.student, cx, cy, true);
        }
      }
    }
  }

  const filename =
    targetStudents.length === 1
      ? `${targetStudents[0].fullName.replace(/\s+/g, '_')}_ID_Card_${printFormat === 'cr80_single' ? 'CR80' : 'A4'}.pdf`
      : `${boot.school.registrationCode}_Student_ID_Cards_${targetStudents.length}_${printFormat === 'cr80_single' ? 'CR80' : 'A4'}.pdf`;

  const bytes = await pdfDoc.save();
  downloadPdfBytes(bytes, filename);
  return filename;
}

