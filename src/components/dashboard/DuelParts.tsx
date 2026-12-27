import { useMemo, useState, type CSSProperties } from "react";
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

/** ألوان المجموعات في الغرفة: لون ثابت ومختلف لكل اسم مجموعة. */
export const GROUP_COLORS = [
  "var(--primary)",
  "#c9973a",
  "#3b6fb6",
  "#a64b7a",
  "#7a5bb5",
  "#c25a2e",
  "#2a8a8a",
  "#8a6a2f",
];

export function groupColorMap(groups: Record<string, string>): Record<string, string> {
  const names = Array.from(new Set(Object.values(groups).filter(Boolean))).sort((a, b) => a.localeCompare(b, "ar"));
  const map: Record<string, string> = {};
  names.forEach((name, index) => {
    map[name] = GROUP_COLORS[index % GROUP_COLORS.length];
  });
  return map;
}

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
  const colors = groupColorMap(groups ?? {});

  /* كل مجموعة تظهر كشخص واحد باسم المجموعة (لا أفرادًا منفصلين)، ومجموع نقاطها
     مجموع نقاط أعضائها. من ليس في مجموعة يظهر باسمه المعتاد. */
  type Row = {
    key: string;
    name: string;
    score: number;
    isMe: boolean;
    isBot?: boolean;
    team?: "A" | "B";
    rating?: number;
    group?: string;
    memberCount: number;
    clickId?: string;
    together?: boolean;
  };
  const rows: Row[] = [];
  const seenGroups = new Set<string>();
  players.forEach((player) => {
    const group = groupOf(player.id);
    if (!group) {
      rows.push({
        key: player.id,
        name: player.name,
        score: player.score,
        isMe: player.id === meId,
        isBot: player.isBot,
        team: player.team,
        rating: player.rating,
        memberCount: 1,
        clickId: player.id,
      });
      return;
    }
    if (seenGroups.has(group)) return;
    seenGroups.add(group);
    const members = players.filter((item) => groupOf(item.id) === group);
    rows.push({
      key: `group:${group}`,
      name: group,
      score: members.reduce((sum, item) => sum + item.score, 0),
      isMe: members.some((item) => item.id === meId),
      group,
      memberCount: members.length,
      together: group === myGroup,
    });
  });

  return (
    <div className="duel-players" aria-label="المتسابقون">
      {rows.map((row) => {
        const clickable = Boolean(onPlayerClick) && Boolean(row.clickId) && !row.isMe;
        return (
          <div
            key={row.key}
            className={`duel-player${row.isMe ? " is-me" : ""}${row.group ? " is-together has-group" : ""}`}
            style={row.group ? ({ "--group-color": colors[row.group] } as CSSProperties) : undefined}
            role={clickable ? "button" : undefined}
            tabIndex={clickable ? 0 : undefined}
            onClick={clickable && row.clickId ? () => onPlayerClick?.(row.clickId as string) : undefined}
            onKeyDown={
              clickable && row.clickId
                ? (event) => {
                    if (event.key === "Enter" || event.key === " ") onPlayerClick?.(row.clickId as string);
                  }
                : undefined
            }
          >
            <span className="duel-avatar">{row.name.trim().charAt(0) || "؟"}</span>
            <div>
              <strong>
                {row.group ? <i className="duel-group-dot" aria-hidden="true" /> : null}
                {row.name}
                {row.isMe ? <em>أنت</em> : null}
                {!row.group && hostId && row.clickId === hostId && !row.isMe ? <em className="is-host">مشرف</em> : null}
              </strong>
              <small>
                {row.group ? (
                  <>{`${row.isMe ? "مجموعتك" : "مجموعة"} · ${row.memberCount} أعضاء · `}</>
                ) : row.team ? (
                  `المجموعة ${row.team === "A" ? "أ" : "ب"} · `
                ) : null}
                {row.isBot && !hideBotTag ? "ذكاء اصطناعي" : `${row.score} نقطة`}
                {showRatings && typeof row.rating === "number" && row.rating > 0
                  ? ` · التقييم ${row.rating}`
                  : ""}
                {clickable ? (row.together ? " · اضغط للإخراج" : " · اضغط للإضافة") : ""}
              </small>
            </div>
            <span className="duel-player-score">{row.score}</span>
          </div>
        );
      })}
    </div>
  );
}
