/*
 * «فهم القراءة»: مطابقة ما سمعه نموذج Tajweed v2 مع نص المصحف المحفوظ في
 * التطبيق (المصدر المعتمد) بدل الاكتفاء بعرض النص الصوتي الخام.
 *
 * يحوّل الرموز الصوتية إلى الحروف التي نُطقت، ثم يحاذيها كلمةً كلمة مع آيات
 * المرجع المختار، فيقول لكل كلمة: مطابقة، تحتاج مراجعة، خطأ، أو لم تُقرأ.
 * المقارنة تعمل محليًا على النص المحفوظ، بلا إنترنت وبلا إرسال الصوت.
 *
 * اختياريًا يقارن أيضًا «ضبط التشكيل» (الحركات المنطوقة) و«التجويد» (علامات
 * المدّ) بين ما سمعه النموذج ونص المصحف، فيعلّم الكلمة تنبيهًا لا خطأً.
 */

export type QuranWordMatchStatus = "ok" | "review" | "wrong" | "missing";

/** تنبيه دقيق: حركة (تشكيل) أو حكم تجويد ظاهر في الرموز الصوتية. */
export type WordIssue = "tashkeel" | "tajweed";

export type QuranMatchOptions = {
  /** يقارن الحركات المنطوقة مع تشكيل المصحف. */
  checkTashkeel?: boolean;
  /** يقارن مدّ الحروف/علامات المدّ مع ما سمعه النموذج (يتضمن التشكيل عند تفعيله معه). */
  checkTajweed?: boolean;
};

export type QuranWordMatch = {
  /** كلمة المصحف كما هي (مع تشكيلها). */
  text: string;
  /** رقم الآية داخل السورة. */
  ayah: number;
  /** ما سمعه النموذج لهذه الكلمة (حروف بلا تشكيل). */
  heard: string;
  status: QuranWordMatchStatus;
  /** تشابه من 0 إلى 1. */
  similarity: number;
  /** أول تنبيه (تشكيل أو تجويد) إن كان الفحص مفعّلًا. */
  issue?: WordIssue | null;
  /** كل التنبيهات التي وُجدت في الكلمة. */
  issues?: WordIssue[];
};

export type QuranMatchResult = {
  words: QuranWordMatch[];
  /** عدد الكلمات المطابقة تمامًا. */
  matched: number;
  /** عدد الكلمات التي تحتاج مراجعة. */
  review: number;
  /** عدد الكلمات الخاطئة. */
  wrong: number;
  /** عدد الكلمات التي لم تُقرأ. */
  missing: number;
  total: number;
  /** نسبة المطابقة 0..1 (المطابق 1 والمراجعة 0.5). */
  accuracy: number;
  /** عدد الكلمات التي عليها تنبيه تشكيل أو تجويد. */
  flagged: number;
};

/* الرموز الصوتية التي لها حرف مقابل. علامات التجويد (قلقلة، إخفاء...) لا تُحسب حرفًا. */
const PHONEME_LETTER: Record<string, string> = {
  "ۥ": "و", // واو المد
  "ۦ": "ي", // ياء المد
  "ٲ": "ا",
  "ں": "ن", // نون الإخفاء
  "۾": "ن", // نون الإقلاب (أصلها نون)
  "ء": "ا",
};
const DROPPED_SYMBOLS = new Set(["َ", "ُ", "ِ", "۪", "ـ", "ڇ", "ۜ", "ؙ"]);
const LETTER_RE = /[\u0621-\u064A]/;
const HEARD_VOWELS: Record<string, string> = { "َ": "a", "ُ": "u", "ِ": "i" };
const HEARD_MADD = new Set(["ۥ", "ۦ", "ـ"]);

/** يحوّل النص الصوتي الذي سمعه النموذج إلى سلسلة حروف (بلا تشكيل). */
export function heardToLetters(script: string): string {
  let out = "";
  for (const symbol of script) {
    const mapped = PHONEME_LETTER[symbol];
    if (mapped !== undefined) {
      out += mapped;
      continue;
    }
    if (DROPPED_SYMBOLS.has(symbol)) continue;
    if (LETTER_RE.test(symbol)) out += symbol;
  }
  return out;
}

/** تطبيع نص المرجع: إزالة التشكيل والعلامات القرآنية وتوحيد الهمزات والألف المقصورة. */
export function normalizeReferenceArabic(text: string): string {
  return text
    .replace(/[\u0610-\u061A\u0640\u064B-\u065F\u0670\u06D6-\u06ED]/g, "")
    .replace(/[إأآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ء/g, "ا")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/[^\u0627-\u064A]/g, "");
}

