package app.thimar.quran;

import android.app.Activity;
import android.content.Context;
import android.util.Log;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Persistent web-asset differential updater for the Android WebView shell.
 *
 * Downloads only changed files into application-private storage, verifies
 * size + SHA-256, and atomically commits them. The original APK assets remain
 * the safe fallback. Offline Quran models under assets/offline are never touched.
 */
public class ThimarAssetUpdater {
  private static final String TAG = "ThimarAssetUpdater";
  private static final String MANIFEST_URL = "https://thimar.freebuff.page/updates/web-manifest.json";
  private static final String PRODUCTION_BASE_URL = "https://thimar.freebuff.page/";
  private static final String BUNDLED_MANIFEST_ASSET = "www/updates/web-manifest.json";

  private final Activity activity;
  private final WebView webView;
  private final File webAssetsRoot;
  private final File currentDir;
  private final File stagingDir;
  private final File installedManifestFile;
  private final AtomicBoolean updating = new AtomicBoolean(false);
  private volatile boolean silent = false;
  private volatile long lastCheckMs = 0;

  public ThimarAssetUpdater(Activity activity) {
    this(activity, null);
  }

  public ThimarAssetUpdater(Activity activity, WebView webView) {
    this.activity = activity;
    this.webView = webView;
    this.webAssetsRoot = new File(activity.getFilesDir(), "webassets");
    this.currentDir = new File(webAssetsRoot, "current");
    this.stagingDir = new File(webAssetsRoot, "staging");
    this.installedManifestFile = new File(webAssetsRoot, "installed-manifest.json");
  }

  @JavascriptInterface
  public void update() {
    new Thread(() -> runUpdate(false)).start();
  }

  @JavascriptInterface
  public void checkForUpdates() {
    long now = System.currentTimeMillis();
    if (now - lastCheckMs < 60000) return;
    lastCheckMs = now;
    new Thread(() -> runUpdate(true)).start();
  }

  @JavascriptInterface
  public void check() {
    checkForUpdates();
  }

  @JavascriptInterface
  public String getInstalledVersion() {
    JSONObject m = readInstalledManifest();
    if (m == null) return "";
    return m.optString("versionName", "") + " (" + m.optInt("versionCode", 0) + ")";
  }

