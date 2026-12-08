/**
 * نظام التحديات والاختبارات — ثلاث مسارات مستقلة:
 *   ١) تحديات القرآن الكريم (نص المصحف المضمَّن والموثّق).
 *   ٢) تحديات تحفة الأطفال (المتن الموثّق المضمَّن).
 *   ٣) الألغاز الإسلامية والدينية (بنك أسئلة مُراجَع بمصادر صريحة).
 *
 * كل الأسئلة تُبنى من محتوى موثّق مضمَّن، لا توليد ديني لحظي،
 * والتصحيح والاختيار عشوائي داخل نطاق المسار والمستوى فقط.
 */
import { loadHafsPages, loadHafsSurah, loadHafsText } from "./mushafText";
import { surahs } from "../data/surahs";
import { tuhfaSections } from "../data/tuhfa";

export type TrackId = "quran" | "tuhfa" | "islamic";
export type Difficulty = "beginner" | "elementary" | "intermediate" | "advanced" | "expert" | "master";
export type QuestionType = "mcq" | "truefalse" | "complete" | "write" | "order" | "matching" | "challenge";

export type ChallengeQuestion = {
  id: string;
  track: TrackId;
  level: number;
  type: QuestionType;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  reference: string;
  /** كلمات مبعثرة لسؤال الترتيب. */
  words?: string[];
};

export type ChallengeLevel = {
  id: string;
  track: TrackId;
  number: number;
  difficulty: Difficulty;
  title: string;
  objective: string;
  count: number;
  /** درجة النجاح لكل مستوى على حدة (شفافة قبل البدء). */
  passScore: number;
  points: number;
  secondsPerQuestion: number;
};

export type BadgeId =
  | "first-challenge"
  | "quran-explorer"
  | "tuhfa-learner"
  | "knowledge-champion"
  | "perfect-score"
  | "seven-day-streak"
  | "challenge-master";

export type ChallengeAttempt = {
  track: TrackId;
  level: number;
  at: number;
  score: number;
  stars: number;
  points: number;
  passed: boolean;
  correct: number;
  total: number;
  seconds: number;
};

export type ActiveAttempt = {
  track: TrackId;
  level: number;
  index: number;
  correct: number;
  startedAt: number;
  questions: ChallengeQuestion[];
  answers: Array<{ questionId: string; chosen: string; correct: boolean }>;
};

export type ChallengeState = {
  points: number;
  stars: number;
  /** أعلى مستوى مفتوح لكل مسار (فهرس ٠ يعني الأول مفتوح). */
  unlocked: Record<TrackId, number>;
  best: Record<string, { score: number; stars: number; points: number; attempts: number; at: number }>;
  badges: BadgeId[];
  history: ChallengeAttempt[];
  streak: number;
  lastDay: string;
  /** أسئلة ظهرت سابقًا لكل مسار، لتقليل التكرار. */
  seen: Record<TrackId, string[]>;
  active: ActiveAttempt | null;
  /** محاولات محفوظة محليًا بانتظار التحقق من الخادم. */
  pending: number;
};

export type TrackInfo = {
  id: TrackId;
  title: string;
  short: string;
  description: string;
  objectives: string[];
};

/* نطاق التحديات محصور في القرآن الكريم فقط. */
export const CHALLENGE_TRACKS: TrackInfo[] = [
  {
    id: "quran",
    title: "تحديات القرآن الكريم",
    short: "القرآن",
    description:
      "أسئلة من نص المصحف الموثّق: تخمين السورة، إكمال الآية، صح أو خطأ، ترتيب الكلمات، ومعرفة عدد الآيات.",
    objectives: ["تعرف السور والآيات", "إكمال الآيات من الحفظ", "ترتيب الكلمات", "ضبط معلومات السور"],
  },
];

const DIFFICULTIES: Difficulty[] = ["beginner", "elementary", "intermediate", "advanced", "expert", "master"];

export const DIFFICULTY_LABEL: Record<Difficulty, string> = {
  beginner: "مبتدئ",
  elementary: "أساسي",
  intermediate: "متوسط",
  advanced: "متقدم",
  expert: "خبير",
  master: "إتقان",
};

function level(
  track: TrackId,
  number: number,
  title: string,
  objective: string,
  count: number,
  passScore: number,
  points: number,
): ChallengeLevel {
  return {
    id: `${track}-${number}`,
    track,
    number,
    difficulty: DIFFICULTIES[number - 1],
    title,
    objective,
    count,
    passScore,
    points,
    secondsPerQuestion: 45,
  };
}

export const CHALLENGE_LEVELS: Record<TrackId, ChallengeLevel[]> = {
  quran: [
    level("quran", 1, "البداية", "تعرف السور القصيرة وإكمال الآيات الأولى", 5, 60, 40),
    level("quran", 2, "الانطلاق", "إكمال الآيات وتمييز السورة الصحيحة", 6, 65, 60),
    level("quran", 3, "التقدّم", "ترتيب الكلمات وعدد آيات السور", 7, 70, 80),
    level("quran", 4, "الإتقان", "أسئلة مركّبة من سور متعددة", 8, 75, 120),
    level("quran", 5, "الخبرة", "آيات أطول ودقة في الترتيب", 9, 80, 160),
    level("quran", 6, "الإجادة", "تحدّي شامل من المصحف كله", 10, 85, 220),
  ],
  tuhfa: [
    level("tuhfa", 1, "البداية", "إكمال الأبيات الأولى وربطها بأبوابها", 5, 60, 40),
    level("tuhfa", 2, "الانطلاق", "تمييز أحكام النون والميم", 6, 65, 60),
    level("tuhfa", 3, "التقدّم", "المدود وأحكام اللام", 7, 70, 80),
    level("tuhfa", 4, "الإتقان", "ترتيب الكلمات وتحديد الباب", 8, 75, 120),
    level("tuhfa", 5, "الخبرة", "أسئلة مركّبة من المتن كله", 9, 80, 160),
    level("tuhfa", 6, "الإجادة", "تحدي ختامي في متن التحفة", 10, 85, 220),
  ],
  islamic: [
    level("islamic", 1, "البداية", "أساسيات الإسلام والإيمان", 5, 60, 40),
    level("islamic", 2, "الانطلاق", "الأنبياء والرسل عليهم السلام", 6, 65, 60),
    level("islamic", 3, "التقدّم", "السيرة والصحابة والعبادات", 7, 70, 80),
    level("islamic", 4, "الإتقان", "معرفة عامة بأدلة صريحة", 8, 75, 120),
    level("islamic", 5, "الخبرة", "أسئلة مركّبة في التاريخ الإسلامي", 9, 80, 160),
    level("islamic", 6, "الإجادة", "تحدي المعرفة الإسلامية الشامل", 10, 85, 220),
  ],
};

export const BADGES: Record<BadgeId, { title: string; description: string }> = {
  "first-challenge": { title: "أول تحدي", description: "أكملت أول اختبار في التحديات." },
  "quran-explorer": { title: "مستكشف القرآن", description: "أتممت المستوى الثالث من تحديات القرآن." },
  "tuhfa-learner": { title: "متعلّم التحفة", description: "أتممت المستوى الثالث من تحديات التحفة." },
  "knowledge-champion": { title: "بطل المعرفة", description: "أتممت المستوى الثالث من الألغاز الإسلامية." },
  "perfect-score": { title: "علامة كاملة", description: "حصلت على ١٠٠٪ في أي مستوى." },
  "seven-day-streak": { title: "سبعة أيام", description: "واصلت التحديات سبعة أيام متتابعة." },
  "challenge-master": { title: "سيّد التحديات", description: "أتممت جميع مستويات المسارات الثلاثة." },
};

export const TRACK_ICON: Record<TrackId, "book" | "file" | "globe"> = {
  quran: "book",
  tuhfa: "file",
  islamic: "globe",
};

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

function dayKey(at: number): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

function emptySeen(): Record<TrackId, string[]> {
  return { quran: [], tuhfa: [], islamic: [] };
}

export function levelKey(track: TrackId, number: number): string {
  return `${track}:${number}`;
}

export function levelOf(track: TrackId, number: number): ChallengeLevel {
  return CHALLENGE_LEVELS[track][number - 1];
}