/** صورية متسامحة: بلا حروف المد وبلا تكرار الحرف وبلا «ال» التعريف. */
function lazyForm(letters: string): string {
  let core = letters;
  if (core.length > 2 && core.startsWith("ال")) core = core.slice(2);
  return core.replace(/[اوي]/g, "").replace(/(.)\1+/g, "$1");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    const current = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current.push(Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + cost));
    }
    previous = current;
  }
  return previous[b.length];
}

type PreparedWord = { norm: string; lazy: string };

function prepareWord(text: string): PreparedWord {
  const norm = normalizeReferenceArabic(text);
  return { norm, lazy: lazyForm(norm) };
}

/** مسافة تقريبية بين مقطع مسموع وكلمة مرجعية (0 = مطابقة تامة). */
function wordDistance(segment: string, word: PreparedWord): number {
  if (!segment) return Number.POSITIVE_INFINITY;
  if (segment === word.norm) return 0;
  const segmentLazy = lazyForm(segment);
  // الصور المتسامحة (بلا مد) مقبولة للكلمات الطويلة فقط، وحين لا ينقص المقطع كثيرًا،
  // حتى لا تُقبل «قال» مكان «قل» ولا «لد» مكان «يولد».
  if (
    segmentLazy === word.lazy &&
    (word.norm.length >= 4 || word.lazy.length >= 3) &&
    segment.length >= word.norm.length - 1
  ) {
    return 0.1;
  }
  const direct = levenshtein(segment, word.norm);
  const relaxed = levenshtein(segmentLazy, word.lazy) + 1;
  return Math.min(direct, relaxed);
}

const EXTRA_LETTER_COST = 0.2;
const SKIP_WORD_COST = 2.2;

function assignmentCost(segment: string, word: PreparedWord): number {
  const distance = wordDistance(segment, word);
  if (distance === 0) return 0;
  const ratio = Math.min(1.2, distance / Math.max(word.norm.length, 1));
  // مقطع أطول أو أقصر بكثير من الكلمة غالبًا ليس هذه الكلمة (كلام الآية التالية أو ناقص).
  const lengthExcess = Math.max(0, segment.length - word.norm.length);
  const lengthShortfall = Math.max(0, word.norm.length - segment.length);
  return 0.35 + ratio * 1.9 + lengthExcess * 0.15 + lengthShortfall * 0.45;
}

export type ReferenceWord = { text: string; ayah: number };

/* ------------------------------------------------------------------ */
/* قراءة التشكيل والمدّ من نص المصحف ومن الرموز الصوتية                 */
/* ------------------------------------------------------------------ */

type RefShape = { vowels: string; madd: boolean };

function refBaseLetter(ch: string): string | null {
  if (ch === "ٱ") return "ا";
  if (ch === "إ" || ch === "أ" || ch === "آ") return "ا";
  if (ch === "ى") return "ي";
  if (ch === "ة") return "ه";
  if (ch === "ؤ") return "و";
  if (ch === "ئ") return "ي";
  if (ch === "ء") return "ا";
  const code = ch.codePointAt(0) ?? 0;
  return code >= 0x0621 && code <= 0x064a ? ch : null;
}

function isRefMark(ch: string): boolean {
  const code = ch.codePointAt(0) ?? 0;
  return (
    (code >= 0x0610 && code <= 0x061a) ||
    (code >= 0x064b && code <= 0x065f) ||
    code === 0x0670 ||
    (code >= 0x06d6 && code <= 0x06ed) ||
    (code >= 0x08d3 && code <= 0x08ff)
  );
}

/**
 * يستخرج من كلمة المصحف تسلسل حركاتها ووجود المدّ فيها:
 * - الحركات: fatha=a، damma=u، kasra=i (التنوين يُهمل لأنه يُقرأ بالسكون عند الوقف).
 * - الشدّة تُضعف الحرف (أول الحرفين ساكن فلا حركة له).
 * - المدّ: حرف مدّ (ا بعد فتحة، و بعد ضمة، ي بعد كسرة) أو ألف خنجرية/واو/ياء صغيرة.
 */
