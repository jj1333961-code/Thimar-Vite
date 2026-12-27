/*
 * طبقة تحليل التسميع — منطق نقي (بلا شبكة وبلا واجهة) فوق quranAsrAssessment.
 *
 * مستوحاة من أفكار منهجية (Best-Drop LCS لكشف الكلمات المتروكة، وملفات سرعة
 * القراءة) أُعيدت كتابتها من الصفر بلغة TypeScript لهذا التطبيق، بلا أي نسخ
 * من مشروع Flutter أو اعتماد على نموذجه الصوتي. تعمل كليًا على الجهاز.
 */

import {
  buildReferenceWords,
  normalizeQuranAsrWord,
  type AssessmentAyah,
  type AssessmentItem,
  type AssessmentRefWord,
  type RecitationAssessment,
} from "./quranAsrAssessment.ts";

/* ------------------------------------------------------------------ */
/* سرعة القراءة: ملفات ضبط لمحرك التتبّع المباشر (Tilawa)              */
/* ------------------------------------------------------------------ */

export type TasmeeSpeed = "slow" | "medium" | "fast";

export type TasmeeSpeedProfile = {
  id: TasmeeSpeed;
  labelAr: string;
  labelEn: string;
  /** سياسة تثبيت الخطأ في المحرك أثناء القراءة. */
  confirm: { after: "next-word" } | { after: "delay"; ms: number };
  /** أدنى ثقة لقبول خطأ مؤكد (0..1). */
  minConfidence: number;
};

export const TASMEE_SPEED_KEY = "thimar.tasmee.speed";

/** القراءة البطيئة تنتظر أطول قبل تثبيت الخطأ، والسريعة أسرع. */
export const TASMEE_SPEED_PROFILES: Record<TasmeeSpeed, TasmeeSpeedProfile> = {
  slow: {
    id: "slow",
    labelAr: "بطيئة (تأنٍّ)",
    labelEn: "Slow",
    confirm: { after: "delay", ms: 3500 },
    minConfidence: 0.65,
  },
  medium: {
    id: "medium",
    labelAr: "متوسطة (ترتيل)",
    labelEn: "Medium",
    confirm: { after: "next-word" },
    minConfidence: 0.6,
  },
  fast: {
    id: "fast",
    labelAr: "سريعة (حدر)",
    labelEn: "Fast",
    confirm: { after: "delay", ms: 1200 },
    minConfidence: 0.55,
  },
};

/** السياسة التي تُمرَّر إلى محرك Tilawa (startMemorization/startFreeRecitation). */
export function tasmeePolicyForSpeed(speed?: TasmeeSpeed | null): { confirm: TasmeeSpeedProfile["confirm"]; minConfidence: number } {
  const profile = TASMEE_SPEED_PROFILES[normalizeTasmeeSpeed(speed ?? readTasmeeSpeed())];
  return { confirm: profile.confirm, minConfidence: profile.minConfidence };
}

/**
 * سياسة تلقائية لأسرع أداء: يثبّت الخطأ عند بدء الكلمة التالية بدل انتظار مهلة،
 * ويخفض عتبة الثقة كلما كانت القراءة أسرع (كلمات/ثانية) بلا أن يختار المستخدم شيئًا.
 * عدد الأخطاء غير محدود.
 */
export type TasmeeAutoPolicy = { confirm: { after: "next-word" }; minConfidence: number };

export function adaptiveTasmeePolicy(wordsPerSecond?: number | null): TasmeeAutoPolicy {
  const pace =
    typeof wordsPerSecond === "number" && Number.isFinite(wordsPerSecond) && wordsPerSecond > 0
      ? wordsPerSecond
      : 2.5;
  const minConfidence = Math.max(0.45, Math.min(0.6, 0.72 - pace * 0.06));
  return { confirm: { after: "next-word" }, minConfidence: Number(minConfidence.toFixed(2)) };
}

/** السياسة التلقائية الافتراضية (بلا إعداد من المستخدم). */
export function autoTasmeePolicy(): TasmeeAutoPolicy {
  return adaptiveTasmeePolicy();
}

export function normalizeTasmeeSpeed(value: unknown): TasmeeSpeed {
  return value === "slow" || value === "fast" || value === "medium" ? value : "medium";
}

type SpeedStorage = { getItem(key: string): string | null };
type SpeedWriter = { setItem(key: string, value: string): void };

