/**
 * تحدي الشبكة المحلية (Wi‑Fi) — WebRTC بلا أي خادم إنترنت.
 *
 * التبادل اليدوي لرمز الاتصال (SDP) يجعل الاتصال ممكنًا على شبكة واحدة أو
 * نقطة اتصال دون إنترنت. المضيف هو الحكم: يستقبل الإجابات، يحتسب النقاط،
 * ويبثّ حالة المباراة. الضيف لا يرى الإجابة الصحيحة قبل انتهاء السؤال.
 */
import type { ArenaConfig, ArenaQuestion } from "./arena";
import { effectiveTimer, scoreFor } from "./arena";

export type LinkStatus = "connecting" | "open" | "closed" | "error";

export type LocalLink = {
  send: (message: unknown) => void;
  onMessage: (callback: (message: any) => void) => void;
  onStatus: (callback: (status: LinkStatus) => void) => void;
  close: () => void;
};

type Signal = { t: "offer" | "answer"; sdp: string };

function encodeSignal(signal: Signal): string {
  return btoa(JSON.stringify(signal));
}

function decodeSignal(text: string): Signal {
  try {
    const parsed = JSON.parse(atob(text.trim())) as Signal;
    if (!parsed?.sdp || (parsed.t !== "offer" && parsed.t !== "answer")) throw new Error("signature");
    return parsed;
  } catch {
    throw new Error("رمز اتصال غير صالح. انسخه كاملًا من الجهاز الآخر.");
  }
}

function waitIce(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === "complete") return Promise.resolve();
  return new Promise((resolve) => {
    const finish = () => {
      pc.removeEventListener("icegatheringstatechange", check);
      resolve();
    };
    const check = () => {
      if (pc.iceGatheringState === "complete") finish();
    };
    pc.addEventListener("icegatheringstatechange", check);
    /* بعض الأجهزة لا تعلن الاكتمال؛ نكمل بما جُمع بعد مهلة قصيرة. */
    window.setTimeout(finish, 4500);
  });
}

function waitOpen(channel: RTCDataChannel): Promise<void> {
  if (channel.readyState === "open") return Promise.resolve();
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("انتهت مهلة الاتصال. تأكد أن الجهازين على الشبكة نفسها.")), 20000);
    channel.addEventListener("open", () => {
      window.clearTimeout(timer);
      resolve();
    });
    channel.addEventListener("error", () => {
      window.clearTimeout(timer);
      reject(new Error("تعذّر فتح قناة الاتصال المحلية."));
    });
  });
}

function linkFrom(channel: RTCDataChannel, pc: RTCPeerConnection): LocalLink {
  const messageHandlers: Array<(message: any) => void> = [];
  const statusHandlers: Array<(status: LinkStatus) => void> = [];
  channel.addEventListener("message", (event) => {
    try {
      const parsed = JSON.parse(String(event.data));
      messageHandlers.forEach((handler) => handler(parsed));
    } catch {
      /* رسالة غير صالحة تُتجاهل */
    }
  });
  const setStatus = (status: LinkStatus) => statusHandlers.forEach((handler) => handler(status));
  channel.addEventListener("open", () => setStatus("open"));
  channel.addEventListener("close", () => setStatus("closed"));
  channel.addEventListener("error", () => setStatus("error"));
  return {
    send: (message) => {
      if (channel.readyState === "open") channel.send(JSON.stringify(message));
    },
    onMessage: (callback) => messageHandlers.push(callback),
    onStatus: (callback) => statusHandlers.push(callback),
    close: () => {
      try {
        channel.close();
        pc.close();
      } catch {
        /* ignore */
      }
      setStatus("closed");
    },
  };
}

export async function createLocalHost(): Promise<{ offer: string; accept: (answer: string) => Promise<LocalLink>; close: () => void }> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channel = pc.createDataChannel("thimar-arena", { ordered: true });
  const offer = await pc.createOffer();
  await pc.setLocalDescription(offer);
  await waitIce(pc);
  return {
    offer: encodeSignal({ t: "offer", sdp: pc.localDescription?.sdp ?? "" }),
    accept: async (answer) => {
      const remote = decodeSignal(answer);
      await pc.setRemoteDescription({ type: remote.t, sdp: remote.sdp });
      await waitOpen(channel);
      return linkFrom(channel, pc);
    },
    close: () => {
      try {
        channel.close();
        pc.close();
      } catch {
        /* ignore */
      }
    },
  };
}

