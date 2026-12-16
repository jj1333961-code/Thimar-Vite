# تقرير ثمار 1.11.7 — جاهزية الإنتاج (RC2)

**التاريخ:** 26 نوفمبر 2026  
**الحالة:** Release Candidate — **غير معتمد للإطلاق الإنتاجي**  
**الحزمة:** `artifacts/thimar-1.11.7-rc2.apk` و`artifacts/thimar-1.11.7-rc2.aab`  
**الإصدار:** `1.11.7` — `versionCode 29`

> لم يُنشر أي تحديث. `public/updates/android.json` ما زال `1.11.6 / 28` ورابط `v1.11.6`.  
> لا تُعتبر نجاحات البناء أو TypeScript دليلاً على سلامة التطبيق؛ النتائج أدناه من فحص الكود والاختبار الفعلي حيث أمكن.

---

## 0. الحكم النهائي

**الحزمة المحلية:** جاهزة كمرشح RC2، والتحسينات المحلية المطلوبة اكتملت واختُبرت على المحاكي.

**الإطلاق الإنتاجي:** **غير معتمد** لثلاثة أسباب حاسمة:

1. **ثغرة Supabase حرجة:** جداول الإنتاج (`thimar_accounts` وغيرها) تقرأ وتُكتب بالمفتاح العام anon دون RLS فعّال. جدول الحسابات يحتوي `password_hash` و`password_salt`، وتم التحقق من إمكانية الوصول العام إلى عدّاد الجداول.
2. **المصادقة السحابية غير منشورة:** `thimar_login` غير موجود (404)، و`thimar-session` غير منشور (404). الدخول يعمل محلياً فقط عبر الحسابات المحفوظة على الجهاز، ولا يمكن ضمان عمل حساب قديم على جهاز جديد.
3. **لا يوجد جهاز Android حقيقي ولا فحص Play Protect:** لم يُختبر Realme C65 ولا Android 13/15/16، ولم يُجرَ فحص رسمي في Play Console. محاكي TCG الحالي ينهار WebView فيه ويُظهر ANR، فلا يصلح كدليل اعتماد.

**لا تُنشر هذه الحزمة للمستخدمين قبل معالجة البنود الثلاثة.**

---

## 1. الحزمة النهائية

| البند | APK | AAB |
|---|---|---|
| الملف | `artifacts/thimar-1.11.7-rc2.apk` | `artifacts/thimar-1.11.7-rc2.aab` |
| الحجم | `68,074,378` بايت | `67,816,504` بايت |
| SHA-256 | `4d761fd323d8569fb1796ec202fd7937e05378f4289f98c1b976f7bc90dc3b6a` | `0f35f79785d429cf9103cb456e7ef22b6fd094e1ecda587a1eae14226aec3e6d` |
| التوقيع | v1: true، v2: true، v3: false | `jarsigner`: `jar verified` |
| الشهادة | `CN=Thimar, OU=Thimar, O=Thimar, L=Riyadh, ST=Riyadh, C=SA` | نفس الشهادة |
| شهادة SHA-256 | `9d7099e4130421e5791188b8eb74831371ea7a6483e2c989dfae5d785a7c49f9` | نفس الشهادة |
| الإصدار | `1.11.7 / 29` | `1.11.7 / 29` |
| `targetSdk` | `34` | `34` |
| `minSdk` | `23` | `23` |
| `sw.js` | `v43` | `v43` |
| `build.json` | commit `8d9fda0a646cb0814d8d92acfa11bec827b00d0d` | نفسه |
| `verifyQuranAsr…` | `verified` | `verified` |

**ملاحظة على التوقيع:** الشهادة ذاتية التوقيع، وهذا طبيعي لتوزيع مباشر. مدة صلاحيتها حتى 2054-04-03. لم تُنشأ مفاتيح جديدة، واستُخدم `packaging/android/thimar-release.jks` الأصلي.

