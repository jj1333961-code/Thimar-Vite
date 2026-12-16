#!/usr/bin/env node
/**
 * المرحلة الرابعة: توليد أسئلة المستوى المحترف من السجلات المؤكدة آليًا.
 *
 * الأنواع السبعة:
 *   diff / complete / position / word / cross / order / guard
 *
 * كل سؤال يُفحص مقابل النص قبل الحفظ. لا يدخل سؤال من سجل موضوعي.
 *
 * التشغيل: node scripts/mutashabihat/build-questions.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTO_DIR,
  INDEX_FILE,
  STOP,
  align,
  findRun,
  normalizeTokens,
  normalizeWord,
  words,
} from "./lib.mjs";

const TARGET = 3600;
const PER_SURAH = 70;
const PER_KIND = 900;

const index = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
const lexical = JSON.parse(readFileSync(join(AUTO_DIR, "lexical-groups.json"), "utf8"));
const byRef = new Map(index.ayahs.map((ayah) => [ayah.ref, ayah]));
const rawTokens = new Map(index.ayahs.map((ayah) => [ayah.ref, words(ayah.text)]));
const normTokens = new Map(index.ayahs.map((ayah) => [ayah.ref, ayah.tokens]));

const allTexts = index.ayahs;
const textPool = new Map();
for (const ayah of allTexts) {
  const bucket = Math.min(60, Math.floor(ayah.words / 4));
  if (!textPool.has(bucket)) textPool.set(bucket, []);
  textPool.get(bucket).push(ayah);
}
const wordPool = [];
const wordSeen = new Set();
for (const ayah of allTexts) {
  for (const raw of rawTokens.get(ayah.ref)) {
    const norm = normalizeWord(raw);
    if (norm.length < 3 || STOP.has(norm) || wordSeen.has(norm)) continue;
    wordSeen.add(norm);
    wordPool.push(raw);
  }
}

function hashSeed(value) {
  let hash = 2166136261;
  for (let i = 0; i < value.length; i += 1) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}
function rngOf(seed) {
  let value = seed || 1;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffled(list, rng) {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
function short(text, count = 10) {
  return words(text).slice(0, count).join(" ");
}
function surahOnly(name) {
  return String(name ?? "").replace(/^سورة\s+/, "");
}
function excerpt(raw, span, length, before = 4, after = 4) {
  if (span < 0) return short(raw.join(" "), 12);
  const start = Math.max(0, span - before);
  const end = Math.min(raw.length, span + length + after);
  return `${start > 0 ? "… " : ""}${raw.slice(start, end).join(" ")}${end < raw.length ? " …" : ""}`;
}
function same(a, b) {
  return normalizeTokens(words(a)).join(" ") === normalizeTokens(words(b)).join(" ");
}
function uniqueByNorm(list) {
  const seen = new Set();
  const out = [];
  for (const value of list) {
    const key = normalizeTokens(words(value)).join(" ");
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push(value);
  }
  return out;
}
function wordDistractors(answer, count, rng) {
  const target = normalizeWord(answer);
  const picked = [];
  const used = new Set([target]);
  for (const raw of shuffled(wordPool, rng)) {
    const norm = normalizeWord(raw);
    if (used.has(norm)) continue;
    if (Math.abs(norm.length - target.length) > 3) continue;
    used.add(norm);
    picked.push(raw);
    if (picked.length >= count) break;
  }
  return picked;
}
/**
 * هل تحوي الآية المقطع أو قريبًا منه (كلمة واحدة مختلفة)؟
 * الخيار القريب يُضعف السؤال لأنه يصلح إجابة ثانية في نظر القارئ.
 */
function containsPhraseLike(tokens, phrase) {
  if (!phrase?.length) return false;
  if (findRun(tokens, phrase) >= 0) return true;
  if (phrase.length < 2) return false;
  for (let at = 0; at + phrase.length <= tokens.length; at += 1) {
    let misses = 0;
    for (let k = 0; k < phrase.length; k += 1) {
      if (tokens[at + k] !== phrase[k]) misses += 1;
      if (misses > 1) break;
    }
    if (misses <= 1) return true;
  }
  return false;
}
function textDistractors(answer, count, rng, avoidPhrase) {
  const target = normalizeTokens(words(answer)).join(" ");
  const answerWords = words(answer).length;
  const picked = [];
  const used = new Set([target]);
  const buckets = [...textPool.keys()].sort(
    (a, b) => Math.abs(a - Math.floor(answerWords / 4)) - Math.abs(b - Math.floor(answerWords / 4)),
  );
  for (const bucket of buckets) {
    for (const ayah of shuffled(textPool.get(bucket), rng)) {
      if (used.has(ayah.tokens.join(" "))) continue;
      if (avoidPhrase?.length && containsPhraseLike(normTokens.get(ayah.ref) ?? ayah.tokens, avoidPhrase)) continue;
      used.add(ayah.tokens.join(" "));
      picked.push(ayah.text);
      if (picked.length >= count) return picked;
    }
  }
  return picked;
}
function choice(spec) {
  const options = uniqueByNorm(spec.options);
  /* أربعة خيارات على الأقل: ثلاثة تجعل التخمين سهلًا. */
  if (options.length < 4) return null;
  if (!options.some((option) => same(option, spec.answer))) return null;
  return { ...spec, a: spec.answer, o: options };
}

