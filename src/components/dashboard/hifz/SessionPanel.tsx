import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { loadHafsAyahs, type HafsAyah } from "../../../lib/mushafText";
import { ayahAudioUrl } from "../../../data/reciters";
import {
  addStudyTime,
  dailyAllocation,
  dueReviewItems,
  markDayStep,
  planDays,
  recordAttempt,
} from "../../../lib/hifz/engine";
import {
  ayahRefLabel,
  dateKey,
  globalAyahOf,
  splitUnits,
  surahNameOf,
  unitsAyahKeys,
  unitsAyatCount,
} from "../../../lib/hifz/quranMeta";
import type { AyahUnit, DailyStepId, HifzPlan, RawError } from "../../../lib/hifz/types";
import type { HifzCtl } from "./types";

const STEPS: { id: DailyStepId; title: string; hint: string }[] = [
  { id: "listen", title: "الاستماع", hint: "استمع للآيات من القارئ المختار" },
  { id: "repeat-look", title: "التكرار بالنظر", hint: "ردد الآيات وأنت تنظر في المصحف" },
  { id: "gradual", title: "التكرار المتدرج", hint: "كرر الآيات والمقاطع حتى تثبت" },
  { id: "pronunciation", title: "تدريب النطق", hint: "استمع ببطء وردد بصوت صحيح" },
  { id: "tasmee", title: "التسميع غيبًا", hint: "سمّع من حفظك بمحرك التعرف المحلي" },
  { id: "complete-ayah", title: "إكمال الآية", hint: "أكمل الآية من الموضع المحدد" },
  { id: "next-word", title: "الكلمة التالية", hint: "اختر الكلمة التي تلي موضع التوقف" },
  { id: "memorized-test", title: "اختبار المحفوظ", hint: "اختبر آية من محفوظك السابق" },
  { id: "review-prior", title: "مراجعة الأيام السابقة", hint: "راجع آيات مستحقة من أيام سابقة" },
  { id: "new-portion", title: "الانتقال للحفظ الجديد", hint: "ابدأ مقرر اليوم الجديد" },
];

function shuffleList<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function useAyahAudio(reciterId: string) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [playing, setPlaying] = useState<string | null>(null);
  const stop = useCallback(() => {
    if (ref.current) {
      ref.current.onended = null;
      ref.current.onerror = null;
      ref.current.pause();
    }
    setPlaying(null);
  }, []);
  useEffect(() => stop, [stop]);
  const play = useCallback(
    (surah: number, ayah: number, rate = 1, onEnded?: () => void) => {
      stop();
      const audio = new Audio(ayahAudioUrl(reciterId, globalAyahOf(surah, ayah)));
      ref.current = audio;
      audio.playbackRate = rate;
      setPlaying(`${surah}:${ayah}`);
      const done = () => {
        setPlaying(null);
        onEnded?.();
      };
      audio.onended = done;
      audio.onerror = done;
      void audio.play().catch(done);
    },
    [reciterId, stop],
  );
  return { play, stop, playing };
}