---

## 2. ما أُصلح في هذه الجولة

- نافذة الأذان الديناميكية: اسم عربي وإنجليزي، وقت، تاريخ هجري وميلادي، مدينة محفوظة، تصميم لكل صلاة، فاتح/داكن/سينيا، سحب وإغلاق، وفتح صفحة الصلاة.
- نافذة عائمة فوق التطبيقات عبر `SYSTEM_ALERT_WINDOW` و`FloatingOverlayService`، مع Foreground Service بخاصية `specialUse` وإشعار صامت إلزامي من Android.
- عند إغلاق ثمار: يظهر العائم إذا كانت الشاشة مفتوحة وغير مقفلة؛ وإذا كانت الشاشة مطفأة/مقفلة تُفتح شاشة الصلاة الكاملة.
- عند سحب إذن الظهور فوق التطبيقات: لا تُعرض نافذة عائمة، ويبقى الإشعار.
- إصلاح التاريخ الهجري في `AdhanWindowView` (كان يعرض الميلادي مع لاحقة هجرية).
- تمرير المدينة من الإعدادات إلى `AdhanScheduler` ثم إلى النافذة/الشاشة.
- إصلاح `onRenderProcessGone` وتأخير `destroy`، وإضافة بديل عربي بدل الشاشة البيضاء.
- تحديث ذرّي لملفات الويب مع `commit.pending` وتحقق SHA-256، ورفع Service Worker إلى `v43`.
- تحسين توزيع صفحات المصحف وحجم الخط دون تغيير النص.
- إعادة توليد `web-manifest.json` بعد البناء وربطه بالحزمة (104 مدخلات).
- بناء APK وAAB موقّعين والتحقق منهما.

---

## 3. جدول القبول لكل ميزة

