import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";

import {
  TAJWEED_CLASSES,
  TAJWEED_PHONEMES,
  decodeTajweedCtc,
} from "../src/lib/tajweedV2/phonemes.ts";
import {
  TAJWEED_MEL_FILTERS,
  TAJWEED_N_MELS,
  tajweedMelFrameCount,
  whisperLogMel80,
} from "../src/lib/tajweedV2/mel.ts";
import { resampleTo16k } from "../src/lib/tajweedV2/engine.ts";
import {
  alignHeardToReference,
  heardToLetters,
  normalizeReferenceArabic,
  referenceShape,
} from "../src/lib/tajweedV2/align.ts";
import { splitMushafWords } from "../src/lib/mushafWords.ts";

function logitsFromIds(ids, classes = TAJWEED_CLASSES) {
  const data = new Float32Array(ids.length * classes).fill(-10);
  ids.forEach((id, t) => {
    data[t * classes + id] = 0; // logprob 0 => probability 1
  });
  return data;
}

test("tajweed-v2: phoneme list matches upstream config.json", () => {
  const config = JSON.parse(
    readFileSync(new URL("../src/lib/tajweedV2/config.reference.json", import.meta.url), "utf8"),
  );
  assert.deepEqual([...TAJWEED_PHONEMES], config.phonemes);
  assert.equal(TAJWEED_PHONEMES.length, 42);
  assert.equal(TAJWEED_CLASSES, 43);
  assert.deepEqual(config.riwayat, ["hafs", "warsh"]);
});

test("tajweed-v2: CTC decode collapses repeats and drops blanks", () => {
  const ids = [0, 1, 1, 0, 2, 2];
  const heard = decodeTajweedCtc(logitsFromIds(ids), ids.length, TAJWEED_CLASSES, 0.04, 0.4);
  assert.equal(heard.script, "ءب");
  assert.equal(heard.symbols.length, 2);
  assert.equal(heard.symbols[0].symbol, "ء");
  assert.equal(heard.symbols[0].probability, 1);
  assert.equal(heard.symbols[0].timeMs, (1.5 * 0.04 - 0.4) * 1000);
  assert.equal(heard.symbols[1].symbol, "ب");
  // last non-blank frame is t=5 -> (5+1)*step - lead
  assert.equal(heard.endTimeMs, (6 * 0.04 - 0.4) * 1000);
});

test("tajweed-v2: CTC decode of all blanks is empty", () => {
  const ids = [0, 0, 0, 0];
  const heard = decodeTajweedCtc(logitsFromIds(ids), ids.length, TAJWEED_CLASSES, 0.02);
  assert.equal(heard.script, "");
  assert.equal(heard.symbols.length, 0);
  assert.equal(heard.endTimeMs, 0);
});

test("tajweed-v2: mel filterbank shape matches Whisper 80 bins", () => {
  assert.equal(TAJWEED_N_MELS, 80);
  assert.equal(TAJWEED_MEL_FILTERS.length, 80 * 201);
  for (let m = 0; m < 80; m += 1) {
    let sum = 0;
    for (let k = 0; k < 201; k += 1) {
      const w = TAJWEED_MEL_FILTERS[m * 201 + k];
      assert.ok(w >= 0 && Number.isFinite(w));
      sum += w;
    }
    assert.ok(sum > 0, `filter ${m} must have positive weight`);
  }
});

test("tajweed-v2: zero audio yields frames = paddedLength/160 and floor value", () => {
  const samples = new Float32Array(16000);
  assert.equal(tajweedMelFrameCount(16000 + 12800), 180);
  const { data, frames } = whisperLogMel80(samples);
  assert.equal(frames, 180);
  assert.equal(data.length, 180 * 80);
  for (let i = 0; i < data.length; i += 1) {
    assert.equal(data[i], -1.5);
  }
});

test("tajweed-v2: sine tone produces finite log-mel values above the floor", () => {
  const samples = new Float32Array(16000);
  for (let i = 0; i < samples.length; i += 1) {
    samples[i] = 0.5 * Math.sin((2 * Math.PI * 440 * i) / 16000);
  }
  const { data, frames } = whisperLogMel80(samples);
  assert.equal(frames, 180);
  let max = -Infinity;
  for (let i = 0; i < data.length; i += 1) {
    assert.ok(Number.isFinite(data[i]));
    assert.ok(data[i] >= -1.5 - 1e-6);
    if (data[i] > max) max = data[i];
  }
  assert.ok(max > 0, "active tone must produce strong mel energy");
});

test("tajweed-v2: resample to 16k handles 48k input length", () => {
  const input = new Float32Array(4800);
  for (let i = 0; i < input.length; i += 1) input[i] = i / 4800;
  const out = resampleTo16k(input, 48000);
  assert.equal(out.length, 1600);
  assert.equal(resampleTo16k(input, 16000), input);
});

const IKH_SURAH_1 = [
  { text: "قُلۡ", ayah: 1 },
  { text: "هُوَ", ayah: 1 },
  { text: "ٱللَّهُ", ayah: 1 },
  { text: "أَحَدٌ", ayah: 1 },
];
const IKH_SURAH_1_3 = [
  ...IKH_SURAH_1,
  { text: "ٱللَّهُ", ayah: 2 },
  { text: "ٱلصَّمَدُ", ayah: 2 },
  { text: "لَمۡ", ayah: 3 },
  { text: "يَلِدۡ", ayah: 3 },
  { text: "وَلَمۡ", ayah: 3 },
  { text: "يُولَدۡ", ayah: 3 },
];
const HAFS_112_1 = "قُلهُوَللَااهُءَحَدڇ";
const WARSH_112_SHORT =
  "بِسمِللَااهِررَحمَاانِررَحِۦۦمِقُلهُوَللَااهُءَحَدڇءَللَااهُصصَمَدڇلَميَلِد";