export function emptyChallengeState(): ChallengeState {
  return {
    points: 0,
    stars: 0,
    unlocked: { quran: 1, tuhfa: 1, islamic: 1 },
    best: {},
    badges: [],
    history: [],
    streak: 0,
    lastDay: "",
    seen: emptySeen(),
    active: null,
    pending: 0,
  };
}

function storageKey(accountId: string): string {
  return `thimar.challenges.v1.${accountId}`;
}

export function loadChallengeState(accountId: string): ChallengeState {
  try {
    const raw = localStorage.getItem(storageKey(accountId));
    if (!raw) return emptyChallengeState();
    const parsed = JSON.parse(raw) as Partial<ChallengeState>;
    const base = emptyChallengeState();
    return {
      ...base,
      ...parsed,
      unlocked: { ...base.unlocked, ...(parsed.unlocked ?? {}) },
      seen: { ...base.seen, ...(parsed.seen ?? {}) },
      best: parsed.best ?? {},
      badges: Array.isArray(parsed.badges) ? parsed.badges : [],
      history: Array.isArray(parsed.history) ? parsed.history.slice(0, 100) : [],
    };
  } catch {
    return emptyChallengeState();
  }
}

export function saveChallengeState(accountId: string, state: ChallengeState): void {
  try {
    localStorage.setItem(storageKey(accountId), JSON.stringify(state));
    window.dispatchEvent(new Event("thimar:challenges"));
  } catch {
    /* تخزين ممتلئ: تبقى الحالة في الذاكرة. */
  }
}

export function trackStats(state: ChallengeState, track: TrackId) {
  const levels = CHALLENGE_LEVELS[track];
  const completed = levels.filter((item) => (state.best[levelKey(track, item.number)]?.score ?? -1) >= item.passScore).length;
  const bestStars = levels.reduce((sum, item) => sum + (state.best[levelKey(track, item.number)]?.stars ?? 0), 0);
  const earnedPoints = levels.reduce((sum, item) => sum + (state.best[levelKey(track, item.number)]?.points ?? 0), 0);
  return {
    completed,
    total: levels.length,
    current: Math.min(levels.length, state.unlocked[track] || 1),
    stars: bestStars,
    maxStars: levels.length * 3,
    points: earnedPoints,
    percent: Math.round((completed / levels.length) * 100),
  };
}

export function isLevelUnlocked(state: ChallengeState, track: TrackId, number: number): boolean {
  return number <= (state.unlocked[track] || 1);
}

/* ------------------------------------------------------------------ */
/* محتوى القرآن: يُبنى من نص المصحف المضمَّن الموثّق فقط.                */
/* ------------------------------------------------------------------ */

const QURAN_SURAH_SETS: number[][] = [
  [1, 108, 110, 103, 105, 106, 107],
  [1, 112, 113, 114, 109, 111, 104],
  [95, 97, 99, 102, 94, 96, 98],
  [100, 101, 93, 88, 89, 90, 103],
  [1, 67, 78, 87, 88, 85, 86],
  [1, 112, 113, 114, 108, 110, 103],
];

type AyahRef = { surah: number; ayah: number; text: string };

async function quranAyahPool(levelNumber: number): Promise<AyahRef[]> {
  const set = QURAN_SURAH_SETS[levelNumber - 1] ?? QURAN_SURAH_SETS[0];
  const groups = await Promise.all(
    set.map(async (surah) => {
      try {
        const ayahs = await loadHafsSurah(surah);
        return ayahs.map((item) => ({ surah: item.surah, ayah: item.ayah, text: item.text }));
      } catch {
        return [];
      }
    }),
  );
  return groups.flat().filter((item) => item.text.split(/\s+/).filter(Boolean).length >= 3);
}

async function quranSurahAyahCounts(): Promise<Map<number, number>> {
  const pages = await loadHafsPages();
  const counts = new Map<number, number>();
  pages.forEach((rows) => rows.forEach(([surah]) => counts.set(surah, (counts.get(surah) ?? 0) + 1)));
  return counts;
}

function surahName(number: number): string {
  return surahs[number - 1]?.name ?? `سورة ${number}`;
}

function referenceOf(ayah: AyahRef): string {
  return `سورة ${surahName(ayah.surah)} — الآية ${ayah.ayah}`;
}

async function buildQuranQuestions(level: ChallengeLevel, seen: string[]): Promise<ChallengeQuestion[]> {
  const pool = await quranAyahPool(level.number);
  const counts = await quranSurahAyahCounts();
  if (pool.length < 4) throw new Error("تعذّر تحميل نص المصحف المضمّن لهذا المستوى.");
  const seenSet = new Set(seen);
  const fresh = pool.filter((item) => !seenSet.has(`q:${item.surah}:${item.ayah}`));
  const source = fresh.length >= level.count ? fresh : pool;
  const picks = shuffle(source).slice(0, Math.min(level.count, source.length));
  /* الأنواع الأربعة فقط: اختر، أكمل، صح/خطأ، اكتب. */
  const types: QuestionType[] =
    level.number <= 2
      ? ["mcq", "complete", "truefalse", "write", "mcq"]
      : level.number <= 4
        ? ["mcq", "complete", "truefalse", "write", "complete"]
        : ["complete", "write", "mcq", "truefalse", "write", "complete"];
  const nameOptionsPool = unique(picks.map((item) => surahName(item.surah)));

  return picks.map((ayah, index) => {
    const type = types[index % types.length];
    const words = ayah.text.split(/\s+/).filter(Boolean);
    const reference = referenceOf(ayah);
    const base = {
      id: `q-${level.number}-${ayah.surah}-${ayah.ayah}-${index}`,
      track: "quran" as const,
      level: level.number,
      reference,
    };

    if (type === "complete") {
      const cut = Math.max(2, Math.floor(words.length * 0.55));
      const stem = words.slice(0, cut).join(" ");
      const tail = words.slice(cut).join(" ");
      const wrong = shuffle(
        unique(
          pool
            .filter((item) => item.surah !== ayah.surah || item.ayah !== ayah.ayah)
            .map((item) => {
              const others = item.text.split(/\s+/).filter(Boolean);
              const otherCut = Math.max(2, Math.floor(others.length * 0.55));
              return others.slice(otherCut).join(" ");
            })
            .filter(Boolean),
        ),
      ).slice(0, 3);
      return {
        ...base,
        type,
        prompt: `أكمل الآية: «${stem} …»`,
        options: shuffle([tail, ...wrong]),
        answer: tail,
        explanation: `الآية كاملة: «${ayah.text}».`,
      };
    }

    if (type === "truefalse") {
      const other = shuffle(pool.filter((item) => item.surah !== ayah.surah))[0];
      const claimed = other && Math.random() < 0.5 ? surahName(other.surah) : surahName(ayah.surah);
      const isTrue = claimed === surahName(ayah.surah);
      return {
        ...base,
        type,
        prompt: `هل هذه الآية من سورة ${claimed}؟\n«${ayah.text}»`,
        options: ["صح", "خطأ"],
        answer: isTrue ? "صح" : "خطأ",
        explanation: isTrue
          ? `نعم، هي من ${surahName(ayah.surah)}.`
          : `لا، هي من ${surahName(ayah.surah)} لا من ${claimed}.`,
      };
    }

    if (type === "write") {
      const useStart = (ayah.ayah + index) % 2 === 1 && words.length >= 4;
      return {
        ...base,
        type,
        prompt: useStart
          ? `اكتب اسم السورة التي تبدأ بهذه الكلمات:\n«${words.slice(0, Math.min(5, words.length)).join(" ")} …»`
          : `اكتب اسم السورة التي وردت فيها هذه الآية:\n«${ayah.text}»`,
        options: [],
        answer: surahName(ayah.surah),
        explanation: `الآية من سورة ${surahName(ayah.surah)} (${reference}).`,
      };
    }

    if (type === "order") {
      return {
        ...base,
        type,
        prompt: "رتّب الكلمات لتكوين الآية كما في المصحف.",
        options: [],
        answer: ayah.text,
        words: shuffle(words),
        explanation: `الآية كاملة: «${ayah.text}».`,
      };
    }

    if (type === "challenge") {
      const total = counts.get(ayah.surah) ?? 0;
      const near = shuffle(
        unique([
          Math.max(1, total - 1),
          total + 1,
          counts.get(picks[(index + 1) % picks.length].surah) ?? 0,
          counts.get(picks[(index + 2) % picks.length].surah) ?? 0,
        ]).filter((value) => value > 0 && value !== total),
      ).slice(0, 3);
      const correct = String(total);
      return {
        ...base,
        type,
        prompt: `كم عدد آيات سورة ${surahName(ayah.surah)}؟`,
        options: shuffle([correct, ...near.map(String)]),
        answer: correct,
        explanation: `سورة ${surahName(ayah.surah)} عدد آياتها ${total} آية في المصحف.`,
      };
    }

    if (type === "matching") {
      const correct = surahName(ayah.surah);
      const wrong = shuffle(nameOptionsPool.filter((name) => name !== correct)).slice(0, 3);
      return {
        ...base,
        type,
        prompt: `طابق النص بسورته:\n«${ayah.text}»`,
        options: shuffle([correct, ...wrong]),
        answer: correct,
        explanation: `النص من ${correct} (${reference}).`,
      };
    }

    const correct = surahName(ayah.surah);
    /* الخيارات الخاطئة من سور نطاق المستوى نفسه فقط، لا من سور خارج الاختبار. */
    const wrong = shuffle(unique(nameOptionsPool).filter((name) => name !== correct)).slice(0, 3);
    return {
      ...base,
      type: "mcq",
      prompt: `من أي سورة هذه الآية؟\n«${ayah.text}»`,
      options: shuffle([correct, ...wrong]),
      answer: correct,
      explanation: `هي من ${correct}: ${reference}.`,
    };
  });
}

