import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import QRCode from "qrcode";
import jsQR from "jsqr";
import type { Account } from "../../lib/auth";
import { Icon, type IconName } from "./ui";
import { ScopePicker } from "./DuelParts";
import { allBots, type DuelBot } from "../../lib/duelBots";
import DuelRoom, { type RoomResult, type RoomSetup } from "./DuelRoom";
import DuelOffline from "./DuelOffline";
import { getSupabase } from "../../lib/supabase";
import { ENCOURAGEMENT_PHRASES, SALAWAT_PHRASE } from "../../lib/encouragement";
import { roomExists } from "../../lib/duelNet";
import { quickMatch, type MismatchInfo, type QuickMatchHandle } from "../../lib/matchmaking";
import { takeExpiredAbandon } from "../../lib/duelGuard";
import { loadDuelPrefs, saveDuelPrefs, requestDuelTour, takeDuelTourRequest, type DuelPrefs } from "../../lib/duelPrefs";
import DuelTour, { type DuelTourStep } from "./DuelTour";
import { prependDuelMatch } from "../../lib/duelLog";
import {
  DUEL_LEVELS,
  DUEL_MAX_SETUP_QUESTIONS,
  EXPERT_MAX,
  MOTIVATION,
  ROOM_TYPES,
  buildQuestionSet,
  describeScope,
  eloDelta,
  hashSeed,
  levelInfo,
  loadAyahPool,
  loadDuelProfile,
  makeRoomCode,
  makeRoomNumber,
  nextMotivation,
  onlineCountFor,
  saveDuelProfile,
  settingsSignature,
  validateScope,
  type DuelLevel,
  type DuelMatchLog,
  type DuelProfile,
  type DuelQuestion,
  type DuelScope,
  type DuelSettings,
} from "../../lib/duel";

type Sheet = null | "online" | "create" | "join";

const DEFAULT_SCOPE: DuelScope = { kind: "full", juzs: [], surahs: [] };

/* خطوات جولة الشرح: كل خطوة تحدد خانة وتشرحها برسالة عائمة بجوارها. */
const TOUR_STEPS: DuelTourStep[] = [
  {
    target: '[data-tour="rank"]',
    title: "التقييم والترتيب",
    body: "هنا ترى ترتيبك بين اللاعبين وتقييمك الحالي. التقييم يتغير في تحديات الإنترنت مع لاعب حقيقي فقط.",
  },
  {
    target: '[data-tour="prefs"]',
    title: "إعدادات التحدي",
    body: "اضغط هنا لتغيير اسمك في التحدي، وإظهار تقييمك، وصوت التنبيه والاهتزاز، ونسخ رمز الغرفة تلقائيًا، وتحديد ما يُسجّل في سجل المباريات.",
  },
  {
    target: '[data-tour="online"]',
    title: "تحدٍ عبر الإنترنت",
    body: "ابحث عن منافس بنفس إعداداتك. إن لم يوجد منافس حاليًا تظهر قائمة بوتات تختار منها.",
  },
  {
    target: '[data-tour="create"]',
    title: "إنشاء غرفة",
    body: "أنشئ غرفة خاصة لأصدقائك. تحصل على رمز ورابط ورمز QR، ويمكن نسخ الرمز تلقائيًا.",
  },
  {
    target: '[data-tour="join"]',
    title: "الانضمام لغرفة",
    body: "أدخل رمز الغرفة أو امسح رمز QR أو افتح رابط الدعوة لتدخل إلى غرفة صديقك.",
  },
  {
    target: '[data-tour="offline"]',
    title: "بدون إنترنت (وجهاً لوجه)",
    body: "العب مع من بجوارك على جهاز واحد بدون اتصال بالإنترنت.",
  },
  {
    target: '[data-tour="log"]',
    title: "سجل المباريات",
    body: "كل مبارياتك تُحفظ هنا. اضغط على أي مباراة لترى نتيجتها ومراجعة أسئلتها.",
  },
];

/* إعدادات التحدي عامة لكل تحديات الحساب: الاسم وظهور التقييم، وتُحفظ لكل حساب على حدة. */
function accountFallbackName(account: Account): string {
  return account.fullName || account.username || "لاعب";
}

const MODE_LABEL: Record<string, string> = {
  online: "عبر الإنترنت",
  room: "غرفة أصدقاء",
  offline: "وجهاً لوجه",
};

/** رابط دخول مباشر إلى غرفة، يُشارك أو يُرمز في رمز QR. */
function joinLinkFor(code: string): string {
  if (typeof window === "undefined") return `?room=${code}`;
  return `${window.location.origin}${window.location.pathname}?room=${code}`;
}

/** يستخرج رمز الغرفة من رابط أو من صيغة thimar-duel. */
function parseRoomCode(data: string): string {
  const fromQuery = data.match(/[?&]room=([A-Z0-9]{6})/i);
  if (fromQuery) return fromQuery[1].toUpperCase();
  const fromScheme = data.match(/thimar-duel:([A-Z0-9]{6})/i);
  if (fromScheme) return fromScheme[1].toUpperCase();
  const plain = data.trim().match(/^[A-Z0-9]{6}$/i);
  return plain ? plain[0].toUpperCase() : "";
}

/* ------------------------------ ترتيب المستخدمين ------------------------------ */

