/**
 * تحدي الجماعة (Arena) — محرّك المحتوى والإعدادات للاعبين ٢–١٠.
 *
 * كل الأسئلة تُبنى من البنك المعتمد المضمَّن:
 *   القرآن: نص المصحف المضمَّن، والتحفة: المتن المضمَّن، والإسلاميات: بنك مُراجَع.
 * لا توليد ديني لحظيًا. الخادم هو من يصحّح ويحتسب النقاط في المباريات الأونلاين.
 */
import { loadHafsSurah } from "./mushafText";
import { rpcArgs, getApiSession } from "./api";
import { loadArenaGuest } from "./arenaGuest";
import { surahs } from "../data/surahs";
import { tuhfaSections } from "../data/tuhfa";
import { ISLAMIC_BANK } from "./challenges";
import { surahsForJuzs, juzOfSurah, surahAyahCounts, juzStarts } from "../data/juzSurahs";

export type ArenaCategory = "quran" | "tuhfa" | "islamic" | "mutashabihat" | "tajweed" | "rulings" | "vocabulary" | "surahjuz";
/* عشرة مستويات صعوبة حقيقية (l1..l10). الأسماء القديمة تبقى مقروءة
 * للإعدادات المحفوظة وتُترجم تلقائيًا إلى مستواها المقابل. */
export type ArenaDifficulty =
  | "beginner"
  | "easy"
  | "intermediate"
  | "advanced"
  | "expert"
  | "l1"
  | "l2"
  | "l3"
  | "l4"
  | "l5"
  | "l6"
  | "l7"
  | "l8"
  | "l9"
  | "l10";

/* الأنواع الستة المعتمدة في الساحة (كلها من نص المصحف).
 * truefalse/write/numbers تبقى للتوافق مع المحاولات المحفوظة ولأسئلة الأرقام الاختيارية. */
export type ArenaQuestionType =
  | "mcq"
  | "truefalse"
  | "complete"
  | "write"
  | "numbers"
  | "order"
  | "mutashabihat"
  | "tafsir"
  | "error"
  | "rule"
  | "challenge";

export const ARENA_QUESTION_TYPES: ArenaQuestionType[] = [
  "mcq",
  "complete",
  "truefalse",
  "error",
  "mutashabihat",
  "order",
  "write",
];

export type ArenaLevelSpec = {
  id: ArenaDifficulty;
  level: number;
  title: string;
  hint: string;
  /** الأنواع المسموحة في هذا المستوى (لا يُعرض نوع من مستوى أعلى في مستوى أدنى). */
  types: ArenaQuestionType[];
  timer: 10 | 15 | 20 | 30;
  choices: number;
  /** مستوى الذكاء الاصطناعي المقابل (1..10). */
  ai: number;
};

export const ARENA_LEVELS: ArenaLevelSpec[] = [
  { id: "l1", level: 1, title: "مبتدئ", hint: "تعرف واضح على السور والآيات القصيرة", types: ["mcq", "complete", "truefalse"], timer: 30, choices: 3, ai: 1 },
  { id: "l2", level: 2, title: "أساسي", hint: "آيات قصيرة مألوفة وإكمال يسير", types: ["mcq", "complete", "order", "truefalse"], timer: 30, choices: 3, ai: 2 },
  { id: "l3", level: 3, title: "سهل", hint: "إكمال آيات مألوفة وترتيب كلماتها", types: ["mcq", "complete", "order", "truefalse"], timer: 30, choices: 4, ai: 3 },
  { id: "l4", level: 4, title: "متوسط", hint: "تمييز مراجع الآيات ومتشابهاتها الأولى", types: ["mcq", "complete", "order", "mutashabihat", "truefalse"], timer: 20, choices: 4, ai: 4 },
  { id: "l5", level: 5, title: "متوسط+", hint: "إكمال وترتيب أدق مع متشابهات", types: ["mcq", "complete", "order", "mutashabihat", "truefalse"], timer: 20, choices: 4, ai: 5 },
  { id: "l6", level: 6, title: "متقدم", hint: "متشابهات بفروق دقيقة واكتشاف الكلمة الدخيلة", types: ["mcq", "complete", "mutashabihat", "error", "truefalse"], timer: 20, choices: 4, ai: 6 },
  { id: "l7", level: 7, title: "متقدم+", hint: "علاقات الآيات ومفردات القرآن ومعانيه", types: ["mcq", "complete", "mutashabihat", "error", "order", "truefalse", "write"], timer: 20, choices: 5, ai: 7 },
  { id: "l8", level: 8, title: "خبير", hint: "متشابهات مركّبة وترتيب دقيق", types: ["mcq", "complete", "mutashabihat", "error", "order", "truefalse", "write"], timer: 15, choices: 5, ai: 8 },
  { id: "l9", level: 9, title: "محترف", hint: "تفاصيل قرآنية دقيقة وتمييز عالٍ", types: ["mcq", "complete", "mutashabihat", "error", "order", "truefalse", "write"], timer: 15, choices: 5, ai: 9 },
  { id: "l10", level: 10, title: "نخبة", hint: "أعلى درجات الدقة في المتشابهات والمعاني", types: ["mcq", "complete", "mutashabihat", "error", "order", "truefalse", "write"], timer: 15, choices: 6, ai: 10 },
];

const LEGACY_LEVEL: Record<string, number> = { beginner: 1, easy: 3, intermediate: 5, advanced: 7, expert: 10 };

/** حجم المباراة العامة التلقائي: لا يختاره المستخدم. */
export const PUBLIC_CAPACITY = 50;

export type QuranScope =
  | { kind: "all" }
  | { kind: "surah"; surahs: number[] }
  | { kind: "juz"; juzs: number[] }
  | { kind: "range"; fromSurah: number; fromAyah: number; toSurah: number; toAyah: number };

export type ArenaConfig = {
  categories: ArenaCategory[];
  difficulty: ArenaDifficulty;
  count: number;
  timer: 10 | 15 | 20 | 30;
  capacity: number;
  special: boolean;
  /** أنواع الأسئلة التي يختارها منشئ الغرفة (صح/خطأ، أكمل، اختر، اكتب، رتّب). */
  types?: ArenaQuestionType[];
  /** أسئلة الأرقام (عدد الآيات…) متاحة في الغرفة الخاصة فقط، لا في المباراة العامة. */
  allowNumbers?: boolean;
  /** «اصنع الإجابة» محليًا: تُعرض الأسئلة للجميع بلا إجابة ثم تُكشف الإجابات الصحيحة. */
  makeAnswer?: boolean;
  /** «اصنع الإجابة» في الغرفة الخاصة: كل لاعب يصنع إجابة مموّهة ثم يختار الجميع. */
  craft?: boolean;
  quranScope?: QuranScope;
};

export type ArenaQuestion = {
  id: string;
  category: ArenaCategory;
  difficulty: 1 | 2 | 3 | 4 | 5;
  type: ArenaQuestionType;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  reference: string;
  words?: string[];
  special?: boolean;
  numeric?: boolean;
  /** بصمة موحّدة لمنع التكرار (نص السؤال + الإجابة + المرجع). */
  fingerprint?: string;
  /** وقت السؤال المحسوب تلقائيًا حسب طول الآيات (يُحترم على الخادم أيضًا). */
  seconds?: number;
};

export type ArenaPlayer = {
  id: string;
  name: string;
  ready: boolean;
  score: number;
  correct: number;
  wrong: number;
  unanswered: number;
  avgMs: number;
  avatar?: string;
  isHost: boolean;
  me: boolean;
};

export type ArenaResultRow = {
  userId: string;
  name: string;
  avatar?: string;
  choice: string;
  correct: boolean;
  points: number;
  elapsedMs: number;
  answered: boolean;
};

export type ArenaCraft = {
  userId: string;
  name: string;
  text: string;
  mine: boolean;
};

export type ArenaChatMessage = {
  id: string;
  userId: string;
  name: string;
  avatar?: string;
  text: string;
  at: string;
};

export type ArenaRoomState = {
  room: {
    id: string;
    code: string;
    mode: "public" | "private";
    status: "waiting" | "playing" | "finished" | "cancelled";
    hostId: string;
    config: ArenaConfig;
    index: number;
    total: number;
    revealed: boolean;
    timer: number;
    remaining: number;
    endsAt: string | null;
    serverNow: number;
    question: ArenaQuestion | null;
    results: ArenaResultRow[];
    chat?: ArenaChatMessage[];
    /** وضع «اصنع الإجابة»: كتابة إجابة مموّهة ثم اختيار من إجابات الجميع. */
    phase?: "craft" | "answer";
    crafts?: ArenaCraft[];
    ranking: Array<{
      id: string;
      name: string;
      avatar?: string;
      score: number;
      correct: number;
      wrong: number;
      unanswered: number;
      avgMs: number;
    }>;
    isHost: boolean;
  };
  players: ArenaPlayer[];
};

/* نطاق تحدّي الجماعة محصور في القرآن الكريم فقط. */
export const ARENA_CATEGORIES: Array<{ id: ArenaCategory; title: string; short: string; icon: "book" | "file" | "globe" }> = [
  { id: "quran", title: "القرآن الكريم", short: "قرآن", icon: "book" },
];

export const ARENA_DIFFICULTY: Array<{ id: ArenaDifficulty; title: string; hint: string }> = [
  ...ARENA_LEVELS,
];

export const ARENA_TIMERS = [10, 15, 20, 30] as const;
export const ARENA_COUNTS = [5, 7, 10, 12, 15] as const;

export const DEFAULT_CONFIG: ArenaConfig = {
  categories: ["quran"],
  difficulty: "intermediate",
  count: 7,
  timer: 20,
  capacity: 6,
  special: true,
  types: [...ARENA_QUESTION_TYPES],
  allowNumbers: true,
  makeAnswer: false,
  quranScope: { kind: "all" },
};

export function normalizeConfig(input: Partial<ArenaConfig> | undefined): ArenaConfig {
  const categories = Array.isArray(input?.categories)
    ? input.categories.filter((item): item is ArenaCategory => ARENA_CATEGORIES.some((cat) => cat.id === item))
    : [];
  return {
    categories: categories.length ? categories : [...DEFAULT_CONFIG.categories],
    difficulty: normalizeDifficultyId(input?.difficulty),
    count: Math.max(3, Math.min(20, Number(input?.count) || DEFAULT_CONFIG.count)),
    timer: (ARENA_TIMERS as readonly number[]).includes(Number(input?.timer)) ? (Number(input?.timer) as ArenaConfig["timer"]) : DEFAULT_CONFIG.timer,
    capacity: Math.max(2, Math.min(PUBLIC_CAPACITY, Number(input?.capacity) || DEFAULT_CONFIG.capacity)),
    special: input?.special !== false,
    types: (() => {
      const chosen = Array.isArray(input?.types)
        ? input!.types!.filter((type): type is ArenaQuestionType => (ARENA_QUESTION_TYPES as string[]).includes(type))
        : [];
      return chosen.length ? chosen : [...ARENA_QUESTION_TYPES];
    })(),
    allowNumbers: input?.allowNumbers !== false,
    makeAnswer: input?.makeAnswer === true,
    craft: input?.craft === true,
    quranScope: input?.quranScope ?? DEFAULT_CONFIG.quranScope,
  };
}

export function categoryTitle(id: ArenaCategory): string {
  return ARENA_CATEGORIES.find((item) => item.id === id)?.title ?? "مختلط";
}

export function normalizeDifficultyId(input: ArenaDifficulty | string | undefined): ArenaDifficulty {
  if (!input) return "l5";
  if (ARENA_LEVELS.some((item) => item.id === input)) return input as ArenaDifficulty;
  const level = LEGACY_LEVEL[String(input)];
  return level ? (`l${level}` as ArenaDifficulty) : "l5";
}

export function difficultyLevel(id: ArenaDifficulty | string | undefined): number {
  if (!id) return 5;
  const direct = ARENA_LEVELS.find((item) => item.id === id)?.level;
  if (direct) return direct;
  return LEGACY_LEVEL[String(id)] ?? 5;
}

export function arenaLevelSpec(id: ArenaDifficulty | string | undefined): ArenaLevelSpec {
  const level = difficultyLevel(id);
  return ARENA_LEVELS[level - 1] ?? ARENA_LEVELS[4];
}

