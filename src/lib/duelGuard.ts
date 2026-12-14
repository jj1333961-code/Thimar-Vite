/**
 * حارس المباراة: يمنع الانتقال إلى صفحة أخرى أثناء تحدي عبر الإنترنت
 * بلا تأكيد، ويسجّل انسحابًا إذا غادر اللاعب الموقع ولم يعد في وقت السؤال.
 */

type Guard = { message: string };

let activeGuard: Guard | null = null;

export function setDuelGuard(guard: Guard | null): void {
  activeGuard = guard;
}

export function duelGuardActive(): boolean {
  return Boolean(activeGuard);
}

/** يسأل اللاعب قبل الانتقال. يعيد true إذا سمح بالمرور. */
export function confirmDuelLeave(): boolean {
  if (!activeGuard) return true;
  try {
    return window.confirm(activeGuard.message);
  } catch {
    return true;
  }
}

/* ------------------------- انسحاب عند مغادرة الموقع ------------------------- */

const PENDING_KEY = "thimar.duel.pending.v1";

export type PendingAbandon = {
  /** وقت آخر لحظة كان فيها اللاعب داخل المباراة. */
  lastSeen: number;
  /** وقت السؤال: بعده يُعدّ غيابه انسحابًا. */
  limitMs: number;
  rated: boolean;
  human: boolean;
  players: number;
  correct: number;
  total: number;
  code: string;
};

export function markPendingAbandon(data: PendingAbandon): void {
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify(data));
  } catch {
    /* تجاهل */
  }
}

export function clearPendingAbandon(): void {
  try {
    localStorage.removeItem(PENDING_KEY);
  } catch {
    /* تجاهل */
  }
}

/** يقرأ الانسحاب المؤجل ويحذفه. يعيده فقط إذا تجاوز الغياب وقت السؤال. */
export function takeExpiredAbandon(now = Date.now()): PendingAbandon | null {
  try {
    const raw = localStorage.getItem(PENDING_KEY);
    if (!raw) return null;
    localStorage.removeItem(PENDING_KEY);
    const parsed = JSON.parse(raw) as Partial<PendingAbandon>;
    if (typeof parsed.lastSeen !== "number") return null;
    const limit = Number(parsed.limitMs) || 20000;
    if (now - parsed.lastSeen < limit + 3000) return null;
    return {
      lastSeen: parsed.lastSeen,
      limitMs: limit,
      rated: Boolean(parsed.rated),
      human: Boolean(parsed.human),
      players: Number(parsed.players) || 2,
      correct: Number(parsed.correct) || 0,
      total: Number(parsed.total) || 0,
      code: String(parsed.code ?? ""),
    };
  } catch {
    return null;
  }
}
