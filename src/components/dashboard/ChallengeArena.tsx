import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import QRCode from "qrcode";
import jsQR from "jsqr";
import { celebrate } from "../../lib/celebrate";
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
import SceneStage from "../three/SceneStage";
import { hasWebGL } from "../../lib/three/capability";
import { surahs as SURAH_LIST } from "../../data/surahs";

import {
  ARENA_CATEGORIES,
  ARENA_COUNTS,
  ARENA_DIFFICULTY,
  ARENA_QUESTION_TYPES,
  ARENA_TIMERS,
  DEFAULT_CONFIG,
  answersMatch,
  arenaAiAnswer,
  arenaAiProfile,
  arenaLevelSpec,
  buildArenaQuestions,
  categoryTitle,
  deleteArenaResult,
  difficultyTitle,
  effectiveTimer,
  formatMs,
  inviteLink,
  loadArenaStore,
  makeArenaCode,
  normalizeConfig,
  PUBLIC_CAPACITY,
  saveArenaResult,
  scoreFor,
  type ArenaChatMessage,
  type ArenaCraft,
  type ArenaConfig,
  type ArenaHistory,
  type ArenaQuestion,
  type ArenaQuestionType,
  type ArenaRoomState,
} from "../../lib/arena";
import { arenaApi, arenaBankStats, arenaErrorText, arenaProgress, arenaReview, type ArenaBankStats, type ArenaReview } from "../../lib/arenaApi";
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
  | "wifiResult"
  | "savedResult";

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
  /** وقت السؤال المحسوب على الخادم (يُستخدم في المباريات الأونلاين). */
  seconds?: number;
  phase?: "craft" | "answer";
  crafts?: ArenaCraft[];
};

const CATEGORY_TITLE: Record<string, string> = {
  quran: "القرآن",
  tuhfa: "التحفة",
  islamic: "إسلاميات",
};

const TYPE_TITLE: Record<string, string> = {
  truefalse: "صح/خطأ",
  complete: "أكمل الآية",
  mcq: "اختيار متعدد",
  write: "اكتب",
  numbers: "أرقام",
  order: "رتّب الآيات",
  mutashabihat: "متشابهات",
  tafsir: "معاني وتفسير",
  error: "اكتشف الخطأ",
};

function typeTitle(type?: string): string {
  return (type && TYPE_TITLE[type]) || "سؤال قرآني";
}

