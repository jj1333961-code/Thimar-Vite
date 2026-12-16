package app.thimar.quran;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;

/**
 * جسر اختبار موجود في بناء debug فقط.
 *
 * لا يُضمَّن في APK الإصدار (release). يسمح لاختبارات المحاكي بتشغيل مسار
 * عرض الإشعار نفسه الذي يستخدمه FCM، وبتوجيه محدّث الموارد إلى خادم اختبار
 * محلي بدل الإنتاج. لا يرسل إشعارات حقيقية ولا يغيّر بيانات المستخدم.
 */
public class ThimarTestReceiver extends BroadcastReceiver {
  public static final String ACTION_NOTIFICATION = "app.thimar.quran.TEST_NOTIFICATION";
  public static final String ACTION_ASSET_SERVER = "app.thimar.quran.TEST_SET_ASSET_SERVER";
  public static final String PREFS = "thimar_test";

  @Override
  public void onReceive(Context context, Intent intent) {
    if (intent == null) return;
    String action = intent.getAction();
    if (ACTION_NOTIFICATION.equals(action)) {
      String title = intent.getStringExtra("title");
      String body = intent.getStringExtra("body");
      String url = intent.getStringExtra("url");
      String tag = intent.getStringExtra("tag");
      NotificationHelper.show(
          context,
          title == null ? "Thimar test notification" : title,
          body == null ? "Background notification test" : body,
          url == null ? "/?update=1" : url,
          tag == null ? "thimar-test" : tag);
      return;
    }
    if (ACTION_ASSET_SERVER.equals(action)) {
      SharedPreferences.Editor editor = context.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit();
      String manifest = intent.getStringExtra("manifest_url");
      String base = intent.getStringExtra("base_url");
      if (manifest == null || manifest.trim().isEmpty()) editor.remove("manifest_url");
      else editor.putString("manifest_url", manifest.trim());
      if (base == null || base.trim().isEmpty()) editor.remove("base_url");
      else editor.putString("base_url", base.trim());
      editor.apply();
    }
  }
}