/* ------------------------------------------------------------------ */
/* محتوى التحفة: من المتن الموثّق المضمَّن فقط.                          */
/* ------------------------------------------------------------------ */

type TuhfaDraft = { n: number; first: string; second: string; section: string };

function tuhfaPool(levelNumber: number): TuhfaDraft[] {
  const all = tuhfaSections.flatMap((section) =>
    section.verses.map((verse) => ({ ...verse, section: section.title })),
  );
  const nonIntro = all.filter((item) => !item.section.includes("المقدمة") && !item.section.includes("الخاتمة"));
  if (levelNumber <= 2) return all.slice(0, 14);
  if (levelNumber <= 4) return all;
  return nonIntro.length >= 6 ? nonIntro : all;
}

function buildTuhfaQuestions(level: ChallengeLevel, seen: string[]): ChallengeQuestion[] {
  const pool = tuhfaPool(level.number);
  const seenSet = new Set(seen);
  const fresh = pool.filter((item) => !seenSet.has(`t:${item.n}`));
  const source = fresh.length >= level.count ? fresh : pool;
  const picks = shuffle(source).slice(0, Math.min(level.count, source.length));
  const sectionTitles = unique(tuhfaSections.map((section) => section.title));
  const ruleTitles = sectionTitles.filter((title) => !title.includes("المقدمة") && !title.includes("الخاتمة"));
  const types: QuestionType[] =
    level.number <= 2
      ? ["complete", "mcq", "truefalse", "complete", "matching"]
      : ["complete", "matching", "truefalse", "order", "challenge", "complete"];

  return picks.map((verse, index) => {
    let type = types[index % types.length];
    /* المقدمة والخاتمة بلا حكم مفرد: لا نعرض لها سؤال باب أو مطابقة أو صح/خطأ. */
    if (
      (verse.section.includes("المقدمة") || verse.section.includes("الخاتمة")) &&
      (type === "mcq" || type === "matching" || type === "truefalse" || type === "challenge")
    ) {
      type = "complete";
    }
    const reference = `متن تحفة الأطفال — البيت ${verse.n} (باب ${verse.section})`;
    const base = {
      id: `t-${level.number}-${verse.n}-${index}`,
      track: "tuhfa" as const,
      level: level.number,
      reference,
    };

    if (type === "complete") {
      const wrong = shuffle(pool.filter((item) => item.n !== verse.n).map((item) => item.second)).slice(0, 3);
      return {
        ...base,
        type,
        prompt: `أكمل البيت:\n«${verse.first} …»`,
        options: shuffle([verse.second, ...wrong]),
        answer: verse.second,
        explanation: `البيت كاملًا: «${verse.first} ${verse.second}».`,
      };
    }

    if (type === "order") {
      const words = `${verse.first} ${verse.second}`.split(/\s+/).filter(Boolean);
      return {
        ...base,
        type,
        prompt: "رتّب الكلمات لتكوين البيت كما في المتن.",
        options: [],
        answer: `${verse.first} ${verse.second}`,
        words: shuffle(words),
        explanation: `البيت كاملًا: «${verse.first} ${verse.second}» — باب ${verse.section}.`,
      };
    }

    if (type === "truefalse") {
      const other = shuffle(pool.filter((item) => item.section !== verse.section))[0];
      const claimed = other && Math.random() < 0.5 ? other.section : verse.section;
      const isTrue = claimed === verse.section;
      return {
        ...base,
        type,
        prompt: `هل هذا البيت من باب «${claimed}»؟\n«${verse.first} ${verse.second}»`,
        options: ["صح", "خطأ"],
        answer: isTrue ? "صح" : "خطأ",
        explanation: isTrue
          ? `نعم، هو من باب ${verse.section}.`
          : `لا، هو من باب ${verse.section}.`,
      };
    }

    if (type === "challenge") {
      const counts = new Map<string, number>();
      pool.forEach((item) => counts.set(item.section, (counts.get(item.section) ?? 0) + 1));
      const correct = String(counts.get(verse.section) ?? 0);
      const wrong = shuffle(
        unique([...counts.entries()].filter(([title]) => title !== verse.section).map(([, value]) => String(value))),
      ).slice(0, 3);
      return {
        ...base,
        type,
        prompt: `كم بيتًا في نطاق هذا الاختبار من باب «${verse.section}»؟`,
        options: shuffle([correct, ...unique(wrong.filter((value) => value !== correct))]),
        answer: correct,
        explanation: `عدد أبيات باب ${verse.section} داخل نطاق هذا المستوى ${correct}.`,
      };
    }

    const correct = verse.section;
    const options = shuffle(unique([correct, ...shuffle(ruleTitles.length >= 3 ? ruleTitles : sectionTitles).filter((title) => title !== correct)])).slice(0, 4);
    const match = type === "matching";
    return {
      ...base,
      type: match ? "matching" : "mcq",
      prompt: `${match ? "طابق البيت ببابه" : "ما الباب الذي يندرج فيه هذا البيت؟"}\n«${verse.first} ${verse.second}»`,
      options: options.includes(correct) ? options : shuffle([correct, ...options.slice(0, 3)]),
      answer: correct,
      explanation: `هذا البيت من باب ${correct} في متن تحفة الأطفال.`,
    };
  });
}

/* ------------------------------------------------------------------ */
/* الألغاز الإسلامية: بنك مُراجَع بمصادر صريحة.                          */
/* ------------------------------------------------------------------ */

export type IslamicSeed = {
  level: number;
  type: QuestionType;
  prompt: string;
  options: string[];
  answer: string;
  explanation: string;
  reference: string;
};

