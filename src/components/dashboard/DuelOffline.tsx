import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./ui";
import DuelTrophy from "./DuelTrophy";
import { ScopePicker } from "./DuelParts";
import { vibrate } from "../../lib/sound";
import {
  DUEL_LEVELS,
  DUEL_MAX_SETUP_QUESTIONS,
  ROOM_TYPES,
  buildQuestionSet,
  isDuelAnswerCorrect,
  loadAyahPool,
  playAnswerSound,
  playQuestionStartSound,
  playTimeWarningSound,
  type DuelLevel,
  type DuelQuestion,
  type DuelScope,
} from "../../lib/duel";

type Turn = { choice: string; correct: boolean; seconds: number };

/**
 * لعب وجهاً لوجه على جهاز واحد، بلا إنترنت ولا تقييم ولا حفظ.
 * كل لاعب يأخذ دورًا، ويبدأ بسؤال «أنا جاهز».
 */
export default function DuelOffline({
  phrase,
  onExit,
  onPhraseUsed,
  soundAlert = true,
  vibration = true,
}: {
  phrase: string;
  onExit: () => void;
  onPhraseUsed: () => string;
  soundAlert?: boolean;
  vibration?: boolean;
}) {
  const [stage, setStage] = useState<"setup" | "playing" | "result">("setup");
  const [names, setNames] = useState<string[]>(["", ""]);
  const [level, setLevel] = useState<DuelLevel>("beginner");
  const [scope, setScope] = useState<DuelScope>({ kind: "full", juzs: [], surahs: [] });
  const [seconds, setSeconds] = useState(20);
  const [count, setCount] = useState(10);
  /* أنواع الأسئلة: فارغة = كل الأنواع المسموحة للمستوى. */
  const [types, setTypes] = useState<string[]>([]);
  const [questions, setQuestions] = useState<DuelQuestion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [index, setIndex] = useState(0);
  const [turn, setTurn] = useState(0);
  const [ready, setReady] = useState(false);
  const [deadline, setDeadline] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [picked, setPicked] = useState<string[]>([]);
  const [writeValue, setWriteValue] = useState("");
  const [records, setRecords] = useState<Record<string, Turn[]>>({});
  const [reveal, setReveal] = useState(false);
  const [trophyOpen, setTrophyOpen] = useState(true);
  const [winnerPhrase, setWinnerPhrase] = useState(phrase);

  const recordsRef = useRef(records);
  recordsRef.current = records;
  const questionsRef = useRef(questions);
  questionsRef.current = questions;
  const turnRef = useRef(turn);
  turnRef.current = turn;
  const readyRef = useRef(ready);
  readyRef.current = ready;

  /* الأسماء كما كتبها اللاعبون فقط: لا اسم تلقائي. */
  const activeNames = useMemo(() => names.map((name) => name.trim()), [names]);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  /* ملء الشاشة أثناء اللعب: إخفاء الشريط السفلي حتى تنتهي المباراة أو يخرج اللاعب. */
  useEffect(() => {
    const playing = stage === "playing";
    document.body.classList.toggle("challenge-playing", playing);
    return () => {
      if (playing) document.body.classList.remove("challenge-playing");
    };
  }, [stage]);

  const remaining = ready && seconds > 0 ? Math.max(0, Math.ceil((deadline - now) / 1000)) : seconds;
  const question = questions[index];

  /* تنبيه صوتي عند بدء الدور وعند دخول آخر ٣ ثوانٍ. */
  const warningSoundKeyRef = useRef("");
  useEffect(() => {
    if (!soundAlert || stage !== "playing" || !ready || reveal || seconds <= 0) return;
    if (remaining > 3 || remaining <= 0) return;
    const key = `${index}-${turn}`;
    if (warningSoundKeyRef.current === key) return;
    warningSoundKeyRef.current = key;
    playTimeWarningSound();
  }, [soundAlert, stage, ready, reveal, remaining, seconds, index, turn]);

  const start = async () => {
    if (activeNames.length < 2) {
      setError("أضف لاعبين اثنين على الأقل.");
      return;
    }
    if (activeNames.some((name) => name.length < 2)) {
      setError("اكتب اسم كل لاعب أولًا.");
      return;
    }
    const forbidden = ["زائر", "لاعب", "ضيف", "guest", "player"];
    if (activeNames.some((name) => forbidden.includes(name.toLowerCase()))) {
      setError("اكتب اسمًا حقيقيًا لكل لاعب (لا يُقبل زائر أو لاعب أو ضيف).");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const allowedTypes = types;
      const built = await buildQuestionSet(
        () => loadAyahPool(scope, Math.min(count * 3 + 100, 3600)),
        { level, scope, seconds, count, speed: false, types: allowedTypes },
        Date.now() % 100000,
        [],
      );
      if (!built.length) {
        setError("النطاق المحدد لا يكفي لبناء أسئلة. جرّب نطاقًا أوسع.");
        return;
      }
      setQuestions(built);
      setRecords({});
      setIndex(0);
      setTurn(0);
      setReady(false);
      setReveal(false);
      setStage("playing");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحضير الأسئلة. قد تحتاج تحميل النطاق أولًا مع اتصال.");
    } finally {
      setLoading(false);
    }
  };

  const openTurn = () => {
    setReady(true);
    setPicked([]);
    setWriteValue("");
    setDeadline(seconds > 0 ? Date.now() + seconds * 1000 : 0);
    setNow(Date.now());
    warningSoundKeyRef.current = "";
    if (soundAlert) playQuestionStartSound();
  };

  /* الدور يبدأ فورًا: لا نطلب من اللاعب أن يضغط «أنا جاهز». */
  useEffect(() => {
    if (stage !== "playing" || !question || reveal || ready) return;
    openTurn();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, index, turn, reveal, ready, question]);

  const record = (choice: string) => {
    if (!question || !readyRef.current || reveal) return;
    const correct =
      question.type === "write"
        ? isDuelAnswerCorrect(question, choice, question.answer)
        : choice === question.answer;
    const spent =
      seconds > 0 ? Math.max(0, seconds - Math.max(0, Math.ceil((deadline - Date.now()) / 1000))) : 0;
    /* نثبّت صاحب الدور الآن: تحديث الحالة يُنفَّذ بعد أن يتغيّر turnRef إلى اللاعب التالي. */
    const turnIndex = turnRef.current;
    const player = activeNames[turnIndex];
    setRecords((prev) => ({
      ...prev,
      [player]: [...(prev[player] ?? []), { choice, correct, seconds: spent }],
    }));
    playAnswerSound(correct);
    if (vibration) vibrate(correct ? 60 : [70, 60, 70]);
    setReady(false);

    if (turnIndex + 1 < activeNames.length) {
      setTurn(turnIndex + 1);
      return;
    }
    setReveal(true);
  };

  /** بعد إظهار الإجابة الصحيحة، ننتقل بالسؤال التالي أو بالنتيجة. */
  const advance = () => {
    if (index + 1 >= questionsRef.current.length) {
      setStage("result");
      setWinnerPhrase(onPhraseUsed() || phrase);
      return;
    }
    setIndex((value) => value + 1);
    setTurn(0);
    setReveal(false);
    setPicked([]);
    setWriteValue("");
    setDeadline(0);
  };

  useEffect(() => {
    if (stage !== "playing" || !ready || reveal || seconds <= 0) return undefined;
    if (Date.now() >= deadline) {
      record("");
      return undefined;
    }
    const timer = window.setTimeout(() => record(""), Math.max(0, deadline - Date.now()));
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stage, ready, reveal, deadline, index, turn]);

  const scoreOf = (name: string) => (records[name] ?? []).filter((item) => item.correct).length;
  const ranking = useMemo(
    () => [...activeNames].sort((a, b) => scoreOf(b) - scoreOf(a)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [records, activeNames],
  );

  if (stage === "setup") {
    return (
      <div className="duel-page">
        <div className="duel-topbar">
          <button type="button" className="duel-icon-button" onClick={onExit} aria-label="رجوع">
            <Icon name="arrow-right" size={18} />
          </button>
          <div>
            <strong>وجهاً لوجه</strong>
            <small>بلا إنترنت · بلا تقييم</small>
          </div>
          <span />
        </div>

        <div className="duel-card">
          <h3>اللاعبون</h3>
          <div className="duel-names">
            {names.map((name, position) => (
              <div key={position} className="duel-name-row">
                <span>{position + 1}</span>
                <input
                  value={name}
                  onChange={(event) =>
                    setNames(names.map((item, at) => (at === position ? event.target.value : item)))
                  }
                  placeholder={`اسم اللاعب ${position + 1}`}
                  aria-label={`اسم اللاعب ${position + 1}`}
                />
                {names.length > 2 ? (
                  <button
                    type="button"
                    className="duel-icon-button"
                    aria-label="حذف اللاعب"
                    onClick={() => setNames(names.filter((_, at) => at !== position))}
                  >
                    <Icon name="trash" size={15} />
                  </button>
                ) : null}
              </div>
            ))}
          </div>
          <button type="button" className="duel-ghost-button" onClick={() => setNames([...names, ""])}>
            <Icon name="plus" size={16} /> إضافة لاعب
          </button>
        </div>

        <div className="duel-card">
          <h3>المستوى</h3>
          <div className="duel-seg">
            {DUEL_LEVELS.map((item) => (
              <button
                key={item.id}
                type="button"
                className={level === item.id ? "is-on" : ""}
                onClick={() => setLevel(item.id)}
              >
                {item.label}
                <small>{item.count} أسئلة</small>
              </button>
            ))}
          </div>
          <label className="duel-field">
            <span>عدد الأسئلة ({count})</span>
            <input
              type="range"
              min={5}
              max={DUEL_MAX_SETUP_QUESTIONS}
              step={5}
              value={count}
              onChange={(event) => setCount(Number(event.target.value))}
            />
          </label>

          <label className="duel-field">
            <span>وقت السؤال (ثانية)</span>
            <input
              type="number"
              min={0}
              max={300}
              value={seconds}
              onChange={(event) => setSeconds(Math.max(0, Number(event.target.value) || 0))}
              placeholder="أدخل المدة بالثواني"
            />
            <small className="duel-hint">اضبط الوقت كما تريد. 0 = بلا وقت (بلا مؤقت).</small>
          </label>
        </div>

        <div className="duel-card">
          <h3>أنواع الأسئلة</h3>
          <div className="duel-type-grid">
            {ROOM_TYPES.map((entry) => {
              const hasList = types.length > 0;
              const expertOnly = entry.id === "writeprev" || entry.id === "writenext";
              const locked = expertOnly && level !== "expert";
              const on = (!hasList || types.includes(entry.id)) && !locked;
              return (
                <button
                  key={entry.id}
                  type="button"
                  className={on ? "is-on" : ""}
                  disabled={locked}
                  title={undefined}
                  onClick={() => {
                    const all = ROOM_TYPES.map((item) => item.id);
                    const base = hasList ? types : all;
                    const next = base.includes(entry.id)
                      ? base.filter((item) => item !== entry.id)
                      : [...base, entry.id];
                    if (!next.length) return;
                    setTypes(next);
                  }}
                >
                  {entry.label}
                </button>
              );
            })}
          </div>
          <p className="duel-hint">اترك الكل مفعّلًا لتنويع الأسئلة، أو اختر الأنواع التي تريدها. «اكتب الآية السابقة/التالية» تظهر في المستوى المحترف فقط.</p>
        </div>

        <div className="duel-card">
          <h3>نطاق الأسئلة</h3>
          <ScopePicker scope={scope} onChange={setScope} />
        </div>

        {error ? <p className="duel-error" role="alert">{error}</p> : null}

        <button type="button" className="duel-gold-button is-wide" onClick={() => void start()} disabled={loading}>
          {loading ? "نجهّز الأسئلة…" : "ابدأ"}
        </button>
      </div>
    );
  }

  if (stage === "result") {
    const winner = ranking[0];
    return (
      <div className="duel-page">
        {trophyOpen && winner ? (
          <DuelTrophy
            name={winner}
            phrase={winnerPhrase}
            stats={{ correct: scoreOf(winner), total: questions.length, players: ranking.length }}
            onClose={() => setTrophyOpen(false)}
          />
        ) : null}
        <div className="duel-topbar">
          <button type="button" className="duel-icon-button" onClick={onExit} aria-label="رجوع">
            <Icon name="arrow-right" size={18} />
          </button>
          <div>
            <strong>النتيجة</strong>
            <small>{questions.length} سؤال · بدون تقييم</small>
          </div>
          <span />
        </div>

        <div className="duel-card">
          <ol className="duel-ranking">
            {ranking.map((name, order) => (
              <li key={name} className={order === 0 ? "is-me" : ""}>
                <span className="duel-rank">{order + 1}</span>
                <div>
                  <strong>{name}</strong>
                  <small>{scoreOf(name)} إجابة صحيحة</small>
                </div>
                <strong>{scoreOf(name)}</strong>
              </li>
            ))}
          </ol>
        </div>

        <div className="duel-card">
          <h3>مراجعة الأسئلة</h3>
          <ul className="duel-review">
            {questions.map((item, position) => {
              const mine = (records[winner ?? ""] ?? [])[position];
              return (
                <li key={item.id} className={mine ? (mine.correct ? "is-right" : "is-wrong") : ""}>
                  <strong>{position + 1}. {item.prompt.split("\n")[0]}</strong>
                  <span>إجابة {winner}: {mine?.choice || "لم يجب"}</span>
                  <span>الصحيح: {item.answer}</span>
                  <small>{item.reference}</small>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="duel-actions">
          <button type="button" className="duel-ghost-button" onClick={() => setStage("setup")}>مباراة جديدة</button>
          <button type="button" className="duel-gold-button" onClick={onExit}>تم</button>
        </div>
      </div>
    );
  }

  if (!question) {
    return (
      <div className="duel-page">
        <p className="duel-error" role="alert">لم نجد أسئلة. جرّب نطاقًا آخر.</p>
        <button type="button" className="duel-gold-button" onClick={() => setStage("setup")}>رجوع</button>
      </div>
    );
  }

  const currentName = activeNames[turn] ?? "";

  return (
    <div className="duel-page is-playing">
      <div className="duel-topbar">
        <button type="button" className="duel-icon-button" onClick={onExit} aria-label="خروج">
          <Icon name="x" size={18} />
        </button>
        <div>
          <strong>سؤال {index + 1} من {questions.length}</strong>
          <small>دور {currentName}</small>
        </div>
        <span className="duel-place">{activeNames[turn + 1] ? `التالي: ${activeNames[turn + 1]}` : "آخر دور"}</span>
      </div>

      <div className="duel-scores">
        {activeNames.map((name, position) => (
          <span key={name} className={position === turn ? "is-on" : ""}>
            {name} <strong>{scoreOf(name)}</strong>
          </span>
        ))}
      </div>

      {!ready ? null : (
        <>
          {seconds > 0 ? (
            <div className="duel-timer">
              <div className="duel-timer-bar">
                <span style={{ width: `${Math.max(0, Math.min(100, (remaining / seconds) * 100))}%` }} />
              </div>
              <strong>{remaining}</strong>
            </div>
          ) : (
            <div className="duel-timer duel-timer-none">
              <strong>بلا وقت</strong>
            </div>
          )}

          <div className="duel-question">
            <p className="duel-prompt">{question.prompt}</p>

            {question.type === "write" ? (
              <>
                <input
                  className="duel-write-input"
                  value={writeValue}
                  onChange={(event) => setWriteValue(event.target.value)}
                  placeholder="اكتب الإجابة…"
                  dir="auto"
                />
                <button
                  type="button"
                  className="duel-gold-button is-wide"
                  disabled={!writeValue.trim()}
                  onClick={() => record(writeValue.trim())}
                >
                  تحقق
                </button>
              </>
            ) : question.type === "order" ? (
              <>
                <div className="duel-order-answer">
                  {picked.length ? picked.map((word, position) => (
                    <button key={`${word}-${position}`} type="button" onClick={() => setPicked(picked.filter((_, at) => at !== position))}>
                      {word}
                    </button>
                  )) : <span>اضغط الكلمات بالترتيب.</span>}
                </div>
                <div className="duel-order-pool">
                  {(question.words ?? []).map((word, position) => {
                    const used = picked.filter((value) => value === word).length;
                    const total = (question.words ?? []).filter((value) => value === word).length;
                    if (used >= total) return null;
                    return (
                      <button key={`${word}-${position}`} type="button" onClick={() => setPicked([...picked, word])}>
                        {word}
                      </button>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="duel-gold-button is-wide"
                  disabled={picked.length !== (question.words?.length ?? 0)}
                  onClick={() => record(picked.join(" "))}
                >
                  تحقق
                </button>
              </>
            ) : (
              <div className="duel-options">
                {question.options.map((option) => (
                  <button key={option} type="button" onClick={() => record(option)}>
                    {option}
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}

      {reveal ? (
        <div className="duel-card duel-reveal is-floating">
          <h3>الإجابة الصحيحة</h3>
          <p className="duel-answer">{question.answer}</p>
          <small>{question.reference}</small>
          <ul className="duel-review">
            {activeNames.map((name) => {
              const turnRecord = (records[name] ?? [])[index];
              return (
                <li key={name} className={turnRecord?.correct ? "is-right" : "is-wrong"}>
                  <strong>{name}</strong>
                  <span>إجابتك: {turnRecord?.choice || "لم تُجب"}</span>
                </li>
              );
            })}
          </ul>
          <button type="button" className="duel-gold-button is-wide" onClick={advance}>
            {index + 1 >= questions.length ? "عرض النتيجة" : "السؤال التالي"}
          </button>
        </div>
      ) : null}
    </div>
  );
}
