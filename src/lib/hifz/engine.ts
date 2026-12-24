/*
 * محرك نظام حفظ القرآن الجديد (ثمار) — دوال نقية بلا واجهة ولا شبكة.
 * يشمل: الخطط، جدولة المراجعة، معيار الإتقان (حد الأخطاء 40% وسقف 5 محاولات)،
 * الآيات الصعبة، المستويات والشارات، الإحصائيات والتقارير، الشهادة، ودمج المزامنة.
 */

import type {
  AttemptInput,
  AyahProgress,
  AyahUnit,
  Certificate,
  ErrorKind,
  HardAyah,
  HifzAttempt,
  HifzAttemptError,
  HifzPlan,
  HifzProfile,
  HifzSettings,
  HifzState,
  JuzTestResult,
  PlanDay,
  PlanKind,
  PlanMode,
  RawError,
  ReviewKind,
  SplitMode,
} from "./types.ts";
import {
  JUZ_COUNT,
  SURAH_COUNT,
  TOTAL_AYAT,
  addDaysKey,
  ayatInSurah,
  dateKey,
  dayOfWeek,
  daysBetweenKeys,
  globalAyahOf,
  juzUnits,
  parseAyahKey,
  splitUnits,
  surahNameOf,
  surahUnits,
  unitsAyahKeys,
  unitsAyatCount,
  wholeQuranUnits,
} from "./quranMeta.ts";

const DAY_MS = 86_400_000;
export const ERROR_THRESHOLD = 0.4;
export const MAX_ATTEMPTS_PER_ITEM = 5;

/* ------------------------------------------------------------------ */
/* أدوات عامة                                                          */
/* ------------------------------------------------------------------ */

export function newId(prefix: string): string {
  const c = globalThis.crypto as Crypto | undefined;
  if (c && typeof c.randomUUID === "function") return `${prefix}-${c.randomUUID().slice(0, 12)}`;
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

export function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}

export function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

export function defaultSettings(now = Date.now()): HifzSettings {
  return {
    reciter: "ar.alafasy",
    speed: 1,
    repeat: 3,
    continuousListen: true,
    autoAdvance: true,
    showText: true,
    dailyTime: "19:00",
    sessionMinutes: 30,
    weekdays: [0, 1, 2, 3, 4, 5, 6],
    notificationsEnabled: false,
    absenceNudge: true,
    companionVoice: true,
    companionMuted: false,
    lastGreetingDate: undefined,
    lastAbsenceNotice: undefined,
    lastReminderSent: undefined,
    lastRead: undefined,
  };
  void now;
}

export function defaultProfile(): HifzProfile {
  return { level: 1, xp: 0, streakDays: 0 };
}

export function defaultState(now = Date.now()): HifzState {
  return {
    version: 2,
    plans: [],
    days: [],
    ayat: {},
    attempts: [],
    errors: [],
    hardAyahs: [],
    sessions: [],
    reviews: [],
    placements: [],
    juzTests: [],
    finalTest: undefined,
    certificates: [],
    badges: [],
    reports: [],
    settings: defaultSettings(now),
    profile: defaultProfile(),
    assistant: { messages: [] },
    audit: [],
    updatedAt: now,
  };
}

export function ayahKeyOf(surah: number, ayah: number): string {
  return `${surah}:${ayah}`;
}

export function addAudit(state: HifzState, action: string, detail: string, now: number): HifzState {
  const audit = [...state.audit, { id: newId("aud"), at: now, action, detail }].slice(-200);
  return { ...state, audit };
}

function unitsSignature(units: AyahUnit[]): string {
  return units.map((u) => `${u.surah}:${u.from}-${u.to}`).join("|");
}

function chunkFlatAyat(units: AyahUnit[], perChunk: number): AyahUnit[][] {
  const flat: { surah: number; ayah: number }[] = [];
  for (const unit of units) {
    for (let ayah = unit.from; ayah <= unit.to; ayah += 1) flat.push({ surah: unit.surah, ayah });
  }
  const chunks: AyahUnit[][] = [];
  const size = Math.max(1, perChunk);
  for (let at = 0; at < flat.length; at += size) {
    const slice = flat.slice(at, at + size);
    const grouped: AyahUnit[] = [];
    for (const point of slice) {
      const last = grouped[grouped.length - 1];
      if (last && last.surah === point.surah && point.ayah === last.to + 1) last.to = point.ayah;
      else grouped.push({ surah: point.surah, from: point.ayah, to: point.ayah });
    }
    chunks.push(grouped);
  }
  return chunks;
}

function nextStudyDate(afterKey: string | null, studyDays: number[], startKey: string): string {
  const allowed = studyDays.length ? new Set(studyDays) : null;
  let key = afterKey ?? startKey;
  if (afterKey) key = addDaysKey(key, 1);
  for (let guard = 0; guard < 400; guard += 1) {
    if (!allowed || allowed.has(dayOfWeek(key))) return key;
    key = addDaysKey(key, 1);
  }
  return key;
}

/* ------------------------------------------------------------------ */
/* إنشاء الخطط                                                         */
/* ------------------------------------------------------------------ */

export type CreatePlanInput = {
  kind: PlanKind;
  mode?: PlanMode;
  name?: string;
  startDate?: string;
  days?: number;
  targetDate?: string;
  dailyAyahs?: number;
  dailyMinutes?: number;
  sessionsPerDay?: number;
  splitMode?: SplitMode;
  surah?: number;
  fromAyah?: number;
  toAyah?: number;
  juz?: number;
  surahs?: number[];
  sessionTime?: string;
  reciter?: string;
  speed?: number;
  repeat?: number;
  continuousListen?: boolean;
  autoAdvance?: boolean;
  showText?: boolean;
  includeReview?: boolean;
  level?: number;
  studyDays?: number[];
  pagesPerDay?: number;
  pageRows?: number[][][];
};

const PER_AYAH_MINUTES = [4, 3.5, 3, 2.5, 2, 1.8];

/** المقدار اليومي المقترح للخطة الذكية بحسب المستوى والوقت المتاح. */
export function smartDailyAmount(level: number, minutes: number): number {
  const perAyah = PER_AYAH_MINUTES[clamp(Math.round(level), 1, 6) - 1];
  return Math.max(1, Math.floor((Math.max(10, minutes) * 0.65) / perAyah));
}

function contiguousUnitsFromKeys(keys: string[]): AyahUnit[] {
  const parsed = keys
    .map(parseAyahKey)
    .filter((item): item is { surah: number; ayah: number } => Boolean(item))
    .sort((a, b) => globalAyahOf(a.surah, a.ayah) - globalAyahOf(b.surah, b.ayah));
  const units: AyahUnit[] = [];
  for (const point of parsed) {
    const last = units[units.length - 1];
    if (last && last.surah === point.surah && point.ayah <= last.to + 1) last.to = Math.max(last.to, point.ayah);
    else units.push({ surah: point.surah, from: point.ayah, to: point.ayah });
  }
  return units;
}

function pageChunks(scope: AyahUnit[], pageRows: number[][][], pagesPerDay: number): AyahUnit[][] {
  const allowed = new Set(unitsAyahKeys(scope));
  const pages: number[][][] = [];
  for (const rows of pageRows) {
    const inside: number[][] = [];
    for (const row of rows) {
      if (allowed.has(`${row[0]}:${row[1]}`)) inside.push(row);
    }
    if (inside.length) pages.push(inside);
  }
  if (!pages.length) return [];
  const per = Math.max(1, Math.round(pagesPerDay));
  const chunks: AyahUnit[][] = [];
  for (let at = 0; at < pages.length; at += per) {
    const rows = pages.slice(at, at + per).flat();
    const grouped: AyahUnit[] = [];
    for (const [surah, ayah] of rows) {
      const last = grouped[grouped.length - 1];
      if (last && last.surah === surah && ayah === last.to + 1) last.to = ayah;
      else grouped.push({ surah, from: ayah, to: ayah });
    }
    if (grouped.length) chunks.push(grouped);
  }
  return chunks;
}

