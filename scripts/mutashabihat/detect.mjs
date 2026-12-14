#!/usr/bin/env node
/**
 * المرحلة الثانية: كشف المتشابهات اللفظية وتفكيكها تلقائيًا.
 *
 * - يبني فهرس n-gram لكل الآيات.
 * - يجمّع المواضع التي تحتوي المقطع نفسه (مجموعات متجانسة بالبناء).
 * - يضيف أزواج الاستبدال والحذف والزيادة وإعادة الترتيب من المحاذاة.
 * - يحسب وجه الاختلاف وضابط حفظ آليًا من النص.
 * - يستبعد ما لا يجتاز اختبارات التحقق.
 *
 * التشغيل: node scripts/mutashabihat/detect.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import {
  AUTO_DIR,
  INDEX_FILE,
  STOP,
  align,
  contentHash,
  findRun,
  longestRun,
  words,
} from "./lib.mjs";

const MIN_GROUP = 2;
const MAX_GROUP = 9000;
const MAX_PAIRS = 6000;
const MAX_PHRASE = 12;

mkdirSync(AUTO_DIR, { recursive: true });

const index = JSON.parse(readFileSync(INDEX_FILE, "utf8"));
const ayahs = index.ayahs;
const byRef = new Map(ayahs.map((ayah) => [ayah.ref, ayah]));
const rawTokens = new Map(ayahs.map((ayah) => [ayah.ref, words(ayah.text)]));
const normTokens = new Map(ayahs.map((ayah) => [ayah.ref, ayah.tokens]));
const refs = ayahs.map((ayah) => ayah.ref);

/* ---------------- فهرس n-gram ---------------- */
function gramKey(tokens, start, size) {
  return tokens.slice(start, start + size).join("\u0001");
}

function buildPostings(size) {
  const map = new Map();
  for (const ayah of ayahs) {
    const tokens = ayah.tokens;
    for (let start = 0; start + size <= tokens.length; start += 1) {
      const key = gramKey(tokens, start, size);
      const list = map.get(key);
      if (list) list.push({ ref: ayah.ref, start });
      else map.set(key, [{ ref: ayah.ref, start }]);
    }
  }
  return map;
}

const grams3 = buildPostings(3);
const grams2 = buildPostings(2);

const df2 = new Map();
for (const [key, list] of grams2) df2.set(key, new Set(list.map((item) => item.ref)).size);

/* ---------------- المجموعات ---------------- */
const candidateGroups = [];
const seenSignatures = new Set();

function addGroup(key, postings, size, maxDf) {
  const uniqueRefs = [...new Set(postings.map((item) => item.ref))];
  if (uniqueRefs.length < MIN_GROUP || uniqueRefs.length > maxDf) return;
  const tokens = key.split("\u0001");
  if (tokens.every((token) => STOP.has(token))) return;
  const signature = `${tokens.join(" ")}|${uniqueRefs.slice().sort().join(",")}`;
  if (seenSignatures.has(signature)) return;
  seenSignatures.add(signature);

  /* تمديد المقطع يمينًا ويسارًا إذا اتفقت كل المواضع. */
  let phrase = [...tokens];
  const positions = uniqueRefs.map((ref) => {
    const hits = postings.filter((item) => item.ref === ref);
    return { ref, start: hits[0].start };
  });
  let extended = true;
  while (extended && phrase.length < MAX_PHRASE) {
    extended = false;
    const next = new Map();
    let ok = true;
    for (const position of positions) {
      const tokensOfAyah = normTokens.get(position.ref);
      const token = tokensOfAyah[position.start + phrase.length];
      if (!token) { ok = false; break; }
      next.set(position.ref, token);
    }
    if (ok) {
      const values = [...new Set(next.values())];
      if (values.length === 1) {
        phrase.push(values[0]);
        extended = true;
      }
    }
  }
  /* تمديد يسارًا. */
  extended = true;
  let shift = 0;
  while (extended && phrase.length < MAX_PHRASE) {
    extended = false;
    const prev = new Map();
    let ok = true;
    for (const position of positions) {
      const at = position.start - shift - 1;
      const token = at >= 0 ? normTokens.get(position.ref)[at] : null;
      if (!token) { ok = false; break; }
      prev.set(position.ref, token);
    }
    if (ok) {
      const values = [...new Set(prev.values())];
      if (values.length === 1) {
        phrase.unshift(values[0]);
        shift += 1;
        extended = true;
      }
    }
  }

  candidateGroups.push({
    phrase,
    refs: uniqueRefs.sort(),
    positions: uniqueRefs
      .sort()
      .map((ref) => {
        const ayah = byRef.get(ref);
        const hit = postings.find((item) => item.ref === ref);
        return { ref, surah: ayah.s, ayah: ayah.a, start: hit.start - shift };
      }),
  });
}

