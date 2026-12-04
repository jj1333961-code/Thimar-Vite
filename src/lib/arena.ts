/**
 * تحدي الجماعة (Arena) — محرّك المحتوى والإعدادات للاعبين ٢–١٠.
 *
 * كل الأسئلة تُبنى من البنك المعتمد المضمَّن:
 *   القرآن: نص المصحف المضمَّن، والتحفة: المتن المضمَّن، والإسلاميات: بنك مُراجَع.
 * لا توليد ديني لحظيًا. الخادم هو من يصحّح ويحتسب النقاط في المباريات الأونلاين.
 */
import { loadHafsSurah } from "./mushafText";
import { surahs } from "../data/surahs";
import { tuhfaSections } from "../data/tuhfa";
import { ISLAMIC_BANK } from "./challenges";
import { surahsForJuzs, juzOfSurah, surahAyahCounts, juzStarts } from "../data/juzSurahs";

export type ArenaCategory = "quran" | "tuhfa" | "islamic" | "mutashabihat" | "tajweed" | "rulings" | "vocabulary" | "surahjuz";
export type ArenaDifficulty = "beginner" | "easy" | "intermediate" | "advanced" | "expert";
export type ArenaQuestionType = "mcq" | "truefalse" | "complete" | "order" | "rule" | "challenge";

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

export const ARENA_CATEGORIES: Array<{ id: ArenaCategory; title: string; short: string; icon: "book" | "file" | "globe" }> = [
  { id: "quran", title: "القرآن الكريم", short: "قرآن", icon: "book" },
  { id: "tuhfa", title: "تحفة الأطفال", short: "تحفة", icon: "file" },
  { id: "islamic", title: "المعلومات الإسلامية", short: "إسلاميات", icon: "globe" },
  { id: "mutashabihat", title: "المتشابهات", short: "متشابهات", icon: "book" },
  { id: "tajweed", title: "التجويد", short: "تجويد", icon: "book" },
  { id: "rulings", title: "الأحكام القرآنية", short: "أحكام", icon: "book" },
  { id: "vocabulary", title: "مفردات القرآن", short: "مفردات", icon: "book" },
  { id: "surahjuz", title: "السور والأجزاء", short: "سور/أجزاء", icon: "book" },
];

export const ARENA_DIFFICULTY: Array<{ id: ArenaDifficulty; title: string; hint: string }> = [
  { id: "beginner", title: "مبتدئ", hint: "أسئلة مباشرة وحقائق أساسية" },
  { id: "easy", title: "سهل", hint: "سور قصيرة وأبواب أولى" },
  { id: "intermediate", title: "متوسط", hint: "خيارات أوسع وآيات أطول" },
  { id: "advanced", title: "متقدم", hint: "أسئلة مركّبة من المتن والمصحف" },
  { id: "expert", title: "خبير", hint: "تفاصيل دقيقة وتراكيب معقدة" },
];

export const ARENA_TIMERS = [10, 15, 20, 30] as const;
export const ARENA_COUNTS = [5, 7, 10, 12, 15] as const;

export const DEFAULT_CONFIG: ArenaConfig = {
  categories: ["quran", "tuhfa", "islamic"],
  difficulty: "intermediate",
  count: 7,
  timer: 20,
  capacity: 6,
  special: true,
  quranScope: { kind: "all" },
};

export function normalizeConfig(input: Partial<ArenaConfig> | undefined): ArenaConfig {
  const categories = Array.isArray(input?.categories)
    ? input.categories.filter((item): item is ArenaCategory => ARENA_CATEGORIES.some((cat) => cat.id === item))
    : [];
  return {
    categories: categories.length ? categories : [...DEFAULT_CONFIG.categories],
    difficulty: ARENA_DIFFICULTY.some((item) => item.id === input?.difficulty) ? (input!.difficulty as ArenaDifficulty) : DEFAULT_CONFIG.difficulty,
    count: Math.max(3, Math.min(20, Number(input?.count) || DEFAULT_CONFIG.count)),
    timer: (ARENA_TIMERS as readonly number[]).includes(Number(input?.timer)) ? (Number(input?.timer) as ArenaConfig["timer"]) : DEFAULT_CONFIG.timer,
    capacity: Math.max(2, Math.min(10, Number(input?.capacity) || DEFAULT_CONFIG.capacity)),
    special: input?.special !== false,
    quranScope: input?.quranScope ?? DEFAULT_CONFIG.quranScope,
  };
}

export function categoryTitle(id: ArenaCategory): string {
  return ARENA_CATEGORIES.find((item) => item.id === id)?.title ?? "مختلط";
}

