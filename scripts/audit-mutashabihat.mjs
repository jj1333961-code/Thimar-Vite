#!/usr/bin/env node
/**
 * تدقيق موسوعة متشابهات القرآن — ثمار.
 *
 * لا يستخدم الذكاء الاصطناعي لإثبات صحة أي متشابه. كل حكم هنا إما مطابقة
 * حرفية لنص مصحف حفص، أو مقارنة حسابية بين كلمات النص نفسه، أو نقل حالة
 * مراجعة بشرية من مصدر منشور.
 *
 * التشغيل: node scripts/audit-mutashabihat.mjs
 */
import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DIR = resolve(ROOT, "data/mutashabihat");
const SRC = resolve(DIR, "sources");
const readGz = (name) => JSON.parse(gunzipSync(readFileSync(resolve(SRC, name))).toString("utf8"));

const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08E1\u08E3-\u08FF]/g;
const TATWEEL = /\u0640/g;
const normalizeWord = (word) =>
  word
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
const tokenize = (text) =>
  (text || "")
    .split(/\s+/)
    .map((raw) => ({ raw, norm: normalizeWord(raw) }))
    .filter((word) => word.norm.length > 0);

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

function findRun(haystack, needle) {
  if (!needle.length) return -1;
  for (let i = 0; i + needle.length <= haystack.length; i += 1) {
    let ok = true;
    for (let k = 0; k < needle.length; k += 1) {
      if (haystack[i + k].norm !== needle[k]) {
        ok = false;
        break;
      }
    }
    if (ok) return i;
  }
  return -1;
}

/* ---------------- النص المعتمد ---------------- */
const hafs = readGz("hafs.json.gz");
const mushaf = {
  source: "Quranpedia — mushafs-1 (حفص عن عاصم)",
  version: hafs.license?.version || "2026-12-12",
  url: "https://api.quranpedia.net/v1/mushafs/1",
};
const surahName = new Map();
const ayahText = new Map();
const ayahList = [];
for (const surah of hafs.data.surahs) {
  const s = Number(surah.id);
  surahName.set(s, surah.name);
  for (const ayah of surah.ayahs) {
    const a = Number(ayah.number);
    ayahText.set(`${s}:${a}`, ayah.text);
    ayahList.push({ s, a, ref: `${s}:${a}`, text: ayah.text });
  }
}

/* ---------------- الشواهد البشرية ---------------- */
const srmdn = JSON.parse(readFileSync(resolve(SRC, "srmdn-pairs.json"), "utf8"));
const srmdnByPair = new Map();
for (const pair of srmdn) {
  const [s1, a1] = pair.ayah1.split(":").map(Number);
  const [s2, a2] = pair.ayah2.split(":").map(Number);
  const first = `${s1}:${a1}`;
  const second = `${s2}:${a2}`;
  const key = (s1 - s2 || a1 - a2) <= 0 ? `${first}|${second}` : `${second}|${first}`;
  srmdnByPair.set(key, pair);
}
const refOf = (p) => (p.s != null ? { s: p.s, a: p.a } : { s: p.surah, a: p.ayah });
const pairKey = (x, y) => {
  const a = refOf(x);
  const b = refOf(y);
  return (a.s - b.s || a.a - b.a) <= 0 ? `${a.s}:${a.a}|${b.s}:${b.a}` : `${b.s}:${b.a}|${a.s}:${a.a}`;
};
const humanEvidence = (positions) => {
  const evidence = new Set();
  for (let i = 0; i < positions.length; i += 1) {
    for (let j = i + 1; j < positions.length; j += 1) {
      const pair = srmdnByPair.get(pairKey(positions[i], positions[j]));
      if (pair?.status === "curated") evidence.add("srmdn:curated");
      else if (pair?.status === "dropped") evidence.add("srmdn:dropped");
    }
  }
  return [...evidence];
};

/* ---------------- تدقيق السجلات ---------------- */
const records = JSON.parse(readFileSync(resolve(DIR, "mutashabihat.json"), "utf8"));
const stats = {
  generated_at: new Date().toISOString(),
  mushaf,
  total: records.length,
  text_verified: 0,
  refs_invalid: 0,
  rejected: 0,
  doubtful: 0,
  auto_verified: 0,
  human_verified: 0,
  shared_single_word: 0,
  not_in_all_positions: 0,
  changed_shared_phrase: 0,
  no_guard: 0,
  heterogeneous_groups: 0,
  thematic: 0,
  reasons: {},
};
const addReason = (reason) => {
  stats.reasons[reason] = (stats.reasons[reason] || 0) + 1;
};

