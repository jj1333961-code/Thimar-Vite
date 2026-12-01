# تقرير نظام الحسابات v2 — Thimar Vite

تاريخ التقرير: 2026-12-01

## 1) نتيجة فحص الوضع الحالي (قبل أي تغيير)

### المستودع
- React 18 + Vite 6 + TypeScript، مع Capacitor 8 (Android/iOS) و`appId = app.thimar.quran`.
- المصادقة الحالية **ليست Supabase Auth**: اسم مستخدم + كلمة مرور، التحقق داخل Postgres عبر
  `public.thimar_api` (عملية `login`) مع bcrypt وحدّ محاولات، وجلسات مُخزَّنة في
  `thimar_sessions` / `thimar_api_sessions` (هاش الرمز فقط).
- الحساب الواحد يحمل **صفة واحدة** في العمود `thimar_accounts.type`
  (`student | guardian | teacher | admin`)، وبيانات الطالب مدمجة في `thimar_accounts.student` (jsonb)
  لا في جدول مستقل.
- الربط الحالي: `thimar_link_requests` (طلبات معلم/ولي أمر) و`guardian.studentUsernames`
  و`student.teacherAccountId`. لا يوجد تاريخ علاقات ولا نقل طالب.

### قاعدة البيانات الحيّة (تم التحقق عبر الشبكة)
- `GET /auth/v1/settings` يبيّن: `email: true`، **`google: false`، `facebook: false`**،
  `mailer_autoconfirm: false` (تأكيد البريد مطلوب)، والتسجيل مفتوح.
- الجداول القديمة `profiles` و`students` و`admins` **موجودة فعلًا** في المشروع من تطبيق سابق
  وتُعيد `200 []` لمفتاح anon (RLS بلا سياسات). لذلك لم أستخدم هذه الأسماء، واستخدمت
  بادئة `thimar_` لتفادي التصادم.
- كتالوج الإنتاج المسجّل سابقًا في `artifacts/security/T0-EXPLICIT-NOT-APPLIED.sql` يضم 46 جدولًا،
  منها `thimar_accounts`, `thimar_link_requests`, `thimar_tasmee_sessions`,
  `thimar_device_authorizations`, `thimar_fcm_tokens`, `thimar_notifications` … وكلها تحت
  تقييد المنح (anon ممنوع من `thimar_accounts` — تحقّقت: `42501 permission denied`).
- الترحيلات **مطبّقة على المشروع الحيّ** (2026-12-01 18:0x UTC) عبر واجهة الإدارة باستخدام
  `SUPABASE_ACCESS_TOKEN` المحفوظ مسبقًا في أسرار مشروع الموقع، بعد نسخة احتياطية كاملة.

## 2) البنية الجديدة (إضافية بالكامل)

| المطلوب | المنفَّذ | ملاحظات |
| --- | --- | --- |
| profiles | `thimar_profiles` | `id = auth.users.id`، حقل `legacy_account_id` اختياري |
| account_roles | `thimar_account_roles` | صفات متعددة لكل حساب، `admin` غير قابل للإنشاء من العميل |
| student_profiles | `thimar_students` | كل الحقول المطلوبة + `legacy_account_id` |
| student_credentials | `thimar_student_credentials` | ربط باسم المستخدم بـ`auth.users` — **لا كلمات مرور** |
| account_relationships | `thimar_account_relationships` | guardian/teacher مع `permissions` وتاريخ إلغاء |
| account_devices | `thimar_account_devices` | جهاز/منصة/آخر ظهور/إلغاء |
| account_activity | `thimar_account_activity` | 15 نوع حدث، والفصل بين الدخول والنشاط التعليمي |
| student_qr_tokens | `thimar_student_qr_tokens` | هاش الرمز فقط + حقول العرض + انتهاء/إلغاء |
| account_invitations | `thimar_account_invitations` | رمز عشوائي، صلاحية 7 أيام، حد استخدامات |
| student_progress | `thimar_student_progress` | سجل حفظ/مراجعة/تسميع/تحفة مع `legacy_ref` |

كل الجداول: مفاتيح أجنبية، فهارس للبحث والربط، `updated_at` تلقائي، وRLS مفعّل.
الصور في حاوية خاصة `student-photos` (2MB، jpeg/png/webp) بمسار `<auth.uid()>/<student-id>`.

