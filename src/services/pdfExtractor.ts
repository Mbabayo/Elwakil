import fs from 'fs/promises';
import path from 'path';
import { PDFDocument } from 'pdf-lib';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import { Type } from '@google/genai';
import { and, eq } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  classes,
  curriculumDocuments,
  curriculumSubtopics,
  curriculumTopics,
  extractionJobs,
  subjects,
} from '../db/schema.ts';
import { DEFAULT_GEMINI_MODEL, generateContentWithRetry, isRateLimitError, sleep } from './geminiClient.ts';
import { ensureSchoolCoreStructure } from './schoolSeeder.ts';

interface TextItemLike {
  str: string;
  transform: number[];
  width: number;
}

interface ExtractedRow {
  classLevel: string | null;
  subjectName: string | null;
  term: string | null;
  weekNumber: number | null;
  weekLabel: string | null;
  topicTitle: string;
  contentBreakdown: string;
  learningObjectives: string;
  subtopics: Array<{ title: string; contentBreakdown: string; strand?: string }>;
  sourcePageNumber: number;
  extractionMethod: 'text' | 'ocr';
  rawExtractedSnippet: string;
  needsReview: boolean;
  reviewReason: string | null;
}

const TRADE_SUBJECT_KEYWORDS = [
  'solar',
  'fashion',
  'garment',
  'livestock',
  'beauty',
  'cosmetology',
  'gsm',
  'hardware',
  'horticulture',
  'crop production',
  'catering',
  'trade',
  'dyeing',
  'welding',
  'carpentry',
  'carpentry',
  'plumbing',
  'photography',
  'data processing',
  'marketing',
  'entrepreneurship',
];

function inferSubjectCategory(name: string): string {
  const lower = name.toLowerCase();
  if (TRADE_SUBJECT_KEYWORDS.some((k) => lower.includes(k))) return 'Trade / Vocational';
  if (/(physics|chemistry|biology|mathematics|further math|agric|science|basic science|digital tech|computer|technical drawing)/i.test(lower)) {
    return 'Science';
  }
  if (/(accounting|commerce|economics|business|marketing|office practice)/i.test(lower)) {
    return 'Commercial';
  }
  if (/(literature|christian|islamic|crs|irs|history|government|civic|citizenship|visual art|music|french|yoruba|igbo|hausa|english)/i.test(lower)) {
    return 'Arts';
  }
  return 'General Academic';
}

function normalizeClassLevel(raw: string): string | null {
  const cleaned = raw.toUpperCase().replace(/\./g, '').replace(/\s+/g, '');
  const jssMatch = cleaned.match(/JSS?([123])/);
  if (jssMatch) return `JSS${jssMatch[1]}`;
  const ssMatch = cleaned.match(/SSS?([123])/);
  if (ssMatch) return `SS${ssMatch[1]}`;
  return null;
}

function normalizeTerm(raw: string): string | null {
  const upper = raw.toUpperCase();
  if (/(FIRST\s*TERM|1ST\s*TERM|TERM\s*1\b)/.test(upper)) return 'First Term';
  if (/(SECOND\s*TERM|2ND\s*TERM|TERM\s*2\b)/.test(upper)) return 'Second Term';
  if (/(THIRD\s*TERM|3RD\s*TERM|TERM\s*3\b)/.test(upper)) return 'Third Term';
  return null;
}

function cleanSubjectHeading(raw: string): string | null {
  let s = raw
    .replace(/^(JSS|SSS|SS)\s*[123]\s*[-:–—]?\s*/i, '')
    .replace(/\b(FIRST|SECOND|THIRD|1ST|2ND|3RD)\s*TERM\b.*$/i, '')
    .replace(/\bSCHEME OF WOR(?:K)?\b/gi, '')
    .replace(/\bNERDC\b/gi, '')
    .replace(/[-–—:|]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!s || s.length < 3 || s.length > 90) return null;
  if (/^\(.*\)$/.test(s)) return null;
  if (/^(WEEK|TOPIC|CONTENT|BREAKDOWN|SUBTOPIC|TERM|PAGE|TABLE OF CONTENTS|CLASS|NOTE|EVALUATION|ASSIGNMENT)\b/i.test(s)) {
    return null;
  }
  if (/(NEW\s*SCHEME|TRADE\s+SUBJECTS|JUNIOR\s+SECONDARY|SENIOR\s+SECONDARY|GET\s+ACCESS\s+TO|EDUCATIONAL\s+RESOURCES|CLICK\s+HERE|ARCHIVE\s*\(ERA\)|UNLIMITED\s+EDUCATIONAL|DEFINITION\s+OF)/i.test(s)) {
    return null;
  }
  if (/^\d+$/.test(s)) return null;
  return s;
}

interface PageLinesResult {
  pageNumber: number;
  lines: Array<{ y: number; text: string; cells: Array<{ x: number; text: string }> }>;
  fullText: string;
}

export async function extractPageLayoutLines(pdfDoc: pdfjsLib.PDFDocumentProxy, pageNum: number): Promise<PageLinesResult> {
  const page = await pdfDoc.getPage(pageNum);
  const textContent = await page.getTextContent();
  const items = textContent.items as TextItemLike[];

  // Group text items by rounded Y coordinate (within 3pt tolerance)
  const rows: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];
  for (const item of items) {
    const str = item.str;
    if (!str || !str.trim()) continue;
    const x = item.transform[4] ?? 0;
    const y = item.transform[5] ?? 0;

    let targetRow = rows.find((r) => Math.abs(r.y - y) <= 3.5);
    if (!targetRow) {
      targetRow = { y, items: [] };
      rows.push(targetRow);
    }
    targetRow.items.push({ x, text: str });
  }

  // Sort top-to-bottom (higher Y is higher on PDF page)
  rows.sort((a, b) => b.y - a.y);

  const lines = rows.map((r) => {
    r.items.sort((a, b) => a.x - b.x);
    // Merge adjacent chunks that belong to the same cell (within ~12pt)
    const cells: Array<{ x: number; text: string }> = [];
    for (const part of r.items) {
      const prev = cells[cells.length - 1];
      if (prev && part.x - prev.x < 180 && prev.text.length < 60 && Math.abs(part.x - prev.x) < 30) {
        prev.text = `${prev.text} ${part.text}`.replace(/\s+/g, ' ').trim();
      } else if (prev && part.x - prev.x < 16) {
        prev.text = `${prev.text} ${part.text}`.replace(/\s+/g, ' ').trim();
      } else {
        cells.push({ x: part.x, text: part.text.trim() });
      }
    }
    const text = r.items.map((i) => i.text).join(' ').replace(/\s+/g, ' ').trim();
    return { y: r.y, text, cells };
  });

  const fullText = lines.map((l) => l.text).join('\n');
  return { pageNumber: pageNum, lines, fullText };
}

