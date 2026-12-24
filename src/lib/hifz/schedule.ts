/*
 * جدولة مواعيد إشعارات الحفظ (دوال نقية بلا واجهة) — تُستخدم للإشعارات والاختبارات.
 */

import type { HifzPlan, HifzSettings } from "./types.ts";
import { dateKey, dayOfWeek } from "./quranMeta.ts";

/**
 * مواعيد قادمة لجدول وقت وأيام، مع بداية اختيارية (مثل خطة تبدأ غدًا).
 * يوم البدء يُجدول دائمًا حتى لو لم يكن ضمن أيام الدراسة المختارة.
 */
export function occurrencesForSchedule(
  time: string,
  weekdays: number[] | undefined,
  startDate: string | undefined,
  now = Date.now(),
  max = 14,
): number[] {
  const [hourStr, minuteStr] = String(time || "19:00").split(":");
  const hour = Math.max(0, Math.min(23, Number(hourStr) || 0));
  const minute = Math.max(0, Math.min(59, Number(minuteStr) || 0));
  const days = weekdays?.length ? new Set(weekdays) : null;
  const result: number[] = [];
  const todayKey = dateKey(now);
  const firstKey = startDate && startDate > todayKey ? startDate : todayKey;
  const [y, m, d] = firstKey.split("-").map(Number);
  const base = new Date(y, (m || 1) - 1, d || 1);
  for (let offset = 0; offset <= 45 && result.length < max; offset += 1) {
    const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, hour, minute, 0, 0);
    if (candidate.getTime() <= now) continue;
    const candidateKey = dateKey(candidate.getTime());
    const isStartDay = Boolean(startDate && candidateKey === startDate);
    if (days && !days.has(dayOfWeek(candidateKey)) && !isStartDay) continue;
    result.push(candidate.getTime());
  }
  return result;
}

/** أول 14 موعدًا قادمًا وفق الوقت والأيام المختارة. */
export function nextHifzOccurrences(settings: Pick<HifzSettings, "dailyTime" | "weekdays">, now = Date.now(), max = 14): number[] {
  return occurrencesForSchedule(settings.dailyTime, settings.weekdays, undefined, now, max);
}

/** مواعيد الخطط النشطة (وقت كل خطة وأيامها وتاريخ بدايتها) مدموجة بلا تكرار. */
export function planOccurrences(plans: HifzPlan[], settings: Pick<HifzSettings, "dailyTime" | "weekdays">, now = Date.now(), max = 40): number[] {
  const all: number[] = [];
  for (const plan of plans) {
    if (plan.status !== "active") continue;
    const time = plan.sessionTime || settings.dailyTime || "19:00";
    const days = plan.studyDays?.length ? plan.studyDays : settings.weekdays;
    all.push(...occurrencesForSchedule(time, days, plan.startDate, now, 14));
  }
  return Array.from(new Set(all)).sort((a, b) => a - b).slice(0, max);
}

/** موعد أول جلسة لخطة تبدأ في المستقبل (مثل البدء غدًا). */
export function planStartReminderAt(plan: Pick<HifzPlan, "startDate" | "sessionTime">, settings: Pick<HifzSettings, "dailyTime">, now = Date.now()): number | null {
  const todayKey = dateKey(now);
  if (!plan.startDate || plan.startDate <= todayKey) return null;
  const [year, month, day] = plan.startDate.split("-").map(Number);
  const [hourStr, minuteStr] = String(plan.sessionTime || settings.dailyTime || "19:00").split(":");
  const at = new Date(
    year,
    (month || 1) - 1,
    day || 1,
    Math.max(0, Math.min(23, Number(hourStr) || 0)),
    Math.max(0, Math.min(59, Number(minuteStr) || 0)),
    0,
    0,
  ).getTime();
  return at > now ? at : null;
}
