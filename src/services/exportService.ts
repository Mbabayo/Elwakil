import PDFDocument from 'pdfkit';
import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from 'docx';
import type { ScoringPoint } from '../db/schema.ts';

export interface ExportSchoolHeader {
  name: string;
  address?: string | null;
  phone?: string | null;
  email?: string | null;
  registrationCode: string;
  currentSession: string;
}

export interface ExportExamQuestionItem {
  questionNumber: number;
  section: string;
  questionType: string;
  questionText: string;
  instructions?: string | null;
  marks: number;
  options: Array<{ label: string; optionText: string; isCorrect: boolean }>;
  correctOptionLabel?: string | null;
  answerText?: string | null;
  explanation?: string | null;
  scoringPoints?: ScoringPoint[];
  markingNotes?: string | null;
}

export interface ExportExamPayload {
  school: ExportSchoolHeader;
  paper: {
    title: string;
    examType: string;
    className: string;
    subjectName: string;
    term: string;
    sessionName: string;
    durationMinutes: number;
    totalMarks: number;
    instructions: string;
    versionCode: string;
  };
  questions: ExportExamQuestionItem[];
}

function pdfToBuffer(buildFn: (doc: PDFKit.PDFDocument) => void): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margin: 48, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    buildFn(doc);
    doc.end();
  });
}

function drawPdfSchoolBanner(doc: PDFKit.PDFDocument, school: ExportSchoolHeader, subtitle: string) {
  doc
    .font('Helvetica-Bold')
    .fontSize(15)
    .fillColor('#0B1F3A')
    .text(school.name.toUpperCase(), { align: 'center' });

  const contactLine = [school.address, school.phone, school.email].filter(Boolean).join('  |  ');
  if (contactLine) {
    doc.font('Helvetica').fontSize(9).fillColor('#475569').text(contactLine, { align: 'center' });
  }

  doc
    .moveDown(0.3)
    .font('Helvetica-Bold')
    .fontSize(11)
    .fillColor('#0284C7')
    .text(subtitle, { align: 'center' });

  doc
    .moveTo(48, doc.y + 6)
    .lineTo(547, doc.y + 6)
    .lineWidth(1.2)
    .strokeColor('#0B1F3A')
    .stroke();
  doc.moveDown(0.8);
}

