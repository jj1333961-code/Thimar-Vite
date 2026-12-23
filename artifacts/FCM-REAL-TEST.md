# اختبار FCM حقيقي — ثمار (Android)

هذا ملف إعداد واختبار. لا يُعدّ إثباتًا لعمل FCM حتى تُسجَّل نتائج جهاز حقيقي.

ملاحظة: `ThimarTestReceiver` (مستقبل Debug) لا يُعدّ إثباتًا لوصول FCM من Firebase؛
الإثبات يجب أن يأتي من إشعار Firebase/FCM على جهاز Android حقيقي.

## ١) إعداد Firebase (مرة واحدة)

1. Firebase Console → Project `thimar-5adc4` → Project settings → SHA certificate fingerprints:
   - Debug SHA-1: `35:60:BC:AE:F5:C0:2D:4A:55:CD:27:D7:D0:7E:AD:AF:73:C0:DA:07`
   - Debug SHA-256: `32:B7:23:F2:26:6B:1C:DC:74:A1:EB:13:3E:F1:D9:29:D7:55:6D:DA:39:D1:23:08:96:B9:CD:4E:CD:6C:32:A3`
   - Release SHA-1: `E8:EC:AD:1E:33:C5:8A:50:7F:24:7B:12:D5:4B:D8:17:58:70:9A:83`
   - Release SHA-256: `9D:70:99:E4:13:04:21:E5:79:11:88:B8:EB:74:83:13:71:EA:7A:64:83:E2:C9:89:DF:AE:5D:78:5A:7C:49:F9`
2. أعد تنزيل `packaging/android/app/google-services.json`.
3. Sites/Supabase environment:
   - `FCM_SERVICE_ACCOUNT` = محتوى JSON لحساب الخدمة.
   - `SUPABASE_SERVICE_ROLE_KEY` أو `THIMAR_PUSH_SECRET`.
4. تحقق:
   - `curl -s https://thimar.freebuff.page/api/push/health -H 'x-push-secret: <secret>'`

## ٢) جهاز/صورة اختبار

- استخدم telefon Android حقيقي (Android 13+) أو صورة `google_apis_playstore`.
- لا تستخدم `google_apis` (بلا Play Store) لإثبات FCM.
- ثبّت APK Debug (versionCode 42).

## ٣) حسابات اختبار

- حساب مستقبل: `thimar-fcm-receiver-test`
- حساب مرسل: `thimar-fcm-sender-test`
- لا تستخدم حسابات الإنتاج ولا ترسل إشعارات لمستخدمي الإنتاج.

## ٤) خطوات التحقق

1. سجّل دخول المستقبل.
2. اقبل إذن الإشعارات.
3. تحقق من `launch-log.txt`: `ربط رمز الإشعارات بالحساب (secure): HTTP 204/200`.
4. تحقق في Supabase:
   ```sql
   select token, account_id, device_id, platform, app_version_code, updated_at
   from public.thimar_fcm_tokens
   where account_id = 'thimar-fcm-receiver-test';
   ```
5. أرسل إشعارًا للحساب المستقبل فقط باستخدام خادم الاختبار (السر من Secret manager، ليس من المستودع):
   ```bash
   curl -sS -X POST https://thimar.freebuff.page/api/push/send \
     -H 'Content-Type: application/json' \
     -H 'x-push-secret: <THIMAR_PUSH_SECRET>' \
     -d '{"accountIds":["thimar-fcm-receiver-test"],"title":"FCM real test","body":"open updates","url":"/settings/updates?update=1","tag":"fcm-real-test"}'
   ```
6. اختبر الحالات:
   - التطبيق مفتوح.
   - التطبيق في الخلفية.
   - التطبيق مغلق تمامًا.
   - الضغط على الإشعار وفتح `/settings/updates?update=1`.
   - تجديد FCM Token (حذف بيانات التطبيق/إعادة تثبيت) ثم تحقق من صف جديد.
   - انقطاع الإنترنت ثم عودته.
   - عدم تكرار الإشعار (أرسل نفس `tag` مرتين).
   - عدم إرسال إشعار لحساب/جهاز غير مستهدف (استخدم حسابًا ثالثًا).

## ٥) ما يُعدّ إثباتًا

