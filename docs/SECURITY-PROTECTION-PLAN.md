# خطة حماية ثمار (موقع + تطبيق) — Security Protection Plan

تاريخ: 2026-12-16

## 1. سبب الخطأ (تحديث التطبيق لا يُقبل)

- `android.json` (المنشور) يُعلن `fileSize=73666213` و `sha256=18ad210b…` (APK الجديد).
- GitHub Release `v1.11.22` كان يحتوي APK **قديمًا** (`73665223` / `83427c2b…`).
- عدم تطابق الحجم/البصمة → رفض التحديث («لا يقبل التحديث»).
- **الإصلاح**: رفع APK الجديد (`app-release.apk`, 73666213 B, sha `18ad210b…`) إلى Release `v1.11.22` (تم، مع `--clobber`). تحقق: تنزيل جديد يعطي 73666213 / `18ad210b…`.

## 2. ثغرات مُكتشفة / مُصلحة

| # | الثغرة | الحالة | الإصلاح |
|---|--------|--------|---------|
| 1 | Cloudflare beacon injection في `index.html` (12992 vs 12625 بایت) عند `Accept: text/html` → فشل Hash | مُصلح | `Accept: */*` في `ThimarAssetUpdater` (manifest + downloads) |
| 2 | بوابة إصدار مبكرة (`remoteResourceCode < installedResourceCode`) تمنع التحديث | مُصلح | إزالة البوابة؛ مقارنة الملفات فعليًا |
| 3 | APK مُحدّث (GitHub) ≠ `android.json` (Hash/size) | مُصلح | رفع APK الجديد (هذا التقرير) |
| 4 | Debug override عبر SharedPreferences (`thimar_test`) يسمح بتحويل المحدّث إلى خادم مُسيطِر | مُصلح | إزالة override؛ أصول الإنتاج ثابتة |
| 5 | `/api/errors` بلا حد → إغراق سجلات (DoS) | مُصلح | حد 30/دقيقة/عنوان IP |
| 6 | CSP بدون `upgrade-insecure-requests` | مُصلح | إضافة إلى CSP |
| 7 | Cloudflare Web Analytics beacon (تتبع زوار) — مُحجب بـ CSP (script-src لا يتضمن static.cloudflareinsights.com) | مُخفَّف | تعطيل في لوحة Cloudflare (إجراء يدوي) |
| 8 | لا تحقق Hash لـ APK قبل التثبيت (تنزيل عبر مدير النظام) | مُخفَّف | تحقق OS (توقيع) + metadata sha256 للعميل |
| 9 | لا تثبيت صامت / Play Protect | مُطبَّق | لا مُثبّت داخل التطبيق (android-security 10/10) |

## 3. طبقات الحماية (موجودة)

### موقع (Cloudflare Worker)
- HTTPS only + HSTS (1 سنة).
- CSP: default-src 'self', object-src 'none', frame-ancestors 'none', form-action 'self', script-src محدد.
- X-Frame-Options: DENY, X-Content-Type-Options: nosniff, Referrer-Policy: strict-origin-when-cross-origin.
- COOP: same-origin.
- Permissions-Policy: كاميرا/ميكروفون/موقع لـ self فقط؛ payment/usb/serial/bluetooth معطّلة.
- Push: `/api/push/send` يتطلب جلسة أو سر؛ المستلم مقيد بحسابه.
- AI chat: system prompt ثابت على الخادم؛ rate limit 20/دقيقة, 100/يوم؛ لا قبول دور system من العميل.
- Asset upload: يتطلب `x-upload-token` (مقارنة ثابتة الزمن) + path prefix allowlist + حجم ≤ 60MB.
- Session verify: HMAC + cache 60s + fail-closed.

### تطبيق Android
- Network Security Config: cleartext false, trust-anchors system only (لا MITM عبر شهادات المستخدم).
- WebView: mixed content NEVER_ALLOW, allowFileAccess false, SSL errors cancel, trusted origin exact HTTPS.
- JS bridges: Trusted origin gating, geolocation/camera/mic permission gating.
- APK updates: لا مُثبّت داخل التطبيق؛ تنزيل عبر مدير النظام/المتصفح (تجنب Play Protect dropper).
- SecureStore: Android Keystore (مشفّر).
- User data (localStorage/IndexedDB) لا تُلمس من المحدّث.
- Protected paths في deletion loop (user-data, settings, quran/user, recitation/user).

### تحديثات (Differential)
- SHA-256 + size verify لكل ملف.
- staging → verify → commit with rollback.
- protected paths في حذف الملفات.
- AtomicBoolean lock + 60s rate limit.
- clearCache قبل reload.
- Accept: */* لتجنب beacon injection.

## 4. إجراءات يدوية (مستخدم/لوحة تحكم)

1. تعطيل Cloudflare Web Analytics beacon في لوحة Cloudflare (Analytics → Web Analytics → Remove site / disable).
2. تدوير `CLOUDFLARE_API_TOKEN` (موجود في `.env.local`) إن شُكَّ في تسريبه؛ حفظه كسر Freebuff secret (لا في repo).
3. إعداد `CONVEX_DEPLOY_KEY` إن لزم (من لوحة Convex) — لا وضعه في repo.
4. التحقق على جهاز Android حقيقي: تثبيت APK، اكتشاف تحديث، تنزيل، reload، offline، hash match.

## 5. what remains unverified

- اختبار on-device (emulator binary غير متوفر في البيئة).
- تحقق Hash محلي vs منشور على جهاز (يتطلب جهاز).
- إثبات «مطابقة 100%» (يتطلب جهاز).

## 6. ملاحظات أمنية (لا تفعل)

- لا تضع أي مفتاح/رمز في commit أو chat.
- لا تستخدم `text/html` Accept في طلبات المحدّث.
- لا تُعِد تفعيل in-app APK installer (Play Protect).
- لا تُضِف override لـ manifest URL (حتى في debug).