export function readTasmeeSpeed(storage?: SpeedStorage | null): TasmeeSpeed {
  try {
    const store = storage ?? (globalThis as unknown as { localStorage?: SpeedStorage }).localStorage;
    return normalizeTasmeeSpeed(store?.getItem(TASMEE_SPEED_KEY));
  } catch {
    return "medium";
  }
}

export function writeTasmeeSpeed(speed: TasmeeSpeed, storage?: SpeedWriter | null): void {
  try {
    const scope = globalThis as unknown as { localStorage?: SpeedWriter };
    const store: SpeedWriter | undefined = storage ?? scope.localStorage;
    store?.setItem(TASMEE_SPEED_KEY, normalizeTasmeeSpeed(speed));
  } catch {
    /* التخزين غير متاح */
  }
}

/* ------------------------------------------------------------------ */
/* Best-Drop LCS: تحديد الكلمة المتروكة داخل مقطع                     */
/* ------------------------------------------------------------------ */

export type OmissionLocation = {
  detected: boolean;
  omittedIndex: number | null;
  /** عدد الأحرف الناقصة بين المرجع والمنطوق (refLen - lcs). */
  shortfall: number;
  /** الفرق بين أفضل حذف وثانيه (0 = غامض). */
  confidenceGap: number;
  scoreRatio: number;
};

/** طول أطول تسلسل مشترك (LCS) بين نصين، بذاكرة صفّين فقط. */
export function lcsLength(a: string, b: string): number {
  const n = a.length;
  const m = b.length;
  if (n === 0 || m === 0) return 0;
  let previous = new Int32Array(m + 1);
  let current = new Int32Array(m + 1);
  for (let i = 1; i <= n; i += 1) {
    const code = a.charCodeAt(i - 1);
    for (let j = 1; j <= m; j += 1) {
      current[j] = code === b.charCodeAt(j - 1)
        ? previous[j - 1] + 1
        : Math.max(previous[j], current[j - 1]);
    }
    const swap = previous;
    previous = current;
    current = swap;
    current.fill(0);
  }
  return previous[m];
}

/**
 * يحدد أي كلمة في مقطع قصير هي الأقرب لأن تكون متروكة.
 *
 * تُستخدم هذه الدالة على مقطع صغير سبق أن حددت المحاذاة وجود نقص فيه
 * (لا على السورة كلها) لاختيار الكلمة المتروكة بدقة عند تشابه الكلمات.
 * إذا كان النقص ناتجًا عن استبدال/تشكيل (كل حذف محتمل يطابق المنطوق تمامًا)
 * فلا تُعلن كلمة متروكة.
 */
export function locateLikelyOmission(expectedWords: string[], spokenWords: string[]): OmissionLocation {
  const expected = expectedWords.map((word) => normalizeQuranAsrWord(word)).filter(Boolean);
  const spoken = spokenWords.map((word) => normalizeQuranAsrWord(word)).filter(Boolean);
  if (!expected.length) {
    return { detected: false, omittedIndex: null, shortfall: 0, confidenceGap: 0, scoreRatio: 0 };
  }
  const fullReference = expected.join("");
  const emitted = spoken.join("");
  if (!emitted) {
    return {
      detected: true,
      omittedIndex: 0,
      shortfall: fullReference.length,
      confidenceGap: 0,
      scoreRatio: 0,
    };
  }
  const fullScore = lcsLength(fullReference, emitted);
  const shortfall = Math.max(0, fullReference.length - fullScore);
  if (shortfall === 0) {
    return {
      detected: false,
      omittedIndex: null,
      shortfall: 0,
      confidenceGap: 0,
      scoreRatio: fullScore / emitted.length,
    };
  }

  const scores: number[] = [];
  const lengths: number[] = [];
  for (let omit = 0; omit < expected.length; omit += 1) {
    const without = expected.filter((_, index) => index !== omit).join("");
    lengths.push(without.length);
    scores.push(lcsLength(without, emitted));
  }
  const allDroppedMatch = expected.length > 1 && scores.every((score, index) => score === lengths[index]);
  if (allDroppedMatch) {
    return {
      detected: false,
      omittedIndex: null,
      shortfall,
      confidenceGap: 0,
      scoreRatio: scores[0] / emitted.length,
    };
  }

  let bestIndex = 0;
  let bestScore = -1;
  for (let index = 0; index < scores.length; index += 1) {
    if (scores[index] > bestScore) {
      bestScore = scores[index];
      bestIndex = index;
    }
  }
  const sorted = scores.slice().sort((x, y) => y - x);
  const gap = sorted[0] - (sorted.length > 1 ? sorted[1] : 0);
  return {
    detected: gap > 0,
    omittedIndex: gap > 0 ? bestIndex : null,
    shortfall,
    confidenceGap: gap,
    scoreRatio: bestScore / emitted.length,
  };
}