const questions = [];
const stats = { candidates: 0, rejected: 0, reasons: {}, duplicates: 0 };
const reject = (reason) => {
  stats.rejected += 1;
  stats.reasons[reason] = (stats.reasons[reason] ?? 0) + 1;
};
const seen = new Set();
/* سؤالان بالجواب والخيارات نفسها سؤال واحد مكرر، ولو اختلف المرجع. */
const seenContent = new Set();
const perSurah = new Map();

let serial = 0;
function add(record, kind, t, payload, surah) {
  serial += 1;
  const id = `b${payload.surah}-${payload.ayah}-mq${String(serial).padStart(5, "0")}`;
  const item = {
    id,
    t,
    l: 3,
    q: payload.q,
    o: payload.o ?? [],
    a: payload.a,
    r: payload.r,
    w: payload.w,
    k: 1,
    h: 1,
    mutashabih_id: record.id,
    confidence: record.confidence,
    confidence_class: record.confidence_class,
    pattern: record.pattern,
    kind,
  };
  const key = `${item.t}|${normalizeTokens(words(item.q)).join(" ")}|${normalizeTokens(words(item.a)).join(" ")}`;
  if (seen.has(key)) {
    stats.duplicates += 1;
    return;
  }
  seen.add(key);
  if (item.t === "mcq" && (kind === "cross" || kind === "position")) {
    const contentKey = [
      normalizeTokens(words(item.a)).join(" "),
      ...item.o.map((option) => normalizeTokens(words(option)).join(" ")).sort(),
    ].join("|");
    if (seenContent.has(contentKey)) {
      stats.duplicates += 1;
      return;
    }
    seenContent.add(contentKey);
  }
  questions.push(item);
  stats.candidates += 1;
  perSurah.set(surah, (perSurah.get(surah) ?? 0) + 1);
}

