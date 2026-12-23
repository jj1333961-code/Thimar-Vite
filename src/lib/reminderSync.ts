/**
 * مزامنة التذكيرات الذكية حتى تعمل والتطبيق مغلق أو الهاتف نائم:
 *
 *  - تطبيق أندرويد/آيفون: جدولة إشعارات محلية أصلية (Capacitor LocalNotifications)
 *    تعمل من نظام التشغيل حتى بعد إغلاق التطبيق.
 *  - الويب والأجهزة: رفع التذكيرات النشطة إلى الخادم (Worker + Supabase)،
 *    والخادم يرسلها في موعدها عبر Web Push وFCM (حتى والتطبيق مغلق).
 */
import { currentToken } from "./api";
import { Capacitor } from "@capacitor/core";
import {
  loadReminders,
  nextOccurrence,
  type ScheduledReminder,
} from "./aiReminder";

const NATIVE_ID_BASE = 600000;
const NATIVE_ID_RANGE = 40000;
const MAX_OCCURRENCES_PER_REMINDER = 14;
const MAX_NATIVE_NOTIFICATIONS = 80;

function isNative(): boolean {
  try {
    return Capacitor.isNativePlatform();
  } catch {
    return false;
  }
}

function hashId(value: string): number {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % 4000;
}

/** مواعيد التذكير القادمة (يُستخدم للجدولة المحلية على الجهاز). */
export function upcomingOccurrences(reminder: ScheduledReminder, now = Date.now()): number[] {
  const result: number[] = [];
  if (reminder.paused || reminder.done) return result;
  const repeat = reminder.repeat ?? "once";
  let at = reminder.at;
  if (at < now) {
    if (repeat === "once") return result;
    at = nextOccurrence(reminder, now);
  }
  result.push(at);
  if (repeat === "once") return result;
  let cursor = at;
  for (let i = 1; i < MAX_OCCURRENCES_PER_REMINDER; i += 1) {
    const next = nextOccurrence({ ...reminder, at: cursor, repeat }, cursor);
    if (!Number.isFinite(next) || next <= cursor) break;
    cursor = next;
    result.push(cursor);
  }
  return result;
}

/** يجدول التذكيرات النشطة كإشعارات محلية أصلية (تعمل والتطبيق مغلق). */
export async function syncNativeReminders(): Promise<void> {
  if (!isNative()) return;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    let permission = await LocalNotifications.checkPermissions();
    if (permission.display !== "granted") {
      const remindersNow = loadReminders();
      if (!remindersNow.some((item) => !item.done && !item.paused)) return;
      permission = await LocalNotifications.requestPermissions();
      if (permission.display !== "granted") return;
    }
    /* إلغاء جدولة التذكيرات السابقة فقط (لا نمسّ إشعارات الأذان). */
    try {
      const pending = await LocalNotifications.getPending();
      const ours = (pending.notifications ?? [])
        .filter((n) => n.id >= NATIVE_ID_BASE && n.id < NATIVE_ID_BASE + NATIVE_ID_RANGE)
        .map((n) => ({ id: n.id }));
      if (ours.length) await LocalNotifications.cancel({ notifications: ours });
    } catch {
      /* لا جدولة سابقة */
    }
    const now = Date.now();
    const notifications: Array<{
      id: number;
      title: string;
      body: string;
      schedule: { at: Date; allowWhileIdle: boolean };
      smallIcon: string;
      extra: { url: string };
    }> = [];
    for (const reminder of loadReminders()) {
      if (reminder.done || reminder.paused) continue;
      const occurrences = upcomingOccurrences(reminder, now);
      const base = hashId(reminder.id) * 10;
      occurrences.forEach((at, index) => {
        if (notifications.length >= MAX_NATIVE_NOTIFICATIONS) return;
        notifications.push({
          id: NATIVE_ID_BASE + base + index,
          title: "مساعد ثمار",
          body: `⏰ تذكير: ${reminder.text}`,
          schedule: { at: new Date(at), allowWhileIdle: true },
          smallIcon: "ic_stat_thimar",
          extra: { url: "/" },
        });
      });
    }
    if (notifications.length) {
      await LocalNotifications.schedule({ notifications });
    }
  } catch {
    /* فشل الجدولة المحلية لا يمنع المزامنة السحابية */
  }
}

/** يرفع التذكيرات النشطة إلى الخادم للجدولة والإرسال عبر Web Push/FCM. */
export async function syncServerReminders(): Promise<void> {
  const token = currentToken();
  if (!token) return;
  const now = Date.now();
  const reminders = loadReminders()
    .filter((item) => !item.done)
    .map((item) => ({
      id: item.id,
      text: item.text,
      at: item.at,
      repeat: item.repeat ?? "once",
      paused: Boolean(item.paused),
      done: Boolean(item.done),
      updatedAt: now,
    }));
  try {
    await fetch("/api/push/reminders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify({ reminders }),
      keepalive: true,
    });
  } catch {
    /* نحاول مجددًا في التغيير التالي أو عند فتح التطبيق */
  }
}

/** يُنفَّذ بعد كل تغيير على التذكيرات وعند فتح التطبيق. */
export async function syncRemindersSideEffects(): Promise<void> {
  await Promise.all([syncNativeReminders().catch(() => undefined), syncServerReminders().catch(() => undefined)]);
}

/** عند فتح التطبيق: أعِد جدولة الإشعارات المحلية وارفع القائمة الحالية للخادم. */
export function scheduleReminderSyncOnStart(): void {
  if (typeof window === "undefined") return;
  const run = () => {
    void syncRemindersSideEffects().catch(() => undefined);
  };
  window.setTimeout(run, 1500);
  window.addEventListener("thimar:signed-in", run);
  window.addEventListener("focus", run);
}