function RangePicker({
  value,
  onChange,
}: {
  value: Extract<NonNullable<ArenaConfig["quranScope"]>, { kind: "range" }>;
  onChange: (next: Extract<NonNullable<ArenaConfig["quranScope"]>, { kind: "range" }>) => void;
}) {
  const clamp = (n: number, min: number, max: number) => Math.max(min, Math.min(max, Number(n) || min));
  return (
    <div className="arena-range">
      <label className="arena-field">
        <span className="arena-field-label">من سورة</span>
        <select value={value.fromSurah} onChange={(e) => onChange({ ...value, fromSurah: clamp(Number(e.target.value), 1, 114) })}>
          {SURAH_LIST.map((s) => <option key={s.n} value={s.n}>{s.n}. {s.name}</option>)}
        </select>
      </label>
      <label className="arena-field">
        <span className="arena-field-label">من آية</span>
        <input type="number" min={1} max={286} value={value.fromAyah} onChange={(e) => onChange({ ...value, fromAyah: clamp(Number(e.target.value), 1, 286) })} />
      </label>
      <label className="arena-field">
        <span className="arena-field-label">إلى سورة</span>
        <select value={value.toSurah} onChange={(e) => onChange({ ...value, toSurah: clamp(Number(e.target.value), 1, 114) })}>
          {SURAH_LIST.map((s) => <option key={s.n} value={s.n}>{s.n}. {s.name}</option>)}
        </select>
      </label>
      <label className="arena-field">
        <span className="arena-field-label">إلى آية</span>
        <input type="number" min={1} max={286} value={value.toAyah} onChange={(e) => onChange({ ...value, toAyah: clamp(Number(e.target.value), 1, 286) })} />
      </label>
    </div>
  );
}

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
            className={`arena-juz-square ${selected.includes(j) ? "on" : ""}`}
            onClick={() => toggle(j)}
          >
            {j}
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
  allowMakeAnswer = false,
}: {
  value: ArenaConfig;
  onChange: (next: ArenaConfig) => void;
  showCapacity?: boolean;
  allowMakeAnswer?: boolean;
}) {
  const toggleCategory = (id: ArenaConfig["categories"][number]) => {
    const exists = value.categories.includes(id);
    const next = exists ? value.categories.filter((item) => item !== id) : [...value.categories, id];
    if (!next.length) return;
    onChange({ ...value, categories: next });
  };
  const toggleType = (type: ArenaQuestionType) => {
    const current = value.types ?? ARENA_QUESTION_TYPES;
    const exists = current.includes(type);
    const next = exists ? current.filter((item) => item !== type) : [...current, type];
    if (!next.length) return;
    onChange({ ...value, types: next });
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

      {!value.makeAnswer && (
        <div className="arena-field">
          <span className="arena-field-label">أنواع الأسئلة</span>
          <div className="arena-chips">
            {ARENA_QUESTION_TYPES.map((type) => (
              <button
                key={type}
                type="button"
                className={`arena-chip ${(value.types ?? ARENA_QUESTION_TYPES).includes(type) ? "on" : ""}`}
                onClick={() => toggleType(type)}
              >
                {TYPE_TITLE[type] ?? type}
              </button>
            ))}
          </div>
        </div>
      )}

      {value.categories.includes("quran") && (
        <div className="arena-field">
          <span className="arena-field-label">نطاق القرآن</span>
          <select
            className="arena-select"
            value={value.quranScope?.kind ?? "all"}
            onChange={(e) => {
              const kind = e.target.value as "all" | "surah" | "juz" | "range";
              if (kind === "all") onChange({ ...value, quranScope: { kind: "all" } });
              else if (kind === "surah") onChange({ ...value, quranScope: { kind: "surah", surahs: [1] } });
              else if (kind === "juz") onChange({ ...value, quranScope: { kind: "juz", juzs: [1] } });
              else onChange({ ...value, quranScope: { kind: "range", fromSurah: 1, fromAyah: 1, toSurah: 2, toAyah: 286 } });
            }}
          >
            <option value="all">القرآن كاملاً</option>
            <option value="surah">سور محددة (اختيار متعدد + بحث)</option>
            <option value="juz">أجزاء محددة (اختيار متعدد)</option>
            <option value="range">مدى قرآني محدد (من/إلى)</option>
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
          {value.quranScope?.kind === "range" && (
            <RangePicker
              value={value.quranScope}
              onChange={(range) => onChange({ ...value, quranScope: range })}
            />
          )}
        </div>
      )}

      <div className="arena-field">
        <span className="arena-field-label">المستوى — عشرة مستويات</span>
        <div className="arena-levels">
          {ARENA_DIFFICULTY.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`arena-level ${normalizeConfig(value).difficulty === item.id ? "on" : ""}`}
              title={item.hint}
              onClick={() => onChange({ ...value, difficulty: item.id })}
            >
              <strong>{item.title}</strong>
              <span>{arenaLevelSpec(item.id).level}</span>
            </button>
          ))}
        </div>
        <p className="arena-level-hint">
          {arenaLevelSpec(value.difficulty).hint} · أنواع هذا المستوى:{" "}
          {arenaLevelSpec(value.difficulty).types.map((type) => TYPE_TITLE[type] ?? type).join("، ")}
        </p>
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
            max={50}
            value={value.capacity}
            onChange={(event) => onChange({ ...value, capacity: Number(event.target.value) })}
          />
        </label>
      )}

      {allowMakeAnswer && (
        <label className="arena-switch">
          <input
            type="checkbox"
            checked={value.makeAnswer === true}
            onChange={(event) => onChange({ ...value, makeAnswer: event.target.checked })}
          />
          <span>اصنع الإجابة: كل لاعب يكتب إجابة مموّهة غير صحيحة، وعندما يجهز الجميع تُعرض الإجابات مع الصحيحة ويختار منها الجميع — ومن يختار إجابة لاعب آخر يُحتسب لصاحبها نقاط</span>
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
  const [typed, setTyped] = useState("");
  const startRef = useRef(Date.now());

  useEffect(() => {
    setSent(null);
    setPicked([]);
    setTyped("");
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

  if (question.type === "write") {
    return (
      <div className="arena-answer arena-write">
        <label className="arena-field">
          <span className="arena-field-label">اكتب الإجابة</span>
          <input
            className="arena-write-input"
            dir="rtl"
            autoComplete="off"
            value={typed}
            disabled={locked}
            placeholder="اكتب هنا…"
            onChange={(event) => setTyped(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") submit(typed.trim());
            }}
          />
        </label>
        <button type="button" className="arena-primary" disabled={locked || typed.trim().length < 1} onClick={() => submit(typed.trim())}>
          {submitted ? "تم الإرسال" : "إرسال الإجابة"}
        </button>
      </div>
    );
  }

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

function ChatBox({
  messages,
  meId,
  onSend,
  busy,
  title = "دردشة المتسابقين",
}: {
  messages: ArenaChatMessage[];
  meId: string;
  onSend: (text: string) => void;
  busy?: boolean;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const listRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!open) return;
    const list = listRef.current;
    if (list) list.scrollTop = list.scrollHeight;
  }, [messages.length, open]);
  const send = () => {
    const value = text.trim().slice(0, 240);
    if (!value) return;
    onSend(value);
    setText("");
  };
  return (
    <>
      <button type="button" className="arena-chat-bar" onClick={() => setOpen(true)} aria-label={title}>
        <span aria-hidden="true">💬</span>
        <span>{title}</span>
        <strong>{messages.length}</strong>
      </button>
      {open && (
        <div className="arena-chat-float" role="dialog" aria-modal="true" aria-label={title}>
          <div className="arena-chat-head">
            <span>{title}</span>
            <button type="button" className="ghost-button" onClick={() => setOpen(false)} aria-label="إغلاق الدردشة">
              <Icon name="x" size={16} />
            </button>
          </div>
          <div className="arena-chat-list" ref={listRef}>
            {messages.length === 0 && <p className="muted">لا رسائل بعد — ابدأ الحديث مع المتسابقين.</p>}
            {messages.map((message) => (
              <div key={message.id} className={`arena-chat-row ${message.userId === meId ? "me" : ""}`}>
                <strong>{message.name}</strong>
                <span>{message.text}</span>
              </div>
            ))}
          </div>
          <form
            className="arena-chat-form"
            onSubmit={(event) => {
              event.preventDefault();
              send();
            }}
          >
            <input
              value={text}
              maxLength={240}
              dir="auto"
              placeholder="اكتب رسالة…"
              onChange={(event) => setText(event.target.value)}
            />
            <button type="submit" className="arena-primary" disabled={busy || !text.trim()}>
              إرسال
            </button>
          </form>
        </div>
      )}
    </>
  );
}

function CraftBox({
  question,
  crafts,
  disabled,
  busy,
  onSubmit,
}: {
  question: ModelQuestion;
  crafts: ArenaCraft[];
  disabled?: boolean;
  busy?: boolean;
  onSubmit: (text: string) => void;
}) {
  const [text, setText] = useState("");
  const submitted = crafts.some((row) => row.mine);
  useEffect(() => {
    setText("");
  }, [question.id]);
  return (
    <div className="arena-answer arena-craft">
      <p className="arena-craft-hint">
        اصنع إجابة خاطئة مقنعة لهذا السؤال؛ ستُعرض مع الإجابة الصحيحة ويختار منها الجميع. من يختار إجابتك يحصل لك على ٦٠ نقطة.
      </p>
      {!submitted && (
        <>
          <label className="arena-field">
            <span className="arena-field-label">إجابتك المموّهة (غير صحيحة)</span>
            <input
              className="arena-write-input"
              dir="rtl"
              autoComplete="off"
              maxLength={300}
              value={text}
              disabled={disabled}
              placeholder="اكتب إجابة خاطئة تشبه الصحيحة…"
              onChange={(event) => setText(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && text.trim().length >= 2) onSubmit(text.trim());
              }}
            />
          </label>
          <button
            type="button"
            className="arena-primary"
            disabled={disabled || busy || text.trim().length < 2}
            onClick={() => onSubmit(text.trim())}
          >
            {busy ? "جارٍ الإرسال…" : "أرسل إجابتك المصنوعة"}
          </button>
        </>
      )}
      {submitted && <p className="arena-answer-note ok">تم إرسال إجابتك ✓ — بانتظار بقية اللاعبين…</p>}
      <div className="arena-craft-status">
        {crafts.map((row) => (
          <span key={row.userId} className="arena-pill">
            {row.mine ? "أنت" : row.name} ✓
          </span>
        ))}
        <span className="muted">أرسل {crafts.length} من اللاعبين — تبدأ الاختيارات عندما يجهز الجميع.</span>
      </div>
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
  chat,
  onChat,
  chatBusy,
  onCraft,
  craftBusy,
}: {
  model: MatchModel;
  meId: string;
  answeredIds: string[];
  onAnswer: (choice: string, elapsedMs: number) => void;
  onLeave: () => void;
  error: string;
  busy: boolean;
  chat?: ArenaChatMessage[];
  onChat?: (text: string) => void;
  chatBusy?: boolean;
  onCraft?: (text: string) => void;
  craftBusy?: boolean;
}) {
  const question = model.question;
  const craftPhase = Boolean(model.config.makeAnswer && model.phase === "craft" && !model.revealed);
  const craftedAnswers = (model.crafts ?? []).filter((row) => row.text);
  const me = model.players.find((player) => player.id === meId);
  const myResult = model.results.find((row) => row.id === meId);
  const sorted = [...model.players].sort(
    (a, b) => b.score - a.score || b.correct - a.correct || a.avgMs - b.avgMs,
  );
  const total = effectiveTimer({ ...question, seconds: model.seconds ?? question?.seconds }, model.config.timer);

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
            <span className="arena-q-type">{typeTitle(question?.type)}</span>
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
          {craftedAnswers.length > 0 && (
            <div className="arena-craft-list">
              <span className="arena-field-label">الإجابات المصنوعة</span>
              {craftedAnswers.map((row) => (
                <span key={row.userId} className="arena-pill">
                  {row.mine ? "أنت" : row.name}: {row.text}
                </span>
              ))}
            </div>
          )}
          <div className="arena-round-results">
            {model.results.map((row) => (
              <div key={row.id} className={`arena-result-chip ${row.correct ? "ok" : row.answered ? "bad" : "skip"}`}>
                <span>{row.name}{row.id === meId ? " (أنت)" : ""}</span>
                {model.config.makeAnswer && (
                  <em className="arena-result-answer">{row.answered ? row.choice : "لم يجب"}</em>
                )}
                <strong>{row.correct ? `+${row.points}` : row.answered ? "٠" : "لم يجب"}</strong>
              </div>
            ))}
          </div>
          <p className="arena-next-hint">السؤال التالي بعد لحظات…</p>
        </div>
      ) : (
        <div className={`arena-question-card ${craftPhase ? "craft" : ""}`}>
          <div className="arena-q-head">
            <div>
              <span className="arena-q-index">سؤال {model.index + 1} من {model.total}</span>
              <span className="arena-q-type">
                {craftPhase ? "اصنع الإجابة" : typeTitle(question?.type)}
              </span>
            </div>
            <TimerRing remaining={model.remaining} total={total} />
          </div>
          <p className="arena-prompt">{question?.prompt}</p>
          {question && craftPhase && onCraft ? (
            <CraftBox
              question={question}
              crafts={model.crafts ?? []}
              disabled={busy}
              busy={craftBusy}
              onSubmit={onCraft}
            />
          ) : question ? (
            <QuestionBody
              question={question}
              resetKey={`${model.code}-${model.index}-${question.id}-${model.phase ?? "answer"}`}
              disabled={busy}
              revealed={false}
              onAnswer={onAnswer}
            />
          ) : null}
          {!craftPhase && (
            <p className="arena-wait-note">
              {myResult ? "أجبت — بانتظار بقية اللاعبين…" : "اختر إجابتك قبل انتهاء الوقت"}
            </p>
          )}
        </div>
      )}

      {error && <p className="arena-error">{error}</p>}

      {onChat && (
        <>
          <div className="arena-bottom-nav" role="navigation" aria-label="شريط المباراة السفلي">
            <button type="button" onClick={onLeave}><Icon name="arrow-right" size={16} /> خروج</button>
            <span>جولة {model.index + 1} / {model.total}</span>
            <strong>{me ? `${me.score} نقطة` : ""}</strong>
          </div>
          <ChatBox messages={chat ?? []} meId={meId} onSend={onChat} busy={chatBusy} />
        </>
      )}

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

