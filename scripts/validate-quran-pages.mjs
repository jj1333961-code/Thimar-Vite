/**
 * فحص جميع صفحات المصحف (604): التأكد من وجود كل آيات السور بكل كلماتها
 * في بيانات الأسطر المعروضة، وعدم وجود فهرس كلمة ناقص/زائد أو صفحة بلا أسطر.
 *
 * التشغيل: node scripts/validate-quran-pages.mjs
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = process.cwd();
const pagesPayload = JSON.parse(fs.readFileSync(path.join(root, "public/quran/pages.json"), "utf8"));
const hafsText = JSON.parse(
  zlib.gunzipSync(fs.readFileSync(path.join(root, "public/quran/hafs/text.json.gz"))).toString(),
);
const tajweed = JSON.parse(fs.readFileSync(path.join(root, "public/quran/tajweed.json"), "utf8")).verses;
const STANDALONE_MARK = /^[\s\u0610-\u061A\u06D6-\u06ED\u08D3-\u08FF\u200E\u200F\uFEFF]+$/;
const stripTajweed = (s) => String(s || "").replace(/\u0001[a-z_]+\u0002([\s\S]*?)\u0003/g, "$1");
const wordsOf = (raw) =>
  String(raw || "").trim().split(/\s+/).filter((w) => w.length > 0 && !STANDALONE_MARK.test(w));

const lines = {};
for (const file of fs.readdirSync(path.join(root, "public/quran/lines"))) {
  if (!file.endsWith(".json")) continue;
  Object.assign(lines, JSON.parse(fs.readFileSync(path.join(root, "public/quran/lines", file), "utf8")));
}

const errors = [];
const seenAyah = new Map();
for (let page = 1; page <= 604; page += 1) {
  const entry = lines[String(page)];
  if (!entry || !Array.isArray(entry.lines) || entry.lines.length === 0) {
    errors.push(`صفحة ${page}: لا توجد أسطر`);
    continue;
  }
  if (!Array.isArray(pagesPayload.pages[page - 1]) || pagesPayload.pages[page - 1].length === 0) {
    errors.push(`صفحة ${page}: فهرس pages.json فارغ`);
  }
  const pageKeys = new Set();
  for (const line of entry.lines) {
    for (const [surah, ayah, wordIndex] of line) {
      const key = `${surah}:${ayah}`;
      pageKeys.add(key);
      if (seenAyah.has(key) && seenAyah.get(key) !== page) {
        errors.push(`الآية ${key} مكررة في صفحتين (${seenAyah.get(key)} و${page})`);
      }
      seenAyah.set(key, page);
      const hafsWords = wordsOf(hafsText[key]);
      const tajWords = wordsOf(stripTajweed(tajweed[key]));
      if (tajWords.length === 0) errors.push(`الآية ${key} (صفحة ${page}): نصها فارغ`);
      if (wordIndex < 0 || wordIndex >= Math.max(hafsWords.length, tajWords.length)) {
        errors.push(`الآية ${key} (صفحة ${page}): فهرس كلمة زائد ${wordIndex}`);
      }
    }
  }
  const indexed = new Set((pagesPayload.pages[page - 1] || []).map(([s, a]) => `${s}:${a}`));
  for (const key of pageKeys) {
    if (!indexed.has(key)) errors.push(`الآية ${key} في أسطر صفحة ${page} وغير موجودة في فهرس الصفحة`);
  }
  for (const key of indexed) {
    if (!pageKeys.has(key)) errors.push(`الآية ${key} في فهرس صفحة ${page} ولا توجد في أسطرها`);
  }
}

if (seenAyah.size !== 6236) errors.push(`عدد الآيات ${seenAyah.size} بدل 6236`);

// التأكد من وجود السور الـ114 كاملة وآيات كل سورة متصلة من 1 بلا فراغ.
const surahAyahs = new Map();
for (const key of Object.keys(hafsText)) {
  const [s, a] = key.split(":").map(Number);
  if (!s || !a) continue;
  if (!surahAyahs.has(s)) surahAyahs.set(s, new Set());
  surahAyahs.get(s).add(a);
}
for (let s = 1; s <= 114; s += 1) {
  const set = surahAyahs.get(s);
  if (!set || set.size === 0) {
    errors.push(`السورة ${s}: غير موجودة`);
    continue;
  }
  const max = Math.max(...set);
  for (let a = 1; a <= max; a += 1) {
    if (!set.has(a)) errors.push(`السورة ${s}: الآية ${a} ناقصة`);
  }
}
for (const s of surahAyahs.keys()) {
  if (s < 1 || s > 114) errors.push(`رقم سورة غير صحيح: ${s}`);
}
for (const key of Object.keys(hafsText)) {
  const [s, a] = key.split(":").map(Number);
  if (!s || !a) continue;
  const page = seenAyah.get(key);
  if (!page) {
    errors.push(`الآية ${key} غير موجودة في أي صفحة`);
    continue;
  }
  const indices = new Set();
  for (const line of lines[String(page)].lines) {
    for (const [ls, la, w] of line) if (ls === s && la === a) indices.add(w);
  }
  const total = wordsOf(hafsText[key]).length;
  for (let i = 0; i < total; i += 1) {
    if (!indices.has(i)) errors.push(`الآية ${key} (صفحة ${page}): الكلمة ${i + 1} من ${total} ناقصة`);
  }
  if (indices.size !== total) errors.push(`الآية ${key} (صفحة ${page}): عدد الكلمات ${indices.size} بدل ${total}`);
}

if (errors.length) {
  console.error(`فشل الفحص: ${errors.length} خطأ`);
  for (const error of errors.slice(0, 30)) console.error("- " + error);
  process.exit(1);
}
console.log(JSON.stringify({ ok: true, pages: 604, ayahs: seenAyah.size, errors: 0 }));