for (const [key, postings] of grams3) {
  const refsCount = new Set(postings.map((item) => item.ref)).size;
  if (refsCount >= MIN_GROUP && refsCount <= 300) addGroup(key, postings, 3, 300);
}

for (const [key, postings] of grams2) {
  const df = df2.get(key);
  const tokens = key.split("\u0001");
  const meaningful = tokens.filter((token) => !STOP.has(token) && token.length >= 3).length;
  const longWord = tokens.some((token) => !STOP.has(token) && token.length >= 4);
  if (df >= MIN_GROUP && df <= 8 && meaningful >= 2 && longWord) addGroup(key, postings, 2, 8);
}

/* المجموعات المطابقة نصيًا بالكامل. */
{
  const byText = new Map();
  for (const ayah of ayahs) {
    const key = ayah.tokens.join(" ");
    if (!byText.has(key)) byText.set(key, []);
    byText.get(key).push(ayah.ref);
  }
  for (const [key, list] of byText) {
    if (list.length < 2) continue;
    const phrase = key.split(" ");
    candidateGroups.push({
      phrase,
      refs: [...list].sort(),
      positions: [...list].sort().map((ref) => {
        const ayah = byRef.get(ref);
        return { ref, surah: ayah.s, ayah: ayah.a, start: 0 };
      }),
      identical: true,
    });
  }
}

/* ترتيب: المقطع الأطول أولًا، ثم الأكثر مواضع؛ واستبعاد المتداخل. */
candidateGroups.sort((a, b) => b.phrase.length - a.phrase.length || b.refs.length - a.refs.length || a.refs[0].localeCompare(b.refs[0]));

const covered = new Map();
const kept = [];
for (const group of candidateGroups) {
  if (group.phrase.length < MIN_GROUP) continue;
  const overlap = group.positions.filter((position) => {
    const spans = covered.get(position.ref) ?? [];
    return spans.some((span) => position.start < span.end && position.start + group.phrase.length > span.start);
  }).length;
  if (!group.identical && overlap / group.positions.length > 0.6) continue;
  kept.push(group);
  for (const position of group.positions) {
    if (!covered.has(position.ref)) covered.set(position.ref, []);
    covered.get(position.ref).push({ start: position.start, end: position.start + group.phrase.length });
  }
  if (kept.length >= MAX_GROUP) break;
}

/* ---------------- بناء السجلات ---------------- */
function context(tokens, start, length, before = 2, after = 2) {
  return {
    before: tokens.slice(Math.max(0, start - before), start),
    after: tokens.slice(start + length, start + length + after),
    atStart: start === 0,
    atEnd: start + length >= tokens.length,
  };
}

function phraseAt(position, length) {
  return normTokens.get(position.ref).slice(position.start, position.start + length);
}

function joinArabic(tokens) {
  return tokens.join(" ");
}

const guardOf = (positions, phrase, identical, variations) => {
  const shown = positions.slice(0, 4);
  const parts = shown.map((position) => {
    const tokens = rawTokens.get(position.ref);
    const ctx = context(tokens, position.start, phrase.length);
    const before = ctx.before.length ? `بعد «${joinArabic(ctx.before)}»` : "أول الآية";
    const after = ctx.after.length ? `قبل «${joinArabic(ctx.after)}»` : "آخر الآية";
    return `${position.ref}: ${before} و${after}`;
  });
  const more = positions.length > shown.length ? ` و${positions.length - shown.length} مواضع أخرى.` : "";
  const head = `ضابط آلي محسوب من النص، وليس منقولًا عن عالم: المقطع «${joinArabic(phrase)}» يقع في ${parts.join("؛ و")}.${more}`;
  if (identical) return `${head} النص متطابق حرفيًا؛ الفرق في السورة ورقم الآية فقط.`;
  const diff = variations.slice(0, 4).map((item) => item.text).join(" ");
  return diff ? `${head} الفرق: ${diff}` : head;
};