/* ----------------------------- الاستماع ----------------------------- */
function ListenStep({ ayahs, plan, onDone }: { ayahs: HafsAyah[]; plan: HifzPlan; onDone: () => void }) {
  const { play, stop, playing } = useAyahAudio(plan.reciter);
  const [pos, setPos] = useState(0);
  const [repeatLeft, setRepeatLeft] = useState(plan.repeat);
  const [running, setRunning] = useState(false);
  const tokenRef = useRef(0);
  const [showText, setShowText] = useState(plan.showText);
  const totalRounds = 1;

  const stopAll = useCallback(() => {
    tokenRef.current += 1;
    setRunning(false);
    stop();
  }, [stop]);

  useEffect(() => stopAll, [stopAll]);

  const runFrom = useCallback(
    (index: number, reps: number, token: number) => {
      if (token !== tokenRef.current || index >= ayahs.length) {
        setRunning(false);
        return;
      }
      const ayah = ayahs[index];
      setPos(index);
      setRepeatLeft(reps);
      play(ayah.surah, ayah.ayah, plan.speed, () => {
        if (token !== tokenRef.current) return;
        if (reps > 1) {
          runFrom(index, reps - 1, token);
        } else if (plan.continuousListen || plan.autoAdvance) {
          runFrom(index + 1, plan.repeat, token);
        } else {
          setRunning(false);
        }
      });
    },
    [ayahs, plan, play],
  );

  const start = () => {
    if (!ayahs.length) return;
    tokenRef.current += 1;
    setRunning(true);
    runFrom(0, plan.repeat, tokenRef.current);
  };

  return (
    <div className="hifz-step-body">
      <p className="hifz-note">
        استمع لكل آية {plan.repeat} مرات بسرعة {plan.speed}× {plan.continuousListen || plan.autoAdvance ? "ثم ينتقل تلقائيًا للآية التالية" : "وانتقل يدويًا للآية التالية"}. كرر الاستماع {totalRounds} مرة على المقرر.
      </p>
      <div className="hifz-actions">
        <button type="button" className="hifz-btn hifz-btn-primary" onClick={running ? stopAll : start}>
          {running ? "⏹ إيقاف" : "▶ استمع الآن"}
        </button>
        <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => setShowText((v) => !v)}>
          {showText ? "إخفاء الآيات" : "إظهار الآيات"}
        </button>
        <button type="button" className="hifz-btn hifz-btn-gold" onClick={onDone}>✓ أنجزت الاستماع</button>
      </div>
      {running ? <p className="hifz-muted hifz-small">الآية {pos + 1} من {ayahs.length} · التكرار المتبقي {repeatLeft}</p> : null}
      {showText ? (
        <div className="hifz-ayat-list">
          {ayahs.map((ayah, index) => (
            <button
              key={`${ayah.surah}:${ayah.ayah}`}
              type="button"
              className={`hifz-ayah${playing === `${ayah.surah}:${ayah.ayah}` ? " is-playing" : ""}${pos === index && running ? " is-current" : ""}`}
              onClick={() => { tokenRef.current += 1; setRunning(true); runFrom(index, plan.repeat, tokenRef.current); }}
            >
              <span className="hifz-ayah-ref">{ayahRefLabel(ayah.surah, ayah.ayah)}</span>
              <span className="hifz-ayah-text" dir="rtl">{ayah.text}</span>
            </button>
          ))}
        </div>
      ) : (
        <p className="hifz-muted">النص مخفي أثناء الاستماع — يمكنك إظهاره متى شئت.</p>
      )}
    </div>
  );
}

/* -------------------------- التكرار بالنظر -------------------------- */
function RepeatLookStep({ ayahs, plan, onDone }: { ayahs: HafsAyah[]; plan: HifzPlan; onDone: () => void }) {
  const { play, playing } = useAyahAudio(plan.reciter);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const allDone = ayahs.length > 0 && ayahs.every((a) => (counts[`${a.surah}:${a.ayah}`] ?? 0) >= 1);
  useEffect(() => {
    if (allDone) onDone();
  }, [allDone, onDone]);
  return (
    <div className="hifz-step-body">
      <p className="hifz-note">استمع للآية ثم اقرأها بصوت واضح بالنظر في النص {plan.repeat} مرات. اضغط «كررتها» بعد كل تكرار.</p>
      <div className="hifz-ayat-list">
        {ayahs.map((ayah) => {
          const key = `${ayah.surah}:${ayah.ayah}`;
          const count = counts[key] ?? 0;
          return (
            <div key={key} className="hifz-ayah-card">
              <div className="hifz-ayah-head">
                <span className="hifz-ayah-ref">{ayahRefLabel(ayah.surah, ayah.ayah)}</span>
                <span className="hifz-ayah-count">{count} / {plan.repeat}</span>
              </div>
              <p className="hifz-ayah-text" dir="rtl" style={{ textAlign: "right" }}>{ayah.text}</p>
              <div className="hifz-row">
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => play(ayah.surah, ayah.ayah, plan.speed)} disabled={playing === key}>▶ استماع</button>
                <button type="button" className={`hifz-btn${count >= plan.repeat ? " hifz-btn-gold" : " hifz-btn-primary"}`} onClick={() => setCounts((prev) => ({ ...prev, [key]: count + 1 }))}>
                  ✓ كررتها
                </button>
              </div>
            </div>
          );
        })}
      </div>
      {allDone ? <p className="hifz-success">أكملت التكرار بالنظر ✓</p> : null}
    </div>
  );
}