const audited = records.map((record) => {
  const positions = record.positions
    .map((position) => {
      const ref = `${position.surah}:${position.ayah}`;
      const text = ayahText.get(ref) || "";
      return {
        surah: position.surah,
        ayah: position.ayah,
        ref,
        surah_name: surahName.get(position.surah) || position.surah_name,
        text,
        stored_text: position.text,
        words: tokenize(text),
      };
    })
    .sort((a, b) => a.surah - b.surah || a.ayah - b.ayah);

  const refsValid = positions.length >= 2 && positions.every((p) => ayahText.has(p.ref));
  const textVerified = refsValid && positions.every((p) => p.text && p.text === p.stored_text);
  if (textVerified) stats.text_verified += 1;
  if (!refsValid) {
    stats.refs_invalid += 1;
    addReason("مرجع غير صالح أو أقل من موضعين");
  }

  /* أقوى زوج في المجموعة، لا الزوج الأول فقط. */
  const pairs = [];
  for (let i = 0; i < positions.length; i += 1) {
    for (let j = i + 1; j < positions.length; j += 1) {
      const run = longestRun(positions[i].words, positions[j].words);
      pairs.push({ i, j, run, length: run.length });
    }
  }
  const best = pairs.reduce((top, pair) => (pair.length > top.length ? pair : top), {
    i: 0,
    j: 1,
    run: { length: 0, startA: 0, startB: 0 },
    length: 0,
  });
  const anchor = positions[best.i] || positions[0];
  const partner = positions[best.j] || positions[1] || positions[0];
  const sharedWords = best.length
    ? anchor.words.slice(best.run.startA, best.run.startA + best.length).map((w) => w.norm)
    : [];
  const sharedRaw = best.length
    ? anchor.words.slice(best.run.startA, best.run.startA + best.length).map((w) => w.raw)
    : [];
  const runs = positions.map((p) => (sharedWords.length ? findRun(p.words, sharedWords) : -1));
  const linkedPositions = positions.filter((_, index) =>
    pairs.some((pair) => pair.length >= 2 && (pair.i === index || pair.j === index)),
  ).length;
  const inAll = positions.length > 1 && linkedPositions === positions.length && runs.every((i) => i >= 0);

  /* إعادة تصنيف النوع من النص نفسه. */
  const prefix = (() => {
    let count = 0;
    while (count < anchor.words.length && count < partner.words.length && anchor.words[count].norm === partner.words[count].norm) count += 1;
    return count;
  })();
  const suffix = (() => {
    let count = 0;
    while (
      count < anchor.words.length &&
      count < partner.words.length &&
      anchor.words[anchor.words.length - 1 - count].norm === partner.words[partner.words.length - 1 - count].norm
    ) count += 1;
    return count;
  })();
  const sameSurah = new Set(positions.map((p) => p.surah)).size === 1;
  const firstAyah = positions.some((p) => p.ayah === 1);
  let type = record.type;
  if (best.length < 2) type = "تشابه معنوي (بلا مقطع لفظي مشترك)";
  else if (firstAyah) type = "أوائل السور";
  else if (prefix >= 2) type = "متشابهات بدايات الآيات";
  else if (suffix >= 2) type = "متشابهات خواتيم الآيات";
  else if (best.length >= 3) type = "تكرار العبارات والمقاطع";
  else type = "متشابهات لفظية";
  const isThematic = type.startsWith("تشابه معنوي");
  const identical = pairs.filter(
    (pair) => pair.length === positions[pair.i].words.length && pair.length === positions[pair.j].words.length,
  ).length;

  const differences = positions.map((position, index) => {
    const at = runs[index];
    if (at < 0) {
      return {
        ref: position.ref,
        before: [],
        after: [],
        words: position.words.map((w) => w.raw),
        note: sharedWords.length ? "المقطع المشترك غير موجود في هذا الموضع" : "لا مقطع مشترك",
      };
    }
    const before = position.words.slice(0, at).map((w) => w.raw);
    const after = position.words.slice(at + sharedWords.length).map((w) => w.raw);
    return { ref: position.ref, before, after, words: [...before, ...after], note: "" };
  });

  const guardLocator = positions.map((position, index) => {
    const at = runs[index];
    return {
      ref: position.ref,
      before: at >= 0 ? position.words.slice(Math.max(0, at - 2), at).map((w) => w.raw).join(" ") : "",
      after:
        at >= 0
          ? position.words.slice(at + sharedWords.length, at + sharedWords.length + 2).map((w) => w.raw).join(" ")
          : "",
    };
  });
  const guardAuto = guardLocator
    .map((item) => `${item.ref}: قبل «${item.before || "أول الآية"}» / بعد «${item.after || "آخر الآية"}»`)
    .join(" | ");
  const allBeforeAfter = differences.every((d) => Array.isArray(d.before) && Array.isArray(d.after));

  const human = humanEvidence(positions);
  const humanCurated = human.includes("srmdn:curated") || record.sources?.includes("waqar144:pairs");
  const humanRejected = human.includes("srmdn:dropped");
  const stored = tokenize(record.shared_phrase).map((w) => w.norm);
  const storedMatches = stored.length > 0 && stored.join(" ") === sharedWords.join(" ");
  if (sharedWords.length >= 2 && !storedMatches) stats.changed_shared_phrase += 1;
  if (!inAll && !isThematic) stats.not_in_all_positions += 1;
  if (!record.note) stats.no_guard += 1;

  const reasons = [];
  let reviewStatus;
  if (!refsValid) {
    reviewStatus = "مرفوض";
    reasons.push("مرجع غير صالح أو أقل من موضعين");
  } else if (!textVerified) {
    reviewStatus = "مرفوض";
    reasons.push("نص الآية لا يطابق مصحف حفص");
  } else if (humanRejected) {
    reviewStatus = "مرفوض";
    reasons.push("المصدر البشري استبعد هذا الزوج");
  } else if (isThematic) {
    reviewStatus = humanCurated ? "معتمد بشريًا" : "يحتاج مراجعة";
    reasons.push("ربط معنوي: لا يثبت بمطابقة نصية");
  } else if (!best.length) {
    reviewStatus = "مرفوض";
    reasons.push("لا يوجد مقطع لفظي مشترك بين المواضع");
  } else if (best.length === 1) {
    reviewStatus = "يحتاج مراجعة";
    reasons.push("مقطع مشترك من كلمة واحدة فقط");
    stats.shared_single_word += 1;
  } else if (!inAll) {
    reviewStatus = "يحتاج مراجعة";
    const unlinked = positions.length - linkedPositions;
    reasons.push(
      unlinked
        ? `مواضع بلا مقارنة لفظية: ${unlinked}`
        : "المقطع الأقوى لا يوجد في جميع المواضع (تحتاج تفكيكًا)",
    );
    stats.heterogeneous_groups += 1;
  } else if (humanCurated) {
    reviewStatus = "معتمد بشريًا";
  } else if (record.guard && record.note) {
    reviewStatus = "متحقق آليًا فقط";
  } else {
    reviewStatus = "يحتاج مراجعة";
    reasons.push("لا ضابط حفظ بشري ولا مراجعة بشرية للزوج");
  }

  for (const reason of reasons) addReason(reason);
  if (reviewStatus === "مرفوض") stats.rejected += 1;
  if (reviewStatus === "يحتاج مراجعة") stats.doubtful += 1;
  if (reviewStatus === "متحقق آليًا فقط") stats.auto_verified += 1;
  if (reviewStatus === "معتمد بشريًا") stats.human_verified += 1;

  const longest = Math.max(...positions.map((p) => p.words.length), 1);

  return {
    ...record,
    type,
    classification: isThematic ? "موضوعي" : "لفظي",
    scope: sameSurah ? "داخل السورة" : "بين السور",
    positions: record.positions,
    identical_pairs: identical,
    has_identical_pairs: identical > 0,
    shared_phrase: sharedRaw.join(" "),
    shared_phrase_stored: record.shared_phrase,
    shared_words: sharedWords.length,
    similarity: Number((sharedWords.length / longest).toFixed(3)),
    differences,
    guard: Boolean(record.note),
    guard_auto: guardAuto,
    guard_locator: guardLocator,
    guard_source: record.note ? "المصدر (بشري)" : "محسوب من النص",
    text_verified: textVerified,
    refs_valid: refsValid,
    shared_in_all_positions: inAll,
    review_status: reviewStatus,
    review_reasons: reasons,
    human_evidence: human,
    provenance: record.sources?.includes("waqar144:pairs")
      ? "Waqar144 — مجموعات محفوظة بشرًا (CC0)"
      : record.sources?.includes("srmdn:pairs")
        ? "srmdn — مراجعة بشرية (CC BY 4.0)"
        : "Quranpedia similar — مجموعات بشرية منشورة",
    verified_against: `${mushaf.source} v${mushaf.version}`,
    source_license: "انظر licenses.md",
  };
});