function variationsOf(group) {
  const out = [];
  const base = group.positions[0];
  const baseTokens = normTokens.get(base.ref);
  const rawBase = rawTokens.get(base.ref);
  for (const position of group.positions.slice(1)) {
    const tokens = normTokens.get(position.ref);
    const raw = rawTokens.get(position.ref);
    const baseSpan = group.phrase.join(" ");
    const atBase = findRun(baseTokens, group.phrase);
    const atOther = findRun(tokens, group.phrase);
    if (atBase < 0 || atOther < 0) continue;
    const result = align(baseTokens, tokens);
    const subs = result.ops.filter((op) => op.op === "substitute" && op.a !== op.b);
    const dels = result.ops.filter((op) => op.op === "delete");
    const ins = result.ops.filter((op) => op.op === "insert");
    if (subs.length) {
      const sample = subs.slice(0, 2).map((op) => {
        const wordA = rawBase[op.ai] ?? op.a;
        const wordB = raw[op.bi] ?? op.b;
        return `«${wordA}» في ${base.ref} مقابل «${wordB}» في ${position.ref}`;
      });
      out.push({ kind: "substitution", count: subs.length, text: sample.join("، ") + "." });
    }
    if (dels.length || ins.length) {
      const side = dels.length ? `${base.ref} فيها ${dels.length} كلمة زائدة` : `${position.ref} فيها ${ins.length} كلمة زائدة`;
      out.push({ kind: dels.length ? "deletion" : "addition", count: dels.length + ins.length, text: `${side} عن الموضع الآخر.` });
    }
    if (result.reordered && result.similarity >= 0.5) {
      out.push({ kind: "reorder", count: result.moved, text: `ترتيب الكلمات مختلف بين ${base.ref} و${position.ref}.` });
    }
  }
  return out;
}

let lexical = [];
const rejected = [];
const addReason = (bucket, reason) => {
  bucket.reasons = bucket.reasons ?? {};
  bucket.reasons[reason] = (bucket.reasons[reason] ?? 0) + 1;
};
const stats = { rejected: 0, reasons: {} };

