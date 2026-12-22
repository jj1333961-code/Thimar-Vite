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
import type { ErrorKind, RawError } from "./types.ts";
import { computeErrorRate, uniqueCertainErrors } from "./engine.ts";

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

/** تقييم كلمات منطوقة مقابل آيات مرجعية (نص المصحف المحلي). */
export function evaluateSpoken(ayahs: AssessmentAyah[], spoken: SpokenWord[]): TasmeeOutcome {
  const assessment = assessRecitationAgainstAyahs(ayahs, spoken);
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
