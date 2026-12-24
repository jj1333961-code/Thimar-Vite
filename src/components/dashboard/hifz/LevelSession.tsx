import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ayahAudioUrl } from "../../../data/reciters";
import { loadHafsAyahs, type HafsAyah } from "../../../lib/mushafText";
import { useRecorder } from "../../../lib/recorder";
import { hasSpeechRecognition, recognitionErrorMessage } from "../../../lib/speech";
import { fetchTafsir } from "../../../lib/quran";
import {
  ERROR_THRESHOLD,
  MAX_ATTEMPTS_PER_ITEM,
  attemptNumberFor,
  recordAttempt,
} from "../../../lib/hifz/engine";
import {
  KIND_LABEL_AR,
  evaluateLive,
  evaluateSpoken,
  evaluateWritten,
  transcribeLocally,
  type TasmeeOutcome,
} from "../../../lib/hifz/tasmee";
import type { AssessmentAyah } from "../../../lib/quranAsrAssessment";
import {
  ayahRefLabel,
  globalAyahOf,
  surahNameOf,
  unitsAyahKeys,
  unitsAyatCount,
} from "../../../lib/hifz/quranMeta";
import type { AyahUnit, ErrorKind, ReviewKind } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";
import { Icon, tr, useHifzLang, type HifzLang } from "./ui";

export type LevelMode = "new" | "review" | "surah" | "nearPast" | "farPast" | "reading" | "errors";

export type LevelLaunch = {
  units: AyahUnit[];
  title?: string;
  mode: LevelMode;
  kind?: string;
  planId?: string;
  dayId?: string;
  reviewKind?: ReviewKind;
  affectMastery?: boolean;
  startLevel?: 1 | 2 | 3 | 4;
  onFinished?: (info: { passed: boolean; errorRate: number; attemptNumber: number; mastered: boolean; needsReview: boolean }) => void;
  onExit: () => void;
};

type ErrorItem = {
  key: string;
  surah: number;
  ayah: number;
  word?: number;
  expected: string;
  spoken?: string;
  kind: ErrorKind;
  ayahText?: string;
};

const KIND_LABEL_EN: Record<string, string> = {
  substitution: "Different word",
  omission: "Missing word",
  insertion: "Extra word",
  repetition: "Repetition",
  reorder: "Reordered",
  uncertain: "Unclear",
};

type RecognitionLike = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives?: number;
  onresult: ((event: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
};

function getRecognitionCtor(): (new () => RecognitionLike) | null {
  const scope = window as unknown as {
    SpeechRecognition?: new () => RecognitionLike;
    webkitSpeechRecognition?: new () => RecognitionLike;
  };
  return scope.SpeechRecognition ?? scope.webkitSpeechRecognition ?? null;
}

function playErrorBeep(): void {
  try {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    const ctx = new Ctor();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.value = 200;
    gain.gain.value = 0.07;
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.14);
    window.setTimeout(() => void ctx.close().catch(() => undefined), 420);
  } catch {
    /* الصوت غير متاح */
  }
}

function normalizeKind(kind: string): ErrorKind {
  if (kind === "substitution" || kind === "omission" || kind === "insertion" || kind === "reorder" || kind === "repetition" || kind === "uncertain") {
    return kind;
  }
  return "substitution";
}

/* ------------------------------------------------------------------ */
/* محرك التقاط التسميع (مباشر / تسجيل محلي / كتابي)                    */
/* ------------------------------------------------------------------ */