  private void runUpdate(boolean silentMode) {
    if (!updating.compareAndSet(false, true)) return;
    this.silent = silentMode;
    ensureDirs();
    try {
      JSONObject installed = readInstalledManifest();
      if (installed == null) {
        installed = readBundledManifest();
        if (installed != null) writeInstalledManifest(installed);
      }
      JSONObject remote = fetchJson(manifestUrl());
      if (remote == null) {
        showToast("تعذّر جلب بيان التحديث.");
        return;
      }
      // لا نعتمد على رقم الإصدار وحده: قد تتغير موارد الويب دون رفع رقم الإصدار.
      // نقارن الملفات فعليًا، وإن لم يتغير شيء نُبلغ المستخدم بذلك بعد الفحص.
      int remoteResourceCode = remote.optInt("resourceVersionCode", remote.optInt("versionCode", 0));
      int installedResourceCode = (installed == null) ? 0 : installed.optInt("resourceVersionCode", installed.optInt("versionCode", 0));

      JSONArray remoteFiles = remote.optJSONArray("files");
      if (remoteFiles == null) {
        showToast("بيان التحديث غير صالح.");
        return;
      }

      Map<String, JSONObject> installedMap = new HashMap<>();
      if (installed != null) {
        JSONArray ia = installed.optJSONArray("files");
        if (ia != null) {
          for (int i = 0; i < ia.length(); i++) {
            JSONObject f = ia.optJSONObject(i);
            if (f != null) installedMap.put(f.optString("path"), f);
          }
        }
      }

      Set<String> remotePaths = new HashSet<>();
      // Keep a previous partial staging file so an interrupted download can be
      // resumed with HTTP Range instead of starting from zero. Each file is still
      // verified by size and SHA-256 before it is committed.
      if (!stagingDir.exists()) stagingDir.mkdirs();

      boolean allOk = true;
      int changedCount = 0;
      for (int i = 0; i < remoteFiles.length(); i++) {
        JSONObject f = remoteFiles.optJSONObject(i);
        if (f == null) continue;
        String path = f.optString("path", "");
        if (path.isEmpty() || path.contains("..")) continue;
        if (isProtectedPath(path)) continue; // never download/overwrite protected files
        remotePaths.add(path);
        long expectedBytes = f.optLong("bytes", 0);
        String expectedSha = f.optString("sha256", "").toLowerCase();
        JSONObject inst = installedMap.get(path);
        // التحقق من الملف الفعلي على القرص (وليس من بيانات المانيفست فقط).
        boolean diskMatches = false;
        File existingOnDisk = new File(currentDir, path);
        if (existingOnDisk.exists() && existingOnDisk.isFile()) {
          try {
            long actualBytes = existingOnDisk.length();
            String actualSha = sha256File(existingOnDisk);
            diskMatches = (actualBytes == expectedBytes && actualSha.equalsIgnoreCase(expectedSha));
          } catch (Exception ignored) { diskMatches = false; }
        }
        boolean unchanged = (inst != null && diskMatches
            && inst.optLong("bytes", -1) == expectedBytes
            && inst.optString("sha256", "").equalsIgnoreCase(expectedSha));
        if (unchanged) continue; // preserve existing file
        changedCount++;

        File target = new File(stagingDir, path);
        File parent = target.getParentFile();
        if (parent != null) parent.mkdirs();
        String url = baseUrl() + (path.startsWith("/") ? path.substring(1) : path);
        if (!downloadAndVerify(url, target, expectedBytes, expectedSha)) {
          allOk = false;
          break;
        }
      }

      if (!allOk) {
        // Keep the partial file for a safe HTTP Range retry; current assets were
        // not touched. The next update attempt resumes from the saved offset.
        showToast("فشل تنزيل بعض الموارد؛ تم الاحتفاظ بالنسخة الحالية.");
        return;
      }

      // Commit: استبدال آمن (staging -> verify -> temp -> rename) مع نسخة احتياطية وrollback.
      boolean commitOk = true;
      for (int i = 0; i < remoteFiles.length(); i++) {
        JSONObject f = remoteFiles.optJSONObject(i);
        if (f == null) continue;
        String path = f.optString("path", "");
        if (path.isEmpty() || path.contains("..")) continue;
        if (isProtectedPath(path)) continue; // never overwrite protected files
        File staged = new File(stagingDir, path);
        if (!staged.exists()) continue; // unchanged, already in current
        long expBytes = f.optLong("bytes", 0);
        String expSha = f.optString("sha256", "").toLowerCase();
        File dest = new File(currentDir, path);
        File destParent = dest.getParentFile();
        if (destParent != null) destParent.mkdirs();
        File backup = new File(dest.getAbsolutePath() + ".bak");
        File tmp = new File(dest.getAbsolutePath() + ".tmp");
        try {
          // نسخة احتياطية من الملف السابق (إن وُجد) — للعودة عند الفشل.
          if (backup.exists()) backup.delete();
          if (dest.exists()) {
            if (!dest.renameTo(backup)) copyFile(dest, backup);
          }
          // كتابة إلى ملف مؤقت ثم تحقق.
          if (tmp.exists()) tmp.delete();
          copyFile(staged, tmp);
          if (expBytes > 0 && tmp.length() != expBytes) throw new java.io.IOException("size mismatch after copy");
          if (!expSha.isEmpty() && !sha256File(tmp).equalsIgnoreCase(expSha)) throw new java.io.IOException("sha256 mismatch after copy");
          if (dest.exists()) dest.delete();
          if (!tmp.renameTo(dest)) { copyFile(tmp, dest); tmp.delete(); }
          if (backup.exists()) backup.delete();
          staged.delete();
        } catch (Exception ex) {
          Log.e(TAG, "Commit failed for " + path, ex);
          if (tmp.exists()) tmp.delete();
          // rollback: استعادة النسخة السابقة.
          if (backup.exists()) {
            if (dest.exists()) dest.delete();
            if (!backup.renameTo(dest)) copyFile(backup, dest);
          }
          commitOk = false;
          break;
        }
      }

      if (!commitOk) {
        // Keep partial staging files for a retry; current assets remain intact.
        showToast("فشل تثبيت بعض الموارد؛ تم الاحتفاظ بالنسخة الحالية.");
        return;
      }

      // Handle deleted files: remove from current if not in remote
      if (installed != null) {
        JSONArray ia = installed.optJSONArray("files");
        if (ia != null) {
          for (int i = 0; i < ia.length(); i++) {
            JSONObject f = ia.optJSONObject(i);
            if (f == null) continue;
            String path = f.optString("path", "");
            if (path.isEmpty() || remotePaths.contains(path)) continue;
            if (isProtectedPath(path)) continue;
            File old = new File(currentDir, path);
            if (old.exists()) old.delete();
          }
        }
      }

      writeInstalledManifest(remote);
      deleteDir(stagingDir);
      if (changedCount == 0) {
        showToast("أنت تستخدم أحدث إصدار من الموارد.");
        return;
      }
      showToast("تم تحديث الموارد بنجاح.");
      if (webView != null) {
        activity.runOnUiThread(() -> { try { webView.clearCache(true); webView.reload(); } catch (Exception ignored) {} });
      }
    } catch (Exception e) {
      Log.e(TAG, "Asset update failed", e);
      deleteDir(stagingDir);
      showToast("تعذّر تحديث الموارد: " + e.getMessage());
    } finally {
      updating.set(false);
    }
  }

