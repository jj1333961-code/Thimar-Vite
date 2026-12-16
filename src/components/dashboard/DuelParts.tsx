import { useMemo, useState } from "react";
import { Icon } from "./ui";
import { DUEL_PACE, QURAN_JUZS, QURAN_SURAHS, type DuelScope } from "../../lib/duel";

/* ------------------------- اختيار نطاق الأسئلة ------------------------- */

export function ScopePicker({
  scope,
  onChange,
}: {
  scope: DuelScope;
  onChange: (scope: DuelScope) => void;
}) {
  const [query, setQuery] = useState("");
  const visible = useMemo(() => {
    const term = query.trim();
    if (!term) return QURAN_SURAHS;
    return QURAN_SURAHS.filter((surah) => surah.name.includes(term) || String(surah.number) === term);
  }, [query]);

  /* لا نختار سورة أو جزءًا تلقائيًا: الاختيار التلقائي كان يبقي الفاتحة أو الجزء 1
     مع اختيار اللاعب، فتظهر أسئلة من نطاق لم يختره. */
  const kind = (next: DuelScope["kind"]) => {
    if (next === "full") onChange({ kind: "full", juzs: [], surahs: [] });
    else if (next === "juz") onChange({ kind: "juz", juzs: [], surahs: [] });
    else onChange({ kind: "surah", juzs: [], surahs: [] });
  };

  return (
    <div className="duel-scope">
      <div className="duel-seg" role="tablist" aria-label="نطاق الأسئلة">
        {([
          ["full", "القرآن كاملًا"],
          ["juz", "أجزاء"],
          ["surah", "سور"],
        ] as Array<[DuelScope["kind"], string]>).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={scope.kind === id}
            className={scope.kind === id ? "is-on" : ""}
            onClick={() => kind(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {scope.kind === "juz" ? (
        <div className="duel-juz-grid">
          {QURAN_JUZS.map((juz) => {
            const on = scope.juzs.includes(juz);
            return (
              <button
                key={juz}
                type="button"
                className={`duel-juz${on ? " is-on" : ""}`}
                aria-pressed={on}
                onClick={() =>
                  onChange({
                    kind: "juz",
                    juzs: on
                      ? scope.juzs.filter((value) => value !== juz)
                      : [...scope.juzs, juz].sort((a, b) => a - b),
                    surahs: [],
                  })
                }
              >
                {juz}
              </button>
            );
          })}
        </div>
      ) : null}

      {scope.kind === "surah" ? (
        <>
          <div className="duel-search">
            <Icon name="search" size={16} />
            <input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="ابحث باسم السورة"
              aria-label="ابحث باسم السورة"
            />
          </div>
          <div className="duel-surah-list">
            {visible.map((surah) => {
              const on = scope.surahs.includes(surah.number);
              return (
                <button
                  key={surah.number}
                  type="button"
                  className={`duel-surah${on ? " is-on" : ""}`}
                  aria-pressed={on}
                  onClick={() =>
                    onChange({
                      kind: "surah",
                      juzs: [],
                      surahs: on
                        ? scope.surahs.filter((value) => value !== surah.number)
                        : [...scope.surahs, surah.number].sort((a, b) => a - b),
                    })
                  }
                >
                  <span>{surah.number}</span>
                  {surah.name}
                  {on ? <Icon name="check" size={14} /> : null}
                </button>
              );
            })}
          </div>
        </>
      ) : null}
    </div>
  );
}

/* ------------------------- سرعة الإجابة ------------------------- */

/** سرعات ثابتة (بطيء 30، متوسط 18، سريع 10) مع خيار «بلا وقت» عند السماح به. */
export function PacePicker({
  seconds,
  onChange,
  allowNone = true,
}: {
  seconds: number;
  onChange: (seconds: number) => void;
  allowNone?: boolean;
}) {
  const options: Array<{ id: string; label: string; seconds: number }> = [
    ...DUEL_PACE,
    ...(allowNone ? [{ id: "none", label: "بلا وقت", seconds: 0 }] : []),
  ];
  return (
    <div className="duel-seg duel-pace-seg">
      {options.map((pace) => (
        <button
          key={pace.id}
          type="button"
          className={seconds === pace.seconds ? "is-on" : ""}
          onClick={() => onChange(pace.seconds)}
        >
          {pace.label}
          <small>{pace.seconds > 0 ? `${pace.seconds} ثانية` : "بلا حد"}</small>
        </button>
      ))}
    </div>
  );
}

/* ------------------------------ الدردشة ------------------------------ */

export type ChatMessage = { id: string; name: string; text: string; at: number; mine?: boolean };

export function ChatPanel({
  messages,
  onSend,
  onClose,
  hostName,
}: {
  messages: ChatMessage[];
  onSend: (text: string) => void;
  onClose: () => void;
  hostName?: string;
}) {
  const [draft, setDraft] = useState("");
  const submit = () => {
    const text = draft.trim();
    if (!text) return;
    onSend(text.slice(0, 220));
    setDraft("");
  };

  return (
    <div className="duel-chat" role="dialog" aria-modal="true" aria-label="الدردشة">
      <header>
        <strong>دردشة المتسابقين</strong>
        <button type="button" className="duel-icon-button" onClick={onClose} aria-label="إغلاق">
          <Icon name="x" size={18} />
        </button>
      </header>
      <div className="duel-chat-list">
        {messages.length === 0 ? (
          <p className="duel-chat-empty">لا رسائل بعد. ابدأ الحديث مع المتسابقين.</p>
        ) : (
          messages.map((message) => (
            <div key={message.id} className={`duel-chat-row${message.mine ? " is-mine" : ""}`}>
              <span className="duel-chat-name">
                {message.name}
                {hostName && message.name === hostName ? <em>مشرف</em> : null}
              </span>
              <p>{message.text}</p>
            </div>
          ))
        )}
      </div>
      <div className="duel-chat-input">
        <input
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter") submit();
          }}
          placeholder="اكتب رسالة…"
          aria-label="اكتب رسالة"
        />
        <button type="button" onClick={submit} aria-label="إرسال">
          <Icon name="send" size={18} />
        </button>
      </div>
    </div>
  );
}

/* ------------------------------ لوحة اللاعبين ------------------------------ */

export function PlayersRail({
  players,
  meId,
  hostId,
  groups,
  onPlayerClick,
  hideBotTag,
  showRatings,
}: {
  players: Array<{ id: string; name: string; score: number; rating?: number; isBot?: boolean; team?: "A" | "B" }>;
  meId: string;
  hostId?: string;
  /** اسم المجموعة لكل لاعب، إن كان في مجموعة. */
  groups?: Record<string, string>;
  /** ضغطة على لاعب: تكوين مجموعة أو انفصال. */
  onPlayerClick?: (id: string) => void;
  /** في غرفة الأصدقاء لا نكشف أن اللاعب بوت. */
  hideBotTag?: boolean;
  /** مشرف الغرفة سمح بعرض التقييم للجميع. */
  showRatings?: boolean;
}) {
  const groupOf = (id: string) => groups?.[id] ?? "";
  const myGroup = groupOf(meId);
  return (
    <div className="duel-players" aria-label="المتسابقون">
      {players.map((player) => {
        const group = groupOf(player.id);
        const together = Boolean(group && group === myGroup && player.id !== meId);
        const clickable = Boolean(onPlayerClick) && player.id !== meId;
        return (
          <div
            key={player.id}
            className={`duel-player${player.id === meId ? " is-me" : ""}${together ? " is-together" : ""}`}
            role={clickable ? "button" : undefined}
            tabIndex={clickable ? 0 : undefined}
            onClick={clickable ? () => onPlayerClick?.(player.id) : undefined}
            onKeyDown={
              clickable
                ? (event) => {
                    if (event.key === "Enter" || event.key === " ") onPlayerClick?.(player.id);
                  }
                : undefined
            }
          >
            <span className="duel-avatar">{player.name.trim().charAt(0) || "؟"}</span>
            <div>
              <strong>
                {player.name}
                {player.id === meId ? <em>أنت</em> : null}
                {hostId && player.id === hostId && player.id !== meId ? <em className="is-host">مشرف</em> : null}
              </strong>
              <small>
                {group ? `${group} · ` : player.team ? `المجموعة ${player.team === "A" ? "أ" : "ب"} · ` : ""}
                {player.isBot && !hideBotTag ? "ذكاء اصطناعي" : `${player.score} نقطة`}
                {showRatings && typeof player.rating === "number" && player.rating > 0
                  ? ` · التقييم ${player.rating}`
                  : ""}
                {clickable ? (together ? " · اضغط للانفصال" : " · اضغط للمجموعة") : ""}
              </small>
            </div>
            <span className="duel-player-score">{player.score}</span>
          </div>
        );
      })}
    </div>
  );
}