- سجل `launch-log.txt` يُظهر ربط الرمز.
- صف `thimar_fcm_tokens` للحساب المستقبل فقط.
- استجابة `/api/push/send` (sent/failed/invalid).
- لقطة شاشة إشعار + لقطة بعد الضغط.
- لا يوجد صف/إشعار لحساب ثالث.

## ٦) ما لا يثبت هذا الاختبار

- إيقاف telefon كاملًا (إيقاف طاقة) وقيود البطارية.
- FCM على كل أجهزة/شبكات الإنتاج.
- صلاحية `thimar_bind_fcm_token_secure` ما زالت تُراجع (انظر Migration 20261122).
---

## ٧) اختبار معزول (Isolated) — نتائج 2026-12-16

**النطاق:** حساب واحد فقط (`thimar-fcm-receiver-test`)، بدون إشعارات إنتاج، بدون workflows.

### تم التحقق (server-side)
- `thimar_push_config.secret_hash` يطابق SHA-512 للسر في `.secrets/push-secret.new` (1 صف).
- GitHub Secret `THIMAR_PUSH_SECRET` metadata: updated_at 2026-12-16T08:57:20Z.
- `/api/push/health` مع Secret → HTTP 200 (FCM serviceAccount ok, oauth ok; Supabase tokensReadable true, tokens 0).
- `/api/push/health` بدون Secret → HTTP 404 NOT_FOUND.
- `/api/push/key` → HTTP 200.
- Edge Function `send-push` (isolated, account `thimar-fcm-receiver-test`) → HTTP 200 `{sent:0, note:"NO_TOKENS"}` (السر مقبول، لا رمز مسجّل بعد).

### لم يتم التحقق (يتطلب جهاز Android حقيقي)
- تسجيل FCM Token وربطه (`thimar_bind_fcm_token_secure`).
- ظهور الجهاز في `thimar_fcm_tokens`.
- وصول الإشعار (foreground / background / بعد إغلاق التطبيق).
- الضغط على الإشعار وفتح `/settings/updates?update=1`.
- تجديد Token / انقطاع الشبكة / عدم تكرار (tag).

### ملاحظة تقنية (مسار Worker)
- `/api/push/send` (worker) يُرجع 502 `DB 401: permission denied for table thimar_push_subscriptions` لأن جدول الاشتراكات (Web Push) محمي بـ RLS ولا توجد سياسة anon. مسار FCM (Edge Function `send-push`) يعمل (NO_TOKENS). لاختبار FCM استخدم Edge Function. لا تُعدّل RLS.

### الخلاصة
- **تم اختباره فعليًا:** سلامة Secret، endpoints، auth، readiness of FCM path (Edge).
- **لم يتم اختباره فعليًا:** تسجيل token وتسليم إشعار على جهاز.
- HTTP 200 / oauth ok **لا** يُعدّ دليلًا على استلام الإشعار.

---

## ٨) APK الاختبار (لا إنشاء APK جديد)

- الملف: `artifacts/thimar-1.11.17-build40.apk`
- Package: `app.thimar.quran`
- versionName: `1.11.17`
- versionCode: `40`
- minSdk: `23`, targetSdk: `34`
- Permission: `android.permission.POST_NOTIFICATIONS` موجودة.
- التوقيع:
  - SHA-1: `E8:EC:AD:1E:33:C5:8A:50:7F:24:7B:12:D5:4B:D8:17:58:70:9A:83`
  - SHA-256: `9D:70:99:E4:13:04:21:E5:79:11:88:B8:EB:74:83:13:71:EA:7A:64:83:E2:C9:89:DF:AE:5D:78:5A:7C:49:F9`
  - Subject: `CN=Thimar, OU=Thimar, O=Thimar, L=Riyadh, ST=Riyadh, C=SA`

### تثبيت على جهاز Android (بدون إنشاء APK)
```bash
adb install -r artifacts/thimar-1.11.17-build40.apk
```

### خطوات الاختبار (جهاز واحد + حساب مستقبل فقط)
1. ثبّت APK (versionCode 40).
2. افتح التطبيق وسجّل دخول `thimar-fcm-receiver-test`.
3. اقبل إذن الإشعارات (Android 13+).
4. تحقق من `launch-log.txt`: `ربط رمز الإشعارات بالحساب (secure): HTTP 204/200`.
5. تحقق في Supabase:
   ```sql
   select token, account_id, device_id, platform, app_version_code, updated_at
   from public.thimar_fcm_tokens
   where account_id = 'thimar-fcm-receiver-test';
   ```
