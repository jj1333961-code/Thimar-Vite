/**
 * سجل مباريات التحدي: يبقي حتى 1000 مباراة كملخص، والمراجعة لآخر 20 مباراة فقط.
 * فصلناه في وحدة بلا اعتماديات حتى يمكن اختبار الحفظ مباشرة.
 */
import type { DuelMatchLog, DuelProfile } from "./duel";

export const DUEL_LOG_LIMIT = 1000;
export const DUEL_REVIEW_LIMIT = 20;
export const DUEL_REVIEW_MAX_ITEMS = 50;
export const PROFILE_PREFIX = "thimar.duel.profile.v1.";

type ReadWriteStorage = {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
};

/** يبقي الملخصات كلها، ويحتفظ بالمراجعة للمباريات الأحدث فقط. */
export function trimDuelLog(
  log: DuelMatchLog[],
  limit = DUEL_LOG_LIMIT,
  reviewLimit = DUEL_REVIEW_LIMIT,
): DuelMatchLog[] {
  return log.slice(0, limit).map((match, position) => {
    if (position < reviewLimit) {
      if (!match.review) return match;
      return { ...match, review: match.review.slice(0, DUEL_REVIEW_MAX_ITEMS) };
    }
    if (!match.review) return match;
    const summary = { ...match };
    delete summary.review;
    return summary;
  });
}

/** يضيف مباراة جديدة في المقدمة مع تطبيق حدود السجل والمراجعة. */
export function prependDuelMatch(
  log: DuelMatchLog[],
  match: DuelMatchLog,
  limit = DUEL_LOG_LIMIT,
  reviewLimit = DUEL_REVIEW_LIMIT,
): DuelMatchLog[] {
  return trimDuelLog([match, ...log], limit, reviewLimit);
}

/** يطبع السجل قبل الحفظ، ويعيد هل نجح التخزين أم لا. */
export function saveDuelProfileToStorage(
  storage: ReadWriteStorage,
  userId: string,
  profile: DuelProfile,
): boolean {
  const normalized: DuelProfile = { ...profile, log: trimDuelLog(profile.log) };
  try {
    storage.setItem(PROFILE_PREFIX + userId, JSON.stringify(normalized));
    return true;
  } catch {
    return false;
  }
}
