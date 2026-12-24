/*
 * منطق الصفحة اليومية لنظام الحفظ (ثمار): صناديق ديناميكية مبنية على بيانات المستخدم الحقيقية.
 * - صندوق الحفظ الجديد، حفظ السورة، الماضي القريب، الماضي البعيد، والقراءة.
 * - تقسيم السور الكبيرة إلى وحدات/أرباع بحسب طولها وصعوبة آياتها ومعدل أخطائها.
 * - مساعد ذكي محلي (يعمل دون إنترنت) يقترح المقدار اليومي والمواضع والأولويات.
 * كل الدوال نقية بلا واجهة ولا شبكة، وتُستخدم من الواجهة والاختبارات.
 */

import type { AyahProgress, AyahUnit, HifzPlan, HifzState, PlanDay } from "./types.ts";
import {
  ERROR_THRESHOLD,
  planDays,
  smartDailyAmount,
} from "./engine.ts";
import {
  ayatInSurah,
  dateKey,
  globalAyahOf,
  parseAyahKey,
  surahNameOf,
  unitsAyahKeys,
  unitsAyatCount,
} from "./quranMeta.ts";

const DAY_MS = 86_400_000;
/** لا يظهر صندوق القراءة قبل مرور مدة مناسبة على الخطأ (6 ساعات). */
export const READING_DELAY_MS = 6 * 60 * 60 * 1000;

export function isLearned(progress?: AyahProgress): boolean {
  return Boolean(progress && progress.status !== "new" && progress.status !== "learning");
}

export function isStrong(progress?: AyahProgress): boolean {
  return Boolean(progress && (progress.status === "memorized" || progress.status === "mastered"));
}

/* ------------------------------------------------------------------ */
/* اليوم الحالي للخطة                                                  */
/* ------------------------------------------------------------------ */

export type PlanDayResolution = {
  todayKey: string;
  day: PlanDay | null;
  nextDay: PlanDay | null;
  isFuture: boolean;
  complete: boolean;
};

/** يحدد مقرر اليوم (أو أول مقرر متأخر) لخطة، وهل الخطة تبدأ في المستقبل. */
export function resolvePlanDay(state: HifzState, plan: HifzPlan | null, now = Date.now()): PlanDayResolution {
  const todayKey = dateKey(now);
  if (!plan) return { todayKey, day: null, nextDay: null, isFuture: false, complete: false };
  const pending = planDays(state, plan.id)
    .filter((d) => {
      if (d.status === "done") return false;
      // يوم حفظ جديد اكتملت آياته فعليًا يُعتبر منجزًا حتى لو لم يُحدَّث حقل الحالة بعد.
      if (!plan.revisionOnly && d.newUnits.length) {
        const keys = unitsAyahKeys(d.newUnits);
        if (keys.length && keys.every((key) => isStrong(state.ayat[key]))) return false;
      }
      return true;
    })
    .sort((a, b) => a.dayIndex - b.dayIndex);
  const due = pending.filter((d) => d.date <= todayKey);
  const day = due[0] ?? null;
  const nextDay = pending[0] ?? null;
  // «يبدأ غدًا» فقط إذا كانت الخطة نفسها لم تبدأ بعد؛ أما انتهاء مقرر اليوم فليس بداية خطة.
  const isFuture = !day && Boolean(nextDay && nextDay.date > todayKey) && Boolean(plan.startDate && plan.startDate > todayKey);
  const complete = pending.length === 0 && planDays(state, plan.id).length > 0;
  return { todayKey, day, nextDay, isFuture, complete };
}

/** نسبة إنجاز الحفظ اليوم من بيانات حقيقية: آيات مقرر اليوم المحفوظة/المتقنة. */
export type DailyCompletion = {
  percent: number;
  done: number;
  total: number;
  hasDay: boolean;
  dayDate?: string;
  upcoming: boolean;
};

