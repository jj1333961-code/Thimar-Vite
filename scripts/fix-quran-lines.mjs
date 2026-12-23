/**
 * إصلاح بيانات صفحات المصحف المحلية:
 * 1) الأسطر مأخوذة من تخطيط مصحف المدينة (quran.com) لكل صفحة.
 * 2) pages.json كان يضع 56 آية في صفحة غير صفحتها في الأسطر، فتختفي آيات
 *    كاملة من صفحاتها (مثل العاديات 6-9). نعيد بناء pages.json من الأسطر.
 * 3) بعض الآيات ينقص آخر كلمة فيها من الأسطر (4 آيات) فنضيفها إلى سطرها الأخير.
 *
 * التشغيل: node scripts/fix-quran-lines.mjs
 */
import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

const root = process.cwd();
const linesDir = path.join(root, "public/quran/lines");
const pagesPath = path.join(root, "public/quran/pages.json");
const textGz = path.join(root, "public/quran/hafs/text.json.gz");

const text = JSON.parse(zlib.gunzipSync(fs.readFileSync(textGz)).toString());
const pagesPayload = JSON.parse(fs.readFileSync(pagesPath, "utf8"));
const oldPages = pagesPayload.pages;

const STANDALONE_MARK = /^[\s\u0610-\u061A\u06D6-\u06ED\u08D3-\u08FF\u200E\u200F\uFEFF]+$/;
const wordsOf = (encoded) =>
  (text[encoded] || "").trim().split(/\s+/).filter((w) => w.length > 0 && !STANDALONE_MARK.test(w));

/* 1) قراءة كل الأسطر */
const chunkFiles = fs.readdirSync(linesDir).filter((f) => f.endsWith(".json")).sort();
const lines = {};
for (const file of chunkFiles) {
  const chunk = JSON.parse(fs.readFileSync(path.join(linesDir, file), "utf8"));
  for (const [page, value] of Object.entries(chunk)) lines[page] = value;
}

/* 2) إصلاح الكلمات الناقصة في نهاية الآيات وحذف الفهارس الزائدة عن كلمات الآية */
let tailFixes = 0;
let extraFixes = 0;
for (let page = 1; page <= 604; page += 1) {
  const entry = lines[String(page)];
  if (!entry) throw new Error(`صفحة بلا أسطر: ${page}`);
  const maxWord = new Map();
  const lastLine = new Map();
  entry.lines.forEach((lineWords, li) => {
    for (const [s, a, w] of lineWords) {
      const key = `${s}:${a}`;
      maxWord.set(key, Math.max(maxWord.get(key) ?? -1, w));
      lastLine.set(key, li);
    }
  });
  for (const [key, max] of maxWord) {
    const total = wordsOf(key).length;
    const [s, a] = key.split(":").map(Number);
    if (max + 1 >= total) continue;
    const li = lastLine.get(key);
    for (let w = max + 1; w < total; w += 1) {
      entry.lines[li].push([s, a, w]);
      tailFixes += 1;
    }
  }
  entry.lines = entry.lines.map((lineWords) =>
    lineWords.filter(([s, a, w]) => {
      const total = wordsOf(`${s}:${a}`).length;
      const keep = w < total;
      if (!keep) extraFixes += 1;
      return keep;
    }),
  );
}

/* 3) إعادة بناء pages.json من ترتيب الأسطر */
const meta = new Map();
for (const rows of oldPages) {
  for (const [s, a, global, juz] of rows) meta.set(`${s}:${a}`, { global, juz });
}
const order = [];
const seen = new Set();
for (let page = 1; page <= 604; page += 1) {
  for (const lineWords of lines[String(page)].lines) {
    for (const [s, a] of lineWords) {
      const key = `${s}:${a}`;
      if (seen.has(key)) continue;
      seen.add(key);
      order.push(key);
    }
  }
}
if (order.length !== 6236) throw new Error(`عدد الآيات في الأسطر ${order.length} بدل 6236`);

const ayahPage = new Map();
for (let page = 1; page <= 604; page += 1) {
  for (const lineWords of lines[String(page)].lines) {
    for (const [s, a] of lineWords) {
      const key = `${s}:${a}`;
      if (!ayahPage.has(key)) ayahPage.set(key, page);
    }
  }
}
const newPages = Array.from({ length: 604 }, () => []);
for (const key of order) {
  const [s, a] = key.split(":").map(Number);
  const info = meta.get(key);
  if (!info) throw new Error(`لا بيانات للآية ${key}`);
  newPages[ayahPage.get(key) - 1].push([s, a, info.global, info.juz]);
}

/* 4) كتابة الملفات */
for (const file of chunkFiles) {
  const chunk = JSON.parse(fs.readFileSync(path.join(linesDir, file), "utf8"));
  for (const page of Object.keys(chunk)) chunk[page] = lines[page];
  fs.writeFileSync(path.join(linesDir, file), JSON.stringify(chunk));
}
pagesPayload.pages = newPages;
pagesPayload.sourceNote = "page boundaries aligned with Madinah mushaf line data (quran.com)";
fs.writeFileSync(pagesPath, JSON.stringify(pagesPayload));

console.log(JSON.stringify({ pages: newPages.length, ayahs: order.length, tailFixes, extraFixes }));
