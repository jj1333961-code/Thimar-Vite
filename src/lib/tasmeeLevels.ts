/*
 * مستويا التسميع الدقيق في ثمار — مستويان مستقلان فقط، يختار المستخدم أحدهما
 * قبل بدء التسميع:
 *
 *   1) ضبط التشكيل: يقارن الحركات المنطوقة (فتحة/ضمة/كسرة/سكون/شدة/تنوين)
 *      مع تشكيل المصحف، دون فحص أحكام التجويد.
 *   2) التجويد المتقدم: يضيف على فحص التشكيل فحص أحكام النطق الظاهرة في الصوت
 *      (المدود والغنة والإخفاء وما يميّزه نموذج التجويد المحلي)، ولا يُعلن خطأً
 *      إلا بثقة كافية من المحرك.
 *
 * لا يوجد مستوى ثالث. الاختيار يُحفظ محليًا ليعود كما تركه المستخدم.
 */

export type TasmeeLevel = "tashkeel" | "tajweed";

export type TasmeeLevelOption = {
  id: TasmeeLevel;
  title: string;
  hint: string;
};

export const TASMEE_LEVEL_KEY = "thimar.tasmee.level";

export const TASMEE_LEVELS: TasmeeLevelOption[] = [
  {
    id: "tashkeel",
    title: "المستوى الأول: ضبط التشكيل",
    hint: "ضبط الحركات (فتحة/ضمة/كسرة/سكون/شدة/تنوين) دون أحكام التجويد — تنبيه أصفر.",
  },
  {
    id: "tajweed",
    title: "المستوى الثاني: التجويد المتقدم",
    hint: "يضيف على التشكيل أحكام النطق الظاهرة في الصوت (المدود والغنة والإخفاء وغيرها) — تنبيه أصفر.",
  },
];

export function normalizeTasmeeLevel(value: unknown): TasmeeLevel {
  return value === "tajweed" ? "tajweed" : "tashkeel";
}

export function readTasmeeLevel(): TasmeeLevel {
  try {
    return normalizeTasmeeLevel(globalThis.localStorage?.getItem(TASMEE_LEVEL_KEY));
  } catch {
    return "tashkeel";
  }
}

export function writeTasmeeLevel(level: TasmeeLevel): void {
  try {
    globalThis.localStorage?.setItem(TASMEE_LEVEL_KEY, normalizeTasmeeLevel(level));
  } catch {
    /* التخزين غير متاح */
  }
}

/**
 * يحوّل المستوى المختار إلى خيارات فحص محرك التجويد.
 * المستوى الأول يفحص التشكيل فقط، والثاني يفحص التشكيل والتجويد معًا.
 */
export function optionsForTasmeeLevel(level: TasmeeLevel): { tashkeel: boolean; tajweed: boolean } {
  const resolved = normalizeTasmeeLevel(level);
  return { tashkeel: true, tajweed: resolved === "tajweed" };
}