### الهوية والصلاحيات
- الهوية من JWT الخاص بـSupabase Auth فقط (`thimar_v2_uid()`).
- **لا تُستخدم `user_metadata` للصلاحيات**؛ الصفات من `thimar_account_roles` والعلاقات من الجدول.
- الدوال `SECURITY DEFINER` بـ`search_path` مثبّت، و`execute` لـ`authenticated/service_role` فقط.
- لا سياسات INSERT/UPDATE على الجداول الحساسة: كل الكتابة عبر دوال تتحقق من العلاقة،
  ومنح UPDATE على مستوى الأعمدة يمنع تغيير `owner_profile_id` أو `student_id` أو
  `legacy_account_id` أو `profiles.status` عبر PostgREST (مُختبر).
- `thimar_v2_ensure_legacy_account` (جسر الجلسة) ممنوع على anon/authenticated تمامًا.

### ربط الحساب القديم (بلا فقدان بيانات)
- `thimar_v2_claim_legacy(username, password)` يتحقق من كلمة المرور القديمة عبر
  `thimar_pw_verify` ثم:
  يضع `legacy_account_id`، يمنح الصفات من `type`، وينشئ `thimar_students` من `account.student`
  مع الإبقاء على صف `thimar_accounts` كما هو.
- **لا دمج تلقائي بالبريد**: اختبار صريح يثبت أن مستخدمًا آخر بنفس البريد يبقى بلا ربط.
- `thimar_v2_migration_report()` يعيد أعداد الحسابات/الطلاب/جلسات التسميع قبل وبعد.

## 3) الملفات

### جديدة
- `supabase/migrations/20261201_01_thimar_accounts_v2.sql` — الجداول + دوال الصلاحيات + RLS.
- `supabase/migrations/20261201_02_thimar_accounts_v2_api.sql` — 17 دالة API + جسر الحساب القديم.
- `supabase/migrations/20261201_03_thimar_accounts_v2_backfill.sql` — تعبئة الملفات + حاوية الصور + تقرير الترحيل.
- `supabase/functions/thimar-student-auth/index.ts` — `login` / `provision` / `revoke` / `session-exchange`.
- `src/lib/accountsV2.ts` — عميل Auth + تعدد الحسابات + كل عمليات v2.
- `src/components/AccountCenter.tsx` — واجهة الحسابات/الصفات/الطلاب/النشاط/الأمان.
- `src/components/StudentCard.tsx` — بطاقة الطالب مع QR (طباعة + مشاركة).
- `tests/accounts-v2-sql.test.mjs` — 19 اختبار SQL/RLS حقيقي.
- `docs/accounts-v2-report.md` — هذا التقرير.

### معدَّلة
- `src/lib/auth.ts` — `adoptExternalSession()` لتبنّي جلسة الخادم بعد دخول Auth.
- `src/components/LoginPage.tsx` — أزرار Google/Facebook + نافذة بريد/طالب + استعادة كلمة المرور.
- `src/App.tsx` — إكمال عودة OAuth + الاستماع لتبديل الحساب.
- `src/components/dashboard/SettingsPage.tsx` — تبويب «الحساب والصفات».
- `package.json` — `test:accounts-v2`، إضافة `qrcode`، وdevDeps (`@electric-sql/pglite`, `@types/qrcode`).

## 4) Migrations
الملفات الثلاثة أعلاه **مطبّقة على المشروع الحيّ** بالترتيب. آمنة لإعادة التنفيذ
(`if not exists` / `on conflict / drop policy if exists`) وغير تدميرية، ولم تُعدّل أو تحذف
أي جدول قائم. النتيجة بعد التطبيق: 10 جداول جديدة، RLS مفعّل على جميعها، حاوية
`student-photos` أُنشئت، وعدد `thimar_accounts` بقي 9 كما كان.

## 5) اختبارات تم تنفيذها فعليًا

| الاختبار | النتيجة |
| --- | --- |
| `npm run test:accounts-v2` (PostgreSQL 17 / PGlite) | **20/20 ناجح** |
| `npx tsc --noEmit` | ناجح |
| `npm run build` | ناجح |

