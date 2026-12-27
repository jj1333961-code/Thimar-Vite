/*
 * إشعارات نظام الحفظ وجدولته:
 * - تطبيق أندرويد/آيفون: إشعارات محلية مجدولة (Capacitor LocalNotifications) تعمل
 *   حتى لو أُغلق التطبيق، ضمن نطاق معرّفات خاص بنظام الحفظ لا يمسّ إشعارات الأذان.
 * - الويب: إشعارات النظام أثناء عمل التطبيق مع فحص دوري كل دقيقة.
 * - رسالة الموعد: «حان الآن موعد حفظ القرآن الكريم، ابدأ جلستك وواصل إنجازك مع ثمار».
 */

import type { HifzPlan, HifzSettings, HifzState } from "./types";
import { dateKey } from "./quranMeta";
import { showSystemNotification } from "../notify";
import { absenceInfo } from "./companion";
import { nextHifzOccurrences, occurrencesForSchedule, planOccurrences, planStartReminderAt } from "./schedule";

export { nextHifzOccurrences, occurrencesForSchedule, planOccurrences, planStartReminderAt };

export const HIFZ_BODY = "حان الآن موعد حفظ القرآن الكريم، ابدأ جلستك وواصل إنجازك مع ثمار";
export const HIFZ_TITLE = "ثمار";
const ID_BASE = 650000;
const ID_RANGE = 4000;
const MAX_SCHEDULED = 60;

type ThimarNativeBridge = {
  permission?: () => string;
  requestPermission?: () => void;
  showNotification?: (title: string, body: string, url: string, tag: string) => void;
  scheduleHifz?: (json: string) => boolean;
  cancelHifz?: () => void;
};

/** جسر تطبيق أندرويد المخصص (WebView) — التطبيق ليس Capacitor. */
function nativeBridge(): ThimarNativeBridge | null {
  try {
    const bridge = (globalThis as unknown as { ThimarNative?: ThimarNativeBridge }).ThimarNative;
    return bridge && typeof bridge === "object" ? bridge : null;
  } catch {
    return null;
  }
}

function isCapacitorNative(): boolean {
  try {
    const scope = globalThis as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
    if (scope.Capacitor?.isNativePlatform) return scope.Capacitor.isNativePlatform();
  } catch {
    /* ignore */
  }
  return false;
}

