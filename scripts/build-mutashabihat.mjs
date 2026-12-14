#!/usr/bin/env node
/**
 * يبني موسوعة متشابهات القرآن من مصادر عامة موثّقة:
 *   1. Quranpedia “similar” (نظائر كل آية + ضابط الحفظ) — رخصة تسمح بالاستخدام داخل التطبيقات.
 *   2. srmdn/quran-mutashabihat (تصنيف ومراجعة بشرية، CC BY 4.0).
 *   3. نص مصحف حفص من Quranpedia (مطابقة نصية لكل موضع).
 *   4. موضوعات القرآن من Quranpedia (تصنيف موضوعي مستقل).
 *
 * القواعد:
 *  - لا يُنشأ متشابه من الذكاء الاصطناعي، ولا يُخترع نص.
 *  - كل موضع يُطابَق مع نص حفص المعتمد؛ السجل بلا نص = «غير مكتمل».
 *  - التكرار الحقيقي في مواضع مختلفة يبقى سجلًا مستقلًا.
 *  - السجل المكرر (نفس المواضع) يُدمج مرة واحدة.
 *
 * التشغيل: node scripts/build-mutashabihat.mjs
 */
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SOURCES = resolve(ROOT, "data/mutashabihat/sources");
const OUT = resolve(ROOT, "data/mutashabihat");
mkdirSync(OUT, { recursive: true });

const readGz = (file) => JSON.parse(gunzipSync(readFileSync(resolve(SOURCES, file))).toString("utf8"));
const readJson = (file) => JSON.parse(readFileSync(resolve(SOURCES, file), "utf8"));

/* ---------------- النص والتطبيع ---------------- */

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08E1\u08E3-\u08FF]/g;
const TATWEEL = /\u0640/g;

function normalizeWord(word) {
  return word
    .replace(DIACRITICS, "")
    .replace(TATWEEL, "")
    .replace(/[أإآٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/ؤ/g, "و")
    .replace(/ئ/g, "ي")
    .replace(/ء/g, "")
    .replace(/[^\u0621-\u064A]/g, "")
    .trim();
}

function words(text) {
  return (text || "")
    .split(/\s+/)
    .map((word) => ({ raw: word, norm: normalizeWord(word) }))
    .filter((word) => word.norm.length > 0);
}

/** أطول مقطع متصل مشترك بين نصين (بعد التطبيع). */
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
      } else {
        prev[j] = 0;
      }
      diagonal = saved;
    }
  }
  return best;
}

const PROPHETS = [
  "ادم", "نوح", "ابراهيم", "موسي", "عيسي", "محمد", "يوسف", "يونس", "داود", "سليمان",
  "هارون", "يعقوب", "اسحاق", "اسماعيل", "زكريا", "يحيي", "ايوب", "صالح", "هود", "شعيب",
  "لوط", "الياس", "اليسع", "ادريس", "ذو الكفل",
];

function mentionsProphet(items) {
  const set = new Set(items.map((word) => word.norm));
  return PROPHETS.some((name) => {
    const parts = name.split(" ");
    return parts.every((part) => set.has(part));
  });
}

/* ---------------- المصادر ---------------- */

const hafs = readGz("hafs.json.gz");
const similar = readGz("similar.json.gz");
const topics = readGz("topics.json.gz");
const srmdn = readJson("srmdn-pairs.json");

const surahNames = new Map();
const ayahText = new Map();
for (const surah of hafs.data.surahs) {
  surahNames.set(Number(surah.id), surah.name);
  for (const ayah of surah.ayahs) {
    ayahText.set(`${Number(surah.id)}:${Number(ayah.number)}`, ayah.text);
  }
}

const srmdnByPair = new Map();
for (const pair of srmdn) {
  const [s1, a1] = pair.ayah1.split(":").map(Number);
  const [s2, a2] = pair.ayah2.split(":").map(Number);
  const key = `${s1}:${a1}|${s2}:${a2}`;
  srmdnByPair.set(key, pair);
}
const srmdnKeyFor = (refs) => {
  for (let i = 0; i < refs.length; i += 1) {
    for (let j = i + 1; j < refs.length; j += 1) {
      const a = refs[i];
      const b = refs[j];
      const key = `${a.s}:${a.a}|${b.s}:${b.a}`;
      if (srmdnByPair.has(key)) return srmdnByPair.get(key);
    }
  }
  return null;
};

