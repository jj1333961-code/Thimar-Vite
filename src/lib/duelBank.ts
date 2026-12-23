/**
 * بنك أسئلة التحدي: 100,000 سؤال مولّدة مسبقًا لكل السور والمستويات.
 *
 * الملفات مضغوطة في public/duel-bank، تُحمَّل عند الطلب فقط.
 * النطاقات: سورة واحدة، أو أجزاء، أو القرآن كاملًا (نأخذ عيّنة من السور).
 */
import { juzStarts, surahsForJuzs } from "../data/juzSurahs";
import { surahs } from "../data/surahs";
import type { DuelQuestion, DuelScope, DuelSettings } from "./duel";
import { UNIFIED_QUESTION_TYPES, distributeQuestions, scopeJuzChunks, similarOptions, typeAllowed } from "./duel";

type BankItem = {
  id: string;
  t: string;
  l: 1 | 2 | 3;
  q: string;
  o: string[];
  a: string;
  r: string;
  w?: string[];
  /** سؤال صعب مضاف يدويًا: لا تُعاد صياغة خياراته. */
  x?: 1;
  /** سؤال مولّد آليًا: خياراته محسوبة، لا تُعد صياغتها. */
  k?: 1;
  /** سؤال محترف آلي: يُقدَّم مع الأسئلة الصعبة. */
  h?: 1;
  /** سجل المتشابهات الذي وُلد منه السؤال. */
  mutashabih_id?: string;
  confidence?: number;
  /** نوع سؤال المتشابهات الآلي: guard/order/word/cross/diff/complete/position. */
  kind?: string;
};

type BankFile = { s: number; name: string; items: BankItem[] };

const cache = new Map<number, BankItem[]>();
const pending = new Map<number, Promise<BankItem[] | null>>();
const BASE = import.meta.env.BASE_URL || "/";
/* إصدار ملفات البنك: يتغير مع كل توليد جديد حتى لا يعرض المتصفح نسخة قديمة. */
const BANK_VERSION = "4";
const MUTASHABIHAT_VERSION = "2";
let mutashabihatCache: BankItem[] | null = null;
let mutashabihatPending: Promise<BankItem[]> | null = null;

/** بنك المتشابهات الآلي للمستوى المحترف. ملف مستقل عن بنك السور. */
async function loadMutashabihatExpert(): Promise<BankItem[]> {
  if (mutashabihatCache) return mutashabihatCache;
  if (mutashabihatPending) return mutashabihatPending;
  mutashabihatPending = (async () => {
    try {
      /* البصمة من البيان تكسر التخزين المؤقت بعد كل نشر آلي. */
      let version = MUTASHABIHAT_VERSION;
      try {
        const manifest = await fetch(`${BASE}duel-bank/mutashabihat-manifest.json`, {
          cache: "no-store",
        });
        if (manifest.ok) {
          const info = (await manifest.json()) as { sha256?: string };
          if (info.sha256) version = info.sha256.slice(0, 12);
        }
      } catch {
        /* نكمل بالنسخة الثابتة. */
      }
      const response = await fetch(
        `${BASE}duel-bank/mutashabihat-expert.json.gz?v=${version}`,
      );
      if (!response.ok) return [];
      const buffer = await response.arrayBuffer();
      const parsed = JSON.parse(await decodeBank(buffer)) as { items?: BankItem[] };
      const items = (parsed.items ?? []).filter((item) => item.l === 3);
      mutashabihatCache = items;
      return items;
    } catch {
      return [];
    } finally {
      mutashabihatPending = null;
    }
  })();
  return mutashabihatPending;
}

function juzOfAyah(surah: number, ayah: number): number {
  let found = 1;
  for (const start of juzStarts) {
    if (start.surah < surah || (start.surah === surah && start.ayah <= ayah)) found = start.juz;
  }
  return found;
}