export async function joinLocalHost(offer: string): Promise<{ answer: string; link: LocalLink }> {
  const pc = new RTCPeerConnection({ iceServers: [] });
  const channelPromise = new Promise<RTCDataChannel>((resolve, reject) => {
    const timer = window.setTimeout(() => reject(new Error("لم يفتح المضيف قناة الاتصال. أعد المحاولة.")), 8000);
    pc.addEventListener("datachannel", (event) => {
      window.clearTimeout(timer);
      resolve(event.channel);
    });
  });
  const remote = decodeSignal(offer);
  await pc.setRemoteDescription({ type: remote.t, sdp: remote.sdp });
  const answer = await pc.createAnswer();
  await pc.setLocalDescription(answer);
  await waitIce(pc);
  const channel = await channelPromise;
  await waitOpen(channel);
  return {
    answer: encodeSignal({ t: "answer", sdp: pc.localDescription?.sdp ?? "" }),
    link: linkFrom(channel, pc),
  };
}

/* ------------------------------------------------------------------ */
/* المضيف المحلي: حالة المباراة والتصحيح فيه                          */
/* ------------------------------------------------------------------ */

export type LocalPlayer = {
  id: string;
  name: string;
  avatar: string;
  ready: boolean;
  connected: boolean;
  isHost: boolean;
  score: number;
  correct: number;
  wrong: number;
  unanswered: number;
  avgMs: number;
};

export type LocalSnapshot = {
  type: "arena-snapshot";
  code: string;
  status: "waiting" | "playing" | "finished";
  config: ArenaConfig;
  players: LocalPlayer[];
  index: number;
  total: number;
  question: Omit<ArenaQuestion, "answer" | "explanation" | "reference"> & {
    answer?: string;
    explanation?: string;
    reference?: string;
  } | null;
  revealed: boolean;
  endsAt: number;
  serverNow: number;
  remaining: number;
  results: Array<{ id: string; name: string; choice: string; correct: boolean; points: number; elapsedMs: number; answered: boolean }>;
  ranking: LocalPlayer[];
};

type InternalPlayer = LocalPlayer & {
  totalMs: number;
  link?: LocalLink;
  answer?: { choice: string; elapsedMs: number; at: number };
};

export class LocalArenaHost {
  private players = new Map<string, InternalPlayer>();
  private questions: ArenaQuestion[];
  private config: ArenaConfig;
  private code: string;
  private status: "waiting" | "playing" | "finished" = "waiting";
  private index = 0;
  private revealed = false;
  private questionStartedAt = 0;
  private deadline = 0;
  private revealAt = 0;
  private results: LocalSnapshot["results"] = [];
  private hostId = "host";
  private timer: number | null = null;
  private listeners: Array<(snapshot: LocalSnapshot) => void> = [];

  constructor(config: ArenaConfig, questions: ArenaQuestion[], hostName: string, code: string, hostAvatar = "star") {
    this.config = config;
    this.questions = questions;
    this.code = code;
    this.players.set(this.hostId, {
      id: this.hostId,
      name: hostName,
      avatar: hostAvatar,
      ready: true,
      connected: true,
      isHost: true,
      score: 0,
      correct: 0,
      wrong: 0,
      unanswered: 0,
      avgMs: 0,
      totalMs: 0,
    });
    this.timer = window.setInterval(() => this.tick(), 300);
  }

  subscribe(callback: (snapshot: LocalSnapshot) => void): () => void {
    this.listeners.push(callback);
    callback(this.snapshot());
    return () => {
      this.listeners = this.listeners.filter((item) => item !== callback);
    };
  }

  private emit() {
    const snapshot = this.snapshot();
    this.listeners.forEach((listener) => listener(snapshot));
    this.players.forEach((player) => {
      if (player.link) player.link.send(snapshot);
    });
  }

  addGuest(link: LocalLink, name: string, avatar = "star"): string {
    const id = `guest-${Math.random().toString(36).slice(2, 8)}`;
    const player: InternalPlayer = {
      id,
      name: name || "ضيف",
      avatar,
      ready: false,
      connected: true,
      isHost: false,
      score: 0,
      correct: 0,
      wrong: 0,
      unanswered: 0,
      avgMs: 0,
      totalMs: 0,
      link,
    };
    this.players.set(id, player);
    link.send({ type: "welcome", id });
    link.onMessage((message) => this.receive(id, message));
    link.onStatus((status) => {
      const current = this.players.get(id);
      if (!current) return;
      current.connected = status === "open";
      if (status !== "open" && this.status === "playing") {
        /* انقطع الضيف: تبقى نقاطه، وغيابه لا يوقف الجولة. */
        current.ready = false;
      }
      this.emit();
    });
    this.emit();
    return id;
  }

  removePlayer(id: string) {
    if (id === this.hostId) return;
    const player = this.players.get(id);
    player?.link?.close();
    this.players.delete(id);
    this.emit();
  }

  connectedCount(): number {
    return [...this.players.values()].filter((player) => player.connected).length;
  }

  private receive(playerId: string, message: any) {
    const player = this.players.get(playerId);
    if (!player || !message || typeof message !== "object") return;
    if (message.type === "hello") {
      player.name = String(message.name ?? player.name).slice(0, 40);
      player.avatar = String(message.avatar ?? player.avatar);
      this.emit();
      return;
    }
    if (message.type === "ready") {
      player.ready = Boolean(message.ready);
      this.emit();
      return;
    }
    if (message.type === "answer") {
      this.submit(playerId, Number(message.index), String(message.choice ?? ""), Number(message.elapsedMs) || 0);
    }
  }

