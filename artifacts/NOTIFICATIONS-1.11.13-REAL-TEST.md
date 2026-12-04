# THIMAR — إشعارات التحديث (FCM) — تقرير اختبار فعلي (1.11.13)

التاريخ: 2026-11-30  
المشروع: `jbsvmpiwdwowizzfzlqr` (Thimar)

## 1. المشاكل التي اكتُشفت

1. **`send-update-notification` كانت محجوبة بالبوابة**: `verify_jwt=true` وسكربت النشر يرسل `Authorization: Bearer <THIMAR_PUSH_SECRET>` (ليس JWT) → `401 UNAUTHORIZED_INVALID_JWT_FORMAT` قبل وصول الطلب للدالة. أي أن حملة الإشعارات لم تكن تعمل أصلًا.
2. **`send-push` لم تكن منشورة** (`404`): إشعارات المكالمات الواردة لم تكن تُرسل.
3. **السر غير قابل للتحقق من طرف ثالث**: لم تكن الدالة تميّز «السر غير مضبوط» عن «السر غير مطابق».
4. **رابط فتح التحديث في Android**: `thimar://settings/updates?update=1` كان يُحوَّل إلى `/` في `NotificationHelper.normalizeUrl` فيضيع `update=1`، فلا تُفتح صفحة التحديث.

## 2. الملفات المعدّلة

- `supabase/functions/send-update-notification/index.ts` — `X-Push-Secret` + مفتاح anon في `Authorization`، تمييز `501 THIMAR_PUSH_SECRET_MISSING` عن `401 UNAUTHORIZED`، والسماح بـ`service_role` للاختبار/التشغيل الإداري. (نُشرت v29.)
- `supabase/functions/send-push/index.ts` — نفس منطق المصادقة. (نُشرت v1.)
- `supabase/functions/_shared/callPush.ts` — تمرير `X-Push-Secret` مع `apikey`/anon.
- `scripts/publish-android-update.sh` — إرسال `apikey` + `Authorization: Bearer <anon>` + `X-Push-Secret` بدل السر في `Authorization`.
- `packaging/android/app/src/main/java/app/thimar/quran/NotificationHelper.java` — دعم `thimar://host/path?query` (مثل `thimar://settings/updates?update=1`) بدل تحويله إلى `/`.

## 3. التحقق من السر (دون طباعة قيمته)

- `SUPABASE_LIST_SECRETS` يُظهر **`THIMAR_PUSH_SECRET` موجود** (آخر تحديث 2026-11-30T03:14:45Z). القيم مُجزَّأة في الواجهة، ولم تُطبع.
- الكود يقرأ `Deno.env.get("THIMAR_PUSH_SECRET")` في `send-update-notification` و`send-push` (3 مواضع لكل دالة بعد التضمين).
- إثبات عملي أن السر مضبوط: نداء `send-push` عبر `service_role` وصل إلى FCM (لم يُرجع `501 THIMAR_PUSH_SECRET_MISSING`).
- إثبات رفض السر الخاطئ: `send-push` مع `X-Push-Secret: wrong-secret-value` → `401 {"error":"UNAUTHORIZED"}` بدون أي بيانات سرية.
- إثبات تمييز الغياب: عند غياب السر تُرجع الدالة `501 {"error":"THIMAR_PUSH_SECRET_MISSING"}` (مسار مضاف في الكود).

## 4. إرسال FCM حقيقي

استُدعيت `send-push` بمفتاح `service_role` (من داخل Supabase، لا من المتصفح) إلى أجهزة اختبار مسجلة:

| الجهاز (آخر 8 أحرف) | الإصدار | نتيجة FCM |
|---|---|---|
| `3qPo2EPg` | 1.10.2 | **200 (قُبل)** |
| `ICCARo1g` (seed-admin) | 1.11.6 | 404 (رمز قديم — حُذف تلقائيًا) |
| `tWemhBuA` | 1.11.8 | 404 (رمز قديم — حُذف تلقائيًا) |

- إرسال حقيقي إلى `https://fcm.googleapis.com/v1/projects/<project>/messages:send` تم، وFCM قَبل الرسالة لجهاز واحد على الأقل (HTTP 200).
- الرموز القديمة حُذفت من `thimar_fcm_tokens` تلقائيًا (سلوك مقصود).
- **ملاحظة:** قبول FCM لا يثبت ظهور الإشعار على شاشة الجهاز؛ هذا يحتاج جهازًا فعليًا.

## 5. فتح صفحة التحديث عند الضغط

- حملة التحديث ترسل `data.url = "thimar://settings/updates?update=1"` و`action = "update_now"`.
- `ThimarMessagingService` يبني إشعارًا محليًا من بيانات FCM، و`NotificationHelper.show` يمرّر الرابط.
- بعد إصلاح `normalizeUrl` يصبح المسار `/settings/updates?update=1`، فيفتح WebView المسار، ويستقبل `UpdatePrompt` حدث `thimar:push-open` ويفتح نافذة التحديث عند احتوائه `update=1`.
- اختبار إرسال حقيقي برابط `"/settings/updates?update=1"` تم عبر `send-push`؛ **لم يُختبر الضغط فعليًا على جهاز** (لا جهاز متصل). الإصلاح في Java يحتاج إعادة بناء APK ليدخل حيز التنفيذ، ولم يُنشر APK.

## 6. ما لم يُختبر

- ظهور الإشعار على شاشة جهاز حقيقي والضغط عليه.
- حملة `send-update-notification` كاملة على كل الأجهزة (لم تُشغَّل حفاظًا على عدم إزعاج المستخدمين؛ التحقق اقتصر على المصادقة و`502 METADATA_UNAVAILABLE` بدون إنشاء حملة).
- Android 13+ POST_NOTIFICATIONS على جهاز.

## 7. الخلاصة

- السر موجود ويُقرأ بالاسم الصحيح، ولا يُطبع في السجلات أو الكود أو المتصفح.
- إرسال FCM حقيقي نجح لجهاز اختبار واحد على الأقل (HTTP 200).
- مسار الضغط على إشعار التحديث أُصلح في الكود، لكنه يحتاج بناء APK واختبارًا يدويًا على جهاز.
- لا أسرار في GitHub أو كود التطبيق أو المتصفح.
