#!/usr/bin/env node
/**
 * خادم مراجعة موسوعة متشابهات ثمار — أداة داخلية فقط.
 *
 * لا يُبنى مع التطبيق ولا يُنشر. يعمل محليًا:
 *   npm run review:mutashabihat
 * ثم افتح http://127.0.0.1:4310
 *
 * القرارات تُحفظ في data/mutashabihat/review/state.json
 * وسجل التعديلات في history.jsonl، والتصدير في approved-human.json.
 * لا يعدّل ملفات التدقيق الأصلية.
 */
import { createServer } from "node:http";
import { readFileSync, writeFileSync, existsSync, mkdirSync, appendFileSync, renameSync, statSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { dirname, join, resolve, extname, normalize } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const DATA = join(ROOT, "data/mutashabihat");
const REVIEW_DIR = process.env.MUTASHABIHAT_REVIEW_DIR
  ? resolve(process.env.MUTASHABIHAT_REVIEW_DIR)
  : join(DATA, "review");
const STATIC_DIR = join(ROOT, "review/mutashabihat");
const STATE_FILE = join(REVIEW_DIR, "state.json");
const HISTORY_FILE = join(REVIEW_DIR, "history.jsonl");
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 4310);

mkdirSync(REVIEW_DIR, { recursive: true });

/* ---------------- النص ---------------- */
const DIACRITICS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u08D3-\u08E1\u08E3-\u08FF]/g;
const normalizeWord = (word) =>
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
    .map((raw) => ({ raw, norm: normalizeWord(raw) }))
    .filter((w) => w.norm.length > 0);

const hafs = JSON.parse(gunzipSync(readFileSync(join(DATA, "sources/hafs.json.gz"))));
const surahName = new Map();
const ayahText = new Map();
for (const surah of hafs.data.surahs) {
  surahName.set(Number(surah.id), surah.name);
  for (const ayah of surah.ayahs) ayahText.set(`${Number(surah.id)}:${Number(ayah.number)}`, ayah.text);
}

/* ---------------- أدوات المقارنة ---------------- */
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

/* ---------------- البيانات ---------------- */
const baseRecords = JSON.parse(readFileSync(join(DATA, "mutashabihat-audited.json"), "utf8"));
const candidates = JSON.parse(readFileSync(join(DATA, "mutashabihat-coverage-candidates.json"), "utf8"));

const loadState = () => {
  if (!existsSync(STATE_FILE)) return { version: 1, updated_at: null, decisions: {}, children: [] };
  try {
    const parsed = JSON.parse(readFileSync(STATE_FILE, "utf8"));
    return {
      version: 1,
      updated_at: parsed.updated_at || null,
      decisions: parsed.decisions || {},
      children: parsed.children || [],
    };
  } catch {
    return { version: 1, updated_at: null, decisions: {}, children: [] };
  }
};
let state = loadState();

const saveState = () => {
  state.updated_at = new Date().toISOString();
  const temp = `${STATE_FILE}.tmp`;
  writeFileSync(temp, JSON.stringify(state, null, 1));
  renameSync(temp, STATE_FILE);
};
const appendHistory = (entry) => {
  appendFileSync(HISTORY_FILE, `${JSON.stringify({ at: new Date().toISOString(), ...entry })}\n`);
};

/* ---------------- اشتقاق السجلات ---------------- */
const STATUS = {
  APPROVED: "معتمد بشريًا",
  AUTO: "متحقق آليًا فقط",
  REVIEW: "يحتاج مراجعة",
  REJECTED: "مرفوض",
};

const applyDecision = (record, decision) => {
  if (!decision) return { ...record, archived: false };
  const merged = {
    ...record,
    classification: String(record.classification || "").startsWith("لفظي") ? "لفظي" : record.classification,
    review_status: decision.review_status || record.review_status,
    review_reasons: decision.review_reasons || record.review_reasons,
    guard: decision.guard ? true : record.guard,
    guard_source: decision.guard ? "مراجعة بشرية" : record.guard_source,
    guard_human: decision.guard || "",
    note: decision.note ?? record.note,
    reviewer: decision.reviewer || "",
    reviewed_at: decision.updated_at || "",
    archived: Boolean(decision.archived),
    split_into: decision.split_into || [],
    excluded_refs: decision.excluded_refs || [],
    duplicate_reviewed: Boolean(decision.duplicate_reviewed),
    duplicate_text_groups: decision.duplicate_text_groups || [],
  };
  return merged;
};