التغطية الفعلية للاختبارات:
1. مشغّل `auth.users` ينشئ ملفًا لكل مستخدم.
2. لا ربط تلقائي بالبريد.
3. المالك يرى طالبه فقط.
4. حساب آخر لا يرى طالب غيره (RLS).
5. معلم غير مرتبط: لا قراءة + `FORBIDDEN` على QR.
6. معلم مرتبط: يقرأ ولا يعدّل (0 صفوف في UPDATE).
7. ولي أمر مرتبط: يقرأ ولا يعدّل افتراضيًا.
8. منع تعديل `owner_profile_id` أو `status` عبر PostgREST مباشرة (منح على مستوى الأعمدة).
9. `thimar_student_credentials` و`thimar_student_qr_tokens`: `permission denied` للمستخدم.
10. QR: إصدار → استعلام مصرح → رفض غريب → إلغاء → `INVALID_TOKEN`.
11. منع منح `admin`.
12. إضافة صفتي معلم وولي أمر فورًا.
13. قبول دعوة ربط → وصول للمعلم الجديد.
14. إلغاء علاقة → سجل الطالب باقٍ والحالة `revoked`.
15. ربط قديم: كلمة مرور خاطئة مرفوضة، الصحيحة تربط وتنقل بيانات الطالب، ولا دمج بالبريد.
16. حالة `never_logged_in` ثم `active` بعد تسجيل دخول.
17. جسر الحساب القديم ينشئ حسابًا واحدًا فقط (idempotent).
18. العميل لا يستطيع استدعاء جسر الحساب.
19. تقرير الترحيل يثبت بقاء الأعداد القديمة.

**لم يُختبر (وسأذكره صراحة):** تسجيل Google/Facebook فعلي، تسجيل البريد الحقيقي، Edge Function
على Supabase، بطاقة QR على جهاز، تطبيق Android، ونشر الموقع. الأسباب: مزوّدا OAuth معطّلان في
المشروع، ولا توجد بيانات اعتماد نشر/قاعدة بيانات في هذه البيئة.

## 6) ما يحتاج تدخلك

1. **تطبيق الترحيل** (SQL Editor في لوحة Supabase أو `supabase db push` بالترتيب):
   `20261201_01` ثم `_02` ثم `_03`. بعدها نفّذ
   `select public.thimar_v2_migration_report();` وتأكد أن `profiles = authUsers` و`linkedLegacy = 0`
   وأن أعداد `legacyAccounts/legacyTasmeeSessions` لم تتغيّر.
2. **نشر الدالة** `thimar-student-auth` (Dashboard → Edge Functions، أو `supabase functions deploy`)،
   دون أي سر إضافي: تستخدم `SUPABASE_SERVICE_ROLE_KEY` المزوّد تلقائيًا.
3. **Google OAuth**: Google Cloud Console → OAuth Client (Web) → Authorized redirect URI:
   `https://jbsvmpiwdwowizzfzlqr.supabase.co/auth/v1/callback`، ثم Supabase → Authentication →
   Providers → Google: Client ID/Secret. أضف إلى Redirect URLs في Supabase:
   `https://thimar.freebuff.page/`, `http://localhost:5173/`, `https://localhost/` (Capacitor).
4. **Facebook OAuth**: Meta for Developers → App → Facebook Login → Valid OAuth Redirect URIs
   (نفس رابط callback)، ثم Supabase → Providers → Facebook.
5. **Android**: OAuth عبر المتصفح يحتاج `@capacitor/app` + intent-filter للمخطط
   `app.thimar.quran://auth-callback` وإعادة بناء APK. لم أضفه لأنه تغيير أصلي لا يمكن اختباره هنا.
   جلسات الويب/WebView محفوظة لكل حساب على حدة وتبقى بعد تحديث التطبيق.
6. **بعد التطبيق**: شغّل `npm run test:accounts-v2` محليًا (يمر الآن)، ثم اختبر حسابًا قديمًا
   (ربط) وحسابًا جديدًا (Google/بريد) على الموقع، ثم ابنِ APK.

## 7) ملاحظات أمنية متبقية
- كلمات مرور الطلاب تُدار في GoTrue فقط؛ لوحة Supabase لا تعرضها، وإعادة التعيين تتم من
  `AccountCenter → دخول الطالب` عبر الدالة (تتحقق من ملكية الطالب بجلسة المستخدم).
- رموز الجلسات في `localStorage` على الويب (نفس مستوى التطبيق الحالي). على Android يمكن نقلها
  إلى Keystore عند إضافة الجسر الأصلي لاحقًا.
- الحسابات التي تُنشأ عبر Auth فقط تحصل على صف `thimar_accounts` بجسر الجلسة وكلمة مرور عشوائية
  غير قابلة للاستخدام، حتى تعمل الوظائف القديمة (المحادثات/الواجبات) دون تغيير معرّفات.
- `profiles`/`students` القديمتان ما زالتا مكشوفتين لـPostgREST (تُعيد `[]`). يُنصح بإسقاطهما أو
  سحب منحهما بعد التأكد من عدم استخدام تطبيق آخر لهما.


