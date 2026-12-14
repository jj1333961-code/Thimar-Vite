import { useEffect, useMemo, useRef, useState } from "react";
import { Icon } from "./ui";
import { allBots, botChatLine, randomBot, type DuelBot } from "../../lib/duelBots";
import DuelTrophy from "./DuelTrophy";
import { ChatPanel, PlayersRail, type ChatMessage } from "./DuelParts";
import { useDuelChannel, type DuelMessage } from "../../lib/duelNet";
import { clearPendingAbandon, markPendingAbandon, setDuelGuard } from "../../lib/duelGuard";
import {
  buildQuestionSet,
  isFibRoom,
  loadAyahPool,
  normalizeDuelAnswer,
  ROOM_TYPES,
  playAnswerSound,
  seededRandom,
  simulateBot,
  type DuelMatchReview,
  type DuelPlayerState,
  type DuelQuestion,
  type DuelSettings,
} from "../../lib/duel";

export type RoomSetup = {
  code: string;
  mode: "online" | "room";
  settings: DuelSettings;
  tricky: string[];
  rated: boolean;
  teams: boolean;
  seed: number;
  hostId: string;
  hostName: string;
  /** الاسم الذي كتبه اللاعب في نموذج الإعداد. */
  myName?: string;
  /** أسئلة حُضّرت أثناء البحث عن منافس، تُعرض فورًا. */
  questions?: DuelQuestion[];
  /** البذرة التي بُنيت بها الأسئلة المحضّرة. */
  prebuiltSeed?: number;
  /** دور اللاعب في مطابقة الإنترنت: يُحدَّد لحظة اللقاء فلا يتكرر المضيف. */
  onlineHost?: boolean;
  /** لم يوجد منافس في العد التنازلي: نبدأ فورًا مع هذا البوت. */
  autoBot?: DuelBot;
  /** اسم التحدي الذي يكتبه مشرف الغرفة. */
  roomName?: string;
  /** صورة الغرفة (Data URL) يرفعها المشرف، ويمكن إزالتها. */
  coverImage?: string;
  /** هل يظهر تقييم كل لاعب للباقين في الغرفة؟ */
  showRating?: boolean;
};

type AnswerRecord = { choice: string; correct: boolean; at: number; name: string };
type Answers = Record<number, Record<string, AnswerRecord>>;
/** خيار في جولة «إجابة محيرة»: إجابة لاعب أو الإجابة الصحيحة. */
type FibOption = { id: string; text: string; owner: string };
type FibLie = { name: string; text: string };
type DuelPhase = "question" | "reveal" | "fib-write" | "fib-vote" | "fib-result";

export type RoomResult = {
  players: DuelPlayerState[];
  myPlace: number;
  correct: number;
  total: number;
  won: boolean;
  rated: boolean;
  /** مراجعة أسئلة المباراة وإجاباتي، لحفظها في السجل. */
  review: DuelMatchReview[];
};

