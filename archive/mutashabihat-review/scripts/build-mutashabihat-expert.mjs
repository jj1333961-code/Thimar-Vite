#!/usr/bin/env node
/**
 * يبني أسئلة المستوى المحترف من سجلات المتشابهات المعتمدة بشريًا فقط.
 *
 * لا يقرأ إلا data/mutashabihat/review/approved-human.json.
 * لا يكتب في بنك التحديات. المخرجات للمراجعة قبل أي دمج.
 *
 * التشغيل: node scripts/build-mutashabihat-expert.mjs
 *        MUTASHABIHAT_APPROVED_FILE=... node scripts/build-mutashabihat-expert.mjs
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data/mutashabihat");
const APPROVED =
  process.env.MUTASHABIHAT_APPROVED_FILE || join(DATA, "review/approved-human.json");
const OUT = join(DATA, "expert-questions.json");

if (!existsSync(APPROVED)) {
  console.log("لا يوجد ملف اعتماد بشري. لم تُبن أي أسئلة.");
  writeFileSync(
    OUT,
    JSON.stringify({ generated_at: new Date().toISOString(), approved: 0, questions: [] }, null, 1),
  );
  process.exit(0);
}

const approved = JSON.parse(readFileSync(APPROVED, "utf8"));
const valid = approved.filter(
  (record) =>
    record.review_status === "معتمد بشريًا" &&
    record.classification === "لفظي" &&
    record.guard &&
    record.approved_by &&
    record.text_verified === true &&
    (record.shared_words || 0) >= 2 &&
    Array.isArray(record.positions) &&
    record.positions.length >= 2,
);

const hafs = JSON.parse(gunzipSync(readFileSync(join(DATA, "sources/hafs.json.gz"))));
const ayahText = new Map();
const surahName = new Map();
for (const surah of hafs.data.surahs) {
  surahName.set(Number(surah.id), surah.name);
  for (const ayah of surah.ayahs) ayahText.set(`${Number(surah.id)}:${Number(ayah.number)}`, ayah.text);
}

const normalize = (text) =>
  String(text || "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08E1\u08E3-\u08FF\u0640]/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();

const questions = [];
for (const record of valid) {
  const positions = record.positions
    .map((position) => ({
      ...position,
      text: ayahText.get(`${position.surah}:${position.ayah}`) || "",
    }))
    .filter((position) => position.text);
  if (positions.length < 2) continue;
  const correct = positions[1];
  const distractors = valid
    .flatMap((other) => other.positions)
    .filter((position) => position.ref !== correct.ref && !positions.some((p) => p.ref === position.ref))
    .filter((position) => (ayahText.get(`${position.surah}:${position.ayah}`) || "").length > 0);
  const options = [correct.text];
  for (const item of distractors) {
    const text = ayahText.get(`${item.surah}:${item.ayah}`);
    if (options.includes(text)) continue;
    options.push(text);
    if (options.length === 4) break;
  }
  if (options.length < 2) continue;
  const ordered = [...options].sort((a, b) => (a.length % 7) - (b.length % 7));
  questions.push({
    id: `mut-expert-${record.id}`,
    mutashabih_id: record.id,
    t: "mutashabihat-expert",
    l: 3,
    q: `أي آية تشابه هذه الآية في مقطع لفظي؟\n«${positions[0].text}»`,
    o: ordered,
    a: correct.text,
    r: `${positions[0].ref} ↔ ${correct.ref}`,
    guard: record.guard,
    source_refs: [positions[0].ref, correct.ref],
  });
}

const payload = {
  generated_at: new Date().toISOString(),
  approved: approved.length,
  valid: valid.length,
  questions: questions.length,
  bank_ready: false,
  note: "لم تُدمج في البنك. تُدمج بعد اعتماد المرحلة النهائية.",
  items: questions,
};
writeFileSync(OUT, JSON.stringify(payload, null, 1));

/* فحص: كل سؤال يشير إلى سجل معتمد، وكل نص موجود في المصحف. */
const failures = [];
for (const question of questions) {
  if (!valid.some((record) => record.id === question.mutashabih_id)) {
    failures.push(`${question.id}: سجل غير معتمد`);
  }
  for (const ref of question.source_refs) {
    if (!ayahText.has(ref)) failures.push(`${question.id}: مرجع غير موجود ${ref}`);
  }
  if (!question.o.includes(question.a)) failures.push(`${question.id}: الإجابة خارج الخيارات`);
  if (new Set(question.o).size !== question.o.length) failures.push(`${question.id}: خيارات مكررة`);
  if (!question.guard) failures.push(`${question.id}: لا ضابط حفظ`);
}
if (questions.some((q) => normalize(q.a).length < 5)) failures.push("سؤال بإجابة قصيرة جدًا");

console.log(
  JSON.stringify(
    {
      approved: approved.length,
      valid: valid.length,
      questions: questions.length,
      failures: failures.length,
      sample: failures.slice(0, 8),
      written: OUT,
      bank_ready: false,
    },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
