# THIMAR — المكالمات (Calls) — تقرير اختبار فعلي (1.11.13)

التاريخ: 2026-11-30  
الفرع: `freebuff/d946da0783ff8899ce10bfbb`  
الإصدار: 1.11.13 (لم يُنشر APK جديد، ولم تتغير شهادة التوقيع)

## 1. المشاكل التي اكتُشفت (أسباب جذرية)

1. **بوابة Supabase ترفض رمز الجلسة المخصص في `Authorization`**
   - `thimar-turn` كان `verify_jwt=true`، والعميل يرسل رمز الجلسة (HMAC) في `Authorization` → `401 UNAUTHORIZED_LEGACY_JWT / Invalid JWT` قبل وصول الطلب إلى الدالة.
   - `thimar-calls` كان `verify_jwt=false` فيعمل، وهو تناقض هشّ.

2. **دالة TURN لا تجد أسرارًا مضبوطة**
   - بعد إصلاح المصادقة ظهر `503 TURN_NOT_CONFIGURED`، لأن الدالة تقرأ `EXPRESSTURN_SECRET` فقط، بينما المشروع يضبط `EXPRESSTURN_USERNAME` + `EXPRESSTURN_CREDENTIAL` و`METERED_OPENRELAY_USERNAME` + `METERED_OPENRELAY_CREDENTIAL` (لا يوجد `EXPRESSTURN_SECRET`). لذلك لم تكن بيانات TURN تُصدر أبدًا.

3. **`send-push` غير منشورة أصلًا** (`404 NOT_FOUND`)
   - إشعار المكالمة الواردة للتطبيق المغلق/في الخلفية لم يكن يعمل، لأن `thimar-calls` ينادي دالة غير موجودة.

4. **`send-update-notification` كانت `verify_jwt=true`** لهذا كانت سكربتات النشر ترسل السر المخصص في `Authorization` فترفضه البوابة (نفس سبب 401).

5. **رابط فتح التحديث `thimar://settings/updates?update=1`** كان يُحوَّل في Android إلى `/` فيضيع `update=1` (انظر تقرير الإشعارات).

## 2. الملفات المعدّلة

- `src/lib/call.ts` — `fetchTurnCredentials` و`callServer`: `Authorization: Bearer <anon>` + `X-Session-Token: <session>`.
- `supabase/functions/_shared/session.ts` — `bearerToken()` يفضّل `X-Session-Token` ويتجاهل مفاتيح Supabase.
- `supabase/functions/thimar-calls/index.ts` — قراءة `X-Session-Token` + إضافة الترويسة إلى CORS. (نُشرت v31 مع `verify_jwt=false` للتوافق مع العملاء القدامى.)
- `supabase/functions/thimar-turn/index.ts` — إضافة `x-session-token` إلى CORS + إصدار ICE من: HMAC إن وُجد، وإلا ExpressTURN الثابت، وإلا Metered، وإرجاع المزوّدين المضبوطين معًا. (نُشرت v24.)
- `supabase/functions/_shared/callPush.ts` — إرسال `apikey` + `Authorization: anon` + `X-Push-Secret` إلى `send-push`.
- `supabase/functions/send-push/index.ts` — دالة جديدة منشورة (v1): تقرأ `THIMAR_PUSH_SECRET` عبر `X-Push-Secret` أو ترويسة متوافقة، وتسمح بـ`service_role`، وتُعيد `401`/`501` واضحة دون كشف السر.

## 3. الاختبارات الفعلية ونتائجها

### 3.1 التحقق من TURN على الإنتاج
```
GET /functions/v1/thimar-turn  (anon + X-Session-Token)
HTTP 200
turnMode: stun+expressturn-static+metered-static
iceServers: 3  (STUN + ExpressTURN + Metered)
```
قبل الإصلاح: `401 UNAUTHORIZED_LEGACY_JWT` ثم `503 TURN_NOT_CONFIGURED`. الآن يُصدر بيانات اعتماد فعلية.

### 3.2 مكالمة صوتية بين مستخدمين حقيقيين (متصفحان منفصلان)
- المتصل `qa1113twssha`، المستقبِل `qa1113twsshb` على `http://localhost:5173` (بناء 1.11.13 المحلي).
- `create` → 200 `callId`، ووصلت الدعوة للمستقبِل، وقبل المكالمة.
- نتائج WebRTC (`getStats`):

| الطرف | connectionState | audio bytesIn | audio bytesOut |
|---|---|---|---|
| A | connected | 28,592 | 30,868 |
| B | connected | 30,868 | 28,592 |

- الصوت وصل في الاتجاهين (الأرقام متقابلة ومتزايدة). لا بقاء على «جارٍ الاتصال».
- إنهاء من A → الحالة «انتهت المكالمة (المدة 00:08)».

### 3.3 مكالمة فيديو بين المستخدمين نفسهما
- `connectionState: connected` على الطرفين.
- فيديو داخل في الاتجاهين: `framesDecoded` 179 و`videoIn` ≈ 265 KB على كل طرف، مع صوت متبادل.
- الإنهاء يعمل.

### 3.4 TURN relay (اختبار منفصل) — غير مُثبت

طُلب جمع مرشحات relay فقط (`iceTransportPolicy: "relay"`)، لكل مزوّد على حدة، مع تسجيل `icecandidateerror`:

