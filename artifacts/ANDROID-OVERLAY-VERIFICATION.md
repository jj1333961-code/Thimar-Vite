# تقرير تنفيذ «الظهور فوق التطبيقات» والنافذة العائمة

**التاريخ:** 25 نوفمبر 2026  
**الحزمة:** `app.thimar.quran` — `versionCode 27` / `versionName 1.11.5` (debug)  
**الملف:** `artifacts/Thimar-overlay-debug-1.11.5.apk`  
**SHA-256:** `29f05fbdbb45300c22c97752dc1ac40945cbe650c4b126d61fb9d14716b25dcb`

---

## ما نُفِّذ

### 1. AndroidManifest.xml

الإذن موجود أصلًا في المصدر خارج عنصر `<application>`، ولم يُحذف:

```xml
<uses-permission android:name="android.permission.SYSTEM_ALERT_WINDOW" />
```

أُضيفت خدمة النافذة العائمة:

```xml
<service
  android:name=".FloatingOverlayService"
  android:exported="false" />
```

### 2. التكامل الأصلي مع إذن النظام

- `AdhanPermissions.canDrawOverlays` موجود ويستخدم `Settings.canDrawOverlays`.
- `AdhanPermissions.openSettings("overlay")` يفتح `Settings.ACTION_MANAGE_OVERLAY_PERMISSION` مع `package:app.thimar.quran`.
- جسر جديد `OverlayBridge` (اسم JS: `ThimarOverlay`) يوفّر:
  - `getOverlayStatus()` — الإذن وحالة الظهور.
  - `canDrawOverlays()`.
  - `openOverlaySettings()`.
  - `showOverlay()` / `hideOverlay()`.
- `WebFallbackActivity.onResume()` يعيد فحص الإذن ويرسل حدث `thimar:overlay-permission` للواجهة بعد العودة من إعدادات النظام.
- عند إغلاق النشاط تُغلق الخدمة وتُزال النافذة.

### 3. إعدادات ثمار

أُضيفت بطاقة `OverlayPermissionCard` داخل مجموعة «الأذان» في الإعدادات الحالية، وتعرض:

- **الظهور فوق التطبيقات: مسموح / غير مسموح** من الحالة الأصلية.
- زر **فتح الإعدادات** أو **إدارة الإذن**.
- زر **إظهار النافذة** (معطّل حتى يُمنح الإذن) وزر **إخفاء**.
- تحديث تلقائي عند `focus` و`visibilitychange` وعند حدث العودة من أندرويد، إضافة إلى فحص دوري كل ثانيتين.

لم تتغير صفحة الدخول أو التنقل أو المصادقة أو البيانات.

### 4. نافذة عائمة حقيقية

`FloatingOverlayService`:

- تتحقق من `Settings.canDrawOverlays` قبل أي عرض، وتتوقف إن لم يكن الإذن ممنوحًا.
- تستخدم `WindowManager` مع `TYPE_APPLICATION_OVERLAY` على Android 8+، و`TYPE_PHONE` للإصدارات الأقدم.
- تعرض بطاقة صغيرة باسم «ثمار» مع زر **فتح ثمار** وزر **إغلاق**.
- قابلة للسحب من العنوان؛ الأزرار تبقى قابلة للضغط.
- تُزال عند الإغلاق أو تدمير الخدمة أو سحب الإذن/إغلاق التطبيق.
- لا تطلب الإذن كإذن تشغيل عادي، ولا تعرض شيئًا قبل الموافقة.

---

## التحقق من البناء والحزمة

| الفحص | النتيجة |
|---|---|
| `npm run typecheck` | ✅ نجح |
| `npm run build` (Vite) | ✅ نجح |
| `./gradlew :app:assembleDebug` | ✅ `BUILD SUCCESSFUL` |
| فحص موارد Quran ASR داخل الحزمة | ✅ `verified` |
| `aapt2 dump badging` | ✅ يظهر `uses-permission: android.permission.SYSTEM_ALERT_WINDOW` |
| فحص XML داخل APK | ✅ الإذن موجود، وخدمة `app.thimar.quran.FloatingOverlayService` موجودة |
| فحص classes.dex | ✅ الفئات `FloatingOverlayService` و`OverlayBridge` موجودة في `classes3.dex` |
| توقيع APK | ✅ موقّع بشهادة **Android Debug** (`CN=Android Debug`) |
| `unzip -t` | ✅ لا أخطاء في الحزمة |

