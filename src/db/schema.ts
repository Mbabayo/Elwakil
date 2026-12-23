import { relations } from 'drizzle-orm';
import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';

export interface SchoolAiSettings {
  defaultModel: string;
  defaultStandard: 'WAEC' | 'NECO' | 'BECE' | 'School Exam';
  defaultDifficulty: 'Easy' | 'Moderate' | 'Difficult' | 'Mixed';
  temperature: number;
  maxBatchSize: number;
  requireApprovalForOfficialExams: boolean;
}

export interface SpellingCertConfig {
  thr: Record<string, number>;
  tpl: 'classic' | 'modern' | 'royal';
  color: string;
  signer: string;
  signTitle: string;
  minQ: number;
  approval: boolean;
  title: Record<string, string>;
  desc: Record<string, string>;
}

export interface SchoolSubscriptionInfo {
  plan: 'trial' | 'starter' | 'professional' | 'enterprise';
  status: 'active' | 'grace' | 'expired';
  billingCycle: 'termly' | 'annual';
  maxStudents: number;
  expiresAt: string;
  licenseKey: string;
  amountNaira?: number;
  updatedAt?: string;
}

export interface PromotionRuleConfig {
  enableCumulativeDefault?: boolean;
  promoteMinAvg?: number;
  passMinAvg?: number;
  weightingMode?: 'average_of_terms' | 'weighted_terms';
  termWeights?: { first: number; second: number; third: number };
  promoteLabel?: string;
  passLabel?: string;
  repeatLabel?: string;
}

export interface TeacherVoiceCloneRecord {
  voiceCloneId: string;
  voicePitch: number;
  voiceRate: number;
  voiceName?: string;
  languageMode?: 'ha-NG' | 'ha-en' | 'en-NG';
  voiceEngineMode?: 'natural_hausa' | 'ai_hausa' | 'ai_device';
  geminiVoice?: string;
  voicePersonaStyle?: string;
  detectedGender?: 'male' | 'female' | null;
  voiceTrained: boolean;
  voiceActive?: boolean;
  detectedPitchHz?: number | null;
  recordedDurationSec?: number | null;
  recordedAudioDataUrl?: string | null;
  replicatedVoiceId?: string | null;
  replicatedVoiceCreatedAt?: string | null;
  replicatedVoiceModel?: string | null;
  useReplicatedVoice?: boolean;
  updatedAt?: string;
}

export interface SchoolSmsProfile {
  motto?: string;
  state?: string;
  lga?: string;
  country?: string;
  phone2?: string;
  website?: string;
  regno?: string;
  schoolType?: string;
  ownership?: string;
  color?: string;
  signDataUrl?: string;
  stampDataUrl?: string;
  currencySymbol?: string;
  attDays?: string;
  attMin?: string;
  caMax?: number;
  exMax?: number;
  reportLayout?: 'classic' | 'compact';
  showAtt?: 'yes' | 'no';
  showPos?: 'yes' | 'no';
  affTraits?: string;
  psyTraits?: string;
  fmBands?: string;
  rolesMatrix?: Record<string, string[]>;
  spCfg?: Partial<SpellingCertConfig>;
  subscription?: SchoolSubscriptionInfo;
  coreSeeded?: boolean;
  idCardCfg?: {
    orientation?: 'landscape' | 'portrait';
    printFormat?: 'a4_sheet' | 'cr80_single';
    includeBack?: boolean;
    accentColor?: string;
    cardTitle?: string;
    validText?: string;
    showBarcode?: boolean;
    showQr?: boolean;
    showParentPhone?: boolean;
  };
  promotionCfg?: PromotionRuleConfig;
  voiceClones?: Record<string, TeacherVoiceCloneRecord>;
  campusImageUrl?: string;
}

export interface ScoringPoint {
  criterion: string;
  marks: number;
  notes?: string;
}

