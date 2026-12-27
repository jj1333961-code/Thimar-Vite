package app.thimar.quran;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/** يستقبل منبه إشعار حفظ القرآن ويعرض الإشعار عبر قناة ثمار. */
public class HifzAlarmReceiver extends BroadcastReceiver {
  @Override
  public void onReceive(Context context, Intent intent) {
    if (context == null || intent == null) return;
    String title = intent.getStringExtra("title");
    String body = intent.getStringExtra("body");
    String tag = intent.getStringExtra("tag");
    String safeTag = (tag == null || tag.trim().isEmpty()) ? "hifz-reminder" : tag.trim();
    String url = intent.getStringExtra("url");
    if (url == null || url.trim().isEmpty()) url = "/path";
    NotificationHelper.show(
        context.getApplicationContext(),
        title == null || title.trim().isEmpty() ? "ثمار" : title,
        body == null ? "" : body,
        url,
        safeTag);
    LaunchLog.add(context, "عرض إشعار حفظ: " + safeTag);
  }
}