/* ---------------- مرشحات السور غير المغطاة ---------------- */
const coveredSurahs = new Set();
for (const record of audited) for (const s of record.surahs) coveredSurahs.add(s);
const uncoveredSource = [];
for (let s = 1; s <= 114; s += 1) if (!coveredSurahs.has(s)) uncoveredSource.push(s);

/* أقصى مقطع مشترك لكل سورة غير مغطاة، لتوثيق سبب غياب المتشابه. */
const ayahWords = new Map(ayahList.map((ayah) => [ayah.ref, tokenize(ayah.text)]));
const uncoveredMaxRun = {};
for (const surah of uncoveredSource) {
  let max = 0;
  let pair = "";
  for (const own of ayahList.filter((ayah) => ayah.s === surah)) {
    const ownWords = ayahWords.get(own.ref);
    for (const other of ayahList) {
      if (other.ref === own.ref) continue;
      const run = longestRun(ownWords, ayahWords.get(other.ref));
      if (run.length > max) {
        max = run.length;
        pair = `${own.ref} / ${other.ref}`;
      }
    }
  }
  uncoveredMaxRun[surah] = { words: max, pair };
}

const existingPairs = new Set();
for (const record of audited) {
  for (let i = 0; i < record.positions.length; i += 1) {
    for (let j = i + 1; j < record.positions.length; j += 1) {
      existingPairs.add(pairKey(record.positions[i], record.positions[j]));
    }
  }
}