  setReady(id: string, ready: boolean) {
    const player = this.players.get(id);
    if (!player || this.status !== "waiting") return;
    player.ready = ready;
    if ([...this.players.values()].filter((item) => item.connected).length >= 2 && [...this.players.values()].filter((item) => item.connected).every((item) => item.ready)) {
      this.start();
      return;
    }
    this.emit();
  }

  start() {
    if (this.status !== "waiting" || this.connectedCount() < 2) return;
    this.status = "playing";
    this.index = 0;
    this.beginQuestion();
    this.emit();
  }

  private beginQuestion() {
    this.revealed = false;
    this.results = [];
    this.players.forEach((player) => {
      player.answer = undefined;
    });
    const question = this.questions[this.index];
    this.questionStartedAt = Date.now();
    this.deadline = this.questionStartedAt + effectiveTimer(question, this.config.timer) * 1000;
    this.revealAt = 0;
  }

  submit(id: string, index: number, choice: string, elapsedMs: number) {
    const player = this.players.get(id);
    if (!player || this.status !== "playing" || this.revealed) return;
    if (index !== this.index || player.answer) return;
    if (Date.now() > this.deadline + 1500) return;
    if (!choice) return;
    player.answer = { choice: choice.slice(0, 2000), elapsedMs: Math.max(0, Math.min(elapsedMs, 120000)), at: Date.now() };
    if ([...this.players.values()].filter((item) => item.connected).every((item) => item.answer || !item.connected)) {
      this.reveal();
      return;
    }
    this.emit();
  }

  private reveal() {
    if (this.revealed) return;
    const question = this.questions[this.index];
    this.revealed = true;
    this.revealAt = Date.now();
    this.results = [];
    this.players.forEach((player) => {
      if (!player.connected) return;
      const answer = player.answer;
      if (!answer) {
        player.unanswered += 1;
        this.results.push({ id: player.id, name: player.name, choice: "", correct: false, points: 0, elapsedMs: 0, answered: false });
        return;
      }
      const correct = answer.choice === question.answer;
      const points = correct ? scoreFor(question, answer.elapsedMs, this.config.timer) : 0;
      player.score += points;
      if (correct) player.correct += 1;
      else player.wrong += 1;
      player.totalMs += answer.elapsedMs;
      player.avgMs = player.correct + player.wrong > 0 ? Math.round(player.totalMs / (player.correct + player.wrong)) : 0;
      this.results.push({ id: player.id, name: player.name, choice: answer.choice, correct, points, elapsedMs: answer.elapsedMs, answered: true });
    });
    this.emit();
  }

  private tick() {
    if (this.status !== "playing") return;
    if (!this.revealed && Date.now() >= this.deadline) {
      this.reveal();
      return;
    }
    if (this.revealed && Date.now() >= this.revealAt + 5500) {
      if (this.index + 1 >= this.questions.length) {
        this.status = "finished";
        this.emit();
      } else {
        this.index += 1;
        this.beginQuestion();
        this.emit();
      }
    }
  }

  snapshot(): LocalSnapshot {
    const question = this.questions[this.index] ?? null;
    const publicPlayers: LocalPlayer[] = [...this.players.values()]
      .sort((a, b) => b.score - a.score || b.correct - a.correct)
      .map((player) => ({
        id: player.id,
        name: player.name,
        avatar: player.avatar,
        ready: player.ready,
        connected: player.connected,
        isHost: player.isHost,
        score: player.score,
        correct: player.correct,
        wrong: player.wrong,
        unanswered: player.unanswered,
        avgMs: player.avgMs,
      }));
    const remaining = this.status === "playing" && !this.revealed ? Math.max(0, Math.ceil((this.deadline - Date.now()) / 1000)) : 0;
    return {
      type: "arena-snapshot",
      code: this.code,
      status: this.status,
      config: this.config,
      players: publicPlayers,
      index: this.index,
      total: this.questions.length,
      question: question
        ? {
            id: question.id,
            category: question.category,
            difficulty: question.difficulty,
            type: question.type,
            prompt: question.prompt,
            options: question.options,
            words: question.words,
            special: question.special,
            ...(this.revealed ? { answer: question.answer, explanation: question.explanation, reference: question.reference } : {}),
          }
        : null,
      revealed: this.revealed,
      endsAt: this.deadline,
      serverNow: Date.now(),
      remaining,
      results: this.results,
      ranking: publicPlayers,
    };
  }

  destroy() {
    if (this.timer) window.clearInterval(this.timer);
    this.players.forEach((player) => player.link?.close());
    this.listeners = [];
  }
}