const allRecords = () => [
  ...baseRecords.map((record) => applyDecision(record, state.decisions[record.id])),
  ...(state.children || []).map((record) => applyDecision(record, state.decisions[record.id])),
];

const activeRecords = () => allRecords().filter((record) => !record.archived);
const candidateRecords = () => candidates.map((record) => applyDecision(record, state.decisions[record.id]));

const duplicateGroups = (record) => {
  const groups = new Map();
  for (const position of record.positions) {
    const key = tokenize(position.text).map((w) => w.norm).join(" ");
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(position.ref);
  }
  return [...groups.values()].filter((refs) => refs.length > 1);
};

const buildTokens = (record) => {
  const phrase = tokenize(record.shared_phrase).map((w) => w.norm);
  return record.positions.map((position) => {
    const words = tokenize(position.text);
    const at = phrase.length ? findRun(words, phrase) : -1;
    return {
      ...position,
      tokens: words.map((word, index) => ({
        w: word.raw,
        same: at >= 0 && index >= at && index < at + phrase.length,
      })),
      shared_here: at >= 0,
      shared_at: at,
    };
  });
};

const compact = (record) => ({
  id: record.id,
  collection: record.provenance?.includes("مرشح") ? "candidate" : "record",
  surahs: record.surahs,
  ayah_refs: record.ayah_refs,
  type: record.type,
  classification: record.classification,
  shared_phrase: record.shared_phrase,
  shared_words: record.shared_words,
  similarity: record.similarity ?? 0,
  review_status: record.review_status,
  review_reasons: record.review_reasons || [],
  guard: Boolean(record.guard_human || (record.guard && record.note)),
  guard_human: record.guard_human || "",
  bank_ready: Boolean(
    record.review_status === STATUS.APPROVED &&
      record.classification === "لفظي" &&
      record.guard_human &&
      record.reviewer,
  ),
  has_guard_note: Boolean(record.note),
  archived: Boolean(record.archived),
  split_into: record.split_into || [],
  split_from: record.split_from || "",
  duplicate_count: duplicateGroups(record).length,
  duplicate_reviewed: Boolean(record.duplicate_reviewed),
  heterogeneous: record.classification === "لفظي" && record.shared_in_all_positions === false,
  identical_pairs: record.identical_pairs || 0,
  provenance: record.provenance || "",
  text_verified: Boolean(record.text_verified),
  first_text: record.positions?.[0]?.text || "",
  reviewer: record.reviewer || "",
  reviewed_at: record.reviewed_at || "",
});

const stats = () => {
  const records = activeRecords();
  const counts = { [STATUS.APPROVED]: 0, [STATUS.AUTO]: 0, [STATUS.REVIEW]: 0, [STATUS.REJECTED]: 0 };
  for (const record of records) {
    if (!counts[record.review_status]) counts[record.review_status] = 0;
    counts[record.review_status] += 1;
  }
  const approvedCandidates = candidateRecords().filter((r) => r.review_status === STATUS.APPROVED);
  const approved = [...records.filter((r) => r.review_status === STATUS.APPROVED), ...approvedCandidates];
  const approvedSurahs = new Set(approved.flatMap((r) => r.surahs));
  const significant = records.filter((r) => r.classification === "لفظي" && r.shared_words >= 2);
  return {
    total: records.length,
    counts,
    verified: approved.length,
    auto: counts[STATUS.AUTO] || 0,
    review: counts[STATUS.REVIEW] || 0,
    rejected: counts[STATUS.REJECTED] || 0,
    approved_surahs: approvedSurahs.size,
    significant: significant.length,
    significant_approved: significant.filter((r) => r.review_status === STATUS.APPROVED).length,
    significant_ready: significant.filter(
      (r) => r.review_status === STATUS.APPROVED && r.guard_human && r.reviewer,
    ).length,
    approved_pending_guard: approved.filter((r) => !(r.guard_human && r.reviewer)).length,
    candidates: candidates.length,
    candidate_approved: approvedCandidates.length,
    children: (state.children || []).length,
    archived: allRecords().filter((r) => r.archived).length,
    duplicate_groups_pending: activeRecords().filter(
      (r) => r.review_status !== STATUS.REJECTED && duplicateGroups(r).length > 0 && !r.duplicate_reviewed,
    ).length,
    heterogeneous_pending: activeRecords().filter(
      (r) =>
        r.classification === "لفظي" &&
        r.shared_in_all_positions === false &&
        r.review_status !== STATUS.REJECTED &&
        !r.split_into?.length,
    ).length,
    updated_at: state.updated_at,
  };
};