  private boolean downloadAndVerify(String url, File dest, long expectedBytes, String expectedSha) {
    HttpURLConnection conn = null;
    try {
      // استئناف آمن: إذا بقي جزء من تنزيل سابق، نطلب البايتات المتبقية فقط.
      // إذا لم يدعم الخادم الاستكمال (200 بدل 206) نبدأ من الصفر.
      long existing = dest.exists() ? dest.length() : 0;
      if (expectedBytes > 0 && existing > expectedBytes) {
        dest.delete();
        existing = 0;
      }
      conn = (HttpURLConnection) new URL(url).openConnection();
      conn.setRequestProperty("User-Agent", "ThimarAssetUpdater");
      conn.setRequestProperty("Accept", "*/*");
      conn.setRequestProperty("Accept-Encoding", "identity");
      conn.setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate");
      conn.setRequestProperty("Pragma", "no-cache");
      conn.setUseCaches(false);
      conn.setConnectTimeout(30000);
      conn.setReadTimeout(120000);
      if (existing > 0) conn.setRequestProperty("Range", "bytes=" + existing + "-");
      int code = conn.getResponseCode();
      Log.d(TAG, "download " + url + " -> HTTP " + code + " (existing " + existing + ", expected " + expectedBytes + " bytes)");
      boolean append = false;
      if (code == 206) {
        append = true;
        String contentRange = conn.getHeaderField("Content-Range");
        if (contentRange == null || !contentRange.toLowerCase().startsWith("bytes " + existing + "-")) {
          // خادم لا يُكمِل بأمان: نرفض إلحاق البيانات ونحذف الجزء غير الموثوق.
          dest.delete();
          return false;
        }
        if (expectedBytes > 0) {
          String[] parts = contentRange.split("/");
          if (parts.length == 2 && !parts[1].trim().equals("*")) {
            try {
              long total = Long.parseLong(parts[1].trim());
              if (total != expectedBytes) {
                dest.delete();
                return false;
              }
            } catch (NumberFormatException ignored) {
              dest.delete();
              return false;
            }
          }
        }
      } else if (code == 200) {
        if (existing > 0) {
          dest.delete();
          existing = 0;
        }
        append = false;
      } else {
        return false;
      }
      try (InputStream in = conn.getInputStream();
           OutputStream out = new FileOutputStream(dest, append)) {
        byte[] buf = new byte[65536];
        int n;
        while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
      }
      if (expectedBytes > 0) {
        if (dest.length() < expectedBytes) {
          // تنزيل مقطوع: نُبقي الجزء (إن وُجد) لاستكماله لاحقًا عبر Range.
          return false;
        }
        if (dest.length() != expectedBytes) {
          dest.delete();
          return false;
        }
      }
      String actualSha = sha256File(dest);
      if (!actualSha.equalsIgnoreCase(expectedSha)) {
        dest.delete();
        return false;
      }
      return true;
    } catch (Exception e) {
      Log.e(TAG, "Download failed: " + url, e);
      // نُبقي الجزء (إن وُجد) لاستكماله لاحقًا؛ لا نحذفه هنا.
      return false;
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  private JSONObject fetchJson(String url) {
    HttpURLConnection conn = null;
    try {
      conn = (HttpURLConnection) new URL(url).openConnection();
      conn.setRequestProperty("User-Agent", "ThimarAssetUpdater");
      conn.setRequestProperty("Accept", "*/*");
      conn.setRequestProperty("Accept-Encoding", "identity");
      conn.setRequestProperty("Cache-Control", "no-cache, no-store, must-revalidate");
      conn.setRequestProperty("Pragma", "no-cache");
      conn.setUseCaches(false);
      conn.setConnectTimeout(30000);
      conn.setReadTimeout(30000);
      int manifestCode = conn.getResponseCode();
      Log.d(TAG, "manifest fetch " + url + " -> HTTP " + manifestCode);
      if (manifestCode != 200) return null;
      ByteArrayOutputStream baos = new ByteArrayOutputStream();
      try (InputStream in = conn.getInputStream()) {
        byte[] buf = new byte[8192];
        int n;
        while ((n = in.read(buf)) > 0) baos.write(buf, 0, n);
      }
      return new JSONObject(baos.toString("UTF-8"));
    } catch (Exception e) {
      Log.e(TAG, "fetchJson failed", e);
      return null;
    } finally {
      if (conn != null) conn.disconnect();
    }
  }

  private JSONObject readInstalledManifest() {
    try {
      if (!installedManifestFile.exists()) return null;
      return new JSONObject(readFile(installedManifestFile));
    } catch (Exception e) {
      return null;
    }
  }

  private JSONObject readBundledManifest() {
    try (InputStream in = activity.getAssets().open(BUNDLED_MANIFEST_ASSET)) {
      ByteArrayOutputStream baos = new ByteArrayOutputStream();
      byte[] buf = new byte[8192];
      int n;
      while ((n = in.read(buf)) > 0) baos.write(buf, 0, n);
      return new JSONObject(baos.toString("UTF-8"));
    } catch (Exception e) {
      return null;
    }
  }

  private void writeInstalledManifest(JSONObject m) {
    try {
      writeFile(installedManifestFile, m.toString());
    } catch (Exception ignored) {}
  }

  private void ensureDirs() {
    if (!webAssetsRoot.exists()) webAssetsRoot.mkdirs();
    if (!currentDir.exists()) currentDir.mkdirs();
  }

  /*
   * أصل الإنتاج الموثوق فقط — لا تجاوز عبر SharedPreferences (كان يسمح لبناء debug
   * بتحويل المحدّث إلى خادم مُسيطِر). يمنع هذا أي «backdoor» لتنزيل موارد من
   * مصدر غير موثوق.
   */
  private String manifestUrl() {
    return MANIFEST_URL;
  }

  private String baseUrl() {
    return PRODUCTION_BASE_URL;
  }

  private static String readFile(File f) throws Exception {
    try (InputStream in = new FileInputStream(f)) {
      ByteArrayOutputStream baos = new ByteArrayOutputStream();
      byte[] buf = new byte[8192];
      int n;
      while ((n = in.read(buf)) > 0) baos.write(buf, 0, n);
      return baos.toString("UTF-8");
    }
  }

  private static void writeFile(File f, String content) throws Exception {
    File parent = f.getParentFile();
    if (parent != null) parent.mkdirs();
    try (OutputStream out = new FileOutputStream(f)) {
      out.write(content.getBytes("UTF-8"));
    }
  }

  private static String sha256File(File file) throws Exception {
    MessageDigest md = MessageDigest.getInstance("SHA-256");
    try (InputStream in = new FileInputStream(file)) {
      byte[] buf = new byte[65536];
      int n;
      while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
    }
    byte[] d = md.digest();
    StringBuilder sb = new StringBuilder();
    for (byte b : d) sb.append(String.format("%02x", b));
    return sb.toString();
  }

  private static void deleteDir(File dir) {
    if (dir == null || !dir.exists()) return;
    if (dir.isDirectory()) {
      File[] children = dir.listFiles();
      if (children != null) for (File c : children) deleteDir(c);
    }
    dir.delete();
  }

  private static void copyFile(File src, File dst) throws Exception {
    try (InputStream in = new FileInputStream(src); OutputStream out = new FileOutputStream(dst)) {
      byte[] buf = new byte[65536];
      int n;
      while ((n = in.read(buf)) > 0) out.write(buf, 0, n);
    }
  }

  private void showToast(final String msg) {
    if (silent) return;
    activity.runOnUiThread(() -> Toast.makeText(activity, msg, Toast.LENGTH_LONG).show());
  }

  private static final String[] PROTECTED_PATHS = new String[] {
      "user-data", "settings", "quran/user", "recitation/user",
      "sessions", "session", "db", "database", "databases", "indexeddb",
      "user", "storage"
  };

  private boolean isProtectedPath(String path) {
    if (path == null) return false;
    String p = path.replace('\\', '/').toLowerCase().trim();
    while (p.startsWith("/")) p = p.substring(1);
    while (p.endsWith("/")) p = p.substring(0, p.length() - 1);
    if (p.isEmpty()) return false;
    String[] segments = p.split("/");
    // Match the TypeScript PROTECTED_PATHS set (exact equality or prefix),
    // plus sessions/DB-related paths, anywhere in the path.
    for (String pp : PROTECTED_PATHS) {
      String joined = pp;
      if (p.equals(joined) || p.startsWith(joined + "/")) return true;
    }
    for (String pp : PROTECTED_PATHS) {
      String[] ppSegs = pp.split("/");
      if (containsSegments(segments, ppSegs)) return true;
    }
    if (p.endsWith(".user.json")) return true;
    if (p.endsWith(".db") || p.endsWith(".sqlite") || p.endsWith(".sqlite3")
        || p.endsWith(".indexeddb")) return true;
    return false;
  }

  private static boolean containsSegments(String[] haystack, String[] needle) {
    if (needle.length == 0 || haystack.length < needle.length) return false;
    outer:
    for (int i = 0; i <= haystack.length - needle.length; i++) {
      for (int j = 0; j < needle.length; j++) {
        if (!haystack[i + j].equals(needle[j])) continue outer;
      }
      return true;
    }
    return false;
  }

  /**
   * Returns a File in application-private storage if an updated copy exists,
   * otherwise null (caller falls back to APK assets).
   */
  public File resolveUpdatedFile(String relativePath) {
    if (relativePath == null || relativePath.contains("..")) return null;
    String p = relativePath.startsWith("/") ? relativePath.substring(1) : relativePath;
    File f = new File(currentDir, p);
    if (f.exists() && f.isFile()) return f;
    /*
     * مسارات المانيفست لا تحمل بادئة "www/" (assets/app.js) بينما WebView يطلب
     * الأصول كـ www/assets/app.js. بدون هذا التجريب كانت الملفات المنزَّلة تُخزَّن
     * في current/assets/… ولا يجدها العرض أبدًا، فيظل التطبيق يقدّم نسخة الـAPK
     * القديمة ويظهر خطأ عدم تطابق الحجم في مسار تحديث الويب.
     */
    if (p.startsWith("www/")) {
      File alt = new File(currentDir, p.substring(4));
      if (alt.exists() && alt.isFile()) return alt;
    }
    return null;
  }
}