#!/usr/bin/env node
/**
 * اختبار قبول نهائي لموسوعة متشابهات ثمار، على البيانات الحقيقية.
 * لا يعيد البناء ولا يعدّل البنك. يقرأ المنشور ويتحقق من صحته حسابيًا.
 *
 * التشغيل: node scripts/mutashabihat/acceptance.mjs [--sample 1000]
 * المخرجات: data/mutashabihat/auto/acceptance-report.json
 */
import { existsSync, readFileSync, writeFileSync, copyFileSync, rmSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { createHash } from "node:crypto";
import {
  AUTO_DIR,
  ROOT,
  align,
  findRun,
  normalizeTokens,
  normalizeWord,
  words,
} from "./lib.mjs";

const args = process.argv.slice(2);
const sampleIndex = args.indexOf("--sample");
const SAMPLE_SIZE = sampleIndex >= 0 ? Number(args[sampleIndex + 1]) || 1000 : 1000;
const BARE = (text) => normalizeTokens(words(text));

const readJson = (path) => JSON.parse(readFileSync(path, "utf8"));
const report = { checked_at: new Date().toISOString(), sample_size: SAMPLE_SIZE, tests: [], failures: [], notes: [] };
const failures = report.failures;
const fail = (test, id, message) => {
  failures.push({ test, id, message });
};
const addTest = (name, extra = {}) => {
  const entry = { name, ...extra };
  report.tests.push(entry);
  return entry;
};

/* ---------------- البيانات الحقيقية ---------------- */
const index = readJson(join(AUTO_DIR, "mushaf-index.json"));
const byRef = new Map(index.ayahs.map((ayah) => [ayah.ref, ayah]));
const surahByName = new Map(index.surahs.map((surah) => [surah.name.replace(/^سورة\s+/, "").trim(), surah.n]));
const lexical = readJson(join(AUTO_DIR, "lexical-groups.json"));
const lexicalById = new Map(lexical.items.map((record) => [record.id, record]));
const questions = readJson(join(AUTO_DIR, "questions.json")).items;
const detect = readJson(join(AUTO_DIR, "detect-report.json"));

const BANK_FILE = join(ROOT, "public/duel-bank/mutashabihat-expert.json.gz");
const MANIFEST_FILE = join(ROOT, "public/duel-bank/mutashabihat-manifest.json");
const PREVIOUS_FILE = join(ROOT, "public/duel-bank/mutashabihat-expert.previous.json.gz");
const bank = JSON.parse(gunzipSync(readFileSync(BANK_FILE)).toString("utf8"));
const manifest = readJson(MANIFEST_FILE);

/** رقم السورة من مرجع السؤال. */
function surahOfRef(ref) {
  const match = /^سورة\s+(.+?)\s+·\s+الآية\s+(\d+)/.exec(ref ?? "");
  if (!match) return null;
  const name = match[1].trim();
  const number = /^\d+$/.test(name) ? Number(name) : surahByName.get(name);
  if (!number) return null;
  return { surah: number, ayah: Number(match[2]) };
}

/** مطابقة متسامحة: المقطع نفسه، أو بكلمة واحدة مختلفة. القارئ يعدّها الإجابة نفسها. */
function similarRun(tokens, needle) {
  if (findRun(tokens, needle) >= 0) return true;
  if (needle.length < 2) return false;
  for (let at = 0; at + needle.length <= tokens.length; at += 1) {
    let misses = 0;
    for (let k = 0; k < needle.length; k += 1) {
      if (tokens[at + k] !== needle[k]) misses += 1;
      if (misses > 1) break;
    }
    if (misses <= 1) return true;
  }
  return false;
}

/** كلمة ملاصقة للمقطع حسب موضعه المسجل في السجل، لا أول ظهور للمقطع. */
function spanWord(position, ayah, side, sharedWords) {
  const tokens = BARE(ayah.text);
  const index = side === "after" ? position.span + sharedWords : position.span - 1;
  return tokens[index] ?? "";
}

/** الموضع في الآية: قبل المقطع أو بعده. */
function neighbourOfAyah(ayah, phrase, side) {
  const tokens = BARE(ayah.text);
  const needle = BARE(phrase);
  const at = findRun(tokens, needle);
  if (at < 0) return { at, index: -1, word: "" };
  const index = side === "after" ? at + needle.length : at - 1;
  return { at, index, word: tokens[index] ?? "" };
}

function sharedPhraseOf(prompt) {
  const matches = [...String(prompt ?? "").matchAll(/«([^»]+)»/g)].map((match) => match[1]);
  return matches;
}

/** المقطع المشترك المذكور صراحة بعد «المقطع»، وإلا أقصر نص بين علامتي التنصيص. */
function phraseOf(prompt) {
  const explicit = /المقطع\s+«([^»]+)»/.exec(String(prompt ?? ""));
  if (explicit) return explicit[1];
  const all = sharedPhraseOf(prompt);
  return [...all].sort((a, b) => a.length - b.length)[0] ?? "";
}

function sideOfPrompt(prompt) {
  return /تلي|بعد المقطع/.test(prompt) ? "after" : "before";
}

/* ---------------- ١) عيّنة عشوائية كبيرة: السؤال والإجابة والخيارات والموضع ---------------- */
let seed = 20261214;
const rand = () => {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
};
const sample = [];
{
  const indices = new Set();
  while (indices.size < Math.min(SAMPLE_SIZE, questions.length)) {
    indices.add(Math.floor(rand() * questions.length));
  }
  for (const position of [...indices].sort((a, b) => a - b)) sample.push(questions[position]);
}

const kindStats = {};
for (const item of sample) {
  kindStats[item.kind] = (kindStats[item.kind] ?? 0) + 1;
  const target = surahOfRef(item.r);
  if (!target) {
    fail("1-sample", item.id, `مرجع غير مقروء: ${item.r}`);
    continue;
  }
  const ayah = byRef.get(`${target.surah}:${target.ayah}`);
  if (!ayah) {
    fail("1-sample", item.id, `موضع غير موجود: ${item.r}`);
    continue;
  }
  if (!item.a) fail("1-sample", item.id, "إجابة فارغة");
  if (item.l !== 3) fail("1-sample", item.id, "مستوى غير محترف");
  if (!item.q || item.q.trim().length < 10) fail("1-sample", item.id, "نص سؤال قصير");

  const answer = BARE(item.a);
  const ayahTokens = BARE(ayah.text);

  if (item.kind === "guard") {
    const phrase = sharedPhraseOf(item.q)[0] ?? "";
    const side = sideOfPrompt(item.q);
    const found = neighbourOfAyah(ayah, phrase, side);
    if (found.at < 0) fail("1-sample", item.id, `المقطع غير موجود في ${item.r}`);
    else if (found.word !== answer.join(" ")) {
      fail("1-sample", item.id, `كلمة الضابط لا تطابق الموضع (${found.word} ≠ ${item.a})`);
    }
  } else if (item.kind === "word") {
    const quoted = (item.q.match(/«([^»]+)»/) ?? [])[1] ?? "";
    const filled = BARE(quoted.replace("__", ` ${item.a} `));
    if (findRun(ayahTokens, filled) < 0) fail("1-sample", item.id, "الكلمة الناقصة لا تعيد نص الآية");
  } else if (item.kind === "complete") {
    const prefix = (item.q.match(/«([\s\S]+?) …»/) ?? [])[1] ?? "";
    const full = BARE(`${prefix} ${item.a}`);
    if (findRun(ayahTokens, full) !== 0) fail("1-sample", item.id, "الإكمال لا يطابق بداية الآية");
  } else if (item.kind === "order") {
    const answerWords = [...answer].sort().join("|");
    const given = (item.w ?? []).map(normalizeWord).filter(Boolean).sort().join("|");
    if (answerWords !== given) fail("1-sample", item.id, "كلمات الترتيب لا تطابق الإجابة");
    const run = findRun(ayahTokens, answer);
    if (run < 0) fail("1-sample", item.id, `المقطع المرتب غير موجود في ${item.r}`);
  } else if (item.kind === "diff") {
    const record = lexicalById.get(item.mutashabih_id);
    if (!record) fail("1-sample", item.id, "سجل المصدر غير موجود");
    const side = sideOfPrompt(item.q);
    const position = record?.positions.find((entry) => entry.ref === `${target.surah}:${target.ayah}`);
    if (!position) fail("1-sample", item.id, "موضع السؤال غير موجود في السجل");
    else {
      const word = spanWord(position, ayah, side, record.shared_words ?? 0);
      if (word !== answer.join(" ")) fail("1-sample", item.id, `كلمة الاختلاف لا تطابق الموضع (${word} ≠ ${item.a})`);
    }
  } else if (item.kind === "cross" || item.kind === "position") {
    if (findRun(ayahTokens, answer) !== 0) fail("1-sample", item.id, "الآية المختارة لا تطابق مرجعها");
    const phrase = phraseOf(item.q);
    if (findRun(ayahTokens, BARE(phrase)) < 0) fail("1-sample", item.id, "المقطع المشترك غير موجود في الإجابة");
  } else {
    fail("1-sample", item.id, `نوع غير معروف: ${item.kind}`);
  }

  if (item.t === "mcq") {
    if (!Array.isArray(item.o) || item.o.length < 4) fail("1-sample", item.id, "أقل من أربعة خيارات");
    const normalized = item.o.map((option) => BARE(option).join(" "));
    if (new Set(normalized).size !== normalized.length) fail("1-sample", item.id, "خيارات مكررة");
    if (!normalized.includes(answer.join(" "))) fail("1-sample", item.id, "الإجابة ليست ضمن الخيارات");
  }
}
addTest("1. عيّنة عشوائية من الأسئلة", {
  sampled: sample.length,
  kinds: kindStats,
  failures: failures.filter((item) => item.test === "1-sample").length,
});

/* ---------------- ٢) كل أسئلة «اكتشف الاختلاف» ---------------- */
const diffQuestions = questions.filter((item) => item.kind === "diff");
const diffChecked = { total: diffQuestions.length, phrase: 0, word: 0, real: 0 };
for (const item of diffQuestions) {
  const record = lexicalById.get(item.mutashabih_id);
  if (!record) {
    fail("2-diff", item.id, "سجل المصدر غير موجود");
    continue;
  }
  const positions = (record.positions ?? []).map((position) => byRef.get(position.ref)).filter(Boolean);
  if (positions.length < 2) {
    fail("2-diff", item.id, "موضعان غير صالحين");
    continue;
  }
  const side = sideOfPrompt(item.q);
  const target = surahOfRef(item.r);
  if (!target) {
    fail("2-diff", item.id, "مرجع غير مقروء");
    continue;
  }
  const targetRef = `${target.surah}:${target.ayah}`;
  const self = (record.positions ?? []).find((entry) => entry.ref === targetRef);
  const other = (record.positions ?? []).find((entry) => entry.ref !== targetRef);
  if (!self || !other) {
    fail("2-diff", item.id, "الموضعان غير موجودين في السجل");
    continue;
  }
  const sharedWords = record.shared_words ?? 0;
  const selfAyah = positions.find((entry) => entry.ref === self.ref) ?? byRef.get(self.ref);
  const otherAyah = positions.find((entry) => entry.ref === other.ref) ?? byRef.get(other.ref);
  const selfWord = spanWord(self, selfAyah, side, sharedWords);
  const otherWord = spanWord(other, otherAyah, side, sharedWords);
  if (selfWord) diffChecked.phrase += 1;
  const answer = BARE(item.a).join(" ");
  if (selfWord !== answer) {
    fail("2-diff", item.id, `كلمة الاختلاف في السؤال ليست كلمة الموضع (${selfWord} ≠ ${answer})`);
    continue;
  }
  if (otherWord === answer) {
    fail("2-diff", item.id, `الكلمة نفسها في الموضعين (${answer})، فلا اختلاف`);
    continue;
  }
  diffChecked.word += 1;
  /* المحاذاة الكاملة تؤكد وجود فرق بين النصين. */
  const alignment = align(BARE(selfAyah.text), BARE(otherAyah.text));
  if (!alignment.ops.length) fail("2-diff", item.id, "لا محاذاة بين الموضعين");
  else diffChecked.real += 1;
  if (!otherAyah?.text) fail("2-diff", item.id, "نص الموضع الثاني فارغ");
  if (!item.r.includes("الآية")) fail("2-diff", item.id, "المرجع لا يحدد الآية");
}
addTest("2. كل أسئلة اكتشف الاختلاف", diffChecked);
const diffFailures = failures.filter((item) => item.test === "2-diff").length;
report.tests.at(-1).failures = diffFailures;

/* ---------------- ٣) الترتيب والتقديم والتأخير والحذف والزيادة ---------------- */
const patternQuestions = questions.filter((item) =>
  ["reorder", "deletion", "addition", "substitution"].includes(item.pattern),
);
const patternStats = {};
for (const item of patternQuestions) {
  const key = `${item.pattern}/${item.kind}`;
  patternStats[key] = (patternStats[key] ?? 0) + 1;
  const record = lexicalById.get(item.mutashabih_id);
  if (!record) {
    fail("3-patterns", item.id, "سجل المصدر غير موجود");
    continue;
  }
  if (record.pattern !== item.pattern) {
    fail("3-patterns", item.id, `نمط السجل ${record.pattern} لا يطابق السؤال ${item.pattern}`);
    continue;
  }
  const positions = (record.positions ?? []).map((position) => byRef.get(position.ref)).filter(Boolean);
  if (positions.length < 2) {
    fail("3-patterns", item.id, "أقل من موضعين");
    continue;
  }
  const phrase = BARE(record.shared_norm ?? record.shared_phrase ?? "");
  const [first, second] = positions.map((position) => BARE(position.text));
  const alignment = align(first, second);
  if (item.pattern === "reorder") {
    if (!alignment.reordered) fail("3-patterns", item.id, "لا إعادة ترتيب محسوبة");
    /* سؤال الترتيب يجب أن تكون كلماته من إحدى الآيتين ومن المقطع المشترك. */
    if (item.kind === "order" && findRun(first, BARE(item.a)) < 0 && findRun(second, BARE(item.a)) < 0) {
      fail("3-patterns", item.id, "المقطع المرتب ليس في أي موضع");
    }
  }
  if (item.pattern === "deletion") {
    if (!alignment.deletions) fail("3-patterns", item.id, "لا حذف محسوب");
    if (!phrase.length) fail("3-patterns", item.id, "المقطع المشترك فارغ");
  }
  if (item.pattern === "addition") {
    if (!alignment.insertions) fail("3-patterns", item.id, "لا زيادة محسوبة");
  }
  if (item.pattern === "substitution") {
    if (!alignment.substitutions) fail("3-patterns", item.id, "لا استبدال محسوب");
    if (item.kind === "diff") {
      const answer = BARE(item.a).join(" ");
      const present = alignment.ops.some((op) => op.op === "substitute" && (op.a === answer || op.b === answer));
      if (!present) fail("3-patterns", item.id, "كلمة الاستبدال ليست موضع الاستبدال");
    }
  }
}
addTest("3. أسئلة الترتيب والتقديم والتأخير والحذف والزيادة", {
  total: patternQuestions.length,
  by_pattern_kind: patternStats,
  patterns: detect.by_pattern,
  failures: failures.filter((item) => item.test === "3-patterns").length,
});

/* ---------------- ٤) الأسئلة المتشابهة في الصياغة ---------------- */
function phrasingKey(item) {
  /* نحذف المراجع والأرقام والمقاطع المنقولة، فيبقى قالب الصياغة. */
  return BARE(
    String(item.q ?? "")
      .replace(/«[^»]*»/g, " مقطع ")
      .replace(/سورة\s+\S+/g, " سورة ")
      .replace(/\d+(:\d+)?/g, "#")
      .replace(/[^\u0621-\u064A#\s]/g, " "),
  ).join(" ");
}
function shingles(text, size = 2) {
  const tokens = text.split(" ").filter(Boolean);
  const set = new Set();
  for (let index = 0; index + size <= tokens.length; index += 1) {
    set.add(tokens.slice(index, index + size).join(" "));
  }
  return set;
}
const phrasingBuckets = new Map();
for (const item of questions) {
  const key = `${item.kind}|${phrasingKey(item)}`;
  const list = phrasingBuckets.get(key) ?? [];
  list.push(item);
  phrasingBuckets.set(key, list);
}
let identicalTemplates = 0;
for (const [key, list] of phrasingBuckets) {
  if (list.length < 2) continue;
  identicalTemplates += 1;
  const answers = new Set(list.map((item) => BARE(item.a).join(" ")));
  const references = new Set(list.map((item) => item.r));
  if (answers.size === 1 && references.size === 1) {
    fail("4-duplicates", list[0].id, `سؤالان بالصياغة والجواب والمرجع نفسيهما (${key.slice(0, 60)})`);
  }
}
/* تشابه عالٍ مع إجابة واحدة وخيارات متقاربة: تكرار فعلي في المضمون. */
const contentBuckets = new Map();
for (const item of questions) {
  if (item.t !== "mcq") continue;
  const key = [BARE(item.a).join(" "), ...(item.o ?? []).map((option) => BARE(option).join(" ")).sort()].join("|");
  const list = contentBuckets.get(key) ?? [];
  list.push(item);
  contentBuckets.set(key, list);
}
let repeatedOptions = 0;
for (const [key, list] of contentBuckets) {
  if (list.length < 2) continue;
  repeatedOptions += 1;
  const prompts = new Set(list.map((item) => phrasingKey(item)));
  if (prompts.size === 1) {
    fail("4-duplicates", list[0].id, `السؤال والخيارات والإجابة مكررة حرفيًا (${key.slice(0, 50)})`);
  }
}
/* أزواج متقاربة الصياغة (تشابه ≥ 0.9) مع الإجابة نفسها. */
let nearPairs = 0;
const keys = [...phrasingBuckets.keys()];
const shingleCache = new Map(keys.map((key) => [key, shingles(key)]));
for (let i = 0; i < keys.length; i += 1) {
  const a = shingleCache.get(keys[i]);
  for (let j = i + 1; j < keys.length; j += 1) {
    const b = shingleCache.get(keys[j]);
    if (!a.size || !b.size) continue;
    let shared = 0;
    for (const value of a) if (b.has(value)) shared += 1;
    const score = shared / (a.size + b.size - shared);
    if (score < 0.9) continue;
    const first = phrasingBuckets.get(keys[i]);
    const second = phrasingBuckets.get(keys[j]);
    const sameAnswer = first.some((item) => second.some((other) => BARE(item.a).join(" ") === BARE(other.a).join(" ")));
    if (!sameAnswer) continue;
    nearPairs += 1;
    if (nearPairs <= 20) {
      fail(
        "4-duplicates",
        first[0].id,
        `صياغة شبه مكررة (${Math.round(score * 100)}%) مع ${second[0].id} ونفس الإجابة`,
      );
    }
  }
}
addTest("4. الأسئلة المتشابهة في الصياغة", {
  templates: phrasingBuckets.size,
  repeated_templates: identicalTemplates,
  repeated_option_sets: repeatedOptions,
  near_pair_candidates: nearPairs,
  failures: failures.filter((item) => item.test === "4-duplicates").length,
});

/* ---------------- ٥) لا إجابة صحيحة ثانية ---------------- */
let secondChecked = 0;
for (const item of questions) {
  if (item.t !== "mcq") continue;
  secondChecked += 1;
  const target = surahOfRef(item.r);
  const ayah = target ? byRef.get(`${target.surah}:${target.ayah}`) : null;
  if (!ayah) {
    fail("5-second", item.id, "مرجع غير صالح");
    continue;
  }
  const answer = BARE(item.a).join(" ");
  const tokens = BARE(ayah.text);
  const phrase = phraseOf(item.q);
  const side = sideOfPrompt(item.q);
  for (const option of item.o ?? []) {
    const value = BARE(option).join(" ");
    if (value === answer) continue;
    if (item.kind === "guard" || item.kind === "diff") {
      const found = neighbourOfAyah(ayah, phrase, side);
      if (found.word === value) fail("5-second", item.id, `خيار آخر صحيح: ${option}`);
    }
    if (item.kind === "word") {
      const quoted = (item.q.match(/«([^»]+)»/) ?? [])[1] ?? "";
      if (findRun(tokens, BARE(quoted.replace("__", ` ${option} `))) >= 0) {
        fail("5-second", item.id, `خيار آخر يكمل الآية: ${option}`);
      }
    }
    if (item.kind === "complete") {
      const prefix = (item.q.match(/«([\s\S]+?) …»/) ?? [])[1] ?? "";
      if (findRun(tokens, BARE(`${prefix} ${option}`)) === 0) {
        fail("5-second", item.id, `خيار آخر يكمل الآية: ${option}`);
      }
    }
    if (item.kind === "cross" || item.kind === "position") {
      const needle = BARE(phrase);
      if (value === answer) continue;
      if (needle.length && similarRun(BARE(option), needle)) {
        fail("5-second", item.id, `خيار آخر يحمل المقطع المشترك: ${option}`);
      }
      if (value === tokens.join(" ")) fail("5-second", item.id, "خيار هو الآية نفسها");
    }
  }
}
addTest("5. لا إجابة صحيحة ثانية", {
  checked: secondChecked,
  failures: failures.filter((item) => item.test === "5-second").length,
});

/* ---------------- ٦) جودة ضوابط الحفظ الآلية ---------------- */
const guardQuestions = questions.filter((item) => item.kind === "guard");
const CLAIM_WORDS = ["إجماع", "أجمع", "الجمهور", "قال الإمام", "فتوى", "مذهب", "الحنفية", "الشافعية", "المالكية", "الحنابلة"];
let guardHits = 0;
let guardLabel = 0;
for (const item of guardQuestions) {
  if (!/^ضابط حفظ آلي/.test(item.q)) fail("6-guards", item.id, "سؤال الضابط بلا وسم «ضابط حفظ آلي»");
  else guardLabel += 1;
  if (CLAIM_WORDS.some((word) => item.q.includes(word))) {
    guardHits += 1;
    fail("6-guards", item.id, "الضابط يقدَّم كقول منقول");
  }
  const record = lexicalById.get(item.mutashabih_id);
  if (!record?.guard?.includes("ضابط آلي")) fail("6-guards", item.id, "السجل بلا إفصاح «ضابط آلي»");
}
addTest("6. جودة ضوابط الحفظ الآلية", {
  guards: guardQuestions.length,
  labelled: guardLabel,
  transmitted_claims: guardHits,
  failures: failures.filter((item) => item.test === "6-guards").length,
});

/* ---------------- ١٠) النسخة السابقة والاستعادة ---------------- */
let restoreState = { previous_exists: existsSync(PREVIOUS_FILE), manifest_previous: manifest.previous_sha256 ?? null };
if (existsSync(PREVIOUS_FILE)) {
  const previousBuffer = readFileSync(PREVIOUS_FILE);
  const previousSha = createHash("sha256").update(previousBuffer).digest("hex");
  const previous = JSON.parse(gunzipSync(previousBuffer).toString("utf8"));
  restoreState.previous_items = previous.items?.length ?? 0;
  restoreState.previous_sha_matches_manifest = previousSha === manifest.previous_sha256;
  if (!previous.items?.length) fail("10-restore", "previous", "النسخة السابقة فارغة");
  if (!restoreState.previous_sha_matches_manifest) {
    fail("10-restore", "previous", "بصمة النسخة السابقة لا تطابق البيان");
  }
  /* اختبار الاستعادة فعليًا ثم إعادة النسخة الحالية، دون فقدان أي بيانات. */
  const currentBuffer = readFileSync(BANK_FILE);
  const currentSha = createHash("sha256").update(currentBuffer).digest("hex");
  const backup = join(AUTO_DIR, ".acceptance-current.gz");
  copyFileSync(BANK_FILE, backup);
  try {
    execFileSync(process.execPath, [join(ROOT, "scripts/mutashabihat/publish.mjs"), "--restore"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const restoredSha = createHash("sha256").update(readFileSync(BANK_FILE)).digest("hex");
    restoreState.restore_works = restoredSha === previousSha;
    if (!restoreState.restore_works) fail("10-restore", "restore", "الاستعادة لم تُرجع النسخة السابقة");
  } catch (error) {
    fail("10-restore", "restore", `فشل أمر الاستعادة: ${error.message}`);
  } finally {
    copyFileSync(backup, BANK_FILE);
    rmSync(backup, { force: true });
    const afterSha = createHash("sha256").update(readFileSync(BANK_FILE)).digest("hex");
    restoreState.current_restored_after_test = afterSha === currentSha;
    if (!restoreState.current_restored_after_test) {
      fail("10-restore", "restore", "لم تعُد النسخة الحالية بعد اختبار الاستعادة");
    }
  }
}
addTest("10. النسخة السابقة والاستعادة", restoreState);

/* ---------------- ٨) تطابق ملف البنك مع المولد والبيان ---------------- */
const bankSha = createHash("sha256").update(readFileSync(BANK_FILE)).digest("hex");
const bankIds = new Set(bank.items.map((item) => item.id));
const sourceIds = new Set(questions.map((item) => item.id));
let missing = 0;
for (const id of sourceIds) if (!bankIds.has(id)) missing += 1;
if (missing) fail("8-cache", "bank", `أسئلة ناقصة في البنك: ${missing}`);
if (bank.items.length !== questions.length) fail("8-cache", "bank", "عدد البنك لا يطابق المولد");
if (bankSha !== manifest.sha256) fail("8-cache", "manifest", "بصمة الملف لا تطابق البيان");
addTest("8. مطابقة البنك والبيان (لب كسر التخزين المؤقت)", {
  items: bank.items.length,
  sha256: bankSha,
  manifest_sha256: manifest.sha256,
  matches: bankSha === manifest.sha256,
  missing,
  failures: failures.filter((item) => item.test === "8-cache").length,
});

/* ---------------- التقرير ---------------- */
report.summary = {
  questions: questions.length,
  lexical: lexical.items.length,
  thematic: readJson(join(AUTO_DIR, "thematic-groups.json")).items.length,
  tests: report.tests.length,
  failures: failures.length,
  passed: failures.length === 0,
};
writeFileSync(join(AUTO_DIR, "acceptance-report.json"), JSON.stringify(report, null, 2));
console.log(
  JSON.stringify(
    {
      passed: report.summary.passed,
      failures: failures.length,
      sample: sample.length,
      diffs: diffQuestions.length,
      patterns: patternQuestions.length,
      guards: guardQuestions.length,
      bank: bank.items.length,
      first_failures: failures.slice(0, 15),
    },
    null,
    2,
  ),
);
if (failures.length) process.exit(1);
