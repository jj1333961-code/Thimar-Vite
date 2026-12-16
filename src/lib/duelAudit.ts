/**
 * أداة فحص محرّك التحدي على الموقع المنشور.
 * تعمل فقط عند فتح الموقع بمعامل ?duelAudit=1، ولا تغيّر أي واجهة.
 * تقرأ نص القرآن المحلي نفسه، وتبني الأسئلة عبر مسار الإنتاج (buildQuestionSet)،
 * ثم تتحقق من النوع والمستوى والنطاق وصحة الإجابة والتوازن والتكرار.
 */
import { surahs } from "../data/surahs";
import { juzStarts, surahAyahCounts } from "../data/juzSurahs";
import {
  DUEL_LEVELS,
  UNIFIED_QUESTION_TYPES,
  buildQuestionSet,
  cleanAyahText,
  validateUnifiedQuestion,
  type DuelLevel,
  type DuelQuestion,
  type DuelScope,
} from "./duel";
import type { Ayah } from "./quran";

type Level = 1 | 2 | 3;

type AuditIssue = {
  scope: string;
  level: DuelLevel;
  qid: string;
  qtype: string;
  reason: string;
};

type AuditRow = {
  scope: string;
  scopeKind: "surah" | "juz" | "full";
  level: DuelLevel;
  requested: number;
  produced: number;
  types: Record<string, number>;
  missingTypes: string[];
  maxTypeGap: number;
  errors: number;
  scopeOk: boolean;
};

type AuditSample = {
  scope: string;
  level: DuelLevel;
  qtype: string;
  prompt: string;
  answer: string;
  reference: string;
  difficulty: number;
};

export type DuelAuditReport = {
  ok: boolean;
  builtAt: string;
  totals: {
    scopes: number;
    questions: number;
    errors: number;
    scopeViolations: number;
    difficultyViolations: number;
    answerViolations: number;
    duplicateViolations: number;
    insufficientScopes: number;
  };
  rows: AuditRow[];
  issues: AuditIssue[];
  samples: AuditSample[];
  determinism: { sameSeedEqual: boolean; differentSeedDiffers: boolean };
};

