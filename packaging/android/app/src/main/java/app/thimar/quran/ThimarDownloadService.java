package app.thimar.quran;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.os.IBinder;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.BufferedInputStream;
import java.io.BufferedOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.regex.Pattern;

/**
 * تنزيل تحديث APK بأسلوب تطبيقات أندرويد الاحترافية.
 *
 * - خدمة أمامية (foreground) تُكمل التنزيل بعد مغادرة التطبيق أو قفل الشاشة.
 * - إشعار مستمر يعرض النسبة والحجم والسرعة، مع إيقاف مؤقت/استئناف/إلغاء.
 * - استئناف عبر HTTP Range مع التحقق من الحجم.
 * - تحقق SHA-256 إلزامي قبل السماح بفتح المُثبّت؛ لا تثبيت صامت إطلاقًا.
 * - الإلغاء يحذف ملف التحديث المؤقت فقط، ولا يمس التطبيق المثبّت أو بياناته.
 */
public class ThimarDownloadService extends Service {

    private static final String TAG = "ThimarDownload";
    public static final String ACTION_START = "app.thimar.quran.download.START";
    public static final String ACTION_PAUSE = "app.thimar.quran.download.PAUSE";
    public static final String ACTION_RESUME = "app.thimar.quran.download.RESUME";
    public static final String ACTION_CANCEL = "app.thimar.quran.download.CANCEL";
    public static final String ACTION_INSTALL = "app.thimar.quran.download.INSTALL";
    public static final String EXTRA_METADATA_URL = "metadata_url";

    private static final String CHANNEL_ID = "thimar_downloads";
    private static final int NOTIFICATION_ID = 4101;
    private static final int INSTALL_NOTIFICATION_ID = 4102;
    private static final String PREFS = "thimar_download_state";
    private static final String SITE_ORIGIN = "https://thimar.freebuff.page";
    private static final String RELEASE_PREFIX =
            "https://github.com/jj1333961-code/Thimar-Vite/releases/download/";
    private static final Pattern SHA256 = Pattern.compile("^[a-fA-F0-9]{64}$");
    private static final Pattern FILE_NAME = Pattern.compile("^[A-Za-z0-9._-]+\\.apk$");

    private static final AtomicBoolean running = new AtomicBoolean(false);
    private volatile boolean paused = false;
    private volatile boolean cancelled = false;
    private volatile HttpURLConnection connection;
    private Thread worker;
    private volatile boolean waitingForNetwork = false;
    private int retryCount = 0;
    private ConnectivityManager.NetworkCallback networkCallback;
    private static Bitmap cachedLogo;

    private static final class Release {
        int versionCode;
        String versionName;
        long size;
        String sha256;
        String url;
        String fileName;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        createChannel();
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String action = intent == null ? "" : String.valueOf(intent.getAction());
        /* إعادة تشغيل الخدمة من النظام (أو من إشعار) بلا نيّة: نستأنف من الحالة
           المحفوظة بدل البدء من الصفر أو تجاهل التنزيل. */
        if (action.isEmpty()) {
            String saved = getSharedPreferences(PREFS, MODE_PRIVATE).getString("state", "");
            String metadata = currentMetadata();
            if (!metadata.isEmpty() && !"complete".equals(saved) && !"idle".equals(saved)) {
                startForegroundSafely(buildProgressNotification("جارٍ استئناف التنزيل…", 0, 0, 0, true, false));
                startWorker(metadata);
                return START_STICKY;
            }
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_PAUSE.equals(action)) {
            paused = true;
            disconnect();
            showPaused();
            return START_NOT_STICKY;
        }
        if (ACTION_RESUME.equals(action)) {
            paused = false;
            if (worker == null || !worker.isAlive()) {
                startForegroundSafely(buildProgressNotification("جارٍ استئناف التنزيل…", 0, 0, 0, true, false));
                startWorker(currentMetadata());
            } else {
                showProgressNotification(0, 0, 0, "جارٍ الاستئناف…");
            }
            return START_NOT_STICKY;
        }
        if (ACTION_CANCEL.equals(action)) {
            cancelled = true;
            paused = false;
            disconnect();
            deleteTemporaryFiles();
            cancelNotifications();
            stopForeground(true);
            stopSelf();
            return START_NOT_STICKY;
        }
        if (ACTION_INSTALL.equals(action)) {
            installDownloaded();
            return START_NOT_STICKY;
        }