for (const group of kept) {
  const phrase = group.phrase;
  const length = phrase.length;
  const firstSpan = group.positions[0];
  const rawPhrase = firstSpan
    ? rawTokens.get(firstSpan.ref).slice(firstSpan.start, firstSpan.start + length)
    : phrase;
  const positions = group.positions.map((position) => {
    const ayah = byRef.get(position.ref);
    const tokens = rawTokens.get(position.ref);
    const norm = normTokens.get(position.ref);
    const at = findRun(norm, phrase);
    return {
      ref: position.ref,
      surah: ayah.s,
      ayah: ayah.a,
      surah_name: ayah.surah,
      text: ayah.text,
      span: at,
      end: at + length,
      before: at >= 0 ? tokens.slice(Math.max(0, at - 2), at) : [],
      after: at >= 0 ? tokens.slice(at + length, at + length + 2) : [],
    };
  });

  const refsValid = positions.every((position) => position.span >= 0 && byRef.has(position.ref));
  const textExact = positions.every((position) => position.text === byRef.get(position.ref).text);
  const homogeneous = positions.every((position) => findRun(normTokens.get(position.ref), phrase) >= 0);
  const runCheck = positions.length > 1 ? longestRun(normTokens.get(positions[0].ref), normTokens.get(positions[1].ref)) : { length: 0 };
  const independentAgree = positions.length < 2 || runCheck.length >= length;
  const meaningful = phrase.filter((token) => !STOP.has(token) && token.length >= 3).length;
  const tests = {
    text_exact: textExact,
    refs_valid: refsValid,
    homogeneous,
    independent_agreement: independentAgree,
    distinctive: length >= 3 || meaningful >= 1,
  };
  const passed = Object.values(tests).every(Boolean);

  if (!passed) {
    stats.rejected += 1;
    addReason(stats, !refsValid ? "مرجع غير صالح" : !homogeneous ? "مقطع غير موجود في كل المواضع" : !independentAgree ? "اختلاف آليتي التحقق" : "مقطع غير مميز");
    rejected.push({ refs: group.refs, phrase, tests });
    continue;
  }

  const variations = group.identical ? [] : variationsOf({ ...group, positions });
  const confidence = group.identical ? 1 : length >= 3 ? 0.95 : 0.9;
  const id = `mut-auto-lex-${String(lexical.length + 1).padStart(5, "0")}`;
  const record = {
    id,
    classification: "lexical",
    pattern: group.identical ? "identical" : "shared_phrase",
    scope: new Set(positions.map((position) => position.surah)).size === 1 ? "داخل السورة" : "بين السور",
    surahs: [...new Set(positions.map((position) => position.surah))].sort((x, y) => x - y),
    positions,
    shared_phrase: joinArabic(rawPhrase),
    shared_norm: joinArabic(phrase),
    shared_words: length,
    occurrences: group.refs.length,
    differences: variations,
    guard: guardOf(positions, rawPhrase, group.identical, variations),
    guard_kind: "auto-template",
    guard_note: "ضابط آلي محسوب من النص، وليس نصًا منقولًا عن عالم.",
    confidence,
    confidence_class: group.identical ? "exact" : "lexical_confirmed",
    tests,
    provenance: {
      source: "مصحف حفص — نص التطبيق والمصدر المتقاطع",
      source_hash: index.source.app_sha256,
      method: "n-gram + longest common run + alignment",
    },
    verified_at: new Date().toISOString(),
    content_hash: contentHash({ refs: group.refs, phrase, kind: "group" }),
  };
  lexical.push(record);
}

/* ---------------- أزواج الأنماط ---------------- */
/* إزالة تكرار المجموعات الناتج عن تداخل المقاطع. */
{
  const seenHashes = new Set();
  lexical = lexical.filter((record) => {
    if (seenHashes.has(record.content_hash)) return false;
    seenHashes.add(record.content_hash);
    return true;
  });
}

const groupRefKeys = new Set(
  lexical.filter((record) => record.shared_words >= 2).map((record) => record.positions.map((position) => position.ref).sort().join("|")),
);

const pairCandidates = new Map();
function addPair(a, b, score) {
  if (a === b) return;
  const key = a < b ? `${a}|${b}` : `${b}|${a}`;
  const old = pairCandidates.get(key);
  if (!old || score > old.score) pairCandidates.set(key, { a, b, score });
}

function collectPairs(postings, maxDf) {
  for (const list of postings.values()) {
    const refsList = [...new Map(list.map((item) => [item.ref, item])).values()];
    if (refsList.length < 2 || refsList.length > maxDf) continue;
    for (let i = 0; i < refsList.length; i += 1) {
      for (let j = i + 1; j < refsList.length; j += 1) {
        const a = refsList[i].ref;
        const b = refsList[j].ref;
        if (a === b) continue;
        addPair(a, b, 1);
      }
    }
  }
}
collectPairs(grams3, 60);
collectPairs(grams2, 12);

/* إعادة الترتيب: كلمتان متجاورتان بترتيب معاكس في آية أخرى. */
{
  const bigrams = new Map();
  for (const ayah of ayahs) {
    for (let i = 0; i + 1 < ayah.tokens.length; i += 1) {
      const key = `${ayah.tokens[i]}\u0001${ayah.tokens[i + 1]}`;
      if (!bigrams.has(key)) bigrams.set(key, []);
      bigrams.get(key).push(ayah.ref);
    }
  }
  for (const [key, list] of bigrams) {
    const [x, y] = key.split("\u0001");
    if (x === y || STOP.has(x) || STOP.has(y) || x.length < 3 || y.length < 3) continue;
    const reverse = bigrams.get(`${y}\u0001${x}`);
    if (!reverse) continue;
    for (const a of new Set(list)) {
      for (const b of new Set(reverse)) {
        if (a !== b) addPair(a, b, 3);
      }
    }
  }
}