function useDuelRank(me: { id: string; name: string; rating: number }) {
  const [peers, setPeers] = useState<Array<{ id: string; rating: number }>>([]);

  useEffect(() => {
    const supabase = getSupabase();
    if (!supabase) {
      setPeers([]);
      return undefined;
    }
    const channel = supabase.channel("thimar-duel-ranks", {
      config: { presence: { key: me.id } },
    });
    channel.on("presence", { event: "sync" }, () => {
      try {
        const state = channel.presenceState() as Record<string, Array<{ rating?: number }>>;
        setPeers(
          Object.entries(state).map(([id, entries]) => ({
            id,
            rating: Number(entries[entries.length - 1]?.rating) || 1000,
          })),
        );
      } catch {
        setPeers([]);
      }
    });
    channel.subscribe((status) => {
      if (status === "SUBSCRIBED") void channel.track({ rating: me.rating });
    });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [me.id, me.rating]);

  return useMemo(() => {
    const table = new Map(peers.map((peer) => [peer.id, peer.rating]));
    table.set(me.id, me.rating);
    const ratings = Array.from(table.entries()).sort((a, b) => b[1] - a[1]);
    const rank = ratings.findIndex(([id]) => id === me.id) + 1;
    return { rank: rank || 1, total: ratings.length };
  }, [peers, me.id, me.rating]);
}

/* ------------------------------ صفحة التحدي ------------------------------ */

export default function ChallengeHub({ account }: { account: Account }) {
  const [profile, setProfile] = useState<DuelProfile>(() => loadDuelProfile(account.id));
  const [sheet, setSheet] = useState<Sheet>(null);
  const [session, setSession] = useState<RoomSetup | null>(null);
  const [offlineOpen, setOfflineOpen] = useState(false);
  const [offlinePhrase, setOfflinePhrase] = useState("");
  const [openMatch, setOpenMatch] = useState<DuelMatchLog | null>(null);
  const [opponentBot, setOpponentBot] = useState("");
  const [notice, setNotice] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [prefs, setPrefs] = useState<DuelPrefs>(() =>
    loadDuelPrefs(localStorage, account.id, accountFallbackName(account)),
  );
  const [prefsOpen, setPrefsOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const sessionRef = useRef<RoomSetup | null>(null);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;

  /** عند تبديل الحساب: يحمّل إعدادات الحساب الجديد بدل إعدادات الحساب السابق. */
  useEffect(() => {
    setPrefs(loadDuelPrefs(localStorage, account.id, accountFallbackName(account)));
  }, [account.id, account.fullName, account.username]);

  /** يحفظ إعدادًا عامًا للحساب الحالي ويطبقه على كل تحدياته. */
  const updatePrefs = (patch: Partial<DuelPrefs>) => {
    setPrefs((prev) => {
      const next = { ...prev, ...patch };
      saveDuelPrefs(localStorage, account.id, next);
      return next;
    });
  };
  sessionRef.current = session;

  /* جولة الشرح تظهر أول مرة يدخل فيها اللاعب صفحة التحدي (لكل حساب)، أو عند طلبها من الإعدادات. */
  useEffect(() => {
    if (!prefs.introSeen || takeDuelTourRequest(localStorage, account.id)) setTourOpen(true);
  }, [prefs.introSeen, account.id]);
  const closeTour = () => {
    setTourOpen(false);
    updatePrefs({ introSeen: true });
  };

  /* رابط غرفة في العنوان: يفتح نموذج الانضمام برمز جاهز. */
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const clean = parseRoomCode(params.get("room") ?? "");
    if (clean.length !== 6) return;
    setJoinCode(clean);
    setSheet("join");
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete("room");
      window.history.replaceState(window.history.state, "", url.toString());
    } catch {
      /* تجاهل */
    }
  }, []);

  const displayName = prefs.name.trim() || account.fullName || account.username || "لاعب";
  /* هوية اللاعب في المباراة: لكل تبويب/جهاز هوية مستقلة، حتى لو دخل الحساب نفسه مرتين. */
  const playerId = useMemo(() => {
    try {
      const key = "thimar.duel.pid";
      const saved = sessionStorage.getItem(key);
      if (saved) return saved;
      const created = `p-${Math.random().toString(36).slice(2, 10)}`;
      sessionStorage.setItem(key, created);
      return created;
    } catch {
      return `p-${Math.random().toString(36).slice(2, 10)}`;
    }
  }, []);
  const rank = useDuelRank({ id: account.id, name: displayName, rating: profile.rating });

  useEffect(() => {
    const reload = () => setProfile(loadDuelProfile(account.id));
    window.addEventListener("thimar:duel", reload);
    return () => window.removeEventListener("thimar:duel", reload);
  }, [account.id]);

  useEffect(() => {
    if (session) setOpponentBot("");
  }, [session]);

  /* عاد بعد غياب أطول من وقت السؤال: تُسجّل انسحابًا بخصم النقاط. */
  useEffect(() => {
    const pending = takeExpiredAbandon();
    if (!pending) return;
    const current = loadDuelProfile(account.id);
    const rated = pending.rated && pending.human;
    const rating = Math.max(200, current.rating - (rated ? 20 : 0));
    const next: DuelProfile = {
      ...current,
      rating,
      matches: current.matches + 1,
      log: prependDuelMatch(current.log, {
        at: pending.lastSeen,
        mode: "online",
        place: pending.players,
        players: pending.players,
        correct: pending.correct,
        total: pending.total,
        rating,
        rated,
        withdrawn: true,
      }),
    };
    saveDuelProfile(account.id, next);
    setProfile(next);
    setNotice(
      rated
        ? "غادرت الموقع أطول من وقت السؤال، فسُجّل انسحاب وخُصمت ٢٠ نقطة."
        : "غادرت الموقع أطول من وقت السؤال، فسُجّل الانسحاب في سجلك.",
    );
  }, [account.id]);

  /* ------------------------------ إنهاء المباراة ------------------------------ */

  const finishRoom = (result: RoomResult): string => {
    const current = loadDuelProfile(account.id);
    /* التقييم عبر الإنترنت فقط. الأول +20، وبقية المراكز بمعادلة إيلو. */
    const online = sessionRef.current?.mode === "online";
    const rated = online && Boolean(result.rated);
    const opponents = result.players.filter((player) => player.id !== account.id).map((player) => player.rating || 1000);
    const delta = rated
      ? result.myPlace === 1
        ? 20
        : eloDelta(current.rating, opponents, result.myPlace, result.players.length)
      : 0;
    let next: DuelProfile = {
      ...current,
      rating: Math.max(200, Math.min(3000, current.rating + delta)),
      matches: current.matches + 1,
      wins: current.wins + (result.myPlace === 1 ? 1 : 0),
    };
    let phrase = "";
    if (rated && result.myPlace === 1) {
      const motive = nextMotivation(next);
      next = motive.profile;
      phrase = motive.text;
    }
    const mode: DuelMatchLog["mode"] = sessionRef.current?.mode === "online" ? "online" : "room";
    /* كل المباريات تُسجّل، حتى غير المقيّمة ومباريات البوت، إلا ما أوقف اللاعب تسجيله. */
    const againstBot =
      Boolean(opponentBot) || result.players.some((player) => player.id !== account.id && player.isBot);
    const shouldLog = mode === "room" ? prefsRef.current.recordRoom : againstBot ? prefsRef.current.recordBot : true;
    if (shouldLog) {
      next.log = prependDuelMatch(current.log, {
        at: Date.now(),
        mode,
        place: result.myPlace,
        players: result.players.length,
        correct: result.correct,
        total: result.total,
        rating: next.rating,
        rated,
        opponent: opponentBot || undefined,
        review: result.review.slice(0, 50),
      });
    }
    saveDuelProfile(account.id, next);
    setProfile(next);
    setOpponentBot("");
    return phrase;
  };

  /** انسحاب مؤكد: خصم 20 نقطة في مباراة الإنترنت، وتسجيل الانسحاب دائمًا. */
  const abandonMatch = (info: { players: number; correct: number; total: number; human: boolean }) => {
    const current = loadDuelProfile(account.id);
    const mode: DuelMatchLog["mode"] = sessionRef.current?.mode === "online" ? "online" : "room";
    const rated = Boolean(sessionRef.current?.rated) && mode === "online" && info.human;
    const shouldLog =
      mode === "room" ? prefsRef.current.recordRoom : opponentBot ? prefsRef.current.recordBot : true;
    const next: DuelProfile = {
      ...current,
      rating: rated ? Math.max(200, current.rating - 20) : current.rating,
      matches: current.matches + 1,
      log: shouldLog
        ? prependDuelMatch(current.log, {
            at: Date.now(),
            mode,
            place: info.players,
            players: info.players,
            correct: info.correct,
            total: info.total,
            rating: rated ? Math.max(200, current.rating - 20) : current.rating,
            rated,
            withdrawn: true,
            opponent: opponentBot || undefined,
          })
        : current.log,
    };
    saveDuelProfile(account.id, next);
    setProfile(next);
    setOpponentBot("");
  };

  const offlinePhraseFor = (): string => {
    const current = loadDuelProfile(account.id);
    const motive = nextMotivation(current);
    saveDuelProfile(account.id, motive.profile);
    setProfile(motive.profile);
    return motive.text;
  };

  if (openMatch) {
    const match = openMatch;
    return (
      <div className="page duel-hub" dir="rtl">
        <div className="duel-topbar">
          <button type="button" className="duel-icon-button" onClick={() => setOpenMatch(null)} aria-label="رجوع">
            <Icon name="arrow-right" size={18} />
          </button>
          <div>
            <strong>نتيجة المباراة</strong>
            <small>{new Date(match.at).toLocaleString("ar", { dateStyle: "medium", timeStyle: "short" })}</small>
          </div>
          <span className={`duel-mode-tag mode-${match.mode}`}>{MODE_LABEL[match.mode]}</span>
        </div>

        <div className="duel-card">
          <div className="duel-result-summary">
            <div>
              <span>المركز</span>
              <strong>{match.place} من {match.players}</strong>
            </div>
            <div>
              <span>الإجابات</span>
              <strong>{match.correct} / {match.total}</strong>
            </div>
            <div>
              <span>التقييم</span>
              <strong>{match.rating}</strong>
            </div>
          </div>
          <p className="duel-hint">
            {match.withdrawn ? "انسحبت من هذه المباراة." : match.rated ? "مباراة مقيّمة." : "مباراة غير مقيّمة."}
            {match.opponent ? ` الخصم: ${match.opponent}.` : ""}
          </p>
        </div>

        <div className="duel-card">
          <h3>مراجعة الأسئلة</h3>
          {match.review && match.review.length ? (
            <ul className="duel-review">
              {match.review.map((item, position) => (
                <li key={position} className={item.correct ? "is-right" : "is-wrong"}>
                  <strong>{position + 1}. {item.prompt}</strong>
                  <span>إجابتك: {item.choice || "لم تُجب"}</span>
                  <span>الصحيح: {item.answer}</span>
                  <small>{item.reference}</small>
                </li>
              ))}
            </ul>
          ) : (
            <p className="duel-muted">لا توجد مراجعة محفوظة لهذه المباراة (مباراة قديمة أو انسحاب قبل أول سؤال).</p>
          )}
        </div>

        <button type="button" className="duel-gold-button is-wide" onClick={() => setOpenMatch(null)}>رجوع</button>
      </div>
    );
  }

  if (session) {
    return (
      <DuelRoom
        account={{ id: playerId, fullName: displayName }}
        setup={session}
        myRating={profile.rating}
        onExit={() => {
          setSession(null);
          setSheet(null);
        }}
        onFinish={finishRoom}
        onAbandon={abandonMatch}
        onBotSelected={(bot: DuelBot) => setOpponentBot(bot.name)}
        soundAlert={prefs.soundAlert}
        vibration={prefs.vibration}
      />
    );
  }

  if (offlineOpen) {
    return (
      <DuelOffline
        phrase={offlinePhrase}
        soundAlert={prefs.soundAlert}
        vibration={prefs.vibration}
        onExit={() => setOfflineOpen(false)}
        onPhraseUsed={() => {
          const text = offlinePhraseFor();
          setOfflinePhrase(text);
          return text;
        }}
      />
    );
  }

  /* ------------------------------ الواجهة ------------------------------ */

  const tiles: Array<{
    id: string;
    title: string;
    icon: IconName;
    tone: string;
    onClick: () => void;
  }> = [
    { id: "online", title: "تحدٍ عبر الإنترنت", icon: "globe", tone: "emerald", onClick: () => setSheet("online") },
    { id: "create", title: "إنشاء غرفة", icon: "plus", tone: "gold", onClick: () => setSheet("create") },
    { id: "join", title: "انضمام لغرفة", icon: "lock", tone: "sand", onClick: () => setSheet("join") },
    { id: "offline", title: "بدون إنترنت", icon: "switch", tone: "teal", onClick: () => setOfflineOpen(true) },
  ];

  return (
    <div className="page duel-hub" dir="rtl">
      <div className="duel-top-row">
        <div className="duel-rank-box" data-tour="rank">
          <div className="duel-rank-main">
            <span className="duel-rank-label">ترتيبك</span>
            <strong className="duel-rank-number">#{rank.rank}</strong>
          </div>
          <span className="duel-rank-divider" aria-hidden="true" />
          <div className="duel-rank-main">
            <span className="duel-rank-label">تقييمك</span>
            <strong className="duel-rank-number">{profile.rating}</strong>
          </div>
        </div>
        <button
          type="button"
          className="duel-rank-settings"
          data-tour="prefs"
          onClick={() => setPrefsOpen(true)}
          aria-label="إعدادات التحدي"
        >
          <Icon name="settings" size={22} />
        </button>
      </div>

      {notice ? (
        <div className="duel-card duel-notice-card" role="status">
          <p className="duel-hint">{notice}</p>
          <button type="button" className="duel-ghost-button" onClick={() => setNotice("")}>حسنًا</button>
        </div>
      ) : null}

      <div className="duel-tiles">
        {tiles.map((tile) => (
          <button key={tile.id} type="button" className={`duel-tile duel-tile-${tile.tone}`} data-tour={tile.id} onClick={tile.onClick}>
            <span className="duel-tile-glyph">
              <Icon name={tile.icon} size={30} />
            </span>
            <span className="duel-tile-title">{tile.title}</span>
          </button>
        ))}
      </div>

      <section className="duel-matches" data-tour="log">
        <header>
          <h3>سجل المباريات</h3>
          <span>{profile.matches} مباراة · {profile.wins} فوز · {profile.log.length} في السجل</span>
        </header>
        {profile.log.length === 0 ? (
          <p className="duel-muted">لم تلعب مباراة بعد. ابدأ بأي خانة أعلاه.</p>
        ) : (
          <ul>
            {profile.log.map((match, position) => (
              <li key={`${match.at}-${match.mode}-${position}`}>
                <button type="button" className="duel-log-item" onClick={() => setOpenMatch(match)} aria-label="عرض نتيجة المباراة">
                  <span className={`duel-mode-tag mode-${match.mode}`}>{MODE_LABEL[match.mode]}</span>
                  <div>
                    <strong>{match.withdrawn ? "انسحاب" : `المركز ${match.place} من ${match.players}`}</strong>
                    <small>{new Date(match.at).toLocaleDateString("ar", { day: "numeric", month: "short" })} · {match.correct}/{match.total} صحيحة</small>
                  </div>
                  <span className={`duel-rating${match.place === 1 && !match.withdrawn ? " is-up" : ""}`}>{match.rating}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>

      {sheet === "online" ? (
        <OnlineSheet
          myId={playerId}
          defaultName={prefs.name}
          showRating={prefs.showRating}
          onSaveName={(value) => updatePrefs({ name: value })}
          onClose={() => setSheet(null)}
          onStart={(setup) => {
            setSheet(null);
            setSession(setup);
          }}
        />
      ) : null}

      {sheet === "create" ? (
        <CreateSheet
          defaultName={prefs.name}
          showRating={prefs.showRating}
          autoCopyCode={prefs.autoCopyCode}
          myId={playerId}
          onSaveName={(value) => updatePrefs({ name: value })}
          onClose={() => setSheet(null)}
          onStart={(setup) => {
            setSheet(null);
            setSession(setup);
          }}
        />
      ) : null}

      {sheet === "join" ? (
        <JoinSheet
          defaultName={prefs.name}
          initialCode={joinCode}
          onSaveName={(value) => updatePrefs({ name: value })}
          onClose={() => setSheet(null)}
          onJoin={(code, playerName, settings) => {
            setSheet(null);
            setSession({
              code,
              mode: "room",
              myName: playerName,
              settings,
              tricky: [],
              rated: false,
              teams: false,
              seed: hashSeed(code),
              hostId: "",
              hostName: "",
              showRating: prefs.showRating,
            });
          }}
        />
      ) : null}

      {prefsOpen ? (
        <Sheet title="إعدادات التحدي" onClose={() => setPrefsOpen(false)}>
          <Field label="الاسم في التحدي" hint="يُحفظ ويُستخدم في كل تحدٍّ، فلا تكتبه كل مرة.">
            <input
              value={prefs.name}
              onChange={(event) => updatePrefs({ name: event.target.value })}
              placeholder="اكتب اسمك"
              maxLength={24}
              autoComplete="name"
            />
          </Field>
          <label className="duel-check">
            <input
              type="checkbox"
              checked={prefs.showRating}
              onChange={(event) => updatePrefs({ showRating: event.target.checked })}
            />
            <span>أظهر تقييمي للاعبين الآخرين أثناء التحدي</span>
          </label>
          <p className="duel-hint">
            عند الإطفاء يبقى تقييمك ظاهرًا لك وحدك، ولا يراه منافسوك.
          </p>
          <label className="duel-check">
            <input
              type="checkbox"
              checked={prefs.soundAlert}
              onChange={(event) => updatePrefs({ soundAlert: event.target.checked })}
            />
            <span>صوت تنبيه عند بدء السؤال وعند آخر ٣ ثوانٍ</span>
          </label>
          <label className="duel-check">
            <input
              type="checkbox"
              checked={prefs.vibration}
              onChange={(event) => updatePrefs({ vibration: event.target.checked })}
            />
            <span>اهتزاز عند الإجابة الصحيحة أو الخاطئة</span>
          </label>
          <label className="duel-check">
            <input
              type="checkbox"
              checked={prefs.autoCopyCode}
              onChange={(event) => updatePrefs({ autoCopyCode: event.target.checked })}
            />
            <span>انسخ رمز الغرفة تلقائيًا عند إنشائها</span>
          </label>
          <label className="duel-check">
            <input
              type="checkbox"
              checked={prefs.recordRoom}
              onChange={(event) => updatePrefs({ recordRoom: event.target.checked })}
            />
            <span>سجّل مباريات الغرف الخاصة في سجل المباريات</span>
          </label>
          <label className="duel-check">
            <input
              type="checkbox"
              checked={prefs.recordBot}
              onChange={(event) => updatePrefs({ recordBot: event.target.checked })}
            />
            <span>سجّل مباريات البوت في سجل المباريات</span>
          </label>
          <button
            type="button"
            className="duel-secondary-button is-wide"
            onClick={() => {
              requestDuelTour(localStorage, account.id);
              setPrefsOpen(false);
              setTourOpen(true);
            }}
          >
            إعادة جولة الشرح
          </button>
          <button type="button" className="duel-gold-button is-wide" onClick={() => setPrefsOpen(false)}>
            تم
          </button>
        </Sheet>
      ) : null}

      {tourOpen ? <DuelTour steps={TOUR_STEPS} onClose={closeTour} /> : null}
    </div>
  );
}

/* ------------------------------ نماذج الإعداد ------------------------------ */

function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="duel-field">
      <span>{label}</span>
      {children}
      {hint ? <small>{hint}</small> : null}
    </label>
  );
}

const EXPERT_ONLY = (id: string) => id === "writeprev" || id === "writenext";

const FORBIDDEN_NAMES = ["زائر", "لاعب", "ضيف", "guest", "player"];
function isForbiddenPlayerName(value: string): boolean {
  const clean = value.trim().toLowerCase();
  return clean.length === 0 || FORBIDDEN_NAMES.includes(clean);
}

function LevelPicker({ level, onLevel }: { level: DuelLevel; onLevel: (level: DuelLevel) => void }) {
  return (
    <div className="duel-seg">
      {DUEL_LEVELS.map((item) => (
        <button key={item.id} type="button" className={level === item.id ? "is-on" : ""} onClick={() => onLevel(item.id)}>
          {item.label}
        </button>
      ))}
    </div>
  );
}

function useSettingsState(defaultSeconds = 20, initialCount = 10) {
  const [level, setLevel] = useState<DuelLevel>("beginner");
  const [scope, setScope] = useState<DuelScope>(DEFAULT_SCOPE);
  const [seconds, setSeconds] = useState(defaultSeconds);
  const [count, setCount] = useState(initialCount);
  const [speed, setSpeed] = useState(false);
  /* أنواع الأسئلة: فارغة = كل الأنواع المسموحة للمستوى. */
  const [types, setTypes] = useState<string[]>([]);
  const settings: DuelSettings = useMemo(
    () => ({ level, scope, seconds, count, speed, types }),
    [level, scope, seconds, count, speed, types],
  );
  return { level, setLevel, scope, setScope, seconds, setSeconds, count, setCount, speed, setSpeed, types, setTypes, settings };
}

/** فروق الإعدادات بيني وبين المنافس، لعرض إعدادات المنافس في الرسالة العائمة. */
function settingsDiffLines(mine: DuelSettings, other: DuelSettings): Array<{ label: string; value: string }> {
  const lines: Array<{ label: string; value: string }> = [];
  const levelLabel = (id: DuelLevel) => DUEL_LEVELS.find((item) => item.id === id)?.label ?? id;
  if (mine.level !== other.level) lines.push({ label: "المستوى", value: levelLabel(other.level) });
  if (mine.seconds !== other.seconds) {
    lines.push({ label: "وقت الإجابة", value: other.seconds > 0 ? `${other.seconds} ثانية` : "بلا وقت" });
  }
  if (mine.count !== other.count) lines.push({ label: "عدد الأسئلة", value: String(other.count) });
  const scopeKey = (scope: DuelScope) =>
    `${scope.kind}|${[...scope.juzs].sort((a, b) => a - b).join(",")}|${[...scope.surahs].sort((a, b) => a - b).join(",")}`;
  if (scopeKey(mine.scope) !== scopeKey(other.scope)) {
    lines.push({ label: "نطاق الأسئلة", value: describeScope(other.scope) });
  }
  if (!lines.length) lines.push({ label: "الإعدادات", value: `${levelLabel(other.level)} · ${other.seconds > 0 ? `${other.seconds} ثانية` : "بلا وقت"}` });
  return lines;
}

function OnlineSheet({
  myId,
  defaultName,
  showRating,
  onSaveName,
  onClose,
  onStart,
}: {
  myId: string;
  defaultName: string;
  showRating: boolean;
  onSaveName: (name: string) => void;
  onClose: () => void;
  onStart: (setup: RoomSetup) => void;
}) {
  const [name, setName] = useState(defaultName);
  const state = useSettingsState(19);
  /* عبر الإنترنت: المستوى يحدد عدد الأسئلة (10 / 16 / 24)، واللاعب يختار السرعة فقط. */
  const onlineSettings = useMemo<DuelSettings>(
    () => ({ ...state.settings, count: onlineCountFor(state.level), speed: false }),
    [state.settings, state.level],
  );
  const [error, setError] = useState("");

  const [searching, setSearching] = useState(false);
  const [left, setLeft] = useState(0);
  const [progress, setProgress] = useState(0);
  const [prepDone, setPrepDone] = useState(false);
  const [prepFailed, setPrepFailed] = useState(false);
  const [searchDone, setSearchDone] = useState(false);
  /* لا منافس بشري: تُعرض كل البوتات مع تقييمها، ولا يُنشأ تحدٍّ وهمي تلقائي. */
  const [noOpponent, setNoOpponent] = useState(false);
  const [botQuery, setBotQuery] = useState("");
  const [botLevel, setBotLevel] = useState<"all" | "beginner" | "intermediate" | "expert">("all");
  const [botLimit, setBotLimit] = useState(40);
  const [phraseIdx, setPhraseIdx] = useState(0);
  const [opponent, setOpponent] = useState("");
  const [mismatch, setMismatch] = useState<MismatchInfo | null>(null);
  const agreedSettingsRef = useRef<DuelSettings | null>(null);
  const matchedCodeRef = useRef("");
  const matchRef = useRef<QuickMatchHandle | null>(null);
  const usedRef = useRef<Set<number>>(new Set());
  const questionsRef = useRef<DuelQuestion[]>([]);
  const seedRef = useRef(0);
  const hostRef = useRef<boolean | undefined>(undefined);
  const searchTimerRef = useRef<number | null>(null);
  const startedRef = useRef(false);
  /* نهاية العد التنازلي: قد يعيدها الخصم ليتزامن العد بين الجهازين. */
  const deadlineRef = useRef(0);

  const pickPhrase = () => {
    let idx = Math.floor(Math.random() * ENCOURAGEMENT_PHRASES.length);
    let attempts = 0;
    while (usedRef.current.has(idx) && attempts < ENCOURAGEMENT_PHRASES.length) {
      idx = (idx + 1) % ENCOURAGEMENT_PHRASES.length;
      attempts++;
    }
    if (usedRef.current.size >= ENCOURAGEMENT_PHRASES.length) usedRef.current.clear();
    usedRef.current.add(idx);
    setPhraseIdx(idx);
  };

  const clearSearchTimer = () => {
    if (searchTimerRef.current !== null) window.clearInterval(searchTimerRef.current);
    searchTimerRef.current = null;
  };

  const start = () => {
    const scopeError = validateScope(state.scope);
    if (scopeError) return setError(scopeError);
    if (isForbiddenPlayerName(name)) return setError("اكتب اسمك الحقيقي (لا يُقبل زائر أو لاعب أو ضيف).");
    if (name.trim().length < 2) return setError("اكتب اسمك أولًا.");
    onSaveName(name.trim());
    usedRef.current.clear();
    pickPhrase();
    matchedCodeRef.current = "";
    hostRef.current = undefined;
    questionsRef.current = [];
    seedRef.current = 0;
    startedRef.current = false;
    agreedSettingsRef.current = null;
    setMismatch(null);
    setOpponent("");
    setProgress(0);
    setPrepDone(false);
    setPrepFailed(false);
    setSearchDone(false);
    setNoOpponent(false);
    setBotQuery("");
    setBotLevel("all");
    setBotLimit(40);
    setError("");

    const settings = onlineSettings;
    /*
     * بذرة واحدة لكل إعدادات في نافذة عشر دقائق، حتى يتحضّر الطرفان
     * بالأسئلة نفسها قبل اللقاء بدل الانتظار بعد العد التنازلي.
     */
    const slot = Math.floor(Date.now() / (10 * 60 * 1000));
    const seed = hashSeed(`${settingsSignature(settings)}:${slot}`);
    seedRef.current = seed;

    /* تحضير الأسئلة يجري الآن، بالتوازي مع البحث عن المنافس. */
    const needed = Math.min(settings.count * 3 + 120, 4200);
    void buildQuestionSet(
      () =>
        loadAyahPool(settings.scope, needed, (done, total) => {
          setProgress(total ? Math.round((done / total) * 100) : 0);
        }),
      settings,
      seed,
      [],
      (fraction) => setProgress(Math.round(fraction * 100)),
    )
      .then((built) => {
        if (!built.length) {
          setPrepFailed(true);
          return;
        }
        questionsRef.current = built;
        setPrepDone(true);
      })
      .catch(() => setPrepFailed(true));

    /* البحث يجري بالتوازي أيضًا، وبإعدادات متطابقة فقط. */
    const juzs =
      settings.scope.kind === "full"
        ? Array.from({ length: 30 }, (_, index) => index + 1)
        : settings.scope.kind === "juz"
          ? [...settings.scope.juzs]
          : [];
    const searchMs = 20000;
    const deadline = Date.now() + searchMs;
    deadlineRef.current = deadline;
    setLeft(Math.ceil(searchMs / 1000));
    setSearching(true);
    matchRef.current?.cancel();
    try {
      matchRef.current = quickMatch({
        playerId: myId,
        name: name.trim(),
        juzs,
        sig: settingsSignature(settings),
        settings,
        timeoutMs: searchMs,
        /* الوقت المتبقي عندي: المضيف يرسله ليتزامن العد على الجهازين. */
        remainingMs: () => Math.max(0, deadlineRef.current - Date.now()),
        onMismatch: (info) => {
          setMismatch(info);
          /* تمديد بقاء البحث ليتساوى مع بقاء بحث المنافس الآخر ما دامت الرسالة معروضة. */
          if (info && info.remainingMs > 0) {
            deadlineRef.current = Math.max(deadlineRef.current, Date.now() + info.remainingMs);
          }
        },
        onPaired: (result) => {
          if (result.kind !== "human") return;
          matchedCodeRef.current = result.roomCode;
          hostRef.current = result.isHost;
          agreedSettingsRef.current = result.settings ?? null;
          setMismatch(null);
          setOpponent(result.opponentName);
          /* لا يمكن أن يتجاوز العد مهلة البحث الأصلية. */
          if (typeof result.inMs === "number" && result.inMs > 0 && result.inMs < searchMs) {
            deadlineRef.current = Date.now() + result.inMs;
          }
        },
      });
    } catch {
      /* تعذّر الاتصال بالمطابقة: نُكمل العد التنازلي مع البوت بدل التعليق. */
      matchRef.current = null;
    }
    clearSearchTimer();
    searchTimerRef.current = window.setInterval(() => {
      const remaining = Math.max(0, deadlineRef.current - Date.now());
      setLeft(Math.ceil(remaining / 1000));
      pickPhrase();
      if (remaining <= 0) {
        clearSearchTimer();
        setSearching(false);
        setSearchDone(true);
        matchRef.current?.cancel();
        matchRef.current = null;
        /* لا منافس: نعرض البوتات بدل بدء تحدٍّ وهمي. */
        if (!matchedCodeRef.current) setNoOpponent(true);
      }
    }, 500);
  };

  useEffect(
    () => () => {
      clearSearchTimer();
      matchRef.current?.cancel();
    },
    [],
  );

  /** اختيار بوت صراحةً من القائمة: مباراة مقيّمة مع بوت مختار. */
  const startWithBot = (bot: DuelBot) => {
    if (startedRef.current) return;
    startedRef.current = true;
    clearSearchTimer();
    matchRef.current?.cancel();
    matchRef.current = null;
    setSearching(false);
    const settings = onlineSettings;
    const bucket = Math.floor(Date.now() / (10 * 60 * 1000));
    const code = `O${settingsSignature(settings)}${bucket.toString(36).slice(-4).toUpperCase()}`;
    onStart({
      code,
      mode: "online",
      settings,
      tricky: [],
      /* مباراة البوت لا تغيّر التقييم: التقييم عبر الإنترنت مع لاعب حقيقي فقط. */
      rated: false,
      teams: false,
      seed: seedRef.current || hashSeed(code),
      hostId: "",
      hostName: name.trim(),
      myName: name.trim(),
      showRating,
      questions: questionsRef.current.length ? questionsRef.current : undefined,
      prebuiltSeed: seedRef.current || undefined,
      onlineHost: undefined,
      autoBot: bot,
    });
  };

  /* وُجد منافس بشري: ندخل الغرفة فورًا. الطرفان يبنيان الأسئلة من بذرة رمز الغرفة نفسها. */
  useEffect(() => {
    if (startedRef.current || !matchedCodeRef.current) return;
    if (!(prepDone || prepFailed)) return;
    startedRef.current = true;
    clearSearchTimer();
    matchRef.current?.cancel();
    matchRef.current = null;
    setSearching(false);
    setSearchDone(true);
    const settings = agreedSettingsRef.current ?? onlineSettings;
    onStart({
      code: matchedCodeRef.current,
      mode: "online",
      settings,
      tricky: [],
      rated: true,
      teams: false,
      /* بذرة واحدة للطرفين من رمز الغرفة: الأسئلة نفسها بلا اختلاف. */
      seed: hashSeed(matchedCodeRef.current),
      hostId: "",
      hostName: name.trim(),
      myName: name.trim(),
      showRating,
      onlineHost: hostRef.current,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prepDone, prepFailed, opponent]);

  /* لا منافس بشري: كل البوتات مع تقييماتها، بلا بدء تحدٍّ تلقائي. */
  if (noOpponent) {
    const list = allBots().filter(
      (bot) =>
        (botLevel === "all" || bot.level === botLevel) &&
        (!botQuery.trim() || bot.name.includes(botQuery.trim()) || String(bot.rating).includes(botQuery.trim())),
    );
    return (
      <Sheet title="تحدٍ عبر الإنترنت" onClose={onClose} compact>
        <h3>لا يوجد منافس حاليًا</h3>
        <p className="duel-hint">
          اختر بوتًا من القائمة، ولكل بوت تصنيف وتقييم. مباراة البوت مقيّمة وتُسجّل في سجلك.
        </p>
        <p className="duel-hint" role="status">
          {prepFailed ? "تحضير الأسئلة تعذّر." : prepDone ? "الأسئلة جاهزة." : `نحضّر الأسئلة… ${progress}%`}
        </p>
        <div className="duel-search">
          <input
            value={botQuery}
            onChange={(event) => {
              setBotQuery(event.target.value);
              setBotLimit(40);
            }}
            placeholder="ابحث باسم البوت أو تقييمه"
            aria-label="ابحث عن بوت"
          />
        </div>
        <div className="duel-seg">
          {([["all", "الكل"], ["beginner", "مبتدئ"], ["intermediate", "متوسط"], ["expert", "محترف"]] as const).map(
            ([id, text]) => (
              <button
                key={id}
                type="button"
                className={botLevel === id ? "is-on" : ""}
                onClick={() => {
                  setBotLevel(id);
                  setBotLimit(40);
                }}
              >
                {text}
              </button>
            ),
          )}
        </div>
        <ul className="duel-bot-list">
          {list.slice(0, botLimit).map((bot) => (
            <li key={bot.id}>
              <button type="button" onClick={() => startWithBot(bot)}>
                <span className="duel-bot-avatar">{bot.name.charAt(0)}</span>
                <span className="duel-bot-name">{bot.name}</span>
                <span className="duel-bot-meta">
                  {bot.level === "beginner" ? "مبتدئ" : bot.level === "intermediate" ? "متوسط" : "محترف"} · {bot.rating}
                </span>
              </button>
            </li>
          ))}
        </ul>
        <div className="duel-actions">
          <button
            type="button"
            className="duel-ghost-button"
            onClick={() => setBotLimit((value) => value + 60)}
            disabled={list.length <= botLimit}
          >
            عرض المزيد
          </button>
          <button type="button" className="duel-ghost-button" onClick={onClose}>
            إلغاء
          </button>
        </div>
      </Sheet>
    );
  }

  if (searching) {
    return (
      <Sheet title="تحدٍ عبر الإنترنت" onClose={onClose} compact>
        <div className="duel-countdown" role="status" aria-live="polite">
          <div className="duel-countdown-number" key={left}>{left > 0 ? left : "•"}</div>
          <p className="duel-countdown-phrase" key={`p-${phraseIdx}`}>{ENCOURAGEMENT_PHRASES[phraseIdx]}</p>
          <p className="duel-countdown-salawat">{SALAWAT_PHRASE}</p>
          <p className="duel-hint">
            {opponent
              ? `وُجد منافسك: ${opponent}. يبدأ التحدي عند نهاية العد.`
              : searchDone
                ? "لا يوجد منافس الآن. نجهّز البوت…"
                : "نبحث عن منافس عبر الإنترنت…"}
          </p>
          <p className="duel-hint">
            {prepFailed
              ? "تحضير الأسئلة تعذّر، سنحاول عند البدء."
              : prepDone
                ? "الأسئلة جاهزة."
                : `نحضّر الأسئلة… ${progress}%`}
          </p>
          <div className="duel-actions">
            <button type="button" className="duel-ghost-button" onClick={onClose}>
              إلغاء
            </button>
          </div>
        </div>
        {mismatch ? (
          <div className="duel-mismatch-toast" role="alert" aria-live="assertive">
            <div className="duel-mismatch-head">
              <span className="duel-mismatch-icon">
                <Icon name="users" size={17} />
              </span>
              <div>
                <strong>يوجد منافس بإعدادات مختلفة</strong>
                <small>{mismatch.name} يبحث الآن عن خصم — لكن إعداداته مختلفة عن إعداداتك.</small>
              </div>
            </div>
            <div className="duel-mismatch-settings">
              <span className="duel-mismatch-label">إعدادات {mismatch.name}:</span>
              {settingsDiffLines(onlineSettings, mismatch.settings).map((line) => (
                <span key={line.label} className="duel-mismatch-chip">
                  {line.label}: <strong>{line.value}</strong>
                </span>
              ))}
            </div>
            <p className="duel-mismatch-time">
              تبقى الرسالة {Math.max(1, Math.ceil(mismatch.remainingMs / 1000))} ثانية حتى ينتهي بحثه.
            </p>
            <div className="duel-actions">
              <button
                type="button"
                className="duel-gold-button"
                onClick={() => {
                  matchRef.current?.acceptMismatch();
                  setMismatch(null);
                }}
              >
                موافقة والبدء معًا
              </button>
            </div>
          </div>
        ) : null}
      </Sheet>
    );
  }

  return (
    <Sheet title="تحدٍ عبر الإنترنت" onClose={onClose} compact>
      <Field label="اسمك" hint={`اكتب اسمك ليظهر لمنافسك. اسم حسابك: ${defaultName}`}>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="اكتب اسمك"
          autoComplete="name"
        />
      </Field>
      <Field label="المستوى" hint={`عدد الأسئلة: ${onlineSettings.count} سؤالًا — يحدده المستوى تلقائيًا.`}>
        <LevelPicker level={state.level} onLevel={state.setLevel} />
      </Field>
      <Field label={`وقت الإجابة: ${state.seconds > 0 ? `${state.seconds} ثانية` : "بلا وقت"}`} hint="اختر مستوى الوقت: بطيء 30 / متوسط 19 / سريع 12 / بلا وقت.">
        <select
          className="duel-time-select"
          value={state.seconds}
          onChange={(event) => state.setSeconds(Number(event.target.value))}
        >
          <option value={30}>بطيء — 30 ثانية لكل سؤال</option>
          <option value={19}>متوسط — 19 ثانية لكل سؤال</option>
          <option value={12}>سريع — 12 ثانية لكل سؤال</option>
          <option value={0}>بلا وقت — لا مؤقت</option>
        </select>
      </Field>
      <Field label="نطاق الأسئلة">
        <ScopePicker scope={state.scope} onChange={state.setScope} />
      </Field>
      {error ? <p className="duel-error" role="alert">{error}</p> : null}
      <button type="button" className="duel-gold-button is-wide" onClick={start}>
        ابحث عن منافس وابدأ
      </button>
    </Sheet>
  );
}

function CreateSheet({
  defaultName,
  showRating,
  autoCopyCode,
  myId,
  onSaveName,
  onClose,
  onStart,
}: {
  defaultName: string;
  showRating: boolean;
  autoCopyCode: boolean;
  myId: string;
  onSaveName: (name: string) => void;
  onClose: () => void;
  onStart: (setup: RoomSetup) => void;
}) {
  const [name, setName] = useState(defaultName);
  const [step, setStep] = useState<"form" | "share">("form");
  const [room, setRoom] = useState<{ code: string; number: string; seed: number } | null>(null);
  const [qr, setQr] = useState("");
  const [trickyOn, setTrickyOn] = useState(false);
  const [copied, setCopied] = useState(false);
  const [autoCopied, setAutoCopied] = useState(false);
  const [prep, setPrep] = useState<{ done: boolean; questions: DuelQuestion[]; progress: number }>({ done: false, questions: [], progress: 0 });
  /* عد تنازلي لإتاحة الغرفة: يبدأ مع التحضير وينتهي عند جهوز كل الأسئلة. */
  const [countdown, setCountdown] = useState(0);
  const [error, setError] = useState("");
  const state = useSettingsState(20);

  const create = () => {
    const scopeError = validateScope(state.scope);
    if (scopeError) return setError(scopeError);
    if (isForbiddenPlayerName(name)) return setError("اكتب اسمك الحقيقي (لا يُقبل زائر أو لاعب أو ضيف).");
    if (name.trim().length < 2) return setError("اكتب اسمك أولًا.");
    onSaveName(name.trim());
    const code = makeRoomCode();
    const number = makeRoomNumber();
    const seed = hashSeed(code);
    setRoom({ code, number, seed });
    setStep("share");
    setError("");
    setAutoCopied(false);
    if (autoCopyCode) {
      void navigator.clipboard
        .writeText(code)
        .then(() => {
          setAutoCopied(true);
        })
        .catch(() => undefined);
    }
    /* الأسئلة تُحضّر الآن في الخلفية، والعد التنازلي يعرض جاهزية الغرفة. */
    setPrep({ done: false, questions: [], progress: 0 });
    setCountdown(10);
    const settings = state.settings;
    const needed = Math.min(settings.count * 3 + 120, 4200);
    void buildQuestionSet(
      () => loadAyahPool(settings.scope, needed),
      settings,
      seed,
      trickyOn ? ["fib"] : [],
      (fraction) => setPrep((prev) => (prev.done ? prev : { ...prev, progress: fraction })),
    )
      .then((built) => setPrep({ done: true, questions: built, progress: 1 }))
      .catch(() => setPrep({ done: true, questions: [], progress: 1 }));
  };

  const roomReady = prep.done;

  useEffect(() => {
    if (step !== "share" || !room || countdown <= 0) return undefined;
    const timer = window.setTimeout(() => setCountdown((value) => Math.max(0, value - 1)), 1000);
    return () => window.clearTimeout(timer);
  }, [step, room, countdown]);

  const joinLink = room ? joinLinkFor(room.code) : "";

  useEffect(() => {
    if (!room) return;
    void QRCode.toDataURL(joinLinkFor(room.code), {
      margin: 1,
      width: 260,
      color: { dark: "#0f3f34", light: "#ffffff" },
    })
      .then(setQr)
      .catch(() => setQr(""));
  }, [room]);

  const copyLink = async () => {
    if (!joinLink) return;
    try {
      await navigator.clipboard.writeText(joinLink);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const shareLink = async () => {
    if (!joinLink) return;
    const text = `انضم إلى غرفتي في تحدي ثمار: ${room?.code}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: "تحدي ثمار", text, url: joinLink });
        return;
      } catch {
        /* المستخدم أغلق نافذة المشاركة. */
      }
    }
    void copyLink();
  };

  if (step === "share" && room) {
    return (
      <Sheet title="غرفتك جاهزة" onClose={onClose} compact>
        <div className="duel-room-code">
          <span>رمز الغرفة</span>
          <strong>{room.code}</strong>
          <span>رقم الغرفة</span>
          <strong>{room.number}</strong>
        </div>
        {autoCopied ? (
          <p className="duel-hint" role="status">تم نسخ رمز الغرفة تلقائيًا.</p>
        ) : null}
        {qr ? <img className="duel-qr" src={qr} alt="رمز دخول الغرفة" /> : null}
        <div className="duel-link-row">
          <input value={joinLink} readOnly dir="ltr" aria-label="رابط الغرفة" onFocus={(event) => event.currentTarget.select()} />
          <button type="button" className="duel-ghost-button" onClick={() => void copyLink()}>
            {copied ? "تم النسخ" : "انسخ الرابط"}
          </button>
        </div>
        <button type="button" className="duel-ghost-button is-wide" onClick={() => void shareLink()}>
          شارك الرابط
        </button>
        <p className="duel-hint">
          من يفتح الرابط أو يمسح الرمز يدخل الغرفة مباشرة. {describeScope(state.scope)} · {state.settings.count} سؤال.
        </p>
        <p className="duel-hint" role="status">
          {roomReady
            ? "الغرفة جاهزة بالكامل. يمكنك الدخول الآن."
            : `نجهّز الأسئلة… ${Math.round(prep.progress * 100)}% · يمكنك الدخول فور جهوزها`}
        </p>
        <button
          type="button"
          className="duel-gold-button is-wide"
          disabled={!roomReady}
          onClick={() =>
            onStart({
              code: room.code,
              mode: "room",
              settings: state.settings,
              /* إجابة محيرة: كل لاعب يكتب إجابة خاطئة ثم يصوّت الجميع. */
              tricky: trickyOn ? ["fib"] : [],
              /* التقييم عبر الإنترنت فقط. */
              rated: false,
              teams: false,
              seed: room.seed,
              hostId: myId,
              hostName: name.trim(),
              myName: name.trim(),
              showRating,
              questions: prep.questions.length ? prep.questions : undefined,
              prebuiltSeed: prep.questions.length ? room.seed : undefined,
            })
          }
        >
          ادخل الغرفة وابدأ
        </button>
        <button type="button" className="duel-ghost-button" onClick={() => setStep("form")}>تعديل الإعدادات</button>
      </Sheet>
    );
  }

  return (
    <Sheet title="إنشاء غرفة" onClose={onClose} compact>
      <Field label="اسمك" hint={`اكتب اسمك ليظهر لأعضاء الغرفة. اسم حسابك: ${defaultName}`}>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="اكتب اسمك"
          autoComplete="name"
        />
      </Field>
      <Field label="المستوى" hint="تُولَّد الأسئلة حسب المستوى المختار.">
        <LevelPicker level={state.level} onLevel={state.setLevel} />
      </Field>
      <Field label={`عدد الأسئلة: ${state.count}`}>
        <input
          type="range"
          min={5}
          max={DUEL_MAX_SETUP_QUESTIONS}
          step={5}
          value={state.count}
          onChange={(event) => state.setCount(Number(event.target.value))}
        />
      </Field>
      <Field label="نطاق الأسئلة">
        <ScopePicker scope={state.scope} onChange={state.setScope} />
      </Field>
      <Field label={`وقت الإجابة: ${state.seconds > 0 ? `${state.seconds} ثانية` : "بلا حد"}`}>
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={state.seconds}
          onChange={(event) => state.setSeconds(Number(event.target.value))}
        />
      </Field>
      <div className="duel-field">
        <span>أنواع الأسئلة</span>
        <div className="duel-type-grid">
          {ROOM_TYPES.map((entry) => {
                          const hasList = state.types.length > 0;
              const on = (!hasList || state.types.includes(entry.id)) && !(EXPERT_ONLY(entry.id) && state.level !== "expert");
              const locked = EXPERT_ONLY(entry.id) && state.level !== "expert";
            return (
              <button
                key={entry.id}
                type="button"
                className={on ? "is-on" : ""}
                disabled={locked}
                title={undefined}
                onClick={() => {
                  const all = ROOM_TYPES.map((item) => item.id);
                  const base = hasList ? state.types : all;
                  const next = base.includes(entry.id)
                    ? base.filter((item) => item !== entry.id)
                    : [...base, entry.id];
                  if (!next.length) return;
                  state.setTypes(next);
                }}
              >
                {entry.label}
              </button>
            );
          })}
        </div>
        <p className="duel-hint">
          يمكن ترك كل الأنواع مفعّلة، أو اختيار الأنواع التي تريدها. «اكتب الآية السابقة/التالية» تظهر في المستوى المحترف فقط.
        </p>
      </div>
      <label className="duel-check">
        <input type="checkbox" checked={trickyOn} onChange={(event) => setTrickyOn(event.target.checked)} />
        <span>إجابة محيرة</span>
      </label>
      <p className="duel-hint">
        {trickyOn
          ? "كل سؤال يُعرض للجميع. يكتب كل لاعب إجابة خاطئة في وقت محدد. بعد انتهاء الوقت أو حفظ الجميع، تُعرض الإجابات الخاطئة مع الصحيحة ويصوّت الجميع: من يختار الصحيح ينال نقطتين، ومن يصوّت لإجابتك الخاطئة تنال أنت نقطة."
          : "بدون هذا الخيار تبقى الأسئلة كما هي (اختيار، ترتيب، كتابة)."}
      </p>
      <p className="duel-hint">المجموعات تُكوَّن داخل الغرفة: اضغط اسم لاعب لتكوين مجموعة معه، واضغطه مرة أخرى للانفصال.</p>
      {error ? <p className="duel-error" role="alert">{error}</p> : null}
      <button type="button" className="duel-gold-button is-wide" onClick={create}>أنشئ الغرفة</button>
    </Sheet>
  );
}

function JoinSheet({
  defaultName,
  initialCode = "",
  onSaveName,
  onClose,
  onJoin,
}: {
  defaultName: string;
  initialCode?: string;
  onSaveName: (name: string) => void;
  onClose: () => void;
  onJoin: (code: string, name: string, settings: DuelSettings) => void;
}) {
  const [code, setCode] = useState(initialCode);
  const [name, setName] = useState(defaultName);
  const [scan, setScan] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const join = async (value = code) => {
    const clean = value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    if (clean.length !== 6) return setError("رمز الغرفة ٦ حروف أو أرقام.");
    if (isForbiddenPlayerName(name)) return setError("اكتب اسمك الحقيقي (لا يُقبل زائر أو لاعب أو ضيف).");
    if (name.trim().length < 2) return setError("اكتب اسمك أولًا.");
    setBusy(true);
    setError("");
    const exists = await roomExists(clean);
    setBusy(false);
    if (!exists) {
      setError("لا توجد غرفة بهذا الرمز الآن. تأكد من الرمز أو اطلب من صديقك فتح غرفته.");
      return;
    }
    onSaveName(name.trim());
    onJoin(clean, name.trim(), {
      level: "intermediate",
      scope: DEFAULT_SCOPE,
      seconds: 20,
      count: 20,
      speed: false,
    });
  };

  return (
    <Sheet title="انضمام لغرفة" onClose={onClose}>
      <Field label="اسمك" hint={`اكتب اسمك ليظهر لأعضاء الغرفة. اسم حسابك: ${defaultName}`}>
        <input
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="اكتب اسمك"
          autoComplete="name"
        />
      </Field>
      <Field label="رمز الغرفة">
        <input
          className="duel-code-input"
          value={code}
          onChange={(event) => setCode(event.target.value.toUpperCase().slice(0, 6))}
          placeholder="A1B2C3"
          inputMode="text"
          autoCapitalize="characters"
        />
      </Field>
      <button type="button" className="duel-ghost-button" onClick={() => setScan(true)}>
        <Icon name="camera" size={16} /> مسح رمز الغرفة
      </button>
      {error ? <p className="duel-error" role="alert">{error}</p> : null}
      <button type="button" className="duel-gold-button is-wide" onClick={() => void join()} disabled={busy}>
        {busy ? "نتحقق من الغرفة…" : "دخول"}
      </button>
      {scan ? (
        <Scanner
          onClose={() => setScan(false)}
          onCode={(value) => {
            setCode(value);
            setScan(false);
            void join(value);
          }}
        />
      ) : null}
    </Sheet>
  );
}

function Scanner({ onClose, onCode }: { onClose: () => void; onCode: (code: string) => void }) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let stream: MediaStream | null = null;
    let frame = 0;
    let stopped = false;
    const canvas = document.createElement("canvas");

    const tick = () => {
      if (stopped) return;
      const video = videoRef.current;
      if (video && video.readyState === video.HAVE_ENOUGH_DATA) {
        canvas.width = video.videoWidth;
        canvas.height = video.videoHeight;
        const context = canvas.getContext("2d", { willReadFrequently: true });
        if (context && canvas.width) {
          context.drawImage(video, 0, 0, canvas.width, canvas.height);
          const image = context.getImageData(0, 0, canvas.width, canvas.height);
          const found = jsQR(image.data, image.width, image.height, { inversionAttempts: "attemptBoth" });
          if (found?.data) {
            const roomCode = parseRoomCode(found.data);
            if (roomCode) {
              stopped = true;
              stream?.getTracks().forEach((track) => track.stop());
              onCode(roomCode);
              return;
            }
          }
        }
      }
      frame = window.requestAnimationFrame(tick);
    };

    const start = async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          frame = window.requestAnimationFrame(tick);
        }
      } catch {
        setError("تعذّر فتح الكاميرا. اكتب الرمز يدويًا.");
      }
    };
    void start();

    return () => {
      stopped = true;
      window.cancelAnimationFrame(frame);
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [onCode]);

  return (
    <div className="duel-scanner" role="dialog" aria-modal="true" aria-label="مسح رمز الغرفة">
      <video ref={videoRef} playsInline muted />
      <span className="duel-scanner-frame" aria-hidden="true" />
      {error ? <p className="duel-error">{error}</p> : <p>وجّه الكاميرا إلى رمز الغرفة.</p>}
      <button type="button" className="duel-ghost-button" onClick={onClose}>إلغاء</button>
    </div>
  );
}

function Sheet({
  title,
  onClose,
  compact = false,
  children,
}: {
  title: string;
  onClose: () => void;
  compact?: boolean;
  children: ReactNode;
}) {
  return (
    <div className="duel-sheet-backdrop" onClick={onClose} role="presentation">
      <div className={`duel-sheet${compact ? " is-compact" : ""}`} onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-label={title}>
        <header>
          <h3>{title}</h3>
          <button type="button" className="duel-icon-button" onClick={onClose} aria-label="إغلاق">
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className="duel-sheet-body">{children}</div>
      </div>
    </div>
  );
}

export const DUEL_MOTIVATION_COUNT = MOTIVATION.length;
export const DUEL_MAX_QUESTIONS = EXPERT_MAX;
export const DUEL_LEVEL_HINT = levelInfo("expert").count;