6. تفويض الجهاز:
   - `thimar_authorize_device` (مع device secret + nonce).
7. ربط آمن:
   - `thimar_bind_fcm_token_secure`.
8. إرسال إشعار معزول (Edge Function فقط):
   ```bash
   curl -sS -X POST https://jbsvmpiwdwowizzfzlqr.supabase.co/functions/v1/send-push \
     -H 'Content-Type: application/json' \
     -H 'Authorization: Bearer <ANON_KEY>' \
     -H 'X-Push-Secret: <THIMAR_PUSH_SECRET>' \
     -d '{"accountIds":["thimar-fcm-receiver-test"],"title":"FCM real test","body":"open updates","url":"/settings/updates?update=1","tag":"fcm-real-test"}'
   ```
9. اختبر:
   - foreground
   - background
   - closed then reopened
   - tap → `/settings/updates?update=1`
   - token renewal (clear app data/reinstall) → new row
   - network drop then restore
   - duplicate tag sent twice
   - third account must receive nothing

### ما يُعدّ إثباتًا
- صف `thimar_fcm_tokens` للمستقبل فقط.
- لقطة شاشة إشعار + بعد الضغط.
- استجابة Edge Function (sent/failed).
- لا صف/إشعار لحساب ثالث.

## ٩) /api/push/send (502) — تحليل وتحديث كود
- السبب: `sendToAccounts` يقرأ `thimar_push_subscriptions` (Web Push) بمفتاح anon/Service Role؛ RLS يمنع anon. عند 401 يتوقف قبل مسار FCM.
- الأثر: fallback الإشعارات (notifyAccounts/serverTestPush) يفشل؛ primary chat path (thimar-notify) unaffected.
- الإصلاح (كود، بدون تغيير RLS/DB): في `worker-push.js` و `worker.bundle.js`، جعل قراءة Web Push غير قاتلة (catch → `subscriptions=[]`) ومتابعة مسار FCM. أُضيف `webPushError` للتشخيص.
- لم يُنشر (Freebuff Sites هو الناشر). الإنتاج لا يزال يُظهر 502 RLS حتى النشر.
- توصية: التحقق من `SUPABASE_SERVICE_ROLE_KEY` في Sites (قد يكون anon/invalid). لا تعطيل RLS.

## ١٠) صورة الغلاف (Cover)
- المرشح الوحيد في GitHub (commit `b112345` "Add files via upload"):
  - `public/images/thimar-icon-source.png`
  - size: 344,633 bytes
  - dimensions: 1254×1254, PNG, mode P
  - link: https://github.com/jj1333961-code/Thimar-Vite/blob/main/public/images/thimar-icon-source.png
- لم أجد صورة cover/banner/hero/splash أخرى في أي فرع أو commit أو Supabase Storage (student-photos فقط).
- لم أدمجها لأنها مسماة "icon source" (مربعة) ولا يمكن إثبات أنها الغلاف المقصود. أوقفت الدمج per requirement.
- المرشحون: `public/images/thimar-icon-source.png` فقط. أطلب تأكيد المستخدم قبل الدمج.

## ١١) نتائج الاختبارات
- `tsc --noEmit`: pass.
- `npm run build`: pass (6.49s).
- `npm run test:worker`: 20/20 pass.
- `npm run test:security`: 9/9 pass.
- `npm run test:android-security`: 10/10 pass.

## ١٢) ملفات تغيرت
- `worker-push.js`: web push read non-fatal + `webPushError`.
- `worker.bundle.js`: same (deployed entrypoint).
- `artifacts/FCM-REAL-TEST.md`: documentation (this file).

## ١٣) ما بقي غير مختبر
- تسجيل/ربط FCM Token على جهاز (لا هاتف).
- وصول إشعار foreground/background/closed.
- ضغط الإشعار وفتح URL.
- تجديد Token / network / dedup.
- Web Push через worker (RLS/service key).
- GitHub Actions secret usage (لم تشغّل workflows).
- صورة الغلاف (لم تُحدد/تدمج).
- نشر worker fix (Freebuff Sites).