const WARSH_112_WITH_NEXT =
  "بِسمِللَااهِررَحمَاانِررَحِۦۦمِقُلهُوَللَااهُءَحَدڇءَللَااهُصصَمَدڇلَميَلِدلَم";

test("tajweed-v2: heard script letters keep consonants and drop tajweed marks", () => {
  assert.equal(heardToLetters(HAFS_112_1), "قلهوللااهاحد");
  assert.equal(heardToLetters("ڇ"), "");
  assert.equal(normalizeReferenceArabic("ٱللَّهُ"), "الله");
  assert.equal(normalizeReferenceArabic("أَحَدٌ"), "احد");
});

test("tajweed-v2: hafs recitation matches Al-Ikhlas 1 word by word", () => {
  const match = alignHeardToReference(HAFS_112_1, IKH_SURAH_1);
  assert.deepEqual(match.words.map((w) => w.status), ["ok", "ok", "ok", "ok"]);
  assert.equal(match.matched, 4);
  assert.equal(match.missing, 0);
  assert.equal(match.accuracy, 1);
});

test("tajweed-v2: warsh recitation matches Al-Ikhlas 1 and ignores later ayat", () => {
  const match = alignHeardToReference(WARSH_112_WITH_NEXT, IKH_SURAH_1);
  assert.deepEqual(match.words.map((w) => w.status), ["ok", "ok", "ok", "ok"]);
  assert.equal(match.accuracy, 1);
});

test("tajweed-v2: stopped recitation marks the remaining words as not read", () => {
  const match = alignHeardToReference(WARSH_112_SHORT, IKH_SURAH_1_3);
  assert.equal(match.words[0].status, "ok");
  assert.equal(match.words[7].status, "ok");
  assert.equal(match.words[8].status, "missing");
  assert.equal(match.words[9].status, "missing");
  assert.equal(match.missing, 2);
  assert.equal(match.wrong, 0);
});

test("tajweed-v2: a different word is not accepted as exact match", () => {
  const match = alignHeardToReference("قَالهُوَللهُءحَد", IKH_SURAH_1);
  assert.notEqual(match.words[0].status, "ok");
  assert.equal(match.words[0].heard, "قال");
});

test("tajweed-v2: empty heard script leaves every word missing", () => {
  const match = alignHeardToReference("", IKH_SURAH_1);
  assert.equal(match.missing, 4);
  assert.equal(match.accuracy, 0);
});

test("tajweed-v2: tashkeel/tajweed checks flag a wrong vowel and a missing madd", () => {
  const opts = { checkTashkeel: true, checkTajweed: true };
  // نطق صحيح: لا تنبيهات تشكيل ولا تجويد.
  const clean = alignHeardToReference(HAFS_112_1, IKH_SURAH_1, opts);
  assert.equal(clean.flagged, 0);
  assert.deepEqual(clean.words.map((word) => word.issue), [null, null, null, null]);
  // كسرة مكان الضمة في «قُلْ»: الحروف صحيحة لكن التشكيل خطأ.
  const wrongVowel = alignHeardToReference("قِل", IKH_SURAH_1, opts);
  assert.equal(wrongVowel.words[0].status, "ok");
  assert.equal(wrongVowel.words[0].issue, "tashkeel");
  // «قَالَ» سُمعت بلا ألف مدّ: تنبيه تجويد.
  const noMadd = alignHeardToReference("قَل", [{ text: "قَالَ", ayah: 1 }], { checkTashkeel: false, checkTajweed: true });
  assert.equal(noMadd.words[0].issue, "tajweed");
  // دون تفعيل الخيارين لا تُفحص التنبيهات.
  const off = alignHeardToReference("قِل", IKH_SURAH_1);
  assert.equal(off.words[0].issue, undefined);
  assert.equal(off.flagged, 0);
  // «هُوَ» ليست مدًّا (الواو متحركة).
  assert.equal(referenceShape("هُوَ").madd, false);
  assert.equal(referenceShape("قَالَ").madd, true);
  assert.equal(referenceShape("قُلۡ").vowels, "u");
});

test("tajweed-v2: reference words are the canonical mushaf words verbatim", () => {
  const texts = JSON.parse(
    gunzipSync(readFileSync(new URL("../public/quran/hafs/text.json.gz", import.meta.url))).toString("utf8"),
  );
  // النص من مصحف حفص المعتمد (quranpedia.net/mushaf/2) يُقرأ كما هو بلا تغيير.
  assert.equal(texts["112:1"], "قُلۡ هُوَ ٱللَّهُ أَحَدٌ");
  const words = splitMushafWords(texts["112:1"]);
  assert.deepEqual(words, IKH_SURAH_1.map((word) => word.text));
  // العلامة الزخرفية القائمة بذاتها ليست كلمة ولا تدخل في المطابقة.
  assert.deepEqual(splitMushafWords("۞ قُلۡ هُوَ"), ["قُلۡ", "هُوَ"]);
});
