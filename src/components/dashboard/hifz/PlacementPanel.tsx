import { useEffect, useMemo, useState } from "react";
import { loadHafsAyahs } from "../../../lib/mushafText";
import {
  evaluatePlacement,
  PLACEMENT_SELF_OPTIONS,
  refreshLevel,
} from "../../../lib/hifz/engine";
import { ayahRefLabel } from "../../../lib/hifz/quranMeta";
import type { HifzCtl } from "./types";

type Question =
  | { type: "self"; id: string }
  | { type: "habit"; id: string }
  | { type: "tasmee"; id: string }
  | { type: "complete"; id: string; surah: number; ayah: number; prompt: string; options: string[]; answer: string; fullRef: string };

const SAMPLE_REFS: Array<[number, number]> = [
  [1, 2],
  [1, 5],
  [2, 255],
  [112, 1],
  [112, 2],
  [113, 1],
];

const HABIT_OPTIONS = [
  { label: "أراجع حفظي بانتظام كل أسبوع", value: 1 },
  { label: "أراجع أحيانًا", value: 0.5 },
  { label: "نادرًا ما أراجع", value: 0.2 },
  { label: "لا أراجع إلا قبل الاختبار", value: 0 },
];

const TASMEE_OPTIONS = [
  { label: "أسمّع الآية غيبًا بإتقان", value: 1 },
  { label: "أسمّعها مع تردد بسيط", value: 0.7 },
  { label: "أحتاج مساعدة في بعض الكلمات", value: 0.4 },
  { label: "لا أستطيع التسميع غيبًا بعد", value: 0.1 },
];