export const ISLAMIC_BANK: IslamicSeed[] = [
  {
    level: 1,
    type: "mcq",
    prompt: "كم عدد أركان الإسلام؟",
    options: ["ثلاثة", "أربعة", "خمسة", "ستة"],
    answer: "خمسة",
    explanation: "أركان الإسلام خمسة: الشهادتان، والصلاة، والزكاة، وصوم رمضان، وحج البيت.",
    reference: "متفق عليه — حديث «بُني الإسلام على خمس».",
  },
  {
    level: 1,
    type: "mcq",
    prompt: "كم عدد أركان الإيمان؟",
    options: ["أربعة", "خمسة", "ستة", "سبعة"],
    answer: "ستة",
    explanation: "أركان الإيمان ستة: الإيمان بالله وملائكته وكتبه ورسله واليوم الآخر والقدر خيره وشره.",
    reference: "صحيح مسلم — حديث جبريل عليه السلام.",
  },
  {
    level: 1,
    type: "mcq",
    prompt: "كم عدد الصلوات المفروضة في اليوم والليلة؟",
    options: ["ثلاث", "أربع", "خمس", "ست"],
    answer: "خمس",
    explanation: "الصلوات المفروضة خمس: الفجر، والظهر، والعصر، والمغرب، والعشاء.",
    reference: "الإسراء والمعراج — متفق عليه.",
  },
  {
    level: 1,
    type: "truefalse",
    prompt: "أول سورة في المصحف هي الفاتحة.",
    options: ["صح", "خطأ"],
    answer: "صح",
    explanation: "الفاتحة هي السورة الأولى في ترتيب المصحف.",
    reference: "المصحف الشريف — ترتيب السور.",
  },
  {
    level: 1,
    type: "mcq",
    prompt: "ما القبلة التي يتوجه إليها المسلمون في الصلاة؟",
    options: ["المسجد الأقصى", "الكعبة المشرفة", "المسجد النبوي", "جبل عرفة"],
    answer: "الكعبة المشرفة",
    explanation: "القبلة هي الكعبة المشرفة في مكة المكرمة.",
    reference: "القرآن: سورة البقرة ١٤٤.",
  },
  {
    level: 2,
    type: "mcq",
    prompt: "من هو خاتم الأنبياء والمرسلين؟",
    options: ["عيسى عليه السلام", "موسى عليه السلام", "محمد ﷺ", "إبراهيم عليه السلام"],
    answer: "محمد ﷺ",
    explanation: "محمد ﷺ هو خاتم النبيين، لا نبي بعده.",
    reference: "القرآن: سورة الأحزاب ٤٠.",
  },
  {
    level: 2,
    type: "mcq",
    prompt: "من هو أبو الأنبياء؟",
    options: ["نوح عليه السلام", "إبراهيم عليه السلام", "آدم عليه السلام", "يعقوب عليه السلام"],
    answer: "إبراهيم عليه السلام",
    explanation: "إبراهيم عليه السلام يُلقّب بأبي الأنبياء لكثرة ذريته من الأنبياء.",
    reference: "القرآن: سورة الأنبياء ٥١ وما بعدها.",
  },
  {
    level: 2,
    type: "mcq",
    prompt: "إلى أي مدينة هاجر النبي ﷺ من مكة؟",
    options: ["الطائف", "المدينة المنورة", "خيبر", "تبوك"],
    answer: "المدينة المنورة",
    explanation: "هاجر النبي ﷺ إلى المدينة المنورة، وفيها أسس أول مجتمع إسلامي.",
    reference: "السيرة النبوية — الهجرة.",
  },
  {
    level: 2,
    type: "truefalse",
    prompt: "أول مسجد بناه النبي ﷺ بعد الهجرة هو المسجد النبوي.",
    options: ["صح", "خطأ"],
    answer: "خطأ",
    explanation: "أول مسجد بناه النبي ﷺ بعد الهجرة هو مسجد قباء، ثم المسجد النبوي.",
    reference: "السيرة النبوية — بناء المساجد.",
  },
  {
    level: 2,
    type: "mcq",
    prompt: "من هو أول الخلفاء الراشدين؟",
    options: ["عمر بن الخطاب", "أبو بكر الصديق", "عثمان بن عفان", "علي بن أبي طالب"],
    answer: "أبو بكر الصديق",
    explanation: "أبو بكر الصديق رضي الله عنه أول الخلفاء الراشدين.",
    reference: "كتب التاريخ الإسلامي — الخلافة الراشدة.",
  },
  {
    level: 3,
    type: "mcq",
    prompt: "ما لقب عمر بن الخطاب رضي الله عنه؟",
    options: ["الصديق", "الفاروق", "ذو النورين", "سيف الله المسلول"],
    answer: "الفاروق",
    explanation: "لُقّب عمر بن الخطاب بالفاروق لتفريقه بين الحق والباطل.",
    reference: "كتب الصحابة والتراجم.",
  },
  {
    level: 3,
    type: "mcq",
    prompt: "من الصحابي الملقّب بذي النورين؟",
    options: ["علي بن أبي طالب", "عثمان بن عفان", "طلحة بن عبيد الله", "الزبير بن العوام"],
    answer: "عثمان بن عفان",
    explanation: "عثمان بن عفان رضي الله عنه لُقّب بذي النورين لزواجه من ابنتي النبي ﷺ.",
    reference: "كتب الصحابة والتراجم.",
  },
  {
    level: 3,
    type: "mcq",
    prompt: "من الصحابي الملقّب بسيف الله المسلول؟",
    options: ["خالد بن الوليد", "سعد بن أبي وقاص", "عمرو بن العاص", "أبو عبيدة بن الجراح"],
    answer: "خالد بن الوليد",
    explanation: "خالد بن الوليد رضي الله عنه لُقّب بسيف الله المسلول.",
    reference: "كتب الصحابة والتراجم.",
  },
  {
    level: 3,
    type: "mcq",
    prompt: "في أي غزوة حُفر الخندق حول المدينة؟",
    options: ["بدر", "أحد", "الخندق", "فتح مكة"],
    answer: "الخندق",
    explanation: "غزوة الخندق (الأحزاب) حُفر فيها الخندق حول المدينة.",
    reference: "السيرة النبوية — غزوة الخندق.",
  },
  {
    level: 3,
    type: "mcq",
    prompt: "ما أول معركة فاصلة في الإسلام؟",
    options: ["أحد", "بدر", "الخندق", "خيبر"],
    answer: "بدر",
    explanation: "غزوة بدر الكبرى أول معركة فاصلة في الإسلام، وكانت في رمضان.",
    reference: "القرآن: سورة آل عمران ١٢٣، والسيرة.",
  },
  {
    level: 4,
    type: "mcq",
    prompt: "كم عدد أجزاء القرآن الكريم؟",
    options: ["عشرون", "ثلاثون", "أربعون", "ستون"],
    answer: "ثلاثون",
    explanation: "قُسّم القرآن إلى ثلاثين جزءًا.",
    reference: "المصحف الشريف — تقسيم الأجزاء.",
  },
  {
    level: 4,
    type: "mcq",
    prompt: "كم عدد أشهر الحرم؟",
    options: ["ثلاثة", "أربعة", "خمسة", "ستة"],
    answer: "أربعة",
    explanation: "الأشهر الحرم أربعة: ذو القعدة، وذو الحجة، والمحرم، ورجب.",
    reference: "القرآن: سورة التوبة ٣٦.",
  },
  {
    level: 4,
    type: "mcq",
    prompt: "في أي شهر يجب صيام رمضان؟",
    options: ["شعبان", "رمضان", "شوال", "ذو الحجة"],
    answer: "رمضان",
    explanation: "صيام رمضان فرض في شهر رمضان.",
    reference: "القرآن: سورة البقرة ١٨٥.",
  },
  {
    level: 4,
    type: "mcq",
    prompt: "ما الركن الذي يُؤدى في شهر ذي الحجة؟",
    options: ["الصيام", "الزكاة", "الحج", "الصلاة"],
    answer: "الحج",
    explanation: "الحج ركن الإسلام الخامس، ويُؤدى في أشهر الحج ومنها ذو الحجة.",
    reference: "القرآن: سورة البقرة ١٩٦–١٩٧.",
  },
  {
    level: 5,
    type: "mcq",
    prompt: "من جمع القرآن في عهد أبي بكر الصديق رضي الله عنه؟",
    options: ["زيد بن ثابت", "عبد الله بن مسعود", "أبي بن كعب", "معاذ بن جبل"],
    answer: "زيد بن ثابت",
    explanation: "كلّف أبو بكر زيد بن ثابت بجمع القرآن بعد معركة اليمامة.",
    reference: "صحيح البخاري — جمع القرآن.",
  },
  {
    level: 5,
    type: "mcq",
    prompt: "من هي أول أمهات المؤمنين؟",
    options: ["عائشة رضي الله عنها", "خديجة رضي الله عنها", "حفصة رضي الله عنها", "زينب رضي الله عنها"],
    answer: "خديجة رضي الله عنها",
    explanation: "خديجة بنت خويلد رضي الله عنها أول زوجات النبي ﷺ.",
    reference: "السيرة النبوية — بدء الوحي.",
  },
  {
    level: 5,
    type: "truefalse",
    prompt: "حديث «إنما الأعمال بالنيات» رواه البخاري ومسلم.",
    options: ["صح", "خطأ"],
    answer: "صح",
    explanation: "الحديث متفق عليه، رواه البخاري ومسلم.",
    reference: "صحيح البخاري ومسلم — كتاب الإيمان.",
  },
  {
    level: 5,
    type: "mcq",
    prompt: "ما أول ما نزل من القرآن؟",
    options: ["﴿يَا أَيُّهَا الْمُدَّثِّرُ﴾", "﴿اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ﴾", "﴿الْحَمْدُ لِلَّهِ رَبِّ الْعَالَمِينَ﴾", "﴿قُلْ هُوَ اللَّهُ أَحَدٌ﴾"],
    answer: "﴿اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ﴾",
    explanation: "أول ما نزل من القرآن صدر سورة العلق ﴿اقْرَأْ بِاسْمِ رَبِّكَ الَّذِي خَلَقَ﴾.",
    reference: "القرآن: سورة العلق ١ — صحيح البخاري.",
  },
  {
    level: 6,
    type: "mcq",
    prompt: "كم عدد سور القرآن الكريم؟",
    options: ["١٠٠", "١١٠", "١١٤", "١٢٠"],
    answer: "١١٤",
    explanation: "عدد سور القرآن الكريم مئة وأربع عشرة سورة.",
    reference: "المصحف الشريف — فهرس السور.",
  },
  {
    level: 6,
    type: "mcq",
    prompt: "ما أطول سورة في القرآن الكريم؟",
    options: ["آل عمران", "البقرة", "النساء", "الأعراف"],
    answer: "البقرة",
    explanation: "سورة البقرة أطول سور القرآن، وعدد آياتها ٢٨٦ آية.",
    reference: "المصحف الشريف.",
  },
  {
    level: 6,
    type: "truefalse",
    prompt: "سورة الإخلاص تتحدث عن توحيد الله تعالى.",
    options: ["صح", "خطأ"],
    answer: "صح",
    explanation: "سورة الإخلاص ﴿قُلْ هُوَ اللَّهُ أَحَدٌ﴾ في توحيد الله وإثبات وحدانيته.",
    reference: "القرآن: سورة الإخلاص.",
  },
  {
    level: 1,
    type: "mcq",
    prompt: "ما اسم أم المؤمنين خديجة رضي الله عنها قبل إسلامها؟",
    options: ["خديجة بنت خويلد", "عائشة بنت أبي بكر", "فاطمة بنت أسد", "حفصة بنت عمر"],
    answer: "خديجة بنت خويلد",
    explanation: "أم المؤمنين خديجة رضي الله عنها هي خديجة بنت خويلد، أول من أسلم من النساء.",
    reference: "السيرة النبوية — Ibn Hisham.",
  },
  {
    level: 2,
    type: "mcq",
    prompt: "في أي غار نزل الوحي لأول مرة على النبي ﷺ؟",
    options: ["غار حراء", "غار ثور", "غار أحد", "غار النور"],
    answer: "غار حراء",
    explanation: "نزل الوحي لأول مرة في غار حراء.",
    reference: "صحيح البخاري — بدء الوحي.",
  },
  {
    level: 3,
    type: "mcq",
    prompt: "كم عدد سنوات الدعوة في مكة قبل الهجرة؟",
    options: ["١٠", "١٣", "٢٣", "٢٠"],
    answer: "١٣",
    explanation: "دامت الدعوة في مكة ١٣ سنة قبل الهجرة إلى المدينة.",
    reference: "السيرة النبوية.",
  },
  {
    level: 2,
    type: "mcq",
    prompt: "ما هي الصلاة التي فُرضت في الإسراء والمعراج؟",
    options: ["الزكاة", "الصلاة", "الصوم", "الحج"],
    answer: "الصلاة",
    explanation: "فُرضت الصلوات الخمس في الإسراء والمعراج.",
    reference: "صحيح البخاري — الإسراء.",
  },
  {
    level: 4,
    type: "mcq",
    prompt: "من هو أول خليفة راشد؟",
    options: ["عمر بن الخطاب", "أبو بكر الصديق", "عثمان بن عفان", "علي بن أبي طالب"],
    answer: "أبو بكر الصديق",
    explanation: "أبو بكر الصديق رضي الله عنه أول الخلفاء الراشدين.",
    reference: "تاريخ الخلفاء — السيوطي.",
  },
  {
    level: 3,
    type: "truefalse",
    prompt: "الزكاة فُرضت في السنة الثانية للهجرة.",
    options: ["صح", "خطأ"],
    answer: "صح",
    explanation: "فُرضت الزكاة في السنة الثانية للهجرة.",
    reference: "فقه الزكاة.",
  },
  {
    level: 5,
    type: "mcq",
    prompt: "ما هو كتاب الإيمان في صحيح مسلم؟",
    options: ["كتاب الصلاة", "كتاب الإيمان", "كتاب الزكاة", "كتاب الحج"],
    answer: "كتاب الإيمان",
    explanation: "صحيح مسلم يبدأ بكتاب الإيمان.",
    reference: "صحيح مسلم.",
  },
  /* ---- توسعة: أنبياء ورسل ---- */
  { level: 1, type: "mcq", prompt: "من هو أول الأنبياء؟", options: ["نوح", "آدم", "إبراهيم", "موسى"], answer: "آدم", explanation: "آدم عليه السلام أول الأنبياء والبشر.", reference: "القرآن: سورة البقرة ٣٠–٣٧." },
  { level: 1, type: "mcq", prompt: "من هو نبي الله الذي بنى الكعبة مع ابنه؟", options: ["موسى", "عيسى", "إبراهيم", "نوح"], answer: "إبراهيم", explanation: "إبراهيم وإسماعيل عليهما السلام رفعا قواعد البيت.", reference: "القرآن: سورة البقرة ١٢٧." },
  { level: 2, type: "mcq", prompt: "من هو نبي الله الذي أُرسل إلى قوم عاد؟", options: ["هود", "صالح", "شعيب", "لوط"], answer: "هود", explanation: "هود عليه السلام أُرسل إلى قوم عاد.", reference: "القرآن: سورة هود." },
  { level: 2, type: "mcq", prompt: "من هو نبي الله الذي أُرسل إلى قوم ثمود؟", options: ["هود", "صالح", "شعيب", "لوط"], answer: "صالح", explanation: "صالح عليه السلام أُرسل إلى قوم ثمود.", reference: "القرآن: سورة الأعراف ٧٣–٧٩." },
  { level: 2, type: "mcq", prompt: "من هو نبي الله الذي أُرسل إلى قوم مدين؟", options: ["هود", "صالح", "شعيب", "لوط"], answer: "شعيب", explanation: "شعيب عليه السلام أُرسل إلى قوم مدين.", reference: "القرآن: سورة هود ٨٤–٩٥." },
  { level: 2, type: "mcq", prompt: "من هو نبي الله الذي أُرسل إلى قوم لوط؟", options: ["هود", "صالح", "شعيب", "لوط"], answer: "لوط", explanation: "لوط عليه السلام أُرسل إلى قوم سدوم.", reference: "القرآن: سورة هود ٧٧–٨٣." },
  { level: 3, type: "mcq", prompt: "من هو نبي الله الذي ابتلعه الحوت؟", options: ["يونس", "أيوب", "يوسف", "يعقوب"], answer: "يونس", explanation: "يونس عليه السلام (ذو النون) ابتلعه الحوت.", reference: "القرآن: سورة الصافات ١٣٩–١٤٨." },
  { level: 3, type: "mcq", prompt: "من هو نبي الله الذي صبر على البلاء؟", options: ["أيوب", "يوسف", "يعقوب", "إسماعيل"], answer: "أيوب", explanation: "أيوب عليه السلام ابتُلي وصبر.", reference: "القرآن: سورة ص ٤١–٤٤." },
  { level: 3, type: "mcq", prompt: "من هو نبي الله الذي فُتن بجمال امرأة العزيز؟", options: ["يوسف", "يعقوب", "إسماعيل", "إسحاق"], answer: "يوسف", explanation: "يوسف عليه السلام فُتن بامرأة العزيز.", reference: "القرآن: سورة يوسف." },
  { level: 4, type: "mcq", prompt: "من هو نبي الله الذي خاطبه الله من وراء حجاب؟", options: ["موسى", "إبراهيم", "محمد", "عيسى"], answer: "موسى", explanation: "كلّم الله موسى تكليمًا.", reference: "القرآن: سورة النساء ١٦٤." },
  { level: 4, type: "mcq", prompt: "من هو نبي الله الذي رُفع إلى السماء؟", options: ["عيسى", "إدريس", "محمد", "إبراهيم"], answer: "عيسى", explanation: "رفع الله عيسى عليه السلام إلى Himself.", reference: "القرآن: سورة النساء ١٥٨." },
  { level: 5, type: "mcq", prompt: "من هو نبي الله الذي رُفع (إدريس)؟", options: ["إدريس", "إلياس", "اليسع", "ذو الكفل"], answer: "إدريس", explanation: "إدريس عليه السلام رُفع مكانًا عليًّا.", reference: "القرآن: سورة مريم ٥٦–٥٧." },
  /* ---- توسعة: سيرة ---- */
  { level: 1, type: "mcq", prompt: "في أي مدينة وُلد النبي ﷺ؟", options: ["المدينة", "مكة", "الطائف", "القدس"], answer: "مكة", explanation: "وُلد النبي ﷺ في مكة المكرمة.", reference: "السيرة النبوية." },
  { level: 1, type: "mcq", prompt: "في أي عام وُلد النبي ﷺ؟", options: ["عام الفيل", "عام الفتح", "عام الوفود", "عام حنين"], answer: "عام الفيل", explanation: "وُلد ﷺ في عام الفيل.", reference: "السيرة النبوية." },
  { level: 2, type: "mcq", prompt: "من هي مرضعة النبي ﷺ؟", options: ["حليمة السعدية", "أمية بنت وهب", "فاطمة بنت أسد", "أروى بنت عبد المطلب"], answer: "حليمة السعدية", explanation: "أرضعت حليمة السعدية النبي ﷺ.", reference: "السيرة النبوية." },
  { level: 2, type: "mcq", prompt: "من هو عم النبي ﷺ الذي كفله بعد وفاة أمه؟", options: ["أبو طالب", "العباس", "حمزة", "أبو لهب"], answer: "أبو طالب", explanation: "أبو طالب كفل النبي ﷺ بعد وفاة أمه.", reference: "السيرة النبوية." },
  { level: 3, type: "mcq", prompt: "في أي غار نزل الوحي أول مرة؟", options: ["غار حراء", "غار ثور", "غار أحد", "غار النور"], answer: "غار حراء", explanation: "نزل الوحي أول مرة في غار حراء.", reference: "صحيح البخاري — بدء الوحي." },
  { level: 3, type: "mcq", prompt: "كم سنة دامت الدعوة في مكة؟", options: ["١٠", "١٣", "٢٣", "٢٠"], answer: "١٣", explanation: "دامت الدعوة في مكة ١٣ سنة.", reference: "السيرة النبوية." },
  { level: 4, type: "mcq", prompt: "في أي سنة كانت الهجرة إلى المدينة؟", options: ["٦١٠م", "٦٢٢م", "٦٣٠م", "٦٣٢م"], answer: "٦٢٢م", explanation: "الهجرة كانت عام ٦٢٢م.", reference: "التاريخ الإسلامي." },
  { level: 4, type: "mcq", prompt: "كم استمرت الدعوة في المدينة؟", options: ["٥", "٨", "١٠", "١٣"], answer: "١٠", explanation: "دامت الدعوة في المدينة ١٠ سنوات.", reference: "السيرة النبوية." },
  { level: 5, type: "mcq", prompt: "في أي عام تُوفي النبي ﷺ؟", options: ["٦٢٢م", "٦٢٤م", "٦٣٠م", "٦٣٢م"], answer: "٦٣٢م", explanation: "تُوفي النبي ﷺ عام ٦٣٢م (١١هـ).", reference: "السيرة النبوية." },
  /* ---- توسعة: صحابة ---- */
  { level: 2, type: "mcq", prompt: "من هو أبو بكر الصديق؟", options: ["خليفة", "صحابي", "تابع", "إمام"], answer: "خليفة", explanation: "أبو بكر الصديق أول خليفة راشد.", reference: "التاريخ الإسلامي." },
  { level: 2, type: "mcq", prompt: "من هو الفاروق؟", options: ["عمر بن الخطاب", "عثمان بن عفان", "علي بن أبي طالب", "أبو بكر"], answer: "عمر بن الخطاب", explanation: "عمر بن الخطاب لُقّب بالفاروق.", reference: "كتب الصحابة." },
  { level: 3, type: "mcq", prompt: "من هو ذو النورين؟", options: ["عثمان بن عفان", "علي بن أبي طالب", "طلحة", "الزبير"], answer: "عثمان بن عفان", explanation: "عثمان بن عفان لُقّب بذي النورين.", reference: "كتب الصحابة." },
  { level: 3, type: "mcq", prompt: "من هو سيف الله المسلول؟", options: ["خالد بن الوليد", "سعد بن أبي وقاص", "عمرو بن العاص", "أبو عبيدة"], answer: "خالد بن الوليد", explanation: "خالد بن الوليد لُقّب بسيف الله المسلول.", reference: "كتب الصحابة." },
  { level: 4, type: "mcq", prompt: "من هو أمين هذه الأمة؟", options: ["أبو عبيدة بن الجراح", "خالد بن الوليد", "سعد بن أبي وقاص", "عمرو بن العاص"], answer: "أبو عبيدة بن الجراح", explanation: "أبو عبيدة بن الجراح لُقّب بأمين الأمة.", reference: "كتب الصحابة." },
  { level: 4, type: "mcq", prompt: "من هو سعد بن أبي وقاص؟", options: ["أول من رمى بسهم في الإسلام", "أول من أسلم", "أول خليفة", "أول مؤذن"], answer: "أول من رمى بسهم في الإسلام", explanation: "سعد بن أبي وقاص أول من رمى بسهم في سبيل الله.", reference: "كتب الصحابة." },
  { level: 5, type: "mcq", prompt: "من هو أول مؤذن في الإسلام؟", options: ["بلال بن رباح", "أبو ذر", "عمار بن ياسر", "صهيب"], answer: "بلال بن رباح", explanation: "بلال بن رباح أول مؤذن.", reference: "كتب الصحابة." },
  /* ---- توسعة: عبادات ---- */
  { level: 1, type: "mcq", prompt: "كم ركعة في صلاة الفجر؟", options: ["٢", "٣", "٤", "٥"], answer: "٢", explanation: "صلاة الفجر ركعتان.", reference: "فقه الصلاة." },
  { level: 1, type: "mcq", prompt: "كم ركعة في صلاة الظهر؟", options: ["٢", "٣", "٤", "٥"], answer: "٤", explanation: "صلاة الظهر ٤ ركعات.", reference: "فقه الصلاة." },
  { level: 1, type: "mcq", prompt: "كم ركعة في صلاة العصر؟", options: ["٢", "٣", "٤", "٥"], answer: "٤", explanation: "صلاة العصر ٤ ركعات.", reference: "فقه الصلاة." },
  { level: 1, type: "mcq", prompt: "كم ركعة في صلاة المغرب؟", options: ["٢", "٣", "٤", "٥"], answer: "٣", explanation: "صلاة المغرب ٣ ركعات.", reference: "فقه الصلاة." },
  { level: 1, type: "mcq", prompt: "كم ركعة في صلاة العشاء؟", options: ["٢", "٣", "٤", "٥"], answer: "٤", explanation: "صلاة العشاء ٤ ركعات.", reference: "فقه الصلاة." },
  { level: 2, type: "mcq", prompt: "ما هو نصاب زكاة الذهب؟", options: ["٥٠ غرام", "٨٥ غرام", "١٠٠ غرام", "٢٠٠ غرام"], answer: "٨٥ غرام", explanation: "نصاب زكاة الذهب ٨٥ غرامًا.", reference: "فقه الزكاة." },
  { level: 2, type: "mcq", prompt: "ما نسبة زكاة المال؟", options: ["٢.٥٪", "٥٪", "١٠٪", "٢٠٪"], answer: "٢.٥٪", explanation: "زكاة المال ٢.٥٪.", reference: "فقه الزكاة." },
  { level: 3, type: "mcq", prompt: "كم يومًا صيام رمضان (الحد الأدنى)؟", options: ["٢٨", "٢٩", "٣٠", "٣١"], answer: "٢٩", explanation: "رمضان ٢٩ أو ٣٠ يومًا.", reference: "فقه الصيام." },
  { level: 3, type: "mcq", prompt: "ما هي كفارة إفطار رمضان (عمدًا)؟", options: ["إطعام مسكين", "عتق رقبة", "صيام شهرين", "جميع ما ذُكر"], answer: "جميع ما ذُكر", explanation: "كفارة إفطار رمضان: عتق رقبة، أو صيام شهرين، أو إطعام ٦٠ مسكينًا.", reference: "فقه الصيام." },
  { level: 4, type: "mcq", prompt: "كم طوافًا في عمرة؟", options: ["٣", "٥", "٧", "١٠"], answer: "٧", explanation: "العمرة: ٧ أشواط طواف.", reference: "فقه الحج." },
  { level: 4, type: "mcq", prompt: "كم سعيًا بين الصفا والمروة؟", options: ["٥", "٧", "١٠", "١٤"], answer: "٧", explanation: "السعي ٧ أشواط.", reference: "فقه الحج." },
  { level: 5, type: "mcq", prompt: "ما هي أركان الحج؟", options: ["الإحرام والطواف والوقوف بعرفة", "السعي والحلق", "المبيت بمنى", "رمي الجمار"], answer: "الإحرام والطواف والوقوف بعرفة", explanation: "أركان الحج: الإحرام، والطواف، والوقوف بعرفة.", reference: "فقه الحج." },
  /* ---- توسعة: أدعية وأذكار ---- */
  { level: 1, type: "mcq", prompt: "ما ذكر الصباح والمساء؟", options: ["أذكار", "قرآن", "حديث", "دعاء"], answer: "أذكار", explanation: "أذكار الصباح والمساء من السنّة.", reference: "حصن Muslim." },
  { level: 2, type: "mcq", prompt: "ما هو دعاء الاستفتاح؟", options: ["اللهم باعد بيني...", "سبحانك اللهم...", "الحمد لله...", "الله أكبر..."], answer: "سبحانك اللهم...", explanation: "دعاء الاستفتاح: «سبحانك اللهم وبحمدك...».", reference: "صحيح Muslim." },
  { level: 3, type: "truefalse", prompt: "التسبيح (سبحان الله) ٣٣ مرة بعد الصلاة من السنّة.", options: ["صح", "خطأ"], answer: "صح", explanation: "التسبيح ٣٣ والتحميد ٣٣ والتكبير ٣٣ من السنّة.", reference: "صحيح Muslim." },
  { level: 4, type: "mcq", prompt: "كم عدد تكبيرات العيد؟", options: ["٥", "٧", "٩", "١٢"], answer: "٧", explanation: "تكبيرات العيد (في الركعة الأولى ٧، والثانية ٥) — والمشهور ٧ و٥.", reference: "فقه الصلاة." },
  { level: 5, type: "mcq", prompt: "ما هو دعاء ختم القرآن؟", options: ["اللهم ارحمني بالقرآن", "اللهم اجعل القرآن...", "اللهم اجعله حجة لي", "جميع ما ذُكر"], answer: "جميع ما ذُكر", explanation: "أدعية ختم القرآن متعددة.", reference: "سنن الترمذي." },
  /* ---- توسعة: تاريخ ---- */
  { level: 3, type: "mcq", prompt: "في أي عام فُتحت مكة؟", options: ["٦٢٤م", "٦٢٨م", "٦٣٠م", "٦٣٢م"], answer: "٦٣٠م", explanation: "فتح مكة عام ٦٣٠م (٨هـ).", reference: "التاريخ الإسلامي." },
  { level: 3, type: "mcq", prompt: "في أي عام كانت غزوة بدر؟", options: ["١هـ", "٢هـ", "٣هـ", "٤هـ"], answer: "٢هـ", explanation: "غزوة بدر في رمضان ٢هـ.", reference: "التاريخ الإسلامي." },
  { level: 4, type: "mcq", prompt: "في أي عام كانت غزوة أحد؟", options: ["٢هـ", "٣هـ", "٤هـ", "٥هـ"], answer: "٣هـ", explanation: "غزوة أحد في شوال ٣هـ.", reference: "التاريخ الإسلامي." },
  { level: 4, type: "mcq", prompt: "في أي عام كانت غزوة الخندق؟", options: ["٣هـ", "٤هـ", "٥هـ", "٦هـ"], answer: "٥هـ", explanation: "غزوة الخندق (الأحزاب) ٥هـ.", reference: "التاريخ الإسلامي." },
  { level: 5, type: "mcq", prompt: "في أي عام كانت صلح الحديبية؟", options: ["٥هـ", "٦هـ", "٧هـ", "٨هـ"], answer: "٦هـ", explanation: "صلح الحديبية ٦هـ.", reference: "التاريخ الإسلامي." },
  /* ---- توسعة: عقيدة ---- */
  { level: 1, type: "mcq", prompt: "كم عدد أركان الإيمان؟", options: ["٤", "٥", "٦", "٧"], answer: "٦", explanation: "أركان الإيمان ٦.", reference: "صحيح Muslim." },
  { level: 2, type: "mcq", prompt: "ما هو التوحيد؟", options: ["توحيد الربوبية", "توحيد الألوهية", "توحيد الأسماء والصفات", "جميع ما ذُكر"], answer: "جميع ما ذُكر", explanation: "التوحيد يشمل الربوبية والألوهية والأسماء والصفات.", reference: "علوم العقيدة." },
  { level: 3, type: "mcq", prompt: "ما هو الشرك؟", options: ["الكفر", "الشرك", "النفاق", "الفسق"], answer: "الشرك", explanation: "الشرك إشراك غير الله في العبادة.", reference: "علوم العقيدة." },
  { level: 4, type: "mcq", prompt: "ما هي أسماء الله الحسنى؟", options: ["٩٩", "١٠٠", "١٠١", "١٠٢"], answer: "٩٩", explanation: "لله ٩٩ اسمًا حسنى.", reference: "صحيح البخاري." },
  { level: 5, type: "mcq", prompt: "من خالق كل شيء؟", options: ["الله", "الملائكة", "الجن", "الإنس"], answer: "الله", explanation: "الله خالق كل شيء.", reference: "القرآن: سورة الزمر ٦٢." },
  /* ---- توسعة: manners ---- */
  { level: 1, type: "mcq", prompt: "ما هو خيركم؟", options: ["أحسنكم خُلقًا", "أغناكم", "أقواكم", "أعلمكم"], answer: "أحسنكم خُلقًا", explanation: "«خيركم أحسنكم خُلقًا».", reference: "صحيح البخاري." },
  { level: 2, type: "mcq", prompt: "ما هو بر الوالدين؟", options: ["طاعتهما", "إكرامهما", "الإنفاق عليهما", "جميع ما ذُكر"], answer: "جميع ما ذُكر", explanation: "بر الوالدين يشمل الطاعة والإكرام والإنفاق.", reference: "القرآن: سورة الإسراء ٢٣." },
  { level: 3, type: "mcq", prompt: "ما هي صلة الرحم؟", options: ["صلة الأقارب", "صلة الأصدقاء", "صلة الجيران", "صلة الزملاء"], answer: "صلة الأقارب", explanation: "صلة الرحم صلة الأقارب.", reference: "صحيح البخاري." },
  { level: 4, type: "mcq", prompt: "ما هو الإحسان؟", options: ["أن تعبد الله كأنك تراه", "الصلاة", "الزكاة", "الصوم"], answer: "أن تعبد الله كأنك تراه", explanation: "الإحسان: «أن تعبد الله كأنك تراه».", reference: "صحيح Muslim — حديث جبريل." },
  { level: 5, type: "mcq", prompt: "ما هو التواضع؟", options: ["خفض الجناح", "الكبر", "الغلظة", "القسوة"], answer: "خفض الجناح", explanation: "التواضع: «وَاخْفِضْ جَنَاحَكَ لِلْمُؤْمِنِينَ».", reference: "القرآن: سورة الحجر ٨٨." },
  /* ---- توسعة: hadith ---- */
  { level: 2, type: "mcq", prompt: "من روى حديث «إنما الأعمال بالنيات»؟", options: ["البخاري", "Muslim", "أبو داود", "الترمذي"], answer: "البخاري", explanation: "رواه البخاري ومسلم.", reference: "صحيح البخاري." },
  { level: 3, type: "mcq", prompt: "ما هو حديث «المسلم من سلم Muslim من لسانه ويده»؟", options: ["البخاري", "Muslim", "أبو داود", "ابن ماجه"], answer: "البخاري", explanation: "رواه البخاري.", reference: "صحيح البخاري." },
  { level: 4, type: "mcq", prompt: "ما هو حديث «لا يؤمن أحدكم حتى يحب لأخيه ما يحب لنفسه»؟", options: ["البخاري", "Muslim", "أبو داود", "الترمذي"], answer: "البخاري", explanation: "رواه البخاري ومسلم.", reference: "صحيح البخاري." },
  { level: 5, type: "mcq", prompt: "ما هو حديث «الدين النصيحة»؟", options: ["Muslim", "البخاري", "أبو داود", "الترمذي"], answer: "Muslim", explanation: "رواه Muslim.", reference: "صحيح Muslim." },
  /* ---- توسعة: quran facts (cross) ---- */
  { level: 1, type: "mcq", prompt: "كم سجدة في صلاة التلاوة؟", options: ["١٠", "١٤", "١٥", "١٢"], answer: "١٤", explanation: "سجدات التلاوة ١٤.", reference: "علوم القرآن." },
  { level: 2, type: "mcq", prompt: "في أي سورة آية الكرسي؟", options: ["آل عمران", "البقرة", "النساء", "المائدة"], answer: "البقرة", explanation: "آية الكرسي في البقرة (٢٥٥).", reference: "القرآن: البقرة ٢٥٥." },
  { level: 3, type: "mcq", prompt: "ما هي أطول آية في القرآن؟", options: ["آية الدَّين", "آية الكرسي", "آية المباهلة", "آية الصيام"], answer: "آية الدَّين", explanation: "آية الدَّين (البقرة ٢٨٢) أطول آية.", reference: "القرآن: البقرة ٢٨٢." },
  { level: 4, type: "mcq", prompt: "كم مرة ذُكر اسم محمد ﷺ في القرآن؟", options: ["٣", "٤", "٥", "٦"], answer: "٤", explanation: "ذُكر اسم محمد ﷺ ٤ مرات.", reference: "علوم القرآن." },
  { level: 5, type: "mcq", prompt: "كم مرة ذُكر اسم عيسى في القرآن؟", options: ["٢٥", "٣٠", "٣٥", "٤٠"], answer: "٢٥", explanation: "ذُكر اسم عيسى ٢٥ مرة.", reference: "علوم القرآن." },
];