export function difficultyTitle(id: ArenaDifficulty): string {
  return arenaLevelSpec(id).title;
}

/** توحيد نص الإجابة: بلا تشكيل ولا همزات/تطويل ولا مسافات ولا علامات. */
export function normalizeAnswerText(input: string | null | undefined): string {
  return String(input ?? "")
    .toLowerCase()
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/[\u0640\u064B-\u065F]/g, "")
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/[^a-z0-9\u0621-\u064A]+/g, "");
}

/** مقارنة إجابتين مكتوبتين مع تجاهل التشكيل والمسافات وصيغ الحروف. */
export function answersMatch(given: string | null | undefined, expected: string | null | undefined): boolean {
  const a = normalizeAnswerText(given);
  const b = normalizeAnswerText(expected);
  return a.length > 0 && a === b;
}

export function makeArenaCode(): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let i = 0; i < 6; i += 1) code += chars[Math.floor(Math.random() * chars.length)];
  return code;
}

export function inviteLink(code: string): string {
  try {
    const url = new URL(window.location.href);
    url.hash = "";
    url.search = "";
    url.searchParams.set("arena", code);
    return url.toString();
  } catch {
    return `?arena=${code}`;
  }
}

export function shuffle<T>(items: T[]): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function unique<T>(items: T[]): T[] {
  return Array.from(new Set(items));
}

function surahName(number: number): string {
  return surahs[number - 1]?.name ?? `سورة ${number}`;
}

/** نقاط متسقة مع الخادم: ١٠٠ أساس + مكافأة سرعة حتى ٥٠، ونصف الوقت للجولات السريعة. */
export function scoreFor(question: ArenaQuestion, elapsedMs: number, timer: number): number {
  /* نفس وقت السؤال الفعلي (الممتد حسب طول الآيات) حتى لا يُحرم من أجاب في وقته. */
  const seconds = effectiveTimer(question, timer);
  if (elapsedMs > seconds * 1000) return 0;
  const speed = 50 * Math.max(0, 1 - elapsedMs / (seconds * 1000));
  return Math.round((100 + speed) * (question.special ? 1.5 : 1));
}

const wordCount = (text?: string) => (text ? text.split(/\s+/).filter(Boolean).length : 0);

/** وقت السؤال: يزيد تلقائيًا حسب طول الآيات/الكلمات، ويقل في الجولات السريعة. */
export function arenaSecondsFor(
  question: { special?: boolean; words?: string[]; prompt?: string; answer?: string } | null | undefined,
  timer: number,
): number {
  if (!question) return timer;
  const quoted = /«([^»]+)»/.exec(question.prompt ?? "")?.[1] ?? "";
  const words = Math.max(question.words?.length ?? 0, wordCount(quoted), wordCount(question.answer));
  const extra = Math.max(0, Math.min(30, Math.ceil((words - 8) / 2)));
  let seconds = Math.max(5, Math.min(90, timer + extra));
  if (question.special) seconds = Math.max(5, Math.floor(seconds / 2));
  return seconds;
}

export function effectiveTimer(
  question: { special?: boolean; seconds?: number; words?: string[]; prompt?: string; answer?: string } | null | undefined,
  timer: number,
): number {
  if (typeof question?.seconds === "number" && question.seconds > 0) return question.seconds;
  return arenaSecondsFor(question, timer);
}

/** منافس الذكاء الاصطناعي: خمسة مستويات واقعية، لكل مستوى دقة وسرعة وتردّد بشري. */
export type ArenaAiProfile = {
  level: number;
  label: string;
  accuracy: number;
  minMs: number;
  maxMs: number;
  /** احتمال تخطّي السؤال (كأنه لم يعرفه). */
  skip: number;
  /** احتمال التردّد: وقت أطول قبل الإجابة. */
  hesitation: number;
};

export const ARENA_AI_LEVELS: ArenaAiProfile[] = [
  { level: 1, label: "مبتدئ", accuracy: 0.33, minMs: 0.62, maxMs: 0.96, skip: 0.22, hesitation: 0.45 },
  { level: 2, label: "أساسي", accuracy: 0.42, minMs: 0.55, maxMs: 0.92, skip: 0.18, hesitation: 0.42 },
  { level: 3, label: "سهل", accuracy: 0.52, minMs: 0.48, maxMs: 0.86, skip: 0.14, hesitation: 0.38 },
  { level: 4, label: "متوسط", accuracy: 0.61, minMs: 0.42, maxMs: 0.8, skip: 0.11, hesitation: 0.33 },
  { level: 5, label: "متوسط+", accuracy: 0.69, minMs: 0.36, maxMs: 0.72, skip: 0.09, hesitation: 0.28 },
  { level: 6, label: "متقدم", accuracy: 0.77, minMs: 0.3, maxMs: 0.63, skip: 0.07, hesitation: 0.23 },
  { level: 7, label: "متقدم+", accuracy: 0.83, minMs: 0.25, maxMs: 0.56, skip: 0.05, hesitation: 0.18 },
  { level: 8, label: "خبير", accuracy: 0.89, minMs: 0.2, maxMs: 0.48, skip: 0.04, hesitation: 0.13 },
  { level: 9, label: "محترف", accuracy: 0.94, minMs: 0.16, maxMs: 0.4, skip: 0.025, hesitation: 0.09 },
  { level: 10, label: "نخبة", accuracy: 0.975, minMs: 0.13, maxMs: 0.34, skip: 0.015, hesitation: 0.06 },
];

export function arenaAiProfile(difficulty: ArenaDifficulty, timer = 20): ArenaAiProfile {
  const desired = arenaLevelSpec(difficulty).ai;
  const base = ARENA_AI_LEVELS[Math.max(0, Math.min(9, desired - 1))];
  const total = Math.max(5, timer) * 1000;
  return {
    ...base,
    minMs: Math.round(total * base.minMs),
    maxMs: Math.round(total * base.maxMs),
  };
}

/** إجابة الذكاء الاصطناعي في الخلفية: دقة وسرعة متغيّرتان كأنه بشر، مع احتمال تخطّي. */
export function arenaAiAnswer(
  question: ArenaQuestion | null | undefined,
  profile: ArenaAiProfile,
  timer: number,
): { choice: string | null; ms: number } {
  if (!question) return { choice: null, ms: 0 };
  const total = Math.max(5, effectiveTimer(question, timer)) * 1000;
  const base = profile.maxMs > 0 ? profile.minMs + Math.random() * (profile.maxMs - profile.minMs) : total * 0.4;
  const hesitation = Math.random() < profile.hesitation ? 1.3 : 1;
  const ms = Math.max(350, Math.min(Math.round(total * 0.96), Math.round(base * hesitation)));
  if (Math.random() < profile.skip) return { choice: null, ms };
  const accuracy = Math.max(0.05, Math.min(0.99, profile.accuracy + (Math.random() - 0.5) * 0.18));
  if (Math.random() <= accuracy) return { choice: question.answer, ms };
  const wrongs = (question.options ?? []).filter((option) => option && option !== question.answer);
  if (wrongs.length) return { choice: wrongs[Math.floor(Math.random() * wrongs.length)], ms };
  const words = question.words && question.words.length ? [...question.words] : question.answer.split(/\s+/).filter(Boolean);
  return { choice: words.length > 1 ? [...words].reverse().join(" ") : question.answer, ms };
}

type Seed = {
  category: ArenaCategory;
  difficulty: 1 | 2 | 3 | 4 | 5;
  type: ArenaQuestionType;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  reference: string;
  words?: string[];
  numeric?: boolean;
};

/* كل سور المصحف الـ١١٤ متاحة للبنك؛ كل مباراة تسحب عينة عشوائية
   لتبقى البداية سريعة على الهاتف، مع تغطية السور جميعًا عبر المباريات. */
const QURAN_SURAHS = Array.from({ length: 114 }, (_, index) => index + 1);
/* نصف القرآن تقريبًا في كل بناء، وتدور السور بين المباريات، فلا تكرار لنفس اللاعب
   حتى تُستنفد آلاف الأسئلة المتاحة في مستواه. */
const QURAN_BATCH = 57;

function surahsInScope(scope: QuranScope | undefined): number[] | null {
  if (!scope || scope.kind === "all") return null;
  if (scope.kind === "surah") return scope.surahs.length ? scope.surahs : null;
  if (scope.kind === "juz") {
    const list = surahsForJuzs(scope.juzs);
    return list.length ? list : null;
  }
  if (scope.kind === "range") {
    const out: number[] = [];
    for (let s = scope.fromSurah; s <= scope.toSurah && s >= 1 && s <= 114; s += 1) out.push(s);
    return out.length ? out : null;
  }
  return null;
}

/* حدود الآيات الدقيقة للنطاق: النطاق المحدد لا يعرض آية من خارجه. */
type AyahWindow = { surah: number; ayah: number; toSurah: number; toAyah: number };

const ayahCountOf = (surah: number) => surahAyahCounts[surah - 1] ?? 0;
const ayahKey = (surah: number, ayah: number) => surah * 1000 + ayah;

/** نهاية الجزء = الآية التي قبل بداية الجزء التالي. */
function juzWindows(juzs: number[]): AyahWindow[] {
  const out: AyahWindow[] = [];
  for (const juz of juzs) {
    const start = juzStarts.find((item) => item.juz === juz);
    if (!start) continue;
    const next = juzStarts.find((item) => item.juz === juz + 1);
    let toSurah = 114;
    let toAyah = ayahCountOf(114);
    if (next) {
      if (next.ayah > 1) {
        toSurah = next.surah;
        toAyah = next.ayah - 1;
      } else {
        toSurah = Math.max(1, next.surah - 1);
        toAyah = ayahCountOf(toSurah);
      }
    }
    out.push({ surah: start.surah, ayah: start.ayah, toSurah, toAyah });
  }
  return out;
}

function scopeAyahWindows(scope: QuranScope | undefined): AyahWindow[] | null {
  if (!scope || scope.kind === "all" || scope.kind === "surah") return null;
  if (scope.kind === "juz") {
    const windows = juzWindows(scope.juzs);
    return windows.length ? windows : null;
  }
  const from = {
    surah: Math.max(1, Math.min(114, Number(scope.fromSurah) || 1)),
    ayah: Math.max(1, Number(scope.fromAyah) || 1),
  };
  const to = {
    surah: Math.max(1, Math.min(114, Number(scope.toSurah) || 114)),
    ayah: Math.max(1, Number(scope.toAyah) || 1),
  };
  if (ayahKey(to.surah, to.ayah) < ayahKey(from.surah, from.ayah)) {
    return [{ surah: to.surah, ayah: to.ayah, toSurah: from.surah, toAyah: from.ayah }];
  }
  return [{ surah: from.surah, ayah: from.ayah, toSurah: to.surah, toAyah: to.ayah }];
}

function inAyahWindows(surah: number, ayah: number, windows: AyahWindow[] | null): boolean {
  if (!windows) return true;
  const value = ayahKey(surah, ayah);
  return windows.some(
    (window) => value >= ayahKey(window.surah, window.ayah) && value <= ayahKey(window.toSurah, window.toAyah),
  );
}

/** خيارات أسماء السور: من داخل النطاق فقط عندما يكون النطاق محددًا. */
function surahOptions(name: string, number: number, namesPool: number[] | null, limit = 3): string[] {
  if (!namesPool || !namesPool.length) return similarSurahNames(name, number, limit);
  const near = namesPool
    .filter((n) => n !== number)
    .map((n) => ({ n, name: surahName(n) }))
    .sort((a, b) => Math.abs(a.n - number) - Math.abs(b.n - number))
    .slice(0, limit)
    .map((row) => row.name)
    .filter(Boolean);
  return near.length ? unique(near) : similarSurahNames(name, number, limit);
}

/** أرقام متشابهة قريبة من الإجابة الصحيحة لجعل الخيارات صعبة. */
function numberChoices(value: number, limit = 3): string[] {
  const near = unique([
    value - 1,
    value + 1,
    value - 2,
    value + 2,
    value - 3,
    value + 3,
    value - 5,
    value + 5,
    Math.round(value * 0.8),
    Math.round(value * 1.2),
  ])
    .filter((n) => n > 0 && n !== value)
    .sort((a, b) => Math.abs(a - value) - Math.abs(b - value));
  return shuffle(near.slice(0, 8)).slice(0, limit).map(String);
}