export function createPlan(
  state: HifzState,
  input: CreatePlanInput,
  now = Date.now(),
): { state: HifzState; plan: HifzPlan; goalMet?: boolean } {
  const mode: PlanMode = input.mode ?? "smart";
  const startDate = input.startDate ?? dateKey(now);
  const level = clamp(input.level ?? state.profile.level ?? 1, 1, 6);
  const minutes = clamp(Math.round(input.dailyMinutes ?? state.settings.sessionMinutes ?? 30), 5, 240);
  const sessionsPerDay = clamp(Math.round(input.sessionsPerDay ?? 1), 1, 4);
  const studyDays = input.studyDays ?? state.settings.weekdays ?? [0, 1, 2, 3, 4, 5, 6];
  const kind = input.kind;

  let scope: AyahUnit[] = [];
  let revisionOnly = false;
  let revisionKind = false;

  if (kind === "surah") {
    const surah = clamp(Math.round(input.surah ?? 1), 1, SURAH_COUNT);
    scope = surahUnits(surah, input.fromAyah ?? 1, input.toAyah ?? ayatInSurah(surah));
  } else if (kind === "group") {
    const list = Array.from(new Set((input.surahs ?? []).map((s) => clamp(Math.round(s), 1, SURAH_COUNT)))).sort((a, b) => a - b);
    if (!list.length) throw new Error("اختر سورة واحدة على الأقل لمجموعة السور.");
    scope = list.flatMap((surah) => surahUnits(surah));
  } else if (kind === "juz") {
    scope = juzUnits(clamp(Math.round(input.juz ?? 1), 1, JUZ_COUNT));
  } else if (kind === "revision") {
    const keys = Object.values(state.ayat)
      .filter((a) => a.status === "memorized" || a.status === "mastered" || a.status === "needs-review")
      .map((a) => `${a.surah}:${a.ayah}`);
    if (!keys.length) throw new Error("لا يوجد حفظ بعد لبناء خطة مراجعة. ابدأ بحفظ آيات أولًا.");
    scope = contiguousUnitsFromKeys(keys);
    revisionOnly = true;
    revisionKind = true;
  } else if (kind === "intensive-hard") {
    const hard = state.hardAyahs.filter((h) => !h.mastered);
    const keys = hard.length
      ? hard.map((h) => `${h.surah}:${h.ayah}`)
      : Object.values(state.ayat)
          .filter((a) => a.needsReview || (a.status === "needs-review" && !a.masteredAt))
          .map((a) => `${a.surah}:${a.ayah}`);
    if (!keys.length) throw new Error("لا توجد آيات صعبة أو تحتاج إلى مراجعة مكثفة الآن.");
    scope = contiguousUnitsFromKeys(keys);
    revisionOnly = true;
  } else {
    scope = wholeQuranUnits();
    revisionKind = false;
  }

  const totalAyat = unitsAyatCount(scope);
  if (!totalAyat) throw new Error("نطاق الخطة فارغ.");

  const capacity = smartDailyAmount(level, minutes);
  let days = Math.max(1, Math.round(input.days ?? 0));
  let targetDate = input.targetDate;
  if (targetDate) {
    const diff = daysBetweenKeys(startDate, targetDate);
    if (diff < 0) throw new Error("التاريخ المستهدف قبل تاريخ البدء.");
    days = diff + 1;
  }

  let dailyAyahs = Math.max(0, Math.round(input.dailyAyahs ?? 0));
  if (kind === "deadline") {
    if (!targetDate && !input.days) days = 365;
    dailyAyahs = input.dailyAyahs && mode === "manual" ? dailyAyahs : Math.max(capacity, Math.ceil(totalAyat / Math.max(1, days)));
  } else if (kind === "full-quran") {
    if (input.days || targetDate) {
      days = Math.max(1, days);
      dailyAyahs = input.dailyAyahs && mode === "manual" ? dailyAyahs : Math.max(1, Math.ceil(totalAyat / days));
    } else {
      dailyAyahs = dailyAyahs || (mode === "smart" ? capacity : Math.ceil(totalAyat / 365));
      days = Math.ceil(totalAyat / dailyAyahs);
    }
  } else if (kind === "revision") {
    if (input.days || targetDate) days = Math.max(1, days);
    else days = Math.max(1, input.days ?? Math.ceil(totalAyat / Math.max(1, dailyAyahs || Math.max(3, Math.floor(minutes / 1.5)))));
    dailyAyahs = input.dailyAyahs || Math.max(3, Math.floor(minutes / 1.5));
    if (mode === "smart" && (input.days || targetDate)) dailyAyahs = Math.max(dailyAyahs, Math.ceil(totalAyat / days));
  } else if (kind === "intensive-hard") {
    dailyAyahs = input.dailyAyahs || Math.max(1, Math.min(totalAyat, Math.floor(minutes / 3)));
  } else if (kind === "ayahs-per-day") {
    dailyAyahs = dailyAyahs || capacity;
  } else {
    // سورة أو جزء
    if (input.days || targetDate) dailyAyahs = Math.ceil(totalAyat / Math.max(1, days));
    dailyAyahs = dailyAyahs || capacity;
  }
  dailyAyahs = Math.max(1, Math.min(totalAyat, dailyAyahs));

  let splitMode: SplitMode = input.splitMode ?? "single";
  let chunks: AyahUnit[][] = [];
  const explicitDays =
    (kind === "deadline" ||
      ((kind === "full-quran" || kind === "surah" || kind === "juz") && (input.days || targetDate))) &&
    !(mode === "manual" && input.dailyAyahs);
  if ((splitMode === "page" || splitMode === "multi-page") && input.pageRows?.length) {
    const pagesPerDay = splitMode === "multi-page" ? Math.max(2, input.pagesPerDay ?? 2) : 1;
    chunks = pageChunks(scope, input.pageRows, pagesPerDay);
  }
  if (!chunks.length && explicitDays && splitMode !== "ayah") {
    chunks = splitUnits(scope, Math.max(1, days));
    dailyAyahs = Math.max(1, Math.ceil(totalAyat / Math.max(1, chunks.length)));
  }
  if (!chunks.length) {
    if (splitMode === "ayah") chunks = chunkFlatAyat(scope, 1);
    else chunks = chunkFlatAyat(scope, dailyAyahs);
  }
  if (!chunks.length) throw new Error("تعذّر تقسيم الخطة إلى أيام.");
  days = chunks.length;
  if (!splitMode || splitMode === "ayah" || splitMode === "page" || splitMode === "multi-page") {
    // نُبقي النمط كما اختاره المستخدم
  } else if (sessionsPerDay > 1) {
    splitMode = "group";
  }

  const planId = newId("plan");
  const idBase = Date.now().toString(36);
  let dayDate = startDate;
  const dayRows: PlanDay[] = chunks.map((units, index) => {
    if (index === 0) {
      // يوم البدء يبدأ في تاريخه المختار دائمًا (اليوم أو غدًا) حتى لو لم يكن ضمن أيام الدراسة.
      dayDate = startDate;
    } else {
      dayDate = nextStudyDate(dayDate, studyDays, startDate);
    }
    return {
      id: `${planId}:d${index}`,
      planId,
      date: dayDate,
      dayIndex: index,
      newUnits: units,
      targetNew: unitsAyatCount(units),
      status: "pending",
      stepsDone: [],
      sessionSplits: sessionsPerDay,
    };
  });
  const lastDate = dayRows[dayRows.length - 1]?.date ?? startDate;

  const name =
    input.name?.trim() ||
    (kind === "surah"
      ? `سورة ${surahNameOf(clamp(Math.round(input.surah ?? 1), 1, SURAH_COUNT))}`
      : kind === "group"
        ? `مجموعة سور (${(input.surahs ?? []).length})`
        : kind === "juz"
        ? `الجزء ${clamp(Math.round(input.juz ?? 1), 1, JUZ_COUNT)}`
        : kind === "deadline"
          ? "خطة الختم في موعد محدد"
          : kind === "ayahs-per-day"
            ? `خطة ${dailyAyahs} آية يوميًا`
            : kind === "full-quran"
              ? "ختم القرآن كاملًا"
              : kind === "revision"
                ? "خطة مراجعة المحفوظ"
                : "خطة مكثفة للآيات الصعبة");

  const plan: HifzPlan = {
    id: planId,
    name,
    kind,
    mode,
    createdAt: now,
    updatedAt: now,
    status: "active",
    startDate,
    targetDate: targetDate ?? lastDate,
    days,
    dailyAyahs,
    dailyMinutes: minutes,
    sessionsPerDay,
    splitMode,
    surah: input.surah,
    fromAyah: input.fromAyah,
    toAyah: input.toAyah,
    juz: input.juz,
    surahs: kind === "group" ? input.surahs : undefined,
    studyDays: studyDays.slice().sort((a, b) => a - b),
    sessionTime: input.sessionTime ?? state.settings.dailyTime ?? "19:00",
    reciter: input.reciter ?? state.settings.reciter,
    speed: input.speed ?? state.settings.speed,
    repeat: input.repeat ?? state.settings.repeat,
    continuousListen: input.continuousListen ?? state.settings.continuousListen,
    autoAdvance: input.autoAdvance ?? state.settings.autoAdvance,
    showText: input.showText ?? state.settings.showText,
    includeReview: input.includeReview ?? true,
    revisionOnly: revisionOnly || kind === "intensive-hard",
    totalAyat,
    targetAyat: totalAyat,
    levelAtCreate: level,
  };

  let next: HifzState = {
    ...state,
    plans: [...state.plans, plan],
    days: [...state.days, ...dayRows],
    updatedAt: now,
  };
  next = addAudit(next, "plan.create", `أُنشئت خطة «${name}» (${totalAyat} آية، ${days} يومًا)`, now);
  next = evaluateBadges(next, now).state;
  void idBase;
  void revisionKind;
  return { state: next, plan, goalMet: Math.ceil(totalAyat / dailyAyahs) <= days + 1 };
}

export function planDays(state: HifzState, planId: string): PlanDay[] {
  return state.days.filter((day) => day.planId === planId).sort((a, b) => a.dayIndex - b.dayIndex);
}

export function planAyatKeys(state: HifzState, planId: string): string[] {
  const seen = new Set<string>();
  for (const day of state.days) {
    if (day.planId !== planId) continue;
    for (const key of unitsAyahKeys(day.newUnits)) seen.add(key);
  }
  return [...seen];
}

export function planProgress(state: HifzState, planId: string): { total: number; completed: number; inProgress: number; percent: number } {
  const keys = planAyatKeys(state, planId);
  let completed = 0;
  let inProgress = 0;
  for (const key of keys) {
    const m = state.ayat[key];
    if (!m) continue;
    if (m.status === "memorized" || m.status === "mastered") completed += 1;
    else if (m.status !== "new") inProgress += 1;
  }
  return { total: keys.length, completed, inProgress, percent: keys.length ? Math.round((completed / keys.length) * 100) : 0 };
}

export function pausePlan(state: HifzState, planId: string, paused: boolean, now = Date.now()): HifzState {
  const plan = state.plans.find((p) => p.id === planId);
  if (!plan) return state;
  let next: HifzState = {
    ...state,
    plans: state.plans.map((p) =>
      p.id === planId
        ? { ...p, status: paused ? ("paused" as const) : ("active" as const), pausedAt: paused ? now : undefined, updatedAt: now }
        : p,
    ),
    updatedAt: now,
  };
  next = addAudit(next, paused ? "plan.pause" : "plan.resume", `${paused ? "أُوقفت" : "استُئنفت"} الخطة «${plan.name}» دون فقدان التقدم`, now);
  return next;
}

export type UpdatePlanPatch = {
  name?: string;
  dailyAyahs?: number;
  dailyMinutes?: number;
  sessionsPerDay?: number;
  targetDate?: string;
  splitMode?: SplitMode;
  reciter?: string;
  speed?: number;
  repeat?: number;
  continuousListen?: boolean;
  autoAdvance?: boolean;
  showText?: boolean;
  includeReview?: boolean;
  studyDays?: number[];
  sessionTime?: string;
};

export function updatePlan(state: HifzState, planId: string, patch: UpdatePlanPatch, now = Date.now()): HifzState {
  const plan = state.plans.find((p) => p.id === planId);
  if (!plan) return state;
  const studyDays = patch.studyDays ?? plan.studyDays ?? state.settings.weekdays ?? [0, 1, 2, 3, 4, 5, 6];
  const oldDays = planDays(state, planId);
  const doneDays = oldDays.filter((day) => day.status === "done");
  const pendingAyat = oldDays.filter((day) => day.status !== "done").flatMap((day) => unitsAyahKeys(day.newUnits));
  const plannedTotal = planAyatKeys(state, planId).length;
  const sessionsPerDay = clamp(Math.round(patch.sessionsPerDay ?? plan.sessionsPerDay), 1, 4);
  const minutes = clamp(Math.round(patch.dailyMinutes ?? plan.dailyMinutes), 5, 240);
  const remainingUnits = contiguousUnitsFromKeys(pendingAyat);
  const totalRemaining = unitsAyatCount(remainingUnits);
  const todayKey = dateKey(now);
  // خطة لم تبدأ بعد (بدء غدًا) تُعاد جدولتها من تاريخ بدايتها لا من اليوم.
  const baseStart = plan.startDate && plan.startDate > todayKey && doneDays.length === 0 ? plan.startDate : todayKey;

  let dailyAyahs = clamp(Math.round(patch.dailyAyahs ?? plan.dailyAyahs), 1, Math.max(1, plannedTotal));
  const targetDate = patch.targetDate;
  if (targetDate && totalRemaining > 0) {
    const diff = daysBetweenKeys(baseStart, targetDate);
    if (diff < 0) throw new Error("التاريخ المستهدف قبل تاريخ البدء.");
    if (patch.dailyAyahs === undefined) {
      dailyAyahs = clamp(Math.ceil(totalRemaining / Math.max(1, diff + 1)), 1, Math.max(1, plannedTotal));
    }
  }
  const chunks = remainingUnits.length ? chunkFlatAyat(remainingUnits, dailyAyahs) : [];

  let cursor: string | null = null;
  const rebuilt: PlanDay[] = chunks.map((units, index) => {
    // أول يوم في خطة لم يبدأ بعد يبقى في تاريخ بدايتها المختار (مثل البدء غدًا).
    cursor = index === 0 && doneDays.length === 0 ? baseStart : nextStudyDate(cursor, studyDays, baseStart);
    const planDayIndex = doneDays.length + index;
    return {
      id: `${planId}:r${index}-${now.toString(36)}`,
      planId,
      date: cursor,
      dayIndex: planDayIndex,
      newUnits: units,
      targetNew: unitsAyatCount(units),
      status: "pending",
      stepsDone: [],
      sessionSplits: sessionsPerDay,
    };
  });

  const finalDate = rebuilt[rebuilt.length - 1]?.date ?? doneDays[doneDays.length - 1]?.date ?? targetDate ?? todayKey;
  const nextPlan: HifzPlan = {
    ...plan,
    name: patch.name?.trim() || plan.name,
    dailyAyahs,
    dailyMinutes: minutes,
    sessionsPerDay,
    splitMode: patch.splitMode ?? plan.splitMode,
    targetDate: targetDate ?? finalDate,
    days: doneDays.length + rebuilt.length,
    reciter: patch.reciter ?? plan.reciter,
    speed: patch.speed ?? plan.speed,
    repeat: patch.repeat ?? plan.repeat,
    continuousListen: patch.continuousListen ?? plan.continuousListen,
    autoAdvance: patch.autoAdvance ?? plan.autoAdvance,
    showText: patch.showText ?? plan.showText,
    includeReview: patch.includeReview ?? plan.includeReview,
    studyDays: studyDays.slice().sort((a, b) => a - b),
    sessionTime: patch.sessionTime ?? plan.sessionTime ?? state.settings.dailyTime ?? "19:00",
    updatedAt: now,
  };
  let next: HifzState = {
    ...state,
    plans: state.plans.map((p) => (p.id === planId ? nextPlan : p)),
    days: [...state.days.filter((day) => day.planId !== planId), ...doneDays, ...rebuilt],
    updatedAt: now,
  };
  next = addAudit(next, "plan.update", `عُدّلت الخطة «${nextPlan.name}» مع الإبقاء على الأيام المكتملة`, now);
  return next;
}