async function quranBankNote(): Promise<void> {
  try {
    await loadHafsText();
  } catch {
    /* النص المضمّن غير متاح: يظهر خطأ واضح للمستخدم. */
  }
}

export async function buildLevelQuestions(
  level: ChallengeLevel,
  seen: string[] = [],
): Promise<ChallengeQuestion[]> {
  if (level.track === "quran") {
    await quranBankNote();
    return buildQuranQuestions(level, seen);
  }
  if (level.track === "tuhfa") return buildTuhfaQuestions(level, seen);
  const pool = ISLAMIC_BANK.filter((item) => item.level <= level.number);
  const fresh = pool.filter((item) => !seen.includes(`i:${item.prompt}`));
  const source = fresh.length >= level.count ? fresh : pool;
  return shuffle(source)
    .slice(0, Math.min(level.count, source.length))
    .map((item, index) => ({
      id: `i-${level.number}-${index}-${item.level}`,
      track: "islamic" as const,
      level: level.number,
      type: item.type,
      prompt: item.prompt,
      options: shuffle(item.options),
      answer: item.answer,
      explanation: item.explanation,
      reference: item.reference,
    }));
}

/* ------------------------------------------------------------------ */
/* المحاولات والمكافآت                                                  */
/* ------------------------------------------------------------------ */

