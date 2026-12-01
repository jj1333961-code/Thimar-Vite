import { isGuestAccount, type Account } from "./auth";

/**
 * بوابة الحفظ: التطبيق يعمل كاملًا كزائر، وعند أي إجراء يحتاج حفظًا في الحساب
 * (الحفظ، الألغاز، التحديات) نطلب تسجيل الدخول بدل منع المستخدم.
 */
let current: Account | null = null;

export function setGateAccount(account: Account | null): void {
  current = account;
}

export function gateIsGuest(): boolean {
  return !current || isGuestAccount(current);
}

/** يعيد true إذا كان هناك حساب مسجّل، وإلا يفتح نافذة الدخول ويعيد false. */
export function requireAuth(reason = "سجّل الدخول لحفظ تغييراتك وتقدّمك في حسابك."): boolean {
  if (!gateIsGuest()) return true;
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("thimar:require-auth", { detail: { reason } }));
  }
  return false;
}
