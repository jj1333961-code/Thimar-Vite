/**
 * هوية ضيف تحدي الجماعة: اسم وأفاتار ورمز جلسة قصير العمر.
 *
 * الرمز يُطلب من الخادم مرة واحدة ويُحفظ محليًا للاستئناف بعد إغلاق التطبيق.
 * لا يُستخدم أي حساب أو بريد، ولا يُرسل الرمز إلى اللاعبين الآخرين.
 */
import { rpcFunction } from "./api";

export type ArenaGuestProfile = {
  token: string;
  id: string;
  name: string;
  avatar: string;
  expiresAt: number;
};

export const ARENA_AVATARS: Array<{ id: string; glyph: string; label: string }> = [
  { id: "star", glyph: "✨", label: "نجمة" },
  { id: "moon", glyph: "🌙", label: "هلال" },
  { id: "book", glyph: "📖", label: "كتاب" },
  { id: "mosque", glyph: "🕌", label: "مسجد" },
  { id: "lantern", glyph: "🏮", label: "فانوس" },
  { id: "palm", glyph: "🌴", label: "نخلة" },
  { id: "kaaba", glyph: "🕋", label: "كعبة" },
  { id: "quran", glyph: "📜", label: "مصحف" },
  { id: "pen", glyph: "✒️", label: "قلم" },
  { id: "heart", glyph: "💚", label: "قلب" },
];

const GUEST_KEY = "thimar.arena.guest.v1";
const DEVICE_KEY = "thimar.arena.device.v1";

export function avatarGlyph(id: string | undefined): string {
  return ARENA_AVATARS.find((item) => item.id === id)?.glyph ?? "✨";
}

export function avatarLabel(id: string | undefined): string {
  return ARENA_AVATARS.find((item) => item.id === id)?.label ?? "نجمة";
}

export function loadArenaGuest(): ArenaGuestProfile | null {
  try {
    const raw = localStorage.getItem(GUEST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<ArenaGuestProfile>;
    if (!parsed.token || !parsed.id || !parsed.name || !parsed.expiresAt) return null;
    /* الخادم يعيد الانتهاء بالثواني؛ نخزّنه بالمللي ثانية للمقارنة المحلية. */
    const rawExpiry = Number(parsed.expiresAt);
    const expiresAt = rawExpiry < 10_000_000_000 ? rawExpiry * 1000 : rawExpiry;
    if (expiresAt < Date.now()) {
      localStorage.removeItem(GUEST_KEY);
      return null;
    }
    return {
      token: String(parsed.token),
      id: String(parsed.id),
      name: String(parsed.name).slice(0, 24),
      avatar: ARENA_AVATARS.some((item) => item.id === parsed.avatar) ? String(parsed.avatar) : "star",
      expiresAt,
    };
  } catch {
    return null;
  }
}

export function saveArenaGuest(profile: ArenaGuestProfile): void {
  try {
    localStorage.setItem(GUEST_KEY, JSON.stringify(profile));
  } catch {
    /* التخزين غير متاح — الجلسة تبقى في الذاكرة لهذه المباراة */
  }
}

export function clearArenaGuest(): void {
  try {
    localStorage.removeItem(GUEST_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * تحقق من صلاحية جلسة الضيف. لا يُعتبر منتهيًا لمجرّد فشل مؤقّت في الشبكة.
 * يُعيد null فقط إذا انتهت الصلاحية فعليًا أو لم توجد هوية.
 */
export function isArenaGuestValid(profile: ArenaGuestProfile | null): boolean {
  if (!profile || !profile.token || !profile.id) return false;
  return Number(profile.expiresAt) > Date.now() + 30_000;
}

/**
 * استرجاع هوية ضيف موجودة (إن كانت سارية) دون إنشاء جديدة.
 * يُستخدم لاستئناف الغرفة بعد إعادة فتح التطبيق أو العودة من الخلفية.
 */
export function restoreArenaGuest(): ArenaGuestProfile | null {
  const profile = loadArenaGuest();
  if (!isArenaGuestValid(profile)) return null;
  return profile;
}

/**
 * إنشاء أو استرجاع جلسة ضيف: إذا وُجدت هوية سارية تُعاد كما هي،
 * وإلا تُنشأ هوية جديدة مع الحفاظ على الاسم/الأفاتار (إن أُعطيت).
 */
export async function ensureArenaGuest(
  name: string,
  avatar: string,
  existing?: ArenaGuestProfile | null,
  forceNew?: boolean,
): Promise<ArenaGuestProfile> {
  if (forceNew) {
    // إبطال الهوية المحلية وإنشاء جلسة ضيف جديدة (للتعافي من UNAUTHENTICATED).
    clearArenaGuest();
    return startArenaGuest(name, avatar);
  }
  const candidate = existing ?? loadArenaGuest();
  if (isArenaGuestValid(candidate)) {
    // حدّث الاسم/الأفاتار إذا تغيّرا (بدون إبطال الرمز).
    const updated: ArenaGuestProfile = {
      ...candidate!,
      name: name.trim().slice(0, 24) || candidate!.name,
      avatar: ARENA_AVATARS.some((item) => item.id === avatar) ? avatar : candidate!.avatar,
    };
    saveArenaGuest(updated);
    return updated;
  }
  return startArenaGuest(name, avatar);
}

function deviceId(): string {
  try {
    const stored = localStorage.getItem(DEVICE_KEY);
    if (stored && stored.length >= 16) return stored;
    const bytes = new Uint8Array(16);
    crypto.getRandomValues(bytes);
    const next = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
    localStorage.setItem(DEVICE_KEY, next);
    return next;
  } catch {
    return Math.random().toString(36).slice(2) + Date.now().toString(36);
  }
}

/** ينشئ جلسة ضيف خادمية جديدة (أو يمنح رمزًا جديدًا) بلا أي تسجيل. */
export async function startArenaGuest(name: string, avatar: string): Promise<ArenaGuestProfile> {
  const clean = name.trim().slice(0, 24);
  if (clean.length < 2) throw new Error("أدخل اسمًا من حرفين إلى ٢٤ حرفًا.");
  const response = await rpcFunction<{
    token: string;
    id: string;
    name: string;
    avatar: string;
    expiresAt: number;
  }>("thimar_arena_guest", "start", { name: clean, avatar, device: deviceId() }, null);
  const serverExpiry = Number(response.expiresAt);
  const profile: ArenaGuestProfile = {
    token: String(response.token),
    id: String(response.id),
    name: String(response.name || clean),
    avatar: ARENA_AVATARS.some((item) => item.id === response.avatar) ? response.avatar : avatar,
    expiresAt:
      serverExpiry > 10_000_000_000
        ? serverExpiry
        : serverExpiry > 0
          ? serverExpiry * 1000
          : Date.now() + 7 * 24 * 3600 * 1000,
  };
  saveArenaGuest(profile);
  return profile;
}
