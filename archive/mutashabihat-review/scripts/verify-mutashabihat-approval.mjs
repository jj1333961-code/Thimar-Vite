#!/usr/bin/env node
/**
 * بوابة الاعتماد: لا يدخل بنك تحديات المحترفين إلا سجل معتمد بشريًا.
 *
 * يفحص:
 *  1. كل سجل في review/approved-human.json: الحالة، الضابط، المراجع، النص، المقطع.
 *  2. أي سؤال في public/duel-bank من نوع متشابهات: مرجعه يجب أن يكون معتمدًا.
 *
 * التشغيل: node scripts/verify-mutashabihat-approval.mjs
 */
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const APPROVED =
  process.env.MUTASHABIHAT_APPROVED_FILE ||
  join(ROOT, "data/mutashabihat/review/approved-human.json");
const BANK_DIR = join(ROOT, "public/duel-bank");

const failures = [];
let approved = [];

if (!existsSync(APPROVED)) {
  console.log("لا يوجد ملف اعتماد بشري بعد. لا شيء يدخل البنك.");
} else {
  approved = JSON.parse(readFileSync(APPROVED, "utf8"));
  if (!Array.isArray(approved)) {
    failures.push("ملف الاعتماد ليس مصفوفة");
    approved = [];
  }
  for (const record of approved) {
    if (record.review_status !== "معتمد بشريًا") failures.push(`${record.id}: حالة غير معتمدة`);
    if (record.archived) failures.push(`${record.id}: سجل مؤرشف`);
    if (!record.approved_by || String(record.approved_by).trim().length < 2) failures.push(`${record.id}: لا مراجع`);
    if (!record.guard || String(record.guard).trim().length < 10) failures.push(`${record.id}: ضابط حفظ ناقص`);
    if (!record.approved_at) failures.push(`${record.id}: لا تاريخ اعتماد`);
    if (record.bank_ready !== true) failures.push(`${record.id}: غير موسوم للبنك`);
    if (record.classification !== "لفظي") failures.push(`${record.id}: ليس متشابهًا لفظيًا`);
    if ((record.shared_words || 0) < 2) failures.push(`${record.id}: مقطع أقل من كلمتين`);
    if (record.text_verified !== true) failures.push(`${record.id}: نص غير متحقق`);
    if (record.shared_in_all_positions !== true) failures.push(`${record.id}: مواضع غير متجانسة`);
    if (!Array.isArray(record.positions) || record.positions.length < 2) failures.push(`${record.id}: مواضع ناقصة`);
  }
  const ids = new Set();
  for (const record of approved) {
    if (ids.has(record.id)) failures.push(`${record.id}: معرف مكرر`);
    ids.add(record.id);
  }
}

/* فحص أي سؤال متشابهات في البنك المنشور. */
if (existsSync(BANK_DIR)) {
  const approvedIds = new Set(approved.map((record) => record.id));
  const files = readdirSync(BANK_DIR).filter((name) => name.endsWith(".json.gz"));
  for (const name of files) {
    let payload;
    try {
      payload = JSON.parse(gunzipSync(readFileSync(join(BANK_DIR, name))));
    } catch {
      failures.push(`${name}: ملف بنك غير صالح`);
      continue;
    }
    for (const item of payload.items || []) {
      /* نوع mut في البنك الحالي يعني «من أي سورة هذه الآية»، وليس موسوعة المتشابهات. */
      if (!item.mutashabih_id) continue;
      if (!approvedIds.has(item.mutashabih_id)) {
        failures.push(`${name}/${item.id}: سؤال متشابهات من سجل غير معتمد`);
      }
    }
  }
}

console.log(
  JSON.stringify(
    {
      approved: approved.length,
      bankQuestionsChecked: true,
      failures: failures.length,
      sample: failures.slice(0, 10),
    },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