const normalize = (text: string) =>
  String(text ?? "")
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[آأإٱ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim();

const surahNumberOf = new Map(surahs.map((item, index) => [item.name, index + 1]));

function juzOfAyah(surah: number, ayah: number): number {
  let found = 1;
  for (const start of juzStarts) {
    if (start.surah < surah || (start.surah === surah && start.ayah <= ayah)) found = start.juz;
  }
  return found;
}

async function loadQuranText(): Promise<Record<string, string>> {
  const response = await fetch("/quran/hafs/text.json.gz", { cache: "no-store" });
  if (!response.ok) throw new Error(`تعذّر تحميل نص القرآن (${response.status}).`);
  const buffer = await response.arrayBuffer();
  if (typeof DecompressionStream === "undefined") {
    throw new Error("هذا المتصفح لا يفكّ ضغط gzip.");
  }
  const stream = new Blob([buffer]).stream().pipeThrough(new DecompressionStream("gzip"));
  return JSON.parse(await new Response(stream).text()) as Record<string, string>;
}

function buildPool(text: Record<string, string>, scope: DuelScope): Ayah[] {
  const list: Ayah[] = [];
  for (let surah = 1; surah <= 114; surah += 1) {
    if (scope.kind === "surah" && !scope.surahs.includes(surah)) continue;
    for (let ayah = 1; ayah <= (surahAyahCounts[surah - 1] ?? 0); ayah += 1) {
      const value = text[`${surah}:${ayah}`];
      if (!value) continue;
      const juz = juzOfAyah(surah, ayah);
      if (scope.kind === "juz" && !scope.juzs.includes(juz)) continue;
      list.push({
        number: surah * 1000 + ayah,
        text: cleanAyahText(value),
        surah,
        surahName: surahs[surah - 1]?.name ?? "",
        numberInSurah: ayah,
        juz,
      });
    }
  }
  return list;
}

function parseReference(reference: string): { surah: number; from: number; to: number } | null {
  const single = reference.match(/سورة (.+?) · الآية (\d+)/);
  if (single) {
    const number = surahNumberOf.get(single[1].trim());
    if (!number) return null;
    return { surah: number, from: Number(single[2]), to: Number(single[2]) };
  }
  const range = reference.match(/سورة (.+?) · الآيات (\d+)–(\d+)/);
  if (range) {
    const number = surahNumberOf.get(range[1].trim());
    if (!number) return null;
    return { surah: number, from: Number(range[2]), to: Number(range[3]) };
  }
  return null;
}

const words = (value: string) => normalize(value).split(" ").filter(Boolean);

function checkQuestion(
  question: DuelQuestion,
  levelRank: Level,
  level: DuelLevel,
  scope: DuelScope,
  label: string,
  text: Record<string, string>,
  issues: AuditIssue[],
): { scopeOk: boolean; answerOk: boolean; difficultyOk: boolean } {
  const fail = (reason: string) =>
    issues.push({ scope: label, level, qid: question.id, qtype: question.qtype ?? "?", reason });

  const validation = validateUnifiedQuestion(question);
  if (!validation.ok) fail(`التحقق العام: ${validation.reason}`);

  const qtype = question.qtype ?? "";
  if (!UNIFIED_QUESTION_TYPES.includes(qtype as (typeof UNIFIED_QUESTION_TYPES)[number])) {
    fail(`نوع غير معتمد: ${qtype}`);
  }

  const difficultyOk = question.difficulty === levelRank;
  if (!difficultyOk) fail(`المستوى ${question.difficulty ?? "?"} لا يطابق ${levelRank}`);

  const ref = parseReference(question.reference);
  if (!ref) {
    fail(`مرجع غير مقروء: ${question.reference}`);
    return { scopeOk: false, answerOk: false, difficultyOk };
  }
  const ayahText = cleanAyahText(text[`${ref.surah}:${ref.from}`] ?? "");
  if (!ayahText) fail(`لا توجد آية للمرجع ${question.reference}`);

  let scopeOk = true;
  if (scope.kind === "surah" && !scope.surahs.includes(ref.surah)) {
    scopeOk = false;
    fail(`خارج السورة المحددة: ${ref.surah}`);
  }
  if (scope.kind === "juz") {
    for (let ayah = ref.from; ayah <= ref.to; ayah += 1) {
      if (!scope.juzs.includes(juzOfAyah(ref.surah, ayah))) {
        scopeOk = false;
        fail(`خارج الجزء المحدد: ${ref.surah}:${ayah}`);
      }
    }
  }

  let answerOk = true;
  const no = (reason: string) => {
    answerOk = false;
    fail(reason);
  };

  if (qtype === "surahname" || qtype === "mutashabihat" || qtype === "write") {
    if (question.answer !== surahs[ref.surah - 1]?.name) no(`الجواب ليس السورة الصحيحة: ${question.answer}`);
    if (question.type === "choice") {
      if (!question.options.includes(question.answer)) no("الجواب غير موجود بين الخيارات");
      if (new Set(question.options).size !== question.options.length) no("خيارات مكررة");
    }
  }

  if (qtype === "truefalse") {
    const claimed = question.prompt.match(/من سورة (.+?)؟/)?.[1]?.trim();
    const actual = surahs[ref.surah - 1]?.name ?? "";
    const expected = claimed === actual ? "صح" : "خطأ";
    if (!claimed) no("لم يُقرأ ادعاء السورة");
    else if (question.answer !== expected) no(`الجواب ${question.answer} والصحيح ${expected}`);
  }

  if (qtype === "complete") {
    const prefix = question.prompt.match(/«(.+?) …»/)?.[1]?.trim() ?? "";
    if (!prefix) no("لم يُقرأ مقدمة السؤال");
    else if (normalize(`${prefix} ${question.answer}`) !== normalize(ayahText)) {
      no("الجواب لا يكمل الآية");
    }
    if (!question.options.includes(question.answer)) no("الجواب غير موجود بين الخيارات");
  }

  if (qtype === "mcq") {
    /* المرجع هو الآية التالية، والإجابة نصها. */
    if (normalize(question.answer) !== normalize(ayahText)) no("الجواب ليس الآية التالية");
    if (!/«.+»/.test(question.prompt)) no("السؤال بلا نص آية");
    if (!question.options.includes(question.answer)) no("الجواب غير موجود بين الخيارات");
  }

  if (qtype === "order" && question.type === "order") {
    const answerWords = words(question.answer);
    const pool = (question.words ?? []).map((item) => normalize(item));
    if (!pool.length) no("لا توجد كلمات للترتيب");
    else {
      const sortedPool = [...pool].sort().join("|");
      const sortedAnswer = [...answerWords].sort().join("|");
      if (ref.from === ref.to) {
        const original = words(ayahText).slice(0, answerWords.length);
        if (original.join(" ") !== answerWords.join(" ")) no("الترتيب لا يطابق كلمات الآية");
        if (sortedPool !== sortedAnswer) no("كلمات السؤال ليست نفس كلمات الجواب");
      } else {
        const expected: string[] = [];
        for (let ayah = ref.from; ayah <= ref.to; ayah += 1) {
          const value = text[`${ref.surah}:${ayah}`];
          if (value) expected.push(normalize(cleanAyahText(value)));
        }
        if (answerWords.join(" ") !== expected.join(" ")) no("ترتيب الآيات لا يطابق المصحف");
        if (sortedPool !== [...expected].sort().join("|")) no("آيات السؤال ليست نفس آيات الجواب");
      }
    }
  }

  return { scopeOk, answerOk, difficultyOk };
}

async function auditScope(
  scope: DuelScope,
  label: string,
  level: DuelLevel,
  levelRank: Level,
  count: number,
  pool: Ayah[],
  text: Record<string, string>,
  rows: AuditRow[],
  issues: AuditIssue[],
): Promise<{ questions: number; samples: AuditSample[] }> {
  const questions = await buildQuestionSet(
    async () => pool,
    { level, scope, seconds: 20, count, speed: false },
    987654321,
    [],
  );

  const types: Record<string, number> = {};
  for (const question of questions) {
    const key = question.qtype ?? "?";
    types[key] = (types[key] ?? 0) + 1;
  }
  const counts = Object.values(types);
  const maxTypeGap = counts.length ? Math.max(...counts) - Math.min(...counts) : 0;
  const missingTypes = UNIFIED_QUESTION_TYPES.filter(
    (type) => !questions.some((question) => question.qtype === type),
  );

  let errors = 0;
  let scopeOk = true;
  const ids = new Set<string>();
  const signatures = new Set<string>();
  const samples: AuditSample[] = [];

  for (const question of questions) {
    const before = issues.length;
    const result = checkQuestion(question, levelRank, level, scope, label, text, issues);
    errors += issues.length - before;
    if (!result.scopeOk) scopeOk = false;
    if (ids.has(question.id)) {
      errors += 1;
      issues.push({ scope: label, level, qid: question.id, qtype: question.qtype ?? "?", reason: "معرّف مكرر" });
    }
    ids.add(question.id);
    const signature = `${question.qtype}|${question.qtype === "order" ? question.answer : question.prompt}`;
    if (signatures.has(signature)) {
      errors += 1;
      issues.push({ scope: label, level, qid: question.id, qtype: question.qtype ?? "?", reason: "سؤال مكرر المحتوى" });
    }
    signatures.add(signature);

    const sampleKey = `${question.qtype}`;
    if (samples.length < 7 && !samples.some((item) => item.qtype === sampleKey) && questions.length >= 7) {
      samples.push({
        scope: label,
        level,
        qtype: sampleKey,
        prompt: question.prompt,
        answer: question.answer,
        reference: question.reference,
        difficulty: question.difficulty ?? 0,
      });
    }
  }

  rows.push({
    scope: label,
    scopeKind: scope.kind,
    level,
    requested: count,
    produced: questions.length,
    types,
    missingTypes: [...missingTypes],
    maxTypeGap,
    errors,
    scopeOk,
  });
  return { questions: questions.length, samples };
}

export type DuelAuditOptions = {
  surahs?: number[];
  juzs?: number[];
  levels?: DuelLevel[];
  includeFull?: boolean;
};

/** يفحص النص المعطى (نفس نص القرآن المحلي) بلا شبكة. */
export async function auditWithText(
  text: Record<string, string>,
  options?: DuelAuditOptions,
): Promise<DuelAuditReport> {
  const levels = options?.levels ?? DUEL_LEVELS.map((item) => item.id);
  const surahList = options?.surahs ?? surahs.map((_, index) => index + 1);
  const juzList = options?.juzs ?? Array.from({ length: 30 }, (_, index) => index + 1);
  const rows: AuditRow[] = [];
  const issues: AuditIssue[] = [];
  const samples: AuditSample[] = [];
  let produced = 0;

  const jobs: Array<{ scope: DuelScope; label: string }> = [];
  for (const surah of surahList) {
    jobs.push({ scope: { kind: "surah", surahs: [surah], juzs: [] }, label: `سورة ${surahs[surah - 1]?.name} (${surah})` });
  }
  for (const juz of juzList) {
    jobs.push({ scope: { kind: "juz", juzs: [juz], surahs: [] }, label: `الجزء ${juz}` });
  }
  if (options?.includeFull) {
    jobs.push({ scope: { kind: "full", juzs: [], surahs: [] }, label: "القرآن كاملًا" });
  }

  for (const job of jobs) {
    const pool = buildPool(text, job.scope);
    for (const level of levels) {
      const info = DUEL_LEVELS.find((item) => item.id === level)!;
      const result = await auditScope(
        job.scope,
        job.label,
        level,
        level === "beginner" ? 1 : level === "intermediate" ? 2 : 3,
        info.count,
        pool,
        text,
        rows,
        issues,
      );
      produced += result.questions;
      if (samples.length < 42) samples.push(...result.samples);
    }
  }

  /* حتمية البذرة: نفس البذرة تعطي نفس الأسئلة، والبذرة المختلفة تعطي مجموعة مختلفة. */
  let sameSeedEqual = true;
  let differentSeedDiffers = true;
  try {
    const scope: DuelScope = { kind: "surah", surahs: [2], juzs: [] };
    const pool = buildPool(text, scope);
    const settings = { level: "intermediate" as DuelLevel, scope, seconds: 20, count: 20, speed: false };
    const a = await buildQuestionSet(async () => pool, settings, 123456, []);
    const b = await buildQuestionSet(async () => pool, settings, 123456, []);
    const c = await buildQuestionSet(async () => pool, settings, 654321, []);
    sameSeedEqual = JSON.stringify(a) === JSON.stringify(b);
    differentSeedDiffers = JSON.stringify(a) !== JSON.stringify(c);
  } catch {
    sameSeedEqual = false;
    differentSeedDiffers = false;
  }

  const count = (reasonPart: string) => issues.filter((item) => item.reason.includes(reasonPart)).length;

  const report: DuelAuditReport = {
    ok: issues.length === 0 && sameSeedEqual && differentSeedDiffers,
    builtAt: new Date().toISOString(),
    totals: {
      scopes: rows.length,
      questions: produced,
      errors: issues.length,
      scopeViolations: count("خارج ال"),
      difficultyViolations: count("لا يطابق"),
      answerViolations: issues.filter((item) =>
        /الجواب|الترتيب|الكلمة|الآية|الخيارات|يكمل/.test(item.reason),
      ).length,
      duplicateViolations: issues.filter((item) => item.reason.includes("مكرر")).length,
      insufficientScopes: rows.filter((row) => row.produced < row.requested).length,
    },
    rows,
    issues,
    samples,
    determinism: { sameSeedEqual, differentSeedDiffers },
  };
  return report;
}

/** يفحص كل السور والأجزاء والمستويات على الموقع. */
export async function runDuelAudit(options?: DuelAuditOptions): Promise<DuelAuditReport> {
  return auditWithText(await loadQuranText(), options);
}

declare global {
  interface Window {
    __duelAudit?: {
      run: (options?: Parameters<typeof runDuelAudit>[0]) => Promise<DuelAuditReport>;
      ready: true;
    };
  }
}

export function installDuelAuditBridge(): void {
  window.__duelAudit = { run: runDuelAudit, ready: true };
}