### فحص الإذن داخل APK

```text
package: name='app.thimar.quran' versionCode='27' versionName='1.11.5'
uses-permission: name='android.permission.SYSTEM_ALERT_WINDOW'
```

وفي XML النهائي:

```text
E: uses-permission
  A: android:name="android.permission.SYSTEM_ALERT_WINDOW"
E: service
  A: android:name="app.thimar.quran.FloatingOverlayService"
  A: android:exported=false
```

---

## حدود الاختبار — لم يُنفَّذ اختبار جهاز حقيقي

هذه البيئة لا تحتوي على جهاز أندرويد متصل:

```text
adb devices
List of devices attached
(فارغ)
```

لذلك **لم** يُنفَّذ:

- تثبيت APK على جهاز حقيقي.
- فتح App Info والتأكد بصريًا من خيار «Display over other apps» في واجهة الجهاز.
- منح الإذن ثم عرض النافذة فوق تطبيق آخر.
- سحب الإذن والتأكد من توقف النافذة.

لا يمكن ادعاء نجاح هذه الخطوات دون جهاز. التحقق أعلاه يثبت أن الإذن والخدمة والكود موجودة في الحزمة الناتجة، وليس أن النافذة ظهرت فعليًا على جهاز.

### قيد إضافي مهم: توقيع الحزمة

الحزمة المتاحة حزمة **debug** موقّعة بمفتاح Android Debug. لا يمكن تثبيتها فوق نسخة Thimar الإنتاجية الموقّعة بمفتاح الإصدار؛ سيؤدي ذلك إلى `INSTALL_FAILED_UPDATE_INCOMPATIBLE`، ولن تُحدَّث النسخة الحالية. لتثبيتها على جهاز تجريبي يجب إزالة النسخة الحالية أولًا (وهذا يمس بيانات التطبيق المحلية)، أو بناء نسخة موقّعة بمفتاح الإصدار نفسه.

جُرِّب بناء نسخة release باستخدام `thimar-release.jks` وبيانات `SIGNING.txt` الموجودة في المشروع، لكن Gradle رفض كلمة مرور المخزن (`keystore password was incorrect`). لم تُبنَ نسخة release ولم تُنشر. لا يمكن تجاوز هذا دون كلمة المرور الصحيحة للمفتاح.

---

## المطلوب للاختبار النهائي على جهاز

1. توفير جهاز أندرويد متصل (أو جهاز اختبار يمكن إزالة نسخة ثمار منه).
2. تثبيت `artifacts/Thimar-overlay-debug-1.11.5.apk`.
3. فتح إعدادات التطبيق ← التطبيقات ← ثمار ← «الظهور فوق التطبيقات»: يجب أن يظهر الخيار.
4. السماح من شاشة النظام، ثم العودة إلى ثمار: يجب أن تتغير الحالة إلى «مسموح».
5. الضغط على «إظهار النافذة» ثم الانتقال إلى تطبيق آخر: يجب أن تظهر بطاقة ثمار فوقه.
6. سحب الإذن من إعدادات النظام: يجب أن تتوقف النافذة وتصبح الحالة «غير مسموح».
7. للنسخة الإنتاجية: يلزم توقيعها بمفتاح الإصدار نفسه، ثم نشر تحديث APK/موارد وفق مسار التحديث الحالي.

---

## الخلاصة

- الإذن لم يكن ناقصًا في manifest المصدر؛ كان موجودًا بالفعل.
- أُضيف التكامل الفعلي: فحص الإذن، فتح إعدادات النظام، إعداد داخل ثمار، وخدمة نافذة عائمة حقيقية لا تعمل قبل الإذن.
- تم بناء APK جديد والتحقق من وجود الإذن والخدمة والفئات داخله.
- **لم يُختبر على جهاز حقيقي** لعدم وجود جهاز، والحزمة debug لا تُثبَّت فوق النسخة الإنتاجية بسبب اختلاف التوقيع.
