#!/usr/bin/env node
/**
 * يبني قائمة عمل المراجعة البشرية من نتائج التدقيق.
 *
 * لا يعدّل أي سجل ولا يعتمد شيئًا. يجهّز:
 *   - تفكيكًا مقترحًا لكل مجموعة غير متجانسة (550).
 *   - مجموعات النص المتطابق (120).
 *   - توزيع العمل لكل سورة.
 *
 * التشغيل: node scripts/mutashabihat-review-queue.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data/mutashabihat");
const OUT = process.env.MUTASHABIHAT_REVIEW_DIR
  ? resolve(process.env.MUTASHABIHAT_REVIEW_DIR)
  : join(DATA, "review");
mkdirSync(OUT, { recursive: true });

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08E1\u08E3-\u08FF]/g;
const normalize = (word) =>
  String(word || "")
    .replace(DIACRITICS, "")
    .replace(/\u0640/g, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ء/g, "")
    .replace(/[^\u0621-\u064A]/g, "")
    .trim();
const tokenize = (text) =>
  String(text || "")
    .split(/\s+/)
    .map((raw) => ({ raw, norm: normalize(raw) }))
    .filter((w) => w.norm.length > 0);

function findRun(words, phrase) {
  if (!phrase.length) return -1;
  for (let i = 0; i + phrase.length <= words.length; i += 1) {
    let ok = true;
    for (let k = 0; k < phrase.length; k += 1) {
      if (words[i + k].norm !== phrase[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

function longestRun(a, b) {
  let best = { length: 0, startA: 0, startB: 0 };
  const prev = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i += 1) {
    let diagonal = 0;
    for (let j = 1; j <= b.length; j += 1) {
      const saved = prev[j];
      if (a[i - 1].norm === b[j - 1].norm && a[i - 1].norm.length > 1) {
        prev[j] = diagonal + 1;
        if (prev[j] > best.length) best = { length: prev[j], startA: i - prev[j], startB: j - prev[j] };
      } else prev[j] = 0;
      diagonal = saved;
    }
  }
  return best;
}

const hafs = JSON.parse(gunzipSync(readFileSync(join(DATA, "sources/hafs.json.gz"))));
const ayahText = new Map();
const surahName = new Map();
for (const surah of hafs.data.surahs) {
  surahName.set(Number(surah.id), surah.name);
  for (const ayah of surah.ayahs) ayahText.set(`${Number(surah.id)}:${Number(ayah.number)}`, ayah.text);
}

const records = JSON.parse(readFileSync(join(DATA, "mutashabihat-audited.json"), "utf8"));
const candidates = JSON.parse(readFileSync(join(DATA, "mutashabihat-coverage-candidates.json"), "utf8"));

const duplicateGroups = (record) => {
  const groups = new Map();
  for (const position of record.positions) {
    const key = tokenize(position.text).map((w) => w.norm).join(" ");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(position.ref);
  }
  return [...groups.values()].filter((refs) => refs.length > 1);
};

const suggestSplit = (record) => {
  const words = record.positions.map((p) => tokenize(p.text));
  const remaining = new Set(record.positions.map((_, i) => i));
  const groups = [];
  while (remaining.size) {
    const list = [...remaining];
    let best = null;
    for (let a = 0; a < list.length; a += 1) {
      for (let b = a + 1; b < list.length; b += 1) {
        const run = longestRun(words[list[a]], words[list[b]]);
        if (!best || run.length > best.length) best = { a: list[a], b: list[b], length: run.length, run };
      }
    }
    if (!best || best.length < 2) {
      groups.push({ refs: list.map((i) => record.positions[i].ref), excluded: true });
      break;
    }
    /* المجموعة = كل المواضع التي تحوي المقطع نفسه، لا مجرد تشابه متسلسل. */
    const phrase = words[best.a]
      .slice(best.run.startA, best.run.startA + best.length)
      .map((word) => word.norm);
    const component = new Set([...remaining].filter((i) => findRun(words[i], phrase) >= 0));
    if (!component.size) component.add(best.a);
    groups.push({ refs: [...component].map((i) => record.positions[i].ref), excluded: false });
    for (const i of component) remaining.delete(i);
  }
  return groups;
};

const active = records.filter((r) => r.review_status !== "مرفوض");
const heterogeneous = active.filter(
  (r) => r.classification === "لفظي" && r.shared_in_all_positions === false,
);
const duplicates = active.filter((r) => duplicateGroups(r).length > 0);

