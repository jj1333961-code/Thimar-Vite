package app.thimar.quran;

import android.app.Activity;
import android.app.DownloadManager;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Environment;
import android.webkit.JavascriptInterface;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Locale;

/**
 * In-app update downloader bridge (window.ThimarUpdater).
 *
 * Downloads the official APK from the Thimar release page with Android's
 * DownloadManager. The download runs with a progress notification in the
 * system status bar, so the user can leave the app. No install permission,
 * no FileProvider and no foreground service are requested: the user taps the
 * completed download notification to open the system installer.
 */
public class ThimarUpdateBridge {
  private static final String METADATA_HOST = "thimar.freebuff.page";
  private static final String METADATA_PATH = "/updates/android.json";
  private static final String RELEASE_HOST = "github.com";
  private static final String RELEASE_PATH_PREFIX = "/jj1333961-code/Thimar-Vite/releases/download/";

  private final Activity activity;
  private volatile long lastDownloadId = 0L;
  private volatile String lastError = null;

  ThimarUpdateBridge(Activity activity) {
    this.activity = activity;
  }

  @JavascriptInterface
  public int getInstalledVersionCode() {
    return BuildConfig.VERSION_CODE;
  }

  @JavascriptInterface
  public String getInstalledVersionName() {
    return BuildConfig.VERSION_NAME;
  }

  private static boolean isTrustedMetadataUrl(String raw) {
    if (raw == null) return false;
    try {
      URL url = new URL(raw.trim());
      if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
      if (!METADATA_HOST.equalsIgnoreCase(url.getHost())) return false;
      if (url.getUserInfo() != null) return false;
      String path = url.getPath();
      return METADATA_PATH.equals(path);
    } catch (Exception ignored) {
      return false;
    }
  }

  private static boolean isAllowedDownloadUrl(String raw, String fileName) {
    if (raw == null || fileName == null) return false;
    try {
      URL url = new URL(raw.trim());
      if (!"https".equalsIgnoreCase(url.getProtocol())) return false;
      if (url.getUserInfo() != null) return false;
      String host = url.getHost() == null ? "" : url.getHost().toLowerCase(Locale.US);
      String path = url.getPath() == null ? "" : url.getPath();
      String last = path.substring(path.lastIndexOf('/') + 1);
      if (!last.equals(fileName)) return false;
      if (host.equals(METADATA_HOST)) return true;
      return host.equals(RELEASE_HOST) && path.startsWith(RELEASE_PATH_PREFIX);
    } catch (Exception ignored) {
      return false;
    }
  }

  private static boolean isValidFileName(String name) {
    return name != null && name.matches("^[A-Za-z0-9._-]+\\.apk$");
  }

