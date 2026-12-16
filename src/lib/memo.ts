/*
 * نظام الحفظ الفردي — خطط وتقدّم ومراجعة متباعدة وسجل أخطاء.
 * يخزّن محليًا أولًا (يعمل دون إنترنت) ويستخدم مسار مزامنة التسميع الموجود
 * لرفع نتائج التسميع الصوتي للقرآن عند توفر الإنترنت.
 */

import { loadTajweed } from "./tajweed";
import { loadHafsAyahs, type HafsAyah } from "./mushafText";
import { surahs } from "../data/surahs";
import { tuhfaAllVerses } from "../data/tuhfa";

export type MemoPath = "quran" | "tuhfa";
export type MemoStatus = "new" | "learning" | "review" | "memorized" | "mastered";
export type MemoErrorKind = "substitution" | "omission" | "insertion" | "reorder" | "uncertain";
export type MemoMethod = "voice" | "written";

export type MemoItem = {
  id: string;
  planId: string;
  path: MemoPath;
  label: string;
  surah?: number;
  from: number;
  to: number;
  status: MemoStatus;
  attempts: number;
  bestAccuracy: number;
  lastAccuracy?: number;
  lastAt?: number;
  reviewAt?: number;
  intervalDays: number;
  ease: number;
  at: number;
};

export type MemoPlan = {
  id: string;
  path: MemoPath;
  name: string;
  preset: string;
  days: number;
  perDay: number;
  active: boolean;
  createdAt: number;
};

export type MemoError = {
  id: string;
  planId: string;
  itemId: string;
  path: MemoPath;
  surah?: number;
  ayah?: number;
  verse?: number;
  expected: string;
  spoken?: string;
  kind: MemoErrorKind;
  certain: boolean;
  method: MemoMethod;
  at: number;
  retries: number;
  resolved: boolean;
};

export type MemoAttempt = {
  at: number;
  itemId: string;
  method: MemoMethod;
  accuracy: number;
  errors: number;
  uncertain: number;
  durationSec: number;
};

export type MemoState = {
  plans: MemoPlan[];
  items: MemoItem[];
  errors: MemoError[];
  attempts: MemoAttempt[];
  days: string[];
};

export const MEMO_PRESETS: Record<MemoPath, Array<{ id: string; label: string; days: number; hint: string }>> = {
  quran: [
    { id: "year", label: "في سنة", days: 365, hint: "نحو ١٨ آية يوميًا" },
    { id: "two-years", label: "في سنتين", days: 730, hint: "نحو ٩ آيات يوميًا" },
    { id: "three-years", label: "في ٣ سنوات", days: 1095, hint: "نحو ٦ آيات يوميًا" },
  ],
  tuhfa: [
    { id: "15", label: "في ١٥ يومًا", days: 15, hint: "بيتان إلى ٥ أبيات يوميًا" },
    { id: "30", label: "في ٣٠ يومًا", days: 30, hint: "بيت إلى ٣ أبيات يوميًا" },
  ],
};

const STORE = (accountId: string) => `thimar.memo.v1.${accountId}`;
const MAX_ERRORS = 400;
const MAX_ATTEMPTS = 160;
const QURAN_TOTAL = 6236;
const DAY_MS = 86_400_000;

function newId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function loadMemoState(accountId: string): MemoState {
  try {
    const raw = localStorage.getItem(STORE(accountId));
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<MemoState>;
      return {
        plans: Array.isArray(parsed.plans) ? parsed.plans : [],
        items: Array.isArray(parsed.items) ? parsed.items : [],
        errors: Array.isArray(parsed.errors) ? parsed.errors : [],
        attempts: Array.isArray(parsed.attempts) ? parsed.attempts : [],
        days: Array.isArray(parsed.days) ? parsed.days : [],
      };
    }
  } catch {
    // التخزين غير متاح.
  }
  return { plans: [], items: [], errors: [], attempts: [], days: [] };
}

export function saveMemoState(accountId: string, state: MemoState): void {
  try {
    localStorage.setItem(
      STORE(accountId),
      JSON.stringify({
        ...state,
        errors: state.errors.slice(-MAX_ERRORS),
        attempts: state.attempts.slice(-MAX_ATTEMPTS),
      }),
    );
    window.dispatchEvent(new Event("thimar:memo"));
  } catch {
    // يبقى الحفظ المحلي بلا تغيير عند امتلاء التخزين.
  }
}