export type DeletePlanOptions = { deleteProgress?: boolean; deleteHistory?: boolean };

export function deletePlan(state: HifzState, planId: string, options: DeletePlanOptions = {}, now = Date.now()): HifzState {
  const plan = state.plans.find((p) => p.id === planId);
  if (!plan) return state;
  const keys = new Set(planAyatKeys(state, planId));
  const dayIds = new Set(state.days.filter((d) => d.planId === planId).map((d) => d.id));
  let next: HifzState = {
    ...state,
    plans: state.plans.filter((p) => p.id !== planId),
    days: state.days.filter((d) => d.planId !== planId),
    updatedAt: now,
  };
  if (options.deleteProgress) {
    const ayat: Record<string, AyahProgress> = {};
    for (const [key, value] of Object.entries(state.ayat)) {
      if (keys.has(key) && (!value.planId || value.planId === planId)) continue;
      ayat[key] = value;
    }
    next = {
      ...next,
      ayat,
      errors: state.errors.filter((e) => e.planId !== planId),
      hardAyahs: state.hardAyahs.filter((h) => !(h.planId === planId && keys.has(h.key))),
    };
  }
  if (options.deleteHistory) {
    next = {
      ...next,
      attempts: state.attempts.filter((a) => a.planId !== planId && !(a.dayId && dayIds.has(a.dayId))),
      errors: next.errors.filter((e) => e.planId !== planId),
      sessions: state.sessions.filter((s) => s.planId !== planId),
      reviews: state.reviews.filter((r) => r.planId !== planId),
    };
  }
  next = addAudit(next, "plan.delete", `حُذفت الخطة «${plan.name}»${options.deleteProgress ? " مع تقدم الآيات المرتبطة" : " مع الإبقاء على سجل الإنجازات"}`, now);
  return next;
}

/* ------------------------------------------------------------------ */
/* اختبار تحديد المستوى                                                */
/* ------------------------------------------------------------------ */

export type PlacementAnswer = {
  memorizedSelf: string;
  completionCorrect: number;
  completionTotal: number;
  tasmeeCorrect: number;
  tasmeeTotal: number;
  reviewHabit: number; // 0..1
  selfLevel?: number;
};

const MEMORIZED_ESTIMATES: Record<string, { ayat: number; label: string }> = {
  none: { ayat: 0, label: "لم أحفظ شيئًا بعد" },
  little: { ayat: 60, label: "سور قصيرة وآيات متفرقة" },
  one: { ayat: 200, label: "جزء تقريبًا" },
  five: { ayat: 1000, label: "5 أجزاء تقريبًا" },
  ten: { ayat: 2000, label: "10 أجزاء تقريبًا" },
  fifteen: { ayat: 3000, label: "15 جزءًا تقريبًا" },
  twenty: { ayat: 4000, label: "20 جزءًا تقريبًا" },
  all: { ayat: 6236, label: "القرآن كاملًا" },
};

export const PLACEMENT_SELF_OPTIONS = Object.entries(MEMORIZED_ESTIMATES).map(([id, value]) => ({
  id,
  label: value.label,
  ayat: value.ayat,
}));

export function evaluatePlacement(answer: PlacementAnswer, now = Date.now()): import("./types").PlacementResult {
  const memorized = MEMORIZED_ESTIMATES[answer.memorizedSelf] ?? MEMORIZED_ESTIMATES.none;
  const completionScore = answer.completionTotal ? answer.completionCorrect / answer.completionTotal : 0;
  const tasmeeScore = answer.tasmeeTotal ? answer.tasmeeCorrect / answer.tasmeeTotal : 0;
  const reviewHabitScore = clamp(answer.reviewHabit, 0, 1);
  const memorizedScore = clamp(memorized.ayat / 1000, 0, 1) * 0.35;
  const quizScore = completionScore * 0.25 + tasmeeScore * 0.25 + reviewHabitScore * 0.15;
  const score = Math.round(clamp(memorizedScore + quizScore, 0, 1) * 100);
  let level = 1;
  if (memorized.ayat >= 6236 && completionScore >= 0.8 && tasmeeScore >= 0.8) level = 6;
  else if (memorized.ayat >= 2500 && completionScore >= 0.75 && tasmeeScore >= 0.75) level = 5;
  else if (memorized.ayat >= 1000 && completionScore >= 0.65 && tasmeeScore >= 0.6) level = 4;
  else if (memorized.ayat >= 200 && completionScore >= 0.5 && tasmeeScore >= 0.5) level = 3;
  else if (memorized.ayat >= 40 && (completionScore >= 0.35 || tasmeeScore >= 0.35)) level = 2;
  const weakAreas: string[] = [];
  if (completionScore < 0.5) weakAreas.push("إكمال الآيات");
  if (tasmeeScore < 0.5) weakAreas.push("التسميع غيبًا");
  if (reviewHabitScore < 0.5) weakAreas.push("انتظام المراجعة");
  if (memorized.ayat === 0) weakAreas.push("الحفظ الجديد");
  const recommendedDailyAyahs = smartDailyAmount(level, 30);
  return {
    id: newId("place"),
    at: now,
    score,
    level,
    memorizedSelf: answer.memorizedSelf,
    completionScore: round2(completionScore),
    tasmeeScore: round2(tasmeeScore),
    reviewHabitScore: round2(reviewHabitScore),
    weakAreas,
    recommendedDailyAyahs,
  };
}

/** هل حان موعد إعادة التقييم الدوري؟ (كل 30 يومًا أو بعد 20 جلسة تسميع). */
export function shouldReevaluate(state: HifzState, now = Date.now()): boolean {
  const last = state.placements[state.placements.length - 1];
  if (!last) return false;
  if (now - last.at > 30 * DAY_MS) return true;
  const since = state.attempts.filter((a) => a.at > last.at).length;
  return since >= 20;
}

/* ------------------------------------------------------------------ */
/* التسميع ومعيار الإتقان                                              */
/* ------------------------------------------------------------------ */

export function computeErrorRate(errors: RawError[], wordCount: number): number {
  const unique = new Set<string>();
  for (const error of errors) {
    if (!error.certain || error.kind === "uncertain") continue;
    unique.add(`${error.surah}:${error.ayah}:${error.word ?? 0}:${error.expected}:${error.kind}`);
  }
  const words = Math.max(1, wordCount);
  return clamp(unique.size / words, 0, 1);
}

export function uniqueCertainErrors(errors: RawError[]): RawError[] {
  const map = new Map<string, RawError>();
  for (const error of errors) {
    if (!error.certain || error.kind === "uncertain") continue;
    const key = `${error.surah}:${error.ayah}:${error.word ?? 0}:${error.expected}:${error.kind}`;
    if (!map.has(key)) map.set(key, error);
  }
  return [...map.values()];
}

/** جدولة المراجعة: تعتمد على الصعوبة والأخطاء والنجاحات والثبات. */
export function nextIntervalDays(progress: Pick<AyahProgress, "intervalDays" | "ease" | "stability" | "difficulty">, passed: boolean): number {
  if (!passed) return 1;
  const base = Math.max(1, progress.intervalDays || 1);
  const growth = 1.45 + (progress.ease - 2) * 0.35 + Math.min(0.6, (progress.stability || 0) * 0.12);
  const hardFactor = progress.difficulty > 0.6 ? 0.6 : progress.difficulty > 0.35 ? 0.8 : 1;
  return clamp(Math.round(base * growth * hardFactor), 1, 180);
}

export function attemptNumberFor(state: HifzState, input: { units: AyahUnit[]; kind: string; dayId?: string }, now: number): number {
  const signature = unitsSignature(input.units);
  const dayStart = input.dayId
    ? undefined
    : now - 24 * 60 * 60 * 1000;
  return (
    state.attempts.filter(
      (a) =>
        a.kind === input.kind &&
        unitsSignature(a.units) === signature &&
        (input.dayId ? a.dayId === input.dayId : a.at >= (dayStart as number)),
    ).length + 1
  );
}

function ensureProgress(state: HifzState, surah: number, ayah: number, planId: string | undefined, now: number): AyahProgress {
  const key = ayahKeyOf(surah, ayah);
  const existing = state.ayat[key];
  if (existing) return existing;
  return {
    key,
    surah,
    ayah,
    status: "new",
    attempts: 0,
    successCount: 0,
    failCount: 0,
    consecutiveSuccess: 0,
    consecutiveFail: 0,
    intervalDays: 1,
    ease: 2.4,
    stability: 0,
    difficulty: 0.2,
    planId,
    needsReview: false,
    hard: false,
    reviewCount: 0,
    introducedAt: now,
  };
}

function addOrUpdateHard(
  state: HifzState,
  surah: number,
  ayah: number,
  planId: string | undefined,
  reason: string,
  errorRate: number,
  failed: boolean,
  now: number,
): HardAyah[] {
  const key = ayahKeyOf(surah, ayah);
  const existing = state.hardAyahs.find((h) => h.key === key);
  if (failed) {
    if (existing) {
      return state.hardAyahs.map((h) =>
        h.key === key
          ? {
              ...h,
              attempts: h.attempts + 1,
              failCount: h.failCount + 1,
              lastErrorRate: round2(errorRate),
              firstErrorRate: h.firstErrorRate ?? round2(errorRate),
              bestErrorRate: h.bestErrorRate === undefined ? round2(errorRate) : Math.min(h.bestErrorRate, round2(errorRate)),
              mastered: false,
              masteredAt: undefined,
              history: [...h.history, { at: now, errorRate: round2(errorRate) }].slice(-12),
            }
          : h,
      );
    }
    return [
      ...state.hardAyahs,
      {
        key,
        surah,
        ayah,
        source: "auto",
        reason,
        addedAt: now,
        planId,
        attempts: 1,
        successes: 0,
        failCount: 1,
        firstErrorRate: round2(errorRate),
        lastErrorRate: round2(errorRate),
        bestErrorRate: round2(errorRate),
        mastered: false,
        history: [{ at: now, errorRate: round2(errorRate) }],
      },
    ];
  }
  if (!existing) return state.hardAyahs;
  const successes = existing.successes + 1;
  const mastered = !existing.mastered && successes >= 3;
  return state.hardAyahs.map((h) =>
    h.key === key
      ? {
          ...h,
          attempts: h.attempts + 1,
          successes,
          lastErrorRate: round2(errorRate),
          bestErrorRate: h.bestErrorRate === undefined ? round2(errorRate) : Math.min(h.bestErrorRate, round2(errorRate)),
          mastered: h.mastered || mastered,
          masteredAt: h.masteredAt ?? (mastered ? now : undefined),
          history: [...h.history, { at: now, errorRate: round2(errorRate) }].slice(-12),
        }
      : h,
  );
}

