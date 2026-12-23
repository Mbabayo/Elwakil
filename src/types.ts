export type AppRole = 'SUPER_ADMIN' | 'SCHOOL_ADMIN' | 'TEACHER' | 'VIEWER';

export type MenuId =
  | 'dashboard'
  | 'schools'
  | 'teachers'
  | 'classes'
  | 'subjects'
  | 'curriculum_upload'
  | 'pdf_extraction'
  | 'curriculum_review'
  | 'question_generator'
  | 'bulk_question_generator'
  | 'question_bank'
  | 'exam_generator'
  | 'answer_keys'
  | 'marking_schemes'
  | 'reports'
  | 'ai_settings'
  | 'user_management'
  | 'audit_logs'
  | 'settings'
  // Full School Management System views
  | 'students'
  | 'scores'
  | 'domains'
  | 'attendance'
  | 'my_profile'
  | 'cbt_portal'
  | 'discussion_board'
  | 'messages'
  | 'jamb_cbt'
  | 'supervision'
  | 'spelling_master'
  | 'documents_center'
  | 'sms_settings'
  | 'school_wizard'
  | 'science_practicals';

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

export interface IdCardTemplateConfig {
  orientation: 'landscape' | 'portrait';
  printFormat: 'a4_sheet' | 'cr80_single';
  includeBack: boolean;
  accentColor: string;
  cardTitle: string;
  validText: string;
  showBarcode: boolean;
  showQr: boolean;
  showParentPhone: boolean;
}

export interface PromotionRuleConfig {
  enableCumulativeDefault: boolean;
  promoteMinAvg: number;
  passMinAvg: number;
  weightingMode: 'average_of_terms' | 'weighted_terms';
  termWeights: { first: number; second: number; third: number };
  promoteLabel: string;
  passLabel: string;
  repeatLabel: string;
}

export interface TeacherVoiceCloneData {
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
  idCardCfg?: Partial<IdCardTemplateConfig>;
  promotionCfg?: Partial<PromotionRuleConfig>;
  campusImageUrl?: string;
}

export interface School {
  id: number;
  registrationCode: string;
  name: string;
  logoUrl: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  principalName: string | null;
  adminName: string | null;
  adminEmail: string | null;
  currentSession: string;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'suspended';
  aiSettings: SchoolAiSettings | null;
  smsProfile?: SchoolSmsProfile | null;
  createdAt: string;
}

export interface AuthUserProfile {
  id: number;
  uid: string;
  email: string;
  displayName: string | null;
  globalRole: string;
  schoolRole: AppRole;
  smsRole?: string;
  permissions?: string[];
  formClassName?: string | null;
  studentId?: number | null;
  admissionNo?: string | null;
  actorKey?: string;
  activeSchoolId: number | null;
}

export interface AcademicSession {
  id: number;
  schoolId: number;
  name: string;
  isCurrent: boolean;
}

export interface ClassLevel {
  id: number;
  schoolId: number;
  name: string;
  levelGroup: 'JSS' | 'SSS';
  sortOrder: number;
  armCount: number;
  arms?: string | null;
  stream?: string | null;
  description: string | null;
}

export interface Subject {
  id: number;
  schoolId: number;
  name: string;
  code: string | null;
  category: string;
  streams?: string | null;
  isFromCurriculum: boolean;
}

export interface CurriculumDocument {
  id: number;
  schoolId: number;
  title: string;
  docType: string;
  fileName: string;
  fileSize: number;
  pageCount: number;
  status: 'uploaded' | 'processing' | 'extracted' | 'failed';
  isSystemAsset: boolean;
  createdAt: string;
}

export interface ExtractionJob {
  id: number;
  documentId: number;
  documentTitle: string;
  fileName: string;
  status: 'queued' | 'running' | 'completed' | 'failed' | 'cancelled';
  totalPages: number;
  processedPages: number;
  ocrPagesCount: number;
  extractedTopicsCount: number;
  flaggedCount: number;
  duplicatesCount: number;
  currentStage: string | null;
  errorMessage: string | null;
  createdAt: string;
  completedAt: string | null;
}