/** أسماء سور صعبة التمييز: المجاورة في الترتيب أو القريبة في عدد الآيات. */
function similarSurahNames(name: string, number: number, limit = 3): string[] {
  const target = surahAyahCounts[number - 1] ?? 0;
  const scored = surahs
    .filter((s) => s.name !== name)
    .map((s) => ({
      name: s.name,
      diff: Math.abs((surahAyahCounts[s.n - 1] ?? 0) - target),
      adj: Math.abs(s.n - number),
    }))
    .sort((a, b) => a.diff - b.diff || a.adj - b.adj);
  const adjacent = surahs.filter((s) => Math.abs(s.n - number) <= 3 && s.name !== name).map((s) => s.name);
  const pool = unique([...adjacent, ...scored.slice(0, 12).map((row) => row.name)]).filter((item) => item !== name);
  return shuffle(pool).slice(0, limit);
}

async function quranSeeds(allowedSurahs?: number[] | null, windows?: AyahWindow[] | null): Promise<Seed[]> {
  const seeds: Seed[] = [];
  const pool = allowedSurahs && allowedSurahs.length
    ? allowedSurahs.filter((n) => n >= 1 && n <= 114)
    : QURAN_SURAHS;
  const batch = shuffle(pool).slice(0, Math.min(QURAN_BATCH, pool.length));
  const loaded = await Promise.all(
    batch.map(async (number) => {
      try {
        const ayahs = await loadHafsSurah(number);
        return { number, ayahs };
      } catch {
        return null;
      }
    }),
  );
  const valid = loaded.filter((item): item is NonNullable<typeof item> => Boolean(item) && item!.ayahs.length > 0);
  /* الآيات داخل النطاق المختار فقط، مع الاحتفاظ بعدد آيات السورة الكامل. */
  const fullCounts = new Map(valid.map((item) => [item.number, item.ayahs.length] as const));
  const scoped = valid
    .map((item) => ({
      ...item,
      ayahs: item.ayahs.filter((row) => inAyahWindows(row.surah, row.ayah, windows ?? null)),
    }))
    .filter((item) => item.ayahs.length > 0);
  if (!scoped.length) return [];
  const namesPool = allowedSurahs && allowedSurahs.length ? scoped.map((item) => item.number) : null;
  /* مصرف كلمات ثابت لخيارات «الكلمة الناقصة» — يُبنى مرة واحدة لكل بناء. */
  const wordPool = unique(
    scoped
      .slice(0, 12)
      .flatMap((item) => item.ayahs)
      .flatMap((item) => item.text.split(/\s+/).filter((word) => word.length >= 3)),
  ).slice(0, 400);
  for (const surah of scoped) {
    const count = fullCounts.get(surah.number) ?? surah.ayahs.length;
    const difficultyOf = (text: string): 1 | 2 | 3 | 4 | 5 => {
      const words = text.split(/\s+/).filter(Boolean).length;
      if (words <= 5) return 1;
      if (words <= 8) return 2;
      if (words <= 12) return 3;
      if (words <= 18) return 4;
      return 5;
    };
    for (const ayah of surah.ayahs) {
      const words = ayah.text.split(/\s+/).filter(Boolean);
      if (words.length < 3 || words.length > 26) continue;
      const difficulty = difficultyOf(ayah.text);
      const reference = `سورة ${surahName(ayah.surah)} — الآية ${ayah.ayah}`;
      const baseId = `q:${ayah.surah}:${ayah.ayah}`;
      const name = surahName(ayah.surah);
      seeds.push({
        category: "quran",
        difficulty,
        type: "mcq",
        prompt: `من أي سورة هذه الآية؟\n«${ayah.text}»`,
        options: shuffle(unique([name, ...surahOptions(name, surah.number, namesPool)])),
        answer: name,
        explanation: `هي من ${name}: ${reference}.`,
        reference,
      });
      if (words.length >= 4) {
        /* ثلاثة مواضع قطع مختلفة لكل آية: تنوّع بلا تكرار لنفس الآية. */
        const cuts = unique([
          Math.max(2, Math.floor(words.length * 0.3)),
          Math.max(2, Math.floor(words.length * 0.4)),
          Math.max(2, Math.floor(words.length * 0.55)),
          Math.max(2, Math.floor(words.length * 0.7)),
          Math.max(2, Math.floor(words.length * 0.85)),
        ]).filter((cut) => cut < words.length);
        for (const cut of cuts) {
          const tail = words.slice(cut).join(" ");
          seeds.push({
            category: "quran",
            difficulty,
            type: "complete",
            prompt: `أكمل الآية: «${words.slice(0, cut).join(" ")} …»`,
            options: [],
            answer: tail,
            explanation: `الآية كاملة: «${ayah.text}».`,
            reference,
          });
        }
        /* كلمة ناقصة: اختر الكلمة الصحيحة في موضعها من الآية. */
        const blankAt = Math.min(words.length - 2, Math.max(1, Math.floor(words.length / 2)));
        const blankWord = words[blankAt];
        /* مموّهات صعبة: كلمات من السورة نفسها بطول قريب، ثم مصرف الكلمات. */
        const sameSurahWords = unique(
          surah.ayahs.flatMap((item) => item.text.split(/\s+/).filter(Boolean)),
        ).filter((word) => word !== blankWord && Math.abs(word.length - blankWord.length) <= 1);
        const distractors = shuffle(
          unique([...sameSurahWords, ...wordPool.filter((word) => word !== blankWord)]),
        ).slice(0, 3);
        if (blankWord && distractors.length === 3) {
          seeds.push({
            category: "quran",
            difficulty: (difficulty <= 2 ? difficulty + 1 : difficulty) as 1 | 2 | 3 | 4 | 5,
            type: "mcq",
            prompt: `اختر الكلمة الناقصة من الآية:\n«${[...words.slice(0, blankAt), "…", ...words.slice(blankAt + 1)].join(" ")}»`,
            options: shuffle([blankWord, ...distractors]),
            answer: blankWord,
            explanation: `الآية كاملة: «${ayah.text}».`,
            reference,
          });
        }
      }
      /* اكتب: اسم السورة من نص آية كاملة (إجابة نصية مفتوحة). */
      seeds.push({
        category: "quran",
        difficulty: difficulty >= 4 ? 5 : ((difficulty + 1) as 1 | 2 | 3 | 4 | 5),
        type: "write",
        prompt: `اكتب اسم السورة التي وردت فيها هذه الآية:\n«${ayah.text}»`,
        options: [],
        answer: name,
        explanation: `الآية من سورة ${name} (${reference}).`,
        reference,
      });
      if (words.length >= 4) {
        seeds.push({
          category: "quran",
          difficulty: difficulty >= 4 ? 5 : ((difficulty + 1) as 1 | 2 | 3 | 4 | 5),
          type: "write",
          prompt: `اكتب اسم السورة التي تبدأ بهذه الكلمات:\n«${words.slice(0, Math.min(5, words.length)).join(" ")} …»`,
          options: [],
          answer: name,
          explanation: `بداية سورة ${name} (${reference}).`,
          reference,
        });
      }
      const other = shuffle(valid.filter((item) => item.number !== surah.number))[0];
      if (other) {
        const claimed = Math.random() < 0.5 ? surahName(other.number) : name;
        seeds.push({
          category: "quran",
          difficulty,
          type: "truefalse",
          prompt: `هل هذه الآية من سورة ${claimed}؟\n«${ayah.text}»`,
          options: ["صح", "خطأ"],
          answer: claimed === name ? "صح" : "خطأ",
          explanation: `الآية من ${name} (${reference}).`,
          reference,
        });
      }
      if (count > 1) {
        seeds.push({
          category: "quran",
          difficulty: (difficulty <= 3 ? difficulty + 1 : 5) as 1 | 2 | 3 | 4 | 5,
          type: "numbers",
          prompt: `كم عدد آيات سورة ${name}؟`,
          numeric: true,
          options: shuffle([String(count), ...numberChoices(count)]),
          answer: String(count),
          explanation: `سورة ${name} عدد آياتها ${count} آية في المصحف.`,
          reference: "المصحف الشريف — عدد الآيات.",
        });
      }
      void baseId;
    }
  }
  /* ------------------- أسئلة الأرقام في كل فئة ------------------- */
  seeds.push({
    category: "quran",
    difficulty: 1,
    type: "numbers",
    numeric: true,
    prompt: "كم عدد سور القرآن الكريم؟",
    options: shuffle([String(surahs.length), ...numberChoices(surahs.length)]),
    answer: String(surahs.length),
    explanation: "القرآن الكريم ١١٤ سورة.",
    reference: "المصحف الشريف — ترتيب السور.",
  });
  seeds.push({
    category: "quran",
    difficulty: 2,
    type: "numbers",
    numeric: true,
    prompt: "كم عدد أجزاء القرآن الكريم؟",
    options: shuffle(["30", ...numberChoices(30)]),
    answer: "30",
    explanation: "القرآن مقسوم إلى ٣٠ جزءًا.",
    reference: "المصحف الشريف — الأجزاء.",
  });
  for (const surah of valid) {
    const name = surahName(surah.number);
    const count = surah.ayahs.length;
    const juz = juzOfSurah(surah.number);
    const level = (Math.ceil(surah.number / 23) as 1 | 2 | 3 | 4 | 5) || 1;
    seeds.push({
      category: "quran",
      difficulty: (level <= 3 ? level + 1 : 5) as 1 | 2 | 3 | 4 | 5,
      type: "numbers",
      numeric: true,
      prompt: `ما رقم سورة ${name} في المصحف؟`,
      options: shuffle([String(surah.number), ...numberChoices(surah.number)]),
      answer: String(surah.number),
      explanation: `${name} هي السورة رقم ${surah.number}.`,
      reference: "المصحف الشريف — ترتيب السور.",
    });
    seeds.push({
      category: "quran",
      difficulty: (level <= 2 ? level + 1 : 4) as 1 | 2 | 3 | 4 | 5,
      type: "numbers",
      numeric: true,
      prompt: `في أي جزء تقع سورة ${name}؟`,
      options: shuffle([String(juz), ...numberChoices(juz)]),
      answer: String(juz),
      explanation: `سورة ${name} تقع في الجزء ${juz}.`,
      reference: "المصحف الشريف — الأجزاء.",
    });
    const nextSurah = surahs[surah.number] ?? surahs[0];
    seeds.push({
      category: "quran",
      difficulty: level,
      type: "mcq",
      prompt: `أي سورة تلي سورة ${name} في ترتيب المصحف؟`,
      options: shuffle(unique([nextSurah.name, ...similarSurahNames(nextSurah.name, nextSurah.n)])),
      answer: nextSurah.name,
      explanation: `بعد ${name} تأتي ${nextSurah.name}.`,
      reference: "المصحف الشريف — ترتيب السور.",
    });
    seeds.push({
      category: "quran",
      difficulty: 4,
      type: "mcq",
      numeric: true,
      prompt: `أي سورة عدد آياتها ${count} آية؟`,
      options: shuffle(
        unique([
          name,
          ...surahs
            .filter((s) => s.name !== name)
            .sort((a, b) => Math.abs((surahAyahCounts[a.n - 1] ?? 0) - count) - Math.abs((surahAyahCounts[b.n - 1] ?? 0) - count))
            .slice(0, 3)
            .map((s) => s.name),
        ]),
      ),
      answer: name,
      explanation: `سورة ${name} ${count} آية.`,
      reference: "المصحف الشريف — عدد الآيات.",
    });
    for (const ayah of surah.ayahs) {
      seeds.push({
        category: "quran",
        difficulty: (level <= 2 ? level + 1 : 4) as 1 | 2 | 3 | 4 | 5,
        type: "numbers",
        numeric: true,
        prompt: `ما رقم هذه الآية في سورة ${name}؟\n«${ayah.text}»`,
        options: shuffle([String(ayah.ayah), ...numberChoices(ayah.ayah)]),
        answer: String(ayah.ayah),
        explanation: `هي الآية ${ayah.ayah} من سورة ${name}.`,
        reference: `سورة ${name} — الآية ${ayah.ayah}.`,
      });
      seeds.push({
        category: "quran",
        difficulty: (level <= 3 ? level + 1 : 5) as 1 | 2 | 3 | 4 | 5,
        type: "numbers",
        numeric: true,
        prompt: `كم عدد آيات السورة التي وردت فيها هذه الآية؟\n«${ayah.text}»`,
        options: shuffle([String(count), ...numberChoices(count)]),
        answer: String(count),
        explanation: `عدد آيات سورة ${name} ${count} آية.`,
        reference: "المصحف الشريف — عدد الآيات.",
      });
    }
  }
  /* أسئلة آية-فقط (لا حقائق عامة خارج نص المصحف). */
  const quranFacts: Seed[] = [
    { category: "quran", difficulty: 1, type: "mcq", prompt: "كم عدد سور القرآن الكريم؟", options: ["١١٠", "١١٤", "١٢٠", "١٠٠"], answer: "١١٤", explanation: "القرآن الكريم يحتوي على ١١٤ سورة.", reference: "المصحف الشريف — ترتيب السور." },
    { category: "quran", difficulty: 1, type: "mcq", prompt: "كم عدد أجزاء (أجراز) القرآن؟", options: ["٢٨", "٣٠", "٣٢", "٢٥"], answer: "٣٠", explanation: "القرآن مقسوم إلى ٣٠ جزءًا.", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 2, type: "mcq", prompt: "ما هي أطول سورة في القرآن؟", options: ["آل عمران", "البقرة", "النساء", "المائدة"], answer: "البقرة", explanation: "سورة البقرة أطول سور القرآن (٢٨٦ آية).", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 2, type: "mcq", prompt: "ما هي أقصر سورة في القرآن؟", options: ["الكوثر", "النصر", "الإخلاص", "الفلق"], answer: "الكوثر", explanation: "سورة الكوثر أقصر سور القرآن (٣ آيات).", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 3, type: "mcq", prompt: "أي سورة لا تبدأ بالبسملة؟", options: ["التوبة", "النساء", "البقرة", "آل عمران"], answer: "التوبة", explanation: "سورة التوبة هي السورة التي لا تبدأ بالبسملة.", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 3, type: "mcq", prompt: "ما هي السورة التي تُسمّى \"قلب القرآن\"؟", options: ["يس", "الرحمن", "الواقعة", "الملك"], answer: "يس", explanation: "سورة يس تُسمّى \"قلب القرآن\".", reference: "الترمذي." },
    { category: "quran", difficulty: 4, type: "mcq", prompt: "كم عدد سجدات التلاوة في القرآن؟", options: ["١٠", "١٤", "١٥", "١٢"], answer: "١٤", explanation: "سجدات التلاوة في القرآن ١٤ سجدة.", reference: "علوم القرآن." },
    { category: "quran", difficulty: 4, type: "mcq", prompt: "في أي سورة وردت آية الكرسي؟", options: ["آل عمران", "البقرة", "النساء", "المائدة"], answer: "البقرة", explanation: "آية الكرسي في سورة البقرة (آية ٢٥٥).", reference: "القرآن: البقرة ٢٥٥." },
    { category: "quran", difficulty: 5, type: "mcq", prompt: "أي سورة تُسمّى \"عروس القرآن\"؟", options: ["الرحمن", "يس", "الواقعة", "الملك"], answer: "الرحمن", explanation: "سورة الرحمن تُسمّى \"عروس القرآن\".", reference: "علوم القرآن." },
    { category: "quran", difficulty: 1, type: "mcq", prompt: "كم عدد صفحات المصحف (تقريبًا)؟", options: ["٦٠٠", "٦٠٤", "٦١٠", "٦٢٠"], answer: "٦٠٤", explanation: "المصحف ٦٠٤ صفحات.", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 1, type: "mcq", prompt: "كم عدد أحزاب القرآن؟", options: ["٥٠", "٦٠", "٧٠", "٨٠"], answer: "٦٠", explanation: "القرآن مقسوم إلى ٦٠ حزبًا.", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 2, type: "mcq", prompt: "أي سورة تُسمّى \"السبع المثاني\"؟", options: ["الفاتحة", "البقرة", "يس", "الرحمن"], answer: "الفاتحة", explanation: "الفاتحة تُسمّى السبع المثاني.", reference: "القرآن: الحجر ٨٧." },
    { category: "quran", difficulty: 2, type: "mcq", prompt: "أي سورة تُسمّى \"قلب القرآن\"؟", options: ["يس", "الرحمن", "الواقعة", "الملك"], answer: "يس", explanation: "سورة يس تُسمّى قلب القرآن.", reference: "الترمذي." },
    { category: "quran", difficulty: 3, type: "mcq", prompt: "أي سورة تُسمّى \"عروس القرآن\"؟", options: ["الرحمن", "يس", "الواقعة", "الملك"], answer: "الرحمن", explanation: "سورة الرحمن عروس القرآن.", reference: "علوم القرآن." },
    { category: "quran", difficulty: 3, type: "mcq", prompt: "أي سورة لا تبدأ بالبسملة؟", options: ["التوبة", "النساء", "البقرة", "آل عمران"], answer: "التوبة", explanation: "سورة التوبة لا تبدأ بالبسملة.", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 4, type: "mcq", prompt: "ما هي السورة التي تُسمّى \"المنجية\"؟", options: ["الملك", "الواقعة", "يس", "الرحمن"], answer: "الملك", explanation: "سورة الملك تُسمّى المنجية (تنجي من عذاب القبر).", reference: "الترمذي." },
    { category: "quran", difficulty: 4, type: "mcq", prompt: "ما هي السورة التي تُسمّى \"الواقية\"؟", options: ["الواقعة", "الملك", "يس", "الرحمن"], answer: "الواقعة", explanation: "سورة الواقعة تُسمّى الواقية.", reference: "علوم القرآن." },
    { category: "quran", difficulty: 5, type: "mcq", prompt: "كم مرة ذُكرت كلمة \"القرآن\" في القرآن؟", options: ["٦٨", "٧٠", "٧٢", "٧٤"], answer: "٧٠", explanation: "ذُكرت كلمة القرآن ٧٠ مرة.", reference: "علوم القرآن." },
    { category: "quran", difficulty: 5, type: "mcq", prompt: "أي سورة تُسمّى \"الباقية\"؟", options: ["الرحمن", "يس", "الواقعة", "الملك"], answer: "الرحمن", explanation: "سورة الرحمن تُسمّى الباقية (لما فيها من تكرار «فبأي آلاء ربكما تكذبان»).", reference: "علوم القرآن." },
    { category: "quran", difficulty: 3, type: "truefalse", prompt: "سورة الفاتحة هي السورة الأولى في المصحف.", options: ["صح", "خطأ"], answer: "صح", explanation: "الفاتحة أول سور المصحف.", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 4, type: "truefalse", prompt: "سورة التوبة هي السورة التي لا تبدأ بالبسملة.", options: ["صح", "خطأ"], answer: "صح", explanation: "التوبة لا تبدأ بالبسملة.", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 2, type: "mcq", prompt: "ما هي أطول سورة؟", options: ["آل عمران", "البقرة", "النساء", "المائدة"], answer: "البقرة", explanation: "البقرة أطول سور (٢٨٦ آية).", reference: "المصحف الشريف." },
    { category: "quran", difficulty: 2, type: "mcq", prompt: "ما هي أقصر سورة؟", options: ["الكوثر", "النصر", "الإخلاص", "الفلق"], answer: "الكوثر", explanation: "الكوثر أقصر سور (٣ آيات).", reference: "المصحف الشريف." },
    /* متشابهات (Mutashabihat) — تمييز آيات متشابهة، صعوبة تصاعدية */
    { category: "quran", difficulty: 1, type: "mcq", prompt: "أي سورة تبدأ بـ «الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ»؟", options: ["الفاتحة", "الأنعام", "الزمر", "فاطر"], answer: "الفاتحة", explanation: "الفاتحة تبدأ بالحمد.", reference: "القرآن: الفاتحة ٢." },
    { category: "quran", difficulty: 1, type: "mcq", prompt: "أي سورة تبدأ بـ «تَبَارَكَ الَّذِي بِيَدِهِ الْمُلْكُ»؟", options: ["الملك", "الفرقان", "الروم", "يس"], answer: "الملك", explanation: "الملك تبدأ بـ «تبارك».", reference: "القرآن: الملك ١." },
    { category: "quran", difficulty: 2, type: "mcq", prompt: "أي سورة contains «لَا إِلَهَ إِلَّا أَنتَ سُبْحَانَكَ إِنِّي كُنتُ مِنَ الظَّالِمِينَ»؟", options: ["الأنبياء", "القصص", "يونس", "النمل"], answer: "الأنبياء", explanation: "دعاء يونس في الأنبياء.", reference: "القرآن: الأنبياء ٨٧." },
    { category: "quran", difficulty: 2, type: "truefalse", prompt: "آية «وَمَن يَتَّقِ اللَّهَ يَجْعَل لَّهُ مَخْرَجًا» في سورة الطلاق." , options: ["صح", "خطأ"], answer: "صح", explanation: "الطلاق ٢.", reference: "القرآن: الطلاق ٢." },
    { category: "quran", difficulty: 3, type: "mcq", prompt: "أي سورة contains «إِنَّ مَعَ الْعُسْرِ يُسْرًا»؟", options: ["الشرح", "الضحى", "الليل", "الفلق"], answer: "الشرح", explanation: "الشرح ٥-٦.", reference: "القرآن: الشرح ٥." },
    { category: "quran", difficulty: 3, type: "mcq", prompt: "أي سورة contains «وَالضُّحَىٰ * وَاللَّيْلِ إِذَا سَجَىٰ»؟", options: ["الضحى", "الليل", "الشرح", "العلق"], answer: "الضحى", explanation: "الضحى ١-٢.", reference: "القرآن: الضحى ١." },
    { category: "quran", difficulty: 3, type: "mcq", prompt: "أي سورة contains «اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ»؟", options: ["العلق", "القدر", "القلم", "الشرح"], answer: "العلق", explanation: "العلق ١.", reference: "القرآن: العلق ١." },
    { category: "quran", difficulty: 4, type: "mcq", prompt: "أي سورة contains «فَأَيْنَ تَذْهَبُونَ»؟", options: ["التكوير", "الانفطار", "الانشقاق", "البروج"], answer: "التكوير", explanation: "التكوير ٢٦.", reference: "القرآن: التكوير ٢٦." },
    { category: "quran", difficulty: 4, type: "mcq", prompt: "أي سورة contains «إِذَا السَّمَاءُ انشَقَّتْ»؟", options: ["الانشقاق", "الانفطار", "التكوير", "الزلزلة"], answer: "الانشقاق", explanation: "الانشقاق ١.", reference: "القرآن: الانشقاق ١." },
    { category: "quran", difficulty: 4, type: "mcq", prompt: "أي سورة contains «إِذَا زُلْزِلَتِ الْأَرْضُ زِلْزَالَهَا»؟", options: ["الزلزلة", "القارعة", "العاديات", "التكاثر"], answer: "الزلزلة", explanation: "الزلزلة ١.", reference: "القرآن: الزلزلة ١." },
    { category: "quran", difficulty: 5, type: "mcq", prompt: "أي سورة contains «إِذَا وَقَعَتِ الْوَاقِعَةُ»؟", options: ["الواقعة", "القمر", "الرحمن", "الحديد"], answer: "الواقعة", explanation: "الواقعة ١.", reference: "القرآن: الواقعة ١." },
    { category: "quran", difficulty: 5, type: "mcq", prompt: "أي سورة contains «سَبَّحَ لِلَّهِ مَا فِي السَّمَاوَاتِ وَمَا فِي الْأَرْضِ»؟", options: ["الحديد", "الحشر", "الأعلى", "الجمعة"], answer: "الحديد", explanation: "الحديد ١.", reference: "القرآن: الحديد ١." },
    { category: "quran", difficulty: 2, type: "truefalse", prompt: "سورة «قُلْ هُوَ اللَّهُ أَحَدٌ» تُسمّى الإخلاص.", options: ["صح", "خطأ"], answer: "صح", explanation: "الإخلاص.", reference: "القرآن: الإخلاص." },
    { category: "quran", difficulty: 3, type: "mcq", prompt: "كم آية في سورة «الكوثر»؟", options: ["٢", "٣", "٤", "٥"], answer: "٣", explanation: "الكوثر ٣ آيات.", reference: "القرآن: الكوثر." },
    { category: "quran", difficulty: 4, type: "mcq", prompt: "أي سورة contain «وَمَا أَدْرَاكَ مَا سَقَرُ»؟", options: ["المدثر", "المزمل", "القيامة", "الانسان"], answer: "المدثر", explanation: "المدثر ٢٧.", reference: "القرآن: المدثر ٢٧." },
    { category: "quran", difficulty: 5, type: "mcq", prompt: "أي سورة contains «إِنَّا أَنزَلْنَاهُ فِي لَيْلَةِ الْقَدْرِ»؟", options: ["القدر", "الدخان", "البقرة", "الإسراء"], answer: "القدر", explanation: "القدر ١.", reference: "القرآن: القدر ١." },
  ];
  /* تبقى فقط أسئلة مبنية على نص آية من المصحف، أو أسئلة أرقام تُحجب في المباراة العامة. */
  /* الحقائق الثابتة لا تُقبل إلا إذا كان نص الآية المذكور في السؤال داخل النطاق. */
  const scopedTexts = scoped.flatMap((item) => item.ayahs.map((ayah) => normalizeQuranWord(ayah.text)));
  const quoteInScope = (prompt: string): boolean => {
    const quote = /«([^»]+)»/.exec(prompt)?.[1];
    if (!quote) return false;
    const needle = normalizeQuranWord(quote);
    if (needle.length < 6) return false;
    return scopedTexts.some((text) => text.includes(needle));
  };
  seeds.push(
    ...quranFacts
      .filter((seed) => quoteInScope(seed.prompt))
      .map((seed) => {
        const prompt = seed.prompt.replace(/ contains /g, " وردت فيها ");
        return /^كم عدد/.test(prompt) ? { ...seed, prompt, numeric: true } : { ...seed, prompt };
      }),
  );
  /* الأنواع القرآنية الثلاثة الإضافية، مبنية من نص المصحف المضمّن فقط. */
  seeds.push(...mutashabihatFromSurahs(scoped, namesPool));
  seeds.push(...errorSeedsFromSurahs(scoped));

  /* ترتيب آيتين متتاليتين: لا يُذكر اسم السورة في السؤال، ويُناسب الوقت طول الآيتين. */
  for (const surah of scoped) {
    for (let i = 0; i + 1 < surah.ayahs.length; i += 2) {
      const a = surah.ayahs[i];
      const b = surah.ayahs[i + 1];
      const text = `${a.text} ${b.text}`;
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length < 8 || words.length > 24) continue;
      seeds.push({
        category: "quran",
        difficulty: (words.length >= 16 ? 5 : words.length >= 12 ? 4 : 3) as 1 | 2 | 3 | 4 | 5,
        type: "order",
        prompt: "رتّب كلمات الآيتين كما في المصحف الشريف (بلا اسم للسورة).",
        options: [],
        answer: text,
        explanation: `الآيتان كاملتان: «${text}».`,
        reference: `سورة ${surahName(surah.number)} — الآيتان ${a.ayah} و${b.ayah}.`,
        words,
      });
    }
  }
  return seeds;
}