/* -------------------------- التكرار المتدرج -------------------------- */
function GradualStep({ ayahs, plan, onDone }: { ayahs: HafsAyah[]; plan: HifzPlan; onDone: () => void }) {
  const { play } = useAyahAudio(plan.reciter);
  const segments = useMemo(() => {
    const out: { key: string; surah: number; ayah: number; text: string }[] = [];
    for (const ayah of ayahs) {
      const words = ayah.text.split(/\s+/).filter(Boolean);
      const size = words.length <= 6 ? 2 : 3;
      for (let i = 0; i < words.length; i += size) {
        out.push({ key: `${ayah.surah}:${ayah.ayah}:${i}`, surah: ayah.surah, ayah: ayah.ayah, text: words.slice(i, i + size).join(" ") });
      }
    }
    return out;
  }, [ayahs]);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const allDone = segments.length > 0 && segments.every((s) => done[s.key]);
  useEffect(() => {
    if (allDone) onDone();
  }, [allDone, onDone]);
  return (
    <div className="hifz-step-body">
      <p className="hifz-note">قسّمنا الآيات إلى مقاطع قصيرة. اضغط المقطع لتسمعه، ردد المقطع خلف القارئ حتى يثبت، ثم اضغط «ثبّت». كرر كل مقطع {Math.max(2, plan.repeat)} مرات قبل الانتقال.</p>
      <div className="hifz-segments" dir="rtl">
        {segments.map((segment) => (
          <button
            key={segment.key}
            type="button"
            className={`hifz-segment${done[segment.key] ? " is-done" : ""}`}
            onClick={() => { play(segment.surah, segment.ayah, plan.speed); setDone((prev) => ({ ...prev, [segment.key]: true })); }}
            title={`${ayahRefLabel(segment.surah, segment.ayah)} — اضغط للاستماع والتثبيت`}
          >
            {segment.text}
            <small>{done[segment.key] ? " ✓" : ` ▶ ${ayahRefLabel(segment.surah, segment.ayah)}`}</small>
          </button>
        ))}
      </div>
      <p className="hifz-muted hifz-small">{Object.keys(done).length} من {segments.length} مقطعًا مثبتة</p>
    </div>
  );
}

