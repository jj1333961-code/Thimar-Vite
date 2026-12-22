package app.thimar.quran;

import android.app.Activity;
import android.content.Context;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import com.google.android.gms.tasks.Task;
import com.google.firebase.messaging.FirebaseMessaging;

import org.json.JSONObject;

import java.lang.ref.WeakReference;

/**
 * الجسر الأصلي بين صفحة ثمار (WebView) وإشعارات FCM.
 *
 * الواجهة تُستخدم من src/lib/nativePush.ts عبر window.ThimarNative، والأحداث
 * تصل إلى الصفحة عبر window.__thimarPushBridge(event, payload).
 */
public class PushBridge {
  static final int REQUEST_NOTIFICATIONS = 4201;

  private static WeakReference<WebView> webViewRef = new WeakReference<>(null);
  private static WeakReference<Activity> activityRef = new WeakReference<>(null);
  private static String pendingUrl = null;
  /** لا تُتاح الوظائف الحساسة إلا عندما تكون الصفحة على نطاق ثمار. */
  private static volatile boolean trustedOrigin = false;
  private static volatile String activeConversationId = null;
  private static volatile boolean messagePreviewEnabled = true;
  private static final Handler MAIN = new Handler(Looper.getMainLooper());

  private final Activity activity;

  PushBridge(Activity activity) {
    this.activity = activity;
    activityRef = new WeakReference<>(activity);
  }

  static void attach(WebView webView, Activity activity) {
    webViewRef = new WeakReference<>(webView);
    activityRef = new WeakReference<>(activity);
  }

  static void detach() {
    webViewRef = new WeakReference<>(null);
    trustedOrigin = false;
  }

  /** يُستدعى من النشاط عند كل تنقّل: هل الصفحة الحالية على نطاق التطبيق؟ */
  static void setTrustedOrigin(boolean trusted) {
    trustedOrigin = trusted;
  }

  /**
   * هل الصفحة الحالية على نطاق ثمار؟ تُستخدم من الجسور الأخرى (النافذة العائمة
   * والتشخيص) قبل تنفيذ أي عملية حساسة، ولا تُتاح عبر واجهة JavaScript.
   */
  static boolean isTrustedOrigin() {
    return trustedOrigin;
  }

  private static boolean allowed() {
    return isTrustedOrigin();
  }

  /** يرسل حدثًا إلى الصفحة إن كانت مفتوحة (من أي خيط). */
  static void dispatch(final String event, final String payloadJson) {
    MAIN.post(() -> {
      WebView view = webViewRef.get();
      if (view == null) return;
      String script = "window.__thimarPushBridge && window.__thimarPushBridge("
          + JSONObject.quote(event) + "," + (payloadJson == null ? "{}" : payloadJson) + ")";
      try {
        view.evaluateJavascript(script, null);
      } catch (Exception error) {
        LaunchLog.add(view.getContext(), "تعذّر إبلاغ الصفحة بحدث " + event + ": " + error.getMessage());
      }
    });
  }

  /** رابط إشعار لم يُستهلك بعد (فتح التطبيق من إشعار وهو مغلق). */
  static void setPendingUrl(String url) {
    pendingUrl = url;
  }

  static String consumePendingUrl() {
    String value = pendingUrl;
    pendingUrl = null;
    return value;
  }

  static String peekPendingUrl() {
    return pendingUrl;
  }

  /* ------------------------- واجهة الصفحة ------------------------- */

  @JavascriptInterface
  public String platform() {
    return "android";
  }

  @JavascriptInterface
  public String appVersion() {
    return BuildConfig.VERSION_NAME;
  }

  @JavascriptInterface
  public int appVersionCode() {
    return BuildConfig.VERSION_CODE;
  }

  @JavascriptInterface
  public String locale() {
    try {
      android.content.res.Configuration cfg = activity.getResources().getConfiguration();
      java.util.Locale loc = null;
      if (android.os.Build.VERSION.SDK_INT >= android.os.Build.VERSION_CODES.N) {
        loc = cfg.getLocales().get(0);
      } else {
        loc = cfg.locale;
      }
      if (loc == null) return "";
      String tag = loc.toLanguageTag();
      return tag == null ? "" : tag;
    } catch (Exception ignored) {
      return "";
    }
  }