export function dailyCompletion(state: HifzState, plan: HifzPlan | null, now = Date.now()): DailyCompletion {
  if (!plan) return { percent: 0, done: 0, total: 0, hasDay: false, upcoming: false };
  const resolution = resolvePlanDay(state, plan, now);
  if (!resolution.day) {
    // قد يكون مقرر اليوم أُنجز بالكامل؛ نعرض نسبته الحقيقية بدل إعادته إلى الصفر.
    const todayKey = dateKey(now);
    const todayDay = planDays(state, plan.id).find((d) => d.date === todayKey && d.newUnits.length);
    if (todayDay && !plan.revisionOnly) {
      const todayKeys = unitsAyahKeys(todayDay.newUnits);
      const todayDone = todayKeys.filter((key) => isStrong(state.ayat[key])).length;
      if (todayKeys.length && todayDone === todayKeys.length) {
        return { percent: 100, done: todayDone, total: todayKeys.length, hasDay: true, dayDate: todayKey, upcoming: false };
      }
    }
    return {
      percent: resolution.complete ? 100 : 0,
      done: 0,
      total: 0,
      hasDay: false,
      dayDate: resolution.nextDay?.date,
      upcoming: resolution.isFuture,
    };
  }
  const day = resolution.day;
  const keys = unitsAyahKeys(day.newUnits);
  const total = keys.length;
  let done = 0;
  if (plan.revisionOnly) {
    const startOfDay = new Date(now);
    startOfDay.setHours(0, 0, 0, 0);
    const dayStart = startOfDay.getTime();
    const reviewedToday = new Set<string>();
    for (const review of state.reviews) {
      if (review.at >= dayStart) for (const key of review.items) reviewedToday.add(key);
    }
    for (const key of keys) {
      const progress = state.ayat[key];
      if (reviewedToday.has(key) || (progress?.lastAttemptAt && progress.lastAttemptAt >= dayStart)) done += 1;
    }
  } else {
    for (const key of keys) {
      if (isStrong(state.ayat[key])) done += 1;
    }
  }
  return {
    percent: total ? Math.round((done / total) * 100) : 0,
    done,
    total,
    hasDay: true,
    dayDate: day.date,
    upcoming: false,
  };
}

/* ------------------------------------------------------------------ */
/* تقسيم السور إلى وحدات مناسبة                                        */
/* ------------------------------------------------------------------ */

function baseSegmentCount(ayahCount: number): number {
  if (ayahCount <= 15) return 1;
  if (ayahCount <= 50) return 2;
  if (ayahCount <= 120) return 3;
  return 4;
}

function unresolvedErrorCount(state: HifzState, surah: number, ayah: number): number {
  let count = 0;
  for (const error of state.errors) {
    if (!error.resolved && error.surah === surah && error.ayah === ayah) count += 1;
  }
  return count;
}

/**
 * يقسم نطاقًا متصلًا من سورة إلى وحدات متوازنة الوزن.
 * الوزن يراعي طول السورة وصعوبة الآية وعدد إخفاقاتها وأخطائها.
 */
export function adaptiveSurahSegments(
  state: HifzState,
  surah: number,
  from: number,
  to: number,
  desiredSegments?: number,
): AyahUnit[] {
  const totalAyatSurah = ayatInSurah(surah);
  const start = Math.max(1, Math.min(totalAyatSurah, from));
  const end = Math.max(start, Math.min(totalAyatSurah, to));
  const count = end - start + 1;
  if (count <= 0) return [];
  const wanted = desiredSegments ?? baseSegmentCount(totalAyatSurah);
  const segments = Math.max(1, Math.min(count, Math.round(wanted)));
  if (segments <= 1) return [{ surah, from: start, to: end }];
  const weights: number[] = [];
  for (let ayah = start; ayah <= end; ayah += 1) {
    const progress = state.ayat[`${surah}:${ayah}`];
    const difficulty = progress?.difficulty ?? 0.2;
    const failCount = progress?.failCount ?? 0;
    const errors = unresolvedErrorCount(state, surah, ayah);
    weights.push(1 + difficulty * 2 + Math.min(2, failCount * 0.4) + Math.min(2, errors * 0.5));
  }
  const totalWeight = weights.reduce((sum, w) => sum + w, 0);
  const result: AyahUnit[] = [];
  let segStart = start;
  let accumulated = 0;
  let segIndex = 0;
  for (let index = 0; index < count; index += 1) {
    accumulated += weights[index];
    const ayah = start + index;
    const remainingAyat = count - 1 - index;
    const remainingSegments = segments - segIndex - 1;
    const boundary = (totalWeight * (segIndex + 1)) / segments;
    if (segIndex < segments - 1 && accumulated >= boundary && remainingAyat >= remainingSegments) {
      result.push({ surah, from: segStart, to: ayah });
      segStart = ayah + 1;
      segIndex += 1;
    }
  }
  if (segStart <= end) result.push({ surah, from: segStart, to: end });
  return result;
}