export interface CurriculumSubtopic {
  id?: number;
  title: string;
  contentBreakdown: string | null;
  strand?: string | null;
}

export interface CurriculumTopic {
  id: number;
  documentId: number | null;
  classId: number;
  subjectId: number;
  className: string;
  subjectName: string;
  subjectCategory: string;
  term: string;
  weekNumber: number | null;
  weekLabel: string | null;
  topicTitle: string;
  contentBreakdown: string | null;
  learningObjectives: string | null;
  sourcePageNumber: number | null;
  extractionMethod: string;
  rawExtractedSnippet: string | null;
  needsReview: boolean;
  reviewReason: string | null;
  isDuplicate: boolean;
  approvalStatus: 'pending' | 'approved' | 'rejected';
  subtopics: CurriculumSubtopic[];
}

export interface ScoringPoint {
  criterion: string;
  marks: number;
  notes?: string;
}

export interface QuestionOption {
  id: number;
  label: string;
  optionText: string;
  isCorrect: boolean;
  sortOrder: number;
}

export interface QuestionItem {
  id: number;
  classId: number;
  subjectId: number;
  topicId: number | null;
  className: string;
  subjectName: string;
  topicTitle: string | null;
  term: string;
  questionType: string;
  difficulty: string;
  examStandard: string;
  questionText: string;
  instructions: string | null;
  marks: number;
  approvalStatus: 'pending' | 'approved' | 'rejected' | 'archived';
  aiGenerated: boolean;
  similarityFlag: boolean;
  options: QuestionOption[];
  answer: {
    correctOptionLabel: string | null;
    answerText: string;
    explanation: string | null;
  } | null;
  markingScheme: {
    totalMarks: number;
    scoringPoints: ScoringPoint[];
    markingNotes: string | null;
  } | null;
  createdAt: string;
}

export interface BulkGenerationJob {
  id: number;
  classId: number;
  subjectId: number;
  className: string;
  subjectName: string;
  term: string;
  requestedCount: number;
  completedCount: number;
  savedQuestionIds: number[];
  duplicateSkippedCount: number;
  status: 'queued' | 'running' | 'completed' | 'failed';
  errorMessage: string | null;
  createdAt: string;
}

export interface ExamPaperSummary {
  id: number;
  classId: number;
  subjectId: number;
  className: string;
  subjectName: string;
  term: string;
  title: string;
  examType: string;
  durationMinutes: number;
  totalMarks: number;
  objectiveCount: number;
  essayCount: number;
  instructions: string;
  versionsCount: number;
  shuffleQuestions: boolean;
  shuffleOptions: boolean;
  status: string;
  createdAt: string;
}

export interface ExamDetailPayload {
  school: {
    name: string;
    address: string | null;
    phone: string | null;
    email: string | null;
    registrationCode: string;
    currentSession: string;
  };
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
  questions: Array<{
    questionNumber: number;
    section: string;
    questionType: string;
    questionText: string;
    instructions: string | null;
    marks: number;
    options: Array<{ label: string; optionText: string; isCorrect: boolean }>;
    correctOptionLabel: string | null;
    answerText: string | null;
    explanation: string | null;
    scoringPoints: ScoringPoint[];
    markingNotes: string | null;
  }>;
}

export interface SchoolMember {
  membershipId: number;
  userId: number;
  email: string;
  displayName: string | null;
  globalRole: string;
  role: 'SCHOOL_ADMIN' | 'TEACHER' | 'VIEWER';
  smsRole?: string;
  formClassName?: string | null;
  assignedClasses: string[];
  assignedSubjectIds: number[];
  status: string;
  createdAt: string;
}

export interface AuditLogItem {
  id: number;
  userEmail: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  details: Record<string, unknown> | null;
  createdAt: string;
}