        String metadata = intent == null ? "" : intent.getStringExtra(EXTRA_METADATA_URL);
        startForegroundSafely(buildProgressNotification("جارٍ تجهيز التحديث…", 0, 0, 0, true, false));
        if (metadata != null && !metadata.trim().isEmpty()) {
            getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                    .putString("metadata_url", metadata.trim()).apply();
        }
        startWorker(metadata);
        return START_STICKY;
    }

    private String currentMetadata() {
        return getSharedPreferences(PREFS, MODE_PRIVATE).getString("metadata_url", "");
    }

    private synchronized void startWorker(String metadataUrl) {
        if (running.get()) return;
        if (!isTrustedMetadataSource(metadataUrl)) {
            fail("مصدر بيانات التحديث غير موثوق. لم يبدأ التنزيل.");
            return;
        }
        running.set(true);
        paused = false;
        cancelled = false;
        worker = new Thread(() -> {
            try {
                download(metadataUrl);
            } catch (Exception error) {
                if (!cancelled && !paused) {
                    Log.w(TAG, "download interrupted; will retry", error);
                    waitForNetwork();
                }
            } finally {
                running.set(false);
            }
        }, "ThimarApkDownload");
        worker.start();
    }

    private boolean isTrustedMetadataSource(String value) {
        if (value == null) return false;
        String url = value.trim();
        return ("https://thimar.freebuff.page/updates/android.json".equals(url)
                || "/updates/android.json".equals(url)
                || url.startsWith(SITE_ORIGIN + "/updates/android.json"));
    }

    private boolean isTrustedDownloadUrl(String value) {
        if (value == null) return false;
        String url = value.trim();
        return url.startsWith("https://")
                && (url.startsWith(RELEASE_PREFIX) || url.startsWith(SITE_ORIGIN + "/"));
    }

    private Release fetchRelease(String metadataUrl) throws Exception {
        String absolute = metadataUrl.startsWith("/") ? SITE_ORIGIN + metadataUrl : metadataUrl;
        HttpURLConnection c = (HttpURLConnection) new URL(absolute).openConnection();
        c.setConnectTimeout(15000);
        c.setReadTimeout(20000);
        c.setRequestProperty("Cache-Control", "no-cache");
        c.setRequestProperty("User-Agent", "ThimarUpdater/4");
        try {
            if (!"https".equalsIgnoreCase(c.getURL().getProtocol())) throw new IOException("HTTPS required");
            if (c.getResponseCode() != 200) throw new IOException("Metadata HTTP " + c.getResponseCode());
            String body;
            try (InputStream in = new BufferedInputStream(c.getInputStream());
                 java.io.ByteArrayOutputStream out = new java.io.ByteArrayOutputStream()) {
                byte[] buffer = new byte[8192];
                int read;
                long total = 0;
                while ((read = in.read(buffer)) != -1) {
                    total += read;
                    if (total > 512 * 1024) throw new IOException("Metadata too large");
                    out.write(buffer, 0, read);
                }
                body = out.toString("UTF-8");
            }
            JSONObject meta = new JSONObject(body);
            if (!meta.optBoolean("available", false)) throw new IOException("No update available");
            if (!"app.thimar.quran".equals(meta.optString("packageName", ""))) throw new IOException("Wrong package");
            Release release = new Release();
            release.versionCode = meta.optInt("versionCode", 0);
            release.versionName = meta.optString("versionName", "");
            release.size = meta.optLong("fileSize", 0);
            release.sha256 = meta.optString("sha256", "").toLowerCase(Locale.US).trim();
            release.url = meta.optString("downloadUrl", "").trim();
            release.fileName = meta.optString("fileName", "").trim();
            if (release.versionCode <= BuildConfig.VERSION_CODE) throw new IOException("Already current");
            if (release.size < 1024L * 1024L) throw new IOException("Invalid size");
            if (!SHA256.matcher(release.sha256).matches()) throw new IOException("Invalid checksum");
            if (!FILE_NAME.matcher(release.fileName).matches()) throw new IOException("Invalid file name");
            if (!isTrustedDownloadUrl(release.url)) throw new IOException("Untrusted download URL");
            String last = Uri.parse(release.url).getLastPathSegment();
            if (last == null || !last.equals(release.fileName)) throw new IOException("File name mismatch");
            return release;
        } finally {
            c.disconnect();
        }
    }