/** مجموعات الآيات المحفوظة المتصلة داخل سورة (مفصولة عند أي آية غير محفوظة). */
function learnedRuns(state: HifzState, surah: number): { from: number; to: number }[] {
  const total = ayatInSurah(surah);
  const runs: { from: number; to: number }[] = [];
  let start: number | null = null;
  for (let ayah = 1; ayah <= total; ayah += 1) {
    if (isLearned(state.ayat[`${surah}:${ayah}`])) {
      if (start === null) start = ayah;
    } else if (start !== null) {
      runs.push({ from: start, to: ayah - 1 });
      start = null;
    }
  }
  if (start !== null) runs.push({ from: start, to: total });
  return runs;
}

/** تقسيم المحفوظ داخل سورة إلى وحدات/أرباع مناسبة بحسب حجم السورة وصعوبتها. */
export function segmentLearnedSurah(state: HifzState, surah: number): AyahUnit[][] {
  const total = ayatInSurah(surah);
  if (!total) return [];
  const base = baseSegmentCount(total);
  const runs = learnedRuns(state, surah);
  if (!runs.length) return [];
  const segments: AyahUnit[][] = [];
  for (const run of runs) {
    const length = run.to - run.from + 1;
    const desired = Math.max(1, Math.min(length, Math.round((base * length) / total)));
    const parts = adaptiveSurahSegments(state, surah, run.from, run.to, desired);
    for (const part of parts) segments.push([part]);
  }
  return segments;
}

/* ------------------------------------------------------------------ */
/* صناديق اليوم الديناميكية                                            */
/* ------------------------------------------------------------------ */

export type DailyBoxId = "new" | "surah" | "nearPast" | "farPast" | "reading";

export type StudyBox = {
  id: "new" | "surah" | "nearPast" | "farPast";
  units: AyahUnit[];
  segments?: AyahUnit[][];
  ayatCount: number;
  surahs: number[];
};

export type ReadingItem = {
  surah: number;
  ayah: number;
  errors: number;
  retries: number;
  hardCount: number;
  lastAt?: number;
  difficulty: number;
  overdueDays: number;
  words: string[];
  reason: "repeated" | "overdue" | "hard";
  score: number;
};

export type ReadingBox = {
  id: "reading";
  items: ReadingItem[];
  units: AyahUnit[];
  suggestion: string;
};

export type DailyBoxes = {
  resolution: PlanDayResolution;
  newBox: StudyBox | null;
  surahBox: StudyBox | null;
  nearPastBox: StudyBox | null;
  farPastBox: StudyBox | null;
  readingBox: ReadingBox | null;
};

function planScopeSurahs(state: HifzState, plan: HifzPlan | null): Set<number> | null {
  if (!plan) return null;
  if (plan.kind !== "surah" && plan.kind !== "juz" && plan.kind !== "group") return null;
  const surahs = new Set<number>();
  for (const day of state.days) {
    if (day.planId !== plan.id) continue;
    for (const unit of day.newUnits) surahs.add(unit.surah);
  }
  if (plan.surah) surahs.add(plan.surah);
  if (plan.surahs) for (const s of plan.surahs) surahs.add(s);
  return surahs.size ? surahs : null;
}

function surahStats(state: HifzState, surah: number, now: number) {
  const total = ayatInSurah(surah);
  let learned = 0;
  let strong = 0;
  let due = 0;
  let stale = 0;
  let completed = 0;
  let latest = 0;
  const keys: string[] = [];
  for (let ayah = 1; ayah <= total; ayah += 1) {
    const key = `${surah}:${ayah}`;
    const progress = state.ayat[key];
    if (!isLearned(progress)) continue;
    learned += 1;
    keys.push(key);
    if (isStrong(progress)) {
      strong += 1;
      completed += 1;
    }
    if (progress?.needsReview || progress?.status === "needs-review" || (progress?.reviewAt ?? 0) <= now) due += 1;
    const last = progress?.lastReviewedAt ?? progress?.lastAttemptAt ?? progress?.introducedAt ?? 0;
    if (!last || now - last >= DAY_MS) stale += 1;
    if (last > latest) latest = last;
  }
  return { surah, total, learned, strong, due, stale, completed, latest, keys };
}