/* ------------------------------------------------------------------ */
/* ملخص التسميع: مقاطع منسية وآيات متروكة                             */
/* ------------------------------------------------------------------ */

export type SkippedPassageReason = "skipped_verses" | "forgotten_words";

export type SkippedPassage = {
  surah: number;
  ayahFrom: number;
  ayahTo: number;
  fromWord: number;
  toWord: number;
  words: number;
  reason: SkippedPassageReason;
  /** عدد الآيات التي غابت كاملة داخل المقطع. */
  completeAyahs: number;
  certain: boolean;
  /** أول الكلمات المتروكة للعرض المختصر. */
  expected: string[];
};

export type TasmeeRunSummary = {
  skippedPassages: SkippedPassage[];
  skippedAyahs: number;
  omittedWords: number;
  wrongWords: number;
  extraWords: number;
  reorderedWords: number;
  repeatedWords: number;
  uncertainWords: number;
  confirmedErrors: number;
};

function isPassageBreakItem(item: AssessmentItem): boolean {
  return item.kind !== "omission";
}

/**
 * يبني ملخصًا مفهومًا من نتيجة التقييم: يجمع الكلمات الناقصة المتتالية في
 * «مقطع منسي»، ويميّز الآيات التي غابت كاملة (تجاوز آيات) عن الكلمات الفردية.
 */
export function summarizeTasmeeRun(assessment: RecitationAssessment, ayahs: AssessmentAyah[]): TasmeeRunSummary {
  const reference: AssessmentRefWord[] = buildReferenceWords(ayahs);
  const ayahTotals = new Map<string, number>();
  for (const word of reference) {
    const key = `${word.surah}:${word.ayah}`;
    ayahTotals.set(key, (ayahTotals.get(key) ?? 0) + 1);
  }

  const skippedPassages: SkippedPassage[] = [];
  const items = assessment.items;
  let index = 0;
  while (index < items.length) {
    if (items[index].kind !== "omission" || !items[index].ref) {
      index += 1;
      continue;
    }
    const run: AssessmentItem[] = [];
    while (index < items.length && !isPassageBreakItem(items[index]) && items[index].ref) {
      run.push(items[index]);
      index += 1;
    }
    if (!run.length) continue;
    const refs = run.map((item) => item.ref as AssessmentRefWord);
    const first = refs[0];
    const last = refs[refs.length - 1];
    const perAyah = new Map<string, number>();
    for (const ref of refs) {
      const key = `${ref.surah}:${ref.ayah}`;
      perAyah.set(key, (perAyah.get(key) ?? 0) + 1);
    }
    let completeAyahs = 0;
    for (const [key, count] of perAyah) {
      if (count >= (ayahTotals.get(key) ?? 0)) completeAyahs += 1;
    }
    const certain = run.some((item) => item.certain);

    /* داخل مقطع منسي واحد: نستخدم Best-Drop لتحديد أفضل ترتيب للعرض عند الحاجة. */
    const expectedTexts = refs.map((ref) => ref.text);
    const passage: SkippedPassage = {
      surah: first.surah,
      ayahFrom: first.ayah,
      ayahTo: last.ayah,
      fromWord: first.word,
      toWord: last.word,
      words: refs.length,
      reason: completeAyahs > 0 ? "skipped_verses" : "forgotten_words",
      completeAyahs,
      certain,
      expected: expectedTexts.slice(0, 8),
    };
    skippedPassages.push(passage);
  }

  return {
    skippedPassages,
    skippedAyahs: skippedPassages.reduce((sum, passage) => sum + passage.completeAyahs, 0),
    omittedWords: assessment.counts.omission,
    wrongWords: assessment.counts.substitution,
    extraWords: assessment.counts.insertion,
    reorderedWords: assessment.counts.reorder,
    repeatedWords: assessment.counts.repetition,
    uncertainWords: assessment.uncertain,
    confirmedErrors: assessment.confirmedErrors,
  };
}