    private File downloadDir() {
        File dir = getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        if (dir == null) dir = new File(getFilesDir(), "updates");
        if (!dir.exists()) dir.mkdirs();
        return dir;
    }

    private File partFile(Release release) {
        return new File(downloadDir(), release.fileName + "." + release.versionCode + ".part");
    }

    private File finalFile(Release release) {
        return new File(downloadDir(), release.fileName + "." + release.versionCode + ".apk");
    }

    private void download(String metadataUrl) throws Exception {
        Release release = fetchRelease(metadataUrl);
        waitingForNetwork = false;
        retryCount = 0;
        unregisterNetworkCallback();
        File part = partFile(release);
        File target = finalFile(release);

        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String savedSha = prefs.getString("sha256", "");
        int savedVersion = prefs.getInt("versionCode", 0);
        if (savedVersion != release.versionCode || !release.sha256.equals(savedSha)) {
            deleteQuietly(part);
            deleteQuietly(target);
            prefs.edit()
                    .putInt("versionCode", release.versionCode)
                    .putString("versionName", release.versionName)
                    .putString("sha256", release.sha256)
                    .putLong("expectedSize", release.size)
                    .putString("fileName", release.fileName)
                    .putString("downloadUrl", release.url)
                    .apply();
        }

        if (target.exists() && target.length() == release.size && release.sha256.equals(sha256(target))) {
            complete(release, target);
            return;
        }

        long existing = part.exists() ? part.length() : 0;
        if (existing > release.size) {
            deleteQuietly(part);
            existing = 0;
        }
        HttpURLConnection c = (HttpURLConnection) new URL(release.url).openConnection();
        connection = c;
        c.setConnectTimeout(20000);
        c.setReadTimeout(30000);
        c.setInstanceFollowRedirects(true);
        c.setRequestProperty("User-Agent", "ThimarUpdater/4");
        c.setRequestProperty("Accept-Encoding", "identity");
        if (existing > 0) c.setRequestProperty("Range", "bytes=" + existing + "-");
        try {
            int status = c.getResponseCode();
            if (status != 200 && status != 206) throw new IOException("Download HTTP " + status);
            boolean append = status == 206 && existing > 0;
            if (!append) {
                deleteQuietly(part);
                existing = 0;
            }
            long contentLength = c.getContentLengthLong();
            long total = release.size > 0 ? release.size : (append ? existing + contentLength : contentLength);
            long done = existing;
            long startedAt = SystemClock.elapsedRealtime();
            long lastNotify = 0;

            try (InputStream in = new BufferedInputStream(c.getInputStream());
                 FileOutputStream fos = new FileOutputStream(part, append);
                 BufferedOutputStream out = new BufferedOutputStream(fos, 64 * 1024)) {
                byte[] buffer = new byte[64 * 1024];
                int read;
                while ((read = in.read(buffer)) != -1) {
                    if (cancelled || paused) break;
                    out.write(buffer, 0, read);
                    done += read;
                    long now = SystemClock.elapsedRealtime();
                    if (now - lastNotify >= 700 || done >= total) {
                        lastNotify = now;
                        long elapsed = Math.max(1, now - startedAt);
                        long speed = Math.max(0, (done - existing) * 1000L / elapsed);
                        showProgressNotification(done, total, speed, "جارٍ تنزيل تحديث ثمار…");
                    }
                }
                out.flush();
                fos.getFD().sync();
            }
        } finally {
            connection = null;
            c.disconnect();
        }

        if (cancelled) {
            deleteQuietly(part);
            return;
        }
        if (paused) {
            showPaused();
            return;
        }
        long length = part.length();
        if (length != release.size) {
            fail("التنزيل غير مكتمل (" + length + " من " + release.size + " بايت). لم يُثبَّت أي ملف.");
            return;
        }
        showProgressNotification(length, release.size, 0, "جارٍ التحقق من سلامة الملف…");
        String actual = sha256(part);
        if (!release.sha256.equalsIgnoreCase(actual)) {
            deleteQuietly(part);
            fail("فشل التحقق من بصمة الملف. حُذف التنزيل ولم يُفتح المُثبّت.");
            return;
        }
        if (!part.renameTo(target)) {
            deleteQuietly(part);
            fail("تعذّر حفظ ملف التحديث. أعد المحاولة.");
            return;
        }
        complete(release, target);
    }