/* ---------------- بناء سجل مفكك ---------------- */
const buildSplitRecord = (parent, refs, index) => {
  const positions = refs.map((ref) => {
    const [s, a] = ref.split(":").map(Number);
    return { surah: s, ayah: a, ref, surah_name: surahName.get(s), text: ayahText.get(ref) || "" };
  });
  const words = positions.map((p) => tokenize(p.text));
  let best = { i: 0, j: 1, length: 0, run: { length: 0, startA: 0, startB: 0 } };
  for (let i = 0; i < positions.length; i += 1) {
    for (let j = i + 1; j < positions.length; j += 1) {
      const run = longestRun(words[i], words[j]);
      if (run.length > best.length) best = { i, j, length: run.length, run };
    }
  }
  const anchor = positions[best.i];
  const sharedRaw = words[best.i].slice(best.run.startA, best.run.startA + best.length).map((w) => w.raw);
  const sharedNorm = words[best.i].slice(best.run.startA, best.run.startA + best.length).map((w) => w.norm);
  const runs = positions.map((_, k) => (sharedNorm.length ? findRun(words[k], sharedNorm) : -1));
  const differences = positions.map((position, k) => {
    const at = runs[k];
    if (at < 0) {
      return { ref: position.ref, before: [], after: [], words: words[k].map((w) => w.raw), note: "المقطع غير موجود" };
    }
    const before = words[k].slice(0, at).map((w) => w.raw);
    const after = words[k].slice(at + sharedNorm.length).map((w) => w.raw);
    return { ref: position.ref, before, after, words: [...before, ...after], note: "" };
  });
  const prefix = (() => {
    let n = 0;
    while (n < words[best.i].length && n < words[best.j].length && words[best.i][n].norm === words[best.j][n].norm) n += 1;
    return n;
  })();
  const suffix = (() => {
    let n = 0;
    while (
      n < words[best.i].length &&
      n < words[best.j].length &&
      words[best.i][words[best.i].length - 1 - n].norm === words[best.j][words[best.j].length - 1 - n].norm
    ) n += 1;
    return n;
  })();
  const sameSurah = new Set(positions.map((p) => p.surah)).size === 1;
  const firstAyah = positions.some((p) => p.ayah === 1);
  let type = "متشابهات لفظية";
  if (best.length < 2) type = "تشابه معنوي (بلا مقطع لفظي مشترك)";
  else if (firstAyah) type = "أوائل السور";
  else if (prefix >= 2) type = "متشابهات بدايات الآيات";
  else if (suffix >= 2) type = "متشابهات خواتيم الآيات";
  else if (best.length >= 3) type = "تكرار العبارات والمقاطع";
  const guardLocator = positions.map((position, k) => {
    const at = runs[k];
    return {
      ref: position.ref,
      before: at >= 0 ? words[k].slice(Math.max(0, at - 2), at).map((w) => w.raw).join(" ") : "",
      after: at >= 0 ? words[k].slice(at + sharedNorm.length, at + sharedNorm.length + 2).map((w) => w.raw).join(" ") : "",
    };
  });
  return {
    id: `${parent.id}-s${index + 1}`,
    classification: type.startsWith("تشابه معنوي") ? "موضوعي" : "لفظي",
    type,
    subtype: null,
    scope: sameSurah ? "داخل السورة" : "بين السور",
    surahs: [...new Set(positions.map((p) => p.surah))],
    ayah_refs: positions.map((p) => p.ref),
    positions,
    shared_phrase: sharedRaw.join(" "),
    shared_phrase_stored: "",
    shared_words: sharedNorm.length,
    similarity: Number((sharedNorm.length / Math.max(...words.map((w) => w.length), 1)).toFixed(3)),
    differences,
    note: parent.note || "",
    guard: Boolean(parent.note),
    guard_auto: guardLocator
      .map((item) => `${item.ref}: قبل «${item.before || "أول الآية"}» / بعد «${item.after || "آخر الآية"}»`)
      .join(" | "),
    guard_locator: guardLocator,
    guard_source: parent.note ? "المصدر (بشري)" : "محسوب من النص",
    difficulty: parent.difficulty || 3,
    status: "للمراجعة",
    confidence: "متوسطة",
    review_status: STATUS.REVIEW,
    review_reasons: ["مجموعة ناتجة عن تفكيك — تحتاج اعتمادًا بشريًا"],
    text_verified: positions.every((p) => p.text && p.text === ayahText.get(p.ref)),
    refs_valid: positions.length >= 2,
    shared_in_all_positions: positions.length > 1 && runs.every((i) => i >= 0),
    identical_pairs: 0,
    has_identical_pairs: false,
    human_evidence: [],
    provenance: `تفكيك من ${parent.id}`,
    verified_against: parent.verified_against,
    source_license: parent.source_license,
    sources: parent.sources,
    split_from: parent.id,
    created_by: "أداة المراجعة",
  };
};

