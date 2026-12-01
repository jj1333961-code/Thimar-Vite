package app.thimar.quran;

import android.app.Activity;
import android.content.Context;
import android.content.res.Configuration;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

/**
 * جسر مزامنة حجم خط نظام أندرويد (Configuration.fontScale) مع واجهة ثمار.
 *
 * يقرأ مقياس خط الجهاز (إعدادات إمكانية الوصول) ويفضحه للصفحة عبر
 * window.ThimarFontScale، ويحقن المتغير CSS --app-font-scale (و--os-font-scale)
 * في documentElement. يُستدعى при تحميل الصفحة وعند تغيّر الإعدادات
 * (onConfigurationChanged / onResume).
 */
public class FontScaleBridge {
  private final Activity activity;
  private final Handler main = new Handler(Looper.getMainLooper());

  public FontScaleBridge(Activity activity) {
    this.activity = activity;
  }

  /** مقياس خط الجهاز (1.0 = normal). */
  @JavascriptInterface
  public float getFontScale() {
    try {
      if (activity == null) return 1.0f;
      Configuration cfg = activity.getResources().getConfiguration();
      float scale = cfg.fontScale;
      if (scale <= 0f || Float.isNaN(scale) || Float.isInfinite(scale)) return 1.0f;
      // clamp to a sane range to avoid breaking layout
      if (scale < 0.75f) scale = 0.75f;
      if (scale > 2.0f) scale = 2.0f;
      return scale;
    } catch (Exception ignored) {
      return 1.0f;
    }
  }

  /** حقن مقياس الخط في CSS variable --app-font-scale (و--os-font-scale). */
  public void inject(WebView webView) {
    if (webView == null || activity == null) return;
    final float scale = getFontScale();
    final String script =
        "(function(){try{" +
        "var s=" + scale + ";" +
        "window.__thimarFontScale=s;" +
        "var r=document.documentElement;" +
        "if(r){r.style.setProperty('--os-font-scale',String(s));" +
        "var cur=r.style.getPropertyValue('--app-font-scale');" +
        "if(!cur||cur.trim()===''){r.style.setProperty('--app-font-scale',String(s));}" +
        "}" +
        "console.log('ThimarFontScale inject scale='+s);" +
        "window.dispatchEvent(new CustomEvent('thimar:fontscale',{detail:{scale:s}}));" +
        "}catch(e){}})();";
    main.post(() -> {
      try {
        webView.evaluateJavascript(script, null);
      } catch (Exception ignored) {
        /* ignore */
      }
    });
  }

  /** إعداد مقياس الخط (يُستخدم من JS لقراءة القيمة). */
  @JavascriptInterface
  public void applyFontScale() {
    // no-op entry point; actual injection happens via Activity.
  }

  /** إعداد مقياس الخط (يُستخدم من JS لقراءة القيمة كنص). */
  @JavascriptInterface
  public String fontScaleString() {
    return String.valueOf(getFontScale());
  }
}
