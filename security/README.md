# نظام الأمان والجودة المستمر — ثمار

هذا المجلد مرجع الفحص الأمني الدائم. لا يتصل بأي خدمة إنتاجية ولا يعدّل بيانات Supabase.

## كيف يعمل الفحص

- `.github/workflows/security.yml` يعمل عند: كل push (الفروع الرئيسية وفروع `security/**` و`automation/**`)، وكل Pull Request، وكل إصدار، ويوميًا (cron `23 3 * * *`)، ويمكن استدعاؤه من بقية التدفقات (`workflow_call`).
- الفحص يشمل:
  1. `scripts/security/scan-secrets.mjs`: أسرار ومفاتيح مكتوبة في الملفات المتتبعة.
  2. `scripts/security/check-hardening.mjs`: 25 فحصًا ثابتًا تمنع عودة الثغرات المُصلحة (إشعارات، JWT، SQL، RLS، XSS، إزالة الألغاز).
  3. `tests/security-regression.test.mjs`: اختبارات منع تكرار الثغرات.
  4. اختبارات التطبيق الأساسية (`npm run test:*`).
  5. `npm audit --audit-level=high`: أي ثغرة High أو Critical في الاعتماديات تُفشل البوابة.
  6. `typecheck` و`build`.
  7. تقارير مؤرخة في `security/reports/` تُرفع كأثر (artifact) وتُحفظ في `main` عند النجاح.
- تشغيل محلي: `RUN_NPM_AUDIT=1 npm run security:gate`.

## بوابة النشر

`deploy-cloudflare-pages.yml` و`android-update-notification.yml` و`release-notification.yml` تعتمد كلها على مهمة `security`؛ إذا فشل أي فحص لا يُنفَّذ النشر أو البناء أو الإشعار.

## الاستثناءات

ملف `security/exceptions.json` يحتوي الاستثناءات المعتمدة فقط. كل استثناء يجب أن يحتوي:
`id` و`reason` و`owner` و`expires` (تاريخ مستقبلي). الاستثناء المنتهي أو الناقص يُفشل الفحص.

## الاستجابة لثغرة جديدة

1. أضف اختبار منع تكرار في `tests/security-regression.test.mjs` أو فحصًا في `check-hardening.mjs`.
2. أصلح السبب واختبره على بيئة المعاينة أولًا.
3. شغّل `RUN_NPM_AUDIT=1 npm run security:gate` قبل الدمج.
4. لا تُنشر على الإنتاج عند وجود Critical/High غير معالج.