export function starsFor(score: number, passed: boolean): number {
  if (!passed) return 0;
  if (score >= 95) return 3;
  if (score >= 85) return 2;
  return 1;
}

export function startAttempt(level: ChallengeLevel, questions: ChallengeQuestion[]): ActiveAttempt {
  return {
    track: level.track,
    level: level.number,
    index: 0,
    correct: 0,
    startedAt: Date.now(),
    questions,
    answers: [],
  };
}

export function recordAnswer(
  attempt: ActiveAttempt,
  chosen: string,
): { attempt: ActiveAttempt; correct: boolean } {
  const question = attempt.questions[attempt.index];
  if (!question) return { attempt, correct: false };
  /* سؤال «اكتب»: تُقبل الإجابة بلا تشكيل ولا همزات ولا مسافات. */
  const normalize = (value: string) =>
    value
      .toLowerCase()
      .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
      .replace(/[\u0623\u0625\u0622\u0671]/g, "\u0627")
      .replace(/\u0649/g, "\u064A")
      .replace(/\u0629/g, "\u0647")
      .replace(/[^a-z0-9\u0621-\u064A]+/g, "");
  const correct =
    question.type === "write"
      ? normalize(chosen).length > 0 && normalize(chosen) === normalize(question.answer)
      : chosen.trim() === question.answer.trim();
  const answers = [...attempt.answers, { questionId: question.id, chosen, correct }];
  return {
    attempt: {
      ...attempt,
      answers,
      correct: attempt.correct + (correct ? 1 : 0),
      index: Math.min(attempt.questions.length, attempt.index + 1),
    },
    correct,
  };
}