export interface ReportOverview {
  summary: {
    documentsCount: number;
    subjectsCount: number;
    examsCount: number;
    topicsByStatus: Array<{ status: string; count: number }>;
    questionsByStatus: Array<{ status: string; count: number }>;
  };
  topicsByClass: Array<{ className: string; totalTopics: number; approvedTopics: number }>;
  questionsByType: Array<{ questionType: string; count: number }>;
  questionsBySubject: Array<{ subjectName: string; count: number }>;
}

// =========================================================================
// SCHOOL MANAGEMENT SYSTEM (SMS) TYPES
// =========================================================================
export interface SchoolTermRecord {
  id: number;
  schoolId: number;
  name: string;
  nextTermBegins: string | null;
  sortOrder: number;
}

export interface GradeBandRecord {
  id: number;
  schoolId: number;
  grade: string;
  minScore: number;
  maxScore: number;
  remark: string;
}

export interface AssessmentComponentRecord {
  id: number;
  schoolId: number;
  name: string;
  maxScore: number;
  sortOrder: number;
}

export interface FeeItemRecord {
  id: number;
  schoolId: number;
  name: string;
  amount: number;
}

export interface ClassSubjectMapRecord {
  id: number;
  schoolId: number;
  classId: number;
  subjectName: string;
}

export interface LessonPeriodRecord {
  id: number;
  schoolId: number;
  name: string;
  startTime: string;
  endTime: string;
}

export interface ClassQrCodeRecord {
  id: number;
  schoolId: number;
  className: string;
  code: string;
}

export interface ClassArmOption {
  classId?: number;
  name: string;
  stream: string;
  baseClass: string;
}

export interface DashboardActivityItem {
  id: string;
  category: 'student' | 'teacher' | 'result' | 'attendance' | 'broadsheet' | 'exam' | 'admin';
  title: string;
  detail?: string;
  timestamp: string;
  menu: MenuId;
}

export interface SmsDashboardSummary {
  studentsCount: number;
  staffCount: number;
  classesCount: number;
  subjectsCount: number;
  registeredSchoolsCount: number;
  todayPresent: number;
  todayAbsent: number;
  todayMarked: number;
  pendingResults: number;
  feesCollected: number;
  curriculumTopicsApproved: number;
  curriculumTopicsPending: number;
  questionBankApproved: number;
  questionBankPending: number;
  examPapersCount: number;
  lessonPlansCount: number;
  practicalsCount: number;
  specimensCount: number;
  subscription: SchoolSubscriptionInfo;
  recentActivities: DashboardActivityItem[];
  classBreakdown: Array<{
    classId: number;
    className: string;
    arms: string;
    studentCount: number;
    approvedTopics: number;
    questionCount: number;
  }>;
}

export interface CurriculumPickerTopic {
  id: number;
  term: string;
  weekNumber: number | null;
  topicTitle: string;
  contentBreakdown: string | null;
  learningObjectives: string | null;
  approvalStatus: string;
  subtopics: Array<{ title: string; contentBreakdown: string | null }>;
  linkedQuestionCount: number;
}

export interface SmsBootstrapPayload {
  school: School;
  terms: SchoolTermRecord[];
  grades: GradeBandRecord[];
  assessments: AssessmentComponentRecord[];
  fees: FeeItemRecord[];
  classes: ClassLevel[];
  classArms: ClassArmOption[];
  subjects: Subject[];
  classSubjects: ClassSubjectMapRecord[];
  periods: LessonPeriodRecord[];
  qrCodes: ClassQrCodeRecord[];
  sessions: AcademicSession[];
  rolesMatrix: Record<string, string[]>;
  subscription: SchoolSubscriptionInfo;
  myVoiceClone?: TeacherVoiceCloneData | null;
}