| # | الميزة | الحالة قبل | ما تم تعديله | الملفات | الاختبار | النتيجة | البيئة | المتبقي |
|---|---|---|---|---|---|---|---|---|
| 1 | الشاشة البيضاء عند البدء | شاشة بيضاء/موت التطبيق عند انهيار WebView | معالجة `onRenderProcessGone`، بديل عربي، تأخير `destroy` | `WebFallbackActivity.java` | تشغيل الحزمة النهائية وإحداث انهيار WebView | **PASS جزئي:** ظهر «تأخر تحميل الواجهة» وليس شاشة بيضاء | محاكي Android 14 | لم يُختبر على جهاز حقيقي |
| 2 | انهيار Android WebView | الانهيار يقتل التطبيق | الإبقاء على النشاط حياً وعرض بديل محلي | `WebFallbackActivity.java` | WebView 113 TCG، `SIGTRAP` في `CrRendererMain` | **PASS:** التطبيق لم يمت، لكن ظهر ANR بسبب بطء المحاكي | محاكي | جهاز حقيقي مطلوب |
| 3 | أخطاء Startup وReact وJS | شاشة فارغة بلا رسالة | واجهة بديلة عربية وزر إعادة المحاولة | `WebFallbackActivity.java` | تشغيل بعد التحديث | **PASS:** واجهة بديلة واضحة | محاكي | لا تحميل كامل للواجهة على TCG |
| 4 | تحميل assets وdist | احتمالية ملفات قديمة/ناقصة | `bundle-android-assets.sh` يبني من `dist` كاملاً ويحذف intermediates | `scripts/bundle-android-assets.sh` | فحص 104 مدخلات داخل APK | **PASS 102/104 مطابقة تماماً**، واختلافان مقصودان أدناه | APK | توضيح الاختلافين |
| 5 | Service Worker والكاش | كاش v41/v42 قديم | رفع `VERSION` إلى `v43` وحذف الكاشات القديمة | `public/sw.js` | Cloud Browser: تسجيل v43 وحذف v41/v42 | **PASS** | Cloud Browser | لم يُختبر على WebView حقيقي |
| 6 | ثغرات ThimarAssetUpdater | قبول ملفات مختلطة/ناقصة | بوابة `commit.pending`، تحقق كامل، `rename` ذري، `.bak` | `ThimarAssetUpdater.java` | 8 حالات (سليم، مختلط، ناقص، مسار خارج، إلخ) | **PASS 8/8** | محاكي/اختبار بوابة | لم يُختبر قتل العملية أثناء تنزيل شبكي حقيقي |
| 7 | التحديث الذري | احتمال خلط إصدارين | منع تقديم `current` أثناء التثبيت وبعده إن لم يكتمل | `ThimarAssetUpdater.java` | حالات العلامة والملفات المختلطة | **PASS** | اختبار بوابة | نفس القيد أعلاه |
| 8 | قارئ المصحف وتوزيع الآيات | أسطر مرفوضة/تمدد غير طبيعي | سماح 1–3 أسطر بصرية، منع كلمة يتيمة، ضبط `line-height` والعلامات | `MushafPagesText.tsx`، `styles-v3.css` | قياسات Chromium لصفحات 1/2/3/42/604 وأحجام شاشات | **PASS بصرياً في Chromium** | Chromium | لم يُراجع على Android حقيقي |
| 9 | نافذة الأذان الديناميكية | نافذة ثابتة/ناقصة البيانات | `AdhanWindowView` ديناميكي لكل صلاة | `AdhanWindowView.java`، `FloatingOverlayService.java` | عرض الفجر/الظهر/العشاء/المغرب | **PASS** | محاكي | مراجعة بصرية على Realme مطلوبة |
| 10 | اسم الصلاة عربي/إنجليزي | أحدهما فقط | عرض الاسمين دائماً | `AdhanWindowView.java` | لقطات الفجر/العشاء/المغرب | **PASS** | محاكي | — |
| 11 | الوقت والتاريخ الهجري/الميلادي | الهجري كان ميلادياً بلا تحويل | `format.setCalendar(calendar)` | `AdhanWindowView.java` | لقطة الفجر: `16 June 1448 AH` + `26 November 2026` | **PASS** | محاكي | التحقق من مطابقة التقويم على جهاز حقيقي |
| 12 | المدينة عند توفرها | تُمرر `"موقعك"` فقط | `savedPrayerLocation()` و`city` في scheduler/intent/prefs | `islamic.ts`، `AdhanNotifier.tsx`، `AdhanScheduler.java`، `AdhanAlarmReceiver.java` | بث `city=الرياض` | **PASS:** ظهرت «الرياض» | محاكي | — |
| 13 | الظهور فوق تطبيق آخر | غير مكتمل | `FloatingOverlayService` + `SYSTEM_ALERT_WINDOW` | `FloatingOverlayService.java`، `OverlayBridge.java` | فوق Launcher وفوق Gallery | **PASS** | محاكي | جهاز حقيقي |
| 14 | الظهور بعد إغلاق ثمار | لم يكن مضموناً | البث يبدأ الخدمة حتى لو كان التطبيق مغلقاً | `AdhanAlarmReceiver.java` | `am force-stop` ثم بث الأذان | **PASS** | محاكي | قيود Realme للخلفية |
| 15 | الشاشة مطفأة/مقفلة | غير مكتمل | فتح `AdhanScreenActivity` كشاشة كاملة | `AdhanAlarmReceiver.java`، `AdhanScreenActivity.java` | إطفاء الشاشة ثم بث الظهر | **PASS:** شاشة كاملة | محاكي | Android 14+ full-screen intent |
| 16 | سحب إذن الظهور | احتمال نافذة فارغة | فحص `canDrawOverlays` قبل العرض؛ البقاء على الإشعار | `AdhanAlarmReceiver.java`، `AdhanPermissions.java` | `appops set … ignore` ثم بث | **PASS:** لا نافذة عائمة | محاكي | إعادة الإذن يدوياً |
| 17 | إعادة تشغيل الهاتف | احتمال فقدان الجدولة | `AdhanBootReceiver` يعيد الجدولة عند BOOT/TIME_SET/TIMEZONE | `AdhanBootReceiver.java`، `AdhanScheduler.java` | بث `BOOT_COMPLETED` | **PASS:** سُجل «إعادة جدولة الأذان» | محاكي | إعادة تشغيل فعلية للجهاز |
| 18 | بعد تحديث التطبيق | احتمال توقف الجدولة | التثبيت فوق السابق والحفاظ على البيانات | `build.gradle`، `AndroidManifest.xml` | تثبيت RC2 فوق RC2/1.11.6 | **PASS للتثبيت** | محاكي | جدولة فعلية بعد ترقية جهاز حقيقي |
| 19 | سحب/إغلاق النافذة | إغلاق غير موثوق | `attachWithDrag` boolean وزر إغلاق | `FloatingOverlayService.java`، `AdhanWindowView.java` | الضغط على X | **PASS:** `Destroy ServiceRecord` ولا نافذة | محاكي | — |
| 20 | فتح صفحة الصلاة | غير مكتمل | النقر يفتح `AdhanScreenActivity` | `FloatingOverlayService.java` | فتح الشاشة الكاملة عند انقطاع العرض | **PASS** | محاكي | فتح صفحة الصلاة داخل الواجهة نفسها |
| 21 | إشعار FGS | لا يوجد/ممنوع | إشعار `IMPORTANCE_MIN` إلزامي + `specialUse` | `FloatingOverlayService.java`، `AndroidManifest.xml` | `dumpsys`: `foregroundId=4300 types=40000000` | **PASS تقني** | محاكي | الإشعار عالي الأهمية للأذان قد يغطي أعلى النافذة مؤقتاً |
| 22 | عدم تغطية أزرار النظام | غير مضمون | نافذة عائمة لا تملأ الشاشة | `FloatingOverlayService.java` | لقطة فوق Launcher/Gallery | **PASS:** لا تغطي شريط التنقل | محاكي | مراجعة Realme |
| 23 | التثبيت الجديد | — | — | — | لم يُنفَّذ تثبيت نظيف كامل هذه الجولة | **لم يُختبر** | — | مطلوب على جهاز حقيقي |
| 24 | التحديث فوق إصدار ببيانات | مخاطر فقدان البيانات | `adb install -r` دون uninstall | — | 1.11.6 → 1.11.7 ثم رجوع | **PASS للبيانات** في اختبار سابق | محاكي | الحزمة النهائية release غير قابلة للفحص الداخلي |
| 25 | الرجوع إلى 1.11.6 | لا آلية | نسخة رجوع موثقة بنفس التوقيع | `artifacts/rollback-1.11.6/` | تثبيت 1.11.6 فوق 1.11.7 ثم العودة | **PASS:** `ROLLBACK_DATA=PRESERVED` | محاكي | جهاز حقيقي |
| 26 | انقطاع الإنترنت أثناء التحديث | غير مختبر | staging يحتفظ بالتنزيل الجزئي | `ThimarAssetUpdater.java` | لم يُنفَّذ قطع شبكة فعلي في منتصف التنزيل | **لم يُختبر** | — | مطلوب |
| 27 | امتلاء التخزين | غير مختبر | فشل الكتابة يُبقي `current` | `ThimarAssetUpdater.java` | لم يُنفَّذ ملء تخزين فعلي | **لم يُختبر** | — | مطلوب |
| 28 | إغلاق التطبيق أثناء التثبيت | غير مختبر | `commit.pending` يمنع الخليط | `ThimarAssetUpdater.java` | محاكاة العلامة والملفات فقط | **PASS للمنطق** | اختبار بوابة | قتل عملية فعلي مطلوب |
| 29 | إعادة تشغيل الهاتف أثناء التحديث | غير مختبر | العلامة تُفحص عند البدء | `ThimarAssetUpdater.java` | لم يُنفَّذ | **لم يُختبر** | — | مطلوب |
| 30 | عدم تطابق SHA-256 | قد يُقبل ملف فاسد | رفض الملف وإبقاء القديم | `ThimarAssetUpdater.java` | حالة بصمة مختلفة | **PASS** | اختبار بوابة | تنزيل شبكي حقيقي |
| 31 | تكرار محاولة التحديث | قد يكرر التنزيل | مقارنة الحجم والبصمة على القرص | `ThimarAssetUpdater.java` | حالات مكررة | **PASS** | اختبار بوابة | — |
| 32 | الاتصال بـSupabase | يعمل جزئياً | لا تعديل إنتاجي | `cloud.ts`، `.env` | عدّاد الجداول + فحص الدوال | **فشل أمني/وظيفي:** الجداول مفتوحة و`thimar_login`/`thimar-session` غير موجودين | إنتاج فعلي | إصلاح إلزامي |
| 33 | Firebase والمصادقة | FCM فقط | لا تعديل | `google-services.json`، `PushBridge.java` | فحص المشروع `thimar-5adc4` وحزمة `app.thimar.quran` | **PASS لتهيئة FCM** | إنتاج | لا يوجد Firebase Auth مستخدم |
| 34 | واجهات API | بعضها يعمل | لا تعديل | `supabase/functions/*` | `thimar-turn` 200، `thimar-calls` 400، `thimar-notify` 400 | **PASS للوجود** | إنتاج | `thimar-session` 404 |
| 35 | تخزين الملفات والصور | يعمل محلياً/سحابياً | لا تعديل | `cloud.ts` | لم يُختبر رفع/تنزيل ملف إنتاجي | **لم يُختبر** | — | مطلوب |
| 36 | الرسائل والمحادثات | محلي + سحابي | لا تعديل جوهري | `appStore.ts`، `cloud.ts` | `thimar_conversations` عدّاد 14 | **موجود** | إنتاج | RLS مفتوح |
| 37 | الإشعارات | محلي + FCM | لا تعديل | `push.ts`، `ThimarMessagingService.java` | `thimar_notifications` عدّاد 21 | **موجود** | إنتاج | RLS مفتوح |
| 38 | نظام تحديث التطبيق | `android.json` 1.11.6 | لم يُعدّل | `public/updates/android.json` | فحص الملف | **سليم:** 1.11.6/28 | — | لا يُنشر قبل الموافقة |
| 39 | تحديث ملفات الويب | manifest قديم | أُعيد توليده بعد البناء | `web-manifest.json`، `manifests/1.11.7.json` | 104 مدخلات | **PASS مع اختلافين مقصودين** | APK | توضيح أدناه |
| 40 | Play Protect | تحذيرات سابقة | مراجعة الصلاحيات والسلوك | `AndroidManifest.xml` | لم يُجرَ فحص رسمي | **لم يُختبر** | — | Play Console/جهاز |
| 41 | Android 13 | — | — | — | غير متاح | **لم يُختبر** | — | مطلوب |
| 42 | Android 14 | — | — | — | محاكي TCG | **اختبار محدود** | محاكي | جهاز حقيقي |
| 43 | Android 15/16 | — | — | — | غير متاح | **لم يُختبر** | — | مطلوب |
| 44 | Realme C65 | — | — | — | غير متاح | **لم يُختبر** | — | شرط اعتماد |
| 45 | التوقيع الأصلي | — | لم يُنشأ مفتاح جديد | `thimar-release.jks` | `apksigner`/`jarsigner` | **PASS** | — | حماية المفتاح |
| 46 | APK/AAB | — | بناء RC2 | `artifacts/` | توقيع وتثبيت | **PASS** | — | لا نشر |

