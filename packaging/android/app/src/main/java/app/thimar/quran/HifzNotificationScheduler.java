package app.thimar.quran;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

import org.json.JSONArray;
import org.json.JSONObject;

/**
 * جدولة إشعارات نظام الحفظ محليًا عبر AlarmManager (تعمل بعد إغلاق التطبيق وبعد إعادة التشغيل).
 * معرّفات PendingIntent في نطاق 660000+ مستقل تمامًا عن منبهات الأذان (1000+).
 * الحالة تُحفظ في SharedPreferences ليُعيد HifzBootReceiver الجدولة بعد إعادة تشغيل الهاتف.
 */
public final class HifzNotificationScheduler {
  private static final String PREFS = "thimar_hifz_notifications";
  private static final String KEY_SCHEDULE = "schedule_json";
  private static final int REQUEST_BASE = 660000;
  private static final int MAX_ITEMS = 80;

  private HifzNotificationScheduler() {}

  private static SharedPreferences prefs(Context context) {
    return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
  }

  /** يستبدل الجدول الحالي بقائمة JSON [{at,title,body,tag}] (at بالمللي ثانية). */
  public static synchronized boolean schedule(Context context, String json) {
    Context app = context.getApplicationContext();
    cancel(app);
    try {
      JSONArray items = new JSONArray(json == null ? "[]" : json);
      int count = Math.min(items.length(), MAX_ITEMS);
      if (count == 0) {
        prefs(app).edit().remove(KEY_SCHEDULE).apply();
        return true;
      }
      JSONArray trimmed = new JSONArray();
      for (int i = 0; i < count; i++) {
        JSONObject item = items.optJSONObject(i);
        if (item != null) trimmed.put(item);
      }
      prefs(app).edit().putString(KEY_SCHEDULE, trimmed.toString()).apply();
      scheduleFromPrefs(app);
      return true;
    } catch (Exception error) {
      LaunchLog.add(app, "HifzNotificationScheduler.schedule: " + error.getMessage());
      return false;
    }
  }

  public static synchronized void cancel(Context context) {
    Context app = context.getApplicationContext();
    AlarmManager am = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
    if (am != null) {
      for (int i = 0; i < MAX_ITEMS; i++) {
        Intent intent = new Intent(app, HifzAlarmReceiver.class);
        PendingIntent pi = PendingIntent.getBroadcast(app, REQUEST_BASE + i, intent,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        am.cancel(pi);
        pi.cancel();
      }
    }
    prefs(app).edit().remove(KEY_SCHEDULE).apply();
  }

  /** إعادة الجدولة من التخزين (بعد إعادة تشغيل الهاتف أو تحديث التطبيق). */
  public static synchronized void reschedule(Context context) {
    Context app = context.getApplicationContext();
    if (!prefs(app).contains(KEY_SCHEDULE)) return;
    scheduleFromPrefs(app);
  }

  private static void scheduleFromPrefs(Context app) {
    String stored = prefs(app).getString(KEY_SCHEDULE, "[]");
    try {
      JSONArray items = new JSONArray(stored);
      AlarmManager am = (AlarmManager) app.getSystemService(Context.ALARM_SERVICE);
      if (am == null) return;
      long now = System.currentTimeMillis();
      int scheduled = 0;
      boolean exact = AdhanPermissions.canScheduleExact(app);
      for (int i = 0; i < items.length() && i < MAX_ITEMS; i++) {
        JSONObject item = items.optJSONObject(i);
        if (item == null) continue;
        long at = item.optLong("at", 0L);
        if (at <= now) continue;
        String title = item.optString("title", "ثمار");
        String body = item.optString("body", "");
        String tag = item.optString("tag", "hifz-" + i);
        String url = item.optString("url", "/path");
        Intent intent = new Intent(app, HifzAlarmReceiver.class);
        intent.putExtra("title", title);
        intent.putExtra("body", body);
        intent.putExtra("tag", tag);
        intent.putExtra("url", url);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) flags |= PendingIntent.FLAG_IMMUTABLE;
        PendingIntent pi = PendingIntent.getBroadcast(app, REQUEST_BASE + i, intent, flags);
        try {
          if (exact) {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
              am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
            } else {
              am.setExact(AlarmManager.RTC_WAKEUP, at, pi);
            }
          } else {
            setInexact(am, at, pi);
          }
          scheduled++;
        } catch (SecurityException denied) {
          setInexact(am, at, pi);
          scheduled++;
        }
      }
      LaunchLog.add(app, "جدولة إشعارات الحفظ: " + scheduled + (exact ? " (دقيقة)" : " (تقريبية)"));
    } catch (Exception error) {
      LaunchLog.add(app, "HifzNotificationScheduler.scheduleFromPrefs: " + error.getMessage());
    }
  }

  private static void setInexact(AlarmManager am, long at, PendingIntent pi) {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
      am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pi);
    } else {
      am.set(AlarmManager.RTC_WAKEUP, at, pi);
    }
  }
}