export function referenceShape(text: string): RefShape {
  let vowels = "";
  let madd = false;
  let lastVowel = "";
  let lastBase = "";
  let letterCount = 0;
  const chars = Array.from(text);
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    const base = refBaseLetter(ch);
    if (base) {
      lastBase = base;
      letterCount += 1;
      // اجمع علامات هذا الحرف.
      let shadda = false;
      let haraka = "";
      for (let j = i + 1; j < chars.length && isRefMark(chars[j]); j += 1) {
        const mark = chars[j];
        if (mark === "\u0651") shadda = true;
        else if (mark === "\u064E") haraka = "a";
        else if (mark === "\u064F") haraka = "u";
        else if (mark === "\u0650") haraka = "i";
        else if (mark === "\u0670" || mark === "\u06E5" || mark === "\u06E6") madd = true;
        // التنوين (\u064B-\u064D) والسكون (\u0652) لا يضيفان حركة.
        if (j + 1 < chars.length && refBaseLetter(chars[j + 1])) break;
        i = j;
      }
      // الواو/الياء الساكنة بعد حركة = مدّ، أما إذا حملت حركة فهي حرف صحيح (مثل هُوَ).
      if (
        !haraka &&
        letterCount > 1 &&
        ((base === "و" && lastVowel === "u") || (base === "ي" && lastVowel === "i") || (base === "ا" && lastVowel === "a"))
      ) {
        madd = true;
      }
      if (haraka) {
        // الشدّة: أول الحرفين ساكن (بلا حركة) والثاني يحمل الحركة؛ نضيف الحركة مرة واحدة.
        void shadda;
        vowels += haraka;
        lastVowel = haraka;
      } else {
        lastVowel = "";
      }
      lastBase = base;
      continue;
    }
    // علامة ألف/واو/ياء صغيرة مستقلة عن حرف.
    if (ch === "\u0670" || ch === "\u06E5" || ch === "\u06E6") madd = true;
    void lastBase;
  }
  return { vowels, madd };
}

type HeardUnit = { letter: string; vowel: string; madd: boolean };

function parseHeard(script: string): { units: HeardUnit[]; letters: string } {
  const units: HeardUnit[] = [];
  let lastVowel = "";
  for (const symbol of script) {
    const vowel = HEARD_VOWELS[symbol];
    if (vowel) {
      if (units.length) units[units.length - 1].vowel = vowel;
      lastVowel = vowel;
      continue;
    }
    if (HEARD_MADD.has(symbol)) {
      if (units.length) units[units.length - 1].madd = true;
      continue;
    }
    const mapped = PHONEME_LETTER[symbol] ?? (LETTER_RE.test(symbol) ? symbol : null);
    if (!mapped) continue;
    const isLong =
      (mapped === "ا" && lastVowel === "a") ||
      (mapped === "و" && lastVowel === "u") ||
      (mapped === "ي" && lastVowel === "i");
    units.push({ letter: mapped, vowel: "", madd: isLong });
    lastVowel = "";
  }
  return { units, letters: units.map((unit) => unit.letter).join("") };
}

function heardVowels(units: HeardUnit[], from: number, to: number): string {
  let out = "";
  for (let i = Math.max(0, from); i < Math.min(units.length, to); i += 1) out += units[i].vowel;
  return out;
}

function heardMadd(units: HeardUnit[], from: number, to: number): boolean {
  for (let i = Math.max(0, from); i < Math.min(units.length, to); i += 1) {
    if (units[i].madd) return true;
  }
  return false;
}

/** يقارن حركات الكلمة: يُتسامح مع سقوط الحركات الأخيرة (الوقف) فقط. */
function tashkeelMismatch(refVowels: string, heard: string): boolean {
  if (!refVowels) return false;
  if (!heard) return true;
  if (heard === refVowels) return false;
  if (refVowels.startsWith(heard)) return false; // حركات أخيرة سقطت (وقف/تسهيل)
  // حركة زائدة واحدة في الطرف (همزة وصل في بداية الكلمة أو إشباع في آخرها).
  if (heard.length === refVowels.length + 1 && (heard.slice(1) === refVowels || heard.slice(0, -1) === refVowels)) return false;
  const tolerance = refVowels.length >= 6 ? 1 : 0;
  return levenshtein(refVowels, heard) > tolerance;
}

/* ------------------------------------------------------------------ */
/* المحاذاة                                                            */
/* ------------------------------------------------------------------ */

type Segments = Array<{ from: number; to: number }>;