function mapPermission(value: unknown): PermissionState {
  const text = String(value ?? "");
  if (text === "granted") return "granted";
  if (text === "denied") return "denied";
  if (text === "prompt" || text === "default") return "prompt";
  return "unsupported";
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
  const bridge = nativeBridge();
  if (bridge && typeof bridge.permission === "function") {
    try {
      return mapPermission(bridge.permission());
    } catch {
      return "unsupported";
    }
  }
  if (isCapacitorNative()) {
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
  const bridge = nativeBridge();
  if (bridge && typeof bridge.requestPermission === "function") {
    if (typeof bridge.permission === "function" && bridge.permission() === "granted") return "granted";
    // التطبيق المخصص يرسل حدث thimar:push-permission بنتيجة الإذن (أو نستطلع الحالة).
    const outcome = await new Promise<boolean | null>((resolve) => {
      let done = false;
      const finish = (value: boolean | null) => {
        if (done) return;
        done = true;
        window.removeEventListener("thimar:push-permission", onPermission);
        window.clearTimeout(timer);
        window.clearInterval(pollTimer);
        resolve(value);
      };
      const onPermission = (event: Event) => {
        const granted = Boolean((event as CustomEvent<{ granted?: boolean }>).detail?.granted);
        finish(granted);
      };
      const timer = window.setTimeout(() => finish(null), 30_000);
      const pollTimer = window.setInterval(() => {
        try {
          const state = typeof bridge.permission === "function" ? String(bridge.permission()) : "";
          if (state === "granted") finish(true);
          else if (state === "denied") finish(false);
        } catch {
          /* ignore */
        }
      }, 600);
      window.addEventListener("thimar:push-permission", onPermission);
      try {
        bridge.requestPermission?.();
      } catch {
        finish(null);
      }
    });
    const state = await hifzNotificationPermission();
    if (outcome === true || state === "granted") return "granted";
    if (outcome === false) return "denied";
    return state;
  }
  if (isCapacitorNative()) {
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
export async function syncHifzNotifications(settings: HifzSettings, accountId: string, now = Date.now(), plans: HifzPlan[] = []): Promise<boolean> {
  const bridge = nativeBridge();
  const scheduledOccurrences = () => {
    const merged = Array.from(new Set([...nextHifzOccurrences(settings, now, 32), ...planOccurrences(plans, settings, now, 40)])).sort((a, b) => a - b);
    return merged.slice(0, MAX_SCHEDULED);
  };
  if (bridge && typeof bridge.scheduleHifz === "function") {
    try {
      if (typeof bridge.permission === "function" && bridge.permission() !== "granted") return false;
      if (!settings.notificationsEnabled) {
        bridge.cancelHifz?.();
        return true;
      }
      const occurrences = scheduledOccurrences();
      const payload = occurrences.map((at, index) => ({
        at,
        title: HIFZ_TITLE,
        body: HIFZ_BODY,
        tag: `thimar-hifz-${index}`,
        url: "/path",
      }));
      return bridge.scheduleHifz(JSON.stringify(payload)) !== false;
    } catch {
      return false;
    }
  }
  if (!isCapacitorNative()) return false;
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
    const occurrences = scheduledOccurrences();
    if (!occurrences.length) return true;
    const base = hashId(accountId) * 10;
    const notifications = occurrences.map((at, index) => ({
      id: ID_BASE + base + index,
      title: HIFZ_TITLE,
      body: HIFZ_BODY,
      schedule: { at: new Date(at), allowWhileIdle: true },
      smallIcon: "ic_stat_thimar",
      extra: { url: "/path" },
    }));
    await LocalNotifications.schedule({ notifications });
    return true;
  } catch {
    return false;
  }
}

/** إلغاء إشعارات الحفظ المجدولة (عند الإيقاف). */
export async function cancelHifzNotifications(): Promise<void> {
  const bridge = nativeBridge();
  if (bridge && typeof bridge.cancelHifz === "function") {
    try {
      bridge.cancelHifz();
      return;
    } catch {
      /* ignore */
    }
  }
  if (!isCapacitorNative()) return;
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
  const canNotify = permission === "granted" || isCapacitorNative();
  // إن وُجدت جدولة أصلية (أندرويد) فتتولى هي التذكير اليومي حتى مع إغلاق التطبيق،
  // فلا نرسل نسخة ثانية أثناء فتح التطبيق لتفادي التكرار.
  const bridge = nativeBridge();
  const hasNativeScheduler = Boolean(bridge && typeof bridge.scheduleHifz === "function" && permission === "granted" && settings.notificationsEnabled);

  if (!hasNativeScheduler && settings.notificationsEnabled && canNotify && allowedDay && nowMinutes >= targetMinutes && nowMinutes - targetMinutes < 180) {
    const key = `${today} ${settings.dailyTime}`;
    if (settings.lastReminderSent !== key) {
      await showSystemNotification(HIFZ_TITLE, HIFZ_BODY, { url: "/path", tag: "hifz-daily" });
      nextSettings = { ...nextSettings, lastReminderSent: key };
      sent.push("daily");
    }
  }

  // تذكير وقت جلسة الخطة عند حلول موعدها (ويب) — الخطة التي تبدأ غدًا لا تُذكّر اليوم.
  if (settings.notificationsEnabled && canNotify && !hasNativeScheduler) {
    for (const plan of state.plans) {
      if (plan.status !== "active" || !plan.startDate || plan.startDate > today) continue;
      const time = plan.sessionTime || settings.dailyTime || "19:00";
      const [ph, pm] = time.split(":");
      const planMinutes = (Number(ph) || 0) * 60 + (Number(pm) || 0);
      const days = plan.studyDays?.length ? plan.studyDays : settings.weekdays;
      const dayAllowed = !days?.length || days.includes(new Date(now).getDay());
      const planKey = `${today} ${plan.id} ${time}`;
      if (dayAllowed && nowMinutes >= planMinutes && nowMinutes - planMinutes < 180 && settings.lastPlanReminderSent !== planKey) {
        await showSystemNotification(HIFZ_TITLE, HIFZ_BODY, { url: "/path", tag: "hifz-plan" });
        nextSettings = { ...nextSettings, lastPlanReminderSent: planKey };
        sent.push("plan");
        break;
      }
    }
  }

  if (settings.absenceNudge && canNotify && settings.notificationsEnabled) {
    const absence = absenceInfo(state, now);
    if (absence.days >= 2 && settings.lastAbsenceNotice !== today) {
      const body = `افتقدناك في الحفظ منذ ${absence.days} أيام. حفظك السابق محفوظ، وجلسة قصيرة اليوم تكفي للعودة. رفيق الحفظ معك 🌿`;
      await showSystemNotification("رفيق الحفظ", body, { url: "/path", tag: "hifz-absence" });
      nextSettings = { ...nextSettings, lastAbsenceNotice: today };
      sent.push("absence");
    }
  }

  if (nextSettings === settings) return { state, sent };
  return { state: { ...state, settings: nextSettings, updatedAt: now }, sent };
}
