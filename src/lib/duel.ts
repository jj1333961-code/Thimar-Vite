/**
 * ثمار — محرّك «ساحة التحدي» الجديد.
 * كل المنطق هنا مستقل عن الواجهة: نطاق الأسئلة، بناء الأسئلة، البوتات،
 * التقييم، العبارات التحفيزية، وأصوات الكأس.
 */
import { fetchJuz, fetchSurah, type Ayah } from "./quran";
import { surahs } from "../data/surahs";
import { PROFILE_PREFIX, saveDuelProfileToStorage, trimDuelLog } from "./duelLog";

export type DuelLevel = "beginner" | "intermediate" | "expert";
export type ScopeKind = "juz" | "surah" | "full";

export const DUEL_LEVELS: Array<{
  id: DuelLevel;
  label: string;
  count: number;
  accuracy: number;
  think: number;
}> = [
  { id: "beginner", label: "مبتدئ", count: 8, accuracy: 0.5, think: 9 },
  { id: "intermediate", label: "متوسط", count: 15, accuracy: 0.68, think: 7 },
  { id: "expert", label: "محترف", count: 34, accuracy: 0.82, think: 5 },
];

export const EXPERT_MIN = 10;
export const EXPERT_MAX = 1000;
export const EXPERT_DEFAULT = 34;

/** سرعة الإجابة: ثلاث اختيارات ثابتة فقط، بلا شريط وقت. */
export const DUEL_PACE = [
  { id: "slow", label: "بطيء", seconds: 30 },
  { id: "medium", label: "متوسط", seconds: 19 },
  { id: "fast", label: "سريع", seconds: 12 },
] as const;

export type DuelPace = (typeof DUEL_PACE)[number]["id"];

export function paceOf(seconds: number): DuelPace {
  let best: DuelPace = "medium";
  let distance = Number.POSITIVE_INFINITY;
  for (const pace of DUEL_PACE) {
    const next = Math.abs(pace.seconds - seconds);
    if (next < distance) {
      distance = next;
      best = pace.id;
    }
  }
  return best;
}

export function secondsForPace(pace: DuelPace): number {
  return DUEL_PACE.find((item) => item.id === pace)?.seconds ?? 18;
}

export function levelInfo(level: DuelLevel) {
  return DUEL_LEVELS.find((item) => item.id === level) ?? DUEL_LEVELS[0];
}

/** عدد أسئلة التحدي عبر الإنترنت يحدده المستوى: 10 / 16 / 24. */
export const ONLINE_LEVEL_COUNTS: Record<DuelLevel, number> = {
  beginner: 10,
  intermediate: 16,
  expert: 24,
};

export function onlineCountFor(level: DuelLevel): number {
  return ONLINE_LEVEL_COUNTS[level] ?? 10;
}

/** أقصى عدد أسئلة في الغرف الخاصة والتحدي وجهاً لوجه. */
export const DUEL_MAX_SETUP_QUESTIONS = 50;

export function questionCountFor(level: DuelLevel, expertCount: number): number {
  if (level !== "expert") return levelInfo(level).count;
  return Math.max(EXPERT_MIN, Math.min(EXPERT_MAX, Math.round(expertCount || EXPERT_DEFAULT)));
}

/* ---------------- توزيع الأسئلة على كل 8 أجزاء (الربع) ---------------- */

export const JUZ_CHUNK_SIZE = 8;

/** يقسم نطاق الأجزاء إلى كتل من 8 أجزاء. النطاق بالسور لا يُقسَّم. */
export function scopeJuzChunks(scope: DuelScope): number[][] {
  if (scope.kind === "surah") return [];
  const list = scope.kind === "full" ? QURAN_JUZS : [...scope.juzs].sort((a, b) => a - b);
  const chunks: number[][] = [];
  for (let index = 0; index < list.length; index += JUZ_CHUNK_SIZE) {
    chunks.push(list.slice(index, index + JUZ_CHUNK_SIZE));
  }
  return chunks;
}

/** يقسم العدد على الكتل: الباقي يذهب للكتل الأولى. 8 على 4 كتل = 2 لكل كتلة. */
export function distributeQuestions(total: number, buckets: number): number[] {
  if (buckets <= 0 || total <= 0) return [];
  const base = Math.floor(total / buckets);
  const extra = total - base * buckets;
  return Array.from({ length: buckets }, (_, index) => base + (index < extra ? 1 : 0));
}

/* بصمة إعدادات المباراة: لا يتقابل عبر الإنترنت إلا من تتطابق إعداداتهم. */
export function settingsSignature(settings: Pick<DuelSettings, "level" | "scope" | "seconds" | "count" | "speed">): string {
  const scopeKey =
    settings.scope.kind === "surah"
      ? `s:${[...settings.scope.surahs].sort((a, b) => a - b).join("-")}`
      : settings.scope.kind === "juz"
        ? `j:${[...settings.scope.juzs].sort((a, b) => a - b).join("-")}`
        : "full";
  const raw = `${settings.level}|${scopeKey}|${settings.seconds}|${settings.count}|${settings.speed ? 1 : 0}`;
  let hash = 2166136261;
  for (let index = 0; index < raw.length; index += 1) {
    hash ^= raw.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36).toUpperCase().padStart(6, "0").slice(-6);
}

export type DuelScope = { kind: ScopeKind; juzs: number[]; surahs: number[] };

export type DuelSettings = {
  level: DuelLevel;
  scope: DuelScope;
  seconds: number;
  count: number;
  speed: boolean;
  /** أنواع الأسئلة المسموحة في الغرفة. فارغ أو غائب = كل الأنواع. */
  types?: string[];
};

/** أنواع الأسئلة التي يختارها مشرف الغرفة. */
export const ROOM_TYPES: Array<{ id: (typeof UNIFIED_QUESTION_TYPES)[number]; label: string }> = [
  { id: "mcq", label: "اختر السورة" },
  { id: "complete", label: "أكمل الآية" },
  { id: "truefalse", label: "صح أو خطأ" },
  { id: "surahname", label: "اسم السورة" },
  { id: "order", label: "رتّب الكلمات" },
  { id: "write", label: "اكتب الإجابة" },
  { id: "mutashabihat", label: "المتشابهات" },
  { id: "prevayah", label: "الآية السابقة" },
  { id: "writeprev", label: "اكتب الآية السابقة" },
  { id: "writenext", label: "اكتب الآية التالية" },
];

/** «اكتب الآية السابقة/التالية» تظهر في المستوى المحترف فقط. */
export function isExpertOnlyType(id: string): boolean {
  return id === "writeprev" || id === "writenext";
}