/* مطابقة نصية فقط: مقطع متصل من 3 كلمات، أو كلمتين إحداهما طويلة. لا مصدر بشري. */
const candidateMap = new Map();
for (const surah of uncoveredSource) {
  for (const source of ayahList.filter((ayah) => ayah.s === surah)) {
    const sourceWords = tokenize(source.text);
    for (const other of ayahList) {
      if (other.ref === source.ref) continue;
      if (existingPairs.has(pairKey(source, other))) continue;
      const otherWords = tokenize(other.text);
      const run = longestRun(sourceWords, otherWords);
      if (run.length < 2) continue;
      const sharedRaw = sourceWords.slice(run.startA, run.startA + run.length).map((w) => w.raw);
      const key = `${source.ref}|${sharedRaw.join(" ")}`;
      const group = candidateMap.get(key) || {
        anchor: source,
        sharedRaw,
        sharedWords: run.length,
        partners: [],
        strength: "",
        occurrences: 0,
      };
      if (!group.partners.some((p) => p.ref === other.ref)) group.partners.push(other);
      candidateMap.set(key, group);
    }
  }
}

/* استبعاد المقاطع العامة، وإزالة المقاطع الأقصر المشمولة في مقطع أطول من الموضع نفسه. */
const STOP = new Set(["ما", "في", "من", "علي", "الي", "عن", "ان", "اذا", "كان", "ذلك", "هذا", "هو", "هم", "الذين", "لكل", "ويل", "وانه", "انه"]);
const kept = [];
const keptByAnchor = new Map();
for (const group of [...candidateMap.values()].sort((a, b) => b.sharedWords - a.sharedWords)) {
  const norm = group.sharedRaw.map(normalizeWord);
  group.norm = norm;
  group.occurrences = ayahList.filter((ayah) => findRun(ayahWords.get(ayah.ref), norm) >= 0).length;
  if (group.sharedWords < 3 && group.occurrences > 25) continue;
  if (norm.length === 2 && norm.every((word) => STOP.has(word))) continue;
  const list = keptByAnchor.get(group.anchor.ref) || [];
  const padded = ` ${norm.join(" ")} `;
  const covered = list.some((other) => ` ${other.norm.join(" ")} `.includes(padded));
  if (covered) continue;
  list.push(group);
  keptByAnchor.set(group.anchor.ref, list);
  kept.push(group);
}

const candidates = kept.map((group, index) => {
  const refs = [group.anchor, ...group.partners].sort((a, b) => a.s - b.s || a.a - b.a);
  return {
    id: `mut-candidate-${String(index + 1).padStart(3, "0")}`,
    classification: "لفظي (مرشح آلي)",
    type: "مرشح تغطية — يحتاج مراجعة بشرية",
    scope: new Set(refs.map((r) => r.s)).size === 1 ? "داخل السورة" : "بين السور",
    surahs: [...new Set(refs.map((r) => r.s))],
    anchor_ref: group.anchor.ref,
    ayah_refs: refs.map((r) => r.ref),
    positions: refs.map((r) => ({
      surah: r.s,
      ayah: r.a,
      surah_name: surahName.get(r.s),
      ref: r.ref,
      text: r.text,
    })),
    shared_phrase: group.sharedRaw.join(" "),
    shared_words: group.sharedWords,
    strength:
      group.sharedWords >= 3
        ? "قوي (ثلاث كلمات أو أكثر)"
        : group.occurrences <= 5
          ? "متوسط (كلمتان نادرتان)"
          : "ضعيف (كلمتان)",
    occurrences: group.occurrences,
    text_verified: true,
    refs_valid: true,
    shared_in_all_positions: true,
    review_status: "يحتاج مراجعة",
    review_reasons: ["مطابقة آلية لنص المصحف فقط؛ لا مصدر بشري ولا ضابط حفظ"],
    guard: false,
    guard_source: "لا يوجد — يحتاج ضابط حفظ بشريًا",
    provenance: "استخراج آلي من نص حفص (مرشح غير معتمد)",
    verified_against: `${mushaf.source} v${mushaf.version}`,
    sources: ["quranpedia:mushafs-1 — مطابقة نصية آلية"],
  };
});

/* ---------------- التصنيف الموضوعي ---------------- */
const topicRecords = [];
const topicKeys = new Set();
const pushTopic = (record) => {
  const key = `${record.topic}|${record.ayah_refs.join("|")}`;
  if (topicKeys.has(key)) return;
  topicKeys.add(key);
  record.id = `mut-mawdui-${String(topicRecords.length + 1).padStart(5, "0")}`;
  topicRecords.push(record);
};

