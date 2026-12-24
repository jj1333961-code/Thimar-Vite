/*
 * محرك التسميع لنظام الحفظ: يقارن ما نُطق (أو كُتب أو اختير) بنص المصحف
 * عبر طبقة quranAsrAssessment المستقلة عن أي نموذج محادثة.
 * لا يحفظ أي تسجيل صوتي — فقط النتيجة النصية.
 */

import {
  assessRecitationAgainstAyahs,
  normalizeQuranAsrWord,
  type AssessmentAyah,
  type AssessmentItem,
  type RecitationAssessment,
} from "../quranAsrAssessment.ts";
import { summarizeTasmeeRun, type TasmeeRunSummary } from "../tasmeeInsights.ts";
import type { ErrorKind, RawError } from "./types.ts";
import { computeErrorRate, uniqueCertainErrors } from "./engine.ts";

/** مطابقة متسامحة محلية لكلمة منطوقة مع كلمة مرجعية (بلا اعتماد على وحدات الشبكة). */
function matchesSpokenExpected(spoken: string, expected: string): boolean {
  const a = normalizeQuranAsrWord(spoken);
  const b = normalizeQuranAsrWord(expected);
  if (!a || !b) return false;
  if (a === b) return true;
  if (b.startsWith(a) || a.startsWith(b)) return Math.min(a.length, b.length) >= 3;
  return false;
}

export type SpokenWord = { text: string; startMs?: number; endMs?: number; confidence?: number };

export type TasmeeWordState = "ok" | "wrong" | "missing" | "extra" | "uncertain";

export type TasmeeWordNode = {
  key: string;
  text: string;
  state: TasmeeWordState;
  kind: AssessmentItem["kind"];
  certain: boolean;
  expected?: string;
  spoken?: string;
  surah: number;
  ayah: number;
  word?: number;
  confidence: number;
};

export type TasmeeOutcome = {
  assessment: RecitationAssessment;
  /** ملخص المقطع المنسي/الآيات المتروكة (Best-Drop LCS على نتيجة المحاذاة). */
  summary: TasmeeRunSummary;
  nodes: TasmeeWordNode[];
  errors: RawError[];
  resolvedWords: string[];
  wordCount: number;
  uniqueErrorCount: number;
  errorRate: number;
  accuracy: number;
  passed: boolean;
  transcript: string;
  counts: RecitationAssessment["counts"];
};

function errorKindOf(kind: AssessmentItem["kind"]): ErrorKind | null {
  if (kind === "substitution") return "substitution";
  if (kind === "omission") return "omission";
  if (kind === "insertion") return "insertion";
  if (kind === "reorder") return "reorder";
  if (kind === "repetition") return "repetition";
  return null;
}

/**
 * الأصوات غير الكلامية (آه، اه، ههه، همهمة، تردد...) لا تُحتسب كلمات قرآنية:
 * لا تُسجَّل خطأً ولا تُحدث تقدمًا أو تراجعًا في التسميع.
 */
const NON_SPEECH_BARE = new Set([
  "ا", "آ", "اه", "آه", "اهه", "آهه", "ااه", "اها", "ايه", "احم", "احمم",
  "ه", "هه", "ههه", "هههه", "هيه", "ها", "هيا",
  "همم", "هممم", "همهمه", "همهم", "همه",
  "ام", "امم", "اممم", "امه", "اوه", "اوهه", "اوكي", "مم", "ممم", "م",
  "اا", "ااا", "آآ", "اااا",
]);