/** هل يُسمح بنوع السؤال في هذه الإعدادات؟ */
export function typeAllowed(qtype: string, settings: Pick<DuelSettings, "level" | "types">): boolean {
  if (isExpertOnlyType(qtype) && settings.level !== "expert") return false;
  const list = settings.types ?? [];
  return !list.length || list.includes(qtype);
}

export const UNIFIED_QUESTION_TYPES = [
  "complete",
  "truefalse",
  "mcq",
  "surahname",
  "order",
  "write",
  "mutashabihat",
  "prevayah",
  "writeprev",
  "writenext",
] as const;

/** صعوبة السؤال: 1 سهل، 2 متوسط، 3 صعب. تطابق مستوى المباراة دائمًا. */
export type DuelDifficulty = 1 | 2 | 3;

export type DuelQuestion = {
  id: string;
  type: "choice" | "order" | "write";
  /** نوع السؤال (أحد الأنواع السبعة المعتمدة). */
  qtype?: (typeof UNIFIED_QUESTION_TYPES)[number];
  /** مستوى السؤال، ويجب أن يطابق مستوى المباراة. */
  difficulty?: DuelDifficulty;
  prompt: string;
  options: string[];
  answer: string;
  words?: string[];
  reference: string;
  /** إجابة محيرة أضافها منشئ الغرفة (اختيارية). */
  tricky?: string;
  /** سؤال صعب (كل أسئلة المحترف صعبة). */
  hard?: boolean;
  /** خيارات محفوظة يدويًا: لا تُعاد صياغتها. */
  fixed?: boolean;
};

export function validateUnifiedQuestion(question: DuelQuestion): { ok: boolean; reason?: string } {
  if (!UNIFIED_QUESTION_TYPES.includes((question.qtype ?? "mcq") as (typeof UNIFIED_QUESTION_TYPES)[number])) {
    return { ok: false, reason: "bad-type" };
  }
  if (question.difficulty !== undefined && ![1, 2, 3].includes(question.difficulty)) {
    return { ok: false, reason: "bad-difficulty" };
  }
  if (!question.answer || !question.answer.trim()) return { ok: false, reason: "bad-answer" };
  if (!question.reference || question.reference.trim().length < 3) return { ok: false, reason: "bad-reference" };
  if (question.prompt.trim().length < 6) return { ok: false, reason: "ambiguous-prompt" };
  if (question.type === "choice" && question.options.length > 1) {
    const distinct = new Set(question.options.map((item) => item.trim().toLowerCase()));
    if (distinct.size < question.options.length) return { ok: false, reason: "ambiguous-options" };
  }
  if (question.type === "order" && (!question.words || question.words.length < 3)) {
    return { ok: false, reason: "bad-order-words" };
  }
  return { ok: true };
}

/* ------------------------------ عشوائية ثابتة ------------------------------ */