export function difficultyTitle(id: ArenaDifficulty): string {
  return ARENA_DIFFICULTY.find((item) => item.id === id)?.title ?? "متوسط";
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
  const seconds = question.special ? Math.max(5, Math.floor(timer / 2)) : timer;
  if (elapsedMs > seconds * 1000) return 0;
  const speed = 50 * Math.max(0, 1 - elapsedMs / (seconds * 1000));
  return Math.round((100 + speed) * (question.special ? 1.5 : 1));
}

export function effectiveTimer(question: { special?: boolean } | null | undefined, timer: number): number {
  return question?.special ? Math.max(5, Math.floor(timer / 2)) : timer;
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
};

/* كل سور المصحف الـ١١٤ متاحة للبنك؛ كل مباراة تسحب عينة عشوائية
   لتبقى البداية سريعة على الهاتف، مع تغطية السور جميعًا عبر المباريات. */
const QURAN_SURAHS = Array.from({ length: 114 }, (_, index) => index + 1);
const QURAN_BATCH = 40;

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

async function quranSeeds(allowedSurahs?: number[] | null): Promise<Seed[]> {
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
  const names = valid.map((item) => surahName(item.number));
  for (const surah of valid) {
    const count = surah.ayahs.length;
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
        options: shuffle(unique([name, ...shuffle(names.filter((item) => item !== name)).slice(0, 3)])),
        answer: name,
        explanation: `هي من ${name}: ${reference}.`,
        reference,
      });
      if (words.length >= 4) {
        const cut = Math.max(2, Math.floor(words.length * 0.55));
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
      if (words.length >= 5 && words.length <= 14) {
        seeds.push({
          category: "quran",
          difficulty,
          type: "order",
          prompt: `رتّب الكلمات لتكوين الآية كما في المصحف (${name}).`,
          options: [],
          answer: ayah.text,
          explanation: `الآية كاملة: «${ayah.text}».`,
          reference,
          words: words,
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
        const wrong = shuffle(
          unique([count - 1, count + 1, ...valid.filter((item) => item.number !== surah.number).map((item) => item.ayahs.length)]).filter(
            (value) => value > 0 && value !== count,
          ),
        ).slice(0, 3);
        seeds.push({
          category: "quran",
          difficulty: (difficulty <= 3 ? difficulty + 1 : 5) as 1 | 2 | 3 | 4 | 5,
          type: "challenge",
          prompt: `كم عدد آيات سورة ${name}؟`,
          options: shuffle([String(count), ...wrong.map(String)]),
          answer: String(count),
          explanation: `سورة ${name} عدد آياتها ${count} آية في المصحف.`,
          reference: "المصحف الشريف — عدد الآيات.",
        });
      }
      void baseId;
    }
  }
  /* حقائق قرآنية مُتحقق منها (ثابتة) */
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
  seeds.push(...quranFacts);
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
  if (seed.options.length >= 2) return seed;
  const wrong = shuffle(unique(pool.filter((item) => item.answer !== seed.answer).map((item) => item.answer))).slice(0, 3);
  return { ...seed, options: shuffle([seed.answer, ...wrong]) };
}

function difficultyLevel(id: ArenaDifficulty): number {
  switch (id) {
    case "beginner": return 1;
    case "easy": return 2;
    case "intermediate": return 3;
    case "advanced": return 4;
    case "expert": return 5;
    default: return 3;
  }
}

