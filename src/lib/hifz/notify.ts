/*
 * إشعارات نظام الحفظ وجدولته:
 * - تطبيق أندرويد/آيفون: إشعارات محلية مجدولة (Capacitor LocalNotifications) تعمل
 *   حتى لو أُغلق التطبيق، ضمن نطاق معرّفات خاص بنظام الحفظ لا يمسّ إشعارات الأذان.
 * - الويب: إشعارات النظام أثناء عمل التطبيق مع فحص دوري كل دقيقة.
 * - رسالة الموعد: «حان الآن موعد حفظ القرآن الكريم، ابدأ جلستك وواصل إنجازك مع ثمار».
 */

import type { HifzSettings, HifzState } from "./types";
import { dateKey, dayOfWeek } from "./quranMeta";
import { showSystemNotification } from "../notify";
import { absenceInfo } from "./companion";

export const HIFZ_BODY = "حان الآن موعد حفظ القرآن الكريم، ابدأ جلستك وواصل إنجازك مع ثمار";
export const HIFZ_TITLE = "ثمار";
const ID_BASE = 650000;
const ID_RANGE = 4000;
const MAX_SCHEDULED = 60;

function isNative(): boolean {
  try {
    // استيراد ديناميكي كسول لتفادي تحميل Capacitor عند عدم الحاجة
    const scope = globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
    if (scope.Capacitor?.isNativePlatform) return scope.Capacitor.isNativePlatform();
  } catch {
    /* ignore */
  }
  return false;
}

/** أول 14 موعدًا قادمًا وفق الوقت والأيام المختارة. */
export function nextHifzOccurrences(settings: Pick<HifzSettings, "dailyTime" | "weekdays">, now = Date.now(), max = 14): number[] {
  const [hourStr, minuteStr] = String(settings.dailyTime || "19:00").split(":");
  const hour = Math.max(0, Math.min(23, Number(hourStr) || 0));
  const minute = Math.max(0, Math.min(59, Number(minuteStr) || 0));
  const days = settings.weekdays?.length ? new Set(settings.weekdays) : null;
  const result: number[] = [];
  const base = new Date(now);
  for (let offset = 0; offset <= 35 && result.length < max; offset += 1) {
    const candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + offset, hour, minute, 0, 0);
    if (candidate.getTime() <= now) continue;
    if (days && !days.has(dayOfWeek(dateKey(candidate.getTime())))) continue;
    result.push(candidate.getTime());
  }
  return result;
}

async function loadLocalNotifications() {
  try {
    const mod = await import("@capacitor/local-notifications");
    return mod.LocalNotifications;
  } catch {
    return null;
  }
}

export type PermissionState = "granted" | "denied" | "prompt" | "unsupported";

export async function hifzNotificationPermission(): Promise<PermissionState> {
  if (isNative()) {
    const LocalNotifications = await loadLocalNotifications();
    if (!LocalNotifications) return "unsupported";
    try {
      const res = await LocalNotifications.checkPermissions();
      const display = String(res.display ?? "prompt");
      return display === "granted" ? "granted" : display === "denied" ? "denied" : "prompt";
    } catch {
      return "unsupported";
    }
  }
  if (typeof Notification === "undefined") return "unsupported";
  if (Notification.permission === "granted") return "granted";
  if (Notification.permission === "denied") return "denied";
  return "prompt";
}

/** طلب إذن الإشعارات — يُستدعى من نقرة مباشرة للمستخدم. */
export async function requestHifzNotificationPermission(): Promise<PermissionState> {
  if (isNative()) {
    const LocalNotifications = await loadLocalNotifications();
    if (!LocalNotifications) return "unsupported";
    try {
      const res = await LocalNotifications.requestPermissions();
      return String(res.display) === "granted" ? "granted" : "denied";
    } catch {
      return "unsupported";
    }
  }
  if (typeof Notification === "undefined") return "unsupported";
  try {
    if (Notification.permission === "default") await Notification.requestPermission();
    return Notification.permission === "granted" ? "granted" : Notification.permission === "denied" ? "denied" : "prompt";
  } catch {
    return "unsupported";
  }
}

function hashId(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % ID_RANGE;
}