/**
 * كأس التتويج: مجسم WebGL حقيقي (ذهب/فضة/برونز حسب النتيجة) مع دوران
 * ورفع ناعم، وبديل CSS خفيف إذا كان WebGL غير متاح.
 */
function Trophy3D({ outcome }: { outcome: "win" | "lose" | "draw" }) {
  if (hasWebGL()) {
    return (
      <div className={`arena-trophy3d ${outcome}`} aria-hidden="true">
        <SceneStage kind="trophy" outcome={outcome} />
      </div>
    );
  }
  return (
    <div className={`arena-trophy3d ${outcome}`} aria-hidden="true">
      <div className="arena-cup-scene">
        <div className="arena-cup">
          <span className="arena-cup-handle left" />
          <span className="arena-cup-handle right" />
          <span className="arena-cup-bowl" />
          <span className="arena-cup-stem" />
          <span className="arena-cup-base" />
          <span className="arena-cup-shine" />
        </div>
        <span className="arena-cup-spark s1">✦</span>
        <span className="arena-cup-spark s2">✧</span>
        <span className="arena-cup-spark s3">✦</span>
      </div>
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
  review,
}: {
  config: ArenaConfig;
  rows: ModelPlayer[];
  meId: string;
  onHome: () => void;
  onAgain: () => void;
  onReview?: () => void;
  modeLabel: string;
  review?: ArenaReview | null;
}) {
  const ranking = [...rows].sort((a, b) => b.score - a.score || b.correct - a.correct || a.avgMs - b.avgMs);
  const winner = ranking[0];
  const me = ranking.find((player) => player.id === meId);
  const draw = ranking.length > 1 && ranking[0].score === ranking[1].score;
  const outcome: "win" | "lose" | "draw" = draw ? "draw" : me && winner && winner.id === me.id ? "win" : "lose";
  useEffect(() => {
    if (outcome === "win") celebrate("challenge", "فوز في تحدي الجماعة");
  }, [outcome]);
  return (
    <div className={`page arena-page arena-outcome-${outcome}`}>
      <div className={`arena-result-hero ${outcome}`}>
        <span className="arena-eyebrow">{modeLabel}</span>
        <Trophy3D outcome={outcome} />
        <p className="arena-outcome-title">
          {outcome === "win" ? "🏆 فوز مستحق" : outcome === "draw" ? "🤝 تعادل مثير" : "💪 الجولة القادمة أفضل"}
        </p>
        {outcome === "win" && <p className="arena-celebrate-emoji" aria-label="تهنئة بالفوز">🎉🎊💥🎇🎆🪅🎈🎂</p>}
        <h2>{draw ? "تعادل: " : "الفائز: "}{winner?.name ?? "—"}</h2>
        <p>{winner ? `${winner.score} نقطة · ${winner.correct} إجابة صحيحة` : ""}</p>
        {me && <p className="arena-my-rank">ترتيبك {ranking.indexOf(me) + 1} من {ranking.length} · {me.score} نقطة</p>}
        {me && (
          <div className="arena-result-stats">
            <span><strong>{me.correct}</strong> صحيحة</span>
            <span><strong>{me.wrong}</strong> خاطئة</span>
            <span><strong>{me.unanswered}</strong> بلا إجابة</span>
            <span><strong>{formatMs(me.avgMs)}</strong> متوسط</span>
          </div>
        )}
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
        {config.makeAnswer && <span>اصنع الإجابة</span>}
      </div>
      {review && (
        <div className="arena-review-page">
          <div className="arena-section-head">
            <h2>الإجابات الصحيحة ومراجعة الأسئلة</h2>
            <span>{review.questions.length} سؤالًا</span>
          </div>
          <ReviewList review={review} />
        </div>
      )}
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

function normalizeArenaCode(raw: string): string {
  let code = String(raw ?? "").trim();
  try {
    const url = new URL(code);
    code = url.searchParams.get("arena") ?? code;
  } catch {
    /* رمز مباشر */
  }
  return code.trim().toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
}

function CodeScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  /* callback في مرجع: لا نعيد تشغيل الكاميرا مع كل تحديث للواجهة. */
  const onCodeRef = useRef(onCode);
  onCodeRef.current = onCode;
  const [msg, setMsg] = useState("جارٍ تشغيل الكاميرا…");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let stream: MediaStream | null = null;
    let timer = 0;
    let cancelled = false;
    let busy = false;

    const stop = () => {
      cancelled = true;
      if (timer) window.clearInterval(timer);
      stream?.getTracks().forEach((track) => track.stop());
      stream = null;
    };

    const handle = (raw: string) => {
      const code = normalizeArenaCode(raw);
      if (!code || code.length < 4) return;
      stop();
      setMsg(`تم قراءة الرمز: ${code}`);
      onCodeRef.current(code);
    };

    const scanFrame = async () => {
      const video = videoRef.current;
      if (cancelled || busy || !video) return;
      if (!video.videoWidth || !video.videoHeight) return;
      busy = true;
      try {
        const Detector = (window as unknown as {
          BarcodeDetector?: new (opts: { formats: string[] }) => { detect: (src: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> };
        }).BarcodeDetector;
        if (Detector) {
          const detector = new Detector({ formats: ["qr_code"] });
          const codes = await detector.detect(video);
          if (codes[0]?.rawValue) return handle(codes[0].rawValue);
        }
        /* احتياطي لكل المتصفحات (iOS Safari) بلا BarcodeDetector. */
        const canvas = canvasRef.current;
        const context = canvas?.getContext("2d", { willReadFrequently: true });
        if (canvas && context) {
          const width = Math.min(640, video.videoWidth);
          const height = Math.max(1, Math.round((video.videoHeight / video.videoWidth) * width));
          canvas.width = width;
          canvas.height = height;
          context.drawImage(video, 0, 0, width, height);
          const image = context.getImageData(0, 0, width, height);
          const found = jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" });
          if (found?.data) return handle(found.data);
        }
      } catch {
        /* أكمل المحاولة */
      } finally {
        busy = false;
      }
    };

    const start = async () => {
      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          setFailed(true);
          setMsg("هذا المتصفح لا يسمح بالكاميرا — اكتب الرمز يدويًا أو افتح التطبيق على HTTPS.");
          return;
        }
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } },
          audio: false,
        });
        if (cancelled) {
          stream.getTracks().forEach((track) => track.stop());
          return;
        }
        const video = videoRef.current;
        if (!video) return;
        video.srcObject = stream;
        video.setAttribute("playsinline", "true");
        try {
          await video.play();
        } catch {
          /* بعض المتصفحات تحتاج نقرة؛ يبدأ التشغيل تلقائيًا لأنه muted */
        }
        setMsg("وجّه الكاميرا إلى رمز QR في دعوة الغرفة.");
        timer = window.setInterval(() => void scanFrame(), 260);
      } catch (reason) {
        const name = reason instanceof Error ? reason.name : "";
        setFailed(true);
        setMsg(
          name === "NotAllowedError" || name === "SecurityError"
            ? "لم يُسمح بالكاميرا. اسمح بالوصول للكاميرا من إعدادات المتصفح ثم أعد المحاولة."
            : name === "NotFoundError" || name === "OverconstrainedError"
              ? "لم يُعثر على كاميرا متاحة على هذا الجهاز."
              : "تعذّر تشغيل الكاميرا — اكتب الرمز يدويًا.",
        );
      }
    };

    void start();
    return stop;
  }, []);

  return (
    <div className="arena-card arena-scan">
      <video ref={videoRef} className="arena-scan-video" autoPlay playsInline muted />
      <canvas ref={canvasRef} style={{ display: "none" }} />
      <p className="muted">{msg}</p>
      {failed && <p className="arena-note">يمكنك أيضًا لصق رابط الدعوة كاملًا؛ سيُستخرج الرمز تلقائيًا.</p>}
      <button type="button" className="ghost-button" onClick={onClose}>
        <Icon name="x" size={14} /> إغلاق الماسح
      </button>
    </div>
  );
}