---

## 4. أدلة نافذة الأذان

| السيناريو | النتيجة | اللقطة/الدليل |
|---|---|---|
| فوق الشاشة الرئيسية، الفجر | ظهرت النافذة بالاسمين والوقت والتاريخين والمدينة | `artifacts/adhan-overlay-test/overlay-home-fajr-clear2.png` |
| فوق تطبيق Gallery، العشاء | ظهرت فوق Gallery | `artifacts/adhan-overlay-test/overlay-gallery-isha-clear.png` |
| الشاشة مطفأة، الظهر | فُتحت شاشة الصلاة الكاملة | `artifacts/adhan-overlay-test/screen-off-dhuhr.png` |
| سحب إذن overlay | لا نافذة عائمة، الإشعار فقط | اختبار `appops` |
| إغلاق X | اختفت النافذة وأُوقف `FloatingOverlayService` | سجل `Destroy ServiceRecord` |
| الحزمة النهائية RC2، المغرب | ظهرت النافذة، FGS `isForeground=true types=40000000` | `artifacts/adhan-overlay-test/final-rc2-overlay-maghrib-clear.png` |
| إعادة تشغيل الهاتف | أُعيدت الجدولة | سجل `إعادة جدولة الأذان بعد BOOT_COMPLETED` |

**قيد مرئي:** إشعار الأذان عالي الأهمية يظهر كـheads-up ويغطي أعلى النافذة العائمة مؤقتاً. النافذة نفسها تبقى ظاهرة وقابلة للتفاعل أسفله. هذا سلوك نظام للإشعارات العاجلة، ولم يُغيَّر لأنه قد يؤثر على صوت/تنبيه الأذان.

