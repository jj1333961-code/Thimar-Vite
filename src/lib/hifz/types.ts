/*
 * نظام حفظ القرآن الجديد (ثمار) — نماذج البيانات.
 * كل السجلات منظمة وقابلة للتوسع، وتخزّن محليًا أولًا لتعمل دون إنترنت.
 */

export type AyahUnit = { surah: number; from: number; to: number };

export type PlanKind =
  | "surah"
  | "juz"
  | "group"
  | "deadline"
  | "ayahs-per-day"
  | "full-quran"
  | "revision"
  | "intensive-hard";

export type PlanMode = "smart" | "manual";
export type PlanStatus = "active" | "paused" | "completed";
export type SplitMode = "single" | "ayah" | "group" | "page" | "multi-page";

export type HifzPlan = {
  id: string;
  name: string;
  kind: PlanKind;
  mode: PlanMode;
  createdAt: number;
  updatedAt: number;
  status: PlanStatus;
  startDate: string;
  targetDate?: string;
  days: number;
  dailyAyahs: number;
  dailyMinutes: number;
  sessionsPerDay: number;
  splitMode: SplitMode;
  surah?: number;
  fromAyah?: number;
  toAyah?: number;
  juz?: number;
  /** مجموعة السور لخطة من نوع "group" (تبقى بقية الحقول كما هي). */
  surahs?: number[];
  /** أيام الدراسة لهذه الخطة (0=الأحد..6=السبت) — اختيارية للتوافق مع الخطط القديمة. */
  studyDays?: number[];
  /** وقت جلسة الحفظ لهذه الخطة "HH:MM" — اختياري للخطط القديمة. */
  sessionTime?: string;
  reciter: string;
  speed: number;
  repeat: number;
  continuousListen: boolean;
  autoAdvance: boolean;
  showText: boolean;
  includeReview: boolean;
  revisionOnly: boolean;
  totalAyat: number;
  targetAyat: number;
  levelAtCreate: number;
  pausedAt?: number;
  completedAt?: number;
  pageFrom?: number;
  pageTo?: number;
};

export type PlanDay = {
  id: string;
  planId: string;
  date: string;
  dayIndex: number;
  newUnits: AyahUnit[];
  targetNew: number;
  status: "pending" | "done" | "partial";
  completedAt?: number;
  stepsDone: string[];
  sessionSplits: number;
};

export type AyahStatus = "new" | "learning" | "memorized" | "mastered" | "needs-review";

export type AyahProgress = {
  key: string;
  surah: number;
  ayah: number;
  status: AyahStatus;
  attempts: number;
  successCount: number;
  failCount: number;
  consecutiveSuccess: number;
  consecutiveFail: number;
  lastAccuracy?: number;
  bestAccuracy?: number;
  firstAccuracy?: number;
  lastAttemptAt?: number;
  lastReviewedAt?: number;
  introducedAt?: number;
  masteredAt?: number;
  intervalDays: number;
  ease: number;
  stability: number;
  difficulty: number;
  reviewAt?: number;
  planId?: string;
  needsReview: boolean;
  hard: boolean;
  reviewCount: number;
};

export type ErrorKind = "substitution" | "omission" | "insertion" | "reorder" | "repetition" | "uncertain";

export type HifzAttemptError = {
  id: string;
  at: number;
  surah: number;
  ayah: number;
  word?: number;
  expected: string;
  spoken?: string;
  kind: ErrorKind;
  certain: boolean;
  attemptId: string;
  planId?: string;
  resolved: boolean;
  retries: number;
};

export type RawError = {
  surah: number;
  ayah: number;
  word?: number;
  expected: string;
  spoken?: string;
  kind: ErrorKind;
  certain: boolean;
};

export type HifzAttempt = {
  id: string;
  at: number;
  method: "voice" | "written" | "quiz" | "review";
  kind: string;
  planId?: string;
  dayId?: string;
  units: AyahUnit[];
  ayatCount: number;
  wordCount: number;
  errorCount: number;
  errorRate: number;
  accuracy: number;
  passed: boolean;
  mastered: boolean;
  needsReview: boolean;
  attemptNumber: number;
  durationSec: number;
  errors: RawError[];
  resolvedWords: string[];
  transcript?: string;
  juz?: number;
  testId?: string;
};

