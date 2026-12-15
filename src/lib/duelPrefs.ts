/* إعدادات التحدي العامة لكل حساب: الاسم وظهور التقييم وخيارات التنبيه والسجل. */

export type DuelPrefs = {
  name: string;
  showRating: boolean;
  soundAlert: boolean;
  vibration: boolean;
  autoCopyCode: boolean;
  recordRoom: boolean;
  recordBot: boolean;
  introSeen: boolean;
};

const PREFS_PREFIX = "thimar.duel.prefs.v2.";

type ReadableStorage = { getItem(key: string): string | null };
type WritableStorage = { setItem(key: string, value: string): void };

/** مفتاح مستقل لكل حساب، حتى لا يتشارك حسابان على الجهاز الاسم أو الرؤية. */
export function duelPrefsKey(accountId: string): string {
  return `${PREFS_PREFIX}${accountId}`;
}

function boolOr(value: unknown, fallback: boolean): boolean {
  return value === undefined ? fallback : Boolean(value);
}

export function loadDuelPrefs(
  storage: ReadableStorage,
  accountId: string,
  fallbackName: string,
): DuelPrefs {
  const fallback: DuelPrefs = {
    name: fallbackName,
    showRating: false,
    soundAlert: true,
    vibration: true,
    autoCopyCode: true,
    recordRoom: true,
    recordBot: true,
    introSeen: false,
  };
  try {
    const raw = storage.getItem(duelPrefsKey(accountId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DuelPrefs>;
    return {
      name: typeof parsed.name === "string" ? parsed.name : fallback.name,
      showRating: boolOr(parsed.showRating, fallback.showRating),
      soundAlert: boolOr(parsed.soundAlert, fallback.soundAlert),
      vibration: boolOr(parsed.vibration, fallback.vibration),
      autoCopyCode: boolOr(parsed.autoCopyCode, fallback.autoCopyCode),
      recordRoom: boolOr(parsed.recordRoom, fallback.recordRoom),
      recordBot: boolOr(parsed.recordBot, fallback.recordBot),
      introSeen: boolOr(parsed.introSeen, fallback.introSeen),
    };
  } catch {
    return fallback;
  }
}

export function saveDuelPrefs(storage: WritableStorage, accountId: string, prefs: DuelPrefs): void {
  try {
    storage.setItem(duelPrefsKey(accountId), JSON.stringify(prefs));
  } catch {
    /* التخزين غير متاح: تبقى القيم في الذاكرة. */
  }
}
