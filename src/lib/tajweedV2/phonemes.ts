/*
 * HisnLabs Tajweed v2 — رموز المخرج الصوتي وفكّ ترميز CTC.
 *
 * المصدر: Hisnlabs/tajweed-v2 (Apache-2.0)، الإصدار المثبَّت
 * b3b0503d32b4d9a8a0447880b4564fd3e9d69c15 — ملف config.json.
 * الرمز 0 فراغ (blank)، والرموز 1..42 هي قائمة phonemes بالترتيب.
 */

export type TajweedRiwaya = "hafs" | "warsh";

/** ترتيب config.riwayat كما يقرؤه النموذج (0 = hafs، 1 = warsh). */
export const TAJWEED_RIWAYAT: readonly TajweedRiwaya[] = ["hafs", "warsh"];

/** قائمة config.phonemes كما هي، بلا تعديل. */
export const TAJWEED_PHONEMES: readonly string[] = [
  "ء", "ب", "ت", "ث", "ج", "ح", "خ", "د", "ذ", "ر", "ز", "س", "ش", "ص",
  "ض", "ط", "ظ", "ع", "غ", "ف", "ق", "ك", "ل", "م", "ن", "ه", "و", "ي",
  "ا", "ۦ", "ۥ", "َ", "ُ", "ِ", "۪", "ـ", "ٲ", "ڇ", "ں", "۾", "ۜ", "ؙ",
];

export const TAJWEED_CLASSES = TAJWEED_PHONEMES.length + 1; // 43 مع الفراغ
export const TAJWEED_BLANK = 0;

/** المدة الرأسية قبل الصوت وبعده كما في inference.py (LEAD = 0.4 ث). */
export const TAJWEED_LEAD_SECONDS = 0.4;

export type HeardSymbol = {
  /** الرمز الصوتي (حرف/حركة/علامة تجويد). */
  symbol: string;
  /** احتمال الرمز من 0 إلى 1 (exp(logprob)). */
  probability: number;
  /** زمن الرمز بالملّي ثانية، نسبةً إلى بداية الصوت المُرسَل. */
  timeMs: number;
};

export type HeardScript = {
  /** النص الصوتي المكتوب (سلسلة الرموز). */
  script: string;
  symbols: HeardSymbol[];
  /** زمن نهاية آخر رمز بالملّي ثانية. */
  endTimeMs: number;
};

/**
 * فكّ ترميز CTC بأفضل مسار (argmax، دمج المتكرر، حذف الفراغ) — نفس
 * ما يفعله `inference.py::hear`.
 *
 * @param logProbs مصفوفة `[frames, classes]` (float32، لوغاريتم الاحتمالات)
 */
export function decodeTajweedCtc(
  logProbs: Float32Array,
  frames: number,
  classes: number,
  stepSeconds: number,
  leadSeconds = TAJWEED_LEAD_SECONDS,
): HeardScript {
  const symbols: HeardSymbol[] = [];
  let previous = 0;
  let lastNonBlank = -1;

  for (let t = 0; t < frames; t += 1) {
    const base = t * classes;
    let best = 0;
    let bestValue = logProbs[base];
    for (let c = 1; c < classes; c += 1) {
      const value = logProbs[base + c];
      if (value > bestValue) {
        bestValue = value;
        best = c;
      }
    }
    if (best !== TAJWEED_BLANK) lastNonBlank = t;
    if (best !== previous && best !== TAJWEED_BLANK) {
      const symbol = TAJWEED_PHONEMES[best - 1];
      if (symbol !== undefined) {
        symbols.push({
          symbol,
          probability: Math.exp(bestValue),
          timeMs: ((t + 0.5) * stepSeconds - leadSeconds) * 1000,
        });
      }
    }
    previous = best;
  }

  const endTimeMs = lastNonBlank >= 0
    ? ((lastNonBlank + 1) * stepSeconds - leadSeconds) * 1000
    : 0;

  return {
    script: symbols.map((item) => item.symbol).join(""),
    symbols,
    endTimeMs,
  };
}