const topics = readGz("topics.json.gz");
for (const entry of topics.data) {
  for (const topic of entry.topics || []) {
    const refs = String(topic.related_ayahs || "")
      .split(",")
      .map((ref) => ref.trim())
      .filter(Boolean)
      .map((ref) => {
        const [s, a] = ref.split(":").map(Number);
        return { s, a, ref: `${s}:${a}` };
      })
      .filter((ref) => ayahText.has(ref.ref));
    const unique = [...new Map(refs.map((ref) => [ref.ref, ref])).values()].sort((x, y) => x.s - y.s || x.a - y.a);
    if (unique.length < 2) continue;
    pushTopic({
      classification: "موضوعي",
      type: "متشابهات موضوعية",
      subtype: topic.parent?.name || null,
      group_kind: unique.length > 12 ? "قائمة موضوعية موسعة" : "مجموعة موضوعية",
      scope: new Set(unique.map((ref) => ref.s)).size === 1 ? "داخل السورة" : "بين السور",
      surahs: [...new Set(unique.map((ref) => ref.s))],
      ayah_refs: unique.map((ref) => ref.ref),
      positions: unique.map((ref) => ({
        surah: ref.s,
        ayah: ref.a,
        surah_name: surahName.get(ref.s),
        ref: ref.ref,
        text: ayahText.get(ref.ref),
      })),
      topic: topic.name,
      topic_parent: topic.parent?.name || null,
      thematic_source: "quranpedia",
      source_license: "مجاني داخل التطبيقات؛ إسناد عند إعادة النشر كقاعدة بيانات",
      shared_phrase: "",
      shared_words: 0,
      differences: [],
      note: `موضوع مشترك: ${topic.name}`,
      difficulty: 3,
      text_verified: true,
      review_status: "متحقق آليًا فقط",
      review_reasons: ["ربط موضوعي منشور؛ النص مطابق، والربط لم يراجعه فريق ثمار سجلًا سجلًا"],
      guard: false,
      guard_source: "لا ينطبق (ربط موضوعي)",
      provenance: "Quranpedia topics — تصنيف بشري منشور",
      verified_against: `${mushaf.source} v${mushaf.version}`,
      sources: ["quranpedia:topics"],
    });
  }
}

/* المصدر الثاني: فهرس مواضيع القرآن (كتاب مطبوع مرقمن، بيانات CC BY 4.0). */
const qsi = JSON.parse(readFileSync(resolve(SRC, "qsi-book.json"), "utf8"));
for (const page of qsi.pages) {
  let title = "";
  let section = "";
  let subsection = "";
  for (const block of page.blocks) {
    if (block.type === "title") {
      title = block.text;
      section = "";
      subsection = "";
    } else if (block.type === "section") {
      section = block.text;
      subsection = "";
    } else if (block.type === "subsection") {
      subsection = block.text;
    } else if (block.type === "entry" && block.citations) {
      const refs = [];
      for (const citation of block.citations) {
        for (const range of citation.ayah_ranges || []) {
          for (let a = range.from_ayah; a <= range.to_ayah; a += 1) {
            const ref = `${citation.surah_number}:${a}`;
            if (ayahText.has(ref)) refs.push({ s: citation.surah_number, a, ref });
          }
        }
      }
      const unique = [...new Map(refs.map((ref) => [ref.ref, ref])).values()].sort((x, y) => x.s - y.s || x.a - y.a);
      if (unique.length < 2) continue;
      const parent = [section, subsection].filter(Boolean).join(" — ") || title || null;
      pushTopic({
        classification: "موضوعي",
        type: "متشابهات موضوعية",
        subtype: parent,
        group_kind: unique.length > 12 ? "قائمة موضوعية موسعة" : "مجموعة موضوعية",
        scope: new Set(unique.map((ref) => ref.s)).size === 1 ? "داخل السورة" : "بين السور",
        surahs: [...new Set(unique.map((ref) => ref.s))],
        ayah_refs: unique.map((ref) => ref.ref),
        positions: unique.map((ref) => ({
          surah: ref.s,
          ayah: ref.a,
          surah_name: surahName.get(ref.s),
          ref: ref.ref,
          text: ayahText.get(ref.ref),
        })),
        topic: block.heading || title,
        topic_parent: parent,
        thematic_source: "quran-subjects-index",
        source_license: "بيانات مهيكلة CC BY 4.0؛ حقوق الكتابين المطبوعين غير محسومة — انظر licenses.md",
        shared_phrase: "",
        shared_words: 0,
        differences: [],
        note: `موضوع مشترك: ${block.heading || title}`,
        difficulty: 3,
        text_verified: true,
        review_status: "يحتاج مراجعة",
        review_reasons: ["ربط موضوعي من فهرس مطبوع؛ حقوق الأصل المطبوع غير محسومة"],
        guard: false,
        guard_source: "لا ينطبق (ربط موضوعي)",
        provenance: "فهرس مواضيع القرآن — كتاب مطبوع مرقمن (CC BY 4.0 للبيانات)",
        verified_against: `${mushaf.source} v${mushaf.version}`,
        sources: ["quran-subjects-index:fahras"],
      });
    }
  }
}
stats.thematic = topicRecords.length;