const suggestSplit = (record) => {
  const words = record.positions.map((p) => tokenize(p.text));
  const remaining = new Set(record.positions.map((_, i) => i));
  const groups = [];
  while (remaining.size) {
    let best = null;
    const list = [...remaining];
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

/* ---------------- HTTP ---------------- */
const server = createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const json = (status, value) => {
    res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
    res.end(JSON.stringify(value));
  };
  const body = async () => {
    let text = "";
    for await (const chunk of req) {
      text += chunk;
      if (text.length > 2_000_000) throw new Error("too large");
    }
    return text ? JSON.parse(text) : {};
  };
  const method = req.method || "GET";

  try {
    if (url.pathname.startsWith("/api/")) {
      if (url.pathname === "/api/stats" && method === "GET") return json(200, stats());

      if (url.pathname === "/api/dataset" && method === "GET") {
        return json(200, {
          records: activeRecords().map(compact),
          candidates: candidateRecords().map(compact),
          stats: stats(),
          meta: { mushaf: "حفص — Quranpedia mushafs-1", generated_at: new Date().toISOString() },
        });
      }

      if (url.pathname.startsWith("/api/record/") && method === "GET") {
        const id = decodeURIComponent(url.pathname.slice("/api/record/".length));
        const record =
          activeRecords().find((r) => r.id === id) ||
          allRecords().find((r) => r.id === id) ||
          candidateRecords().find((r) => r.id === id);
        if (!record) return json(404, { error: "السجل غير موجود" });
        const decision = state.decisions[id];
        return json(200, {
          record: {
            ...record,
            positions: buildTokens(record),
            duplicate_text_groups: duplicateGroups(record),
            history: decision?.history || [],
          },
          suggestion: record.classification === "لفظي" ? suggestSplit(record) : [],
        });
      }

      if (url.pathname === "/api/review" && method === "POST") {
        const { id, action, reviewer, guard = "", note = "", reason = "" } = await body();
        const record = activeRecords().find((r) => r.id === id) || candidates.find((r) => r.id === id);
        if (!record) return json(404, { error: "السجل غير موجود" });
        if (record.archived) return json(400, { error: "السجل مفكك أو مؤرشف" });
        const name = String(reviewer || "").trim();
        if (name.length < 2) return json(400, { error: "اكتب اسم المراجع" });
        const next = {
          ...(state.decisions[id] || {}),
          reviewer: name,
          updated_at: new Date().toISOString(),
        };
        const before = {
          review_status: record.review_status,
          guard: record.guard_human || "",
          note: record.note || "",
        };
        if (action === "approve") {
          const guardText = String(guard || "").trim();
          if (guardText.length < 10) return json(400, { error: "ضابط الحفظ مطلوب، 10 أحرف على الأقل" });
          if (!record.text_verified) return json(400, { error: "نص السجل غير مطابق للمصحف" });
          if (record.classification === "لفظي") {
            if (record.shared_words < 2) return json(400, { error: "المقطع المشترك أقل من كلمتين" });
            if (record.shared_in_all_positions !== true) return json(400, { error: "المواضع غير متجانسة: استخدم التفكيك أولًا" });
          }
          const duplicates = duplicateGroups(record);
          if (duplicates.length && !record.duplicate_reviewed) return json(400, { error: "راجع المواضع المتطابقة أولًا" });
          next.review_status = STATUS.APPROVED;
          next.guard = guardText;
          next.note = String(note ?? record.note ?? "").trim();
          next.review_reasons = [];
        } else if (action === "auto") {
          next.review_status = STATUS.AUTO;
          next.review_reasons = ["متحقق آليًا: النص صحيح، والاعتماد البشري لم يكتمل"];
        } else if (action === "review") {
          next.review_status = STATUS.REVIEW;
          next.review_reasons = [String(reason || "أعاد المراجع السجل لقائمة المراجعة")];
        } else if (action === "reject") {
          const why = String(reason || note || "").trim();
          if (why.length < 3) return json(400, { error: "اكتب سبب الرفض" });
          next.review_status = STATUS.REJECTED;
          next.review_reasons = [why];
        } else {
          return json(400, { error: "إجراء غير معروف" });
        }
        next.history = [
          ...(state.decisions[id]?.history || []),
          {
            at: next.updated_at,
            reviewer: name,
            action,
            before,
            after: { review_status: next.review_status, guard: next.guard || "", note: next.note || "", reason: String(reason || "") },
          },
        ].slice(-50);
        state.decisions[id] = next;
        saveState();
        appendHistory({ id, collection: candidates.some((c) => c.id === id) ? "candidate" : "record", action, reviewer: name, before, after: next, reason: String(reason || "") });
        return json(200, { ok: true, record: compact(applyDecision(record, next)), stats: stats() });
      }

      if (url.pathname === "/api/duplicates" && method === "POST") {
        const { id, reviewer, note = "" } = await body();
        const record = activeRecords().find((r) => r.id === id);
        if (!record) return json(404, { error: "السجل غير موجود" });
        const name = String(reviewer || "").trim();
        if (name.length < 2) return json(400, { error: "اكتب اسم المراجع" });
        const groups = duplicateGroups(record);
        if (!groups.length) return json(400, { error: "لا يوجد نص متطابق في هذا السجل" });
        const next = {
          ...(state.decisions[id] || {}),
          reviewer: name,
          updated_at: new Date().toISOString(),
          duplicate_reviewed: true,
          duplicate_text_groups: groups,
          duplicate_note: String(note || "").trim(),
        };
        state.decisions[id] = next;
        saveState();
        appendHistory({ id, action: "duplicates", reviewer: name, groups });
        return json(200, { ok: true, groups, stats: stats() });
      }

      if (url.pathname === "/api/split" && method === "POST") {
        const { id, groups = [], excluded = [], reviewer, note = "" } = await body();
        const parent = activeRecords().find((r) => r.id === id);
        if (!parent) return json(404, { error: "السجل غير موجود" });
        const name = String(reviewer || "").trim();
        if (name.length < 2) return json(400, { error: "اكتب اسم المراجع" });
        const allRefs = new Set(parent.ayah_refs);
        const used = new Set();
        const cleanGroups = [];
        for (const group of groups) {
          const refs = [...new Set(group.map((r) => String(r).trim()).filter(Boolean))];
          if (refs.length < 2) return json(400, { error: "كل مجموعة تحتاج موضعين على الأقل" });
          for (const ref of refs) {
            if (!allRefs.has(ref)) return json(400, { error: `المرجع ${ref} ليس في السجل` });
            if (used.has(ref)) return json(400, { error: `المرجع ${ref} مكرر في أكثر من مجموعة` });
            used.add(ref);
          }
          cleanGroups.push(refs);
        }
        for (const ref of excluded) {
          if (!allRefs.has(ref)) return json(400, { error: `المرجع المستبعد ${ref} ليس في السجل` });
          if (used.has(ref)) return json(400, { error: `المرجع ${ref} مكرر` });
          used.add(ref);
        }
        if (used.size !== allRefs.size) {
          return json(400, { error: "وزّع كل المواضع: إما في مجموعة أو في المستبعد" });
        }
        const children = cleanGroups.map((refs, index) => buildSplitRecord(parent, refs, index));
        state.children = [...(state.children || []), ...children];
        const now = new Date().toISOString();
        state.decisions[id] = {
          ...(state.decisions[id] || {}),
          reviewer: name,
          updated_at: now,
          archived: true,
          split_into: children.map((child) => child.id),
          excluded_refs: excluded,
          split_note: String(note || "").trim(),
          history: [
            ...(state.decisions[id]?.history || []),
            { at: now, reviewer: name, action: "split", children: children.map((c) => ({ id: c.id, refs: c.ayah_refs })), excluded },
          ],
        };
        saveState();
        appendHistory({ id, action: "split", reviewer: name, children: children.map((c) => ({ id: c.id, refs: c.ayah_refs })), excluded });
        return json(200, { ok: true, children: children.map(compact), stats: stats() });
      }

      if (url.pathname === "/api/export" && method === "POST") {
        const { reviewer = "" } = await body();
        const records = [...activeRecords(), ...candidateRecords()];
        const approvedAll = records.filter(
          (r) => r.review_status === STATUS.APPROVED && r.classification === "لفظي",
        );
        /* البنك لا يقبل إلا من أكد ضابطه مراجع بشري داخل الأداة. */
        const approved = approvedAll
          .filter((r) => r.guard_human && r.guard_human.length >= 10 && r.reviewer)
          .map((r) => ({
            ...r,
            bank_ready: true,
            approved_by: r.reviewer,
            approved_at: r.reviewed_at,
            guard: r.guard_human,
          }));
        const pendingGuard = approvedAll.filter((r) => !approved.some((item) => item.id === r.id));
        writeFileSync(join(REVIEW_DIR, "approved-human.json"), JSON.stringify(approved, null, 1));
        writeFileSync(join(REVIEW_DIR, "reviewed-all.json"), JSON.stringify(records, null, 1));
        const summary = stats();
        const lines = [
          "# تقدم المراجعة البشرية — موسوعة متشابهات ثمار",
          "",
          `آخر تصدير: ${new Date().toISOString()}`,
          `المراجع: ${reviewer || "(غير محدد)"}`,
          "",
          "| الحالة | العدد |",
          "| --- | --- |",
          `| معتمد بشريًا | ${summary.counts[STATUS.APPROVED] || 0} |`,
          `| متحقق آليًا فقط | ${summary.counts[STATUS.AUTO] || 0} |`,
          `| يحتاج مراجعة | ${summary.counts[STATUS.REVIEW] || 0} |`,
          `| مرفوض | ${summary.counts[STATUS.REJECTED] || 0} |`,
          "",
          `- مجموعات لفظية جاهزة للبنك: ${approved.length}`,
          `- معتمدة من المصدر وتنتظر تأكيد الضابط: ${pendingGuard.length}`,
          `- سور مغطاة باعتماد بشري: ${summary.approved_surahs}/114`,
          `- مجموعات غير متجانسة بانتظار التفكيك: ${summary.heterogeneous_pending}`,
          `- مجموعات بها نص متطابق بانتظار المراجعة: ${summary.duplicate_groups_pending}`,
          `- مجموعات ناتجة عن تفكيك: ${summary.children}`,
          "",
          "لا تدخل في بنك المحترفين إلا السجلات في `approved-human.json`.",
        ];
        writeFileSync(join(REVIEW_DIR, "progress.md"), lines.join("\n"));
        return json(200, { ok: true, approved: approved.length, pending_guard: pendingGuard.length, summary });
      }

      if (url.pathname === "/api/history" && method === "GET") {
        const id = url.searchParams.get("id");
        const lines = existsSync(HISTORY_FILE)
          ? readFileSync(HISTORY_FILE, "utf8").split("\n").filter(Boolean)
          : [];
        const entries = lines
          .map((line) => {
            try {
              return JSON.parse(line);
            } catch {
              return null;
            }
          })
          .filter((entry) => entry && (!id || entry.id === id))
          .slice(-200);
        return json(200, { entries });
      }

      return json(404, { error: "مسار غير معروف" });
    }

    /* الملفات الثابتة */
    const requested = url.pathname === "/" ? "/index.html" : url.pathname;
    const filePath = normalize(join(STATIC_DIR, requested));
    if (!filePath.startsWith(STATIC_DIR) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      res.writeHead(404, { "content-type": "text/plain; charset=utf-8" });
      return res.end("غير موجود");
    }
    const type =
      extname(filePath) === ".css"
        ? "text/css; charset=utf-8"
        : extname(filePath) === ".js"
          ? "text/javascript; charset=utf-8"
          : "text/html; charset=utf-8";
    res.writeHead(200, { "content-type": type, "cache-control": "no-store" });
    res.end(readFileSync(filePath));
  } catch (error) {
    json(500, { error: String(error?.message || error) });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`مراجعة متشابهات ثمار: http://${HOST}:${PORT}`);
  console.log(`بيانات المراجعة: ${REVIEW_DIR}`);
});