/* -------------------------- تدريب النطق -------------------------- */
function PronunciationStep({ ayahs, plan, onDone }: { ayahs: HafsAyah[]; plan: HifzPlan; onDone: () => void }) {
  const { play, playing } = useAyahAudio(plan.reciter);
  const [done, setDone] = useState<Record<string, boolean>>({});
  const allDone = ayahs.length > 0 && ayahs.every((a) => done[`${a.surah}:${a.ayah}`]);
  useEffect(() => {
    if (allDone) onDone();
  }, [allDone, onDone]);
  return (
    <div className="hifz-step-body">
      <p className="hifz-note">استمع للآية بالسرعة العادية ثم ببطء (0.7×)، وركز على التشكيل والمخارج والمدود، ثم رددها بصوت صحيح.</p>
      <div className="hifz-ayat-list">
        {ayahs.map((ayah) => {
          const key = `${ayah.surah}:${ayah.ayah}`;
          return (
            <div key={key} className="hifz-ayah-card">
              <span className="hifz-ayah-ref">{ayahRefLabel(ayah.surah, ayah.ayah)}</span>
              <p className="hifz-ayah-text" dir="rtl" style={{ textAlign: "right" }}>{ayah.text}</p>
              <div className="hifz-row">
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => play(ayah.surah, ayah.ayah, plan.speed)} disabled={playing === key}>▶ عادي</button>
                <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => play(ayah.surah, ayah.ayah, 0.7)} disabled={playing === key}>▶ ببطء</button>
                <button type="button" className={`hifz-btn${done[key] ? " hifz-btn-gold" : " hifz-btn-primary"}`} onClick={() => setDone((prev) => ({ ...prev, [key]: true }))}>✓ نطقتها بصوت صحيح</button>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

/* --------------------- اختبار إكمال الآية / الكلمة التالية --------------------- */
type WordQuestion = { key: string; surah: number; ayah: number; prompt: string; options: string[]; answer: string };

function buildWordQuestions(ayahs: HafsAyah[], mode: "complete" | "next"): WordQuestion[] {
  const pool = ayahs.flatMap((a) => a.text.split(/\s+/).filter((w) => w.length > 2));
  const questions: WordQuestion[] = [];
  for (const ayah of ayahs) {
    const words = ayah.text.split(/\s+/).filter(Boolean);
    if (words.length < 4) continue;
    const cut = mode === "complete" ? Math.max(1, Math.floor(words.length * 0.6)) : Math.max(1, Math.floor(words.length * 0.4));
    const answer = words[cut];
    if (!answer) continue;
    const distractors = shuffleList([...new Set(pool.filter((w) => w !== answer))]).slice(0, 3);
    if (distractors.length < 3) continue;
    questions.push({
      key: `${ayah.surah}:${ayah.ayah}:${mode}`,
      surah: ayah.surah,
      ayah: ayah.ayah,
      prompt: words.slice(0, cut).join(" "),
      options: shuffleList([answer, ...distractors]),
      answer,
    });
  }
  return questions;
}

function WordQuizStep({
  ayahs,
  mode,
  onDone,
  onResult,
}: {
  ayahs: HafsAyah[];
  units: AyahUnit[];
  mode: "complete" | "next";
  planId?: string;
  dayId?: string;
  onDone: () => void;
  onResult: (correct: number, total: number, errors: RawError[]) => void;
}) {
  const questions = useMemo(() => buildWordQuestions(ayahs, mode), [ayahs, mode]);
  const [index, setIndex] = useState(0);
  const [correctCount, setCorrectCount] = useState(0);
  const [errors, setErrors] = useState<RawError[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);
  const finishedRef = useRef(false);
  const [finished, setFinished] = useState(false);

  const choose = (option: string) => {
    if (chosen) return;
    const q = questions[index];
    if (!q) return;
    const isRight = option === q.answer;
    setChosen(option);
    if (isRight) setCorrectCount((n) => n + 1);
    else setErrors((prev) => [...prev, { surah: q.surah, ayah: q.ayah, expected: q.answer, spoken: option, kind: "substitution", certain: true }]);
  };

  const next = () => {
    if (!chosen) return;
    setChosen(null);
    if (index + 1 >= questions.length) {
      const total = questions.length;
      const right = correctCount + (chosen === questions[index].answer ? 1 : 0);
      setFinished(true);
      if (!finishedRef.current) {
        finishedRef.current = true;
        const errs = errors;
        onResult(right, total, errs);
        onDone();
      }
    } else {
      setIndex((i) => i + 1);
    }
  };

  if (!questions.length) {
    return (
      <div className="hifz-step-body">
        <p className="hifz-muted">لا توجد آيات كافية لهذا الاختبار في المقرر الحالي.</p>
        <button type="button" className="hifz-btn hifz-btn-primary" onClick={onDone}>متابعة</button>
      </div>
    );
  }

  if (finished) {
    return (
      <div className="hifz-step-body">
        <p className={`hifz-note ${correctCount >= Math.ceil(questions.length * 0.6) ? "hifz-success" : "hifz-warn"}`}>
          النتيجة: {correctCount} من {questions.length}. {correctCount >= Math.ceil(questions.length * 0.6) ? "ممتاز!" : "أعد الاستماع للآيات وراجعها."}
        </p>
      </div>
    );
  }

  const q = questions[index];
  return (
    <div className="hifz-step-body">
      <p className="hifz-muted hifz-small">سؤال {index + 1} من {questions.length} · {ayahRefLabel(q.surah, q.ayah)}</p>
      <p className="hifz-question">
        {mode === "complete" ? `أكمل الآية: «${q.prompt} …»` : `توقفنا عند: «${q.prompt} …» — ما الكلمة التالية؟`}
      </p>
      <div className="hifz-options">
        {q.options.map((option) => (
          <button
            key={option}
            type="button"
            className={`hifz-option${chosen ? (option === q.answer ? " is-right" : option === chosen ? " is-wrong" : "") : ""}`}
            onClick={() => choose(option)}
            disabled={Boolean(chosen)}
          >
            {option}
          </button>
        ))}
      </div>
      {chosen ? (
        <div className="hifz-actions">
          <span className={chosen === q.answer ? "hifz-ok" : "hifz-bad"}>{chosen === q.answer ? "إجابة صحيحة ✓" : `الصحيح: ${q.answer}`}</span>
          <button type="button" className="hifz-btn hifz-btn-primary" onClick={next}>{index + 1 >= questions.length ? "عرض النتيجة" : "السؤال التالي"}</button>
        </div>
      ) : null}
    </div>
  );
}

/* ----------------------------- الجلسة ----------------------------- */
export default function SessionPanel({ ctl }: { ctl: HifzCtl }) {
  const state = ctl.state;
  const activePlans = state.plans.filter((p) => p.status === "active");
  const plan = activePlans.find((p) => p.id === ctl.selectedPlanId) ?? activePlans[0] ?? null;
  const today = dateKey();
  const todayDays = useMemo(() => {
    if (!plan) return [];
    return planDays(state, plan.id).filter((d) => d.status !== "done" && d.date <= today);
  }, [plan, state, today]);
  const nextFutureDay = useMemo(() => {
    if (!plan) return null;
    return planDays(state, plan.id).find((d) => d.status !== "done") ?? null;
  }, [plan, state]);
  const day = todayDays[0] ?? null;
  const splitCount = Math.max(1, Math.min(4, day?.sessionSplits || plan?.sessionsPerDay || 1));
  const splits = useMemo(() => (day ? splitUnits(day.newUnits, splitCount) : []), [day, splitCount]);
  const [splitIndex, setSplitIndex] = useState(0);
  const units = splits[Math.min(splitIndex, splits.length - 1)] ?? [];

  const [ayahs, setAyahs] = useState<HafsAyah[]>([]);
  const [loadingAyahs, setLoadingAyahs] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [activeStep, setActiveStep] = useState<DailyStepId>("listen");
  const [elapsed, setElapsed] = useState(0);

  const due = useMemo(() => dueReviewItems(state), [state]);
  const allocation = useMemo(() => (plan ? dailyAllocation(state, plan) : null), [state, plan]);
  const memorizedAyat = useMemo(
    () => Object.values(state.ayat).filter((a) => a.status === "memorized" || a.status === "mastered"),
    [state.ayat],
  );
  const memorizedTarget = useMemo(() => {
    if (!memorizedAyat.length) return null;
    const seed = (day?.id ?? today).split("").reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
    return memorizedAyat[seed % memorizedAyat.length];
  }, [memorizedAyat, day?.id, today]);

  // مؤقت الوقت الفعلي
  const flushRef = useRef(Date.now());
  const planIdRef = useRef<string | undefined>(plan?.id);
  const dayIdRef = useRef<string | undefined>(day?.id);
  planIdRef.current = plan?.id;
  dayIdRef.current = day?.id;

  const flushTime = useCallback(() => {
    const now = Date.now();
    const deltaSec = Math.floor((now - flushRef.current) / 1000);
    if (deltaSec >= 1) {
      flushRef.current += deltaSec * 1000;
      ctl.update((prev) => addStudyTime(prev, { planId: planIdRef.current, dayId: dayIdRef.current, seconds: deltaSec }, now));
    }
  }, [ctl]);

  useEffect(() => {
    flushRef.current = Date.now();
    const timer = window.setInterval(() => setElapsed((n) => n + 1), 1000);
    return () => {
      window.clearInterval(timer);
      flushTime();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [plan?.id, day?.id]);

  useEffect(() => {
    setSplitIndex(0);
  }, [day?.id]);

  useEffect(() => {
    if (!plan || !day || !units.length) {
      setAyahs([]);
      return;
    }
    let cancelled = false;
    setLoadingAyahs(true);
    setLoadError("");
    loadHafsAyahs(unitsAyahKeys(units))
      .then((list) => {
        if (!cancelled) setAyahs(list);
      })
      .catch(() => {
        if (!cancelled) setLoadError("تعذّر تحميل نص الآيات من المصحف المحلي.");
      })
      .finally(() => {
        if (!cancelled) setLoadingAyahs(false);
      });
    return () => {
      cancelled = true;
    };
  }, [plan, day, units]);

  const doneSet = useMemo(() => new Set(day?.stepsDone ?? []), [day]);
  const isDone = useCallback((step: DailyStepId) => doneSet.has(`${splitIndex}:${step}`), [doneSet, splitIndex]);

  useEffect(() => {
    const first = STEPS.find((s) => !doneSet.has(`${splitIndex}:${s.id}`));
    setActiveStep(first?.id ?? "new-portion");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [day?.id, splitIndex]);

  const markStep = useCallback(
    (step: DailyStepId) => {
      if (!day) return;
      flushTime();
      ctl.update((prev) => markDayStep(prev, day.id, `${splitIndex}:${step}`));
    },
    [ctl, day, flushTime, splitIndex],
  );

  if (!plan) {
    return (
      <div className="hifz-panel">
        <div className="hifz-card hifz-empty">
          <h2 className="hifz-h2">جلسة الحفظ اليوم</h2>
          <p>لا توجد خطة نشطة. أنشئ خطة أولًا لتبدأ جلستك اليومية المنظمة.</p>
          <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => ctl.go("plans")}>الانتقال إلى خططي</button>
        </div>
      </div>
    );
  }

  if (!day) {
    return (
      <div className="hifz-panel">
        <div className="hifz-card hifz-empty">
          <h2 className="hifz-h2">جلسة الحفظ اليوم — {plan.name}</h2>
          {nextFutureDay ? (
            <p>لا يوجد مقرر مستحق اليوم. موعدك القادم: <strong>{nextFutureDay.date}</strong> ({nextFutureDay.targetNew} آية). يمكنك مراجعة المستحق الآن.</p>
          ) : (
            <p>أكملت كل أيام الخطة «{plan.name}» — ما شاء الله! يمكنك إنشاء خطة جديدة أو مراجعة محفوظك.</p>
          )}
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => ctl.go("review")}>الانتقال إلى المراجعة</button>
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.go("plans")}>خططي</button>
          </div>
        </div>
      </div>
    );
  }

  const taskCount = splits.length * STEPS.length;
  const doneCount = splits.reduce((sum, _s, idx) => sum + STEPS.filter((step) => doneSet.has(`${idx}:${step.id}`)).length, 0);
  const allDone = doneCount >= taskCount;
  const currentIndex = STEPS.findIndex((s) => s.id === activeStep);
  const current = STEPS[currentIndex] ?? STEPS[0];
  const launchUnitLabel = units.length ? units.map((u) => (u.from === u.to ? ayahRefLabel(u.surah, u.from) : `${surahNameOf(u.surah)} ${u.from}–${u.to}`)).join("، ") : "—";

  const runUnitsTasmee = (params: { units: AyahUnit[]; mode: "session" | "review" | "hard" | "memorized-test" | "smart"; kind: string; title: string; reviewKind?: "daily" | "weekly" | "smart" | "intensive"; step: DailyStepId }) => {
    flushTime();
    ctl.runTasmee({
      units: params.units,
      mode: params.mode,
      kind: params.kind,
      title: params.title,
      planId: plan.id,
      dayId: day.id,
      reviewKind: params.reviewKind,
      affectMastery: true,
      onFinished: (info) => {
        if (info.passed || info.canAdvance) {
          ctl.update((prev) => markDayStep(prev, day.id, `${splitIndex}:${params.step}`));
        } else {
          ctl.toast(`لم تتجاوز حد الأخطاء (40٪). لديك فرصة أخرى — المحاولة ${info.attemptNumber} من 5.`, "error");
        }
      },
    });
  };

  const finishSession = () => {
    flushTime();
    ctl.toast(allDone ? "أتممت جلسة اليوم كاملة، بارك الله فيك 🌿" : "حُفظ تقدّم الجلسة ويمكنك المتابعة لاحقًا");
    ctl.go("home");
  };

  return (
    <div className="hifz-panel hifz-session">
      <div className="hifz-card hifz-hero-card">
        <div className="hifz-card-head">
          <div>
            <h2 className="hifz-h2">جلسة الحفظ اليوم</h2>
            <p className="hifz-muted">
              {plan.name} · {day.date === today ? "مقرر اليوم" : `مقرر متأخر من ${day.date}`} · {unitsAyatCount(day.newUnits)} آية جديدة
              {allocation?.reviewCount ? ` · ${allocation.reviewCount} مراجعة مستحقة` : ""}
            </p>
          </div>
          <span className="hifz-pill">⏱ {String(Math.floor(elapsed / 60)).padStart(2, "0")}:{String(elapsed % 60).padStart(2, "0")}</span>
        </div>
        {splits.length > 1 ? (
          <div className="hifz-chips">
            {splits.map((_split, idx) => (
              <button key={idx} type="button" className={`hifz-chip${splitIndex === idx ? " is-active" : ""}`} onClick={() => setSplitIndex(idx)}>
                الجلسة {idx + 1} من {splits.length}
              </button>
            ))}
          </div>
        ) : null}
        <div className="hifz-progress"><span style={{ width: `${taskCount ? Math.round((doneCount / taskCount) * 100) : 0}%` }} /></div>
        <p className="hifz-muted hifz-small">أنجزت {doneCount} من {taskCount} خطوة · المقرر: {launchUnitLabel}</p>
        {plan.revisionOnly ? <p className="hifz-note">خطة مراجعة: لا يوجد حفظ جديد في هذه الخطة، خطوات التسميع والاختبار تركز على المراجعة.</p> : null}
      </div>

      {allDone ? (
        <div className="hifz-card hifz-success-card">
          <h3>🎉 أكملت جلسة اليوم كاملة</h3>
          <p className="hifz-muted">ما شاء الله! حُفظ تقدّمك محليًا، وسيظهر أثر الجلسة في التقارير والإنجازات. الوقت الفعلي: {Math.floor(elapsed / 60)} دقيقة.</p>
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={finishSession}>إنهاء الجلسة</button>
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.openMushaf(units[0]?.surah ?? 1, units[0]?.from ?? 1)}>📖 فتح المقرر في المصحف</button>
          </div>
        </div>
      ) : null}

      <div className="hifz-steps" role="tablist" aria-label="خطوات جلسة الحفظ">
        {STEPS.map((step) => {
          const done = isDone(step.id);
          return (
            <button
              key={step.id}
              type="button"
              role="tab"
              aria-selected={activeStep === step.id}
              className={`hifz-step ${activeStep === step.id ? "is-active" : ""}${done ? " is-done" : ""}`}
              onClick={() => setActiveStep(step.id)}
            >
              <span className="hifz-step-dot">{done ? "✓" : STEPS.indexOf(step) + 1}</span>
              <span>{step.title}</span>
            </button>
          );
        })}
      </div>

      <div className="hifz-card hifz-step-card">
        <div className="hifz-card-head">
          <div>
            <h3>{currentIndex + 1}. {current.title}</h3>
            <p className="hifz-muted hifz-small">{current.hint}</p>
          </div>
          {isDone(current.id) ? <span className="hifz-badge is-active">مكتملة ✓</span> : null}
        </div>

        {!day || loadError ? <p className="hifz-error">{loadError}</p> : null}
        {loadingAyahs && !ayahs.length ? <p className="hifz-muted">جارٍ تحميل الآيات…</p> : null}

        {ayahs.length && current.id === "listen" && plan ? (
          <ListenStep ayahs={ayahs} plan={plan} onDone={() => markStep("listen")} />
        ) : null}

        {ayahs.length && current.id === "repeat-look" && plan ? (
          <RepeatLookStep ayahs={ayahs} plan={plan} onDone={() => markStep("repeat-look")} />
        ) : null}

        {ayahs.length && current.id === "gradual" && plan ? (
          <GradualStep ayahs={ayahs} plan={plan} onDone={() => markStep("gradual")} />
        ) : null}

        {ayahs.length && current.id === "pronunciation" && plan ? (
          <PronunciationStep ayahs={ayahs} plan={plan} onDone={() => markStep("pronunciation")} />
        ) : null}

        {current.id === "tasmee" ? (
          <div className="hifz-step-body">
            <p className="hifz-note">
              سمّع آيات المقرر غيبًا. سيُقارن تسميعك بنص المصحف كلمة بكلمة عبر المحرك المحلي المستقل، ويُنبّهك على الكلمة الخاطئة أو الناقصة أو الزائدة لتصحيحها. معيار الإتقان: أخطاء 40٪ أو أقل، وبعد 5 محاولات يمكنك الانتقال مع بقاء الآيات في «تحتاج إلى مراجعة».
            </p>
            <div className="hifz-actions">
              <button
                type="button"
                className="hifz-btn hifz-btn-primary"
                onClick={() => runUnitsTasmee({ units, mode: "session", kind: "session-tasmee", title: `تسميع مقرر اليوم — ${launchUnitLabel}`, step: "tasmee" })}
              >
                🎙️ ابدأ التسميع غيبًا
              </button>
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.openMushaf(units[0]?.surah ?? 1, units[0]?.from ?? 1)}>📖 فتح في المصحف</button>
            </div>
          </div>
        ) : null}

        {ayahs.length && current.id === "complete-ayah" ? (
          <WordQuizStep
            ayahs={ayahs}
            units={units}
            mode="complete"
            planId={plan.id}
            dayId={day.id}
            onDone={() => markStep("complete-ayah")}
            onResult={(correct, total, errors) => {
              flushTime();
              ctl.update((prev) => recordAttempt(prev, {
                units, method: "quiz", kind: "session-complete-ayah", planId: plan.id, dayId: day.id,
                accuracy: total ? correct / total : 0, wordCount: total, ayatCount: unitsAyatCount(units), errors,
                affectMastery: false, durationSec: 0,
              }));
            }}
          />
        ) : null}

        {ayahs.length && current.id === "next-word" ? (
          <WordQuizStep
            ayahs={ayahs}
            units={units}
            mode="next"
            planId={plan.id}
            dayId={day.id}
            onDone={() => markStep("next-word")}
            onResult={(correct, total, errors) => {
              flushTime();
              ctl.update((prev) => recordAttempt(prev, {
                units, method: "quiz", kind: "session-next-word", planId: plan.id, dayId: day.id,
                accuracy: total ? correct / total : 0, wordCount: total, ayatCount: unitsAyatCount(units), errors,
                affectMastery: false, durationSec: 0,
              }));
            }}
          />
        ) : null}

        {current.id === "memorized-test" ? (
          <div className="hifz-step-body">
            {memorizedTarget ? (
              <>
                <p className="hifz-note">اختبار عشوائي من محفوظك السابق: <strong>{ayahRefLabel(memorizedTarget.surah, memorizedTarget.ayah)}</strong>. سمّعها غيبًا لنثبت حفظك القديم.</p>
                <div className="hifz-actions">
                  <button
                    type="button"
                    className="hifz-btn hifz-btn-primary"
                    onClick={() => runUnitsTasmee({
                      units: [{ surah: memorizedTarget.surah, from: memorizedTarget.ayah, to: memorizedTarget.ayah }],
                      mode: "memorized-test",
                      kind: "session-memorized-test",
                      title: `اختبار المحفوظ — ${ayahRefLabel(memorizedTarget.surah, memorizedTarget.ayah)}`,
                      reviewKind: "daily",
                      step: "memorized-test",
                    })}
                  >
                    🎙️ ابدأ اختبار المحفوظ
                  </button>
                </div>
              </>
            ) : (
              <>
                <p className="hifz-muted">لا يوجد محفوظ سابق بعد لاختباره. سيُتاح هذا الاختبار بعد إتمام أول مقرر حفظ.</p>
                <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => markStep("memorized-test")}>تخطٍ والمتابعة</button>
              </>
            )}
          </div>
        ) : null}

        {current.id === "review-prior" ? (
          <div className="hifz-step-body">
            {due.length ? (
              <>
                <p className="hifz-note">مراجعة آيات من الأيام السابقة — لديك {due.length} مراجعة مستحقة، أهمها:</p>
                <ul className="hifz-simple-list">
                  {due.slice(0, 3).map((item) => (
                    <li key={item.key}>
                      {ayahRefLabel(item.surah, item.ayah)}
                      {item.errors ? ` · ${item.errors} خطأ` : ""}
                    </li>
                  ))}
                </ul>
                <div className="hifz-actions">
                  <button
                    type="button"
                    className="hifz-btn hifz-btn-primary"
                    onClick={() => runUnitsTasmee({
                      units: due.slice(0, 3).map((item) => ({ surah: item.surah, from: item.ayah, to: item.ayah })),
                      mode: "review",
                      kind: "session-review-prior",
                      title: `مراجعة الأيام السابقة (${Math.min(3, due.length)} آية)`,
                      reviewKind: "daily",
                      step: "review-prior",
                    })}
                  >
                    🎙️ ابدأ المراجعة
                  </button>
                  <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.go("review")}>كل المراجعات</button>
                </div>
              </>
            ) : (
              <>
                <p className="hifz-muted">لا توجد مراجعات مستحقة اليوم. أحسنت على المداومة!</p>
                <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => markStep("review-prior")}>متابعة إلى الحفظ الجديد</button>
              </>
            )}
          </div>
        ) : null}

        {current.id === "new-portion" ? (
          <div className="hifz-step-body">
            <p className="hifz-note">
              {plan.revisionOnly ? "هذه خطة مراجعة، فانتقل إلى تسميع المقرر واختباراته." : `حان وقت الحفظ الجديد: ${launchUnitLabel} (${unitsAyatCount(units)} آية).`}
            </p>
            {plan.revisionOnly ? null : (
              <div className="hifz-reference" dir="rtl">
                {ayahs.map((a) => (
                  <p key={`${a.surah}:${a.ayah}`}><strong>{ayahRefLabel(a.surah, a.ayah)}:</strong> {a.text}</p>
                ))}
              </div>
            )}
            <div className="hifz-actions">
              <button
                type="button"
                className="hifz-btn hifz-btn-primary"
                onClick={() => {
                  markStep("new-portion");
                  setActiveStep("listen");
                }}
              >
                ▶ ابدأ الحفظ الجديد من الاستماع
              </button>
              <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.openMushaf(units[0]?.surah ?? 1, units[0]?.from ?? 1)}>📖 فتح في المصحف</button>
            </div>
          </div>
        ) : null}

        <div className="hifz-step-nav">
          <button type="button" className="hifz-btn hifz-btn-ghost" disabled={currentIndex <= 0} onClick={() => setActiveStep(STEPS[Math.max(0, currentIndex - 1)].id)}>→ الخطوة السابقة</button>
          {!isDone(current.id) && current.id !== "tasmee" && current.id !== "complete-ayah" && current.id !== "next-word" && current.id !== "memorized-test" && current.id !== "review-prior" && current.id !== "new-portion" ? (
            <button type="button" className="hifz-btn hifz-btn-gold" onClick={() => markStep(current.id)}>✓ إتمام الخطوة</button>
          ) : null}
          <button type="button" className="hifz-btn hifz-btn-ghost" disabled={currentIndex >= STEPS.length - 1} onClick={() => setActiveStep(STEPS[Math.min(STEPS.length - 1, currentIndex + 1)].id)}>الخطوة التالية ←</button>
        </div>
      </div>

      <div className="hifz-actions">
        <button type="button" className="hifz-btn hifz-btn-ghost" onClick={finishSession}>حفظ والخروج من الجلسة</button>
      </div>
    </div>
  );
}