function unitsFromKeys(keys: string[]): AyahUnit[] {
  const parsed = keys
    .map(parseAyahKey)
    .filter((item): item is { surah: number; ayah: number } => Boolean(item))
    .filter((item, index, list) => list.findIndex((x) => x.surah === item.surah && x.ayah === item.ayah) === index)
    .sort((a, b) => globalAyahOf(a.surah, a.ayah) - globalAyahOf(b.surah, b.ayah));
  const units: AyahUnit[] = [];
  for (const point of parsed) {
    const last = units[units.length - 1];
    if (last && last.surah === point.surah && point.ayah === last.to + 1) last.to = point.ayah;
    else units.push({ surah: point.surah, from: point.ayah, to: point.ayah });
  }
  return units;
}

function unitsFromPoints(points: { surah: number; ayah: number }[]): AyahUnit[] {
  const sorted = points
    .slice()
    .sort((a, b) => globalAyahOf(a.surah, a.ayah) - globalAyahOf(b.surah, b.ayah));
  const units: AyahUnit[] = [];
  for (const point of sorted) {
    const last = units[units.length - 1];
    if (last && last.surah === point.surah && point.ayah >= last.from && point.ayah <= last.to) continue;
    if (last && last.surah === point.surah && point.ayah === last.to + 1) last.to = point.ayah;
    else units.push({ surah: point.surah, from: point.ayah, to: point.ayah });
  }
  return units;
}

function uniqueSurahsOf(units: AyahUnit[]): number[] {
  return Array.from(new Set(units.map((u) => u.surah))).sort((a, b) => a - b);
}

/** يجمع مواضع القراءة المقترحة من الأخطاء السابقة (سجل حقيقي فقط). */
export function collectReadingItems(state: HifzState, now = Date.now()): ReadingItem[] {
  type Acc = {
    surah: number;
    ayah: number;
    errors: number;
    retries: number;
    hardCount: number;
    lastAt?: number;
    words: Set<string>;
  };
  const map = new Map<string, Acc>();
  const touch = (surah: number, ayah: number) => {
    const key = `${surah}:${ayah}`;
    let entry = map.get(key);
    if (!entry) {
      entry = { surah, ayah, errors: 0, retries: 0, hardCount: 0, words: new Set() };
      map.set(key, entry);
    }
    return entry;
  };
  for (const error of state.errors) {
    if (!error.surah || !error.ayah) continue;
    const entry = touch(error.surah, error.ayah);
    entry.errors += error.resolved ? 0.4 : 1;
    entry.retries += error.retries ?? 0;
    if (error.expected) entry.words.add(error.expected);
    const at = error.at ?? 0;
    if (!entry.lastAt || at > entry.lastAt) entry.lastAt = at;
  }
  for (const hard of state.hardAyahs) {
    if (!hard.surah || !hard.ayah) continue;
    const entry = touch(hard.surah, hard.ayah);
    entry.hardCount += Math.max(1, hard.failCount || (hard.mastered ? 0 : 1));
    const at = hard.masteredAt ?? hard.addedAt ?? 0;
    if (at && (!entry.lastAt || at > entry.lastAt)) entry.lastAt = at;
  }
  const items: ReadingItem[] = [];
  for (const entry of map.values()) {
    if (entry.errors <= 0 && entry.hardCount <= 0) continue;
    const progress = state.ayat[`${entry.surah}:${entry.ayah}`];
    const difficulty = progress?.difficulty ?? 0.4;
    const overdueDays = progress?.reviewAt ? Math.max(0, Math.floor((now - progress.reviewAt) / DAY_MS)) : 0;
    const score =
      entry.errors * 2 +
      entry.retries * 0.5 +
      entry.hardCount * 1.5 +
      difficulty * 2 +
      Math.min(6, overdueDays * 0.4) +
      (progress?.needsReview || progress?.status === "needs-review" ? 2 : 0);
    const reason: ReadingItem["reason"] =
      entry.errors >= 2 || entry.retries >= 1 || entry.hardCount >= 2 ? "repeated" : overdueDays > 0 ? "overdue" : "hard";
    items.push({
      surah: entry.surah,
      ayah: entry.ayah,
      errors: Math.round(entry.errors * 10) / 10,
      retries: entry.retries,
      hardCount: entry.hardCount,
      lastAt: entry.lastAt,
      difficulty: Math.round(difficulty * 100) / 100,
      overdueDays,
      words: [...entry.words].slice(0, 4),
      reason,
      score: Math.round(score * 100) / 100,
    });
  }
  return items.sort((a, b) => b.score - a.score);
}

