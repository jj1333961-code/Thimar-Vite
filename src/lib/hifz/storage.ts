/*
 * تخزين نظام الحفظ: تخزين محلي أولًا لكل حساب/جلسة، مع ترحيل غير هدّام
 * لبيانات النظام القديم (لا يُحذف أي مفتاح قديم)، ونسخ احتياطي واستعادة.
 */

import type { AyahProgress, HifzAttempt, HifzAttemptError, HifzState, PlanStatus } from "./types.ts";
import {
  addAudit,
  createPlan,
  defaultState,
  mergeHifzStates,
  newId,
  recordAttempt,
} from "./engine.ts";
import { dateKey, parseAyahKey } from "./quranMeta.ts";

export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const KEY_PREFIX = "thimar.hifz.v2.";
const BACKUP_PREFIX = "thimar.hifz.backup.v1.";
const GUEST_BACKUP_PREFIX = "thimar.hifz.guestBackup.";

export function storageKey(accountId: string): string {
  return `${KEY_PREFIX}${accountId}`;
}

export function legacyMemoKey(accountId: string): string {
  return `thimar.memo.v1.${accountId}`;
}

export function legacyPlansKey(accountId: string): string {
  return `thimar.memorize.plans.${accountId}.v1`;
}

export function defaultStorage(): StorageLike | null {
  try {
    return globalThis.localStorage ?? null;
  } catch {
    return null;
  }
}