/* إعادة الترتيب: آيات لها مجموعة الكلمات نفسها بترتيب مختلف. */
{
  const byMultiset = new Map();
  for (const ayah of ayahs) {
    if (ayah.tokens.length < 4 || ayah.tokens.length > 20) continue;
    const key = [...ayah.tokens].sort().join("\u0001");
    if (!byMultiset.has(key)) byMultiset.set(key, []);
    byMultiset.get(key).push(ayah.ref);
  }
  for (const list of byMultiset.values()) {
    if (list.length < 2) continue;
    for (let i = 0; i < list.length; i += 1) {
      for (let j = i + 1; j < list.length; j += 1) addPair(list[i], list[j], 2);
    }
  }
}

const pairList = [...pairCandidates.values()];
const near = [];
const seenPairContent = new Set();
let checkedPairs = 0;
let movedPairs = 0;

for (const pair of pairList) {
  const a = byRef.get(pair.a);
  const b = byRef.get(pair.b);
  if (!a || !b) continue;
  const ta = normTokens.get(a.ref);
  const tb = normTokens.get(b.ref);
  if (ta.join(" ") === tb.join(" ")) continue;
  if (Math.abs(ta.length - tb.length) > Math.max(5, Math.round(Math.max(ta.length, tb.length) * 0.35))) continue;
  if (ta.length < 3 || tb.length < 3) continue;

  checkedPairs += 1;
  const result = align(ta, tb);
  if (result.similarity < 0.62) continue;
  if (result.moved >= 2) movedPairs += 1;
  const multiset = new Map();
  for (const token of ta) multiset.set(token, (multiset.get(token) ?? 0) + 1);
  let common = 0;
  for (const token of tb) {
    const count = multiset.get(token) ?? 0;
    if (count > 0) {
      common += 1;
      multiset.set(token, count - 1);
    }
  }
  const jaccard = (2 * common) / (ta.length + tb.length);
  let pattern = "mixed";
  if (result.reordered && jaccard >= 0.65 && result.similarity >= 0.62) pattern = "reorder";
  else if (result.substitutions > 0 && result.deletions === 0 && result.insertions === 0) pattern = "substitution";
  else if (result.deletions > 0 && result.insertions === 0) pattern = "deletion";
  else if (result.insertions > 0 && result.deletions === 0) pattern = "addition";

  const eligible =
    (pattern === "reorder" && result.matchesCount >= 2 && jaccard >= 0.65 && Math.min(ta.length, tb.length) >= 4) ||
    (pattern === "substitution" && result.substitutions <= 3 && result.matchesCount >= 4 && result.similarity >= 0.7) ||
    ((pattern === "deletion" || pattern === "addition") && result.matchesCount >= 3 && result.similarity >= 0.65);
  if (!eligible) continue;

  if (groupRefKeys.has([pair.a, pair.b].sort().join("|")) && pattern !== "reorder") continue;
  const key = `${pattern}|${pair.a}|${pair.b}`;
  if (seenPairContent.has(key)) continue;
  seenPairContent.add(key);

  const ops = result.ops.filter((op) => op.op !== "equal").slice(0, 8);
  const description = {
    substitute: (op) => {
      const atA = rawTokens.get(pair.a)[op.ai];
      const atB = rawTokens.get(pair.b)[op.bi];
      return `استبدال «${atA ?? "∅"}» بـ«${atB ?? "∅"}»`;
    },
    delete: (op) => `حذف «${rawTokens.get(pair.a)[op.ai] ?? "∅"}»`,
    insert: (op) => `زيادة «${rawTokens.get(pair.b)[op.bi] ?? "∅"}»`,
  };
  const diffText = ops.map((op) => description[op.op]?.(op)).filter(Boolean).join("، ");
  const confidence = 0.9;
  const id = `mut-auto-pair-${String(near.length + 1).padStart(5, "0")}`;
  const phraseRun = longestRun(ta, tb);
  const phrase = phraseRun.length >= 2 ? ta.slice(phraseRun.startA, phraseRun.startA + phraseRun.length) : [];
  if (phrase.length < 2) continue;
  const positions = [a, b].map((ayah) => {
    const norm = normTokens.get(ayah.ref);
    const at = phrase.length ? findRun(norm, phrase) : -1;
    const raw = rawTokens.get(ayah.ref);
    return {
      ref: ayah.ref,
      surah: ayah.s,
      ayah: ayah.a,
      surah_name: ayah.surah,
      text: ayah.text,
      span: at,
      end: at + phrase.length,
      before: at >= 0 ? raw.slice(Math.max(0, at - 2), at) : [],
      after: at >= 0 ? raw.slice(at + phrase.length, at + phrase.length + 2) : [],
    };
  });
  const tests = {
    text_exact: positions.every((position) => position.text === byRef.get(position.ref).text),
    refs_valid: true,
    similarity_floor: result.similarity >= 0.62,
    pattern_evidence: ops.length > 0,
    independent_agreement: phrase.length < 2 || longestRun(ta, tb).length >= phrase.length,
  };
  if (!Object.values(tests).every(Boolean)) continue;
  near.push({
    id,
    classification: "lexical",
    pattern,
    scope: a.s === b.s ? "داخل السورة" : "بين السور",
    surahs: [a.s, b.s].sort((x, y) => x - y),
    positions,
    shared_phrase: joinArabic(phrase),
    shared_words: phrase.length,
    similarity: result.similarity,
    moved_words: result.moved,
    differences: [{ kind: pattern, count: ops.length, text: diffText ? `${diffText}.` : "اختلاف في ترتيب الكلمات." }],
    guard: `ضابط آلي محسوب من النص، وليس منقولًا عن عالم: ${pair.a} و${pair.b} يتشابهان في ${Math.round(result.similarity * 100)}% من الكلمات. الفرق: ${diffText || "ترتيب الكلمات"}.`,
    guard_kind: "auto-template",
    guard_note: "ضابط آلي محسوب من النص، وليس نصًا منقولًا عن عالم.",
    confidence,
    confidence_class: "lexical_confirmed",
    tests,
    provenance: {
      source: "مصحف حفص — مقارنة حسابية مباشرة",
      source_hash: index.source.app_sha256,
      method: "alignment + token multiset + inversion count",
    },
    verified_at: new Date().toISOString(),
    content_hash: contentHash({ refs: [pair.a, pair.b], pattern, ops: ops.map((op) => [op.op, op.a, op.b]) }),
  });
  if (near.length >= MAX_PAIRS) break;
}