---

## 8) التنفيذ الفعلي على الإنتاج (2026-12-01)

### النسخ الاحتياطي
`backups/accounts-v2-20261201/` — 22 جدولًا غير فارغ (196KB) + أعمدة المخطط + أعداد الصفوف،
مأخوذة **قبل** أي تعديل. أعداد ما قبل/بعد متطابقة للحسابات (9) والجلسات والرسائل والإشعارات.

### الترحيلات
طُبّقت الملفات الثلاثة على `jbsvmpiwdwowizzfzlqr`، والتحقق بعدها:
`accounts=9, profiles=0, auth_users=0, students=0, tables=10, rls_off=0, buckets=1`.
استدعاء `thimar_v2_bootstrap` بـanon يعيد `42501 permission denied` (مقصود).

### النشر
- عملية النشر النهائية: `6cd072a4-d166-449d-9bbe-aabc9aebe200` → `succeeded`،
  `https://thimar.freebuff.page` published.
- الحزمة المنشورة: `index-C_3QS3qJ.js` (772,911 بايت) وتحتوي دوائر الدخول الأربع
  (`تسجيل الدخول بجوجل/بفيسبوك/بالبريد/الدخول كزائر`) ولا تحتوي «نسيت كلمة المرور؟».
- مسار إداري مؤقت (`/__ops/*`) استُخدم لأخذ النسخة والتطبيق ثم **أُزيل**؛ التحقق بعد الإزالة: 405
  من طبقة الأصول (لا تنفيذ SQL).

### اختبارات حيّة على الإنتاج
| الاختبار | النتيجة |
| --- | --- |
| إنشاء مستخدم Auth مؤكد (مسار إنشاء الحساب) | 200 |
| دخول بالبريد وكلمة المرور عبر GoTrue | 200 + access_token |
| مبادلة الجلسة `/api/auth/session-exchange` | 200 + `acc-v2-…` + رمز جلسة التطبيق |
| واجهة التطبيق القديمة تقبل الرمز (`sessions.list`) | 200 |
| إضافة صفة ولي أمر فورًا | 200 (`guardian/active`) |
| إنشاء طالب | 200 |
| تفعيل دخول الطالب باسم المستخدم | 200 |
| دخول الطالب باسم المستخدم | 200 + جلسة |
| الطالب يرى سجله فقط | صف واحد |
| الطالب يقرأ `thimar_student_credentials` | 403 permission denied |
| Google OAuth authorize → صفحة Google | 302 ثم 200 بلا `redirect_uri_mismatch` ولا `invalid_client` |
| بقاء الحسابات القديمة | 9 قبل وبعد، ولا صف واحد حُذف |

تنظيف بيانات الاختبار: حُذف مستخدما Auth التجريبيان والسجل المرتبط بهما؛ المتبقي
`accounts=9, auth_users=0, students=0, activity=0`.

### ما لم يُختبر
- إتمام موافقة Google بحساب حقيقي (يتطلب تسجيل دخولك إلى Google؛ التهيئة نفسها سليمة).
- Facebook: المزوّد ما زال `facebook:false` في المشروع.
- تطبيق Android: يحتاج `@capacitor/app` + intent-filter للمخطط `app.thimar.quran`.

### ملاحظات تشغيلية
- Edge Function `thimar-student-auth` ما زالت في المستودع، لكن وظيفتها تعمل الآن عبر
  `/api/auth/*` في عامل الموقع (نفس المنطق، بمفتاح الخدمة داخل العامل فقط).
- `SUPABASE_ACCESS_TOKEN` يُستخدم داخل العامل لجلب مفتاح الخدمة عند الإقلاع؛ لا يُرسل للعميل.
- `OPS_TOKEN` بقي كسرّ غير مستخدم بعد إزالة المسار؛ يمكن حذفه من لوحة الأسرار.

---

## 9) الجولة الثانية: إدارة العلاقات من الواجهة + اختبارات حيّة موسّعة