/* ---------------- التغطية لكل سورة ---------------- */
const bySurah = new Map();
for (let s = 1; s <= 114; s += 1) {
  bySurah.set(s, {
    name: surahName.get(s),
    groups: 0,
    ayahs: new Set(),
    types: {},
    review: { "معتمد بشريًا": 0, "متحقق آليًا فقط": 0, "يحتاج مراجعة": 0, "مرفوض": 0 },
    thematic: 0,
    candidates: 0,
  });
}
for (const record of audited) {
  for (const s of record.surahs) {
    const row = bySurah.get(s);
    if (!row) continue;
    row.groups += 1;
    for (const p of record.positions) if (p.surah === s) row.ayahs.add(p.ref);
    row.types[record.type] = (row.types[record.type] || 0) + 1;
    row.review[record.review_status] += 1;
  }
}
for (const record of topicRecords) for (const s of record.surahs) if (bySurah.has(s)) bySurah.get(s).thematic += 1;
for (const record of candidates) for (const s of record.surahs) if (bySurah.has(s)) bySurah.get(s).candidates += 1;

const perSurah = [...bySurah.entries()].map(([surah, row]) => {
  const approved = row.review["معتمد بشريًا"] + row.review["متحقق آليًا فقط"];
  return {
    surah,
    name: row.name,
    lexical_groups: row.groups,
    unique_ayahs: row.ayahs.size,
    thematic_groups: row.thematic,
    candidate_groups: row.candidates,
    types: row.types,
    review: row.review,
    approved_groups: approved,
    verification_ratio: row.groups ? Number((approved / row.groups).toFixed(3)) : 0,
    coverage:
      row.groups > 0
        ? "مغطاة من المصادر"
        : row.candidates > 0
          ? "مرشحات آلية فقط"
          : row.thematic > 0
            ? "موضوعي فقط"
            : "بلا تغطية",
  };
});

const approved = audited.filter((r) => ["معتمد بشريًا", "متحقق آليًا فقط"].includes(r.review_status));
stats.identical_groups = audited.filter((r) => r.identical_pairs > 0).length;
const countBy = (items, key) => {
  const out = {};
  for (const item of items) {
    const value = item[key];
    const label = value == null || value === "" ? "(غير محدد)" : value;
    out[label] = (out[label] || 0) + 1;
  }
  return out;
};

const summary = {
  ...stats,
  uncovered_source: uncoveredSource,
  uncovered_after_candidates: perSurah
    .filter((row) => row.lexical_groups === 0 && row.candidate_groups === 0)
    .map((row) => row.surah),
  coverage_source_surahs: 114 - uncoveredSource.length,
  coverage_after_candidates: perSurah.filter((row) => row.lexical_groups > 0 || row.candidate_groups > 0).length,
  candidate_groups: candidates.length,
  candidate_surahs: [...new Set(candidates.flatMap((c) => c.surahs))].sort((a, b) => a - b),
  candidate_anchor_surahs: [...new Set(candidates.map((c) => Number(c.anchor_ref.split(":")[0])))].sort(
    (a, b) => a - b,
  ),
  uncovered_max_run: uncoveredMaxRun,
  thematic_surahs: new Set(topicRecords.flatMap((r) => r.surahs)).size,
  thematic_by_source: countBy(topicRecords, "thematic_source"),
  approved: approved.length,
  by_review_status: countBy(audited, "review_status"),
  by_type: countBy(audited, "type"),
  approved_by_type: countBy(approved, "type"),
  by_provenance: countBy(audited, "provenance"),
};

/* ---------------- الكتابة ---------------- */
writeFileSync(resolve(DIR, "mutashabihat-audited.json"), JSON.stringify(audited));
writeFileSync(resolve(DIR, "mutashabihat-thematic-audited.json"), JSON.stringify(topicRecords));
writeFileSync(resolve(DIR, "mutashabihat-coverage-candidates.json"), JSON.stringify(candidates, null, 1));
writeFileSync(resolve(DIR, "mutashabihat-approved.json"), JSON.stringify(approved));
writeFileSync(resolve(DIR, "report-by-surah.json"), JSON.stringify(perSurah, null, 1));
writeFileSync(resolve(DIR, "audit-summary.json"), JSON.stringify(summary, null, 1));

const cell = (value) => {
  if (value === null || value === undefined) return "";
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return `"${text.replace(/"/g, '""').replace(/\r?\n/g, " ")}"`;
};
const writeCsv = (name, rows, columns) =>
  writeFileSync(
    resolve(DIR, name),
    [columns.join(","), ...rows.map((row) => columns.map((col) => cell(row[col])).join(","))].join("\n"),
  );