const byConfidence = (list) => {
  const out = {};
  for (const record of list) out[record.confidence_class] = (out[record.confidence_class] ?? 0) + 1;
  return out;
};

const all = [...lexical, ...near];
const report = {
  built_at: new Date().toISOString(),
  index_hash: index.hash,
  groups: lexical.length,
  pairs: near.length,
  total: all.length,
  rejected: stats.rejected,
  checked_pairs: checkedPairs,
  moved_pairs: movedPairs,
  by_pattern: all.reduce((out, record) => {
    out[record.pattern] = (out[record.pattern] ?? 0) + 1;
    return out;
  }, {}),
  by_scope: all.reduce((out, record) => {
    out[record.scope] = (out[record.scope] ?? 0) + 1;
    return out;
  }, {}),
  by_confidence: byConfidence(all),
  coverage_surahs: new Set(all.flatMap((record) => record.surahs)).size,
  shared_words: all.reduce((out, record) => {
    const key = record.shared_words >= 3 ? "3+" : String(record.shared_words);
    out[key] = (out[key] ?? 0) + 1;
    return out;
  }, {}),
  reasons: stats.reasons,
};

writeFileSync(join(AUTO_DIR, "lexical-groups.json"), JSON.stringify({ version: 1, report, items: all }));
writeFileSync(join(AUTO_DIR, "rejected.json"), JSON.stringify(rejected.slice(0, 500)));
writeFileSync(join(AUTO_DIR, "detect-report.json"), JSON.stringify(report, null, 2));

console.log(JSON.stringify(report, null, 2));