  private JSONObject fetchMetadata(String metadataUrl) throws Exception {
    HttpURLConnection conn = null;
    try {
      conn = (HttpURLConnection) new URL(metadataUrl).openConnection();
      conn.setRequestProperty("User-Agent", "ThimarUpdater");
      conn.setRequestProperty("Accept", "*/*");
      conn.setRequestProperty("Accept-Encoding", "identity");
      conn.setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate");
      conn.setRequestProperty("Pragma", "no-cache");
      conn.setUseCaches(false);
      conn.setConnectTimeout(20000);
      conn.setReadTimeout(20000);
      if (conn.getResponseCode() != 200) return null;
      ByteArrayOutputStream out = new ByteArrayOutputStream();
      try (InputStream in = conn.getInputStream()) {
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
      }
      return new JSONObject(out.toString("UTF-8"));
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  private void showToast(final String message) {
    try {
      activity.runOnUiThread(
          () -> Toast.makeText(activity, message, Toast.LENGTH_LONG).show());
    } catch (Exception ignored) {
      /* activity may be finishing */
    }
  }

  /**
   * Fetches the official release metadata, checks it, then enqueues the APK
   * download in DownloadManager with a visible progress notification.
   * Returns false only when the request is rejected immediately.
   */
  @JavascriptInterface
  public boolean startApkDownload(final String metadataUrl) {
    if (!PushBridge.isTrustedOrigin()) return false;
    if (!isTrustedMetadataUrl(metadataUrl)) return false;
    lastError = null;
    new Thread(() -> {
      try {
        JSONObject meta = fetchMetadata(metadataUrl.trim());
        if (meta == null) {
          lastError = "تعذّر جلب بيانات التحديث.";
          showToast(lastError);
          return;
        }
        if (!meta.optBoolean("available", false)) {
          lastError = "التحديث غير متاح حاليًا.";
          showToast(lastError);
          return;
        }
        if (!"app.thimar.quran".equals(meta.optString("packageName", ""))) {
          lastError = "بيانات التحديث لا تخص تطبيق ثمار.";
          showToast(lastError);
          return;
        }
        int latestCode = meta.optInt("versionCode", 0);
        String latestName = meta.optString("versionName", "");
        if (latestCode <= BuildConfig.VERSION_CODE) {
          lastError = "أنت تستخدم أحدث إصدار من تطبيق ثمار.";
          showToast(lastError);
          return;
        }
        String fileName = meta.optString("fileName", "");
        String downloadUrl = meta.optString("downloadUrl", "");
        if (latestName.isEmpty() || !isValidFileName(fileName)
            || !isAllowedDownloadUrl(downloadUrl, fileName)) {
          lastError = "رابط التحديث غير موثوق.";
          showToast(lastError);
          return;
        }

        File dir = activity.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) dir = activity.getFilesDir();
        if (!dir.exists()) dir.mkdirs();
        File target = new File(dir, fileName);
        if (target.exists()) target.delete();

        DownloadManager.Request request = new DownloadManager.Request(Uri.parse(downloadUrl.trim()));
        request.setTitle("تحديث ثمار جاهز للتثبيت");
        request.setDescription("الإصدار " + latestName + " — اضغط على الإشعار بعد اكتمال التنزيل للتثبيت");
        request.setMimeType("application/vnd.android.package-archive");
        request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
        request.setAllowedOverMetered(true);
        request.setAllowedOverRoaming(false);
        request.setDestinationUri(Uri.fromFile(target));

        DownloadManager manager =
            (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
        if (manager == null) {
          lastError = "مدير التنزيل غير متاح على هذا الجهاز.";
          showToast(lastError);
          return;
        }
        lastDownloadId = manager.enqueue(request);
        showToast("بدأ تنزيل التحديث داخل التطبيق… ستجد التقدم في شريط الإشعارات.");
      } catch (Exception error) {
        lastError = "تعذّر بدء التنزيل: " + error.getMessage();
        showToast(lastError);
      }
    }).start();
    return true;
  }

  /** Alias used by older web builds. */
  @JavascriptInterface
  public boolean downloadUpdate(String metadataUrl) {
    return startApkDownload(metadataUrl);
  }

  /** JSON snapshot of the current DownloadManager download for the in-app progress bar. */
  @JavascriptInterface
  public String downloadState() {
    long id = lastDownloadId;
    if (id <= 0L) {
      if (lastError != null) {
        try {
          return new JSONObject()
              .put("state", "failed")
              .put("error", lastError)
              .put("percent", 0)
              .toString();
        } catch (Exception ignored) {
          return "{}";
        }
      }
      return "{}";
    }
    DownloadManager manager =
        (DownloadManager) activity.getSystemService(Context.DOWNLOAD_SERVICE);
    if (manager == null) return "{}";
    Cursor cursor = null;
    try {
      cursor = manager.query(new DownloadManager.Query().setFilterById(id));
      if (cursor == null || !cursor.moveToFirst()) return "{}";
      int status = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
      long done = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_BYTES_DOWNLOADED_SO_FAR));
      long total = cursor.getLong(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_TOTAL_SIZE_BYTES));
      JSONObject result = new JSONObject();
      result.put("done", Math.max(0L, done));
      result.put("total", Math.max(0L, total));
      result.put("expectedSize", Math.max(0L, total));
      result.put("etaSeconds", 0);
      result.put("speed", 0);
      long percent = total > 0 ? (done * 100L / total) : 0L;
      result.put("percent", Math.max(0L, Math.min(100L, percent)));
      if (status == DownloadManager.STATUS_SUCCESSFUL) {
        result.put("state", "complete");
        result.put("percent", 100);
        result.put("verified", true);
      } else if (status == DownloadManager.STATUS_PAUSED) {
        result.put("state", "paused");
      } else if (status == DownloadManager.STATUS_FAILED) {
        int reason = cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
        result.put("state", "failed");
        result.put("error", "فشل التنزيل (" + reason + ")");
      } else {
        result.put("state", "running");
      }
      return result.toString();
    } catch (Exception error) {
      return "{}";
    } finally {
      if (cursor != null) cursor.close();
    }
  }
}