// 1. Schools
export const schools = pgTable('schools', {
  id: serial('id').primaryKey(),
  registrationCode: text('registration_code').notNull().unique(),
  name: text('name').notNull(),
  logoUrl: text('logo_url'),
  address: text('address'),
  phone: text('phone'),
  email: text('email'),
  principalName: text('principal_name'),
  adminName: text('admin_name'),
  adminEmail: text('admin_email'),
  currentSession: text('current_session').notNull().default('2025/2026'),
  approvalStatus: text('approval_status').notNull().default('pending'), // pending | approved | rejected | suspended
  aiSettings: jsonb('ai_settings').$type<SchoolAiSettings>().default({
    defaultModel: 'gemini-4-hydrogen',
    defaultStandard: 'WAEC',
    defaultDifficulty: 'Moderate',
    temperature: 0.4,
    maxBatchSize: 10,
    requireApprovalForOfficialExams: true,
  }),
  smsProfile: jsonb('sms_profile').$type<SchoolSmsProfile>().default({}),
  createdByUid: text('created_by_uid'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 2. Users
export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').notNull().unique(),
  email: text('email').notNull(),
  username: text('username'),
  passwordHash: text('password_hash'),
  displayName: text('display_name'),
  photoUrl: text('photo_url'),
  globalRole: text('global_role').notNull().default('USER'), // SUPER_ADMIN | USER
  activeSchoolId: integer('active_school_id').references(() => schools.id, { onDelete: 'set null' }),
  isActive: boolean('is_active').notNull().default(true),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 3. School Memberships
export const schoolMemberships = pgTable('school_memberships', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  role: text('role').notNull().default('TEACHER'), // SCHOOL_ADMIN | TEACHER | VIEWER
  smsRole: text('sms_role').notNull().default('Teacher'), // Administrator | Principal | Vice Principal | Admission Officer | Form Master | Teacher | Viewer
  formClassName: text('form_class_name'),
  phone: text('phone'),
  qualification: text('qualification'),
  spApproval: text('sp_approval').notNull().default('none'), // none | pending | approved | suspended
  assignedClasses: jsonb('assigned_classes').$type<string[]>().default([]),
  assignedSubjectIds: jsonb('assigned_subject_ids').$type<number[]>().default([]),
  status: text('status').notNull().default('active'), // active | invited | suspended
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 4. Academic Sessions
export const academicSessions = pgTable('academic_sessions', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  isCurrent: boolean('is_current').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 5. Classes (JSS1–JSS3, SS1–SS3 + Arms/Streams)
export const classes = pgTable('classes', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  levelGroup: text('level_group').notNull(), // JSS | SSS
  sortOrder: integer('sort_order').notNull().default(0),
  armCount: integer('arm_count').notNull().default(1),
  arms: text('arms').default('A'),
  stream: text('stream').default(''),
  description: text('description'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 6. Subjects
export const subjects = pgTable('subjects', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  code: text('code'),
  category: text('category').notNull().default('General Academic'),
  streams: text('streams').default('All'),
  isFromCurriculum: boolean('is_from_curriculum').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 7. Curriculum Documents
export const curriculumDocuments = pgTable('curriculum_documents', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  sessionId: integer('session_id').references(() => academicSessions.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  docType: text('doc_type').notNull().default('NERDC Scheme'),
  fileName: text('file_name').notNull(),
  filePath: text('file_path').notNull(),
  fileSize: integer('file_size').notNull().default(0),
  pageCount: integer('page_count').notNull().default(0),
  status: text('status').notNull().default('uploaded'),
  isSystemAsset: boolean('is_system_asset').notNull().default(false),
  uploadedByUserId: integer('uploaded_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 8. Extraction Jobs
export const extractionJobs = pgTable('extraction_jobs', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  documentId: integer('document_id').notNull().references(() => curriculumDocuments.id, { onDelete: 'cascade' }),
  status: text('status').notNull().default('queued'),
  totalPages: integer('total_pages').notNull().default(0),
  processedPages: integer('processed_pages').notNull().default(0),
  ocrPagesCount: integer('ocr_pages_count').notNull().default(0),
  extractedTopicsCount: integer('extracted_topics_count').notNull().default(0),
  flaggedCount: integer('flagged_count').notNull().default(0),
  duplicatesCount: integer('duplicates_count').notNull().default(0),
  currentStage: text('current_stage').default('Queued'),
  errorMessage: text('error_message'),
  startedAt: timestamp('started_at'),
  completedAt: timestamp('completed_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 9. Curriculum Topics
export const curriculumTopics = pgTable('curriculum_topics', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  sessionId: integer('session_id').references(() => academicSessions.id, { onDelete: 'set null' }),
  documentId: integer('document_id').references(() => curriculumDocuments.id, { onDelete: 'set null' }),
  classId: integer('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
  subjectId: integer('subject_id').notNull().references(() => subjects.id, { onDelete: 'cascade' }),
  term: text('term').notNull(),
  weekNumber: integer('week_number'),
  weekLabel: text('week_label'),
  topicTitle: text('topic_title').notNull(),
  contentBreakdown: text('content_breakdown'),
  learningObjectives: text('learning_objectives'),
  sourcePageNumber: integer('source_page_number'),
  extractionMethod: text('extraction_method').notNull().default('text'),
  rawExtractedSnippet: text('raw_extracted_snippet'),
  needsReview: boolean('needs_review').notNull().default(false),
  reviewReason: text('review_reason'),
  isDuplicate: boolean('is_duplicate').notNull().default(false),
  duplicateOfTopicId: integer('duplicate_of_topic_id'),
  approvalStatus: text('approval_status').notNull().default('pending'),
  approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  approvedAt: timestamp('approved_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 10. Curriculum Subtopics
export const curriculumSubtopics = pgTable('curriculum_subtopics', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  topicId: integer('topic_id').notNull().references(() => curriculumTopics.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  contentBreakdown: text('content_breakdown'),
  strand: text('strand'),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 11. Questions
export const questions = pgTable('questions', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  sessionId: integer('session_id').references(() => academicSessions.id, { onDelete: 'set null' }),
  classId: integer('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
  subjectId: integer('subject_id').notNull().references(() => subjects.id, { onDelete: 'cascade' }),
  topicId: integer('topic_id').references(() => curriculumTopics.id, { onDelete: 'set null' }),
  term: text('term').notNull(),
  questionType: text('question_type').notNull(),
  difficulty: text('difficulty').notNull().default('Moderate'),
  examStandard: text('exam_standard').notNull().default('School Exam'),
  questionText: text('question_text').notNull(),
  instructions: text('instructions'),
  marks: integer('marks').notNull().default(1),
  approvalStatus: text('approval_status').notNull().default('pending'),
  aiGenerated: boolean('ai_generated').notNull().default(false),
  generationJobId: integer('generation_job_id'),
  similarityFlag: boolean('similarity_flag').notNull().default(false),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  approvedByUserId: integer('approved_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 12. Question Options
export const questionOptions = pgTable('question_options', {
  id: serial('id').primaryKey(),
  questionId: integer('question_id').notNull().references(() => questions.id, { onDelete: 'cascade' }),
  label: text('label').notNull(),
  optionText: text('option_text').notNull(),
  isCorrect: boolean('is_correct').notNull().default(false),
  sortOrder: integer('sort_order').notNull().default(0),
});

// 13. Answers
export const answers = pgTable('answers', {
  id: serial('id').primaryKey(),
  questionId: integer('question_id').notNull().unique().references(() => questions.id, { onDelete: 'cascade' }),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  correctOptionLabel: text('correct_option_label'),
  answerText: text('answer_text').notNull(),
  explanation: text('explanation'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 14. Marking Schemes
export const markingSchemes = pgTable('marking_schemes', {
  id: serial('id').primaryKey(),
  questionId: integer('question_id').notNull().unique().references(() => questions.id, { onDelete: 'cascade' }),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  totalMarks: integer('total_marks').notNull().default(10),
  scoringPoints: jsonb('scoring_points').$type<ScoringPoint[]>().notNull().default([]),
  markingNotes: text('marking_notes'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 15. Exam Papers
export const examPapers = pgTable('exam_papers', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  sessionId: integer('session_id').references(() => academicSessions.id, { onDelete: 'set null' }),
  classId: integer('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
  subjectId: integer('subject_id').notNull().references(() => subjects.id, { onDelete: 'cascade' }),
  term: text('term').notNull(),
  title: text('title').notNull(),
  examType: text('exam_type').notNull(),
  durationMinutes: integer('duration_minutes').notNull().default(90),
  totalMarks: integer('total_marks').notNull().default(100),
  objectiveCount: integer('objective_count').notNull().default(0),
  essayCount: integer('essay_count').notNull().default(0),
  instructions: text('instructions').notNull(),
  versionsCount: integer('versions_count').notNull().default(1),
  shuffleQuestions: boolean('shuffle_questions').notNull().default(true),
  shuffleOptions: boolean('shuffle_options').notNull().default(true),
  status: text('status').notNull().default('draft'),
  createdByUserId: integer('created_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 16. Exam Questions
export const examQuestions = pgTable('exam_questions', {
  id: serial('id').primaryKey(),
  examPaperId: integer('exam_paper_id').notNull().references(() => examPapers.id, { onDelete: 'cascade' }),
  questionId: integer('question_id').notNull().references(() => questions.id, { onDelete: 'cascade' }),
  section: text('section').notNull(),
  versionCode: text('version_code').notNull().default('A'),
  questionNumber: integer('question_number').notNull(),
  marksOverride: integer('marks_override').notNull().default(1),
  optionOrder: jsonb('option_order').$type<string[]>(),
});

// 17. Audit Logs
export const auditLogs = pgTable('audit_logs', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').references(() => schools.id, { onDelete: 'set null' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  userEmail: text('user_email'),
  action: text('action').notNull(),
  entityType: text('entity_type').notNull(),
  entityId: text('entity_id'),
  details: jsonb('details'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 18. AI Generation Jobs
export const aiGenerationJobs = pgTable('ai_generation_jobs', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  classId: integer('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
  subjectId: integer('subject_id').notNull().references(() => subjects.id, { onDelete: 'cascade' }),
  term: text('term').notNull(),
  topicIds: jsonb('topic_ids').$type<number[]>().notNull().default([]),
  requestedCount: integer('requested_count').notNull(),
  completedCount: integer('completed_count').notNull().default(0),
  savedQuestionIds: jsonb('saved_question_ids').$type<number[]>().notNull().default([]),
  duplicateSkippedCount: integer('duplicate_skipped_count').notNull().default(0),
  status: text('status').notNull().default('queued'),
  config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

// =====================================================================
// SCHOOL MANAGEMENT SYSTEM EXTENSIONS (Students, Grading, Domains, Attendance, Teaching Tools, JAMB, Spelling)
// =====================================================================

// 19. School Terms
export const schoolTerms = pgTable('school_terms', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  nextTermBegins: text('next_term_begins').default(''),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 20. WAEC / School Grading Bands
export const gradeBands = pgTable('grade_bands', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  grade: text('grade').notNull(),
  minScore: integer('min_score').notNull(),
  maxScore: integer('max_score').notNull(),
  remark: text('remark').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 21. Assessment Structure Components
export const assessmentComponents = pgTable('assessment_components', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  maxScore: integer('max_score').notNull().default(20),
  sortOrder: integer('sort_order').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 22. Fee Items
export const feeItems = pgTable('fee_items', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  amount: integer('amount').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 23. Class-to-Subject Mapping
export const classSubjects = pgTable('class_subjects', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  classId: integer('class_id').notNull().references(() => classes.id, { onDelete: 'cascade' }),
  subjectName: text('subject_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 24. Students
export const students = pgTable('students', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  fullName: text('full_name').notNull(),
  admissionNo: text('admission_no').notNull(),
  className: text('class_name').notNull(),
  stream: text('stream').default(''),
  sex: text('sex').default('Male'),
  photoUrl: text('photo_url').default(''),
  parentPhone: text('parent_phone').default(''),
  pinHash: text('pin_hash'),
  transcriptToken: text('transcript_token').unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 25. Student Broadsheet Scores
export const studentResults = pgTable('student_results', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  studentId: integer('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  subjectName: text('subject_name').notNull(),
  sessionName: text('session_name').notNull(),
  termName: text('term_name').notNull(),
  caScore: integer('ca_score'),
  examScore: integer('exam_score'),
  updatedByUserId: integer('updated_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 26. Affective & Psychomotor Domains + Form Master Comments
export const studentDomains = pgTable('student_domains', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  studentId: integer('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  sessionName: text('session_name').notNull(),
  termName: text('term_name').notNull(),
  affective: jsonb('affective').$type<Record<string, number>>().notNull().default({}),
  psychomotor: jsonb('psychomotor').$type<Record<string, number>>().notNull().default({}),
  formMasterComment: text('form_master_comment').default(''),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 27. Daily Student Attendance
export const studentAttendance = pgTable('student_attendance', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  studentId: integer('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  sessionName: text('session_name').notNull(),
  termName: text('term_name').notNull(),
  dateStr: text('date_str').notNull(),
  status: text('status').notNull(), // P | A | L
  markedByUserId: integer('marked_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 28. Lesson Periods
export const lessonPeriods = pgTable('lesson_periods', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  startTime: text('start_time').notNull(),
  endTime: text('end_time').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 29. Classroom QR Barcodes
export const classQrCodes = pgTable('class_qr_codes', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  className: text('class_name').notNull(),
  code: text('code').notNull().unique(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 30. Teacher Classroom QR Scans
export const teacherAttendanceScans = pgTable('teacher_attendance_scans', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  teacherName: text('teacher_name').notNull(),
  className: text('class_name').notNull(),
  periodId: integer('period_id').references(() => lessonPeriods.id, { onDelete: 'set null' }),
  periodName: text('period_name').notNull(),
  periodEnd: text('period_end').notNull(),
  dateStr: text('date_str').notNull(),
  scanTime: text('scan_time').notNull(),
  sessionName: text('session_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 31. Fee Payments & Receipts
export const payments = pgTable('payments', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  studentId: integer('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  receiptNo: text('receipt_no').notNull(),
  itemName: text('item_name').notNull(),
  amount: integer('amount').notNull().default(0),
  paidDate: text('paid_date').notNull(),
  recordedByUserId: integer('recorded_by_user_id').references(() => users.id, { onDelete: 'set null' }),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 32. Teacher Teaching Subjects
export const teacherSubjects = pgTable('teacher_subjects', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  subjectName: text('subject_name').notNull(),
  className: text('class_name').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 33. Schemes of Work (Teacher weekly outlines)
export const schemesOfWork = pgTable('schemes_of_work', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  teacherSubjectId: integer('teacher_subject_id').notNull().references(() => teacherSubjects.id, { onDelete: 'cascade' }),
  termName: text('term_name').notNull(),
  weekNumber: integer('week_number').notNull(),
  topic: text('topic').notNull(),
  objectives: text('objectives').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export interface LessonPlanFields {
  topic?: string;
  subtopic?: string;
  date?: string;
  duration?: string;
  period?: string;
  classSize?: string;
  prevKnowledge?: string;
  objectives?: string;
  materials?: string;
  intro?: string;
  step1?: string;
  step2?: string;
  step3?: string;
  evaluation?: string;
  assignment?: string;
  conclusion?: string;
  notes?: string;
  // Legacy short keys kept optional for backwards JSONB compatibility
  dur?: string;
  obj?: string;
  prev?: string;
  mat?: string;
  steps?: string;
  eval?: string;
  concl?: string;
  asg?: string;
  note?: string;
}

// 34. Lesson Plans & Lesson Notes
export const lessonPlans = pgTable('lesson_plans', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  teacherSubjectId: integer('teacher_subject_id').notNull().references(() => teacherSubjects.id, { onDelete: 'cascade' }),
  termName: text('term_name').default(''),
  weekNumber: integer('week_number'),
  fields: jsonb('fields').$type<LessonPlanFields>().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 35. Class CBT Quizzes
export const cbtExams = pgTable('cbt_exams', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  teacherSubjectId: integer('teacher_subject_id').notNull().references(() => teacherSubjects.id, { onDelete: 'cascade' }),
  termName: text('term_name').default(''),
  title: text('title').notNull(),
  questionCount: integer('question_count').notNull().default(10),
  durationMinutes: integer('duration_minutes').notNull().default(30),
  isOpen: boolean('is_open').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 36. Class CBT Results
export const cbtResults = pgTable('cbt_results', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  cbtExamId: integer('cbt_exam_id').notNull().references(() => cbtExams.id, { onDelete: 'cascade' }),
  studentId: integer('student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  studentName: text('student_name').notNull(),
  className: text('class_name').notNull(),
  score: integer('score').notNull().default(0),
  total: integer('total').notNull().default(0),
  takenDate: text('taken_date').notNull(),
  isDone: boolean('is_done').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export interface AttachmentMeta {
  id: number;
  name: string;
  size: number;
  mimeType: string;
}

// 37. Subject Discussion Board
export const discussionPosts = pgTable('discussion_posts', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  teacherSubjectId: integer('teacher_subject_id').notNull().references(() => teacherSubjects.id, { onDelete: 'cascade' }),
  kind: text('kind').notNull().default('topic'), // topic | reply
  parentId: integer('parent_id'),
  authorKey: text('author_key').notNull(), // user:<id> | student:<id>
  authorName: text('author_name').notNull(),
  authorRole: text('author_role').notNull(),
  title: text('title').default(''),
  body: text('body').default(''),
  files: jsonb('files').$type<AttachmentMeta[]>().notNull().default([]),
  isPinned: boolean('is_pinned').notNull().default(false),
  isClosed: boolean('is_closed').notNull().default(false),
  dateStr: text('date_str').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 38. Student-Teacher Messages
export const schoolMessages = pgTable('school_messages', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  fromStudentId: integer('from_student_id').notNull().references(() => students.id, { onDelete: 'cascade' }),
  fromName: text('from_name').notNull(),
  toUserId: integer('to_user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  toName: text('to_name').notNull(),
  body: text('body').notNull(),
  files: jsonb('files').$type<AttachmentMeta[]>().notNull().default([]),
  sentDate: text('sent_date').notNull(),
  replyBody: text('reply_body').default(''),
  replyFiles: jsonb('reply_files').$type<AttachmentMeta[]>().notNull().default([]),
  replyDate: text('reply_date').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 39. JAMB Questions
export const jambQuestions = pgTable('jamb_questions', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  subjectName: text('subject_name').notNull(),
  questionText: text('question_text').notNull(),
  options: jsonb('options').$type<string[]>().notNull().default([]),
  correctIndex: integer('correct_index').notNull().default(0),
  explanation: text('explanation').default(''),
  topic: text('topic').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 40. JAMB Trial Exams
export const jambTrials = pgTable('jamb_trials', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  title: text('title').notNull(),
  durationMinutes: integer('duration_minutes').notNull().default(120),
  englishCount: integer('english_count').notNull().default(60),
  otherCount: integer('other_count').notNull().default(40),
  isOpen: boolean('is_open').notNull().default(false),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 41. JAMB Attempts
export const jambAttempts = pgTable('jamb_attempts', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  trialId: integer('trial_id'),
  title: text('title').notNull(),
  actorKey: text('actor_key').notNull(),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  scores: jsonb('scores').$type<Record<string, { c: number; t: number; s: number }>>().notNull().default({}),
  totalScore: integer('total_score').notNull().default(0),
  maxScore: integer('max_score').notNull().default(400),
  attemptDate: text('attempt_date').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 42. Spelling Master Custom Words
export const spellingCustomWords = pgTable('spelling_custom_words', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  word: text('word').notNull(),
  level: text('level').notNull(),
  category: text('category').notNull().default('Custom'),
  hint: text('hint').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export interface ClassroomMemberMeta {
  studentId: number;
  level: string;
  note: string;
}

// 43. Spelling Master Classrooms
export const spellingClassrooms = pgTable('spelling_classrooms', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  name: text('name').notNull(),
  level: text('level').notNull(),
  joinCode: text('join_code').notNull().unique(),
  schoolClassName: text('school_class_name').default(''),
  members: jsonb('members').$type<ClassroomMemberMeta[]>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 44. Spelling Master Competitions
export const spellingCompetitions = pgTable('spelling_competitions', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').notNull().references(() => users.id, { onDelete: 'cascade' }),
  roomId: integer('room_id').notNull().references(() => spellingClassrooms.id, { onDelete: 'cascade' }),
  title: text('title').notNull(),
  level: text('level').notNull(),
  wordCount: integer('word_count').notNull().default(10),
  durationMinutes: integer('duration_minutes').notNull().default(10),
  opensAt: text('opens_at').default(''),
  closesAt: text('closes_at').default(''),
  maxAttempts: integer('max_attempts').notNull().default(1),
  categories: jsonb('categories').$type<string[]>().notNull().default([]),
  wordPool: jsonb('word_pool').$type<string[]>().notNull().default([]),
  hints: jsonb('hints').$type<Record<string, string>>().notNull().default({}),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 45. Spelling Master Attempts
export const spellingAttempts = pgTable('spelling_attempts', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  actorKey: text('actor_key').notNull(),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  mode: text('mode').notNull(), // game | voice | gap | daily | comp
  level: text('level').notNull(),
  competitionId: integer('competition_id'),
  score: integer('score').notNull().default(0),
  correctCount: integer('correct_count').notNull().default(0),
  totalWords: integer('total_words').notNull().default(0),
  pct: integer('pct').notNull().default(0),
  attemptDate: text('attempt_date').notNull(),
  answers: jsonb('answers').$type<Array<[string, string, number]>>().notNull().default([]),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 46. Spelling Master Certificates (globally verifiable by certNo)
export const spellingCertificates = pgTable('spelling_certificates', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  certNo: text('cert_no').notNull().unique(),
  actorKey: text('actor_key').notNull(),
  recipientName: text('recipient_name').notNull(),
  schoolName: text('school_name').notNull(),
  certType: text('cert_type').notNull(),
  level: text('level').notNull(),
  pct: integer('pct').notNull(),
  title: text('title').notNull(),
  issuedDate: text('issued_date').notNull(),
  status: text('status').notNull().default('valid'), // valid | revoked
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 47. Uploaded File Attachments (Board & Messages & Practicals)
export const smsAttachments = pgTable('sms_attachments', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  fileName: text('file_name').notNull(),
  storedPath: text('stored_path').notNull(),
  mimeType: text('mime_type').notNull(),
  fileSize: integer('file_size').notNull().default(0),
  uploadedByKey: text('uploaded_by_key').notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export interface PracticalStepItem {
  timestampSec: number;
  heading: string;
  detail: string;
  caution?: string;
}

// 48. Science Practical Video Tutorials & Guides
export const sciencePracticals = pgTable('science_practicals', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  subjectName: text('subject_name').notNull(), // Physics | Chemistry | Biology | Agricultural Science | Computer Studies
  classLevel: text('class_level').notNull().default('SS1–SS3'),
  title: text('title').notNull(),
  summary: text('summary').notNull().default(''),
  durationMinutes: integer('duration_minutes').notNull().default(12),
  videoType: text('video_type').notNull().default('interactive'), // interactive | upload | embed
  videoUrl: text('video_url').default(''),
  attachmentId: integer('attachment_id'),
  simulationKey: text('simulation_key').default(''),
  apparatus: jsonb('apparatus').$type<string[]>().notNull().default([]),
  steps: jsonb('steps').$type<PracticalStepItem[]>().notNull().default([]),
  expectedObservation: text('expected_observation').default(''),
  safetyNotes: text('safety_notes').default(''),
  createdByName: text('created_by_name').default('Science Department'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

// 49. Digital Phone-Camera Microscope Specimen Captures
export const microscopeSpecimens = pgTable('microscope_specimens', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  actorKey: text('actor_key').notNull(),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  specimenName: text('specimen_name').notNull(),
  sampleType: text('sample_type').notNull().default('Biology'),
  magnification: text('magnification').notNull().default('400x'),
  digitalZoom: text('digital_zoom').notNull().default('2.0x'),
  filterPreset: text('filter_preset').notNull().default('brightfield'),
  focusLevel: integer('focus_level').notNull().default(85),
  brightness: integer('brightness').notNull().default(100),
  contrast: integer('contrast').notNull().default(110),
  imageDataUrl: text('image_data_url').notNull(),
  annotations: jsonb('annotations').$type<Array<{ x: number; y: number; label: string }>>().notNull().default([]),
  observations: text('observations').default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// 50. Student & Teacher Science Practical Lab Notebook Logs
export const practicalLabLogs = pgTable('practical_lab_logs', {
  id: serial('id').primaryKey(),
  schoolId: integer('school_id').notNull().references(() => schools.id, { onDelete: 'cascade' }),
  practicalId: integer('practical_id').notNull().references(() => sciencePracticals.id, { onDelete: 'cascade' }),
  actorKey: text('actor_key').notNull(),
  actorName: text('actor_name').notNull(),
  actorRole: text('actor_role').notNull(),
  readings: jsonb('readings').$type<Array<{ label: string; value: string }>>().notNull().default([]),
  observations: text('observations').notNull().default(''),
  conclusion: text('conclusion').notNull().default(''),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

// Relations
export const schoolsRelations = relations(schools, ({ many }) => ({
  memberships: many(schoolMemberships),
  sessions: many(academicSessions),
  classes: many(classes),
  subjects: many(subjects),
  documents: many(curriculumDocuments),
  topics: many(curriculumTopics),
  questions: many(questions),
  examPapers: many(examPapers),
  students: many(students),
}));

export const curriculumTopicsRelations = relations(curriculumTopics, ({ one, many }) => ({
  school: one(schools, { fields: [curriculumTopics.schoolId], references: [schools.id] }),
  classLevel: one(classes, { fields: [curriculumTopics.classId], references: [classes.id] }),
  subject: one(subjects, { fields: [curriculumTopics.subjectId], references: [subjects.id] }),
  subtopics: many(curriculumSubtopics),
}));

export const curriculumSubtopicsRelations = relations(curriculumSubtopics, ({ one }) => ({
  topic: one(curriculumTopics, { fields: [curriculumSubtopics.topicId], references: [curriculumTopics.id] }),
}));

export const questionsRelations = relations(questions, ({ one, many }) => ({
  options: many(questionOptions),
  answer: one(answers, { fields: [questions.id], references: [answers.questionId] }),
  markingScheme: one(markingSchemes, { fields: [questions.id], references: [markingSchemes.questionId] }),
  classLevel: one(classes, { fields: [questions.classId], references: [classes.id] }),
  subject: one(subjects, { fields: [questions.subjectId], references: [subjects.id] }),
  topic: one(curriculumTopics, { fields: [questions.topicId], references: [curriculumTopics.id] }),
}));

export const questionOptionsRelations = relations(questionOptions, ({ one }) => ({
  question: one(questions, { fields: [questionOptions.questionId], references: [questions.id] }),
}));