export async function generateExamPdf(
  payload: ExportExamPayload,
  docKind: 'paper' | 'answer_key' | 'marking_scheme',
): Promise<Buffer> {
  return pdfToBuffer((doc) => {
    const { school, paper, questions } = payload;

    const bannerTitle =
      docKind === 'paper'
        ? `${paper.examType.toUpperCase()} — ${paper.term.toUpperCase()} (${paper.sessionName})`
        : docKind === 'answer_key'
          ? `CONFIDENTIAL ANSWER KEY — ${paper.examType.toUpperCase()} (VERSION ${paper.versionCode})`
          : `CONFIDENTIAL MARKING SCHEME — ${paper.examType.toUpperCase()} (VERSION ${paper.versionCode})`;

    drawPdfSchoolBanner(doc, school, bannerTitle);

    doc
      .font('Helvetica-Bold')
      .fontSize(10.5)
      .fillColor('#0F172A')
      .text(`${paper.title}   |   Class: ${paper.className}   |   Subject: ${paper.subjectName}`, {
        align: 'center',
      });
    doc
      .font('Helvetica')
      .fontSize(9.5)
      .fillColor('#334155')
      .text(
        `Version: ${paper.versionCode}     Duration: ${paper.durationMinutes} Minutes     Total Marks: ${paper.totalMarks}`,
        { align: 'center' },
      );

    doc.moveDown(0.6);

    if (docKind === 'paper') {
      // Candidate Info Box
      const boxY = doc.y;
      doc
        .rect(48, boxY, 499, 44)
        .lineWidth(0.8)
        .strokeColor('#CBD5E1')
        .stroke();
      doc
        .font('Helvetica')
        .fontSize(9)
        .fillColor('#0F172A')
        .text('Candidate Name: _______________________________________   Admission No.: __________________', 56, boxY + 9);
      doc.text('Class / Arm: _____________________   Date: __________________   Signature: __________________', 56, boxY + 26);
      doc.y = boxY + 54;

      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor('#0B1F3A')
        .text('GENERAL INSTRUCTIONS:', { continued: false });
      doc.font('Helvetica').fontSize(9).fillColor('#1E293B').text(paper.instructions);
      doc.moveDown(0.7);

      const sectionA = questions.filter((q) => q.section.startsWith('Section A'));
      const sectionB = questions.filter((q) => q.section.startsWith('Section B'));

      if (sectionA.length > 0) {
        doc
          .font('Helvetica-Bold')
          .fontSize(11)
          .fillColor('#0B1F3A')
          .text(`SECTION A: OBJECTIVE QUESTIONS (${sectionA.reduce((s, q) => s + q.marks, 0)} Marks)`);
        doc.moveDown(0.3);

        for (const q of sectionA) {
          if (doc.y > 720) doc.addPage();
          doc
            .font('Helvetica-Bold')
            .fontSize(9.5)
            .fillColor('#0F172A')
            .text(`${q.questionNumber}. `, { continued: true })
            .font('Helvetica')
            .text(`${q.questionText}  [${q.marks} mk${q.marks > 1 ? 's' : ''}]`);

          if (q.options.length > 0) {
            for (const opt of q.options) {
              doc
                .font('Helvetica')
                .fontSize(9.2)
                .fillColor('#1E293B')
                .text(`     ${opt.label}. ${opt.optionText}`);
            }
          }
          doc.moveDown(0.35);
        }
      }

      if (sectionB.length > 0) {
        if (doc.y > 660) doc.addPage();
        else doc.moveDown(0.6);

        doc
          .font('Helvetica-Bold')
          .fontSize(11)
          .fillColor('#0B1F3A')
          .text(`SECTION B: ESSAY, THEORY & STRUCTURED QUESTIONS (${sectionB.reduce((s, q) => s + q.marks, 0)} Marks)`);
        doc.moveDown(0.3);

        for (const q of sectionB) {
          if (doc.y > 700) doc.addPage();
          doc
            .font('Helvetica-Bold')
            .fontSize(9.5)
            .fillColor('#0F172A')
            .text(`${q.questionNumber}. `, { continued: true })
            .font('Helvetica')
            .text(`${q.questionText}  [${q.marks} Marks]`);

          if (q.instructions) {
            doc.font('Helvetica-Oblique').fontSize(8.8).fillColor('#475569').text(`    Note: ${q.instructions}`);
          }
          doc.moveDown(0.5);
        }
      }
    } else if (docKind === 'answer_key') {
      const sectionA = questions.filter((q) => q.section.startsWith('Section A'));
      const sectionB = questions.filter((q) => q.section.startsWith('Section B'));

      if (sectionA.length > 0) {
        doc.font('Helvetica-Bold').fontSize(11).fillColor('#0B1F3A').text('SECTION A: OBJECTIVE ANSWER KEY');
        doc.moveDown(0.35);
        for (const q of sectionA) {
          if (doc.y > 730) doc.addPage();
          const ansLabel = q.correctOptionLabel ? `${q.correctOptionLabel} — ` : '';
          doc
            .font('Helvetica-Bold')
            .fontSize(9.5)
            .fillColor('#0F172A')
            .text(`${q.questionNumber}. ${ansLabel}${q.answerText ?? ''}`);
          if (q.explanation) {
            doc.font('Helvetica').fontSize(8.8).fillColor('#475569').text(`    Explanation: ${q.explanation}`);
          }
          doc.moveDown(0.25);
        }
      }

      if (sectionB.length > 0) {
        doc.moveDown(0.5);
        doc.font('Helvetica-Bold').fontSize(11).fillColor('#0B1F3A').text('SECTION B: MODEL ANSWERS');
        doc.moveDown(0.35);
        for (const q of sectionB) {
          if (doc.y > 700) doc.addPage();
          doc
            .font('Helvetica-Bold')
            .fontSize(9.5)
            .fillColor('#0F172A')
            .text(`Question ${q.questionNumber} [${q.marks} Marks]:`);
          doc.font('Helvetica').fontSize(9.2).fillColor('#1E293B').text(q.answerText ?? 'No model answer recorded.');
          doc.moveDown(0.45);
        }
      }
    } else {
      // Marking scheme
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#0B1F3A').text('DETAILED MARKING GUIDE & SCORING ALLOCATION');
      doc.moveDown(0.4);
      for (const q of questions) {
        if (doc.y > 680) doc.addPage();
        doc
          .font('Helvetica-Bold')
          .fontSize(9.8)
          .fillColor('#0F172A')
          .text(`${q.section} — Q${q.questionNumber} (${q.questionType}, ${q.marks} Marks)`);
        doc.font('Helvetica').fontSize(9).fillColor('#334155').text(q.questionText);

        if (q.scoringPoints && q.scoringPoints.length > 0) {
          for (const sp of q.scoringPoints) {
            doc
              .font('Helvetica')
              .fontSize(9)
              .fillColor('#0F172A')
              .text(`   • ${sp.criterion}  —  [${sp.marks} mark${sp.marks === 1 ? '' : 's'}]`);
          }
        } else {
          const ansDisplay = q.correctOptionLabel ? `${q.correctOptionLabel}: ${q.answerText ?? ''}` : q.answerText ?? '';
          doc.font('Helvetica').fontSize(9).fillColor('#15803D').text(`   • Correct Response: ${ansDisplay} [${q.marks} mk]`);
        }

        if (q.markingNotes) {
          doc.font('Helvetica-Oblique').fontSize(8.5).fillColor('#475569').text(`   Examiner Note: ${q.markingNotes}`);
        }
        doc.moveDown(0.45);
      }
    }

    // Add page footers
    const range = doc.bufferedPageRange();
    for (let i = range.start; i < range.start + range.count; i++) {
      doc.switchToPage(i);
      doc
        .font('Helvetica')
        .fontSize(8)
        .fillColor('#64748B')
        .text(
          `${school.name} (${school.registrationCode})  •  Version ${paper.versionCode}  •  Page ${i + 1} of ${range.count}`,
          48,
          785,
          { align: 'center', width: 499 },
        );
    }
  });
}