function dayKey(at = Date.now()): string {
  const date = new Date(at);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`;
}

/** خطة القرآن: تقسيم الآيات من أول المصحف على عدد أيام الخطة. */
async function buildQuranItems(plan: MemoPlan): Promise<MemoItem[]> {
  const tajweed = await loadTajweed();
  const perDay = Math.max(1, plan.perDay);
  const items: MemoItem[] = [];
  let built = 0;
  for (let surah = 1; surah <= 114 && built < QURAN_TOTAL; surah += 1) {
    const count = tajweed.chapters[surah - 1]?.verses_count ?? 0;
    if (!count) continue;
    for (let from = 1; from <= count; from += perDay) {
      const to = Math.min(count, from + perDay - 1);
      const name = surahs[surah - 1]?.name ?? `سورة ${surah}`;
      items.push(makeItem(plan, `${name} ${from}–${to}`, surah, from, to));
      built += to - from + 1;
      if (built >= QURAN_TOTAL) break;
    }
  }
  return items;
}

function buildTuhfaItems(plan: MemoPlan): MemoItem[] {
  const all = tuhfaAllVerses;
  const perDay = Math.max(1, plan.perDay);
  const items: MemoItem[] = [];
  for (let index = 0; index < all.length; index += perDay) {
    const slice = all.slice(index, index + perDay);
    if (!slice.length) break;
    const from = slice[0].n;
    const to = slice[slice.length - 1].n;
    items.push(makeItem(plan, `الأبيات ${from}–${to}`, undefined, from, to));
  }
  return items;
}

function makeItem(plan: MemoPlan, label: string, surah: number | undefined, from: number, to: number): MemoItem {
  return {
    id: `${plan.id}:${surah ?? "t"}:${from}`,
    planId: plan.id,
    path: plan.path,
    label,
    surah,
    from,
    to,
    status: "new",
    attempts: 0,
    bestAccuracy: 0,
    intervalDays: 1,
    ease: 2.4,
    at: Date.now(),
  };
}

/** ينشئ خطة جاهزة أو مخصصة، ثم يحفظها ويعيد الحالة الجديدة. */
export async function createMemoPlan(
  accountId: string,
  path: MemoPath,
  presetId: string,
  perDay?: number,
): Promise<MemoState> {
  const preset = MEMO_PRESETS[path].find((item) => item.id === presetId);
  const days = preset?.days ?? (path === "quran" ? 365 : 30);
  const total = path === "quran" ? QURAN_TOTAL : tuhfaAllVerses.length;
  const daily = Math.max(1, Math.round(perDay || Math.ceil(total / days)));
  const plan: MemoPlan = {
    id: newId(path),
    path,
    name: preset ? `${preset.label}` : path === "quran" ? "خطة مخصصة" : "خطة تحفة مخصصة",
    preset: presetId,
    days: presetId === "custom" ? Math.max(1, Math.ceil(total / daily)) : days,
    perDay: daily,
    active: true,
    createdAt: Date.now(),
  };
  const items = path === "quran" ? await buildQuranItems(plan) : buildTuhfaItems(plan);
  const state = loadMemoState(accountId);
  /* خطة واحدة نشطة لكل مسار حتى لا تتداخل المهام اليومية، دون حذف التقدّم القديم. */
  const plans = state.plans.map((item) => (item.path === path ? { ...item, active: false } : item));
  const next: MemoState = {
    ...state,
    plans: [...plans, plan],
    items: [...state.items, ...items],
  };
  saveMemoState(accountId, next);
  return next;
}

/** تعديل مقدار الحفظ اليومي مع الاحتفاظ بكل ما حُفظ من قبل. */
export async function updateMemoDaily(accountId: string, planId: string, perDay: number): Promise<MemoState> {
  const state = loadMemoState(accountId);
  const plan = state.plans.find((item) => item.id === planId);
  if (!plan) return state;
  const daily = Math.max(1, Math.round(perDay));
  const done = state.items
    .filter((item) => item.planId === planId && item.status !== "new")
    .sort((first, second) => (first.surah ?? 0) - (second.surah ?? 0) || first.from - second.from);
  const lastDone = done.length ? done[done.length - 1] : null;
  const resumeFrom = lastDone ? lastDone.to + 1 : 1;
  const resumeSurah = lastDone?.surah ?? 1;
  const rebuiltPlan: MemoPlan = { ...plan, perDay: daily };
  let tail: MemoItem[] = [];
  if (plan.path === "tuhfa") {
    const rest = buildTuhfaItems(rebuiltPlan).filter((item) => item.from >= resumeFrom);
    tail = rest;
  } else {
    const tajweed = await loadTajweed();
    for (let surah = resumeSurah; surah <= 114; surah += 1) {
      const count = tajweed.chapters[surah - 1]?.verses_count ?? 0;
      if (!count) continue;
      const first = surah === resumeSurah ? resumeFrom : 1;
      for (let from = first; from <= count; from += daily) {
        const to = Math.min(count, from + daily - 1);
        tail.push(makeItem(rebuiltPlan, `${surahs[surah - 1]?.name ?? surah} ${from}–${to}`, surah, from, to));
      }
    }
  }
  const items = [
    ...state.items.filter((item) => item.planId !== planId || item.status !== "new"),
    ...tail,
  ];
  const next: MemoState = {
    ...state,
    plans: state.plans.map((item) =>
      item.id === planId
        ? { ...item, perDay: daily, days: Math.max(1, Math.ceil(((item.path === "quran" ? QURAN_TOTAL : tuhfaAllVerses.length) - (resumeFrom - 1)) / daily)) }
        : item,
    ),
    items,
  };
  saveMemoState(accountId, next);
  return next;
}

export function setMemoPlanActive(accountId: string, planId: string, active: boolean): MemoState {
  const state = loadMemoState(accountId);
  const next = { ...state, plans: state.plans.map((item) => (item.id === planId ? { ...item, active } : item)) };
  saveMemoState(accountId, next);
  return next;
}

export function unresolvedErrors(state: MemoState, itemId: string): number {
  return state.errors.filter((error) => error.itemId === itemId && !error.resolved).length;
}

export function memoDueReviews(state: MemoState, now = Date.now()): MemoItem[] {
  return state.items
    .filter((item) => item.status !== "new" && item.reviewAt != null && item.reviewAt <= now)
    .sort((first, second) => {
      const errorsDiff = unresolvedErrors(state, second.id) - unresolvedErrors(state, first.id);
      if (errorsDiff !== 0) return errorsDiff;
      return (first.reviewAt ?? 0) - (second.reviewAt ?? 0);
    });
}

export function memoNextNew(state: MemoState): MemoItem | null {
  for (const plan of state.plans.filter((item) => item.active)) {
    
    const next = state.items.find((item) => item.planId === plan.id && item.status === "new");
    if (next) return next;
  }
  return null;
}

/** مهام اليوم: المراجعة أولًا عند تراكمها، ثم الحفظ الجديد. */
export function memoTodayTasks(state: MemoState, now = Date.now()): { reviews: MemoItem[]; newItem: MemoItem | null } {
  const reviews = memoDueReviews(state, now);
  const newItem = memoNextNew(state);
  if (reviews.length >= 3) return { reviews: reviews.slice(0, 5), newItem: null };
  return { reviews: reviews.slice(0, 2), newItem };
}

export function memoTotals(state: MemoState) {
  const activePlanIds = new Set(state.plans.filter((plan) => plan.active).map((plan) => plan.id));
  const scoped = state.items.filter((item) => activePlanIds.has(item.planId));
  const total = scoped.length;
  const mastered = scoped.filter((item) => item.status === "mastered").length;
  const memorized = scoped.filter((item) => item.status === "memorized").length;
  const learning = scoped.filter((item) => item.status === "learning" || item.status === "review").length;
  const progress = total ? Math.round(((mastered + memorized) / total) * 100) : 0;
  return {
    total,
    mastered,
    memorized,
    learning,
    fresh: scoped.filter((item) => item.status === "new").length,
    due: memoDueReviews(state).length,
    progress,
    streak: memoStreak(state),
  };
}

export function memoStreak(state: MemoState): number {
  const days = new Set(state.days);
  let streak = 0;
  for (let offset = 0; offset < 400; offset += 1) {
    const key = dayKey(Date.now() - offset * DAY_MS);
    if (days.has(key)) streak += 1;
    else if (offset === 0) continue;
    else break;
  }
  return streak;
}

export function memoTodayProgress(state: MemoState) {
  const today = dayKey();
  const attempts = state.attempts.filter((attempt) => dayKey(attempt.at) === today);
  const reviews = attempts.filter((attempt) => {
    const item = state.items.find((entry) => entry.id === attempt.itemId);
    return item ? item.status === "memorized" || item.status === "mastered" || item.status === "review" : false;
  });
  return {
    newDone: attempts.length - reviews.length,
    reviewsDone: reviews.length,
    uncertain: attempts.reduce((sum, attempt) => sum + attempt.uncertain, 0),
  };
}

export function memoStatusLabel(status: MemoStatus): string {
  if (status === "new") return "جديد";
  if (status === "learning") return "قيد الحفظ";
  if (status === "review") return "يحتاج إلى مراجعة";
  if (status === "memorized") return "محفوظ مبدئيًا";
  return "متقن";
}

export function memoPlanOf(state: MemoState, path: MemoPath): MemoPlan | null {
  return state.plans.find((plan) => plan.path === path && plan.active) ?? state.plans.filter((plan) => plan.path === path).slice(-1)[0] ?? null;
}

export function memoItemsOf(state: MemoState, planId: string): MemoItem[] {
  return state.items.filter((item) => item.planId === planId).sort((a, b) => (a.surah ?? 0) - (b.surah ?? 0) || a.from - b.from);
}

/** يحمّل آيات آية حفظ من النص المحلي (بلا إنترنت). */
export async function memoItemAyahs(item: MemoItem): Promise<HafsAyah[]> {
  if (item.path !== "quran" || !item.surah) return [];
  const keys: string[] = [];
  for (let ayah = item.from; ayah <= item.to; ayah += 1) keys.push(`${item.surah}:${ayah}`);
  return loadHafsAyahs(keys);
}

export function memoItemVerses(item: MemoItem) {
  return tuhfaAllVerses.filter((verse) => verse.n >= item.from && verse.n <= item.to);
}

export function memoItemText(item: MemoItem, ayahs: HafsAyah[]): string {
  if (item.path === "tuhfa") {
    return memoItemVerses(item).map((verse) => `${verse.first} ${verse.second}`).join(" ");
  }
  return ayahs.map((ayah) => ayah.text).join(" ");
}

/** يُعلّم كلمات أُعيد تسميعها بنجاح كمحلولة في سجل الأخطاء. */
export function resolveMemoErrors(accountId: string, itemId: string, words: string[]): MemoState {
  const state = loadMemoState(accountId);
  const resolved = new Set(words.filter(Boolean));
  if (!resolved.size) return state;
  const next: MemoState = {
    ...state,
    errors: state.errors.map((error) =>
      error.itemId === itemId && !error.resolved && resolved.has(error.expected) ? { ...error, resolved: true } : error,
    ),
  };
  saveMemoState(accountId, next);
  return next;
}

export type NewMemoError = {
  expected: string;
  spoken?: string;
  kind: MemoErrorKind;
  certain: boolean;
  surah?: number;
  ayah?: number;
  verse?: number;
};

export type MemoAttemptInput = {
  itemId: string;
  method: MemoMethod;
  accuracy: number;
  durationSec: number;
  transcript?: string;
  errors: NewMemoError[];
  resolvedWords: string[];
};

/** يحفظ المحاولة ويحدّث حالة الإتقان والمراجعة وسجل الأخطاء. */
export function recordMemoAttempt(accountId: string, input: MemoAttemptInput): MemoState {
  const state = loadMemoState(accountId);
  const item = state.items.find((entry) => entry.id === input.itemId);
  if (!item) return state;
  const now = Date.now();
  const certainErrors = input.errors.filter((error) => error.certain && error.kind !== "uncertain").length;
  const resolvedSet = new Set(input.resolvedWords);
  const errors = state.errors.map((error) => {
    if (error.itemId !== item.id || error.resolved) return error;
    return resolvedSet.has(error.expected) ? { ...error, resolved: true } : error;
  });
  for (const error of input.errors) {
    const existing = errors.find((entry) => entry.itemId === item.id && !entry.resolved && entry.expected === error.expected && entry.kind === error.kind);
    if (existing) {
      existing.retries += 1;
      continue;
    }
    errors.push({
      id: newId("err"),
      planId: item.planId,
      itemId: item.id,
      path: item.path,
      surah: error.surah ?? item.surah,
      ayah: error.ayah,
      verse: error.verse ?? (item.path === "tuhfa" ? item.from : undefined),
      expected: error.expected,
      spoken: error.spoken,
      kind: error.kind,
      certain: error.certain,
      method: input.method,
      at: now,
      retries: 0,
      resolved: false,
    });
  }
  const unresolved = errors.filter((error) => error.itemId === item.id && !error.resolved).length;
  let status: MemoStatus = item.status;
  if (input.accuracy >= 0.97 && certainErrors === 0) status = "mastered";
  else if (input.accuracy >= 0.88 && certainErrors <= 1) status = "memorized";
  else if (item.attempts === 0) status = "learning";
  else status = "review";
  let ease = item.ease;
  let intervalDays = item.intervalDays;
  if (status === "mastered" || status === "memorized") {
    ease = Math.min(3, ease + 0.08);
    intervalDays = Math.min(180, Math.max(1, Math.round((intervalDays || 1) * ease)));
  } else {
    ease = Math.max(1.3, ease - 0.2);
    intervalDays = 1;
  }
  const reviewAt = now + (unresolved > 0 ? 0 : intervalDays * DAY_MS);
  const items = state.items.map((entry) =>
    entry.id === item.id
      ? {
          ...entry,
          status,
          attempts: entry.attempts + 1,
          bestAccuracy: Math.max(entry.bestAccuracy, input.accuracy),
          lastAccuracy: input.accuracy,
          lastAt: now,
          ease,
          intervalDays,
          reviewAt,
        }
      : entry,
  );
  const today = dayKey(now);
  const next: MemoState = {
    ...state,
    items,
    errors,
    attempts: [
      ...state.attempts,
      { at: now, itemId: item.id, method: input.method, accuracy: input.accuracy, errors: certainErrors, uncertain: input.errors.filter((error) => !error.certain).length, durationSec: input.durationSec },
    ],
    days: state.days.includes(today) ? state.days : [...state.days, today],
  };
  saveMemoState(accountId, next);
  syncAttempt(accountId, item, input, certainErrors, errors.filter((error) => error.itemId === item.id && error.certain && !error.resolved).length);
  return next;
}

/**
 * مزامنة المحاولة الصوتية للقرآن عبر مسار جلسات التسميع الموجود (رفع آمن
 * عند توفر الإنترنت، مع صندوق صادر محلي). محاولات تحفة تبقى محلية.
 */
function syncAttempt(accountId: string, item: MemoItem, input: MemoAttemptInput, wrong: number, unresolved: number): void {
  if (item.path !== "quran" || input.method !== "voice") return;
  void import("./mushafTasmee")
    .then(({ saveTasmeeSession }) => {
      const total = Math.max(1, Math.round(input.errors.length + input.resolvedWords.length));
      saveTasmeeSession({
        at: Date.now(),
        page: 1,
        scope: "selection",
        surah: item.surah ?? 1,
        fromAyah: item.from,
        toAyah: item.to,
        accuracy: Math.round(input.accuracy * 100),
        correct: Math.max(0, total - wrong),
        wrong,
        total,
        durationSec: input.durationSec,
        maxErrors: null,
        reciterId: "quran-asr",
        mistakes: input.errors
          .filter((error) => error.certain && error.kind !== "uncertain")
          .map((error) => ({
            word: error.expected,
            spoken: error.spoken,
            surah: error.surah ?? item.surah ?? 1,
            ayah: error.ayah ?? item.from,
            global: 0,
          })),
      });
      void unresolved;
      void accountId;
    })
    .catch(() => undefined);
}