---

## 5. فحص الأمان والإنتاج

### 5.1 Supabase — نتائج فعلية

تم الفحص باستخدام المفتاح العام anon الموجود في التطبيق، دون قراءة صفوف شخصية (عدّادات فقط):

| الجدول | HTTP | عدّاد الصفوف |
|---|---|---|
| `thimar_accounts` | 206 | 4 |
| `thimar_notifications` | 206 | 21 |
| `thimar_link_requests` | 206 | 2 |
| `thimar_deletions` | 206 | 52 |
| `thimar_conversations` | 206 | 14 |
| `thimar_push_subscriptions` | 200 | 0 |
| `thimar_messages` | 404 | الجدول غير موجود بهذا الاسم |

**النتيجة:** RLS غير فعّال على هذه الجداول. أي شخص يملك المفتاح العام (وهو داخل APK بالضرورة) يستطيع قراءة/كتابة البيانات حسب السياسات المفتوحة. هذا **P0** ويجب إغلاقه قبل الإنتاج.

### 5.2 المصادقة

| الفحص | النتيجة |
|---|---|
| `POST /rest/v1/rpc/thimar_login` | **404** — `PGRST202` الدالة غير موجودة |
| `POST /functions/v1/thimar-session` | **404** — الدالة غير منشورة |
| الدخول المحلي | يعمل بالحسابات المحفوظة على الجهاز |
| حساب قديم على جهاز جديد | **غير مضمون** لغياب دخول سحابي |