| المزوّد | النقل | النتيجة |
|---|---|---|
| ExpressTURN | UDP 3478 | لا مرشح (مهلة) |
| ExpressTURN | TCP 3478 | `701` فشل اتصال |
| ExpressTURN | TLS 443 | **`401` رفض اعتماد** |
| Metered | UDP/TCP 80 | لا مرشح (مهلة) |
| Metered | TLS 443 | `400` |

السبب الجذري الثاني (مُثبت):
- سرّا Metered (`METERED_OPENRELAY_USERNAME` و`METERED_OPENRELAY_CREDENTIAL`) يحملان **نفس البصمة** في قائمة الأسرار، أي أنهما نفس القيمة؛ لا يمكن أن يكونا زوج username/password صالحًا.
- اعتماد ExpressTURN الثابت مرفوض بـ`401` على كل وسائل النقل، أي أنه منتهٍ/مسحوب.
- لا يوجد `EXPRESSTURN_SECRET` ولا `METERED_OPENRELAY_API_KEY`، فلا يمكن توليد اعتماد جديد من الخادم.

لذلك **TURN relay غير جاهز**، والمكالمات تنجح فقط عبر المسار المباشر (STUN).

### 3.5 مسار التجديد التلقائي (جاهز، ينتظر مفتاحًا)

نُشرت `thimar-turn` **v25**:
- إذا ضُبط `METERED_OPENRELAY_API_KEY` + `METERED_OPENRELAY_APP_NAME` فالدالة تجلب اعتمادًا جديدًا من
  `https://<app>.metered.live/api/v1/turn/credentials?apiKey=…` عند كل طلب (وضع `metered-api`)، بدل الاعتماد الثابت المنتهي.
- أو `METERED_TURN_CREDENTIALS_URL` لعنوان جلب جاهز.
- أو `EXPRESSTURN_SECRET` لتوليد HMAC (وضع `expressturn-hmac`).
- إن فشل الجلب ترجع تلقائيًا للاعتماد الثابت (دون تعطيل المكالمات المباشرة).

التحقق: `200` مع `turnMode: stun+expressturn-static+metered-static` (لم يُضف أي مفتاح بعد، فبقي الوضع الثابت).

**المطلوب لإكمال relay:** إضافة أحد الأسرار التالية في Supabase → Edge Functions → Secrets (لا تُرسل في المحادثة):
`METERED_OPENRELAY_API_KEY` + `METERED_OPENRELAY_APP_NAME`، أو `EXPRESSTURN_SECRET`، أو سرّي Metered الصحيحين.
ثم يلزم اختبار relay من جهاز/شبكة حقيقية، لأن هذه البيئة تحجب UDP وTCP 3478 (وتعترض 443 عبر وسيط)، فلا تصلح لإثبات relay.

### 3.6 ما لم يُختبر
- جهازان Android حقيقيان، صوت/فيديو عبر بيانات الهاتف أو Wi‑Fi مقيد.
- استقبال المكالمة والتطبيق في الخلفية/مغلق (يحتاج جهازًا؛ الإشعار الآن قابل للإرسال بعد نشر `send-push`).
- انقطاع الإنترنت/عووده، تبديل Wi‑Fi↔بيانات، ICE restart (الكود موجود، لم يُختبر على جهاز).
- تجديد TURN على جهاز حقيقي.

## 4. الخدمات/الأسرار/الصلاحيات المطلوبة

- المنشور الآن: `thimar-calls` v31، `thimar-turn` v25، `send-push` v1.
- الأسرار الموجودة: `SESSION_SIGNING_SECRET`, `SUPABASE_SERVICE_ROLE_KEY`, `THIMAR_PUSH_SECRET`, `FCM_SERVICE_ACCOUNT`, `EXPRESSTURN_USERNAME/CREDENTIAL`, `METERED_OPENRELAY_USERNAME/CREDENTIAL`.
- **مطلوب لتفعيل TURN relay:** أحد الأسرار: `METERED_OPENRELAY_API_KEY` + `METERED_OPENRELAY_APP_NAME` (توليد تلقائي، الأفضل)، أو `EXPRESSTURN_SECRET` (HMAC)، أو تصحيح `METERED_OPENRELAY_USERNAME/CREDENTIAL` (هما الآن نفس القيمة = غير صالحين). ولا تُرسل القيم في المحادثة.
- صلاحيات Android للاختبار على جهاز: CAMERA، RECORD_AUDIO، POST_NOTIFICATIONS، FOREGROUND_SERVICE، INTERNET.

## 5. الخلاصة

- **مكالمة صوتية وفيديو ثنائية الاتجاه تعمل فعليًا** بين مستخدمين، مع قبول/إنهاء وحالة «متصل».
- **TURN relay غير جاهز**: ExpressTURN يرفض بـ`401`، وسرّا Metered متطابقان (غير صالحين)، ولا مفتاح لتوليد اعتماد جديد. أُضيف مسار التجديد التلقائي في v25 وينتظر `METERED_OPENRELAY_API_KEY`.
- المكالمة نجحت عبر مسار مباشر؛ على شبكات بلا مسار مباشر ستفشل حتى يُضاف اعتماد TURN صالح ويُثبت جمع relay من شبكة حقيقية.
- لم يُنشر APK ولم تتغير شهادة التوقيع.