export function hashSeed(text: string): number {
  let hash = 2166136261;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function seededRandom(seed: number): () => number {
  let value = seed || 1;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled<T>(items: T[], rng: () => number): T[] {
  const copy = [...items];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

export function makeRoomCode(rng: () => number = Math.random): string {
  const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  let code = "";
  for (let index = 0; index < 6; index += 1) {
    code += chars[Math.floor(rng() * chars.length)];
  }
  return code;
}

export function makeRoomNumber(rng: () => number = Math.random): string {
  return String(1000 + Math.floor(rng() * 9000));
}

/* ------------------------------ نطاق الأسئلة ------------------------------ */

export const QURAN_JUZS = Array.from({ length: 30 }, (_, index) => index + 1);
export const QURAN_SURAHS = surahs.map((surah, index) => ({ number: index + 1, name: surah.name }));

export function describeScope(scope: DuelScope): string {
  if (scope.kind === "full") return "القرآن الكريم كاملًا";
  if (scope.kind === "juz") {
    if (!scope.juzs.length) return "لم تحدد أجزاء";
    return scope.juzs.length === 30 ? "القرآن الكريم كاملًا" : `الأجزاء ${scope.juzs.join("، ")}`;
  }
  if (!scope.surahs.length) return "لم تحدد سورًا";
  return scope.surahs
    .slice(0, 4)
    .map((number) => QURAN_SURAHS[number - 1]?.name ?? `سورة ${number}`)
    .join("، ") + (scope.surahs.length > 4 ? ` و${scope.surahs.length - 4} أخرى` : "");
}

export function validateScope(scope: DuelScope): string {
  if (scope.kind === "juz" && !scope.juzs.length) return "اختر جزءًا واحدًا على الأقل.";
  if (scope.kind === "surah" && !scope.surahs.length) return "اختر سورة واحدة على الأقل.";
  return "";
}

/** تحميل الآيات المطلوبة فقط، بدفعات، مع تقرير تقدم. */
export async function loadAyahPool(
  scope: DuelScope,
  needed: number,
  onProgress?: (done: number, total: number) => void,
): Promise<Ayah[]> {
  const target = Math.max(needed, 220);
  const pool: Ayah[] = [];
  if (scope.kind === "full") {
    /* ستة أجزاء معًا: التحميل المتوازي أسرع من جزء بعد جزء. */
    for (let juz = 1; juz <= 30 && pool.length < target; juz += 6) {
      const batch = [];
      for (let next = juz; next < juz + 6 && next <= 30; next += 1) batch.push(fetchJuz(next));
      pool.push(...(await Promise.all(batch)).flat());
      onProgress?.(Math.min(30, juz + 5), 30);
    }
    return pool;
  }
  if (scope.kind === "juz") {
    const list = [...scope.juzs].sort((a, b) => a - b);
    for (let index = 0; index < list.length && pool.length < target; index += 1) {
      onProgress?.(index, list.length);
      pool.push(...(await fetchJuz(list[index])));
    }
    onProgress?.(list.length, list.length);
    return pool;
  }
  const list = [...scope.surahs].sort((a, b) => a - b);
  for (let index = 0; index < list.length && pool.length < target; index += 1) {
    onProgress?.(index, list.length);
    pool.push(...(await fetchSurah(list[index])));
  }
  onProgress?.(list.length, list.length);
  return pool;
}

/* ------------------------------ بناء الأسئلة (محرك موحد — 7 أنواع) ------------------------------ */

const BARE_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;

function bareWords(text: string): string[] {
  return String(text ?? "")
    .replace(BARE_MARKS, "")
    .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
    .replace(/\u0649/g, "\u064A")
    .replace(/\u0629/g, "\u0647")
    .split(/\s+/)
    .filter(Boolean);
}

/** تقارب الحروف: يجعل «الأنفال» و«الأنعام» خيارين متشابهين. */
function lettersClose(first: string, second: string): number {
  const a = Array.from(first);
  const b = Array.from(second);
  if (!a.length || !b.length) return 0;
  const setA = new Set(a);
  const shared = b.filter((char) => setA.has(char)).length;
  return shared / Math.max(a.length, b.length);
}

/** مقدار تشابه نصين: كلمات مشتركة + قرب الطول + بداية متشابهة + تقارب الحروف. */
export function similarityScore(text: string, reference: string): number {
  const a = bareWords(text);
  const b = bareWords(reference);
  if (!a.length || !b.length) return 0;
  const setB = new Set(b);
  const shared = a.filter((word) => setB.has(word)).length;
  const overlap = shared / Math.max(a.length, b.length);
  const lengthGap = Math.abs(a.length - b.length) / Math.max(a.length, b.length);
  const sameStart = a[0] === b[0] ? 0.4 : 0;
  const letters = a.length === 1 && b.length === 1 ? lettersClose(a[0], b[0]) : 0;
  return overlap + (1 - lengthGap) * 0.6 + sameStart + letters;
}

/** خيارات قريبة من الإجابة: تُختار من أكثر النصوص تشابهًا معها. */
export function similarOptions(
  correct: string,
  candidates: string[],
  rng: () => number,
  max = 4,
): string[] {
  if (max < 2) return [correct];
  let unique = Array.from(new Set(candidates.filter((value) => value && value !== correct)));
  if (unique.length < max - 1) return [correct, ...shuffled(unique, rng)];
  /* عيّنة محدودة: التشابه مطلوب، والبطء غير مطلوب. */
  if (unique.length > 600) {
    const step = Math.ceil(unique.length / 600);
    unique = unique.filter((_, index) => index % step === 0);
  }
  /* أقرب الإجابات فقط: خيارات متشابهة يصعب التخمين بينها. */
  const scored = unique
    .map((value) => ({ value, score: similarityScore(value, correct) }))
    .sort((a, b) => b.score - a.score)
    .slice(0, Math.max(max * 2, 8));
  const picked = shuffled(scored, rng).slice(0, max - 1).map((item) => item.value);
  return shuffled([correct, ...picked], rng);
}

function optionsFrom(correct: string, candidates: string[], rng: () => number, max = 5): string[] {
  return similarOptions(correct, candidates, rng, max);
}

/** خيارات تبدأ بالمتشابهات المفروضة (آيات متشابهة) ثم تكمل بأقرب الأسماء. */
export function mixedOptions(
  correct: string,
  forced: string[],
  candidates: string[],
  rng: () => number,
  max = 5,
): string[] {
  const base = Array.from(new Set([correct, ...forced.filter((value) => value && value !== correct)]));
  if (base.length >= max) return shuffled(base.slice(0, max), rng);
  const extra = similarOptions(correct, candidates, rng, max - base.length + 1).filter(
    (value) => value !== correct && !base.includes(value),
  );
  return shuffled([...base, ...extra].slice(0, max), rng);
}

function difficultyOfAyah(words: number): 1 | 2 | 3 {
  if (words <= 7) return 1;
  if (words <= 14) return 2;
  return 3;
}

/** أزال علامات المصحف (۞ ۩ ۝) حتى لا تُحسب كلمة في الأسئلة. */
export function cleanAyahText(text: string): string {
  return String(text ?? "")
    .replace(/[\u06DD\u06DE\u06E9]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function buildQuestions(
  pool: Ayah[],
  settings: DuelSettings,
  seed: number,
  trickyAnswers: string[] = [],
): DuelQuestion[] {
  if (!pool.length) return [];
  const rng = seededRandom(seed);
  const count = settings.count;
  const levelRank: DuelDifficulty =
    settings.level === "beginner" ? 1 : settings.level === "intermediate" ? 2 : 3;
  /* خمسة اختيارات في كل سؤال اختيار، والإجابة متشابهة مع بقية الخيارات. */
  const choiceCount = 5;
  const wordCountOf = (text: string) => text.split(/\s+/).filter(Boolean).length;
  /* آيات النطاق الأقرب لمستوى اللاعب تأتي أولًا، ثم بقية آيات النطاق نفسه.
     لا نستبعد آية ولا نخرج عن النطاق إن لم يوجد ما يكفي في هذا المستوى. */
  const ordered = [...pool].sort(
    (a, b) =>
      Math.abs(difficultyOfAyah(wordCountOf(a.text)) - levelRank) -
      Math.abs(difficultyOfAyah(wordCountOf(b.text)) - levelRank),
  );
  const surahNames = Array.from(new Set(ordered.map((ayah) => ayah.surahName)));
  const allSurahNames = surahs.map((item) => item.name);
  const namePool = surahNames.length >= choiceCount ? surahNames : allSurahNames;
  /* آيات تتشابه في مطلعها: تُعطي خيارات اسم سورة محيرة فعلًا. */
  const openingKey = (text: string) => bareWords(text).slice(0, 3).join(" ");
  const openingIndex = new Map<string, string[]>();
  for (const ayah of ordered) {
    const key = openingKey(cleanAyahText(ayah.text));
    const list = openingIndex.get(key) ?? [];
    if (!list.includes(ayah.surahName)) list.push(ayah.surahName);
    openingIndex.set(key, list);
  }
  const tails = ordered.flatMap((item) => {
    const words = item.text.split(/\s+/).filter(Boolean);
    if (words.length < 4) return [];
    const cut = Math.max(2, Math.floor(words.length * 0.5));
    return [words.slice(cut).join(" ")];
  });
  const candidates: DuelQuestion[] = [];
  const seenIds = new Set<string>();
  const seenContent = new Set<string>();
  const push = (question: DuelQuestion) => {
    question.difficulty = levelRank;
    /* نوع غير مسموح في الغرفة، أو سؤال آية سابقة في غير المحترف. */
    if (!typeAllowed(question.qtype ?? "mcq", settings)) return;
    const v = validateUnifiedQuestion(question);
    if (!v.ok) return;
    if (seenIds.has(question.id)) return;
    /* آيات متطابقة النص (مثل «وأذنت لربها وحقت») لا تُنتج سؤالين متكررين. */
    const signature = `${normalizeDuelAnswer(question.prompt)}|${normalizeDuelAnswer(question.answer)}`;
    if (seenContent.has(signature)) return;
    seenIds.add(question.id);
    seenContent.add(signature);
    candidates.push(question);
  };

  /* آيات السورة مرتبة: للحصول على الآية السابقة والتالية. */
  const bySurah = new Map<number, Ayah[]>();
  for (const ayah of pool) {
    if (!bySurah.has(ayah.surah)) bySurah.set(ayah.surah, []);
    bySurah.get(ayah.surah)!.push(ayah);
  }
  const neighborOf = new Map<string, { prev?: Ayah; next?: Ayah }>();
  for (const [surah, ayahs] of bySurah) {
    const sorted = [...ayahs].sort((a, b) => a.numberInSurah - b.numberInSurah);
    sorted.forEach((ayah, position) => {
      neighborOf.set(`${surah}:${ayah.numberInSurah}`, {
        prev: sorted[position - 1],
        next: sorted[position + 1],
      });
    });
  }
  const shortTexts = Array.from(
    new Set(
      pool
        .map((item) => cleanAyahText(item.text))
        .filter((value) => value.split(/\s+/).length <= 12),
    ),
  );

  // 1) surahname — من أي سورة هذه الآية؟
  // 2) mutashabihat — أي سورة وردت فيها هذه الآية؟
  // 3) truefalse
  // 4) complete
  // 5) write
  // 6) order (كلمات) + order (آيات)
  // 7) mcq — أي آية تلي هذه الآية؟
  for (let i = 0; i < ordered.length; i += 1) {
    /* يكفي هذا العدد لاختيار الأسئلة المطلوبة، فلا نبني آلافًا لا تُستخدم. */
    if (candidates.length >= count * 10) break;
    const ayah = ordered[i];
    const text = cleanAyahText(ayah.text);
    const words = text.split(/\s+/).filter(Boolean);
    if (words.length < 3) continue;
    const reference = `سورة ${ayah.surahName} · الآية ${ayah.numberInSurah}`;
    const idBase = `dq-${ayah.surah}-${ayah.numberInSurah}`;

    // surahname — اسم السورة
    push({
      id: `${idBase}-sname`,
      type: "choice",
      qtype: "surahname",
      prompt: `من أي سورة هذه الآية؟\n«${text}»`,
      options: optionsFrom(ayah.surahName, namePool, rng, choiceCount),
      answer: ayah.surahName,
      reference,
    });

    // mutashabihat — ثلاث صيغ متناوبة: اختر اسم السورة، اكتب اسم السورة، أكمل الآية المتشابهة
    const twins = (openingIndex.get(openingKey(text)) ?? []).filter((name) => name !== ayah.surahName);
    const mutChoice = () =>
      push({
        id: `${idBase}-mut`,
        type: "choice",
        qtype: "mutashabihat",
        prompt: `اختر اسم السورة التي وردت فيها هذه الآية المتشابهة:\n«${text}»`,
        options: mixedOptions(ayah.surahName, twins, namePool, rng, choiceCount),
        answer: ayah.surahName,
        reference,
      });
    const mutForm = i % 3;
    if (mutForm === 1) {
      push({
        id: `${idBase}-mut`,
        type: "write",
        qtype: "mutashabihat",
        prompt: `اكتب اسم السورة التي وردت فيها هذه الآية المتشابهة:\n«${text}»`,
        options: [],
        answer: ayah.surahName,
        reference,
      });
    } else if (mutForm === 2 && words.length >= 4) {
      const cut = Math.max(2, Math.floor(words.length * 0.5));
      const tail = words.slice(cut).join(" ");
      const opts = optionsFrom(tail, tails.filter((item) => item !== tail), rng, choiceCount);
      if (opts.length >= 2) {
        push({
          id: `${idBase}-mut`,
          type: "choice",
          qtype: "mutashabihat",
          prompt: `أكمل الآية المتشابهة: «${words.slice(0, cut).join(" ")} …»`,
          options: opts,
          answer: tail,
          reference,
        });
      } else {
        mutChoice();
      }
    } else {
      mutChoice();
    }

    // truefalse — ادعاء صحيح وادعاء خاطئ لكل آية حتى تتسع النطاقات الصغيرة
    {
      const others = namePool.filter((name) => name !== ayah.surahName);
      if (others.length >= 1) {
        const wrong = others[Math.floor(rng() * others.length)];
        push({
          id: `${idBase}-tf`,
          type: "choice",
          qtype: "truefalse",
          prompt: `هل هذه الآية من سورة ${ayah.surahName}؟\n«${text}»`,
          options: ["صح", "خطأ"],
          answer: "صح",
          reference,
        });
        push({
          id: `${idBase}-tf2`,
          type: "choice",
          qtype: "truefalse",
          prompt: `هل هذه الآية من سورة ${wrong}؟\n«${text}»`,
          options: ["صح", "خطأ"],
          answer: "خطأ",
          reference,
        });
      }
    }

    // complete — موضعا قطع في المتوسط والصعب، وموضع واحد في السهل
    if (words.length >= 3) {
      const cuts = [Math.max(1, Math.floor(words.length * 0.5))];
      if (levelRank >= 2 && words.length >= 6) {
        cuts.push(Math.max(1, Math.floor(words.length * 0.35)));
      }
      cuts.forEach((cut, cutOrder) => {
        const tail = words.slice(cut).join(" ");
        const distractorPool = tails.filter((item) => item !== tail);
        const opts = optionsFrom(tail, distractorPool, rng, choiceCount);
        if (opts.length < 2) return;
        push({
          id: `${idBase}-comp${cutOrder ? `-${cutOrder}` : ""}`,
          type: "choice",
          qtype: "complete",
          prompt: `أكمل الآية: «${words.slice(0, cut).join(" ")} …»`,
          options: opts,
          answer: tail,
          reference,
        });
      });
    }

    // write
    push({
      id: `${idBase}-write`,
      type: "write",
      qtype: "write",
      prompt: `اكتب اسم السورة التي وردت فيها هذه الآية:\n«${text}»`,
      options: [],
      answer: ayah.surahName,
      reference,
    });

    /* الآية السابقة والتالية: اختيار وكتابة، بردود متشابهة في الرسم العثماني. */
    const neighbors = neighborOf.get(`${ayah.surah}:${ayah.numberInSurah}`);
    const prev = neighbors?.prev;
    const next = neighbors?.next;
    if (prev) {
      const prevText = cleanAyahText(prev.text);
      const prevWords = prevText.split(/\s+/).filter(Boolean).length;
      if (prevWords >= 3 && prevWords <= 12) {
        const opts = optionsFrom(prevText, shortTexts.filter((value) => value !== text), rng, choiceCount);
        if (opts.length >= 2) {
          push({
            id: `${idBase}-prev`,
            type: "choice",
            qtype: "prevayah",
            prompt: `أي آية تسبق هذه الآية في المصحف؟\n«${text}»`,
            options: opts,
            answer: prevText,
            reference: `سورة ${ayah.surahName} · الآية ${prev.numberInSurah}`,
          });
        }
      }
      if (prevWords >= 3 && prevWords <= 20) {
        push({
          id: `${idBase}-wprev`,
          type: "write",
          qtype: "writeprev",
          prompt: `اكتب الآية السابقة لهذه الآية:\n«${text}»`,
          options: [],
          answer: prevText,
          reference: `سورة ${ayah.surahName} · الآية ${prev.numberInSurah}`,
        });
      }
    }
    if (next) {
      const nextText = cleanAyahText(next.text);
      const nextWords = nextText.split(/\s+/).filter(Boolean).length;
      if (nextWords >= 3 && nextWords <= 20) {
        push({
          id: `${idBase}-wnext`,
          type: "write",
          qtype: "writenext",
          prompt: `اكتب الآية التالية لهذه الآية:\n«${text}»`,
          options: [],
          answer: nextText,
          reference: `سورة ${ayah.surahName} · الآية ${next.numberInSurah}`,
        });
      }
    }

    // order words
    if (words.length >= 3) {
      const wordLimit = levelRank === 1 ? 5 : levelRank === 2 ? 7 : 8;
      const orderWords = words.slice(0, Math.min(wordLimit, words.length));
      push({
        id: `${idBase}-orderw`,
        type: "order",
        qtype: "order",
        /* الكلمات بالرسم العثماني في الخيارات، ولا تُعرض الآية كاملة ولا اسم السورة. */
        prompt: "رتّب الكلمات لتكوين الآية.",
        options: [],
        answer: orderWords.join(" "),
        words: shuffled(orderWords, rng),
        reference,
      });
    }
  }

  // order ayahs — ترتيب الآيات
  const windowSize = levelRank === 3 ? 4 : 3;
  for (const [surah, ayahs] of bySurah) {
    const sorted = [...ayahs].sort((a, b) => a.numberInSurah - b.numberInSurah);
    /* في السور القصيرة نضيف ترتيب آيتين حتى لا يضيق النطاق. */
    const sizes = sorted.length <= 12 ? [2, windowSize] : [windowSize];
    for (const size of sizes) {
      for (let i = 0; i + size - 1 < sorted.length; i += 1) {
        const group = sorted.slice(i, i + size);
        const texts = group.map((item) => cleanAyahText(item.text));
        const answer = texts.join(" ");
        if (texts.some((value) => value.split(/\s+/).length < 3)) continue;
        push({
          id: `dq-${surah}-${group[0].numberInSurah}-ordera${size}`,
          type: "order",
          qtype: "order",
          prompt: "رتّب الآيات حسب ترتيب المصحف.",
          options: [],
          answer,
          words: shuffled(texts, rng),
          reference: `سورة ${group[0].surahName} · الآيات ${group[0].numberInSurah}–${group[group.length - 1].numberInSurah}`,
        });
        if (candidates.length >= count * 4) break;
      }
    }
  }

  // mcq — اختيار: أي آية تلي هذه الآية؟ (حفظ متصل)
  {
    const nextOf = new Map<string, Ayah>();
    for (const [surah, ayahs] of bySurah) {
      const sorted = [...ayahs].sort((a, b) => a.numberInSurah - b.numberInSurah);
      for (let index = 0; index + 1 < sorted.length; index += 1) {
        nextOf.set(`${surah}:${sorted[index].numberInSurah}`, sorted[index + 1]);
      }
    }
    const nextPool = Array.from(nextOf.values())
      .map((item) => cleanAyahText(item.text))
      .filter((value) => value.split(/\s+/).length <= 10);
    for (const ayah of ordered) {
      const next = nextOf.get(`${ayah.surah}:${ayah.numberInSurah}`);
      if (!next) continue;
      const text = cleanAyahText(ayah.text);
      const answerText = cleanAyahText(next.text);
      if (answerText.split(/\s+/).length > 10) continue;
      const optionsPool = nextPool.filter((value) => value !== answerText);
      if (optionsPool.length < choiceCount - 1) continue;
      push({
        id: `dq-${ayah.surah}-${ayah.numberInSurah}-next`,
        type: "choice",
        qtype: "mcq",
        prompt: `أي آية تلي هذه الآية في المصحف؟\n«${text}»`,
        options: optionsFrom(answerText, optionsPool, rng, choiceCount),
        answer: answerText,
        reference: `سورة ${ayah.surahName} · الآية ${next.numberInSurah}`,
      });
    }
  }

  // Balanced selection across qtypes.
  const byType = new Map<string, DuelQuestion[]>();
  for (const q of candidates) {
    const key = q.qtype ?? "mcq";
    if (!byType.has(key)) byType.set(key, []);
    byType.get(key)!.push(q);
  }
  const types = shuffled(
    Array.from(byType.keys()).filter((key) => (byType.get(key)?.length ?? 0) > 0),
    rng,
  );
  /* لا نتجاوز أقل نوع توفرًا، حتى يبقى فرق الأنواع سؤالًا واحدًا على الأكثر. */
  const smallest = types.length ? Math.min(...types.map((type) => byType.get(type)!.length)) : 0;
  const target = types.length === UNIFIED_QUESTION_TYPES.length
    ? Math.min(count, smallest * types.length)
    : count;
  const selected: DuelQuestion[] = [];
  const indices = new Map(types.map((type) => [type, 0]));
  /* نوزّع الأسئلة على آيات مختلفة: لا نكرر الآية قبل أن نستوفي غيرها. */
  const usedAyahs = new Set<string>();
  const ayahKey = (question: DuelQuestion) => question.id.split("-").slice(0, 3).join("-");
  let progress = true;
  while (selected.length < target && progress) {
    progress = false;
    for (const type of types) {
      if (selected.length >= target) break;
      const list = byType.get(type)!;
      const idx = indices.get(type)!;
      if (idx < list.length) {
        let pick = idx;
        while (pick < list.length && usedAyahs.has(ayahKey(list[pick]))) pick += 1;
        if (pick >= list.length) pick = idx;
        if (pick !== idx) {
          const swap = list[idx];
          list[idx] = list[pick];
          list[pick] = swap;
        }
        selected.push(list[idx]);
        usedAyahs.add(ayahKey(list[idx]));
        indices.set(type, idx + 1);
        progress = true;
      }
    }
  }

  applyTricky(selected, trickyAnswers);
  return selected;
}

/** هل الغرفة في وضع «إجابة محيرة»: كل لاعب يكتب إجابة خاطئة ثم يصوّت الجميع. */
export function isFibRoom(trickyAnswers: string[]): boolean {
  return trickyAnswers.includes("fib");
}

/** توحيد نص الإجابة لمقارنة الكتابة الحرة. */
export function normalizeDuelAnswer(value: string | undefined): string {
  return String(value ?? "")
    .trim()
    .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/^سوره\s+/, "")
    .replace(/^ال\s+/, "ال")
    .replace(/[«»"'.،,]/g, "")
    .replace(/\s+/g, " ");
}

/** أقصى نسبة أخطاء مسموحة في سؤال «اكتب الآية» (44٪) مع تجاهل التشكيل. */
export const VERSE_MAX_ERROR_RATIO = 0.44;

function verseLetters(value: string | undefined): string[] {
  return Array.from(
    String(value ?? "")
      .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
      .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
      .replace(/\u0649/g, "\u064A")
      .replace(/\u0629/g, "\u0647")
      .replace(/[^\u0621-\u064Aa-z0-9]+/g, ""),
  );
}

/** مطابقة إجابة «اكتب الآية»: تتجاهل التشكيل وتسمح بخطأ حتى 44٪ (ومن ذلك نسيان الآخر). */
export function verseAnswerMatches(
  given: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  const a = verseLetters(given ?? "");
  const b = verseLetters(expected ?? "");
  if (!a.length || !b.length) return false;
  const max = Math.max(a.length, b.length);
  if (Math.abs(a.length - b.length) / max > VERSE_MAX_ERROR_RATIO) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    let rowMin = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      const value = Math.min(prev[j] + 1, current[j - 1] + 1, prev[j - 1] + cost);
      current.push(value);
      if (value < rowMin) rowMin = value;
    }
    if (rowMin / max > VERSE_MAX_ERROR_RATIO) return false;
    prev = current;
  }
  return prev[b.length] / max <= VERSE_MAX_ERROR_RATIO;
}

/** هل إجابة الكتابة صحيحة؟ «اكتب الآية» تقبل التشكيل والخطأ حتى 44٪، وبقية الكتابة تُقارن بعد التوحيد. */
export function isDuelAnswerCorrect(
  question: Pick<DuelQuestion, "type" | "qtype" | "prompt">,
  given: string | null | undefined,
  expected: string | null | undefined,
): boolean {
  if (question.type !== "write") return false;
  const verse =
    question.qtype === "writeprev" ||
    question.qtype === "writenext" ||
    /^اكتب الآية/.test(question.prompt ?? "");
  if (verse) return verseAnswerMatches(given, expected);
  return normalizeDuelAnswer(given ?? "") === normalizeDuelAnswer(expected ?? "");
}

/**
 * «إجابة محيرة» القديمة (بنمط اسم السورة) لم تعد مستخدمة.
 * الوضع الجديد يعمل داخل الغرفة بأسلوب: اكتب إجابة خاطئة ثم صوّت.
 */
export function applyTricky(questions: DuelQuestion[], trickyAnswers: string[]): void {
  if (!trickyAnswers.includes("surah")) return;
  const half = Math.ceil(questions.length / 2);
  for (let index = 0; index < half && index < questions.length; index += 1) {
    const question = questions[index];
    const ayahText = question.prompt.match(/«([^»]+)»/)?.[1];
    const surahName = question.reference.match(/^سورة\s+(.+?)\s+·/)?.[1];
    if (!ayahText || !surahName) continue;
    questions[index] = {
      ...question,
      id: `${question.id}-surah-write`,
      type: "write",
      qtype: "surahname",
      prompt: `اكتب اسم السورة التي وردت فيها هذه الآية:\n«${ayahText}»`,
      options: [],
      answer: surahName,
      words: undefined,
      tricky: undefined,
    };
  }
}

/** آيات كتلة الأجزاء فقط، من الذاكرة المحلية أو الشبكة. */
async function loadChunkPool(chunk: number[], fallback: () => Promise<Ayah[]>): Promise<Ayah[]> {
  try {
    const parts = await Promise.all(chunk.map((juz) => fetchJuz(juz)));
    const pool = parts.flat();
    if (pool.length) return pool;
  } catch {
    /* نكمل بالنطاق الكامل. */
  }
  try {
    const pool = await fallback();
    const filtered = pool.filter((ayah) => chunk.includes(ayah.juz));
    return filtered.length ? filtered : pool;
  } catch {
    return [];
  }
}

/** بناء أسئلة نطاق واحد: البنك أولًا، ثم المولّد. */
async function buildForScope(
  loadPool: () => Promise<Ayah[]>,
  settings: DuelSettings,
  seed: number,
  onProgress?: (fraction: number) => void,
): Promise<DuelQuestion[]> {
  try {
    const { loadBankQuestions } = await import("./duelBank");
    const banked = await loadBankQuestions(settings, seed, onProgress);
    if (banked.length >= Math.min(settings.count, 5)) return banked.slice(0, settings.count);
  } catch {
    /* نكمل بالمولّد. */
  }
  try {
    const pool = await loadPool();
    if (!pool.length) return [];
    return buildQuestions(pool, settings, seed, []).slice(0, settings.count);
  } catch {
    return [];
  }
}

/**
 * مجموعة أسئلة المباراة.
 * إن كان النطاق أجزاءً (أو القرآن كاملًا) يُقسَّم النطاق إلى كتل من 8 أجزاء،
 * ويأخذ كل 8 أجزاء ربع عدد الأسئلة، بالترتيب.
 */
export async function buildQuestionSet(
  loadPool: () => Promise<Ayah[]>,
  settings: DuelSettings,
  seed: number,
  trickyAnswers: string[] = [],
  onProgress?: (fraction: number) => void,
): Promise<DuelQuestion[]> {
  const targetCount = settings.count;
  /* الغرفة المحيرة تستبعد بعض الأنواع، فنطلب ضعف العدد حتى يبقى العدد المطلوب. */
  if (isFibRoom(trickyAnswers)) settings = { ...settings, count: Math.min(targetCount * 2, 200) };
  const chunks = scopeJuzChunks(settings.scope);
  const shares = chunks.length > 1 ? distributeQuestions(settings.count, chunks.length) : [];
  let all: DuelQuestion[] = [];

  if (shares.length) {
    /* كل الكتل معًا: التحميل المتوازي أسرع من كتلة بعد كتلة. */
    const progress = new Array<number>(chunks.length).fill(0);
    const report = () =>
      onProgress?.(progress.reduce((sum, value) => sum + value, 0) / chunks.length);
    report();
    const parts = await Promise.all(
      chunks.map(async (chunk, index) => {
        const share = shares[index];
        if (!share) {
          progress[index] = 1;
          return [];
        }
        const part = await buildForScope(
          () => loadChunkPool(chunk, loadPool),
          { ...settings, scope: { kind: "juz", juzs: chunk, surahs: [] }, count: share },
          (seed + index * 7919) >>> 0,
          (fraction) => {
            progress[index] = fraction;
            report();
          },
        );
        progress[index] = 1;
        report();
        return part;
      }),
    );
    all = parts.flat();
  } else {
    all = await buildForScope(loadPool, settings, seed, onProgress);
  }

  /* إزالة أي تكرار مع الحفاظ على ترتيب الكتل، وفلترة الأنواع المختارة. */
  const seenContent = new Set<string>();
  const unique = Array.from(new Map(all.map((question) => [question.id, question])).values())
    .filter((question) => typeAllowed(question.qtype ?? "mcq", settings))
    .filter((question) => {
      const key = `${normalizeDuelAnswer(question.prompt)}|${normalizeDuelAnswer(question.answer)}`;
      if (seenContent.has(key)) return false;
      seenContent.add(key);
      return true;
    })
    .slice(0, settings.count);
  const keep = (list: DuelQuestion[]) => (isFibRoom(trickyAnswers) ? list.slice(0, targetCount) : list);
  applyTricky(unique, trickyAnswers);
  /* «إجابة محيرة»: تُعرض فقط الأنواع التي تحتمل إجابات متشابهة كثيرة.
     تُستبعد صح/خطأ لأنها خياران فقط، وتُستبعد الكتابة والترتيب لأن الإجابة طويلة. */
  if (isFibRoom(trickyAnswers)) {
    const fibTypes = ["complete", "mcq", "surahname", "mutashabihat", "prevayah"];
    const fibSafe = unique.filter((question) => fibTypes.includes(question.qtype ?? "mcq"));
    if (fibSafe.length) return keep(fibSafe);
    return keep(unique.filter((question) => question.type === "choice" && (question.options?.length ?? 0) >= 3));
  }
  return unique;
}

/* ------------------------------ البوتات ------------------------------ */

const BOT_NAMES = [
  "أبو أنس", "سلمى", "ياسين", "مريم", "عبد الرحمن", "نور", "خالد", "ليلى",
  "حمزة", "سارة", "عمر", "ريم", "زيد", "هاجر", "أنس", "جنى", "سعد", "أروى",
  "بلال", "لينا", "تميم", "دانة", "معاذ", "فرح", "إياد", "رُقيّة",
];

export function pickBotNames(count: number, seed: number): string[] {
  const rng = seededRandom(seed ^ 0x9e3779b9);
  return shuffled(BOT_NAMES, rng).slice(0, count);
}

export type BotAnswer = { correct: boolean; delay: number };

/** إجابة بوت واقعية: يخطئ ويصيب بحسب المستوى، وبعض الأسئلة يتأخر حتى نهاية الوقت. */
export function simulateBot(level: DuelLevel, seconds: number, seed: number): BotAnswer {
  const rng = seededRandom(seed);
  const info = levelInfo(level);
  const accuracy = Math.max(0.28, Math.min(0.9, info.accuracy + (rng() - 0.5) * 0.16));
  const correct = rng() < accuracy;
  const span = seconds > 0 ? seconds : 30;
  const base = Math.min(span - 1, info.think + rng() * (span / 2));
  return { correct, delay: Math.max(1.2, base) * 1000 };
}

/* ------------------------------ العبارات التحفيزية ------------------------------ */

export const MOTIVATION = [
  "قمة الجبل لا تُرى إلا بعد أول خطوة، وأنت اليوم خطوتها.",
  "من ثبّت آية في صدره، ثبّت الله خطاه.",
  "لا يقاس حفظك بعدد ما تذكره، بل بصدق ما تعود إليه.",
  "كل سؤال أخطأت فيه هو درس لم يكن ليعطيك إياه التوفيق وحده.",
  "القرآن لا يفتح أبوابه للمتعجل، بل لمن يعود كل يوم.",
  "أنت أقرب إلى الاتقان مما كنت أمس، وهذا يكفي اليوم.",
  "من حفظ حرفًا أضاف إلى قلبه نورًا، ومن راجعه أضاف إليه ثباتًا.",
  "الخسارة في مباراة ليست خسارة في طريق، بل علامة على موضع يحتاج مراجعة.",
  "لا أحد يبلغ تمام الحفظ وهو لا يخطئ؛ التمام أن تعود بعد الخطأ.",
  "اجعل من كل مجلس تلاوة بابًا لا يُغلق.",
  "الصبر على المراجعة أثقل من الحفظ، وأعظم أجرًا.",
  "قلبك يحفظ أكثر مما تظن، فامنحه وقتًا أطول قليلًا.",
  "من أتقن آية ملكها، ومن ملك آية ملك بها لحظة سكينة.",
  "تأخّرك في الإجابة ليس نهاية، بل وقت تحتاجه لتفكر بعمق.",
  "العلم نور، ونور القرآن لا ينطفئ بكثرة السؤال.",
  "كل يوم تحفظ فيه، تبني بيتًا في قلبك لا يهدمه الزمن.",
  "المنافسة في الخير ترفع الهمة، ولا تكسر الأخوة.",
  "أنت لا تسابق أحدًا، أنت تسابق نسيانك.",
  "أعظم ما تكسبه من تحدي اليوم: أنك فتحت المصحف.",
  "من أراد أن يرى أثره في الناس، فليبدأ بأثره في كتاب الله.",
];

/* ------------------------------ التقييم والسجل ------------------------------ */

export type DuelMatchReview = {
  prompt: string;
  choice: string;
  answer: string;
  reference: string;
  correct: boolean;
};

export type DuelMatchLog = {
  at: number;
  mode: "online" | "room" | "offline";
  place: number;
  players: number;
  correct: number;
  total: number;
  rating: number;
  rated: boolean;
  /** انسحاب مؤكد من مباراة عبر الإنترنت. */
  withdrawn?: boolean;
  /** اسم الخصم إن كان بوتًا. */
  opponent?: string;
  /** مراجعة الأسئلة، تُحفظ لآخر 20 مباراة. */
  review?: DuelMatchReview[];
};

export type DuelProfile = {
  rating: number;
  wins: number;
  matches: number;
  /** ترتيب العبارة القادمة حتى لا تتكرر قبل استيفاء العشرين. */
  phraseCursor: number;
  phraseOrder: number[];
  log: DuelMatchLog[];
};

export const DUEL_EVENT = "thimar:duel";

export function loadDuelProfile(userId: string): DuelProfile {
  try {
    const raw = localStorage.getItem(PROFILE_PREFIX + userId);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<DuelProfile>;
      return {
        rating: Number(parsed.rating) || 1000,
        wins: Number(parsed.wins) || 0,
        matches: Number(parsed.matches) || 0,
        phraseCursor: Number(parsed.phraseCursor) || 0,
        phraseOrder: Array.isArray(parsed.phraseOrder) && parsed.phraseOrder.length === MOTIVATION.length
          ? parsed.phraseOrder
          : shuffled(MOTIVATION.map((_, index) => index), Math.random),
        log: Array.isArray(parsed.log) ? trimDuelLog(parsed.log) : [],
      };
    }
  } catch {
    /* تجاهل */
  }
  return {
    rating: 1000,
    wins: 0,
    matches: 0,
    phraseCursor: 0,
    phraseOrder: shuffled(MOTIVATION.map((_, index) => index), Math.random),
    log: [],
  };
}

export function saveDuelProfile(userId: string, profile: DuelProfile): boolean {
  const saved = saveDuelProfileToStorage(localStorage, userId, profile);
  if (saved) window.dispatchEvent(new CustomEvent(DUEL_EVENT));
  return saved;
}

export function nextMotivation(profile: DuelProfile): { text: string; profile: DuelProfile } {
  const cursor = profile.phraseCursor % MOTIVATION.length;
  const order = profile.phraseOrder.length === MOTIVATION.length
    ? profile.phraseOrder
    : MOTIVATION.map((_, index) => index);
  const phraseIndex = order[cursor] ?? cursor;
  const next = { ...profile, phraseCursor: (cursor + 1) % MOTIVATION.length };
  return { text: MOTIVATION[phraseIndex] ?? MOTIVATION[0], profile: next };
}

/** تقييم إيلو مبسّط مقابل متوسط الخصوم. */
export function eloDelta(rating: number, opponents: number[], place: number, players: number): number {
  if (players <= 1) return 0;
  const average = opponents.length
    ? opponents.reduce((total, value) => total + value, 0) / opponents.length
    : rating;
  const expected = 1 / (1 + Math.pow(10, (average - rating) / 400));
  const actual = players > 1 ? (players - place) / (players - 1) : 0.5;
  return Math.round(24 * (actual - expected));
}

export type DuelPlayerState = {
  id: string;
  name: string;
  rating: number;
  isBot: boolean;
  isHost: boolean;
  score: number;
  correct: number;
  wrong: number;
  team?: "A" | "B";
};

export function rankingOf(players: DuelPlayerState[]): DuelPlayerState[] {
  return [...players].sort((a, b) => b.score - a.score || b.correct - a.correct || a.name.localeCompare(b.name));
}

export function placeOf(players: DuelPlayerState[], id: string): number {
  const sorted = rankingOf(players);
  const index = sorted.findIndex((player) => player.id === id);
  return index < 0 ? sorted.length : index + 1;
}

/* ------------------------------ الأصوات ------------------------------ */

let audioContext: AudioContext | null = null;

function context(): AudioContext | null {
  if (typeof window === "undefined") return null;
  try {
    if (!audioContext) {
      const Ctx =
        (window as unknown as { AudioContext?: typeof AudioContext }).AudioContext ??
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      audioContext = new Ctx();
    }
    void audioContext.resume().catch(() => undefined);
    return audioContext;
  } catch {
    return null;
  }
}

function tone(ctx: AudioContext, freq: number, start: number, length: number, gainValue: number, type: OscillatorType) {
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainValue, start + 0.03);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + length);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + length + 0.05);
}

