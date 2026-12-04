import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import { isGuestAccount, type Account } from "../../lib/auth";
import {
  ARENA_AVATARS,
  avatarGlyph,
  loadArenaGuest,
  restoreArenaGuest,
  ensureArenaGuest,
  saveArenaGuest,
  isArenaGuestValid,
  type ArenaGuestProfile,
} from "../../lib/arenaGuest";
import { Icon } from "./ui";
import { surahs as SURAH_LIST } from "../../data/surahs";
import { juzRangeLabel } from "../../data/juzSurahs";
import {
  ARENA_CATEGORIES,
  ARENA_COUNTS,
  ARENA_DIFFICULTY,
  ARENA_TIMERS,
  DEFAULT_CONFIG,
  buildArenaQuestions,
  categoryTitle,
  difficultyTitle,
  effectiveTimer,
  formatMs,
  inviteLink,
  loadArenaStore,
  makeArenaCode,
  normalizeConfig,
  saveArenaResult,
  scoreFor,
  type ArenaConfig,
  type ArenaQuestion,
  type ArenaRoomState,
} from "../../lib/arena";
import { arenaApi, arenaErrorText, arenaProgress, arenaReview, type ArenaReview } from "../../lib/arenaApi";
import {
  LocalArenaHost,
  createLocalHost,
  joinLocalHost,
  type LocalLink,
  type LocalSnapshot,
} from "../../lib/arenaNet";

type Screen =
  | "hub"
  | "lobby"
  | "match"
  | "results"
  | "localSetup"
  | "localPlay"
  | "localResults"
  | "wifiSetup"
  | "wifiLobby"
  | "wifiMatch"
  | "wifiResult";

type Panel = "private" | "join" | "config" | "identity" | "publicConfig" | null;
type OnlineAction = "public" | "private" | "join" | null;

type ModelPlayer = {
  id: string;
  name: string;
  ready: boolean;
  score: number;
  correct: number;
  wrong: number;
  unanswered: number;
  avgMs: number;
  avatar?: string;
  isHost: boolean;
  connected: boolean;
};

type ModelQuestion = Omit<ArenaQuestion, "answer" | "explanation" | "reference"> & {
  answer?: string;
  explanation?: string;
  reference?: string;
};

type MatchModel = {
  code: string;
  mode: "public" | "private" | "local";
  status: "waiting" | "playing" | "finished" | "cancelled";
  config: ArenaConfig;
  index: number;
  total: number;
  players: ModelPlayer[];
  question: ModelQuestion | null;
  revealed: boolean;
  remaining: number;
  results: Array<{ id: string; name: string; avatar?: string; choice: string; correct: boolean; points: number; elapsedMs: number; answered: boolean }>;
  ranking: ModelPlayer[];
  isHost: boolean;
};

const CATEGORY_TITLE: Record<string, string> = {
  quran: "القرآن",
  tuhfa: "التحفة",
  islamic: "إسلاميات",
};

function useQr(text: string): string {
  const [src, setSrc] = useState("");
  useEffect(() => {
    let alive = true;
    if (!text) {
      setSrc("");
      return;
    }
    QRCode.toDataURL(text, { margin: 1, width: 220, errorCorrectionLevel: "L" })
      .then((url) => {
        if (alive) setSrc(url);
      })
      .catch(() => {
        if (alive) setSrc("");
      });
    return () => {
      alive = false;
    };
  }, [text]);
  return src;
}

function ArenaAvatar({ avatar, name }: { avatar?: string; name: string }) {
  return (
    <span className="arena-avatar" title={name} aria-label={`أفاتار ${name}`}>
      {avatarGlyph(avatar)}
    </span>
  );
}

function AvatarPicker({ value, onChange }: { value: string; onChange: (id: string) => void }) {
  return (
    <div className="arena-avatar-picker" role="radiogroup" aria-label="اختر أفاتار">
      {ARENA_AVATARS.map((item) => (
        <button
          key={item.id}
          type="button"
          role="radio"
          aria-checked={value === item.id}
          className={`arena-avatar-choice ${value === item.id ? "on" : ""}`}
          title={item.label}
          onClick={() => onChange(item.id)}
        >
          <span aria-hidden="true">{item.glyph}</span>
          <small>{item.label}</small>
        </button>
      ))}
    </div>
  );
}

function GuestIdentityForm({
  name,
  avatar,
  busy,
  target,
  onName,
  onAvatar,
  onSubmit,
  onCancel,
}: {
  name: string;
  avatar: string;
  busy: boolean;
  target: OnlineAction;
  onName: (value: string) => void;
  onAvatar: (value: string) => void;
  onSubmit: () => void;
  onCancel: () => void;
}) {
  const title = target === "join" ? "هويتك للانضمام" : target === "private" ? "هويتك في الغرفة الخاصة" : "هويتك في المباراة العامة";
  return (
    <div className="arena-sheet" role="dialog" aria-modal="true">
      <div className="arena-sheet-card">
        <div className="arena-sheet-head">
          <h3>{title}</h3>
          <button type="button" className="ghost-button" onClick={onCancel}><Icon name="x" size={16} /></button>
        </div>
        <p className="muted">لا حاجة إلى تسجيل. اسمك وأفاتارك يظهران للاعبين في هذه المباراة فقط.</p>
        <label className="arena-field">
          <span className="arena-field-label">الاسم الظاهر</span>
          <input
            value={name}
            maxLength={24}
            minLength={2}
            placeholder="اسمك في التحدي"
            onChange={(event) => onName(event.target.value)}
          />
        </label>
        <span className="arena-field-label">الأفاتار</span>
        <AvatarPicker value={avatar} onChange={onAvatar} />
        <button
          type="button"
          className="arena-primary"
          disabled={busy || name.trim().length < 2}
          onClick={onSubmit}
        >
          {busy ? "جارٍ تجهيز الهوية…" : "متابعة بدون تسجيل"}
        </button>
      </div>
    </div>
  );
}

function SurahMultiPicker({ selected, onChange }: { selected: number[]; onChange: (ids: number[]) => void }) {
  const [query, setQuery] = useState("");
  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return SURAH_LIST;
    return SURAH_LIST.filter((s) => s.name.includes(q) || String(s.n).includes(q));
  }, [query]);
  const toggle = (n: number) => {
    if (selected.includes(n)) onChange(selected.filter((x) => x !== n));
    else onChange([...selected, n].sort((a, b) => a - b));
  };
  return (
    <div className="arena-scope-picker">
      <input
        type="text"
        className="arena-input"
        placeholder="ابحث عن سورة بالاسم أو الرقم"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="arena-scope-chips">
        {filtered.map((s) => (
          <button
            key={s.n}
            type="button"
            className={`arena-chip ${selected.includes(s.n) ? "on" : ""}`}
            onClick={() => toggle(s.n)}
          >
            {s.n}. {s.name}
          </button>
        ))}
      </div>
      <p className="muted">المحدد: {selected.length} سورة</p>
    </div>
  );
}

function JuzMultiPicker({ selected, onChange }: { selected: number[]; onChange: (ids: number[]) => void }) {
  const toggle = (n: number) => {
    if (selected.includes(n)) onChange(selected.filter((x) => x !== n));
    else onChange([...selected, n].sort((a, b) => a - b));
  };
  return (
    <div className="arena-scope-picker">
      <div className="arena-scope-grid">
        {Array.from({ length: 30 }, (_, i) => i + 1).map((j) => (
          <button
            key={j}
            type="button"
            className={`arena-scope-juz ${selected.includes(j) ? "on" : ""}`}
            onClick={() => toggle(j)}
          >
            <strong>{j}</strong>
            <small>{juzRangeLabel(j)}</small>
          </button>
        ))}
      </div>
      <p className="muted">المحدد: {selected.length} جزء</p>
    </div>
  );
}

function ConfigEditor({
  value,
  onChange,
  showCapacity = true,
}: {
  value: ArenaConfig;
  onChange: (next: ArenaConfig) => void;
  showCapacity?: boolean;
}) {
  const toggleCategory = (id: ArenaConfig["categories"][number]) => {
    const exists = value.categories.includes(id);
    const next = exists ? value.categories.filter((item) => item !== id) : [...value.categories, id];
    if (!next.length) return;
    onChange({ ...value, categories: next });
  };
  return (
    <div className="arena-config">
      <div className="arena-field">
        <span className="arena-field-label">الفئات</span>
        <div className="arena-chips">
          {ARENA_CATEGORIES.map((category) => (
            <button
              key={category.id}
              type="button"
              className={`arena-chip ${value.categories.includes(category.id) ? "on" : ""}`}
              onClick={() => toggleCategory(category.id)}
            >
              <Icon name={category.icon} size={14} /> {category.title}
            </button>
          ))}
        </div>
      </div>

      {value.categories.includes("quran") && (
        <div className="arena-field">
          <span className="arena-field-label">نطاق القرآن</span>
          <select
            className="arena-select"
            value={value.quranScope?.kind ?? "all"}
            onChange={(e) => {
              const kind = e.target.value as "all" | "surah" | "juz";
              if (kind === "all") onChange({ ...value, quranScope: { kind: "all" } });
              else if (kind === "surah") onChange({ ...value, quranScope: { kind: "surah", surahs: [1] } });
              else onChange({ ...value, quranScope: { kind: "juz", juzs: [1] } });
            }}
          >
            <option value="all">القرآن كاملاً</option>
            <option value="surah">سور محددة (اختيار متعدد + بحث)</option>
            <option value="juz">أجزاء محددة (اختيار متعدد)</option>
          </select>
          {value.quranScope?.kind === "surah" && (
            <SurahMultiPicker
              selected={value.quranScope.surahs ?? []}
              onChange={(surahs) => onChange({ ...value, quranScope: { kind: "surah", surahs: surahs.length ? surahs : [1] } })}
            />
          )}
          {value.quranScope?.kind === "juz" && (
            <JuzMultiPicker
              selected={value.quranScope.juzs ?? []}
              onChange={(juzs) => onChange({ ...value, quranScope: { kind: "juz", juzs: juzs.length ? juzs : [1] } })}
            />
          )}
        </div>
      )}

      <div className="arena-field">
        <span className="arena-field-label">الصعوبة</span>
        <div className="arena-segments">
          {ARENA_DIFFICULTY.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`arena-segment ${value.difficulty === item.id ? "on" : ""}`}
              title={item.hint}
              onClick={() => onChange({ ...value, difficulty: item.id })}
            >
              {item.title}
            </button>
          ))}
        </div>
      </div>

      <div className="arena-two">
        <label className="arena-field">
          <span className="arena-field-label">عدد الأسئلة</span>
          <select
            value={value.count}
            onChange={(event) => onChange({ ...value, count: Number(event.target.value) })}
          >
            {ARENA_COUNTS.map((count) => (
              <option key={count} value={count}>{count} أسئلة</option>
            ))}
          </select>
        </label>
        <label className="arena-field">
          <span className="arena-field-label">وقت السؤال</span>
          <select
            value={value.timer}
            onChange={(event) => onChange({ ...value, timer: Number(event.target.value) as ArenaConfig["timer"] })}
          >
            {ARENA_TIMERS.map((seconds) => (
              <option key={seconds} value={seconds}>{seconds} ثانية</option>
            ))}
          </select>
        </label>
      </div>

      {showCapacity && (
        <label className="arena-field">
          <span className="arena-field-label">الحد الأقصى للاعبين: {value.capacity}</span>
          <input
            type="range"
            min={2}
            max={10}
            value={value.capacity}
            onChange={(event) => onChange({ ...value, capacity: Number(event.target.value) })}
          />
        </label>
      )}

      <label className="arena-switch">
        <input
          type="checkbox"
          checked={value.special}
          onChange={(event) => onChange({ ...value, special: event.target.checked })}
        />
        <span>جولات سريعة إضافية (وقت أقل ومكافأة ×١٫٥)</span>
      </label>
    </div>
  );
}