export interface StaffMemberRecord {
  membershipId: number;
  userId: number;
  email: string;
  username: string | null;
  displayName: string | null;
  role: string;
  smsRole: string;
  formClassName: string | null;
  phone: string | null;
  qualification: string | null;
  spApproval: string;
  status: string;
}

export interface StudentRecord {
  id: number;
  schoolId?: number;
  fullName: string;
  admissionNo: string;
  className: string;
  stream: string | null;
  sex: string;
  photoUrl?: string | null;
  parentPhone?: string | null;
  transcriptToken: string;
  createdAt?: string;
}

export interface StudentResultRecord {
  id: number;
  schoolId: number;
  studentId: number;
  subjectName: string;
  sessionName: string;
  termName: string;
  caScore: number | null;
  examScore: number | null;
}

export interface StudentDomainRecord {
  id: number;
  schoolId: number;
  studentId: number;
  sessionName: string;
  termName: string;
  affective: Record<string, number>;
  psychomotor: Record<string, number>;
  formMasterComment: string | null;
}

export interface StudentAttendanceRecord {
  id: number;
  schoolId: number;
  studentId: number;
  sessionName: string;
  termName: string;
  dateStr: string;
  status: 'P' | 'A' | 'L';
}

export interface TeacherScanRecord {
  id: number;
  schoolId: number;
  userId: number;
  teacherName: string;
  className: string;
  periodId: number | null;
  periodName: string;
  periodEnd: string;
  dateStr: string;
  scanTime: string;
  sessionName: string;
  createdAt: string;
}

export interface PaymentRecord {
  id: number;
  schoolId: number;
  studentId: number;
  receiptNo: string;
  itemName: string;
  amount: number;
  paidDate: string;
  recordedByUserId: number | null;
}

export interface TeacherSubjectRecord {
  id: number;
  schoolId: number;
  userId: number;
  className: string;
  subjectName: string;
}

export interface SchemeItemRecord {
  id: number;
  schoolId: number;
  userId: number;
  teacherSubjectId: number;
  termName: string;
  weekNumber: number;
  topic: string;
  objectives: string | null;
}

export interface LessonPlanFields {
  date?: string;
  duration?: string;
  period?: string;
  classSize?: string;
  topic?: string;
  subtopic?: string;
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
}

export interface LessonPlanRecord {
  id: number;
  schoolId: number;
  userId: number;
  teacherSubjectId: number;
  termName: string;
  weekNumber: number | null;
  fields: LessonPlanFields;
  updatedAt?: string;
}

export interface CbtExamRecord {
  id: number;
  schoolId: number;
  userId: number;
  teacherSubjectId: number;
  termName: string;
  title: string;
  questionCount: number;
  durationMinutes: number;
  isOpen: boolean;
  subjectName?: string;
  className?: string;
  createdAt?: string;
}

export interface CbtResultRecord {
  id: number;
  schoolId: number;
  cbtExamId: number;
  studentId: number;
  studentName: string;
  className: string;
  score: number;
  total: number;
  takenDate: string;
  isDone: boolean;
}

export interface AttachmentMeta {
  id: number;
  name: string;
  size: number;
  mimeType: string;
}

export interface DiscussionPostRecord {
  id: number;
  schoolId: number;
  teacherSubjectId: number;
  kind: 'topic' | 'reply';
  parentId: number | null;
  authorKey: string;
  authorName: string;
  authorRole: string;
  title: string | null;
  body: string;
  files: AttachmentMeta[];
  dateStr: string;
  isPinned: boolean;
  isClosed: boolean;
}

export interface SchoolMessageRecord {
  id: number;
  schoolId: number;
  fromStudentId: number;
  fromName: string;
  toUserId: number;
  toName: string;
  body: string;
  files: AttachmentMeta[];
  sentDate: string;
  replyBody: string | null;
  replyFiles: AttachmentMeta[];
  replyDate: string | null;
}

