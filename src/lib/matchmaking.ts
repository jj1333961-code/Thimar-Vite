import { getSupabase } from "./supabase";
import type { DuelSettings } from "./duel";

export type MatchResult =
  | {
      kind: "human";
      roomCode: string;
      opponentName: string;
      juzs: number[];
      isHost: boolean;
      /** المهلة المشتركة بالمللي ثانية حتى بدء التحدي، من المضيف. */
      inMs?: number;
      /** إعدادات الغرفة المعتمدة (قد تختلف عن إعدادات اللاعب عند الموافقة على منافس بإعدادات أخرى). */
      settings?: DuelSettings;
    }
  | { kind: "bot"; opponentName: string };

/** منافس موجود لكن إعداداته مختلفة: تُعرض رسالة عائمة للأطول انتظارًا. */
export type MismatchInfo = {
  id: string;
  name: string;
  settings: DuelSettings;
  remainingMs: number;
};

type QueueEntry = {
  id: string;
  name: string;
  juzs: number[];
  /** بصمة إعدادات المباراة: لا يتقابل إلا من تطابقت إعداداته. */
  sig: string;
  at: number;
  settings?: DuelSettings;
};

export type QuickMatchHandle = {
  cancel: () => void;
  /** موافقة على منافس بإعدادات مختلفة: تُفتح غرفة بإعدادات الموافق ويُربط الطرفان. */
  acceptMismatch: () => void;
};

const CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function makeRoomCode(): string {
  let code = "";
  for (let i = 0; i < 6; i += 1) code += CHARS[Math.floor(Math.random() * CHARS.length)];
  return code;
}

function sortKey(entry: QueueEntry): string {
  return `${entry.at.toString().padStart(15, "0")}:${entry.id}`;
}

/**
 * Instant matchmaking over a shared Supabase Realtime presence channel.
 *
 * Every waiting player tracks itself on `thimar.matchmaking.queue`. When two
 * players are present, the deterministic earliest one (by join time, then id)
 * acts as host, mints a room code and broadcasts a `pair` event. Both sides
 * resolve with the same room. If no partner appears within `timeoutMs`, the
 * caller gets a bot match instead.
 */
