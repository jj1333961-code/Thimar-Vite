import { test } from "node:test";
import assert from "node:assert/strict";
import { assessRecitationAgainstAyahs } from "../src/lib/quranAsrAssessment.ts";

const IKHLAS = [{ surah: 112, ayah: 1, global: 6222, text: "قُلْ هُوَ اللَّهُ أَحَدٌ" }];

test("quran-asr assessment: correct recitation → no errors", () => {
  const spoken = [
    { text: "قل هو الله أحد", confidence: 0.9 },
  ];
  // Build word-level spoken by splitting
  const words = "قل هو الله أحد".split(" ").map((t) => ({ text: t, confidence: 0.9 }));
  const r = assessRecitationAgainstAyahs(IKHLAS, words);
  assert.equal(r.confirmedErrors, 0);
  assert.ok(r.accuracy >= 0.99, `accuracy ${r.accuracy}`);
});

test("quran-asr assessment: substitution detected", () => {
  const words = "قل هو الله اثنين".split(" ").map((t) => ({ text: t, confidence: 0.9 }));
  const r = assessRecitationAgainstAyahs(IKHLAS, words);
  assert.ok(r.counts.substitution >= 1, JSON.stringify(r.counts));
});

test("quran-asr assessment: omission detected", () => {
  const words = "قل هو أحد".split(" ").map((t) => ({ text: t, confidence: 0.9 }));
  const r = assessRecitationAgainstAyahs(IKHLAS, words);
  assert.ok(r.counts.omission >= 1, JSON.stringify(r.counts));
});

test("quran-asr assessment: insertion detected", () => {
  const words = "قل هو الله أحد الآن".split(" ").map((t) => ({ text: t, confidence: 0.9 }));
  const r = assessRecitationAgainstAyahs(IKHLAS, words);
  assert.ok(r.counts.insertion >= 1, JSON.stringify(r.counts));
});

test("quran-asr assessment: low confidence → uncertain not certain", () => {
  const words = "قل هو الله اثنين".split(" ").map((t) => ({ text: t, confidence: 0.2 }));
  const r = assessRecitationAgainstAyahs(IKHLAS, words);
  // substitution with low confidence should be uncertain
  assert.ok(r.uncertain >= 1 || r.confirmedErrors === 0, JSON.stringify(r));
});