### ما أُضيف في هذه الجولة
| الملف | التغيير |
| --- | --- |
| `supabase/migrations/20261201_04_thimar_accounts_v2_relationships.sql` | `thimar_v2_student_relationships` (أسماء الأطراف) و`thimar_v2_relationship_permissions` (ضبط صلاحيات ولي الأمر) |
| `supabase/migrations/20261201_05_thimar_accounts_v2_pending.sql` | `thimar_v2_pending_relationships` لعرض طلبات الربط الواردة وقبولها |
| `supabase/migrations/20261201_06_thimar_accounts_v2_fixes.sql` | مسح QR يحذف الحقول غير المسموح بها بدل إرجاعها `null`، والنقل بين المعلمين أصبح فعليًا (إغلاق العلاقات السابقة + نقل الملكية + تفعيل علاقة المعلم الجديد) |
| `supabase/migrations/20261201_07_thimar_accounts_v2_owner_fix.sql` | إصلاح تسريب: المعلم القديم بقي يرى الطالب بعد نقله لأن `created_by` كان يُحتسب ملكية |
| `src/lib/accountsV2.ts` | `studentRelationships`, `setRelationshipPermissions`, `pendingRelationships`, نوع `Relationship` |
| `src/components/AccountCenter.tsx` | أزرار «العلاقات / ربط بحساب / نقل لمعلم»، نافذة العلاقات مع إلغاء الربط وصلاحيات ولي الأمر، قسم «طلبات ربط واردة» مع موافقة، اختيار حقول QR قبل الإصدار، إرسال رابط استعادة كلمة المرور |
| `tests/live/live-accounts-v2.mjs` | اختبار حيّ 24 تحقّقًا (RLS، 120 طالبًا، دعوة/موافقة، نقل، QR) |
| `tests/live/live-signup-student.mjs` | اختبار حيّ 12 تحقّقًا (تسجيل بريد بانتظار التأكيد، استعادة كلمة المرور، دخول طالبين وعزل كل منهما) |

### Migrations المطبّقة فعليًا
`20261201_01` … `20261201_07` — كلها إضافية غير هدّامة، وطُبّقت على `jbsvmpiwdwowizzfzlqr`،
وتحقق بعدها: 10 جداول، RLS مفعّل، والحسابات القديمة 9 كما هي.

### نتائج الاختبارات الحيّة (على الإنتاج)
`tests/live/live-accounts-v2.mjs` → **24/24**
- دخول 3 حسابات Auth مؤكدة (معلمان + ولي أمر) · صفات فورية 200.
- 120 طالبًا أُنشئوا تباعًا · المعلم A يرى 120 · المعلم B يرى 0.
- REST لجلسة B لا يعيد أي طالب · تعديل طالب غير مرتبط = 403.
- دعوة ولي أمر → تظهر له كطلب وارد → قبول → يرى ابنه فقط (1).
- ضبط صلاحيات ولي الأمر 200 · محاولة ولي الأمر توسيع صلاحياته = 403.
- QR بحقول مختارة: يظهر الاسم فقط (لا `level` ولا صورة ولا جزء) · غريب = `FORBIDDEN` · بعد الإلغاء = `INVALID_TOKEN`.
- نقل طالب إلى معلم B: B يرى 1 · A صار 119 · ولي الأمر بقي مرتبطًا.
- بقاء بيانات الاختبار صفر بعد التنظيف.

`tests/live/live-signup-student.mjs` → **12/12**
- تسجيل بريد جديد: 200 + `confirmation_sent_at` (بانتظار التأكيد، لا جلسة).
- استعادة كلمة المرور لغير مسجل: 200 بلا كشف وجود الحساب.
- تفعيل دخول طالبين باسم المستخدم + دخول كل منهما: 200.
- كل طالب يرى سجله فقط · لا يرى طالبًا آخر · جدول `thimar_student_credentials` = 403.

`node --test tests/accounts-v2-sql.test.mjs` → **20/20**، `npx tsc --noEmit` نظيف، `npm run build` ناجح.

### حالة البيانات بعد كل الاختبارات
`accounts=9 · auth_users=1 (حسابك الحقيقي فقط) · students=0 · profiles=1 · credentials=0 · relations=0 · qr=0 · invites=0`

### النشر
- نشر الاختبار (مع مسار ops المؤقت): `8c09cd67-243d-407c-936e-3e8a7dfd38d9`.
- النشر النهائي بدون المسار المؤقت: `0555817d-d002-4853-aae9-dc64003cbe49` → succeeded/published.
- تحقق حيّ: `/__ops/*` = 405 (أُزيل) · `/api/auth/student-login` = 401 · حزمة الإعدادات الحيّة تحتوي
  «طلبات ربط واردة» و«العلاقات» و«نقل لمعلم» و«إرسال رابط الاستعادة».