export function isNonCurriculumSpacer(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed || /^\d{1,4}$/.test(trimmed)) return true;
  if (/EDUCATIONAL\s+RESOURCES\s+ARCHIVE\s*\(ERA\)/i.test(trimmed)) return true;
  const withoutPromo = trimmed
    .replace(/GET\s+ACCESS\s+TO\s+MORE\s+EDUCATIONAL\s+RESOURCES(?:\s*[-–—]\s*CLICK\s+HERE)?/gi, '')
    .replace(/EDUCATIONAL\s+RESOURCES\s+ARCHIVE\s*\(ERA\)/gi, '')
    .replace(/Get\s+access\s+to\s+unlimited\s+Educational\s+Resources[^\n]*/gi, '')
    .replace(/^\s*\d{1,4}\s*$/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (!withoutPromo || withoutPromo.length < 30) {
    return true;
  }
  return false;
}

export function isGarbledOrSparse(text: string): boolean {
  const trimmed = text.trim();
  if (isNonCurriculumSpacer(trimmed)) return false;
  if (trimmed.length < 70) return true;
  const nonPrintable = (trimmed.match(/[^\x20-\x7E\n\r\t\u00A0-\u024F•–—’‘“”±×÷°µ]/g) || []).length;
  if (nonPrintable / trimmed.length > 0.15) return true;
  return false;
}

async function runGeminiOcrOnPage(params: {
  rawPdfBytes?: Uint8Array;
  srcDoc?: PDFDocument;
  pageNumber: number;
  contextClass: string | null;
  contextSubject: string | null;
  contextTerm: string | null;
  throwOnError?: boolean;
}): Promise<ExtractedRow[]> {
  try {
    const srcDoc = params.srcDoc ?? (params.rawPdfBytes ? await PDFDocument.load(params.rawPdfBytes) : null);
    if (!srcDoc) throw new Error('PDF bytes or loaded document required for OCR');
    const subDoc = await PDFDocument.create();
    const [copiedPage] = await subDoc.copyPages(srcDoc, [params.pageNumber - 1]);
    subDoc.addPage(copiedPage);
    const singlePageBytes = await subDoc.save();
    const base64Pdf = Buffer.from(singlePageBytes).toString('base64');

    const response = await generateContentWithRetry({
      model: DEFAULT_GEMINI_MODEL,
      contents: [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: 'application/pdf',
                data: base64Pdf,
              },
            },
            {
              text: `You are extracting a Nigerian secondary school curriculum / scheme of work page (Page ${params.pageNumber}).
Known running context from earlier pages (use only if the page continues a table without repeating headers):
- Class Level: ${params.contextClass ?? 'Unknown'}
- Subject: ${params.contextSubject ?? 'Unknown'}
- Term: ${params.contextTerm ?? 'Unknown'}

CRITICAL RULES:
1. Extract every curriculum topic row visible on this page.
2. Preserve the EXACT original wording from the document. Do NOT invent missing topics or fill gaps with guesses.
3. If the page is a cover page, table of contents, or has no scheme-of-work rows, return an empty rows array.
4. If the subject uses multiple strands (like JSS English Studies with Speech Work, Grammar, Reading & Comprehension, Composition, Literature in English), put the primary topic title and include each strand under subtopics with its strand name.
5. If week number, topic, or content is unclear or incomplete on this page, set needsReview = true and explain why in reviewReason.`,
            },
          ],
        },
      ],
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            detectedClass: { type: Type.STRING, nullable: true },
            detectedSubject: { type: Type.STRING, nullable: true },
            detectedTerm: { type: Type.STRING, nullable: true },
            rows: {
              type: Type.ARRAY,
              items: {
                type: Type.OBJECT,
                properties: {
                  weekNumber: { type: Type.INTEGER, nullable: true },
                  weekLabel: { type: Type.STRING, nullable: true },
                  topicTitle: { type: Type.STRING },
                  contentBreakdown: { type: Type.STRING },
                  learningObjectives: { type: Type.STRING },
                  needsReview: { type: Type.BOOLEAN },
                  reviewReason: { type: Type.STRING, nullable: true },
                  subtopics: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        strand: { type: Type.STRING },
                        title: { type: Type.STRING },
                        contentBreakdown: { type: Type.STRING },
                      },
                      required: ['title', 'contentBreakdown'],
                    },
                  },
                },
                required: ['topicTitle', 'contentBreakdown', 'needsReview'],
              },
            },
          },
          required: ['rows'],
        },
      },
    });

    const parsed = JSON.parse(response.text || '{}') as {
      detectedClass?: string | null;
      detectedSubject?: string | null;
      detectedTerm?: string | null;
      rows?: Array<{
        weekNumber?: number | null;
        weekLabel?: string | null;
        topicTitle: string;
        contentBreakdown: string;
        learningObjectives?: string;
        needsReview: boolean;
        reviewReason?: string | null;
        subtopics?: Array<{ strand?: string; title: string; contentBreakdown: string }>;
      }>;
    };

    const resolvedClass = (parsed.detectedClass && normalizeClassLevel(parsed.detectedClass)) || params.contextClass;
    const resolvedSubject = (parsed.detectedSubject && parsed.detectedSubject.trim()) || params.contextSubject;
    const resolvedTerm = (parsed.detectedTerm && normalizeTerm(parsed.detectedTerm)) || params.contextTerm;

    return (parsed.rows ?? [])
      .filter((r) => r.topicTitle && r.topicTitle.trim().length > 1)
      .map((r) => ({
        classLevel: resolvedClass,
        subjectName: resolvedSubject,
        term: resolvedTerm,
        weekNumber: r.weekNumber ?? null,
        weekLabel: r.weekLabel ?? (r.weekNumber ? `Week ${r.weekNumber}` : null),
        topicTitle: r.topicTitle.trim(),
        contentBreakdown: (r.contentBreakdown || '').trim(),
        learningObjectives: (r.learningObjectives || '').trim(),
        subtopics: r.subtopics ?? [],
        sourcePageNumber: params.pageNumber,
        extractionMethod: 'ocr',
        rawExtractedSnippet: `${r.weekLabel ?? ''} | ${r.topicTitle} | ${r.contentBreakdown}`.trim(),
        needsReview: Boolean(r.needsReview || !resolvedClass || !resolvedSubject || !resolvedTerm || !r.contentBreakdown),
        reviewReason:
          r.reviewReason ||
          (!resolvedClass || !resolvedSubject || !resolvedTerm
            ? 'Missing class, subject, or term header on OCR page'
            : !r.contentBreakdown
              ? 'Content breakdown incomplete after OCR'
              : null),
      }));
  } catch (error) {
    console.error(`Gemini OCR error on page ${params.pageNumber}:`, error);
    if (params.throwOnError) {
      throw error;
    }
    return [];
  }
}

