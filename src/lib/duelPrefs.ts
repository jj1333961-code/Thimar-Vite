/* إعدادات التحدي العامة لكل حساب: الاسم وظهور التقييم. */

export type DuelPrefs = { name: string; showRating: boolean };

const PREFS_PREFIX = "thimar.duel.prefs.v2.";

type ReadableStorage = { getItem(key: string): string | null };
type WritableStorage = { setItem(key: string, value: string): void };

/** مفتاح مستقل لكل حساب، حتى لا يتشارك حسابان على الجهاز الاسم أو الرؤية. */
export function duelPrefsKey(accountId: string): string {
  return `${PREFS_PREFIX}${accountId}`;
}

export function loadDuelPrefs(
  storage: ReadableStorage,
  accountId: string,
  fallbackName: string,
): DuelPrefs {
  const fallback: DuelPrefs = { name: fallbackName, showRating: false };
  try {
    const raw = storage.getItem(duelPrefsKey(accountId));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<DuelPrefs>;
    return {
      name: typeof parsed.name === "string" ? parsed.name : fallback.name,
      showRating: Boolean(parsed.showRating),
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