/* ---------------- بناء سجلات المتشابهات اللفظية ---------------- */

const merged = new Map();
let rawGroups = 0;
let droppedPositions = 0;

for (const entry of similar.data) {
  const s = Number(entry.surah);
  const a = Number(entry.ayah);
  for (const group of entry.similar || []) {
    rawGroups += 1;
    const refs = [];
    const seen = new Set();
    const add = (surah, ayah) => {
      const key = `${surah}:${ayah}`;
      if (!ayahText.has(key) || seen.has(key)) return;
      seen.add(key);
      refs.push({ s: surah, a: ayah });
    };
    add(s, a);
    for (const item of group.ayahs || []) {
      add(Number(item?.info?.surah_id), Number(item?.info?.number));
    }
    if (refs.length < 2) {
      droppedPositions += 1;
      continue;
    }
    refs.sort((x, y) => x.s - y.s || x.a - y.a);
    const key = refs.map((ref) => `${ref.s}:${ref.a}`).join("|");
    const note = String(group.notes || "").trim();
    const existing = merged.get(key);
    if (existing) {
      if (note && !existing.notes.includes(note)) existing.notes.push(note);
      existing.hits += 1;
    } else {
      merged.set(key, { refs, notes: note ? [note] : [], hits: 1 });
    }
  }
}

/* إكمال من أزواج srmdn المراجعة بشرًا (CC BY 4.0): ما لم تغطه مجموعات Quranpedia. */
const coveredPairs = new Set();
for (const entry of merged.values()) {
  for (let i = 0; i < entry.refs.length; i += 1) {
    for (let j = i + 1; j < entry.refs.length; j += 1) {
      const a = entry.refs[i];
      const b = entry.refs[j];
      coveredPairs.add(`${a.s}:${a.a}|${b.s}:${b.a}`);
    }
  }
}

let supplemented = 0;
for (const pair of srmdn) {
  if (pair.status === "dropped") continue;
  const [s1, a1] = pair.ayah1.split(":").map(Number);
  const [s2, a2] = pair.ayah2.split(":").map(Number);
  const first = { s: s1, a: a1 };
  const second = { s: s2, a: a2 };
  if (!ayahText.has(`${s1}:${a1}`) || !ayahText.has(`${s2}:${a2}`)) continue;
  const refs = [first, second].sort((x, y) => x.s - y.s || x.a - y.a);
  const pairKey = `${refs[0].s}:${refs[0].a}|${refs[1].s}:${refs[1].a}`;
  if (coveredPairs.has(pairKey)) continue;
  coveredPairs.add(pairKey);
  supplemented += 1;
  merged.set(pairKey, {
    refs,
    notes: pair.note ? [pair.note] : [],
    hits: 1,
    source: "srmdn",
  });
}

/* إكمال ثالث: متشابهات محفوظة بشريًا من Waqar144 (CC0)، أرقامها مطلقة. */
const absToRef = [];
for (const surah of [...hafs.data.surahs].sort((a, b) => Number(a.id) - Number(b.id))) {
  for (const ayah of [...surah.ayahs].sort((a, b) => Number(a.number) - Number(b.number))) {
    absToRef.push({ s: Number(surah.id), a: Number(ayah.number) });
  }
}
const refOfAbs = (abs) => {
  const value = Number(abs);
  if (!Number.isFinite(value) || value < 1 || value > absToRef.length) return null;
  return absToRef[value - 1];
};