/* ------------------------------------------------------------------ */
/* أنواع قرآنية إضافية: المتشابهات، واكتشاف الدخيل — من نص المصحف فقط   */
/* ------------------------------------------------------------------ */

function normalizeQuranWord(word: string): string {
  return word
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .replace(/[^\u0621-\u064A]/g, "");
}

/** متشابهات حقيقية: آيتان تشتركان في افتتاح أربع كلمات من سورتين مختلفتين. */
function mutashabihatFromSurahs(
  valid: Array<{ number: number; ayahs: Array<{ surah: number; ayah: number; text: string }> }>,
  namesPool?: number[] | null,
): Seed[] {
  const buckets = new Map<string, Array<{ surah: number; ayah: number; text: string; words: string[] }>>();
  for (const surah of valid) {
    for (const ayah of surah.ayahs) {
      const words = ayah.text.split(/\s+/).filter(Boolean);
      if (words.length < 6) continue;
      const key = words.slice(0, 4).map(normalizeQuranWord).join(" ");
      if (key.replace(/\s/g, "").length < 10) continue;
      const list = buckets.get(key) ?? [];
      list.push({ surah: ayah.surah, ayah: ayah.ayah, text: ayah.text, words });
      buckets.set(key, list);
    }
  }
  const seeds: Seed[] = [];
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    const base = list[0];
    const twin = list.find((row) => row.surah !== base.surah);
    if (!twin) continue;
    const baseName = surahName(base.surah);
    const twinName = surahName(twin.surah);
    const options = shuffle(unique([baseName, twinName, ...surahOptions(baseName, base.surah, namesPool ?? null, 3)]));
    if (options.length < 3) continue;
    const baseLength = base.words.length;
    seeds.push({
      category: "quran",
      difficulty: (baseLength >= 16 ? 5 : baseLength >= 12 ? 4 : baseLength >= 9 ? 3 : 2) as 1 | 2 | 3 | 4 | 5,
      type: "mutashabihat",
      prompt: `أي سورة وردت فيها هذه الآية؟\n«${base.text}»`,
      options,
      answer: baseName,
      explanation: `هي من سورة ${baseName} (${base.ayah}). ويشابه افتتاحها قوله تعالى في سورة ${twinName}: «${twin.text}» (${twin.ayah}).`,
      reference: `سورة ${baseName} — الآية ${base.ayah}؛ ويقابلها سورة ${twinName} — الآية ${twin.ayah}.`,
    });
    if (list.length > 2) {
      const third = list.find((row) => row.surah !== base.surah && row.ayah !== twin.ayah);
      if (third) {
        const thirdName = surahName(third.surah);
        seeds.push({
          category: "quran",
          difficulty: 4,
          type: "mutashabihat",
          prompt: `أي سورة وردت فيها هذه الآية؟\n«${third.text}»`,
          options: shuffle(unique([thirdName, baseName, twinName, ...surahOptions(thirdName, third.surah, namesPool ?? null, 2)])),
          answer: thirdName,
          explanation: `هي من سورة ${thirdName} (${third.ayah})، وتتقارب ألفاظها مع آيات في ${baseName} و${twinName}.`,
          reference: `سورة ${thirdName} — الآية ${third.ayah}.`,
        });
      }
    }
  }
  return seeds;
}