`src/lib/auth.ts` يحاول `thimar_login` ثم يعود للمسار المحلي، لذلك لا يتعطل التطبيق، لكنه لا يحقق مصادقة سحابية حقيقية.

### 5.3 الأسرار والمفاتيح

- لا يوجد `service_role` أو مفتاح سري داخل APK/JavaScript.
- الموجود هو anon key عام، وهذا متوقع في تطبيق Supabase، لكنه يصبح خطراً لأن RLS مفتوح.
- `src/lib/cloud.ts` يرفع `password_hash` و`password_salt` إلى `thimar_accounts` العامة. هذه **P0** إضافية: حتى مع RLS لاحقاً، لا ينبغي أن تكون بصمات كلمات المرور في جدول يقرأه العميل.
- `supabase/functions/thimar-turn` يكتفي بوجود `apikey` أو `Authorization` ولا يتحقق من التوقيع؛ المفتاح العام يكفي. هذا **P1** لإساءة الاستخدام/التكلفة.
- `thimar-calls` و`thimar-notify` موجودان، لكن `thimar-session` المطلوب لإصدار رمز الجلسة غير منشور.

### 5.4 الصلاحيات المعلنة

`INTERNET`, `RECORD_AUDIO`, `CAMERA`, `ACCESS_FINE_LOCATION`, `ACCESS_COARSE_LOCATION`, `POST_NOTIFICATIONS`, `WAKE_LOCK`, `RECEIVE_BOOT_COMPLETED`, `SCHEDULE_EXACT_ALARM`, `USE_FULL_SCREEN_INTENT`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `FOREGROUND_SERVICE_SPECIAL_USE`, `REQUEST_IGNORE_BATTERY_OPTIMIZATIONS`, `SYSTEM_ALERT_WINDOW`, `REQUEST_INSTALL_PACKAGES`, `ACCESS_NETWORK_STATE`, `com.google.android.c2dm.permission.RECEIVE`.