function runAlign(heard: string, reference: ReferenceWord[], words: PreparedWord[]): Segments {
  const n = words.length;
  const h = heard.length;
  const segments: Segments = reference.map(() => ({ from: 0, to: 0 }));
  if (!n || !h) return segments;

  const dp: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(h + 1).fill(Number.POSITIVE_INFINITY));
  type Back = { type: "start" | "extra" | "skip" | "assign"; pi: number; pp: number; from?: number; to?: number };
  const back: Back[][] = Array.from({ length: n + 1 }, () =>
    Array.from({ length: h + 1 }, () => ({ type: "start" as const, pi: 0, pp: 0 })),
  );
  dp[0][0] = 0;

  for (let i = 0; i <= n; i += 1) {
    for (let p = 0; p <= h; p += 1) {
      const base = dp[i][p];
      if (!Number.isFinite(base)) continue;
      // حرف مسموع زائد (بسملة، تكرار، زيادة)
      if (p < h) {
        const next = base + EXTRA_LETTER_COST;
        if (next < dp[i][p + 1]) {
          dp[i][p + 1] = next;
          back[i][p + 1] = { type: "extra", pi: i, pp: p };
        }
      }
      if (i === n) continue;
      // كلمة لم تُقرأ
      if (base + SKIP_WORD_COST < dp[i + 1][p]) {
        dp[i + 1][p] = base + SKIP_WORD_COST;
        back[i + 1][p] = { type: "skip", pi: i, pp: p };
      }
      // مقطع مسموع يناسب الكلمة
      const maxSegment = Math.max(words[i].norm.length + 4, 6);
      for (let q = p + 1; q <= Math.min(h, p + maxSegment); q += 1) {
        const segment = heard.slice(p, q);
        const cost = base + assignmentCost(segment, words[i]);
        if (cost < dp[i + 1][q] - 1e-9) {
          dp[i + 1][q] = cost;
          back[i + 1][q] = { type: "assign", pi: i, pp: p, from: p, to: q };
        }
      }
    }
  }

  let ci = n;
  let cp = h;
  let guard = 0;
  while ((ci > 0 || cp > 0) && guard < 10000) {
    guard += 1;
    const entry = back[ci][cp];
    if (entry.type === "assign" && entry.from !== undefined && entry.to !== undefined) {
      segments[entry.pi] = { from: entry.from, to: entry.to };
    }
    if (entry.type === "start") break;
    ci = entry.pi;
    cp = entry.pp;
  }
  return segments;
}

/**
 * يحاذي ما سمعه النموذج مع كلمات المرجع (آية أو أكثر بالترتيب).
 * الكلمات الزائدة المسموعة (مثل البسملة قبل السورة) تُتجاهل بلا عقوبة كبيرة.
 *
 * عند تمرير options.checkTashkeel أو checkTajweed تُفحص الكلمات المطابقة
 * (ok/review) وتُضاف لها issue/issues: "tashkeel" لاختلاف الحركات و"tajweed"
 * لغياب علامات المدّ المتوقعة. لا تُبدَّل حالة ok بسبب تنبيه؛ التنبيه إضافي.
 */
export function alignHeardToReference(
  heardScript: string,
  reference: ReferenceWord[],
  options: QuranMatchOptions = {},
): QuranMatchResult {
  const parsed = parseHeard(heardScript);
  const heard = normalizeReferenceArabic(parsed.letters);
  const words = reference.map((item) => prepareWord(item.text));
  const n = words.length;
  const h = heard.length;
  const empty: QuranMatchResult = {
    words: reference.map((item) => ({
      text: item.text,
      ayah: item.ayah,
      heard: "",
      status: "missing",
      similarity: 0,
    })),
    matched: 0,
    review: 0,
    wrong: 0,
    missing: n,
    total: n,
    accuracy: 0,
    flagged: 0,
  };
  if (!n) return empty;
  if (!h) return empty;

  const segments = runAlign(heard, reference, words);
  const checkTashkeel = Boolean(options.checkTashkeel);
  const checkTajweed = Boolean(options.checkTajweed);
  const checkIssues = checkTashkeel || checkTajweed;

  let matched = 0;
  let review = 0;
  let wrong = 0;
  let missing = 0;
  let flagged = 0;
  const resultWords: QuranWordMatch[] = reference.map((item, index) => {
    const segment = segments[index];
    const text = h ? heard.slice(segment.from, segment.to) : "";
    if (!text) {
      missing += 1;
      return { text: item.text, ayah: item.ayah, heard: "", status: "missing" as const, similarity: 0 };
    }
    const distance = wordDistance(text, words[index]);
    const ratio = Math.min(1, distance / Math.max(words[index].norm.length, 1));
    let status: QuranWordMatchStatus;
    if (distance <= 0.1 || ratio <= 0.25) {
      status = "ok";
      matched += 1;
    } else if (ratio <= 0.55) {
      status = "review";
      review += 1;
    } else {
      status = "wrong";
      wrong += 1;
    }
    const match: QuranWordMatch = {
      text: item.text,
      ayah: item.ayah,
      heard: text,
      status,
      similarity: Math.max(0, Math.min(1, 1 - ratio)),
    };
    if (checkIssues && status !== "wrong") {
      const issues: WordIssue[] = [];
      const shape = referenceShape(item.text);
      if (checkTashkeel) {
        const heardV = heardVowels(parsed.units, segment.from, segment.to);
        if (tashkeelMismatch(shape.vowels, heardV)) issues.push("tashkeel");
      }
      if (checkTajweed) {
        if (shape.madd && !heardMadd(parsed.units, segment.from, segment.to)) issues.push("tajweed");
      }
      if (issues.length) {
        flagged += 1;
        match.issue = issues[0];
        match.issues = issues;
      } else {
        match.issue = null;
      }
    }
    return match;
  });

  return {
    words: resultWords,
    matched,
    review,
    wrong,
    missing,
    total: n,
    accuracy: n ? (matched + review * 0.5) / n : 0,
    flagged,
  };
}