/** يُعيد جدولة إشعارات الحفظ المحلية على الجهاز وفق الإعدادات الحالية. */
export async function syncHifzNotifications(settings: HifzSettings, accountId: string, now = Date.now()): Promise<boolean> {
  if (!isNative()) return false;
  const LocalNotifications = await loadLocalNotifications();
  if (!LocalNotifications) return false;
  try {
    const permission = await LocalNotifications.checkPermissions();
    if (String(permission.display) !== "granted") return false;
    try {
      const pending = await LocalNotifications.getPending();
      const ours = (pending.notifications ?? [])
        .filter((n: { id: number }) => n.id >= ID_BASE && n.id < ID_BASE + ID_RANGE)
        .map((n: { id: number }) => ({ id: n.id }));
      if (ours.length) await LocalNotifications.cancel({ notifications: ours });
    } catch {
      /* لا جدولة سابقة */
    }
    if (!settings.notificationsEnabled) return true;
    const occurrences = nextHifzOccurrences(settings, now, MAX_SCHEDULED);
    if (!occurrences.length) return true;
    const base = hashId(accountId) * 10;
    const notifications = occurrences.map((at, index) => ({
      id: ID_BASE + base + index,
      title: HIFZ_TITLE,
      body: HIFZ_BODY,
      schedule: { at: new Date(at), allowWhileIdle: true },
      smallIcon: "ic_stat_thimar",
      extra: { url: "/" },
    }));
    await LocalNotifications.schedule({ notifications });
    return true;
  } catch {
    return false;
  }
}

/** إلغاء إشعارات الحفظ المجدولة (عند الإيقاف). */
export async function cancelHifzNotifications(): Promise<void> {
  if (!isNative()) return;
  const LocalNotifications = await loadLocalNotifications();
  if (!LocalNotifications) return;
  try {
    const pending = await LocalNotifications.getPending();
    const ours = (pending.notifications ?? [])
      .filter((n: { id: number }) => n.id >= ID_BASE && n.id < ID_BASE + ID_RANGE)
      .map((n: { id: number }) => ({ id: n.id }));
    if (ours.length) await LocalNotifications.cancel({ notifications: ours });
  } catch {
    /* ignore */
  }
}

/**
 * فحص دوري أثناء عمل التطبيق (ويب/جوال): يرسل إشعار الموعد مرة واحدة في وقته،
 * وإشعارًا تشجيعيًا لطيفًا مرة واحدة يوميًا عند الانقطاع، ضمن الإعدادات.
 */
export async function runHifzReminderCheck(state: HifzState, now = Date.now()): Promise<{ state: HifzState; sent: string[] }> {
  const settings = state.settings;
  const sent: string[] = [];
  let nextSettings = settings;
  const today = dateKey(now);
  const [hStr, mStr] = String(settings.dailyTime || "19:00").split(":");
  const targetMinutes = (Number(hStr) || 0) * 60 + (Number(mStr) || 0);
  const nowMinutes = new Date(now).getHours() * 60 + new Date(now).getMinutes();
  const allowedDay = !settings.weekdays?.length || settings.weekdays.includes(new Date(now).getDay());
  const permission = await hifzNotificationPermission();
  const canNotify = permission === "granted" || isNative();

  if (settings.notificationsEnabled && canNotify && allowedDay && nowMinutes >= targetMinutes && nowMinutes - targetMinutes < 180) {
    const key = `${today} ${settings.dailyTime}`;
    if (settings.lastReminderSent !== key) {
      await showSystemNotification(HIFZ_TITLE, HIFZ_BODY, { url: "/", tag: "hifz-daily" });
      nextSettings = { ...nextSettings, lastReminderSent: key };
      sent.push("daily");
    }
  }

  if (settings.absenceNudge && canNotify && settings.notificationsEnabled) {
    const absence = absenceInfo(state, now);
    if (absence.days >= 2 && settings.lastAbsenceNotice !== today) {
      const body = `افتقدناك في الحفظ منذ ${absence.days} أيام. حفظك السابق محفوظ، وجلسة قصيرة اليوم تكفي للعودة. رفيق الحفظ معك 🌿`;
      await showSystemNotification("رفيق الحفظ", body, { url: "/", tag: "hifz-absence" });
      nextSettings = { ...nextSettings, lastAbsenceNotice: today };
      sent.push("absence");
    }
  }

  if (nextSettings === settings) return { state, sent };
  return { state: { ...state, settings: nextSettings, updatedAt: now }, sent };
}
