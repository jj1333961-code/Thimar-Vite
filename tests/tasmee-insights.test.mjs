import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TASMEE_SPEED_KEY,
  TASMEE_SPEED_PROFILES,
  adaptiveTasmeePolicy,
  autoTasmeePolicy,
  lcsLength,
  locateLikelyOmission,
  normalizeTasmeeSpeed,
  readTasmeeSpeed,
  summarizeTasmeeRun,
  tasmeePolicyForSpeed,
  writeTasmeeSpeed,
} from "../src/lib/tasmeeInsights.ts";
import { assessRecitationAgainstAyahs } from "../src/lib/quranAsrAssessment.ts";
import { evaluateSpoken, evaluateWritten } from "../src/lib/hifz/tasmee.ts";

const AYAT_112 = [
  { surah: 112, ayah: 1, global: 6222, text: "قُلْ هُوَ اللَّهُ أَحَدٌ" },
  { surah: 112, ayah: 2, global: 6223, text: "اللَّهُ الصَّمَدُ" },
  { surah: 112, ayah: 3, global: 6224, text: "لَمْ يَلِدْ وَلَمْ يُولَدْ" },
  { surah: 112, ayah: 4, global: 6225, text: "وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ" },
];

function wordsOf(ayahs) {
  return ayahs.flatMap((ayah) => ayah.text.split(/\s+/).filter(Boolean));
}

function spokenFrom(text) {
  return text.split(/\s+/).filter(Boolean).map((text) => ({ text, confidence: 0.9 }));
}

function memoryStorage() {
  const map = new Map();
  return {
    getItem: (key) => (map.has(key) ? map.get(key) : null),
    setItem: (key, value) => map.set(key, String(value)),
  };
}

test("LCS: يحسب أطول تسلسل مشترك بدقة", () => {
  assert.equal(lcsLength("", "abc"), 0);
  assert.equal(lcsLength("abc", "abc"), 3);
  assert.equal(lcsLength("الله", "الل"), 3);
  assert.equal(lcsLength("قل هو الله", "قل الله"), 7);
});

test("Best-Drop: يحدد الكلمة المتروكة ويرفض الحالة الغامضة", () => {
  const found = locateLikelyOmission(["قل", "هو", "الله", "أحد"], ["قل", "هو", "أحد"]);
  assert.equal(found.detected, true);
  assert.equal(found.omittedIndex, 2);
  assert.ok(found.shortfall > 0);
  assert.ok(found.confidenceGap > 0);

  const full = locateLikelyOmission(["قل", "هو", "الله", "أحد"], ["قل", "هو", "الله", "أحد"]);
  assert.equal(full.detected, false);
  assert.equal(full.omittedIndex, null);
  assert.equal(full.shortfall, 0);

  const silent = locateLikelyOmission(["قل", "هو"], []);
  assert.equal(silent.detected, true);
  assert.equal(silent.omittedIndex, 0);

  // كلمتان متطابقتان: لا يمكن الجزم بأيّهما سقطت.
  const ambiguous = locateLikelyOmission(["قل", "قل"], ["قل"]);
  assert.equal(ambiguous.detected, false);
  assert.equal(ambiguous.omittedIndex, null);
});

test("ملخص التسميع: يميز تجاوز الآيات من الكلمات المتروكة", () => {
  // تجاوز الآيتين 2 و3 كاملتين.
  const skipped = evaluateWritten(AYAT_112, "قُلْ هُوَ اللَّهُ أَحَدٌ وَلَمْ يَكُن لَّهُ كُفُوًا أَحَدٌ");
  assert.equal(skipped.summary.skippedAyahs, 2);
  assert.equal(skipped.summary.skippedPassages.length, 1);
  const passage = skipped.summary.skippedPassages[0];
  assert.equal(passage.reason, "skipped_verses");
  assert.equal(passage.surah, 112);
  assert.equal(passage.ayahFrom, 2);
  assert.equal(passage.ayahTo, 3);
  assert.equal(passage.completeAyahs, 2);
  assert.equal(passage.words, 6);

  // كلمة واحدة متروكة داخل آية.
  const forgotten = evaluateWritten(AYAT_112.slice(0, 1), "قُلْ هُوَ أَحَدٌ");
  assert.equal(forgotten.summary.skippedAyahs, 0);
  assert.equal(forgotten.summary.skippedPassages.length, 1);
  assert.equal(forgotten.summary.skippedPassages[0].reason, "forgotten_words");
  assert.equal(forgotten.summary.skippedPassages[0].expected.includes("اللَّهُ"), true);

  // تسميع نظيف: لا مقاطع منسية.
  const clean = evaluateWritten(AYAT_112, AYAT_112.map((ayah) => ayah.text).join(" "));
  assert.equal(clean.summary.skippedPassages.length, 0);
  assert.equal(clean.summary.skippedAyahs, 0);
  assert.equal(clean.errorRate, 0);

  // التقييم المباشر من طبقة المحاذاة يعطي الملخص نفسه.
  const assessment = assessRecitationAgainstAyahs(AYAT_112, spokenFrom(wordsOf(AYAT_112).join(" ")));
  assert.equal(summarizeTasmeeRun(assessment, AYAT_112).skippedPassages.length, 0);
});

