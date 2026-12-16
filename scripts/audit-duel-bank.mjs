/**
 * فحص بنك أسئلة التحدي كاملًا من الملفات المنشورة.
 *
 *   node scripts/audit-duel-bank.mjs
 *
 * يقرأ public/duel-bank/*.json.gz، يتحقق من كل سؤال مقابل نص القرآن،
 * ويكتب docs/duel-bank-audit.json وdocs/duel-bank-report.md.
 */
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const bankDir = join(root, "public/duel-bank");
const normalize = (value) =>
  String(value ?? "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();
const words = (value) => String(value ?? "").split(/\s+/).filter(Boolean);

const raw = JSON.parse(gunzipSync(readFileSync(join(root, "public/quran/hafs/text.json.gz"))).toString("utf8"));
const textBySurah = new Map();
for (const [key, value] of Object.entries(raw)) {
  const [surah, ayah] = key.split(":").map(Number);
  if (!textBySurah.has(surah)) textBySurah.set(surah, new Map());
  textBySurah.get(surah).set(ayah, value.replace(/[\u06DD\u06DE\u06E9]/g, " ").replace(/\s+/g, " ").trim());
}

const files = readdirSync(bankDir).filter((name) => name.endsWith(".json.gz")).sort();
const TYPES = ["complete", "truefalse", "mcq", "surahname", "mutashabihat", "order", "write"];
const issues = [];
let total = 0;
const perSurah = new Map();
const typeTotals = Object.fromEntries(TYPES.map((type) => [type, 0]));
const levelTotals = { 1: 0, 2: 0, 3: 0 };
const seenIds = new Set();
const seenContent = new Set();
/* مصفوفة الأنواع × المستويات: 7 × 3. */
const typeLevel = Object.fromEntries(TYPES.map((type) => [type, { 1: 0, 2: 0, 3: 0 }]));
let choiceWithoutOptions = 0;

for (const file of files) {
  const payload = JSON.parse(gunzipSync(readFileSync(join(bankDir, file))).toString("utf8"));
  const surahNumber = payload.s;
  const surahName = payload.name;
  const ayahs = textBySurah.get(surahNumber) ?? new Map();
  const stats = { total: 0, levels: { 1: 0, 2: 0, 3: 0 }, types: Object.fromEntries(TYPES.map((type) => [type, 0])) };
  for (const item of payload.items) {
    total += 1;
    stats.total += 1;
    levelTotals[item.l] += 1;
    typeTotals[item.t] = (typeTotals[item.t] ?? 0) + 1;
    stats.levels[item.l] += 1;
    stats.types[item.t] = (stats.types[item.t] ?? 0) + 1;
    if (typeLevel[item.t]) typeLevel[item.t][item.l] += 1;
    const fail = (reason) => issues.push({ surah: surahNumber, id: item.id, reason });
    if (!item.id || seenIds.has(item.id)) fail("معرّف مكرر أو فارغ");
    seenIds.add(item.id);
    if (!TYPES.includes(item.t)) fail("نوع غير معتمد");
    if (![1, 2, 3].includes(item.l)) fail("مستوى غير صحيح");
    if (!item.q || !item.a || !item.r) fail("حقل فارغ");
    const contentKey = `${item.l}|${item.t}|${item.q}|${item.a}`;
    if (seenContent.has(contentKey)) fail("سؤال مكرر");
    seenContent.add(contentKey);

    const single = item.r.match(/الآية (\d+)/);
    const range = item.r.match(/الآيات (\d+)–(\d+)/);
    const from = single ? Number(single[1]) : range ? Number(range[1]) : NaN;
    const to = range ? Number(range[2]) : from;
    if (!ayahs.has(from) || !ayahs.has(to)) {
      fail("مرجع غير موجود");
      continue;
    }
    if (item.t === "order" && range) {
      const expected = [];
      for (let ayah = from; ayah <= to; ayah += 1) {
        const value = ayahs.get(ayah);
        if (!value) { fail("آية مفقودة في الترتيب"); break; }
        expected.push(normalize(value));
      }
      if (normalize(item.a) !== expected.join(" ")) fail("ترتيب الآيات خاطئ");
      if (!item.w || item.w.length < 2) fail("كلمات الترتيب ناقصة");
      continue;
    }
    const text = ayahs.get(from);

    if (item.t === "surahname" || item.t === "mutashabihat" || item.t === "write") {
      if (item.a !== surahName) fail("إجابة السورة خاطئة");
      if (!item.q.includes(text.slice(0, Math.min(25, text.length)))) fail("نص الآية غير مطابق");
    }

    if (item.t === "mcq") {
      /* المرجع هو الآية التالية، والمرجع نفسه هو الإجابة. */
      if (normalize(item.a) !== normalize(text)) fail("الآية التالية خاطئة");
      if (!/«.+»/.test(item.q)) fail("السؤال بلا نص آية");
    }

    if (item.t === "truefalse") {
      const claimed = item.q.match(/من سورة (.+?)؟/)?.[1]?.trim();
      const expected = claimed === surahName ? "صح" : "خطأ";
      if (item.a !== expected) fail("إجابة صح/خطأ خاطئة");
      if (claimed === surahName && !item.q.includes(text.slice(0, Math.min(25, text.length)))) fail("نص الآية غير مطابق");
    }

    if (item.t === "complete") {
      const prefix = item.q.match(/«(.+?) …»/)?.[1]?.trim() ?? "";
      if (normalize(`${prefix} ${item.a}`) !== normalize(text)) fail("إكمال الآية خاطئ");
    }

    if (item.t === "order" && !range) {
      if (!item.w || item.w.length < 3) fail("كلمات الترتيب ناقصة");
      const answerWords = normalize(item.a).split(" ").filter(Boolean).sort().join("|");
      const givenWords = (item.w ?? []).map(normalize).sort().join("|");
      if (answerWords !== givenWords) fail("كلمات الترتيب مختلفة");
    }

    if (["mcq", "surahname", "mutashabihat", "complete", "truefalse"].includes(item.t)) {
      if (!Array.isArray(item.o) || item.o.length < 2) {
        choiceWithoutOptions += 1;
        fail("أقل من خيارين");
      } else {
        if (new Set(item.o).size !== item.o.length) fail("خيارات مكررة");
        if (!item.o.includes(item.a)) fail("الإجابة خارج الخيارات");
      }
    }
  }
  perSurah.set(surahNumber, stats);
}

const missingTypes = [];
for (const [surah, stats] of perSurah) {
  for (const level of [1, 2, 3]) {
    for (const type of TYPES) {
      if (!stats.types[type]) missingTypes.push({ surah, level, type });
    }
  }
}
const missingLevels = [...perSurah.entries()]
  .filter(([, stats]) => [1, 2, 3].some((level) => stats.levels[level] < 7))
  .map(([surah, stats]) => ({ surah, levels: stats.levels }));

const report = {
  checkedAt: new Date().toISOString(),
  files: files.length,
  surahs: perSurah.size,
  total,
  target: 100000,
  levelTotals,
  typeTotals,
  typeLevel,
  choiceWithoutOptions,
  issues: issues.length,
  issueSamples: issues.slice(0, 20),
  missingLevels,
  missingTypes: missingTypes.slice(0, 20),
  missingTypesCount: missingTypes.length,
  minSurah: Math.min(...[...perSurah.values()].map((stats) => stats.total)),
  maxSurah: Math.max(...[...perSurah.values()].map((stats) => stats.total)),
};

mkdirSync(join(root, "docs"), { recursive: true });
writeFileSync(join(root, "docs/duel-bank-audit.json"), JSON.stringify(report, null, 2));

const lines = [
  "# فحص بنك أسئلة التحدي",
  "",
  `- التاريخ: ${report.checkedAt}`,
  `- الملفات: ${report.files} (سورة لكل ملف)`,
  `- إجمالي الأسئلة: ${report.total.toLocaleString("en-US")} من هدف ${report.target.toLocaleString("en-US")}`,
  `- لكل مستوى: مبتدئ ${levelTotals[1].toLocaleString("en-US")} · متوسط ${levelTotals[2].toLocaleString("en-US")} · محترف ${levelTotals[3].toLocaleString("en-US")}`,
  `- الأنواع: ${TYPES.map((type) => `${type} ${typeTotals[type].toLocaleString("en-US")}`).join(" · ")}`,
  "",
  "| النوع | مبتدئ | متوسط | محترف | المجموع |",
  "| --- | --- | --- | --- | --- |",
  ...TYPES.map(
    (type) =>
      `| ${type} | ${typeLevel[type][1].toLocaleString("en-US")} | ${typeLevel[type][2].toLocaleString("en-US")} | ${typeLevel[type][3].toLocaleString("en-US")} | ${typeTotals[type].toLocaleString("en-US")} |`,
  ),
  "",
  `- أقل سورة: ${report.minSurah} سؤالًا · أكثر سورة: ${report.maxSurah} سؤالًا`,
  `- الأخطاء: ${report.issues}`,
  `- أسئلة بأقل من خيارين: ${report.choiceWithoutOptions}`,
  `- نطاقات دون 7 أسئلة في مستوى: ${report.missingLevels.length}`,
  `- أنواع ناقصة: ${report.missingTypesCount}`,
  "",
  report.issues === 0 && report.missingLevels.length === 0 ? "النتيجة: نجح الفحص." : "النتيجة: يحتاج إصلاحًا.",
];
writeFileSync(join(root, "docs/duel-bank-report.md"), `${lines.join("\n")}\n`);
console.log(lines.join("\n"));
if (report.issues > 0 || report.missingLevels.length > 0) process.exit(1);