let waqarAdded = 0;
const waqar = readJson("waqar-pairs.json");
for (const entries of Object.values(waqar)) {
  for (const entry of entries) {
    const refs = [];
    const pushRefs = (value) => {
      const list = Array.isArray(value) ? value : [value];
      for (const item of list) {
        const ref = refOfAbs(item);
        if (ref && ayahText.has(`${ref.s}:${ref.a}`)) refs.push(ref);
      }
    };
    pushRefs(entry?.src?.ayah);
    for (const other of entry?.muts || []) pushRefs(other?.ayah);
    const unique = [...new Map(refs.map((ref) => [`${ref.s}:${ref.a}`, ref])).values()]
      .sort((x, y) => x.s - y.s || x.a - y.a);
    if (unique.length < 2) continue;
    let known = false;
    for (let i = 0; i < unique.length && !known; i += 1) {
      for (let j = i + 1; j < unique.length && !known; j += 1) {
        if (coveredPairs.has(`${unique[i].s}:${unique[i].a}|${unique[j].s}:${unique[j].a}`)) known = true;
      }
    }
    if (known) continue;
    for (let i = 0; i < unique.length; i += 1) {
      for (let j = i + 1; j < unique.length; j += 1) {
        coveredPairs.add(`${unique[i].s}:${unique[i].a}|${unique[j].s}:${unique[j].a}`);
      }
    }
    waqarAdded += 1;
    merged.set(unique.map((ref) => `${ref.s}:${ref.a}`).join("|"), {
      refs: unique,
      notes: ["مجموعة محفوظة بشرًا (Waqar144، CC0)"],
      hits: 1,
      source: "waqar144",
    });
  }
}

function buildRecord(record, index) {
  const { refs, notes, hits } = record;
  const positions = refs.map((ref) => {
    const text = ayahText.get(`${ref.s}:${ref.a}`) || "";
    return {
      surah: ref.s,
      ayah: ref.a,
      surah_name: surahNames.get(ref.s) || `سورة ${ref.s}`,
      ref: `${ref.s}:${ref.a}`,
      text,
      words: words(text),
    };
  });

  const verified = positions.every((position) => position.text.length > 0);
  const base = positions[0].words;
  let shared = { length: 0, startA: 0, startB: 0 };
  let partner = positions[1];
  for (const position of positions.slice(1)) {
    const run = longestRun(base, position.words);
    if (run.length > shared.length) {
      shared = run;
      partner = position;
    }
  }

  /* تشابه الأطراف: بادئة مشتركة ونهاية مشتركة تُحسبان مستقلتين عن أطول مقطع. */
  const prefix = positions.reduce((length, position) => {
    let count = 0;
    while (count < length && count < base.length && count < position.words.length
      && base[count].norm === position.words[count].norm) count += 1;
    return count;
  }, base.length);
  const suffix = positions.reduce((length, position) => {
    let count = 0;
    const own = position.words;
    while (count < length && count < base.length && count < own.length
      && base[base.length - 1 - count].norm === own[own.length - 1 - count].norm) count += 1;
    return count;
  }, base.length);
  const sameSurah = new Set(positions.map((position) => position.surah)).size === 1;
  const startsAtStart = prefix >= 2;
  const endsAtEnd = suffix >= 2;
  const firstAyah = positions.some((position) => position.ayah === 1);
  const prophet = positions.every((position) => mentionsProphet(position.words));

  let type = "متشابهات لفظية";
  if (shared.length === 0) type = "تشابه معنوي (بلا مقطع لفظي مشترك)";
  else if (firstAyah) type = "أوائل السور";
  else if (startsAtStart) type = "متشابهات بدايات الآيات";
  else if (endsAtEnd) type = "متشابهات خواتيم الآيات";
  else if (shared.length >= 3) type = "تكرار العبارات والمقاطع";

  const subtype = prophet ? "قصص الأنبياء" : startsAtStart && endsAtEnd ? "تطابق الأطراف" : "";
  const sharedRaw = base.slice(shared.startA, shared.startA + shared.length).map((word) => word.raw);
  const sharedNorm = base.slice(shared.startA, shared.startA + shared.length).map((word) => word.norm);

  const maxLength = Math.max(...positions.map((position) => position.words.length), 1);
  const ratio = shared.length / maxLength;
  let difficulty = 1 + Math.round(ratio * 3) + (sameSurah ? 0 : 1) + (shared.length >= 4 ? 1 : 0);
  difficulty = Math.max(1, Math.min(5, difficulty));

  const differences = positions.map((position, positionIndex) => {
    if (positionIndex === 0) return { ref: position.ref, words: [] };
    const sharedSet = new Set(sharedNorm);
    const ownSet = new Set(base.map((word) => word.norm));
    const extra = position.words
      .map((word, wordIndex) => ({ ...word, wordIndex }))
      .filter((word) => !sharedSet.has(word.norm) || !ownSet.has(word.norm));
    return {
      ref: position.ref,
      words: [...new Set(extra.map((word) => word.raw))].slice(0, 24),
    };
  });

  const review = srmdnKeyFor(refs);
  const notesText = notes.join(" / ");
  const status = !verified
    ? "غير مكتمل"
    : review?.status === "curated"
      ? "مراجع"
                : review?.status === "dropped"
            ? "مستبعد (مرشح خطأ)"
            : record.source === "waqar144"
              ? "للمراجعة"
              : "للمراجعة";
  const confidence = status === "مراجع" ? "عالية" : status === "للمراجعة" ? "متوسطة" : "منخفضة";

  const sources = [record.source === "waqar144" ? "waqar144:pairs" : record.source === "srmdn" ? "srmdn:pairs" : "quranpedia:similar"];
  if (review && !sources.includes("srmdn:pairs")) sources.push("srmdn:pairs");

  return {
    id: `mut-lafzi-${String(index + 1).padStart(5, "0")}`,
    classification: type.startsWith("تشابه معنوي") ? "موضوعي" : "لفظي",
    type,
    subtype: subtype || null,
    scope: sameSurah ? "داخل السورة" : "بين السور",
    surahs: [...new Set(positions.map((position) => position.surah))],
    ayah_refs: positions.map((position) => position.ref),
    positions: positions.map((position) => ({
      surah: position.surah,
      ayah: position.ayah,
      surah_name: position.surah_name,
      ref: position.ref,
      text: position.text,
    })),
    shared_phrase: sharedRaw.join(" "),
    shared_words: shared.length,
    differences,
    note: notesText,
    guard: Boolean(notesText),
    review_note: review?.note || "",
    source_category: review?.category || "",
    difficulty,
    status,
    confidence,
    sources,
    source_hits: hits,
  };
}