test("سرعة القراءة: ملفات ضبط وتخزين محلي آمن", () => {
  assert.equal(TASMEE_SPEED_PROFILES.slow.confirm.after, "delay");
  assert.equal(TASMEE_SPEED_PROFILES.fast.confirm.after, "delay");
  assert.ok(TASMEE_SPEED_PROFILES.slow.confirm.ms > TASMEE_SPEED_PROFILES.fast.confirm.ms);
  assert.ok(TASMEE_SPEED_PROFILES.slow.minConfidence > TASMEE_SPEED_PROFILES.fast.minConfidence);
  assert.equal(TASMEE_SPEED_PROFILES.medium.confirm.after, "next-word");

  const storage = memoryStorage();
  assert.equal(readTasmeeSpeed(storage), "medium");
  writeTasmeeSpeed("fast", storage);
  assert.equal(storage.getItem(TASMEE_SPEED_KEY), "fast");
  assert.equal(readTasmeeSpeed(storage), "fast");
  writeTasmeeSpeed("invalid", storage);
  assert.equal(readTasmeeSpeed(storage), "medium");
  assert.equal(normalizeTasmeeSpeed(undefined), "medium");
  assert.equal(readTasmeeSpeed(null), "medium");

  // السياسة المُمرَّرة إلى Tilawa تطابق ملف السرعة المختار.
  assert.deepEqual(tasmeePolicyForSpeed("slow"), {
    confirm: TASMEE_SPEED_PROFILES.slow.confirm,
    minConfidence: TASMEE_SPEED_PROFILES.slow.minConfidence,
  });
  assert.deepEqual(tasmeePolicyForSpeed("fast"), {
    confirm: TASMEE_SPEED_PROFILES.fast.confirm,
    minConfidence: TASMEE_SPEED_PROFILES.fast.minConfidence,
  });
  assert.deepEqual(tasmeePolicyForSpeed("medium"), {
    confirm: { after: "next-word" },
    minConfidence: 0.6,
  });
  assert.deepEqual(tasmeePolicyForSpeed(undefined), tasmeePolicyForSpeed("medium"));
});

test("السياسة التلقائية: تثبيت فوري عند الكلمة التالية وعتبة تتكيف مع سرعة القراءة", () => {
  const normal = autoTasmeePolicy();
  assert.equal(normal.confirm.after, "next-word");
  assert.ok(normal.minConfidence >= 0.45 && normal.minConfidence <= 0.6);
  // القراءة الأسرع تخفض عتبة الثقة (مرونة أعلى) ولا تنزل تحت الحد الأدنى.
  const fast = adaptiveTasmeePolicy(5);
  const slow = adaptiveTasmeePolicy(1);
  assert.ok(fast.minConfidence <= normal.minConfidence);
  assert.ok(slow.minConfidence >= normal.minConfidence);
  assert.ok(adaptiveTasmeePolicy(100).minConfidence >= 0.45);
  assert.ok(adaptiveTasmeePolicy(0).minConfidence <= 0.6);
  assert.equal(fast.confirm.after, "next-word");
});

test("التسميع الصوتي: ملخص منسي مرفق بالنتيجة دون المساس بالأخطاء", () => {
  const spoken = spokenFrom("قل هو الله أحد ولم يكن له كفوا أحد");
  const outcome = evaluateSpoken(AYAT_112, spoken);
  assert.equal(outcome.summary.skippedAyahs, 2);
  assert.equal(outcome.summary.skippedPassages[0].ayahFrom, 2);
  assert.ok(outcome.errors.some((error) => error.kind === "omission"));
  assert.equal(typeof outcome.errorRate, "number");
  assert.equal(outcome.errors.filter((error) => error.kind === "omission").length, 6);
});