export interface JambQuestionRecord {
  id: number;
  schoolId: number;
  userId: number | null;
  subjectName: string;
  questionText: string;
  options: string[];
  correctIndex: number;
  explanation: string | null;
  topic: string | null;
}

export interface JambTrialRecord {
  id: number;
  schoolId: number;
  userId: number | null;
  title: string;
  durationMinutes: number;
  englishCount: number;
  otherCount: number;
  isOpen: boolean;
}

export interface JambAttemptRecord {
  id: number;
  schoolId: number;
  trialId: number | null;
  title: string;
  actorKey: string;
  actorName: string;
  actorRole: string;
  scores: Record<string, { correct: number; total: number; jamb400?: number }>;
  totalScore: number;
  maxScore: number;
  attemptDate: string;
}

export interface SpellingCustomWordRecord {
  id: number;
  schoolId: number;
  userId: number | null;
  word: string;
  level: string;
  category: string;
  hint: string | null;
}

export interface SpellingClassroomMember {
  studentId: number;
  level: string;
  note: string;
}

export interface SpellingClassroomRecord {
  id: number;
  schoolId: number;
  userId: number;
  name: string;
  level: string;
  joinCode: string;
  schoolClassName: string | null;
  members: SpellingClassroomMember[];
  createdAt?: string;
}

export interface SpellingCompetitionRecord {
  id: number;
  schoolId: number;
  userId: number;
  roomId: number;
  title: string;
  level: string;
  wordCount: number;
  durationMinutes: number;
  opensAt: string | null;
  closesAt: string | null;
  maxAttempts: number;
  categories: string[];
  wordPool: string[];
  hints: Record<string, string>;
}

export interface SpellingAttemptRecord {
  id: number;
  schoolId: number;
  actorKey: string;
  actorName: string;
  actorRole: string;
  mode: string;
  level: string;
  competitionId: number | null;
  score: number;
  correctCount: number;
  totalWords: number;
  pct: number;
  attemptDate: string;
  answers: Array<{ word: string; given: string; ok: boolean; pts?: number }>;
  createdAt?: string;
}

export interface SpellingCertificateRecord {
  id: number;
  schoolId: number;
  certNo: string;
  actorKey: string;
  recipientName: string;
  schoolName: string;
  certType: string;
  level: string;
  pct: number;
  title: string;
  issuedDate: string;
  status: 'valid' | 'revoked';
}

export interface PublicSchoolEntry {
  id: number;
  name: string;
  registrationCode: string;
  logoUrl: string | null;
  color: string;
}

export interface PracticalStepItem {
  timestampSec: number;
  heading: string;
  detail: string;
  caution?: string;
}

export interface SciencePracticalRecord {
  id: number;
  schoolId: number;
  userId: number | null;
  subjectName: string;
  classLevel: string;
  title: string;
  summary: string;
  durationMinutes: number;
  videoType: 'interactive' | 'upload' | 'embed';
  videoUrl: string | null;
  attachmentId: number | null;
  simulationKey: string | null;
  apparatus: string[];
  steps: PracticalStepItem[];
  expectedObservation: string | null;
  safetyNotes: string | null;
  createdByName: string | null;
  createdAt?: string;
  updatedAt?: string;
}

export interface MicroscopeSpecimenRecord {
  id: number;
  schoolId: number;
  actorKey: string;
  actorName: string;
  actorRole: string;
  specimenName: string;
  sampleType: string;
  magnification: string;
  digitalZoom: string;
  filterPreset: string;
  focusLevel: number;
  brightness: number;
  contrast: number;
  imageDataUrl: string;
  annotations: Array<{ x: number; y: number; label: string }>;
  observations: string | null;
  createdAt?: string;
}

export interface PracticalLabLogRecord {
  id: number;
  schoolId: number;
  practicalId: number;
  actorKey: string;
  actorName: string;
  actorRole: string;
  readings: Array<{ label: string; value: string }>;
  observations: string;
  conclusion: string;
  createdAt?: string;
}
