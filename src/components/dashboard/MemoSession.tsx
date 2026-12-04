import { useEffect, useMemo, useRef, useState } from "react";
import type { Account } from "../../lib/auth";
import { useRecorder } from "../../lib/recorder";
import { loadQuranAsr } from "../../lib/quranAsrSmall";
import {
  assessRecitationAgainstAyahs,
  type AssessmentAyah,
  type AssessmentItem,
  type RecitationAssessment,
} from "../../lib/quranAsrAssessment";
import {
  memoItemAyahs,
  memoItemText,
  memoItemVerses,
  memoStatusLabel,
  recordMemoAttempt,
  resolveMemoErrors,
  type MemoErrorKind,
  type MemoItem,
  type MemoMethod,
} from "../../lib/memo";
import { surahs } from "../../data/surahs";
import { reciters, ayahAudioUrl } from "../../data/reciters";
import { tuhfaVerseReciters, tuhfaVerseWindow } from "../../data/tuhfaVerseAudio";
import { tuhfaSections } from "../../data/tuhfa";
import { Icon } from "./ui";

type Stage = "setup" | "voice" | "written" | "result";
type Focus = { scope: "word" | "phrase" | "ayah"; surah: number; ayah: number; global: number; text: string } | null;
type WordNode = {
  key: string;
  text: string;
  state: "ok" | "wrong" | "missing" | "extra" | "uncertain";
  item: AssessmentItem;
};
type Outcome = {
  assessment: RecitationAssessment;
  method: MemoMethod;
  audioUrl: string;
  durationSec: number;
  words: WordNode[];
};

const KIND_TEXT: Record<string, string> = {
  match: "كلمة صحيحة",
  substitution: "كلمة مغايرة",
  omission: "كلمة ناقصة",
  insertion: "كلمة زائدة",
  repetition: "تكرار",
  reorder: "ترتيب مقلوب",
};

function wordState(item: AssessmentItem): WordNode["state"] {
  if (item.kind === "match") return item.certain ? "ok" : "uncertain";
  if (item.kind === "omission") return "missing";
  if (item.kind === "insertion") return "extra";
  return item.certain ? "wrong" : "uncertain";
}

function toNodes(assessment: RecitationAssessment): WordNode[] {
  let index = 0;
  return assessment.items.map((item) => {
    index += 1;
    return {
      key: `${item.kind}-${index}-${item.ref?.global ?? "x"}-${item.ref?.word ?? 0}`,
      text: item.ref?.text ?? item.spoken ?? "…",
      state: wordState(item),
      item,
    };
  });
}

