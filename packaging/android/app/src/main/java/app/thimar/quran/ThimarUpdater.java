package app.thimar.quran;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import androidx.core.content.ContextCompat;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * جسر تحديث التطبيق.
 *
 * التنزيل يتم في خدمة أمامية أصلية (ThimarDownloadService) مع إشعار تقدم
 * وإيقاف/استئناف/إلغاء، ثم تحقق إلزامي من الحجم وSHA-256. بعد النجاح فقط
 * يُفتح مُثبّت أندرويد الرسمي بموافقة المستخدم.
 *
 * لا يوجد تثبيت صامت ولا تجاوز لحماية النظام، ولا يُقبل إلا رابط إصدار رسمي
 * على HTTPS. نسخة المتصفح تبقى مسارًا احتياطيًا للأجهزة القديمة.
 */
public class ThimarUpdater {
  private static final String TAG = "ThimarUpdater";
  private static final String META_URL = "https://thimar.freebuff.page/updates/android.json";
  private static final String META_PATH = "/updates/android.json";
  private static final String SITE_ORIGIN = "https://thimar.freebuff.page";
  /** قناة الإصدار الرسمية الوحيدة لملف APK. */
  private static final String RELEASE_PREFIX =
      "https://github.com/jj1333961-code/Thimar-Vite/releases/download/";

  private final Activity activity;
  private volatile boolean running = false;

  public ThimarUpdater(Activity activity) { this.activity = activity; }

  /**
   * يقبل العنوان المطلق الرسمي والمسار النسبي نفسه فقط. الويب يمرّر عنوانًا
   * مطلقًا، لكن الإصدارات القديمة تمرّر "/updates/android.json".
   */
  private static boolean isTrustedMetadataSource(String metadataUrl) {
    if (metadataUrl == null) return false;
    String value = metadataUrl.trim();
    if (META_URL.equals(value) || META_PATH.equals(value)) return true;
    return value.startsWith(SITE_ORIGIN + META_PATH);
  }

  /**
   * رابط التنزيل يجب أن يكون HTTPS وأحد مسارين فقط:
   * قناة الإصدارات الرسمية، أو نطاق ثمار نفسه. لا روابط خارجية ولا http.
   */
  private static boolean isTrustedDownloadUrl(String url) {
    if (url == null) return false;
    String value = url.trim();
    if (!value.startsWith("https://")) return false;
    return value.startsWith(RELEASE_PREFIX) || value.startsWith(SITE_ORIGIN + "/");
  }

  /** الجسر يدعم التنزيل الأصلي والتحقق والتثبيت بموافقة المستخدم. */
  @JavascriptInterface
  public boolean opensBrowserForUpdates() { return false; }