    private void complete(Release release, File target) {
        waitingForNetwork = false;
        unregisterNetworkCallback();
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putString("path", target.getAbsolutePath())
                .putString("state", "complete")
                .apply();
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationCompat.Builder builder = baseBuilder()
                .setContentTitle("تحديث ثمار جاهز للتثبيت")
                .setContentText("الإصدار " + release.versionName + " — تم التحقق من الملف")
                .setSmallIcon(R.drawable.ic_stat_thimar)
                .setOngoing(false)
                .setAutoCancel(true)
                .setContentIntent(installPendingIntent())
                .addAction(R.drawable.ic_stat_thimar, "تثبيت التحديث", installPendingIntent())
                .addAction(R.drawable.ic_adhan_close, "حذف الملف", cancelPendingIntent());
        manager.notify(INSTALL_NOTIFICATION_ID, builder.build());
        stopForeground(true);
        stopSelf();
    }

    private void installDownloaded() {
        File file = downloadedFile();
        if (file == null || !file.exists()) {
            fail("ملف التحديث غير موجود. أعد التنزيل.");
            return;
        }
        /*
         * لا تثبيت صامت: نفتح مُثبّت النظام فقط. أندرويد يتحقق من توقيع الحزمة
         * ويطلب موافقة المستخدم. إن لم يُمنح إذن المصدر نفتح الإعدادات الرسمية.
         */
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            Intent settingsIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName()));
            settingsIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(settingsIntent);
            showInstallBlockedNotification();
            return;
        }
        try {
            Uri uri = FileProvider.getUriForFile(this, getPackageName() + ".fileprovider", file);
            Intent intent = new Intent(Intent.ACTION_VIEW);
            intent.setDataAndType(uri, "application/vnd.android.package-archive");
            intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
            startActivity(intent);
        } catch (Exception error) {
            Log.w(TAG, "installer hand-off failed", error);
            fail("تعذّر فتح مُثبّت أندرويد. أعد التنزيل ثم حاول مرة أخرى.");
        }
    }

    private void showInstallBlockedNotification() {
        NotificationCompat.Builder builder = baseBuilder()
                .setContentTitle("يلزم السماح بتثبيت التحديث")
                .setContentText("فعّل «السماح من هذا المصدر» لتطبيق ثمار ثم اضغط تثبيت.")
                .setSmallIcon(R.drawable.ic_stat_thimar)
                .setOngoing(false)
                .setAutoCancel(true)
                .addAction(R.drawable.ic_stat_thimar, "إعدادات التثبيت", installPendingIntent());
        ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE))
                .notify(INSTALL_NOTIFICATION_ID, builder.build());
    }

    private File downloadedFile() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        String path = prefs.getString("path", "");
        if (!path.isEmpty()) {
            File file = new File(path);
            if (file.exists()) return file;
        }
        int version = prefs.getInt("versionCode", 0);
        String name = prefs.getString("fileName", "");
        if (version > 0 && !name.isEmpty()) {
            File file = new File(downloadDir(), name + "." + version + ".apk");
            if (file.exists()) return file;
        }
        return null;
    }

    private void deleteTemporaryFiles() {
        SharedPreferences prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        int version = prefs.getInt("versionCode", 0);
        String name = prefs.getString("fileName", "");
        if (version > 0 && !name.isEmpty()) {
            deleteQuietly(new File(downloadDir(), name + "." + version + ".part"));
            deleteQuietly(new File(downloadDir(), name + "." + version + ".apk"));
        }
        String path = prefs.getString("path", "");
        if (!path.isEmpty()) deleteQuietly(new File(path));
        prefs.edit().remove("path").remove("state").apply();
    }

    /**
     * لا نُسقط التنزيل عند انقطاع الشبكة: نحفظ التقدم وننتظر عودة الاتصال.
     * تُستأنف التحميلة عبر HTTP Range تلقائيًا، مع إعادة محاولة دورية احتياطية.
     */
    private void waitForNetwork() {
        if (cancelled) return;
        waitingForNetwork = true;
        paused = false;
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putString("state", "waiting")
                .apply();
        showWaiting();
        registerNetworkCallback();
        scheduleRetry();
    }

    private void scheduleRetry() {
        if (cancelled) return;
        long delay = Math.min(60000L, 10000L * Math.max(1, retryCount + 1));
        new android.os.Handler(getMainLooper()).postDelayed(() -> {
            if (cancelled || !waitingForNetwork) return;
            retryCount++;
            startWorker(currentMetadata());
        }, delay);
    }

    private void registerNetworkCallback() {
        if (networkCallback != null) return;
        try {
            ConnectivityManager manager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
            if (manager == null) return;
            networkCallback = new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    if (cancelled || !waitingForNetwork) return;
                    retryCount = 0;
                    startWorker(currentMetadata());
                }
            };
            manager.registerDefaultNetworkCallback(networkCallback);
        } catch (Exception error) {
            Log.w(TAG, "network callback unavailable", error);
            networkCallback = null;
        }
    }

    private void unregisterNetworkCallback() {
        ConnectivityManager manager = (ConnectivityManager) getSystemService(Context.CONNECTIVITY_SERVICE);
        if (manager != null && networkCallback != null) {
            try { manager.unregisterNetworkCallback(networkCallback); } catch (Exception ignored) { /* ignore */ }
        }
        networkCallback = null;
    }

    private void showWaiting() {
        NotificationCompat.Builder builder = baseBuilder()
                .setContentTitle("تحديث ثمار — بانتظار الإنترنت")
                .setContentText("التقدم محفوظ وسيُستكمل تلقائيًا عند عودة الاتصال.")
                .setSmallIcon(R.drawable.ic_stat_thimar)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(appPendingIntent())
                .addAction(R.drawable.ic_adhan_close, "إلغاء", cancelPendingIntent());
        long total = getSharedPreferences(PREFS, MODE_PRIVATE).getLong("expectedSize", 0);
        long done = getSharedPreferences(PREFS, MODE_PRIVATE).getLong("done", 0);
        if (total > 0) {
            int percent = (int) Math.min(100, Math.max(0, done * 100 / total));
            builder.setProgress(100, percent, false);
            builder.setSubText(percent + "%");
        } else {
            builder.setProgress(0, 0, true);
        }
        ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE))
                .notify(NOTIFICATION_ID, builder.build());
    }

    private void fail(String message) {
        unregisterNetworkCallback();
        NotificationCompat.Builder builder = baseBuilder()
                .setContentTitle("تعذّر تحديث ثمار")
                .setContentText(message)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(message))
                .setSmallIcon(R.drawable.ic_stat_thimar)
                .setOngoing(false)
                .setAutoCancel(true)
                .setContentIntent(appPendingIntent())
                .addAction(R.drawable.ic_stat_thimar, "إعادة المحاولة", startPendingIntent());
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString("state", "failed").apply();
        ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE))
                .notify(NOTIFICATION_ID, builder.build());
        stopForeground(true);
        stopSelf();
    }

    private void showPaused() {
        NotificationCompat.Builder builder = baseBuilder()
                .setContentTitle("تحديث ثمار متوقف مؤقتًا")
                .setContentText("التقدم محفوظ. اضغط استئناف لمتابعة التنزيل.")
                .setSmallIcon(R.drawable.ic_stat_thimar)
                .setOngoing(true)
                .setContentIntent(appPendingIntent())
                .addAction(R.drawable.ic_stat_thimar, "استئناف", resumePendingIntent())
                .addAction(R.drawable.ic_adhan_close, "إلغاء", cancelPendingIntent());
        ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE))
                .notify(NOTIFICATION_ID, builder.build());
    }

    private Notification buildProgressNotification(String text, long done, long total, long speed, boolean indeterminate, boolean withPause) {
        NotificationCompat.Builder builder = baseBuilder()
                .setContentTitle("تحديث ثمار")
                .setContentText(text)
                .setSmallIcon(R.drawable.ic_stat_thimar)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(appPendingIntent())
                .addAction(withPause ? R.drawable.ic_adhan_pause : R.drawable.ic_stat_thimar,
                        withPause ? "إيقاف مؤقت" : "استئناف",
                        withPause ? pausePendingIntent() : resumePendingIntent())
                .addAction(R.drawable.ic_adhan_close, "إلغاء", cancelPendingIntent());
        if (total > 0) {
            int percent = (int) Math.min(100, Math.max(0, done * 100 / total));
            builder.setProgress(100, percent, false);
            builder.setSubText(percent + "%");
        } else if (indeterminate) {
            builder.setProgress(0, 0, true);
        }
        return builder.build();
    }

    private void showProgressNotification(long done, long total, long speed, String text) {
        int percent = total > 0 ? (int) Math.min(100, done * 100 / total) : 0;
        String detail = humanSize(done) + " / " + humanSize(total);
        if (speed > 0) detail += " • " + humanSize(speed) + "/ث";
        long etaSeconds = speed > 0 && total > done ? (total - done) / speed : -1;
        if (etaSeconds > 0) detail += " • متبقٍ " + humanDuration(etaSeconds);
        getSharedPreferences(PREFS, MODE_PRIVATE).edit()
                .putString("state", "downloading")
                .putLong("done", done)
                .putLong("total", total)
                .putLong("speed", speed)
                .putLong("updatedAt", System.currentTimeMillis())
                .apply();
        NotificationCompat.Builder builder = baseBuilder()
                .setContentTitle("تحديث ثمار — " + percent + "%")
                .setContentText(detail)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(detail))
                .setSmallIcon(R.drawable.ic_stat_thimar)
                .setOngoing(true)
                .setOnlyAlertOnce(true)
                .setContentIntent(appPendingIntent())
                .setProgress(100, percent, total <= 0)
                .addAction(R.drawable.ic_adhan_pause, "إيقاف مؤقت", pausePendingIntent())
                .addAction(R.drawable.ic_adhan_close, "إلغاء", cancelPendingIntent());
        ((NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE))
                .notify(NOTIFICATION_ID, builder.build());
    }

    private NotificationCompat.Builder baseBuilder() {
        return new NotificationCompat.Builder(this, CHANNEL_ID)
                .setPriority(NotificationCompat.PRIORITY_LOW)
                .setCategory(NotificationCompat.CATEGORY_PROGRESS)
                .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                .setLargeIcon(appLogo());
    }

    /** شعار التطبيق في الإشعار (أيقونة كبيرة) مع أيقونة الحالة الصغيرة. */
    private Bitmap appLogo() {
        if (cachedLogo == null) {
            try {
                cachedLogo = BitmapFactory.decodeResource(getResources(), R.mipmap.ic_launcher);
            } catch (Exception error) {
                Log.w(TAG, "logo decode failed", error);
            }
        }
        return cachedLogo;
    }

    private PendingIntent appPendingIntent() {
        Intent intent = new Intent(this, WebFallbackActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(this, 1, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent servicePendingIntent(String action, int requestCode) {
        Intent intent = new Intent(this, ThimarDownloadService.class).setAction(action);
        return PendingIntent.getService(this, requestCode, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private PendingIntent pausePendingIntent() { return servicePendingIntent(ACTION_PAUSE, 2); }
    private PendingIntent resumePendingIntent() { return servicePendingIntent(ACTION_RESUME, 3); }
    private PendingIntent cancelPendingIntent() { return servicePendingIntent(ACTION_CANCEL, 4); }
    private PendingIntent installPendingIntent() { return servicePendingIntent(ACTION_INSTALL, 5); }
    private PendingIntent startPendingIntent() {
        Intent intent = new Intent(this, ThimarDownloadService.class)
                .setAction(ACTION_START)
                .putExtra(EXTRA_METADATA_URL, currentMetadata());
        return PendingIntent.getService(this, 6, intent,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private void startForegroundSafely(Notification notification) {
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(NOTIFICATION_ID, notification,
                        Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE
                                ? android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC
                                : 0);
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (Exception error) {
            Log.w(TAG, "foreground start failed", error);
        }
    }

    private void createChannel() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "تنزيل تحديثات ثمار", NotificationManager.IMPORTANCE_LOW);
        channel.setDescription("تقدم تنزيل تحديث التطبيق والتحقق منه");
        channel.setShowBadge(false);
        manager.createNotificationChannel(channel);
    }

    private void cancelNotifications() {
        NotificationManager manager = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        manager.cancel(NOTIFICATION_ID);
        manager.cancel(INSTALL_NOTIFICATION_ID);
    }

    private void disconnect() {
        HttpURLConnection c = connection;
        if (c != null) {
            try { c.disconnect(); } catch (Exception ignored) { /* ignore */ }
        }
    }

    private static void deleteQuietly(File file) {
        try { if (file != null && file.exists()) file.delete(); } catch (Exception ignored) { /* ignore */ }
    }

    private static String humanDuration(long seconds) {
        if (seconds < 0) return "";
        long minutes = seconds / 60;
        long rest = seconds % 60;
        if (minutes >= 60) return (minutes / 60) + " س " + (minutes % 60) + " د";
        if (minutes > 0) return minutes + " د " + rest + " ث";
        return Math.max(1, rest) + " ث";
    }

    private static String humanSize(long bytes) {
        if (bytes < 1024) return bytes + " B";
        double value = bytes;
        String[] units = {"KB", "MB", "GB"};
        int unit = -1;
        do { value /= 1024; unit++; } while (value >= 1024 && unit < units.length - 1);
        return String.format(Locale.US, "%.1f %s", value, units[unit]);
    }

    private static String sha256(File file) {
        try (InputStream in = new FileInputStream(file)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-256");
            byte[] buffer = new byte[64 * 1024];
            int read;
            while ((read = in.read(buffer)) != -1) digest.update(buffer, 0, read);
            StringBuilder hex = new StringBuilder();
            for (byte b : digest.digest()) hex.append(String.format(Locale.US, "%02x", b));
            return hex.toString();
        } catch (Exception error) {
            return "";
        }
    }

    @Override
    public void onDestroy() {
        cancelled = true;
        unregisterNetworkCallback();
        disconnect();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