const records = [...merged.values()]
  .sort((x, y) => x.refs[0].s - y.refs[0].s || x.refs[0].a - y.refs[0].a)
  .map(buildRecord);

/* ---------------- التصنيف الموضوعي المستقل ---------------- */

const topicRecords = [];
const seenTopics = new Set();
for (const entry of topics.data) {
  for (const topic of entry.topics || []) {
    const refs = String(topic.related_ayahs || "")
      .split(",")
      .map((ref) => ref.trim())
      .filter(Boolean)
      .map((ref) => {
        const [s, a] = ref.split(":").map(Number);
        return { s, a };
      })
      .filter((ref) => Number.isFinite(ref.s) && Number.isFinite(ref.a) && ayahText.has(`${ref.s}:${ref.a}`));
    const unique = [...new Map(refs.map((ref) => [`${ref.s}:${ref.a}`, ref])).values()]
      .sort((x, y) => x.s - y.s || x.a - y.a);
    if (unique.length < 2 || unique.length > 12) continue;
    const key = `${topic.id}:${unique.map((ref) => `${ref.s}:${ref.a}`).join("|")}`;
    if (seenTopics.has(key)) continue;
    seenTopics.add(key);
    const positions = unique.map((ref) => ({
      surah: ref.s,
      ayah: ref.a,
      surah_name: surahNames.get(ref.s) || `سورة ${ref.s}`,
      ref: `${ref.s}:${ref.a}`,
      text: ayahText.get(`${ref.s}:${ref.a}`),
    }));
    topicRecords.push({
      id: `mut-mawdui-${String(topicRecords.length + 1).padStart(5, "0")}`,
      classification: "موضوعي",
      type: "متشابهات موضوعية",
      subtype: topic.parent?.name || null,
      scope: new Set(positions.map((position) => position.surah)).size === 1 ? "داخل السورة" : "بين السور",
      surahs: [...new Set(positions.map((position) => position.surah))],
      ayah_refs: positions.map((position) => position.ref),
      positions,
      topic: topic.name,
      topic_parent: topic.parent?.name || null,
      shared_phrase: "",
      shared_words: 0,
      differences: [],
      note: `موضوع مشترك: ${topic.name}`,
      difficulty: 3,
      status: "للمراجعة",
      confidence: "متوسطة",
      sources: ["quranpedia:topics"],
    });
  }
}