/** اكتشاف الكلمة الدخيلة: كلمة ليست من الآية المعروضة، مع بقاء نص المصحف كما هو. */
function errorSeedsFromSurahs(
  valid: Array<{ number: number; ayahs: Array<{ surah: number; ayah: number; text: string }> }>,
): Seed[] {
  const seeds: Seed[] = [];
  for (const surah of valid) {
    const surahWords = unique(
      surah.ayahs.flatMap((item) => item.text.split(/\s+/).filter((word) => word.length >= 3)),
    );
    for (const ayah of surah.ayahs) {
      const words = ayah.text.split(/\s+/).filter(Boolean);
      if (words.length < 4 || words.length > 24) continue;
      const at = (surah.number + ayah.ayah) % Math.max(1, words.length - 2) + 1;
      const real = words[at];
      if (!real) continue;
      const intruders = surahWords.filter(
        (word) => word !== real && !words.includes(word) && Math.abs(normalizeQuranWord(word).length - normalizeQuranWord(real).length) <= 2,
      );
      if (!intruders.length) continue;
      const intruder = intruders[(surah.number * 7 + ayah.ayah) % intruders.length];
      const genuine = unique([real, words[at + 1], words[at - 1], words[0]]).filter((word) => word && word !== intruder);
      const options = shuffle(unique([intruder, ...genuine.slice(0, 3)]));
      if (options.length < 3) continue;
      seeds.push({
        category: "quran",
        difficulty: (words.length >= 16 ? 5 : words.length >= 12 ? 4 : 3) as 1 | 2 | 3 | 4 | 5,
        type: "error",
        prompt: `أي هذه الكلمات ليست من الآية؟\n«${ayah.text}»`,
        options,
        answer: intruder,
        explanation: `الكلمة «${intruder}» ليست من الآية؛ ونص المصحف: «${ayah.text}».`,
        reference: `سورة ${surahName(surah.number)} — الآية ${ayah.ayah}.`,
      });
    }
  }

  /* ترتيب آيات: رتّب ٢–٣ آيات متجاورة كما في المصحف. */
  for (const surah of valid) {
    for (let ai = 0; ai < surah.ayahs.length - 1; ai += 1) {
      const a = surah.ayahs[ai];
      const b = surah.ayahs[ai + 1];
      if (!a || !b) continue;
      const verses = [a.text, b.text];
      const c = surah.ayahs[ai + 2];
      if (c && Math.random() < 0.4) verses.push(c.text);
      if (verses.length < 2) continue;
      const d = (a.text.split(/\s+/).length >= 4 ? 3 : 2) as 1 | 2 | 3 | 4 | 5;
      seeds.push({
        category: "quran",
        difficulty: Math.min(5, d + 1) as 1 | 2 | 3 | 4 | 5,
        type: "order",
        prompt: `رتّب الآيات كما في المصحف:\n«${verses.map((v) => v.slice(0, 40)).join(" … ")}»`,
        options: [],
        answer: verses.join(" "),
        words: shuffle([...verses]),
        explanation: `الترتيب الصحيح: «${verses.join(" — ")}».`,
        reference: `سورة ${surahName(surah.number)} — الآيات ${a.ayah}–${b.ayah}.`,
      });
    }
  }

  return seeds;
}

function surahFactSeeds(): Seed[] {
  const seeds: Seed[] = [];
  const names = surahs.map((s) => s.name);
  const nums = surahs.map((s) => s.n);
  const counts = surahAyahCounts;
  const juzs = Array.from({ length: 30 }, (_, i) => i + 1);
  for (const s of surahs) {
    const n = s.n;
    const name = s.name;
    const count = counts[n - 1] ?? 0;
    const juz = juzOfSurah(n);
    const diff = (Math.ceil(n / 23) as 1 | 2 | 3 | 4 | 5) || 1;
    // name from number
    const nameOpts = shuffle(unique([name, ...shuffle(names.filter((x) => x !== name)).slice(0, 3)]));
    seeds.push({ category: "surahjuz", difficulty: diff, type: "mcq", prompt: `ما اسم السورة رقم ${n}؟`, options: nameOpts, answer: name, explanation: `السورة رقم ${n} هي ${name}.`, reference: "المصحف الشريف — ترتيب السور." });
    // number from name
    const numOpts = shuffle(unique([n, ...shuffle(nums.filter((x) => x !== n)).slice(0, 3)]));
    seeds.push({ category: "surahjuz", difficulty: diff, type: "mcq", prompt: `ما رقم سورة ${name}؟`, options: numOpts.map(String), answer: String(n), explanation: `${name} هي السورة رقم ${n}.`, reference: "المصحف الشريف — ترتيب السور." });
    // ayah count
    if (count > 0) {
      const countOpts = shuffle(unique([count, ...shuffle(counts.filter((x) => x !== count && x > 0)).slice(0, 3)]));
      seeds.push({ category: "surahjuz", difficulty: diff, type: "mcq", prompt: `كم آية في سورة ${name}؟`, options: countOpts.map(String), answer: String(count), explanation: `سورة ${name} ${count} آية.`, reference: "المصحف الشريف — عدد الآيات." });
    }
    // juz
    const juzOpts = shuffle(unique([juz, ...shuffle(juzs.filter((x) => x !== juz)).slice(0, 3)]));
    seeds.push({ category: "surahjuz", difficulty: diff, type: "mcq", prompt: `في أي جزء تقع سورة ${name}؟`, options: juzOpts.map(String), answer: String(juz), explanation: `سورة ${name} في الجزء ${juz}.`, reference: "المصحف الشريف — الأجزاء." });
  }
  /* حقائق عن الأجزاء */
  for (let j = 1; j <= 30; j += 1) {
    const start = juzStarts.find((x) => x.juz === j);
    if (!start) continue;
    const sName = surahName(start.surah);
    seeds.push({ category: "surahjuz", difficulty: 2, type: "mcq", prompt: `أي سورة يبدأ بها الجزء ${j}؟`, options: shuffle(unique([sName, ...shuffle(names.filter((x) => x !== sName)).slice(0, 3)])), answer: sName, explanation: `الجزء ${j} يبدأ بسورة ${sName} (آية ${start.ayah}).`, reference: "المصحف الشريف — الأجزاء." });
  }
  return seeds;
}