export async function generateExamDocx(
  payload: ExportExamPayload,
  docKind: 'paper' | 'answer_key' | 'marking_scheme',
): Promise<Buffer> {
  const { school, paper, questions } = payload;
  const children: Array<Paragraph | Table> = [];

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: school.name.toUpperCase(), bold: true, size: 30, color: '0B1F3A' })],
    }),
  );

  const contact = [school.address, school.phone, school.email].filter(Boolean).join('  |  ');
  if (contact) {
    children.push(
      new Paragraph({
        alignment: AlignmentType.CENTER,
        children: [new TextRun({ text: contact, size: 18, color: '475569' })],
      }),
    );
  }

  const subtitle =
    docKind === 'paper'
      ? `${paper.examType.toUpperCase()} — ${paper.term.toUpperCase()} (${paper.sessionName})`
      : docKind === 'answer_key'
        ? `CONFIDENTIAL ANSWER KEY — ${paper.examType.toUpperCase()} (VERSION ${paper.versionCode})`
        : `CONFIDENTIAL MARKING SCHEME — ${paper.examType.toUpperCase()} (VERSION ${paper.versionCode})`;

  children.push(
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { before: 120, after: 80 },
      children: [new TextRun({ text: subtitle, bold: true, size: 22, color: '0284C7' })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 120 },
      children: [
        new TextRun({
          text: `${paper.title}  |  Class: ${paper.className}  |  Subject: ${paper.subjectName}  |  Version ${paper.versionCode}  |  Duration: ${paper.durationMinutes} mins  |  Total Marks: ${paper.totalMarks}`,
          bold: true,
          size: 20,
        }),
      ],
    }),
  );

  if (docKind === 'paper') {
    children.push(
      new Table({
        width: { size: 100, type: WidthType.PERCENTAGE },
        rows: [
          new TableRow({
            children: [
              new TableCell({
                borders: {
                  top: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  bottom: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  left: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                  right: { style: BorderStyle.SINGLE, size: 4, color: 'CBD5E1' },
                },
                children: [
                  new Paragraph({
                    children: [new TextRun({ text: 'Candidate Name: ___________________________________   Admission No.: _______________', size: 19 })],
                  }),
                  new Paragraph({
                    spacing: { before: 80 },
                    children: [new TextRun({ text: 'Class / Arm: ___________________   Date: _______________   Signature: ________________', size: 19 })],
                  }),
                ],
              }),
            ],
          }),
        ],
      }),
      new Paragraph({
        spacing: { before: 160, after: 140 },
        children: [
          new TextRun({ text: 'INSTRUCTIONS: ', bold: true, size: 20 }),
          new TextRun({ text: paper.instructions, size: 20 }),
        ],
      }),
    );

    const sectionA = questions.filter((q) => q.section.startsWith('Section A'));
    const sectionB = questions.filter((q) => q.section.startsWith('Section B'));

    if (sectionA.length > 0) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 180, after: 100 },
          children: [new TextRun({ text: `SECTION A: OBJECTIVE QUESTIONS (${sectionA.reduce((s, q) => s + q.marks, 0)} Marks)`, bold: true, color: '0B1F3A' })],
        }),
      );
      for (const q of sectionA) {
        children.push(
          new Paragraph({
            spacing: { before: 100, after: 40 },
            children: [
              new TextRun({ text: `${q.questionNumber}. `, bold: true, size: 21 }),
              new TextRun({ text: `${q.questionText}  [${q.marks} mk${q.marks > 1 ? 's' : ''}]`, size: 21 }),
            ],
          }),
        );
        for (const opt of q.options) {
          children.push(
            new Paragraph({
              indent: { left: 420 },
              spacing: { after: 20 },
              children: [new TextRun({ text: `${opt.label}. ${opt.optionText}`, size: 20 })],
            }),
          );
        }
      }
    }

    if (sectionB.length > 0) {
      children.push(
        new Paragraph({
          heading: HeadingLevel.HEADING_2,
          spacing: { before: 240, after: 100 },
          children: [new TextRun({ text: `SECTION B: ESSAY & THEORY (${sectionB.reduce((s, q) => s + q.marks, 0)} Marks)`, bold: true, color: '0B1F3A' })],
        }),
      );
      for (const q of sectionB) {
        children.push(
          new Paragraph({
            spacing: { before: 120, after: 40 },
            children: [
              new TextRun({ text: `${q.questionNumber}. `, bold: true, size: 21 }),
              new TextRun({ text: `${q.questionText}  [${q.marks} Marks]`, size: 21 }),
            ],
          }),
        );
        if (q.instructions) {
          children.push(
            new Paragraph({
              indent: { left: 360 },
              children: [new TextRun({ text: `Note: ${q.instructions}`, italics: true, size: 19, color: '475569' })],
            }),
          );
        }
      }
    }
  } else if (docKind === 'answer_key') {
    for (const q of questions) {
      const label = q.correctOptionLabel ? `${q.correctOptionLabel} — ` : '';
      children.push(
        new Paragraph({
          spacing: { before: 100, after: 30 },
          children: [
            new TextRun({ text: `${q.section} Q${q.questionNumber}: `, bold: true, size: 20 }),
            new TextRun({ text: `${label}${q.answerText ?? ''}`, size: 20 }),
          ],
        }),
      );
      if (q.explanation) {
        children.push(
          new Paragraph({
            indent: { left: 360 },
            children: [new TextRun({ text: `Explanation: ${q.explanation}`, size: 18, color: '475569' })],
          }),
        );
      }
    }
  } else {
    for (const q of questions) {
      children.push(
        new Paragraph({
          spacing: { before: 140, after: 40 },
          children: [
            new TextRun({ text: `${q.section} — Q${q.questionNumber} (${q.marks} Marks): `, bold: true, size: 21 }),
            new TextRun({ text: q.questionText, size: 20 }),
          ],
        }),
      );
      if (q.scoringPoints && q.scoringPoints.length > 0) {
        for (const sp of q.scoringPoints) {
          children.push(
            new Paragraph({
              indent: { left: 420 },
              children: [new TextRun({ text: `• ${sp.criterion} — [${sp.marks} mark${sp.marks === 1 ? '' : 's'}]`, size: 19 })],
            }),
          );
        }
      } else {
        children.push(
          new Paragraph({
            indent: { left: 420 },
            children: [
              new TextRun({
                text: `• Answer: ${q.correctOptionLabel ? `${q.correctOptionLabel}: ` : ''}${q.answerText ?? ''} [${q.marks} mk]`,
                size: 19,
              }),
            ],
          }),
        );
      }
    }
  }

  const doc = new Document({
    sections: [{ children }],
  });
  return Packer.toBuffer(doc);
}