/**
 * يبني صناديق صفحة الحفظ اليوم ديناميكيًا:
 * لا يظهر صندوق بلا محتوى حقيقي، وتُخفى صناديق السورة والماضي للخطط المحدودة حتى تلزم.
 */
export function buildDailyBoxes(state: HifzState, plan: HifzPlan | null, now = Date.now()): DailyBoxes {
  const resolution = resolvePlanDay(state, plan, now);
  const scope = planScopeSurahs(state, plan);
  const currentUnits = resolution.day?.newUnits ?? resolution.nextDay?.newUnits ?? [];
  const currentSurah = currentUnits[0]?.surah;

  // 1) صندوق الحفظ الجديد: يظهر فقط عند وجود آيات جديدة مقررة اليوم.
  let newBox: StudyBox | null = null;
  if (plan && resolution.day && !plan.revisionOnly && currentUnits.length) {
    const units = currentUnits.slice();
    newBox = {
      id: "new",
      units,
      ayatCount: unitsAyatCount(units),
      surahs: uniqueSurahsOf(units),
    };
  }

  // 2) صندوق حفظ السورة: يظهر عند كفاية المحفوظ داخل السورة نفسها مع حاجة للتثبيت.
  let surahBox: StudyBox | null = null;
  const allStats = [];
  for (let surah = 1; surah <= 114; surah += 1) {
    if (scope && !scope.has(surah)) continue;
    const stats = surahStats(state, surah, now);
    if (stats.learned > 0) allStats.push(stats);
  }
  allStats.sort((a, b) => b.latest - a.latest);
  // صندوق السورة يخص سورة الحفظ الحالية؛ عند الانتقال لسورة جديدة تظهر السابقة في «الماضي القريب».
  const surahCandidates: number[] = currentUnits.length && currentSurah
    ? [currentSurah]
    : allStats.map((s) => s.surah);
  const restrictedPlan = Boolean(plan && (plan.kind === "juz" || plan.kind === "surah" || plan.kind === "group"));
  for (const surah of surahCandidates) {
    const stats = surahStats(state, surah, now);
    if (!stats.learned) continue;
    const fullyCompleted = stats.strong === stats.total && stats.total > 0;
    const threshold = stats.total <= 10 ? stats.total : Math.min(stats.total, Math.max(8, Math.ceil(stats.total * 0.25)));
    const neededThreshold = restrictedPlan && !fullyCompleted ? Math.min(stats.total, Math.max(10, Math.ceil(stats.total * 0.3))) : threshold;
    if (stats.learned < neededThreshold) continue;
    const needsConsolidation = fullyCompleted || stats.due > 0 || stats.stale > 0 || stats.strong < stats.total;
    if (!needsConsolidation) continue;
    const segments = segmentLearnedSurah(state, surah);
    const units = segments.flat();
    if (!units.length) continue;
    surahBox = {
      id: "surah",
      units,
      segments,
      ayatCount: unitsAyatCount(units),
      surahs: [surah],
    };
    break;
  }

  // 3) صندوق الماضي القريب: عند إتمام سورة أو الانتقال إلى سورة أخرى.
  let nearPastBox: StudyBox | null = null;
  const completedDifferent = allStats.find((s) => s.strong === s.total && s.total > 0 && s.surah !== currentSurah);
  const recentDifferent = allStats.find((s) => s.surah !== currentSurah && s.learned >= Math.max(3, Math.ceil(s.total * 0.2)));
  const nearTarget = completedDifferent ?? recentDifferent ?? null;
  if (nearTarget) {
    const segments = segmentLearnedSurah(state, nearTarget.surah);
    let units = segments.flat();
    if (surahBox) {
      const surahBoxKeys = new Set(unitsAyahKeys(surahBox.units));
      units = unitsFromKeys(unitsAyahKeys(units).filter((key) => !surahBoxKeys.has(key)));
    }
    if (units.length) {
      nearPastBox = {
        id: "nearPast",
        units,
        segments: segments.length ? segments : undefined,
        ayatCount: unitsAyatCount(units),
        surahs: [nearTarget.surah],
      };
    }
  }

  // 4) صندوق الماضي البعيد: عند تجاوز سور متعددة أو الابتعاد عن موضع الحفظ الحالي.
  let farPastBox: StudyBox | null = null;
  const learnedSurahs = allStats.filter((s) => s.learned > 0);
  const currentPos = currentUnits.length
    ? globalAyahOf(currentUnits[0].surah, currentUnits[0].from)
    : learnedSurahs.length
      ? Math.max(...learnedSurahs.map((s) => globalAyahOf(s.surah, 1)))
      : 0;
  const excludedKeys = new Set<string>([
    ...(surahBox ? unitsAyahKeys(surahBox.units) : []),
    ...(nearPastBox ? unitsAyahKeys(nearPastBox.units) : []),
  ]);
  const weakOrDue = learnedSurahs.reduce((sum, s) => sum + s.due + (s.strong < s.learned ? 1 : 0), 0);
  let farDistance = false;
  if (currentPos) {
    for (const stats of learnedSurahs) {
      for (const key of stats.keys) {
        const parsed = parseAyahKey(key);
        if (!parsed) continue;
        if (Math.abs(globalAyahOf(parsed.surah, parsed.ayah) - currentPos) > 80) {
          farDistance = true;
          break;
        }
      }
      if (farDistance) break;
    }
  }
  const farCondition = learnedSurahs.length >= 3 || (learnedSurahs.length >= 2 && farDistance && weakOrDue > 0);
  if (farCondition) {
    type Scored = { surah: number; ayah: number; score: number };
    const scored: Scored[] = [];
    for (const stats of learnedSurahs) {
      for (const key of stats.keys) {
        if (excludedKeys.has(key)) continue;
        const parsed = parseAyahKey(key);
        if (!parsed) continue;
        const progress = state.ayat[key];
        if (!isLearned(progress)) continue;
        const global = globalAyahOf(parsed.surah, parsed.ayah);
        const distance = Math.abs(global - currentPos);
        if (distance < 30) continue;
        const errors = unresolvedErrorCount(state, parsed.surah, parsed.ayah);
        const overdueDays = progress?.reviewAt ? Math.max(0, Math.floor((now - progress.reviewAt) / DAY_MS)) : 0;
        const score =
          (distance / 100) * 1.5 +
          errors * 1.5 +
          (progress?.difficulty ?? 0.2) * 2 +
          (1 - Math.min(6, progress?.stability ?? 0) / 6) +
          Math.min(5, overdueDays * 0.4) +
          (progress?.needsReview || progress?.status === "needs-review" ? 2 : 0) +
          (progress?.hard ? 1.5 : 0);
        scored.push({ surah: parsed.surah, ayah: parsed.ayah, score });
      }
    }
    scored.sort((a, b) => b.score - a.score);
    const units = unitsFromPoints(scored.slice(0, 8));
    if (units.length) {
      farPastBox = {
        id: "farPast",
        units,
        ayatCount: unitsAyatCount(units),
        surahs: uniqueSurahsOf(units),
      };
    }
  }

  // 5) صندوق القراءة: يظهر بعد مرور مدة مناسبة على الحفظ/الخطأ، ويعرض مواضع الضعف الحقيقية.
  let readingBox: ReadingBox | null = null;
  const readingItems = collectReadingItems(state, now);
  const aged = readingItems.some((item) => item.lastAt !== undefined && now - item.lastAt >= READING_DELAY_MS);
  if (readingItems.length && aged) {
    const top = readingItems.slice(0, 12);
    const units = unitsFromPoints(top.map((item) => ({ surah: item.surah, ayah: item.ayah })));
    const repeated = top.filter((item) => item.reason === "repeated").length;
    const suggestion = repeated
      ? `ركّز على ${repeated} ${repeated === 1 ? "موضع" : "مواضع"} تكرر الخطأ فيها`
      : "اقرأ المواضع الأكثر صعوبة مرة أخرى مع القارئ";
    readingBox = { id: "reading", items: top, units, suggestion };
  }

  return { resolution, newBox, surahBox, nearPastBox, farPastBox, readingBox };
}