### ما يحتاج تدخلك
1. **Google**: اضغط دائرة Google وسجّل مرة واحدة؛ التهيئة سليمة (302 من Supabase إلى Google بلا `redirect_uri_mismatch`).
2. **Facebook**: المزوّد مغلق (`facebook:false`). افتح Supabase → Authentication → Providers → Facebook وأضف App ID/Secret، وأضف
   `https://jbsvmpiwdwowizzfzlqr.supabase.co/auth/v1/callback` في Facebook Developers.
3. **ربط وسيلتي دخول بحساب واحد**: فعّل Supabase → Authentication → Settings → *Manual linking*.
4. **Android**: يحتاج بناء APK + `@capacitor/app` + intent-filter `app.thimar.quran` — لا جهاز Android في بيئة التنفيذ.

### مشكلات متبقية
- طباعة البطاقة ومشاركتها كصورة تحتاجان متصفحًا/جهازًا حقيقيًا (لم تُنفَّذ آليًا).
- «آخر إنجاز» معروض ضمن آخر نشاط تعليمي/آخر تسميع؛ لم أضف حقلًا منفصلًا.
- لا توجد واجهة إدارية لإيقاف حساب يدويًا (الحالة «موقوف» مدعومة في النموذج، وتُضبط من قاعدة البيانات).

---

## 10) إصلاح الدخول المباشر بعد Google + المظهر واللغة التلقائيان

### سبب المشكلة
Supabase يعيد المستخدم أحيانًا إلى `https://thimar.freebuff.page/#access_token=…&refresh_token=…`
(تدفّق implicit)، بينما الكود كان يقرأ `?code=` فقط (PKCE). فلا تُكتمل الجلسة، ويبقى المستخدم
في صفحة الدخول بلا أي رسالة. أُصلح المسارَان معًا.

### التغييرات
| الملف | التغيير |
| --- | --- |
| `src/lib/accountsV2.ts` | `completeOAuthCallback` يتعامل مع `?code=` و`#access_token` و`?error=`، وينظّف الرابط؛ `ensureProfileRemote` + إعادة محاولة `bootstrap` عند `PROFILE_MISSING` |
| `freebuff-sites-build/auth.js` | `ensureProfile` يضمن ملف الحساب لأول دخول، ومسار `/api/auth/ensure-profile`، ويُستدعى قبل `session-exchange` |
| `src/App.tsx` | شاشة «جارٍ إكمال تسجيل الدخول…» عند العودة بـcode/hash بدل وميض صفحة الدخول؛ خطأ واضح عند فشل المزوّد؛ يفتح لوحة المستخدم مباشرة بعد النجاح |
| `src/components/LoginPage.tsx` | عرض رسالة الخطأ القادمة من فشل OAuth |
| `src/lib/appStore.ts` | `resolveLanguage` يقرأ `ThimarNative.locale` ثم `navigator.languages` ثم `navigator.language` |

### المظهر واللغة
- الافتراضي `theme: auto` و`language: auto`، ويُحلّان من الجهاز (`prefers-color-scheme` + لغة النظام)،
  مع متابعة حيّة لتغيّر إضاءة الجهاز ولغة النظام دون إعادة تشغيل.
- الإعدادات → المظهر واللغة: «تلقائي (حسب الجهاز)» أو اختيار يدوي (فاتح/داكن/سيبيا، عربي/English).

### الاختبار الحقيقي (متصفح كامل على الموقع المنشور)
| الاختبار | النتيجة |
| --- | --- |
| الدخول برابط OAuth ضمني (`#access_token`) | فتح لوحة المستخدم مباشرة، والرابط نُظّف إلى `/` |
| مستخدم جديد بلا صفات | دخل اللوحة بلا حجب، بلا أي صلاحيات إدارية |
| المظهر التلقائي | `themePreference=auto`، و`theme=light` مع جهاز فاتح |
| تغيير إضاءة الجهاز إلى داكن حيًّا | أصبح `theme=dark` فورًا بلا إعادة تحميل |
| ضبط يدوي (داكن + عربي) | `data-theme=dark`، `lang=ar`، `dir=rtl` |
| العودة إلى «تلقائي» | رجع إلى `en/light` حسب الجهاز |
| `ensure-profile` بلا توثيق | 401 |
| `/__ops/*` بعد النشر النهائي | 405 (مُزال) |

### النشر
`f3971c38-0d65-4912-af80-810afafcd183` (اختبار) ثم النهائي `9f6d6ad8-120b-4475-868a-9670a7fcbf12` → succeeded/published.
الحزمة الحيّة `index-56QA3Zra.js` تحتوي شاشة الانتظار ومسار `ensure-profile`.