function bareSpeechText(text: string): string {
  return text
    .replace(/[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
    .replace(/[\u0622\u0623\u0625\u0671]/g, "\u0627")
    .replace(/\u0629/g, "\u0647")
    .replace(/[\u0649\u0626\u0624\u0621]/g, "")
    .replace(/[^\u0621-\u064A]/g, "")
    .trim();
}

export function isNonSpeechToken(text: string, expectedBare?: Set<string>): boolean {
  const bare = bareSpeechText(text);
  if (!bare) return true;
  if (expectedBare?.has(bare)) return false;
  if (NON_SPEECH_BARE.has(bare)) return true;
  // همهمة/تردد مطوّل: أحرف متكررة فقط (ا/آ/ه/م) — لا يشمل حروفًا قرآنية مثل ن، ق، ص، ط.
  if (bare.length <= 8 && /^(?:\u0627+|\u0622+|\u0647+|\u0627?\u0647+|\u0647?\u0645+|\u0645+|\u0627+\u0647+|\u0647+\u0627+|\u0627+\u0645+|\u0627+\u0647+\u0645*)$/.test(bare)) return true;
  return false;
}

/** يستبعد الأصوات غير الكلامية من الكلمات المنطوقة قبل التقييم. */
export function filterNonSpeechWords(spoken: SpokenWord[], ayahs: AssessmentAyah[] = []): SpokenWord[] {
  const expected = new Set<string>();
  for (const ayah of ayahs) {
    for (const word of String(ayah.text).split(/\s+/)) {
      const bare = bareSpeechText(word);
      if (bare) expected.add(bare);
    }
  }
  return spoken.filter((word) => word.text && !isNonSpeechToken(word.text, expected));
}

/** تقييم كلمات منطوقة مقابل آيات مرجعية (نص المصحف المحلي). */
export function evaluateSpoken(ayahs: AssessmentAyah[], spokenInput: SpokenWord[]): TasmeeOutcome {
  const spoken = filterNonSpeechWords(spokenInput, ayahs);
  const assessment = assessRecitationAgainstAyahs(ayahs, spoken);
  const summary = summarizeTasmeeRun(assessment, ayahs);
  const counts = assessment.counts;
  const nodes: TasmeeWordNode[] = assessment.items.map((item, index) => {
    let state: TasmeeWordState = "ok";
    if (item.kind === "match") state = "ok";
    else if (item.kind === "omission") state = "missing";
    else if (item.kind === "insertion") state = "extra";
    else if (item.kind === "reorder") state = "wrong";
    else state = item.certain ? "wrong" : "uncertain";
    if (item.kind !== "match" && !item.certain && item.kind !== "omission") state = "uncertain";
    return {
      key: `${item.kind}-${index}-${item.ref?.surah ?? 0}-${item.ref?.ayah ?? 0}-${item.ref?.word ?? 0}`,
      text: item.ref?.text ?? item.spoken ?? "…",
      state,
      kind: item.kind,
      certain: item.certain,
      expected: item.ref?.text,
      spoken: item.spoken,
      surah: item.ref?.surah ?? 0,
      ayah: item.ref?.ayah ?? 0,
      word: item.ref?.word,
      confidence: item.confidence,
    };
  });

  const errors: RawError[] = assessment.items
    .filter((item) => item.kind !== "match" && errorKindOf(item.kind))
    .map((item) => ({
      surah: item.ref?.surah ?? 0,
      ayah: item.ref?.ayah ?? 0,
      word: item.ref?.word,
      expected: item.ref?.text ?? item.spoken ?? "",
      spoken: item.spoken,
      kind: (errorKindOf(item.kind) ?? "substitution") as ErrorKind,
      certain: item.certain,
    }))
    .filter((item) => item.expected.trim().length > 0);

  const wordCount = Math.max(1, spoken.length, assessment.items.length);
  const uniqueErrorCount = uniqueCertainErrors(errors).length;
  const errorRate = computeErrorRate(errors, wordCount);
  const resolvedWords = assessment.items
    .filter((item) => item.kind === "match" && item.ref)
    .map((item) => item.ref?.text ?? "")
    .filter(Boolean);

  return {
    assessment,
    summary,
    nodes,
    errors,
    resolvedWords,
    wordCount,
    uniqueErrorCount,
    errorRate: Math.round(errorRate * 1000) / 1000,
    accuracy: Math.round(assessment.accuracy * 100) / 100,
    passed: errorRate <= 0.4,
    transcript: spoken.map((w) => w.text).join(" "),
    counts,
  };
}

/** تقييم تسميع كتابي: النص المكتوب ككلمات بثقة كاملة. */
export function evaluateWritten(ayahs: AssessmentAyah[], written: string): TasmeeOutcome {
  const text = written.trim();
  const words: SpokenWord[] = text
    .split(/\s+/)
    .filter(Boolean)
    .map((word) => ({ text: word, confidence: 1 }));
  return evaluateSpoken(ayahs, words);
}

export type LiveWordState = "pending" | "ok" | "wrong" | "missing";

export type LiveWord = {
  key: string;
  text: string;
  surah: number;
  ayah: number;
  word: number;
  state: LiveWordState;
  spoken?: string;
};

export type LiveEval = {
  words: LiveWord[];
  tokens: string[];
  wrong: { surah: number; ayah: number; word: number; expected: string; spoken: string }[];
  cursor: number;
};

/**
 * متابعة التسميع المباشر كلمةً بكلمة: تُكشف الكلمات الصحيحة تدريجيًا،
 * وتُميَّز الخاطئة والناقصة، وتبقى بقية الكلمات مخفية حتى تُنطق.
 * الأصوات غير الكلامية تُستبعد فلا تقدّم ولا تؤخر.
 */
export function evaluateLive(ayahs: AssessmentAyah[], spokenInput: SpokenWord[], lookAhead = 3): LiveEval {
  const expected: { text: string; surah: number; ayah: number; word: number }[] = [];
  for (const ayah of ayahs) {
    const parts = String(ayah.text).split(/\s+/).filter(Boolean);
    parts.forEach((text, index) => expected.push({ text, surah: ayah.surah, ayah: ayah.ayah, word: index + 1 }));
  }
  const tokens = filterNonSpeechWords(spokenInput, ayahs).map((w) => w.text.trim()).filter(Boolean);
  const states: LiveWordState[] = expected.map(() => "pending");
  const spokenAt: (string | undefined)[] = expected.map(() => undefined);
  const wrong: LiveEval["wrong"] = [];
  let at = 0;
  for (const token of tokens) {
    if (at >= expected.length) break;
    let matchedAt = -1;
    const limit = Math.min(expected.length, at + lookAhead + 1);
    for (let look = at; look < limit; look += 1) {
      const target = expected[look];
      const bareToken = bareSpeechText(token);
      const bareTarget = bareSpeechText(target.text);
      if (bareToken && bareToken === bareTarget) {
        matchedAt = look;
        break;
      }
      if (matchesSpokenExpected(token, target.text)) {
        matchedAt = look;
        break;
      }
    }
    if (matchedAt >= 0) {
      for (let skip = at; skip < matchedAt; skip += 1) {
        if (states[skip] === "pending") states[skip] = "missing";
      }
      states[matchedAt] = "ok";
      spokenAt[matchedAt] = token;
      at = matchedAt + 1;
    } else {
      if (states[at] === "pending") {
        states[at] = "wrong";
        spokenAt[at] = token;
        wrong.push({ ...expected[at], expected: expected[at].text, spoken: token });
      }
      at += 1;
    }
  }
  const words: LiveWord[] = expected.map((item, index) => ({
    key: `${item.surah}:${item.ayah}:${item.word}`,
    text: item.text,
    surah: item.surah,
    ayah: item.ayah,
    word: item.word,
    state: states[index],
    spoken: spokenAt[index],
  }));
  return { words, tokens, wrong, cursor: at };
}

/** تقييم اختيار من متعدد (إكمال آية / الكلمة التالية): المقارنة تتم على النص الصحيح. */
export function evaluateChoice(correct: string, chosen: string): { correct: boolean } {
  return { correct: normalizeQuranAsrWord(correct) === normalizeQuranAsrWord(chosen) && Boolean(chosen) };
}

/** فك ترميز التسجيل إلى عيّنات صوتية للمحرك المحلي. */
export async function decodeRecording(dataUrl: string): Promise<{ samples: Float32Array; sampleRate: number }> {
  const buffer = await (await fetch(dataUrl)).arrayBuffer();
  const Ctor: typeof AudioContext =
    window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const context = new Ctor();
  try {
    const audio = await context.decodeAudioData(buffer);
    return { samples: audio.getChannelData(0).slice(), sampleRate: audio.sampleRate };
  } finally {
    void context.close().catch(() => undefined);
  }
}

export type LocalAsrResult =
  | { ok: true; words: SpokenWord[] }
  | { ok: false; reason: "unavailable" | "failed"; message: string };

/** تشغيل محرك التعرف المحلي على تسجيل، بلا أي إرسال للشبكة. */
export async function transcribeLocally(dataUrl: string): Promise<LocalAsrResult> {
  try {
    const [decoded, mod] = await Promise.all([decodeRecording(dataUrl), import("../quranAsrSmall")]);
    const engine = await mod.loadQuranAsr();
    if (!engine) {
      return { ok: false, reason: "unavailable", message: "محرّك التسميع المحلي غير متاح على هذا الجهاز الآن." };
    }
    const transcription = await engine.transcribe(decoded.samples, decoded.sampleRate);
    return { ok: true, words: transcription.words.map((w) => ({ text: w.text, confidence: w.confidence })) };
  } catch (error) {
    return {
      ok: false,
      reason: "failed",
      message: error instanceof Error ? error.message : "تعذّر تقييم التسجيل محليًا.",
    };
  }
}

export const KIND_LABEL_AR: Record<string, string> = {
  match: "صحيحة",
  substitution: "كلمة مغايرة",
  omission: "كلمة ناقصة",
  insertion: "كلمة زائدة",
  repetition: "تكرار",
  reorder: "ترتيب مقلوب",
  uncertain: "غير واضحة",
};
