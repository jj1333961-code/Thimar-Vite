import { useEffect, useMemo, useState } from "react";
import type { Account } from "../../lib/auth";
import { Icon } from "./ui";
import {
  BADGES,
  CHALLENGE_LEVELS,
  CHALLENGE_TRACKS,
  DIFFICULTY_LABEL,
  TRACK_ICON,
  buildLevelQuestions,
  finishAttempt,
  isLevelUnlocked,
  leaderboardOf,
  levelKey,
  levelOf,
  loadChallengeState,
  recordAnswer,
  saveChallengeState,
  startAttempt,
  trackStats,
  type ActiveAttempt,
  type BadgeId,
  type ChallengeQuestion,
  type ChallengeState,
  type TrackId,
} from "../../lib/challenges";

type Screen = "hub" | "levels" | "intro" | "quiz" | "result";

function dayText(at: number) {
  return new Date(at).toLocaleDateString("ar", { day: "numeric", month: "short" });
}

function secondsText(value: number) {
  const minutes = Math.floor(value / 60);
  const rest = value % 60;
  return `${minutes}:${String(rest).padStart(2, "0")}`;
}

export default function ChallengesPage({ account }: { account: Account }) {
  const [state, setState] = useState<ChallengeState>(() => loadChallengeState(account.id));
  const [screen, setScreen] = useState<Screen>("hub");
  const [track, setTrack] = useState<TrackId | null>(null);
  const [levelNumber, setLevelNumber] = useState(1);
  const [attempt, setAttempt] = useState<ActiveAttempt | null>(null);
  const [review, setReview] = useState<ActiveAttempt | null>(null);
  const [feedback, setFeedback] = useState<{ correct: boolean; chosen: string } | null>(null);
  const [ordered, setOrdered] = useState<Array<{ word: string; key: number }>>([]);
  const [typed, setTyped] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [last, setLast] = useState<{ score: number; stars: number; passed: boolean; points: number; seconds: number; badges: BadgeId[]; correct: number; total: number } | null>(null);
  const [showReview, setShowReview] = useState(false);
  const [badgesOpen, setBadgesOpen] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);

  useEffect(() => {
    setState(loadChallengeState(account.id));
    const reload = () => setState(loadChallengeState(account.id));
    window.addEventListener("thimar:challenges", reload);
    return () => window.removeEventListener("thimar:challenges", reload);
  }, [account.id]);

  const persist = (next: ChallengeState) => {
    setState(next);
    saveChallengeState(account.id, next);
  };

  const trackInfo = track ? CHALLENGE_TRACKS.find((item) => item.id === track) ?? null : null;
  const level = track ? levelOf(track, levelNumber) : null;
  /* بعد إجابة السؤال الأخير يبقى السؤال معروضًا مع تصحيحه حتى يضغط «عرض النتيجة». */
  const question: ChallengeQuestion | undefined = attempt
    ? attempt.questions[Math.min(attempt.index, attempt.questions.length - 1)]
    : undefined;
  const stats = useMemo(
    () => ({
      quran: trackStats(state, "quran"),
      tuhfa: trackStats(state, "tuhfa"),
      islamic: trackStats(state, "islamic"),
    }),
    [state],
  );
  const badgesCount = state.badges.length;

  const openHub = () => {
    setScreen("hub");
    setTrack(null);
    setAttempt(null);
    setFeedback(null);
    setOrdered([]);
    setError("");
  };

  const openTrack = (id: TrackId) => {
    setTrack(id);
    setScreen("levels");
    setError("");
  };

  const start = async (number: number) => {
    if (!track) return;
    const config = levelOf(track, number);
    setLoading(true);
    setError("");
    try {
      const questions = await buildLevelQuestions(config, state.seen[track] ?? []);
      if (!questions.length) {
        setError("تعذّر تجهيز أسئلة هذا المستوى. أعد المحاولة بعد تحديث الصفحة.");
        return;
      }
      const fresh = startAttempt(config, questions);
      setLevelNumber(number);
      setAttempt(fresh);
      persist({ ...state, active: fresh });
      setOrdered([]);
      setTyped("");
      setFeedback(null);
      setReview(null);
      setScreen("quiz");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تحميل محتوى المستوى.");
    } finally {
      setLoading(false);
    }
  };

  const resume = () => {
    if (!state.active) return;
    if (state.active.index >= state.active.questions.length) {
      finish(state.active);
      return;
    }
    setTrack(state.active.track);
    setLevelNumber(state.active.level);
    setAttempt(state.active);
    setScreen("quiz");
    setFeedback(null);
    setOrdered([]);
  };

  const answer = (value: string) => {
    if (!attempt || !question || feedback) return;
    const { attempt: next, correct } = recordAnswer(attempt, value);
    setAttempt(next);
    setFeedback({ correct, chosen: value });
    persist({ ...state, active: next });
  };

  const submitOrder = () => {
    if (!question || !attempt || feedback) return;
    answer(ordered.map((item) => item.word).join(" "));
  };

  const next = () => {
    if (!attempt) return;
    setFeedback(null);
    setOrdered([]);
    setTyped("");
    if (attempt.index >= attempt.questions.length) finish(attempt);
    else persist({ ...state, active: attempt });
  };

  const finish = (current: ActiveAttempt) => {
    const { state: next, result, newBadges } = finishAttempt({ ...state, active: current }, current);
    persist(next);
    setReview(current);
    setAttempt(null);
    setLast({
      score: result.score,
      stars: result.stars,
      passed: result.passed,
      points: result.points,
      seconds: result.seconds,
      badges: newBadges,
      correct: result.correct,
      total: result.total,
    });
    setShowReview(false);
    setScreen("result");
  };

  const retry = () => {
    setScreen("intro");
  };


  /* ----------------------------- الواجهة ----------------------------- */

  if (screen === "levels" && track && trackInfo) {
    const list = CHALLENGE_LEVELS[track];
    return (
      <div className="page challenge-page">
        <div className="ch-top">
          <button type="button" className="ghost-button" onClick={openHub}>
            <Icon name="arrow-right" size={16} /> التحديات
          </button>
          <span className="ch-eyebrow"><Icon name={TRACK_ICON[track]} size={14} /> {trackInfo.short}</span>
        </div>

        <div className="ch-track-hero">
          <h2>{trackInfo.title}</h2>
          <p>{trackInfo.description}</p>
          <div className="ch-track-stats">
            <div><strong>{stats[track].completed}/{stats[track].total}</strong><span>مستوى مكتمل</span></div>
            <div><strong>{stats[track].stars}</strong><span>نجمة</span></div>
            <div><strong>{stats[track].percent}٪</strong><span>التقدم</span></div>
          </div>
          <div className="ch-bar"><span style={{ width: `${stats[track].percent}%` }} /></div>
        </div>

        {state.active && state.active.track === track ? (
          <div className="ch-card ch-resume">
            <div>
              <span className="ch-eyebrow">محاولة غير مكتملة</span>
              <strong>المستوى {state.active.level} · سؤال {state.active.index + 1} من {state.active.questions.length}</strong>
              <small>محفوظة محليًا، ويمكنك إكمالها الآن.</small>
            </div>
            <button type="button" className="primary-button" onClick={resume}>استئناف</button>
          </div>
        ) : null}

        <div className="ch-levels">
          {list.map((item) => {
            const best = state.best[levelKey(track, item.number)];
            const unlocked = isLevelUnlocked(state, track, item.number);
            const passed = best ? best.score >= item.passScore : false;
            return (
              <button
                key={item.id}
                type="button"
                className={`ch-level${unlocked ? "" : " is-locked"}${passed ? " is-done" : ""}`}
                disabled={!unlocked}
                onClick={() => {
                  setLevelNumber(item.number);
                  setScreen("intro");
                  setError("");
                }}
              >
                <span className="ch-level-num">{unlocked ? item.number : <Icon name="lock" size={18} />}</span>
                <span className="ch-level-copy">
                  <strong>{item.title}</strong>
                  <small>{DIFFICULTY_LABEL[item.difficulty]} · {item.count} أسئلة · النجاح {item.passScore}٪</small>
                  <small className="ch-level-note">{unlocked ? item.objective : "يُفتح بعد اجتياز المستوى السابق"}</small>
                </span>
                <span className="ch-level-score">
                  {passed ? (
                    <>
                      <strong>{best?.score}٪</strong>
                      <span className="ch-stars" aria-label={`${best?.stars ?? 0} من ٣ نجوم`}>
                        {[1, 2, 3].map((star) => (
                          <Icon key={star} name="star" size={12} className={star <= (best?.stars ?? 0) ? "is-on" : ""} />
                        ))}
                      </span>
                    </>
                  ) : (
                    <span className="ch-level-cta">{unlocked ? "ابدأ" : "مقفل"}</span>
                  )}
                </span>
              </button>
            );
          })}
        </div>
        {error ? <p className="ch-note ch-note-error" role="alert">{error}</p> : null}
      </div>
    );
  }

  if (screen === "intro" && track && level) {
    return (
      <div className="page challenge-page">
        <div className="ch-top">
          <button type="button" className="ghost-button" onClick={() => setScreen("levels")}>
            <Icon name="arrow-right" size={16} /> المستويات
          </button>
          <span className="ch-eyebrow">{CHALLENGE_TRACKS.find((item) => item.id === track)?.short}</span>
        </div>
        <div className="ch-card ch-intro">
          <span className="ch-eyebrow">المستوى {level.number} من {CHALLENGE_LEVELS[track].length}</span>
          <h2>{level.title}</h2>
          <span className={`ch-chip ch-difficulty-${level.difficulty}`}>{DIFFICULTY_LABEL[level.difficulty]}</span>
          <p>{level.objective}</p>
          <dl className="ch-facts">
            <div><dt>عدد الأسئلة</dt><dd>{level.count}</dd></div>
            <div><dt>درجة النجاح</dt><dd>{level.passScore}٪</dd></div>
            <div><dt>المكافأة</dt><dd>{level.points} نقطة + حتى ٣ نجوم</dd></div>
            <div><dt>المدة المتوقعة</dt><dd>~{Math.max(3, Math.round((level.count * level.secondsPerQuestion) / 60))} دقائق</dd></div>
          </dl>
          <p className="ch-note">تُختار الأسئلة والخيارات عشوائيًا في كل محاولة، ولا تتغير درجة النجاح أثناء الاختبار.</p>
          {error ? <p className="ch-note ch-note-error" role="alert">{error}</p> : null}
          <div className="ch-actions">
            <button type="button" className="primary-button" disabled={loading} onClick={() => void start(level.number)}>
              <Icon name="play" size={16} /> {loading ? "جارٍ التجهيز…" : "ابدأ الاختبار"}
            </button>
            <button type="button" className="ghost-button" onClick={() => setScreen("levels")}>رجوع</button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "quiz" && attempt && question) {
    const total = attempt.questions.length;
    const percent = Math.round(((attempt.index + (feedback ? 1 : 0)) / total) * 100);
    const options = question.type === "order" ? question.words ?? [] : question.options;
    return (
      <div className="page challenge-page">
        <div className="ch-top">
          <button type="button" className="ghost-button" onClick={() => { persist({ ...state, active: attempt }); setScreen("levels"); }}>
            <Icon name="arrow-right" size={16} /> خروج
          </button>
          <span className="ch-eyebrow">سؤال {Math.min(total, attempt.index + 1)} من {total}</span>
        </div>

        <div className="ch-progress">
          <div className="ch-bar"><span style={{ width: `${percent}%` }} /></div>
          <small>{percent}٪ · {attempt.correct} إجابة صحيحة</small>
        </div>

        <div className="ch-card ch-question">
          <span className="ch-chip">{question.type === "truefalse" ? "صح أو خطأ" : question.type === "complete" ? "أكمل النص" : question.type === "write" ? "اكتب الإجابة" : question.type === "order" ? "ترتيب الكلمات" : question.type === "matching" ? "مطابقة" : "اختيار متعدد"}</span>
          <p className="ch-prompt">{question.prompt}</p>

          {question.type === "write" ? (
            <>
              <input
                className="input ch-write-input"
                dir="rtl"
                autoComplete="off"
                placeholder="اكتب الإجابة هنا…"
                value={typed}
                disabled={Boolean(feedback)}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && typed.trim()) answer(typed.trim());
                }}
              />
              {!feedback ? (
                <div className="ch-actions">
                  <button type="button" className="primary-button" disabled={!typed.trim()} onClick={() => answer(typed.trim())}>
                    تحقق من الإجابة
                  </button>
                </div>
              ) : null}
            </>
          ) : question.type === "order" ? (
            <>
              <div className="ch-order-answer" dir="rtl">
                {ordered.length ? ordered.map((item, index) => (
                  <button key={item.key} type="button" className="ch-word is-picked" onClick={() => setOrdered(ordered.filter((_, at) => at !== index))}>
                    {item.word}
                  </button>
                )) : <span className="ch-muted">اضغط الكلمات بالترتيب من اليمين إلى اليسار.</span>}
              </div>
              <div className="ch-order-pool" dir="rtl">
                {options.map((word, position) => ({ word, key: position })).filter((item) => !ordered.some((pick) => pick.key === item.key)).map((item) => (
                  <button key={item.key} type="button" className="ch-word" disabled={Boolean(feedback)} onClick={() => setOrdered([...ordered, item])}>{item.word}</button>
                ))}
              </div>
              {!feedback ? (
                <div className="ch-actions">
                  <button type="button" className="ghost-button" onClick={() => setOrdered([])}>مسح</button>
                  <button type="button" className="primary-button" disabled={ordered.length === 0} onClick={submitOrder}>تحقق من الترتيب</button>
                </div>
              ) : null}
            </>
          ) : (
            <div className={`ch-options${options.length === 2 ? " is-pair" : ""}`}>
              {options.map((option) => {
                const isChosen = feedback?.chosen === option;
                const isRight = feedback && option === question.answer;
                return (
                  <button
                    key={option}
                    type="button"
                    className={`ch-option${isRight ? " is-right" : ""}${isChosen && !isRight ? " is-wrong" : ""}`}
                    disabled={Boolean(feedback)}
                    onClick={() => answer(option)}
                  >
                    <span>{option}</span>
                    {isRight ? <Icon name="check" size={16} /> : null}
                  </button>
                );
              })}
            </div>
          )}

          {feedback ? (
            <div className={`ch-feedback${feedback.correct ? " is-right" : " is-wrong"}`} role="status">
              <strong>{feedback.correct ? "إجابة صحيحة ✓" : `إجابة خاطئة — الصحيح: ${question.answer}`}</strong>
              <p>{question.explanation}</p>
              <small>{question.reference}</small>
              <button type="button" className="primary-button" onClick={next}>
                {attempt.index >= total ? "عرض النتيجة" : "السؤال التالي"}
              </button>
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  if (screen === "result" && last) {
    return (
      <div className="page challenge-page">
        <div className="ch-top">
          <button type="button" className="ghost-button" onClick={openHub}>
            <Icon name="arrow-right" size={16} /> التحديات
          </button>
          <span className="ch-eyebrow">نتيجة المستوى</span>
        </div>
        <div className={`ch-card ch-result${last.passed ? " is-pass" : " is-fail"}`}>
          <strong>{last.score}٪</strong>
          <span>{last.passed ? "اجتزت المستوى" : `لم تجتز — درجة النجاح ${level?.passScore ?? 0}٪`}</span>
          <div className="ch-stars is-large">
            {[1, 2, 3].map((star) => (
              <Icon key={star} name="star" size={22} className={star <= last.stars ? "is-on" : ""} />
            ))}
          </div>
          <div className="ch-grid-4">
            <div><strong>{last.correct}</strong><span>صحيحة</span></div>
            <div><strong>{last.total - last.correct}</strong><span>خاطئة</span></div>
            <div><strong>+{last.points}</strong><span>نقطة</span></div>
            <div><strong>{secondsText(last.seconds)}</strong><span>المدة</span></div>
          </div>
          {last.badges.length ? (
            <p className="ch-note">شارات جديدة: {last.badges.map((badge) => BADGES[badge].title).join("، ")}</p>
          ) : null}
          <div className="ch-actions">
            <button type="button" className="primary-button" onClick={() => setShowReview((value) => !value)}>
              {showReview ? "إخفاء الإجابات" : "مراجعة الإجابات"}
            </button>
            <button type="button" className="ghost-button" onClick={retry}>إعادة المحاولة</button>
            <button type="button" className="ghost-button" onClick={() => setScreen("levels")}>المستويات</button>
          </div>
        </div>

        {showReview && review ? (
          <div className="ch-card">
            <h3>مراجعة الإجابات</h3>
            <ol className="ch-review">
              {review.questions.map((item, index) => {
                const saved = review.answers[index];
                return (
                  <li key={item.id} className={saved?.correct ? "is-right" : "is-wrong"}>
                    <strong>{index + 1}. {item.prompt.split("\n")[0]}</strong>
                    <span>إجابتك: {saved?.chosen || "لم تُجب"}</span>
                    <span>الصحيح: {item.answer}</span>
                    <small>{item.explanation} — {item.reference}</small>
                  </li>
                );
              })}
            </ol>
          </div>
        ) : null}
      </div>
    );
  }

  /* --------------------------- الرئيسية --------------------------- */
  const leaderboard = leaderboardOf(state, account.fullName || account.username || "حسابي");
  return (
    <div className="page challenge-page">
      <div className="ch-hero">
        <span className="ch-eyebrow"><Icon name="sparkles" size={14} /> تحديات ثمار</span>
        <h2>التحديات والاختبارات</h2>
        <p>مسار واحد: تحديات القرآن الكريم بمستوياتها وأسئلتها الموثّقة ومكافآتها.</p>
        <div className="ch-hero-stats">
          <div><strong>{state.points}</strong><span>نقطة</span></div>
          <div><strong>{state.stars}</strong><span>نجمة</span></div>
          <div><strong>{badgesCount}</strong><span>شارة</span></div>
          <div><strong>{state.streak}</strong><span>يوم التزام</span></div>
        </div>
        {state.active ? (
          <div className="ch-resume ch-resume-hero">
            <span>لديك محاولة غير مكتملة في {CHALLENGE_TRACKS.find((item) => item.id === state.active?.track)?.short} — المستوى {state.active.level}.</span>
            <button type="button" className="primary-button" onClick={resume}>استئناف</button>
          </div>
        ) : null}
      </div>

      <div className="ch-tracks">
        {CHALLENGE_TRACKS.map((item) => {
          const info = stats[item.id];
          return (
            <button key={item.id} type="button" className={`ch-track ch-track-${item.id}`} onClick={() => openTrack(item.id)}>
              <span className="ch-track-icon"><Icon name={TRACK_ICON[item.id]} size={26} /></span>
              <span className="ch-track-copy">
                <strong>{item.title}</strong>
                <small>{item.description}</small>
                <span className="ch-track-meta">
                  <span>المستوى {info.current} من {info.total}</span>
                  <span>{info.completed} مكتمل</span>
                  <span>{info.stars}/{info.maxStars} نجمة</span>
                </span>
                <span className="ch-bar"><span style={{ width: `${info.percent}%` }} /></span>
              </span>
              <span className="ch-track-go"><Icon name="arrow-left" size={20} /></span>
            </button>
          );
        })}
      </div>

      <div className="ch-card">
        <div className="ch-card-head">
          <h3>الأوسمة والإنجازات</h3>
          <button type="button" className="ghost-button" onClick={() => setBadgesOpen((value) => !value)}>
            {badgesOpen ? "إخفاء" : `عرض ${badgesCount}/${Object.keys(BADGES).length}`}
          </button>
        </div>
        {badgesOpen ? (
          <ul className="ch-badges">
            {Object.entries(BADGES).map(([id, badge]) => {
              const owned = state.badges.includes(id as BadgeId);
              return (
                <li key={id} className={owned ? "is-owned" : ""}>
                  <Icon name={owned ? "check" : "lock"} size={14} />
                  <div><strong>{badge.title}</strong><small>{badge.description}</small></div>
                </li>
              );
            })}
          </ul>
        ) : null}
        <div className="ch-badge-row">
          {state.badges.length ? state.badges.slice(0, 5).map((badge) => (
            <span key={badge} className="ch-badge-chip"><Icon name="star" size={12} /> {BADGES[badge].title}</span>
          )) : <span className="ch-muted">لم تحصل على شارة بعد — أكمل أول تحدي.</span>}
        </div>
      </div>

      <div className="ch-card">
        <div className="ch-card-head">
          <h3>لوحة الصدارة</h3>
          <button type="button" className="ghost-button" onClick={() => setBoardOpen((value) => !value)}>
            {boardOpen ? "إخفاء" : "عرض"}
          </button>
        </div>
        {boardOpen ? (
          <>
            <ul className="ch-board">
              {leaderboard.map((row, index) => (
                <li key={row.name} className={row.me ? "is-me" : ""}>
                  <span className="ch-rank">{index + 1}</span>
                  <div><strong>{row.name}</strong><small>{row.badges} شارة</small></div>
                  <strong>{row.points}</strong>
                </li>
              ))}
            </ul>
            <p className="ch-note">لوحة الصدارة على هذا الجهاز فقط الآن. الترتيب بين الحسابات يحتاج تحققًا من الخادم ولم يُفعَّل بعد.</p>
          </>
        ) : null}
      </div>

      <div className="ch-card">
        <div className="ch-card-head">
          <h3>سجل المحاولات</h3>
          <span className="ch-muted">{state.history.length} محاولة{state.pending ? ` · ${state.pending} محفوظة محليًا` : ""}</span>
        </div>
        {state.history.length === 0 ? (
          <p className="ch-muted">لم تُكمل مستوى بعد — ابدأ من بطاقة مسار.</p>
        ) : (
          <ul className="ch-history">
            {state.history.slice(0, 6).map((item) => (
              <li key={`${item.at}-${item.track}-${item.level}`}>
                <span>{CHALLENGE_TRACKS.find((entry) => entry.id === item.track)?.short} · المستوى {item.level}</span>
                <strong className={item.passed ? "is-pass" : "is-fail"}>{item.score}٪</strong>
                <small>{dayText(item.at)} · {item.stars} نجوم · +{item.points}</small>
              </li>
            ))}
          </ul>
        )}
      </div>

    </div>
  );
}