export type TableMode = 'standard' | 'multi_strand' | 'objectives';

export interface ParserState {
  currentClass: string | null;
  currentSubject: string | null;
  currentTerm: string | null;
  inDetailedLessonNotes: boolean;
  tableMode: TableMode;
  topicColX: number;
  contentColX: number;
  multiCols: Array<{ name: string; startX: number }>;
}

export function createInitialParserState(): ParserState {
  return {
    currentClass: null,
    currentSubject: null,
    currentTerm: null,
    inDetailedLessonNotes: false,
    tableMode: 'standard',
    topicColX: 80,
    contentColX: 255,
    multiCols: [],
  };
}

function detectTableHeaderFromLine(line: { text: string; cells: Array<{ x: number; text: string }> }): {
  mode: TableMode;
  topicColX: number;
  contentColX: number;
  multiCols: Array<{ name: string; startX: number }>;
} | null {
  const firstCellText = line.cells[0]?.text ?? '';
  if (!/^(WEEK|WK|S\/N)\b/i.test(firstCellText) && !/^(WEEK|WK)\b/i.test(line.text)) {
    return null;
  }

  // Multi-strand English header: Week | Speech Work | Grammar | Reading... | Composition | Literature...
  if (/(SPEECH\s*WORK|GRAMMAR)/i.test(line.text) && /(COMPOSITION|LITERATURE)/i.test(line.text)) {
    const multiCols: Array<{ name: string; startX: number }> = [];
    for (const c of line.cells.slice(1)) {
      let name = c.text.trim();
      if (/^reading/i.test(name)) name = 'Reading & Comprehension';
      else if (/^literature/i.test(name)) name = 'Literature in English';
      multiCols.push({ name, startX: c.x });
    }
    if (multiCols.length >= 3) {
      return {
        mode: 'multi_strand',
        topicColX: multiCols[0].startX,
        contentColX: multiCols[1]?.startX ?? 160,
        multiCols,
      };
    }
  }

  // Objectives header: WEEK | TOPICS | LEARNING OBJECTIVES
  if (/LEARNING\s*OBJECTIVE/i.test(line.text)) {
    const topicCell = line.cells.find((c) => /TOPIC/i.test(c.text));
    const objCell = line.cells.find((c) => /OBJECTIVE/i.test(c.text));
    const topicX = topicCell?.x ?? 85;
    const objX = objCell?.x ?? 300;
    return {
      mode: 'objectives',
      topicColX: topicX,
      contentColX: Math.max(topicX + 40, objX - 20),
      multiCols: [],
    };
  }

  // Standard header: Week | Topic | Content Breakdown / Breakdown / Content
  if (/\b(TOPIC|TOPICS)\b/i.test(line.text)) {
    const topicCell = line.cells.find((c) => /\b(TOPIC|TOPICS)\b/i.test(c.text));
    const contentCell = line.cells.find((c) => /(CONTENT|BREAKDOWN|SUB-?TOPIC)/i.test(c.text));
    const topicX = topicCell?.x ?? 83;
    const contentX = contentCell
      ? Math.max(topicX + 40, Math.min(contentCell.x - 15, Math.round((topicX + contentCell.x) / 2) + 20))
      : 255;
    return {
      mode: 'standard',
      topicColX: topicX,
      contentColX: contentX,
      multiCols: [],
    };
  }

  return null;
}

