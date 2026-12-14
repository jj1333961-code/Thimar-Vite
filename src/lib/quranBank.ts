/**
 * بنك أسئلة «ساحة التحدي».
 *
 * الأسئلة مولّدة من قاعدتي بيانات مفتوحتين على GitHub:
 *  - gaitco/quran-database: نص المصحف وبيانات السور والجزء والصفحة والسجدة.
 *  - Waqar144/Quran_Mutashabihat_Data: الآيات المتشابهة في اللفظ.
 * تُحمَّل أسئلة كل مستوى في ملف مستقل، وتبقى متاحة بدون إنترنت بعد أول زيارة.
 * إعادة التوليد: node scripts/build-quran-bank.mjs
 */
import type { DuelLevel, DuelQuestion, DuelScope, DuelSettings } from "./duel";

export type BankQuestion = {
  i: string;
  t: "choice" | "order" | "write";
  q: string;
  o: string[];
  a: string;
  w?: string[];
  r: string;
  /** رقم السورة (0 = سؤال عام). */
  s: number;
  /** رقم الجزء (0 = سؤال عام). */
  j: number;
  /** شرح مختصر يظهر في المراجعة. */
  e?: string;
};

export const BANK_SIZES: Record<DuelLevel, number> = {
  beginner: 833,
  intermediate: 4068,
  expert: 3976,
};

const cache = new Map<DuelLevel, Promise<BankQuestion[]>>();

async function importBank(level: DuelLevel): Promise<BankQuestion[]> {
  if (level === "beginner") return (await import("../data/quran-bank-beginner.json")).default as BankQuestion[];
  if (level === "intermediate") return (await import("../data/quran-bank-intermediate.json")).default as BankQuestion[];
  return (await import("../data/quran-bank-expert.json")).default as BankQuestion[];
}

export function loadBank(level: DuelLevel): Promise<BankQuestion[]> {
  const cached = cache.get(level);
  if (cached) return cached;
  const pending = importBank(level);
  cache.set(level, pending);
  return pending;
}

function seededRandom(seed: number): () => number {
  let value = seed || 1;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function inScope(question: BankQuestion, scope: DuelScope): boolean {
  if (scope.kind === "full") return true;
  /* الأسئلة العامة (عدد السور، أول سورة…) تصلح لأي نطاق. */
  if (!question.s) return true;
  if (scope.kind === "surah") return scope.surahs.includes(question.s);
  return scope.juzs.includes(question.j);
}

export function pickBankQuestions(
  bank: BankQuestion[],
  settings: DuelSettings,
  seed: number,
): DuelQuestion[] {
  const pool = bank.filter((question) => inScope(question, settings.scope));
  if (!pool.length) return [];
  const rng = seededRandom(seed ^ 0x27d4eb2d);
  const copy = [...pool];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy.slice(0, settings.count).map((question) => ({
    id: `bank-${question.i}`,
    type: question.t,
    prompt: question.q,
    options: question.o ?? [],
    answer: question.a,
    words: question.w,
    reference: question.r,
  }));
}