export function recordAttempt(state: HifzState, input: AttemptInput, now = Date.now()): HifzState {
  const uniqueErrors = uniqueCertainErrors(input.errors);
  const wordCount = Math.max(1, input.wordCount);
  const errorRate = computeErrorRate(input.errors, wordCount);
  const passed = errorRate <= ERROR_THRESHOLD;
  const attemptNumber = attemptNumberFor(state, input, now);
  const unitsFinal = input.units.length ? input.units : [];
  const keys = unitsAyahKeys(unitsFinal);
  const affectMastery = input.affectMastery !== false;
  const attemptId = newId("att");

  let masteredAll = affectMastery && uniqueErrors.length === 0;
  let needsReviewAny = !passed;

  const ayat: Record<string, AyahProgress> = { ...state.ayat };
  let hardAyahs = state.hardAyahs.slice();
  let errorsLog = state.errors.slice();
  const resolved = new Set((input.resolvedWords ?? []).filter(Boolean));
  const errorKeysThisAttempt = new Set(uniqueErrors.map((e) => `${e.surah}:${e.ayah}`));

  if (affectMastery) {
    for (const key of keys) {
      const parsed = parseAyahKey(key);
      if (!parsed) continue;
      const { surah, ayah } = parsed;
      const prev = ensureProgress(state, surah, ayah, input.planId, now);
      const ayahErrors = uniqueErrors.filter((e) => e.surah === surah && e.ayah === ayah);
      const ayahFailed = ayahErrors.length > 0;
      const zeroErrorMastery = !ayahFailed && (attemptNumber >= 2 || prev.status === "mastered" || prev.status === "memorized");
      const atFiveWithErrors = attemptNumber >= MAX_ATTEMPTS_PER_ITEM && ayahErrors.length > 0;
      let nextProgress: AyahProgress = {
        ...prev,
        attempts: prev.attempts + 1,
        lastAttemptAt: now,
        lastAccuracy: round2(input.accuracy),
        bestAccuracy: Math.max(prev.bestAccuracy ?? 0, round2(input.accuracy)),
        firstAccuracy: prev.firstAccuracy ?? round2(input.accuracy),
        introducedAt: prev.introducedAt ?? now,
        planId: prev.planId ?? input.planId,
      };

      if (!ayahFailed) {
        nextProgress = {
          ...nextProgress,
          status: zeroErrorMastery && passed ? "mastered" : "memorized",
          successCount: prev.successCount + 1,
          consecutiveSuccess: prev.consecutiveSuccess + 1,
          consecutiveFail: 0,
          ease: Math.min(3, prev.ease + 0.06),
          stability: Math.min(6, prev.stability + 1),
          difficulty: Math.max(0, prev.difficulty * 0.85 + errorRate * 0.3),
          masteredAt: zeroErrorMastery && passed ? prev.masteredAt ?? now : prev.masteredAt,
          needsReview: atFiveWithErrors ? true : false,
          hard: false,
        };
        nextProgress.intervalDays = nextIntervalDays({ ...nextProgress, intervalDays: prev.intervalDays }, passed);
        nextProgress.reviewAt = now + nextProgress.intervalDays * DAY_MS;
        nextProgress.lastReviewedAt = now;
        nextProgress.reviewCount = prev.reviewCount + 1;
        if (nextProgress.status === "mastered") masteredAll = masteredAll && true;
        hardAyahs = addOrUpdateHard({ ...state, hardAyahs }, surah, ayah, input.planId, "", errorRate, false, now);
      } else {
        const needsReview = true;
        needsReviewAny = true;
        masteredAll = false;
        nextProgress = {
          ...nextProgress,
          status: needsReview ? "needs-review" : "learning",
          failCount: prev.failCount + 1,
          consecutiveFail: prev.consecutiveFail + 1,
          consecutiveSuccess: 0,
          ease: Math.max(1.3, prev.ease - 0.2),
          stability: 0,
          difficulty: Math.min(1, prev.difficulty + 0.18 + errorRate * 0.3),
          intervalDays: 1,
          reviewAt: now + DAY_MS,
          masteredAt: undefined,
          needsReview: true,
          hard: true,
        };
        hardAyahs = addOrUpdateHard({ ...state, hardAyahs }, surah, ayah, input.planId, "أخطاء في التسميع", errorRate, true, now);
      }
      ayat[key] = nextProgress;
    }
  }

  // سجل الأخطاء: لا يتكرر الخطأ نفسه كسجل جديد بلا مبرر؛ يزيد عدد الإعادات.
  for (const error of uniqueErrors) {
    const existing = errorsLog.find(
      (e) => !e.resolved && e.surah === error.surah && e.ayah === error.ayah && e.expected === error.expected && e.kind === error.kind,
    );
    if (existing) {
      errorsLog = errorsLog.map((e) => (e.id === existing.id ? { ...e, retries: e.retries + (input.affectMastery ? 1 : 0), spoken: error.spoken ?? e.spoken, at: now } : e));
    } else {
      const nextError: HifzAttemptError = {
        id: newId("err"),
        at: now,
        surah: error.surah,
        ayah: error.ayah,
        word: error.word,
        expected: error.expected,
        spoken: error.spoken,
        kind: error.kind,
        certain: error.certain,
        attemptId,
        planId: input.planId,
        resolved: false,
        retries: 0,
      };
      errorsLog = [...errorsLog, nextError];
    }
  }
  // الكلمات التي أُعيدت بنجاح تُغلق أخطاءها
  errorsLog = errorsLog.map((e) => {
    if (e.resolved) return e;
    const key = `${e.surah}:${e.ayah}`;
    const cleanAyah = affectMastery && !errorKeysThisAttempt.has(key) && keys.includes(key);
    if (resolved.has(e.expected) || cleanAyah) return { ...e, resolved: true };
    return e;
  });

  const attempt: HifzAttempt = {
    id: attemptId,
    at: now,
    method: input.method,
    kind: input.kind,
    planId: input.planId,
    dayId: input.dayId,
    units: unitsFinal,
    ayatCount: input.ayatCount ?? keys.length,
    wordCount,
    errorCount: uniqueErrors.length,
    errorRate: round2(errorRate),
    accuracy: round2(clamp(input.accuracy, 0, 1)),
    passed,
    mastered: masteredAll,
    needsReview: needsReviewAny,
    attemptNumber,
    durationSec: Math.max(0, Math.round(input.durationSec ?? 0)),
    errors: uniqueErrors.map((e) => ({ ...e, kind: e.kind as ErrorKind })),
    resolvedWords: [...resolved],
    transcript: input.transcript ? input.transcript.slice(0, 2000) : undefined,
    juz: input.juz,
    testId: input.testId,
  };

  // تحديث اليوم المرتبط إن اكتملت آياته الجديدة
  let days = state.days;
  let dayCompleted = false;
  if (input.dayId) {
    days = state.days.map((day) => {
      if (day.id !== input.dayId) return day;
      const dayKeys = unitsAyahKeys(day.newUnits);
      const done = dayKeys.every((key) => {
        const status = ayat[key]?.status;
        return status === "memorized" || status === "mastered";
      });
      if (done && day.status !== "done") dayCompleted = true;
      return done
        ? { ...day, status: "done" as const, completedAt: day.completedAt ?? now }
        : { ...day, status: (day.stepsDone.length || dayKeys.some((k) => ayat[k] && ayat[k].status !== "new") ? "partial" : "pending") as PlanDay["status"] };
    });
  }

  // سجل المراجعات
  let reviews = state.reviews;
  if (input.reviewKind) {
    reviews = [
      ...reviews,
      {
        id: newId("rev"),
        at: now,
        kind: input.reviewKind,
        items: keys,
        passed,
        attemptId,
        planId: input.planId,
      },
    ].slice(-2000);
  }

  let next: HifzState = {
    ...state,
    ayat,
    hardAyahs,
    errors: errorsLog.slice(-800),
    attempts: [...state.attempts, attempt].slice(-1500),
    days,
    reviews,
    updatedAt: now,
  };

  next = touchActivity(next, now);
  next = {
    ...next,
    profile: {
      ...next.profile,
      xp: next.profile.xp + (passed ? (masteredAll ? 15 : 8) : 2),
      lastDailyReviewAt: input.reviewKind === "daily" || input.reviewKind === "smart" ? now : next.profile.lastDailyReviewAt,
      lastWeeklyReviewAt: input.reviewKind === "weekly" ? now : next.profile.lastWeeklyReviewAt,
    },
  };

  if (dayCompleted) {
    next = addAudit(next, "plan.dayDone", `اكتمل حفظ مقرر اليوم`, now);
  }
  next = refreshLevel(next, now);
  next = evaluateBadges(next, now).state;

  // تكريم إتمام القرآن عند اكتمال الحفظ
  const allDone = countMemorized(next) >= TOTAL_AYAT;
  if (allDone && !next.profile.completionHonoredAt) {
    next = {
      ...next,
      profile: { ...next.profile, completionHonoredAt: now },
    };
    next = addAudit(next, "quran.complete", "أتمّ المستخدم حفظ القرآن كاملًا — مبارك!", now);
  }
  return next;
}

function touchActivity(state: HifzState, now: number): HifzState {
  const today = dateKey(now);
  const last = state.profile.lastActiveDate;
  let streak = state.profile.streakDays || 0;
  if (last !== today) {
    if (!last) streak = 1;
    else {
      const gap = daysBetweenKeys(last, today);
      streak = gap === 1 ? streak + 1 : gap <= 0 ? Math.max(1, streak) : 1;
    }
  } else if (streak <= 0) streak = 1;
  return {
    ...state,
    profile: { ...state.profile, lastActiveDate: today, streakDays: streak },
  };
}

export function addStudyTime(
  state: HifzState,
  input: { date?: string; planId?: string; dayId?: string; seconds: number; steps?: string[]; newAyat?: number; reviewAyat?: number },
  now = Date.now(),
): HifzState {
  const seconds = Math.max(0, Math.round(input.seconds));
  if (!seconds) return state;
  const date = input.date ?? dateKey(now);
  const existing = state.sessions.find((s) => s.date === date && s.planId === (input.planId ?? undefined) && (!input.dayId || s.dayId === input.dayId));
  let sessions;
  if (existing) {
    sessions = state.sessions.map((s) =>
      s.id === existing.id
        ? {
            ...s,
            durationSec: s.durationSec + seconds,
            endedAt: now,
            steps: Array.from(new Set([...s.steps, ...(input.steps ?? [])])),
            newAyat: s.newAyat + (input.newAyat ?? 0),
            reviewAyat: s.reviewAyat + (input.reviewAyat ?? 0),
          }
        : s,
    );
  } else {
    sessions = [
      ...state.sessions,
      {
        id: newId("sess"),
        date,
        startedAt: now - seconds * 1000,
        endedAt: now,
        durationSec: seconds,
        planId: input.planId,
        dayId: input.dayId,
        steps: input.steps ?? [],
        newAyat: input.newAyat ?? 0,
        reviewAyat: input.reviewAyat ?? 0,
        method: "session" as const,
      },
    ];
  }
  let next: HifzState = { ...state, sessions: sessions.slice(-3000), updatedAt: now };
  next = touchActivity(next, now);
  next = refreshLevel(next, now);
  return next;
}

export function markDayStep(state: HifzState, dayId: string, stepKey: string, now = Date.now()): HifzState {
  const day = state.days.find((d) => d.id === dayId);
  if (!day) return state;
  if (day.stepsDone.includes(stepKey)) return state;
  return {
    ...state,
    days: state.days.map((d) =>
      d.id === dayId
        ? { ...d, stepsDone: [...d.stepsDone, stepKey], status: d.status === "pending" ? "partial" : d.status }
        : d,
    ),
    updatedAt: now,
  };
}

/* ------------------------------------------------------------------ */
/* الآيات الصعبة                                                       */
/* ------------------------------------------------------------------ */

export function addHardAyah(state: HifzState, surah: number, ayah: number, options: { source?: "auto" | "user"; planId?: string; reason?: string } = {}, now = Date.now()): HifzState {
  const key = ayahKeyOf(surah, ayah);
  if (state.hardAyahs.some((h) => h.key === key)) return state;
  const entry: HardAyah = {
    key,
    surah,
    ayah,
    source: options.source ?? "user",
    reason: options.reason ?? "أضافها المستخدم",
    addedAt: now,
    planId: options.planId,
    attempts: 0,
    successes: 0,
    failCount: 0,
    mastered: false,
    history: [],
  };
  const progress = state.ayat[key];
  let next: HifzState = {
    ...state,
    hardAyahs: [...state.hardAyahs, entry],
    ayat: progress ? { ...state.ayat, [key]: { ...progress, hard: true, needsReview: true, reviewAt: Math.min(progress.reviewAt ?? now, now) } } : state.ayat,
    updatedAt: now,
  };
  next = addAudit(next, "hard.add", `أُضيفت ${surahNameOf(surah)} ${ayah} إلى الآيات الصعبة`, now);
  return next;
}

