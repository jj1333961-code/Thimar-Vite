#!/usr/bin/env node
/**
 * بوابة الجودة الآلية للمتشابهات والأسئلة.
 * لا اعتماد بشري. أي فشل يمنع النشر.
 *
 * التشغيل: node scripts/mutashabihat/verify-auto.mjs
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { join } from "node:path";
import {
  AUTO_DIR,
  INDEX_FILE,
  STOP,
  align,
  findRun,
  normalizeTokens,
  normalizeWord,
  words,
} from "./lib.mjs";

const BANK_FILE = join(AUTO_DIR, "..", "..", "..", "public/duel-bank/mutashabihat-expert.json.gz");
const failures = [];
const notes = [];
const fail = (scope, message) => failures.push({ scope, message });

const index = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
const byRef = new Map(index.ayahs.map((ayah) => [ayah.ref, ayah]));
const surahByNumber = new Map(index.surahs.map((surah) => [surah.n, surah]));
const surahByName = new Map(index.surahs.map((surah) => [surah.name.replace(/^سورة\s+/, ""), surah.n]));
const lexical = JSON.parse(readFileSync(join(AUTO_DIR, "lexical-groups.json"), "utf8"));
const thematic = JSON.parse(readFileSync(join(AUTO_DIR, "thematic-groups.json"), "utf8"));
const questions = JSON.parse(readFileSync(join(AUTO_DIR, "questions.json"), "utf8"));

/* ---------------- اختبار ذاتي لمحرك إعادة الترتيب ---------------- */
{
  const a = ["ان", "الله", "علي", "كل", "شي", "قدير"];
  const b = ["ان", "الله", "قدير", "علي", "كل", "شي"];
  const result = align(a, b);
  if (!result.reordered) fail("engine", "كاشف إعادة الترتيب لا يعمل في الاختبار الذاتي");
  else notes.push(`إعادة الترتيب: اكتُشفت ${result.moved} كلمات متحركة و${result.inversions} انقلابًا في الاختبار الذاتي.`);
}

/* ---------------- السجلات اللفظية ---------------- */
const ids = new Set();
const hashes = new Set();
for (const record of lexical.items) {
  if (record.classification !== "lexical") fail(record.id, "سجل غير لفظي في ملف لفظي");
  if (!["exact", "lexical_confirmed"].includes(record.confidence_class)) {
    fail(record.id, "درجة ثقة غير مؤهلة");
  }
  if (record.confidence < 0.9) fail(record.id, "ثقة أقل من الحد");
  if (!record.id || ids.has(record.id)) fail(record.id, "معرّف مكرر أو فارغ");
  ids.add(record.id);
  if (hashes.has(record.content_hash)) fail(record.id, "بصمة محتوى مكررة");
  hashes.add(record.content_hash);

  if (!Array.isArray(record.positions) || record.positions.length < 2) fail(record.id, "أقل من موضعين");
  const normPhrase = normalizeTokens(words(record.shared_norm ?? record.shared_phrase));
  if (normPhrase.length < 2) fail(record.id, "مقطع أقل من كلمتين");
  if (!record.guard || !record.guard.includes("ضابط آلي")) fail(record.id, "ضابط آلي مفقود");
  for (const position of record.positions) {
    const ayah = byRef.get(position.ref);
    if (!ayah) { fail(record.id, `مرجع غير موجود ${position.ref}`); continue; }
    if (position.text !== ayah.text) fail(record.id, `نص غير مطابق ${position.ref}`);
    if (!normPhrase.length || findRun(ayah.tokens, normPhrase) < 0) {
      fail(record.id, `المقطع غير موجود في ${position.ref}`);
    }
  }
  const normalizedTexts = new Set(record.positions.map((position) => normalizeTokens(words(position.text)).join(" ")));
  const sameText = normalizedTexts.size === 1;
  if (record.pattern !== "identical" && !sameText && (!Array.isArray(record.differences) || !record.differences.length)) {
    fail(record.id, "وجه الاختلاف مفقود");
  }
}

/* ---------------- الموضوعي ---------------- */
const thematicIds = new Set();
for (const record of thematic.items) {
  if (record.classification !== "thematic") fail(record.id, "سجل موضوعي بلا تصنيف صحيح");
  if (record.in_lexical_bank !== false) fail(record.id, "سجل موضوعي مسموح له بالبنك");
  if (ids.has(record.id)) fail(record.id, "معرّف موضوعي يتعارض مع لفظي");
  thematicIds.add(record.id);
  for (const position of record.positions ?? []) {
    if (!byRef.has(position.ref)) fail(record.id, `مرجع موضوعي غير موجود ${position.ref}`);
  }
}
if (!thematic.items.length) fail("thematic", "قاعدة الموضوعي فارغة");

/* ---------------- الأسئلة ---------------- */
const allowedTypes = new Set(["mcq", "complete", "order"]);
const choiceTypes = new Set(["mcq", "complete"]);
const allowedKinds = new Set(["diff", "complete", "position", "word", "cross", "order", "guard"]);
const questionIds = new Set();
const contentKeys = new Set();
const kindTotals = {};
const surahCoverage = new Set();
const sourceIds = new Set(lexical.items.map((record) => record.id));

function surahNumberFromRef(ref) {
  const match = /سورة\s+(.+?)\s+·\s+الآية/.exec(ref ?? "");
  if (!match) return null;
  return surahByName.get(match[1].trim()) ?? null;
}