function TimerRing({ remaining, total }: { remaining: number; total: number }) {
  const safeTotal = Math.max(1, total);
  const ratio = Math.max(0, Math.min(1, remaining / safeTotal));
  const radius = 26;
  const circumference = 2 * Math.PI * radius;
  const urgent = remaining <= 5;
  return (
    <div className={`arena-timer ${urgent ? "urgent" : ""}`} aria-label={`الوقت المتبقي ${remaining} ثانية`}>
      <svg viewBox="0 0 64 64" width="64" height="64">
        <circle cx="32" cy="32" r={radius} className="arena-timer-track" />
        <circle
          cx="32"
          cy="32"
          r={radius}
          className="arena-timer-bar"
          strokeDasharray={circumference}
          strokeDashoffset={circumference * (1 - ratio)}
          transform="rotate(-90 32 32)"
        />
      </svg>
      <strong>{remaining}</strong>
    </div>
  );
}

function QuestionBody({
  question,
  resetKey,
  disabled,
  revealed,
  correctAnswer,
  onAnswer,
}: {
  question: ModelQuestion;
  resetKey: string;
  disabled: boolean;
  revealed: boolean;
  correctAnswer?: string;
  onAnswer: (choice: string, elapsedMs: number) => void;
}) {
  const [sent, setSent] = useState<string | null>(null);
  const [picked, setPicked] = useState<number[]>([]);
  const startRef = useRef(Date.now());

  useEffect(() => {
    setSent(null);
    setPicked([]);
    startRef.current = Date.now();
  }, [resetKey]);

  const words = useMemo(() => (question.words ?? []).map((word, index) => ({ word, key: index })), [question.words]);
  const submitted = sent !== null;
  const locked = disabled || submitted;

  const submit = (choice: string) => {
    if (locked || !choice) return;
    setSent(choice);
    onAnswer(choice, Math.max(0, Date.now() - startRef.current));
  };

  if (question.type === "order" && words.length) {
    const assembled = picked.map((index) => words[index]?.word).filter(Boolean).join(" ");
    return (
      <div className="arena-answer">
        <div className="arena-order-box" dir="rtl">
          {picked.length ? (
            picked.map((index, position) => (
              <button
                key={`${words[index].key}-${position}`}
                type="button"
                className="arena-word picked"
                disabled={locked}
                onClick={() => setPicked((prev) => prev.filter((_, item) => item !== position))}
              >
                {words[index].word}
              </button>
            ))
          ) : (
            <span className="muted">اضغط الكلمات بالترتيب…</span>
          )}
        </div>
        <div className="arena-word-bank">
          {words.map((item, index) =>
            picked.includes(index) ? null : (
              <button
                key={item.key}
                type="button"
                className="arena-word"
                disabled={locked}
                onClick={() => setPicked((prev) => [...prev, index])}
              >
                {item.word}
              </button>
            ),
          )}
        </div>
        <button
          type="button"
          className="arena-primary"
          disabled={locked || picked.length !== words.length}
          onClick={() => submit(assembled)}
        >
          {sent ? "تم إرسال الترتيب" : "إرسال الترتيب"}
        </button>
        {revealed && correctAnswer && (
          <p className={`arena-answer-note ${sent === correctAnswer ? "ok" : "bad"}`}>
            الصحيح: {correctAnswer}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="arena-answer">
      {(question.options ?? []).map((option) => {
        const isCorrect = revealed && correctAnswer === option;
        const isWrongPick = revealed && sent === option && correctAnswer !== option;
        return (
          <button
            key={option}
            type="button"
            className={`arena-option ${sent === option && !revealed ? "picked" : ""} ${isCorrect ? "correct" : ""} ${isWrongPick ? "wrong" : ""}`}
            disabled={locked}
            onClick={() => submit(option)}
          >
            <span>{option}</span>
            {isCorrect && <Icon name="check" size={16} />}
            {sent === option && !revealed && <span className="arena-option-dot" />}
          </button>
        );
      })}
      {revealed && correctAnswer && (
        <p className={`arena-answer-note ${sent === correctAnswer ? "ok" : "bad"}`}>
          {sent === correctAnswer ? "إجابة صحيحة ✓" : sent ? "إجابة خاطئة" : "لم تُجب"}
        </p>
      )}
    </div>
  );
}

function MatchView({
  model,
  meId,
  answeredIds,
  onAnswer,
  onLeave,
  error,
  busy,
}: {
  model: MatchModel;
  meId: string;
  answeredIds: string[];
  onAnswer: (choice: string, elapsedMs: number) => void;
  onLeave: () => void;
  error: string;
  busy: boolean;
}) {
  const question = model.question;
  const me = model.players.find((player) => player.id === meId);
  const myResult = model.results.find((row) => row.id === meId);
  const sorted = [...model.players].sort(
    (a, b) => b.score - a.score || b.correct - a.correct || a.avgMs - b.avgMs,
  );
  const total = effectiveTimer(question, model.config.timer);

  return (
    <div className="page arena-page">
      <div className="arena-match-top">
        <button type="button" className="ghost-button" onClick={onLeave}>
          <Icon name="arrow-right" size={16} /> خروج
        </button>
        <span className="arena-live-dot" /> <span className="arena-live-label">مباشر</span>
        <span className="arena-round">جولة {model.index + 1} / {model.total}</span>
      </div>
      <div className="arena-match-meta">
        <span className="arena-pill">{question ? categoryTitle(question.category as never) : "تحدي"}</span>
        <span className="arena-pill">{difficultyTitle(model.config.difficulty)}</span>
        {question?.special && <span className="arena-pill special">جولة سريعة ×١٫٥</span>}
        <span className="arena-pill">{model.players.length} لاعبين</span>
      </div>

      {model.revealed ? (
        <div className="arena-question-card revealed">
          <div className="arena-q-head">
            <span className="arena-q-index">سؤال {model.index + 1}</span>
            <span className="arena-q-type">{question?.type === "order" ? "ترتيب" : question?.type === "truefalse" ? "صح/خطأ" : question?.type === "complete" ? "إكمال" : "اختيار"}</span>
          </div>
          <p className="arena-prompt">{question?.prompt}</p>
          {question && (
            <QuestionBody
              question={question}
              resetKey={`${model.code}-${model.index}-${question.id}`}
              disabled
              revealed
              correctAnswer={question.answer}
              onAnswer={() => undefined}
            />
          )}
          <div className="arena-correct">
            <strong>الإجابة الصحيحة: {question?.answer}</strong>
            {question?.explanation && <p>{question.explanation}</p>}
            {question?.reference && <p className="muted">{question.reference}</p>}
          </div>
          <div className="arena-round-results">
            {model.results.map((row) => (
              <div key={row.id} className={`arena-result-chip ${row.correct ? "ok" : row.answered ? "bad" : "skip"}`}>
                <span>{row.name}{row.id === meId ? " (أنت)" : ""}</span>
                <strong>{row.correct ? `+${row.points}` : row.answered ? "٠" : "لم يجب"}</strong>
              </div>
            ))}
          </div>
          <p className="arena-next-hint">السؤال التالي بعد لحظات…</p>
        </div>
      ) : (
        <div className="arena-question-card">
          <div className="arena-q-head">
            <div>
              <span className="arena-q-index">سؤال {model.index + 1} من {model.total}</span>
              <span className="arena-q-type">{question?.type === "order" ? "رتّب الكلمات" : question?.type === "truefalse" ? "صح أو خطأ" : question?.type === "complete" ? "أكمل" : "اختر الإجابة"}</span>
            </div>
            <TimerRing remaining={model.remaining} total={total} />
          </div>
          <p className="arena-prompt">{question?.prompt}</p>
          {question && (
            <QuestionBody
              question={question}
              resetKey={`${model.code}-${model.index}-${question.id}`}
              disabled={busy}
              revealed={false}
              onAnswer={onAnswer}
            />
          )}
          <p className="arena-wait-note">
            {myResult ? "أجبت — بانتظار بقية اللاعبين…" : "اختر إجابتك قبل انتهاء الوقت"}
          </p>
        </div>
      )}

      {error && <p className="arena-error">{error}</p>}

      <div className="arena-scoreboard">
        <div className="arena-score-head">
          <span>الترتيب المباشر</span>
          <span>{me ? `${me.score} نقطة` : ""}</span>
        </div>
        {sorted.map((player, index) => (
          <div key={player.id} className={`arena-score-row ${player.id === meId ? "me" : ""}`}>
            <span className={`arena-rank rank-${index + 1}`}>{index + 1}</span>
            <ArenaAvatar avatar={player.avatar} name={player.name} />
            <span className="arena-score-name">
              {player.name}
              {player.isHost && <em className="arena-host-tag">مضيف</em>}
            </span>
            <span className="arena-score-pts">{player.score}</span>
            <span className="arena-score-status">
              {answeredIds.includes(player.id) ? <Icon name="check" size={14} /> : player.connected === false ? "منقطع" : ""}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ReviewList({ review }: { review: ArenaReview | null }) {
  if (!review) return <p className="arena-note">جارٍ تحميل المراجعة…</p>;
  return (
    <div className="arena-review-list">
      {review.questions.map((row) => (
        <div key={row.index} className="arena-review-row">
          <span className="arena-q-index">سؤال {row.index + 1}</span>
          <p className="arena-prompt">{row.prompt}</p>
          <div className={`arena-answer-note ${row.correct ? "ok" : "bad"}`}>
            إجابتك: {row.myChoice ?? "لم تجب"} · الصحيح: {row.answer}
          </div>
          {row.explanation && <p className="muted">{row.explanation}</p>}
          {row.reference && <p className="muted">{row.reference}</p>}
        </div>
      ))}
    </div>
  );
}

function ResultsBoard({
  config,
  rows,
  meId,
  onHome,
  onAgain,
  onReview,
  modeLabel,
}: {
  config: ArenaConfig;
  rows: ModelPlayer[];
  meId: string;
  onHome: () => void;
  onAgain: () => void;
  onReview?: () => void;
  modeLabel: string;
}) {
  const ranking = [...rows].sort((a, b) => b.score - a.score || b.correct - a.correct || a.avgMs - b.avgMs);
  const winner = ranking[0];
  const me = ranking.find((player) => player.id === meId);
  return (
    <div className="page arena-page">
      <div className="arena-result-hero">
        <span className="arena-eyebrow">{modeLabel}</span>
        <div className="arena-trophy">
          <Icon name="trophy" size={42} />
        </div>
        <h2>الفائز: {winner?.name ?? "—"}</h2>
        <p>{winner ? `${winner.score} نقطة · ${winner.correct} إجابة صحيحة` : ""}</p>
        {me && <p className="arena-my-rank">ترتيبك {ranking.indexOf(me) + 1} من {ranking.length}</p>}
      </div>
      <div className="arena-ranking-card">
        {ranking.map((player, index) => (
          <div key={player.id} className={`arena-rank-row rank-${index + 1} ${player.id === meId ? "me" : ""}`}>
            <span className="arena-medal">{index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : index + 1}</span>
            <ArenaAvatar avatar={player.avatar} name={player.name} />
            <div className="arena-rank-info">
              <strong>{player.name}{player.id === meId ? " (أنت)" : ""}</strong>
              <span>{player.correct} صحيحة · {player.wrong} خاطئة · {player.unanswered} بلا إجابة · {formatMs(player.avgMs)} متوسط</span>
            </div>
            <strong className="arena-rank-score">{player.score}</strong>
          </div>
        ))}
      </div>
      <div className="arena-summary-chips">
        <span>{config.categories.map((id) => CATEGORY_TITLE[id] ?? id).join(" + ")}</span>
        <span>{difficultyTitle(config.difficulty)}</span>
        <span>{config.timer} ثانية</span>
      </div>
      <div className="arena-actions">
        <button type="button" className="arena-primary" onClick={onAgain}>
          <Icon name="refresh" size={16} /> تحدي جديد
        </button>
        <button type="button" className="ghost-button arena-wide" onClick={onHome}>
          <Icon name="home" size={16} /> عودة إلى التحديات
        </button>
        {onReview && (
          <button type="button" className="ghost-button arena-wide" onClick={onReview}>
            <Icon name="eye" size={16} /> مراجعة الأسئلة
          </button>
        )}
      </div>
    </div>
  );
}

export default function ChallengeArena({ account }: { account: Account }) {
  const [screen, setScreen] = useState<Screen>("hub");
  const [panel, setPanel] = useState<Panel>(null);
  const [config, setConfig] = useState<ArenaConfig>({ ...DEFAULT_CONFIG });
  const [localConfig, setLocalConfig] = useState<ArenaConfig>({ ...DEFAULT_CONFIG, capacity: 4 });
  const [room, setRoom] = useState<ArenaRoomState | null>(null);
  const [joinCode, setJoinCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now());
  const guestMode = isGuestAccount(account);
  const [guest, setGuest] = useState<ArenaGuestProfile | null>(() => (guestMode ? loadArenaGuest() : null));

  /* استعادة هوية الضيف تلقائيًا عند العودة من الخلفية أو إعادة فتح التطبيق. */
  useEffect(() => {
    if (!guestMode) return;
    const restore = () => {
      const next = restoreArenaGuest();
      if (next) setGuest(next);
    };
    restore();
    document.addEventListener("visibilitychange", restore);
    window.addEventListener("focus", restore);
    window.addEventListener("pageshow", restore);
    return () => {
      document.removeEventListener("visibilitychange", restore);
      window.removeEventListener("focus", restore);
      window.removeEventListener("pageshow", restore);
    };
  }, [guestMode]);
  const displayName = guestMode ? guest?.name ?? account.fullName : account.fullName;
  /* سجل الضيف يبقى على معرّف الجهاز المحلي حتى بعد انتهاء رموز الخادم. */
  const ownerId = account.id;
  const [store, setStore] = useState(() => loadArenaStore(ownerId));
  const onlineTokenRef = useRef<string | null>(null);
  const [pendingAction, setPendingAction] = useState<OnlineAction>(null);
  const [identityName, setIdentityName] = useState(guest?.name ?? account.fullName);
  const [identityAvatar, setIdentityAvatar] = useState(guest?.avatar ?? "star");
  const [identityBusy, setIdentityBusy] = useState(false);
  const [lastRoomCode, setLastRoomCode] = useState(() => {
    try {
      return localStorage.getItem("thimar.arena.lastRoom.v1") ?? "";
    } catch {
      return "";
    }
  });
  const savedRef = useRef<Set<string>>(new Set());
  const offsetRef = useRef(0);
  const [onlineMode, setOnlineMode] = useState<"public" | "private">("public");
  const [answeredIds, setAnsweredIds] = useState<string[]>([]);
  const [review, setReview] = useState<ArenaReview | null>(null);
  const [reviewOpen, setReviewOpen] = useState(false);
  const [localReview, setLocalReview] = useState<Array<{ prompt: string; answer: string; explanation: string; reference: string; choices: string[]; correct: boolean[] }>>([]);
  const [localReviewOpen, setLocalReviewOpen] = useState(false);

  /* ---------- تحدي جهاز واحد ---------- */
  const [localNames, setLocalNames] = useState<string[]>([displayName, ""]);
  const [localAvatars, setLocalAvatars] = useState<string[]>([guest?.avatar ?? "star", "moon"]);
  const [localQuestions, setLocalQuestions] = useState<ArenaQuestion[]>([]);
  const [localIndex, setLocalIndex] = useState(0);
  const [localTurn, setLocalTurn] = useState(0);
  const [turnReady, setTurnReady] = useState(false);
  const [turnRemaining, setTurnRemaining] = useState(0);
  const [localAnswers, setLocalAnswers] = useState<Array<{ choice: string; ms: number } | null>>([]);
  const [localRevealed, setLocalRevealed] = useState(false);
  const [localScores, setLocalScores] = useState<number[]>([]);
  const [localCorrect, setLocalCorrect] = useState<number[]>([]);
  const [localWrong, setLocalWrong] = useState<number[]>([]);
  const [localUnanswered, setLocalUnanswered] = useState<number[]>([]);
  const [localTotalMs, setLocalTotalMs] = useState<number[]>([]);

  /* ---------- الشبكة المحلية ---------- */
  const [wifiRole, setWifiRole] = useState<"host" | "guest" | null>(null);
  const [wifiSnap, setWifiSnap] = useState<LocalSnapshot | null>(null);
  const [offerCode, setOfferCode] = useState("");
  const [answerCode, setAnswerCode] = useState("");
  const [guestAnswerInput, setGuestAnswerInput] = useState("");
  const [wifiBusy, setWifiBusy] = useState(false);
  const hostRef = useRef<LocalArenaHost | null>(null);
  const hostLinkRef = useRef<{ offer: string; accept: (answer: string) => Promise<LocalLink>; close: () => void } | null>(null);
  const guestLinkRef = useRef<LocalLink | null>(null);
  const guestIdRef = useRef("");

  const invite = room ? inviteLink(room.room.code) : "";
  const inviteQr = useQr(invite);
  const offerQr = useQr(offerCode);
  const answerQr = useQr(answerCode);

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    const refresh = () => setStore(loadArenaStore(ownerId));
    window.addEventListener("thimar:arena", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("thimar:arena", refresh);
    };
  }, [ownerId]);

  useEffect(() => {
    setStore(loadArenaStore(ownerId));
  }, [ownerId]);

  useEffect(() => {
    if (room) offsetRef.current = room.room.serverNow * 1000 - Date.now();
  }, [room?.room.serverNow]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const code = (params.get("arena") ?? "").trim().toUpperCase();
    if (code) {
      setJoinCode(code);
      setOnlineMode("private");
      setPanel("join");
    }
  }, []);

  const setErr = (value: unknown) => setError(arenaErrorText(value));
  const onlineRequestToken = guestMode ? onlineTokenRef.current ?? guest?.token ?? null : undefined;

  /* ------------------------- الأونلاين ------------------------- */

  const openGuestIdentity = (action: OnlineAction) => {
    setPendingAction(action);
    setIdentityName(guest?.name ?? account.fullName);
    setIdentityAvatar(guest?.avatar ?? "star");
    setError("");
    setPanel("identity");
  };

  const openOnline = (action: Exclude<OnlineAction, null>) => {
    if (guestMode) {
      let existing = restoreArenaGuest();
      if (!existing) {
        // إنشاء هوية ضيف تلقائيًا (بدون صفحة منفصلة) للمتابعة.
        const safeName = (displayName || "ضيف").trim().slice(0, 24) || "ضيف";
        void (async () => {
          try {
            const profile = await ensureArenaGuest(safeName, guest?.avatar ?? "star", guest, false);
            setGuest(profile);
            saveArenaGuest(profile);
            existing = profile;
            if (action === "public") {
              setConfig({ ...DEFAULT_CONFIG });
              setPanel("publicConfig");
            } else if (action === "private") {
              setConfig({ ...DEFAULT_CONFIG });
              setPanel("private");
            } else {
              setPanel("join");
            }
          } catch (reason) {
            setErr(reason);
          }
        })();
        return;
      }
      setGuest(existing);
      if (action === "public") {
        setConfig({ ...DEFAULT_CONFIG });
        setPanel("publicConfig");
        return;
      }
      if (action === "private") {
        setConfig({ ...DEFAULT_CONFIG });
        setPanel("private");
        return;
      }
      setPanel("join");
      return;
    }
    if (action === "public") {
      setConfig({ ...DEFAULT_CONFIG });
      setPanel("publicConfig");
    } else if (action === "private") {
      setConfig({ ...DEFAULT_CONFIG });
      setPanel("private");
    } else {
      setPanel("join");
    }
  };

  const finishGuestIdentity = async () => {
    setIdentityBusy(true);
    setError("");
    try {
      const profile = await ensureArenaGuest(identityName, identityAvatar, guest);
      setGuest(profile);
      saveArenaGuest(profile);
      const action = pendingAction;
      setPendingAction(null);
      setPanel(action === "private" ? "private" : null);
      if (action === "public") await createRoom("public", profile);
      if (action === "join") await joinRoom(profile);
    } catch (reason) {
      setErr(reason);
    } finally {
      setIdentityBusy(false);
    }
  };

  const createRoom = async (mode: "public" | "private", profileOverride?: ArenaGuestProfile | null) => {
    let profile = profileOverride ?? guest;
    if (guestMode) {
      if (!profile || !isArenaGuestValid(profile)) {
        try {
          const safeName = (profile?.name || identityName || displayName || "ضيف").trim().slice(0, 24) || "ضيف";
          profile = await ensureArenaGuest(safeName, identityAvatar || profile?.avatar || guest?.avatar || "star", profile ?? guest, false);
          if (!isArenaGuestValid(profile)) {
            profile = await ensureArenaGuest("ضيف", identityAvatar || profile?.avatar || "star", null, true);
          }
          setGuest(profile);
          saveArenaGuest(profile);
        } catch (reason) {
          setErr(reason);
          return;
        }
      }
      if (!profile) {
        openGuestIdentity(mode);
        return;
      }
    }
    const token = guestMode ? profile?.token ?? null : undefined;
    setBusy(true);
    setError("");
    try {
      const qPlayerId = guestMode ? profile?.id ?? guest?.id ?? account.id : account.id;
      const questions = await buildArenaQuestions(config, config.count, qPlayerId);
      const next = await arenaApi("create", {
        mode,
        name: profile?.name ?? displayName,
        avatar: profile?.avatar ?? "star",
        config: { ...config, questionCount: config.count } as any,
        questions,
        useBank: true,
      }, token);
      onlineTokenRef.current = token ?? null;
      try {
        localStorage.setItem("thimar.arena.lastRoom.v1", next.room.code);
        setLastRoomCode(next.room.code);
      } catch {
        /* ignore */
      }
      setOnlineMode(mode);
      setRoom(next);
      setScreen("lobby");
      setPanel(null);
    } catch (reason) {
      const code = reason instanceof Error ? (reason as any).code : undefined;
      if (guestMode && (code === "UNAUTHENTICATED" || String(reason).includes("UNAUTHENTICATED"))) {
        try {
          // أولاً: حاول استرجاع هوية ضيف سارية (بدون إنشاء جديدة)؛
          // أنشئ هوية جديدة فقط إذا كانت القديمة منتهية/غير قابلة للاسترجاع.
          let recovered: ArenaGuestProfile | null = restoreArenaGuest();
          if (!recovered) {
            const fallbackName = (guest?.name || identityName || displayName || "ضيف").trim().slice(0, 24);
            const safeName = fallbackName.length >= 2 ? fallbackName : "ضيف";
            recovered = await ensureArenaGuest(safeName, identityAvatar || guest?.avatar || "star", guest, false);
          }
          if (!recovered) {
            const safeName = "ضيف";
            recovered = await ensureArenaGuest(safeName, identityAvatar || guest?.avatar || "star", null, true);
          }
          setGuest(recovered);
          saveArenaGuest(recovered);
          const retryToken = recovered.token;
          onlineTokenRef.current = retryToken;
          const qPlayerId = recovered?.id ?? guest?.id ?? account.id;
          const retryQuestions = await buildArenaQuestions(config, config.count, qPlayerId);
          const next = await arenaApi("create", { mode, name: recovered.name, avatar: recovered.avatar, config: { ...config, questionCount: config.count } as any, questions: retryQuestions, useBank: true }, retryToken);
          onlineTokenRef.current = retryToken;
          try { localStorage.setItem("thimar.arena.lastRoom.v1", next.room.code); setLastRoomCode(next.room.code); } catch { /* ignore */ }
          setOnlineMode(mode);
          setRoom(next);
          setScreen("lobby");
          setPanel(null);
          setBusy(false);
          return;
        } catch (retryReason) {
          setErr(retryReason);
        }
      }
      setErr(reason);
    } finally {
      setBusy(false);
    }
  };

  const joinRoom = async (profileOverride?: ArenaGuestProfile) => {
    const code = joinCode.trim().toUpperCase();
    if (!code) {
      setError("أدخل رمز الغرفة.");
      return;
    }
    let profile = profileOverride ?? guest;
    if (guestMode) {
      if (!profile || !isArenaGuestValid(profile)) {
        try {
          const safeName = (profile?.name || identityName || displayName || "ضيف").trim().slice(0, 24) || "ضيف";
          profile = await ensureArenaGuest(safeName, identityAvatar || profile?.avatar || guest?.avatar || "star", profile ?? guest, false);
          if (!isArenaGuestValid(profile)) {
            profile = await ensureArenaGuest("ضيف", identityAvatar || profile?.avatar || "star", null, true);
          }
          setGuest(profile);
          saveArenaGuest(profile);
        } catch (reason) {
          setErr(reason);
          return;
        }
      }
      if (!profile) {
        openGuestIdentity("join");
        return;
      }
    }
    const token = guestMode ? profile?.token ?? null : undefined;
    setBusy(true);
    setError("");
    try {
      const next = await arenaApi("join", {
        code,
        name: profile?.name ?? displayName,
        avatar: profile?.avatar ?? "star",
      }, token);
      onlineTokenRef.current = token ?? null;
      try {
        localStorage.setItem("thimar.arena.lastRoom.v1", next.room.code);
        setLastRoomCode(next.room.code);
      } catch {
        /* ignore */
      }
      setOnlineMode("private");
      setRoom(next);
      setScreen("lobby");
      setPanel(null);
    } catch (reason) {
      const codeErr = reason instanceof Error ? (reason as any).code : undefined;
      if (guestMode && (codeErr === "UNAUTHENTICATED" || String(reason).includes("UNAUTHENTICATED"))) {
        try {
          const recovered = await ensureArenaGuest("ضيف", identityAvatar || profile?.avatar || "star", null, true);
          setGuest(recovered);
          saveArenaGuest(recovered);
          const retryToken = recovered.token;
          const next = await arenaApi("join", { code, name: recovered.name, avatar: recovered.avatar }, retryToken);
          onlineTokenRef.current = retryToken;
          try { localStorage.setItem("thimar.arena.lastRoom.v1", next.room.code); setLastRoomCode(next.room.code); } catch { /* ignore */ }
          setOnlineMode("private");
          setRoom(next);
          setScreen("lobby");
          setPanel(null);
          setBusy(false);
          return;
        } catch (retryReason) {
          setErr(retryReason);
        }
      }
      setErr(reason);
    } finally {
      setBusy(false);
    }
  };

  const resumeRoom = async () => {
    const code = lastRoomCode.trim().toUpperCase();
    if (!code || (guestMode && !guest)) return;
    setBusy(true);
    setError("");
    try {
      const token = guestMode ? guest?.token ?? null : undefined;
      const next = await arenaApi("state", { code }, token);
      onlineTokenRef.current = token ?? null;
      setRoom(next);
      setOnlineMode(next.room.mode);
      setScreen(next.room.status === "finished" ? "results" : next.room.status === "playing" ? "match" : "lobby");
      setPanel(null);
    } catch (reason) {
      setErr(reason);
      setLastRoomCode("");
      try {
        localStorage.removeItem("thimar.arena.lastRoom.v1");
      } catch {
        /* ignore */
      }
    } finally {
      setBusy(false);
    }
  };

  const leaveRoom = async () => {
    if (room) {
      try {
        await arenaApi("leave", { code: room.room.code }, onlineRequestToken);
      } catch {
        /* ignore */
      }
    }
    onlineTokenRef.current = null;
    setRoom(null);
    setScreen("hub");
    setPanel(null);
    setError("");
    try {
      localStorage.removeItem("thimar.arena.lastRoom.v1");
    } catch {
      /* ignore */
    }
    setLastRoomCode("");
  };

  const startMatch = async () => {
    if (!room) return;
    setBusy(true);
    setError("");
    try {
      const next = await arenaApi("start", { code: room.room.code }, onlineRequestToken);
      setRoom(next);
      setScreen("match");
    } catch (reason) {
      setErr(reason);
    } finally {
      setBusy(false);
    }
  };

  const saveHostConfig = async (nextConfig: ArenaConfig) => {
    if (!room) return;
    setBusy(true);
    setError("");
    try {
      const qPlayerId = guestMode ? guest?.id ?? account.id : account.id;
      const questions = await buildArenaQuestions(nextConfig, nextConfig.count, qPlayerId);
      await arenaApi("questions", { code: room.room.code, questions }, onlineRequestToken);
      const next = await arenaApi("config", { code: room.room.code, config: nextConfig }, onlineRequestToken);
      setConfig(nextConfig);
      setRoom(next);
      setPanel(null);
    } catch (reason) {
      setErr(reason);
    } finally {
      setBusy(false);
    }
  };

  const pollState = useCallback(async (code: string) => {
    try {
      const [next, progress] = await Promise.all([
        arenaApi("state", { code }, onlineRequestToken),
        arenaProgress(code, onlineRequestToken).catch(() => null),
      ]);
      setRoom(next);
      if (progress) setAnsweredIds(progress.answered);
    } catch (reason) {
      const codeText = reason instanceof Error && "code" in reason ? String((reason as { code?: string }).code) : "";
      if (["NOT_IN_ROOM", "ROOM_NOT_FOUND", "KICKED", "UNAUTHENTICATED"].includes(codeText)) {
        setRoom(null);
        setScreen("hub");
        setErr(reason);
      }
    }
  }, [onlineRequestToken]);

  useEffect(() => {
    const code = room?.room.code;
    if (!code || screen === "hub" || screen === "localSetup" || screen === "localPlay" || screen === "localResults" || screen === "wifiSetup" || screen === "wifiLobby" || screen === "wifiMatch" || screen === "wifiResult") return;
    let stopped = false;
    const tick = async () => {
      if (stopped) return;
      await pollState(code);
    };
    void tick();
    const timer = window.setInterval(tick, 1200);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [room?.room.code, screen, pollState]);

  useEffect(() => {
    if (!room) return;
    const state = room.room;
    if (state.status === "playing" && screen === "lobby") setScreen("match");
    if (state.status === "finished" && screen !== "results") {
      if (!savedRef.current.has(state.id)) {
        savedRef.current.add(state.id);
        const me = room.players.find((player) => player.me);
        const myId = guestMode ? guest?.id ?? account.id : account.id;
        const rank = state.ranking.findIndex((row) => row.id === myId) + 1;
        setStore(
          saveArenaResult(ownerId, {
            id: state.id,
            at: Date.now(),
            mode: state.mode,
            categories: state.config.categories,
            players: state.ranking.map((row) => ({
              name: row.name,
              avatar: row.avatar,
              score: row.score,
              correct: row.correct,
              wrong: row.wrong,
              unanswered: row.unanswered,
              avgMs: row.avgMs,
            })),
            rank: rank || 1,
            myScore: me?.score ?? 0,
          }),
        );
      }
      setScreen("results");
    }
  }, [room, screen, ownerId, guestMode, guest?.id]);

  const mePlayer = room?.players.find((player) => player.me);
  const myOnlineId = guestMode ? guest?.id ?? account.id : account.id;

  const onlineModel: MatchModel | null = useMemo(() => {
    if (!room) return null;
    const state = room.room;
    const endsAt = state.endsAt ? new Date(state.endsAt).getTime() : 0;
    const remaining =
      state.status === "playing" && !state.revealed && endsAt
        ? Math.max(0, Math.ceil((endsAt - (now + offsetRef.current)) / 1000))
        : state.remaining;
    return {
      code: state.code,
      mode: state.mode,
      status: state.status,
      config: normalizeConfig(state.config),
      index: state.index,
      total: state.total,
      players: room.players.map((player) => ({ ...player, connected: true })),
      question: state.question,
      revealed: state.revealed,
      remaining,
      results: state.results.map((row) => ({
        id: row.userId,
        name: row.name,
        avatar: row.avatar,
        choice: row.choice,
        correct: row.correct,
        points: row.points,
        elapsedMs: row.elapsedMs,
        answered: row.answered,
      })),
      ranking: state.ranking.map((row) => ({
        ...row,
        ready: false,
        isHost: row.id === state.hostId,
        connected: true,
      })),
      isHost: state.isHost,
    };
  }, [room, now]);

  const answerOnline = async (choice: string, elapsedMs: number) => {
    if (!room) return;
    setError("");
    try {
      const next = await arenaApi("answer", {
        code: room.room.code,
        index: room.room.index,
        choice,
        elapsedMs,
      }, onlineRequestToken);
      setRoom(next);
    } catch (reason) {
      setErr(reason);
      void pollState(room.room.code);
    }
  };

  /* ------------------------- جهاز واحد ------------------------- */

  const startLocal = async () => {
    const entries = localNames
      .map((name, index) => ({ name: name.trim(), avatar: localAvatars[index] ?? ARENA_AVATARS[index % ARENA_AVATARS.length].id }))
      .filter((entry) => entry.name.length > 0);
    const names = entries.map((entry) => entry.name).slice(0, 10);
    if (names.length < 2) {
      setError("أدخل اسمين على الأقل.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const questions = await buildArenaQuestions(localConfig, localConfig.count);
      setLocalNames(names);
      setLocalAvatars(entries.slice(0, 10).map((entry) => entry.avatar));
      setLocalQuestions(questions);
      setLocalIndex(0);
      setLocalTurn(0);
      setTurnReady(false);
      setLocalRevealed(false);
      setLocalAnswers(Array.from({ length: names.length }, () => null));
      setLocalScores(Array.from({ length: names.length }, () => 0));
      setLocalCorrect(Array.from({ length: names.length }, () => 0));
      setLocalWrong(Array.from({ length: names.length }, () => 0));
      setLocalUnanswered(Array.from({ length: names.length }, () => 0));
      setLocalTotalMs(Array.from({ length: names.length }, () => 0));
      setLocalReview([]);
      setLocalReviewOpen(false);
      setScreen("localPlay");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تجهيز الأسئلة.");
    } finally {
      setBusy(false);
    }
  };

  const localQuestion = localQuestions[localIndex];

  useEffect(() => {
    if (screen !== "localPlay" || !turnReady || localRevealed) return;
    const total = effectiveTimer(localQuestion, localConfig.timer);
    setTurnRemaining(total);
    const started = Date.now();
    const timer = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((started + total * 1000 - Date.now()) / 1000));
      setTurnRemaining(left);
      if (left <= 0) {
        window.clearInterval(timer);
        finishLocalTurn(null, total * 1000);
      }
    }, 250);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, turnReady, localTurn, localIndex, localRevealed]);

  const finishLocalTurn = (choice: string | null, ms: number) => {
    if (!localQuestion || localRevealed) return;
    const answers = [...localAnswers];
    answers[localTurn] = choice ? { choice, ms } : null;
    setLocalAnswers(answers);
    if (localTurn + 1 < localNames.length) {
      setLocalTurn(localTurn + 1);
      setTurnReady(false);
      return;
    }
    const scores = [...localScores];
    const correct = [...localCorrect];
    const wrong = [...localWrong];
    const unanswered = [...localUnanswered];
    const totals = [...localTotalMs];
    const choices: string[] = [];
    const correctness: boolean[] = [];
    answers.forEach((answer, index) => {
      const isCorrect = Boolean(answer && answer.choice === localQuestion.answer);
      choices.push(answer?.choice ?? "لم يجب");
      correctness.push(isCorrect);
      if (isCorrect) {
        scores[index] += scoreFor(localQuestion, answer?.ms ?? 0, localConfig.timer);
        correct[index] += 1;
      } else if (answer) {
        wrong[index] += 1;
      } else {
        unanswered[index] += 1;
      }
      totals[index] += answer?.ms ?? 0;
    });
    setLocalScores(scores);
    setLocalCorrect(correct);
    setLocalWrong(wrong);
    setLocalUnanswered(unanswered);
    setLocalTotalMs(totals);
    setLocalReview((prev) => [
      ...prev,
      {
        prompt: localQuestion.prompt,
        answer: localQuestion.answer,
        explanation: localQuestion.explanation,
        reference: localQuestion.reference,
        choices,
        correct: correctness,
      },
    ]);
    setLocalRevealed(true);
  };

  const nextLocalQuestion = () => {
    const finished = localIndex + 1 >= localQuestions.length;
    if (finished) {
      const rows = localNames.map((name, index) => ({
        id: `local-${index}`,
        name,
        avatar: localAvatars[index] ?? "star",
        ready: true,
        score: localScores[index] ?? 0,
        correct: localCorrect[index] ?? 0,
        wrong: localWrong[index] ?? 0,
        unanswered: localUnanswered[index] ?? 0,
        avgMs: localCorrect[index] + localWrong[index] > 0 ? Math.round((localTotalMs[index] ?? 0) / (localCorrect[index] + localWrong[index])) : 0,
        isHost: index === 0,
        connected: true,
      }));
      const ranking = [...rows].sort((a, b) => b.score - a.score || b.correct - a.correct || a.avgMs - b.avgMs);
      saveArenaResult(ownerId, {
        id: `local-${Date.now()}`,
        at: Date.now(),
        mode: "same-device",
        categories: localConfig.categories,
        players: ranking.map((row) => ({ name: row.name, avatar: row.avatar, score: row.score, correct: row.correct, wrong: row.wrong, unanswered: row.unanswered, avgMs: row.avgMs })),
        rank: ranking.findIndex((row) => row.name === displayName) + 1 || 1,
        myScore: ranking.find((row) => row.name === displayName)?.score ?? 0,
      });
      setStore(loadArenaStore(ownerId));
      setScreen("localResults");
      return;
    }
    setLocalIndex(localIndex + 1);
    setLocalTurn(0);
    setTurnReady(false);
    setLocalRevealed(false);
    setLocalAnswers(Array.from({ length: localNames.length }, () => null));
  };

  const localRows: ModelPlayer[] = localNames.map((name, index) => ({
    id: `local-${index}`,
    name,
    avatar: localAvatars[index] ?? "star",
    ready: true,
    score: localScores[index] ?? 0,
    correct: localCorrect[index] ?? 0,
    wrong: localWrong[index] ?? 0,
    unanswered: localUnanswered[index] ?? 0,
    avgMs: (localCorrect[index] ?? 0) + (localWrong[index] ?? 0) > 0 ? Math.round((localTotalMs[index] ?? 0) / ((localCorrect[index] ?? 0) + (localWrong[index] ?? 0))) : 0,
    isHost: index === 0,
    connected: true,
  }));

  /* ------------------------- الشبكة المحلية ------------------------- */

  const cleanupWifi = () => {
    hostRef.current?.destroy();
    hostRef.current = null;
    hostLinkRef.current?.close();
    hostLinkRef.current = null;
    guestLinkRef.current?.close();
    guestLinkRef.current = null;
    setWifiSnap(null);
    setOfferCode("");
    setAnswerCode("");
    setWifiRole(null);
  };

  useEffect(() => () => cleanupWifi(), []);

  const startWifiHost = async () => {
    setWifiBusy(true);
    setError("");
    try {
      const questions = await buildArenaQuestions(localConfig, localConfig.count);
      const code = makeArenaCode();
      const host = new LocalArenaHost(localConfig, questions, displayName, code, guest?.avatar ?? "star");
      const link = await createLocalHost();
      hostRef.current = host;
      hostLinkRef.current = link;
      host.subscribe((snapshot) => setWifiSnap(snapshot));
      setOfferCode(link.offer);
      setWifiRole("host");
      setScreen("wifiLobby");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر إنشاء غرفة محلية.");
    } finally {
      setWifiBusy(false);
    }
  };

  const acceptWifiGuest = async () => {
    if (!hostLinkRef.current || !hostRef.current) return;
    if (!guestAnswerInput.trim()) {
      setError("الصق رمز الجهاز الضيف.");
      return;
    }
    setWifiBusy(true);
    setError("");
    try {
      const link = await hostLinkRef.current.accept(guestAnswerInput.trim());
      hostRef.current.addGuest(link, "ضيف");
      setGuestAnswerInput("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر الاتصال بالجهاز.");
    } finally {
      setWifiBusy(false);
    }
  };

  const joinWifi = async () => {
    if (!offerCode.trim()) {
      setError("الصق رمز غرفة المضيف.");
      return;
    }
    setWifiBusy(true);
    setError("");
    try {
      const { answer, link } = await joinLocalHost(offerCode.trim());
      guestLinkRef.current = link;
      setAnswerCode(answer);
      link.onMessage((message: any) => {
        if (message?.type === "welcome") guestIdRef.current = String(message.id ?? "");
        if (message?.type === "arena-snapshot") {
          setWifiSnap(message as LocalSnapshot);
          setScreen(message.status === "finished" ? "wifiResult" : message.status === "playing" ? "wifiMatch" : "wifiLobby");
        }
      });
      link.send({ type: "hello", name: displayName, avatar: guest?.avatar ?? "star" });
      setWifiRole("guest");
      setScreen("wifiLobby");
      setOfferCode("");
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر الاتصال بالمضيف.");
    } finally {
      setWifiBusy(false);
    }
  };

  const wifiModel: MatchModel | null = wifiSnap
    ? {
        code: wifiSnap.code,
        mode: "local",
        status: wifiSnap.status,
        config: normalizeConfig(wifiSnap.config),
        index: wifiSnap.index,
        total: wifiSnap.total,
        players: wifiSnap.players.map((player) => ({
          ...player,
          avgMs: player.avgMs ?? 0,
        })),
        question: wifiSnap.question,
        revealed: wifiSnap.revealed,
        remaining: wifiSnap.remaining,
        results: wifiSnap.results.map((row) => ({ ...row })),
        ranking: wifiSnap.ranking.map((player) => ({ ...player, avgMs: player.avgMs ?? 0 })),
        isHost: wifiRole === "host",
      }
    : null;

  const answerWifi = (choice: string, elapsedMs: number) => {
    if (!wifiSnap) return;
    if (wifiRole === "host") {
      hostRef.current?.submit("host", wifiSnap.index, choice, elapsedMs);
    } else {
      guestLinkRef.current?.send({
        type: "answer",
        index: wifiSnap.index,
        choice,
        elapsedMs,
      });
    }
  };

  useEffect(() => {
    if (!wifiSnap) return;
    if (wifiSnap.status === "finished" && screen === "wifiMatch") {
      setScreen("wifiResult");
      const ranking = wifiSnap.ranking;
      const meRank = ranking.findIndex((player) => player.id === (wifiRole === "host" ? "host" : guestIdRef.current)) + 1;
      saveArenaResult(ownerId, {
        id: `wifi-${wifiSnap.code}-${wifiSnap.players.length}`,
        at: Date.now(),
        mode: "local-wifi",
        categories: normalizeConfig(wifiSnap.config).categories,
        players: ranking.map((player) => ({
          name: player.name,
          score: player.score,
          correct: player.correct,
          wrong: player.wrong,
          unanswered: player.unanswered,
          avgMs: player.avgMs ?? 0,
        })),
        rank: meRank || 1,
        myScore: ranking.find((player) => player.id === (wifiRole === "host" ? "host" : guestIdRef.current))?.score ?? 0,
      });
      setStore(loadArenaStore(ownerId));
    }
    if (wifiSnap.status === "playing" && screen === "wifiLobby") setScreen("wifiMatch");
  }, [wifiSnap, screen, wifiRole, ownerId]);

  /* ----------------------------- الواجهة ----------------------------- */

  if (screen === "match" && onlineModel) {
    return (
      <MatchView
        model={onlineModel}
        meId={myOnlineId}
        answeredIds={answeredIds}
        onAnswer={answerOnline}
        onLeave={leaveRoom}
        error={error}
        busy={busy}
      />
    );
  }

  if (screen === "results" && onlineModel) {
    return (
      <>
        <ResultsBoard
          config={onlineModel.config}
          rows={onlineModel.ranking}
          meId={myOnlineId}
          modeLabel={onlineMode === "public" ? "مباراة عامة" : "غرفة خاصة"}
          onHome={() => {
            void leaveRoom();
          }}
          onAgain={() => {
            const mode = onlineMode;
            void (async () => {
              await leaveRoom();
              setConfig({ ...DEFAULT_CONFIG });
              openOnline(mode);
            })();
          }}
          onReview={() => {
            setReviewOpen(true);
            if (!review) {
              void arenaReview(onlineModel.code, onlineRequestToken).then(setReview).catch((reason) => setErr(reason));
            }
          }}
        />
        {reviewOpen && (
          <div className="page arena-page">
            <ReviewList review={review} />
          </div>
        )}
      </>
    );
  }

  if (screen === "localResults") {
    return (
      <>
        <ResultsBoard
          config={localConfig}
          rows={localRows}
          meId="local-0"
          modeLabel="تحدي جهاز واحد"
          onHome={() => {
            setScreen("hub");
            setPanel(null);
          }}
          onAgain={() => {
            setScreen("localSetup");
          }}
          onReview={() => setLocalReviewOpen(true)}
        />
        {localReviewOpen && (
          <div className="arena-page">
            {localReview.map((row, index) => (
              <div key={`${index}-${row.prompt}`} className="arena-review-row">
                <span className="arena-q-index">سؤال {index + 1}</span>
                <p className="arena-prompt">{row.prompt}</p>
                <div className="arena-correct"><strong>الإجابة الصحيحة: {row.answer}</strong>{row.explanation && <p>{row.explanation}</p>}{row.reference && <p className="muted">{row.reference}</p>}</div>
                <div className="arena-round-results">
                  {localNames.map((name, player) => (
                    <div key={`${name}-${player}`} className={`arena-result-chip ${row.correct[player] ? "ok" : "bad"}`}>
                      <span>{name}</span><strong>{row.choices[player]}</strong>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        )}
      </>
    );
  }

  if (screen === "wifiResult" && wifiModel) {
    return (
      <ResultsBoard
        config={wifiModel.config}
        rows={wifiModel.ranking}
        meId={wifiRole === "host" ? "host" : guestIdRef.current}
        modeLabel="شبكة محلية"
        onHome={() => {
          cleanupWifi();
          setScreen("hub");
        }}
        onAgain={() => {
          cleanupWifi();
          setScreen("wifiSetup");
        }}
      />
    );
  }

  if ((screen === "wifiMatch" || screen === "wifiLobby") && wifiModel) {
    if (screen === "wifiMatch") {
      return (
        <MatchView
          model={wifiModel}
          meId={wifiRole === "host" ? "host" : guestIdRef.current}
          answeredIds={[]}
          onAnswer={answerWifi}
          onLeave={() => {
            cleanupWifi();
            setScreen("hub");
          }}
          error={error}
          busy={false}
        />
      );
    }
    const qr = wifiRole === "host" ? offerQr : answerQr;
    const shareCode = wifiRole === "host" ? offerCode : answerCode;
    return (
      <div className="page arena-page">
        <div className="arena-top">
          <button type="button" className="ghost-button" onClick={() => { cleanupWifi(); setScreen("hub"); }}>
            <Icon name="arrow-right" size={16} /> التحديات
          </button>
          <span className="arena-eyebrow"><Icon name="switch" size={14} /> غرفة محلية</span>
        </div>
        <div className="arena-hero-mini">
          <h2>{wifiRole === "host" ? "أنت المضيف" : "بانتظار المضيف"}</h2>
          <p>
            {wifiRole === "host"
              ? "اطلب من اللاعبين الاتصال بشبكة Wi‑Fi نفسها أو نقطة اتصال جهازك، ثم شارك رمز الغرفة."
              : "أرسل رمز الرد إلى المضيف ليتم اعتماد اتصالك. لا حاجة إلى إنترنت أو بيانات."}
          </p>
        </div>
        <div className="arena-code-card">
          <span className="arena-field-label">{wifiRole === "host" ? "رمز غرفة المضيف" : "رمز الرد للجهاز المضيف"}</span>
          <textarea className="arena-code-box" readOnly value={shareCode} rows={4} onFocus={(event) => event.currentTarget.select()} />
          <button type="button" className="ghost-button" onClick={() => void navigator.clipboard?.writeText(shareCode)}>
            نسخ الرمز
          </button>
          {qr && <img className="arena-qr" src={qr} alt="رمز QR للاتصال المحلي" />}
        </div>
        {wifiRole === "host" && (
          <div className="arena-card">
            <span className="arena-field-label">اعتماد جهاز ضيف</span>
            <textarea
              className="arena-code-box"
              placeholder="الصق رمز الرد من جهاز الضيف…"
              value={guestAnswerInput}
              onChange={(event) => setGuestAnswerInput(event.target.value)}
              rows={3}
            />
            <button type="button" className="arena-primary" disabled={wifiBusy} onClick={() => void acceptWifiGuest()}>
              ربط الجهاز
            </button>
            <div className="arena-lobby-players">
              {wifiSnap?.players.map((player) => (
                <div key={player.id} className={`arena-player ${player.isHost ? "host" : ""}`}>
                  <ArenaAvatar avatar={player.avatar} name={player.name} />
                  <div>
                    <strong>{player.name}</strong>
                    <span>{player.connected ? "متصل" : "منقطع"}{player.isHost ? " · المضيف" : ""}</span>
                  </div>
                </div>
              ))}
            </div>
            <button
              type="button"
              className="arena-primary"
              disabled={!wifiSnap || wifiSnap.players.length < 2}
              onClick={() => hostRef.current?.start()}
            >
              ابدأ المباراة ({wifiSnap?.players.length ?? 1} لاعبين)
            </button>
          </div>
        )}
        {wifiRole === "guest" && (
          <div className="arena-card">
            <p className="muted">بعد أن يعتمد المضيف رمزك ستبدأ الغرفة هنا تلقائيًا. أبقِ هذه الشاشة مفتوحة.</p>
          </div>
        )}
        {error && <p className="arena-error">{error}</p>}
      </div>
    );
  }

  if (screen === "wifiSetup") {
    return (
      <div className="page arena-page">
        <div className="arena-top">
          <button type="button" className="ghost-button" onClick={() => setScreen("hub")}>
            <Icon name="arrow-right" size={16} /> التحديات
          </button>
          <span className="arena-eyebrow"><Icon name="switch" size={14} /> شبكة محلية</span>
        </div>
        <div className="arena-hero-mini">
          <h2>تحدي الشبكة المحلية</h2>
          <p>لاعبان أو أكثر على أجهزة مختلفة، دون إنترنت أو بيانات. الاتصال يتم عبر Wi‑Fi أو نقطة اتصال الجهاز فقط.</p>
        </div>
        <div className="arena-steps">
          <div><strong>١</strong><span>شغّل نقطة اتصال من جهاز المضيف، أو وصّل الجميع بشبكة Wi‑Fi واحدة.</span></div>
          <div><strong>٢</strong><span>المضيف يضغط «إنشاء غرفة محلية» ثم يشارك رمز الاتصال.</span></div>
          <div><strong>٣</strong><span>كل لاعب يفتح «انضمام لغرفة محلية»، يلصق رمز المضيف، ثم يرسل رمز الرد.</span></div>
          <div><strong>٤</strong><span>يعتمد المضيف اللاعبين ويبدأ المباراة. لا حاجة إلى شرائح بيانات.</span></div>
        </div>
        <div className="arena-note">
          لا يستطيع التطبيق تشغيل نقطة الاتصال تلقائيًا في كل إصدارات أندرويد؛ افتح إعدادات الجهاز ← الشبكة والإنترنت ← نقطة الاتصال إذا لزم الأمر. اسمح بالاتصال بالأجهزة القريبة عند ظهور الطلب.
        </div>
        <div className="arena-grid two">
          <div className="arena-card">
            <h3>إنشاء غرفة محلية</h3>
            <p className="muted">أنت المضيف والحكم. اختر الإعدادات ثم شارك رمز الاتصال.</p>
            <ConfigEditor value={localConfig} onChange={setLocalConfig} showCapacity={false} />
            <button type="button" className="arena-primary" disabled={wifiBusy} onClick={() => void startWifiHost()}>
              {wifiBusy ? "جارٍ التجهيز…" : "إنشاء غرفة محلية"}
            </button>
          </div>
          <div className="arena-card">
            <h3>الانضمام لغرفة محلية</h3>
            <p className="muted">الصق رمز غرفة المضيف. سيظهر لك رمز رد شاركه معه.</p>
            <textarea
              className="arena-code-box"
              rows={5}
              placeholder="رمز غرفة المضيف…"
              value={offerCode}
              onChange={(event) => setOfferCode(event.target.value)}
            />
            <button type="button" className="arena-primary" disabled={wifiBusy || !offerCode.trim()} onClick={() => void joinWifi()}>
              اتصال
            </button>
          </div>
        </div>
        {error && <p className="arena-error">{error}</p>}
      </div>
    );
  }

  if (screen === "localPlay" && localQuestion) {
    const total = effectiveTimer(localQuestion, localConfig.timer);
    return (
      <div className="page arena-page">
        <div className="arena-match-top">
          <button type="button" className="ghost-button" onClick={() => setScreen("localSetup")}>
            <Icon name="arrow-right" size={16} /> خروج
          </button>
          <span className="arena-round">جولة {localIndex + 1} / {localQuestions.length}</span>
        </div>
        {localRevealed ? (
          <div className="arena-question-card revealed">
            <div className="arena-q-head">
              <span className="arena-q-index">النتيجة</span>
              <span className="arena-q-type">{categoryTitle(localQuestion.category)}</span>
            </div>
            <p className="arena-prompt">{localQuestion.prompt}</p>
            <div className="arena-correct">
              <strong>الإجابة الصحيحة: {localQuestion.answer}</strong>
              {localQuestion.explanation && <p>{localQuestion.explanation}</p>}
              {localQuestion.reference && <p className="muted">{localQuestion.reference}</p>}
            </div>
            <div className="arena-lobby-players">
              {localNames.map((name, index) => {
                const answer = localAnswers[index];
                const correct = Boolean(answer && answer.choice === localQuestion.answer);
                return (
                  <div key={name + index} className={`arena-player ${correct ? "ok" : answer ? "bad" : ""}`}>
                    <ArenaAvatar avatar={localAvatars[index]} name={name} />
                    <div>
                      <strong>{name}</strong>
                      <span>{answer ? answer.choice : "لم يجب"}</span>
                    </div>
                    <strong className="arena-score-pts">{localScores[index] ?? 0}</strong>
                  </div>
                );
              })}
            </div>
            <button type="button" className="arena-primary" onClick={nextLocalQuestion}>
              {localIndex + 1 >= localQuestions.length ? "عرض النتائج" : "السؤال التالي"}
            </button>
          </div>
        ) : !turnReady ? (
          <div className="arena-turn-card">
            <span className="arena-eyebrow">تحدي جهاز واحد</span>
            <h2>دور {localNames[localTurn] || `لاعب ${localTurn + 1}`}</h2>
            <p>مرّر الجهاز إلى اللاعب التالي. لا تُظهر إجابة اللاعب السابق.</p>
            <button
              type="button"
              className="arena-primary"
              onClick={() => {
                setTurnReady(true);
              }}
            >
              أنا جاهز — ابدأ السؤال
            </button>
          </div>
        ) : (
          <div className="arena-question-card">
            <div className="arena-q-head">
              <div>
                <span className="arena-q-index">دور <ArenaAvatar avatar={localAvatars[localTurn]} name={localNames[localTurn] ?? ""} /> {localNames[localTurn]}</span>
                <span className="arena-q-type">{categoryTitle(localQuestion.category)} · {difficultyTitle(localConfig.difficulty)}</span>
                {localQuestion.special && <span className="arena-pill special">جولة سريعة ×١٫٥</span>}
              </div>
              <TimerRing remaining={turnRemaining} total={total} />
            </div>
            <p className="arena-prompt">{localQuestion.prompt}</p>
            <QuestionBody
              question={localQuestion}
              resetKey={`${localIndex}-${localTurn}`}
              disabled={false}
              revealed={false}
              onAnswer={(choice, ms) => finishLocalTurn(choice, ms)}
            />
            <div className="arena-local-scores">
              {localNames.map((name, index) => (
                <span key={name + index}>{name}: {localScores[index] ?? 0}</span>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  if (screen === "localSetup") {
    return (
      <div className="page arena-page">
        <div className="arena-top">
          <button type="button" className="ghost-button" onClick={() => setScreen("hub")}>
            <Icon name="arrow-right" size={16} /> التحديات
          </button>
          <span className="arena-eyebrow"><Icon name="users" size={14} /> جهاز واحد</span>
        </div>
        <div className="arena-hero-mini">
          <h2>تحدي جهاز واحد</h2>
          <p>من ٢ إلى ١٠ لاعبين يتناوبون على نفس الهاتف. كل لاعب يجيب في دوره، ولا تظهر إجاباته للاعب التالي.</p>
        </div>
        <div className="arena-card">
          <span className="arena-field-label">اللاعبون</span>
          <div className="arena-names">
            {localNames.map((name, index) => (
              <div key={index} className="arena-name-row">
                <ArenaAvatar avatar={localAvatars[index]} name={name || `لاعب ${index + 1}`} />
                <input
                  value={name}
                  maxLength={40}
                  placeholder={`اسم اللاعب ${index + 1}`}
                  onChange={(event) => {
                    const next = [...localNames];
                    next[index] = event.target.value;
                    setLocalNames(next);
                  }}
                />
                <select
                  className="arena-avatar-select"
                  aria-label={`أفاتار اللاعب ${index + 1}`}
                  value={localAvatars[index] ?? "star"}
                  onChange={(event) => {
                    const next = [...localAvatars];
                    next[index] = event.target.value;
                    setLocalAvatars(next);
                  }}
                >
                  {ARENA_AVATARS.map((item) => (
                    <option key={item.id} value={item.id}>{item.glyph} {item.label}</option>
                  ))}
                </select>
                {localNames.length > 2 && (
                  <button
                    type="button"
                    className="ghost-button"
                    onClick={() => {
                      setLocalNames(localNames.filter((_, item) => item !== index));
                      setLocalAvatars(localAvatars.filter((_, item) => item !== index));
                    }}
                  >
                    <Icon name="x" size={14} />
                  </button>
                )}
              </div>
            ))}
            {localNames.length < 10 && (
              <button
                type="button"
                className="ghost-button"
                onClick={() => {
                  setLocalNames([...localNames, ""]);
                  setLocalAvatars([...localAvatars, ARENA_AVATARS[localAvatars.length % ARENA_AVATARS.length].id]);
                }}
              >
                <Icon name="plus" size={14} /> إضافة لاعب
              </button>
            )}
          </div>
        </div>
        <div className="arena-card">
          <ConfigEditor value={localConfig} onChange={setLocalConfig} showCapacity={false} />
          <button type="button" className="arena-primary" disabled={busy} onClick={() => void startLocal()}>
            {busy ? "جارٍ تجهيز الأسئلة…" : "ابدأ التحدي"}
          </button>
        </div>
        {error && <p className="arena-error">{error}</p>}
      </div>
    );
  }

  if (screen === "lobby" && room) {
    const players = room.players;
    const isHost = room.room.isHost;
    const canStart = players.length >= 2;
    return (
      <div className="page arena-page">
        <div className="arena-top">
          <button type="button" className="ghost-button" onClick={() => void leaveRoom()}>
            <Icon name="arrow-right" size={16} /> خروج
          </button>
          <span className="arena-eyebrow"><Icon name="users" size={14} /> {onlineMode === "public" ? "مباراة عامة" : "غرفة خاصة"}</span>
        </div>
        <div className="arena-hero">
          <span className="arena-eyebrow">غرفة الانتظار</span>
          <h2 className="arena-code">{room.room.code}</h2>
          <p>{players.length} من {normalizeConfig(room.room.config).capacity} لاعبين · {isHost ? "أنت المضيف" : "بانتظار المضيف"}</p>
          {onlineMode === "private" && (
            <div className="arena-invite">
              <input readOnly value={invite} onFocus={(event) => event.currentTarget.select()} />
              <button type="button" className="ghost-button" onClick={() => void navigator.clipboard?.writeText(invite)}>
                نسخ الرابط
              </button>
            </div>
          )}
          {inviteQr && <img className="arena-qr" src={inviteQr} alt="رمز دعوة الغرفة" />}
        </div>

        <div className="arena-lobby-players">
          {players.map((player) => (
            <div key={player.id} className={`arena-player ${player.isHost ? "host" : ""}`}>
              <ArenaAvatar avatar={player.avatar} name={player.name} />
              <div>
                <strong>{player.name}{player.me ? " (أنت)" : ""}</strong>
                <span>{player.ready ? "جاهز" : "غير جاهز"}{player.isHost ? " · المضيف" : ""}</span>
              </div>
              <span className={`arena-ready-dot ${player.ready ? "on" : ""}`} />
              {isHost && !player.me && (
                <button
                  type="button"
                  className="ghost-button arena-kick"
                  title="إزالة اللاعب"
                  onClick={async () => {
                    try {
                      setRoom(await arenaApi("kick", { code: room.room.code, userId: player.id }, onlineRequestToken));
                    } catch (reason) {
                      setErr(reason);
                    }
                  }}
                >
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="arena-config-summary">
          {normalizeConfig(room.room.config).categories.map((id) => <span key={id}>{CATEGORY_TITLE[id]}</span>)}
          <span>{difficultyTitle(normalizeConfig(room.room.config).difficulty)}</span>
          <span>{normalizeConfig(room.room.config).count} أسئلة</span>
          <span>{normalizeConfig(room.room.config).timer} ثانية</span>
        </div>

        {error && <p className="arena-error">{error}</p>}

        <div className="arena-actions">
          {isHost ? (
            <>
              <button type="button" className="ghost-button" onClick={() => setPanel("config")}>
                <Icon name="settings" size={16} /> إعدادات المباراة
              </button>
              <button type="button" className="arena-primary" disabled={!canStart || busy} onClick={() => void startMatch()}>
                <Icon name="play" size={16} /> ابدأ المباراة
              </button>
            </>
          ) : (
            <button
              type="button"
              className={`arena-primary ${mePlayer?.ready ? "outline" : ""}`}
              onClick={async () => {
                try {
                  setRoom(await arenaApi("ready", { code: room.room.code, ready: !mePlayer?.ready }, onlineRequestToken));
                } catch (reason) {
                  setErr(reason);
                }
              }}
            >
              {mePlayer?.ready ? "إلغاء الجاهزية" : "أنا جاهز"}
            </button>
          )}
          {isHost && (
            <button
              type="button"
              className="ghost-button arena-wide"
              onClick={async () => {
                try {
                  setRoom(await arenaApi("ready", { code: room.room.code, ready: !mePlayer?.ready }, onlineRequestToken));
                } catch (reason) {
                  setErr(reason);
                }
              }}
            >
              {mePlayer?.ready ? "لست جاهزًا" : "أنا جاهز (بدء تلقائي عند جاهزية الجميع)"}
            </button>
          )}
        </div>

        <p className="arena-note">تبدأ المباراة تلقائيًا عندما يكون اللاعبون جاهزين، أو فورًا عندما يضغط المضيف «ابدأ». الحد الأقصى ١٠ لاعبين.</p>
      </div>
    );
  }

  if (panel === "config" && room) {
    return (
      <div className="page arena-page">
        <div className="arena-top">
          <button type="button" className="ghost-button" onClick={() => setPanel(null)}>
            <Icon name="arrow-right" size={16} /> الغرفة
          </button>
          <span className="arena-eyebrow">إعدادات المباراة</span>
        </div>
        <div className="arena-card">
          <ConfigEditor value={config} onChange={setConfig} />
          <button type="button" className="arena-primary" disabled={busy} onClick={() => void saveHostConfig(config)}>
            {busy ? "جارٍ الحفظ…" : "حفظ الإعدادات وإعادة بناء الأسئلة"}
          </button>
          {error && <p className="arena-error">{error}</p>}
        </div>
      </div>
    );
  }

  if (panel === "publicConfig") {
    return (
      <div className="page arena-page">
        <div className="arena-top">
          <button type="button" className="ghost-button" onClick={() => setPanel(null)}>
            <Icon name="arrow-right" size={16} /> رجوع
          </button>
          <span className="arena-eyebrow">إعدادات المباراة العامة</span>
        </div>
        <div className="arena-card">
          <ConfigEditor value={config} onChange={setConfig} />
          <button type="button" className="arena-primary" disabled={busy} onClick={() => void createRoom("public")}>
            {busy ? "جارٍ البحث عن مباراة…" : "بحث عن مباراة عامة"}
          </button>
          {error && <p className="arena-error">{error}</p>}
        </div>
      </div>
    );
  }

  /* ------------------------------ الرئيسية ------------------------------ */
  return (
    <div className="page arena-page">
      <div className="arena-hero">
        <span className="arena-eyebrow"><Icon name="trophy" size={15} /> تحدي الجماعة</span>
        <h1>تنافس مباشر في القرآن والتحفة والإسلاميات</h1>
        <p>مباريات حتى ١٠ لاعبين: عامة، أو غرفة خاصة بدعوة، أو بلا إنترنت على جهاز واحد أو شبكة محلية.</p>
        <div className="arena-stats">
          <span><strong>{store.played}</strong> مباراة</span>
          <span><strong>{store.wins}</strong> فوز</span>
          <span><strong>{store.history[0]?.players.length ?? 0}</strong> لاعبين آخر مباراة</span>
        </div>
      </div>

      <div className="arena-modes">
        <button type="button" className="arena-mode-card public" onClick={() => openOnline("public")}>
          <span className="arena-mode-icon"><Icon name="globe" size={26} /></span>
          <strong>مباراة عامة</strong>
          <span>انضم إلى طابور اللاعبين المتاحين الآن. ٢–١٠ لاعبين، والمضيف يبدأ المباراة.</span>
          <em>ابدأ البحث</em>
        </button>
        <button type="button" className="arena-mode-card private" onClick={() => openOnline("private")}>
          <span className="arena-mode-icon"><Icon name="lock" size={26} /></span>
          <strong>غرفة خاصة</strong>
          <span>أنشئ غرفة برمز فريد ورابط دعوة، وادعُ أصدقاءك. أنت من يضبط المباراة ويبدأها.</span>
          <em>إنشاء غرفة</em>
        </button>
        <button type="button" className="arena-mode-card join" onClick={() => openOnline("join")}>
          <span className="arena-mode-icon"><Icon name="users" size={26} /></span>
          <strong>الانضمام برمز</strong>
          <span>لديك رمز غرفة أو رابط دعوة؟ انضم إلى أصدقائك في ثوانٍ.</span>
          <em>إدخال الرمز</em>
        </button>
      </div>

      <div className="arena-offline">
        <div className="arena-section-head">
          <h2>بلا إنترنت</h2>
          <span>لا يحتاج اتصالًا أثناء المباراة</span>
        </div>
        <div className="arena-grid two">
          <button type="button" className="arena-offline-card" onClick={() => { setError(""); setScreen("localSetup"); }}>
            <Icon name="users" size={24} />
            <strong>جهاز واحد — تناوب</strong>
            <span>٢–١٠ لاعبين على نفس الهاتف، كل لاعب في دوره مع إخفاء إجابات من سبقه.</span>
            <em>ابدأ</em>
          </button>
          <button type="button" className="arena-offline-card" onClick={() => { setError(""); setScreen("wifiSetup"); }}>
            <Icon name="switch" size={24} />
            <strong>عدة أجهزة — Wi‑Fi</strong>
            <span>المضيف ينشئ غرفة محلية عبر نقطة اتصال أو شبكة Wi‑Fi مشتركة، دون خادم إنترنت.</span>
            <em>إعداد الغرفة</em>
          </button>
        </div>
      </div>

      {lastRoomCode && (
        <div className="arena-resume">
          <div>
            <strong>لديك غرفة محفوظة</strong>
            <span>استئنف «{lastRoomCode}» بعد إغلاق التطبيق أو انقطاع مؤقت.</span>
          </div>
          <button type="button" className="arena-primary" disabled={busy} onClick={() => void resumeRoom()}>
            {busy ? "جارٍ الاستئناف…" : "استئناف"}
          </button>
        </div>
      )}

      {store.history.length > 0 && (
        <div className="arena-history">
          <div className="arena-section-head">
            <h2>آخر المباريات</h2>
            <span>{store.history.length} محفوظة على جهازك</span>
          </div>
          {store.history.slice(0, 5).map((match) => (
            <div key={match.id} className="arena-history-row">
              <span className={`arena-history-rank rank-${match.rank}`}>{match.rank}</span>
              <div>
                <strong>{match.mode === "public" ? "مباراة عامة" : match.mode === "private" ? "غرفة خاصة" : match.mode === "local-wifi" ? "شبكة محلية" : "جهاز واحد"}</strong>
                <span>{match.players.length} لاعبين · {match.myScore} نقطة · {new Date(match.at).toLocaleDateString("ar")}</span>
              </div>
              <ArenaAvatar avatar={match.players[0]?.avatar} name={match.players[0]?.name ?? ""} />
              <span className="arena-history-winner">{match.players[0]?.name}</span>
            </div>
          ))}
        </div>
      )}

      <div className="arena-note">
        الأسئلة من بنك معتمد: نص المصحف المضمّن، ومتن تحفة الأطفال، وبنك إسلاميات مُراجَع بمصادر. الوقت والتصحيح والنقاط في المباريات الأونلاين على الخادم.
      </div>
      {error && <p className="arena-error">{error}</p>}

      {panel === "private" && (
        <div className="arena-sheet" role="dialog" aria-modal="true">
          <div className="arena-sheet-card">
            <div className="arena-sheet-head">
              <h3>إعداد الغرفة الخاصة</h3>
              <button type="button" className="ghost-button" onClick={() => setPanel(null)}><Icon name="x" size={16} /></button>
            </div>
            <ConfigEditor value={config} onChange={setConfig} />
            <button type="button" className="arena-primary" disabled={busy} onClick={() => void createRoom("private")}>
              {busy ? "جارٍ إنشاء الغرفة…" : "إنشاء الغرفة"}
            </button>
            {error && <p className="arena-error">{error}</p>}
          </div>
        </div>
      )}

      {panel === "join" && (
        <div className="arena-sheet" role="dialog" aria-modal="true">
          <div className="arena-sheet-card">
            <div className="arena-sheet-head">
              <h3>الانضمام إلى غرفة</h3>
              <button type="button" className="ghost-button" onClick={() => setPanel(null)}><Icon name="x" size={16} /></button>
            </div>
            <label className="arena-field">
              <span className="arena-field-label">رمز الغرفة</span>
              <input
                className="arena-code-input"
                value={joinCode}
                maxLength={8}
                placeholder="ABC123"
                onChange={(event) => setJoinCode(event.target.value.toUpperCase())}
              />
            </label>
            <button type="button" className="arena-primary" disabled={busy} onClick={() => void joinRoom()}>
              {busy ? "جارٍ الانضمام…" : "انضم"}
            </button>
            {error && <p className="arena-error">{error}</p>}
          </div>
        </div>
      )}

      {panel === "identity" && (
        <GuestIdentityForm
          name={identityName}
          avatar={identityAvatar}
          busy={identityBusy}
          target={pendingAction}
          onName={setIdentityName}
          onAvatar={setIdentityAvatar}
          onSubmit={() => void finishGuestIdentity()}
          onCancel={() => {
            setPanel(null);
            setPendingAction(null);
          }}
        />
      )}
    </div>
  );
}