for (const record of lexical.items) {
  const positions = record.positions.filter((position) => byRef.has(position.ref));
  if (positions.length < 2) continue;
  const p0 = positions[0];
  const p1 = positions[1];
  const ayah0 = byRef.get(p0.ref);
  const ayah1 = byRef.get(p1.ref);
  const raw0 = rawTokens.get(p0.ref);
  const raw1 = rawTokens.get(p1.ref);
  const norm0 = normTokens.get(p0.ref);
  const norm1 = normTokens.get(p1.ref);
  if (raw0.length !== norm0.length || raw1.length !== norm1.length) continue;
  const rng = rngOf(hashSeed(record.id));
  /* المقطع نفسه بصيغة موحدة، سواء جاء من shared_norm أو shared_phrase. */
  const phrase = normalizeTokens(words(record.shared_norm ?? record.shared_phrase ?? ""));
  const sharedRaw = p0.span >= 0 ? raw0.slice(p0.span, p0.span + record.shared_words) : [];
  const ref0 = `${ayah0.surah} · الآية ${ayah0.a}`;
  const ref1 = `${ayah1.surah} · الآية ${ayah1.a}`;

  /* 1) اكتشف الاختلاف: كلمة ملاصقة للمقطع المشترك، لا فرق بعيد عنه. */
  {
    const at0 = findRun(norm0, phrase);
    const at1 = findRun(norm1, phrase);
    if (phrase.length && at0 >= 0 && at1 >= 0) {
      let direction = null;
      let word0 = null;
      let word1 = null;
      if (at0 > 0 && at1 > 0 && norm0[at0 - 1] !== norm1[at1 - 1]) {
        direction = "تسبق";
        word0 = raw0[at0 - 1];
        word1 = raw1[at1 - 1];
      } else if (
        at0 + phrase.length < norm0.length &&
        at1 + phrase.length < norm1.length &&
        norm0[at0 + phrase.length] !== norm1[at1 + phrase.length]
      ) {
        direction = "تلي";
        word0 = raw0[at0 + phrase.length];
        word1 = raw1[at1 + phrase.length];
      }
      if (direction && word0 && word1) {
        const made = choice({
          q: `الموضعان ${p0.ref} و${p1.ref} متشابهان في المقطع «${record.shared_phrase}». في ${p1.ref}، ما الكلمة التي ${direction} المقطع؟`,
          answer: word1,
          options: [word1, word0, ...wordDistractors(word1, 2, rng)],
          r: ref1,
          surah: ayah1.s,
          ayah: ayah1.a,
        });
        if (made) add(record, "diff", "mcq", made, ayah1.s);
        else reject("خيارات الاختلاف غير صالحة");
      }
    }
  }

  /* 2) أكمل الآية */
  if (raw1.length >= 6) {
    const cut = Math.max(2, Math.min(raw1.length - 2, Math.floor(raw1.length * 0.62)));
    const prefix = raw1.slice(0, cut).join(" ");
    const tail = raw1.slice(cut).join(" ");
    const options = [tail, ...textDistractors(tail, 3, rng, phrase).map((text) => words(text).slice(-words(tail).length).join(" "))];
    const made = choice({
      q: `أكمل الآية من سورة ${surahOnly(ayah1.surah)}:\n«${prefix} …»`,
      answer: tail,
      options,
      r: ref1,
      surah: ayah1.s,
      ayah: ayah1.a,
    });
    if (made && normalizeTokens(words(`${prefix} ${tail}`)).join(" ") === norm1.join(" ")) {
      add(record, "complete", "complete", made, ayah1.s);
    } else reject("إكمال الآية غير مطابق");
  }

  /* 3) اختر الموضع الصحيح (آية مشابهة) */
  {
    const anchor = excerpt(raw0, p0.span, record.shared_words);
    const options = [ayah1.text, ...textDistractors(ayah1.text, 3, rng, phrase)];
    const made = choice({
      q: `أي آية تشابه هذه الآية في المقطع «${record.shared_phrase}»؟\n«${anchor}»`,
      answer: ayah1.text,
      options,
      r: ref1,
      surah: ayah1.s,
      ayah: ayah1.a,
    });
    if (made) add(record, "position", "mcq", made, ayah1.s);
    else reject("خيارات الموضع غير صالحة");
  }

  /* 4) اختر الكلمة الصحيحة (فراغ) */
  if (raw1.length >= 5) {
    const at = 2 + Math.floor(rng() * (raw1.length - 4));
    const answer = raw1[at];
    const norm = normalizeWord(answer);
    if (answer && norm.length >= 3 && !STOP.has(norm)) {
      const before = raw1.slice(Math.max(0, at - 3), at).join(" ");
      const after = raw1.slice(at + 1, at + 4).join(" ");
      const made = choice({
        q: `أكمل الكلمة الناقصة في الآية من سورة ${surahOnly(ayah1.surah)}:\n«${before} __ ${after}»`,
        answer,
        options: [answer, ...wordDistractors(answer, 3, rng)],
        r: ref1,
        surah: ayah1.s,
        ayah: ayah1.a,
      });
      if (made) add(record, "word", "mcq", made, ayah1.s);
      else reject("خيارات الكلمة غير صالحة");
    }
  }

  /* 5) المتشابهات بين السور */
  if (ayah0.s !== ayah1.s && byRef.has(p1.ref)) {
    const surahB = index.surahs.find((surah) => surah.n === ayah1.s);
    if (surahB && surahB.ayahs >= 4) {
      const anchor = excerpt(raw0, p0.span, record.shared_words);
      const sameSurah = allTexts.filter(
        (ayah) => ayah.s === ayah1.s && ayah.ref !== ayah1.ref && !containsPhraseLike(normTokens.get(ayah.ref) ?? ayah.tokens, phrase),
      );
      const made = choice({
        q: `هذه الآية من سورة ${surahOnly(ayah0.surah)} (${p0.ref}):\n«${anchor}»\nأي آية من سورة ${surahOnly(ayah1.surah)} تشابهها في المقطع «${record.shared_phrase}»؟`,
        answer: ayah1.text,
        options: [ayah1.text, ...shuffled(sameSurah, rng).slice(0, 3).map((ayah) => ayah.text)],
        r: ref1,
        surah: ayah1.s,
        ayah: ayah1.a,
      });
      if (made) add(record, "cross", "mcq", made, ayah1.s);
      else reject("خيارات بين السور غير صالحة");
    }
  }

  /* 6) ترتيب الكلمات */
  {
    const source = sharedRaw.length >= 4 ? sharedRaw : raw0.slice(0, Math.min(7, raw0.length));
    if (source.length >= 3 && source.length <= 9) {
      const answer = source.join(" ");
      let order = shuffled(source, rng);
      if (order.join(" ") === answer) order = [...source].reverse();
      if (order.join(" ") !== answer) {
        add(record, "order", "order", {
          q: `رتّب الكلمات لتكوين المقطع المشترك من ${ref0}.`,
          a: answer,
          o: [],
          w: order,
          r: ref0,
          surah: ayah0.s,
          ayah: ayah0.a,
        }, ayah0.s);
      }
    }
  }

  /* 7) ضابط الحفظ: الكلمة التي تسبق المقطع أو تليه */
  {
    const at = p0.span;
    const hasBefore = at > 0;
    const hasAfter = at >= 0 && at + record.shared_words < raw0.length;
    if (hasBefore || hasAfter) {
      const indexAt = hasBefore ? at - 1 : at + record.shared_words;
      const answer = raw0[indexAt];
      const direction = hasBefore ? "تسبق" : "تلي";
      const made = choice({
        q: `ضابط حفظ آلي: في ${ref0}، ما الكلمة التي ${direction} المقطع «${record.shared_phrase}»؟`,
        answer,
        options: [answer, ...wordDistractors(answer, 3, rng)],
        r: ref0,
        surah: ayah0.s,
        ayah: ayah0.a,
      });
      if (made) add(record, "guard", "mcq", made, ayah0.s);
    }
  }
}