export function quickMatch(options: {
  playerId: string;
  name: string;
  juzs: number[];
  sig?: string;
  settings?: DuelSettings;
  timeoutMs?: number;
  /** الوقت المتبقي عندي حتى بدء التحدي: يُرسل للخصم ليتزامن العد التنازلي. */
  remainingMs?: () => number;
  onWaiting?: (secondsLeft: number) => void;
  onPaired?: (result: MatchResult) => void;
  /** منافس بإعدادات مختلفة (للأطول انتظارًا): يبقى حتى ينتهي بحث الطرف الآخر. */
  onMismatch?: (info: MismatchInfo | null) => void;
}): QuickMatchHandle {
  const timeoutMs = options.timeoutMs ?? 12000;
  const supabase = getSupabase();
  const sig = options.sig ?? "";
  const me: QueueEntry = {
    id: options.playerId,
    name: options.name,
    juzs: options.juzs,
    sig,
    at: Date.now(),
    settings: options.settings,
  };

  let settled = false;
  let channel: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;
  let countdown: number | null = null;
  let pairRetry: number[] = [];
  /* اتفاقية سريعة: المضيف ينتظر تأكيد وصول رمز الغرفة قبل بدء المباراة. */
  let pendingCode = "";
  let ackTimer: number | null = null;
  let acceptingMismatch = false;
  let mismatchEntry: QueueEntry | null = null;
  let lastEntries: QueueEntry[] = [];

  const finish = (result: MatchResult) => {
    if (settled) return;
    settled = true;
    if (ackTimer !== null) window.clearTimeout(ackTimer);
    ackTimer = null;
    mismatchEntry = null;
    options.onMismatch?.(null);
    cleanup();
    options.onPaired?.(result);
  };

  const cleanup = () => {
    if (countdown !== null) window.clearInterval(countdown);
    countdown = null;
    pairRetry.forEach((id) => window.clearTimeout(id));
    pairRetry = [];
    mismatchEntry = null;
    options.onMismatch?.(null);
    if (ackTimer !== null) window.clearTimeout(ackTimer);
    ackTimer = null;
    if (channel) {
      try {
        channel.untrack();
        supabase?.removeChannel(channel);
      } catch {
        /* ignore */
      }
      channel = null;
    }
  };

  // No realtime backend available: fall back to the bot immediately.
  if (!supabase) {
    const started = Date.now();
    countdown = window.setInterval(() => {
      const left = Math.max(0, Math.ceil((timeoutMs - (Date.now() - started)) / 1000));
      options.onWaiting?.(left);
      if (left <= 0) finish({ kind: "bot", opponentName: "رفيق الذكاء" });
    }, 500);
    return { cancel: cleanup, acceptMismatch: () => undefined };
  }

  const ch = supabase.channel("thimar.matchmaking.queue", {
    config: { presence: { key: me.id }, broadcast: { self: false } },
  });
  channel = ch;

  /*
   * لاعبو الطابور من البث المباشر أولًا: أسرع كثيرًا من انتظار مزامنة الحضور،
   * فيبدأ اللقاء خلال أجزاء من الثانية بدل ثوانٍ طويلة.
   */
  const peers = new Map<string, QueueEntry>();
  const readEntry = (item: Partial<QueueEntry> | null | undefined): QueueEntry | null => {
    if (!item || typeof item.id !== "string" || typeof item.name !== "string") return null;
    return {
      id: item.id,
      name: item.name,
      juzs: Array.isArray(item.juzs) ? (item.juzs as number[]) : [],
      sig: typeof item.sig === "string" ? item.sig : "",
      at: typeof item.at === "number" ? item.at : 0,
      settings: item.settings && typeof item.settings === "object" ? (item.settings as DuelSettings) : undefined,
    };
  };

  const sameAt = (a: QueueEntry, b: QueueEntry) => a.at === b.at && a.id === b.id;

  /** يحدد إن كنت الأطول انتظارًا مع وجود منافس بإعدادات مختلفة. */
  const evaluateMismatch = (all: QueueEntry[]) => {
    if (settled || acceptingMismatch) {
      mismatchEntry = null;
      return;
    }
    const now = Date.now();
    const newer = all
      .filter((entry) => {
        if (entry.id === me.id || entry.sig === sig || !entry.settings) return false;
        if (entry.at + timeoutMs <= now) return false;
        return entry.at > me.at || (entry.at === me.at && entry.id > me.id);
      })
      .sort((a, b) => a.at - b.at || a.id.localeCompare(b.id));
    const candidate = newer[0] ?? null;
    if (!candidate) {
      if (mismatchEntry) {
        mismatchEntry = null;
        options.onMismatch?.(null);
      }
      return;
    }
    const changed = !mismatchEntry || !sameAt(mismatchEntry, candidate);
    mismatchEntry = candidate;
    if (changed || true) {
      options.onMismatch?.({
        id: candidate.id,
        name: candidate.name,
        settings: candidate.settings!,
        remainingMs: Math.max(0, candidate.at + timeoutMs - now),
      });
    }
  };

  const tryPair = () => {
    if (settled || acceptingMismatch) return;
    const state = ch.presenceState() as Record<string, unknown[]>;
    const entries: QueueEntry[] = [];
    Object.values(state).forEach((bucket) => {
      (bucket as Array<Partial<QueueEntry>>).forEach((item) => {
        if (item && typeof item.id === "string" && typeof item.name === "string") {
          entries.push({
            id: item.id,
            name: item.name,
            juzs: Array.isArray(item.juzs) ? (item.juzs as number[]) : [],
            sig: typeof item.sig === "string" ? item.sig : "",
            at: typeof item.at === "number" ? item.at : 0,
            settings: item.settings && typeof item.settings === "object" ? (item.settings as DuelSettings) : undefined,
          });
        }
      });
    });
    peers.forEach((entry) => entries.push(entry));
    const all = Array.from(new Map(entries.map((e) => [e.id, e])).values());
    lastEntries = all;
    evaluateMismatch(all);
    /* نفس إعدادات المباراة فقط. */
    const unique = all.filter((entry) => entry.sig === sig);
    if (unique.length < 2) return;

    unique.sort((a, b) => sortKey(a).localeCompare(sortKey(b)));
    const host = unique[0];
    if (host.id !== me.id) return; // wait for host to announce

    // pick the guest with the highest juz overlap with host (rough match)
    const candidates = unique.slice(1);
    candidates.sort((a, b) => {
      const oa = a.juzs.filter((j) => host.juzs.includes(j)).length;
      const ob = b.juzs.filter((j) => host.juzs.includes(j)).length;
      if (ob !== oa) return ob - oa;
      return sortKey(a).localeCompare(sortKey(b));
    });
    const guest = candidates[0];
    /* غرفة أُعلنت بالفعل: ننتظر تأكيدها، ولا نفتح غرفة ثانية. */
    if (pendingCode) return;
    const roomCode = makeRoomCode();
    const payload = {
      hostId: host.id,
      guestId: guest.id,
      roomCode,
      hostName: host.name,
      guestName: guest.name,
      hostJuzs: host.juzs,
      guestJuzs: guest.juzs,
      inMs: Math.max(0, Math.round(options.remainingMs?.() ?? timeoutMs)),
      settings: options.settings,
    };
    const announce = () => {
      try {
        ch.send({ type: "broadcast", event: "pair", payload });
      } catch {
        /* ignore */
      }
    };
    announce();
    pairRetry = [250, 700, 1400].map((delay) => window.setTimeout(announce, delay));

    const inter = host.juzs.filter((j) => guest.juzs.includes(j));
    const shared = inter.length ? inter : (host.juzs.length ? host.juzs : guest.juzs);
    /* ننتظر تأكيد الخصم بضع مئات من المللي ثانية، ثم ندخل الغرفة على أي حال. */
    pendingCode = roomCode;
    ackTimer = window.setTimeout(() => {
      finish({
        kind: "human",
        roomCode,
        opponentName: guest.name,
        juzs: shared,
        isHost: true,
        inMs: Math.max(0, Math.round(options.remainingMs?.() ?? timeoutMs)),
        settings: options.settings,
      });
    }, 800);
  };

  /** قبول منافس بإعدادات مختلفة: تُنشأ الغرفة بإعدادات الموافق ويُربط الطرفان. */
  const acceptMismatch = () => {
    if (settled || acceptingMismatch || !mismatchEntry) return;
    const guest = mismatchEntry;
    acceptingMismatch = true;
    mismatchEntry = null;
    options.onMismatch?.(null);
    const roomCode = makeRoomCode();
    const payload = {
      hostId: me.id,
      guestId: guest.id,
      roomCode,
      hostName: me.name,
      guestName: guest.name,
      hostJuzs: me.juzs,
      guestJuzs: guest.juzs,
      inMs: Math.max(0, Math.round(options.remainingMs?.() ?? timeoutMs)),
      settings: options.settings,
    };
    const announce = () => {
      try {
        ch.send({ type: "broadcast", event: "pair", payload });
      } catch {
        /* ignore */
      }
    };
    announce();
    pairRetry = [200, 500, 1000, 1800].map((delay) => window.setTimeout(announce, delay));
    pendingCode = roomCode;
    const inter = me.juzs.filter((j) => guest.juzs.includes(j));
    const shared = inter.length ? inter : (me.juzs.length ? me.juzs : guest.juzs);
    ackTimer = window.setTimeout(() => {
      finish({
        kind: "human",
        roomCode,
        opponentName: guest.name,
        juzs: shared,
        isHost: true,
        inMs: Math.max(0, Math.round(options.remainingMs?.() ?? timeoutMs)),
        settings: options.settings,
      });
    }, 900);
  };

  ch.on("presence", { event: "sync" }, tryPair);
  ch.on("broadcast", { event: "pair" }, (message: { payload?: Record<string, unknown> }) => {
    const payload = message?.payload;
    if (!payload) return;
    if (payload.guestId !== me.id) return;
    const hostJuzs = Array.isArray(payload.hostJuzs) ? (payload.hostJuzs as number[]) : [];
    const guestJuzs = me.juzs;
    const inter = hostJuzs.filter((j) => guestJuzs.includes(j));
    const shared = inter.length ? inter : (hostJuzs.length ? hostJuzs : guestJuzs);
    const roomCode = String(payload.roomCode ?? "");
    try {
      ch.send({ type: "broadcast", event: "pair-ack", payload: { roomCode, guestId: me.id } });
    } catch {
      /* ignore */
    }
    finish({
      kind: "human",
      roomCode,
      opponentName: String(payload.hostName ?? "خصم"),
      juzs: shared,
      isHost: false,
      inMs: Number(payload.inMs) >= 0 ? Number(payload.inMs) : undefined,
      settings:
        payload.settings && typeof payload.settings === "object"
          ? (payload.settings as DuelSettings)
          : undefined,
    });
  });

  ch.on("broadcast", { event: "pair-ack" }, (message: { payload?: Record<string, unknown> }) => {
    const payload = message?.payload;
    if (!pendingCode || !payload) return;
    if (String(payload.roomCode ?? "") !== pendingCode) return;
    const guestId = String(payload.guestId ?? "");
    /* التأكيد يخص غرفتنا: نبدأ فورًا بدل انتظار المهلة. */
    if (guestId) {
      if (ackTimer !== null) window.clearTimeout(ackTimer);
      ackTimer = null;
      /* بيانات الخصم: من الطابور المباشر أولًا، ثم من الحضور. */
      const state = ch.presenceState() as Record<string, unknown[]>;
      const known = peers.get(guestId);
      let name = known?.name ?? "خصم";
      let juzs: number[] = known?.juzs ?? [];
      Object.values(state).forEach((bucket) => {
        (bucket as Array<Partial<QueueEntry>>).forEach((item) => {
          if (item && item.id === guestId) {
            name = String(item.name ?? "خصم");
            juzs = Array.isArray(item.juzs) ? (item.juzs as number[]) : [];
          }
        });
      });
      const hostJuzs = me.juzs;
      const inter = hostJuzs.filter((j) => juzs.includes(j));
      const shared = inter.length ? inter : (hostJuzs.length ? hostJuzs : juzs);
      finish({
        kind: "human",
        roomCode: pendingCode,
        opponentName: name,
        juzs: shared,
        isHost: true,
        inMs: Math.max(0, Math.round(options.remainingMs?.() ?? timeoutMs)),
        settings: options.settings,
      });
    }
  });

  const remember = (payload?: Record<string, unknown>): QueueEntry | null => {
    const entry = readEntry(payload as Partial<QueueEntry> | undefined);
    if (entry && entry.id !== me.id) peers.set(entry.id, entry);
    return entry;
  };

  ch.on("broadcast", { event: "queue-here" }, (message: { payload?: Record<string, unknown> }) => {
    const entry = remember(message?.payload);
    if (entry) {
      try {
        ch.send({ type: "broadcast", event: "queue-hello", payload: me });
      } catch {
        /* ignore */
      }
    }
    tryPair();
  });

  ch.on("broadcast", { event: "queue-hello" }, (message: { payload?: Record<string, unknown> }) => {
    remember(message?.payload);
    tryPair();
  });

  ch.on("presence", { event: "join" }, () => tryPair());

  ch.subscribe((status: string) => {
    if (status === "SUBSCRIBED") {
      ch.track(me).catch(() => {
        /* ignore */
      });
      /* نداء فوري: من ينتظر الآن يرى الواصل الجديد دون انتظار دورة الحضور. */
      try {
        ch.send({ type: "broadcast", event: "queue-here", payload: me });
      } catch {
        /* ignore */
      }
      tryPair();
    }
  });

  const started = Date.now();
  countdown = window.setInterval(() => {
    const left = Math.max(0, Math.ceil((timeoutMs - (Date.now() - started)) / 1000));
    options.onWaiting?.(left);
    /* تحديث بقاء الرسالة العائمة مرتبطًا ببقاء بحث المنافس الآخر. */
    if (lastEntries.length) evaluateMismatch(lastEntries);
    if (left <= 0) finish({ kind: "bot", opponentName: "رفيق الذكاء" });
  }, 500);

  return { cancel: cleanup, acceptMismatch };
}