/** هبوط الكأس على الشاشة: هبد خفيف ثم نفخة احتفال قصيرة. */
export function playTrophySound(): void {
  const ctx = context();
  if (!ctx) return;
  const now = ctx.currentTime;
  const thud = ctx.createOscillator();
  const thudGain = ctx.createGain();
  thud.type = "sine";
  thud.frequency.setValueAtTime(120, now);
  thud.frequency.exponentialRampToValueAtTime(46, now + 0.28);
  thudGain.gain.setValueAtTime(0.0001, now);
  thudGain.gain.exponentialRampToValueAtTime(0.22, now + 0.02);
  thudGain.gain.exponentialRampToValueAtTime(0.0001, now + 0.4);
  thud.connect(thudGain);
  thudGain.connect(ctx.destination);
  thud.start(now);
  thud.stop(now + 0.45);

  [523.25, 659.25, 783.99, 1046.5].forEach((freq, index) => {
    tone(ctx, freq, now + 0.3 + index * 0.11, 0.3, 0.1, "triangle");
  });
  tone(ctx, 1567.98, now + 0.82, 0.5, 0.06, "sine");
}

export function playAnswerSound(correct: boolean): void {
  const ctx = context();
  if (!ctx) return;
  const now = ctx.currentTime;
  if (correct) {
    tone(ctx, 880, now, 0.12, 0.05, "sine");
    tone(ctx, 1174.66, now + 0.09, 0.16, 0.04, "sine");
  } else {
    tone(ctx, 220, now, 0.16, 0.05, "sine");
  }
}

/** نغمة قصيرة عند بدء السؤال. */
export function playQuestionStartSound(): void {
  const ctx = context();
  if (!ctx) return;
  const now = ctx.currentTime;
  tone(ctx, 587.33, now, 0.12, 0.05, "sine");
  tone(ctx, 880, now + 0.12, 0.18, 0.05, "sine");
}

/** نغمة تنبيه عند دخول آخر ٣ ثوانٍ من السؤال. */
export function playTimeWarningSound(): void {
  const ctx = context();
  if (!ctx) return;
  const now = ctx.currentTime;
  tone(ctx, 740, now, 0.1, 0.07, "triangle");
  tone(ctx, 740, now + 0.18, 0.1, 0.07, "triangle");
}