function mutashabihatSeeds(): Seed[] {
  return [
    { category: "mutashabihat", difficulty: 2, type: "mcq", prompt: "أي سورة contains «لَا إِلَهَ إِلَّا أَنتَ سُبْحَانَكَ إِنِّي كُنتُ مِنَ الظَّالِمِينَ»؟", options: ["الأنبياء", "القصص", "يونس", "النمل"], answer: "الأنبياء", explanation: "دعاء يونس في الأنبياء (٨٧).", reference: "القرآن: الأنبياء ٨٧." },
    { category: "mutashabihat", difficulty: 3, type: "mcq", prompt: "أي سورة contains «إِنَّ مَعَ الْعُسْرِ يُسْرًا»؟", options: ["الشرح", "الضحى", "الليل", "الفلق"], answer: "الشرح", explanation: "الشرح ٥-٦.", reference: "القرآن: الشرح ٥." },
    { category: "mutashabihat", difficulty: 3, type: "mcq", prompt: "أي سورة contains «وَالضُّحَىٰ»؟", options: ["الضحى", "الليل", "الشرح", "العلق"], answer: "الضحى", explanation: "الضحى ١.", reference: "القرآن: الضحى ١." },
    { category: "mutashabihat", difficulty: 4, type: "mcq", prompt: "أي سورة contains «فَأَيْنَ تَذْهَبُونَ»؟", options: ["التكوير", "الانفطار", "الانشقاق", "البروج"], answer: "التكوير", explanation: "التكوير ٢٦.", reference: "القرآن: التكوير ٢٦." },
    { category: "mutashabihat", difficulty: 4, type: "mcq", prompt: "أي سورة contains «إِذَا السَّمَاءُ انشَقَّتْ»؟", options: ["الانشقاق", "الانفطار", "التكوير", "الزلزلة"], answer: "الانشقاق", explanation: "الانشقاق ١.", reference: "القرآن: الانشقاق ١." },
    { category: "mutashabihat", difficulty: 5, type: "mcq", prompt: "أي سورة contains «إِذَا وَقَعَتِ الْوَاقِعَةُ»؟", options: ["الواقعة", "القمر", "الرحمن", "الحديد"], answer: "الواقعة", explanation: "الواقعة ١.", reference: "القرآن: الواقعة ١." },
    { category: "mutashabihat", difficulty: 2, type: "truefalse", prompt: "سورة «قُلْ هُوَ اللَّهُ أَحَدٌ» تُسمّى الإخلاص.", options: ["صح", "خطأ"], answer: "صح", explanation: "الإخلاص.", reference: "القرآن: الإخلاص." },
    { category: "mutashabihat", difficulty: 3, type: "mcq", prompt: "أي سورة contains «إِنَّا أَنزَلْنَاهُ فِي لَيْلَةِ الْقَدْرِ»؟", options: ["القدر", "الدخان", "البقرة", "الإسراء"], answer: "القدر", explanation: "القدر ١.", reference: "القرآن: القدر ١." },
  ];
}

function tajweedSeeds(): Seed[] {
  return [
    { category: "tajweed", difficulty: 1, type: "mcq", prompt: "ما حكم النون الساكنة قبل باء (ب)؟", options: ["إقلاب", "إدغام", "إظهار", "إخفاء"], answer: "إقلاب", explanation: "النون الساكنة/التنوين قبل باء يُقلّب ميمًا.", reference: "تحفة الأطفال — الإقلاب." },
    { category: "tajweed", difficulty: 1, type: "mcq", prompt: "ما حكم النون الساكنة قبل ياء (ي)؟", options: ["إظهار", "إدغام", "إخفاء", "إقلاب"], answer: "إظهار", explanation: "قبل حروف الحلق (ء ه ع ح غ خ) إظهار.", reference: "تحفة الأطفال — الإظهار." },
    { category: "tajweed", difficulty: 2, type: "mcq", prompt: "ما حكم الميم الساكنة قبل باء (ب)؟", options: ["إقلاب (شفوي)", "إدغام", "إظهار", "إخفاء"], answer: "إقلاب (شفوي)", explanation: "الميم الساكنة before باء: إقلاب شفوي.", reference: "تحفة الأطفال — ميم ساكنة." },
    { category: "tajweed", difficulty: 2, type: "mcq", prompt: "ما هو القلقلة؟", options: ["اضطراب صوت عند سكون قطب جد", "مطالة صوت", "غلظة", "رقة"], answer: "اضطراب صوت عند سكون قطب جد", explanation: "القلقلة في حروف قطب جد.", reference: "تحفة الأطفال — القلقلة." },
    { category: "tajweed", difficulty: 3, type: "mcq", prompt: "ما هي حروف المد (الأحرف المدية)؟", options: ["أ و ي", "ء ه ع ح غ خ", "ق ط ب ج د", "م ن و ي"], answer: "أ و ي", explanation: "حروف المد: الألف والواو والياء.", reference: "تحفة الأطفال — المد." },
    { category: "tajweed", difficulty: 3, type: "mcq", prompt: "ما هو الغنة؟", options: ["صوت nasal في النون والميم", "تشديد", "تفخيم", "ترقيق"], answer: "صوت nasal في النون والميم", explanation: "الغنة في النون والميم مشدّدتين أو ساكنتين.", reference: "تحفة الأطفال — الغنة." },
    { category: "tajweed", difficulty: 4, type: "mcq", prompt: "ما حكم النون الساكنة قبل جيم (ج)؟", options: ["إدغام ( بغنة )", "إخفاء", "إظهار", "إقلاب"], answer: "إدغام ( بغنة )", explanation: "قبل يرملون: إدغام بغنّة.", reference: "تحفة الأطفال — الإدغام." },
    { category: "tajweed", difficulty: 5, type: "mcq", prompt: "ما الفرق بين المد العارض للسكون والمد Lazim?", options: ["العارض للسكون occurs before a sukun at word end; Lazim is permanent", "لا فرق", "العارض أطول", "Lazim أقصر"], answer: "العارض للسكون occurs before a sukun at word end; Lazim is permanent", explanation: "المد العارض للسكون عند وقف، والمد لازم دائم.", reference: "تحفة الأطفال — المدود." },
  ];
}

function rulingsSeeds(): Seed[] {
  return [
    { category: "rulings", difficulty: 2, type: "mcq", prompt: "ما حكم قراءة الفاتحة في الصلاة؟", options: ["واجبة في كل ركعة", "سنة", "مكروهة", "مباحة"], answer: "واجبة في كل ركعة", explanation: "قراءة الفاتحة واجبة في كل ركعة.", reference: "البخاري — لا صلاة لمن لم يقرأ بفاتحة الكتاب." },
    { category: "rulings", difficulty: 3, type: "mcq", prompt: "متى تجب سجدة التلاوة؟", options: ["عند قراءة/سماع آية سجدة", "في كل صلاة", "عند الوضوء", "عند النوم"], answer: "عند قراءة/سماع آية سجدة", explanation: "سجدة التلاوة عند آيات السجود.", reference: "علوم القرآن — سجدات التلاوة." },
    { category: "rulings", difficulty: 3, type: "truefalse", prompt: "سجود التلاوة واجب على القارئ والمستمع.", options: ["صح", "خطأ"], answer: "صح", explanation: "السجود واجب على القارئ والمستمع (عند جمهور).", reference: "فقه worship." },
    { category: "rulings", difficulty: 4, type: "mcq", prompt: "كم سجدة تلاوة في القرآن؟", options: ["١٠", "١٤", "١٥", "١٢"], answer: "١٤", explanation: "١٤ سجدة تلاوة.", reference: "علوم القرآن." },
  ];
}

function vocabularySeeds(): Seed[] {
  return [
    { category: "vocabulary", difficulty: 2, type: "mcq", prompt: "ما معنى «الرَّحْمَنِ»؟", options: ["ذو الرحمة العامة", "الغفور", "العلیم", "الخالق"], answer: "ذو الرحمة العامة", explanation: "الرحمن: ذو الرحمة الواسعة.", reference: "القرآن: الفاتحة ٣." },
    { category: "vocabulary", difficulty: 2, type: "mcq", prompt: "ما معنى «الرَّحِيمِ»؟", options: ["الراحم بعباده المؤمنين", "الخالق", "الرزاق", "السميع"], answer: "الراحم بعباده المؤمنين", explanation: "الرحيم: رحمة خاصة بالمؤمنين.", reference: "القرآن: الفاتحة ٣." },
    { category: "vocabulary", difficulty: 3, type: "mcq", prompt: "ما معنى «الْعَالَمِينَ»؟", options: ["الخلق أجمعين", "الملائكة", "الأنبياء", "الجن"], answer: "الخلق أجمعين", explanation: "العالمين: جميع الخلق.", reference: "القرآن: الفاتحة ٢." },
    { category: "vocabulary", difficulty: 3, type: "mcq", prompt: "ما معنى «مَالِكِ يَوْمِ الدِّينِ»؟", options: ["مالك يوم الجزاء", "خالق يوم القيامة", "رازق يوم القيامة", "حكم يوم القيامة"], answer: "مالك يوم الجزاء", explanation: "مالك يوم الدين: يوم الحساب.", reference: "القرآن: الفاتحة ٤." },
  ];
}

