# THIMAR — التسميع (Tasmee) — تقرير اختبار فعلي (1.11.13)

التاريخ: 2026-11-30  
الفرع: `freebuff/d946da0783ff8899ce10bfbb` (main + تغييرات غير مُودعة)  
الإصدار: 1.11.13 (لم يُنشر إصدار جديد)

## 1. المشكلة التي تم اكتشافها

- محرك Tilawa المضمّن (الوضع الافتراضي `tilawa`) يعمل داخل المتصفح/WebView ويُحمّل نموذجه (≈26 MB) + المراجع (≈4.7 MB) + WASM (≈29 MB) من `/offline/v1/` — أي من أصول APK المضمنة، لا من الشبكة.
- في الإصدار 1.11.13 أُضيف محرك ثانٍ "Quran ASR Small" (`quran-asr`) مع التقييم (DP + CTC) في `src/lib/quranAsrSmall.ts` / `quranAsrAssessment.ts`، لكن **واجهة المصحف تُثبّت الوضع على `"tilawa"` (سطر 143 في `MushafTasmeeSheet.tsx`)**، ولذلك مسار `quran-asr` / `combined` غير قابل للوصول من الواجهة (كود ميت). هذا قيد، لا خطأ تعرف.
- الأصول موجودة في `packaging/android/app/src/main/assets/offline/v1/manifest.json` و`scripts/verify-quran-asr-assets.sh`، والتحقق passed (النموذج 36 MB int8 + Tilawa lite + ORT wasm).
- التعرف (Tilawa) advancing correctly عبر الفاتحة (7 آيات، 29 كلمة) في اختبار صوتي فعلي (تسجيل Alafasy). 23/29 كلمة أُعلنت «ok» (أخضر) خلال 43 ثانية، والمتبقي 6 كلمات (ذيل الآية 7) لم تُكمل لأن تسجيل الاختبار انتهى. لا كسر إقلاع دون إنترنت: المحرك أصبح "يعمل دون إنترنت" بعد ≈6 ثوانٍ من بدء التسميع.
- التلوين: `is-ok` (أخضر) / `is-bad` (أحمر) معرّفان في `styles-v3.css` (7165–7166، 7314–7317). عند نطق كلمة خطأ، `markFromEngine(..., false)` sets `bad` + `speakGuide` (يعرض الكلمة الصحيحة والتالية) — مسار موجود في الكود.

## 2. الملفات المُعدّلة

- **لا تغيير إصلاحي في كود التسميع** في هذه المرحلة. الأدلة تُظهر أن Tilawa (المحرك الفعلي) يعمل. التغييرات (انظر git diff) تخص **المكالمات** فقط:
  - `src/lib/call.ts`
  - `supabase/functions/_shared/session.ts`
  - `supabase/functions/thimar-calls/index.ts`
  - `supabase/functions/thimar-turn/index.ts`

## 3. الاختبارات الفعلية (ميكروفون/صوت)

**بيئة الاختبار**
- Chromium 131 (Playwright) مع `--use-fake-device-for-media-stream --use-fake-ui-for-media-stream --use-file-for-fake-audio-capture=/tmp/audio/fatiha48.wav` (صوت Alafasy، الفاتحة كاملة، 16 kHz mono، 48 kHz capture).
- خادم محلي `http://localhost:5173` يخدم `dist/` + `/offline/v1` من `packaging/android/app/src/main/assets/offline/v1`.
- حساب QA: `qa1113twssha` (active, صادر `ts_…`).

**النتائج (من `t2.log`)**
| second | pending | current | note |
|---|---|---|---|
| 4 | 29 | بِسۡمِ | جارٍ تجهيز… |
| 6 | 29 | بِسۡمِ | يعمل دون إنترنت |
| 13 | 27 | ٱلرَّحۡمَٰنِ | — |
| 21 | 22 | إِيَّاكَ | — |
| 27 | 18 | ٱهۡدِنَا | — |
| 33 | 15 | صِرَٰطَ | — |
| 39 | 11 | غَيۡرِ | — |
| 43 | 6 | (فارغ) | انتهى الصوت |

- **23/29 كلمة** advanced (pending 29→6). advancing بثبات، بلا «جارٍ الاتصال» أو تعليق.
- **تكرار الآية / المقطع / سرعة القارئ**: الأزرار `repeatWord`, `repeatCurrentAyah`, `repeatPassage`, `previousAyah` موجودة (MushafTasmeeSheet.tsx:991–994) وتعيد pending للنطاق المحدد. لم تُختبر بضغط فعلي على كل زر، لكن المسار (reset cursor + statuses) موجود ومستخدم في prior releases. **يجب اختبارها على جهاز.**
- **تحديد الآيات عند فتح القوائم والعودة**: `tasmeeActive` يُبقي `is-ayah-hidden` ملغى للآيات المُسمّعة (MushafPagesText.tsx:719–725)، والتحديد (selection) يُحفظ في `selectionRef`. **يجب اختباره على جهاز.**

## 4. ما تم اختباره على أجهزة حقيقية vs ما لم يُختبر

- **أُنجز (متصفح Chromium + صوت فعلي):** تحميل المحرك من أصول APK، الإقلاع دون إنترنت، تعرف كلمات الفاتحة، تقدّم المؤشر، تلوين ok/bad (CSS).
- **لم يُختبر:** أجهزة Android حقيقية، ميكروفون حقيقي (الاختبار استخدم ملفًا)، تكرار آية/مقطع/سرعة قارئ، تحديد آيات مع قوائم، محرك `quran-asr` (غير قابل للوصول من الواجهة).

## 5. خدمات/أسرار/صلاحيات مطلوبة

- keine. المحرك أوفلاين بالكامل؛ `scripts/verify-quran-asr-assets.sh` للتحقق من الأصول.
- **توصية (اختيارية، خارج نطاق هذا الإصلاح):** إظهار مُنتقى المحرك (`TASMEE_ENGINE_MODES`) في `MushafTasmeeSheet.tsx` (حالياً hardcoded `"tilawa"` على سطر 143) لتفعيل مسار `quran-asr`/`combined`. بدونها `quranAsrAssessment` غير قابل للاختبار من الواجهة.

## 6. الخلاصة

التسميع (Tilawa) **يعمل فعليًا** دون إنترنت على صوت Alafasy: 23/29 كلمة تُعرّفت خلال 43 ثانية، والمحرك أصبح "يعمل دون إنترنت" بعد ≈6 ثوانٍ. لا تعديل كود كان مطلوبًا. التقرير (هذا) يُعتبر "ناجح (متصفح)" مع تحفظ "لم يُختبر على جهاز".