export function removeHardAyah(state: HifzState, key: string, now = Date.now()): HifzState {
  const progress = state.ayat[key];
  return {
    ...state,
    hardAyahs: state.hardAyahs.filter((h) => h.key !== key),
    ayat: progress ? { ...state.ayat, [key]: { ...progress, hard: false } } : state.ayat,
    updatedAt: now,
  };
}

export function hardAyahImprovement(entry: HardAyah): number {
  if (entry.firstErrorRate === undefined || entry.bestErrorRate === undefined) return 0;
  return clamp(entry.firstErrorRate - entry.bestErrorRate, 0, 1);
}

/* ------------------------------------------------------------------ */
/* المراجعة                                                            */
/* ------------------------------------------------------------------ */

export type ReviewPriority = { key: string; surah: number; ayah: number; score: number; overdueDays: number; errors: number; difficulty: number };

export function dueReviewItems(state: HifzState, now = Date.now()): ReviewPriority[] {
  const items: ReviewPriority[] = [];
  for (const [key, progress] of Object.entries(state.ayat)) {
    if (progress.status === "new" || progress.status === "learning") continue;
    if (progress.reviewAt == null || progress.reviewAt > now) continue;
    const overdueDays = Math.max(0, Math.floor((now - progress.reviewAt) / DAY_MS));
    const unresolved = state.errors.filter((e) => !e.resolved && e.surah === progress.surah && e.ayah === progress.ayah).length;
    const score =
      overdueDays * 1.5 +
      unresolved * 1.2 +
      progress.difficulty * 3 +
      progress.consecutiveFail * 2 -
      progress.stability * 0.6 +
      (progress.status === "needs-review" ? 4 : 0);
    items.push({ key, surah: progress.surah, ayah: progress.ayah, score: round2(score), overdueDays, errors: unresolved, difficulty: round2(progress.difficulty) });
  }
  return items.sort((a, b) => b.score - a.score);
}

export function intensiveReviewItems(state: HifzState, now = Date.now()): ReviewPriority[] {
  const keys = new Set<string>();
  for (const [key, progress] of Object.entries(state.ayat)) {
    if (progress.status === "needs-review" || progress.needsReview || progress.hard) keys.add(key);
  }
  for (const hard of state.hardAyahs) if (!hard.mastered) keys.add(hard.key);
  return [...keys]
    .map((key) => {
      const parsed = parseAyahKey(key);
      if (!parsed) return null;
      const progress = state.ayat[key];
      const errors = state.errors.filter((e) => !e.resolved && e.surah === parsed.surah && e.ayah === parsed.ayah).length;
      const hard = state.hardAyahs.find((h) => h.key === key);
      return {
        key,
        surah: parsed.surah,
        ayah: parsed.ayah,
        score: round2(errors * 2 + (progress?.difficulty ?? 0.5) * 3 + (hard ? hard.failCount : 0)),
        overdueDays: progress?.reviewAt ? Math.max(0, Math.floor((now - progress.reviewAt) / DAY_MS)) : 0,
        errors,
        difficulty: round2(progress?.difficulty ?? 0.5),
      };
    })
    .filter((item): item is ReviewPriority => Boolean(item))
    .filter((item) => !state.hardAyahs.find((h) => h.key === item.key)?.mastered)
    .sort((a, b) => b.score - a.score);
}

/** المراجعة الأسبوعية: كل المحفوظ الذي لم يُراجع خلال 7 أيام أو مراجعة أسبوعية مستحقة. */
export function weeklyReviewItems(state: HifzState, now = Date.now()): ReviewPriority[] {
  const weekAgo = now - 7 * DAY_MS;
  const dueWeekly = !state.profile.lastWeeklyReviewAt || now - state.profile.lastWeeklyReviewAt >= 7 * DAY_MS;
  const items: ReviewPriority[] = [];
  for (const [key, progress] of Object.entries(state.ayat)) {
    if (progress.status !== "memorized" && progress.status !== "mastered") continue;
    const stale = (progress.lastReviewedAt ?? progress.lastAttemptAt ?? progress.introducedAt ?? 0) <= weekAgo;
    if (!dueWeekly && !stale) continue;
    items.push({
      key,
      surah: progress.surah,
      ayah: progress.ayah,
      score: round2((stale ? 2 : 0) + (1 - progress.stability / 6) + progress.difficulty),
      overdueDays: progress.lastReviewedAt ? Math.floor((now - progress.lastReviewedAt) / DAY_MS) : 7,
      errors: state.errors.filter((e) => !e.resolved && e.surah === progress.surah && e.ayah === progress.ayah).length,
      difficulty: round2(progress.difficulty),
    });
  }
  return items.sort((a, b) => b.score - a.score);
}

export function logReviewCompletion(state: HifzState, kind: ReviewKind, keys: string[], passed: boolean, now = Date.now()): HifzState {
  return {
    ...state,
    reviews: [...state.reviews, { id: newId("rev"), at: now, kind, items: keys, passed }].slice(-2000),
    profile: {
      ...state.profile,
      lastWeeklyReviewAt: kind === "weekly" ? now : state.profile.lastWeeklyReviewAt,
      lastDailyReviewAt: kind === "daily" || kind === "smart" || kind === "intensive" ? now : state.profile.lastDailyReviewAt,
    },
    updatedAt: now,
  };
}

/** تخصيص مقدار الجلسة: عند تراكم المراجعات أو ضعف التسميع نزيد المراجعة ونقلل الجديد. */
export function dailyAllocation(state: HifzState, plan: HifzPlan, now = Date.now()): { reviewCount: number; newAyahs: number; reviewFirst: boolean } {
  const due = dueReviewItems(state, now).length;
  const intensive = intensiveReviewItems(state, now).length;
  let newAyahs = plan.revisionOnly ? 0 : plan.dailyAyahs;
  let reviewCount = due;
  let reviewFirst = true;
  if (plan.revisionOnly) {
    reviewCount = Math.max(due + intensive, plan.dailyAyahs);
    newAyahs = 0;
  } else if (due >= 10 || intensive >= 5) {
    newAyahs = Math.max(1, Math.floor(plan.dailyAyahs / 2));
    reviewCount = due + intensive;
    reviewFirst = true;
  } else if (due >= 4) {
    newAyahs = Math.max(1, Math.ceil(plan.dailyAyahs * 0.7));
    reviewCount = due;
    reviewFirst = true;
  } else if (due === 0) {
    reviewFirst = false;
  }
  return { reviewCount, newAyahs, reviewFirst };
}

/* ------------------------------------------------------------------ */
/* المستويات والشارات                                                  */
/* ------------------------------------------------------------------ */

export const LEVELS = [
  { index: 1, name: "مبتدئ", hint: "بداية الرحلة" },
  { index: 2, name: "مجتهد", hint: "30 آية بإتقان جيد" },
  { index: 3, name: "متقدم", hint: "100 آية محفوظة و30 متقنة" },
  { index: 4, name: "متقن", hint: "300 آية محفوظة و150 متقنة" },
  { index: 5, name: "حافظ متميز", hint: "1000 آية محفوظة و700 متقنة" },
  { index: 6, name: "حافظ القرآن كاملًا", hint: "إتمام الحفظ واجتياز الاختبارين" },
];

export function countMemorized(state: HifzState): number {
  let count = 0;
  for (const progress of Object.values(state.ayat)) {
    if (progress.status === "memorized" || progress.status === "mastered") count += 1;
  }
  return count;
}

export function countMastered(state: HifzState): number {
  let count = 0;
  for (const progress of Object.values(state.ayat)) if (progress.status === "mastered") count += 1;
  return count;
}

export function averageAccuracy(state: HifzState, since?: number): number {
  const attempts = state.attempts.filter((a) => !since || a.at >= since);
  const list = attempts.slice(-30);
  if (!list.length) return 0;
  return list.reduce((sum, a) => sum + a.accuracy, 0) / list.length;
}

export function juzPassedCount(state: HifzState): number {
  return new Set(state.juzTests.filter((t) => t.passed).map((t) => t.juz)).size;
}

function performanceLevel(state: HifzState): number {
  const memorized = countMemorized(state);
  const mastered = countMastered(state);
  const accuracy = averageAccuracy(state);
  const juzPassed = juzPassedCount(state);
  if (memorized >= TOTAL_AYAT && juzPassed >= 30 && state.finalTest?.passed && state.certificates.length > 0) return 6;
  if (memorized >= 1000 && mastered >= 700 && accuracy >= 0.88 && juzPassed >= 10) return 5;
  if (memorized >= 300 && mastered >= 150 && accuracy >= 0.82 && juzPassed >= 2) return 4;
  if (memorized >= 100 && mastered >= 30 && accuracy >= 0.75) return 3;
  if (memorized >= 30 && accuracy >= 0.65) return 2;
  return 1;
}

/** المستوى المرن: يرتفع بالأداء الحقيقي وقد ينخفض عند ظهور ضعف في التسميع. */
export function effectiveLevel(state: HifzState): number {
  const perf = performanceLevel(state);
  const lastPlacement = state.placements[state.placements.length - 1];
  const placementLevel = lastPlacement?.level ?? state.profile.placementLevel ?? 0;
  const recent = state.attempts.slice(-8);
  let level = perf;
  if (placementLevel > 0) {
    const recentWeak = recent.length >= 3 && recent.filter((a) => a.errorRate > ERROR_THRESHOLD).length >= Math.ceil(recent.length / 2);
    if (recentWeak) level = Math.max(perf, Math.min(placementLevel, perf + 1));
    else level = Math.max(perf, placementLevel);
  }
  if (level >= 6 && perf < 6) level = 5;
  return clamp(level, 1, 6);
}

export function refreshLevel(state: HifzState, now = Date.now()): HifzState {
  const level = effectiveLevel(state);
  if (level === state.profile.level) return state;
  let next = { ...state, profile: { ...state.profile, level } };
  next = addAudit(next, "level.change", `المستوى الآن: ${LEVELS[level - 1]?.name ?? level}`, now);
  return next;
}

export function weakTasmeeActive(state: HifzState): boolean {
  const recent = state.attempts.slice(-6);
  if (recent.length < 3) return false;
  const failed = recent.filter((a) => a.errorRate > ERROR_THRESHOLD).length;
  return failed >= Math.ceil(recent.length / 2) || intensiveReviewItems(state).length >= 5;
}

export const BADGE_DEFS: { id: string; title: string; description: string; icon: string }[] = [
  { id: "start", title: "بداية الرحلة", description: "أنشأت أول خطة حفظ", icon: "🌱" },
  { id: "placement", title: "أعرف مستواي", description: "أكملت اختبار تحديد المستوى", icon: "🧭" },
  { id: "first-ayah", title: "أول ثمرة", description: "حفظت أول آية", icon: "🍇" },
  { id: "ayah-10", title: "عشر آيات", description: "حفظت 10 آيات", icon: "✨" },
  { id: "ayah-50", title: "خمسون آية", description: "حفظت 50 آية", icon: "🌟" },
  { id: "ayah-100", title: "مئة آية", description: "حفظت 100 آية", icon: "🏅" },
  { id: "ayah-300", title: "ثلاثمئة آية", description: "حفظت 300 آية", icon: "🏆" },
  { id: "ayah-1000", title: "ألف آية", description: "حفظت 1000 آية", icon: "👑" },
  { id: "first-mastered", title: "إتقان أول آية", description: "أتقنت آية بحفظ متين", icon: "💎" },
  { id: "mastered-100", title: "مئة متقنة", description: "أتقنت 100 آية", icon: "💠" },
  { id: "juz-1", title: "جزء كامل", description: "أتممت حفظ جزء كامل", icon: "📗" },
  { id: "juz-5", title: "خمسة أجزاء", description: "أتممت حفظ 5 أجزاء", icon: "📘" },
  { id: "juz-10", title: "عشرة أجزاء", description: "أتممت حفظ 10 أجزاء", icon: "📙" },
  { id: "juz-30", title: "ثلاثون جزءًا", description: "أتممت حفظ القرآن كاملًا", icon: "🕌" },
  { id: "streak-3", title: "ثلاثة أيام", description: "واصلت 3 أيام متتالية", icon: "🔥" },
  { id: "streak-7", title: "أسبوع بلا انقطاع", description: "واصلت 7 أيام متتالية", icon: "🚀" },
  { id: "streak-30", title: "شهر من المداومة", description: "واصلت 30 يومًا متتاليًا", icon: "🌙" },
  { id: "first-review", title: "المراجعة نور", description: "أنجزت أول مراجعة", icon: "🔁" },
  { id: "reviews-10", title: "عشر مراجعات", description: "أنجزت 10 مراجعات", icon: "🧠" },
  { id: "level-2", title: "مجتهد", description: "وصلت إلى مستوى مجتهد", icon: "🥈" },
  { id: "level-3", title: "متقدم", description: "وصلت إلى مستوى متقدم", icon: "🥇" },
  { id: "level-4", title: "متقن", description: "وصلت إلى مستوى متقن", icon: "🏵️" },
  { id: "level-5", title: "حافظ متميز", description: "وصلت إلى مستوى حافظ متميز", icon: "👑" },
  { id: "juz-tests", title: "اجتياز الأجزاء", description: "اجتزت اختبار الأجزاء الثلاثين", icon: "📝" },
  { id: "final-test", title: "الاختبار النهائي", description: "اجتزت الاختبار النهائي الشامل", icon: "🎓" },
  { id: "certified", title: "شهادة ثمار", description: "حصلت على شهادة إتمام حفظ القرآن", icon: "📜" },
];