export async function generateQuestionBankPdf(params: {
  school: ExportSchoolHeader;
  title: string;
  includeAnswers: boolean;
  items: Array<{
    className: string;
    subjectName: string;
    term: string;
    questionType: string;
    difficulty: string;
    marks: number;
    questionText: string;
    options: Array<{ label: string; optionText: string }>;
    answerText?: string | null;
    correctOptionLabel?: string | null;
  }>;
}): Promise<Buffer> {
  return pdfToBuffer((doc) => {
    drawPdfSchoolBanner(doc, params.school, params.title);
    params.items.forEach((item, idx) => {
      if (doc.y > 700) doc.addPage();
      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor('#0B1F3A')
        .text(`${idx + 1}. [${item.className} · ${item.subjectName} · ${item.term} · ${item.questionType} · ${item.difficulty} · ${item.marks} mk]`);
      doc.font('Helvetica').fontSize(9.5).fillColor('#0F172A').text(item.questionText);
      for (const opt of item.options) {
        doc.font('Helvetica').fontSize(9).fillColor('#334155').text(`    ${opt.label}. ${opt.optionText}`);
      }
      if (params.includeAnswers && (item.answerText || item.correctOptionLabel)) {
        doc
          .font('Helvetica-Bold')
          .fontSize(8.8)
          .fillColor('#15803D')
          .text(`    Answer: ${item.correctOptionLabel ? `${item.correctOptionLabel} — ` : ''}${item.answerText ?? ''}`);
      }
      doc.moveDown(0.4);
    });
  });
}