function seeded(seed: number): () => number {
  let value = seed || 7;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function shuffled<T>(list: T[], rng: () => number): T[] {
  const copy = [...list];
  for (let index = copy.length - 1; index > 0; index -= 1) {
    const swap = Math.floor(rng() * (index + 1));
    [copy[index], copy[swap]] = [copy[swap], copy[index]];
  }
  return copy;
}

/**
 * نص الملف: بعض الخوادم تفكّ ضغط .gz تلقائيًا فيصل JSON نصًا عاديًا،
 * وبعضها يرسله مضغوطًا. نجرب الاثنين حتى لا يفشل البنك ويعود التحميل البطيء.
 */
async function decodeBank(buffer: ArrayBuffer): Promise<string> {
  if (typeof DecompressionStream !== "undefined") {
    try {
      const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
      return await new Response(stream).text();
    } catch {
      /* ليس gzip: نقرأه نصًا عاديًا. */
    }
  }
  return new TextDecoder().decode(buffer);
}

async function loadSurahBank(surah: number): Promise<BankItem[] | null> {
  if (cache.has(surah)) return cache.get(surah)!;
  if (pending.has(surah)) return pending.get(surah)!;
  const task = (async () => {
    try {
      const response = await fetch(
        `${BASE}duel-bank/surah-${String(surah).padStart(3, "0")}.json.gz?v=${BANK_VERSION}`,
      );
      if (!response.ok) return null;
      const buffer = await response.arrayBuffer();
      const parsed = JSON.parse(await decodeBank(buffer)) as BankFile;
      if (!Array.isArray(parsed.items)) return null;
      cache.set(surah, parsed.items);
      return parsed.items;
    } catch {
      return null;
    } finally {
      pending.delete(surah);
    }
  })();
  pending.set(surah, task);
  return task;
}

/** السور التي نحتاج تحميلها لهذا النطاق. عيّنة محدودة حتى لا نحمّل ملفات كثيرة. */
function surahsToLoad(scope: DuelScope, seed: number, limit: number): number[] {
  const all =
    scope.kind === "full"
      ? Array.from({ length: 114 }, (_, index) => index + 1)
      : scope.kind === "juz"
        ? surahsForJuzs(scope.juzs)
        : scope.surahs;
  const valid = all.filter((surah) => surah >= 1 && surah <= 114);
  if (valid.length <= limit) return valid;
  return shuffled(valid, seeded(seed ^ 0x51ed)).slice(0, limit);
}

function ayahRangeOf(item: BankItem): { surah: number; from: number; to: number } | null {
  const match = item.id.match(/^b(\d+)-(\d+)-/);
  if (!match) return null;
  const surah = Number(match[1]);
  const from = Number(match[2]);
  const range = item.r.match(/الآيات (\d+)–(\d+)/);
  const to = range ? Number(range[2]) : from;
  return { surah, from, to };
}

function inScope(item: BankItem, scope: DuelScope): boolean {
  /* الأسئلة العامة المضافة يدويًا تصلح لأي نطاق. */
  if (item.x) return true;
  const range = ayahRangeOf(item);
  if (!range) return false;
  if (scope.kind === "surah") return scope.surahs.includes(range.surah);
  if (scope.kind === "juz") {
    for (let ayah = range.from; ayah <= range.to; ayah += 1) {
      if (!scope.juzs.includes(juzOfAyah(range.surah, ayah))) return false;
    }
    return true;
  }
  return true;
}

/** كلمات الآية داخل نص السؤال (بين «»). */
function promptAyahWords(item: BankItem): number {
  const match = item.q.match(/«([^»]+)»/);
  if (!match) return 0;
  return match[1].split(/\s+/).filter(Boolean).length;
}

/** سؤال صعب: محفوظ يدويًا، أو استرجاع آية مجاورة، أو آية طويلة. */
function isHardItem(item: BankItem): boolean {
  if (item.x || item.h || item.mutashabih_id) return true;
  if (item.t === "writeprev" || item.t === "writenext" || item.t === "prevayah") return true;
  return promptAyahWords(item) >= 12;
}

/**
 * كل آية تُنسب لمستوى واحد فقط، حتى لا تتكرر أسئلة الآية نفسها في كل المستويات.
 * الأسئلة المحفوظة يدويًا والمتشابهات تبقى لمستوى المحترف.
 */
function levelOwnsItem(item: BankItem, level: number): boolean {
  if (item.x || item.h || item.mutashabih_id) return true;
  /* بصمة من نص السؤال والإجابة: نسخ المستويات للسؤال نفسه تذهب لمستوى واحد. */
  const base = `${item.t}|${item.q}|${item.a}`;
  let hash = 2166136261;
  for (let index = 0; index < base.length; index += 1) {
    hash ^= base.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return ((hash >>> 0) % 3) + 1 === level;
}

function bankType(item: BankItem): string {
  if (item.mutashabih_id || item.kind) return "mutashabihat";
  return item.t ?? "mcq";
}

function hashText(value: string): number {
  let hash = 2166136261;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function surahFromReference(ref: string): string {
  const match = String(ref ?? "").match(/سورة\s+(.+?)(?:\s*·|\s*—|\s*$)/);
  return match ? match[1].trim() : "";
}

function quotedParts(text: string): string[] {
  return [...String(text ?? "").matchAll(/«([^»]+)»/g)].map((match) => match[1].trim()).filter(Boolean);
}

/**
 * إعادة صياغة أسئلة المتشابهات: إظهار الآية المتشابهة وطلب كتابة/اختيار اسم السورة،
 * أو عرض جزء من الآية وطلب إكماله باختيار التكملة الصحيحة. لا يُكشف اسم السورة في السؤال.
 */
function rewriteMutashabih(item: BankItem, question: DuelQuestion): void {
  const kind = item.kind ?? "";
  if (!item.mutashabih_id && !kind) return;
  const hash = hashText(item.id);
  const surah = surahFromReference(item.r);
  const quotes = quotedParts(item.q);

  /* الإكمال والكلمة الناقصة: بعضها يصير سؤال اسم سورة (كتابة أو اختيار). */
  if (surah && (kind === "complete" || kind === "word") && hash % 3 === 0) {
    const quote = quotes[0] ?? "";
    const full =
      kind === "complete"
        ? `${quote.replace(/\s*…\s*$/, "").trim()} ${item.a}`.trim()
        : quote.replace(/_{2,}/g, item.a).trim();
    if (full.length > 6 && full.includes(item.a)) {
      if ((hash >> 3) % 2 === 0) {
        question.type = "write";
        question.qtype = "mutashabihat";
        question.options = [];
        question.prompt = `اكتب اسم السورة التي وردت فيها هذه الآية المتشابهة:\n«${full}»`;
      } else {
        const names = surahs.map((entry) => entry.name);
        const picked = similarOptions(surah, names, seeded(hash ^ 0xabc), 5);
        question.type = "choice";
        question.qtype = "mutashabihat";
        question.options = picked.includes(surah) ? picked : [surah, ...picked.filter((name) => name !== surah)].slice(0, 5);
        question.prompt = `اختر اسم السورة التي وردت فيها هذه الآية المتشابهة:\n«${full}»`;
      }
      question.answer = surah;
      question.words = undefined;
      question.fixed = true;
      return;
    }
  }

  if (kind === "complete") {
    question.prompt = question.prompt.replace(/^أكمل الآية من سورة [^:]+:/, "أكمل الآية المتشابهة:");
  } else if (kind === "word") {
    question.prompt = question.prompt.replace(/^أكمل الكلمة الناقصة في الآية من سورة [^:]+:/, "أكمل الكلمة الناقصة في الآية المتشابهة:");
  } else if (kind === "order") {
    question.prompt = "رتّب الكلمات لتكوين المقطع المتشابه.";
    return;
  } else if (kind === "guard" || kind === "diff") {
    const phrase = quotes[0] ?? "";
    if (phrase) question.prompt = `أكمل الفراغ قبل المقطع في الآية المتشابهة:\n«__ ${phrase}»`;
  } else if (kind === "cross" || kind === "position") {
    const phrase = quotes[0] ?? "";
    const ayahText = quotes[quotes.length - 1] ?? "";
    if (phrase && ayahText && phrase !== ayahText) {
      question.prompt = `أي آية تشابه هذه الآية في المقطع «${phrase}»؟\n«${ayahText}»`;
    } else if (ayahText) {
      question.prompt = `اختر الآية المشابهة:\n«${ayahText}»`;
    }
  }
  if (question.type === "choice") question.qtype = "mutashabihat";
}

function toQuestion(item: BankItem): DuelQuestion {
  const question: DuelQuestion = {
    id: item.id,
    type:
      item.t === "order"
        ? "order"
        : item.t === "write" || item.t === "writeprev" || item.t === "writenext"
          ? "write"
          : "choice",
    qtype: UNIFIED_QUESTION_TYPES.includes(item.t as (typeof UNIFIED_QUESTION_TYPES)[number])
      ? (item.t as (typeof UNIFIED_QUESTION_TYPES)[number])
      : "mcq",
    difficulty: item.l,
    prompt: item.q,
    options: item.o ?? [],
    answer: item.a,
    words: item.w,
    reference: item.r,
    hard: isHardItem(item) ? true : undefined,
    /* خيارات الأسئلة المحفوظة تبقى كما هي. */
    fixed: item.x || item.k ? true : undefined,
  };
  /* «رتّب الكلمات»: لا نعرض الآية كاملة ولا اسم السورة قبل الحل. */
  if (item.t === "order" && question.prompt.startsWith("رتّب الكلمات")) {
    question.prompt = "رتّب الكلمات لتكوين الآية.";
  }
  rewriteMutashabih(item, question);
  return question;
}

/** أسئلة نطاق واحد من البنك، مع توزيع على الأنواع وتنويع الآيات. */
function selectQuestions(items: BankItem[], count: number, seed: number, expert = false): DuelQuestion[] {
  if (!items.length) return [];
  const rng = seeded(seed ^ 0x9e3779b9);
  /* المحترف: الأسئلة الصعبة أولًا، وكل الجولة صعبة متى توفّر العدد.
     إن قلّت الأسئلة الصعبة في نطاق صغير نكمل من بقية أسئلة المستوى حتى لا تقل الجولة عن العدد. */
  const source = items;
  const hardFirst = expert ? source.filter(isHardItem) : [];
  /* إجابات النوع نفسه، لاختيار خيارات قريبة من الإجابة. */
  const answersByType = new Map<string, string[]>();
  for (const item of items) {
    const key = bankType(item);
    const list = answersByType.get(key);
    if (list) list.push(item.a);
    else answersByType.set(key, [item.a]);
  }

  const target = Math.min(count, source.length);
  const selected: DuelQuestion[] = [];
  const usedIds = new Set<string>();
  const usedAyahs = new Set<string>();
  const usedContent = new Set<string>();
  const ayahKey = (item: BankItem) => item.id.split("-").slice(0, 2).join("-");

  /* اختيار متوازن على الأنواع داخل مجموعة واحدة. */
  const pickFrom = (pool: BankItem[], limit: number) => {
    if (!pool.length || selected.length >= limit) return;
    const byType = new Map<string, BankItem[]>();
    for (const item of pool) {
      const key = bankType(item);
      const list = byType.get(key);
      if (list) list.push(item);
      else byType.set(key, [item]);
    }
    const types = shuffled([...byType.keys()], rng);
    const indices = new Map(types.map((type) => [type, 0]));
    let progress = true;
    while (selected.length < limit && progress) {
      progress = false;
      for (const type of types) {
        if (selected.length >= limit) break;
        const list = byType.get(type)!;
        const index = indices.get(type)!;
        if (index >= list.length) continue;
        const contentKey = (entry: BankItem) => `${entry.t}|${entry.q}|${entry.a}`;
        let pick = index;
        while (
          pick < list.length &&
          (usedIds.has(list[pick].id) ||
            usedAyahs.has(ayahKey(list[pick])) ||
            usedContent.has(contentKey(list[pick])))
        ) {
          pick += 1;
        }
        if (pick >= list.length) pick = index;
        const item = list[pick];
        indices.set(type, pick + 1);
        progress = true;
        if (usedIds.has(item.id) || usedContent.has(contentKey(item))) continue;
        const question = toQuestion(item);
        /* لا نكرر نص السؤال نفسه مرتين في المباراة. */
        if (selected.some((existing) => existing.prompt === question.prompt)) continue;
        selected.push(question);
        usedIds.add(item.id);
        usedAyahs.add(ayahKey(item));
        usedContent.add(contentKey(item));
      }
    }
  };

  /* المحترف: نملأ الجولة من الأسئلة الصعبة أولًا، ثم نكمل ببقية أسئلة المستوى إن قلّ العدد. */
  if (expert) pickFrom(shuffled(hardFirst, rng), Math.min(target, hardFirst.length));
  pickFrom(
    shuffled(
      items.filter((item) => !usedIds.has(item.id)),
      rng,
    ),
    target,
  );

  /* الخيارات المتشابهة للأسئلة المختارة فقط، حتى يبقى البناء سريعًا. */
  const samples = new Map<string, string[]>();
  /* أسئلة اسم السورة: الخيارات أسماء سور فقط، لا كلمات آيات. */
  const surahNames = surahs.map((item) => item.name);
  const textAnswers = items
    .filter((item) => item.t !== "surahname" && item.t !== "mutashabihat")
    .map((item) => item.a)
    .filter(Boolean);
  for (const question of selected) {
    if (question.fixed) continue;
    if (question.type !== "choice" || question.qtype === "truefalse" || question.options.length < 2) continue;
    const key = question.qtype ?? "mcq";
    let sample = samples.get(key);
    if (!sample) {
      /* إجابات النوع نفسه أولًا؛ وإن قلّت نكمل من الجنس نفسه فقط. */
      const names = key === "surahname" || key === "mutashabihat";
      const own = answersByType.get(key) ?? [];
      const pool = names ? surahNames : own.length > 5 ? own : textAnswers;
      sample = pool.length > 400 ? shuffled(pool, rng).slice(0, 400) : pool;
      samples.set(key, sample);
    }
    /* خمسة اختيارات متشابهة دائمًا (صح/خطأ مُستبعد قبل هذا السطر). */
    const wanted = 5;
    if (new Set(sample).size <= wanted) continue;
    question.options = similarOptions(question.answer, sample, rng, wanted);
  }
  return selected;
}

type BankJob = { scope: DuelScope; count: number; seed: number; surahs: number[] };

/**
 * أسئلة البنك لنطاق ومستوى محددين.
 * النطاق بالأجزاء يُقسَّم إلى كتل من 8 أجزاء، ويأخذ كل جزء من الكتلة حصته.
 * تُرجع ما توفّر فقط، وليست فارغة إلا إن فشل التحميل كله.
 */
export async function loadBankQuestions(
  settings: DuelSettings,
  seed: number,
  onProgress?: (fraction: number) => void,
): Promise<DuelQuestion[]> {
  const level = settings.level === "beginner" ? 1 : settings.level === "intermediate" ? 2 : 3;
  const chunks = scopeJuzChunks(settings.scope);
  const shares = chunks.length > 1 ? distributeQuestions(settings.count, chunks.length) : [];
  const jobs: BankJob[] = [];

  if (shares.length) {
    chunks.forEach((chunk, index) => {
      if (!shares[index]) return;
      const jobSeed = (seed + index * 104729) >>> 0;
      const scope: DuelScope = { kind: "juz", juzs: chunk, surahs: [] };
      jobs.push({ scope, count: shares[index], seed: jobSeed, surahs: surahsToLoad(scope, jobSeed, 6) });
    });
  } else {
    jobs.push({
      scope: settings.scope,
      count: settings.count,
      seed,
      surahs: surahsToLoad(settings.scope, seed, 12),
    });
  }

  const totalFiles = jobs.reduce((sum, job) => sum + job.surahs.length, 0);
  if (!totalFiles) return [];
  const mutashabihat = level === 3 ? await loadMutashabihatExpert() : [];

  let loaded = 0;
  onProgress?.(0);
  const parts = await Promise.all(
    jobs.map(async (job) => {
      const files = await Promise.all(
        job.surahs.map(async (surah) => {
          const file = await loadSurahBank(surah);
          loaded += 1;
          /* نُبقي ١٠٪ للاختيار بعد التحميل. */
          onProgress?.((loaded / totalFiles) * 0.9);
          return file;
        }),
      );
      /* نترك الواجهة ترسم النسبة قبل الاختيار الثقيل. */
      await new Promise((resolve) => window.setTimeout(resolve, 0));
      const scoped: BankItem[] = [];
      for (const file of files) {
        if (!file) continue;
        for (const item of file) {
          /* نوع السؤال المختار في الغرفة، ومنع أسئلة الآية السابقة في غير المحترف. */
          if (item.l === level && inScope(item, job.scope) && typeAllowed(bankType(item), settings)) {
            scoped.push(item);
          }
        }
      }
      if (level === 3) {
        for (const item of mutashabihat) {
          if (inScope(item, job.scope)) scoped.push(item);
        }
      }
      /* نفضّل أسئلة هذا المستوى فقط. إن لم تكفِ في نطاق صغير نكمل ببقية أسئلة المستوى. */
      const owned = scoped.filter((item) => levelOwnsItem(item, level));
      const items = owned.length >= job.count ? owned : scoped;
      return selectQuestions(items, job.count, job.seed, level === 3);
    }),
  );
  onProgress?.(1);
  return parts.flat();
}