export function juzCompletedCount(state: HifzState): number {
  let completed = 0;
  for (let juz = 1; juz <= JUZ_COUNT; juz += 1) {
    const keys = unitsAyahKeys(juzUnits(juz));
    if (keys.every((key) => {
      const status = state.ayat[key]?.status;
      return status === "memorized" || status === "mastered";
    })) completed += 1;
  }
  return completed;
}

export function surahsCompletedCount(state: HifzState): number {
  let completed = 0;
  for (let surah = 1; surah <= SURAH_COUNT; surah += 1) {
    const count = ayatInSurah(surah);
    let all = true;
    for (let ayah = 1; ayah <= count; ayah += 1) {
      const status = state.ayat[`${surah}:${ayah}`]?.status;
      if (status !== "memorized" && status !== "mastered") {
        all = false;
        break;
      }
    }
    if (all) completed += 1;
  }
  return completed;
}

function badgeCondition(state: HifzState, id: string): boolean {
  const memorized = countMemorized(state);
  const mastered = countMastered(state);
  const juzDone = juzCompletedCount(state);
  const level = state.profile.level;
  switch (id) {
    case "start":
      return state.plans.length > 0;
    case "placement":
      return state.placements.length > 0;
    case "first-ayah":
      return memorized >= 1;
    case "ayah-10":
      return memorized >= 10;
    case "ayah-50":
      return memorized >= 50;
    case "ayah-100":
      return memorized >= 100;
    case "ayah-300":
      return memorized >= 300;
    case "ayah-1000":
      return memorized >= 1000;
    case "first-mastered":
      return mastered >= 1;
    case "mastered-100":
      return mastered >= 100;
    case "juz-1":
      return juzDone >= 1;
    case "juz-5":
      return juzDone >= 5;
    case "juz-10":
      return juzDone >= 10;
    case "juz-30":
      return memorized >= TOTAL_AYAT;
    case "streak-3":
      return (state.profile.streakDays ?? 0) >= 3;
    case "streak-7":
      return (state.profile.streakDays ?? 0) >= 7;
    case "streak-30":
      return (state.profile.streakDays ?? 0) >= 30;
    case "first-review":
      return state.reviews.length >= 1;
    case "reviews-10":
      return state.reviews.length >= 10;
    case "level-2":
      return level >= 2;
    case "level-3":
      return level >= 3;
    case "level-4":
      return level >= 4;
    case "level-5":
      return level >= 5;
    case "juz-tests":
      return juzPassedCount(state) >= JUZ_COUNT;
    case "final-test":
      return Boolean(state.finalTest?.passed);
    case "certified":
      return state.certificates.length > 0;
    default:
      return false;
  }
}

export function evaluateBadges(state: HifzState, now = Date.now()): { state: HifzState; newly: string[] } {
  const owned = new Set(state.badges.map((b) => b.id));
  const newly: string[] = [];
  const added: { id: string; earnedAt: number }[] = [];
  for (const def of BADGE_DEFS) {
    if (owned.has(def.id)) continue;
    if (badgeCondition(state, def.id)) {
      newly.push(def.id);
      added.push({ id: def.id, earnedAt: now });
    }
  }
  if (!added.length) return { state, newly };
  return { state: { ...state, badges: [...state.badges, ...added], updatedAt: now }, newly };
}

/* ------------------------------------------------------------------ */
/* الإحصائيات والتقارير                                                */
/* ------------------------------------------------------------------ */

export type PlanStat = {
  planId: string;
  name: string;
  status: HifzPlan["status"];
  kind: PlanKind;
  percent: number;
  completed: number;
  total: number;
  dailyAyahs: number;
  expectedFinish?: string;
  daysDone: number;
  daysTotal: number;
};

export type HifzStats = {
  memorized: number;
  mastered: number;
  needsReview: number;
  learning: number;
  surahsCompleted: number;
  juzCompleted: number;
  dueReviews: number;
  intensiveCount: number;
  hardCount: number;
  hardMastered: number;
  streakDays: number;
  sessionsCount: number;
  totalMinutes: number;
  level: number;
  levelName: string;
  avgAccuracy: number;
  adherence: number;
  planStats: PlanStat[];
  expectedFinishDate?: string;
  juzPassed: number;
  finalPassed: boolean;
  certificate?: Certificate;
  memorizationComplete: boolean;
};

export function computeStats(state: HifzState, now = Date.now()): HifzStats {
  let needsReview = 0;
  let learning = 0;
  for (const item of Object.values(state.ayat)) {
    if (item.status === "needs-review" || item.needsReview) needsReview += 1;
    else if (item.status === "learning") learning += 1;
  }
  const memorized = countMemorized(state);
  const mastered = countMastered(state);
  const totalMinutes = Math.round(state.sessions.reduce((sum, s) => sum + s.durationSec, 0) / 60);

  // الالتزام: الأيام المخطط لها حتى اليوم مقابل المكتملة
  const todayKey = dateKey(now);
  const pastDays = state.days.filter((d) => d.date <= todayKey);
  const pastDone = pastDays.filter((d) => d.status === "done").length;
  const adherence = pastDays.length ? Math.round((pastDone / pastDays.length) * 100) : state.attempts.length ? 100 : 0;

  // متوسط الجديد اليومي الفعلي خلال آخر 14 يومًا
  const since = now - 14 * DAY_MS;
  const recentIntroduced = Object.values(state.ayat).filter((a) => (a.introducedAt ?? 0) >= since).length;
  const dailyActual = recentIntroduced > 0 ? recentIntroduced / 14 : 0;

  const planStats: PlanStat[] = state.plans.map((plan) => {
    const progress = planProgress(state, plan.id);
    const days = planDays(state, plan.id);
    const doneDays = days.filter((d) => d.status === "done").length;
    const remaining = Math.max(0, progress.total - progress.completed);
    const rate = dailyActual > 0 ? dailyActual : plan.dailyAyahs;
    const expectedFinish = remaining > 0 && rate > 0 ? addDaysKey(todayKey, Math.ceil(remaining / rate)) : undefined;
    return {
      planId: plan.id,
      name: plan.name,
      status: plan.status,
      kind: plan.kind,
      percent: progress.percent,
      completed: progress.completed,
      total: progress.total,
      dailyAyahs: plan.dailyAyahs,
      expectedFinish,
      daysDone: doneDays,
      daysTotal: days.length,
    };
  });

  const activePlans = planStats.filter((p) => p.status === "active" && p.expectedFinish);
  const expectedFinishDate = activePlans.sort((a, b) => (a.expectedFinish! < b.expectedFinish! ? -1 : 1))[0]?.expectedFinish;
  const level = state.profile.level;
  return {
    memorized,
    mastered,
    needsReview,
    learning,
    surahsCompleted: surahsCompletedCount(state),
    juzCompleted: juzCompletedCount(state),
    dueReviews: dueReviewItems(state, now).length,
    intensiveCount: intensiveReviewItems(state).length,
    hardCount: state.hardAyahs.filter((h) => !h.mastered).length,
    hardMastered: state.hardAyahs.filter((h) => h.mastered).length,
    streakDays: state.profile.streakDays ?? 0,
    sessionsCount: state.sessions.filter((s) => s.durationSec > 0).length,
    totalMinutes,
    level,
    levelName: LEVELS[clamp(level, 1, 6) - 1]?.name ?? "مبتدئ",
    avgAccuracy: round2(averageAccuracy(state)),
    adherence,
    planStats,
    expectedFinishDate,
    juzPassed: juzPassedCount(state),
    finalPassed: Boolean(state.finalTest?.passed),
    certificate: state.certificates[state.certificates.length - 1],
    memorizationComplete: memorized >= TOTAL_AYAT,
  };
}

export type PeriodReport = {
  period: "daily" | "weekly" | "monthly";
  from: number;
  to: number;
  minutes: number;
  newAyat: number;
  reviewCount: number;
  sessions: number;
  attempts: number;
  passedAttempts: number;
  avgAccuracy: number;
  prevAvgAccuracy: number;
  improvement: number;
  errorsTotal: number;
  recurringErrors: { word: string; surah: number; ayah: number; count: number }[];
  hardAyat: number;
  masteredInPeriod: number;
  adherence: number;
  strengths: string[];
  improvements: string[];
  recommendations: string[];
  daily: { date: string; minutes: number; newAyat: number; reviews: number }[];
};

export function periodRange(period: "daily" | "weekly" | "monthly", now = Date.now()): { from: number; to: number } {
  const to = now;
  if (period === "daily") {
    const start = new Date(now);
    start.setHours(0, 0, 0, 0);
    return { from: start.getTime(), to };
  }
  if (period === "weekly") return { from: now - 7 * DAY_MS, to };
  return { from: now - 30 * DAY_MS, to };
}

