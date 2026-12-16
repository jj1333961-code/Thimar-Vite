#!/usr/bin/env node
/**
 * نشر ذري لبنك المتشابهات.
 *
 * 1. يضغط الأسئلة إلى ملف مؤقت.
 * 2. يتحقق من الملف المؤقت.
 * 3. يحفظ النسخة الحالية كنسخة سابقة.
 * 4. يستبدل الملف الحالي باسم واحد (rename).
 * 5. يتحقق بعد الاستبدال، ويعيد النسخة السابقة عند الفشل.
 *
 * التشغيل: node scripts/mutashabihat/publish.mjs
 * استعادة: node scripts/mutashabihat/publish.mjs --restore
 */
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { join } from "node:path";
import { AUTO_DIR, INDEX_FILE } from "./lib.mjs";

const BANK_DIR = join(AUTO_DIR, "..", "..", "..", "public/duel-bank");
const CURRENT = join(BANK_DIR, "mutashabihat-expert.json.gz");
const PREVIOUS = join(BANK_DIR, "mutashabihat-expert.previous.json.gz");
const NEXT = join(BANK_DIR, "mutashabihat-expert.next.json.gz");
const MANIFEST = join(BANK_DIR, "mutashabihat-manifest.json");
const SOURCE = join(AUTO_DIR, "questions.json");

const digest = (buffer) => createHash("sha256").update(buffer).digest("hex");
const fail = (message) => {
  console.error(`فشل النشر: ${message}`);
  process.exit(1);
};

function validatePayload(buffer) {
  const parsed = JSON.parse(gunzipSync(buffer).toString("utf8"));
  if (!Array.isArray(parsed.items) || !parsed.items.length) throw new Error("لا أسئلة في الملف");
  const ids = new Set(parsed.items.map((item) => item.id));
  if (ids.size !== parsed.items.length) throw new Error("معرّفات مكررة");
  for (const item of parsed.items) {
    if (item.l !== 3) throw new Error(`سؤال بمستوى غير محترف: ${item.id}`);
    if (!item.mutashabih_id) throw new Error(`سؤال بلا سجل مصدر: ${item.id}`);
    if (!item.a) throw new Error(`سؤال بلا إجابة: ${item.id}`);
    if (item.k !== 1) throw new Error(`سؤال بلا خيارات محفوظة: ${item.id}`);
  }
  return parsed;
}

mkdirSync(BANK_DIR, { recursive: true });

if (process.argv.includes("--restore")) {
  if (!existsSync(PREVIOUS)) fail("لا توجد نسخة سابقة");
  copyFileSync(PREVIOUS, CURRENT);
  const parsed = validatePayload(readFileSync(CURRENT));
  console.log(JSON.stringify({ restored: true, items: parsed.items.length }, null, 2));
  process.exit(0);
}

const source = JSON.parse(readFileSync(SOURCE, "utf8"));
if (!Array.isArray(source.items) || source.items.length < 1000) fail("ملف الأسئلة غير مكتمل");
const index = JSON.parse(readFileSync(INDEX_FILE, "utf8"));

const payload = {
  version: 1,
  built_at: new Date().toISOString(),
  index_hash: index.hash,
  source: "mutashabihat-auto — مصحف حفص + تحقق حسابي",
  items: source.items,
};
const buffer = gzipSync(Buffer.from(JSON.stringify(payload)), { level: 9 });
writeFileSync(NEXT, buffer);
validatePayload(buffer);

const currentHash = existsSync(CURRENT) ? digest(readFileSync(CURRENT)) : null;
if (currentHash) {
  copyFileSync(CURRENT, PREVIOUS);
}
const incomingHash = digest(buffer);
renameSync(NEXT, CURRENT);

try {
  const check = validatePayload(readFileSync(CURRENT));
  if (check.items.length !== source.items.length) throw new Error("عدد الأسئلة بعد النشر لا يطابق المصدر");
} catch (error) {
  if (existsSync(PREVIOUS)) copyFileSync(PREVIOUS, CURRENT);
  rmSync(NEXT, { force: true });
  fail(`التحقق بعد الاستبدال: ${error.message}`);
}

const kindTotals = {};
for (const item of payload.items) kindTotals[item.kind] = (kindTotals[item.kind] ?? 0) + 1;

writeFileSync(
  MANIFEST,
  JSON.stringify(
    {
      version: 1,
      built_at: payload.built_at,
      index_hash: index.hash,
      items: payload.items.length,
      kinds: kindTotals,
      sha256: incomingHash,
      previous_sha256: currentHash,
      restore_command: "node scripts/mutashabihat/publish.mjs --restore",
      note: "نسخة آلية. النسخة السابقة محفوظة في mutashabihat-expert.previous.json.gz.",
    },
    null,
    2,
  ),
);

console.log(
  JSON.stringify(
    {
      published: true,
      items: payload.items.length,
      kinds: kindTotals,
      sha256: incomingHash.slice(0, 16),
      previous: currentHash ? currentHash.slice(0, 16) : null,
    },
    null,
    2,
  ),
);