كلها مرتبطة بوظائف قائمة: الأذان، التسجيل/الكاميرا للتسميع، الموقع للقبلة والمواقيت، الإشعارات، التحديث، والنافذة العائمة. لم تُحذف صلاحية وظيفية، ولم تُضف صلاحية غير لازمة. `SYSTEM_ALERT_WINDOW` و`REQUEST_INSTALL_PACKAGES` هما الأكثر حساسية من منظور Play Protect، لكنهما مبرران وظيفياً ويجب شرحهما في Play Console.

### 5.5 Play Protect

**لم يُجرَ فحص رسمي.** لا يتوفر جهاز حقيقي ولا حساب Play Console في هذه البيئة. لا يمكن الادعاء باختفاء التحذيرات. يلزم:
- فحص APK الموقّع على جهاز حقيقي عبر Play Protect.
- مراجعة Play Console إن كان التطبيق منشوراً.
- توضيح `SYSTEM_ALERT_WINDOW` و`REQUEST_INSTALL_PACKAGES` وسلوك التحديث في استمارة السياسات.

---

## 6. اتساق حزمة الويب

`web-manifest.json` داخل APK: `1.11.7 / 29` و**104 مدخلات**.

فحص كل مدخل مقابل ملفه داخل APK:

- **102 مدخل مطابق** بالحجم وSHA-256.
- **1 مدخل ناقص:** `quran/hafs/text.json.gz`. الحزمة تفكّ ضغطه إلى `quran/hafs/text.json` لأن aapt2 يفكّ `.gz` ويغيّر الاسم. التطبيق يقرأ `text.json` من الحزمة، و`ThimarAssetUpdater` يتحقق من القرص ويُنزّل `.gz` عند الحاجة.
- **1 مدخل مختلف:** `licenses/THIRD_PARTY_NOTICES.md`. الحزمة تستبدله بنسخة الجذر الأحدث (3034 بايت بدل 2512). لا يؤثر على الوظائف.

هذا لا يسبب خلط إصدارات: `ThimarAssetUpdater` لا يثق بالبيان وحده، بل يتحقق من الملف الفعلي على القرص، و`commit.pending` يمنع تقديم `current` غير مكتمل. لكنه يعني أن أول تحديث موارد قد يعيد تنزيل ملفين صغيرين/متوسطين. **تحسين مستقبلي:** توليد بيان حزمة منفصل من `assets/www` بعد التفكيك، أو استبعاد الملفين من التحديث التفاضلي.

---

## 7. ما لم يُختبر