function TasmeeCapturePanel({
  ayahs,
  lang,
  hideWords,
  onResult,
}: {
  ayahs: AssessmentAyah[];
  lang: HifzLang;
  hideWords: boolean;
  onResult: (outcome: TasmeeOutcome, method: "voice" | "written") => void;
}) {
  const [mode, setMode] = useState<"idle" | "live" | "record" | "written">("idle");
  const [tokens, setTokens] = useState<string[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [written, setWritten] = useState("");
  const [revealed, setRevealed] = useState<Set<string>>(new Set());
  const tokensRef = useRef<string[]>([]);
  const committedRef = useRef<string[]>([]);
  const sessionRef = useRef<string[]>([]);
  const activeRef = useRef(false);
  const recognitionRef = useRef<RecognitionLike | null>(null);
  const prevWrongRef = useRef<Set<string>>(new Set());
  const recorder = useRecorder();

  const liveSupported = useMemo(() => hasSpeechRecognition(), []);
  const liveEval = useMemo(
    () => evaluateLive(ayahs, tokens.map((text) => ({ text, confidence: 0.85 }))),
    [ayahs, tokens],
  );

  const applyTokens = useCallback((list: string[]) => {
    tokensRef.current = list;
    setTokens(list);
  }, []);

  useEffect(() => {
    const wrongKeys = new Set(liveEval.wrong.map((w) => `${w.surah}:${w.ayah}:${w.word}`));
    let added = false;
    for (const key of wrongKeys) if (!prevWrongRef.current.has(key)) added = true;
    if (added) playErrorBeep();
    prevWrongRef.current = wrongKeys;
  }, [liveEval.wrong]);

  useEffect(() => {
    return () => {
      activeRef.current = false;
      try {
        recognitionRef.current?.stop();
      } catch {
        /* ignore */
      }
      if (recorder.recording) void recorder.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const startLive = () => {
    setError("");
    const Recognition = getRecognitionCtor();
    if (!Recognition) {
      setError(tr(lang, "التعرّف المباشر غير مدعوم على هذا الجهاز — استخدم التسجيل المحلي أو التسميع الكتابي.", "Live recognition is not supported on this device — use local recording or written input."));
      return;
    }
    committedRef.current = [];
    sessionRef.current = [];
    applyTokens([]);
    prevWrongRef.current = new Set();
    activeRef.current = true;
    let recognition: RecognitionLike;
    try {
      recognition = new Recognition();
    } catch {
      activeRef.current = false;
      setError(tr(lang, "تعذّر بدء التعرّف على الكلام.", "Could not start speech recognition."));
      return;
    }
    recognition.lang = "ar-SA";
    recognition.continuous = true;
    recognition.interimResults = true;
    try {
      recognition.maxAlternatives = 1;
    } catch {
      /* ignore */
    }
    recognition.onresult = (event) => {
      const session: string[] = [];
      for (let i = 0; i < event.results.length; i += 1) {
        const transcript = event.results[i]?.[0]?.transcript ?? "";
        for (const word of transcript.split(/\s+/)) if (word) session.push(word);
      }
      sessionRef.current = session;
      applyTokens([...committedRef.current, ...session]);
    };
    recognition.onerror = (event) => {
      const code = event.error ?? "";
      if (code === "no-speech" || code === "aborted") return;
      const message = recognitionErrorMessage(code);
      if (message) setError(message);
      if (code === "not-allowed" || code === "service-not-allowed") {
        activeRef.current = false;
        setMode("idle");
      }
    };
    recognition.onend = () => {
      if (!activeRef.current) return;
      committedRef.current = [...committedRef.current, ...sessionRef.current];
      sessionRef.current = [];
      applyTokens([...committedRef.current]);
      try {
        recognition.start();
      } catch {
        activeRef.current = false;
        setMode("idle");
      }
    };
    try {
      recognition.start();
      recognitionRef.current = recognition;
      setMode("live");
    } catch {
      activeRef.current = false;
      setError(tr(lang, "تعذّر بدء الاستماع إلى الميكروفون.", "Could not start listening to the microphone."));
    }
  };

  const stopLive = (): string[] => {
    activeRef.current = false;
    try {
      recognitionRef.current?.stop();
    } catch {
      /* ignore */
    }
    const finalTokens = [...committedRef.current, ...sessionRef.current];
    committedRef.current = finalTokens;
    sessionRef.current = [];
    applyTokens(finalTokens);
    setMode("idle");
    return finalTokens;
  };

  const finishVoice = () => {
    const finalTokens = mode === "live" ? stopLive() : tokensRef.current;
    if (!finalTokens.length) {
      setError(tr(lang, "لم نسمع كلمات واضحة. أعد المحاولة واقترب من الميكروفون.", "No clear words were heard. Try again closer to the microphone."));
      return;
    }
    const outcome = evaluateSpoken(ayahs, finalTokens.map((text) => ({ text, confidence: 0.85 })));
    onResult(outcome, "voice");
  };

  const startRecording = async () => {
    setError("");
    setBusy(true);
    const ok = await recorder.start();
    setBusy(false);
    if (!ok) {
      setError(recorder.error || tr(lang, "تعذّر تشغيل الميكروفون. اسمح بالوصول من إعدادات الجهاز.", "Could not start the microphone. Allow access in device settings."));
      return;
    }
    applyTokens([]);
    setMode("record");
  };

  const stopRecordingAndEvaluate = async () => {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const recorded = await recorder.stop();
      if (!recorded) {
        setError(tr(lang, "التسجيل قصير جدًا. أعد المحاولة.", "Recording is too short. Try again."));
        setMode("idle");
        return;
      }
      const spoken = await transcribeLocally(recorded.dataUrl);
      if (!spoken.ok) {
        setError(
          tr(
            lang,
            `${spoken.message} يمكنك استخدام التسميع الكتابي أو المحاولة لاحقًا. لم يُحفظ أي تسجيل صوتي.`,
            `${spoken.message} You can use written input or try later. No recording was saved.`,
          ),
        );
        setMode("idle");
        return;
      }
      const wordTokens = spoken.words.map((w) => w.text);
      applyTokens(wordTokens);
      const outcome = evaluateSpoken(ayahs, spoken.words);
      onResult(outcome, "voice");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : tr(lang, "تعذّر تقييم التسجيل.", "Could not evaluate the recording."));
      setMode("idle");
    } finally {
      setBusy(false);
    }
  };

  const cancelRecording = async () => {
    try {
      await recorder.stop();
    } catch {
      /* ignore */
    }
    setMode("idle");
  };

  const submitWritten = () => {
    const text = written.trim();
    if (!text) {
      setError(tr(lang, "اكتب ما تحفظه أولًا.", "Write what you have memorized first."));
      return;
    }
    onResult(evaluateWritten(ayahs, text), "written");
  };

  const toggleReveal = (key: string) => {
    setRevealed((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const ayahOrder = useMemo(() => {
    const order: string[] = [];
    for (const a of ayahs) {
      const key = `${a.surah}:${a.ayah}`;
      if (!order.includes(key)) order.push(key);
    }
    return order;
  }, [ayahs]);

  const wordsByAyah = useMemo(() => {
    const map = new Map<string, typeof liveEval.words>();
    for (const word of liveEval.words) {
      const key = `${word.surah}:${word.ayah}`;
      const list = map.get(key) ?? [];
      list.push(word);
      map.set(key, list);
    }
    return map;
  }, [liveEval.words]);

  if (mode === "written") {
    return (
      <div className="hv-capture">
        {!hideWords ? (
          <p className="hv-muted hv-small">{tr(lang, "اكتب الآيات من حفظك، ثم نقارنها بنص المصحف كلمة بكلمة.", "Write the verses from memory; we compare them word by word with the Mushaf text.")}</p>
        ) : (
          <p className="hv-muted hv-small">{tr(lang, "اكتب الآيات من حفظك دون النظر إلى النص.", "Write the verses from memory without looking at the text.")}</p>
        )}
        <textarea
          className="hv-textarea"
          dir="rtl"
          rows={6}
          value={written}
          onChange={(event) => setWritten(event.target.value)}
          placeholder={tr(lang, "اكتب الآيات من حفظك هنا…", "Write the verses from memory here…")}
          aria-label={tr(lang, "التسميع الكتابي", "Written recitation")}
        />
        {error ? <p className="hv-error" role="alert">{error}</p> : null}
        <div className="hv-actions">
          <button type="button" className="hv-btn hv-btn-primary" onClick={submitWritten}>
            <Icon name="check" size={18} /> {tr(lang, "تقييم التسميع", "Evaluate")}
          </button>
          <button type="button" className="hv-btn hv-btn-ghost" onClick={() => setMode("idle")}>
            {tr(lang, "رجوع", "Back")}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="hv-capture">
      {!hideWords ? (
        <div className="hv-words" aria-label={tr(lang, "كلمات التسميع", "Recitation words")}>
          {ayahOrder.map((ayahKey) => {
            const list = wordsByAyah.get(ayahKey) ?? [];
            const [s, a] = ayahKey.split(":").map(Number);
            return (
              <div key={ayahKey} className="hv-word-group">
                <span className="hv-ayah-ref">{tr(lang, `${surahNameOf(s)} ${a}`, `${surahNameOf(s)} ${a}`)}</span>
                <div className="hv-word-row" dir="rtl">
                  {list.map((word) => {
                    const isRevealed = revealed.has(word.key);
                    const showText = word.state === "ok" || isRevealed;
                    const wrongNew = word.state === "wrong" && !isRevealed;
                    return (
                      <button
                        key={word.key}
                        type="button"
                        className={`hv-word is-${word.state}${isRevealed ? " is-revealed" : ""}`}
                        onClick={() => toggleReveal(word.key)}
                        aria-label={
                          wrongNew
                            ? tr(lang, "كلمة خاطئة — اضغط لإظهارها", "Wrong word — tap to reveal")
                            : word.state === "pending"
                              ? tr(lang, "كلمة مخفية", "Hidden word")
                              : word.text
                        }
                        title={wrongNew ? tr(lang, "اضغط لإظهار الكلمة الصحيحة", "Tap to reveal the correct word") : undefined}
                      >
                        {showText ? word.text : word.state === "missing" ? "…" : "•••"}
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="hv-blind">
          <div className={`hv-mic-ring${mode === "live" || mode === "record" ? " is-on" : ""}`}>
            <Icon name="mic" size={30} />
          </div>
          <p className="hv-muted hv-small">
            {mode === "live"
              ? tr(lang, "جارٍ الاستماع… سمّع الآيات دون إظهار النص.", "Listening… recite without seeing the text.")
              : mode === "record"
                ? tr(lang, "جارٍ التسجيل محليًا…", "Recording locally…")
                : tr(lang, "التسميع النهائي دون إظهار النص القرآني. اضغط للبدء.", "Final recitation without showing the Quran text. Tap to start.")}
          </p>
          {tokens.length ? (
            <span className="hv-pill">{tr(lang, `${tokens.length} كلمة`, `${tokens.length} words`)}</span>
          ) : null}
        </div>
      )}

      {mode === "live" ? (
        <div className="hv-live-status">
          <span className="hv-rec-dot" aria-hidden="true" />
          <span>{tr(lang, "التعرّف المباشر يعمل — الكلمات الصحيحة تظهر تدريجيًا", "Live recognition is on — correct words appear gradually")}</span>
        </div>
      ) : null}

      {mode === "record" ? (
        <div className="hv-record-status">
          <span className="hv-rec-dot" aria-hidden="true" />
          <span>
            {tr(lang, "جارٍ التسجيل محليًا ", "Recording locally ")}
            {String(Math.floor(recorder.seconds / 60)).padStart(2, "0")}:{String(recorder.seconds % 60).padStart(2, "0")}
          </span>
        </div>
      ) : null}

      {error ? <p className="hv-error" role="alert">{error}</p> : null}

      <div className="hv-actions">
        {mode === "idle" ? (
          <>
            {liveSupported ? (
              <button type="button" className="hv-btn hv-btn-primary" onClick={startLive}>
                <Icon name="mic" size={18} /> {hideWords ? tr(lang, "ابدأ التسميع النهائي", "Start final recitation") : tr(lang, "ابدأ التسميع المباشر", "Start live recitation")}
              </button>
            ) : null}
            <button type="button" className={`hv-btn ${liveSupported ? "hv-btn-ghost" : "hv-btn-primary"}`} onClick={() => void startRecording()} disabled={busy}>
              <Icon name="record" size={18} /> {tr(lang, "تسجيل محلي", "Local recording")}
            </button>
            {tokensRef.current.length ? (
              <button type="button" className="hv-btn hv-btn-gold" onClick={finishVoice}>
                <Icon name="check" size={18} /> {tr(lang, "إنهاء التسميع", "Finish recitation")}
              </button>
            ) : null}
            <button type="button" className="hv-btn hv-btn-ghost" onClick={() => setMode("written")}>
              <Icon name="pen" size={18} /> {tr(lang, "تسميع كتابي", "Written input")}
            </button>
          </>
        ) : null}
        {mode === "live" ? (
          <>
            <button type="button" className="hv-btn hv-btn-primary" onClick={finishVoice}>
              <Icon name="check" size={18} /> {tr(lang, "إنهاء التسميع وتقييمه", "Finish and evaluate")}
            </button>
            <button type="button" className="hv-btn hv-btn-ghost" onClick={() => stopLive()}>
              <Icon name="stop" size={18} /> {tr(lang, "إيقاف الاستماع", "Stop listening")}
            </button>
          </>
        ) : null}
        {mode === "record" ? (
          <>
            <button type="button" className="hv-btn hv-btn-primary" onClick={() => void stopRecordingAndEvaluate()} disabled={busy}>
              <Icon name="check" size={18} /> {busy ? tr(lang, "جارٍ التحليل…", "Analyzing…") : tr(lang, "إيقاف وتحليل التسميع", "Stop and evaluate")}
            </button>
            <button type="button" className="hv-btn hv-btn-ghost" onClick={() => void cancelRecording()}>
              {tr(lang, "إلغاء", "Cancel")}
            </button>
          </>
        ) : null}
      </div>
      <p className="hv-muted hv-tiny">
        {tr(
          lang,
          "الأصوات مثل «آه، هه، همهمة» لا تُحتسب كلمات ولا أخطاءً. الصوت يُعالج على جهازك ولا يُرسل إلى الإنترنت.",
          "Sounds like “uh, hmm” are not counted as words or errors. Audio is processed on your device and is not sent online.",
        )}
      </p>
    </div>
  );
}

/* ------------------------------------------------------------------ */
/* الجلسة الرئيسية بأربعة مستويات                                       */
/* ------------------------------------------------------------------ */

export default function LevelSession({ ctl, launch, onExit }: { ctl: HifzCtl; launch: LevelLaunch; onExit: () => void }) {
  const lang = useHifzLang();
  const state = ctl.state;
  const plan = launch.planId ? state.plans.find((p) => p.id === launch.planId) : undefined;
  const reciterId = plan?.reciter ?? state.settings.reciter;
  const [ayahs, setAyahs] = useState<HafsAyah[]>([]);
  const [loadError, setLoadError] = useState("");
  const [loading, setLoading] = useState(true);
  const [elapsed, setElapsed] = useState(0);
  const startedAtRef = useRef(Date.now());

  const startLevel = launch.startLevel ?? 1;
  const [level, setLevel] = useState<1 | 2 | 3 | 4>(startLevel);
  const [completed1, setCompleted1] = useState(startLevel > 1);
  const [level2Outcome, setLevel2Outcome] = useState<TasmeeOutcome | null>(null);
  const [level2Method, setLevel2Method] = useState<"voice" | "written" | null>(null);
  const [finalOutcome, setFinalOutcome] = useState<TasmeeOutcome | null>(null);
  const [finalInfo, setFinalInfo] = useState<{ passed: boolean; mastered: boolean; attemptNumber: number } | null>(null);
  const [captureKey, setCaptureKey] = useState(0);
  const [errorsDone, setErrorsDone] = useState<Set<string>>(new Set());
  const [tafsir, setTafsir] = useState<Record<string, { loading?: boolean; text?: string; error?: string }>>({});
  const [playingKey, setPlayingKey] = useState<string | null>(null);
  const [practiceRecordingKey, setPracticeRecordingKey] = useState<string | null>(null);
  const [practiceAudio, setPracticeAudio] = useState<Record<string, string>>({});
  const practiceRecorder = useRecorder();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const seqRef = useRef(0);

  const units = launch.units;
  const unitKeys = useMemo(() => new Set(unitsAyahKeys(units)), [units]);
  const ayahMap = useMemo(() => new Map(ayahs.map((a) => [`${a.surah}:${a.ayah}`, a])), [ayahs]);
  const assessmentAyahs: AssessmentAyah[] = useMemo(
    () => ayahs.map((a) => ({ surah: a.surah, ayah: a.ayah, global: a.global, text: a.text })),
    [ayahs],
  );

  // تحميل النص من المصحف المحلي (يعمل دون إنترنت)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError("");
    loadHafsAyahs(unitsAyahKeys(units))
      .then((list) => {
        if (cancelled) return;
        if (!list.length) setLoadError(tr(lang, "تعذّر العثور على نص الآيات في المصحف المحلي.", "Could not find the verse text in the local Mushaf."));
        setAyahs(list);
      })
      .catch(() => {
        if (!cancelled) setLoadError(tr(lang, "تعذّر تحميل نص الآيات من الحزمة المحلية.", "Could not load the verse text from the local bundle."));
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [units, lang]);

  useEffect(() => {
    const timer = window.setInterval(() => setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000)), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const stopAudio = useCallback(() => {
    seqRef.current += 1;
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlayingKey(null);
  }, []);

  useEffect(() => {
    return () => {
      seqRef.current += 1;
      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.pause();
      }
      if (practiceRecorder.recording) void practiceRecorder.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const playAyahRepeated = useCallback(
    (surah: number, ayah: number, times = 1, rate = 1) => {
      stopAudio();
      const token = seqRef.current;
      const key = `${surah}:${ayah}`;
      setPlayingKey(key);
      let left = Math.max(1, times);
      const playOnce = () => {
        if (token !== seqRef.current) return;
        const audio = new Audio(ayahAudioUrl(reciterId, globalAyahOf(surah, ayah)));
        audio.playbackRate = rate;
        audioRef.current = audio;
        const done = () => {
          if (token !== seqRef.current) return;
          left -= 1;
          if (left > 0) window.setTimeout(playOnce, 500);
          else {
            setPlayingKey(null);
          }
        };
        audio.onended = done;
        audio.onerror = done;
        void audio.play().catch(done);
      };
      playOnce();
    },
    [reciterId, stopAudio],
  );

  // أخطاء المستوى الثاني أو الأخطاء المدخلة من قسم الأخطاء
  const initialErrors = useMemo<ErrorItem[]>(() => {
    if (!(launch.mode === "errors" || startLevel === 3) || level2Outcome) return [];
    const seen = new Set<string>();
    const items: ErrorItem[] = [];
    const push = (item: ErrorItem) => {
      if (seen.has(item.key)) return;
      seen.add(item.key);
      items.push(item);
    };
    for (const error of state.errors) {
      if (error.resolved) continue;
      const key = `${error.surah}:${error.ayah}`;
      if (!unitKeys.has(key)) continue;
      push({
        key: `state-${error.id}`,
        surah: error.surah,
        ayah: error.ayah,
        word: error.word,
        expected: error.expected,
        spoken: error.spoken,
        kind: normalizeKind(error.kind),
        ayahText: ayahMap.get(key)?.text,
      });
    }
    if (!items.length) {
      for (const hard of state.hardAyahs) {
        if (hard.mastered || !unitKeys.has(hard.key)) continue;
        const found = ayahMap.get(hard.key);
        const text = found?.text ?? "";
        const words = text.split(/\s+/).filter(Boolean);
        push({
          key: `hard-${hard.key}`,
          surah: hard.surah,
          ayah: hard.ayah,
          expected: words[0] ?? ayahRefLabel(hard.surah, hard.ayah),
          kind: "uncertain",
          ayahText: text,
        });
      }
    }
    return items;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level2Outcome]);

  const errorItems = useMemo<ErrorItem[]>(() => {
    if (level2Outcome) {
      const seen = new Set<string>();
      const items: ErrorItem[] = [];
      for (const error of level2Outcome.errors) {
        if (error.kind === "uncertain") continue;
        const key = `${error.surah}:${error.ayah}:${error.word ?? 0}:${error.expected}:${error.kind}`;
        if (seen.has(key)) continue;
        seen.add(key);
        items.push({
          key: `l2-${key}`,
          surah: error.surah,
          ayah: error.ayah,
          word: error.word,
          expected: error.expected,
          spoken: error.spoken,
          kind: normalizeKind(error.kind),
          ayahText: ayahMap.get(`${error.surah}:${error.ayah}`)?.text,
        });
      }
      return items;
    }
    return initialErrors;
  }, [level2Outcome, initialErrors, ayahMap]);

  const allErrorsDone = errorItems.length === 0 || errorItems.every((item) => errorsDone.has(item.key));

  const unlocked = useMemo(() => {
    return {
      1: true,
      2: completed1,
      3: completed1 && level2Outcome !== null && errorItems.length > 0,
      4: completed1 && allErrorsDone && (level2Outcome !== null || initialErrors.length > 0),
    } as Record<1 | 2 | 3 | 4, boolean>;
  }, [completed1, level2Outcome, errorItems.length, allErrorsDone, initialErrors.length]);

  const goLevel = (next: 1 | 2 | 3 | 4) => {
    if (!unlocked[next]) {
      ctl.toast(tr(lang, "أكمل المستوى السابق أولًا.", "Complete the previous level first."), "info");
      return;
    }
    stopAudio();
    if (practiceRecorder.recording) void practiceRecorder.stop().catch(() => undefined);
    setLevel(next);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleLevel2 = (outcome: TasmeeOutcome, method: "voice" | "written") => {
    const now = Date.now();
    const kind = `${launch.kind ?? launch.mode}-level2`;
    if (launch.affectMastery !== false) {
      ctl.update((prev) =>
        recordAttempt(
          prev,
          {
            units,
            method,
            kind,
            planId: launch.planId,
            dayId: launch.dayId,
            accuracy: outcome.accuracy,
            wordCount: outcome.wordCount,
            ayatCount: unitsAyatCount(units),
            errors: outcome.errors,
            resolvedWords: outcome.resolvedWords,
            transcript: outcome.transcript,
            durationSec: Math.round((now - startedAtRef.current) / 1000),
            affectMastery: false,
          },
          now,
        ),
      );
    }
    setLevel2Outcome(outcome);
    setLevel2Method(method);
    setErrorsDone(new Set());
    const hasErrors = outcome.errors.some((e) => e.kind !== "uncertain");
    setLevel(hasErrors ? 3 : 4);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const handleFinal = (outcome: TasmeeOutcome, method: "voice" | "written") => {
    const now = Date.now();
    const affectMastery = launch.affectMastery !== false;
    const kind = launch.kind ?? `${launch.mode}-final`;
    const attemptNumber = attemptNumberFor(state, { units, kind, dayId: launch.dayId }, now);
    const previousStrong = unitsAyahKeys(units).every((key) => {
      const status = state.ayat[key]?.status;
      return status === "memorized" || status === "mastered";
    });
    const mastered = affectMastery && outcome.passed && outcome.uniqueErrorCount === 0 && (attemptNumber >= 2 || previousStrong);
    if (affectMastery) {
      ctl.update((prev) =>
        recordAttempt(
          prev,
          {
            units,
            method,
            kind,
            planId: launch.planId,
            dayId: launch.dayId,
            accuracy: outcome.accuracy,
            wordCount: outcome.wordCount,
            ayatCount: unitsAyatCount(units),
            errors: outcome.errors,
            resolvedWords: outcome.resolvedWords,
            transcript: outcome.transcript,
            durationSec: Math.round((now - startedAtRef.current) / 1000),
            reviewKind: launch.reviewKind,
            affectMastery: true,
          },
          now,
        ),
      );
    }
    setFinalOutcome(outcome);
    setFinalInfo({ passed: outcome.passed, mastered, attemptNumber });
    launch.onFinished?.({
      passed: outcome.passed,
      errorRate: outcome.errorRate,
      attemptNumber,
      mastered,
      needsReview: !outcome.passed,
    });
    if (outcome.passed) {
      ctl.toast(
        mastered
          ? tr(lang, "أُتقن الحفظ ما شاء الله.", "Memorization mastered, well done.")
          : tr(lang, "اجتزت التسميع النهائي.", "Final recitation passed."),
        "success",
      );
    }
  };

  const retryFromLevel2 = () => {
    stopAudio();
    setLevel2Outcome(null);
    setLevel2Method(null);
    setFinalOutcome(null);
    setFinalInfo(null);
    setErrorsDone(new Set());
    setCaptureKey((k) => k + 1);
    setLevel(2);
  };

  const retryFinal = () => {
    stopAudio();
    setFinalOutcome(null);
    setFinalInfo(null);
    setCaptureKey((k) => k + 1);
  };

  const toggleErrorDone = (key: string) => {
    setErrorsDone((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const loadTafsir = async (surah: number, ayah: number) => {
    const key = `${surah}:${ayah}`;
    if (tafsir[key]?.text || tafsir[key]?.loading) return;
    setTafsir((prev) => ({ ...prev, [key]: { loading: true } }));
    try {
      const entry = await fetchTafsir(surah, ayah);
      setTafsir((prev) => ({ ...prev, [key]: { text: entry.text } }));
    } catch (reason) {
      setTafsir((prev) => ({
        ...prev,
        [key]: { error: reason instanceof Error ? reason.message : tr(lang, "تعذّر تحميل التفسير.", "Could not load tafsir.") },
      }));
    }
  };

  const startPracticeRecording = async (key: string) => {
    stopAudio();
    if (practiceRecorder.recording) await practiceRecorder.stop().catch(() => undefined);
    const ok = await practiceRecorder.start();
    if (!ok) {
      ctl.toast(practiceRecorder.error || tr(lang, "تعذّر تشغيل الميكروفون.", "Could not start the microphone."), "error");
      return;
    }
    setPracticeRecordingKey(key);
  };

  const stopPracticeRecording = async () => {
    const key = practiceRecordingKey;
    if (!key) return;
    const recorded = await practiceRecorder.stop();
    setPracticeRecordingKey(null);
    if (recorded) setPracticeAudio((prev) => ({ ...prev, [key]: recorded.dataUrl }));
  };

  const title = launch.title || tr(lang, "جلسة الحفظ", "Memorization session");
  const levelLabels = [
    tr(lang, "الاستماع", "Listen"),
    tr(lang, "التسميع المباشر", "Live recitation"),
    tr(lang, "الأخطاء", "Errors"),
    tr(lang, "التسميع النهائي", "Final recitation"),
  ];

  /* ----------------------------- المستوى 1: الاستماع ----------------------------- */
  const [speed, setSpeed] = useState(plan?.speed ?? 1);
  const [repeats, setRepeats] = useState(Math.max(1, plan?.repeat ?? 3));
  const [intervalSec, setIntervalSec] = useState(1);
  const [scopeMode, setScopeMode] = useState<"ayah" | "range" | "all">("all");
  const [targetIndex, setTargetIndex] = useState(0);
  const [rangeFrom, setRangeFrom] = useState(0);
  const [rangeTo, setRangeTo] = useState(Math.max(0, ayahs.length - 1));
  const [showText, setShowText] = useState(true);
  const [playing, setPlaying] = useState(false);
  const [playingIndex, setPlayingIndex] = useState<number | null>(null);
  const [audioError, setAudioError] = useState("");
  const listenSeqRef = useRef(0);

  useEffect(() => {
    if (rangeTo > ayahs.length - 1) setRangeTo(Math.max(0, ayahs.length - 1));
    if (rangeFrom > ayahs.length - 1) setRangeFrom(0);
    if (targetIndex > ayahs.length - 1) setTargetIndex(0);
  }, [ayahs.length, rangeTo, rangeFrom, targetIndex]);

  const stopListen = useCallback(() => {
    listenSeqRef.current += 1;
    if (audioRef.current) {
      audioRef.current.onended = null;
      audioRef.current.onerror = null;
      audioRef.current.pause();
      audioRef.current = null;
    }
    setPlaying(false);
    setPlayingIndex(null);
  }, []);

  useEffect(() => {
    return () => {
      listenSeqRef.current += 1;
      if (audioRef.current) {
        audioRef.current.onended = null;
        audioRef.current.pause();
      }
    };
  }, []);

  const listenQueue = useCallback((): number[] => {
    if (!ayahs.length) return [];
    if (scopeMode === "ayah") return [Math.min(Math.max(0, targetIndex), ayahs.length - 1)];
    if (scopeMode === "range") {
      const from = Math.min(rangeFrom, rangeTo);
      const to = Math.min(Math.max(rangeFrom, rangeTo), ayahs.length - 1);
      const list: number[] = [];
      for (let i = Math.max(0, from); i <= to; i += 1) list.push(i);
      return list;
    }
    return ayahs.map((_, index) => index);
  }, [ayahs, scopeMode, targetIndex, rangeFrom, rangeTo]);

  const startListen = useCallback(
    (overrideQueue?: number[]) => {
      const queue = overrideQueue ?? listenQueue();
      if (!queue.length || !ayahs.length) return;
      stopListen();
      listenSeqRef.current += 1;
      const token = listenSeqRef.current;
      setPlaying(true);
      setAudioError("");
      const playAt = (qi: number, rep: number) => {
        if (token !== listenSeqRef.current) return;
        if (qi >= queue.length) {
          setPlaying(false);
          setPlayingIndex(null);
          return;
        }
        const idx = queue[qi];
        const ayah = ayahs[idx];
        if (!ayah) {
          setPlaying(false);
          setPlayingIndex(null);
          return;
        }
        setPlayingIndex(idx);
        const audio = new Audio(ayahAudioUrl(reciterId, globalAyahOf(ayah.surah, ayah.ayah)));
        audio.playbackRate = speed;
        audioRef.current = audio;
        const advance = () => {
          if (token !== listenSeqRef.current) return;
          const wait = Math.max(0, intervalSec) * 1000;
          if (rep < repeats) {
            if (wait > 0) window.setTimeout(() => playAt(qi, rep + 1), wait);
            else playAt(qi, rep + 1);
          } else if (qi + 1 < queue.length) {
            if (wait > 0) window.setTimeout(() => playAt(qi + 1, 1), wait);
            else playAt(qi + 1, 1);
          } else {
            setPlaying(false);
            setPlayingIndex(null);
          }
        };
        audio.onended = advance;
        audio.onerror = () => {
          if (token !== listenSeqRef.current) return;
          setAudioError(tr(lang, "تعذّر تشغيل التلاوة الآن (قد تحتاج اتصالًا أول مرة). يمكنك متابعة القراءة من النص.", "Playback is unavailable now (it may need a connection the first time). You can still read the text."));
          setPlaying(false);
          setPlayingIndex(null);
        };
        void audio.play().catch(() => {
          if (token !== listenSeqRef.current) return;
          setAudioError(tr(lang, "تعذّر تشغيل التلاوة الآن. يمكنك متابعة القراءة من النص.", "Playback is unavailable now. You can still read the text."));
          setPlaying(false);
          setPlayingIndex(null);
        });
      };
      playAt(0, 1);
    },
    [ayahs, listenQueue, stopListen, reciterId, speed, repeats, intervalSec, lang],
  );

  useEffect(() => {
    if (audioRef.current) audioRef.current.playbackRate = speed;
  }, [speed]);

  const finishListening = () => {
    stopListen();
    setCompleted1(true);
    setLevel(2);
    if (typeof window !== "undefined") window.scrollTo({ top: 0, behavior: "smooth" });
  };

  /* ----------------------------- المستوى 2 ----------------------------- */
  const level2Errors = useMemo(
    () => errorItems.filter((item) => (item.key.startsWith("l2-") ? true : false)),
    [errorItems],
  );

  const renderLevel1 = () => (
    <div className="hv-card">
      <div className="hv-card-head">
        <div>
          <h3 className="hv-h3">{tr(lang, "١. الاستماع والترديد", "1. Listen and repeat")}</h3>
          <p className="hv-muted hv-small">{tr(lang, "استمع للنص القرآني وردد خلف القارئ، وتحكم في السرعة والتكرار والفاصل.", "Listen to the Quran text and repeat after the reciter. Control speed, repeats and pauses.")}</p>
        </div>
        <button type="button" className="hv-icon-btn" onClick={() => setShowText((v) => !v)} aria-label={tr(lang, "إظهار أو إخفاء النص", "Show or hide text")} title={tr(lang, "إظهار/إخفاء النص", "Show/hide text")}>
          <Icon name={showText ? "eye" : "eyeOff"} size={20} />
        </button>
      </div>

      <div className="hv-controls-grid">
        <label className="hv-field">
          <span>{tr(lang, "نطاق التكرار", "Repeat scope")}</span>
          <select className="hv-select" value={scopeMode} onChange={(event) => setScopeMode(event.target.value as "ayah" | "range" | "all")}>
            <option value="all">{tr(lang, "المقرر كاملًا (فقرة)", "Full portion (paragraph)")}</option>
            <option value="range">{tr(lang, "مقطع محدد", "Custom range")}</option>
            <option value="ayah">{tr(lang, "آية واحدة", "Single verse")}</option>
          </select>
        </label>
        {scopeMode === "ayah" ? (
          <label className="hv-field">
            <span>{tr(lang, "الآية", "Verse")}</span>
            <select className="hv-select" value={targetIndex} onChange={(event) => setTargetIndex(Number(event.target.value))}>
              {ayahs.map((a, index) => (
                <option key={`${a.surah}:${a.ayah}`} value={index}>{ayahRefLabel(a.surah, a.ayah)}</option>
              ))}
            </select>
          </label>
        ) : null}
        {scopeMode === "range" ? (
          <>
            <label className="hv-field">
              <span>{tr(lang, "من", "From")}</span>
              <select className="hv-select" value={Math.min(rangeFrom, rangeTo)} onChange={(event) => setRangeFrom(Number(event.target.value))}>
                {ayahs.map((a, index) => (
                  <option key={`${a.surah}:${a.ayah}:f`} value={index}>{ayahRefLabel(a.surah, a.ayah)}</option>
                ))}
              </select>
            </label>
            <label className="hv-field">
              <span>{tr(lang, "إلى", "To")}</span>
              <select className="hv-select" value={Math.max(rangeFrom, rangeTo)} onChange={(event) => setRangeTo(Number(event.target.value))}>
                {ayahs.map((a, index) => (
                  <option key={`${a.surah}:${a.ayah}:t`} value={index}>{ayahRefLabel(a.surah, a.ayah)}</option>
                ))}
              </select>
            </label>
          </>
        ) : null}
        <label className="hv-field">
          <span>{tr(lang, "عدد مرات التكرار", "Repeats")}</span>
          <select className="hv-select" value={repeats} onChange={(event) => setRepeats(Number(event.target.value))}>
            {[1, 2, 3, 4, 5, 7, 10].map((n) => (
              <option key={n} value={n}>{tr(lang, `${n} ${n === 1 ? "مرة" : n === 2 ? "مرتين" : "مرات"}`, `${n}×`)}</option>
            ))}
          </select>
        </label>
        <label className="hv-field">
          <span>{tr(lang, "الفاصل بين التكرارات", "Pause between repeats")}</span>
          <select className="hv-select" value={intervalSec} onChange={(event) => setIntervalSec(Number(event.target.value))}>
            {[0, 1, 2, 3, 5, 8].map((n) => (
              <option key={n} value={n}>{tr(lang, `${n} ${n === 1 ? "ثانية" : n === 2 ? "ثانيتين" : "ثوانٍ"}`, `${n}s`)}</option>
            ))}
          </select>
        </label>
        <div className="hv-field">
          <span>{tr(lang, "سرعة الصوت", "Playback speed")}</span>
          <div className="hv-chip-row">
            {[0.6, 0.75, 1, 1.25, 1.5].map((value) => (
              <button key={value} type="button" className={`hv-chip${Math.abs(speed - value) < 0.01 ? " is-active" : ""}`} onClick={() => setSpeed(value)}>
                {value}×
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="hv-actions">
        {playing ? (
          <button type="button" className="hv-btn hv-btn-primary" onClick={stopListen}>
            <Icon name="stop" size={18} /> {tr(lang, "إيقاف", "Stop")}
          </button>
        ) : (
          <button type="button" className="hv-btn hv-btn-primary" onClick={() => startListen()}>
            <Icon name="play" size={18} /> {tr(lang, "تشغيل الاستماع", "Play")}
          </button>
        )}
        <button type="button" className="hv-btn hv-btn-ghost" onClick={() => startListen()} disabled={!ayahs.length}>
          <Icon name="repeat" size={18} /> {tr(lang, "إعادة التشغيل", "Replay")}
        </button>
        <button type="button" className="hv-btn hv-btn-gold" onClick={finishListening}>
          <Icon name="check" size={18} /> {tr(lang, "أكملت الاستماع", "Listening done")}
        </button>
      </div>

      {audioError ? <p className="hv-warn">{audioError}</p> : null}

      {showText && ayahs.length ? (
        <div className="hv-ayat-list" dir="rtl">
          {ayahs.map((ayah, index) => (
            <button
              key={`${ayah.surah}:${ayah.ayah}`}
              type="button"
              className={`hv-ayah${playingIndex === index ? " is-playing" : ""}`}
              onClick={() => startListen([index])}
              title={tr(lang, "اضغط للاستماع لهذه الآية", "Tap to listen to this verse")}
            >
              <span className="hv-ayah-ref">{ayahRefLabel(ayah.surah, ayah.ayah)}</span>
              <span className="hv-ayah-text">{ayah.text}</span>
            </button>
          ))}
        </div>
      ) : null}
    </div>
  );

  /* ----------------------------- المستوى 2 ----------------------------- */
  const renderLevel2 = () => (
    <div className="hv-card">
      <div className="hv-card-head">
        <div>
          <h3 className="hv-h3">{tr(lang, "٢. التسميع المباشر", "2. Live recitation")}</h3>
          <p className="hv-muted hv-small">
            {tr(lang, "النص مخفي. ابدأ القراءة لتظهر الكلمات التي نطقتها تدريجيًا: الصحيحة بالأخضر والخاطئة مميزة بصوت تنبيه.", "The text is hidden. Start reciting to reveal your words gradually: correct in green, wrong marked with a sound alert.")}
          </p>
        </div>
      </div>
      {loading ? <p className="hv-muted">{tr(lang, "جارٍ تحميل النص…", "Loading text…")}</p> : null}
      {loadError ? <p className="hv-error">{loadError}</p> : null}
      {!loading && !loadError && assessmentAyahs.length ? (
        <TasmeeCapturePanel key={`l2-${captureKey}`} ayahs={assessmentAyahs} lang={lang} hideWords={false} onResult={handleLevel2} />
      ) : null}
      <div className="hv-actions">
        <button type="button" className="hv-btn hv-btn-ghost" onClick={() => goLevel(1)}>
          <Icon name="arrow" size={18} /> {tr(lang, "رجوع للاستماع", "Back to listening")}
        </button>
      </div>
      {level2Errors.length ? (
        <p className="hv-muted hv-tiny">{tr(lang, `سُجّلت ${level2Errors.length} ملاحظة للتدريب في المستوى التالي.`, `${level2Errors.length} notes recorded for practice in the next level.`)}</p>
      ) : null}
    </div>
  );

  /* ----------------------------- المستوى 3 ----------------------------- */
  const renderLevel3 = () => {
    if (!errorItems.length) {
      return (
        <div className="hv-card">
          <h3 className="hv-h3">{tr(lang, "٣. عرض الأخطاء وتكرارها", "3. Errors practice")}</h3>
          <p className="hv-muted">{tr(lang, "لا توجد أخطاء في تسميعك السابق. يمكنك الانتقال إلى التسميع النهائي.", "No errors in your previous recitation. You can move to the final recitation.")}</p>
          <div className="hv-actions">
            <button type="button" className="hv-btn hv-btn-primary" onClick={() => goLevel(4)}>
              {tr(lang, "التالي: التسميع النهائي", "Next: final recitation")} <Icon name="arrow" size={18} />
            </button>
          </div>
        </div>
      );
    }
    const langKindLabel = (kind: ErrorKind) => (lang === "en" ? KIND_LABEL_EN[kind] ?? kind : KIND_LABEL_AR[kind] ?? kind);
    return (
      <div className="hv-stack">
        <div className="hv-card">
          <div className="hv-card-head">
            <div>
              <h3 className="hv-h3">{tr(lang, "٣. عرض الأخطاء وتكرارها", "3. Errors practice")}</h3>
              <p className="hv-muted hv-small">
                {tr(lang, "استمع للموضع الصحيح، سجّل صوتك محليًا واسمعه، وكرر حتى الإتقان. التفسير الميسر متاح لكل آية.", "Listen to the correct position, record your voice locally and play it back, and repeat until you master it. Tafsir Muyassar is available for each verse.")}
              </p>
            </div>
            <span className="hv-pill">{errorsDone.size}/{errorItems.length}</span>
          </div>
          {level2Method === "written" ? (
            <p className="hv-muted hv-tiny">{tr(lang, "المستوى السابق كان تسميعًا كتابيًا.", "The previous level used written input.")}</p>
          ) : null}
        </div>

        {errorItems.map((item) => {
          const ayahKey = `${item.surah}:${item.ayah}`;
          const fullText = item.ayahText ?? ayahMap.get(ayahKey)?.text ?? "";
          const done = errorsDone.has(item.key);
          const playingThis = playingKey === ayahKey;
          const recordState = tafsir[ayahKey];
          const recorded = practiceAudio[item.key];
          return (
            <div key={item.key} className={`hv-card hv-error-card${done ? " is-done" : ""}`}>
              <div className="hv-error-head">
                <div>
                  <span className="hv-ayah-ref">{ayahRefLabel(item.surah, item.ayah)}</span>
                  <div className="hv-error-word">{item.expected}</div>
                  <p className="hv-muted hv-tiny">
                    {langKindLabel(item.kind)}
                    {item.spoken ? tr(lang, ` · نطقت: ${item.spoken}`, ` · you said: ${item.spoken}`) : ""}
                  </p>
                </div>
                <button type="button" className={`hv-check-btn${done ? " is-on" : ""}`} onClick={() => toggleErrorDone(item.key)} aria-pressed={done}>
                  <Icon name="check" size={18} /> {done ? tr(lang, "أُتقن", "Done") : tr(lang, "أتقنته", "I mastered it")}
                </button>
              </div>
              <p className="hv-quran-text" dir="rtl">{fullText || "…"}</p>
              <div className="hv-actions">
                <button type="button" className="hv-btn hv-btn-ghost" onClick={() => playAyahRepeated(item.surah, item.ayah, 1)} disabled={playingThis}>
                  <Icon name="volume" size={18} /> {tr(lang, "سماع الشيخ", "Listen to reciter")}
                </button>
                <button type="button" className="hv-btn hv-btn-ghost" onClick={() => playAyahRepeated(item.surah, item.ayah, 3)}>
                  <Icon name="repeat" size={18} /> {tr(lang, "تكرار ٣ مرات", "Repeat 3×")}
                </button>
                {practiceRecordingKey === item.key ? (
                  <button type="button" className="hv-btn hv-btn-primary" onClick={() => void stopPracticeRecording()}>
                    <Icon name="stop" size={18} /> {tr(lang, `إيقاف التسجيل ${practiceRecorder.seconds}ث`, `Stop recording ${practiceRecorder.seconds}s`)}
                  </button>
                ) : (
                  <button type="button" className="hv-btn hv-btn-ghost" onClick={() => void startPracticeRecording(item.key)} disabled={Boolean(practiceRecordingKey)}>
                    <Icon name="mic" size={18} /> {tr(lang, "سجّل صوتك", "Record your voice")}
                  </button>
                )}
                <button
                  type="button"
                  className="hv-btn hv-btn-ghost"
                  onClick={() => void loadTafsir(item.surah, item.ayah)}
                  aria-expanded={Boolean(recordState?.text)}
                >
                  <Icon name="bookOpen" size={18} /> {tr(lang, "التفسير الميسر", "Tafsir")}
                </button>
              </div>
              {recorded ? (
                <div className="hv-practice-audio">
                  <audio controls src={recorded} aria-label={tr(lang, "تسجيل صوتي محلي", "Local voice recording")} />
                  <button type="button" className="hv-icon-btn" onClick={() => setPracticeAudio((prev) => { const next = { ...prev }; delete next[item.key]; return next; })} aria-label={tr(lang, "حذف التسجيل", "Delete recording")}>
                    <Icon name="trash" size={18} />
                  </button>
                  <span className="hv-muted hv-tiny">{tr(lang, "محفوظ على جهازك فقط", "On your device only")}</span>
                </div>
              ) : null}
              {recordState?.loading ? <p className="hv-muted hv-tiny">{tr(lang, "جارٍ تحميل التفسير…", "Loading tafsir…")}</p> : null}
              {recordState?.error ? <p className="hv-warn hv-tiny">{recordState.error}</p> : null}
              {recordState?.text ? (
                <div className="hv-tafsir">
                  <span className="hv-muted hv-tiny">{tr(lang, "التفسير الميسر", "Tafsir Muyassar")}</span>
                  <p>{recordState.text}</p>
                </div>
              ) : null}
            </div>
          );
        })}

        <div className="hv-actions">
          <button type="button" className="hv-btn hv-btn-primary" onClick={() => goLevel(4)} disabled={!allErrorsDone}>
            <Icon name="lock" size={16} /> {allErrorsDone ? tr(lang, "التالي: التسميع النهائي", "Next: final recitation") : tr(lang, "أتقن كل الأخطاء للمتابعة", "Master all errors to continue")}
          </button>
          <button type="button" className="hv-btn hv-btn-ghost" onClick={retryFromLevel2}>
            <Icon name="repeat" size={18} /> {tr(lang, "إعادة التسميع المباشر", "Retry live recitation")}
          </button>
        </div>
      </div>
    );
  };

  /* ----------------------------- المستوى 4 ----------------------------- */
  const renderLevel4 = () => {
    if (finalOutcome && finalInfo) {
      const errPercent = Math.round(finalOutcome.errorRate * 100);
      const passed = finalOutcome.passed;
      return (
        <div className="hv-stack">
          <div className={`hv-result-card ${passed ? (finalInfo.mastered ? "is-mastered" : "is-good") : "is-review"}`}>
            <span className="hv-result-label">
              {passed
                ? finalInfo.mastered
                  ? tr(lang, "حفظ متقن", "Mastered")
                  : tr(lang, "اجتزت — يحتاج تثبيتًا", "Passed — keep practicing")
                : tr(lang, "يحتاج إعادة", "Needs retry")}
            </span>
            <div className="hv-result-grid">
              <div><strong>{errPercent}%</strong><span>{tr(lang, "نسبة الأخطاء", "Error rate")}</span></div>
              <div><strong>{Math.round(finalOutcome.accuracy * 100)}%</strong><span>{tr(lang, "دقة الكلمات", "Word accuracy")}</span></div>
              <div><strong>{finalOutcome.uniqueErrorCount}</strong><span>{tr(lang, "أخطاء", "Errors")}</span></div>
              <div><strong>{finalInfo.attemptNumber}/{MAX_ATTEMPTS_PER_ITEM}</strong><span>{tr(lang, "المحاولة", "Attempt")}</span></div>
            </div>
            <p className="hv-muted hv-small">
              {passed
                ? finalInfo.mastered
                  ? tr(lang, "ما شاء الله، تسميع نظيف. واصل المراجعة المتباعدة ليبقى الحفظ متينًا.", "Excellent, clean recitation. Keep spaced review to keep it strong.")
                  : tr(lang, "نسبة الأخطاء ضمن الحد المسموح (40%). أعد التسميع النهائي مرة نظيفة للإتقان الكامل.", "Error rate is within the allowed limit (40%). Do one clean final recitation for full mastery.")
                : tr(lang, "تجاوزت نسبة الأخطاء 40%. راجع الأخطاء وأعد المحاولة — حفظك السابق محفوظ.", "Error rate exceeded 40%. Review the errors and try again — your progress is saved.")}
            </p>
            {finalOutcome.uniqueErrorCount > 0 ? (
              <div className="hv-word-row" dir="rtl">
                {finalOutcome.errors.filter((e) => e.kind !== "uncertain").slice(0, 12).map((error, index) => (
                  <span key={`${error.surah}:${error.ayah}:${index}`} className="hv-word is-wrong is-revealed">{error.expected}</span>
                ))}
              </div>
            ) : null}
            {finalOutcome.summary.skippedPassages.length ? (
              <p className="hv-warn hv-small">
                {tr(
                  lang,
                  `آيات ومقاطع منسية: ${finalOutcome.summary.skippedPassages
                    .slice(0, 4)
                    .map((passage) => `${ayahRefLabel(passage.surah, passage.ayahFrom)}${passage.ayahTo !== passage.ayahFrom ? ` – ${ayahRefLabel(passage.surah, passage.ayahTo)}` : ""}`)
                    .join("، ")}${finalOutcome.summary.skippedAyahs > 0 ? ` (منها ${finalOutcome.summary.skippedAyahs} آية كاملة)` : ""}`,
                  `Forgotten passages: ${finalOutcome.summary.skippedPassages
                    .slice(0, 4)
                    .map((passage) => `${ayahRefLabel(passage.surah, passage.ayahFrom)}${passage.ayahTo !== passage.ayahFrom ? ` – ${ayahRefLabel(passage.surah, passage.ayahTo)}` : ""}`)
                    .join(", ")}${finalOutcome.summary.skippedAyahs > 0 ? ` (${finalOutcome.summary.skippedAyahs} complete verses)` : ""}`,
                )}
              </p>
            ) : null}
          </div>
          <div className="hv-actions">
            {!finalInfo.mastered ? (
              <button type="button" className="hv-btn hv-btn-primary" onClick={retryFinal}>
                <Icon name="repeat" size={18} /> {tr(lang, "إعادة التسميع النهائي", "Retry final recitation")}
              </button>
            ) : null}
            <button type="button" className={`hv-btn ${finalInfo.mastered ? "hv-btn-primary" : "hv-btn-ghost"}`} onClick={onExit}>
              <Icon name="check" size={18} /> {tr(lang, "إنهاء الجلسة", "Finish session")}
            </button>
            {!passed ? (
              <button type="button" className="hv-btn hv-btn-ghost" onClick={retryFromLevel2}>
                <Icon name="headphones" size={18} /> {tr(lang, "عد إلى الاستماع والتسميع", "Back to listening")}
              </button>
            ) : null}
          </div>
        </div>
      );
    }
    return (
      <div className="hv-card">
        <div className="hv-card-head">
          <div>
            <h3 className="hv-h3">{tr(lang, "٤. التسميع النهائي", "4. Final recitation")}</h3>
            <p className="hv-muted hv-small">
              {tr(lang, "اختبر حفظك دون إظهار النص القرآني. يُقيَّم صحة الكلمات والترتيب والنقص والزيادة وعدد الأخطاء، والنجاح عند أخطاء 40% أو أقل.", "Test your memorization with no Quran text shown. Words, order, omissions, additions and error count are evaluated. Pass at 40% errors or less.")}
            </p>
          </div>
          <span className="hv-pill">{tr(lang, `${unitsAyatCount(units)} آية`, `${unitsAyatCount(units)} verses`)}</span>
        </div>
        {loading ? <p className="hv-muted">{tr(lang, "جارٍ تحميل النص…", "Loading text…")}</p> : null}
        {loadError ? <p className="hv-error">{loadError}</p> : null}
        {!loading && !loadError && assessmentAyahs.length ? (
          <TasmeeCapturePanel key={`l4-${captureKey}`} ayahs={assessmentAyahs} lang={lang} hideWords onResult={handleFinal} />
        ) : null}
        <div className="hv-actions">
          <button type="button" className="hv-btn hv-btn-ghost" onClick={() => goLevel(3)}>
            <Icon name="arrow" size={18} /> {tr(lang, "رجوع للأخطاء", "Back to errors")}
          </button>
        </div>
      </div>
    );
  };

  const renderLevel = () => {
    if (!unlocked[level]) return renderLevel1();
    if (level === 1) return renderLevel1();
    if (level === 2) return renderLevel2();
    if (level === 3) return renderLevel3();
    return renderLevel4();
  };

  return (
    <div className="hv-layer" role="dialog" aria-modal="true" aria-label={title}>
      <div className="hv-shell">
        <div className="hv-session-head">
          <button type="button" className="hv-icon-btn" onClick={onExit} aria-label={tr(lang, "رجوع", "Back")}>
            <Icon name="arrow" size={20} className="hv-back-icon" />
          </button>
          <div className="hv-session-title">
            <h2 className="hv-h2">{title}</h2>
            <p className="hv-muted hv-tiny">
              {unitsAyatCount(units)} {tr(lang, "آية", "verses")} · {ayahRefLabel(units[0]?.surah ?? 1, units[0]?.from ?? 1)}
              {units.length > 1 ? ` – ${ayahRefLabel(units[units.length - 1].surah, units[units.length - 1].to)}` : ""}
            </p>
          </div>
          <span className="hv-pill hv-monospace">
            {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}
          </span>
        </div>

        <nav className="hv-levels" aria-label={tr(lang, "مستويات الحفظ", "Memorization levels")}>
          {([1, 2, 3, 4] as const).map((step) => {
            const isUnlocked = unlocked[step];
            const isDone =
              (step === 1 && completed1) ||
              (step === 2 && level2Outcome !== null) ||
              (step === 3 && level2Outcome !== null && errorItems.length > 0 && allErrorsDone) ||
              (step === 4 && finalOutcome !== null && finalOutcome.passed);
            return (
              <button
                key={step}
                type="button"
                className={`hv-level${level === step ? " is-active" : ""}${isDone ? " is-done" : ""}${!isUnlocked ? " is-locked" : ""}`}
                onClick={() => goLevel(step)}
                disabled={!isUnlocked}
                aria-current={level === step ? "step" : undefined}
              >
                <span className="hv-level-num">{isDone ? <Icon name="check" size={14} /> : isUnlocked ? step : <Icon name="lock" size={13} />}</span>
                <span className="hv-level-label">{levelLabels[step - 1]}</span>
              </button>
            );
          })}
        </nav>

        <div className="hv-session-body">{renderLevel()}</div>

        {level !== 1 && !finalOutcome ? (
          <div className="hv-session-foot">
            <p className="hv-muted hv-tiny">
              {tr(lang, `حد الإتقان: أخطاء ${Math.round(ERROR_THRESHOLD * 100)}% أو أقل · حتى ${MAX_ATTEMPTS_PER_ITEM} محاولات`, `Mastery rule: ${Math.round(ERROR_THRESHOLD * 100)}% errors or less · up to ${MAX_ATTEMPTS_PER_ITEM} attempts`)}
            </p>
          </div>
        ) : null}
      </div>
    </div>
  );
}