function readJson<T>(storage: StorageLike | null, key: string): T | null {
  if (!storage) return null;
  try {
    const raw = storage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function hasLegacy(storage: StorageLike | null, accountId: string): boolean {
  if (!storage) return false;
  try {
    return Boolean(storage.getItem(legacyMemoKey(accountId)) || storage.getItem(legacyPlansKey(accountId)));
  } catch {
    return false;
  }
}

/** ينسخ بيانات النظام القديم كما هي إلى نسخة احتياطية قبل أي ترحيل. */
export function backupLegacy(storage: StorageLike, accountId: string): string {
  const key = `${BACKUP_PREFIX}${accountId}`;
  try {
    const existing = storage.getItem(key);
    if (existing) return key;
    storage.setItem(
      key,
      JSON.stringify({
        at: Date.now(),
        memo: storage.getItem(legacyMemoKey(accountId)),
        memorizePlans: storage.getItem(legacyPlansKey(accountId)),
      }),
    );
  } catch {
    /* التخزين ممتلئ */
  }
  return key;
}

type LegacyMemoItem = {
  id: string;
  planId: string;
  path?: string;
  label?: string;
  surah?: number;
  from: number;
  to: number;
  status?: string;
  attempts?: number;
  bestAccuracy?: number;
  lastAccuracy?: number;
  lastAt?: number;
  reviewAt?: number;
  intervalDays?: number;
  ease?: number;
  at?: number;
};

type LegacyMemo = {
  plans?: Array<{ id: string; path?: string; name?: string; preset?: string; days?: number; perDay?: number; active?: boolean; createdAt?: number }>;
  items?: LegacyMemoItem[];
  errors?: Array<{
    id?: string;
    planId?: string;
    itemId?: string;
    path?: string;
    surah?: number;
    ayah?: number;
    expected?: string;
    spoken?: string;
    kind?: string;
    certain?: boolean;
    at?: number;
    retries?: number;
    resolved?: boolean;
  }>;
  attempts?: Array<{ at?: number; itemId?: string; method?: string; accuracy?: number; errors?: number; durationSec?: number }>;
  days?: string[];
};

type LegacyPathPlan = {
  id?: string;
  book?: string;
  surah?: number;
  title?: string;
  capacity?: number;
  createdAt?: number;
  steps?: Array<{ from?: number; to?: number; completed?: boolean; donePaths?: number[] }>;
};

function statusFromLegacy(status?: string): AyahProgress["status"] {
  if (status === "mastered") return "mastered";
  if (status === "memorized") return "memorized";
  if (status === "review") return "needs-review";
  if (status === "learning") return "learning";
  return "new";
}

/** ترحيل بيانات نظام الحفظ القديم إلى الحالة الجديدة (مع الإبقاء على القديم). */
export function migrateLegacyState(state: HifzState, accountId: string, storage: StorageLike, now = Date.now()): HifzState {
  let next = state;
  let changed = false;
  const backupKey = hasLegacy(storage, accountId) ? backupLegacy(storage, accountId) : undefined;
  const auditLines: string[] = [];

  const memo = readJson<LegacyMemo>(storage, legacyMemoKey(accountId));
  if (memo && !next.migration?.fromMemo) {
    const planIdMap = new Map<string, string>();
    const oldPlans = Array.isArray(memo.plans) ? memo.plans.filter((p) => (p.path ?? "quran") === "quran") : [];
    for (const oldPlan of oldPlans) {
      try {
        const created = createPlan(
          next,
          {
            kind: "ayahs-per-day",
            mode: "manual",
            name: oldPlan.name?.trim() || "خطة الحفظ السابقة",
            dailyAyahs: Math.max(1, Math.round(oldPlan.perDay ?? 5)),
            startDate: dateKey(oldPlan.createdAt ?? now),
            level: 1,
            includeReview: true,
          },
          oldPlan.createdAt ?? now,
        );
        next = created.state;
        planIdMap.set(oldPlan.id, created.plan.id);
        if (oldPlan.active === false) {
          next = { ...next, plans: next.plans.map((p) => (p.id === created.plan.id ? { ...p, status: "paused" as PlanStatus } : p)) };
        }
        auditLines.push(`استُوردت الخطة القديمة «${oldPlan.name ?? "خطة"}» (${created.plan.dailyAyahs} آية يوميًا).`);
      } catch {
        /* نتجاوز الخطة التالفة ولا نفقد الباقي */
      }
    }
    void planIdMap;

    const items = Array.isArray(memo.items) ? memo.items.filter((item) => (item.path ?? "quran") === "quran" && item.surah) : [];
    const ayat: Record<string, AyahProgress> = { ...next.ayat };
    let importedAyat = 0;
    for (const item of items) {
      if (!item.surah) continue;
      const status = statusFromLegacy(item.status);
      if (status === "new") continue;
      // نطابق الخطة الجديدة التي تحمل نفس المعرّف أو أول خطة مستوردة
      const mappedPlanId = planIdMap.get(item.planId) ?? next.plans[0]?.id;
      for (let ayah = item.from; ayah <= item.to; ayah += 1) {
        const key = `${item.surah}:${ayah}`;
        if (ayat[key]) continue;
        const resolvedErrors = (memo.errors ?? []).some((e) => !e.resolved && e.surah === item.surah && e.ayah === ayah);
        const needsReview = status === "needs-review" || (resolvedErrors && status !== "mastered");
        const progress: AyahProgress = {
          key,
          surah: item.surah,
          ayah,
          status: needsReview ? "needs-review" : status,
          attempts: Math.max(1, item.attempts ?? 1),
          successCount: status === "memorized" || status === "mastered" ? 1 : 0,
          failCount: status === "needs-review" ? 1 : 0,
          consecutiveSuccess: status === "mastered" ? 2 : 0,
          consecutiveFail: status === "needs-review" ? 1 : 0,
          lastAccuracy: item.lastAccuracy,
          bestAccuracy: item.bestAccuracy,
          firstAccuracy: item.bestAccuracy,
          lastAttemptAt: item.lastAt,
          lastReviewedAt: item.lastAt,
          introducedAt: item.at ?? item.lastAt ?? now,
          masteredAt: status === "mastered" ? item.lastAt ?? now : undefined,
          intervalDays: Math.max(1, item.intervalDays ?? 1),
          ease: item.ease ?? 2.4,
          stability: status === "mastered" ? 2 : status === "memorized" ? 1 : 0,
          difficulty: needsReview ? 0.6 : 0.2,
          reviewAt: item.reviewAt ?? now,
          planId: mappedPlanId,
          needsReview,
          hard: needsReview,
          reviewCount: status === "needs-review" ? 0 : 1,
        };
        ayat[key] = progress;
        importedAyat += 1;
      }
    }
    next = { ...next, ayat };

    // استيراد الأخطاء غير المحلولة
    const errors: HifzAttemptError[] = [...next.errors];
    for (const oldError of memo.errors ?? []) {
      if ((oldError.path ?? "quran") !== "quran" || !oldError.expected) continue;
      const exists = errors.some((e) => e.surah === (oldError.surah ?? 0) && e.ayah === (oldError.ayah ?? 0) && e.expected === oldError.expected);
      if (exists) continue;
      const kind = (["substitution", "omission", "insertion", "reorder", "repetition", "uncertain"].includes(String(oldError.kind))
        ? oldError.kind
        : "substitution") as HifzAttemptError["kind"];
      errors.push({
        id: oldError.id || newId("err"),
        at: oldError.at ?? now,
        surah: oldError.surah ?? 1,
        ayah: oldError.ayah ?? 1,
        expected: oldError.expected,
        spoken: oldError.spoken,
        kind,
        certain: Boolean(oldError.certain),
        attemptId: "legacy",
        planId: oldError.planId,
        resolved: Boolean(oldError.resolved),
        retries: oldError.retries ?? 0,
      });
    }
    next = { ...next, errors: errors.slice(-800) };

    // استيراد المحاولات القديمة
    const attempts: HifzAttempt[] = [...next.attempts];
    const itemMap = new Map(items.map((item) => [item.id, item]));
    for (const oldAttempt of memo.attempts ?? []) {
      const item = oldAttempt.itemId ? itemMap.get(oldAttempt.itemId) : undefined;
      attempts.push({
        id: newId("legacy-att"),
        at: oldAttempt.at ?? now,
        method: oldAttempt.method === "written" ? "written" : "voice",
        kind: "legacy",
        units: item?.surah ? [{ surah: item.surah, from: item.from, to: item.to }] : [],
        ayatCount: item ? item.to - item.from + 1 : 0,
        wordCount: 1,
        errorCount: oldAttempt.errors ?? 0,
        errorRate: Math.max(0, 1 - (oldAttempt.accuracy ?? 0)),
        accuracy: Math.max(0, Math.min(1, oldAttempt.accuracy ?? 0)),
        passed: (oldAttempt.accuracy ?? 0) >= 0.6,
        mastered: (oldAttempt.accuracy ?? 0) >= 0.97,
        needsReview: (oldAttempt.accuracy ?? 0) < 0.6,
        attemptNumber: 1,
        durationSec: oldAttempt.durationSec ?? 0,
        errors: [],
        resolvedWords: [],
      });
    }
    next = { ...next, attempts: attempts.slice(-1500) };

    // الأيام القديمة تُحفظ للتوثيق فقط عبر أقرب جلسة صفرية؟ لا نختلق وقتًا؛ نحفظها في آخر نشاط.
    const oldDays = Array.isArray(memo.days) ? [...memo.days].sort() : [];
    const lastActive = oldDays[oldDays.length - 1];
    next = {
      ...next,
      profile: {
        ...next.profile,
        lastActiveDate: next.profile.lastActiveDate ?? lastActive,
      },
      migration: { ...(next.migration ?? {}), fromMemo: true, at: now, backupKey },
      updatedAt: now,
    };
    auditLines.push(`استُورد ${importedAyat} آية من نظام الحفظ القديم دون حذف البيانات القديمة.`);
    changed = true;
  }

  const legacyPlans = readJson<LegacyPathPlan[]>(storage, legacyPlansKey(accountId));
  if (Array.isArray(legacyPlans) && legacyPlans.length && !next.migration?.fromLegacy) {
    for (const oldPlan of legacyPlans) {
      if ((oldPlan.book ?? "quran") !== "quran" || !oldPlan.surah) continue;
      const completed = (oldPlan.steps ?? []).filter((step) => step.completed);
      if (!completed.length) continue;
      try {
        const created = createPlan(
          next,
          {
            kind: "surah",
            mode: "manual",
            name: oldPlan.title?.trim() || `سورة ${oldPlan.surah}`,
            surah: oldPlan.surah,
            dailyAyahs: Math.max(1, Math.round(oldPlan.capacity ?? 5)),
            startDate: dateKey(oldPlan.createdAt ?? now),
            level: 1,
          },
          oldPlan.createdAt ?? now,
        );
        next = created.state;
        const ayat: Record<string, AyahProgress> = { ...next.ayat };
        const nowProgress = (surah: number, ayah: number): AyahProgress => ({
          key: `${surah}:${ayah}`,
          surah,
          ayah,
          status: "memorized",
          attempts: 1,
          successCount: 1,
          failCount: 0,
          consecutiveSuccess: 1,
          consecutiveFail: 0,
          lastAccuracy: 0.9,
          bestAccuracy: 0.9,
          firstAccuracy: 0.9,
          lastAttemptAt: oldPlan.createdAt ?? now,
          lastReviewedAt: oldPlan.createdAt ?? now,
          introducedAt: oldPlan.createdAt ?? now,
          intervalDays: 1,
          ease: 2.4,
          stability: 1,
          difficulty: 0.2,
          reviewAt: now,
          planId: created.plan.id,
          needsReview: false,
          hard: false,
          reviewCount: 1,
        });
        for (const step of completed) {
          const from = Math.max(1, step.from ?? 1);
          const to = Math.max(from, step.to ?? from);
          for (let ayah = from; ayah <= to; ayah += 1) {
            const key = `${oldPlan.surah}:${ayah}`;
            if (!ayat[key]) ayat[key] = nowProgress(oldPlan.surah, ayah);
          }
        }
        next = { ...next, ayat };
        auditLines.push(`استُورد تقدّم خطة «${oldPlan.title ?? oldPlan.surah}» القديمة (${completed.length} خطوة مكتملة).`);
      } catch {
        /* تجاهل الخطة التالفة */
      }
    }
    next = {
      ...next,
      migration: { ...(next.migration ?? {}), fromLegacy: true, at: now, backupKey },
      updatedAt: now,
    };
    changed = true;
  }

  if (changed) {
    next = addAudit(next, "migration", auditLines.join(" ") || "نُفّذ ترحيل بيانات الحفظ القديمة مع نسخة احتياطية.", now);
  }
  return next;
}

export function loadHifzState(accountId: string, storage: StorageLike | null = defaultStorage(), now = Date.now()): HifzState {
  if (!storage) return defaultState(now);
  let state = readJson<HifzState>(storage, storageKey(accountId));
  if (!state || state.version !== 2) {
    state = defaultState(now);
  } else {
    state = {
      ...defaultState(now),
      ...state,
      settings: { ...defaultState(now).settings, ...(state.settings ?? {}) },
      profile: { ...defaultState(now).profile, ...(state.profile ?? {}) },
      assistant: { messages: Array.isArray(state.assistant?.messages) ? state.assistant.messages : [] },
    };
  }
  let migrated = state;
  if (hasLegacy(storage, accountId) && (!state.migration?.fromMemo || !state.migration?.fromLegacy)) {
    migrated = migrateLegacyState(state, accountId, storage, now);
  } else if (state.migration && state.migration.at && now - state.migration.at > 0 && !state.migration.backupKey && hasLegacy(storage, accountId)) {
    const key = backupLegacy(storage, accountId);
    migrated = { ...state, migration: { ...state.migration, backupKey: key } };
  }
  if (migrated !== state || !readJson(storage, storageKey(accountId))) {
    saveHifzState(accountId, migrated, storage);
  }
  return migrated;
}

export function saveHifzState(accountId: string, state: HifzState, storage: StorageLike | null = defaultStorage()): void {
  if (!storage) return;
  try {
    storage.setItem(storageKey(accountId), JSON.stringify(state));
    if (typeof window !== "undefined") window.dispatchEvent(new Event("thimar:hifz"));
  } catch {
    /* التخزين ممتلئ أو غير متاح — تبقى البيانات في الذاكرة */
  }
}

export function exportHifzState(state: HifzState): string {
  return JSON.stringify({ kind: "thimar-hifz-backup", version: 2, exportedAt: Date.now(), state }, null, 2);
}

export type ImportResult = { ok: boolean; state: HifzState; message: string };

export function importHifzState(
  accountId: string,
  current: HifzState,
  json: string,
  mode: "merge" | "replace",
  storage: StorageLike | null = defaultStorage(),
  now = Date.now(),
): ImportResult {
  let payload: unknown;
  try {
    payload = JSON.parse(json);
  } catch {
    return { ok: false, state: current, message: "الملف ليس بصيغة JSON صحيحة." };
  }
  const raw = payload as { kind?: string; state?: Partial<HifzState> } | Partial<HifzState>;
  const incoming = (raw as { state?: Partial<HifzState> }).state ?? (raw as Partial<HifzState>);
  if (!incoming || typeof incoming !== "object" || !Array.isArray((incoming as HifzState).plans) || typeof (incoming as HifzState).ayat !== "object") {
    return { ok: false, state: current, message: "الملف لا يحتوي على بيانات حفظ صالحة." };
  }
  const normalized: HifzState = {
    ...defaultState(now),
    ...(incoming as HifzState),
    version: 2,
    updatedAt: now,
  };
  // نسخة احتياطية للبيانات الحالية قبل أي استبدال
  if (storage) {
    try {
      storage.setItem(`${BACKUP_PREFIX}${accountId}.preImport`, JSON.stringify(current));
    } catch {
      /* ignore */
    }
  }
  const next = mode === "replace" ? normalized : mergeHifzStates(current, normalized);
  saveHifzState(accountId, next, storage);
  return { ok: true, state: next, message: mode === "replace" ? "استُعيدت النسخة الاحتياطية بالكامل." : "دُمجت النسخة الاحتياطية مع تقدّمك دون تكرار." };
}

/**
 * نقل تقدّم الزائر إلى حساب جديد ودمجه دون فقدان أو تكرار.
 * تُحفظ نسخة من بيانات الزائر قبل الدمج.
 */
export function adoptGuestState(guestId: string, accountId: string, storage: StorageLike | null = defaultStorage(), now = Date.now()): HifzState {
  if (!storage || guestId === accountId) return loadHifzState(accountId, storage, now);
  const guest = loadHifzState(guestId, storage, now);
  const account = loadHifzState(accountId, storage, now);
  const merged = mergeHifzStates(account, guest);
  try {
    storage.setItem(`${GUEST_BACKUP_PREFIX}${accountId}`, JSON.stringify({ at: now, guestId, state: guest }));
  } catch {
    /* ignore */
  }
  saveHifzState(accountId, merged, storage);
  const withAudit = addAudit(merged, "sync.guestAdopt", "نُقل تقدّم جلسة الزائر إلى الحساب ودُمج بلا تكرار.", now);
  saveHifzState(accountId, withAudit, storage);
  return withAudit;
}

/** يتحقق أن مفاتيح الآيات في الحالة سليمة (بعد الاستيراد). */
export function sanitizeAyahMap(state: HifzState): HifzState {
  const ayat: Record<string, AyahProgress> = {};
  for (const [key, value] of Object.entries(state.ayat)) {
    if (!parseAyahKey(key) || !value || typeof value !== "object") continue;
    ayat[key] = value;
  }
  return { ...state, ayat };
}

void recordAttempt;