export default function DuelRoom({
  account,
  setup,
  myRating,
  onExit,
  onFinish,
  onAbandon,
  onBotSelected,
}: {
  account: { id: string; fullName: string };
  setup: RoomSetup;
  myRating: number;
  onExit: () => void;
  onFinish: (result: RoomResult) => string;
  /** تأكيد الانسحاب من مباراة بدأت عبر الإنترنت. */
  onAbandon?: (info: { players: number; correct: number; total: number; human: boolean }) => void;
  /** يُبلّغ الصفحة باسم البوت المختار لتسجيله في السجل. */
  onBotSelected?: (bot: DuelBot) => void;
}) {
  const me = useMemo(
    () => ({ id: account.id, name: setup.myName?.trim() || account.fullName || "لاعب", rating: myRating }),
    [account.id, account.fullName, myRating, setup.myName],
  );
  const channel = useDuelChannel(setup.code, me, true);
  const [info, setInfo] = useState<RoomSetup>(setup);
  /* أسئلة محضّرة مسبقًا: الدخول مباشرة بلا شاشة تحميل. */
  const [status, setStatus] = useState<"loading" | "lobby" | "playing" | "result">(
    setup.questions?.length ? "lobby" : "loading",
  );
  const [progress, setProgress] = useState("بانتظار الغرفة…");
  const [questions, setQuestions] = useState<DuelQuestion[]>([]);
  const [bots, setBots] = useState<DuelPlayerState[]>([]);
  const [index, setIndex] = useState(0);
  const [phase, setPhase] = useState<DuelPhase>("question");
  const [endsAt, setEndsAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const [answers, setAnswers] = useState<Answers>({});
  const [lockedBy, setLockedBy] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [writeValue, setWriteValue] = useState("");
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [chatOpen, setChatOpen] = useState(false);
  const [unread, setUnread] = useState(0);
  const [error, setError] = useState("");
  const [trophyOpen, setTrophyOpen] = useState(true);
  const [phrase, setPhrase] = useState("");
  /* عبر الإنترنت: لا شاشة انتظار. إن لم يصل منافس يظهر خيار البوت فورًا. */
  const [showBots, setShowBots] = useState(false);
  const [botQuery, setBotQuery] = useState("");
  const [botLevel, setBotLevel] = useState<"all" | "beginner" | "intermediate" | "expert">("all");
  const [botLimit, setBotLimit] = useState(40);
  const [chosenBot, setChosenBot] = useState<DuelBot | null>(null);
  const [confirmExit, setConfirmExit] = useState(false);
  /* مجموعات الغرفة: اسم المجموعة لكل لاعب. */
  const [groups, setGroups] = useState<Record<string, string>>({});
  const [groupDraft, setGroupDraft] = useState("");
  /* لوحة إعدادات الغرفة (⚙️) للمشرف. */
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [roomNameDraft, setRoomNameDraft] = useState(setup.roomName ?? "");
  const [coverDraft, setCoverDraft] = useState(setup.coverImage ?? "");
  const [showRatingDraft, setShowRatingDraft] = useState(setup.showRating ?? false);
  const [rebuildKey, setRebuildKey] = useState(0);
  /* إجابة محيرة: إجابات اللاعبين الخاطئة، ثم خيارات التصويت، ثم الأصوات والنقاط. */
  const [fibLies, setFibLies] = useState<Record<number, Record<string, FibLie>>>({});
  const [fibPack, setFibPack] = useState<Record<number, FibOption[]>>({});
  const [fibVotes, setFibVotes] = useState<Record<number, Record<string, string>>>({});
  const [fibPoints, setFibPoints] = useState<Record<string, number>>({});
  /* عد تنازلي لبدء مباراة الإنترنت بعد لقاء المنافس. */
  const [startAt, setStartAt] = useState(0);
  const startAtRef = useRef(startAt);
  startAtRef.current = startAt;

  const answersRef = useRef<Answers>({});
  answersRef.current = answers;
  const statusRef = useRef(status);
  statusRef.current = status;
  const indexRef = useRef(index);
  indexRef.current = index;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const questionsRef = useRef(questions);
  questionsRef.current = questions;
  const botsRef = useRef(bots);
  botsRef.current = bots;
  const infoRef = useRef(info);
  infoRef.current = info;
  const fibMode = isFibRoom(info.tricky ?? []);
  const fibRef = useRef(fibMode);
  fibRef.current = fibMode;
  const fibLiesRef = useRef(fibLies);
  fibLiesRef.current = fibLies;
  const fibPackRef = useRef(fibPack);
  fibPackRef.current = fibPack;
  const fibVotesRef = useRef(fibVotes);
  fibVotesRef.current = fibVotes;
  const fibPointsRef = useRef(fibPoints);
  fibPointsRef.current = fibPoints;
  const startedRef = useRef(false);
  const finishedRef = useRef(false);
  const buildingRef = useRef(false);
  const builtSeedRef = useRef<number | null>(null);
  const timersRef = useRef<number[]>([]);
  const acceleratedRef = useRef(false);
  /* بصمة نوع الأسئلة والوقت عند المنضم، لإعادة البناء عند تغييرهما. */
  const labelRef = useRef("");

  /*
   * الإجابة الصحيحة والمرجع يبقيان خارج ما يُعرض في الشاشة:
   * الأسئلة في الحالة بلا إجابة ولا مرجع، والتصحيح يتم من هذه الخريطة.
   */
  const secretsRef = useRef<Map<string, { answer: string; reference: string }>>(new Map());
  const answerOf = (item?: DuelQuestion) => (item ? secretsRef.current.get(item.id)?.answer ?? item.answer : "");
  const referenceOf = (item?: DuelQuestion) =>
    item ? secretsRef.current.get(item.id)?.reference ?? item.reference : "";
  const applyQuestions = (list: DuelQuestion[]) => {
    const map = new Map<string, { answer: string; reference: string }>();
    for (const item of list) map.set(item.id, { answer: item.answer, reference: item.reference });
    secretsRef.current = map;
    const safe = list.map((item) => ({ ...item, answer: "", reference: "" }));
    setQuestions(safe);
    questionsRef.current = safe;
  };

  const hostId = info.mode === "room" ? info.hostId : pickHostId(channel.players, account.id);
  const isHost =
    info.mode === "online" && setup.onlineHost !== undefined ? setup.onlineHost : hostId === account.id;
  const hostName =
    channel.players.find((player) => player.id === hostId)?.name ?? info.hostName;

  const players = useMemo<DuelPlayerState[]>(() => {
    const all = [...channel.players, ...bots];
    const unique = new Map(all.map((player) => [player.id, player]));
    return Array.from(unique.values()).map((player, position) => {
      const mine = Object.values(answers).flatMap((perQuestion) =>
        Object.entries(perQuestion)
          .filter(([id]) => id === player.id)
          .map(([, record]) => record),
      );
      return {
        ...player,
        team: info.teams ? (position % 2 === 0 ? "A" : "B") : undefined,
        correct: mine.filter((record) => record.correct).length,
        wrong: mine.filter((record) => !record.correct).length,
        score: fibMode ? fibPoints[player.id] ?? 0 : mine.filter((record) => record.correct).length,
      };
    });
  }, [channel.players, bots, answers, info.teams, fibMode, fibPoints]);
  const playersRef = useRef(players);
  playersRef.current = players;

  const question = questions[index];
  const myAnswer = answers[index]?.[account.id];
  const remaining = Math.max(0, Math.ceil((endsAt - now) / 1000));
  const startCount = startAt ? Math.max(0, Math.ceil((startAt - now) / 1000)) : 0;

  /** يحفظ انسحابًا مؤجلًا لو غادر اللاعب الموقع ولم يعد في وقت السؤال. */
  const rememberLeave = () => {
    if (!startedRef.current || finishedRef.current) return;
    markPendingAbandon({
      lastSeen: Date.now(),
      limitMs: (infoRef.current.settings.seconds || 20) * 1000,
      rated: infoRef.current.rated && infoRef.current.mode === "online",
      human: infoRef.current.rated && infoRef.current.mode === "online",
      players: playersRef.current.length,
      correct: playersRef.current.find((player) => player.id === account.id)?.correct ?? 0,
      total: questionsRef.current.length,
      code: setup.code,
    });
  };

  /** قدرة الانسحاب الحالية: عبر الإنترنت وبعد بدء المباراة. */
  const canWithdraw =
    info.mode === "online" && status === "playing" && startedRef.current && !finishedRef.current;

  /* تأكيد قبل إغلاق النافذة أو الانتقال إلى صفحة أخرى أثناء المباراة. */
  useEffect(() => {
    if (!canWithdraw) return undefined;
    const message = info.rated
      ? "أنت داخل تحدٍّ عبر الإنترنت. إن خرجت ستُسجّل انسحابًا وتُخصم ٢٠ نقطة. هل تريد الانسحاب؟"
      : "أنت داخل مباراة. إن خرجت ستُسجّل انسحابًا. هل تريد الانسحاب؟";
    setDuelGuard({ message });
    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      rememberLeave();
      event.preventDefault();
      event.returnValue = message;
    };
    const onPageHide = () => rememberLeave();
    window.addEventListener("beforeunload", onBeforeUnload);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      setDuelGuard(null);
      window.removeEventListener("beforeunload", onBeforeUnload);
      window.removeEventListener("pagehide", onPageHide);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canWithdraw, info.rated]);

  /* خرج من الشاشة إلى تطبيق أو صفحة أخرى: عند عودته نسأله هل يريد الانسحاب. */
  useEffect(() => {
    if (!canWithdraw) return undefined;
    let hiddenAt = 0;
    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        rememberLeave();
        return;
      }
      if (hiddenAt && !finishedRef.current && Date.now() - hiddenAt > 3000) {
        setConfirmExit(true);
      }
      hiddenAt = 0;
    };
    document.addEventListener("visibilitychange", onVisibility);
    return () => document.removeEventListener("visibilitychange", onVisibility);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canWithdraw]);

  useEffect(() => {
    acceleratedRef.current = false;
  }, [index]);

  useEffect(() => {
    if (phase !== "question" || !endsAt || players.length === 0) return;
    const finished = players.filter((player) => Boolean(answers[index]?.[player.id])).length;
    if (finished > players.length / 2 && !acceleratedRef.current) {
      acceleratedRef.current = true;
      const timer = window.setTimeout(() => {
        setEndsAt((prev) => Math.max(Date.now() + 1000, prev - 2000));
      }, 1000);
      timersRef.current.push(timer);
    }
  }, [players, answers, index, phase, endsAt]);

  const later = (fn: () => void, ms: number) => {
    const id = window.setTimeout(fn, ms);
    timersRef.current.push(id);
    return id;
  };

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => {
      window.clearInterval(timer);
      timersRef.current.forEach((id) => window.clearTimeout(id));
      timersRef.current = [];
    };
  }, []);

  /* ---------- المضيف: تحضير الأسئلة ثم إرسالها ---------- */
  useEffect(() => {
    if (!isHost) return undefined;
    let cancelled = false;
    const prepare = async () => {
      try {
        /* أسئلة حُضّرت قبل الدخول: تُعرض مباشرة بلا إعادة بناء ولا انتظار. */
        if (setup.questions?.length && rebuildKey === 0) {
          if (cancelled) return;
          applyQuestions(setup.questions);
          builtSeedRef.current = setup.prebuiltSeed ?? setup.seed;
          setStatus("lobby");
          return;
        }
        const needed = Math.min(setup.settings.count * 3 + 120, 4200);
        /* الغرفة: بذرة جديدة لكل مباراة. الإنترنت: البذرة المحضّرة نفسها للطرفين. */
        const matchSeed =
          (rebuildKey > 0 ? builtSeedRef.current : null) ??
          setup.prebuiltSeed ??
          (setup.mode === "online"
            ? setup.seed >>> 0
            : (setup.seed ^ (Date.now() >>> 0)) >>> 0);
        const nextInfo = { ...infoRef.current, seed: matchSeed, hostId: account.id, hostName: me.name };
        infoRef.current = nextInfo;
        setInfo(nextInfo);
        setProgress("نحضّر الأسئلة…");
        const built = await buildQuestionSet(
          () => loadAyahPool(setup.settings.scope, needed),
          infoRef.current.settings,
          matchSeed,
          setup.tricky,
          (fraction) => setProgress(`نحضّر الأسئلة… ${Math.round(fraction * 100)}%`),
        );
        if (cancelled) return;
        if (!built.length) {
          setError("لم نجد أسئلة كافية في هذا النطاق. وسّع النطاق أو غيّر المستوى.");
          setStatus("lobby");
          return;
        }
        applyQuestions(built);
        builtSeedRef.current = matchSeed;
        setStatus("lobby");
      } catch (reason) {
        if (cancelled) return;
        setError(reason instanceof Error ? reason.message : "تعذّر تحضير الأسئلة.");
        setStatus("lobby");
      }
    };
    void prepare();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, rebuildKey]);

  /* ---------- المضيف: مشاركة معلومات الغرفة مع المنضمين ---------- */
  useEffect(() => {
    if (!isHost) return undefined;
    const share = () =>
      channel.send({
        t: "info",
        settings: infoRef.current.settings,
        tricky: infoRef.current.tricky,
        rated: infoRef.current.rated,
        teams: infoRef.current.teams,
        seed: infoRef.current.seed,
        startAt: startAtRef.current,
        hostId: account.id,
        hostName: me.name,
        roomName: infoRef.current.roomName,
        coverImage: infoRef.current.coverImage,
        showRating: infoRef.current.showRating,
      });
    share();
    const timer = window.setInterval(share, 2500);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost]);

  /* ---------- المنضم عبر الإنترنت: أسئلة حاضرة من شاشة البحث ---------- */
  useEffect(() => {
    if (info.mode !== "online" || isHost || questions.length) return;
    if (!setup.questions?.length) return;
    applyQuestions(setup.questions);
    builtSeedRef.current = setup.prebuiltSeed ?? setup.seed;
    setStatus("lobby");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.mode, isHost, questions.length, setup.questions]);

  /* ---------- المنضم: يبني الأسئلة محليًا من بذرة الغرفة نفسها ---------- */
  /* مفتاح ثابت للإعدادات، حتى لا يعيد كل رسالة info تشغيل البناء من جديد. */
  const joinKey = [
    info.seed,
    info.settings.level,
    info.settings.count,
    info.settings.seconds,
    (info.settings.types ?? []).join(","),
    info.settings.scope.kind,
    info.settings.scope.juzs.join(","),
    info.settings.scope.surahs.join(","),
    (info.tricky ?? []).join(","),
  ].join("|");

  useEffect(() => {
    if (isHost || !info.hostId || questions.length || buildingRef.current) return undefined;
    let cancelled = false;
    const prepare = async () => {
      buildingRef.current = true;
      try {
        setProgress("نحضّر الأسئلة…");
        const needed = Math.min(info.settings.count * 3 + 120, 4200);
        const built = await buildQuestionSet(
          () => loadAyahPool(info.settings.scope, needed),
          info.settings,
          info.seed,
          info.tricky,
          (fraction) => setProgress(`نحضّر الأسئلة… ${Math.round(fraction * 100)}%`),
        );
        if (cancelled) return;
        if (!built.length) return;
        applyQuestions(built);
        builtSeedRef.current = info.seed;
        setStatus("lobby");
      } catch {
        if (!cancelled) setError("تعذّر تحضير الأسئلة. تحقق من الاتصال.");
      } finally {
        buildingRef.current = false;
      }
    };
    void prepare();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, info.hostId, joinKey, questions.length]);

  /** بوت مختار من القائمة: مباراة غير مقيّمة وتُسجّل في السجل. */
  const playBot = (bot: DuelBot) => {
    const player: DuelPlayerState = {
      id: bot.id,
      name: bot.name,
      rating: bot.rating,
      isBot: true,
      isHost: false,
      score: 0,
      correct: 0,
      wrong: 0,
    };
    setChosenBot(bot);
    setBots([player]);
    botsRef.current = [player];
    setInfo((prev) => ({ ...prev, rated: false }));
    setShowBots(false);
    onBotSelected?.(bot);
    window.setTimeout(() => beginMatch(), 200);
  };

  /* انتهى العد التنازلي بلا منافس بشري: نبدأ مع البوت المحضّر فورًا. */
  useEffect(() => {
    if (info.mode !== "online" || status !== "lobby" || startedRef.current) return;
    if (!setup.autoBot || botsRef.current.length || !questions.length) return;
    playBot(setup.autoBot);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.mode, status, questions.length, setup.autoBot]);

  const leave = () => {
    const started = status !== "loading" && status !== "lobby";
    if (info.mode === "online" && started && !finishedRef.current) {
      setConfirmExit(true);
      return;
    }
    clearPendingAbandon();
    onExit();
  };

  const wrongOption = (current: DuelQuestion, seedText: string, position: number) => {
    if (current.type === "order") return "";
    const options = current.options.filter((option) => option !== answerOf(current));
    if (!options.length) return "";
    let hash = 7;
    for (const char of `${seedText}-${position}`) hash = (hash * 31 + char.charCodeAt(0)) % 100000;
    return options[hash % options.length];
  };

  const registerAnswer = (position: number, id: string, name: string, choice: string, correct: boolean) => {
    setAnswers((prev) => ({
      ...prev,
      [position]: { ...(prev[position] ?? {}), [id]: { choice, correct, at: Date.now(), name } },
    }));
  };

  const lock = (position: number, name: string) => {
    setLockedBy(name);
    channel.send({ t: "lock", i: position, name });
  };

  const registerLie = (position: number, id: string, name: string, text: string) => {
    const clean = text.trim().slice(0, 80);
    if (!clean) return;
    setFibLies((prev) => ({
      ...prev,
      [position]: { ...(prev[position] ?? {}), [id]: { name, text: clean } },
    }));
  };

  const openQuestion = (position: number) => {
    const seconds = infoRef.current.settings.seconds || 20;
    const endsAtValue = Date.now() + seconds * 1000;
    const fib = fibRef.current;
    setIndex(position);
    indexRef.current = position;
    const firstPhase: DuelPhase = fib ? "fib-write" : "question";
    setPhase(firstPhase);
    phaseRef.current = firstPhase;
    setEndsAt(endsAtValue);
    setLockedBy(null);
    setPicked([]);
    setWriteValue("");
    if (fib) {
      setFibLies((prev) => ({ ...prev, [position]: {} }));
      setFibVotes((prev) => ({ ...prev, [position]: {} }));
    }
    channel.send({ t: "q", i: position, endsAt: endsAtValue, fib });
    const current = questionsRef.current[position];
    if (!current) return;
    botsRef.current.forEach((bot, order) => {
      const plan = simulateBot(infoRef.current.settings.level, seconds, setup.seed + position * 97 + order * 13);
      /* البوت المختار سريع: يجيب في أول ثلاث ثوانٍ تقريبًا. */
      const botDelay = Math.min(fib ? 4200 : 3000, Math.max(900, plan.delay * 0.35));
      later(() => {
        if (statusRef.current !== "playing" || indexRef.current !== position) return;
        if (fibRef.current) {
          if (phaseRef.current !== "fib-write") return;
          const lie = wrongOption(current, bot.id, position) || `ليس ${answerOf(current)}`;
          registerLie(position, bot.id, bot.name, lie);
          channel.send({ t: "fib-lie", i: position, pid: bot.id, name: bot.name, text: lie });
          return;
        }
        if (phaseRef.current !== "question") return;
        const correctOption = plan.correct ? answerOf(current) : wrongOption(current, bot.id, position);
        if (!correctOption) return;
        const isRight = correctOption === answerOf(current);
        registerAnswer(position, bot.id, bot.name, correctOption, isRight);
        channel.send({
          t: "a",
          i: position,
          pid: bot.id,
          name: bot.name,
          choice: correctOption,
          correct: isRight,
        });
        if (infoRef.current.settings.speed && isRight) lock(position, bot.name);
      }, botDelay);
    });
  };

  const reveal = (position: number) => {
    if (phaseRef.current === "reveal") return;
    setPhase("reveal");
    phaseRef.current = "reveal";
    channel.send({ t: "reveal", i: position, answers: answersRef.current[position] ?? {} });
    later(() => {
      if (statusRef.current !== "playing" || indexRef.current !== position) return;
      if (position + 1 >= questionsRef.current.length) {
        channel.send({ t: "end" });
        finish();
      } else {
        openQuestion(position + 1);
      }
    }, 3600);
  };

  /* ---------- إجابة محيرة: جمع الإجابات الخاطئة ثم التصويت ثم النقاط ---------- */

  /** المضيف: يبني قائمة التصويت من إجابات اللاعبين الخاطئة + الإجابة الصحيحة. */
  const buildFibPack = (position: number) => {
    const current = questionsRef.current[position];
    if (!current) return;
    const lies = fibLiesRef.current[position] ?? {};
    const truth = normalizeDuelAnswer(answerOf(current));
    const seen = new Set<string>();
    const options: FibOption[] = [];
    Object.entries(lies).forEach(([pid, lie]) => {
      const text = lie.text.trim();
      const key = normalizeDuelAnswer(text);
      if (!text || key === truth || seen.has(key)) return;
      seen.add(key);
      options.push({ id: `lie-${pid}`, text, owner: pid });
    });
    options.push({ id: "true", text: answerOf(current), owner: "" });
    /* إجابات محيرة تلقائية: يكتمل العدد دائمًا (عدد اللاعبين + الإجابة الصحيحة)،
       حتى إن لم يكتب أحد إجابة خاطئة. الإجابات التلقائية لا تمنح أحدًا نقاطًا. */
    const wanted = Math.max(4, playersRef.current.length + 1);
    const autoPool = (current.options ?? []).filter((value) => value && normalizeDuelAnswer(value) !== truth);
    for (const text of autoPool) {
      if (options.length >= wanted) break;
      const key = normalizeDuelAnswer(text);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      options.push({ id: `auto-${options.length}`, text, owner: "" });
    }
    const rng = seededRandom((setup.seed + position * 131) >>> 0);
    for (let i = options.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    const seconds = Math.min(45, Math.max(8, infoRef.current.settings.seconds || 20));
    const ends = Date.now() + seconds * 1000;
    setFibPack((prev) => ({ ...prev, [position]: options }));
    setPhase("fib-vote");
    phaseRef.current = "fib-vote";
    setEndsAt(ends);
    channel.send({ t: "fib-pack", i: position, options, endsAt: ends });
  };

  /** المضيف: يحتسب النقاط ويرسل نتيجة الجولة. */
  const finishFib = (position: number, givenVotes?: Record<string, string>, givenPoints?: Record<string, number>) => {
    const current = questionsRef.current[position];
    if (!current) return;
    const pack = fibPackRef.current[position] ?? [];
    const lies = fibLiesRef.current[position] ?? {};
    const votes = givenVotes ?? fibVotesRef.current[position] ?? {};
    const truth = normalizeDuelAnswer(answerOf(current));
    const totals: Record<string, number> = { ...(givenPoints ?? fibPointsRef.current) };
    if (!givenPoints) {
      /* اختيار الصحيح: نقطتان. كل صوت لإجابتك الخاطئة: نقطة. كتابة الصحيح نفسه: ٣ نقاط. */
      Object.entries(votes).forEach(([pid, choice]) => {
        if (choice === "true") {
          totals[pid] = (totals[pid] ?? 0) + 2;
          return;
        }
        const option = pack.find((item) => item.id === choice);
        if (option?.owner) totals[option.owner] = (totals[option.owner] ?? 0) + 1;
      });
      Object.entries(lies).forEach(([pid, lie]) => {
        if (normalizeDuelAnswer(lie.text) === truth) totals[pid] = (totals[pid] ?? 0) + 3;
      });
      channel.send({ t: "fib-end", i: position, votes, points: totals });
    }
    setFibPoints(totals);
    const nextAnswers: Record<string, AnswerRecord> = {};
    Object.keys(lies).forEach((pid) => {
      const vote = votes[pid] ?? "";
      const option = pack.find((item) => item.id === vote);
      const wroteTrue = normalizeDuelAnswer(lies[pid]?.text) === truth;
      nextAnswers[pid] = {
        choice: option?.text ?? "",
        correct: vote === "true" || wroteTrue,
        at: Date.now(),
        name: lies[pid]?.name ?? playersRef.current.find((player) => player.id === pid)?.name ?? "لاعب",
      };
    });
    setAnswers((prev) => ({ ...prev, [position]: { ...(prev[position] ?? {}), ...nextAnswers } }));
    setFibVotes((prev) => ({ ...prev, [position]: votes }));
    setPhase("fib-result");
    phaseRef.current = "fib-result";
  };

  const finish = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    clearPendingAbandon();
    setStatus("result");
  };

  const beginMatch = () => {
    if (!questionsRef.current.length || startedRef.current) return;
    if (infoRef.current.mode === "online" && channel.players.length < 2 && botsRef.current.length === 0) return;
    startedRef.current = true;
    channel.send({ t: "begin", at: Date.now() });
    setStartAt(0);
    setStatus("playing");
    openQuestion(0);
  };

  /* ---------- رسائل الغرفة ---------- */
  useEffect(() => {
    channel.setHandler((message: DuelMessage) => {
      switch (message.t) {
        case "info": {
          /* تغيّر نوع الأسئلة أو وقتها في اللوبي: نعيد البناء بالإعدادات الجديدة. */
          if (!isHost && statusRef.current === "lobby") {
            const incoming = (message.settings as DuelSettings | undefined) ?? null;
            const label = `${(incoming?.types ?? []).join(",")}|${Number(incoming?.seconds) || 0}`;
            if (labelRef.current && labelRef.current !== label) {
              labelRef.current = label;
              setQuestions([]);
              questionsRef.current = [];
              secretsRef.current = new Map();
              buildingRef.current = false;
              setStatus("loading");
            } else {
              labelRef.current = label;
            }
          }
          /* إذا تغيّرت بذرة الغرفة نعيد بناء الأسئلة حتى يلعب الجميع الأسئلة نفسها. */
          const nextSeed = Number(message.seed);
          if (!isHost && nextSeed && builtSeedRef.current !== null && builtSeedRef.current !== nextSeed) {
            setQuestions([]);
            questionsRef.current = [];
            secretsRef.current = new Map();
            builtSeedRef.current = null;
            buildingRef.current = false;
            setStatus("loading");
          }
          setInfo((prev) => ({
            ...prev,
            settings: (message.settings as DuelSettings) ?? prev.settings,
            tricky: (message.tricky as string[]) ?? prev.tricky,
            rated: Boolean(message.rated),
            teams: Boolean(message.teams),
            seed: Number(message.seed) || prev.seed,
            hostId: String(message.hostId ?? prev.hostId),
            hostName: String(message.hostName ?? prev.hostName),
            roomName: typeof message.roomName === "string" ? message.roomName : prev.roomName,
            coverImage: typeof message.coverImage === "string" ? message.coverImage : prev.coverImage,
            showRating: typeof message.showRating === "boolean" ? message.showRating : prev.showRating,
          }));
          if (Number(message.startAt)) setStartAt(Number(message.startAt));
          break;
        }
        case "meta": {
          setInfo((prev) => ({
            ...prev,
            settings: {
              ...prev.settings,
              seconds: Number(message.seconds) || prev.settings.seconds,
              speed: Boolean(message.speed),
            },
          }));
          break;
        }
        case "bots": {
          setBots((message.bots as DuelPlayerState[]) ?? []);
          break;
        }
        case "begin": {
          setStatus((value) => (value === "result" ? value : "playing"));
          break;
        }
        case "q": {
          const position = Number(message.i) || 0;
          setIndex(position);
          setEndsAt(Number(message.endsAt) || Date.now());
          const firstPhase: DuelPhase = message.fib ? "fib-write" : "question";
          setPhase(firstPhase);
          phaseRef.current = firstPhase;
          setLockedBy(null);
          setPicked([]);
          setWriteValue("");
          if (message.fib) {
            setFibLies((prev) => ({ ...prev, [position]: {} }));
            setFibVotes((prev) => ({ ...prev, [position]: {} }));
          }
          break;
        }
        case "fib-lie": {
          if (Number(message.i) !== indexRef.current) break;
          registerLie(
            Number(message.i),
            String(message.pid ?? ""),
            String(message.name ?? "لاعب"),
            String(message.text ?? ""),
          );
          break;
        }
        case "fib-pack": {
          if (Number(message.i) !== indexRef.current) break;
          const options = Array.isArray(message.options) ? (message.options as FibOption[]) : [];
          setFibPack((prev) => ({ ...prev, [Number(message.i)]: options }));
          setPhase("fib-vote");
          phaseRef.current = "fib-vote";
          setEndsAt(Number(message.endsAt) || Date.now());
          break;
        }
        case "fib-vote": {
          if (Number(message.i) !== indexRef.current) break;
          const position = Number(message.i);
          const pid = String(message.pid ?? "");
          if (!pid) break;
          setFibVotes((prev) => ({
            ...prev,
            [position]: { ...(prev[position] ?? {}), [pid]: String(message.choice ?? "") },
          }));
          break;
        }
        case "fib-end": {
          finishFib(
            Number(message.i),
            (message.votes as Record<string, string>) ?? {},
            (message.points as Record<string, number>) ?? {},
          );
          break;
        }
        case "start-in": {
          setStartAt(Number(message.at) || 0);
          break;
        }
        case "a": {
          if (Number(message.i) !== indexRef.current) break;
          registerAnswer(
            Number(message.i),
            String(message.pid),
            String(message.name ?? "لاعب"),
            String(message.choice ?? ""),
            Boolean(message.correct),
          );
          break;
        }
        case "lock": {
          if (Number(message.i) !== indexRef.current) break;
          setLockedBy(String(message.name ?? ""));
          break;
        }
        case "reveal": {
          setAnswers((prev) => ({
            ...prev,
            [Number(message.i)]: (message.answers as Record<string, AnswerRecord>) ?? {},
          }));
          setPhase("reveal");
          phaseRef.current = "reveal";
          break;
        }
        case "end": {
          finish();
          break;
        }
        case "chat": {
          const text = String(message.text ?? "").trim();
          if (!text) break;
          setChat((prev) => [
            ...prev,
            { id: String(message.id ?? `${Date.now()}`), name: String(message.name ?? "لاعب"), text, at: Date.now() },
          ]);
          setUnread((value) => value + 1);
          break;
        }
        case "group": {
          const id = String(message.id ?? "");
          if (!id) break;
          const name = String(message.name ?? "");
          setGroups((prev) => {
            const next = { ...prev };
            if (name) next[id] = name;
            else delete next[id];
            return next;
          });
          break;
        }
        case "group-many": {
          const ids = Array.isArray(message.ids) ? (message.ids as unknown[]).map(String) : [];
          const name = String(message.name ?? "");
          if (!ids.length) break;
          setGroups((prev) => {
            const next = { ...prev };
            ids.forEach((id) => {
              if (name) next[id] = name;
              else delete next[id];
            });
            return next;
          });
          break;
        }
        case "group-rename": {
          const from = String(message.from ?? "");
          const to = String(message.to ?? "").trim();
          if (!from || !to) break;
          setGroups((prev) => {
            const next: Record<string, string> = {};
            Object.entries(prev).forEach(([id, name]) => {
              next[id] = name === from ? to : name;
            });
            return next;
          });
          break;
        }
        default:
          break;
      }
    });
  });

  /* ---------- التحدي عبر الإنترنت ---------- */
  /* وصل المنافس: عدّ تنازلي قصير، والأسئلة تُحضّر في الوقت نفسه. */
  useEffect(() => {
    if (info.mode !== "online" || status !== "lobby" || !isHost || startedRef.current) return;
    if (channel.players.length < 2 || startAt) return;
    const at = Date.now() + 3500;
    setStartAt(at);
    channel.send({ t: "start-in", at });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.mode, status, isHost, channel.players.length, startAt]);

  /* ينتهي العد التنازلي والأسئلة جاهزة: نبدأ تلقائيًا. */
  useEffect(() => {
    if (info.mode !== "online" || status !== "lobby" || !isHost || startedRef.current) return;
    if (!startAt || now < startAt || !questions.length) return;
    beginMatch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.mode, status, isHost, startAt, now, questions.length]);

  /* ---------- المضيف: كشف الإجابة عند نهاية الوقت أو إجابة الجميع ---------- */
  useEffect(() => {
    if (status !== "playing" || phase !== "question" || !isHost) return undefined;
    const answered = answers[index] ?? {};
    const everyone = players.length > 0 && players.every((player) => answered[player.id]);
    const delay = everyone ? 700 : Math.max(0, endsAt - Date.now()) + 300;
    const timer = window.setTimeout(() => reveal(index), delay);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, phase, index, endsAt, answers, isHost, players.length]);

  /* ---------- المضيف: جولات «إجابة محيرة» ---------- */

  /* كل اللاعبين كتبوا أو انتهى الوقت: نبني قائمة التصويت. */
  useEffect(() => {
    if (!isHost || !fibMode || status !== "playing" || phase !== "fib-write") return undefined;
    const collected = fibLies[index] ?? {};
    const everyone = players.length > 0 && players.every((player) => Boolean(collected[player.id]?.text));
    const delay = everyone ? 600 : Math.max(0, endsAt - Date.now()) + 250;
    const timer = window.setTimeout(() => buildFibPack(index), delay);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, fibMode, status, phase, index, endsAt, fibLies, players.length]);

  /* كل اللاعبين صوّتوا أو انتهى الوقت: نحسب النقاط. */
  useEffect(() => {
    if (!isHost || !fibMode || status !== "playing" || phase !== "fib-vote") return undefined;
    const votes = fibVotes[index] ?? {};
    const everyone = players.length > 0 && players.every((player) => Boolean(votes[player.id]));
    const delay = everyone ? 600 : Math.max(0, endsAt - Date.now()) + 250;
    const timer = window.setTimeout(() => finishFib(index), delay);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, fibMode, status, phase, index, endsAt, fibVotes, players.length]);

  /* البوتات تصوّت بعد ظهور الخيارات. */
  useEffect(() => {
    if (!isHost || !fibMode || status !== "playing" || phase !== "fib-vote") return undefined;
    const pack = fibPack[index] ?? [];
    if (!pack.length) return undefined;
    const votes = fibVotes[index] ?? {};
    const timers: number[] = [];
    botsRef.current.forEach((bot, order) => {
      if (votes[bot.id]) return;
      const choices = pack.filter((option) => option.owner !== bot.id);
      if (!choices.length) return;
      const rng = seededRandom((setup.seed + index * 613 + order * 41) >>> 0);
      const truth = choices.find((option) => option.id === "true");
      const pick = truth && rng() < 0.35 ? truth : choices[Math.floor(rng() * choices.length)];
      if (!pick) return;
      const delay = 900 + order * 550 + Math.floor(rng() * 1400);
      timers.push(
        window.setTimeout(() => {
          if (phaseRef.current !== "fib-vote" || indexRef.current !== index) return;
          setFibVotes((prev) => ({ ...prev, [index]: { ...(prev[index] ?? {}), [bot.id]: pick.id } }));
          channel.send({ t: "fib-vote", i: index, pid: bot.id, choice: pick.id });
        }, delay),
      );
    });
    return () => timers.forEach((id) => window.clearTimeout(id));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, fibMode, status, phase, index, fibPack, fibVotes, setup.seed]);

  /* بعد نتيجة الجولة: السؤال التالي أو النهاية. */
  useEffect(() => {
    if (!isHost || !fibMode || status !== "playing" || phase !== "fib-result" || finishedRef.current) return undefined;
    const timer = window.setTimeout(() => {
      if (statusRef.current !== "playing" || phaseRef.current !== "fib-result" || indexRef.current !== index) return;
      if (index + 1 >= questionsRef.current.length) {
        channel.send({ t: "end" });
        finish();
      } else {
        openQuestion(index + 1);
      }
    }, 5200);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isHost, fibMode, status, phase, index]);

  const ranking = useMemo(
    () => [...players].sort((a, b) => b.score - a.score || b.correct - a.correct),
    [players],
  );
  /*
   * المجموعة تُنافس كشخص واحد: مجموع نقاطها في سطر واحد،
   * لا سطر لكل عضو. الأسماء تظهر صغيرة تحت الاسم.
   */
  const rankEntries = useMemo(() => {
    const merged: Array<{ id: string; name: string; score: number; correct: number; wrong: number; members: string[] }> = [];
    const groupsDone = new Set<string>();
    for (const player of ranking) {
      const group = groups[player.id] ?? "";
      if (!group) {
        merged.push({
          id: player.id,
          name: player.name,
          score: player.score,
          correct: player.correct ?? 0,
          wrong: player.wrong ?? 0,
          members: [],
        });
        continue;
      }
      if (groupsDone.has(group)) continue;
      groupsDone.add(group);
      const members = ranking.filter((entry) => groups[entry.id] === group);
      merged.push({
        id: `group:${group}`,
        name: group,
        score: members.reduce((sum, entry) => sum + entry.score, 0),
        correct: members.reduce((sum, entry) => sum + (entry.correct ?? 0), 0),
        wrong: members.reduce((sum, entry) => sum + (entry.wrong ?? 0), 0),
        members: members.map((entry) => entry.name),
      });
    }
    return merged.sort((a, b) => b.score - a.score || b.correct - a.correct);
  }, [ranking, groups]);
  const myGroupName = groups[account.id] ?? "";
  const myPlace =
    rankEntries.findIndex((entry) =>
      myGroupName ? entry.id === `group:${myGroupName}` : entry.id === account.id,
    ) + 1;

  useEffect(() => {
    if (status !== "result" || !ranking.length) return;
    const mine = ranking.find((player) => player.id === account.id);
    const won = myPlace === 1;
    const review: DuelMatchReview[] = questions.map((item, position) => {
      const answer = answersRef.current[position]?.[account.id];
      return {
        prompt: item.prompt.split("\n")[0].slice(0, 150),
        choice: answer?.choice ?? "",
        /* الإجابة والمرجع في الخريطة السرية، لا في نسخة العرض. */
        answer: answerOf(item),
        reference: referenceOf(item),
        correct: Boolean(answer?.correct),
      };
    });
    const text = onFinish({
      players: ranking,
      myPlace,
      correct: mine?.correct ?? 0,
      total: questions.length,
      won,
      rated: info.rated,
      review,
    });
    setPhrase(text);
    setTrophyOpen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);

  const sendChat = (text: string) => {
    const id = `${account.id}-${Date.now()}`;
    setChat((prev) => [...prev, { id, name: me.name, text, at: Date.now(), mine: true }]);
    channel.send({ t: "chat", id, name: me.name, text });
  };

  /** رسالة من بوت: تظهر عند المضيف وتُبثّ لكل من في الغرفة. */
  const sendBotChat = (name: string, botId: string, text: string) => {
    const id = `${botId}-${Date.now()}`;
    setChat((prev) => [...prev, { id, name, text, at: Date.now() }]);
    channel.send({ t: "chat", id, name, text });
  };

  /* غرفة الأصدقاء: بوت يلعب ويحدّث كأنه لاعب بشري. */
  const addRoomBot = () => {
    if (info.mode !== "room" || !isHost) return;
    const taken = new Set([
      ...channel.players.map((player) => player.name),
      ...botsRef.current.map((bot) => bot.name),
    ]);
    const pool = allBots().filter((bot) => !taken.has(bot.name));
    const bot = pool[Math.floor(Math.random() * pool.length)] ?? randomBot(info.settings.level);
    const player: DuelPlayerState = {
      id: bot.id,
      name: bot.name,
      rating: bot.rating,
      isBot: true,
      isHost: false,
      score: 0,
      correct: 0,
      wrong: 0,
    };
    const next = [...botsRef.current, player];
    botsRef.current = next;
    setBots(next);
    sendBotChat(bot.name, bot.id, `السلام عليكم، أنا ${bot.name}. جاهز للتحدي معكم.`);
  };

  const removeRoomBots = () => {
    if (info.mode !== "room" || !isHost) return;
    botsRef.current = [];
    setBots([]);
  };

  /* المضيف يشارك قائمة البوتات حتى يراها كل من في الغرفة، ومن يدخل متأخرًا. */
  useEffect(() => {
    if (info.mode !== "room" || !isHost) return undefined;
    const share = () => channel.send({ t: "bots", bots });
    share();
    const timer = window.setInterval(share, 3000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.mode, isHost, bots]);

  /* البوتات تتحدث في الدردشة كل فترة، برسائل متنوعة، في اللوبي وأثناء اللعب. */
  useEffect(() => {
    if (info.mode !== "room" || !isHost || !bots.length) return undefined;
    let timer = 0;
    const schedule = () => {
      timer = window.setTimeout(
        () => {
          const bot = bots[Math.floor(Math.random() * bots.length)];
          if (!bot || statusRef.current === "result") return;
          sendBotChat(bot.name, bot.id, botChatLine());
          schedule();
        },
        9000 + Math.floor(Math.random() * 12000),
      );
    };
    schedule();
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.mode, isHost, bots]);

  /* ------------------------------ المجموعات ------------------------------ */

  const myGroup = groups[account.id] ?? "";

  useEffect(() => {
    setGroupDraft(myGroup);
  }, [myGroup]);

  /** يعيد إرسال مجموعتي بين حين وآخر حتى يعرفها كل من في الغرفة. */
  useEffect(() => {
    if (info.mode !== "room" || !myGroup) return undefined;
    const timer = window.setInterval(() => {
      channel.send({ t: "group", id: account.id, name: myGroup });
    }, 4000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info.mode, myGroup]);

  /** ضغطة على لاعب: مجموعة معه، وضغطة أخرى: انفصال. */
  const toggleGroupWith = (playerId: string) => {
    if (!playerId || playerId === account.id) return;
    const theirGroup = groups[playerId] ?? "";
    const mine = groups[account.id] ?? "";
    if (theirGroup && theirGroup === mine) {
      setGroups((prev) => {
        const next = { ...prev };
        delete next[account.id];
        return next;
      });
      channel.send({ t: "group-many", ids: [account.id], name: "" });
      return;
    }
    const name = theirGroup || mine || nextGroupName(groups);
    const ids = theirGroup ? [account.id] : [account.id, playerId];
    setGroups((prev) => {
      const next = { ...prev };
      ids.forEach((id) => {
        next[id] = name;
      });
      return next;
    });
    channel.send({ t: "group-many", ids, name });
  };

  const renameMyGroup = () => {
    const clean = groupDraft.trim().slice(0, 24);
    if (!myGroup || !clean || clean === myGroup) return;
    setGroups((prev) => {
      const next: Record<string, string> = {};
      Object.entries(prev).forEach(([id, name]) => {
        next[id] = name === myGroup ? clean : name;
      });
      return next;
    });
    channel.send({ t: "group-rename", from: myGroup, to: clean });
  };

  /** إجابة محيرة: يحفظ اللاعب إجابته الخاطئة وينتظر الباقين. */
  const saveFibLie = () => {
    if (!question || phase !== "fib-write") return;
    if (fibLies[index]?.[account.id]) return;
    const text = writeValue.trim().slice(0, 80);
    if (!text) return;
    registerLie(index, account.id, me.name, text);
    channel.send({ t: "fib-lie", i: index, pid: account.id, name: me.name, text });
    setWriteValue("");
  };

  /** إجابة محيرة: تصويت على إحدى الإجابات المعروضة. */
  const voteFib = (optionId: string) => {
    if (phase !== "fib-vote") return;
    if (fibVotes[index]?.[account.id]) return;
    setFibVotes((prev) => ({
      ...prev,
      [index]: { ...(prev[index] ?? {}), [account.id]: optionId },
    }));
    channel.send({ t: "fib-vote", i: index, pid: account.id, choice: optionId });
  };

  const submit = (choice: string) => {
    if (status !== "playing" || phase !== "question" || !question) return;
    if (myAnswer) return;
    if (info.settings.speed && lockedBy) return;
    const normalizeWrite = (value: string) =>
      String(value ?? "")
        .trim()
        .replace(/[\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g, "")
        .replace(/[أإآٱ]/g, "ا")
        .replace(/ى/g, "ي")
        .replace(/ة/g, "ه")
        .replace(/^سوره\s+/, "")
        .replace(/^ال\s+/, "ال")
        .replace(/\s+/g, " ");
    const correct =
      question.type === "write" ? normalizeWrite(choice) === normalizeWrite(answerOf(question)) : choice === answerOf(question);
    registerAnswer(index, account.id, me.name, choice, correct);
    channel.send({ t: "a", i: index, pid: account.id, name: me.name, choice, correct });
    playAnswerSound(correct);
    if (info.settings.speed && correct) lock(index, me.name);
  };

  const answerOrder = () => {
    if (!question || picked.length !== (question.words?.length ?? 0)) return;
    submit(picked.join(" "));
  };

  /* ---------- إعدادات الغرفة (⚙️) — المشرف فقط ---------- */

  /** يحفظ إعدادات الغرفة ويبثّها لكل من فيها. */
  const saveRoomSettings = (patch: {
    roomName?: string;
    coverImage?: string;
    showRating?: boolean;
    seconds?: number;
    types?: string[];
    rebuild?: boolean;
  }) => {
    const nextSettings: DuelSettings = {
      ...infoRef.current.settings,
      ...(patch.seconds !== undefined ? { seconds: patch.seconds } : {}),
      ...(patch.types !== undefined ? { types: patch.types } : {}),
    };
    const next: RoomSetup = {
      ...infoRef.current,
      settings: nextSettings,
      roomName: patch.roomName ?? infoRef.current.roomName,
      coverImage: patch.coverImage ?? infoRef.current.coverImage,
      showRating: patch.showRating ?? infoRef.current.showRating,
    };
    infoRef.current = next;
    setInfo(next);
    channel.send({
      t: "info",
      settings: nextSettings,
      tricky: next.tricky,
      rated: next.rated,
      teams: next.teams,
      seed: next.seed,
      startAt: startAtRef.current,
      hostId: account.id,
      hostName: me.name,
      roomName: next.roomName,
      coverImage: next.coverImage,
      showRating: next.showRating,
    });
    if (patch.rebuild) {
      setQuestions([]);
      questionsRef.current = [];
      secretsRef.current = new Map();
      setStatus("loading");
      setRebuildKey((value) => value + 1);
    }
  };

  /** صورة الغرفة: تُصغَّر قبل الحفظ حتى لا تثقل الغرفة. */
  const pickCover = async (file: File | null) => {
    if (!file) return;
    const raw = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result ?? ""));
      reader.onerror = () => reject(new Error("تعذّر قراءة الصورة"));
      reader.readAsDataURL(file);
    }).catch(() => "");
    if (!raw) return;
    const image = await new Promise<HTMLImageElement | null>((resolve) => {
      const element = new Image();
      element.onload = () => resolve(element);
      element.onerror = () => resolve(null);
      element.src = raw;
    });
    if (!image) {
      setCoverDraft(raw);
      saveRoomSettings({ coverImage: raw });
      return;
    }
    const width = Math.min(900, image.width || 900);
    const height = Math.round(((image.height || 600) / (image.width || 900)) * width);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")?.drawImage(image, 0, 0, width, height);
    const scaled = canvas.toDataURL("image/jpeg", 0.75);
    setCoverDraft(scaled);
    saveRoomSettings({ coverImage: scaled });
  };

  /** شاشة إعدادات الغرفة: الاسم والصورة والتقييم والوقت والأنواع. */
  const roomSettingsSheet = settingsOpen ? (
    <div className="duel-sheet-backdrop" role="presentation">
      <div className="duel-sheet" role="dialog" aria-modal="true" aria-label="إعدادات الغرفة">
        <header>
          <h3>إعدادات الغرفة</h3>
          <button type="button" className="duel-icon-button" onClick={() => setSettingsOpen(false)} aria-label="إغلاق">
            <Icon name="x" size={18} />
          </button>
        </header>
        <div className="duel-sheet-body">
          <div className="duel-field">
            <span>اسم التحدي</span>
            <input
              value={roomNameDraft}
              onChange={(event) => setRoomNameDraft(event.target.value)}
              onBlur={() => saveRoomSettings({ roomName: roomNameDraft.trim().slice(0, 40) })}
              placeholder="اسم يظهر في الغرفة"
              maxLength={40}
            />
          </div>
          <div className="duel-field">
            <span>صورة السورة أو الغرفة</span>
            {coverDraft ? (
              <div className="duel-cover-edit">
                <img src={coverDraft} alt="صورة الغرفة" />
                <button
                  type="button"
                  className="duel-ghost-button"
                  onClick={() => {
                    setCoverDraft("");
                    saveRoomSettings({ coverImage: "" });
                  }}
                >
                  أزل الصورة
                </button>
              </div>
            ) : null}
            <label className="duel-upload">
              <input
                type="file"
                accept="image/*"
                onChange={(event) => void pickCover(event.target.files?.[0] ?? null)}
              />
              {coverDraft ? "استبدل الصورة" : "ارفع صورة"}
            </label>
            <p className="duel-hint">الصورة اختيارية. تظهر في الغرفة طوال التحدي.</p>
          </div>
          <label className="duel-check">
            <input
              type="checkbox"
              checked={showRatingDraft}
              onChange={(event) => {
                setShowRatingDraft(event.target.checked);
                saveRoomSettings({ showRating: event.target.checked });
              }}
            />
            <span>أظهر تقييم كل لاعب للآخرين بجوار النقاط</span>
          </label>
          <div className="duel-field">
            <span>وقت السؤال</span>
            <div className="duel-seg">
              {[30, 20, 15, 10].map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  className={info.settings.seconds === seconds ? "is-on" : ""}
                  onClick={() => saveRoomSettings({ seconds, rebuild: true })}
                >
                  {seconds} ثانية
                </button>
              ))}
            </div>
          </div>
          <div className="duel-field">
            <span>أنواع الأسئلة</span>
            <div className="duel-type-grid">
              {ROOM_TYPES.map((entry) => {
                const current = info.settings.types ?? [];
                const on = !current.length || current.includes(entry.id);
                const locked = info.settings.level !== "expert" && (entry.id === "prevayah" || entry.id === "writeprev");
                return (
                  <button
                    key={entry.id}
                    type="button"
                    className={on ? "is-on" : ""}
                    disabled={locked}
                    title={locked ? "للمستوى المحترف فقط" : undefined}
                    onClick={() => {
                      const all = ROOM_TYPES.map((item) => item.id);
                      const base = current.length ? current : all;
                      const next = base.includes(entry.id)
                        ? base.filter((item) => item !== entry.id)
                        : [...base, entry.id];
                      if (!next.length) return;
                      saveRoomSettings({ types: next, rebuild: true });
                    }}
                  >
                    {entry.label}
                    {locked ? " (محترف)" : ""}
                  </button>
                );
              })}
            </div>
            <p className="duel-hint">كل تغيير يعيد تحضير أسئلة الغرفة بنوعها الجديد.</p>
          </div>
          <button type="button" className="duel-gold-button is-wide" onClick={() => setSettingsOpen(false)}>
            تم
          </button>
        </div>
      </div>
    </div>
  ) : null;

  /* ---------- الواجهة ---------- */
  if (status === "loading") {
    return (
      <div className="duel-page">
        <div className="duel-topbar">
          <button type="button" className="duel-icon-button" onClick={onExit} aria-label="رجوع">
            <Icon name="arrow-right" size={18} />
          </button>
          <div>
            <strong>{info.mode === "online" ? "تحدٍ عبر الإنترنت" : "غرفة الأصدقاء"}</strong>
            <small>{setup.code}</small>
          </div>
          <span />
        </div>
        <div className="duel-loading">
          <span className="duel-spinner" />
          <p>{isHost ? progress : "بانتظار أسئلة الغرفة…"}</p>
        </div>
        {error ? <p className="duel-error" role="alert">{error}</p> : null}
      </div>
    );
  }

  if (status === "lobby") {
    return (
      <div className="duel-page">
        <div className="duel-topbar">
          <button type="button" className="duel-icon-button" onClick={onExit} aria-label="رجوع">
            <Icon name="arrow-right" size={18} />
          </button>
          <div>
            <strong>{info.mode === "online" ? "تحدٍ عبر الإنترنت" : "غرفة الأصدقاء"}</strong>
            <small>{info.mode === "online" ? `${info.settings.count} سؤال` : setup.code} </small>
          </div>
          <div className="duel-topbar-actions">
            {info.mode === "room" && isHost ? (
              <button
                type="button"
                className="duel-icon-button"
                onClick={() => setSettingsOpen(true)}
                aria-label="إعدادات الغرفة"
              >
                <span aria-hidden="true">⚙️</span>
              </button>
            ) : null}
            <button type="button" className="duel-icon-button" onClick={() => setChatOpen(true)} aria-label="الدردشة">
              <Icon name="chat" size={18} />
              {unread ? <i className="duel-dot" /> : null}
            </button>
          </div>
        </div>

        {error ? <p className="duel-error" role="alert">{error}</p> : null}

        {info.mode === "room" && (info.roomName || info.coverImage) ? (
          <div className="duel-room-hero">
            {info.coverImage ? <img src={info.coverImage} alt={info.roomName || "صورة الغرفة"} /> : null}
            {info.roomName ? <strong>{info.roomName}</strong> : null}
          </div>
        ) : null}

        {info.mode === "online" && channel.players.length < 2 && !chosenBot ? null : (
          <div className="duel-card">
            <h3>المتسابقون ({players.length})</h3>
            <PlayersRail
              players={players}
              meId={account.id}
              hostId={hostId}
              groups={groups}
              onPlayerClick={info.mode === "room" ? toggleGroupWith : undefined}
              hideBotTag={info.mode === "room"}
              showRatings={Boolean(info.showRating)}
            />
            {info.mode === "room" && isHost ? (
              <div className="duel-actions">
                <button type="button" className="duel-ghost-button" onClick={addRoomBot}>
                  أضف بوتًا
                </button>
                {bots.length ? (
                  <button type="button" className="duel-ghost-button" onClick={removeRoomBots}>
                    أزل البوتات
                  </button>
                ) : null}
              </div>
            ) : null}
            {info.mode === "room" && isHost ? (
              <p className="duel-hint">
                البوت يلعب ويجيب ويشارك في الدردشة مثل لاعب بشري. مباراة الغرفة غير مقيّمة.
              </p>
            ) : null}
            {info.mode === "online" ? (
              <p className="duel-hint">
                {chosenBot
                  ? `خصمك: ${chosenBot.name} · ${chosenBot.rating} · ${levelText(chosenBot.level)}`
                  : channel.players.length >= 2
                    ? startAt
                      ? `وصل منافس. يبدأ التحدي بعد ${startCount}…`
                      : "وصل منافس. نجهّز البدء…"
                    : "نبحث عن منافس عبر الإنترنت…"}
              </p>
            ) : null}
          </div>
        )}

        {info.mode === "online" && !chosenBot && !showBots ? (
          <div className="duel-card">
            <h3>{channel.players.length >= 2 ? "وصل منافس" : "لا يوجد منافس الآن"}</h3>
            <p className="duel-hint">
              {channel.players.length >= 2
                ? "نبدأ الآن…"
                : "البوت جاهز للعب فورًا. مباراة البوت غير مقيّمة وتُسجّل في سجلك."}
            </p>
            <div className="duel-actions">
              <button type="button" className="duel-ghost-button" onClick={() => setShowBots(true)}>
                اختر بوتًا
              </button>
              <button
                type="button"
                className="duel-gold-button"
                onClick={() => playBot(randomBot(info.settings.level))}
                disabled={!questions.length}
              >
                العب مع البوت الآن
              </button>
            </div>
          </div>
        ) : null}

        {info.mode === "online" && !chosenBot && showBots ? (
          <div className="duel-card">
            <h3>{channel.players.length >= 2 ? "وصول منافس" : "لا يوجد منافس متاح الآن"}</h3>
            <p className="duel-hint">
              يمكنك اللعب مع بوت ({allBots().length.toLocaleString("ar")} بوت)، ولكل بوت مستوى وتقييم.
              مباراة البوت غير مقيّمة وتُسجّل في سجل المباريات.
            </p>
            <div className="duel-search">
              <Icon name="search" size={16} />
              <input
                value={botQuery}
                onChange={(event) => { setBotQuery(event.target.value); setBotLimit(40); }}
                placeholder="ابحث باسم البوت أو تقييمه"
                aria-label="ابحث عن بوت"
              />
            </div>
            <div className="duel-seg">
              {([[null, "الكل"], ["beginner", "مبتدئ"], ["intermediate", "متوسط"], ["expert", "محترف"]] as const).map(([id, text]) => (
                <button
                  key={text}
                  type="button"
                  className={botLevel === (id ?? "all") ? "is-on" : ""}
                  onClick={() => { setBotLevel(id ?? "all"); setBotLimit(40); }}
                >
                  {text}
                </button>
              ))}
            </div>
            <ul className="duel-bot-list">
              {allBots()
                .filter((bot) => (botLevel === "all" || bot.level === botLevel) && (!botQuery.trim() || bot.name.includes(botQuery.trim()) || String(bot.rating).includes(botQuery.trim())))
                .slice(0, botLimit)
                .map((bot) => (
                  <li key={bot.id}>
                    <button type="button" onClick={() => playBot(bot)}>
                      <span className="duel-bot-avatar">{bot.name.charAt(0)}</span>
                      <span className="duel-bot-name">{bot.name}</span>
                      <span className="duel-bot-meta">{levelText(bot.level)} · {bot.rating}</span>
                      <Icon name="arrow-left" size={14} />
                    </button>
                  </li>
                ))}
            </ul>
            <div className="duel-actions">
              <button type="button" className="duel-ghost-button" onClick={() => setBotLimit((value) => value + 60)}>عرض المزيد</button>
              <button type="button" className="duel-gold-button" onClick={() => playBot(randomBot(info.settings.level))}>بوت عشوائي</button>
            </div>
          </div>
        ) : null}

        {info.mode === "online" && chosenBot ? (
          <button type="button" className="duel-gold-button is-wide" onClick={beginMatch} disabled={!questions.length}>
            ابدأ التحدي
          </button>
        ) : null}

        {info.mode === "room" && players.length > 1 ? (
          <div className="duel-card">
            <h3>المجموعات</h3>
            <p className="duel-hint">
              اضغط اسم لاعب لتكوين مجموعة معه، واضغطه مرة أخرى للانفصال. يمكن أكثر من مجموعة في الغرفة نفسها.
            </p>
            <div className="duel-group-list">
              {players
                .filter((player) => player.id !== account.id)
                .map((player) => {
                  const group = groups[player.id] ?? "";
                  const together = Boolean(group && group === myGroup);
                  return (
                    <button
                      key={player.id}
                      type="button"
                      className={together ? "is-on" : ""}
                      onClick={() => toggleGroupWith(player.id)}
                    >
                      <span>{player.name}</span>
                      <small>{together ? "اضغط للانفصال" : group || "بدون مجموعة"}</small>
                    </button>
                  );
                })}
            </div>
            {myGroup ? (
              <div className="duel-group-name">
                <input
                  value={groupDraft}
                  onChange={(event) => setGroupDraft(event.target.value)}
                  onBlur={renameMyGroup}
                  placeholder="اسم المجموعة"
                  aria-label="اسم المجموعة"
                />
                <button type="button" className="duel-ghost-button" onClick={renameMyGroup}>
                  احفظ الاسم
                </button>
              </div>
            ) : (
              <p className="duel-muted">لم تنضم إلى مجموعة بعد.</p>
            )}
          </div>
        ) : null}

        {info.mode === "room" && isHost ? (
          <button type="button" className="duel-gold-button is-wide" onClick={beginMatch} disabled={!questions.length}>
            ابدأ التحدي
          </button>
        ) : null}
        {info.mode === "room" && !isHost ? <p className="duel-hint">انتظر المضيف ليبدأ التحدي.</p> : null}

        {chatOpen ? (
          <ChatPanel messages={chat} onSend={sendChat} onClose={() => { setChatOpen(false); setUnread(0); }} hostName={hostName} />
        ) : null}
        {roomSettingsSheet}
      </div>
    );
  }

  if (status === "result") {
    const winner = ranking[0];
    const groupNames = Array.from(new Set(Object.values(groups)));
    return (
      <div className="duel-page">
        {trophyOpen && winner && myPlace === 1 ? (
          <DuelTrophy
            name={winner.name}
            phrase={phrase || "أحسنت، واصل التلاوة والمراجعة."}
            stats={{
              points: winner.score,
              correct: winner.correct,
              total: questions.length,
              rank: myPlace,
              players: ranking.length,
            }}
            onClose={() => setTrophyOpen(false)}
          />
        ) : null}

        <div className="duel-topbar">
          <button type="button" className="duel-icon-button" onClick={onExit} aria-label="رجوع">
            <Icon name="arrow-right" size={18} />
          </button>
          <div>
            <strong>النتيجة النهائية</strong>
            <small>{setup.code} · {questions.length} سؤال</small>
          </div>
          <span className="duel-place">مركزك {myPlace}</span>
        </div>

        {groupNames.length ? (
          <div className="duel-card">
            <h3>المجموعات</h3>
            <div className="duel-teams">
              {groupNames.map((name, position) => {
                const members = ranking.filter((player) => groups[player.id] === name);
                const total = members.reduce((sum, player) => sum + player.score, 0);
                return (
                  <div key={name} className={position % 2 === 0 ? "team-a" : "team-b"}>
                    <span>{name}</span>
                    <strong>{total}</strong>
                    <small>{members.map((player) => player.name).join("، ") || "لا لاعبين"}</small>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        <div className="duel-card">
          <ol className="duel-ranking">
            {rankEntries.map((entry, order) => {
              const mine = myGroupName ? entry.id === `group:${myGroupName}` : entry.id === account.id;
              return (
                <li key={entry.id} className={mine ? "is-me" : ""}>
                  <span className="duel-rank">{order + 1}</span>
                  <div>
                    <strong>{entry.name}{mine ? " (أنت)" : ""}</strong>
                    <small>
                      {entry.correct} إجابة صحيحة · {entry.wrong} خاطئة
                      {entry.members.length ? ` · ${entry.members.join("، ")}` : ""}
                    </small>
                  </div>
                  <strong>{entry.score}</strong>
                </li>
              );
            })}
          </ol>
        </div>

        <div className="duel-card">
          <h3>مراجعة إجاباتك</h3>
          <ul className="duel-review">
            {questions.map((item, position) => {
              const mine = answers[position]?.[account.id];
              const ok = mine?.correct ?? false;
              return (
                <li key={item.id} className={mine ? (ok ? "is-right" : "is-wrong") : ""}>
                  <strong>{position + 1}. {item.prompt.split("\n")[0]}</strong>
                  <span>إجابتك: {mine?.choice || "لم تُجب"}</span>
                  <span>الصحيح: {answerOf(item)}</span>
                  <small>{referenceOf(item)}</small>
                </li>
              );
            })}
          </ul>
        </div>

        <div className="duel-actions">
          <button type="button" className="duel-gold-button" onClick={onExit}>تم</button>
        </div>
      </div>
    );
  }

  if (!question) {
    return (
      <div className="duel-page">
        <p className="duel-error" role="alert">لم تصل أسئلة هذه الغرفة. أعد المحاولة.</p>
        <button type="button" className="duel-gold-button" onClick={onExit}>رجوع</button>
      </div>
    );
  }

  const locked = Boolean(myAnswer) || (info.settings.speed && Boolean(lockedBy));

  return (
    <div className="duel-page is-playing">
      <div className="duel-topbar">
        <button type="button" className="duel-icon-button" onClick={leave} aria-label="خروج">
          <Icon name="x" size={18} />
        </button>
        <div>
          <strong>سؤال {index + 1} من {questions.length}</strong>
          <small>{info.settings.speed ? "وضع الأسرع" : "وقت موحّد"} · {setup.code}</small>
        </div>
        <div className="duel-topbar-actions">
          {info.mode === "room" && isHost ? (
            <button
              type="button"
              className="duel-icon-button"
              onClick={() => setSettingsOpen(true)}
              aria-label="إعدادات الغرفة"
            >
              <span aria-hidden="true">⚙️</span>
            </button>
          ) : null}
          <button type="button" className="duel-icon-button" onClick={() => setChatOpen(true)} aria-label="الدردشة">
            <Icon name="chat" size={18} />
            {unread ? <i className="duel-dot" /> : null}
          </button>
        </div>
      </div>

      <div className="duel-timer">
        <div className="duel-timer-bar">
          <span style={{ width: `${Math.max(0, Math.min(100, (remaining / info.settings.seconds) * 100))}%` }} />
        </div>
        <strong>{remaining}</strong>
      </div>

      <PlayersRail
        players={players}
        meId={account.id}
        hostId={hostId}
        groups={groups}
        onPlayerClick={info.mode === "room" ? toggleGroupWith : undefined}
        hideBotTag={info.mode === "room"}
        showRatings={Boolean(info.showRating)}
      />

      <div className="duel-question">
        <Prompt text={question.prompt} />

        {fibMode ? (
          <>
            {phase === "fib-write" ? (
              fibLies[index]?.[account.id] ? (
                <p className="duel-notice">حفظنا إجابتك: {fibLies[index]?.[account.id]?.text} — ننتظر الباقين…</p>
              ) : (
                <>
                  <p className="duel-hint">
                    اكتب إجابة خاطئة. من يصوّت لإجابتك يحصل على نقطة، ومن يختار الصحيح يحصل على نقطتين.
                  </p>
                  <input
                    className="duel-write-input"
                    value={writeValue}
                    onChange={(event) => setWriteValue(event.target.value)}
                    placeholder="اكتب إجابة خاطئة…"
                    dir="auto"
                    maxLength={80}
                  />
                  <button
                    type="button"
                    className="duel-gold-button is-wide"
                    disabled={!writeValue.trim()}
                    onClick={saveFibLie}
                  >
                    احفظ إجابتي
                  </button>
                </>
              )
            ) : null}

            {phase === "fib-vote" ? (
              <>
                <p className="duel-hint">اختر الإجابة الصحيحة من بين إجابات اللاعبين.</p>
                {(fibPack[index] ?? []).length ? (
                  <div className="duel-options">
                    {(fibPack[index] ?? []).map((option) => {
                      const voted = fibVotes[index]?.[account.id] === option.id;
                      const mine = option.owner === account.id;
                      return (
                        <button
                          key={option.id}
                          type="button"
                          className={voted ? "is-chosen" : ""}
                          disabled={Boolean(fibVotes[index]?.[account.id]) || mine}
                          onClick={() => voteFib(option.id)}
                        >
                          {option.text}
                          {mine ? " (إجابتك)" : ""}
                        </button>
                      );
                    })}
                  </div>
                ) : (
                  <p className="duel-muted">نجمع إجابات اللاعبين…</p>
                )}
                {fibVotes[index]?.[account.id] ? (
                  <p className="duel-notice">حفظنا اختيارك. ننتظر الباقين…</p>
                ) : null}
              </>
            ) : null}

            {phase === "fib-result" ? (
              <ul className="duel-fib-results">
                {(fibPack[index] ?? []).map((option) => {
                  const voters = Object.entries(fibVotes[index] ?? {})
                    .filter(([, choice]) => choice === option.id)
                    .map(([id]) => fibLies[index]?.[id]?.name ?? players.find((player) => player.id === id)?.name ?? "لاعب");
                  const owner = option.owner ? fibLies[index]?.[option.owner]?.name ?? "لاعب" : "";
                  return (
                    <li key={option.id} className={option.id === "true" ? "is-right" : voters.length ? "is-shared" : ""}>
                      <div>
                        <strong>{option.text}</strong>
                        <small>
                          {option.id === "true" ? "الإجابة الصحيحة" : `كتبها ${owner}`}
                          {voters.length ? ` · صوّت لها: ${voters.join("، ")}` : ""}
                        </small>
                      </div>
                      <span>{voters.length}</span>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </>
        ) : question.type === "write" ? (
          <>
            <input
              className="duel-write-input"
              value={writeValue}
              onChange={(event) => setWriteValue(event.target.value)}
              placeholder="اكتب الإجابة…"
              dir="auto"
              disabled={locked}
            />
            {!locked ? (
              <button
                type="button"
                className="duel-gold-button is-wide"
                disabled={!writeValue.trim()}
                onClick={() => submit(writeValue.trim())}
              >
                تحقق
              </button>
            ) : null}
          </>
        ) : question.type === "order" ? (
          <>
            <div className="duel-order-answer">
              {picked.length ? picked.map((word, position) => (
                <button
                  key={`pick-${position}`}
                  type="button"
                  disabled={locked}
                  onClick={() => setPicked(picked.filter((_, at) => at !== position))}
                >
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
                  <button key={`${word}-${position}`} type="button" disabled={locked} onClick={() => setPicked([...picked, word])}>
                    {word}
                  </button>
                );
              })}
            </div>
            {!locked ? (
              <button
                type="button"
                className="duel-gold-button is-wide"
                disabled={picked.length !== (question.words?.length ?? 0)}
                onClick={answerOrder}
              >
                تحقق
              </button>
            ) : null}
          </>
        ) : (
          <div className="duel-options">
            {question.options.map((option) => {
              const chosen = myAnswer?.choice === option;
              const right = phase === "reveal" && option === answerOf(question);
              const wrong = phase === "reveal" && chosen && option !== answerOf(question);
              return (
                <button
                  key={option}
                  type="button"
                  className={`${right ? "is-right" : ""}${wrong ? " is-wrong" : ""}${chosen ? " is-chosen" : ""}`}
                  disabled={locked}
                  onClick={() => submit(option)}
                >
                  {option}
                  {right ? <Icon name="check" size={16} /> : null}
                </button>
              );
            })}
          </div>
        )}

        {lockedBy && info.settings.speed ? <p className="duel-notice">أسرع إجابة: {lockedBy}</p> : null}

        {phase === "reveal" ? (
          <div className="duel-reveal">
            <strong>{myAnswer?.correct ? "إجابة صحيحة" : myAnswer ? "إجابة خاطئة" : "انتهى الوقت"}</strong>
            <span>الصحيح: {answerOf(question)}</span>
            <small>{referenceOf(question)}</small>
          </div>
        ) : null}

        {phase === "fib-result" ? (
          <div className="duel-reveal">
            <strong>{myAnswer?.correct ? "أصبت في هذه الجولة" : "لا إجابة صحيحة لك في هذه الجولة"}</strong>
            <span>الصحيح: {answerOf(question)}</span>
            <span>نقاطك: {fibPoints[account.id] ?? 0}</span>
            <small>{referenceOf(question)}</small>
          </div>
        ) : null}
      </div>

      {chatOpen ? (
        <ChatPanel messages={chat} onSend={sendChat} onClose={() => { setChatOpen(false); setUnread(0); }} hostName={hostName} />
      ) : null}
      {roomSettingsSheet}

      {confirmExit ? (
        <div className="duel-sheet-backdrop" role="presentation">
          <div className="duel-sheet" role="dialog" aria-modal="true" aria-label="تأكيد الانسحاب">
            <header>
              <h3>تأكيد الانسحاب</h3>
              <button type="button" className="duel-icon-button" onClick={() => setConfirmExit(false)} aria-label="إغلاق">
                <Icon name="x" size={18} />
              </button>
            </header>
            <div className="duel-sheet-body">
              <p>هل تريد الانسحاب من المباراة؟</p>
              <p className="duel-hint">
                {info.rated
                  ? "سيُخصم ٢٠ نقطة من تقييمك، وتُسجّل المباراة انسحابًا."
                  : "ستُسجّل المباراة انسحابًا في سجلك، ولن يُخصم من تقييمك."}
              </p>
              <div className="duel-actions">
                <button type="button" className="duel-ghost-button" onClick={() => setConfirmExit(false)}>
                  متابعة اللعب
                </button>
                <button
                  type="button"
                  className="duel-gold-button"
                  onClick={() => {
                    onAbandon?.({
                      players: channel.players.length + bots.length,
                      correct: players.find((player) => player.id === account.id)?.correct ?? 0,
                      total: questions.length,
                      human: info.rated,
                    });
                    onExit();
                  }}
                >
                  تأكيد الانسحاب
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** نص السؤال: سطر الآية بخط أكبر، وبقية السؤال بخط عادي. */
function Prompt({ text }: { text: string }) {
  return (
    <p className="duel-prompt">
      {String(text ?? "")
        .split("\n")
        .map((line, index) =>
          line.includes("«") ? (
            <span key={index} className="duel-ayah">
              {line}
            </span>
          ) : (
            <span key={index} className="duel-prompt-line">
              {line}
            </span>
          ),
        )}
    </p>
  );
}

/** المضيف في التحدي العام: أول لاعب بترتيب ثابت، ليتفق عليه جميع الأجهزة. */
function levelText(level: "beginner" | "intermediate" | "expert"): string {
  return level === "beginner" ? "مبتدئ" : level === "intermediate" ? "متوسط" : "محترف";
}

/** اسم مجموعة جديد غير مستخدم في الغرفة. */
function nextGroupName(groups: Record<string, string>): string {
  const names = new Set(Object.values(groups));
  let index = 1;
  while (names.has(`مجموعة ${index}`)) index += 1;
  return `مجموعة ${index}`;
}

function pickHostId(players: DuelPlayerState[], myId: string): string {
  const ids = players.map((player) => player.id).sort();
  return ids[0] ?? myId;
}