export async function generateQuestionBankDocx(params: {
  school: ExportSchoolHeader;
  title: string;
  includeAnswers: boolean;
  items: Array<{
    className: string;
    subjectName: string;
    term: string;
    questionType: string;
    difficulty: string;
    marks: number;
    questionText: string;
    options: Array<{ label: string; optionText: string }>;
    answerText?: string | null;
    correctOptionLabel?: string | null;
  }>;
}): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: params.school.name.toUpperCase(), bold: true, size: 28, color: '0B1F3A' })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 180 },
      children: [new TextRun({ text: params.title, bold: true, size: 22, color: '0284C7' })],
    }),
  ];

  params.items.forEach((item, idx) => {
    children.push(
      new Paragraph({
        spacing: { before: 120, after: 40 },
        children: [
          new TextRun({
            text: `${idx + 1}. [${item.className} · ${item.subjectName} · ${item.term} · ${item.questionType} · ${item.difficulty} · ${item.marks} mk] `,
            bold: true,
            size: 19,
          }),
          new TextRun({ text: item.questionText, size: 20 }),
        ],
      }),
    );
    for (const opt of item.options) {
      children.push(
        new Paragraph({
          indent: { left: 400 },
          children: [new TextRun({ text: `${opt.label}. ${opt.optionText}`, size: 19 })],
        }),
      );
    }
    if (params.includeAnswers && (item.answerText || item.correctOptionLabel)) {
      children.push(
        new Paragraph({
          indent: { left: 400 },
          children: [
            new TextRun({
              text: `Answer: ${item.correctOptionLabel ? `${item.correctOptionLabel} — ` : ''}${item.answerText ?? ''}`,
              bold: true,
              color: '15803D',
              size: 18,
            }),
          ],
        }),
      );
    }
  });

  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}