/* ------------------------------------------------------------------ */
/* المساعد الذكي المحلي (اقتراحات مبنية على الأداء الحقيقي)             */
/* ------------------------------------------------------------------ */

export type RecentPerformance = {
  attempts: number;
  avgErrorRate: number;
  passRate: number;
  avgAccuracy: number;
  weakAyat: { key: string; surah: number; ayah: number; errors: number; lastAt: number }[];
};

/** أداء المستخدم الحقيقي خلال آخر مدة (أخطاء التسميع الفعلية). */
export function analyzeRecentPerformance(state: HifzState, now = Date.now(), days = 7): RecentPerformance {
  const since = now - days * DAY_MS;
  const attempts = state.attempts.filter((a) => a.at >= since && a.kind !== "legacy");
  const count = attempts.length;
  const avgErrorRate = count ? attempts.reduce((sum, a) => sum + a.errorRate, 0) / count : 0;
  const passRate = count ? attempts.filter((a) => a.passed).length / count : 0;
  const avgAccuracy = count ? attempts.reduce((sum, a) => sum + a.accuracy, 0) / count : 0;
  const weakMap = new Map<string, { key: string; surah: number; ayah: number; errors: number; lastAt: number }>();
  for (const attempt of attempts) {
    for (const error of attempt.errors) {
      if (!error.certain) continue;
      const key = `${error.surah}:${error.ayah}`;
      const existing = weakMap.get(key);
      if (existing) {
        existing.errors += 1;
        existing.lastAt = Math.max(existing.lastAt, attempt.at);
      } else {
        weakMap.set(key, { key, surah: error.surah, ayah: error.ayah, errors: 1, lastAt: attempt.at });
      }
    }
  }
  const weakAyat = [...weakMap.values()].sort((a, b) => b.errors - a.errors || b.lastAt - a.lastAt);
  return { attempts: count, avgErrorRate, passRate, avgAccuracy, weakAyat };
}