function tuhfaSeeds(): Seed[] {
  const all = tuhfaSections.flatMap((section) =>
    section.verses.map((verse) => ({ ...verse, section: section.title })),
  );
  const sections = unique(tuhfaSections.map((section) => section.title));
  const rules = sections.filter((title) => !title.includes("المقدمة") && !title.includes("الخاتمة"));
  const generated = all.flatMap((verse) => {
    const text = `${verse.first} ${verse.second}`;
    const intro = verse.section.includes("المقدمة") || verse.section.includes("الخاتمة");
    const difficulty: 1 | 2 | 3 | 4 | 5 = verse.n <= 8 ? 1 : verse.n <= 16 ? 2 : verse.n <= 24 ? 3 : verse.n <= 32 ? 4 : 5;
    const reference = `متن تحفة الأطفال — البيت ${verse.n} (${verse.section})`;
    const seeds: Seed[] = [
      {
        category: "tuhfa",
        difficulty,
        type: "complete",
        prompt: `أكمل بيت تحفة الأطفال:\n«${verse.first} …»`,
        options: [],
        answer: verse.second,
        explanation: `البيت كاملًا: «${text}».`,
        reference,
      },
      {
        category: "tuhfa",
        difficulty,
        type: "order",
        prompt: "رتّب الكلمات لتكوين البيت كما في المتن.",
        options: [],
        answer: text,
        explanation: `البيت كاملًا: «${text}» — ${verse.section}.`,
        reference,
        words: text.split(/\s+/).filter(Boolean),
      },
    ];
    if (!intro) {
      seeds.push({
        category: "tuhfa",
        difficulty,
        type: "rule",
        prompt: `ما الباب الذي يندرج فيه هذا البيت؟\n«${text}»`,
        options: shuffle(unique([verse.section, ...shuffle(rules.filter((title) => title !== verse.section)).slice(0, 3)])),
        answer: verse.section,
        explanation: `هو من ${verse.section} في متن تحفة الأطفال.`,
        reference,
      });
      seeds.push({
        category: "tuhfa",
        difficulty,
        type: "truefalse",
        prompt: `هل هذا البيت من باب «${verse.section}»؟\n«${text}»`,
        options: ["صح", "خطأ"],
        answer: "صح",
        explanation: `نعم، هو من ${verse.section}.`,
        reference,
      });
    }
    return seeds;
  });
  const tuhfaFacts: Seed[] = [
    { category: "tuhfa", difficulty: 1, type: "mcq", prompt: "من مؤلف تحفة الأطفال؟", options: ["ابن الجزري", "الشاطبي", "الدردير", "النووي"], answer: "الشاطبي", explanation: "تحفة الأطفال من تأليف الإمام الشاطبي (القاسم بن فيره).", reference: "متن تحفة الأطفال — المقدمة." },
    { category: "tuhfa", difficulty: 1, type: "mcq", prompt: "ما موضوع تحفة الأطفال؟", options: ["فقه", "تجويد", "عقيدة", "نحو"], answer: "تجويد", explanation: "تحفة الأطفال poem in Tajweed rules.", reference: "متن تحفة الأطفال." },
    { category: "tuhfa", difficulty: 2, type: "mcq", prompt: "ما حكم إظهار النون الساكنة والتنوين before حروف الحلق؟", options: ["إظهار", "إدغام", "إقلاب", "إخفاء"], answer: "إظهار", explanation: "إظهار النون الساكنة والتنوين before حروف الحلق.", reference: "تحفة الأطفال — باب الإظهار." },
    { category: "tuhfa", difficulty: 3, type: "mcq", prompt: "كم نوعًا للإدغام (مع الغنة وبدون)؟", options: ["١", "٢", "٣", "٤"], answer: "٢", explanation: "الإدغام ينقسم إلى إدغام مع غنة وإدغام بدون غنة.", reference: "تحفة الأطفال — باب الإدغام." },
    { category: "tuhfa", difficulty: 4, type: "mcq", prompt: "أي حرف يُقلب النون الساكنة والتنوين beforeه؟", options: ["ب", "م", "و", "ي"], answer: "ب", explanation: "إقلاب النون الساكنة والتنوين إلى ميم before الباء.", reference: "تحفة الأطفال — باب الإقلاب." },
    { category: "tuhfa", difficulty: 5, type: "mcq", prompt: "ما هو المد اللازم؟", options: ["مد يمتد ٢ حركة", "مد يمتد ٦ حركات لازمًا", "مد عارض", "مد جائز"], answer: "مد يمتد ٦ حركات لازمًا", explanation: "المد اللازم يمتد ٦ حركات.", reference: "تحفة الأطفال — باب المد." },
    { category: "tuhfa", difficulty: 1, type: "mcq", prompt: "كم حرفًا للإظهار (حروف الحلق)؟", options: ["٤", "٦", "٨", "١٠"], answer: "٦", explanation: "حروف الإظهار ٦ (ء هـ ع ح غ خ).", reference: "تحفة الأطفال — باب الإظهار." },
    { category: "tuhfa", difficulty: 2, type: "mcq", prompt: "كم حرفًا للإدغام (مع غنة وبدون)؟", options: ["٤", "٦", "٨", "١٠"], answer: "٦", explanation: "حروف الإدغام ٦ (ي ر م ل و ن).", reference: "تحفة الأطفال — باب الإدغام." },
    { category: "tuhfa", difficulty: 2, type: "mcq", prompt: "أي حرف يُقلب النون الساكنة والتنوين beforeه؟", options: ["ب", "م", "و", "ي"], answer: "ب", explanation: "الباء حرف الإقلاب.", reference: "تحفة الأطفال — باب الإقلاب." },
    { category: "tuhfa", difficulty: 3, type: "mcq", prompt: "كم حرفًا للإخفاء؟", options: ["١٠", "١٥", "٢٠", "٢٥"], answer: "١٥", explanation: "حروف الإخفاء ١٥.", reference: "تحفة الأطفال — باب الإخفاء." },
    { category: "tuhfa", difficulty: 3, type: "mcq", prompt: "ما هو المد الطبيعي؟", options: ["مد يمتد ٢ حركة", "مد يمتد ٤ حركات", "مد يمتد ٦ حركات", "مد يمتد ٨ حركات"], answer: "مد يمتد ٢ حركة", explanation: "المد الطبيعي (الطبيعي) يمتد حركتين.", reference: "تحفة الأطفال — باب المد." },
    { category: "tuhfa", difficulty: 4, type: "mcq", prompt: "ما هو المد المتصل؟", options: ["مد في كلمة واحدة", "مد بين كلمتين", "مد لازم", "مد عارض"], answer: "مد في كلمة واحدة", explanation: "المد المتصل: همز بعد مد في كلمة واحدة.", reference: "تحفة الأطفال — باب المد." },
    { category: "tuhfa", difficulty: 4, type: "mcq", prompt: "ما هو المد المنفصل؟", options: ["مد في كلمة واحدة", "مد بين كلمتين", "مد لازم", "مد عارض"], answer: "مد بين كلمتين", explanation: "المد المنفصل: همز بعد مد في كلمة أخرى.", reference: "تحفة الأطفال — باب المد." },
    { category: "tuhfa", difficulty: 5, type: "mcq", prompt: "كم حرفًا فواتح السور (المقطّعات)؟", options: ["١٤", "٢٠", "٢٦", "٣٠"], answer: "١٤", explanation: "فواتح السور ١٤ حرفًا (صِلْهُ سُحَيْراً...).", reference: "تحفة الأطفال — باب المد اللازم." },
    { category: "tuhfa", difficulty: 5, type: "truefalse", prompt: "الغنة تظهر في نون مشددة وميم مشددة.", options: ["صح", "خطأ"], answer: "صح", explanation: "الغنة في نون وميم مشددتين.", reference: "تحفة الأطفال — باب الغنة." },
  ];
  return [...generated, ...tuhfaFacts];
}

function islamicSeeds(): Seed[] {
  return ISLAMIC_BANK.map((item) => ({
    category: "islamic" as const,
    difficulty: (item.level <= 1 ? 1 : item.level <= 2 ? 2 : item.level <= 3 ? 3 : item.level <= 4 ? 4 : 5) as 1 | 2 | 3 | 4 | 5,
    type: item.type === "truefalse" ? "truefalse" : "mcq",
    prompt: item.prompt,
    options: item.options,
    answer: item.answer,
    explanation: item.explanation,
    reference: item.reference,
  }));
}

function fillOptions(seed: Seed, pool: Seed[]): Seed {
  /* «اكتب» إجابة نصية مفتوحة، و«رتّب» يعتمد على كلمات السؤال لا على خيارات. */
  if (seed.type === "write" || seed.type === "order") return seed;
  if (seed.options.length >= 2) return seed;
  const wrong = shuffle(unique(pool.filter((item) => item.answer !== seed.answer).map((item) => item.answer))).slice(0, 3);
  return { ...seed, options: shuffle([seed.answer, ...wrong]) };
}

/* صعوبة واقعية لكل مستوى من العشرة: كل مستويين يتقاسمان شريحة صعوبة
   من بنك المصحف، والعاشر لا يُعرض فيه إلا أصعب الأسئلة. */
function difficultyMatch(seedDifficulty: number, target: ArenaDifficulty, _index: number, _total: number): boolean {
  const level = difficultyLevel(target);
  const seedLevel = Math.max(1, Math.min(5, Math.ceil(level / 2)));
  /* لا يُعرض سؤال أصعب من المستوى المختار؛ الأسهل مسموح كتمهيد. */
  return seedDifficulty <= seedLevel;
}

