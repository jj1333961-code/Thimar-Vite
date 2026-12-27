import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TASMEE_LEVELS,
  normalizeTasmeeLevel,
  optionsForTasmeeLevel,
  readTasmeeLevel,
  writeTasmeeLevel,
} from "../src/lib/tasmeeLevels.ts";
import { alignHeardToReference } from "../src/lib/tajweedV2/align.ts";

test("مستويا التسميع: مستويان فقط بلا مستوى تجويد أساسي ثالث", () => {
  assert.equal(TASMEE_LEVELS.length, 2);
  assert.deepEqual(TASMEE_LEVELS.map((level) => level.id), ["tashkeel", "tajweed"]);
});

test("المستوى الأول يفحص التشكيل فقط، والثاني يفحص التشكيل والتجويد معًا", () => {
  assert.deepEqual(optionsForTasmeeLevel("tashkeel"), { tashkeel: true, tajweed: false });
  assert.deepEqual(optionsForTasmeeLevel("tajweed"), { tashkeel: true, tajweed: true });
});

test("تطبيع وحفظ المستوى محليًا وحفظ البيانات السابقة", () => {
  assert.equal(normalizeTasmeeLevel("tajweed"), "tajweed");
  assert.equal(normalizeTasmeeLevel("bogus"), "tashkeel");
  const store = new Map();
  const previous = globalThis.localStorage;
  globalThis.localStorage = {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
  };
  try {
    assert.equal(readTasmeeLevel(), "tashkeel");
    writeTasmeeLevel("tajweed");
    assert.equal(readTasmeeLevel(), "tajweed");
    writeTasmeeLevel("other");
    assert.equal(readTasmeeLevel(), "tashkeel");
  } finally {
    globalThis.localStorage = previous;
  }
});

test("فحص التشكيل مستقل عن فحص التجويد: المستوى الأول لا يُنتج تنبيه تجويد", () => {
  // «قَالَ» فيها مدّ (ألف)؛ قراءة «قَل» تُسقط المدّ مع احتمالات الحركات.
  const reference = [{ text: "قَالَ", ayah: 1 }];
  const heard = "قَل";
  const levelOne = alignHeardToReference(heard, reference, { checkTashkeel: true, checkTajweed: false });
  const levelTwo = alignHeardToReference(heard, reference, { checkTashkeel: true, checkTajweed: true });
  const oneIssues = levelOne.words[0]?.issues ?? [];
  const twoIssues = levelTwo.words[0]?.issues ?? [];
  assert.ok(!oneIssues.includes("tajweed"), JSON.stringify(oneIssues));
  assert.ok(twoIssues.includes("tajweed"), JSON.stringify(twoIssues));
});