function shuffleList<T>(list: T[]): T[] {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export default function PlacementPanel({ ctl }: { ctl: HifzCtl }) {
  const [questions, setQuestions] = useState<Question[]>([]);
  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [memorizedSelf, setMemorizedSelf] = useState("none");
  const [completionCorrect, setCompletionCorrect] = useState(0);
  const [tasmeeScore, setTasmeeScore] = useState(0.5);
  const [habitScore, setHabitScore] = useState(0.5);
  const [finished, setFinished] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [started, setStarted] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const keys = SAMPLE_REFS.map(([s, a]) => `${s}:${a}`);
    loadHafsAyahs(keys)
      .then((list) => {
        if (cancelled) return;
        const wordPool = list.flatMap((ayah) => ayah.text.split(/\s+/).filter((w) => w.length > 2));
        const complete: Question[] = [];
        for (const ayah of list.slice(0, 5)) {
          const words = ayah.text.split(/\s+/).filter(Boolean);
          if (words.length < 4) continue;
          const cut = Math.max(1, Math.floor(words.length * 0.6));
          const nextWord = words[cut];
          if (!nextWord) continue;
          const distractors = shuffleList([...new Set(wordPool.filter((w) => w !== nextWord))]).slice(0, 3);
          if (distractors.length < 3) continue;
          complete.push({
            type: "complete",
            id: `complete-${ayah.surah}-${ayah.ayah}`,
            surah: ayah.surah,
            ayah: ayah.ayah,
            prompt: words.slice(0, cut).join(" "),
            options: shuffleList([nextWord, ...distractors]),
            answer: nextWord,
            fullRef: ayahRefLabel(ayah.surah, ayah.ayah),
          });
        }
        if (!complete.length) {
          setLoadError("تعذّر تجهيز أسئلة إكمال الآيات من النص المحلي.");
          return;
        }
        setQuestions([
          { type: "self", id: "self" },
          ...complete,
          { type: "tasmee", id: "tasmee" },
          { type: "habit", id: "habit" },
        ]);
      })
      .catch(() => {
        if (!cancelled) setLoadError("تعذّر تحميل نص الآيات من الحزمة المحلية.");
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const totalCompletion = useMemo(() => questions.filter((q) => q.type === "complete").length, [questions]);
  const question = questions[index] ?? null;

  const lastPlacement = ctl.state.placements[ctl.state.placements.length - 1];

  function finish() {
    const result = evaluatePlacement({
      memorizedSelf,
      completionCorrect,
      completionTotal: Math.max(1, totalCompletion),
      tasmeeCorrect: tasmeeScore,
      tasmeeTotal: 1,
      reviewHabit: habitScore,
    });
    ctl.update((prev) => {
      const next = {
        ...prev,
        placements: [...prev.placements, result].slice(-20),
        profile: {
          ...prev.profile,
          placementLevel: result.level,
          lastEvalAt: result.at,
        },
        updatedAt: result.at,
      };
      const leveled = { ...next, profile: { ...next.profile, level: result.level } };
      return refreshLevel(leveled, result.at);
    }, `نتيجتك ${result.score}٪ — المستوى المقترح: ${result.level} من 6`);
    setFinished(true);
  }

  function answerCurrent(value: string) {
    if (!question) return;
    if (question.type === "self") {
      setMemorizedSelf(value);
    } else if (question.type === "complete") {
      const correct = value === question.answer;
      setAnswers((prev) => ({ ...prev, [question.id]: value }));
      if (correct) setCompletionCorrect((n) => n + 1);
      if (index + 1 >= questions.length) {
        setTimeout(() => setIndex((i) => i + 1), 250);
        return;
      }
      setIndex((i) => i + 1);
      return;
    } else if (question.type === "tasmee") {
      const found = TASMEE_OPTIONS.find((o) => o.label === value);
      if (found) setTasmeeScore(found.value);
    } else if (question.type === "habit") {
      const found = HABIT_OPTIONS.find((o) => o.label === value);
      if (found) setHabitScore(found.value);
    }
    setAnswers((prev) => ({ ...prev, [question.id]: value }));
    setIndex((i) => i + 1);
  }

  if (!started) {
    return (
      <div className="hifz-panel">
        <div className="hifz-card hifz-hero-card">
          <h2 className="hifz-h2">اختبار تحديد المستوى</h2>
          <p className="hifz-muted">
            تقييم قصير قبل بدء الخطة يحدد مقدار ما حفظته سابقًا، وقدرتك على إكمال الآيات، ومستوى تسميعك، وعادتك في المراجعة. الأسئلة من نص المصحف المحلي ولا تُرسل أي إجابة إلى الإنترنت.
          </p>
          {lastPlacement ? (
            <p className="hifz-note">
              آخر تقييم: {new Date(lastPlacement.at).toLocaleDateString("ar-EG")} — المستوى {lastPlacement.level} ({lastPlacement.score}٪).
              {lastPlacement.weakAreas.length ? ` مواضع تحتاج تقوية: ${lastPlacement.weakAreas.join("، ")}.` : ""}
            </p>
          ) : null}
          {loadError ? <p className="hifz-error">{loadError}</p> : null}
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => { setStarted(true); setIndex(0); setFinished(false); setAnswers({}); setCompletionCorrect(0); }} disabled={!questions.length}>
              {questions.length ? "ابدأ التقييم" : "جارٍ تجهيز الأسئلة…"}
            </button>
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => ctl.go("home")}>رجوع</button>
          </div>
        </div>
      </div>
    );
  }

  if (finished) {
    const latest = ctl.state.placements[ctl.state.placements.length - 1] ?? lastPlacement;
    return (
      <div className="hifz-panel">
        <div className="hifz-card hifz-hero-card">
          <h2 className="hifz-h2">نتيجة تحديد المستوى</h2>
          {latest ? (
            <>
              <div className="hifz-result-score">
                <strong>المستوى {latest.level} من 6</strong>
                <span>النتيجة {latest.score}٪ · دقة إكمال الآيات {Math.round(latest.completionScore * 100)}٪ · التسميع {Math.round(latest.tasmeeScore * 100)}٪</span>
              </div>
              <p className="hifz-note">
                المقدار اليومي المقترح: <strong>{latest.recommendedDailyAyahs} آية</strong>.
                {latest.weakAreas.length ? ` ركّز على: ${latest.weakAreas.join("، ")}.` : " جاهز للخطة بثقة."}
              </p>
            </>
          ) : null}
          <p className="hifz-muted">سيتكيف مستواك تلقائيًا مع أدائك الحقيقي في التسميع والمراجعة، ويُقترح إعادة التقييم دوريًا.</p>
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={() => ctl.go("plans")}>أنشئ خطتي الآن</button>
            <button type="button" className="hifz-btn hifz-btn-ghost" onClick={() => { setStarted(false); setFinished(false); setIndex(0); setAnswers({}); }}>إعادة التقييم</button>
          </div>
        </div>
      </div>
    );
  }

  if (!question) {
    return (
      <div className="hifz-panel">
        <div className="hifz-card"><p className="hifz-muted">جارٍ تجهيز الأسئلة…</p></div>
      </div>
    );
  }

  const progress = Math.round((index / Math.max(1, questions.length)) * 100);

  return (
    <div className="hifz-panel">
      <div className="hifz-card">
        <div className="hifz-card-head">
          <h2 className="hifz-h2">تحديد المستوى</h2>
          <span className="hifz-pill">سؤال {index + 1} من {questions.length}</span>
        </div>
        <div className="hifz-progress"><span style={{ width: `${progress}%` }} /></div>

        {question.type === "self" ? (
          <>
            <p className="hifz-question">كم من القرآن الكريم حفظت سابقًا؟</p>
            <div className="hifz-options">
              {PLACEMENT_SELF_OPTIONS.map((option) => (
                <button key={option.id} type="button" className="hifz-option" onClick={() => answerCurrent(option.id)}>
                  {option.label}
                </button>
              ))}
            </div>
          </>
        ) : null}

        {question.type === "complete" ? (
          <>
            <p className="hifz-question">أكمل الآية: «{question.prompt} …»</p>
            <p className="hifz-muted hifz-small">ما الكلمة التالية الصحيحة؟</p>
            <div className="hifz-options">
              {question.options.map((option) => (
                <button
                  key={option}
                  type="button"
                  className={`hifz-option${answers[question.id] ? (option === question.answer ? " is-right" : option === answers[question.id] ? " is-wrong" : "") : ""}`}
                  onClick={() => answerCurrent(option)}
                >
                  {option}
                </button>
              ))}
            </div>
          </>
        ) : null}

        {question.type === "tasmee" ? (
          <>
            <p className="hifz-question">كيف تصف تسميعك غيبًا لآية حفظتها؟</p>
            <div className="hifz-options">
              {TASMEE_OPTIONS.map((option) => (
                <button key={option.label} type="button" className="hifz-option" onClick={() => answerCurrent(option.label)}>
                  {option.label}
                </button>
              ))}
            </div>
          </>
        ) : null}

        {question.type === "habit" ? (
          <>
            <p className="hifz-question">كم مرة تراجع ما حفظته؟</p>
            <div className="hifz-options">
              {HABIT_OPTIONS.map((option) => (
                <button key={option.label} type="button" className="hifz-option" onClick={() => answerCurrent(option.label)}>
                  {option.label}
                </button>
              ))}
            </div>
          </>
        ) : null}

        {index + 1 >= questions.length && answers[question.id] ? (
          <div className="hifz-actions">
            <button type="button" className="hifz-btn hifz-btn-primary" onClick={finish}>عرض النتيجة</button>
          </div>
        ) : null}
      </div>
    </div>
  );
}
