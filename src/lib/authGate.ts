import { isGuestAccount, type Account } from "./auth";

/**
 * بوابة الحفظ: الوجه الموحّد هو الضيف، فلا تُوجد شاشة دخول ولا حساب مسؤول.
 * كل الإجراءات (الحفظ، الألغاز، التحديات) تُتاح للضيف مباشرة.
 */
let current: Account | null = null;

export function setGateAccount(account: Account | null): void {
  current = account;
}

export function gateIsGuest(): boolean {
  return !current || isGuestAccount(current);
}

/** الوجه للضيف فقط: لا نافذة دخول، وكل الإجراءات متاحة للجلسة الحالية. */
export function requireAuth(_reason = ""): boolean {
  return true;
}