export default function ChallengeArena({ account }: { account: Account }) {
  const [screen, setScreen] = useState<Screen>("hub");
  const [panel, setPanel] = useState<Panel>(null);
  const [config, setConfig] = useState<ArenaConfig>({ ...DEFAULT_CONFIG });
  const [localConfig, setLocalConfig] = useState<ArenaConfig>({ ...DEFAULT_CONFIG, capacity: 4 });
  /* خصم الذكاء الاصطناعي: يُعرض عندما لا يوجد خصم بشري في المباراة العامة. */
  const [aiMatch, setAiMatch] = useState(false);
  const [publicStartsIn, setPublicStartsIn] = useState(0);
  const [bankStats, setBankStats] = useState<ArenaBankStats | null>(null);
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
  /* إحصاءات البنك الحقيقية من قاعدة البيانات (الهدف مقابل المخزَّن والمتحقق). */
  useEffect(() => {
    let alive = true;
    arenaBankStats()
      .then((stats) => { if (alive) setBankStats(stats); })
      .catch(() => undefined);
    return () => { alive = false; };
  }, []);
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
  const [historyOpen, setHistoryOpen] = useState<string | null>(null);
  const [savedMatch, setSavedMatch] = useState<ArenaHistory | null>(null);
  const [scanOpen, setScanOpen] = useState(false);
  const [chatBusy, setChatBusy] = useState(false);
  const [craftBusy, setCraftBusy] = useState(false);
  const aiAnswerRef = useRef<{ index: number; choice: string | null; ms: number } | null>(null);
  const offsetRef = useRef(0);
  const [onlineMode, setOnlineMode] = useState<"public" | "private">("public");
  const [answeredIds, setAnsweredIds] = useState<string[]>([]);
  const [review, setReview] = useState<ArenaReview | null>(null);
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

  /*
   * إصلاح «انتهت جلسة الضيف»: إذا رفض الخادم الرمز المحفوظ فورًا
   * تُنشأ هوية ضيف جديدة تلقائيًا وتُعاد العملية مرة واحدة، دون مطالبة اللاعب.
   */
  const isUnauthenticated = (reason: unknown) =>
    String(reason).includes("UNAUTHENTICATED") ||
    (typeof reason === "object" && reason !== null && "code" in reason && (reason as { code?: string }).code === "UNAUTHENTICATED");

  const recoverGuestIdentity = async (): Promise<ArenaGuestProfile> => {
    const candidate = (guest?.name || identityName || displayName || "ضيف").trim().slice(0, 24);
    const safeName = candidate.length >= 2 ? candidate : "ضيف";
    const profile = await ensureArenaGuest(
      safeName,
      identityAvatar || guest?.avatar || "star",
      null,
      true,
    );
    setGuest(profile);
    saveArenaGuest(profile);
    if (profile?.token) onlineTokenRef.current = profile.token;
    return profile;
  };

  const withGuestRetry = async <T,>(
    call: (token: string | null | undefined) => Promise<T>,
  ): Promise<T> => {
    const token = guestMode ? onlineTokenRef.current ?? guest?.token ?? null : undefined;
    try {
      return await call(token);
    } catch (reason) {
      if (guestMode && isUnauthenticated(reason)) {
        const fresh = await recoverGuestIdentity();
        return call(fresh.token);
      }
      throw reason;
    }
  };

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
    /* المباراة العامة: عدد المتسابقين تلقائي (لا يختاره المستخدم). */
    /* المباراة العامة: أسئلة الأرقام محجوبة ولا وضع «اصنع الإجابة»، وعدد المتسابقين تلقائي. */
    const roomConfig: ArenaConfig =
      mode === "public"
        ? {
            ...config,
            capacity: PUBLIC_CAPACITY,
            allowNumbers: false,
            makeAnswer: false,
            craft: false,
            types: (config.types ?? ARENA_QUESTION_TYPES).filter((type) => type !== "numbers"),
          }
        : { ...config, allowNumbers: true, craft: config.makeAnswer === true };
    /* في وضع «اصنع الإجابة» نُبقي أنواع الأسئلة كما هي ليبني الخادم الخيارات من إجابات اللاعبين. */
    const bankConfig: ArenaConfig = roomConfig.craft ? { ...roomConfig, makeAnswer: false } : roomConfig;
    setBusy(true);
    setError("");
    try {
      const qPlayerId = guestMode ? profile?.id ?? guest?.id ?? account.id : account.id;
      const questions = await buildArenaQuestions(bankConfig, roomConfig.count, qPlayerId);
      const next = await arenaApi("create", {
        mode,
        name: profile?.name ?? displayName,
        avatar: profile?.avatar ?? "star",
        config: { ...roomConfig, questionCount: roomConfig.count } as any,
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
      setConfig(roomConfig);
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
          const retryQuestions = await buildArenaQuestions(bankConfig, roomConfig.count, qPlayerId);
          const next = await arenaApi("create", { mode, name: recovered.name, avatar: recovered.avatar, config: { ...roomConfig, questionCount: roomConfig.count } as any, questions: retryQuestions, useBank: true }, retryToken);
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
      const next = await withGuestRetry((token) => arenaApi("state", { code }, token));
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
    setReview(null);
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
    if (!room || busy) return;
    setBusy(true);
    setError("");
    try {
      /* المباراة العامة: إذا لم يوجد خصم بشري يُضاف منافس ذكاء اصطناعي تلقائيًا. */
      const withAi = onlineMode === "public" && (room.players?.length ?? 0) < 2;
      const next = await withGuestRetry((token) =>
        arenaApi("start", { code: room.room.code, ai: withAi }, token),
      );
      setRoom(next);
      setScreen("match");
    } catch (reason) {
      setErr(reason);
    } finally {
      setBusy(false);
    }
  };

  const addAiOpponent = async () => {
    if (!room || busy) return;
    setBusy(true);
    setError("");
    try {
      const next = await withGuestRetry((token) => arenaApi("addai", { code: room.room.code }, token));
      setRoom(next);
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
      const hostConfig: ArenaConfig =
        onlineMode === "private"
          ? { ...nextConfig, allowNumbers: true, craft: nextConfig.makeAnswer === true }
          : nextConfig;
      const bankConfig: ArenaConfig = hostConfig.craft ? { ...hostConfig, makeAnswer: false } : hostConfig;
      const questions = await buildArenaQuestions(bankConfig, hostConfig.count, qPlayerId);
      await withGuestRetry((token) => arenaApi("questions", { code: room.room.code, questions }, token));
      const next = await withGuestRetry((token) =>
        arenaApi("config", { code: room.room.code, config: hostConfig }, token),
      );
      setConfig(hostConfig);
      setRoom(next);
      setPanel(null);
    } catch (reason) {
      setErr(reason);
    } finally {
      setBusy(false);
    }
  };

  /*
   * المباراة العامة: انضمام تلقائي لأي عدد من اللاعبين ثم بدء تلقائي بعد
   * مهلة قصيرة تجمع الجميع على نفس الأسئلة في الوقت نفسه. ومن لا يجد
   * خصمًا بشريًا يبدأ فورًا ضد منافس الذكاء الاصطناعي.
   */
  const publicPlayersCount = room?.players.length ?? 0;
  const publicRoomCode = room?.room.code ?? "";
  const publicWaiting = Boolean(
    room && screen === "lobby" && onlineMode === "public" && room.room.status === "waiting" && room.room.isHost,
  );
  useEffect(() => {
    if (!publicWaiting) {
      setPublicStartsIn(0);
      return;
    }
    setPublicStartsIn(20);
    const timer = window.setInterval(() => {
      setPublicStartsIn((value) => (value > 0 ? value - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [publicWaiting, publicRoomCode, publicPlayersCount]);

  useEffect(() => {
    if (publicStartsIn !== 0 || !publicWaiting) return;
    void startMatch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [publicStartsIn, publicWaiting]);

  const pollState = useCallback(async (code: string) => {
    try {
      const [next, progress] = await Promise.all([
        withGuestRetry((token) => arenaApi("state", { code }, token)),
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
      seconds: state.timer,
      phase: state.phase,
      crafts: state.crafts,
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

  /* دخول شاشة النتائج المنفصلة: تُجلب مراجعة الأسئلة تلقائيًا. */
  useEffect(() => {
    if (screen !== "results") return;
    const code = room?.room.code;
    if (!code || review) return;
    void arenaReview(code, onlineRequestToken)
      .then(setReview)
      .catch(() => undefined);
  }, [screen, room?.room.code, onlineRequestToken, review]);

  const sendChat = async (text: string) => {
    if (!room) return;
    setChatBusy(true);
    try {
      const next = await withGuestRetry((token) => arenaApi("chat", { code: room.room.code, text }, token));
      setRoom(next);
    } catch (reason) {
      setErr(reason);
    } finally {
      setChatBusy(false);
    }
  };

  const craftOnline = async (choice: string) => {
    if (!room) return;
    setCraftBusy(true);
    setError("");
    try {
      const next = await withGuestRetry((token) =>
        arenaApi("craft", { code: room.room.code, index: room.room.index, choice }, token),
      );
      setRoom(next);
    } catch (reason) {
      setErr(reason);
      void pollState(room.room.code);
    } finally {
      setCraftBusy(false);
    }
  };

  const answerOnline = async (choice: string, elapsedMs: number) => {
    if (!room) return;
    setError("");
    try {
      const next = await withGuestRetry((token) =>
        arenaApi("answer", {
          code: room.room.code,
          index: room.room.index,
          choice,
          elapsedMs,
        }, token),
      );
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
    setAiMatch(false);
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

  /* ------------------- خصم الذكاء الاصطناعي ------------------- */
  const startAiMatch = async () => {
    setBusy(true);
    setError("");
    try {
      if (room) {
        try {
          await arenaApi("leave", { code: room.room.code }, onlineRequestToken);
        } catch {
          /* ignore */
        }
      }
      onlineTokenRef.current = null;
      setRoom(null);
      const aiConfig: ArenaConfig = { ...localConfig, capacity: 2 };
      const questions = await buildArenaQuestions(aiConfig, aiConfig.count);
      const meName = displayName.trim() || "أنت";
      setLocalConfig(aiConfig);
      setAiMatch(true);
      setLocalNames([meName, `ذكاء اصطناعي · ${arenaAiProfile(aiConfig.difficulty).label}`]);
      setLocalAvatars([guest?.avatar ?? "star", "lantern"]);
      setLocalQuestions(questions);
      setLocalIndex(0);
      setLocalTurn(0);
      setTurnReady(true);
      aiAnswerRef.current = null;
      setLocalRevealed(false);
      setLocalAnswers(Array.from({ length: 2 }, () => null));
      setLocalScores([0, 0]);
      setLocalCorrect([0, 0]);
      setLocalWrong([0, 0]);
      setLocalUnanswered([0, 0]);
      setLocalTotalMs([0, 0]);
      setLocalReview([]);
      setLocalReviewOpen(false);
      setScreen("localPlay");
      setPanel(null);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "تعذّر تجهيز مباراة الذكاء الاصطناعي.");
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
    if (aiMatch) {
      /* الذكاء الاصطناعي أجاب في الخلفية قبل ظهور النتيجة. */
      const stored = aiAnswerRef.current?.index === localIndex ? aiAnswerRef.current : null;
      const ai = stored ?? arenaAiAnswer(localQuestion, arenaAiProfile(localConfig.difficulty, localConfig.timer), localConfig.timer);
      answers[1] = ai.choice ? { choice: ai.choice, ms: ai.ms } : null;
    }
    setLocalAnswers(answers);
    if (!aiMatch && localTurn + 1 < localNames.length) {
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
      const isCorrect = Boolean(answer && answersMatch(answer.choice, localQuestion.answer));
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
        mode: aiMatch ? "ai" : "same-device",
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
    setTurnReady(Boolean(aiMatch));
    aiAnswerRef.current = null;
    setLocalRevealed(false);
    setLocalAnswers(Array.from({ length: localNames.length }, () => null));
  };

  /* الذكاء الاصطناعي يحل السؤال في الخلفية فورًا، دون دور منفصل أو إعادة عرض السؤال. */
  useEffect(() => {
    if (!aiMatch || screen !== "localPlay" || localRevealed || !localQuestion || !turnReady) return;
    if (aiAnswerRef.current?.index === localIndex) return;
    const profile = arenaAiProfile(localConfig.difficulty, localConfig.timer);
    aiAnswerRef.current = { index: localIndex, ...arenaAiAnswer(localQuestion, profile, localConfig.timer) };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [aiMatch, screen, localRevealed, turnReady, localIndex, localQuestion, localConfig.difficulty, localConfig.timer]);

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
        chat={room?.room.chat ?? []}
        onChat={sendChat}
        chatBusy={chatBusy}
        onCraft={craftOnline}
        craftBusy={craftBusy}
      />
    );
  }

  if (screen === "results" && onlineModel) {
    return (
      <ResultsBoard
        config={onlineModel.config}
        rows={onlineModel.ranking}
        meId={myOnlineId}
        modeLabel={onlineMode === "public" ? "مباراة عامة" : "غرفة خاصة"}
        review={review}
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
      />
    );
  }

  if (screen === "savedResult" && savedMatch) {
    return (
      <div className="page arena-page">
        <div className="arena-top">
          <button type="button" className="ghost-button" onClick={() => { setSavedMatch(null); setScreen("hub"); }}>
            <Icon name="arrow-right" size={16} /> التحديات
          </button>
          <span className="arena-eyebrow"><Icon name="trophy" size={14} /> نتيجة مباراة محفوظة</span>
        </div>
        <div className="arena-result-hero">
          <span className="arena-eyebrow">
            {savedMatch.mode === "public" ? "مباراة عامة" : savedMatch.mode === "private" ? "غرفة خاصة" : savedMatch.mode === "ai" ? "ضد الذكاء الاصطناعي" : savedMatch.mode === "local-wifi" ? "شبكة محلية" : "جهاز واحد"}
            {" · "}
            {new Date(savedMatch.at).toLocaleString("ar")}
          </span>
          <div className="arena-trophy"><Icon name="trophy" size={42} /></div>
          <h2>الفائز: {savedMatch.players[0]?.name ?? "—"}</h2>
          <p>{savedMatch.players[0]?.score ?? 0} نقطة</p>
          <p className="arena-my-rank">ترتيبك {savedMatch.rank} من {savedMatch.players.length} · {savedMatch.myScore} نقطة</p>
        </div>
        <div className="arena-ranking-card">
          {savedMatch.players.map((player, index) => (
            <div key={`${player.name}-${index}`} className={`arena-rank-row rank-${index + 1} ${(index + 1) === savedMatch.rank ? "me" : ""}`}>
              <span className="arena-medal">{index === 0 ? "🥇" : index === 1 ? "🥈" : index === 2 ? "🥉" : index + 1}</span>
              <ArenaAvatar avatar={player.avatar} name={player.name} />
              <div className="arena-rank-info">
                <strong>{player.name}</strong>
                <span>{player.correct} صحيحة · {player.wrong} خاطئة · {player.unanswered} بلا إجابة · {formatMs(player.avgMs)}</span>
              </div>
              <strong className="arena-rank-score">{player.score}</strong>
            </div>
          ))}
        </div>
        <div className="arena-summary-chips">
          {savedMatch.categories.map((id) => <span key={id}>{CATEGORY_TITLE[id] ?? id}</span>)}
        </div>
        <div className="arena-actions">
          <button
            type="button"
            className="ghost-button arena-wide"
            onClick={() => {
              setStore(deleteArenaResult(ownerId, savedMatch.id));
              setSavedMatch(null);
              setScreen("hub");
            }}
          >
            <Icon name="x" size={16} /> حذف هذه المباراة من السجل
          </button>
          <button type="button" className="arena-primary" onClick={() => { setSavedMatch(null); setScreen("hub"); }}>
            <Icon name="home" size={16} /> عودة إلى التحديات
          </button>
        </div>
      </div>
    );
  }

  if (screen === "localResults") {
    return (
      <>
        <ResultsBoard
          config={localConfig}
          rows={localRows}
          meId="local-0"
          modeLabel={aiMatch ? "ضد الذكاء الاصطناعي" : "تحدي جهاز واحد"}
          onHome={() => {
            setAiMatch(false);
            setScreen("hub");
            setPanel(null);
          }}
          onAgain={() => {
            const wasAi = aiMatch;
            setAiMatch(false);
            if (wasAi) {
              void startAiMatch();
            } else {
              setScreen("localSetup");
            }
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
          <button
            type="button"
            className="ghost-button"
            onClick={() => {
              setAiMatch(false);
              setScreen(aiMatch ? "hub" : "localSetup");
            }}
          >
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
                const correct = Boolean(answer && answersMatch(answer.choice, localQuestion.answer));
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
            <span className="arena-eyebrow">{aiMatch ? "ضد الذكاء الاصطناعي" : "تحدي جهاز واحد"}</span>
            <h2>دور {localNames[localTurn] || `لاعب ${localTurn + 1}`}</h2>
            <p>
              {aiMatch && localTurn === 1
                ? "خصم الذكاء الاصطناعي يستعد للسؤال…"
                : "مرّر الجهاز إلى اللاعب التالي. لا تُظهر إجابة اللاعب السابق."}
            </p>
            {!(aiMatch && localTurn === 1) && (
              <button
                type="button"
                className="arena-primary"
                onClick={() => {
                  setTurnReady(true);
                }}
              >
                أنا جاهز — ابدأ السؤال
              </button>
            )}
          </div>
        ) : (
          <div className="arena-question-card">
            <div className="arena-q-head">
              <div>
                <span className="arena-q-index">دور <ArenaAvatar avatar={localAvatars[localTurn]} name={localNames[localTurn] ?? ""} /> {localNames[localTurn]}</span>
                <span className="arena-q-type">{categoryTitle(localQuestion.category)} · {difficultyTitle(localConfig.difficulty)}{localConfig.makeAnswer ? " · اصنع الإجابة" : ""}</span>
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
          <ConfigEditor value={localConfig} onChange={setLocalConfig} showCapacity={false} allowMakeAnswer />
          <button type="button" className="arena-primary" disabled={busy} onClick={() => void startLocal()}>
            {busy ? "جارٍ تجهيز الأسئلة…" : "ابدأ التحدي"}
          </button>
          <button type="button" className="ghost-button arena-wide" disabled={busy} onClick={() => void startAiMatch()}>
            <Icon name="sparkles" size={16} /> العب ضد الذكاء الاصطناعي ({arenaAiProfile(localConfig.difficulty).label})
          </button>
        </div>
        {error && <p className="arena-error">{error}</p>}
      </div>
    );
  }

  if (screen === "lobby" && room) {
    const players = room.players;
    const isHost = room.room.isHost;
    /* في المباراة العامة يمكن البدء حتى مع لاعب واحد: يُضاف منافس ذكاء اصطناعي. */
    const canStart = players.length >= 2 || onlineMode === "public";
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
                      setRoom(await withGuestRetry((token) => arenaApi("kick", { code: room.room.code, userId: player.id }, token)));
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
          {normalizeConfig(room.room.config).makeAnswer && <span>اصنع الإجابة</span>}
        </div>

        <ChatBox messages={room.room.chat ?? []} meId={myOnlineId} onSend={sendChat} busy={chatBusy} />

        {isHost && onlineMode === "private" && (
          <div className="arena-resume">
            <div>
              <strong>منافس الذكاء الاصطناعي</strong>
              <span>أضف منافسًا آليًا يلعب معكم في الغرفة الخاصة بمستوى {difficultyTitle(normalizeConfig(room.room.config).difficulty)}.</span>
            </div>
            <button type="button" className="ghost-button" disabled={busy} onClick={() => void addAiOpponent()}>
              <Icon name="plus" size={14} /> أضف منافس AI
            </button>
          </div>
        )}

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
                  setRoom(await withGuestRetry((token) => arenaApi("ready", { code: room.room.code, ready: !mePlayer?.ready }, token)));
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
                  setRoom(await withGuestRetry((token) => arenaApi("ready", { code: room.room.code, ready: !mePlayer?.ready }, token)));
                } catch (reason) {
                  setErr(reason);
                }
              }}
            >
              {mePlayer?.ready ? "لست جاهزًا" : "أنا جاهز (بدء تلقائي عند جاهزية الجميع)"}
            </button>
          )}
        </div>

        {onlineMode === "public" && (
          <div className="arena-wait-note">
            <p className="arena-note">
              {publicWaiting
                ? `بحث تلقائي عن خصوم… ينضم أي عدد من اللاعبين، وتبدأ المباراة تلقائيًا بعد ${publicStartsIn} ثانية إن لم ينضم أحد.`
                : "يشارك الجميع نفس الأسئلة في الوقت نفسه."}
            </p>
            {publicWaiting && (
              <div className="arena-resume">
                <div>
                  <strong>أو ابدأ الآن</strong>
                  <span>إن لم يوجد خصم بشري يُضاف منافس ذكاء اصطناعي تلقائيًا بنفس الأسئلة والوقت.</span>
                </div>
                <button type="button" className="arena-primary" disabled={busy} onClick={() => void startMatch()}>
                  {busy ? "جارٍ التجهيز…" : "ابدأ المباراة الآن"}
                </button>
              </div>
            )}
          </div>
        )}
        <p className="arena-note">
          المباراة العامة تفتح لأي عدد من اللاعبين خلال مهلة الانتظار ثم تبدأ تلقائيًا: الجميع يرى نفس الأسئلة في الوقت نفسه. عند غياب الخصم يعمل منافس الذكاء الاصطناعي.
        </p>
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
          <ConfigEditor value={config} onChange={setConfig} allowMakeAnswer={onlineMode === "private"} />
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
          <ConfigEditor value={config} onChange={setConfig} showCapacity={false} />
          <p className="arena-note">عدد المتسابقين تلقائي: ينضم من يريد خلال مهلة الانتظار ثم يبدأ الجميع معًا على نفس الأسئلة.</p>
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
        <h1>تنافس مباشر في القرآن الكريم</h1>
        <p>مباريات جماعية بعدد تلقائي: عامة ينضم إليها من يريد، أو غرفة خاصة بدعوة، أو بلا إنترنت على جهاز واحد أو شبكة محلية.</p>
        <div className="arena-stats">
          <span><strong>{store.played}</strong> مباراة</span>
          <span><strong>{store.wins}</strong> فوز</span>
          <span><strong>{store.history[0]?.players.length ?? 0}</strong> لاعبين آخر مباراة</span>
        </div>
      </div>

      <div className="arena-bank-card">
        <div className="arena-bank-head">
          <strong>بنك الأسئلة القرآنية</strong>
          <span>6 أنواع · 10 مستويات · 114 سورة</span>
        </div>
        <div className="arena-bank-grid">
          <span><strong>{bankStats ? bankStats.types : 6}</strong> أنواع</span>
          <span><strong>{bankStats ? bankStats.levels : 10}</strong> مستويات</span>
          <span><strong>{bankStats ? bankStats.verified.toLocaleString("en") : "—"}</strong> متحقق مخزَّن</span>
          <span><strong>{bankStats ? bankStats.unique.toLocaleString("en") : "—"}</strong> فريد</span>
          <span><strong>{bankStats ? bankStats.duplicates.toLocaleString("en") : "—"}</strong> مكرّر مرفوض</span>
          <span><strong>{bankStats ? bankStats.completion.toFixed(2) : "—"}%</strong> من الهدف</span>
        </div>
        {bankStats && (
          <p className="arena-note">
            الهدف {bankStats.target.toLocaleString("en")} سؤال (114 سورة × 6 أنواع × 10 مستويات × 1000).
            المخزَّن الفعلي المتحقق {bankStats.verified.toLocaleString("en")} سؤال، وسعة المولّد الحتمية{" "}
            {bankStats.capacity.toLocaleString("en")} خانة موزّعة على 114 سورة.
          </p>
        )}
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
                    <div className="arena-grid">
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
                <strong>{match.mode === "public" ? "مباراة عامة" : match.mode === "private" ? "غرفة خاصة" : match.mode === "local-wifi" ? "شبكة محلية" : match.mode === "ai" ? "ضد الذكاء الاصطناعي" : "جهاز واحد"}</strong>
                <span>{match.players.length} لاعبين · {match.myScore} نقطة · {new Date(match.at).toLocaleDateString("ar")}</span>
              </div>
              <ArenaAvatar avatar={match.players[0]?.avatar} name={match.players[0]?.name ?? ""} />
              <span className="arena-history-winner">{match.players[0]?.name}</span>
              <button
                type="button"
                className="ghost-button"
                title="عرض نتيجة المباراة"
                onClick={() => {
                  setSavedMatch(match);
                  setScreen("savedResult");
                }}
              >
                <Icon name="eye" size={14} />
              </button>
              <button
                type="button"
                className="ghost-button"
                title="حذف المباراة"
                onClick={() => {
                  setStore(deleteArenaResult(ownerId, match.id));
                  if (historyOpen === match.id) setHistoryOpen(null);
                }}
              >
                <Icon name="x" size={14} />
              </button>

          </div>
          ))}
        </div>
      )}

      <div className="arena-note">
كل الأسئلة من آيات القرآن الكريم وسوره فقط، على ستة أنواع: اختيار متعدد، أكمل الآية، متشابهات، رتّب الآيات، معاني وتفسير، واكتشف الخطأ — مع عشرة مستويات صعوبة (كل مستوى أنواعه ووقته وخياراته وذكاءه الاصطناعي الخاص)، ونطاق قرآني تختاره (القرآن كاملًا أو سور أو أجزاء أو مدى من/إلى). لا أسئلة دينية عامة خارج المصحف، ولا تكرار لنفس اللاعب، والوقت يتسع حسب طول الآيات، والخيارات متشابهة ومبعثرة. الوقت والتصحيح والنقاط في المباريات الأونلاين على الخادم.
      </div>
      {error && <p className="arena-error">{error}</p>}

      {panel === "private" && (
        <div className="arena-sheet" role="dialog" aria-modal="true">
          <div className="arena-sheet-card">
            <div className="arena-sheet-head">
              <h3>إعداد الغرفة الخاصة</h3>
              <button type="button" className="ghost-button" onClick={() => setPanel(null)}><Icon name="x" size={16} /></button>
            </div>
            <ConfigEditor value={config} onChange={setConfig} allowMakeAnswer />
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
            <button type="button" className="ghost-button" disabled={busy} onClick={() => setScanOpen((value) => !value)}>
              <Icon name="eye" size={16} /> {scanOpen ? "إغلاق الماسح" : "مسح الباركود بالكاميرا"}
            </button>
            {scanOpen && (
              <CodeScanner
                onCode={(code) => {
                  setJoinCode(code);
                  setScanOpen(false);
                }}
                onClose={() => setScanOpen(false)}
              />
            )}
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