export async function generateCurriculumPdf(params: {
  school: ExportSchoolHeader;
  title: string;
  topics: Array<{
    className: string;
    subjectName: string;
    term: string;
    weekLabel: string | null;
    topicTitle: string;
    contentBreakdown: string | null;
    approvalStatus: string;
    sourcePageNumber: number | null;
  }>;
}): Promise<Buffer> {
  return pdfToBuffer((doc) => {
    drawPdfSchoolBanner(doc, params.school, params.title);
    for (const t of params.topics) {
      if (doc.y > 710) doc.addPage();
      doc
        .font('Helvetica-Bold')
        .fontSize(9.5)
        .fillColor('#0B1F3A')
        .text(`${t.className} · ${t.subjectName} · ${t.term} · ${t.weekLabel ?? 'Week -'} — ${t.topicTitle}`);
      if (t.contentBreakdown) {
        doc.font('Helvetica').fontSize(9).fillColor('#334155').text(t.contentBreakdown);
      }
      doc
        .font('Helvetica-Oblique')
        .fontSize(8)
        .fillColor('#64748B')
        .text(`Status: ${t.approvalStatus}${t.sourcePageNumber ? ` · PDF Page ${t.sourcePageNumber}` : ''}`);
      doc.moveDown(0.35);
    }
  });
}

export async function generateCurriculumDocx(params: {
  school: ExportSchoolHeader;
  title: string;
  topics: Array<{
    className: string;
    subjectName: string;
    term: string;
    weekLabel: string | null;
    topicTitle: string;
    contentBreakdown: string | null;
    approvalStatus: string;
    sourcePageNumber: number | null;
  }>;
}): Promise<Buffer> {
  const children: Paragraph[] = [
    new Paragraph({
      alignment: AlignmentType.CENTER,
      children: [new TextRun({ text: params.school.name.toUpperCase(), bold: true, size: 28, color: '0B1F3A' })],
    }),
    new Paragraph({
      alignment: AlignmentType.CENTER,
      spacing: { after: 180 },
      children: [new TextRun({ text: params.title, bold: true, size: 22, color: '0284C7' })],
    }),
  ];

  for (const t of params.topics) {
    children.push(
      new Paragraph({
        spacing: { before: 120, after: 30 },
        children: [
          new TextRun({
            text: `${t.className} · ${t.subjectName} · ${t.term} · ${t.weekLabel ?? 'Week -'} — ${t.topicTitle}`,
            bold: true,
            size: 20,
          }),
        ],
      }),
    );
    if (t.contentBreakdown) {
      children.push(new Paragraph({ children: [new TextRun({ text: t.contentBreakdown, size: 19 })] }));
    }
  }

  const doc = new Document({ sections: [{ children }] });
  return Packer.toBuffer(doc);
}