export function buildReport(state: HifzState, period: "daily" | "weekly" | "monthly", now = Date.now()): PeriodReport {
  const { from, to } = periodRange(period, now);
  const span = Math.max(1, to - from);
  const prevFrom = from - span;
  const inRange = (at: number, start = from, end = to) => at >= start && at <= end;

  const attempts = state.attempts.filter((a) => inRange(a.at));
  const prevAttempts = state.attempts.filter((a) => inRange(a.at, prevFrom, from));
  const sessions = state.sessions.filter((s) => inRange(s.startedAt) || (s.endedAt !== undefined && inRange(s.endedAt)));
  const minutes = Math.round(sessions.reduce((sum, s) => sum + s.durationSec, 0) / 60);
  const newAyat = Object.values(state.ayat).filter((a) => a.introducedAt !== undefined && inRange(a.introducedAt)).length;
  const masteredInPeriod = Object.values(state.ayat).filter((a) => a.masteredAt !== undefined && inRange(a.masteredAt)).length;
  const reviews = state.reviews.filter((r) => inRange(r.at));
  const reviewCount = reviews.length;
  const avgAccuracy = attempts.length ? attempts.reduce((sum, a) => sum + a.accuracy, 0) / attempts.length : 0;
  const prevAvgAccuracy = prevAttempts.length ? prevAttempts.reduce((sum, a) => sum + a.accuracy, 0) / prevAttempts.length : 0;
  const errorsTotal = attempts.reduce((sum, a) => sum + a.errorCount, 0);
  const passedAttempts = attempts.filter((a) => a.passed).length;

  const errorMap = new Map<string, { word: string; surah: number; ayah: number; count: number }>();
  for (const attempt of attempts) {
    for (const error of attempt.errors) {
      const key = `${error.surah}:${error.ayah}:${error.expected}`;
      const found = errorMap.get(key);
      if (found) found.count += 1;
      else errorMap.set(key, { word: error.expected, surah: error.surah, ayah: error.ayah, count: 1 });
    }
  }
  const recurringErrors = [...errorMap.values()].sort((a, b) => b.count - a.count).slice(0, 8);
  const hardAyat = state.hardAyahs.filter((h) => !h.mastered).length;

  const plannedPast = state.days.filter((d) => d.date >= dateKey(from) && d.date <= dateKey(to));
  const doneDays = plannedPast.filter((d) => d.status === "done").length;
  const adherence = plannedPast.length ? Math.round((doneDays / plannedPast.length) * 100) : attempts.length ? 100 : 0;

  const dailyMap = new Map<string, { date: string; minutes: number; newAyat: number; reviews: number }>();
  const daysCount = period === "daily" ? 1 : period === "weekly" ? 7 : 30;
  for (let i = daysCount - 1; i >= 0; i -= 1) {
    const key = dateKey(now - i * DAY_MS);
    dailyMap.set(key, { date: key, minutes: 0, newAyat: 0, reviews: 0 });
  }
  for (const s of sessions) {
    const key = dateKey(s.startedAt);
    const row = dailyMap.get(key);
    if (row) row.minutes += Math.round(s.durationSec / 60);
  }
  for (const a of Object.values(state.ayat)) {
    if (a.introducedAt === undefined) continue;
    const row = dailyMap.get(dateKey(a.introducedAt));
    if (row) row.newAyat += 1;
  }
  for (const r of reviews) {
    const row = dailyMap.get(dateKey(r.at));
    if (row) row.reviews += 1;
  }

  const improvement = prevAttempts.length ? round2((avgAccuracy - prevAvgAccuracy) * 100) : 0;
  const strengths: string[] = [];
  const improvements: string[] = [];
  const recommendations: string[] = [];

  if (minutes > 0) strengths.push(`قضيت ${minutes} دقيقة في الحفظ والمراجعة خلال هذه الفترة.`);
  if (passedAttempts > 0) strengths.push(`نجحت ${passedAttempts} تسميعات من أصل ${attempts.length}.`);
  if (avgAccuracy >= 0.85) strengths.push(`متوسط دقة التسميع مرتفع (${Math.round(avgAccuracy * 100)}٪).`);
  if (adherence >= 70) strengths.push(`التزامك بالخطة جيد (${adherence}٪).`);
  if (masteredInPeriod > 0) strengths.push(`أتقنت ${masteredInPeriod} آية جديدة.`);
  if (!strengths.length) strengths.push("لم تُسجَّل محاولات في هذه الفترة بعد.");

  if (avgAccuracy < 0.7 && attempts.length > 0) improvements.push("دقة التسميع تحتاج تحسينًا: استمع للآية ثم رددها ثلاث مرات قبل التسميع.");
  if (recurringErrors.length) improvements.push(`تكررت أخطاء في ${recurringErrors.length} موضع، أبرزها: ${recurringErrors.slice(0, 3).map((e) => e.word).join("، ")}.`);
  if (adherence < 60 && plannedPast.length > 0) improvements.push("الالتزام بالخطة منخفض: جرّب جلسة أقصر وثابتة يوميًا.");
  if (hardAyat > 0) improvements.push(`لديك ${hardAyat} آية صعبة تحتاج تدريبًا مكثفًا.`);
  if (dueReviewItems(state, now).length > 0) improvements.push(`يوجد ${dueReviewItems(state, now).length} مراجعة مستحقة اليوم.`);
  if (!improvements.length) improvements.push("لا توجد نقاط ضعف واضحة في هذه الفترة.");

  if (dueReviewItems(state, now).length > 3) recommendations.push("ابدأ الجلسة القادمة بالمراجعة قبل الحفظ الجديد.");
  if (hardAyat > 0) recommendations.push("خصّص 5 دقائق لتدريب الآيات الصعبة وضعها في خطة مكثفة.");
  if (recurringErrors.length) recommendations.push("أعد تسميع الآيات التي تكررت أخطاؤها بعد سماع القارئ.");
  if (improvement < -5) recommendations.push("قلّل مقدار الحفظ الجديد مؤقتًا وزد المراجعة حتى يرتفع مستوى الدقة.");
  if (improvement > 5) recommendations.push("أداؤك يتحسن: يمكنك زيادة مقدار الحفظ قليلًا إذا كان وقتك يسمح.");
  if (!recommendations.length) recommendations.push("حافظ على إيقاعك الحالي وجرّب جلسة قصيرة إضافية للمراجعة.");
  for (const item of nextLevelHints(state)) recommendations.push(item);

  return {
    period,
    from,
    to,
    minutes,
    newAyat,
    reviewCount,
    sessions: sessions.length,
    attempts: attempts.length,
    passedAttempts,
    avgAccuracy: round2(avgAccuracy),
    prevAvgAccuracy: round2(prevAvgAccuracy),
    improvement,
    errorsTotal,
    recurringErrors,
    hardAyat,
    masteredInPeriod,
    adherence,
    strengths,
    improvements,
    recommendations,
    daily: [...dailyMap.values()],
  };
}

function nextLevelHints(state: HifzState): string[] {
  const level = state.profile.level;
  if (level >= 6) return [];
  const next = LEVELS[level];
  const hints: string[] = [];
  if (level < 5) hints.push(`هدفك القادم: مستوى «${next?.name}» — ${next?.hint ?? ""}.`);
  return hints;
}

/** نص مختصر من أرقام حقيقية فقط يُرسل للمساعد الذكي (بلا أسماء أو بيانات شخصية). */
export function reportSummaryText(report: PeriodReport): string {
  const lines = [
    `الفترة: ${report.period}`,
    `دقائق الحفظ: ${report.minutes}`,
    `آيات جديدة: ${report.newAyat}`,
    `مراجعات: ${report.reviewCount}`,
    `جلسات: ${report.sessions}`,
    `محاولات تسميع: ${report.attempts} (ناجحة: ${report.passedAttempts})`,
    `متوسط الدقة: ${Math.round(report.avgAccuracy * 100)}٪`,
    `تحسن الدقة عن الفترة السابقة: ${report.improvement}٪`,
    `إجمالي الأخطاء: ${report.errorsTotal}`,
    `الالتزام بالخطة: ${report.adherence}٪`,
    `آيات متقنة جديدة: ${report.masteredInPeriod}`,
    `آيات صعبة غير متقنة: ${report.hardAyat}`,
    `أخطاء متكررة: ${report.recurringErrors.slice(0, 5).map((e) => `${e.word} (${e.count})`).join("، ") || "لا يوجد"}`,
  ];
  return lines.join("\n");
}

/* ------------------------------------------------------------------ */
/* الاختبار النهائي والشهادة                                           */
/* ------------------------------------------------------------------ */

function randomPick<T>(list: T[], count: number, rand: () => number): T[] {
  const copy = list.slice();
  const out: T[] = [];
  while (copy.length && out.length < count) {
    const index = Math.floor(rand() * copy.length);
    out.push(copy.splice(index, 1)[0]);
  }
  return out;
}

/** آيات عشوائية من جزء محدد (لاختبار الأجزاء). */
export function juzTestSamples(juz: number, count = 3, rand: () => number = Math.random): { surah: number; ayah: number }[] {
  const keys = unitsAyahKeys(juzUnits(juz));
  return randomPick(keys, count, rand)
    .map(parseAyahKey)
    .filter((item): item is { surah: number; ayah: number } => Boolean(item))
    .sort((a, b) => globalAyahOf(a.surah, a.ayah) - globalAyahOf(b.surah, b.ayah));
}

/** آيات عشوائية من القرآن كاملًا موزعة على أجزاء مختلفة (للاختبار النهائي). */
export function finalTestSamples(count = 8, rand: () => number = Math.random): { surah: number; ayah: number }[] {
  const juzList = Array.from({ length: JUZ_COUNT }, (_, i) => i + 1);
  const pickedJuz = randomPick(juzList, Math.min(count, JUZ_COUNT), rand);
  const samples: { surah: number; ayah: number }[] = [];
  for (const juz of pickedJuz) {
    const keys = unitsAyahKeys(juzUnits(juz));
    const key = keys[Math.floor(rand() * keys.length)];
    const parsed = parseAyahKey(key);
    if (parsed) samples.push(parsed);
  }
  return samples.sort((a, b) => globalAyahOf(a.surah, a.ayah) - globalAyahOf(b.surah, b.ayah));
}

export function recordJuzTest(state: HifzState, juz: number, passed: boolean, score: number, samples: { surah: number; ayah: number }[], now = Date.now()): HifzState {
  const previous = state.juzTests.filter((t) => t.juz === juz);
  const entry: JuzTestResult = {
    juz,
    passed: passed || previous.some((t) => t.passed),
    at: now,
    score: round2(score),
    attempts: previous.length + 1,
    samples,
  };
  let next: HifzState = {
    ...state,
    juzTests: [...state.juzTests.filter((t) => t.juz !== juz), entry].sort((a, b) => a.juz - b.juz),
    updatedAt: now,
  };
  next = addAudit(next, passed ? "test.juz.pass" : "test.juz.fail", `${passed ? "اجتياز" : "عدم اجتياز"} اختبار الجزء ${juz} (${Math.round(score * 100)}٪)`, now);
  next = refreshLevel(next, now);
  next = evaluateBadges(next, now).state;
  return next;
}

export function recordFinalTest(state: HifzState, passed: boolean, score: number, samples: { surah: number; ayah: number }[], now = Date.now()): HifzState {
  const attempts = (state.finalTest?.attempts ?? 0) + 1;
  const everPassed = passed || Boolean(state.finalTest?.passed);
  let next: HifzState = {
    ...state,
    finalTest: { passed: everPassed, at: now, score: round2(score), samples, attempts },
    updatedAt: now,
  };
  next = addAudit(next, passed ? "test.final.pass" : "test.final.fail", `${passed ? "اجتياز" : "عدم اجتياز"} الاختبار النهائي الشامل (${Math.round(score * 100)}٪)`, now);
  next = refreshLevel(next, now);
  next = evaluateBadges(next, now).state;
  return next;
}

export type CompletionStatus = {
  allMemorized: boolean;
  juzPassed: number;
  juzAllPassed: boolean;
  finalPassed: boolean;
  eligible: boolean;
  certificate?: Certificate;
  reasons: string[];
};

export function completionStatus(state: HifzState): CompletionStatus {
  const allMemorized = countMemorized(state) >= TOTAL_AYAT;
  const juzPassed = juzPassedCount(state);
  const juzAllPassed = juzPassed >= JUZ_COUNT;
  const finalPassed = Boolean(state.finalTest?.passed);
  const certificate = state.certificates[state.certificates.length - 1];
  const reasons: string[] = [];
  if (!allMemorized) reasons.push(`لم يكتمل حفظ القرآن بعد (${countMemorized(state)} من ${TOTAL_AYAT} آية).`);
  if (!juzAllPassed) reasons.push(`اختبارات الأجزاء: ${juzPassed} من ${JUZ_COUNT}.`);
  if (!finalPassed) reasons.push("لم يُجتَز الاختبار النهائي الشامل بعد.");
  return { allMemorized, juzPassed, juzAllPassed, finalPassed, eligible: allMemorized && juzAllPassed && finalPassed, certificate, reasons };
}

export async function sha256Hex(text: string): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle) {
    const data = new TextEncoder().encode(text);
    const digest = await subtle.digest("SHA-256", data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
  }
  // بديل حتمي عند غياب Web Crypto
  let h1 = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    h1 ^= text.charCodeAt(i);
    h1 = Math.imul(h1, 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, "0").repeat(8);
}

export function certificatePayload(cert: Pick<Certificate, "code" | "holderName" | "issuedAt" | "ayat" | "finalScore">): string {
  return `thimar-cert-v1|${cert.code}|${cert.holderName}|${cert.issuedAt}|${cert.ayat}|${cert.finalScore}`;
}