/* ---------------- التقارير ---------------- */

const countBy = (items, key) => items.reduce((acc, item) => {
  const value = item[key] || "(غير محدد)";
  acc[value] = (acc[value] || 0) + 1;
  return acc;
}, {});

const coverage = new Map();
for (let surah = 1; surah <= 114; surah += 1) coverage.set(surah, 0);
for (const record of records) {
  for (const surah of record.surahs) coverage.set(surah, (coverage.get(surah) || 0) + 1);
}
const uncovered = [...coverage.entries()].filter(([, count]) => count === 0).map(([surah]) => surah);
const coverageRows = [...coverage.entries()].sort((a, b) => a[0] - b[0]);
const thematicSurahs = new Set();
for (const record of topicRecords) for (const surah of record.surahs) thematicSurahs.add(surah);
const unionCovered = new Set(coverageRows.filter(([, count]) => count > 0).map(([surah]) => surah));
for (const surah of thematicSurahs) unionCovered.add(surah);

const stats = {
  generated_at: new Date().toISOString(),
  lexical_records: records.length,
  thematic_records: topicRecords.length,
  raw_groups: rawGroups,
  supplemented,
  waqar_added: waqarAdded,
  duplicate_relations_merged: rawGroups + supplemented + waqarAdded - records.length - droppedPositions,
  dropped_groups: droppedPositions,
  reviewed: records.filter((record) => record.status === "مراجع").length,
  for_review: records.filter((record) => record.status === "للمراجعة").length,
  incomplete: records.filter((record) => record.status === "غير مكتمل").length,
  excluded: records.filter((record) => record.status.startsWith("مستبعد")).length,
  text_verified: records.filter((record) => record.positions.every((position) => position.text)).length,
  covered_surahs: 114 - uncovered.length,
  thematic_covered_surahs: thematicSurahs.size,
  union_covered_surahs: unionCovered.size,
  uncovered_surahs: uncovered,
  by_classification: countBy(records, "classification"),
  by_type: countBy(records, "type"),
  by_scope: countBy(records, "scope"),
  by_difficulty: countBy(records, "difficulty"),
  by_status: countBy(records, "status"),
};

writeFileSync(resolve(OUT, "mutashabihat.json"), JSON.stringify(records, null, 0));
writeFileSync(resolve(OUT, "mutashabihat-thematic.json"), JSON.stringify(topicRecords, null, 0));

/* CSV: أعمدة مسطحة صالحة للاستيراد إلى Supabase. */
function csvCell(value) {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
}

const COLUMNS = [
  "id", "classification", "type", "subtype", "scope", "surahs", "ayah_refs", "positions",
  "shared_phrase", "shared_words", "differences", "note", "guard", "difficulty", "status", "confidence", "sources",
];
const toCsv = (rows) => [
  COLUMNS.join(","),
  ...rows.map((row) => COLUMNS.map((column) => csvCell(row[column])).join(",")),
].join("\n");
writeFileSync(resolve(OUT, "mutashabihat.csv"), toCsv(records));
writeFileSync(resolve(OUT, "mutashabihat-thematic.csv"), toCsv(topicRecords));