export function finishAttempt(
  state: ChallengeState,
  attempt: ActiveAttempt,
): { state: ChallengeState; result: ChallengeAttempt; newBadges: BadgeId[] } {
  const level = levelOf(attempt.track, attempt.level);
  const total = attempt.questions.length;
  const score = Math.round((attempt.correct / Math.max(1, total)) * 100);
  const passed = score >= level.passScore;
  const stars = starsFor(score, passed);
  const seconds = Math.round((Date.now() - attempt.startedAt) / 1000);
  const gained = attempt.correct * 10 + (passed ? level.points : 0);
  const key = levelKey(attempt.track, level.number);
  const previous = state.best[key];
  const bestPoints = previous?.points ?? 0;
  const points = passed ? Math.max(bestPoints, level.points) : 0;
  const badgeSet = new Set(state.badges);
  const newBadges: BadgeId[] = [];

  const award = (badge: BadgeId) => {
    if (!badgeSet.has(badge)) {
      badgeSet.add(badge);
      newBadges.push(badge);
    }
  };

  award("first-challenge");
  const today = dayKey(Date.now());
  let streak = state.streak;
  if (state.lastDay !== today) {
    const yesterday = dayKey(Date.now() - 86_400_000);
    streak = state.lastDay === yesterday ? state.streak + 1 : 1;
  }
  if (streak >= 7) award("seven-day-streak");
  if (score === 100) award("perfect-score");
  if (attempt.track === "quran" && level.number >= 3) award("quran-explorer");
  if (attempt.track === "tuhfa" && level.number >= 3) award("tuhfa-learner");
  if (attempt.track === "islamic" && level.number >= 3) award("knowledge-champion");

  const unlocked = { ...state.unlocked };
  if (passed && level.number + 1 <= CHALLENGE_LEVELS[attempt.track].length) {
    unlocked[attempt.track] = Math.max(unlocked[attempt.track] || 1, level.number + 1);
  }

  const nextBest: ChallengeState["best"] = {
    ...state.best,
    [key]: {
      score: Math.max(previous?.score ?? 0, score),
      stars: Math.max(previous?.stars ?? 0, stars),
      points: Math.max(previous?.points ?? 0, points),
      attempts: (previous?.attempts ?? 0) + 1,
      at: Date.now(),
    },
  };

  const allCompleted = (["quran", "tuhfa", "islamic"] as TrackId[]).every((track) =>
    CHALLENGE_LEVELS[track].every((item) => (nextBest[levelKey(track, item.number)]?.score ?? -1) >= item.passScore),
  );
  if (allCompleted) award("challenge-master");

  const seen = {
    ...state.seen,
    [attempt.track]: unique([...(state.seen[attempt.track] ?? []), ...attempt.questions.map((item) => item.id)]).slice(-6000),
  };

  const result: ChallengeAttempt = {
    track: attempt.track,
    level: level.number,
    at: Date.now(),
    score,
    stars,
    points: gained,
    passed,
    correct: attempt.correct,
    total,
    seconds,
  };

  return {
    newBadges,
    result,
    state: {
      ...state,
      points: state.points + gained,
      stars: state.stars + Math.max(0, stars - (previous?.stars ?? 0)),
      unlocked,
      best: nextBest,
      badges: [...badgeSet],
      history: [result, ...state.history].slice(0, 100),
      streak,
      lastDay: today,
      seen,
      active: null,
      pending: state.pending + 1,
    },
  };
}

export function leaderboardOf(state: ChallengeState, name: string) {
  return [
    { name, points: state.points, badges: state.badges.length, me: true },
  ];
}