/** اقتراح المقدار اليومي بحسب المستوى والوقت والأداء الحقيقي. */
export function suggestDailyAyahs(
  state: HifzState,
  minutes: number,
  level = state.profile.level || 1,
  now = Date.now(),
): { ayahs: number; reason: string } {
  const base = smartDailyAmount(level, minutes);
  const recent = analyzeRecentPerformance(state, now);
  const recentList = state.attempts.filter((a) => a.at >= now - 7 * DAY_MS && a.kind !== "legacy");
  const lastErrorRate = recentList.length ? recentList[recentList.length - 1].errorRate : 0;
  if (recent.attempts >= 2 && (recent.avgErrorRate > ERROR_THRESHOLD || lastErrorRate > ERROR_THRESHOLD)) {
    return { ayahs: Math.max(1, Math.floor(base * 0.75)), reason: "أخطاء التسميع الأخيرة مرتفعة — مقدار أقل يثبّت الحفظ" };
  }
  const due = Object.values(state.ayat).filter((a) => isLeanredForDue(a, now)).length;
  if (recent.attempts >= 3 && recent.avgErrorRate < 0.15 && lastErrorRate < 0.15 && due === 0) {
    return { ayahs: Math.max(1, Math.round(base * 1.25)), reason: "دقتك مرتفعة ولا توجد مراجعات متأخرة — يمكنك زيادة المقدار" };
  }
  return { ayahs: base, reason: `مناسب لمستواك (${level}) ووقتك (${minutes} دقيقة)` };
}

function isLeanredForDue(progress: AyahProgress, now: number): boolean {
  if (!isLearned(progress)) return false;
  return progress.needsReview || progress.status === "needs-review" || (progress.reviewAt !== undefined && progress.reviewAt <= now);
}

/** الآيات الأصعب على المستخدم من سجل الأخطاء الفعلي. */
export function detectDifficultAyat(state: HifzState, limit = 10): { key: string; surah: number; ayah: number; errors: number; retries: number; mastered: boolean }[] {
  const map = new Map<string, { key: string; surah: number; ayah: number; errors: number; retries: number }>();
  for (const error of state.errors) {
    const key = `${error.surah}:${error.ayah}`;
    const existing = map.get(key);
    if (existing) {
      existing.errors += 1;
      existing.retries += error.retries ?? 0;
    } else {
      map.set(key, { key, surah: error.surah, ayah: error.ayah, errors: 1, retries: error.retries ?? 0 });
    }
  }
  for (const hard of state.hardAyahs) {
    const existing = map.get(hard.key);
    if (existing) {
      existing.errors += Math.max(0, hard.failCount);
    } else {
      map.set(hard.key, { key: hard.key, surah: hard.surah, ayah: hard.ayah, errors: Math.max(1, hard.failCount), retries: 0 });
    }
  }
  return [...map.values()]
    .map((item) => ({ ...item, mastered: Boolean(state.hardAyahs.find((h) => h.key === item.key)?.mastered) }))
    .sort((a, b) => b.errors + b.retries - (a.errors + a.retries))
    .slice(0, limit);
}