/* ---------------- التوازن والاختيار ---------------- */
const byKind = new Map();
for (const item of questions) {
  if (!byKind.has(item.kind)) byKind.set(item.kind, []);
  byKind.get(item.kind).push(item);
}
const kinds = ["diff", "complete", "position", "word", "cross", "order", "guard"];
for (const kind of kinds) if (!byKind.has(kind)) byKind.set(kind, []);

const rng = rngOf(hashSeed("mutashabihat-v1"));
for (const [kind, list] of byKind) byKind.set(kind, shuffled(list, rng));

const selected = [];
const usedIds = new Set();
const surahCount = new Map();
const kindCount = new Map();
let progress = true;
while (selected.length < TARGET && progress) {
  progress = false;
  for (const kind of kinds) {
    if (selected.length >= TARGET) break;
    if ((kindCount.get(kind) ?? 0) >= PER_KIND) continue;
    const list = byKind.get(kind);
    while (list.length) {
      const item = list.shift();
      if (usedIds.has(item.id)) continue;
      const count = surahCount.get(item.r) ?? 0;
      const surah = item.id.match(/^b(\d+)-/)?.[1];
      const surahNumber = Number(surah);
      if ((surahCount.get(surahNumber) ?? 0) >= PER_SURAH) continue;
      usedIds.add(item.id);
      selected.push(item);
      surahCount.set(surahNumber, (surahCount.get(surahNumber) ?? 0) + 1);
      kindCount.set(kind, (kindCount.get(kind) ?? 0) + 1);
      progress = true;
      break;
    }
  }
}

selected.sort((a, b) => a.id.localeCompare(b.id));

const kindTotals = {};
const patternTotals = {};
const levelSurahs = new Set();
for (const item of selected) {
  kindTotals[item.kind] = (kindTotals[item.kind] ?? 0) + 1;
  patternTotals[item.pattern] = (patternTotals[item.pattern] ?? 0) + 1;
  levelSurahs.add(Number(item.id.match(/^b(\d+)-/)?.[1]));
}

const report = {
  built_at: new Date().toISOString(),
  index_hash: index.hash,
  source_records: lexical.items.length,
  candidates: stats.candidates,
  rejected: stats.rejected,
  reasons: stats.reasons,
  duplicates_removed: stats.duplicates,
  total: selected.length,
  target: TARGET,
  kinds: kindTotals,
  patterns: patternTotals,
  surahs_covered: levelSurahs.size,
  per_surah_min: Math.min(...[...surahCount.values()]),
  per_surah_max: Math.max(...[...surahCount.values()]),
};

mkdirSync(AUTO_DIR, { recursive: true });
writeFileSync(join(AUTO_DIR, "questions.json"), JSON.stringify({ version: 1, report, items: selected }));
writeFileSync(join(AUTO_DIR, "questions-report.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
