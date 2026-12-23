/** عدّاد الرسائل غير المقروءة من مساعد ثمار الذكي (محفوظ محليًا). */
export const AI_UNREAD_EVENT = "thimar:ai-unread";
const AI_UNREAD_KEY = "thimar.ai.unread.v1";

export function loadAiUnread(): number {
  try {
    const value = Number(localStorage.getItem(AI_UNREAD_KEY) || "0");
    return Number.isFinite(value) && value > 0 ? Math.floor(value) : 0;
  } catch {
    return 0;
  }
}

export function setAiUnread(count: number): number {
  const value = Math.max(0, Math.floor(count));
  try {
    if (value > 0) localStorage.setItem(AI_UNREAD_KEY, String(value));
    else localStorage.removeItem(AI_UNREAD_KEY);
  } catch { /* ignore */ }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent(AI_UNREAD_EVENT, { detail: { count: value } }));
  }
  return value;
}

export function bumpAiUnread(): number {
  return setAiUnread(loadAiUnread() + 1);
}
