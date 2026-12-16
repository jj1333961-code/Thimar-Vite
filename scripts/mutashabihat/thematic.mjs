#!/usr/bin/env node
/**
 * فصل المتشابهات الموضوعية في قاعدة مستقلة.
 * لا تدخل هذه السجلات بنك الأسئلة اللفظية، ولا تُستخدم كدليل على تشابه لفظي.
 *
 * التشغيل: node scripts/mutashabihat/thematic.mjs
 */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { AUTO_DIR, INDEX_FILE, contentHash } from "./lib.mjs";

const DATA = join(AUTO_DIR, "..");
const SOURCES = [
  join(DATA, "mutashabihat-thematic-audited.json"),
  join(DATA, "mutashabihat-thematic.json"),
];

const index = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
const byRef = new Map(index.ayahs.map((ayah) => [ayah.ref, ayah]));

const items = [];
const seen = new Set();
let skipped = 0;

for (const path of SOURCES) {
  if (!existsSync(path)) continue;
  const list = JSON.parse(readFileSync(path, "utf8"));
  for (const record of list) {
    const refs = (record.positions ?? [])
      .map((position) => (position.ref ? position.ref : `${position.surah}:${position.ayah}`))
      .filter((ref) => byRef.has(ref));
    const unique = [...new Set(refs)].sort();
    if (unique.length < 2) {
      skipped += 1;
      continue;
    }
    const key = `${record.topic ?? record.subtype ?? record.type}|${unique.join("|")}`;
    if (seen.has(key)) {
      skipped += 1;
      continue;
    }
    seen.add(key);
    items.push({
      id: `mut-auto-mawdui-${String(items.length + 1).padStart(5, "0")}`,
      classification: "thematic",
      type: record.type ?? "متشابهات موضوعية",
      subtype: record.subtype ?? null,
      topic: record.topic ?? null,
      topic_parent: record.topic_parent ?? null,
      scope: new Set(unique.map((ref) => byRef.get(ref).s)).size === 1 ? "داخل السورة" : "بين السور",
      surahs: [...new Set(unique.map((ref) => byRef.get(ref).s))].sort((a, b) => a - b),
      positions: unique.map((ref) => ({
        ref,
        surah: byRef.get(ref).s,
        ayah: byRef.get(ref).a,
        surah_name: byRef.get(ref).surah,
        text: byRef.get(ref).text,
      })),
      confidence_class: "semantic_candidate",
      confidence: 0.5,
      in_lexical_bank: false,
      note: "ربط موضوعي فقط. لا يثبت تشابهًا لفظيًا، ولا يدخل بنك المتشابهات اللفظية.",
      source: record.provenance ?? record.thematic_source ?? "مصدر موضوعي منشور",
      source_license: record.source_license ?? null,
      verified_at: new Date().toISOString(),
      content_hash: contentHash({ refs: unique, topic: record.topic ?? record.subtype ?? record.type }),
    });
  }
}

const report = {
  built_at: new Date().toISOString(),
  total: items.length,
  skipped,
  surahs: new Set(items.flatMap((item) => item.surahs)).size,
  sources: SOURCES.filter((path) => existsSync(path)).map((path) => path.replace(/^.*data\//, "data/")),
  in_lexical_bank: 0,
};

writeFileSync(
  join(AUTO_DIR, "thematic-groups.json"),
  JSON.stringify({ version: 1, report, items }),
);
console.log(JSON.stringify(report, null, 2));
