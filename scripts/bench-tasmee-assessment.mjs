/*
 * قياس أداء طبقة تقييم التسميع (quranAsrAssessment) على نص طويل شبيه بسورة البقرة.
 * التشغيل: node --expose-gc scripts/bench-tasmee-assessment.mjs
 * لا يستخدم أي شبكة ولا نموذجًا صوتيًا: يقيس المحاذاة والتقييم النصية فقط.
 */
import { assessRecitationAgainstAyahs } from "../src/lib/quranAsrAssessment.ts";

const SURAH = 2;
const AYAHS = 286;
const WORDS_PER_AYAH = 20;

const VOCAB = [
  "الْحَمْدُ", "لِلَّهِ", "رَبِّ", "الْعَالَمِينَ", "الرَّحْمَٰنِ", "الرَّحِيمِ", "مَالِكِ", "يَوْمِ", "الدِّينِ",
  "إِيَّاكَ", "نَعْبُدُ", "وَإِيَّاكَ", "نَسْتَعِينُ", "اهْدِنَا", "الصِّرَاطَ", "الْمُسْتَقِيمَ", "صِرَاطَ",
  "الَّذِينَ", "أَنْعَمْتَ", "عَلَيْهِمْ", "غَيْرِ", "الْمَغْضُوبِ", "وَلَا", "الضَّالِّينَ", "قُلْ", "هُوَ",
  "اللَّهُ", "أَحَدٌ", "الصَّمَدُ", "لَمْ", "يَلِدْ", "وَلَمْ", "يُولَدْ", "يَكُن", "لَّهُ", "كُفُوًا",
];

function buildAyahs() {
  const ayahs = [];
  let global = 1;
  for (let ayah = 1; ayah <= AYAHS; ayah += 1) {
    const words = [];
    for (let w = 0; w < WORDS_PER_AYAH; w += 1) {
      words.push(VOCAB[(ayah * 7 + w * 3) % VOCAB.length]);
    }
    ayahs.push({ surah: SURAH, ayah, global: global++, text: words.join(" ") });
  }
  return ayahs;
}

function buildSpoken(ayahs) {
  const spoken = [];
  let index = 0;
  for (const ayah of ayahs) {
    for (const text of ayah.text.split(/\s+/)) {
      index += 1;
      if (index % 17 === 0) continue; // كلمة محذوفة
      if (index % 23 === 0) {
        spoken.push({ text: VOCAB[(index * 5) % VOCAB.length], confidence: 0.82 });
      } else {
        spoken.push({ text, confidence: 0.9 });
      }
    }
  }
  return spoken;
}

const ayahs = buildAyahs();
const spoken = buildSpoken(ayahs);
const REF_WORDS = ayahs.reduce((sum, ayah) => sum + ayah.text.split(/\s+/).length, 0);

function runOnce() {
  const start = performance.now();
  const result = assessRecitationAgainstAyahs(ayahs, spoken);
  const ms = performance.now() - start;
  return { ms, result };
}

// تهيئة JIT مرة واحدة قبل القياس.
runOnce();

const runs = [];
for (let i = 0; i < 3; i += 1) runs.push(runOnce());
runs.sort((a, b) => a.ms - b.ms);
const best = runs[0];
if (typeof globalThis.gc === "function") globalThis.gc();
const heapBefore = process.memoryUsage().heapUsed;
const measured = runOnce();
const heapAfter = process.memoryUsage().heapUsed;

console.log(
  JSON.stringify(
    {
      referenceWords: REF_WORDS,
      spokenWords: spoken.length,
      bestMs: Number(best.ms.toFixed(1)),
      medianMs: Number(runs[1].ms.toFixed(1)),
      heapDeltaMb: Number(((heapAfter - heapBefore) / 1048576).toFixed(2)),
      accuracy: Number(measured.result.accuracy.toFixed(3)),
      omissions: measured.result.counts.omission,
      substitutions: measured.result.counts.substitution,
      node: process.version,
    },
    null,
    2,
  ),
);