  @JavascriptInterface
  public int getInstalledVersionCode() {
    return BuildConfig.VERSION_CODE;
  }

  @JavascriptInterface
  public String deviceId() {
    return allowed() ? TokenSync.deviceId(activity) : "";
  }

  @JavascriptInterface
  public String accountId() {
    String value = TokenSync.accountId(activity);
    return value == null ? "" : value;
  }

  /** granted | denied | prompt */
  @JavascriptInterface
  public String permission() {
    if (!allowed()) return "denied";
    if (NotificationHelper.canPost(activity)) return "granted";
    if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
        && activity.shouldShowRequestPermissionRationale(android.Manifest.permission.POST_NOTIFICATIONS)) {
      return "prompt";
    }
    return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU ? "prompt" : "denied";
  }

  @JavascriptInterface
  public boolean createChannel() {
    if (!allowed()) return false;
    NotificationHelper.ensureChannel(activity);
    return true;
  }

  /** يطلب إذن الإشعارات (أندرويد 13+). النتيجة تصل كحدث permission. */
  @JavascriptInterface
  public void requestPermission() {
    if (!allowed()) return;
    if (NotificationHelper.canPost(activity)) {
      dispatch("permission", "{\"granted\":true}");
      return;
    }
    activity.runOnUiThread(() -> {
      if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
        activity.requestPermissions(
            new String[] {android.Manifest.permission.POST_NOTIFICATIONS}, REQUEST_NOTIFICATIONS);
      } else {
        NotificationHelper.openSettings(activity);
        dispatch("permission", "{\"granted\":false}");
      }
    });
  }

  /** يجلب رمز FCM ويرسله للصفحة كحدث registration.
   *  On Play-Store-certified emulator/device images AUTHENTICATION_FAILED can be
   *  transient while Google Play services finishes registration, so retry a few
   *  times with backoff instead of failing permanently on the first attempt. */
  @JavascriptInterface
  public void register() {
    if (!allowed()) return;
    fetchFcmToken(activity, 1);
  }

  private static void fetchFcmToken(final Activity activity, final int attempt) {
    FirebaseMessaging.getInstance().getToken().addOnCompleteListener(result -> {
      if (!result.isSuccessful()) {
        String reason = result.getException() == null ? "unknown" : result.getException().getMessage();
        if (attempt < 4 && reason != null && reason.toUpperCase().contains("AUTHENTICATION_FAILED")) {
          LaunchLog.add(activity, "جلب رمز FCM فشل (محاولة " + attempt + "): " + reason + " — إعادة المحاولة");
          MAIN.postDelayed(() -> fetchFcmToken(activity, attempt + 1), 3000L * attempt);
          return;
        }
        LaunchLog.add(activity, "تعذّر جلب رمز FCM: " + reason);
        dispatch("registrationError", "{\"message\":" + JSONObject.quote(String.valueOf(reason)) + "}");
        return;
      }
      String token = result.getResult();
      TokenSync.saveToken(activity, token);
      dispatch("registration", "{\"value\":" + JSONObject.quote(token) + "}");
    });
  }

  @JavascriptInterface
  public String token() {
    if (!allowed()) return "";
    String value = TokenSync.token(activity);
    return value == null ? "" : value;
  }

  /** يربط الجهاز بالحساب المسجّل حاليًا (يُستدعى عند الدخول وتغيّر الحساب). */
  @JavascriptInterface
  public void setAccount(String accountId) {
    if (!allowed()) return;
    TokenSync.setAccount(activity, accountId);
  }

  /** يحفظ برهان ربط الجهاز (hash كلمة المرور) لاستخدامه في طلبات FCM الآمنة. */
  @JavascriptInterface
  public void setAccountSecret(String secret) {
    if (!allowed()) return;
    TokenSync.saveAccountSecret(activity, secret);
  }

  /** يلغي ربط الجهاز ويحذف الرمز (تسجيل الخروج). */
  @JavascriptInterface
  public void clearAccount() {
    if (!allowed()) return;
    TokenSync.clearAccount(activity);
  }

  @JavascriptInterface
  public void deleteToken() {
    if (!allowed()) return;
    FirebaseMessaging.getInstance().deleteToken().addOnCompleteListener(result ->
        dispatch("registrationDeleted", "{\"ok\":" + result.isSuccessful() + "}"));
  }

  @JavascriptInterface
  public String takePendingUrl() {
    if (!allowed()) return "";
    String value = consumePendingUrl();
    return value == null ? "" : value;
  }

  @JavascriptInterface
  public void openNotificationSettings() {
    if (!allowed()) return;
    NotificationHelper.openSettings(activity);
  }

  /** يعرض إشعارًا محليًا من التطبيق (رسالة جديدة أو رد المساعد الذكي) في الخلفية. */
  @JavascriptInterface
  public void showNotification(String title, String body, String url, String tag) {
    if (!allowed()) return;
    Activity current = activityRef.get();
    if (current == null) return;
    final Context app = current.getApplicationContext();
    final String safeTag = (tag == null || tag.trim().isEmpty()) ? "thimar-local" : tag.trim();
    MAIN.post(() -> NotificationHelper.show(app, title, body, url, safeTag));
  }

  @JavascriptInterface
  public void setActiveConversation(String conversationId) {
    if (!allowed()) return;
    activeConversationId = (conversationId == null || conversationId.trim().isEmpty()) ? null : conversationId.trim();
  }

  public static String activeConversation() {
    return activeConversationId;
  }

  @JavascriptInterface
  public void setMessagePreviewEnabled(boolean enabled) {
    if (!allowed()) return;
    messagePreviewEnabled = enabled;
  }

  public static boolean messagePreviewEnabled() {
    return messagePreviewEnabled;
  }

  /** يمنع/يسمح بإطفاء الشاشة أثناء قراءة المصحف أو تحفة الأطفال. */
  @JavascriptInterface
  public void setKeepScreenOn(final boolean enabled) {
    if (!allowed()) return;
    MAIN.post(() -> {
      Activity activity = activityRef.get();
      if (activity == null) return;
      try {
        if (enabled) {
          activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        } else {
          activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        }
      } catch (Exception error) {
        LaunchLog.add(activity, "تعذّر تغيير إبقاء الشاشة مفتوحة: " + error.getMessage());
      }
    });
  }

  /** يجدول إشعارات الحفظ محليًا (AlarmManager) لتعمل بعد إغلاق التطبيق. */
  @JavascriptInterface
  public boolean scheduleHifz(String json) {
    if (!allowed()) return false;
    Activity current = activityRef.get();
    if (current == null) return false;
    NotificationHelper.ensureChannel(current);
    return HifzNotificationScheduler.schedule(current.getApplicationContext(), json);
  }

  /** يلغي كل إشعارات الحفظ المجدولة. */
  @JavascriptInterface
  public void cancelHifz() {
    if (!allowed()) return;
    Activity current = activityRef.get();
    if (current == null) return;
    HifzNotificationScheduler.cancel(current.getApplicationContext());
  }

  @JavascriptInterface
  public void log(String message) {
    LaunchLog.add(activity, "JS: " + message);
  }

  static void handlePermissionResult(Activity activity, int requestCode, boolean granted) {
    if (requestCode != REQUEST_NOTIFICATIONS) return;
    if (granted) NotificationHelper.ensureChannel(activity);
    dispatch("permission", "{\"granted\":" + granted + "}");
    LaunchLog.add(activity, "إذن الإشعارات: " + (granted ? "ممنوح" : "مرفوض"));
  }

  static Context context() {
    Activity current = activityRef.get();
    return current == null ? null : current.getApplicationContext();
  }
}
