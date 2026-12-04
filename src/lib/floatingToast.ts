/**
 * رسالة عائمة فوق الشاشة (بلا نافذة). تُعرض عبر <FloatingToast /> في App
 * وتُستخدم بعد الدخول أو الترقية أو نقص البيانات.
 */
export type FloatingTone = "success" | "info" | "error";

export function showFloatingToast(
  message: string,
  tone: FloatingTone = "success",
  ms = 3000,
): void {
  if (!message) return;
  try {
    window.dispatchEvent(
      new CustomEvent("thimar:floating-toast", { detail: { message, tone, ms } }),
    );
  } catch {
    /* ignore */
  }
}
