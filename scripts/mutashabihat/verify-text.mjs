#!/usr/bin/env node
/**
 * المرحلة الأولى: التحقق من نص مصحف حفص وبناء فهرس الآيات.
 *
 * يقرأ مصدرين مستقلين:
 *   public/quran/hafs/text.json.gz            (التطبيق)
 *   data/mutashabihat/sources/hafs.json.gz    (Quranpedia)
 * ويقارن كل آية حرفيًا. أي اختلاف يوقف التشغيل.
 *
 * التشغيل: node scripts/mutashabihat/verify-text.mjs
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTO_DIR,
  HAFS_APP,
  HAFS_CROSS,
  contentHash,
  fileHash,
  normalizeTokens,
  readJsonGz,
  words,
} from "./lib.mjs";

const EXPECTED_SURAHS = 114;
const EXPECTED_AYAHS = 6236;

mkdirSync(AUTO_DIR, { recursive: true });

const appRaw = readJsonGz(HAFS_APP);
const crossRaw = readJsonGz(HAFS_CROSS);

const surahNames = new Map();
for (const surah of crossRaw.data.surahs) surahNames.set(Number(surah.id), surah.name);

const ayahs = [];
const seen = new Set();
const problems = [];

for (const surah of crossRaw.data.surahs) {
  const s = Number(surah.id);
  for (const ayah of surah.ayahs) {
    const a = Number(ayah.number);
    const ref = `${s}:${a}`;
    const appText = appRaw[ref];
    if (typeof appText !== "string" || !appText.trim()) {
      problems.push({ ref, problem: "الآية غير موجودة في مصدر التطبيق" });
      continue;
    }
    if (appText !== ayah.text) {
      problems.push({ ref, problem: "اختلاف النص بين المصدرين" });
      continue;
    }
    const tokens = words(appText);
    const norm = normalizeTokens(tokens);
    ayahs.push({
      ref,
      s,
      a,
      surah: surahNames.get(s),
      text: appText,
      words: tokens.length,
      tokens: norm,
    });
    seen.add(ref);
  }
}

for (const ref of Object.keys(appRaw)) {
  if (!seen.has(ref)) problems.push({ ref, problem: "آية زائدة في مصدر التطبيق" });
}

const surahNumbers = [...new Set(ayahs.map((ayah) => ayah.s))].sort((x, y) => x - y);
if (surahNumbers.length !== EXPECTED_SURAHS) {
  problems.push({ problem: `عدد السور ${surahNumbers.length} بدل ${EXPECTED_SURAHS}` });
}
if (ayahs.length !== EXPECTED_AYAHS) {
  problems.push({ problem: `عدد الآيات ${ayahs.length} بدل ${EXPECTED_AYAHS}` });
}
for (let s = 1; s <= EXPECTED_SURAHS; s += 1) {
  if (!surahNumbers.includes(s)) problems.push({ problem: `السورة ${s} مفقودة` });
}

/* ترتيب الآيات داخل كل سورة يجب أن يكون متصلًا من 1. */
const perSurah = new Map();
for (const ayah of ayahs) {
  if (!perSurah.has(ayah.s)) perSurah.set(ayah.s, []);
  perSurah.get(ayah.s).push(ayah.a);
}
for (const [s, list] of perSurah) {
  const sorted = [...list].sort((x, y) => x - y);
  for (let index = 0; index < sorted.length; index += 1) {
    if (sorted[index] !== index + 1) {
      problems.push({ problem: `ترقيم الآيات غير متصل في السورة ${s}` });
      break;
    }
  }
}

const appHash = fileHash(HAFS_APP);
const crossHash = fileHash(HAFS_CROSS);

const report = {
  ok: problems.length === 0,
  built_at: new Date().toISOString(),
  source: {
    app: "public/quran/hafs/text.json.gz",
    crosscheck: "data/mutashabihat/sources/hafs.json.gz",
    mushaf: "حفص عن عاصم",
    version: crossRaw.license?.version ?? "غير محدد",
    app_sha256: appHash,
    cross_sha256: crossHash,
  },
  counts: {
    surahs: surahNumbers.length,
    ayahs: ayahs.length,
    words: ayahs.reduce((sum, ayah) => sum + ayah.words, 0),
  },
  checks: {
    exact_text_match: problems.length === 0,
    all_surahs_present: surahNumbers.length === EXPECTED_SURAHS,
    all_ayahs_present: ayahs.length === EXPECTED_AYAHS,
    numbering_contiguous: !problems.some((item) => item.problem?.includes("ترقيم")),
  },
  problems: problems.slice(0, 50),
  problem_count: problems.length,
};

if (problems.length) {
  writeFileSync(join(AUTO_DIR, "text-report.json"), JSON.stringify(report, null, 2));
  console.error(JSON.stringify({ ok: false, problems: problems.slice(0, 10) }, null, 2));
  process.exit(1);
}

const index = {
  version: 1,
  hash: contentHash(ayahs.map((ayah) => [ayah.ref, ayah.text])),
  built_at: report.built_at,
  source: report.source,
  counts: report.counts,
  surahs: surahNumbers.map((s) => ({
    n: s,
    name: surahNames.get(s),
    ayahs: perSurah.get(s).length,
  })),
  ayahs,
};

writeFileSync(join(AUTO_DIR, "mushaf-index.json"), JSON.stringify(index));
writeFileSync(join(AUTO_DIR, "text-report.json"), JSON.stringify(report, null, 2));

console.log(
  JSON.stringify(
    {
      ok: true,
      surahs: report.counts.surahs,
      ayahs: report.counts.ayahs,
      words: report.counts.words,
      index_hash: index.hash,
      app_sha256: appHash.slice(0, 16),
    },
    null,
    2,
  ),
);