| البند | السبب |
|---|---|
| Realme C65 | لا جهاز موصول |
| Android 13/15/16 | لا أجهزة/محاكيات متاحة |
| Play Protect / Play Console | لا حساب مطور/جهاز |
| تثبيت نظيف كامل | لم يُنفَّذ هذه الجولة |
| انقطاع الإنترنت أثناء التنزيل | لم يُنفَّذ فعلياً |
| امتلاء التخزين | لم يُنفَّذ فعلياً |
| قتل التطبيق في منتصف commit | حُاكي بالعلامة والملفات فقط |
| إعادة تشغيل الهاتف أثناء التحديث | لم يُنفَّذ |
| رفع/تنزيل ملف إنتاجي | لم يُختبر |
| تسجيل دخول حساب قديم على جهاز جديد | مستحيل لغياب `thimar_login`/`thimar-session` |
| استهلاك RAM/CPU/البطارية | لم تُقس فعلياً |
| تحميل الواجهة الكامل على WebView | TCG ينهار قبل التنفيذ |

---

## 8. المطلوب قبل النشر

1. **نسخة احتياطية كاملة** لقاعدة الإنتاج + بيئة staging، ثم:
   - تفعيل RLS وسياسات واضحة على كل الجداول.
   - إزالة `password_hash`/`password_salt` من الجدول العام أو نقلهما إلى مخزن محمي.
   - نشر `thimar_login` و`thimar-session` واختبار حساب قديم وحساب جديد على جهازين.
   - تقييد `thimar-turn` بالتحقق من توقيع الجلسة، لا بوجود المفتاح العام.
2. **اختبار Realme C65 فعلي:** بدء بارد، تحديث فوق 1.11.6 ببيانات، نافذة أذان بعد إغلاق التطبيق/إعادة التشغيل، قارئ المصحف، عدم ANR/انهيار.
3. **Play Protect + Play Console:** فحص رسمي وتوثيق سبب أي تحذير وكيف عولج.
4. **اختبارات التحديث الحرجة:** قطع الشبكة، امتلاء التخزين، قتل التطبيق، إعادة تشغيل الهاتف، SHA خاطئ، تكرار المحاولة.
5. **بعد الموافقة فقط:** تحديث `public/updates/android.json` إلى `1.11.7 / 29`، رفع APK، ثم نشر التحديث. لا تفعل ذلك قبل الاعتماد.

---

## 9. الملفات الأساسية

- `packaging/android/app/src/main/java/app/thimar/quran/AdhanWindowView.java`
- `packaging/android/app/src/main/java/app/thimar/quran/FloatingOverlayService.java`
- `packaging/android/app/src/main/java/app/thimar/quran/AdhanAlarmReceiver.java`
- `packaging/android/app/src/main/java/app/thimar/quran/AdhanScheduler.java`
- `packaging/android/app/src/main/java/app/thimar/quran/AdhanBridge.java`
- `packaging/android/app/src/main/java/app/thimar/quran/AdhanScreenActivity.java`
- `packaging/android/app/src/main/java/app/thimar/quran/AdhanPermissions.java`
- `packaging/android/app/src/main/AndroidManifest.xml`
- `packaging/android/app/src/main/java/app/thimar/quran/ThimarAssetUpdater.java`
- `packaging/android/app/src/main/java/app/thimar/quran/WebFallbackActivity.java`
- `src/components/dashboard/AdhanNotifier.tsx`
- `src/lib/islamic.ts`
- `src/lib/overlayBridge.ts`
- `src/components/dashboard/OverlayPermissionCard.tsx`
- `src/components/dashboard/MushafPagesText.tsx`
- `src/styles-v3.css`
- `public/sw.js`
- `public/updates/web-manifest.json`
- `artifacts/thimar-1.11.7-rc2.apk`
- `artifacts/thimar-1.11.7-rc2.aab`
- `artifacts/rollback-1.11.6/thimar-1.11.6-release.apk`
- `artifacts/rollback-1.11.6/ROLLBACK.md`
- `artifacts/adhan-overlay-test/`