/** تحميل مفاتيح الأسئلة المُشاهدة مسبقًا (per player). */
function loadSeenQuestionKeys(playerId: string): Set<string> {
  try {
    const raw = localStorage.getItem(`thimar.arena.seenKeys.v1.${playerId}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return new Set();
    return new Set(parsed.map(String).slice(-50000));
  } catch {
    return new Set();
  }
}

/** حفظ مفاتيح الأسئلة المُشاهدة. */
function saveSeenQuestionKeys(playerId: string, keys: Set<string>): void {
  try {
    const arr = Array.from(keys).slice(-50000);
    localStorage.setItem(`thimar.arena.seenKeys.v1.${playerId}`, JSON.stringify(arr));
  } catch {
    /* ignore */
  }
}

/** حلّ رمز المصادقة (حساب أو ضيف) لمزامنة السجل مع الخادم. */
function resolveArenaToken(): string | null {
  try {
    const session = getApiSession();
    if (session?.token) return session.token;
  } catch {
    /* ignore */
  }
  try {
    const guest = loadArenaGuest();
    if (guest?.token) return guest.token;
  } catch {
    /* ignore */
  }
  return null;
}

/** جلب مفاتيح الأسئلة المُشاهدة من الخادم (مزامنة عبر الأجهزة/إعادة التثبيت). */
async function fetchServerSeenKeys(): Promise<Set<string>> {
  const token = resolveArenaToken();
  if (!token) return new Set();
  try {
    const res = await rpcArgs<{ keys?: unknown }>("thimar_quran_seen_list", { p_token: token, p_limit: 50000 });
    const keys = Array.isArray((res as any)?.keys) ? (res as any).keys : [];
    return new Set(keys.map(String));
  } catch {
    return new Set();
  }
}

/** تسجيل مفاتيح الأسئلة المُشاهدة على الخادم ( authoritative، متزامن-safe). */
async function recordServerSeenKeys(keys: string[]): Promise<void> {
  const token = resolveArenaToken();
  if (!token || keys.length === 0) return;
  try {
    await rpcArgs("thimar_quran_seen_record", { p_token: token, p_keys: keys, p_source: "virtual" });
  } catch {
    /* best-effort */
  }
}

/** تشغيل التوليد على الخادم عند الحاجة (نفاد المخزون). */
async function triggerGenerationIfNeeded(): Promise<void> {
  const token = resolveArenaToken();
  if (!token) return;
  try {
    await rpcArgs("thimar_quran_generate_batch", { p_token: token, p_count: 20, p_qtype: null });
  } catch {
    try {
      await rpcArgs("thimar_quran_generate_service", { p_count: 20, p_qtype: null });
    } catch {
      /* best-effort */
    }
  }
}

export async function buildArenaQuestions(configInput: Partial<ArenaConfig>, count?: number, playerId?: string): Promise<ArenaQuestion[]> {
  const config = normalizeConfig(configInput);
  const total = Math.max(3, Math.min(20, count ?? config.count));
  const categories = config.categories.length ? config.categories : (["quran"] as ArenaCategory[]);
  const bank: Seed[] = [];
  if (categories.includes("quran")) {
    const allowed = surahsInScope(config.quranScope);
    bank.push(...(await quranSeeds(allowed, scopeAyahWindows(config.quranScope))));
  }
  if (categories.includes("tuhfa")) bank.push(...tuhfaSeeds());
  if (categories.includes("islamic")) bank.push(...islamicSeeds());
  if (categories.includes("mutashabihat")) bank.push(...mutashabihatSeeds());
  if (categories.includes("tajweed")) bank.push(...tajweedSeeds());
  if (categories.includes("rulings")) bank.push(...rulingsSeeds());
  if (categories.includes("vocabulary")) bank.push(...vocabularySeeds());
  if (categories.includes("surahjuz")) bank.push(...surahFactSeeds());

  /* الأنواع التي يختارها منشئ الغرفة، مع فرض أنواع المستوى (لا سؤال من مستوى أعلى). */
  const levelSpec = arenaLevelSpec(config.difficulty);
  const requestedTypes: ArenaQuestionType[] = config.types && config.types.length ? config.types : ARENA_QUESTION_TYPES;
  const levelTypes = requestedTypes.filter(
    (type) => levelSpec.types.includes(type) || (type === "numbers" && config.allowNumbers !== false),
  );
  /* «اصنع الإجابة»: كتابة نصية للجميع؛ أسئلة الترتيب تُستبعد لأن كتابة آيتين مكتوبة طويلة جدًا. */
  const allowedTypes: ArenaQuestionType[] = config.makeAnswer
    ? [...levelTypes.filter((type) => type !== "order"), "write"]
    : levelTypes;
  const allowed = bank.filter(
    (seed) =>
      (allowedTypes as string[]).includes(seed.type) &&
      (config.allowNumbers !== false || !seed.numeric),
  );

  /* مفتاح ثابت للسؤال (لا يعتمد على معرّف عشوائي) لمنع التكرار لنفس اللاعب. */
  const seedKey = (seed: Seed) =>
    `${seed.category}:${seed.type}:${seed.prompt.replace(/\s+/g, " ").trim().toLowerCase()}:${seed.answer.trim().toLowerCase()}`;

  // تتبّع الأسئلة المُشاهدة مسبقًا (unseen-first).
  const localSeen = playerId ? loadSeenQuestionKeys(playerId) : new Set<string>();
  const serverSeen = playerId ? await fetchServerSeenKeys() : new Set<string>();
  const seenKeys = new Set<string>([...localSeen, ...serverSeen]);
  // إذا نفد المخزون (لا أسئلة غير مشاهدة) شغّل التوليد في الخلفية.
  if (playerId && seenKeys.size > 0 && localSeen.size + serverSeen.size >= 1000) {
    void triggerGenerationIfNeeded();
  }

  const chosen: Seed[] = [];
  const chosenKeys: string[] = [];
  const used = new Set<string>();
  const seedLevel = Math.max(1, Math.min(5, Math.ceil(difficultyLevel(config.difficulty) / 2)));
  /* دورة أنواع متوازنة: كل نوع مختار يأخذ دوره في المباراة إن توفّر سؤاله. */
  const typeCycle = allowedTypes.filter((type) =>
    allowed.some((seed) => seed.type === type && seed.difficulty <= seedLevel),
  );
  let guard = 0;
  for (let index = 0; index < total && guard < total * 40; index += 1) {
    guard += 1;
    const category = categories[index % categories.length];
    const wantedType = typeCycle.length ? typeCycle[index % typeCycle.length] : undefined;
    const byType = wantedType
      ? allowed.filter((seed) => seed.category === category && seed.type === wantedType && seed.difficulty <= seedLevel)
      : [];
    const pool = byType.filter((seed) => difficultyMatch(seed.difficulty, config.difficulty, index, total));
    const fallback = byType.length
      ? byType
      : allowed.filter((seed) => seed.category === category && seed.difficulty <= seedLevel);
    const source = pool.length ? pool : fallback;
    const unseen = source.filter((seed) => !seenKeys.has(seedKey(seed)) && !used.has(seedKey(seed)));
    const candidates = unseen.length ? unseen : source.filter((seed) => !used.has(seedKey(seed)));
    const pick = shuffle(candidates.length ? candidates : source).find((seed) => !used.has(seedKey(seed)));
    if (!pick) {
      if (fallback.every((seed) => used.has(seedKey(seed)))) break;
      continue;
    }
    used.add(seedKey(pick));
    chosenKeys.push(seedKey(pick));
    chosen.push(fillOptions(config.makeAnswer ? { ...pick, type: "write", options: [] } : pick, allowed));
  }

  if (chosen.length === 0) {
    throw new Error("تعذّر تجهيز أسئلة بهذا الإعداد. جرّب فئة أخرى.");
  }

  /* ترتيب عشوائي مع الحفاظ على التصاعدية عبر الثلث. */
  const ordered =
    config.difficulty === "expert"
      ? [...chosen].sort((a, b) => a.difficulty - b.difficulty)
      : shuffle(chosen);

  const mapped = ordered.slice(0, total).map((seed, index): ArenaQuestion => {
    const special = config.special && index > 0 && (index + 1) % 4 === 0;
    const options =
      seed.type === "write" || seed.type === "order"
        ? []
        : seed.options.length >= 2
          ? shuffle(seed.options.filter((option) => option)).slice(0, Math.max(2, levelSpec.choices))
          : [seed.answer];
    const balancedOptions = !options.length
      ? []
      : options.includes(seed.answer)
        ? options
        : [seed.answer, ...options].slice(0, Math.max(2, levelSpec.choices));
    const question: ArenaQuestion = {
      id: `${seed.category}-${index}-${Math.random().toString(36).slice(2, 7)}`,
      category: seed.category,
      difficulty: seed.difficulty,
      type: seed.type,
      prompt: seed.prompt,
      options: balancedOptions,
      answer: seed.answer,
      explanation: seed.explanation,
      reference: seed.reference,
      words: seed.words ? shuffle(seed.words.map((word) => word)) : undefined,
      numeric: seed.numeric,
      special,
      seconds: arenaSecondsFor({ ...seed, special }, config.timer),
    };
    question.fingerprint = questionFingerprint(question);
    return question;
  });
  const valid = mapped.filter(
    (q) => (allowedTypes as string[]).includes(q.type) && validateArenaQuestion(q).ok,
  );
  const final = dedupeArenaQuestions(valid).kept;
  // حفظ الأسئلة المُشاهدة (unseen-first في المباريات اللاحقة) محليًا + على الخادم.
  if (playerId) {
    const keys = loadSeenQuestionKeys(playerId);
    for (const key of chosenKeys) keys.add(key);
    saveSeenQuestionKeys(playerId, keys);
    void recordServerSeenKeys(chosenKeys);
  }
  // توليد عند الحاجة: إذا لم نتمكن من جمع العدد المطلوب، شغّل التوليد.
  if (playerId && chosen.length < total) {
    void triggerGenerationIfNeeded();
  }
  return final;
}

/* ------------------------------------------------------------------ */
/* منع التكرار: بصمة دقيقة + بصمة دلالية (تشابه الكلمات)               */
/* ------------------------------------------------------------------ */

export function questionFingerprint(q: Pick<ArenaQuestion, "prompt" | "answer" | "reference" | "type">): string {
  return [normalizeAnswerText(q.prompt).slice(0, 500), normalizeAnswerText(q.answer), normalizeAnswerText(q.reference), q.type].join("|");
}

function semanticTokens(text: string): Set<string> {
  return new Set(
    normalizeAnswerText(text)
      .replace(/[^\u0621-\u064A0-9]/g, " ")
      .split(/\s+/)
      .filter((token) => token.length >= 3),
  );
}

function jaccard(a: Set<string>, b: Set<string>): number {
  if (!a.size || !b.size) return 0;
  let shared = 0;
  for (const token of a) if (b.has(token)) shared += 1;
  return shared / (a.size + b.size - shared);
}

/** يرفض التكرار الحرفي والتكرار الدلالي (نفس المعرفة بصياغة مختلفة). */
export function dedupeArenaQuestions(questions: ArenaQuestion[]): { kept: ArenaQuestion[]; dropped: ArenaQuestion[] } {
  const kept: ArenaQuestion[] = [];
  const dropped: ArenaQuestion[] = [];
  const fingerprints = new Set<string>();
  const byAnswer = new Map<string, Array<{ tokens: Set<string>; type: string }>>();
  for (const question of questions) {
    const fingerprint = question.fingerprint || questionFingerprint(question);
    const answerKey = `${question.type}:${normalizeAnswerText(question.answer)}`;
    const tokens = semanticTokens(question.prompt);
    const near = (byAnswer.get(answerKey) ?? []).some((row) => jaccard(row.tokens, tokens) >= 0.9);
    if (fingerprints.has(fingerprint) || near) {
      dropped.push(question);
      continue;
    }
    fingerprints.add(fingerprint);
    question.fingerprint = fingerprint;
    const list = byAnswer.get(answerKey) ?? [];
    list.push({ tokens, type: question.type });
    byAnswer.set(answerKey, list);
    kept.push(question);
  }
  return { kept, dropped };
}

/* ------------------------------------------------------------------ */
/* التحقق من صحة السؤال (Quality Control)                              */
/* ------------------------------------------------------------------ */

export function validateArenaQuestion(q: ArenaQuestion): { ok: boolean; reason?: string } {
  if (!q.id || !q.prompt || q.prompt.trim().length < 3) return { ok: false, reason: "empty-prompt" };
  if (![1, 2, 3, 4, 5].includes(q.difficulty)) return { ok: false, reason: "bad-difficulty" };
  if (!q.answer || q.answer.trim().length < 1) return { ok: false, reason: "empty-answer" };
  if (!Array.isArray(q.options)) return { ok: false, reason: "bad-options" };
  if (q.type === "write") {
    if (q.options.length > 0) return { ok: false, reason: "write-has-options" };
    if (normalizeAnswerText(q.answer).length < 2) return { ok: false, reason: "write-answer-short" };
  } else {
    if (q.options.length > 0 && !q.options.includes(q.answer)) return { ok: false, reason: "answer-not-in-options" };
  }
  const uniqueOpts = new Set(q.options.map((o) => o.trim().toLowerCase()));
  if (uniqueOpts.size !== q.options.length) return { ok: false, reason: "duplicate-options" };
  if (["mcq", "numbers", "complete", "mutashabihat", "error"].includes(q.type) && q.options.length < 2) {
    return { ok: false, reason: "mcq-needs-options" };
  }
  if (q.type === "truefalse" && q.options.length !== 2) return { ok: false, reason: "truefalse-options" };
  if (!q.reference || q.reference.trim().length < 3) return { ok: false, reason: "missing-reference" };
  if (!q.explanation || q.explanation.trim().length < 3) return { ok: false, reason: "missing-explanation" };
  return { ok: true };
}

export function validateQuestionBank(questions: ArenaQuestion[]): { total: number; valid: number; invalid: Array<{ id: string; reason: string }> } {
  const invalid: Array<{ id: string; reason: string }> = [];
  let valid = 0;
  for (const q of questions) {
    const res = validateArenaQuestion(q);
    if (res.ok) valid += 1;
    else invalid.push({ id: q.id, reason: res.reason || "unknown" });
  }
  // duplicate prompt detection
  const seen = new Set<string>();
  for (const q of questions) {
    const key = `${q.category}:${q.prompt.replace(/\s+/g, " ").trim().toLowerCase()}`;
    if (seen.has(key)) invalid.push({ id: q.id, reason: "duplicate-prompt" });
    else seen.add(key);
  }
  return { total: questions.length, valid, invalid };
}

/* ------------------------------------------------------------------ */
/* سجل النتائج المحلي (يُحفظ حتى لو تعذّر الاتصال)                      */
/* ------------------------------------------------------------------ */

export type ArenaHistory = {
  id: string;
  at: number;
  mode: string;
  categories: string[];
  players: Array<{ name: string; avatar?: string; score: number; correct: number; wrong: number; unanswered: number; avgMs: number }>;
  rank: number;
  myScore: number;
};

type ArenaStore = { history: ArenaHistory[]; played: number; wins: number };

function historyKey(accountId: string): string {
  return `thimar.arena.v1.${accountId}`;
}

export function loadArenaStore(accountId: string): ArenaStore {
  try {
    const raw = localStorage.getItem(historyKey(accountId));
    if (!raw) return { history: [], played: 0, wins: 0 };
    const parsed = JSON.parse(raw) as Partial<ArenaStore>;
    return {
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 30) : [],
      played: Number(parsed.played) || 0,
      wins: Number(parsed.wins) || 0,
    };
  } catch {
    return { history: [], played: 0, wins: 0 };
  }
}

export function saveArenaResult(accountId: string, entry: ArenaHistory): ArenaStore {
  const current = loadArenaStore(accountId);
  const next: ArenaStore = {
    history: [entry, ...current.history.filter((item) => item.id !== entry.id)].slice(0, 30),
    played: current.played + 1,
    wins: current.wins + (entry.rank === 1 ? 1 : 0),
  };
  try {
    localStorage.setItem(historyKey(accountId), JSON.stringify(next));
    window.dispatchEvent(new Event("thimar:arena"));
  } catch {
    /* ignore */
  }
  return next;
}

/** حذف مباراة من السجل المحلي (مع تصحيح العدّادات). */
export function deleteArenaResult(accountId: string, id: string): ArenaStore {
  const current = loadArenaStore(accountId);
  const removed = current.history.find((item) => item.id === id);
  const next: ArenaStore = {
    history: current.history.filter((item) => item.id !== id),
    played: Math.max(0, current.played - (removed ? 1 : 0)),
    wins: Math.max(0, current.wins - (removed?.rank === 1 ? 1 : 0)),
  };
  try {
    localStorage.setItem(historyKey(accountId), JSON.stringify(next));
    window.dispatchEvent(new Event("thimar:arena"));
  } catch {
    /* ignore */
  }
  return next;
}

export function formatMs(ms: number): string {
  if (!ms) return "—";
  return `${(ms / 1000).toFixed(1)} ث`;
}

export function rankRows<T extends { score: number; correct: number; avgMs?: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.score - a.score || b.correct - a.correct || (a.avgMs ?? 0) - (b.avgMs ?? 0));
}