const md = `# تقرير موسوعة متشابهات القرآن — ثمار

تاريخ التوليد: ${stats.generated_at}

## المصادر

| المصدر | الاستخدام | الرخصة |
| --- | --- | --- |
| Quranpedia — similar (نظائر كل آية + ضابط الحفظ) | المواضع والضوابط | استخدام داخل التطبيقات مجاني؛ إعادة النشر مع ذكر «الموسوعة القرآنية quranpedia.net» ورقم الإصدار |
| Quranpedia — mushafs-1 (حفص) | النص المعتمد لكل آية | نفس الرخصة |
| Quranpedia — topics | التصنيف الموضوعي المستقل | نفس الرخصة |
| srmdn/quran-mutashabihat | التصنيف والمراجعة البشرية | CC BY 4.0 (يلزم الإسناد) |

## الأرقام

| المقياس | العدد |
| --- | --- |
| سجلات المتشابهات اللفظية | ${stats.lexical_records} |
| سجلات المتشابهات الموضوعية | ${stats.thematic_records} |
| مجموعات خام من المصدر | ${stats.raw_groups} |
| أزواج مكملة من srmdn | ${stats.supplemented} |
| أزواج مكملة من Waqar144 | ${stats.waqar_added} |
| علاقات مكررة دُمجت | ${stats.duplicate_relations_merged} |
| مجموعات بلا موضعين صالحين | ${stats.dropped_groups} |
| مواضع مطابقة لنص حفص | ${stats.text_verified} |
| سور مغطاة (لفظي) | ${stats.covered_surahs}/114 |
| سور مغطاة (موضوعي) | ${stats.thematic_covered_surahs}/114 |
| إجمالي التغطية (النوعان) | ${stats.union_covered_surahs}/114 |
| سجلات مراجعة | ${stats.reviewed} |
| سجلات تحتاج مراجعة | ${stats.for_review} |
| سجلات غير مكتملة | ${stats.incomplete} |
| سجلات مستبعدة (مرشح خطأ) | ${stats.excluded} |

## التوزيع حسب التصنيف

${Object.entries(stats.by_classification).map(([key, value]) => `- ${key}: ${value}`).join("\n")}

## التوزيع حسب النوع

${Object.entries(stats.by_type).map(([key, value]) => `- ${key}: ${value}`).join("\n")}

## التوزيع حسب النطاق

${Object.entries(stats.by_scope).map(([key, value]) => `- ${key}: ${value}`).join("\n")}

## التوزيع حسب درجة الصعوبة

${Object.entries(stats.by_difficulty).sort((a, b) => Number(a[0]) - Number(b[0])).map(([key, value]) => `- ${key}: ${value}`).join("\n")}

## تغطية السور

${uncovered.length ? `سور بلا متشابهات لفظية مسجّلة في المصادر: ${uncovered.map((surah) => `${surah} (${surahNames.get(surah) || ""})`).join("، ")}. هذه سور قصيرة لم ترد لها نظائر في المصادر المستخدمة، ولم تُخترع لها سجلات.` : "كل السور الـ114 مغطاة."}

| السورة | السجلات |
| --- | --- |
${coverageRows.map(([surah, count]) => `| ${surah} — ${surahNames.get(surah) || ""} | ${count} |`).join("\n")}

## طريقة العمل والضمانات

1. كل موضع يُربط بنص الآية كاملًا من مصحف حفص، ويُرفض ما لا يوجد له نص.
2. لا تُضاف أي علاقة من الذكاء الاصطناعي؛ العلاقات كلها من مصادر بشرية منشورة.
3. السجل المكرر (نفس المواضع) يُدمج مرة واحدة، والتكرار الحقيقي في مواضع مختلفة يبقى سجلًا مستقلًا.
4. «وجه الاختلاف» محسوب آليًا بمقارنة كلمات كل موضع بالمقطع المشترك، و«ضابط الحفظ» منقول من المصدر.
5. درجة الصعوبة مشتقة من نسبة التشابه وطول المقطع والنطاق، وهي للترتيب لا للحكم الشرعي.
6. السجلات التي راجعها فريق srmdn بشرًا موسومة «مراجع»، والباقي «للمراجعة».

## الملفات

- \`mutashabihat.json\`: سجلات لفظية (مصفوفة جاهزة للاستيراد).
- \`mutashabihat.csv\`: نفس السجلات بصيغة CSV.
- \`mutashabihat-thematic.json\` و\`mutashabihat-thematic.csv\`: التصنيف الموضوعي المستقل.
`;

writeFileSync(resolve(OUT, "report.md"), md);

console.log(JSON.stringify({
  lexical: records.length,
  thematic: topicRecords.length,
  reviewed: stats.reviewed,
  forReview: stats.for_review,
  incomplete: stats.incomplete,
  coveredSurahs: stats.covered_surahs,
  uncovered,
}, null, 2));