  /** هل يستطيع التطبيق فتح مُثبّت الحزمة؟ (لا يعني تثبيتًا صامتًا) */
  @JavascriptInterface
  public boolean canInstallPackages() {
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
      return activity.getPackageManager().canRequestPackageInstalls();
    }
    return true;
  }

  @JavascriptInterface
  public boolean startApkDownload(final String metadataUrl) {
    if (!isTrustedMetadataSource(metadataUrl)) {
      showToast("مصدر بيانات التحديث غير موثوق.");
      return false;
    }
    try {
      Intent intent = new Intent(activity, ThimarDownloadService.class)
          .setAction(ThimarDownloadService.ACTION_START)
          .putExtra(ThimarDownloadService.EXTRA_METADATA_URL, metadataUrl);
      ContextCompat.startForegroundService(activity, intent);
      return true;
    } catch (Exception error) {
      Log.w(TAG, "native download start failed", error);
      showToast("تعذّر بدء التنزيل الأصلي. افتح صفحة التحديث في المتصفح.");
      return false;
    }
  }

  @JavascriptInterface
  public void pauseDownload() {
    sendDownloadAction(ThimarDownloadService.ACTION_PAUSE);
  }

  @JavascriptInterface
  public void resumeDownload() {
    sendDownloadAction(ThimarDownloadService.ACTION_RESUME);
  }

  @JavascriptInterface
  public void cancelDownload() {
    sendDownloadAction(ThimarDownloadService.ACTION_CANCEL);
  }

  @JavascriptInterface
  public void installDownloadedUpdate() {
    sendDownloadAction(ThimarDownloadService.ACTION_INSTALL);
  }

  /**
   * فحص ملف التحديث المنزَّل قبل فتح المُثبّت: ZIP + قراءة الحزمة + التوقيع.
   * يعيد JSON {ok, message} حتى تعرض الواجهة سبب الرفض وتقترح إعادة التنزيل.
   */
  @JavascriptInterface
  public String verifyDownloadedUpdate() {
    try {
      String problem = ThimarDownloadService.verifyDownloadedFile(activity);
      JSONObject result = new JSONObject();
      result.put("ok", problem == null);
      result.put("message", problem == null ? "الملف سليم وجاهز للتثبيت" : problem);
      return result.toString();
    } catch (Exception error) {
      return "{\"ok\":false,\"message\":\"تعذّر فحص الملف\"}";
    }
  }

  private void sendDownloadAction(String action) {
    try {
      Intent intent = new Intent(activity, ThimarDownloadService.class).setAction(action);
      if (ThimarDownloadService.ACTION_RESUME.equals(action)) {
        ContextCompat.startForegroundService(activity, intent);
      } else {
        activity.startService(intent);
      }
    } catch (Exception error) {
      Log.w(TAG, "download action failed: " + action, error);
    }
  }

  /** حالة التنزيل الحالية للواجهة، بلا مسارات ملفات أو أسرار. */
  @JavascriptInterface
  public String downloadState() {
    try {
      android.content.SharedPreferences prefs = activity.getSharedPreferences(
          "thimar_download_state", Activity.MODE_PRIVATE);
      JSONObject state = new JSONObject();
      String phase = prefs.getString("state", "idle");
      state.put("state", phase);
      /* رسالة الفشل الدقيقة من الخدمة: كان الفشل يظهر كـ"failed" بلا سبب،
         فيظن المستخدم أن التحديث عُطِّل بدل أن يعيد التنزيل. */
      state.put("error", prefs.getString("error", ""));
      /* "complete" لا تُكتب إلا بعد التحقق من ZIP والحزمة والتوقيع. */
      state.put("verified", "complete".equals(phase));
      state.put("versionCode", prefs.getInt("versionCode", 0));
      state.put("versionName", prefs.getString("versionName", ""));
      state.put("expectedSize", prefs.getLong("expectedSize", 0));
      long total = prefs.getLong("total", prefs.getLong("expectedSize", 0));
      long done = prefs.getLong("done", 0);
      long speed = prefs.getLong("speed", 0);
      long eta = speed > 0 && total > done ? (total - done) / speed : -1;
      state.put("total", total);
      state.put("done", done);
      state.put("speed", speed);
      state.put("etaSeconds", eta);
      state.put("percent", total > 0 ? Math.min(100, Math.max(0, done * 100 / total)) : 0);
      state.put("updatedAt", prefs.getLong("updatedAt", 0));
      state.put("canInstall", canInstallPackages());
      return state.toString();
    } catch (Exception error) {
      return "{\"state\":\"unknown\"}";
    }
  }

  @JavascriptInterface
  public void openInstallPermissionSettings() {
    try {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
        Intent intent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
            Uri.parse("package:" + activity.getPackageName()));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        activity.startActivity(intent);
      }
    } catch (Exception error) {
      Log.w(TAG, "install settings unavailable", error);
    }
  }

  @JavascriptInterface
  public void removeDownloadedUpdate() {
    sendDownloadAction(ThimarDownloadService.ACTION_CANCEL);
  }

  @JavascriptInterface
  public void openUpdatePage(final String metadataUrl) {
    if (!isTrustedMetadataSource(metadataUrl)) {
      showToast("مصدر بيانات التحديث غير موثوق.");
      return;
    }
    if (running) { showToast("جارٍ فتح صفحة التحديث…"); return; }
    running = true;
    new Thread(() -> {
      try {
        JSONObject meta = fetchMetadata();
        if (!meta.optBoolean("available", false)) { showToast("لا يوجد تحديث متاح."); return; }
        int remoteCode = meta.optInt("versionCode", 0);
        if (remoteCode <= BuildConfig.VERSION_CODE) { showToast("أنت تستخدم أحدث إصدار."); return; }
        String url = meta.optString("downloadUrl", "");
        if (!isTrustedDownloadUrl(url)) {
          Log.w(TAG, "Refusing untrusted download URL");
          showToast("رابط التحديث غير موثوق. لم يُفتح.");
          return;
        }
        openInBrowser(url);
      } catch (Exception e) {
        Log.w(TAG, "Update page hand-off failed", e);
        showToast("تعذّر فتح صفحة التحديث. تحقّق من الاتصال ثم أعد المحاولة.");
      } finally {
        running = false;
      }
    }, "ThimarUpdateHandoff").start();
  }

  private void openInBrowser(String url) {
    try {
      Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(url));
      intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
      activity.startActivity(intent);
      showToast("جارٍ تنزيل التحديث في المتصفح. ثبّته من إشعار التنزيل.");
    } catch (Exception e) {
      Log.e(TAG, "Cannot open browser", e);
      showToast("لا يوجد متصفح على الجهاز لفتح صفحة التحديث.");
    }
  }

  private JSONObject fetchMetadata() throws Exception {
    HttpURLConnection c = (HttpURLConnection) new URL(META_URL).openConnection();
    c.setConnectTimeout(15000);
    c.setReadTimeout(20000);
    c.setRequestProperty("Cache-Control", "no-cache");
    c.setRequestProperty("User-Agent", "ThimarUpdater/3");
    if (!"https".equalsIgnoreCase(c.getURL().getProtocol())) throw new java.io.IOException("HTTPS required");
    try (InputStream in = c.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
      byte[] b = new byte[8192];
      int n;
      long total = 0;
      while ((n = in.read(b)) != -1) {
        total += n;
        if (total > 512 * 1024) throw new java.io.IOException("Metadata too large");
        out.write(b, 0, n);
      }
      return new JSONObject(out.toString("UTF-8"));
    } finally {
      c.disconnect();
    }
  }

  private void showToast(final String msg) {
    activity.runOnUiThread(() -> Toast.makeText(activity, msg, Toast.LENGTH_LONG).show());
  }
}