for (const item of questions.items) {
  if (!item.id || questionIds.has(item.id)) fail(item.id, "معرّف سؤال مكرر");
  questionIds.add(item.id);
  if (item.l !== 3) fail(item.id, "مستوى غير محترف");
  if (!allowedTypes.has(item.t)) fail(item.id, "نوع سؤال غير مدعوم");
  if (!allowedKinds.has(item.kind)) fail(item.id, "نوع معرفي غير معروف");
  if (item.k !== 1) fail(item.id, "حقل إبقاء الخيارات مفقود");
  if (!sourceIds.has(item.mutashabih_id)) fail(item.id, "سجل مصدر غير مؤكد");
  if ((item.confidence ?? 0) < 0.9) fail(item.id, "ثقة السؤال منخفضة");
  if (!item.q || item.q.length < 10) fail(item.id, "نص سؤال قصير");
  if (!item.a) fail(item.id, "إجابة فارغة");
  const surah = surahNumberFromRef(item.r);
  if (!surah || !surahByNumber.has(surah)) fail(item.id, "مرجع السؤال غير صالح");
  else surahCoverage.add(surah);

  const contentKey = `${item.t}|${normalizeTokens(words(item.q)).join(" ")}|${normalizeTokens(words(item.a)).join(" ")}`;
  if (contentKeys.has(contentKey)) fail(item.id, "محتوى سؤال مكرر");
  contentKeys.add(contentKey);

  if (choiceTypes.has(item.t)) {
    if (!Array.isArray(item.o) || item.o.length < 2) fail(item.id, "أقل من خيارين");
    else {
      const normalized = item.o.map((option) => normalizeTokens(words(option)).join(" "));
      if (new Set(normalized).size !== normalized.length) fail(item.id, "خيارات مكررة");
      if (!item.o.some((option) => normalizeTokens(words(option)).join(" ") === normalizeTokens(words(item.a)).join(" "))) {
        fail(item.id, "الإجابة خارج الخيارات");
      }
    }
  }

  if (item.t === "complete") {
    const prefix = item.q.match(/«(.+?) …»/)?.[1]?.trim() ?? "";
    const position = byRef.get(`${surah}:${Number(item.r.match(/الآية\s+(\d+)/)?.[1])}`);
    if (!prefix || !position) fail(item.id, "إكمال بلا نص أو مرجع");
    else if (normalizeTokens(words(`${prefix} ${item.a}`)).join(" ") !== normalizeTokens(words(position.text)).join(" ")) {
      fail(item.id, "الإكمال لا يطابق نص الآية");
    }
  }

  if (item.t === "order") {
    const answer = normalizeTokens(words(item.a)).sort();
    const given = (item.w ?? []).map((word) => normalizeWord(word)).filter(Boolean).sort();
    if (answer.length < 3) fail(item.id, "ترتيب أقل من 3 كلمات");
    if (answer.join("|") !== given.join("|")) fail(item.id, "كلمات الترتيب لا تطابق الإجابة");
  }

  kindTotals[item.kind] = (kindTotals[item.kind] ?? 0) + 1;
}

for (const kind of allowedKinds) {
  if (!kindTotals[kind]) fail(kind, "نوع سؤال غائب");
}
const kindsValues = Object.values(kindTotals);
if (kindsValues.length) {
  const max = Math.max(...kindsValues);
  const min = Math.min(...kindsValues);
  if (max / min > 12) fail("balance", `اختلال توزيع الأنواع: ${min}–${max}`);
}
if (questions.items.length < 2000) fail("questions", "عدد الأسئلة أقل من 2000");
if (surahCoverage.size < 100) fail("coverage", `تغطية السور ${surahCoverage.size} أقل من 100`);
for (const record of lexical.items) {
  if (record.classification !== "lexical") fail(record.id, "تصنيف خاطئ");
}

/* ---------------- ملف البنك المنشور ---------------- */
let bank = null;
if (existsSync(BANK_FILE) && process.argv.includes("--bank")) {
  try {
    bank = JSON.parse(gunzipSync(readFileSync(BANK_FILE)).toString("utf8"));
    if (!Array.isArray(bank.items)) fail("bank", "ملف البنك بلا مصفوفة أسئلة");
    else if (bank.items.length !== questions.items.length) fail("bank", "عدد أسئلة البنك لا يطابق المولد");
    const bankKeys = new Set(bank.items.map((item) => item.id));
    if (bankKeys.size !== bank.items.length) fail("bank", "معرّفات مكررة في البنك");
    const emptyAnswers = bank.items.filter((item) => !item.a).length;
    if (emptyAnswers) fail("bank", `أسئلة بلا إجابة في البنك: ${emptyAnswers}`);
    if (bank.items.some((item) => item.k !== 1)) fail("bank", "سؤال في البنك بلا خيارات محفوظة");
  } catch {
    fail("bank", "تعذّر قراءة ملف البنك");
  }
} else {
  notes.push("ملف البنك غير منشور بعد؛ تحقق المولد فقط.");
}

const report = {
  checked_at: new Date().toISOString(),
  lexical: lexical.items.length,
  thematic: thematic.items.length,
  questions: questions.items.length,
  bank_items: bank?.items?.length ?? 0,
  kinds: kindTotals,
  surahs: surahCoverage.size,
  failures: failures.length,
  failure_samples: failures.slice(0, 20),
  notes,
};
writeFileSync(join(AUTO_DIR, "verify-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
if (failures.length) process.exit(1);