async function decodeRecording(dataUrl: string): Promise<{ samples: Float32Array; sampleRate: number }> {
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

/** شرح مختصر للحكم التجويدي المرتبط بباب التحفة (معلومات تجويد معروفة). */
function tajweedRuleNote(title: string): string {
  if (title.includes("النون")) return "للنون الساكنة والتنوين أربعة أحكام: الإظهار، الإدغام، الإقلاب، الإخفاء، بحسب الحرف التالي.";
  if (title.includes("المد")) return "المد: أصلي (طبيعي) لا يتوقف على سبب، وفرعي (متصل/منفصل/لازم) يتوقف على همز أو سكون.";
  if (title.includes("الميم")) return "الميم الساكنة: إخفاء شفوي، وإدغام شفوي بغنة أو بغير غنة، وإظهار شفوي عند غير الميم والباء.";
  if (title.includes("اللام")) return "لام التعريف ولام الفعل: إظهار وإدغام بحسب الحرف الذي بعدها.";
  if (title.includes("التاء") || title.includes("الهاء")) return "التاء والهاء: من أحكام الوقف عليها والوصل بها بحسب موضعها في الكلمة.";
  if (title.includes("الهمز")) return "الهمز: همز وصل وهمز قطع، وتُحذف همزة الوصل في الوصل ويُبدأ بها في الابتداء.";
  if (title.includes("الوقف") || title.includes("الابتداء")) return "الوقف والابتداء: تُراعى علامات الوقف في المصحف، ويُبتدأ بالكلمة التي يصح بها المعنى.";
  if (title.includes("المقدمة") || title.includes("الخاتمة")) return "المقدِّمة والخاتمة: مقدمة في التجويد وبعض الأبيات الختامية لا تحمل حكمًا مفردًا.";
  return "الحكم التجويدي المرتبط بهذا الباب من متن تحفة الأطفال.";
}

function referenceOf(ayah: AssessmentAyah) {
  return { surah: ayah.surah, ayah: ayah.ayah, global: ayah.global, text: ayah.text };
}

export default function MemoSession({
  account,
  item,
  onExit,
  onChanged,
}: {
  account: Account;
  item: MemoItem;
  onExit: () => void;
  onChanged: () => void;
}) {
  const [stage, setStage] = useState<Stage>("setup");
  const [practice, setPractice] = useState(false);
  const [analysis, setAnalysis] = useState<AssessmentAyah[]>([]);
  const [practiceText, setPracticeText] = useState("");
  const [loadError, setLoadError] = useState("");
  const [method, setMethod] = useState<MemoMethod>("voice");
  const [written, setWritten] = useState("");
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const [processing, setProcessing] = useState(false);
  const [error, setError] = useState("");
  const [focus, setFocus] = useState<Focus>(null);
  const [quiz, setQuiz] = useState<{ verse: number; verseText: string; answer: string; options: string[]; chosen?: string } | null>(null);
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [attempts, setAttempts] = useState(item.attempts);
  const [status, setStatus] = useState(item.status);
  const recorder = useRecorder();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const tuhfaRef = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        if (item.path === "quran") {
          const ayahs = await memoItemAyahs(item);
          if (cancelled) return;
          setAnalysis(ayahs.map((ayah) => ({ surah: ayah.surah, ayah: ayah.ayah, global: ayah.global, text: ayah.text })));
          setPracticeText(memoItemText(item, ayahs));
        } else {
          const verses = memoItemVerses(item);
          if (cancelled) return;
          setAnalysis(verses.map((verse) => ({ surah: -1, ayah: verse.n, global: verse.n, text: `${verse.first} ${verse.second}` })));
          setPracticeText(verses.map((verse) => `${verse.first} ${verse.second}`).join(" "));
        }
      } catch {
        if (!cancelled) setLoadError("تعذّر تحميل نص الدرس من الحزمة المحلية. أعد فتح الدرس أو أعد تثبيت التطبيق.");
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [item]);

  useEffect(() => {
    return () => {
      audioRef.current?.pause();
      tuhfaRef.current?.pause();
    };
  }, []);

  const title = item.path === "quran" ? (item.surah ? surahs[item.surah - 1]?.name ?? item.label : item.label) : "تحفة الأطفال";

  const refAyahs = useMemo<AssessmentAyah[]>(() => {
    if (!focus) return analysis;
    return [{ surah: focus.surah, ayah: focus.ayah, global: focus.global, text: focus.text }];
  }, [analysis, focus]);

  const evaluate = (spoken: Array<{ text: string; startMs?: number; endMs?: number; confidence?: number }>, via: MemoMethod, audioUrl: string, durationSec: number) => {
    if (!spoken.length) {
      setError("لم نسمع تلاوة واضحة. أعد المحاولة بصوت أوضح، أو استخدم التسميع الكتابي.");
      return;
    }
    const assessment = assessRecitationAgainstAyahs(refAyahs.map(referenceOf), spoken);
    const nodes = toNodes(assessment);
    setOutcome({ assessment, method: via, audioUrl, durationSec, words: nodes });
    setSelectedKey(null);
    setStage("result");
    setError("");
    if (focus) {
      const resolved = assessment.items
        .filter((entry) => entry.kind === "match" && entry.ref)
        .map((entry) => entry.ref?.text ?? "");
      const next = resolveMemoErrors(account.id, item.id, resolved);
      void next;
      onChanged();
      return;
    }
    const errors = assessment.items
      .filter((entry) => entry.kind !== "match")
      .map((entry) => ({
        expected: entry.ref?.text ?? entry.spoken ?? "",
        spoken: entry.spoken,
        kind: (entry.certain ? (entry.kind === "insertion" ? "insertion" : entry.kind === "omission" ? "omission" : entry.kind === "reorder" ? "reorder" : "substitution") : "uncertain") as MemoErrorKind,
        certain: entry.certain,
        surah: entry.ref?.surah,
        ayah: entry.ref?.ayah,
      }))
      .filter((entry) => entry.expected.trim().length > 0);
    const resolved = assessment.items.filter((entry) => entry.kind === "match" && entry.ref).map((entry) => entry.ref?.text ?? "");
    const next = recordMemoAttempt(account.id, {
      itemId: item.id,
      method: via,
      accuracy: assessment.accuracy,
      durationSec,
      errors,
      resolvedWords: resolved,
    });
    const updated = next.items.find((entry) => entry.id === item.id);
    if (updated) {
      setAttempts(updated.attempts);
      setStatus(updated.status);
    }
    onChanged();
  };

  const stopVoice = async () => {
    if (processing) return;
    const result = await recorder.stop();
    if (!result) {
      setError("التسجيل قصير جدًا أو لم يبدأ. اضغط الميكروفون للتسجيل أولًا.");
      return;
    }
    setProcessing(true);
    setError("");
    try {
      const startedAt = Date.now();
      const [decoded, engine] = await Promise.all([decodeRecording(result.dataUrl), loadQuranAsr()]);
      if (!engine) {
        setError("محرّك التسميع المحلي غير متاح على هذا الجهاز. استخدم «التسميع الكتابي» أو أعد تثبيت التطبيق.");
        setProcessing(false);
        return;
      }
      const transcription = await engine.transcribe(decoded.samples, decoded.sampleRate);
      const seconds = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      evaluate(transcription.words, "voice", result.dataUrl, result.duration || seconds);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تقييم التسجيل محليًا.");
    } finally {
      setProcessing(false);
    }
  };

  const runWritten = () => {
    const text = written.trim();
    if (!text) {
      setError("اكتب الآيات أو الأبيات من حفظك أولًا.");
      return;
    }
    const words = text.split(/\s+/).filter(Boolean).map((word) => ({ text: word, confidence: 1 }));
    evaluate(words, "written", "", 0);
  };

  const beginVoice = async () => {
    setError("");
    const ok = await recorder.start();
    if (!ok) setError(recorder.error || "تعذّر تشغيل الميكروفون. اسمح بالوصول من إعدادات المتصفح.");
    else setStage("voice");
  };

  const playAttempt = (entry: AssessmentItem) => {
    if (!outcome?.audioUrl) return;
    const audio = audioRef.current ?? new Audio(outcome.audioUrl);
    audioRef.current = audio;
    audio.currentTime = (entry.startMs ?? 0) / 1000;
    const stopAt = (entry.endMs ?? 0) / 1000;
    if (stopAt > 0) {
      audio.ontimeupdate = () => {
        if (audio.currentTime >= stopAt) {
          audio.pause();
          audio.ontimeupdate = null;
        }
      };
    }
    void audio.play().catch(() => undefined);
  };

  const playCorrect = (entry: AssessmentItem) => {
    if (entry.ref?.surah === -1) {
      const reciter = tuhfaVerseReciters[0];
      if (!reciter) return;
      const [start, end] = tuhfaVerseWindow(reciter, entry.ref.ayah);
      const audio = tuhfaRef.current ?? new Audio(reciter.url);
      tuhfaRef.current = audio;
      audio.currentTime = start;
      audio.ontimeupdate = () => {
        if (audio.currentTime >= end) {
          audio.pause();
          audio.ontimeupdate = null;
        }
      };
      void audio.play().catch(() => undefined);
      return;
    }
    if (!entry.ref) return;
    const audio = new Audio(ayahAudioUrl(reciters[0]?.id ?? "ar.alafasy", entry.ref.global));
    void audio.play().catch(() => undefined);
  };

  /** أقرب كلمة مرجعية للكلمة الزائدة أو الناقصة، لإعادة العبارة أو الآية بدونها. */
  const nearestRef = (): AssessmentItem["ref"] => {
    if (!outcome) return undefined;
    const index = outcome.words.findIndex((word) => word.key === selectedKey);
    if (index < 0) return undefined;
    for (let at = index - 1; at >= 0; at -= 1) {
      const found = outcome.words[at].item.ref;
      if (found) return found;
    }
    for (let at = index + 1; at < outcome.words.length; at += 1) {
      const found = outcome.words[at].item.ref;
      if (found) return found;
    }
    return undefined;
  };

  const retry = (scope: "word" | "phrase" | "ayah", entry: AssessmentItem) => {
    const ref = entry.ref ?? (scope === "word" ? undefined : nearestRef());
    if (!ref) return;
    let text = ref.text;
    if (scope === "ayah") {
      const ayah = analysis.find((line) => line.surah === ref.surah && line.ayah === ref.ayah);
      text = ayah?.text ?? ref.text;
    } else if (scope === "phrase") {
      const ayah = analysis.find((line) => line.surah === ref.surah && line.ayah === ref.ayah);
      const words = (ayah?.text ?? ref.text).split(/\s+/).filter(Boolean);
      const at = Math.max(0, Math.min(words.length - 1, ref.word - 1));
      text = words.slice(Math.max(0, at - 2), Math.min(words.length, at + 3)).join(" ");
    }
    setFocus({ scope, surah: ref.surah, ayah: ref.ayah, global: ref.global, text });
    setOutcome(null);
    setWritten("");
    setSelectedKey(null);
    setStage(method === "voice" ? "setup" : "written");
  };

  const selected = useMemo(() => {
    const node = outcome?.words.find((word) => word.key === selectedKey) ?? null;
    return node;
  }, [outcome, selectedKey]);

  if (stage === "setup") {
    return (
      <div className="page memo-page">
        <div className="memo-top">
          <button type="button" className="ghost-button" onClick={onExit}>
            <Icon name="arrow-right" size={16} /> الحفظ
          </button>
          <span className="memo-eyebrow">{focus ? "إعادة" : memoStatusLabel(status)}</span>
        </div>

        <div className="memo-card memo-session-title">
          <span className="memo-eyebrow">{item.path === "quran" ? "آيات الدرس" : "أبيات الدرس"}</span>
          <h2>{item.label}</h2>
          <small>{title} · {attempts} محاولة · {memoStatusLabel(status)}</small>
          <div className="memo-mode-switch">
            <button type="button" className={practice ? "" : "active"} onClick={() => setPractice(false)}>
              وضع الاختبار
            </button>
            <button type="button" className={practice ? "active" : ""} onClick={() => setPractice(true)}>
              وضع التدريب
            </button>
          </div>
          <p className="memo-note">
            {practice ? "وضع التدريب: يمكنك عرض النص أثناء الحفظ، والتسميع يبقى كما هو." : "وضع الاختبار: النص مخفي، وتسمّع من حفظك ثم نقارن بالمرجع."}
          </p>
          {focus ? (
            <p className="memo-focus">
              <span>التركيز الآن:</span> <strong>{focus.text}</strong>
              <button type="button" className="ghost-button" onClick={() => setFocus(null)}>إلغاء التركيز</button>
            </p>
          ) : null}
          {practice && item.path === "tuhfa" ? (
            <div className="memo-tuhfa">
              {memoItemVerses(item).map((verse) => {
                const section = tuhfaSections.find((entry) => entry.verses.some((line) => line.n === verse.n));
                return (
                  <div key={verse.n} className="memo-tuhfa-row">
                    <div className="memo-tuhfa-line"><span>{verse.first}</span><span>{verse.second}</span></div>
                    <small>البيت {verse.n}{section ? ` · ${section.title}` : ""}</small>
                    {section ? <small className="memo-tuhfa-rule">{tajweedRuleNote(section.title)}</small> : null}
                    {section && !section.title.includes("المقدمة") && !section.title.includes("الخاتمة") ? (
                      <button
                        type="button"
                        className="ghost-button"
                        onClick={() => {
                          const titles = Array.from(new Set(tuhfaSections.map((entry) => entry.title))).filter((title) => title !== section.title);
                          const shuffled = titles.sort(() => Math.random() - 0.5).slice(0, 3);
                          setQuiz({
                            verse: verse.n,
                            verseText: `${verse.first} ${verse.second}`,
                            answer: section.title,
                            options: [section.title, ...shuffled].sort(() => Math.random() - 0.5),
                          });
                        }}
                      >
                        اختبر فهم الحكم
                      </button>
                    ) : null}
                  </div>
                );
              })}
              {quiz ? (
                <div className="memo-quiz">
                  <strong>أي حكم تجويدي في هذا الموضع؟</strong>
                  <p>{quiz.verseText}</p>
                  <div className="memo-quiz-options">
                    {quiz.options.map((option) => (
                      <button
                        key={option}
                        type="button"
                        className={quiz.chosen ? (option === quiz.answer ? "is-right" : option === quiz.chosen ? "is-wrong" : "") : ""}
                        disabled={Boolean(quiz.chosen)}
                        onClick={() => setQuiz({ ...quiz, chosen: option })}
                      >
                        {option}
                      </button>
                    ))}
                  </div>
                  {quiz.chosen ? (
                    <p className="memo-note">
                      {quiz.chosen === quiz.answer ? "إجابة صحيحة ✓" : `الصحيح: ${quiz.answer}`} — {tajweedRuleNote(quiz.answer)}
                    </p>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : practice ? <p className="memo-practice-text">{practiceText || "جارٍ تجهيز النص…"}</p> : null}
        </div>

        <div className="memo-methods">
          <button type="button" className="memo-method" onClick={() => { setMethod("voice"); void beginVoice(); }} disabled={loadError.length > 0}>
            <span className="memo-method-icon"><Icon name="mic" size={34} /></span>
            <strong>تسميع صوتي</strong>
            <small>سجّل صوتك ثم نقارن كلمة بكلمة، يعمل محليًا دون إنترنت.</small>
            <span className="memo-wave" aria-hidden="true"><i /><i /><i /><i /><i /><i /></span>
          </button>
          <button type="button" className="memo-method" onClick={() => { setMethod("written"); setStage("written"); }}>
            <span className="memo-method-icon"><Icon name="file" size={34} /></span>
            <strong>تسميع كتابي</strong>
            <small>اكتب من حفظك، ويُقارن بنص المصحف مع تصحيح الموضع.</small>
          </button>
        </div>
        {loadError ? <p className="memo-note memo-note-error">{loadError}</p> : null}
        {error ? <p className="memo-note memo-note-error" role="alert">{error}</p> : null}
      </div>
    );
  }

  if (stage === "voice") {
    return (
      <div className="page memo-page">
        <div className="memo-top">
          <button type="button" className="ghost-button" onClick={() => { void recorder.stop(); setStage("setup"); }}>
            <Icon name="arrow-right" size={16} /> رجوع
          </button>
          <span className="memo-eyebrow">{item.label}</span>
        </div>
        <div className="memo-record">
          <div className="memo-record-range">
            <span>{practice ? "وضع التدريب" : "وضع الاختبار"}</span>
            <strong>{focus ? focus.text : item.label}</strong>
          </div>
          <div className={`memo-wave memo-wave-live${recorder.recording && !recorder.paused ? " is-on" : ""}`} aria-hidden="true">
            {Array.from({ length: 22 }, (_, index) => <i key={index} style={{ animationDelay: `${(index % 7) * 90}ms` }} />)}
          </div>
          <button
            type="button"
            className={`memo-mic${recorder.recording ? " is-recording" : ""}`}
            onClick={() => {
              if (recorder.recording) void stopVoice();
              else void beginVoice();
            }}
            aria-label={recorder.recording ? "إيقاف التسجيل وتحليله" : "بدء التسجيل"}
          >
            <Icon name={recorder.recording ? "pause" : "mic"} size={46} />
          </button>
          <div className="memo-record-status">
            {processing ? "جارٍ التحليل المحلي…" : recorder.recording ? (recorder.paused ? "التسجيل متوقف مؤقتًا" : "جارٍ التسجيل…") : "اضغط الميكروفون للبدء"}
          </div>
          <div className="memo-record-time">{String(Math.floor(recorder.seconds / 60)).padStart(2, "0")}:{String(recorder.seconds % 60).padStart(2, "0")}</div>
          <div className="memo-record-actions">
            {recorder.recording ? (
              <button type="button" className="ghost-button" onClick={() => (recorder.paused ? recorder.resume() : recorder.pause())}>
                {recorder.paused ? "استئناف" : "إيقاف مؤقت"}
              </button>
            ) : null}
            {recorder.recording ? (
              <button type="button" className="ghost-button" onClick={() => { void recorder.stop(); setStage("setup"); }}>
                إلغاء وإعادة
              </button>
            ) : null}
          </div>
          {recorder.error ? <p className="memo-note memo-note-error">{recorder.error}</p> : null}
          {error ? <p className="memo-note memo-note-error" role="alert">{error}</p> : null}
          <p className="memo-note">التسجيل يُعالَج داخل جهازك بالمحرك المحلي ولا يُرفع تلقائيًا إلى أي خدمة خارجية.</p>
        </div>
      </div>
    );
  }

  if (stage === "written") {
    return (
      <div className="page memo-page">
        <div className="memo-top">
          <button type="button" className="ghost-button" onClick={() => setStage("setup")}>
            <Icon name="arrow-right" size={16} /> رجوع
          </button>
          <span className="memo-eyebrow">{item.label}</span>
        </div>
        <div className="memo-card">
          <div className="memo-card-head">
            <h3>التسميع الكتابي</h3>
            <span className="memo-muted">{practice ? "وضع التدريب" : "وضع الاختبار"} · النص مخفي</span>
          </div>
          {focus ? <p className="memo-focus"><span>التركيز:</span> <strong>{focus.text}</strong></p> : null}
          <textarea
            className="memo-writing"
            value={written}
            onChange={(event) => setWritten(event.target.value)}
            placeholder={item.path === "quran" ? "اكتب الآيات من حفظك هنا…" : "اكتب الأبيات من حفظك هنا…"}
            rows={7}
            dir="rtl"
            aria-label="التسميع الكتابي"
          />
          <div className="memo-card-actions">
            <button type="button" className="primary-button" onClick={runWritten} disabled={processing}>
              <Icon name="check" size={16} /> تحليل ومقارنة
            </button>
            <button type="button" className="ghost-button" onClick={() => setWritten("")}>
              مسح الكتابة
            </button>
          </div>
          {error ? <p className="memo-note memo-note-error" role="alert">{error}</p> : null}
        </div>
      </div>
    );
  }

  const result = outcome;
  if (!result) {
    return (
      <div className="page memo-page">
        <p className="memo-note memo-note-error">لا نتيجة بعد.</p>
        <button type="button" className="ghost-button" onClick={() => setStage("setup")}>رجوع</button>
      </div>
    );
  }

  const counts = result.assessment.counts;
  const sentences = Array.from(
    new Set(
      result.assessment.items
        .filter((entry) => entry.kind !== "match" && entry.ref)
        .map((entry) => `${entry.ref?.surah === -1 ? "تحفة" : surahs[(entry.ref?.surah ?? 1) - 1]?.name ?? ""} ${entry.ref?.ayah}`),
    ),
  );

  return (
    <div className="page memo-page">
      <div className="memo-top">
        <button type="button" className="ghost-button" onClick={onExit}>
          <Icon name="arrow-right" size={16} /> إنهاء
        </button>
        <span className="memo-eyebrow">{focus ? "نتيجة الإعادة" : "نتيجة التسميع"}</span>
      </div>

      <div className={`memo-result ${result.assessment.accuracy >= 0.9 ? "is-good" : "is-review"}`}>
        <strong>{Math.round(result.assessment.accuracy * 100)}٪</strong>
        <span>نسبة قراءة الكلمات — وليست حكمًا نهائيًا على الحفظ أو التجويد</span>
        <div className="memo-grid-4">
          <div><strong>{counts.match}</strong><span>صحيحة</span></div>
          <div><strong>{counts.substitution + counts.reorder}</strong><span>مغايرة</span></div>
          <div><strong>{counts.omission}</strong><span>ناقصة</span></div>
          <div><strong>{counts.insertion}</strong><span>زائدة</span></div>
        </div>
        <div className="memo-result-foot">
          <span>{result.assessment.uncertain} كلمة غير واضحة أو مشكوك فيها</span>
          <span>{result.method === "voice" ? "تسميع صوتي" : "تسميع كتابي"}</span>
          <span>{attempts} محاولة · {memoStatusLabel(status)}</span>
        </div>
      </div>

      <div className="memo-words" role="list" aria-label="تصحيح كلمة بكلمة">
        {result.words.map((node) => (
          <button
            key={node.key}
            type="button"
            role="listitem"
            className={`memo-word is-${node.state}${selectedKey === node.key ? " is-selected" : ""}`}
            onClick={() => setSelectedKey(node.key)}
          >
            {node.text}
          </button>
        ))}
      </div>

      {selected ? (
        <div className="memo-panel">
          <div className="memo-panel-head">
            <h3>تصحيح الكلمة</h3>
            <button type="button" className="ghost-button" onClick={() => setSelectedKey(null)}>إغلاق</button>
          </div>
          <dl>
            <div><dt>الكلمة الصحيحة</dt><dd>{selected.item.ref?.text ?? "—"}</dd></div>
            <div><dt>الكلمة المسموعة</dt><dd>{selected.item.spoken ?? "—"}</dd></div>
            <div><dt>نوع الخطأ</dt><dd>{KIND_TEXT[selected.item.kind] ?? "مشكوك فيه"}{selected.item.certain ? " (مؤكد)" : " (غير مؤكد)"}</dd></div>
            <div>
              <dt>المرجع</dt>
              <dd>
                {selected.item.ref
                  ? selected.item.ref.surah === -1
                    ? `تحفة الأطفال · البيت ${selected.item.ref.ayah} · كلمة ${selected.item.ref.word}`
                    : `${surahs[(selected.item.ref.surah ?? 1) - 1]?.name ?? ""} · الآية ${selected.item.ref.ayah} · كلمة ${selected.item.ref.word}`
                  : "كلمة زائدة عن النص"}
              </dd>
            </div>
          </dl>
          <div className="memo-panel-actions">
            {result.method === "voice" && result.audioUrl ? (
              <button type="button" className="ghost-button" onClick={() => playAttempt(selected.item)}>سماع تسجيلي</button>
            ) : null}
            {selected.item.ref ? (
              <>
                <button type="button" className="ghost-button" onClick={() => playCorrect(selected.item)}>سماع النطق الصحيح</button>
                <button type="button" className="primary-button" onClick={() => retry("word", selected.item)}>إعادة الكلمة</button>
              </>
            ) : (
              <p className="memo-note">هذه الكلمة زائدة عن النص — أعد العبارة أو الآية بدونها لتُحسب صحيحة.</p>
            )}
            <button type="button" className="ghost-button" onClick={() => retry("phrase", selected.item)}>إعادة العبارة</button>
            <button type="button" className="ghost-button" onClick={() => retry("ayah", selected.item)}>إعادة الآية كاملة</button>
          </div>
        </div>
      ) : null}

      {sentences.length ? (
        <p className="memo-note">مواضع تحتاج مراجعة: {sentences.join("، ")}. أُضيفت إلى المراجعة الذكية تلقائيًا.</p>
      ) : (
        <p className="memo-note">ما شاء الله — لا كلمات مغايرة في هذه المحاولة.</p>
      )}

      <div className="memo-card-actions">
        <button type="button" className="primary-button" onClick={() => { setOutcome(null); setWritten(""); setStage(method === "voice" ? "setup" : "written"); }}>
          محاولة أخرى
        </button>
        <button type="button" className="ghost-button" onClick={() => setStage("written")}>
          تسميع كتابي
        </button>
        <button type="button" className="ghost-button" onClick={onExit}>
          إنهاء الدرس
        </button>
      </div>
      {error ? <p className="memo-note memo-note-error" role="alert">{error}</p> : null}
    </div>
  );
}
