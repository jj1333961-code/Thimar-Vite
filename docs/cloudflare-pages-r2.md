# نشر ثمار على Cloudflare Pages + R2 (الخطة المجانية)

## سبب خطأ «Asset too large»

`wrangler deploy` يرفع كل ملفات `dist/` كـ Worker Assets، وCloudflare يرفض أي ملف أكبر من **25 MiB**. الملف المتسبب:

```
dist/assets/ort-wasm-simd-threaded.jsep-Dt5UNR3U.wasm   (29,520,971 بايت ≈ 28.2 MiB)
```

هذا ملف ONNX Runtime Web (WASM) الذي يستخدمه محرك التسميع. لا يمكن تصغيره ولا حذفه. الحد نفسه ينطبق على Cloudflare Pages.

## الحل المنفَّذ

| الطبقة | التغيير |
|---|---|
| `vite.config.ts` | `enforceCloudflareAssetLimits`: يحذف `ort-wasm-*.wasm` من حزمة البناء، يحوّل مسار ORT الاحتياطي إلى `/assets/wasm/...`، ويفشل البناء إن بقي أي ملف أكبر من 25 MiB. |
| `functions/assets/wasm/[[path]].js` | Pages Function يخدم الملفين من R2 على مسار ثابت على نفس النطاق، مع `Content-Type: application/wasm`، تخزين سنة، ودعم `Range` و`HEAD`. |
| `wrangler.jsonc` | إعداد Pages: `pages_build_output_dir: ./dist` وربط R2 باسم `ORT_ASSETS`. |
| `src/lib/ortWasm.ts` | تحميل الملفين مرة واحدة، التحقق من الحجم و**SHA-256** قبل الاستخدام، حفظ النسخة المتحقَّقة في Cache Storage (`thimar-ort-wasm-v2`)، وإعادة استخدامها بعد ذلك بلا شبكة. |
| `src/lib/tilawaRecitation.ts` | يستخدم `ensureOrtWasm()` بدل تنزيل cdnjs في كل مرة، ويقرأ حالة الجاهزية من النسخة المحلية فقط بلا تنزيل 29.5 م.ب. |
| `scripts/stage-ort-wasm.mjs` · `upload-ort-assets.mjs` | يتحقق من بصمة الملفين ثم يرفعهما إلى R2. |
| `scripts/deploy-pages.mjs` | يتحقق من `dist` ثم ينشر على Pages. |
| `scripts/verify-pages-build.mjs` | فحص مخرجات البناء قبل النشر. |

### ترتيب مصادر الملف عند التشغيل

1. `/assets/wasm/<file>` — R2 عبر Pages Function (نفس النطاق، الرابط الثابت).
2. `VITE_ORT_WASM_BASE` — رابط R2 عام إن ضُبط وقت البناء.
3. cdnjs — احتياطي فقط، حتى يبقى الموقع الحالي على Freebuff Sites يعمل.

كل مصدر يخضع للتحقق نفسه (الحجم + SHA-256). أي مصدر يعطي بصمة مختلفة يُرفض.

## البصمات المثبَّتة

```
ort-wasm-simd-threaded.jsep.wasm  29,520,971  sha256 5ab8361783822d02a57d1e97cf2514bceb451a628f2b29ae0d7b6e618201ff8f
ort-wasm-simd-threaded.jsep.mjs       47,250  sha256 7838b4b2e77d6f1a739cd0de800e7f18a089328b365e6af4d416a88a94fd7fd3
```

## خطوات النشر

```sh
export CLOUDFLARE_API_TOKEN=...        # لا يُكتب في أي ملف
npm run build:pages                    # بناء + فحص + تجهيز نسخة R2
npm run upload:ort-assets              # إنشاء الحزمة ورفع الملفين
npm run deploy:pages                   # إنشاء مشروع Pages ونشر dist
```

النتيجة: `https://thimar-vite.pages.dev`، وملف WASM على
`https://thimar-vite.pages.dev/assets/wasm/ort-wasm-simd-threaded.jsep.wasm`.

حدود الخطة المجانية: 500 عملية نشر شهريًا، 20,000 ملف، 25 MiB لكل ملف. R2: 10 GB تخزين، بلا رسوم خروج.

## العمل دون اتصال

1. أول فتح: يُنزَّل الملف (29.5 م.ب) مرة واحدة، يُتحقق من بصمته، ويُحفظ في Cache Storage.
2. الفتح التالي: يُقرأ من المخزن المحلي، بلا شبكة.
3. إصدار Android APK يبقى يحمل النسخة المضمَّنة `offline/v1/runtime/ort/` ويعمل منها مباشرة (`BUNDLED_STORAGE`).

## ما لم يتغيّر

- Supabase وبيانات المستخدمين وإعدادات الموقع الحالية.
- الموقع `https://thimar.freebuff.page/` (لم يُنشر إليه شيء من هذا التغيير).
- محرك التسميع والنموذج (Lite 24.6 MB / Full 67.8 MB) ودقّة التعرف.
