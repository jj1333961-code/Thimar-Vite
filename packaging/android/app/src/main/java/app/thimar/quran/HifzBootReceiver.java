package app.thimar.quran;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** يعيد جدولة إشعارات الحفظ بعد إعادة تشغيل الهاتف أو تحديث التطبيق. */
public class HifzBootReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    if (context == null || intent == null) return;
    String action = intent.getAction();
    if (Intent.ACTION_BOOT_COMPLETED.equals(action)
        || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
        || "android.intent.action.TIMEZONE_CHANGED".equals(action)
        || "android.intent.action.TIME_SET".equals(action)
        || AdhanScheduler.ACTION_RESCHEDULE.equals(action)) {
      HifzNotificationScheduler.reschedule(context);
      LaunchLog.add(context, "إعادة جدولة إشعارات الحفظ بعد " + action);
    }
  }
}