export type HardAyah = {
  key: string;
  surah: number;
  ayah: number;
  source: "auto" | "user";
  reason: string;
  addedAt: number;
  planId?: string;
  attempts: number;
  successes: number;
  failCount: number;
  firstErrorRate?: number;
  lastErrorRate?: number;
  bestErrorRate?: number;
  mastered: boolean;
  masteredAt?: number;
  history: { at: number; errorRate: number }[];
};

export type HifzStudySession = {
  id: string;
  date: string;
  startedAt: number;
  endedAt?: number;
  durationSec: number;
  planId?: string;
  dayId?: string;
  steps: string[];
  newAyat: number;
  reviewAyat: number;
  method: "session";
};

export type ReviewKind = "daily" | "weekly" | "smart" | "intensive";

export type ReviewLog = {
  id: string;
  at: number;
  kind: ReviewKind;
  items: string[];
  passed: boolean;
  attemptId?: string;
  planId?: string;
};

export type PlacementResult = {
  id: string;
  at: number;
  score: number;
  level: number;
  memorizedSelf: string;
  completionScore: number;
  tasmeeScore: number;
  reviewHabitScore: number;
  weakAreas: string[];
  recommendedDailyAyahs: number;
};

export type HifzBadge = { id: string; earnedAt: number };

export type HifzProfile = {
  level: number;
  xp: number;
  streakDays: number;
  lastActiveDate?: string;
  lastEvalAt?: number;
  lastWeeklyReviewAt?: number;
  lastDailyReviewAt?: number;
  completionHonoredAt?: number;
  placementLevel?: number;
};

export type HifzSettings = {
  reciter: string;
  speed: number;
  repeat: number;
  continuousListen: boolean;
  autoAdvance: boolean;
  showText: boolean;
  dailyTime: string;
  /** آخر تذكير أُرسل لخطة نشطة في وقتها (ويب). */
  lastPlanReminderSent?: string;
  sessionMinutes: number;
  weekdays: number[];
  notificationsEnabled: boolean;
  absenceNudge: boolean;
  companionVoice: boolean;
  companionMuted: boolean;
  lastGreetingDate?: string;
  lastAbsenceNotice?: string;
  lastReminderSent?: string;
  lastRead?: { surah: number; ayah: number; page?: number; at: number };
};

export type JuzTestResult = {
  juz: number;
  passed: boolean;
  at: number;
  score: number;
  attempts: number;
  samples: { surah: number; ayah: number }[];
};

export type FinalTestResult = {
  passed: boolean;
  at: number;
  score: number;
  samples: { surah: number; ayah: number }[];
  attempts: number;
};

export type Certificate = {
  id: string;
  code: string;
  hash: string;
  holderName: string;
  issuedAt: number;
  ayat: number;
  finalScore: number;
  juzPassed: number;
};

export type SavedReport = {
  id: string;
  period: "daily" | "weekly" | "monthly";
  at: number;
  from: number;
  to: number;
  text: string;
  source: "ai" | "local";
};

export type CompanionMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: number;
  source?: "ai" | "local" | "system";
};

export type AuditEntry = { id: string; at: number; action: string; detail: string };

export type HifzState = {
  version: 2;
  plans: HifzPlan[];
  days: PlanDay[];
  ayat: Record<string, AyahProgress>;
  attempts: HifzAttempt[];
  errors: HifzAttemptError[];
  hardAyahs: HardAyah[];
  sessions: HifzStudySession[];
  reviews: ReviewLog[];
  placements: PlacementResult[];
  juzTests: JuzTestResult[];
  finalTest?: FinalTestResult;
  certificates: Certificate[];
  badges: HifzBadge[];
  reports: SavedReport[];
  settings: HifzSettings;
  profile: HifzProfile;
  assistant: { messages: CompanionMessage[] };
  audit: AuditEntry[];
  updatedAt: number;
  migration?: { fromMemo?: boolean; fromLegacy?: boolean; at?: number; backupKey?: string };
};

export type DailyStepId =
  | "listen"
  | "repeat-look"
  | "gradual"
  | "pronunciation"
  | "tasmee"
  | "complete-ayah"
  | "next-word"
  | "memorized-test"
  | "review-prior"
  | "new-portion";

export type AttemptInput = {
  units: AyahUnit[];
  method: HifzAttempt["method"];
  kind: string;
  planId?: string;
  dayId?: string;
  accuracy: number;
  wordCount: number;
  ayatCount?: number;
  errors: RawError[];
  resolvedWords?: string[];
  transcript?: string;
  durationSec?: number;
  juz?: number;
  testId?: string;
  affectMastery?: boolean;
  reviewKind?: ReviewKind;
};
