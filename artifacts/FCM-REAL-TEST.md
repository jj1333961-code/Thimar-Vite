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