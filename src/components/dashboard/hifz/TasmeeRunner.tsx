import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRecorder } from "../../../lib/recorder";
import { loadHafsAyahs } from "../../../lib/mushafText";
import { ayahAudioUrl } from "../../../data/reciters";
import type { AssessmentAyah } from "../../../lib/quranAsrAssessment";
import {
  attemptNumberFor,
  recordAttempt,
  recordFinalTest,
  recordJuzTest,
  MAX_ATTEMPTS_PER_ITEM,
} from "../../../lib/hifz/engine";
import {
  evaluateSpoken,
  evaluateWritten,
  transcribeLocally,
  KIND_LABEL_AR,
  type TasmeeOutcome,
  type TasmeeWordNode,
} from "../../../lib/hifz/tasmee";
import { ayahRefLabel, globalAyahOf, unitsAyahKeys, unitsAyatCount, unitsLabel } from "../../../lib/hifz/quranMeta";
import type { AyahUnit } from "../../../lib/hifz/types";
import type { HifzCtl, TasmeeLaunch } from "./types";

type Stage = "intro" | "record" | "written" | "processing" | "result";

export default function TasmeeRunner({ ctl, launch, onExit }: { ctl: HifzCtl; launch: TasmeeLaunch; onExit: () => void }) {
  const [stage, setStage] = useState<Stage>("intro");
  const [ayahs, setAyahs] = useState<AssessmentAyah[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [focus, setFocus] = useState<AyahUnit | null>(null);
  const [outcome, setOutcome] = useState<TasmeeOutcome | null>(null);
  const [attemptNumber, setAttemptNumber] = useState(0);
  const [lastInfo, setLastInfo] = useState<{ mastered: boolean; needsReview: boolean; canAdvance: boolean } | null>(null);
  const [written, setWritten] = useState("");
  const [selectedKey, setSelectedKey] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [processing, setProcessing] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [showReference, setShowReference] = useState(false);
  const recorder = useRecorder();
  const audioRef = useRef<HTMLAudioElement | null>(null);

  const reciterId = useMemo(() => {
    const plan = launch.planId ? ctl.state.plans.find((p) => p.id === launch.planId) : undefined;
    return plan?.reciter ?? ctl.state.settings.reciter;
  }, [ctl.state.plans, ctl.state.settings.reciter, launch.planId]);

  const activeUnits = focus ? [focus] : launch.units;

  useEffect(() => {
    let cancelled = false;
    setAyahs(null);
    setLoadError("");
    const keys = unitsAyahKeys(activeUnits);
    loadHafsAyahs(keys)
      .then((list) => {
        if (cancelled) return;
        const mapped: AssessmentAyah[] = list.map((a) => ({ surah: a.surah, ayah: a.ayah, global: a.global, text: a.text }));
        if (!mapped.length) setLoadError("تعذّر العثور على نص الآيات في المصحف المحلي.");
        setAyahs(mapped);
      })
      .catch(() => {
        if (!cancelled) setLoadError("تعذّر تحميل نص الآيات من الحزمة المحلية.");
      });
    return () => {
      cancelled = true;
    };
  }, [focus, launch.units]);

  const stopAudio = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
    }
    setPlaying(false);
  }, []);

  useEffect(() => {
    return () => {
      stopAudio();
      try {
        void recorder.stop();
      } catch {
        /* ignore */
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const playAyah = useCallback(
    (surah: number, ayah: number, onEnded?: () => void) => {
      stopAudio();
      const global = globalAyahOf(surah, ayah);
      const audio = new Audio(ayahAudioUrl(reciterId, global));
      audioRef.current = audio;
      setPlaying(true);
      audio.onended = () => {
        setPlaying(false);
        onEnded?.();
      };
      audio.onerror = () => {
        setPlaying(false);
        onEnded?.();
      };
      void audio.play().catch(() => {
        setPlaying(false);
        onEnded?.();
      });
    },
    [reciterId, stopAudio],
  );

  const samples = useMemo(() => (ayahs ?? []).map((a) => ({ surah: a.surah, ayah: a.ayah })), [ayahs]);

  const finalize = useCallback(
    (result: TasmeeOutcome, method: "voice" | "written", durationSec: number) => {
      if (!ayahs?.length) return;
      const now = Date.now();
      const unitsUsed = activeUnits;
      const affectMastery = launch.affectMastery !== false && launch.mode !== "juz-test" && launch.mode !== "final-test";
      const currentAttempt = attemptNumberFor(ctl.state, { units: unitsUsed, kind: launch.kind, dayId: launch.dayId }, now);
      const isTest = launch.mode === "juz-test" || launch.mode === "final-test";
      const uniqueErrors = result.uniqueErrorCount;
      const mastered = affectMastery && result.passed && uniqueErrors === 0 && currentAttempt >= 2;
      const needsReview = !isTest && (!result.passed || uniqueErrors > 0 || currentAttempt >= MAX_ATTEMPTS_PER_ITEM);
      const canAdvance = result.passed || currentAttempt >= MAX_ATTEMPTS_PER_ITEM;

      ctl.update((prev) => {
        let next = prev;
        if (affectMastery) {
          next = recordAttempt(
            next,
            {
              units: unitsUsed,
              method,
              kind: launch.kind,
              planId: launch.planId,
              dayId: launch.dayId,
              accuracy: result.accuracy,
              wordCount: result.wordCount,
              ayatCount: unitsAyatCount(unitsUsed),
              errors: result.errors,
              resolvedWords: result.resolvedWords,
              transcript: result.transcript,
              durationSec,
              reviewKind: launch.reviewKind,
            },
            now,
          );
        }
        if (launch.mode === "juz-test" && launch.juz) {
          next = recordJuzTest(next, launch.juz, result.passed, result.accuracy, samples, now);
        }
        if (launch.mode === "final-test") {
          next = recordFinalTest(next, result.passed, result.accuracy, samples, now);
        }
        return next;
      });

      setOutcome(result);
      setAttemptNumber(currentAttempt);
      setLastInfo({ mastered, needsReview, canAdvance });
      setSelectedKey(null);
      setWritten("");
      setStage("result");
      setError("");
      launch.onFinished?.({
        passed: result.passed,
        errorRate: result.errorRate,
        attemptNumber: currentAttempt,
        canAdvance,
        mastered,
        needsReview,
      });
    },
    [activeUnits, ayahs, ctl, launch, samples],
  );

  const beginVoice = async () => {
    setError("");
    if (!ayahs?.length) {
      setError(loadError || "جارٍ تحميل النص…");
      return;
    }
    stopAudio();
    const ok = await recorder.start();
    if (!ok) {
      setError(recorder.error || "تعذّر تشغيل الميكروفون. اسمح بالوصول من إعدادات المتصفح.");
      return;
    }
    setStage("record");
  };

  const stopVoice = async () => {
    if (processing) return;
    setProcessing(true);
    setError("");
    try {
      const recorded = await recorder.stop();
      if (!recorded) {
        setError("التسجيل قصير جدًا أو لم يبدأ. أعد المحاولة.");
        setStage("intro");
        return;
      }
      setStage("processing");
      const durationSec = recorded.duration || recorder.seconds || 1;
      const spoken = await transcribeLocally(recorded.dataUrl);
      if (!spoken.ok) {
        setError(
          `${spoken.message} يمكنك استخدام التسميع الكتابي، أو المحاولة لاحقًا. لم يُحفظ أي تسجيل صوتي.`,
        );
        setStage("intro");
        return;
      }
      if (!ayahs?.length) {
        setError("نص الآيات غير محمّل بعد.");
        setStage("intro");
        return;
      }
      const result = evaluateSpoken(ayahs, spoken.words);
      // لا نحتفظ بالتسجيل الصوتي إطلاقًا؛ يُعالج محليًا فقط.
      finalize(result, "voice", durationSec);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تقييم التسجيل محليًا.");
      setStage("intro");
    } finally {
      setProcessing(false);
    }
  };

  const runWritten = () => {
    const text = written.trim();
    if (!text) {
      setError("اكتب ما تحفظه من الآيات أولًا.");
      return;
    }
    if (!ayahs?.length) {
      setError("نص الآيات غير محمّل بعد.");
      return;
    }
    const result = evaluateWritten(ayahs, text);
    finalize(result, "written", 0);
  };

  const retryAyah = (node?: TasmeeWordNode) => {
    if (!ayahs?.length) return;
    stopAudio();
    const targetSurah = node?.surah || ayahs[0].surah;
    const targetAyah = node?.ayah || ayahs[0].ayah;
    const found = ayahs.find((a) => a.surah === targetSurah && a.ayah === targetAyah);
    setFocus({ surah: targetSurah, from: targetAyah, to: targetAyah });
    setOutcome(null);
    setSelectedKey(null);
    setLastInfo(null);
    setShowReference(false);
    setError("");
    setWritten(found?.text ?? "");
    setStage(launch.requireVoice || launch.mode === "final-test" ? "intro" : "written");
    if (launch.requireVoice || launch.mode === "final-test") {
      // يعود المستخدم لضغط زر التسميع الصوتي (لا نشغّل الميكروفون تلقائيًا)
    }
  };

  const retryAll = () => {
    stopAudio();
    setFocus(null);
    setOutcome(null);
    setSelectedKey(null);
    setLastInfo(null);
    setShowReference(false);
    setError("");
    setWritten("");
    setStage("intro");
  };

  const title = launch.title || unitsLabel(launch.units);
  const reference = useMemo(() => (ayahs ?? []).map((a) => a.text).join(" "), [ayahs]);
  const selected = useMemo(() => outcome?.nodes.find((n) => n.key === selectedKey) ?? null, [outcome, selectedKey]);
  const isFinal = launch.mode === "final-test";
  const isJuz = launch.mode === "juz-test";
  const isTest = isFinal || isJuz;
  const voiceRequired = Boolean(launch.requireVoice || isFinal);
  const firstAyah = ayahs?.[0] ?? { surah: activeUnits[0]?.surah ?? 1, ayah: activeUnits[0]?.from ?? 1 };
  const assistLevel = Math.min(4, Math.max(1, attemptNumber || 1));
  const atCap = (attemptNumber || 0) >= MAX_ATTEMPTS_PER_ITEM;
  const errorAyat = useMemo(() => {
    if (!outcome || !ayahs) return [];
    const seen = new Set<string>();
    const list: AssessmentAyah[] = [];
    for (const error of outcome.errors) {
      if (!error.certain) continue;
      const key = `${error.surah}:${error.ayah}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const found = ayahs.find((a) => a.surah === error.surah && a.ayah === error.ayah);
      if (found) list.push(found);
    }
    return list;
  }, [outcome, ayahs]);

  const header = (
    <div className="hifz-topbar">
      <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => { stopAudio(); stopVoiceIfNeeded(); onExit(); }}>
        → الحفظ
      </button>
      <span className="hifz-pill">{isTest ? (isFinal ? "الاختبار النهائي الشامل" : `اختبار الجزء ${launch.juz}`) : launch.mode === "review" ? "مراجعة" : launch.mode === "hard" ? "تدريب آية صعبة" : "التسميع الذكي"}</span>
    </div>
  );

  function stopVoiceIfNeeded() {
    if (recorder.recording) void recorder.stop();
  }

  if (stage === "intro") {
    return (
      <div className="hifz-panel hifz-tasmee">
        {header}
        <div className="hifz-card">
          <h2 className="hifz-h2">{title}</h2>
          <p className="hifz-muted">
            {unitsAyatCount(activeUnits)} آية · {activeUnits.length > 1 ? unitsLabel(activeUnits) : ayahRefLabel(activeUnits[0]?.surah ?? 1, activeUnits[0]?.from ?? 1)}
          </p>
          {focus ? (
            <p className="hifz-note">التركيز الآن على آية واحدة: <strong>{ayahRefLabel(focus.surah, focus.from)}</strong></p>
          ) : null}
          {loadError ? <p className="hifz-error">{loadError}</p> : null}
          {error ? <p className="hifz-error" role="alert">{error}</p> : null}
          {!ayahs && !loadError ? <p className="hifz-muted">جارٍ تحميل نص الآيات من المصحف المحلي…</p> : null}
          {isTest ? (
            <p className="hifz-note">
              {isFinal
                ? "اختبار نهائي صوتي شامل: آيات عشوائية من القرآن كاملًا. لا يُجتاز إلا بالتسميع الصوتي، ولا تمنح الشهادة إلا بعد اجتياز اختبارات الأجزاء الثلاثين وهذا الاختبار."
                : "اختبار الجزء: تُختار آيات عشوائية من الجزء، ويُقيَّم تسميعك مقابل نص المصحف. يُقبل الاجتياز إذا كانت نسبة الأخطاء 40٪ أو أقل."}
            </p>
          ) : (
            <p className="hifz-note">
              الميكروفون لا يعمل إلا عند ضغطك على زر التسجيل، والتسجيل يُعالج داخل جهازك ولا يُرسل إلى الإنترنت ولا يُحفظ بعد التقييم.
            </p>
          )}
          {showReference || assistLevel >= 4 ? (
            <div className="hifz-reference" dir="rtl">{reference || "…"}</div>
          ) : null}
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => void beginVoice()} disabled={!ayahs || Boolean(loadError)}>
              🎙️ بدء التسميع الصوتي
            </button>
            {!voiceRequired ? (
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => { setWritten(focus && ayahs ? ayahs[0]?.text ?? "" : ""); setStage("written"); }} disabled={!ayahs || Boolean(loadError)}>
                ⌨️ تسميع كتابي
              </button>
            ) : null}
            {!isTest ? (
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setShowReference((v) => !v)}>
                {showReference ? "إخفاء النص" : "إظهار النص للمساعدة"}
              </button>
            ) : null}
          </div>
          {isFinal ? <p className="hifz-muted">يتطلب هذا الاختبار ميكروفونًا ومحرّك التسميع المحلي.</p> : null}
        </div>
      </div>
    );
  }

  if (stage === "record" || stage === "processing") {
    return (
      <div className="hifz-panel hifz-tasmee">
        {header}
        <div className="hifz-card hifz-record-card">
          <h2 className="hifz-h2">{title}</h2>
          <p className="hifz-muted">{focus ? `تسميع ${ayahRefLabel(focus.surah, focus.from)}` : "سمّع الآيات غيبًا بصوت واضح"}</p>
          {assistLevel >= 2 && errorAyat.length ? (
            <div className="hifz-reference" dir="rtl">
              {errorAyat.map((a) => (
                <p key={`${a.surah}:${a.ayah}`}><strong>{ayahRefLabel(a.surah, a.ayah)}:</strong> {a.text}</p>
              ))}
            </div>
          ) : null}
          <div className={`hifz-wave${recorder.recording && !recorder.paused ? " is-on" : ""}`} aria-hidden="true">
            {Array.from({ length: 20 }, (_, i) => <i key={i} style={{ animationDelay: `${(i % 6) * 90}ms` }} />)}
          </div>
          <button
            type="button"
            className={`hifz-mic${recorder.recording ? " is-recording" : ""}`}
            onClick={() => { if (recorder.recording) void stopVoice(); else void beginVoice(); }}
            disabled={processing || stage === "processing"}
            aria-label={recorder.recording ? "إيقاف التسجيل وتقييمه" : "بدء التسجيل"}
          >
            {processing || stage === "processing" ? "…" : recorder.recording ? "■" : "🎙️"}
          </button>
          <div className="hifz-record-time">
            {String(Math.floor(recorder.seconds / 60)).padStart(2, "0")}:{String(recorder.seconds % 60).padStart(2, "0")}
          </div>
          <p className="hifz-muted">
            {stage === "processing" ? "جارٍ تقييم التسميع محليًا بالمحرك المحلي…" : recorder.recording ? (recorder.paused ? "التسجيل متوقف مؤقتًا" : "جارٍ التسجيل… اضغط لإيقاف التسجيل والتقييم") : "اضغط الميكروفون للبدء"}
          </p>
          {recorder.error ? <p className="hifz-error">{recorder.error}</p> : null}
          {error ? <p className="hifz-error" role="alert">{error}</p> : null}
          <div className="hifz-actions">
            {recorder.recording ? (
              <>
                <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => void stopVoice()}>إيقاف وتقييم</button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => { void recorder.stop(); setStage("intro"); }}>إلغاء</button>
              </>
            ) : null}
          </div>
          <p className="hifz-muted hifz-small">الميكروفون يعمل الآن فقط. أوقف التسجيل ليُقيَّم محليًا ويُحذف الصوت فورًا.</p>
        </div>
      </div>
    );
  }

  if (stage === "written") {
    return (
      <div className="hifz-panel hifz-tasmee">
        {header}
        <div className="hifz-card">
          <h2 className="hifz-h2">{title}</h2>
          <p className="hifz-muted">{focus ? `تسميع ${ayahRefLabel(focus.surah, focus.from)} كتابيًا` : "اكتب الآيات من حفظك، ثم نقارنها بنص المصحف كلمة بكلمة."}</p>
          <textarea
            className="hifz-textarea"
            value={written}
            onChange={(event) => setWritten(event.target.value)}
            rows={7}
            dir="rtl"
            placeholder="اكتب الآيات من حفظك هنا…"
            aria-label="التسميع الكتابي"
          />
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={runWritten}>تحليل ومقارنة</button>
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setStage("intro")}>رجوع</button>
          </div>
          {error ? <p className="hifz-error" role="alert">{error}</p> : null}
        </div>
      </div>
    );
  }

  if (!outcome) {
    return (
      <div className="hifz-panel hifz-tasmee">
        {header}
        <div className="hifz-card">
          <p className="hifz-muted">لا نتيجة بعد.</p>
          <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setStage("intro")}>رجوع</button>
        </div>
      </div>
    );
  }

  const errPercent = Math.round(outcome.errorRate * 100);
  const passed = outcome.passed;
  const counts = outcome.counts;

  return (
    <div className="hifz-panel hifz-tasmee">
      {header}

      <div className={`hifz-result-card ${passed ? (outcome.uniqueErrorCount === 0 ? "is-mastered" : "is-good") : "is-review"}`}>
        <div className="hifz-result-score">
          <strong>{passed ? (outcome.uniqueErrorCount === 0 ? "متقن" : "جيد") : "يحتاج مراجعة"}</strong>
          <span>نسبة الأخطاء {errPercent}٪ · دقة الكلمات {Math.round(outcome.accuracy * 100)}٪</span>
          <span className="hifz-small">المحاولة {attemptNumber} من {MAX_ATTEMPTS_PER_ITEM}</span>
        </div>
        <div className="hifz-grid4">
          <div><strong>{counts.match}</strong><span>صحيحة</span></div>
          <div><strong>{counts.substitution + counts.reorder + counts.repetition}</strong><span>مغايرة</span></div>
          <div><strong>{counts.omission}</strong><span>ناقصة</span></div>
          <div><strong>{counts.insertion}</strong><span>زائدة</span></div>
        </div>
        <p className="hifz-note">
          {passed
            ? outcome.uniqueErrorCount === 0
              ? "ما شاء الله، لا أخطاء في هذه المحاولة. واصل المراجعة المتباعدة ليبقى الحفظ متينًا."
              : `نسبة الأخطاء ضمن الحد المسموح (40٪). صحح الكلمات المميزة أدناه ليصل حفظك إلى الإتقان.`
            : `تجاوزت نسبة الأخطاء الحد المسموح (40٪). أُضيفت الآيات التي أخطأت فيها إلى «الآيات الصعبة» والمراجعة المكثفة تلقائيًا.`}
        </p>
        {lastInfo?.mastered ? <p className="hifz-success">🎉 أُتقنت هذه الآيات في هذه المحاولة!</p> : null}
        {isTest ? (
          <p className={`hifz-note ${passed ? "hifz-success" : "hifz-error"}`}>
            {passed ? "اجتزت الاختبار ✓" : "لم تجتز الاختبار هذه المرة. راجع الآيات ثم أعد المحاولة."}
          </p>
        ) : null}
      </div>

      {outcome.summary.skippedPassages.length ? (
        <div className="hifz-card">
          <h3>آيات ومقاطع منسية</h3>
          <p className="hifz-muted">
            {outcome.summary.skippedPassages
              .slice(0, 6)
              .map((passage) => `${ayahRefLabel(passage.surah, passage.ayahFrom)}${passage.ayahTo !== passage.ayahFrom ? ` – ${ayahRefLabel(passage.surah, passage.ayahTo)}` : ""}`)
              .join("، ")}
            {outcome.summary.skippedAyahs > 0
              ? ` — منها ${outcome.summary.skippedAyahs} آية كاملة.`
              : " — كلمات متروكة داخل الآيات."}
          </p>
        </div>
      ) : null}

      {!isTest ? (
        <div className="hifz-words" role="list" aria-label="تصحيح كلمة بكلمة">
          {outcome.nodes.map((node) => (
            <button
              key={node.key}
              type="button"
              role="listitem"
              className={`hifz-word is-${node.state}${selectedKey === node.key ? " is-selected" : ""}`}
              onClick={() => setSelectedKey(node.key)}
            >
              {node.text}
            </button>
          ))}
        </div>
      ) : null}

      {selected ? (
        <div className="hifz-card hifz-correction">
          <div className="hifz-card-head">
            <h3>تصحيح الموضع</h3>
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setSelectedKey(null)}>إغلاق</button>
          </div>
          <dl className="hifz-dl">
            <div><dt>الكلمة الصحيحة</dt><dd>{selected.expected ?? "—"}</dd></div>
            <div><dt>ما سمعناه</dt><dd>{selected.spoken ?? "—"}</dd></div>
            <div><dt>نوع الخطأ</dt><dd>{KIND_LABEL_AR[selected.kind] ?? selected.kind}{selected.certain ? " (مؤكد)" : " (غير مؤكد)"}</dd></div>
            <div><dt>الموضع</dt><dd>{selected.surah ? `${ayahRefLabel(selected.surah, selected.ayah)}${selected.word ? ` · كلمة ${selected.word}` : ""}` : "كلمة زائدة"}</dd></div>
          </dl>
          <p className="hifz-note">
            الخطوة: استمع للجزء الصحيح من القارئ، كرر المقطع خلفه حتى نهايته، ثم أعد التسميع.
            {assistLevel >= 3 ? " (المساعدة زادت: استمع للآية كاملة قبل الإعادة)" : ""}
          </p>
          <div className="hifz-actions">
            {selected.surah ? (
              <>
                <button type="button" className="hifz-btn hifz-btn-gold" onClick={() => playAyah(selected.surah, selected.ayah)} disabled={playing}>
                  {playing ? "جارٍ التشغيل…" : "▶ سماع القارئ للجزء الصحيح"}
                </button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => { retryAyah(selected); }}>
                  إعادة تسميع هذه الآية
                </button>
              </>
            ) : null}
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={retryAll}>إعادة تسميع كل النطاق</button>
          </div>
          {errorAyat.length && assistLevel >= 2 ? (
            <div className="hifz-reference" dir="rtl">
              {errorAyat.map((a) => (
                <p key={`${a.surah}:${a.ayah}`}><strong>{ayahRefLabel(a.surah, a.ayah)}:</strong> {a.text}</p>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {errorAyat.length ? (
        <div className="hifz-card">
          <h3>الأجزاء التي تحتاج ضبطًا</h3>
          <p className="hifz-muted">
            {errorAyat.map((a) => ayahRefLabel(a.surah, a.ayah)).join("، ")}
            {" "}— أُضيفت لسجل «تحتاج إلى مراجعة»{!passed ? " والآيات الصعبة" : ""}.
          </p>
          <div className="hifz-actions">
            {errorAyat.slice(0, 3).map((a) => (
              <button key={`${a.surah}:${a.ayah}`} type="button" className="hifz-btn hifz-btn-ghost" onClick={() => playAyah(a.surah, a.ayah)} disabled={playing}>
                ▶ سماع {ayahRefLabel(a.surah, a.ayah)}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {atCap ? (
        <p className="hifz-note hifz-warn">
          انتهت المحاولات الخمس. يمكنك الانتقال الآن، وتبقى الآيات غير المتقنة في قائمة «تحتاج إلى مراجعة» والمراجعة المكثفة دون منحها حالة الإتقان.
        </p>
      ) : null}

      <div className="hifz-actions hifz-result-actions">
        {!atCap || !passed ? (
          <button
            type="button"
            className="hifz-btn hifz-btn-primary"
            onClick={() => {
              stopAudio();
              setOutcome(null);
              setSelectedKey(null);
              setLastInfo(null);
              setFocus(null);
              setWritten("");
              setStage("intro");
            }}
          >
            🔁 محاولة أخرى
          </button>
        ) : null}
        {!isTest ? (
          <button type="button" className="hifz-btn hifz-btn-gold" onClick={() => ctl.openMushaf(firstAyah.surah, firstAyah.ayah)}>
            📖 فتح في المصحف
          </button>
        ) : null}
        {!voiceRequired && !isTest ? (
          <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => { setStage("written"); setWritten(""); setOutcome(null); }}>
            ⌨️ تسميع كتابي
          </button>
        ) : null}
        <button
          type="button"
          className="hifz-btn hifz-btn-primary"
          onClick={() => {
            stopAudio();
            onExit();
          }}
        >
          {atCap && !passed ? "متابعة" : isTest ? "إغلاق" : "إنهاء"}
        </button>
      </div>
      {error ? <p className="hifz-error" role="alert">{error}</p> : null}
      <p className="hifz-muted hifz-small">لم يُحفظ أي تسجيل صوتي. التقييم يعتمد على محرك مستقل عن مساعد المحادثة، ومقارنة كلمة بكلمة مع نص المصحف.</p>
    </div>
  );
}