const bySurah = new Map();
for (let s = 1; s <= 114; s += 1) {
  bySurah.set(s, { surah: s, name: surahName.get(s), hetero: 0, dup: 0, approved: 0, pending: 0 });
}
for (const record of active) {
  for (const s of record.surahs) {
    const row = bySurah.get(s);
    if (!row) continue;
    if (record.review_status === "معتمد بشريًا") row.approved += 1;
    else row.pending += 1;
    if (record.classification === "لفظي" && record.shared_in_all_positions === false) row.hetero += 1;
    if (duplicateGroups(record).length) row.dup += 1;
  }
}

const queue = {
  generated_at: new Date().toISOString(),
  totals: {
    records: records.length,
    active: active.length,
    heterogeneous: heterogeneous.length,
    duplicates: duplicates.length,
    candidates: candidates.length,
    approved_source: records.filter((r) => r.review_status === "معتمد بشريًا").length,
    needs_review: records.filter((r) => r.review_status === "يحتاج مراجعة").length,
  },
  coverage: {
    source_surahs: 109,
    candidate_surahs: [100, 104, 106, 110],
    no_lexical_match: [108],
    note: "الكوثر (108): لا تشارك غيرها مقطعًا من كلمتين؛ لا تُضاف إلا بدليل بشري.",
  },
  by_surah: [...bySurah.values()],
  heterogeneous: heterogeneous.map((record) => {
    const suggestion = suggestSplit(record);
    return {
      id: record.id,
      surahs: record.surahs,
      refs: record.ayah_refs,
      shared_phrase: record.shared_phrase,
      groups: suggestion.filter((group) => !group.excluded),
      excluded: suggestion.filter((group) => group.excluded).flatMap((group) => group.refs),
    };
  }),
  duplicates: duplicates.map((record) => ({
    id: record.id,
    surahs: record.surahs,
    refs: record.ayah_refs,
    groups: duplicateGroups(record),
  })),
};
writeFileSync(join(OUT, "queue.json"), JSON.stringify(queue, null, 1));

const rows = queue.by_surah
  .filter((row) => row.hetero || row.dup)
  .map((row) => `| ${row.surah} — ${row.name} | ${row.hetero} | ${row.dup} | ${row.approved} | ${row.pending} |`)
  .join("\n");
const md = `# قائمة عمل المراجعة البشرية

تاريخ التوليد: ${queue.generated_at}

| المقياس | العدد |
| --- | --- |
| سجلات نشطة | ${queue.totals.active} |
| مجموعات غير متجانسة | ${queue.totals.heterogeneous} |
| مجموعات بها نص متطابق | ${queue.totals.duplicates} |
| مرشحات تغطية | ${queue.totals.candidates} |
| معتمد من المصدر (يحتاج تأكيد ضابط) | ${queue.totals.approved_source} |
| يحتاج مراجعة | ${queue.totals.needs_review} |

## التغطية

- المصادر البشرية: ${queue.coverage.source_surahs}/114.
- مرشحات آلية في: ${queue.coverage.candidate_surahs.join("، ")}.
- بلا متشابه لفظي: ${queue.coverage.no_lexical_match.join("، ")}.

${queue.coverage.note}

## العمل حسب السورة

| السورة | غير متجانسة | نص متطابق | معتمد | يحتاج مراجعة |
| --- | --- | --- | --- | --- |
${rows}

## طريقة الاستخدام

1. \`npm run review:mutashabihat\`
2. رشّح «غير متجانسة فقط» أو «بها نص متطابق».
3. لكل مجموعة: راجع، فكّك، أكّد التكرار، اكتب ضابط الحفظ، ثم اعتمد.
4. التصدير يكتب \`approved-human.json\`.

الملف التفصيلي: \`queue.json\`.
`;
writeFileSync(join(OUT, "queue.md"), md);

console.log(
  JSON.stringify(
    {
      heterogeneous: queue.totals.heterogeneous,
      duplicates: queue.totals.duplicates,
      splitGroups: queue.heterogeneous.reduce((sum, item) => sum + item.groups.length, 0),
      splitExcluded: queue.heterogeneous.reduce((sum, item) => sum + item.excluded.length, 0),
      candidates: queue.totals.candidates,
      output: join(OUT, "queue.json"),
    },
    null,
    2,
  ),
);