function difficultyMatch(seedDifficulty: number, target: ArenaDifficulty, _index: number, _total: number): boolean {
  const level = difficultyLevel(target);
  if (level <= 2) return seedDifficulty <= level + 1;
  if (level >= 4) return seedDifficulty >= level - 1;
  return seedDifficulty >= level - 1 && seedDifficulty <= level + 1;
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

export async function buildArenaQuestions(configInput: Partial<ArenaConfig>, count?: number, playerId?: string): Promise<ArenaQuestion[]> {
  const config = normalizeConfig(configInput);
  const total = Math.max(3, Math.min(20, count ?? config.count));
  const categories = config.categories.length ? config.categories : (["quran", "tuhfa", "islamic"] as ArenaCategory[]);
  const bank: Seed[] = [];
  if (categories.includes("quran")) {
    const allowed = surahsInScope(config.quranScope);
    bank.push(...(await quranSeeds(allowed)));
  }
  if (categories.includes("tuhfa")) bank.push(...tuhfaSeeds());
  if (categories.includes("islamic")) bank.push(...islamicSeeds());
  if (categories.includes("mutashabihat")) bank.push(...mutashabihatSeeds());
  if (categories.includes("tajweed")) bank.push(...tajweedSeeds());
  if (categories.includes("rulings")) bank.push(...rulingsSeeds());
  if (categories.includes("vocabulary")) bank.push(...vocabularySeeds());
  if (categories.includes("surahjuz")) bank.push(...surahFactSeeds());

  // تتبّع الأسئلة المُشاهدة مسبقًا (unseen-first).
  const seenKeys = playerId ? loadSeenQuestionKeys(playerId) : new Set<string>();

  const chosen: Seed[] = [];
  const used = new Set<string>();
  let guard = 0;
  for (let index = 0; index < total && guard < total * 40; index += 1) {
    guard += 1;
    const category = categories[index % categories.length];
    const pool = bank.filter((seed) => seed.category === category && difficultyMatch(seed.difficulty, config.difficulty, index, total));
    const fallback = bank.filter((seed) => seed.category === category);
    const source = pool.length ? pool : fallback;
    const key = (seed: Seed) => `${seed.category}:${seed.prompt.replace(/\s+/g, " ").trim().toLowerCase()}:${seed.answer.trim().toLowerCase()}`;
    // ưu先 unseen questions
    const unseen = source.filter((seed) => !seenKeys.has(key(seed)) && !used.has(key(seed)));
    const candidates = unseen.length ? unseen : source.filter((seed) => !used.has(key(seed)));
    const pick = shuffle(candidates.length ? candidates : source).find((seed) => !used.has(key(seed)));
    if (!pick) {
      if (fallback.every((seed) => used.has(`${seed.category}:${seed.prompt}:${seed.answer}`))) break;
      continue;
    }
    used.add(key(pick));
    chosen.push(fillOptions(pick, bank));
  }

  if (chosen.length === 0) {
    throw new Error("تعذّر تجهيز أسئلة بهذا الإعداد. جرّب فئة أخرى.");
  }

  /* ترتيب عشوائي مع الحفاظ على التصاعدية عبر الثلث. */
  const ordered =
    config.difficulty === "expert"
      ? [...chosen].sort((a, b) => a.difficulty - b.difficulty)
      : shuffle(chosen);

  const mapped = ordered.slice(0, total).map((seed, index) => ({
    id: `${seed.category}-${index}-${Math.random().toString(36).slice(2, 7)}`,
    category: seed.category,
    difficulty: seed.difficulty,
    type: seed.type,
    prompt: seed.prompt,
    options: seed.options.length >= 2 ? seed.options : [seed.answer],
    answer: seed.answer,
    explanation: seed.explanation,
    reference: seed.reference,
    words: seed.words ? shuffle(seed.words.map((word) => word)) : undefined,
    special: config.special && index > 0 && (index + 1) % 4 === 0,
  }));
  const final = mapped.filter((q) => validateArenaQuestion(q).ok);
  // حفظ الأسئلة المُشاهدة (unseen-first في المباريات اللاحقة).
  if (playerId) {
    const keys = loadSeenQuestionKeys(playerId);
    for (const q of final) keys.add(q.id);
    saveSeenQuestionKeys(playerId, keys);
  }
  return final;
}

/* ------------------------------------------------------------------ */
/* التحقق من صحة السؤال (Quality Control)                              */
/* ------------------------------------------------------------------ */

export function validateArenaQuestion(q: ArenaQuestion): { ok: boolean; reason?: string } {
  if (!q.id || !q.prompt || q.prompt.trim().length < 3) return { ok: false, reason: "empty-prompt" };
  if (![1, 2, 3, 4, 5].includes(q.difficulty)) return { ok: false, reason: "bad-difficulty" };
  if (!q.answer || q.answer.trim().length < 1) return { ok: false, reason: "empty-answer" };
  if (!Array.isArray(q.options)) return { ok: false, reason: "bad-options" };
  if (q.options.length > 0 && !q.options.includes(q.answer)) return { ok: false, reason: "answer-not-in-options" };
  const uniqueOpts = new Set(q.options.map((o) => o.trim().toLowerCase()));
  if (uniqueOpts.size !== q.options.length) return { ok: false, reason: "duplicate-options" };
  if (q.type === "mcq" && q.options.length < 2) return { ok: false, reason: "mcq-needs-options" };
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

export function formatMs(ms: number): string {
  if (!ms) return "—";
  return `${(ms / 1000).toFixed(1)} ث`;
}

export function rankRows<T extends { score: number; correct: number; avgMs?: number }>(rows: T[]): T[] {
  return [...rows].sort((a, b) => b.score - a.score || b.correct - a.correct || (a.avgMs ?? 0) - (b.avgMs ?? 0));
}