/** اقتراح تعديل خطة الحفظ وفق الأداء الحقيقي (تقليل عند كثرة الأخطاء، زيادة عند الإتقان). */
export function suggestPlanAdjustment(
  state: HifzState,
  plan: HifzPlan,
  now = Date.now(),
): { planId: string; currentDaily: number; suggestedDaily: number; direction: "reduce" | "increase" | "keep"; reason: string } {
  const recent = analyzeRecentPerformance(state, now, 5);
  const recentList = state.attempts.filter((a) => a.at >= now - 5 * DAY_MS && a.kind !== "legacy");
  const lastErrorRate = recentList.length ? recentList[recentList.length - 1].errorRate : 0;
  const currentDaily = plan.dailyAyahs;
  if (recent.attempts >= 2 && (recent.avgErrorRate > ERROR_THRESHOLD || lastErrorRate > ERROR_THRESHOLD)) {
    return {
      planId: plan.id,
      currentDaily,
      suggestedDaily: Math.max(1, Math.floor(currentDaily * 0.8)),
      direction: "reduce",
      reason: "كثرة الأخطاء في آخر تسميع — قلّل الجديد وركّز على المراجعة",
    };
  }
  const overdue = Object.values(state.ayat).filter((a) => isLeanredForDue(a, now)).length;
  if (recent.attempts >= 3 && recent.avgErrorRate < 0.12 && lastErrorRate < 0.15 && overdue <= 2) {
    return {
      planId: plan.id,
      currentDaily,
      suggestedDaily: Math.max(currentDaily + 1, Math.round(currentDaily * 1.15)),
      direction: "increase",
      reason: "دقتك ممتازة والمراجعات تحت السيطرة — يمكنك زيادة مقدار قليل",
    };
  }
  return { planId: plan.id, currentDaily, suggestedDaily: currentDaily, direction: "keep", reason: "مقدارك الحالي مناسب لأدائك" };
}

/** أولوية وموعد المراجعة المقترح لكل آية وفق الأخطاء والصعوبة والثبات. */
export function suggestReviewPriorities(
  state: HifzState,
  now = Date.now(),
  limit = 20,
): { key: string; surah: number; ayah: number; dueAt: number; overdueDays: number; errors: number; difficulty: number; reason: string }[] {
  const items: { key: string; surah: number; ayah: number; dueAt: number; overdueDays: number; errors: number; difficulty: number; reason: string; score: number }[] = [];
  for (const [key, progress] of Object.entries(state.ayat)) {
    if (!isLearned(progress)) continue;
    const parsed = parseAyahKey(key);
    if (!parsed) continue;
    const errors = state.errors.filter((e) => !e.resolved && e.surah === parsed.surah && e.ayah === parsed.ayah).length;
    const overdueDays = progress.reviewAt ? Math.max(0, Math.floor((now - progress.reviewAt) / DAY_MS)) : 0;
    const score =
      errors * 2 +
      (progress.difficulty ?? 0.2) * 3 +
      overdueDays * 1.5 +
      (progress.needsReview || progress.status === "needs-review" ? 3 : 0) -
      Math.min(6, progress.stability ?? 0) * 0.5;
    const dueAt = progress.reviewAt ?? now + DAY_MS;
    const reason = errors > 0 ? "أخطاء غير متقنة" : overdueDays > 0 ? "مراجعة متأخرة" : "تثبيت دوري";
    items.push({ key, surah: parsed.surah, ayah: parsed.ayah, dueAt, overdueDays, errors, difficulty: Math.round((progress.difficulty ?? 0.2) * 100) / 100, reason, score });
  }
  return items
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(({ score: _score, ...rest }) => rest);
}

/** تسمية مختصرة لنطاق وحدات (للعرض). */
export function unitsShortLabel(units: AyahUnit[]): string {
  if (!units.length) return "—";
  const shown = units.slice(0, 2).map((u) => {
    const name = surahNameOf(u.surah);
    return u.from === u.to ? `${name} ${u.from}` : `${name} ${u.from}–${u.to}`;
  });
  return shown.join("، ") + (units.length > 2 ? ` +${units.length - 2}` : "");
}