export async function issueCertificate(state: HifzState, holderName: string, now = Date.now()): Promise<{ state: HifzState; certificate?: Certificate }> {
  const status = completionStatus(state);
  if (!status.eligible) return { state };
  const existing = status.certificate;
  if (existing) return { state, certificate: existing };
  const random = Math.floor(Math.random() * 36 ** 6).toString(36).toUpperCase().padStart(6, "0");
  const code = `THM-${random.slice(0, 3)}-${random.slice(3)}`;
  const finalScore = state.finalTest?.score ?? 0;
  const payload = certificatePayload({ code, holderName: holderName.trim() || "حافظ القرآن", issuedAt: now, ayat: TOTAL_AYAT, finalScore });
  const hash = await sha256Hex(payload);
  const certificate: Certificate = {
    id: newId("cert"),
    code,
    hash,
    holderName: holderName.trim() || "حافظ القرآن",
    issuedAt: now,
    ayat: TOTAL_AYAT,
    finalScore,
    juzPassed: status.juzPassed,
  };
  let next: HifzState = { ...state, certificates: [...state.certificates, certificate], updatedAt: now };
  next = addAudit(next, "certificate.issue", `صدرت شهادة الإتمام ${code}`, now);
  next = refreshLevel(next, now);
  next = evaluateBadges(next, now).state;
  return { state: next, certificate };
}

export async function verifyCertificate(state: HifzState, code: string, hash: string): Promise<{ valid: boolean; certificate?: Certificate }> {
  const normalizedCode = code.trim().toUpperCase();
  const certificate = state.certificates.find((c) => c.code.toUpperCase() === normalizedCode);
  if (!certificate) return { valid: false };
  const expected = await sha256Hex(certificatePayload(certificate));
  return { valid: expected === hash.trim().toLowerCase() && certificate.hash === expected, certificate };
}

/* ------------------------------------------------------------------ */
/* المزامنة ودمج الحالات                                               */
/* ------------------------------------------------------------------ */

function statusRank(status: string): number {
  return { new: 0, learning: 1, "needs-review": 2, memorized: 3, mastered: 4, pending: 0, partial: 1, done: 2 }[status] ?? 0;
}

function mergeAyah(a: AyahProgress, b: AyahProgress): AyahProgress {
  if (a.key !== b.key) return a;
  const primary = (b.lastAttemptAt ?? 0) > (a.lastAttemptAt ?? 0) ? b : a;
  const secondary = primary === a ? b : a;
  const status = statusRank(primary.status) >= statusRank(secondary.status) ? primary.status : secondary.status;
  return {
    ...secondary,
    ...primary,
    status: status as AyahProgress["status"],
    attempts: Math.max(a.attempts, b.attempts),
    successCount: Math.max(a.successCount, b.successCount),
    failCount: Math.max(a.failCount, b.failCount),
    consecutiveSuccess: Math.max(a.consecutiveSuccess, b.consecutiveSuccess),
    consecutiveFail: primary.consecutiveFail,
    bestAccuracy: Math.max(a.bestAccuracy ?? 0, b.bestAccuracy ?? 0) || undefined,
    firstAccuracy: a.firstAccuracy ?? b.firstAccuracy,
    introducedAt: Math.min(a.introducedAt ?? Infinity, b.introducedAt ?? Infinity) === Infinity ? undefined : Math.min(a.introducedAt ?? Infinity, b.introducedAt ?? Infinity),
    masteredAt: primary.masteredAt ?? secondary.masteredAt,
    lastAttemptAt: Math.max(a.lastAttemptAt ?? 0, b.lastAttemptAt ?? 0) || undefined,
    lastReviewedAt: Math.max(a.lastReviewedAt ?? 0, b.lastReviewedAt ?? 0) || undefined,
    intervalDays: primary.intervalDays,
    ease: primary.ease,
    stability: Math.max(a.stability, b.stability),
    difficulty: Math.min(a.difficulty, b.difficulty),
    reviewAt: primary.reviewAt,
    needsReview: status === "needs-review" || (primary.needsReview && secondary.needsReview),
    hard: a.hard || b.hard,
    reviewCount: Math.max(a.reviewCount, b.reviewCount),
    planId: primary.planId ?? secondary.planId,
  };
}

function mergeByKey<T extends { id: string }>(a: T[], b: T[], newer: (x: T, y: T) => T, limit: number): T[] {
  const map = new Map<string, T>();
  for (const item of a) map.set(item.id, item);
  for (const item of b) {
    const existing = map.get(item.id);
    map.set(item.id, existing ? newer(existing, item) : item);
  }
  return [...map.values()].slice(-limit);
}

/** دمج آمن لحالتين (محلي/بعيد أو ضيف/حساب) بلا تكرار إنجازات أو خطط. */
export function mergeHifzStates(local: HifzState, remote: HifzState): HifzState {
  const newerPlan = (a: HifzPlan, b: HifzPlan) => ((b.updatedAt ?? 0) > (a.updatedAt ?? 0) ? b : a);
  const plans = mergeByKey(local.plans, remote.plans, newerPlan, 100);

  const newerDay = (a: PlanDay, b: PlanDay): PlanDay => {
    const rankDiff = statusRank(b.status) - statusRank(a.status);
    if (rankDiff > 0) return { ...b, stepsDone: Array.from(new Set([...a.stepsDone, ...b.stepsDone])) };
    if (rankDiff < 0) return { ...a, stepsDone: Array.from(new Set([...a.stepsDone, ...b.stepsDone])) };
    return { ...((b.completedAt ?? 0) > (a.completedAt ?? 0) ? b : a), stepsDone: Array.from(new Set([...a.stepsDone, ...b.stepsDone])) };
  };
  const days = mergeByKey(local.days, remote.days, newerDay, 5000);

  const ayat: Record<string, AyahProgress> = { ...local.ayat };
  for (const [key, value] of Object.entries(remote.ayat)) {
    ayat[key] = ayat[key] ? mergeAyah(ayat[key], value) : value;
  }

  const errors = mergeByKey(local.errors, remote.errors, (a, b) => (b.at > a.at ? { ...b, retries: Math.max(a.retries, b.retries) } : a), 800);
  const hardByKey = new Map<string, HardAyah>();
  for (const item of [...local.hardAyahs, ...remote.hardAyahs]) {
    const existing = hardByKey.get(item.key);
    if (!existing) {
      hardByKey.set(item.key, item);
      continue;
    }
    const historyMap = new Map<number, { at: number; errorRate: number }>();
    for (const h of [...existing.history, ...item.history]) historyMap.set(h.at, h);
    hardByKey.set(item.key, {
      ...existing,
      ...item,
      source: item.source === "user" || existing.source === "user" ? "user" : "auto",
      addedAt: Math.min(existing.addedAt, item.addedAt),
      attempts: Math.max(existing.attempts, item.attempts),
      successes: Math.max(existing.successes, item.successes),
      failCount: Math.max(existing.failCount, item.failCount),
      firstErrorRate: existing.firstErrorRate ?? item.firstErrorRate,
      lastErrorRate: (item.lastErrorRate ?? 0) >= (existing.lastErrorRate ?? 0) ? item.lastErrorRate : existing.lastErrorRate,
      bestErrorRate: Math.min(existing.bestErrorRate ?? 1, item.bestErrorRate ?? 1),
      mastered: existing.mastered || item.mastered,
      masteredAt: existing.masteredAt ?? item.masteredAt,
      history: [...historyMap.values()].sort((a, b) => a.at - b.at).slice(-12),
    });
  }
  const hardAyahs = [...hardByKey.values()];

  const sessions = mergeByKey(local.sessions, remote.sessions, (a, b) => (b.endedAt ?? b.startedAt) > (a.endedAt ?? a.startedAt) ? { ...b, durationSec: Math.max(a.durationSec, b.durationSec) } : { ...a, durationSec: Math.max(a.durationSec, b.durationSec) }, 3000);
  const reviews = mergeByKey(local.reviews, remote.reviews, (a, b) => (b.at > a.at ? b : a), 2000);
  const placements = mergeByKey(local.placements, remote.placements, (a, b) => (b.at > a.at ? b : a), 50);
  const attempts = mergeByKey(local.attempts, remote.attempts, (a, b) => (b.at > a.at ? b : a), 1500);

  const juzMap = new Map<number, JuzTestResult>();
  for (const item of [...local.juzTests, ...remote.juzTests]) {
    const existing = juzMap.get(item.juz);
    if (!existing) juzMap.set(item.juz, item);
    else {
      const latest = item.at >= existing.at ? item : existing;
      juzMap.set(item.juz, {
        ...latest,
        passed: existing.passed || item.passed,
        attempts: Math.max(existing.attempts, item.attempts),
        score: Math.max(existing.score, item.score),
      });
    }
  }
  const juzTests = [...juzMap.values()].sort((a, b) => a.juz - b.juz);

  let finalTest = local.finalTest;
  if (remote.finalTest && (!finalTest || remote.finalTest.at > finalTest.at)) {
    finalTest = {
      ...remote.finalTest,
      passed: Boolean(local.finalTest?.passed || remote.finalTest.passed),
      attempts: Math.max(local.finalTest?.attempts ?? 0, remote.finalTest.attempts),
    };
  } else if (finalTest && remote.finalTest) {
    finalTest = { ...finalTest, passed: finalTest.passed || remote.finalTest.passed, attempts: Math.max(finalTest.attempts, remote.finalTest.attempts) };
  }

  const certificates = mergeByKey(local.certificates, remote.certificates, (a, b) => (b.issuedAt > a.issuedAt ? b : a), 10);
  const badgeMap = new Map<string, { id: string; earnedAt: number }>();
  for (const badge of [...local.badges, ...remote.badges]) {
    const existing = badgeMap.get(badge.id);
    if (!existing || badge.earnedAt < existing.earnedAt) badgeMap.set(badge.id, badge);
  }
  const reports = mergeByKey(local.reports, remote.reports, (a, b) => (b.at > a.at ? b : a), 30);
  const assistantMessages = mergeByKey(local.assistant.messages, remote.assistant.messages, (a, b) => (b.at > a.at ? b : a), 100);
  const audit = mergeByKey(local.audit, remote.audit, (a, b) => (b.at > a.at ? b : a), 200).sort((a, b) => a.at - b.at);

  const remoteNewer = (remote.updatedAt ?? 0) > (local.updatedAt ?? 0);
  const settingsSource = remoteNewer ? remote.settings : local.settings;

  return {
    version: 2,
    plans,
    days,
    ayat,
    attempts,
    errors,
    hardAyahs,
    sessions,
    reviews,
    placements,
    juzTests,
    finalTest,
    certificates,
    badges: [...badgeMap.values()],
    reports,
    settings: settingsSource,
    profile: {
      level: Math.max(local.profile.level, remote.profile.level),
      xp: Math.max(local.profile.xp, remote.profile.xp),
      streakDays: Math.max(local.profile.streakDays, remote.profile.streakDays),
      lastActiveDate: [local.profile.lastActiveDate, remote.profile.lastActiveDate].filter(Boolean).sort().pop(),
      lastEvalAt: Math.max(local.profile.lastEvalAt ?? 0, remote.profile.lastEvalAt ?? 0) || undefined,
      lastWeeklyReviewAt: Math.max(local.profile.lastWeeklyReviewAt ?? 0, remote.profile.lastWeeklyReviewAt ?? 0) || undefined,
      lastDailyReviewAt: Math.max(local.profile.lastDailyReviewAt ?? 0, remote.profile.lastDailyReviewAt ?? 0) || undefined,
      completionHonoredAt: Math.min(local.profile.completionHonoredAt ?? Infinity, remote.profile.completionHonoredAt ?? Infinity) === Infinity ? undefined : Math.min(local.profile.completionHonoredAt ?? Infinity, remote.profile.completionHonoredAt ?? Infinity),
      placementLevel: Math.max(local.profile.placementLevel ?? 0, remote.profile.placementLevel ?? 0) || undefined,
    },
    assistant: { messages: assistantMessages },
    audit,
    updatedAt: Math.max(local.updatedAt, remote.updatedAt),
    migration: local.migration ?? remote.migration,
  };
}