export function parseStructuredPageLines(
  page: PageLinesResult,
  state: ParserState,
): { rows: ExtractedRow[]; ambiguous: boolean } {
  const rows: ExtractedRow[] = [];
  const fullUpper = page.fullText.toUpperCase();

  // Skip promo/blank spacer pages and Cover / Foreword / Table of Contents pages
  if (isNonCurriculumSpacer(page.fullText)) {
    return { rows: [], ambiguous: false };
  }
  if (
    page.pageNumber <= 4 &&
    (/(TABLE OF CONTENTS|FOREWORD|NEW NERDC|HOW TO USE)/i.test(fullUpper) || !/(WEEK|TOPIC)/i.test(fullUpper))
  ) {
    return { rows: [], ambiguous: false };
  }

  // Skip section divider / overview index pages (e.g. "JUNIOR SECONDARY TWO SCHEME OF WORK" / "TRADE SUBJECTS IN SS 2")
  const hasAnyTableHeader = page.lines.some((l) => detectTableHeaderFromLine(l) !== null);
  const sectionClassMatch = page.fullText.match(/\b(JUNIOR|SENIOR)\s+SECONDARY\s+(ONE|TWO|THREE)\b/i);
  if (sectionClassMatch) {
    const levelMap: Record<string, string> = { ONE: '1', TWO: '2', THREE: '3' };
    const prefix = sectionClassMatch[1].toUpperCase() === 'JUNIOR' ? 'JSS' : 'SS';
    state.currentClass = `${prefix}${levelMap[sectionClassMatch[2].toUpperCase()] ?? '1'}`;
  }
  if (
    !hasAnyTableHeader &&
    (/\b(?:JUNIOR|SENIOR)\s+SECONDARY\s+(?:ONE|TWO|THREE)\s+SCHEME\s+OF\s+WORK\b/i.test(page.fullText) ||
      /\bTRADE\s+SUBJECTS(?:\s+IN\s+(?:JSS|SSS|SS)\s*\d)?\b/i.test(page.fullText))
  ) {
    return { rows: [], ambiguous: false };
  }

  // Detect lesson note appendix section (prose "WEEK 1: ..." pages after scheme tables)
  if (hasAnyTableHeader && /\bSCHEME\s+OF\s+WORK\b/i.test(page.fullText)) {
    state.inDetailedLessonNotes = false;
  } else if (
    /(DETAILED\s+LESSON\s+NOTE|SAMPLE\s+LESSON\s+NOTE|SUBJECT:\s*CHEMISTRY\s+CLASS:\s*SS1)/i.test(page.fullText) ||
    (!hasAnyTableHeader && /^\s*WEEK\s+\d+\s*[:\-–]\s*[A-Z]/im.test(page.fullText))
  ) {
    state.inDetailedLessonNotes = true;
  }

  // Update running headers from lines near top or section transitions
  let sawTableHeader = false;

  if (!state.inDetailedLessonNotes) {
    for (let i = 0; i < Math.min(page.lines.length, 15); i++) {
      const lineObj = page.lines[i];
      const lineText = lineObj.text;
      if (/(GET\s+ACCESS\s+TO|EDUCATIONAL\s+RESOURCES|CLICK\s+HERE|ARCHIVE\s*\(ERA\))/i.test(lineText)) {
        continue;
      }
      const maybeClass = normalizeClassLevel(lineText);
      const maybeTerm = normalizeTerm(lineText);

      if (maybeClass && lineText.length < 100) {
        state.currentClass = maybeClass;
      }
      if (maybeTerm && lineText.length < 80) {
        state.currentTerm = maybeTerm;
      }

      const dashMatch = lineText.match(
        /^(?:(?:JSS|SSS|SS)\s*[123]\s*[-:–—]?\s*)?([A-Za-z][A-Za-z0-9 &,/'()-]{2,70}?)(?:\s*[-:–—]\s*(?:FIRST|SECOND|THIRD|1ST|2ND|3RD)\s*TERM|\s*\((?:JSS|SSS|SS)\s*[123]\))$/i,
      );
      if (dashMatch) {
        const cleaned = cleanSubjectHeading(dashMatch[1]);
        if (cleaned) state.currentSubject = cleaned;
      } else if (
        lineText.length >= 4 &&
        lineText.length <= 65 &&
        lineText === lineText.toUpperCase() &&
        !/^\d/.test(lineText) &&
        !/(FIRST TERM|SECOND TERM|THIRD TERM|1ST TERM|2ND TERM|3RD TERM|WEEK|TOPIC|CONTENT|BREAKDOWN|SPEECH WORK|GRAMMAR|COMPOSITION|LITERATURE|SCHEME OF WORK|PAGE \d+|LEARNING OBJECTIVES)/i.test(
          lineText,
        ) &&
        /[A-Z]{3,}/.test(lineText)
      ) {
        const cleaned = cleanSubjectHeading(lineText);
        if (cleaned) state.currentSubject = cleaned;
      }

      const headerDef = detectTableHeaderFromLine(lineObj);
      if (headerDef) {
        sawTableHeader = true;
        state.tableMode = headerDef.mode;
        state.topicColX = headerDef.topicColX;
        state.contentColX = headerDef.contentColX;
        state.multiCols = headerDef.multiCols;
      }
    }
  }

  // Detailed lesson notes appendix (e.g. pp. 454-476): extract structured lesson week summary without inventing new subjects
  if (state.inDetailedLessonNotes) {
    const lessonWeekMatch = page.fullText.match(/\bWEEK\s*(\d+)\s*[:\-–]\s*([^\n]+)/i);
    if (lessonWeekMatch) {
      const topicMatch = page.fullText.match(/TOPIC\s*[:\-]\s*([^\n]+)/i);
      const subtopicMatch = page.fullText.match(/(?:SUB-?TOPIC|CONTENT)\s*[:\-]\s*([^\n]+)/i);
      const weekNum = Number(lessonWeekMatch[1]);
      const topicTitle = (topicMatch?.[1] || lessonWeekMatch[2] || '').trim();
      if (topicTitle && state.currentClass && state.currentSubject) {
        rows.push({
          classLevel: state.currentClass,
          subjectName: state.currentSubject,
          term: state.currentTerm ?? 'First Term',
          weekNumber: Number.isFinite(weekNum) ? weekNum : null,
          weekLabel: `Week ${lessonWeekMatch[1]}`,
          topicTitle,
          contentBreakdown: subtopicMatch?.[1]?.trim() || page.fullText.replace(/GET\s+ACCESS[^\n]*/gi, '').trim().slice(0, 600),
          learningObjectives: '',
          subtopics: [],
          sourcePageNumber: page.pageNumber,
          extractionMethod: 'text',
          rawExtractedSnippet: page.fullText.slice(0, 400),
          needsReview: false,
          reviewReason: null,
        });
      }
    }
    return { rows, ambiguous: false };
  }

  interface ActiveRow {
    weekNumber: number | null;
    weekLabel: string | null;
    topicParts: string[];
    contentParts: string[];
    objectiveParts: string[];
    strandCells: Map<string, string[]>;
    rawLines: string[];
    needsReview: boolean;
    reviewReason: string | null;
  }

  let active: ActiveRow | null = null;

  const assignMultiCell = (row: ActiveRow, cell: { x: number; text: string }) => {
    if (state.multiCols.length === 0) {
      row.contentParts.push(cell.text);
      return;
    }
    let chosen = state.multiCols[0];
    for (const col of state.multiCols) {
      if (cell.x >= col.startX - 18) {
        chosen = col;
      } else {
        break;
      }
    }
    const bucket = row.strandCells.get(chosen.name) ?? [];
    bucket.push(cell.text);
    row.strandCells.set(chosen.name, bucket);
  };

  const flushActive = () => {
    if (!active) return;

    if (state.tableMode === 'multi_strand' && active.strandCells.size > 0) {
      const subtopics: Array<{ title: string; contentBreakdown: string; strand?: string }> = [];
      const combinedLines: string[] = [];
      const strandTitles: string[] = [];

      for (const col of state.multiCols) {
        const parts = active.strandCells.get(col.name);
        if (!parts || parts.length === 0) continue;
        const text = parts.join(' ').replace(/\s+/g, ' ').trim();
        if (!text) continue;
        subtopics.push({
          strand: col.name,
          title: text.slice(0, 140),
          contentBreakdown: text,
        });
        combinedLines.push(`${col.name}: ${text}`);
        strandTitles.push(text);
      }

      const uniqueTitles = Array.from(new Set(strandTitles.map((s) => s.toLowerCase())));
      const isSingleUniform =
        uniqueTitles.length === 1 &&
        /^(REVISION|EXAMINATION|EXAMS|MID-?TERM BREAK|MIDTERM BREAK|WELCOME TEST)/i.test(strandTitles[0] ?? '');

      const finalTopic = isSingleUniform
        ? strandTitles[0]
        : subtopics
            .slice(0, 3)
            .map((s) => `${s.strand}: ${s.title.slice(0, 65)}`)
            .join(' | ') || 'English Studies Strands';

      const finalSubtopics = isSingleUniform ? [] : subtopics;
      const contentBreakdown = isSingleUniform ? strandTitles[0] : combinedLines.join('\n').trim();
      const missingContext = !state.currentClass || !state.currentSubject || !state.currentTerm;
      const missingWeek = active.weekNumber === null;

      rows.push({
        classLevel: state.currentClass,
        subjectName: state.currentSubject,
        term: state.currentTerm,
        weekNumber: active.weekNumber,
        weekLabel: active.weekLabel,
        topicTitle: finalTopic,
        contentBreakdown,
        learningObjectives: '',
        subtopics: finalSubtopics,
        sourcePageNumber: page.pageNumber,
        extractionMethod: 'text',
        rawExtractedSnippet: active.rawLines.join(' ').slice(0, 500),
        needsReview: Boolean(active.needsReview || missingContext || missingWeek),
        reviewReason: missingContext
          ? 'Missing class level, subject, or term context'
          : missingWeek
            ? 'Week number missing or ambiguous'
            : active.reviewReason,
      });
      active = null;
      return;
    }

    const topicTitle = active.topicParts.join(' ').replace(/\s+/g, ' ').trim();
    const contentBreakdown = active.contentParts.join('\n').replace(/\s+\n/g, '\n').trim();
    const learningObjectives = active.objectiveParts.join(' ').replace(/\s+/g, ' ').trim();

    if (!topicTitle && !contentBreakdown && !learningObjectives) {
      active = null;
      return;
    }

    const finalTopic = topicTitle || contentBreakdown.split(/[.\n]/)[0]?.slice(0, 100) || 'Untitled Topic';
    const isRevisionOrExam = /^(REVISION|EXAMINATION|EXAMS|MID-?TERM BREAK|MIDTERM BREAK|WELCOME TEST)/i.test(
      finalTopic,
    );

    const subtopics: Array<{ title: string; contentBreakdown: string }> = [];
    const effectiveContent = contentBreakdown || (learningObjectives ? `Objectives: ${learningObjectives}` : '');

    if (contentBreakdown) {
      const segments = contentBreakdown
        .split(/\n|[•·;]|\b\d+\)\s+/)
        .map((s) => s.trim())
        .filter((s) => s.length > 3);
      for (const seg of segments.slice(0, 10)) {
        subtopics.push({ title: seg.slice(0, 140), contentBreakdown: seg });
      }
    } else if (state.tableMode === 'objectives' && topicTitle) {
      const strandParts = topicTitle
        .split(/\s+(?=[A-E]\.\s+[A-Z])/)
        .map((s) => s.trim())
        .filter((s) => s.length > 3);
      for (const seg of strandParts.slice(0, 8)) {
        subtopics.push({ title: seg.slice(0, 140), contentBreakdown: seg });
      }
    }

    const missingContent = !effectiveContent && !isRevisionOrExam;
    const missingContext = !state.currentClass || !state.currentSubject || !state.currentTerm;
    const missingWeek = active.weekNumber === null;

    let reviewReason = active.reviewReason;
    if (missingContext) {
      reviewReason = 'Missing class level, subject, or term context';
    } else if (missingContent) {
      reviewReason = 'Content breakdown is empty or incomplete';
    } else if (missingWeek) {
      reviewReason = 'Week number missing or ambiguous';
    }

    rows.push({
      classLevel: state.currentClass,
      subjectName: state.currentSubject,
      term: state.currentTerm,
      weekNumber: active.weekNumber,
      weekLabel: active.weekLabel,
      topicTitle: finalTopic,
      contentBreakdown: effectiveContent,
      learningObjectives,
      subtopics,
      sourcePageNumber: page.pageNumber,
      extractionMethod: 'text',
      rawExtractedSnippet: active.rawLines.join(' ').slice(0, 500),
      needsReview: Boolean(active.needsReview || missingContext || missingContent || missingWeek),
      reviewReason,
    });
    active = null;
  };

  for (const line of page.lines) {
    const t = line.text;
    // Check inline term change mid-page
    const inlineTerm = normalizeTerm(t);
    if (inlineTerm && t.length < 45 && !/^\d/.test(t)) {
      flushActive();
      state.currentTerm = inlineTerm;
      continue;
    }
    const inlineClass = normalizeClassLevel(t);
    if (inlineClass && t.length < 70 && /TERM|SCHEME/i.test(t)) {
      flushActive();
      state.currentClass = inlineClass;
      const inlineSubj = cleanSubjectHeading(t);
      if (inlineSubj) state.currentSubject = inlineSubj;
      continue;
    }

    const inlineHeader = detectTableHeaderFromLine(line);
    if (inlineHeader) {
      flushActive();
      sawTableHeader = true;
      state.tableMode = inlineHeader.mode;
      state.topicColX = inlineHeader.topicColX;
      state.contentColX = inlineHeader.contentColX;
      state.multiCols = inlineHeader.multiCols;
      continue;
    }

    if (
      /^(WEEK\s+TOPIC|WK\s+TOPIC|S\/N\s+WEEK|PAGE\s+\d+|NEW\s+NERDC|FEDERAL\s+MINISTRY)/i.test(t) ||
      /(GET\s+ACCESS\s+TO\s+MORE|EDUCATIONAL\s+RESOURCES|CLICK\s+HERE|ARCHIVE\s*\(ERA\))/i.test(t)
    ) {
      continue;
    }

    // Detect start of a week row: e.g. "1  Meaning of Chemistry..." or "Week 1-2 ..." or "1 & 2 ..."
    const weekStartMatch = t.match(/^(?:WEEK\s*)?(\d{1,2}(?:\s*[-–&/,]\s*\d{1,2})?)\b\s*(.*)$/i);
    const firstCell = line.cells[0];
    const looksLikeWeekCell =
      weekStartMatch &&
      Number(weekStartMatch[1].split(/[-–&/,]/)[0].trim()) >= 1 &&
      Number(weekStartMatch[1].split(/[-–&/,]/)[0].trim()) <= 14 &&
      firstCell &&
      firstCell.x < 130 &&
      !/^\d{4}$/.test(weekStartMatch[1]);

    if (looksLikeWeekCell && weekStartMatch) {
      flushActive();
      const rawWk = weekStartMatch[1].trim();
      const firstNum = Number(rawWk.split(/[-–&/,]/)[0].trim());

      active = {
        weekNumber: Number.isFinite(firstNum) ? firstNum : null,
        weekLabel: `Week ${rawWk}`,
        topicParts: [],
        contentParts: [],
        objectiveParts: [],
        strandCells: new Map<string, string[]>(),
        rawLines: [t],
        needsReview: false,
        reviewReason: null,
      };

      const restCells = line.cells.slice(1);
      if (state.tableMode === 'multi_strand') {
        for (const cell of restCells) {
          assignMultiCell(active, cell);
        }
      } else if (state.tableMode === 'objectives') {
        for (const cell of restCells) {
          if (cell.x < state.contentColX) {
            active.topicParts.push(cell.text);
          } else {
            active.objectiveParts.push(cell.text);
          }
        }
      } else if (restCells.length >= 2) {
        if (restCells[1].x > restCells[0].x + 65 && restCells[0].x < state.topicColX + 80) {
          state.contentColX = Math.min(state.contentColX, restCells[1].x - 10);
          active.topicParts.push(restCells[0].text);
          for (const cell of restCells.slice(1)) {
            active.contentParts.push(cell.text);
          }
        } else {
          for (const cell of restCells) {
            if (cell.x < state.contentColX && active.contentParts.length === 0) {
              active.topicParts.push(cell.text);
            } else {
              active.contentParts.push(cell.text);
            }
          }
        }
      } else if (restCells.length === 1) {
        if (restCells[0].x >= state.contentColX) {
          active.contentParts.push(restCells[0].text);
        } else {
          active.topicParts.push(restCells[0].text);
        }
      } else if (weekStartMatch[2]?.trim()) {
        active.topicParts.push(weekStartMatch[2].trim());
      }
    } else if (active) {
      active.rawLines.push(t);
      if (state.tableMode === 'multi_strand') {
        for (const cell of line.cells) {
          assignMultiCell(active, cell);
        }
      } else if (state.tableMode === 'objectives') {
        for (const cell of line.cells) {
          if (cell.x < state.contentColX) {
            active.topicParts.push(cell.text);
          } else {
            active.objectiveParts.push(cell.text);
          }
        }
      } else {
        for (const cell of line.cells) {
          if (cell.x < state.contentColX && active.contentParts.length === 0) {
            active.topicParts.push(cell.text);
          } else {
            active.contentParts.push(cell.text);
          }
        }
      }
    }
  }

  flushActive();

  // Check if page clearly had a table header or week mentions, yet extracted 0 rows -> mark ambiguous for AI OCR!
  const ambiguous = (sawTableHeader || /\bWEEK\s*\d/i.test(page.fullText)) && rows.length === 0;
  return { rows, ambiguous };
}

export function resolveSafePdfPath(rawPath: string): string {
  const uploadsRoot = path.resolve(process.cwd(), 'uploads');
  const publicAssetsRoot = path.resolve(process.cwd(), 'public', 'assets');
  const candidate = path.resolve(process.cwd(), rawPath);

  const inUploads = candidate === uploadsRoot || candidate.startsWith(uploadsRoot + path.sep);
  const inAssets = candidate === publicAssetsRoot || candidate.startsWith(publicAssetsRoot + path.sep);

  if (!inUploads && !inAssets) {
    throw new Error('Access denied: Invalid document path');
  }
  return candidate;
}

export async function getPdfPageCount(filePath: string): Promise<number> {
  const safePath = resolveSafePdfPath(filePath);
  const bytes = await fs.readFile(safePath);
  const doc = await PDFDocument.load(bytes);
  return doc.getPageCount();
}

export async function runExtractionPipeline(params: {
  jobId: number;
  documentId: number;
  schoolId: number;
  sessionId: number | null;
  forceOcr?: boolean;
  pageRange?: { start: number; end: number };
}): Promise<void> {
  const { jobId, documentId, schoolId, sessionId, forceOcr = false, pageRange } = params;

  try {
    await ensureSchoolCoreStructure(schoolId);

    const [docRecord] = await db
      .select()
      .from(curriculumDocuments)
      .where(and(eq(curriculumDocuments.id, documentId), eq(curriculumDocuments.schoolId, schoolId)))
      .limit(1);

    if (!docRecord) {
      throw new Error('Curriculum document not found.');
    }

    const safePath = resolveSafePdfPath(docRecord.filePath);
    const fileBytes = await fs.readFile(safePath);
    const uint8 = new Uint8Array(fileBytes);

    const loadingTask = pdfjsLib.getDocument({
      data: uint8.slice(),
      verbosity: 0,
      useSystemFonts: true,
    });
    const pdfDoc = await loadingTask.promise;
    const totalPages = pdfDoc.numPages;

    const startPage = Math.max(1, pageRange?.start ?? 1);
    const endPage = Math.min(totalPages, pageRange?.end ?? totalPages);

    await db
      .update(curriculumDocuments)
      .set({ pageCount: totalPages, status: 'processing', updatedAt: new Date() })
      .where(eq(curriculumDocuments.id, documentId));

    await db
      .update(extractionJobs)
      .set({
        status: 'running',
        totalPages: endPage - startPage + 1,
        processedPages: 0,
        startedAt: new Date(),
        currentStage: 'Reading PDF pages and detecting structure',
      })
      .where(eq(extractionJobs.id, jobId));

    // Clear previously extracted unapproved rows from this document if reprocessing full doc
    if (!pageRange) {
      await db
        .delete(curriculumTopics)
        .where(
          and(
            eq(curriculumTopics.documentId, documentId),
            eq(curriculumTopics.schoolId, schoolId),
            eq(curriculumTopics.approvalStatus, 'pending'),
          ),
        );
    }

    // Load school classes & existing subjects & topics for duplicate detection
    const schoolClasses = await db.select().from(classes).where(eq(classes.schoolId, schoolId));
    const classMap = new Map(schoolClasses.map((c) => [c.name, c.id]));

    const schoolSubjects = await db.select().from(subjects).where(eq(subjects.schoolId, schoolId));
    const subjectMap = new Map(schoolSubjects.map((s) => [s.name.toLowerCase(), s.id]));

    const existingTopics = await db
      .select({
        id: curriculumTopics.id,
        classId: curriculumTopics.classId,
        subjectId: curriculumTopics.subjectId,
        term: curriculumTopics.term,
        topicTitle: curriculumTopics.topicTitle,
      })
      .from(curriculumTopics)
      .where(eq(curriculumTopics.schoolId, schoolId));

    const topicSignatureMap = new Map<string, number>();
    for (const t of existingTopics) {
      const sig = `${t.classId}|${t.subjectId}|${t.term}|${t.topicTitle.toLowerCase().replace(/\s+/g, ' ').trim()}`;
      topicSignatureMap.set(sig, t.id);
    }

    const parserState = createInitialParserState();

    let processedPages = 0;
    let ocrPagesCount = 0;
    let extractedTopicsCount = 0;
    let flaggedCount = 0;
    let duplicatesCount = 0;

    // Limit heavy Gemini OCR calls per run to keep runtime responsive while always running OCR on scanned/ambiguous pages
    const ocrCandidatePages: Array<{
      pageNumber: number;
      classLevel: string | null;
      subjectName: string | null;
      term: string | null;
    }> = [];

    const persistRows = async (rows: ExtractedRow[]) => {
      for (const row of rows) {
        const className = row.classLevel || 'SS1';
        let classId = classMap.get(className);
        if (!classId) {
          classId = classMap.get('SS1') ?? schoolClasses[0]?.id;
        }
        if (!classId) continue;

        const rawSubjectName = (row.subjectName || 'Unclassified Subject').trim();
        let subjectId = subjectMap.get(rawSubjectName.toLowerCase());
        if (!subjectId) {
          const [createdSubj] = await db
            .insert(subjects)
            .values({
              schoolId,
              name: rawSubjectName,
              category: inferSubjectCategory(rawSubjectName),
              isFromCurriculum: true,
            })
            .returning();
          subjectId = createdSubj.id;
          subjectMap.set(rawSubjectName.toLowerCase(), subjectId);
        }

        const term = row.term || 'First Term';
        const sig = `${classId}|${subjectId}|${term}|${row.topicTitle.toLowerCase().replace(/\s+/g, ' ').trim()}`;
        const existingId = topicSignatureMap.get(sig);
        const isDuplicate = Boolean(existingId);

        const needsReview = Boolean(
          row.needsReview ||
            isDuplicate ||
            !row.classLevel ||
            !row.subjectName ||
            !row.term ||
            rawSubjectName === 'Unclassified Subject',
        );

        let reviewReason = row.reviewReason;
        if (isDuplicate) {
          reviewReason = reviewReason
            ? `${reviewReason}; Possible duplicate topic detected`
            : 'Possible duplicate topic detected';
        }

        const [insertedTopic] = await db
          .insert(curriculumTopics)
          .values({
            schoolId,
            sessionId,
            documentId,
            classId,
            subjectId,
            term,
            weekNumber: row.weekNumber,
            weekLabel: row.weekLabel,
            topicTitle: row.topicTitle,
            contentBreakdown: row.contentBreakdown || null,
            learningObjectives: row.learningObjectives || null,
            sourcePageNumber: row.sourcePageNumber,
            extractionMethod: row.extractionMethod,
            rawExtractedSnippet: row.rawExtractedSnippet,
            needsReview,
            reviewReason,
            isDuplicate,
            duplicateOfTopicId: existingId ?? null,
            approvalStatus: 'pending',
          })
          .returning();

        if (!existingId) {
          topicSignatureMap.set(sig, insertedTopic.id);
        }

        if (row.subtopics.length > 0) {
          await db.insert(curriculumSubtopics).values(
            row.subtopics.map((st, idx) => ({
              schoolId,
              topicId: insertedTopic.id,
              title: st.title,
              contentBreakdown: st.contentBreakdown,
              strand: st.strand ?? null,
              sortOrder: idx + 1,
            })),
          );
        }

        extractedTopicsCount++;
        if (needsReview) flaggedCount++;
        if (isDuplicate) duplicatesCount++;
      }
    };

    for (let pageNum = startPage; pageNum <= endPage; pageNum++) {
      const pageLayout = await extractPageLayoutLines(pdfDoc, pageNum);
      if (!forceOcr && isNonCurriculumSpacer(pageLayout.fullText)) {
        processedPages++;
        continue;
      }

      const garbled = isGarbledOrSparse(pageLayout.fullText);

      if (forceOcr || garbled) {
        ocrCandidatePages.push({
          pageNumber: pageNum,
          classLevel: parserState.currentClass,
          subjectName: parserState.currentSubject,
          term: parserState.currentTerm,
        });
      } else {
        const { rows, ambiguous } = parseStructuredPageLines(pageLayout, parserState);
        if (ambiguous) {
          ocrCandidatePages.push({
            pageNumber: pageNum,
            classLevel: parserState.currentClass,
            subjectName: parserState.currentSubject,
            term: parserState.currentTerm,
          });
        } else if (rows.length > 0) {
          await persistRows(rows);
        }
      }

      processedPages++;
      if (processedPages % 15 === 0 || pageNum === endPage) {
        await db
          .update(extractionJobs)
          .set({
            processedPages,
            extractedTopicsCount,
            flaggedCount,
            duplicatesCount,
            currentStage: `Parsed text on page ${pageNum} of ${endPage}`,
          })
          .where(eq(extractionJobs.id, jobId));
      }
    }

    // Run Gemini PDF Visual OCR sequentially on genuinely scanned / ambiguous pages with rate-limit pacing
    let ocrRateLimitError: string | null = null;
    if (ocrCandidatePages.length > 0) {
      await db
        .update(extractionJobs)
        .set({
          currentStage: `Running AI OCR on ${ocrCandidatePages.length} scanned/complex page(s)`,
        })
        .where(eq(extractionJobs.id, jobId));

      const srcDoc = await PDFDocument.load(uint8);

      for (let i = 0; i < ocrCandidatePages.length; i++) {
        const c = ocrCandidatePages[i];
        // Pace calls gently when processing >3 OCR pages sequentially to respect Free Tier RPM limits
        if (i > 0 && ocrCandidatePages.length > 3) {
          await sleep(12_500);
        }

        try {
          const rows = await runGeminiOcrOnPage({
            srcDoc,
            pageNumber: c.pageNumber,
            contextClass: c.classLevel,
            contextSubject: c.subjectName,
            contextTerm: c.term,
            throwOnError: true,
          });
          if (rows.length > 0) {
            await persistRows(rows);
          }
          ocrPagesCount++;
        } catch (ocrErr) {
          const msg = ocrErr instanceof Error ? ocrErr.message : 'OCR error';
          if (isRateLimitError(ocrErr)) {
            ocrRateLimitError = msg;
            break;
          }
        }

        await db
          .update(extractionJobs)
          .set({
            ocrPagesCount,
            extractedTopicsCount,
            flaggedCount,
            duplicatesCount,
            currentStage: `AI OCR completed ${ocrPagesCount} of ${ocrCandidatePages.length} page(s)`,
          })
          .where(eq(extractionJobs.id, jobId));
      }
    }

    await db
      .update(curriculumDocuments)
      .set({ status: 'extracted', updatedAt: new Date() })
      .where(eq(curriculumDocuments.id, documentId));

    await db
      .update(extractionJobs)
      .set({
        status: 'completed',
        processedPages,
        ocrPagesCount,
        extractedTopicsCount,
        flaggedCount,
        duplicatesCount,
        errorMessage: ocrRateLimitError,
        currentStage: ocrRateLimitError
          ? 'Completed with AI OCR rate-limit pause on remaining scanned pages — retry those pages in a minute'
          : 'Extraction complete — ready for administrator review',
        completedAt: new Date(),
      })
      .where(eq(extractionJobs.id, jobId));
    await loadingTask.destroy();
  } catch (error) {
    console.error('Extraction pipeline error:', error);
    const msg = error instanceof Error ? error.message : 'PDF extraction failed';
    await db
      .update(curriculumDocuments)
      .set({ status: 'failed', updatedAt: new Date() })
      .where(eq(curriculumDocuments.id, documentId));
    await db
      .update(extractionJobs)
      .set({
        status: 'failed',
        errorMessage: msg,
        currentStage: 'Failed',
        completedAt: new Date(),
      })
      .where(eq(extractionJobs.id, jobId));
  }
}

export async function runSinglePageOcr(params: {
  documentId: number;
  schoolId: number;
  pageNumber: number;
}): Promise<ExtractedRow[]> {
  const [docRecord] = await db
    .select()
    .from(curriculumDocuments)
    .where(and(eq(curriculumDocuments.id, params.documentId), eq(curriculumDocuments.schoolId, params.schoolId)))
    .limit(1);

  if (!docRecord) throw new Error('Document not found.');
  const safePath = resolveSafePdfPath(docRecord.filePath);
  const bytes = await fs.readFile(safePath);
  return runGeminiOcrOnPage({
    rawPdfBytes: new Uint8Array(bytes),
    pageNumber: params.pageNumber,
    contextClass: null,
    contextSubject: null,
    contextTerm: null,
    throwOnError: true,
  });
}