const AUDIT_COLUMNS = [
  "id", "classification", "type", "subtype", "scope", "surahs", "ayah_refs", "positions",
  "shared_phrase", "shared_words", "similarity", "differences", "note", "guard", "guard_auto",
  "guard_source", "difficulty", "status", "confidence", "review_status", "review_reasons",
  "text_verified", "shared_in_all_positions", "provenance", "verified_against", "sources",
];
writeCsv("mutashabihat-audited.csv", audited, AUDIT_COLUMNS);
writeCsv(
  "mutashabihat-thematic-audited.csv",
  topicRecords,
  ["id", "type", "subtype", "group_kind", "scope", "surahs", "ayah_refs", "positions", "topic",
    "topic_parent", "thematic_source", "review_status", "provenance", "sources"],
);
writeCsv(
  "needs-human-review.csv",
  audited
    .filter((r) => r.review_status === "يحتاج مراجعة")
    .sort((a, b) => a.review_reasons.join("").localeCompare(b.review_reasons.join(""))),
  ["id", "ayah_refs", "type", "shared_phrase", "shared_words", "similarity", "review_status",
    "review_reasons", "guard_auto", "note", "provenance"],
);
writeCsv(
  "rejected-records.csv",
  audited.filter((r) => r.review_status === "مرفوض"),
  ["id", "ayah_refs", "type", "shared_phrase", "shared_words", "review_reasons", "sources"],
);

const percent = (row) => (row.lexical_groups ? Math.round(row.verification_ratio * 100) : 0);
writeFileSync(
  resolve(DIR, "report-by-surah.md"),
  `# تقرير موسوعة المتشابهات لكل سورة

تاريخ التدقيق: ${summary.generated_at}
النص المعتمد: ${mushaf.source} (${mushaf.version})

- «مجموعات»: مجموعات المتشابهات اللفظية التي تمس السورة.
- «آيات»: الآيات الفريدة للسورة الداخلة في مجموعات.
- «موضوعي»: مجموعات التصنيف الموضوعي.
- «مرشحات»: أزواج من نص المصحف فقط، لم يعتمدها أحد.
- «نسبة التحقق»: المعتمد بشريًا والمتحقق آليًا من إجمالي مجموعات السورة.

| السورة | مجموعات | آيات | موضوعي | مرشحات | معتمد بشريًا | متحقق آليًا | يحتاج مراجعة | مرفوض | نسبة التحقق | التغطية |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
${perSurah
  .map(
    (row) =>
      `| ${row.surah} — ${row.name} | ${row.lexical_groups} | ${row.unique_ayahs} | ${row.thematic_groups} | ${row.candidate_groups} | ${row.review["معتمد بشريًا"]} | ${row.review["متحقق آليًا فقط"]} | ${row.review["يحتاج مراجعة"]} | ${row.review["مرفوض"]} | ${percent(row)}% | ${row.coverage} |`,
  )
  .join("\n")}

## الخلاصة

- السور المغطاة من المصادر البشرية: ${summary.coverage_source_surahs}/114.
- السور المغطاة بعد المرشحات الآلية: ${summary.coverage_after_candidates}/114.
- السور بلا أي متشابه لفظي حتى بعد المرشحات: ${
    summary.uncovered_after_candidates.length ? summary.uncovered_after_candidates.join("، ") : "لا شيء"
  }.
`,
);

const reasonRows = Object.entries(summary.reasons)
  .sort((a, b) => b[1] - a[1])
  .map(([reason, count]) => `| ${reason} | ${count} |`)
  .join("\n");

