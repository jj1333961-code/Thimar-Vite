import { useEffect, useRef, useState } from "react";
import { getSupabase } from "./supabase";
import type { DuelPlayerState } from "./duel";

export type DuelMessage = { t: string; [key: string]: unknown };

type Me = { id: string; name: string; rating: number };

function basePlayer(me: Me): DuelPlayerState {
  return {
    id: me.id,
    name: me.name,
    rating: me.rating,
    isBot: false,
    isHost: false,
    score: 0,
    correct: 0,
    wrong: 0,
  };
}

/**
 * قناة الغرفة: حضور اللاعبين + رسائل اللعبة.
 * تعمل عبر Supabase عند توفره، وبين تبويبات الجهاز نفسه عبر BroadcastChannel.
 */
export function useDuelChannel(code: string, me: Me, enabled = true) {
  const [players, setPlayers] = useState<DuelPlayerState[]>([basePlayer(me)]);
  const [connected, setConnected] = useState(false);
  const handlerRef = useRef<(message: DuelMessage) => void>(() => undefined);
  const sendRef = useRef<(message: DuelMessage) => void>(() => undefined);
  const joinedRef = useRef(Date.now());
  const meRef = useRef(me);
  meRef.current = me;

  const setHandler = (handler: (message: DuelMessage) => void) => {
    handlerRef.current = handler;
  };

  useEffect(() => {
    if (!enabled || !code) return undefined;
    const supabase = getSupabase();
    const local = new Map<string, DuelPlayerState>();
    let channel: ReturnType<NonNullable<typeof supabase>["channel"]> | null = null;
    let broadcast: BroadcastChannel | null = null;

    const upsert = (player: DuelPlayerState) => {
      local.set(player.id, { ...player, isHost: false });
      setPlayers(Array.from(local.values()));
    };

    const handle = (message: DuelMessage) => {
      if (!message || typeof message !== "object") return;
      if (message.t === "hello" && message.player) {
        upsert(message.player as DuelPlayerState);
        try {
          broadcast?.postMessage({ t: "hi", player: meRef.current, joinedAt: joinedRef.current });
        } catch {
          /* تجاهل */
        }
        return;
      }
      if (message.t === "hi" && message.player) {
        upsert(message.player as DuelPlayerState);
        return;
      }
      if (message.t === "bye" && typeof message.id === "string") {
        local.delete(message.id);
        setPlayers(Array.from(local.values()));
        return;
      }
      handlerRef.current(message);
    };

    upsert(basePlayer(meRef.current));

    if (supabase) {
      channel = supabase.channel(`thimar-duel:${code}`, {
        config: { broadcast: { self: false }, presence: { key: meRef.current.id } },
      });
      channel.on("broadcast", { event: "duel" }, ({ payload }) => handle(payload as DuelMessage));
      channel.on("presence", { event: "sync" }, () => {
        try {
          const state = channel?.presenceState() as Record<string, Array<Record<string, unknown>>> | undefined;
          if (!state) return;
          const list: DuelPlayerState[] = [];
          Object.entries(state).forEach(([key, entries]) => {
            const last = entries[entries.length - 1];
            if (!last) return;
            /* فحص وجود الغرفة يستخدم حضورًا مؤقتًا باسم probe فلا يُحسب لاعبًا. */
            if (last.name === "probe") return;
            list.push({
              id: key,
              name: String(last.name ?? "لاعب"),
              rating: Number(last.rating) || 1000,
              isBot: false,
              isHost: false,
              score: 0,
              correct: 0,
              wrong: 0,
            });
          });
          if (list.length) setPlayers(list);
        } catch {
          /* تجاهل */
        }
      });
      channel.subscribe((status) => {
        setConnected(status === "SUBSCRIBED");
        if (status === "SUBSCRIBED") {
          void channel?.track({ name: meRef.current.name, rating: meRef.current.rating, joinedAt: joinedRef.current });
        }
      });
    }

    if (typeof BroadcastChannel !== "undefined") {
      try {
        broadcast = new BroadcastChannel(`thimar-duel:${code}`);
        broadcast.onmessage = (event: MessageEvent) => handle(event.data as DuelMessage);
        broadcast.postMessage({ t: "hello", player: meRef.current, joinedAt: joinedRef.current });
      } catch {
        broadcast = null;
      }
    }

    sendRef.current = (message: DuelMessage) => {
      try {
        channel?.send({ type: "broadcast", event: "duel", payload: message });
      } catch {
        /* تجاهل */
      }
      try {
        broadcast?.postMessage(message);
      } catch {
        /* تجاهل */
      }
    };

    const onUnload = () => {
      try {
        broadcast?.postMessage({ t: "bye", id: meRef.current.id });
      } catch {
        /* تجاهل */
      }
    };
    window.addEventListener("pagehide", onUnload);

    return () => {
      window.removeEventListener("pagehide", onUnload);
      onUnload();
      if (channel && supabase) void supabase.removeChannel(channel);
      try {
        broadcast?.close();
      } catch {
        /* تجاهل */
      }
    };
  }, [code, enabled]);

  const send = (message: DuelMessage) => sendRef.current(message);

  return { players, connected, send, setHandler };
}

/** هل توجد غرفة حيّة بهذا الرمز؟ (فحص حضور سريع قبل الانضمام) */
export function roomExists(code: string, timeoutMs = 2200): Promise<boolean> {
  const supabase = getSupabase();
  if (!supabase) return Promise.resolve(false);
  return new Promise((resolve) => {
    let settled = false;
    const channel = supabase.channel(`thimar-duel:${code}`, { config: { presence: { key: "probe" } } });
    const finish = (value: boolean) => {
      if (settled) return;
      settled = true;
      void supabase.removeChannel(channel);
      resolve(value);
    };
    channel.on("presence", { event: "sync" }, () => {
      try {
        const state = channel.presenceState() as Record<string, unknown[]>;
        const others = Object.keys(state).filter((key) => key !== "probe" && state[key]?.length);
        if (others.length) finish(true);
      } catch {
        /* تجاهل */
      }
    });
    channel.subscribe((status) => {
      if (status !== "SUBSCRIBED") return;
      void channel.track({ name: "probe" });
      window.setTimeout(() => finish(false), 900);
    });
    window.setTimeout(() => finish(false), timeoutMs);
  });
}