writeFileSync(
  resolve(DIR, "report-audit.md"),
  `# تقرير تدقيق موسوعة متشابهات القرآن

تاريخ التدقيق: ${summary.generated_at}
النص المعتمد: ${mushaf.source} — إصدار ${mushaf.version}

## قاعدة التدقيق

لا يُستخدم الذكاء الاصطناعي لإثبات صحة متشابه. كل حكم هنا إما مطابقة حرفية لنص آية في مصحف حفص، أو مقارنة حسابية بين كلمات النص، أو نقل حالة مراجعة بشرية من مصدر منشور.

## مطابقة النص

| المقياس | العدد |
| --- | --- |
| إجمالي السجلات | ${summary.total} |
| نصها مطابق لمصحف حفص حرفيًا | ${summary.text_verified} |
| مرجع غير صالح أو أقل من موضعين | ${summary.refs_invalid} |
| تغير مقطعها المشترك بعد إعادة الحساب | ${summary.changed_shared_phrase} |
| مقطعها المشترك لا يوجد في كل مواضعها | ${summary.not_in_all_positions} |
| مقطعها المشترك كلمة واحدة | ${summary.shared_single_word} |
| بلا ضابط حفظ بشري منقول | ${summary.no_guard} |
| مجموعات بها مواضع متطابقة حرفيًا | ${summary.identical_groups} |

## حالة المراجعة

| الحالة | العدد |
| --- | --- |
| معتمد بشريًا | ${summary.human_verified} |
| متحقق آليًا فقط | ${summary.auto_verified} |
| يحتاج مراجعة | ${summary.doubtful} |
| مرفوض | ${summary.rejected} |

## أسباب الإحالة

| السبب | العدد |
| --- | --- |
${reasonRows}

## التغطية

- المصادر البشرية: ${summary.coverage_source_surahs}/114 سورة.
- سور بلا متشابهات في المصادر: ${
    summary.uncovered_source.length
      ? summary.uncovered_source.map((s) => `${s} (${surahName.get(s)})`).join("، ")
      : "لا شيء"
  }.
- مرشحات مستخرجة من نص المصحف: ${summary.candidate_groups} مجموعة، أصولها في السور ${summary.candidate_anchor_surahs.join("، ")}، وتمتد إلى ${summary.candidate_surahs.length} سورة.
- التغطية بعد المرشحات: ${summary.coverage_after_candidates}/114 (المرشحات غير معتمدة).
- أقصى مقطع مشترك للسور الباقية: ${Object.entries(summary.uncovered_max_run)
    .map(([s, item]) => `${s} (${item.words} كلمة، ${item.pair})`)
    .join("؛ ")}.
- التصنيف الموضوعي: ${summary.thematic} مجموعة، تغطي ${summary.thematic_surahs}/114 سورة.
${Object.entries(summary.thematic_by_source)
  .map(([source, count]) => `  - ${source}: ${count}`)
  .join("\n")}

## أنواع المتشابهات المعتمدة

${Object.entries(summary.approved_by_type)
  .map(([type, count]) => `- ${type}: ${count}`)
  .join("\n")}

## ما يحتاج مراجعة بشرية

1. \`needs-human-review.csv\`: ${summary.doubtful} سجلًا تحتاج ضابط حفظ أو تأكيدًا.
2. \`rejected-records.csv\`: ${summary.rejected} سجلًا لا تدخل أي تحدٍّ.
3. \`mutashabihat-coverage-candidates.json\`: ${summary.candidate_groups} مجموعة من نص المصحف فقط.
4. «ضابط الحفظ» المحسوب يحدد موضع المقطع بدقة، لكنه ليس ضابطًا تربويًا. الضابط التربوي من المصدر أو من مراجعة بشرية.
5. راجع \`licenses.md\` قبل النشر التجاري.

## الملفات

- \`mutashabihat-audited.json\` وCSV: كل السجلات مع حقول التدقيق.
- \`mutashabihat-approved.json\`: السجلات المعتمدة آليًا أو بشريًا فقط.
- \`mutashabihat-thematic-audited.json\` وCSV: التصنيف الموضوعي من مصدرين.
- \`mutashabihat-coverage-candidates.json\`: مرشحات السور غير المغطاة.
- \`report-by-surah.md\` و\`report-by-surah.json\`: تفصيل كل سورة.
- \`needs-human-review.csv\` و\`rejected-records.csv\`: قوائم العمل.
- \`audit-summary.json\`: كل الأرقام.
`,
);

/* ---------------- بوابة الفحص ---------------- */
const failures = [];
for (const record of approved) {
  if (!record.text_verified) failures.push(`${record.id}: نص غير مطابق`);
  if (record.classification === "لفظي" && record.shared_words < 2) failures.push(`${record.id}: مقطع أقل من كلمتين`);
  if (record.classification === "لفظي" && !record.shared_in_all_positions) failures.push(`${record.id}: مقارنة غير مكتملة`);
  if (!record.differences.every((d) => Array.isArray(d.words))) failures.push(`${record.id}: اختلافات ناقصة`);
}
for (const record of topicRecords) {
  for (const position of record.positions) {
    if (position.text !== ayahText.get(position.ref)) failures.push(`${record.id}: نص موضوعي غير مطابق`);
  }
}
const refKeys = new Set();
for (const record of audited) {
  const key = record.ayah_refs.join("|");
  if (refKeys.has(key)) failures.push(`${record.id}: مراجع مكررة`);
  refKeys.add(key);
}

console.log(
  JSON.stringify(
    {
      total: summary.total,
      textVerified: summary.text_verified,
      humanVerified: summary.human_verified,
      autoVerified: summary.auto_verified,
      doubtful: summary.doubtful,
      rejected: summary.rejected,
      singleWord: summary.shared_single_word,
      notInAll: summary.not_in_all_positions,
      candidates: summary.candidate_groups,
      candidateSurahs: summary.candidate_surahs,
      uncoveredSource: summary.uncovered_source,
      uncoveredAfter: summary.uncovered_after_candidates,
      thematic: summary.thematic,
      thematicSurahs: summary.thematic_surahs,
      thematicBySource: summary.thematic_by_source,
      gateFailures: failures.length,
      sampleFailures: failures.slice(0, 8),
    },
    null,
    2,
  ),
);
if (failures.length) process.exitCode = 1;
